/**
 * Unified 11-Stage Spectrum & Chromatography Scientific Pipeline
 * (`import -> format_recognition -> preprocessing -> baseline_correction -> peak_detection
 *   -> peak_integration -> peak_identification -> calibration -> quantification -> batch_analysis -> report`)
 *
 * Clean-room MIT/Apache-2.0 scientific implementation combining:
 * 1. OpenReadout-compatible Multi-Vendor Instrument File Recognizer & Format Converter
 *    (Agilent ChemStation CSV/.ch, Waters Empower .arw/ASCII, Shimadzu LabSolutions .lcd ASCII,
 *     Thermo Chromeleon .txt, JCAMP-DX .jdx/.dx, ANDI/NetCDF ASCII, 2D DAD matrix CSV, generic XY CSV/TSV)
 * 2. MOCCA2-compatible Chromatography Engine
 *    (AsLS / SNIP / Rolling Minimum / Linear baseline correction, Savitzky-Golay smoothing & derivatives,
 *     prominence + SNR peak detection, trapezoidal integration with manual [startMin, endMin] overrides,
 *     USP tailing / theoretical plates N / resolution Rs, 2D UV-DAD cosine peak purity analysis,
 *     Gaussian / Exponentially Modified Gaussian [EMG] overlapping peak deconvolution,
 *     external & internal standard weighted/ordinary calibration with LOD/LOQ, replicate RSD% & Grubbs/Z-score
 *     outlier detection, and zero-loss HplcBatch -> SpectrumQuantPayload conversion for Optimization & Experiment).
 */

import { hplcSampleStem, retentionWindow } from "../hplc/analysis.js";
import { BENZOPHENONE_PHOTOREACTION_PRESET } from "../hplc/photoreaction-presets.js";
import {
  compoundKey,
  sampleNameFromPath,
  type HplcBatch,
  type HplcCurve,
  type HplcReport,
} from "../hplc/types.js";
import type {
  BaselineMethod,
  CalibrationModelRecord,
  DeconvolvedSubPeak,
  InstrumentVendorFormat,
  SpectrumPipelineStage,
  SpectrumQuantPayload,
  SpectrumSampleQuantRecord,
  UnifiedChromatogramPeak,
} from "./types.js";

export const SPECTRUM_PIPELINE_STAGES: readonly SpectrumPipelineStage[] = [
  "import",
  "format_recognition",
  "preprocessing",
  "baseline_correction",
  "peak_detection",
  "peak_integration",
  "peak_identification",
  "calibration",
  "quantification",
  "batch_analysis",
  "report",
] as const;

export interface RawInstrumentFileInput {
  sampleId?: string;
  sampleName?: string;
  fileName: string;
  content: string;
  replicateGroup?: string;
  conditionValues?: Record<string, number | string>;
  targetWavelengthNm?: number;
  internalStandardConcentration?: number;
  durationMin?: number;
}

export interface FormatRecognitionResult {
  vendorFormat: InstrumentVendorFormat;
  modality: SpectrumQuantPayload["modality"];
  confidence: number;
  reason: string;
}

export interface Dad2DMatrix {
  wavelengthsNm: number[];
  /** Rows = timeMin indices, Columns = wavelengthsNm indices. */
  absorbanceMatrix: number[][];
}

export interface ParsedChromatogramRun {
  runId: string;
  sampleId: string;
  sampleName: string;
  sourceFileName: string;
  vendorFormat: InstrumentVendorFormat;
  modality: SpectrumQuantPayload["modality"];
  xUnit: string;
  yUnit: string;
  wavelengthNm?: number;
  timeMin: number[];
  rawIntensity: number[];
  dad2d?: Dad2DMatrix;
  replicateGroup?: string;
  conditionValues?: Record<string, number | string>;
  durationMin?: number;
  metadata: Record<string, string>;
  warnings: string[];
}

export interface ConvertedInstrumentFile {
  parsed: ParsedChromatogramRun;
  targetFormat: "json" | "csv";
  serialized: string;
  mimeType: string;
  suggestedFileName: string;
}

export interface BaselineCorrectionOptions {
  /** AsLS Whittaker smoothness penalty lambda (default 1e5). */
  aslsLambda?: number;
  /** AsLS asymmetry weight p in (0, 0.5) (default 0.01). */
  aslsAsymmetry?: number;
  /** AsLS iteration count (default 15). */
  aslsIterations?: number;
  /** SNIP maximum clipping half-window in points (default 28). */
  snipHalfWindow?: number;
  /** Rolling minimum half-window in points (default 30). */
  rollingWindowPoints?: number;
}

export interface PreprocessingOptions {
  /** Savitzky-Golay odd window length in points (default 9; <= 1 disables smoothing). */
  sgWindowPoints?: number;
  /** Savitzky-Golay polynomial order (default 3). */
  sgPolyOrder?: number;
}

export interface PeakDetectionOptions {
  /** Minimum signal-to-noise ratio (default 5). */
  minSnr?: number;
  /** Minimum peak height as fraction of max peak height in run (default 0.008 = 0.8%). */
  minRelativeHeight?: number;
  /** Minimum retention time separation between distinct peak apices in minutes (default 0.05). */
  minPeakDistanceMin?: number;
  /** DAD cosine similarity threshold for flagging peak purity (default 0.985). */
  dadPurityThreshold?: number;
}

export interface ManualIntegrationOverride {
  /** Optional target sampleId (applies to matching sample, or all samples when omitted). */
  sampleId?: string;
  /** Optional peakId to override; when omitted, matches peak apex inside [startMin, endMin] or adds manual window. */
  peakId?: string;
  startMin: number;
  endMin: number;
  compoundName?: string;
  compoundRole?: UnifiedChromatogramPeak["compoundRole"];
}

export type DeconvolutionShapeModel = "gaussian" | "emg";

export interface PeakDeconvolutionRequest {
  sampleId?: string;
  peakId?: string;
  startMin: number;
  endMin: number;
  model?: DeconvolutionShapeModel;
  componentCount?: number;
  maxIterations?: number;
}

export interface PeakDeconvolutionResult {
  model: DeconvolutionShapeModel;
  windowStartMin: number;
  windowEndMin: number;
  components: DeconvolvedSubPeak[];
  rSquared: number;
  rmse: number;
  timeGrid: number[];
  observedProfile: number[];
  fittedEnvelope: number[];
  componentProfiles: number[][];
}

export interface DadPeakSpectraComparison {
  peakId: string;
  retentionTimeMin: number;
  wavelengthsNm: number[];
  upslopeNormalized: number[];
  apexNormalized: number[];
  downslopeNormalized: number[];
  purityIndex: number;
  isPure: boolean;
}

export type CalibrationWeighting = "ordinary" | "1/x" | "1/x2";

export interface CalibrationFitInput {
  analyteName: string;
  mode: "external_standard" | "internal_standard";
  internalStandardName?: string;
  retentionTimeTargetMin: number;
  toleranceMin?: number;
  unit?: "mg/mL" | "mmol/L";
  molecularWeight?: number;
  stoichiometricCoeff?: number;
  weighting?: CalibrationWeighting;
  points: Array<{ concentration: number; response: number; label?: string }>;
}

export interface ReactionQuantContext {
  /** Initial limiting substrate amount in mmol (e.g. 0.2 mmol). */
  initialSubstrateMmol?: number;
  /** Reaction solution total volume in mL (e.g. 2.0 mL). */
  reactionVolumeMl?: number;
  /** HPLC sampling dilution factor (e.g. 10 uL into 990 uL -> 100). */
  dilutionFactor?: number;
  /** Default internal standard concentration (mg/mL or mmol/L matching calibration unit) when IS mode is used. */
  internalStandardConcentration?: number;
  /** Optional retention time target (min) for automatic internal standard peak assignment. */
  internalStandardRetentionMin?: number;
  /** Retention time window (min) for internal standard peak matching (default 0.15). */
  internalStandardToleranceMin?: number;
}

export interface ProcessedChromatogramRun {
  parsed: ParsedChromatogramRun;
  smoothedIntensity: number[];
  baseline: number[];
  correctedIntensity: number[];
  firstDerivative: number[];
  secondDerivative: number[];
  noiseSigma: number;
  peaks: UnifiedChromatogramPeak[];
  deconvolutions: Record<string, PeakDeconvolutionResult>;
  dadComparisons: Record<string, DadPeakSpectraComparison>;
}

export interface UnifiedSpectrumPipelineRequest {
  projectId: string;
  experimentId?: string;
  title?: string;
  modality?: SpectrumQuantPayload["modality"];
  files?: RawInstrumentFileInput[];
  parsedRuns?: ParsedChromatogramRun[];
  baselineMethod?: BaselineMethod;
  baselineOptions?: BaselineCorrectionOptions;
  preprocessingOptions?: PreprocessingOptions;
  peakDetectionOptions?: PeakDetectionOptions;
  manualOverrides?: ManualIntegrationOverride[];
  deconvolutionRequests?: PeakDeconvolutionRequest[];
  autoDeconvolveImpurePeaks?: boolean;
  calibrations?: CalibrationModelRecord[];
  calibrationInputs?: CalibrationFitInput[];
  reactionContext?: ReactionQuantContext;
  outlierZThreshold?: number;
}

export interface ReplicateGroupSummary {
  groupName: string;
  sampleIds: string[];
  n: number;
  meanYieldPct?: number;
  sdYieldPct?: number;
  rsdYieldPct?: number;
  meanPurityPct?: number;
  rsdPurityPct?: number;
}

export interface UnifiedSpectrumPipelineOutput {
  payload: SpectrumQuantPayload;
  processedRuns: ProcessedChromatogramRun[];
  replicateSummaries: ReplicateGroupSummary[];
  reportMarkdown: string;
}

// ============================================================================
// Internal Linear Algebra & Math Helpers
// ============================================================================

function makeDeterministicId(prefix: string, seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(36)}`;
}

function solveLinearSystem(matrix: readonly number[][], rhs: readonly number[]): number[] | undefined {
  const n = rhs.length;
  if (n === 0 || matrix.length !== n) return undefined;
  const a = matrix.map((row) => [...row]);
  const b = [...rhs];
  for (let i = 0; i < n; i++) {
    let pivot = i;
    let best = Math.abs(a[i][i]);
    for (let r = i + 1; r < n; r++) {
      const candidate = Math.abs(a[r][i]);
      if (candidate > best) {
        best = candidate;
        pivot = r;
      }
    }
    if (best <= 1e-14 || !Number.isFinite(best)) return undefined;
    if (pivot !== i) {
      [a[i], a[pivot]] = [a[pivot], a[i]];
      [b[i], b[pivot]] = [b[pivot], b[i]];
    }
    const diag = a[i][i];
    for (let c = i; c < n; c++) a[i][c] /= diag;
    b[i] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const factor = a[r][i];
      if (factor === 0) continue;
      for (let c = i; c < n; c++) a[r][c] -= factor * a[i][c];
      b[r] -= factor * b[i];
    }
  }
  return b.every(Number.isFinite) ? b : undefined;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

function sampleStd(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const mu = mean(values);
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mu;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (values.length - 1));
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function linearInterpolateAt(xs: readonly number[], ys: readonly number[], targetX: number): number {
  const n = xs.length;
  if (n === 0) return 0;
  if (targetX <= xs[0]) return ys[0];
  if (targetX >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= targetX) lo = mid;
    else hi = mid;
  }
  const dx = xs[hi] - xs[lo];
  if (Math.abs(dx) <= 1e-15) return ys[lo];
  const frac = (targetX - xs[lo]) / dx;
  return ys[lo] + frac * (ys[hi] - ys[lo]);
}

/** Exact sub-grid trapezoidal integral over [lower, upper]. */
export function integrateTrapezoidalWindow(
  xs: readonly number[],
  ys: readonly number[],
  lower: number,
  upper: number,
): number {
  if (xs.length < 2 || upper <= lower) return 0;
  const lo = Math.max(lower, xs[0]);
  const hi = Math.min(upper, xs[xs.length - 1]);
  if (hi <= lo) return 0;
  let area = 0;
  for (let i = 1; i < xs.length; i++) {
    const x0 = xs[i - 1];
    const x1 = xs[i];
    if (x1 <= lo || x0 >= hi) continue;
    const a = Math.max(lo, x0);
    const b = Math.min(hi, x1);
    const dx = x1 - x0;
    if (b <= a || dx <= 1e-15) continue;
    const ya = ys[i - 1] + ((ys[i] - ys[i - 1]) * (a - x0)) / dx;
    const yb = ys[i - 1] + ((ys[i] - ys[i - 1]) * (b - x0)) / dx;
    area += 0.5 * (ya + yb) * (b - a);
  }
  return area;
}

/** Scaled complementary error function erfcx(z) = exp(z^2) * erfc(z) for z >= 0 (Abramowitz & Stegun 7.1.26). */
function erfcxNonNegative(z: number): number {
  if (z <= 0) return 1;
  if (z > 26) {
    // Asymptotic expansion 1 / (sqrt(pi) * z) * (1 - 1/(2 z^2) + 3/(4 z^4))
    const invZ2 = 1 / (z * z);
    return (1 / (Math.sqrt(Math.PI) * z)) * (1 - 0.5 * invZ2 + 0.75 * invZ2 * invZ2);
  }
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return poly;
}

// ============================================================================
// Stage 1 & 2: OpenReadout Multi-Vendor Instrument File Recognizer & Parser
// ============================================================================

function inferModalityFromText(hint: string): SpectrumQuantPayload["modality"] {
  const lower = hint.toLowerCase();
  if (/\bnmr\b|\bppm\b|chemical\s*shift/.test(lower)) return "nmr";
  if (/\braman\b/.test(lower)) return "raman";
  if (/\binfrared\b|\bft-?ir\b|\bir\b|wavenumber|cm-1|cm\^-1/.test(lower)) return "ir";
  if (/\bmass\b|\bm\/z\b|\bms\b/.test(lower)) return "ms";
  if (/\buv-?vis\b|\babsorbance\b.*\bnm\b/.test(lower) && !/\bmin\b|\bretention\b|\bhplc\b/.test(lower)) {
    return "uv-vis";
  }
  return "hplc";
}

function extractWavelengthHeaderTokens(headerLine: string): number[] | undefined {
  const delimiter = headerLine.includes("\t")
    ? "\t"
    : headerLine.includes(";")
      ? ";"
      : ",";
  const parts = headerLine.split(delimiter).map((cell) => cell.trim().replace(/^["']|["']$/g, ""));
  if (parts.length < 5) return undefined;
  const firstLower = parts[0].toLowerCase();
  const firstLooksLikeTime =
    firstLower === "" ||
    /time|rt|ret|min|sec/.test(firstLower) ||
    !Number.isFinite(Number(firstLower));
  if (!firstLooksLikeTime) return undefined;

  const wavelengths: number[] = [];
  for (let i = 1; i < parts.length; i++) {
    const cleaned = parts[i].replace(/\s*nm$/i, "").replace(/^wl[_\s-]*/i, "").trim();
    const wl = Number(cleaned);
    if (!Number.isFinite(wl) || wl < 180 || wl > 950) return undefined;
    wavelengths.push(wl);
  }
  const strictlyOrdered = wavelengths.every((w, idx) => idx === 0 || w > wavelengths[idx - 1]);
  return wavelengths.length >= 4 && strictlyOrdered ? wavelengths : undefined;
}

export function recognizeInstrumentFormat(content: string, fileName = ""): FormatRecognitionResult {
  const normalized = content.replace(/\r\n?/g, "\n");
  const head = normalized.slice(0, 4000);
  const ext = fileName.toLowerCase().split(".").at(-1) ?? "";
  const lines = head
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (ext === "xlsx" || ext === "xls") {
    return {
      vendorFormat: "excel_workbook",
      modality: "hplc",
      confidence: 0.99,
      reason: "Excel workbook extension (.xlsx/.xls)",
    };
  }

  // 1. JCAMP-DX (.jdx / .dx)
  if (
    /^##\s*(?:TITLE|JCAMP-DX|DATA\s*TYPE)=/im.test(head) ||
    ((ext === "jdx" || ext === "dx") && head.includes("##"))
  ) {
    const dataTypeMatch = head.match(/^##\s*DATA\s*TYPE\s*=\s*(.+)$/im);
    const modality = inferModalityFromText(`${fileName} ${dataTypeMatch?.[1] ?? ""}`);
    return {
      vendorFormat: "jcamp_dx",
      modality,
      confidence: 0.99,
      reason: "JCAMP-DX labeled data records (##TITLE / ##JCAMP-DX / ##XYDATA)",
    };
  }

  // 2. ANDI / NetCDF AIA Chromatography ASCII dump
  if (
    /\bnetcdf\b/i.test(head) ||
    /\bordinate_values\b/.test(head) ||
    (/\bactual_sampling_interval\b/.test(head) && /\bactual_delay_time\b/.test(head))
  ) {
    return {
      vendorFormat: "andi_netcdf_ascii",
      modality: "hplc",
      confidence: 0.97,
      reason: "ANDI/AIA NetCDF chromatography variables (ordinate_values / actual_sampling_interval)",
    };
  }

  // 3. Shimadzu LabSolutions ASCII (.txt / .lcd export)
  if (
    /\[(?:LC\s+)?Chromatogram[^\]]*\]/i.test(head) ||
    /\[PDA\s+Multi\s+Chromatogram[^\]]*\]/i.test(head) ||
    (/\[Header\]/i.test(head) && /R\.Time|Interval\(msec\)|LabSolutions|Shimadzu/i.test(head)) ||
    /^R\.Time(?:\s*\(min\))?\tIntensity/im.test(head)
  ) {
    return {
      vendorFormat: "shimadzu_ascii",
      modality: /PDA/i.test(head) ? "hplc-dad" : "hplc",
      confidence: 0.98,
      reason: "Shimadzu LabSolutions section header ([Chromatogram] / R.Time\\tIntensity)",
    };
  }

  // 4. Waters Empower .arw / ASCII export
  if (
    ext === "arw" ||
    (/\bEmpower\b|\bWaters\b/i.test(head) && /SampleName|Channel|Vial|Minutes/i.test(head)) ||
    (/^"?SampleName"?\t/im.test(head) && /^"?Channel"?\t/im.test(head))
  ) {
    return {
      vendorFormat: "waters_empower_ascii",
      modality: /PDA/i.test(head) ? "hplc-dad" : "hplc",
      confidence: 0.96,
      reason: "Waters Empower .arw / ASCII metadata header (SampleName / Channel / Minutes)",
    };
  }

  // 5. Thermo Chromeleon .txt export
  if (
    /\bChromeleon\b/i.test(head) ||
    /^Chromatogram Data:/im.test(head) ||
    /^Time\s*\(min\)\t(?:Step\s*\(s\)\t)?(?:Value|Signal)/im.test(head) ||
    /^Retention Time\s*\[min\]\t/im.test(head)
  ) {
    return {
      vendorFormat: "thermo_chromeleon_txt",
      modality: "hplc",
      confidence: 0.96,
      reason: "Thermo Dionex Chromeleon ASCII header (Chromatogram Data / Time (min)\\tSignal)",
    };
  }

  // 6. Agilent ChemStation PDF text report
  if (
    /(?:Area Percent Report|External Standard Report)/i.test(head) &&
    /RetTime|Acq\.\s*Operator/i.test(head)
  ) {
    return {
      vendorFormat: "agilent_chemstation_pdf",
      modality: "hplc",
      confidence: 0.95,
      reason: "Agilent ChemStation report layout (Area Percent / External Standard Report)",
    };
  }

  // 7. 2D DAD Multi-Wavelength Matrix CSV (Time x Wavelengths 200-400+ nm)
  for (const line of lines.slice(0, 12)) {
    if (line.startsWith("#") || line.startsWith("//")) continue;
    const wls = extractWavelengthHeaderTokens(line);
    if (wls) {
      return {
        vendorFormat: "dad_2d_csv",
        modality: "hplc-dad",
        confidence: 0.98,
        reason: `2D DAD time × wavelength absorbance matrix (${wls.length} wavelengths, ${wls[0]}–${wls[wls.length - 1]} nm)`,
      };
    }
  }

  // 8. Agilent ChemStation .ch / CSV signal export
  if (
    ext === "ch" ||
    /\b(?:Agilent|ChemStation|OpenLab)\b/i.test(head) ||
    /\b(?:DAD1|VWD1|FLD1|RID1)\s+[A-Z],?\s*(?:Sig=|Wavelength=)/i.test(head) ||
    /\.D[\\/]/i.test(head)
  ) {
    return {
      vendorFormat: "agilent_ch_csv",
      modality: /\bDAD1\b/i.test(head) ? "hplc-dad" : "hplc",
      confidence: 0.95,
      reason: "Agilent ChemStation signal markers (DAD1/VWD1 / .D / .ch ASCII export)",
    };
  }

  // 9. Generic XY CSV / TSV
  return {
    vendorFormat: "generic_xy_csv",
    modality: inferModalityFromText(`${fileName} ${head.slice(0, 600)}`),
    confidence: 0.78,
    reason: "Generic two-column XY numeric CSV/TSV spectrum or chromatogram",
  };
}

function parseNumericToken(token: string | undefined): number {
  if (!token) return Number.NaN;
  const trimmed = token.trim().replace(/^["']|["']$/g, "");
  if (!trimmed || /^n\.?a\.?$/i.test(trimmed)) return Number.NaN;
  // Support European decimal comma when no dot is present (e.g. Chromeleon locale export "1,254")
  const normalized =
    trimmed.includes(",") && !trimmed.includes(".") && /^[+-]?\d+,\d+(?:e[+-]?\d+)?$/i.test(trimmed)
      ? trimmed.replace(",", ".")
      : trimmed;
  return Number(normalized);
}

function ensureSortedSeries(
  times: number[],
  values: number[],
  dadRows?: number[][],
): { timeMin: number[]; rawIntensity: number[]; dadRows?: number[][] } {
  const indices = times.map((_, idx) => idx);
  let alreadySorted = true;
  for (let i = 1; i < times.length; i++) {
    if (times[i] < times[i - 1]) {
      alreadySorted = false;
      break;
    }
  }
  if (!alreadySorted) {
    indices.sort((a, b) => times[a] - times[b]);
  }
  return {
    timeMin: indices.map((i) => times[i]),
    rawIntensity: indices.map((i) => values[i]),
    dadRows: dadRows ? indices.map((i) => dadRows[i]) : undefined,
  };
}

function parseJcampDxRun(
  lines: string[],
  baseMeta: Record<string, string>,
): { timeMin: number[]; rawIntensity: number[]; xUnit: string; yUnit: string; warnings: string[] } {
  const warnings: string[] = [];
  let xFactor = 1;
  let yFactor = 1;
  let firstX: number | undefined;
  let lastX: number | undefined;
  let nPoints: number | undefined;
  let deltaX: number | undefined;
  let xUnit = "min";
  let yUnit = "mAU";
  let mode: "none" | "xydata" | "xypoints" = "none";

  const times: number[] = [];
  const intensities: number[] = [];
  const pendingYLines: Array<{ startX: number; ys: number[] }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("$$")) continue;
    if (line.startsWith("##")) {
      const eqIdx = line.indexOf("=");
      const key = (eqIdx >= 0 ? line.slice(2, eqIdx) : line.slice(2)).trim().toUpperCase();
      const val = (eqIdx >= 0 ? line.slice(eqIdx + 1) : "").replace(/\$\$.*$/, "").trim();
      if (key === "END") {
        mode = "none";
        continue;
      }
      if (key === "XYDATA") {
        mode = val.includes("Y..Y") ? "xydata" : "xypoints";
        continue;
      }
      if (key === "XYPOINTS" || key === "PEAK TABLE") {
        mode = "xypoints";
        continue;
      }
      mode = "none";
      baseMeta[key] = val;
      if (key === "XFACTOR") xFactor = Number(val) || 1;
      else if (key === "YFACTOR") yFactor = Number(val) || 1;
      else if (key === "FIRSTX") firstX = Number(val);
      else if (key === "LASTX") lastX = Number(val);
      else if (key === "NPOINTS") nPoints = Number(val);
      else if (key === "DELTAX") deltaX = Number(val);
      else if (key === "XUNITS") xUnit = val || xUnit;
      else if (key === "YUNITS") yUnit = val || yUnit;
      continue;
    }

    if (mode === "xypoints") {
      const pairs = line.replace(/\$\$.*$/, "").split(/[;]+|\s{2,}/);
      if (pairs.length > 1) {
        for (const pair of pairs) {
          const tokens = pair.trim().split(/[\s,]+/).filter(Boolean);
          if (tokens.length >= 2) {
            const x = parseNumericToken(tokens[0]) * xFactor;
            const y = parseNumericToken(tokens[1]) * yFactor;
            if (Number.isFinite(x) && Number.isFinite(y)) {
              times.push(x);
              intensities.push(y);
            }
          }
        }
      } else {
        const tokens = line.replace(/\$\$.*$/, "").trim().split(/[\s,]+/).filter(Boolean);
        for (let k = 0; k + 1 < tokens.length; k += 2) {
          const x = parseNumericToken(tokens[k]) * xFactor;
          const y = parseNumericToken(tokens[k + 1]) * yFactor;
          if (Number.isFinite(x) && Number.isFinite(y)) {
            times.push(x);
            intensities.push(y);
          }
        }
      }
    } else if (mode === "xydata") {
      const clean = line.replace(/\$\$.*$/, "").trim();
      const tokens = clean
        .replace(/([+-])/g, " $1")
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean);
      if (tokens.length >= 2) {
        const startX = parseNumericToken(tokens[0]) * xFactor;
        const ys = tokens.slice(1).map((t) => parseNumericToken(t) * yFactor).filter(Number.isFinite);
        if (Number.isFinite(startX) && ys.length > 0) {
          pendingYLines.push({ startX, ys });
        }
      }
    }
  }

  if (pendingYLines.length > 0) {
    const totalY = pendingYLines.reduce((sum, item) => sum + item.ys.length, 0);
    const inferredDx =
      deltaX !== undefined && Number.isFinite(deltaX)
        ? deltaX
        : firstX !== undefined && lastX !== undefined && (nPoints ?? totalY) > 1
          ? (lastX - firstX) / ((nPoints ?? totalY) - 1)
          : pendingYLines.length > 1 && pendingYLines[0].ys.length > 0
            ? (pendingYLines[1].startX - pendingYLines[0].startX) / pendingYLines[0].ys.length
            : 1;
    for (let idx = 0; idx < pendingYLines.length; idx++) {
      const block = pendingYLines[idx];
      const nextStartX = pendingYLines[idx + 1]?.startX;
      const localDx =
        nextStartX !== undefined && block.ys.length > 0
          ? (nextStartX - block.startX) / block.ys.length
          : inferredDx;
      for (let j = 0; j < block.ys.length; j++) {
        times.push(block.startX + j * localDx);
        intensities.push(block.ys[j]);
      }
    }
  }

  if (/sec/i.test(xUnit)) {
    for (let i = 0; i < times.length; i++) times[i] /= 60;
    xUnit = "min";
    warnings.push("Converted JCAMP-DX XUNITS from seconds to minutes.");
  }

  return { timeMin: times, rawIntensity: intensities, xUnit, yUnit, warnings };
}

function parseAndiNetcdfAsciiRun(
  content: string,
  baseMeta: Record<string, string>,
): { timeMin: number[]; rawIntensity: number[]; xUnit: string; yUnit: string; warnings: string[] } {
  const warnings: string[] = [];
  const grabScalar = (name: string): number | undefined => {
    const match = content.match(new RegExp(`\\b${name}\\s*=\\s*([+-]?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)`, "i"));
    return match ? Number(match[1]) : undefined;
  };
  const grabString = (name: string): string | undefined => {
    const match = content.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]+)"`, "i"));
    return match?.[1]?.trim();
  };

  const sampleName = grabString("sample_name") ?? grabString("experiment_title");
  if (sampleName) baseMeta.sampleName = sampleName;
  const detectorUnit = grabString("detector_unit") ?? "mAU";
  const samplingIntervalSec = grabScalar("actual_sampling_interval") ?? 0.5;
  const delayTimeSec = grabScalar("actual_delay_time") ?? 0;

  const ordMatch = content.match(/\bordinate_values\s*=\s*([\s\S]*?);/i);
  const rtMatch = content.match(/\bretention_time\s*=\s*([\s\S]*?);/i);
  const rawIntensity = ordMatch
    ? ordMatch[1]
        .split(/[\s,]+/)
        .map((t) => parseNumericToken(t))
        .filter(Number.isFinite)
    : [];
  let timeMin: number[] = [];
  if (rtMatch) {
    const rtValues = rtMatch[1]
      .split(/[\s,]+/)
      .map((t) => parseNumericToken(t))
      .filter(Number.isFinite);
    if (rtValues.length === rawIntensity.length) {
      // AIA retention times are in seconds when > 60 for typical runs
      const isSeconds = (rtValues.at(-1) ?? 0) > 90;
      timeMin = isSeconds ? rtValues.map((v) => v / 60) : rtValues;
    }
  }
  if (timeMin.length !== rawIntensity.length) {
    timeMin = rawIntensity.map((_, idx) => (delayTimeSec + idx * samplingIntervalSec) / 60);
  }
  return { timeMin, rawIntensity, xUnit: "min", yUnit: detectorUnit, warnings };
}

function parseShimadzuAsciiRun(
  lines: string[],
  baseMeta: Record<string, string>,
): { timeMin: number[]; rawIntensity: number[]; xUnit: string; yUnit: string; wavelengthNm?: number } {
  let inChromBlock = false;
  let intervalMs: number | undefined;
  let startTimeMin = 0;
  let yUnit = "uV";
  let wavelengthNm: number | undefined;
  const timeMin: number[] = [];
  const rawIntensity: number[] = [];
  const singleColValues: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\[.*\]$/.test(line)) {
      inChromBlock = /Chromatogram/i.test(line);
      baseMeta.section = line;
      continue;
    }
    const kv = line.split(/\t|,(?=\s*[^0-9+-])/);
    if (kv.length >= 2 && !Number.isFinite(parseNumericToken(kv[0]))) {
      const k = kv[0].trim().replace(/^["']|["']$/g, "");
      const v = kv.slice(1).join(" ").trim().replace(/^["']|["']$/g, "");
      baseMeta[k] = v;
      if (/^Interval\(msec\)/i.test(k)) intervalMs = Number(v);
      else if (/^Start Time\(min\)/i.test(k)) startTimeMin = Number(v) || 0;
      else if (/^Intensity Units/i.test(k)) yUnit = v || yUnit;
      else if (/Wavelength/i.test(k)) {
        const wl = Number(v.replace(/[^\d.]/g, ""));
        if (Number.isFinite(wl) && wl > 0) wavelengthNm = wl;
      }
      continue;
    }

    if (inChromBlock || timeMin.length > 0 || /^R\.Time/i.test(line)) {
      if (/^R\.Time/i.test(line)) {
        inChromBlock = true;
        continue;
      }
      const tokens = line.split(/[\t,;]+|\s+/).filter(Boolean);
      if (tokens.length >= 2) {
        const t = parseNumericToken(tokens[0]);
        const y = parseNumericToken(tokens[1]);
        if (Number.isFinite(t) && Number.isFinite(y)) {
          timeMin.push(t);
          rawIntensity.push(y);
        }
      } else if (tokens.length === 1 && inChromBlock) {
        const y = parseNumericToken(tokens[0]);
        if (Number.isFinite(y)) singleColValues.push(y);
      }
    }
  }

  if (timeMin.length === 0 && singleColValues.length > 0) {
    const stepMin = (intervalMs ?? 500) / 60000;
    for (let i = 0; i < singleColValues.length; i++) {
      timeMin.push(startTimeMin + i * stepMin);
      rawIntensity.push(singleColValues[i]);
    }
  }

  return { timeMin, rawIntensity, xUnit: "min", yUnit, wavelengthNm };
}

export function parseInstrumentFile(input: RawInstrumentFileInput): ParsedChromatogramRun {
  const normalized = input.content.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const recognition = recognizeInstrumentFormat(normalized, input.fileName);
  const metadata: Record<string, string> = {
    recognitionReason: recognition.reason,
    recognitionConfidence: recognition.confidence.toFixed(2),
  };
  const warnings: string[] = [];

  let timeMin: number[] = [];
  let rawIntensity: number[] = [];
  let xUnit = "min";
  let yUnit = "mAU";
  let wavelengthNm = input.targetWavelengthNm;
  let dad2d: Dad2DMatrix | undefined;

  if (recognition.vendorFormat === "jcamp_dx") {
    const parsed = parseJcampDxRun(lines, metadata);
    timeMin = parsed.timeMin;
    rawIntensity = parsed.rawIntensity;
    xUnit = parsed.xUnit;
    yUnit = parsed.yUnit;
    warnings.push(...parsed.warnings);
  } else if (recognition.vendorFormat === "andi_netcdf_ascii") {
    const parsed = parseAndiNetcdfAsciiRun(normalized, metadata);
    timeMin = parsed.timeMin;
    rawIntensity = parsed.rawIntensity;
    xUnit = parsed.xUnit;
    yUnit = parsed.yUnit;
    warnings.push(...parsed.warnings);
  } else if (recognition.vendorFormat === "shimadzu_ascii") {
    const parsed = parseShimadzuAsciiRun(lines, metadata);
    timeMin = parsed.timeMin;
    rawIntensity = parsed.rawIntensity;
    xUnit = parsed.xUnit;
    yUnit = parsed.yUnit;
    wavelengthNm = wavelengthNm ?? parsed.wavelengthNm;
  } else if (recognition.vendorFormat === "dad_2d_csv") {
    let wavelengths: number[] | undefined;
    let delimiter = ",";
    const dadRows: number[][] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith("#") || line.startsWith("//")) {
        const kv = line.replace(/^[#/]+\s*/, "").split(/[:=]/);
        if (kv.length >= 2) metadata[kv[0].trim()] = kv.slice(1).join(":").trim();
        continue;
      }
      if (!wavelengths) {
        const detected = extractWavelengthHeaderTokens(line);
        if (detected) {
          wavelengths = detected;
          delimiter = line.includes("\t") ? "\t" : line.includes(";") ? ";" : ",";
          continue;
        }
      }
      if (wavelengths) {
        const cells = line.split(delimiter);
        if (cells.length >= wavelengths.length + 1) {
          const t = parseNumericToken(cells[0]);
          if (!Number.isFinite(t)) continue;
          const row: number[] = [];
          let valid = true;
          for (let j = 0; j < wavelengths.length; j++) {
            const v = parseNumericToken(cells[j + 1]);
            if (!Number.isFinite(v)) {
              valid = false;
              break;
            }
            row.push(v);
          }
          if (valid) {
            timeMin.push(t);
            dadRows.push(row);
          }
        }
      }
    }
    if (wavelengths && dadRows.length > 0) {
      let targetCol = 0;
      if (input.targetWavelengthNm !== undefined) {
        let bestDist = Infinity;
        for (let j = 0; j < wavelengths.length; j++) {
          const dist = Math.abs(wavelengths[j] - input.targetWavelengthNm);
          if (dist < bestDist) {
            bestDist = dist;
            targetCol = j;
          }
        }
      } else {
        // Choose wavelength column with largest dynamic range so peaks are maximally visible;
        // if multiple wavelengths have distinct chromophores, use max-plot across wavelengths if range is similar,
        // or 254 nm / max-dynamic-range channel.
        let bestRange = -Infinity;
        for (let j = 0; j < wavelengths.length; j++) {
          let lo = Infinity;
          let hi = -Infinity;
          for (let r = 0; r < dadRows.length; r++) {
            const val = dadRows[r][j];
            if (val < lo) lo = val;
            if (val > hi) hi = val;
          }
          const span = hi - lo;
          if (span > bestRange) {
            bestRange = span;
            targetCol = j;
          }
        }
      }
      wavelengthNm = wavelengths[targetCol];
      // Extract 1D primary trace as either requested wavelength slice or UV max-plot when no explicit wavelength requested
      rawIntensity =
        input.targetWavelengthNm !== undefined
          ? dadRows.map((row) => row[targetCol])
          : dadRows.map((row) => {
              let maxVal = row[0];
              for (let j = 1; j < row.length; j++) {
                if (row[j] > maxVal) maxVal = row[j];
              }
              return maxVal;
            });
      const sorted = ensureSortedSeries(timeMin, rawIntensity, dadRows);
      timeMin = sorted.timeMin;
      rawIntensity = sorted.rawIntensity;
      dad2d = {
        wavelengthsNm: wavelengths,
        absorbanceMatrix: sorted.dadRows ?? dadRows,
      };
    }
  } else {
    // Agilent ChemStation CSV/.ch, Waters Empower .arw, Thermo Chromeleon .txt, Generic XY CSV/TSV
    let signalColIndex = -1;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith("#") || line.startsWith("//") || line.startsWith(";")) {
        const clean = line.replace(/^[#/;]+\s*/, "");
        const wlMatch = clean.match(/(?:Wavelength|Sig)\s*=\s*(\d+(?:\.\d+)?)/i);
        if (wlMatch && wavelengthNm === undefined) wavelengthNm = Number(wlMatch[1]);
        const kv = clean.split(/[:=]/);
        if (kv.length >= 2) metadata[kv[0].trim()] = kv.slice(1).join(":").trim();
        continue;
      }

      const delimiter = line.includes("\t")
        ? "\t"
        : line.includes(";") && !line.includes(",")
          ? ";"
          : line.includes(",")
            ? ","
            : undefined;
      const tokens = (delimiter ? line.split(delimiter) : line.split(/\s+/))
        .map((cell) => cell.trim().replace(/^["']|["']$/g, ""))
        .filter((cell) => cell.length > 0);

      if (tokens.length >= 2) {
        const firstNum = parseNumericToken(tokens[0]);
        const secondNum = parseNumericToken(tokens[1]);
        const lastNum = parseNumericToken(tokens[tokens.length - 1]);

        if (!Number.isFinite(firstNum)) {
          // Header or key-value metadata line
          if (/^Time|^Minutes|^Retention|^Wavelength|^Wavenumber|^Chemical/i.test(tokens[0])) {
            xUnit = /\(s\)|sec/i.test(tokens[0])
              ? "s"
              : /nm/i.test(tokens[0])
                ? "nm"
                : /cm/i.test(tokens[0])
                  ? "cm^-1"
                  : /ppm/i.test(tokens[0])
                    ? "ppm"
                    : "min";
            // Chromeleon often has Time (min) \t Step (s) \t Value (mAU)
            const valueIdx = tokens.findIndex((t, idx) => idx > 0 && /Value|Signal|Intensity|AU|uV|mAU|Abs/i.test(t));
            signalColIndex = valueIdx >= 1 ? valueIdx : tokens.length > 2 ? tokens.length - 1 : 1;
            const unitHeader = tokens[signalColIndex] ?? tokens[1];
            if (/uV/i.test(unitHeader)) yUnit = "uV";
            else if (/\bAU\b/i.test(unitHeader) && !/mAU/i.test(unitHeader)) yUnit = "AU";
            else if (/mAU/i.test(unitHeader)) yUnit = "mAU";
          } else if (tokens.length === 2) {
            metadata[tokens[0].replace(/:$/, "")] = tokens[1];
            const wlMatch = tokens[1].match(/(\d{3})(?:\.\d+)?\s*nm/i);
            if (wlMatch && wavelengthNm === undefined) wavelengthNm = Number(wlMatch[1]);
          } else {
            const joined = tokens.join(" ");
            const kv = joined.split(/:\s*/);
            if (kv.length >= 2) metadata[kv[0].trim()] = kv.slice(1).join(": ").trim();
          }
          continue;
        }

        const chosenY =
          signalColIndex >= 1 && signalColIndex < tokens.length
            ? parseNumericToken(tokens[signalColIndex])
            : tokens.length >= 3 && Number.isFinite(lastNum) && recognition.vendorFormat === "thermo_chromeleon_txt"
              ? lastNum
              : secondNum;
        if (Number.isFinite(firstNum) && Number.isFinite(chosenY)) {
          timeMin.push(firstNum);
          rawIntensity.push(chosenY);
        }
      }
    }

    if (xUnit === "s") {
      timeMin = timeMin.map((t) => t / 60);
      xUnit = "min";
      warnings.push("Converted retention time column from seconds to minutes.");
    }
  }

  if (timeMin.length < 3 || timeMin.length !== rawIntensity.length) {
    throw new Error(
      `Unable to parse numeric chromatogram/spectrum trace from "${input.fileName}" (${recognition.vendorFormat}: found ${timeMin.length} valid points).`,
    );
  }

  if (!dad2d) {
    const sorted = ensureSortedSeries(timeMin, rawIntensity);
    timeMin = sorted.timeMin;
    rawIntensity = sorted.rawIntensity;
  }

  const inferredName =
    input.sampleName?.trim() ||
    metadata["Sample Name"] ||
    metadata.SampleName ||
    metadata.sampleName ||
    metadata.TITLE ||
    sampleNameFromPath(input.fileName);

  const sampleId = input.sampleId?.trim() || inferredName;
  const replicateGroup = input.replicateGroup?.trim() || hplcSampleStem(sampleId);

  return {
    runId: makeDeterministicId("run", `${input.fileName}:${sampleId}:${timeMin.length}`),
    sampleId,
    sampleName: inferredName,
    sourceFileName: input.fileName,
    vendorFormat: recognition.vendorFormat,
    modality: dad2d ? "hplc-dad" : recognition.modality,
    xUnit,
    yUnit,
    wavelengthNm,
    timeMin,
    rawIntensity,
    dad2d,
    replicateGroup,
    conditionValues: input.conditionValues,
    durationMin: input.durationMin,
    metadata,
    warnings,
  };
}

export function convertInstrumentFile(
  input: RawInstrumentFileInput,
  targetFormat: "json" | "csv",
): ConvertedInstrumentFile {
  const parsed = parseInstrumentFile(input);
  const stem = sampleNameFromPath(input.fileName) || parsed.sampleId || "spectrum-export";

  if (targetFormat === "json") {
    const payload = {
      schema: "openreadout.normalized.v1",
      sampleId: parsed.sampleId,
      sampleName: parsed.sampleName,
      sourceFileName: parsed.sourceFileName,
      vendorFormat: parsed.vendorFormat,
      modality: parsed.modality,
      xUnit: parsed.xUnit,
      yUnit: parsed.yUnit,
      wavelengthNm: parsed.wavelengthNm,
      pointCount: parsed.timeMin.length,
      metadata: parsed.metadata,
      timeMin: parsed.timeMin,
      rawIntensity: parsed.rawIntensity,
      dad2d: parsed.dad2d,
    };
    return {
      parsed,
      targetFormat: "json",
      serialized: JSON.stringify(payload, null, 2),
      mimeType: "application/json",
      suggestedFileName: `${stem}.openreadout.json`,
    };
  }

  const headerComments = [
    `# OpenReadout Normalized Chromatogram/Spectrum CSV`,
    `# SourceFile: ${parsed.sourceFileName}`,
    `# VendorFormat: ${parsed.vendorFormat}`,
    `# SampleId: ${parsed.sampleId}`,
    `# Modality: ${parsed.modality}`,
    `# Units: ${parsed.xUnit}, ${parsed.yUnit}`,
  ];

  if (parsed.dad2d) {
    const wlHeader = parsed.dad2d.wavelengthsNm.map((w) => `${w}nm`).join(",");
    const rows = parsed.timeMin.map(
      (t, idx) => `${t.toFixed(5)},${parsed.dad2d!.absorbanceMatrix[idx].map((v) => v.toFixed(6)).join(",")}`,
    );
    return {
      parsed,
      targetFormat: "csv",
      serialized: [...headerComments, `time_min,${wlHeader}`, ...rows].join("\n"),
      mimeType: "text/csv",
      suggestedFileName: `${stem}.dad2d.normalized.csv`,
    };
  }

  const rows = parsed.timeMin.map((t, idx) => `${t.toFixed(5)},${parsed.rawIntensity[idx].toFixed(6)}`);
  return {
    parsed,
    targetFormat: "csv",
    serialized: [...headerComments, `time_${parsed.xUnit},intensity_${parsed.yUnit}`, ...rows].join("\n"),
    mimeType: "text/csv",
    suggestedFileName: `${stem}.normalized.csv`,
  };
}

// ============================================================================
// Stage 3 & 4: MOCCA2 Preprocessing & Baseline Correction
// ============================================================================

export function savitzkyGolayPreprocess(
  timeMin: readonly number[],
  intensity: readonly number[],
  options: PreprocessingOptions = {},
): {
  smoothed: number[];
  firstDerivative: number[];
  secondDerivative: number[];
} {
  const n = timeMin.length;
  if (n < 5) {
    return {
      smoothed: [...intensity],
      firstDerivative: new Array<number>(n).fill(0),
      secondDerivative: new Array<number>(n).fill(0),
    };
  }

  const requestedOrder = clamp(Math.round(options.sgPolyOrder ?? 3), 2, 4);
  const rawWin = Math.round(options.sgWindowPoints ?? 9);
  if (rawWin <= 1) {
    // Still compute central-difference 1st & 2nd derivatives for peak/shoulder detection
    const d1 = new Array<number>(n).fill(0);
    const d2 = new Array<number>(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
      const dt1 = Math.max(1e-9, timeMin[i] - timeMin[i - 1]);
      const dt2 = Math.max(1e-9, timeMin[i + 1] - timeMin[i]);
      d1[i] = (intensity[i + 1] - intensity[i - 1]) / (dt1 + dt2);
      d2[i] =
        (2 * ((intensity[i + 1] - intensity[i]) / dt2 - (intensity[i] - intensity[i - 1]) / dt1)) /
        (dt1 + dt2);
    }
    return { smoothed: [...intensity], firstDerivative: d1, secondDerivative: d2 };
  }

  let win = rawWin % 2 === 1 ? rawWin : rawWin + 1;
  win = Math.min(win, n % 2 === 1 ? n : n - 1);
  if (win < requestedOrder + 2) {
    win = Math.min(n % 2 === 1 ? n : n - 1, requestedOrder + 2 + ((requestedOrder + 2) % 2 === 0 ? 1 : 0));
  }
  const order = Math.min(requestedOrder, Math.max(2, win - 2));
  const half = Math.floor(win / 2);

  const smoothed = new Array<number>(n).fill(0);
  const firstDerivative = new Array<number>(n).fill(0);
  const secondDerivative = new Array<number>(n).fill(0);
  const m = order + 1;

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, Math.min(n - win, i - half));
    const end = start + win;
    const scale = Math.max(
      1e-9,
      Math.abs(timeMin[start] - timeMin[i]),
      Math.abs(timeMin[end - 1] - timeMin[i]),
    );
    const ata = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const aty = new Array<number>(m).fill(0);

    for (let j = start; j < end; j++) {
      const u = (timeMin[j] - timeMin[i]) / scale;
      const powers = new Array<number>(2 * order + 1);
      powers[0] = 1;
      for (let p = 1; p <= 2 * order; p++) powers[p] = powers[p - 1] * u;
      const yj = intensity[j];
      for (let r = 0; r < m; r++) {
        aty[r] += powers[r] * yj;
        for (let c = 0; c < m; c++) {
          ata[r][c] += powers[r + c];
        }
      }
    }

    const coeffs = solveLinearSystem(ata, aty);
    if (!coeffs) {
      smoothed[i] = intensity[i];
      continue;
    }
    smoothed[i] = coeffs[0];
    firstDerivative[i] = coeffs[1] / scale;
    secondDerivative[i] = order >= 2 ? (2 * coeffs[2]) / (scale * scale) : 0;
  }

  return { smoothed, firstDerivative, secondDerivative };
}

/**
 * Asymmetric Least Squares (AsLS) Whittaker smoothing baseline (Eilers & Boelens 2005).
 * Solves pentadiagonal system (W + lambda * D2^T D2) z = W y iteratively via O(N) banded Cholesky.
 */
function computeAslsBaseline(
  y: readonly number[],
  lambda = 1e5,
  asymmetry = 0.01,
  iterations = 15,
): number[] {
  const n = y.length;
  if (n < 4) return [...y];
  const safeLambda = clamp(lambda, 1, 1e10);
  const p = clamp(asymmetry, 1e-4, 0.49);
  const ridge = 1e-9;

  const weights = new Array<number>(n).fill(1);
  let z = [...y];

  const l0 = new Array<number>(n).fill(0);
  const l1 = new Array<number>(n).fill(0);
  const l2 = new Array<number>(n).fill(0);
  const rhs = new Array<number>(n).fill(0);

  for (let iter = 0; iter < iterations; iter++) {
    const diag = weights.map((w) => w + ridge);
    const off1 = new Array<number>(n).fill(0);
    const off2 = new Array<number>(n).fill(0);

    for (let i = 0; i < n - 2; i++) {
      diag[i] += safeLambda;
      diag[i + 1] += 4 * safeLambda;
      diag[i + 2] += safeLambda;
      off1[i + 1] -= 2 * safeLambda;
      off1[i + 2] -= 2 * safeLambda;
      off2[i + 2] += safeLambda;
    }

    let stable = true;
    for (let i = 0; i < n; i++) {
      l2[i] = i >= 2 ? off2[i] / l0[i - 2] : 0;
      l1[i] = i >= 1 ? (off1[i] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1] : 0;
      const d = diag[i] - l1[i] * l1[i] - l2[i] * l2[i];
      if (d <= 0 || !Number.isFinite(d)) {
        stable = false;
        break;
      }
      l0[i] = Math.sqrt(d);
      rhs[i] =
        (weights[i] * y[i] - (i >= 1 ? l1[i] * rhs[i - 1] : 0) - (i >= 2 ? l2[i] * rhs[i - 2] : 0)) /
        l0[i];
    }

    if (!stable) break;

    const nextZ = new Array<number>(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      nextZ[i] =
        (rhs[i] -
          (i + 1 < n ? l1[i + 1] * nextZ[i + 1] : 0) -
          (i + 2 < n ? l2[i + 2] * nextZ[i + 2] : 0)) /
        l0[i];
    }
    z = nextZ;
    for (let i = 0; i < n; i++) {
      weights[i] = y[i] > z[i] ? p : 1 - p;
    }
  }

  return z;
}

/**
 * SNIP (Statistics-sensitive Non-linear Iterative Peak-clipping) baseline
 * implementing Morhac (2009) decreasing-window clipping with 4th-order curvature preservation.
 */
function computeSnipBaseline(y: readonly number[], maxHalfWindow = 28): number[] {
  const n = y.length;
  if (n < 4) return [...y];
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    if (y[i] < minY) minY = y[i];
    if (y[i] > maxY) maxY = y[i];
  }
  const scale = Math.max(1, maxY - minY);

  // Mild LLS transform scaled to dynamic range so high-dynamic-range peaks clip cleanly without distorting linear drift
  const forward = (val: number): number => {
    const u = Math.max(0, (val - minY) / scale);
    return Math.log1p(Math.log1p(Math.sqrt(u)));
  };
  const inverse = (v: number): number => {
    const s = Math.expm1(Math.expm1(Math.max(0, v)));
    return s * s * scale + minY;
  };

  let work = y.map(forward);
  const m = clamp(Math.round(maxHalfWindow), 2, Math.max(2, Math.floor((n - 1) / 2)));

  for (let w = m; w >= 1; w--) {
    const next = [...work];
    const h = Math.floor(w / 2);
    for (let i = w; i < n - w; i++) {
      const m2 = 0.5 * (work[i - w] + work[i + w]);
      let candidate = m2;
      if (h >= 2 && i - 2 * h >= 0 && i + 2 * h < n) {
        const m4 = (-work[i - 2 * h] + 4 * work[i - h] + 4 * work[i + h] - work[i + 2 * h]) / 6;
        candidate = Math.max(m2, m4);
      }
      if (candidate < work[i]) next[i] = candidate;
    }
    work = next;
  }

  return work.map(inverse);
}

/**
 * Morphological opening (rolling minimum erosion + rolling maximum dilation + gentle smoothing).
 */
function computeRollingMinimumBaseline(y: readonly number[], halfWindow = 30): number[] {
  const n = y.length;
  if (n < 3) return [...y];
  const w = clamp(Math.round(halfWindow), 2, Math.max(2, Math.floor(n / 3)));

  // 1. Erosion (sliding minimum)
  const eroded = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - w);
    const hi = Math.min(n - 1, i + w);
    let minVal = Infinity;
    for (let j = lo; j <= hi; j++) if (y[j] < minVal) minVal = y[j];
    eroded[i] = minVal;
  }

  // 2. Dilation (sliding maximum)
  const opened = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - w);
    const hi = Math.min(n - 1, i + w);
    let maxVal = -Infinity;
    for (let j = lo; j <= hi; j++) if (eroded[j] > maxVal) maxVal = eroded[j];
    opened[i] = maxVal;
  }

  // 3. Gentle boxcar smooth
  const smoothHalf = Math.max(1, Math.floor(w / 3));
  return opened.map((_, i) => {
    const lo = Math.max(0, i - smoothHalf);
    const hi = Math.min(n - 1, i + smoothHalf);
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += opened[j];
    return sum / (hi - lo + 1);
  });
}

function computeLinearBaseline(y: readonly number[]): number[] {
  const n = y.length;
  if (n === 0) return [];
  if (n === 1) return [y[0]];
  const edgeCount = Math.max(1, Math.min(8, Math.floor(n * 0.04)));
  const yStart = median(y.slice(0, edgeCount));
  const yEnd = median(y.slice(n - edgeCount));
  return y.map((_, idx) => yStart + ((yEnd - yStart) * idx) / (n - 1));
}

export function computeBaseline(
  intensity: readonly number[],
  method: BaselineMethod,
  options: BaselineCorrectionOptions = {},
): number[] {
  switch (method) {
    case "asls":
      return computeAslsBaseline(
        intensity,
        options.aslsLambda ?? 1e5,
        options.aslsAsymmetry ?? 0.01,
        options.aslsIterations ?? 15,
      );
    case "snip":
      return computeSnipBaseline(intensity, options.snipHalfWindow ?? 28);
    case "rolling_minimum":
      return computeRollingMinimumBaseline(intensity, options.rollingWindowPoints ?? 30);
    case "linear":
      return computeLinearBaseline(intensity);
    case "none":
    default:
      return new Array<number>(intensity.length).fill(0);
  }
}

export function estimateSignalNoise(signal: readonly number[]): number {
  const n = signal.length;
  if (n < 4) return 1e-6;
  const diffs: number[] = [];
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < n; i++) {
    if (signal[i] < minVal) minVal = signal[i];
    if (signal[i] > maxVal) maxVal = signal[i];
    if (i >= 1) diffs.push(signal[i] - signal[i - 1]);
  }
  const med = median(diffs);
  const absDev = diffs.map((d) => Math.abs(d - med));
  const madSigma = median(absDev) / (0.67448975 * Math.SQRT2);
  const floorSigma = Math.max(1e-6, (maxVal - minVal) * 1e-4);
  return Math.max(madSigma, floorSigma);
}

// ============================================================================
// Stage 5 & 6: MOCCA2 Peak Detection, Integration, Manual Override & DAD Purity
// ============================================================================

interface RawPeakWindow {
  apexIndex: number;
  leftIndex: number;
  rightIndex: number;
  prominence: number;
}

function detectPeakWindows(
  timeMin: readonly number[],
  corrected: readonly number[],
  secondDerivative: readonly number[],
  noiseSigma: number,
  options: PeakDetectionOptions = {},
): RawPeakWindow[] {
  const n = timeMin.length;
  if (n < 5) return [];
  const minSnr = options.minSnr ?? 5;
  const minRelativeHeight = options.minRelativeHeight ?? 0.008;
  const minDistanceMin = options.minPeakDistanceMin ?? 0.05;

  let globalMax = 0;
  for (let i = 0; i < n; i++) if (corrected[i] > globalMax) globalMax = corrected[i];
  if (globalMax <= 0) return [];

  const heightFloor = Math.max(noiseSigma * minSnr, globalMax * minRelativeHeight);

  const candidateIndices: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const y = corrected[i];
    if (y < heightFloor) continue;
    const isLocalMax = y >= corrected[i - 1] && y >= corrected[i + 1] && (y > corrected[i - 1] || y > corrected[i + 1]);
    if (isLocalMax && secondDerivative[i] <= Math.abs(y) * 1e-2) {
      candidateIndices.push(i);
    }
  }

  // Merge candidates closer than minDistanceMin keeping higher apex
  const filteredApices: number[] = [];
  for (const idx of candidateIndices) {
    const prev = filteredApices.at(-1);
    if (prev !== undefined && timeMin[idx] - timeMin[prev] < minDistanceMin) {
      if (corrected[idx] > corrected[prev]) {
        filteredApices[filteredApices.length - 1] = idx;
      }
    } else {
      filteredApices.push(idx);
    }
  }

  // Determine left/right valleys and prominence
  const windows: RawPeakWindow[] = [];
  for (let p = 0; p < filteredApices.length; p++) {
    const apex = filteredApices[p];
    const apexHeight = corrected[apex];
    const touchFloor = Math.max(noiseSigma * 0.5, apexHeight * 0.005);

    const prevApex = p > 0 ? filteredApices[p - 1] : 0;
    const nextApex = p + 1 < filteredApices.length ? filteredApices[p + 1] : n - 1;

    // Walk left until touchFloor or lowest valley before prevApex
    let leftIdx = apex;
    let lowestLeft = apexHeight;
    let lowestLeftIdx = apex;
    for (let i = apex - 1; i >= prevApex; i--) {
      if (corrected[i] <= lowestLeft) {
        lowestLeft = corrected[i];
        lowestLeftIdx = i;
      }
      if (corrected[i] <= touchFloor) {
        leftIdx = i;
        break;
      }
      // Stop if signal rises sharply toward previous peak
      if (p > 0 && corrected[i] > lowestLeft + Math.max(noiseSigma * 2, apexHeight * 0.04)) {
        leftIdx = lowestLeftIdx;
        break;
      }
      leftIdx = lowestLeftIdx;
    }

    // Walk right until touchFloor or lowest valley before nextApex
    let rightIdx = apex;
    let lowestRight = apexHeight;
    let lowestRightIdx = apex;
    for (let i = apex + 1; i <= nextApex; i++) {
      if (corrected[i] <= lowestRight) {
        lowestRight = corrected[i];
        lowestRightIdx = i;
      }
      if (corrected[i] <= touchFloor) {
        rightIdx = i;
        break;
      }
      if (p + 1 < filteredApices.length && corrected[i] > lowestRight + Math.max(noiseSigma * 2, apexHeight * 0.04)) {
        rightIdx = lowestRightIdx;
        break;
      }
      rightIdx = lowestRightIdx;
    }

    const prominence = apexHeight - Math.max(corrected[leftIdx], corrected[rightIdx]);
    if (prominence >= Math.max(noiseSigma * (minSnr * 0.5), globalMax * (minRelativeHeight * 0.5)) && rightIdx > leftIdx) {
      windows.push({ apexIndex: apex, leftIndex: leftIdx, rightIndex: rightIdx, prominence });
    }
  }

  return windows;
}

function computePeakWidthAndAsymmetry(
  timeMin: readonly number[],
  corrected: readonly number[],
  startMin: number,
  endMin: number,
  apexIndex: number,
  apexRt: number,
  height: number,
): { fwhmMin: number; asymmetryFactor: number } {
  if (height <= 0) return { fwhmMin: Math.max(0.02, (endMin - startMin) * 0.35), asymmetryFactor: 1 };

  const findLeftCrossing = (fraction: number): number => {
    const target = height * fraction;
    for (let i = apexIndex; i > 0; i--) {
      if (timeMin[i - 1] < startMin - 1e-9 && corrected[i] > target) break;
      if (corrected[i - 1] <= target && corrected[i] >= target) {
        const dy = corrected[i] - corrected[i - 1];
        const frac = dy > 1e-15 ? (target - corrected[i - 1]) / dy : 0;
        return Math.max(startMin, timeMin[i - 1] + frac * (timeMin[i] - timeMin[i - 1]));
      }
    }
    return startMin;
  };

  const findRightCrossing = (fraction: number): number => {
    const target = height * fraction;
    for (let i = apexIndex; i < timeMin.length - 1; i++) {
      if (timeMin[i + 1] > endMin + 1e-9 && corrected[i] > target) break;
      if (corrected[i + 1] <= target && corrected[i] >= target) {
        const dy = corrected[i] - corrected[i + 1];
        const frac = dy > 1e-15 ? (corrected[i] - target) / dy : 0;
        return Math.min(endMin, timeMin[i] + frac * (timeMin[i + 1] - timeMin[i]));
      }
    }
    return endMin;
  };

  const left50 = findLeftCrossing(0.5);
  const right50 = findRightCrossing(0.5);
  const fwhmMin = Math.max(0.005, right50 - left50);

  // USP Tailing factor T = (a + b) / (2 * a) at 5% height (fallback to 10% when saddle valley truncates 5%)
  const left05 = findLeftCrossing(0.05);
  const right05 = findRightCrossing(0.05);
  let a = apexRt - left05;
  let b = right05 - apexRt;
  if (left05 <= startMin + 1e-6 || right05 >= endMin - 1e-6) {
    const left10 = findLeftCrossing(0.1);
    const right10 = findRightCrossing(0.1);
    a = apexRt - left10;
    b = right10 - apexRt;
  }
  const asymmetryFactor = a > 1e-5 ? clamp((a + b) / (2 * a), 0.25, 8) : 1;
  return { fwhmMin, asymmetryFactor };
}

function cosineSimilarity(u: readonly number[], v: readonly number[]): number {
  let dot = 0;
  let normU = 0;
  let normV = 0;
  for (let i = 0; i < u.length; i++) {
    dot += u[i] * v[i];
    normU += u[i] * u[i];
    normV += v[i] * v[i];
  }
  if (normU <= 1e-18 || normV <= 1e-18) return 1;
  return clamp(dot / Math.sqrt(normU * normV), 0, 1);
}

/**
 * MOCCA2-compatible 2D UV-DAD Peak Purity Assessment:
 * Subtracts linear spectral baseline between peak start and end across all wavelengths,
 * then computes cosine spectral similarity across upslope, apex, and downslope slices.
 */
export function evaluateDadPeakPurity(
  dad2d: Dad2DMatrix,
  timeMin: readonly number[],
  peakId: string,
  startMin: number,
  endMin: number,
  retentionTimeMin: number,
  purityThreshold = 0.985,
): DadPeakSpectraComparison {
  const nWl = dad2d.wavelengthsNm.length;
  const indices: number[] = [];
  for (let i = 0; i < timeMin.length; i++) {
    if (timeMin[i] >= startMin - 1e-9 && timeMin[i] <= endMin + 1e-9) {
      indices.push(i);
    }
  }

  const normalizeMax = (vec: readonly number[]): number[] => {
    let maxAbs = 0;
    for (let j = 0; j < vec.length; j++) if (Math.abs(vec[j]) > maxAbs) maxAbs = Math.abs(vec[j]);
    return maxAbs > 1e-12 ? vec.map((v) => v / maxAbs) : vec.map(() => 0);
  };

  if (indices.length < 3 || nWl === 0) {
    const zeros = new Array<number>(nWl).fill(0);
    return {
      peakId,
      retentionTimeMin,
      wavelengthsNm: [...dad2d.wavelengthsNm],
      upslopeNormalized: zeros,
      apexNormalized: zeros,
      downslopeNormalized: zeros,
      purityIndex: 1,
      isPure: true,
    };
  }

  const firstIdx = indices[0];
  const lastIdx = indices[indices.length - 1];

  // Estimate per-wavelength mobile-phase solvent background using the lower boundary floor
  // (avoids subtracting a co-eluting neighbor's UV spectrum if one peak boundary is an unresolved saddle valley!)
  const solventFloor = new Array<number>(nWl);
  for (let j = 0; j < nWl; j++) {
    solventFloor[j] = Math.min(dad2d.absorbanceMatrix[firstIdx][j], dad2d.absorbanceMatrix[lastIdx][j]);
  }

  // Baseline-subtracted 2D UV spectra across peak window
  const sliceSpectra: Array<{ time: number; vec: number[]; norm: number }> = [];
  let maxNorm = 0;
  let apexLocalIdx = 0;

  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    const row = dad2d.absorbanceMatrix[idx];
    const vec = new Array<number>(nWl);
    let sq = 0;
    for (let j = 0; j < nWl; j++) {
      const val = Math.max(0, row[j] - solventFloor[j]);
      vec[j] = val;
      sq += val * val;
    }
    const norm = Math.sqrt(sq);
    sliceSpectra.push({ time: timeMin[idx], vec, norm });
    if (norm > maxNorm) {
      maxNorm = norm;
      apexLocalIdx = k;
    }
  }

  const apexSpectrum = sliceSpectra[apexLocalIdx].vec;
  const activeThreshold = maxNorm * 0.15;
  const upslopeSum = new Array<number>(nWl).fill(0);
  const downslopeSum = new Array<number>(nWl).fill(0);
  let upCount = 0;
  let downCount = 0;
  const sliceSimilarities: number[] = [];

  for (let k = 0; k < sliceSpectra.length; k++) {
    const item = sliceSpectra[k];
    if (item.norm < activeThreshold) continue;
    sliceSimilarities.push(cosineSimilarity(item.vec, apexSpectrum));
    if (k < apexLocalIdx) {
      for (let j = 0; j < nWl; j++) upslopeSum[j] += item.vec[j] / item.norm;
      upCount++;
    } else if (k > apexLocalIdx) {
      for (let j = 0; j < nWl; j++) downslopeSum[j] += item.vec[j] / item.norm;
      downCount++;
    }
  }

  const upVec = upCount > 0 ? upslopeSum.map((v) => v / upCount) : apexSpectrum;
  const downVec = downCount > 0 ? downslopeSum.map((v) => v / downCount) : apexSpectrum;

  const simUpApex = cosineSimilarity(upVec, apexSpectrum);
  const simDownApex = cosineSimilarity(downVec, apexSpectrum);
  const simUpDown = cosineSimilarity(upVec, downVec);
  const minSliceSim = sliceSimilarities.length > 0 ? Math.min(...sliceSimilarities) : 1;

  // Purity index combines upslope-vs-downslope cosine angle and minimum active-slice similarity
  const purityIndex = Number(
    clamp(Math.min(simUpDown, 0.5 * (simUpApex + simDownApex), 0.5 * (simUpDown + minSliceSim)), 0, 1).toFixed(5),
  );

  return {
    peakId,
    retentionTimeMin,
    wavelengthsNm: [...dad2d.wavelengthsNm],
    upslopeNormalized: normalizeMax(upVec),
    apexNormalized: normalizeMax(apexSpectrum),
    downslopeNormalized: normalizeMax(downVec),
    purityIndex,
    isPure: purityIndex >= purityThreshold,
  };
}

// ============================================================================
// Overlapping Peak Deconvolution (Gaussian & Exponentially Modified Gaussian)
// ============================================================================

function evaluateComponentValue(
  t: number,
  model: DeconvolutionShapeModel,
  amplitude: number,
  center: number,
  sigma: number,
  tau: number,
): number {
  const safeSigma = Math.max(1e-4, sigma);
  if (model === "gaussian" || tau <= safeSigma * 0.08) {
    const z = (t - center) / safeSigma;
    return amplitude * Math.exp(-0.5 * z * z);
  }
  const safeTau = Math.max(safeSigma * 0.08, tau);
  // Compute unnormalized EMG shape at t and normalize by its peak value near center + shift
  const rawEmg = (x: number): number => {
    const arg = (safeSigma / safeTau - (x - center) / safeSigma) / Math.SQRT2;
    const gauss = Math.exp(-0.5 * ((x - center) / safeSigma) ** 2);
    const scale = (safeSigma / safeTau) * Math.sqrt(Math.PI / 2);
    if (arg >= 0) {
      return scale * gauss * erfcxNonNegative(arg);
    }
    const expTerm = 2 * scale * Math.exp(0.5 * (safeSigma / safeTau) ** 2 - (x - center) / safeTau);
    return Math.max(0, expTerm - scale * gauss * erfcxNonNegative(-arg));
  };

  // Approximate mode location of EMG: center + tau * ln(1 + tau/(sigma+tau)) ~ center + 0.45 * min(tau, sigma*2)
  const approxMode = center + Math.min(safeTau * 0.65, safeSigma * 1.4);
  const normRef = Math.max(1e-9, rawEmg(center), rawEmg(approxMode));
  return (amplitude * rawEmg(t)) / normRef;
}

export function deconvolveOverlappingPeak(
  timeMin: readonly number[],
  correctedIntensity: readonly number[],
  request: PeakDeconvolutionRequest,
): PeakDeconvolutionResult {
  const model: DeconvolutionShapeModel = request.model ?? "gaussian";
  const loMin = Math.min(request.startMin, request.endMin);
  const hiMin = Math.max(request.startMin, request.endMin);
  const kCount = clamp(Math.round(request.componentCount ?? 2), 2, 4);
  const maxIter = clamp(Math.round(request.maxIterations ?? 45), 10, 120);

  const timeGrid: number[] = [];
  const observedProfile: number[] = [];
  for (let i = 0; i < timeMin.length; i++) {
    if (timeMin[i] >= loMin - 1e-9 && timeMin[i] <= hiMin + 1e-9) {
      timeGrid.push(timeMin[i]);
      observedProfile.push(Math.max(0, correctedIntensity[i]));
    }
  }

  if (timeGrid.length < kCount * 3) {
    throw new Error(`Deconvolution window [${loMin.toFixed(2)}, ${hiMin.toFixed(2)}] min contains too few data points (${timeGrid.length}).`);
  }

  const span = Math.max(0.02, timeGrid[timeGrid.length - 1] - timeGrid[0]);
  const dtAvg = span / Math.max(1, timeGrid.length - 1);
  const maxObs = Math.max(1e-6, ...observedProfile);

  // Initialize centers from negative minima of smoothed 2nd derivative (inflection/shoulder detector!)
  const sg = savitzkyGolayPreprocess(timeGrid, observedProfile, {
    sgWindowPoints: Math.min(11, timeGrid.length % 2 === 1 ? timeGrid.length : timeGrid.length - 1),
    sgPolyOrder: 3,
  });

  const d2Minima: Array<{ idx: number; depth: number }> = [];
  for (let i = 2; i < timeGrid.length - 2; i++) {
    if (
      observedProfile[i] >= maxObs * 0.06 &&
      sg.secondDerivative[i] < 0 &&
      sg.secondDerivative[i] <= sg.secondDerivative[i - 1] &&
      sg.secondDerivative[i] <= sg.secondDerivative[i + 1]
    ) {
      d2Minima.push({ idx: i, depth: -sg.secondDerivative[i] });
    }
  }
  d2Minima.sort((a, b) => b.depth - a.depth);

  const chosenCenters: number[] = [];
  for (const cand of d2Minima) {
    const tCand = timeGrid[cand.idx];
    if (chosenCenters.every((existing) => Math.abs(existing - tCand) >= span * 0.08)) {
      chosenCenters.push(tCand);
      if (chosenCenters.length === kCount) break;
    }
  }

  // Fill any remaining centers evenly across active core [20%..80%] of weighted window
  if (chosenCenters.length < kCount) {
    let weightedSum = 0;
    let weightTotal = 0;
    for (let i = 0; i < timeGrid.length; i++) {
      weightedSum += timeGrid[i] * observedProfile[i];
      weightTotal += observedProfile[i];
    }
    const centroid = weightTotal > 0 ? weightedSum / weightTotal : 0.5 * (loMin + hiMin);
    const coreHalf = span * 0.24;
    for (let c = 0; c < kCount; c++) {
      if (chosenCenters.length >= kCount) break;
      const frac = kCount === 1 ? 0.5 : c / (kCount - 1);
      const proposed = clamp(centroid - coreHalf + frac * 2 * coreHalf, loMin + dtAvg, hiMin - dtAvg);
      if (chosenCenters.every((e) => Math.abs(e - proposed) > dtAvg * 1.5)) {
        chosenCenters.push(proposed);
      } else {
        chosenCenters.push(loMin + ((c + 1) / (kCount + 1)) * span);
      }
    }
  }
  chosenCenters.sort((a, b) => a - b);

  // Parameter vector per component: [amplitude, center, sigma] (3 params) or [amplitude, center, sigma, tau] (4 params)
  const stride = model === "emg" ? 4 : 3;
  const initSigma = clamp(span / (2.8 * kCount), dtAvg * 1.2, span * 0.4);
  let params: number[] = [];
  for (let c = 0; c < kCount; c++) {
    const center = chosenCenters[c];
    const amp = Math.max(maxObs * 0.15, linearInterpolateAt(timeGrid, observedProfile, center) * 0.82);
    if (model === "emg") {
      params.push(amp, center, initSigma, initSigma * 0.35);
    } else {
      params.push(amp, center, initSigma);
    }
  }

  const clampParams = (vec: readonly number[]): number[] => {
    const out = [...vec];
    for (let c = 0; c < kCount; c++) {
      const base = c * stride;
      out[base] = clamp(out[base], maxObs * 1e-4, maxObs * 2.5);
      out[base + 1] = clamp(out[base + 1], loMin + dtAvg * 0.5, hiMin - dtAvg * 0.5);
      out[base + 2] = clamp(out[base + 2], Math.max(0.008, dtAvg * 0.8), span * 0.55);
      if (stride === 4) {
        out[base + 3] = clamp(out[base + 3], Math.max(0.002, dtAvg * 0.25), span * 0.45);
      }
    }
    return out;
  };

  const evaluateTotal = (vec: readonly number[]): number[] => {
    const nPts = timeGrid.length;
    const sum = new Array<number>(nPts).fill(0);
    for (let c = 0; c < kCount; c++) {
      const base = c * stride;
      const amp = vec[base];
      const mu = vec[base + 1];
      const sig = vec[base + 2];
      const tau = stride === 4 ? vec[base + 3] : 0;
      for (let i = 0; i < nPts; i++) {
        sum[i] += evaluateComponentValue(timeGrid[i], model, amp, mu, sig, tau);
      }
    }
    return sum;
  };

  const sseOf = (pred: readonly number[]): number => {
    let sse = 0;
    for (let i = 0; i < pred.length; i++) {
      const r = observedProfile[i] - pred[i];
      sse += r * r;
    }
    return sse;
  };

  // Damped Levenberg-Marquardt nonlinear least-squares
  let currentPred = evaluateTotal(params);
  let currentSse = sseOf(currentPred);
  let damping = 1e-2;
  const pDim = params.length;
  const nPts = timeGrid.length;

  for (let iter = 0; iter < maxIter; iter++) {
    const residuals = observedProfile.map((obs, i) => obs - currentPred[i]);
    const jac: number[][] = Array.from({ length: nPts }, () => new Array<number>(pDim).fill(0));

    for (let j = 0; j < pDim; j++) {
      const eps = Math.max(1e-5, Math.abs(params[j]) * 1e-4);
      const perturbed = [...params];
      perturbed[j] += eps;
      const predPlus = evaluateTotal(perturbed);
      for (let i = 0; i < nPts; i++) {
        jac[i][j] = (predPlus[i] - currentPred[i]) / eps;
      }
    }

    const jtj = Array.from({ length: pDim }, () => new Array<number>(pDim).fill(0));
    const jtr = new Array<number>(pDim).fill(0);
    for (let i = 0; i < nPts; i++) {
      const row = jac[i];
      const ri = residuals[i];
      for (let r = 0; r < pDim; r++) {
        jtr[r] += row[r] * ri;
        for (let c = r; c < pDim; c++) {
          jtj[r][c] += row[r] * row[c];
        }
      }
    }
    for (let r = 0; r < pDim; r++) {
      for (let c = 0; c < r; c++) jtj[r][c] = jtj[c][r];
      jtj[r][r] += damping * (jtj[r][r] + 1e-3);
    }

    const step = solveLinearSystem(jtj, jtr);
    if (!step) {
      damping *= 5;
      continue;
    }

    const candidateParams = clampParams(params.map((val, idx) => val + step[idx]));
    const candidatePred = evaluateTotal(candidateParams);
    const candidateSse = sseOf(candidatePred);

    if (candidateSse < currentSse) {
      const relImprovement = (currentSse - candidateSse) / Math.max(1e-12, currentSse);
      params = candidateParams;
      currentPred = candidatePred;
      currentSse = candidateSse;
      damping = Math.max(1e-6, damping * 0.45);
      if (relImprovement < 1e-6) break;
    } else {
      damping = Math.min(1e6, damping * 4);
    }
  }

  // Order components by retention center ascending
  const rawComponents: Array<{
    center: number;
    amplitude: number;
    sigma: number;
    tau?: number;
    profile: number[];
    area: number;
  }> = [];

  // Fine grid over [loMin - 0.5*span, hiMin + 0.5*span] for accurate tail area integration
  const fineCount = 240;
  const fineLo = Math.max(0, loMin - 0.35 * span);
  const fineHi = hiMin + 0.45 * span;
  const fineGrid = Array.from({ length: fineCount }, (_, idx) => fineLo + (idx / (fineCount - 1)) * (fineHi - fineLo));

  for (let c = 0; c < kCount; c++) {
    const base = c * stride;
    const amplitude = params[base];
    const center = params[base + 1];
    const sigma = params[base + 2];
    const tau = stride === 4 ? params[base + 3] : undefined;
    const profile = timeGrid.map((t) => evaluateComponentValue(t, model, amplitude, center, sigma, tau ?? 0));
    const fineProfile = fineGrid.map((t) => evaluateComponentValue(t, model, amplitude, center, sigma, tau ?? 0));
    const area = integrateTrapezoidalWindow(fineGrid, fineProfile, fineLo, fineHi);
    rawComponents.push({ center, amplitude, sigma, tau, profile, area });
  }

  rawComponents.sort((a, b) => a.center - b.center);
  const totalCompArea = Math.max(1e-12, rawComponents.reduce((sum, item) => sum + item.area, 0));

  const components: DeconvolvedSubPeak[] = rawComponents.map((comp, idx) => ({
    componentIndex: idx + 1,
    center: Number(comp.center.toFixed(4)),
    amplitude: Number(comp.amplitude.toFixed(4)),
    sigma: Number(comp.sigma.toFixed(4)),
    ...(comp.tau !== undefined ? { tau: Number(comp.tau.toFixed(4)) } : {}),
    area: Number(comp.area.toFixed(4)),
    relativeSharePct: Number(((comp.area / totalCompArea) * 100).toFixed(2)),
  }));

  const obsMean = mean(observedProfile);
  let sst = 0;
  for (let i = 0; i < nPts; i++) sst += (observedProfile[i] - obsMean) ** 2;
  const rSquared = sst > 1e-12 ? clamp(1 - currentSse / sst, 0, 1) : 1;
  const rmse = Math.sqrt(currentSse / Math.max(1, nPts));

  return {
    model,
    windowStartMin: loMin,
    windowEndMin: hiMin,
    components,
    rSquared: Number(rSquared.toFixed(5)),
    rmse: Number(rmse.toFixed(5)),
    timeGrid,
    observedProfile,
    fittedEnvelope: currentPred,
    componentProfiles: rawComponents.map((c) => c.profile),
  };
}

// ============================================================================
// Single-Run Full MOCCA2 Processing (Stages 3..6)
// ============================================================================

export function processChromatogramRun(
  parsed: ParsedChromatogramRun,
  options: {
    baselineMethod?: BaselineMethod;
    baselineOptions?: BaselineCorrectionOptions;
    preprocessingOptions?: PreprocessingOptions;
    peakDetectionOptions?: PeakDetectionOptions;
    manualOverrides?: ManualIntegrationOverride[];
    deconvolutionRequests?: PeakDeconvolutionRequest[];
    autoDeconvolveImpurePeaks?: boolean;
  } = {},
): ProcessedChromatogramRun {
  const baselineMethod = options.baselineMethod ?? "asls";
  const purityThreshold = options.peakDetectionOptions?.dadPurityThreshold ?? 0.985;

  // Stage 3: Savitzky-Golay smoothing
  const sgRaw = savitzkyGolayPreprocess(parsed.timeMin, parsed.rawIntensity, options.preprocessingOptions);
  // Stage 4: Baseline estimation on smoothed trace
  const baseline = computeBaseline(sgRaw.smoothed, baselineMethod, options.baselineOptions);
  const correctedIntensity = sgRaw.smoothed.map((val, idx) => Math.max(0, val - baseline[idx]));
  const sgCorrected = savitzkyGolayPreprocess(parsed.timeMin, correctedIntensity, {
    sgWindowPoints: options.preprocessingOptions?.sgWindowPoints ?? 7,
    sgPolyOrder: options.preprocessingOptions?.sgPolyOrder ?? 3,
  });
  const noiseSigma = estimateSignalNoise(correctedIntensity);

  // Stage 5: Auto Peak Detection
  const detectedWindows = detectPeakWindows(
    parsed.timeMin,
    correctedIntensity,
    sgCorrected.secondDerivative,
    noiseSigma,
    options.peakDetectionOptions,
  );

  interface MutablePeakEntry {
    peakId: string;
    startMin: number;
    endMin: number;
    manualIntegration: boolean;
    compoundName?: string;
    compoundRole?: UnifiedChromatogramPeak["compoundRole"];
  }

  const entries: MutablePeakEntry[] = detectedWindows.map((win, idx) => ({
    peakId: `${parsed.sampleId}-P${idx + 1}`,
    startMin: parsed.timeMin[win.leftIndex],
    endMin: parsed.timeMin[win.rightIndex],
    manualIntegration: false,
  }));

  // Apply manual integration overrides applicable to this sample
  const applicableOverrides = (options.manualOverrides ?? []).filter(
    (ov) => !ov.sampleId || ov.sampleId === parsed.sampleId,
  );
  for (const ov of applicableOverrides) {
    const lo = clamp(Math.min(ov.startMin, ov.endMin), parsed.timeMin[0], parsed.timeMin[parsed.timeMin.length - 1]);
    const hi = clamp(Math.max(ov.startMin, ov.endMin), parsed.timeMin[0], parsed.timeMin[parsed.timeMin.length - 1]);
    if (hi <= lo + 1e-5) continue;

    let target = ov.peakId ? entries.find((e) => e.peakId === ov.peakId) : undefined;
    if (!target && !ov.peakId) {
      target = entries.find((e) => {
        const overlap = Math.min(e.endMin, hi) - Math.max(e.startMin, lo);
        return overlap > 0.25 * Math.min(e.endMin - e.startMin, hi - lo);
      });
    }
    if (target) {
      target.startMin = lo;
      target.endMin = hi;
      target.manualIntegration = true;
      if (ov.compoundName !== undefined) target.compoundName = ov.compoundName;
      if (ov.compoundRole !== undefined) target.compoundRole = ov.compoundRole;
    } else {
      entries.push({
        peakId: ov.peakId ?? `${parsed.sampleId}-PM${entries.length + 1}`,
        startMin: lo,
        endMin: hi,
        manualIntegration: true,
        compoundName: ov.compoundName,
        compoundRole: ov.compoundRole,
      });
    }
  }

  // Stage 6: Peak Integration, USP Metrics & DAD Peak Purity
  const dadComparisons: Record<string, DadPeakSpectraComparison> = {};
  const deconvolutions: Record<string, PeakDeconvolutionResult> = {};

  const builtPeaks: UnifiedChromatogramPeak[] = [];
  for (const entry of entries) {
    // Find apex inside [entry.startMin, entry.endMin]
    let apexIdx = 0;
    let bestH = -Infinity;
    for (let i = 0; i < parsed.timeMin.length; i++) {
      const t = parsed.timeMin[i];
      if (t >= entry.startMin - 1e-9 && t <= entry.endMin + 1e-9) {
        if (correctedIntensity[i] > bestH) {
          bestH = correctedIntensity[i];
          apexIdx = i;
        }
      }
    }
    if (bestH < 0) continue;

    // Parabolic 3-point sub-sample apex refinement
    let refinedRt = parsed.timeMin[apexIdx];
    let refinedHeight = correctedIntensity[apexIdx];
    if (apexIdx > 0 && apexIdx < parsed.timeMin.length - 1) {
      const yPrev = correctedIntensity[apexIdx - 1];
      const yCurr = correctedIntensity[apexIdx];
      const yNext = correctedIntensity[apexIdx + 1];
      const denom = yPrev - 2 * yCurr + yNext;
      if (Math.abs(denom) > 1e-12 && yCurr >= yPrev && yCurr >= yNext) {
        const delta = clamp((0.5 * (yPrev - yNext)) / denom, -0.5, 0.5);
        const dt = 0.5 * (parsed.timeMin[apexIdx + 1] - parsed.timeMin[apexIdx - 1]);
        refinedRt = clamp(parsed.timeMin[apexIdx] + delta * dt, entry.startMin, entry.endMin);
        refinedHeight = Math.max(yCurr, yCurr - 0.25 * (yPrev - yNext) * delta);
      }
    }

    const apexRaw = linearInterpolateAt(parsed.timeMin, parsed.rawIntensity, refinedRt);
    const area = integrateTrapezoidalWindow(parsed.timeMin, correctedIntensity, entry.startMin, entry.endMin);
    const { fwhmMin, asymmetryFactor } = computePeakWidthAndAsymmetry(
      parsed.timeMin,
      correctedIntensity,
      entry.startMin,
      entry.endMin,
      apexIdx,
      refinedRt,
      refinedHeight,
    );
    const theoreticalPlatesN = Math.round(5.545 * (refinedRt / Math.max(0.005, fwhmMin)) ** 2);

    let peakPurityIndex: number | undefined;
    let peakPurityPure: boolean | undefined;
    if (parsed.dad2d) {
      const dadEval = evaluateDadPeakPurity(
        parsed.dad2d,
        parsed.timeMin,
        entry.peakId,
        entry.startMin,
        entry.endMin,
        refinedRt,
        purityThreshold,
      );
      dadComparisons[entry.peakId] = dadEval;
      peakPurityIndex = dadEval.purityIndex;
      peakPurityPure = dadEval.isPure;
    }

    builtPeaks.push({
      peakId: entry.peakId,
      retentionTimeMin: Number(refinedRt.toFixed(4)),
      startMin: Number(entry.startMin.toFixed(4)),
      endMin: Number(entry.endMin.toFixed(4)),
      apexIntensity: Number(apexRaw.toFixed(4)),
      heightAboveBaseline: Number(refinedHeight.toFixed(4)),
      area: Number(area.toFixed(4)),
      areaPct: 0,
      fwhmMin: Number(fwhmMin.toFixed(4)),
      asymmetryFactor: Number(asymmetryFactor.toFixed(3)),
      theoreticalPlatesN,
      ...(peakPurityIndex !== undefined ? { peakPurityIndex, peakPurityPure } : {}),
      ...(entry.manualIntegration ? { manualIntegration: true } : {}),
      ...(entry.compoundName ? { compoundName: entry.compoundName } : {}),
      ...(entry.compoundRole ? { compoundRole: entry.compoundRole } : {}),
    });
  }

  // Sort peaks by retention time ascending, normalize Area%, and compute USP Resolution Rs
  builtPeaks.sort((a, b) => a.retentionTimeMin - b.retentionTimeMin);
  const totalArea = builtPeaks.reduce((sum, p) => sum + p.area, 0);
  for (let i = 0; i < builtPeaks.length; i++) {
    builtPeaks[i].areaPct = totalArea > 1e-12 ? Number(((builtPeaks[i].area / totalArea) * 100).toFixed(3)) : 0;
    if (i > 0) {
      const prev = builtPeaks[i - 1];
      const curr = builtPeaks[i];
      const denom = prev.fwhmMin + curr.fwhmMin;
      if (denom > 1e-6) {
        curr.resolutionRs = Number(((1.18 * (curr.retentionTimeMin - prev.retentionTimeMin)) / denom).toFixed(3));
      }
    }
  }

  // Explicit or auto-impure overlapping peak deconvolution
  const applicableDeconvs = [...(options.deconvolutionRequests ?? [])].filter(
    (req) => !req.sampleId || req.sampleId === parsed.sampleId,
  );
  if (options.autoDeconvolveImpurePeaks) {
    for (const pk of builtPeaks) {
      if (pk.peakPurityPure === false && !applicableDeconvs.some((r) => r.peakId === pk.peakId)) {
        applicableDeconvs.push({
          sampleId: parsed.sampleId,
          peakId: pk.peakId,
          startMin: pk.startMin,
          endMin: pk.endMin,
          model: "gaussian",
          componentCount: 2,
        });
      }
    }
  }

  for (const req of applicableDeconvs) {
    try {
      const deconv = deconvolveOverlappingPeak(parsed.timeMin, correctedIntensity, req);
      const targetPeak = req.peakId
        ? builtPeaks.find((p) => p.peakId === req.peakId)
        : builtPeaks.find(
            (p) => p.retentionTimeMin >= deconv.windowStartMin && p.retentionTimeMin <= deconv.windowEndMin,
          );
      if (targetPeak) {
        targetPeak.deconvolvedComponents = deconv.components;
        deconvolutions[targetPeak.peakId] = deconv;
      } else {
        deconvolutions[`window-${deconv.windowStartMin.toFixed(2)}`] = deconv;
      }
    } catch {
      // Keep non-deconvolved peak intact if window has too few points
    }
  }

  return {
    parsed,
    smoothedIntensity: sgRaw.smoothed,
    baseline,
    correctedIntensity,
    firstDerivative: sgCorrected.firstDerivative,
    secondDerivative: sgCorrected.secondDerivative,
    noiseSigma,
    peaks: builtPeaks,
    deconvolutions,
    dadComparisons,
  };
}

// ============================================================================
// Stage 7, 8 & 9: Calibration Regression (External & Internal Standard) & Quantification
// ============================================================================

export function fitCalibrationModel(input: CalibrationFitInput): CalibrationModelRecord {
  const validPoints = input.points.filter(
    (pt) => Number.isFinite(pt.concentration) && pt.concentration >= 0 && Number.isFinite(pt.response) && pt.response >= 0,
  );
  const distinctX = new Set(validPoints.map((pt) => pt.concentration));
  if (validPoints.length < 3 || distinctX.size < 2) {
    throw new Error(`Calibration for "${input.analyteName}" requires at least 3 valid points across >= 2 concentrations.`);
  }

  const weighting: CalibrationWeighting = input.weighting ?? "ordinary";
  const weights = validPoints.map((pt) => {
    if (weighting === "1/x") return 1 / Math.max(1e-6, pt.concentration);
    if (weighting === "1/x2") return 1 / Math.max(1e-6, pt.concentration) ** 2;
    return 1;
  });

  const wSum = weights.reduce((s, w) => s + w, 0);
  const xBar = validPoints.reduce((s, pt, i) => s + weights[i] * pt.concentration, 0) / wSum;
  const yBar = validPoints.reduce((s, pt, i) => s + weights[i] * pt.response, 0) / wSum;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < validPoints.length; i++) {
    const dx = validPoints[i].concentration - xBar;
    const dy = validPoints[i].response - yBar;
    sxx += weights[i] * dx * dx;
    sxy += weights[i] * dx * dy;
    syy += weights[i] * dy * dy;
  }

  if (sxx <= 1e-15 || sxy <= 0) {
    throw new Error(`Calibration for "${input.analyteName}" must have a positive linear slope.`);
  }

  const slope = sxy / sxx;
  const intercept = yBar - slope * xBar;

  let weightedSse = 0;
  let unweightedSse = 0;
  const unweightedYMean = mean(validPoints.map((p) => p.response));
  let unweightedSyy = 0;
  for (let i = 0; i < validPoints.length; i++) {
    const pred = slope * validPoints[i].concentration + intercept;
    const res = validPoints[i].response - pred;
    weightedSse += weights[i] * res * res;
    unweightedSse += res * res;
    unweightedSyy += (validPoints[i].response - unweightedYMean) ** 2;
  }

  const rSquared =
    weighting === "ordinary"
      ? syy > 1e-15
        ? clamp(1 - weightedSse / syy, 0, 1)
        : 1
      : unweightedSyy > 1e-15
        ? clamp(1 - unweightedSse / unweightedSyy, 0, 1)
        : 1;

  const dof = Math.max(1, validPoints.length - 2);
  const residualSd = Math.sqrt(unweightedSse / dof);
  const lod = (3.3 * residualSd) / slope;
  const loq = (10 * residualSd) / slope;

  return {
    analyteName: input.analyteName.trim(),
    mode: input.mode,
    ...(input.internalStandardName ? { internalStandardName: input.internalStandardName.trim() } : {}),
    retentionTimeTargetMin: input.retentionTimeTargetMin,
    toleranceMin: input.toleranceMin ?? 0.12,
    slope: Number(slope.toFixed(6)),
    intercept: Number(intercept.toFixed(6)),
    rSquared: Number(rSquared.toFixed(6)),
    lodMgMl: Number(lod.toFixed(6)),
    loqMgMl: Number(loq.toFixed(6)),
    unit: input.unit ?? "mg/mL",
    ...(input.molecularWeight !== undefined ? { molecularWeight: input.molecularWeight } : {}),
    ...(input.stoichiometricCoeff !== undefined ? { stoichiometricCoeff: input.stoichiometricCoeff } : {}),
    points: validPoints.map((pt) => ({ ...pt })),
  };
}

function inferCompoundRoleFromName(
  name: string,
  cal: CalibrationModelRecord,
): UnifiedChromatogramPeak["compoundRole"] {
  const key = compoundKey(name);
  if (cal.mode === "internal_standard" && cal.internalStandardName && compoundKey(cal.internalStandardName) === key) {
    return "internal_standard";
  }
  if (/benzophenone|二苯甲酮|\bhmf\b|substrate|底物|bromide|aryl\s*halide/i.test(name)) return "substrate";
  if (/benzopinacol|频哪醇|嚬哪醇|byproduct|副产物|\bffca\b|\bhmfca\b/i.test(name)) return "byproduct";
  if (/biphenyl|联苯|internal|内标|\bis\b/i.test(name)) return "internal_standard";
  return "product";
}

function quantifySingleProcessedRun(
  run: ProcessedChromatogramRun,
  calibrations: readonly CalibrationModelRecord[],
  reactionContext: ReactionQuantContext = {},
): SpectrumSampleQuantRecord {
  const qcWarnings = [...run.parsed.warnings];
  const peaks: UnifiedChromatogramPeak[] = run.peaks.map((pk) => ({
    ...pk,
    ...(pk.deconvolvedComponents ? { deconvolvedComponents: pk.deconvolvedComponents.map((c) => ({ ...c })) } : {}),
  }));

  for (const pk of peaks) {
    if (pk.peakPurityPure === false) {
      qcWarnings.push(
        `Peak ${pk.peakId} (${pk.retentionTimeMin.toFixed(2)} min) DAD peak purity index ${pk.peakPurityIndex?.toFixed(3)} < 0.985 indicates co-elution.`,
      );
    }
  }

  // Locate internal standard peak(s) when any calibration uses internal_standard mode
  const isCalibrations = calibrations.filter((c) => c.mode === "internal_standard");
  const isNames = new Set(
    isCalibrations
      .filter((c) => c.internalStandardName)
      .map((c) => compoundKey(c.internalStandardName!)),
  );
  for (const pk of peaks) {
    if (pk.compoundName && isNames.has(compoundKey(pk.compoundName))) {
      pk.compoundRole = "internal_standard";
    }
  }
  if (
    isCalibrations.length > 0 &&
    reactionContext.internalStandardRetentionMin !== undefined &&
    !peaks.some((pk) => pk.compoundRole === "internal_standard")
  ) {
    const isTarget = reactionContext.internalStandardRetentionMin;
    const isTol = reactionContext.internalStandardToleranceMin ?? 0.15;
    const isCandidates = peaks
      .filter((pk) => Math.abs(pk.retentionTimeMin - isTarget) <= isTol + 1e-9)
      .sort((a, b) => Math.abs(a.retentionTimeMin - isTarget) - Math.abs(b.retentionTimeMin - isTarget));
    if (isCandidates[0]) {
      isCandidates[0].compoundRole = "internal_standard";
      isCandidates[0].compoundName ??= isCalibrations[0].internalStandardName ?? "Internal Standard";
    }
  }

  // Match calibration models to peaks by retention time window (or existing manual compoundName)
  for (const cal of calibrations) {
    const win = retentionWindow(cal.retentionTimeTargetMin, cal.toleranceMin || 0.12, cal.toleranceMin);
    let matchedPeak = peaks.find(
      (pk) => pk.compoundName && compoundKey(pk.compoundName) === compoundKey(cal.analyteName),
    );
    if (!matchedPeak) {
      const candidates = peaks.filter(
        (pk) => Math.abs(pk.retentionTimeMin - cal.retentionTimeTargetMin) <= win + 1e-9,
      );
      if (candidates.length > 0) {
        candidates.sort(
          (a, b) =>
            Math.abs(a.retentionTimeMin - cal.retentionTimeTargetMin) -
            Math.abs(b.retentionTimeMin - cal.retentionTimeTargetMin),
        );
        matchedPeak = candidates[0];
      }
    }
    if (!matchedPeak) continue;

    if (!matchedPeak.compoundName) matchedPeak.compoundName = cal.analyteName;
    if (!matchedPeak.compoundRole || matchedPeak.compoundRole === "unknown") {
      matchedPeak.compoundRole = inferCompoundRoleFromName(cal.analyteName, cal);
    }

    if (cal.slope <= 0) continue;

    let responseValue = matchedPeak.area;
    let isConcMultiplier = 1;
    if (cal.mode === "internal_standard") {
      const isPeak = peaks.find(
        (pk) =>
          pk.compoundRole === "internal_standard" ||
          (cal.internalStandardName && pk.compoundName && compoundKey(pk.compoundName) === compoundKey(cal.internalStandardName)),
      );
      if (!isPeak || isPeak.area <= 0) {
        qcWarnings.push(
          `Internal standard "${cal.internalStandardName ?? "IS"}" peak not detected for ${cal.analyteName}.`,
        );
        continue;
      }
      responseValue = matchedPeak.area / isPeak.area;
      isConcMultiplier = reactionContext.internalStandardConcentration ?? 1;
    }

    const rawConc = ((responseValue - cal.intercept) / cal.slope) * isConcMultiplier;
    const clampedConc = rawConc < 0 && Math.abs(rawConc) <= (cal.loqMgMl ?? 0.05) ? 0 : Math.max(0, rawConc);
    if (rawConc < -(cal.loqMgMl ?? 0.05)) {
      qcWarnings.push(`${cal.analyteName} back-calculated concentration (${rawConc.toFixed(4)} ${cal.unit}) below zero.`);
    }

    if (cal.unit === "mg/mL") {
      matchedPeak.calibratedConcentrationMgMl = Number(clampedConc.toFixed(5));
      if (cal.molecularWeight && cal.molecularWeight > 0) {
        // mg/mL == g/L -> divide by MW (g/mol) * 1000 => mmol/L
        matchedPeak.calibratedConcentrationMmolL = Number(((clampedConc / cal.molecularWeight) * 1000).toFixed(5));
      }
    } else {
      matchedPeak.calibratedConcentrationMmolL = Number(clampedConc.toFixed(5));
      if (cal.molecularWeight && cal.molecularWeight > 0) {
        matchedPeak.calibratedConcentrationMgMl = Number(((clampedConc * cal.molecularWeight) / 1000).toFixed(5));
      }
    }
  }

  // Reaction stoichiometry metrics (Conversion %, Yield %, Selectivity %, Mass Balance %)
  const dilution = reactionContext.dilutionFactor ?? 1;
  const volumeMl = reactionContext.reactionVolumeMl;
  const initMmol = reactionContext.initialSubstrateMmol;

  const amountMmolOf = (pk: UnifiedChromatogramPeak, cal?: CalibrationModelRecord): number | undefined => {
    if (volumeMl === undefined || volumeMl <= 0) return undefined;
    if (pk.calibratedConcentrationMmolL !== undefined) {
      // mmol/L * dilution * (volumeMl / 1000 L)
      return pk.calibratedConcentrationMmolL * dilution * (volumeMl / 1000);
    }
    const mw = cal?.molecularWeight;
    if (pk.calibratedConcentrationMgMl !== undefined && mw && mw > 0) {
      const massMg = pk.calibratedConcentrationMgMl * dilution * volumeMl;
      return massMg / mw;
    }
    return undefined;
  };

  const calByCompound = new Map<string, CalibrationModelRecord>();
  for (const cal of calibrations) calByCompound.set(compoundKey(cal.analyteName), cal);

  const substratePeak = peaks.find((p) => p.compoundRole === "substrate");
  const substrateMmol = substratePeak
    ? amountMmolOf(substratePeak, substratePeak.compoundName ? calByCompound.get(compoundKey(substratePeak.compoundName)) : undefined)
    : undefined;

  let conversionPct: number | undefined;
  let consumedMmol: number | undefined;
  if (initMmol && initMmol > 0 && substrateMmol !== undefined) {
    consumedMmol = Math.max(0, initMmol - substrateMmol);
    conversionPct = Number(clamp((consumedMmol / initMmol) * 100, 0, 100).toFixed(2));
    substratePeak!.conversionPct = conversionPct;
  }

  let primaryProductYieldPct: number | undefined;
  let primaryProductSelectivityPct: number | undefined;
  let totalProductEquivMmol = 0;

  for (const pk of peaks) {
    if (pk.compoundRole !== "product" && pk.compoundRole !== "byproduct") continue;
    const cal = pk.compoundName ? calByCompound.get(compoundKey(pk.compoundName)) : undefined;
    const mmol = amountMmolOf(pk, cal);
    if (mmol === undefined || !initMmol || initMmol <= 0) continue;
    const stoich = cal?.stoichiometricCoeff && cal.stoichiometricCoeff > 0 ? cal.stoichiometricCoeff : 1;
    const equivMmol = mmol / stoich;
    totalProductEquivMmol += equivMmol;
    const yPct = Number(((equivMmol / initMmol) * 100).toFixed(2));
    pk.yieldPct = yPct;
    if (consumedMmol !== undefined && consumedMmol > 1e-9) {
      pk.selectivityPct = Number(clamp((equivMmol / consumedMmol) * 100, 0, 100).toFixed(2));
    }
    if (pk.compoundRole === "product" && (primaryProductYieldPct === undefined || yPct > primaryProductYieldPct)) {
      primaryProductYieldPct = yPct;
      primaryProductSelectivityPct = pk.selectivityPct;
    }
  }

  // Fallback Area%-based purity/selectivity when reaction stoichiometry is not configured
  const productAreaPctSum = peaks
    .filter((p) => p.compoundRole === "product")
    .reduce((sum, p) => sum + p.areaPct, 0);
  const maxPeakAreaPct = peaks.length > 0 ? Math.max(...peaks.map((p) => p.areaPct)) : undefined;
  const purityPct = Number((productAreaPctSum > 0 ? productAreaPctSum : (maxPeakAreaPct ?? 0)).toFixed(2));

  if (primaryProductSelectivityPct === undefined && totalProductEquivMmol > 1e-9 && initMmol && initMmol > 0) {
    const bestProd = peaks
      .filter((p) => p.compoundRole === "product" && p.yieldPct !== undefined)
      .sort((a, b) => (b.yieldPct ?? 0) - (a.yieldPct ?? 0))[0];
    if (bestProd?.yieldPct !== undefined) {
      const totalProdYield = (totalProductEquivMmol / initMmol) * 100;
      primaryProductSelectivityPct =
        totalProdYield > 1e-6 ? Number(clamp((bestProd.yieldPct / totalProdYield) * 100, 0, 100).toFixed(2)) : undefined;
    }
  }

  const massBalancePct =
    initMmol && initMmol > 0 && (substrateMmol !== undefined || totalProductEquivMmol > 0)
      ? Number(((( (substrateMmol ?? 0) + totalProductEquivMmol) / initMmol) * 100).toFixed(2))
      : undefined;

  return {
    sampleId: run.parsed.sampleId,
    sampleName: run.parsed.sampleName,
    sourceFileName: run.parsed.sourceFileName,
    vendorFormat: run.parsed.vendorFormat,
    ...(run.parsed.replicateGroup ? { replicateGroup: run.parsed.replicateGroup } : {}),
    ...(run.parsed.conditionValues ? { conditionValues: { ...run.parsed.conditionValues } } : {}),
    peaks,
    metrics: {
      ...(primaryProductYieldPct !== undefined ? { yieldPct: primaryProductYieldPct } : {}),
      ...(primaryProductSelectivityPct !== undefined ? { selectivityPct: primaryProductSelectivityPct } : {}),
      ...(conversionPct !== undefined ? { conversionPct } : {}),
      ...(massBalancePct !== undefined ? { massBalancePct } : {}),
      ...(run.parsed.durationMin !== undefined ? { durationMin: run.parsed.durationMin } : {}),
      ...(peaks.length > 0 ? { purityPct } : {}),
    },
    qcWarnings,
  };
}

// ============================================================================
// Stage 10: Batch Replicate RSD% & Grubbs / Z-Score Outlier Analysis
// ============================================================================

/** Two-sided alpha=0.05 Grubbs critical values G_crit(n) for n = 3..20 (NIST Engineering Statistics Handbook). */
const GRUBBS_CRITICAL_005: Readonly<Record<number, number>> = {
  3: 1.1543,
  4: 1.4812,
  5: 1.715,
  6: 1.8871,
  7: 2.02,
  8: 2.1266,
  9: 2.215,
  10: 2.29,
  11: 2.3547,
  12: 2.4116,
  13: 2.462,
  14: 2.5073,
  15: 2.5483,
  16: 2.5857,
  17: 2.62,
  18: 2.6516,
  19: 2.6809,
  20: 2.7082,
};

function grubbsCritical005(n: number): number {
  if (n <= 2) return Infinity;
  if (GRUBBS_CRITICAL_005[n]) return GRUBBS_CRITICAL_005[n];
  return 2.75;
}

export function evaluateBatchOutliersAndReplicates(
  samples: SpectrumSampleQuantRecord[],
  zThreshold = 2.0,
): {
  samples: SpectrumSampleQuantRecord[];
  replicateSummaries: ReplicateGroupSummary[];
  batchWarnings: string[];
} {
  const batchWarnings: string[] = [];
  const cloned = samples.map((s) => ({
    ...s,
    qcWarnings: [...s.qcWarnings],
  }));

  const pickPrimaryMetric = (s: SpectrumSampleQuantRecord): number | undefined =>
    s.metrics.yieldPct ?? s.metrics.purityPct ?? s.metrics.conversionPct;

  // Group by explicit replicateGroup when >= 3 replicates share a group; otherwise evaluate across batch
  const byGroup = new Map<string, SpectrumSampleQuantRecord[]>();
  for (const s of cloned) {
    const g = s.replicateGroup?.trim() || "__ungrouped__";
    const list = byGroup.get(g) ?? [];
    list.push(s);
    byGroup.set(g, list);
  }

  const replicateSummaries: ReplicateGroupSummary[] = [];

  for (const [groupName, members] of byGroup) {
    if (groupName === "__ungrouped__" && byGroup.size > 1 && members.length < 3) continue;
    const yieldVals = members.map((m) => m.metrics.yieldPct).filter((v): v is number => v !== undefined && Number.isFinite(v));
    const purityVals = members.map((m) => m.metrics.purityPct).filter((v): v is number => v !== undefined && Number.isFinite(v));

    const meanYield = yieldVals.length > 0 ? mean(yieldVals) : undefined;
    const sdYield = yieldVals.length >= 2 ? sampleStd(yieldVals) : undefined;
    const rsdYield =
      meanYield !== undefined && sdYield !== undefined && Math.abs(meanYield) > 1e-9
        ? (sdYield / Math.abs(meanYield)) * 100
        : undefined;

    const meanPurity = purityVals.length > 0 ? mean(purityVals) : undefined;
    const sdPurity = purityVals.length >= 2 ? sampleStd(purityVals) : undefined;
    const rsdPurity =
      meanPurity !== undefined && sdPurity !== undefined && Math.abs(meanPurity) > 1e-9
        ? (sdPurity / Math.abs(meanPurity)) * 100
        : undefined;

    if (groupName !== "__ungrouped__") {
      replicateSummaries.push({
        groupName,
        sampleIds: members.map((m) => m.sampleId),
        n: members.length,
        ...(meanYield !== undefined ? { meanYieldPct: Number(meanYield.toFixed(2)) } : {}),
        ...(sdYield !== undefined ? { sdYieldPct: Number(sdYield.toFixed(2)) } : {}),
        ...(rsdYield !== undefined ? { rsdYieldPct: Number(rsdYield.toFixed(2)) } : {}),
        ...(meanPurity !== undefined ? { meanPurityPct: Number(meanPurity.toFixed(2)) } : {}),
        ...(rsdPurity !== undefined ? { rsdPurityPct: Number(rsdPurity.toFixed(2)) } : {}),
      });
      if (rsdYield !== undefined && rsdYield > 5) {
        batchWarnings.push(`Replicate group "${groupName}" has elevated yield RSD (${rsdYield.toFixed(2)}% > 5%).`);
      }
    }

    if (members.length >= 3) {
      const scored = members
        .map((m) => ({ record: m, val: pickPrimaryMetric(m) }))
        .filter((item): item is { record: SpectrumSampleQuantRecord; val: number } => item.val !== undefined);
      if (scored.length >= 3) {
        const vals = scored.map((x) => x.val);
        const mu = mean(vals);
        const sd = sampleStd(vals);
        const gCrit = grubbsCritical005(scored.length);
        if (sd > 1e-9) {
          for (const item of scored) {
            const z = (item.val - mu) / sd;
            const absZ = Math.abs(z);
            item.record.outlierZScore = Number(z.toFixed(3));
            const grubbsHit = groupName !== "__ungrouped__" && absZ >= gCrit - 1e-6;
            const zHit = absZ >= zThreshold;
            if (grubbsHit || zHit) {
              item.record.isOutlier = true;
              const msg = `Sample "${item.record.sampleId}" flagged as outlier (Z = ${z.toFixed(2)}${grubbsHit ? `, Grubbs G > ${gCrit.toFixed(2)}` : ""}).`;
              item.record.qcWarnings.push(msg);
              batchWarnings.push(msg);
            } else {
              item.record.isOutlier = false;
            }
          }
        }
      }
    }
  }

  // Fallback global Z-score check across all samples when replicate groups had < 3 members
  const unscored = cloned.filter((s) => s.outlierZScore === undefined);
  const globalScored = unscored
    .map((m) => ({ record: m, val: pickPrimaryMetric(m) }))
    .filter((item): item is { record: SpectrumSampleQuantRecord; val: number } => item.val !== undefined);
  if (globalScored.length >= 4) {
    const vals = globalScored.map((x) => x.val);
    const mu = mean(vals);
    const sd = sampleStd(vals);
    if (sd > 1e-9) {
      for (const item of globalScored) {
        const z = (item.val - mu) / sd;
        item.record.outlierZScore = Number(z.toFixed(3));
        if (Math.abs(z) >= Math.max(2.0, zThreshold)) {
          item.record.isOutlier = true;
          const msg = `Sample "${item.record.sampleId}" batch Z-score outlier (Z = ${z.toFixed(2)}).`;
          item.record.qcWarnings.push(msg);
          batchWarnings.push(msg);
        } else {
          item.record.isOutlier = false;
        }
      }
    }
  }

  return { samples: cloned, replicateSummaries, batchWarnings };
}

function summarizeSpectrumBatch(samples: readonly SpectrumSampleQuantRecord[]): SpectrumQuantPayload["batchSummary"] {
  let quantifiedCount = 0;
  let outlierCount = 0;
  let bestSampleId: string | undefined;
  let bestYieldPct: number | undefined;
  let bestSelectivityPct: number | undefined;
  const massBalances: number[] = [];

  for (const s of samples) {
    const hasQuant =
      s.metrics.yieldPct !== undefined ||
      s.metrics.conversionPct !== undefined ||
      s.peaks.some((p) => p.calibratedConcentrationMgMl !== undefined || p.calibratedConcentrationMmolL !== undefined);
    if (hasQuant) quantifiedCount++;
    if (s.isOutlier) outlierCount++;
    if (s.metrics.massBalancePct !== undefined && Number.isFinite(s.metrics.massBalancePct)) {
      massBalances.push(s.metrics.massBalancePct);
    }
    if (!s.isOutlier && s.metrics.yieldPct !== undefined) {
      if (bestYieldPct === undefined || s.metrics.yieldPct > bestYieldPct) {
        bestYieldPct = s.metrics.yieldPct;
        bestSelectivityPct = s.metrics.selectivityPct;
        bestSampleId = s.sampleId;
      }
    }
  }

  // If all quantified samples were outliers or had only purityPct, still pick best sample deterministically
  if (!bestSampleId && samples.length > 0) {
    for (const s of samples) {
      const y = s.metrics.yieldPct;
      if (y !== undefined && (bestYieldPct === undefined || y > bestYieldPct)) {
        bestYieldPct = y;
        bestSelectivityPct = s.metrics.selectivityPct;
        bestSampleId = s.sampleId;
      }
    }
    if (!bestSampleId) bestSampleId = samples[0].sampleId;
  }

  return {
    sampleCount: samples.length,
    quantifiedCount,
    outlierCount,
    ...(bestSampleId ? { bestSampleId } : {}),
    ...(bestYieldPct !== undefined ? { bestYieldPct } : {}),
    ...(bestSelectivityPct !== undefined ? { bestSelectivityPct } : {}),
    ...(massBalances.length > 0 ? { meanMassBalancePct: Number(mean(massBalances).toFixed(2)) } : {}),
  };
}

// ============================================================================
// Stage 11: Analytical Report Markdown Generator & Full Pipeline Runner
// ============================================================================

export function generateSpectrumReportMarkdown(
  payload: SpectrumQuantPayload,
  replicateSummaries: readonly ReplicateGroupSummary[] = [],
): string {
  const lines: string[] = [
    `# ${payload.title}`,
    ``,
    `- **Result ID**: \`${payload.spectrumResultId}\``,
    `- **Project ID**: \`${payload.projectId}\`${payload.experimentId ? ` · **Experiment ID**: \`${payload.experimentId}\`` : ""}`,
    `- **Modality**: \`${payload.modality}\` · **Baseline Correction**: \`${payload.baselineMethod}\``,
    `- **Completed Stages (${payload.pipelineCompletedStages.length}/11)**: ${payload.pipelineCompletedStages.join(" → ")}`,
    `- **Samples**: ${payload.batchSummary.sampleCount} total (${payload.batchSummary.quantifiedCount} quantified, ${payload.batchSummary.outlierCount} outlier${payload.batchSummary.outlierCount === 1 ? "" : "s"})`,
  ];

  if (payload.batchSummary.bestSampleId) {
    lines.push(
      `- **Best Sample**: \`${payload.batchSummary.bestSampleId}\`${payload.batchSummary.bestYieldPct !== undefined ? ` (Yield ${payload.batchSummary.bestYieldPct.toFixed(2)}%)` : ""}${payload.batchSummary.bestSelectivityPct !== undefined ? ` · Selectivity ${payload.batchSummary.bestSelectivityPct.toFixed(2)}%` : ""}`,
    );
  }

  if (payload.calibrations.length > 0) {
    lines.push(
      ``,
      `## Calibration Models`,
      `| Analyte | Mode | RT Target (min) | Equation | R² | LOD | LOQ |`,
      `| --- | --- | --- | --- | --- | --- | --- |`,
    );
    for (const cal of payload.calibrations) {
      const sign = cal.intercept >= 0 ? "+" : "-";
      lines.push(
        `| ${cal.analyteName} | ${cal.mode} | ${cal.retentionTimeTargetMin.toFixed(3)} ± ${cal.toleranceMin.toFixed(2)} | y = ${cal.slope.toFixed(2)}x ${sign} ${Math.abs(cal.intercept).toFixed(2)} | ${cal.rSquared.toFixed(5)} | ${cal.lodMgMl?.toFixed(4) ?? "—"} ${cal.unit} | ${cal.loqMgMl?.toFixed(4) ?? "—"} ${cal.unit} |`,
      );
    }
  }

  lines.push(
    ``,
    `## Sample Quantification Summary`,
    `| Sample ID | Vendor Format | Group | Peaks | Conversion (%) | Yield (%) | Selectivity (%) | Purity (%) | Z-Score | Status |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  );
  for (const s of payload.samples) {
    lines.push(
      `| ${s.sampleId} | ${s.vendorFormat} | ${s.replicateGroup ?? "—"} | ${s.peaks.length} | ${s.metrics.conversionPct?.toFixed(2) ?? "—"} | ${s.metrics.yieldPct?.toFixed(2) ?? "—"} | ${s.metrics.selectivityPct?.toFixed(2) ?? "—"} | ${s.metrics.purityPct?.toFixed(2) ?? "—"} | ${s.outlierZScore?.toFixed(2) ?? "—"} | ${s.isOutlier ? "Outlier" : "OK"} |`,
    );
  }

  if (replicateSummaries.length > 0) {
    lines.push(
      ``,
      `## Replicate Precision (RSD%)`,
      `| Group | n | Mean Yield (%) | SD (%) | RSD (%) |`,
      `| --- | --- | --- | --- | --- |`,
    );
    for (const g of replicateSummaries) {
      lines.push(
        `| ${g.groupName} | ${g.n} | ${g.meanYieldPct?.toFixed(2) ?? "—"} | ${g.sdYieldPct?.toFixed(2) ?? "—"} | ${g.rsdYieldPct?.toFixed(2) ?? "—"} |`,
      );
    }
  }

  if (payload.warnings.length > 0) {
    lines.push(``, `## Quality Control Warnings`);
    for (const w of payload.warnings) {
      lines.push(`- ${w}`);
    }
  }

  return lines.join("\n");
}

export function runUnifiedSpectrumPipeline(
  request: UnifiedSpectrumPipelineRequest,
): UnifiedSpectrumPipelineOutput {
  const baselineMethod: BaselineMethod = request.baselineMethod ?? "asls";
  const warnings: string[] = [];

  // Stage 1 & 2: Import + Format Recognition
  const parsedRuns: ParsedChromatogramRun[] = [...(request.parsedRuns ?? [])];
  for (const rawFile of request.files ?? []) {
    const parsed = parseInstrumentFile(rawFile);
    parsedRuns.push(parsed);
  }

  if (parsedRuns.length === 0) {
    throw new Error("Unified Spectrum Pipeline requires at least one instrument file or parsed chromatogram run.");
  }

  // Stage 3..6: Preprocessing, Baseline Correction, Peak Detection, Peak Integration (+ Purity & Deconvolution)
  const processedRuns = parsedRuns.map((run) =>
    processChromatogramRun(run, {
      baselineMethod,
      baselineOptions: request.baselineOptions,
      preprocessingOptions: request.preprocessingOptions,
      peakDetectionOptions: request.peakDetectionOptions,
      manualOverrides: request.manualOverrides,
      deconvolutionRequests: request.deconvolutionRequests,
      autoDeconvolveImpurePeaks: request.autoDeconvolveImpurePeaks,
    }),
  );

  // Stage 8: Calibration Models
  const calibrations: CalibrationModelRecord[] = [...(request.calibrations ?? [])];
  for (const calInput of request.calibrationInputs ?? []) {
    calibrations.push(fitCalibrationModel(calInput));
  }

  // Stage 7 & 9: Peak Identification & Sample Quantification
  const quantifiedSamples = processedRuns.map((run) =>
    quantifySingleProcessedRun(run, calibrations, request.reactionContext),
  );

  // Stage 10: Batch Replicate RSD% & Outlier Detection
  const batchEval = evaluateBatchOutliersAndReplicates(quantifiedSamples, request.outlierZThreshold ?? 2.0);
  for (const s of batchEval.samples) {
    for (const w of s.qcWarnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }
  }
  for (const bw of batchEval.batchWarnings) {
    if (!warnings.includes(bw)) warnings.push(bw);
  }

  const modality: SpectrumQuantPayload["modality"] =
    request.modality ??
    (parsedRuns.some((r) => r.dad2d !== undefined || r.modality === "hplc-dad")
      ? "hplc-dad"
      : parsedRuns[0].modality);

  const completedStages: SpectrumPipelineStage[] = [
    "import",
    "format_recognition",
    "preprocessing",
    "baseline_correction",
    "peak_detection",
    "peak_integration",
    "peak_identification",
    ...(calibrations.length > 0 ? (["calibration", "quantification"] as const) : []),
    "batch_analysis",
    "report",
  ];

  const createdAt = new Date().toISOString();
  const payload: SpectrumQuantPayload = {
    spectrumResultId: makeDeterministicId(
      "spec",
      `${request.projectId}:${request.title ?? "batch"}:${parsedRuns.map((r) => r.sampleId).join(",")}:${createdAt}`,
    ),
    projectId: request.projectId,
    ...(request.experimentId ? { experimentId: request.experimentId } : {}),
    title: request.title ?? `Spectrum Unified Analysis (${parsedRuns.length} samples)`,
    modality,
    baselineMethod,
    pipelineCompletedStages: completedStages,
    calibrations,
    samples: batchEval.samples,
    batchSummary: summarizeSpectrumBatch(batchEval.samples),
    createdAt,
    warnings,
  };

  // Stage 11: Structured Report
  const reportMarkdown = generateSpectrumReportMarkdown(payload, batchEval.replicateSummaries);

  return {
    payload,
    processedRuns,
    replicateSummaries: batchEval.replicateSummaries,
    reportMarkdown,
  };
}

// ============================================================================
// Zero-Loss Existing HplcBatch -> SpectrumQuantPayload Converter
// ============================================================================

function mapHplcCurveToCalibrationRecord(
  curve: HplcCurve,
  batch: HplcBatch,
): CalibrationModelRecord | undefined {
  if (curve.review === "pending" || !curve.slope || curve.slope <= 0 || curve.intercept === undefined) {
    return undefined;
  }
  const analyte = batch.config.analytes.find((a) => compoundKey(a.name) === compoundKey(curve.compound));
  const r2 =
    curve.r2 ??
    (curve.correlation !== undefined && Number.isFinite(curve.correlation)
      ? clamp(curve.correlation * curve.correlation, 0, 1)
      : 0.999);
  const lodMgMl =
    curve.residualSD !== undefined && curve.residualSD >= 0
      ? Number(((3.3 * curve.residualSD) / curve.slope).toFixed(6))
      : undefined;
  const loqMgMl =
    curve.residualSD !== undefined && curve.residualSD >= 0
      ? Number(((10 * curve.residualSD) / curve.slope).toFixed(6))
      : undefined;

  return {
    analyteName: curve.compound,
    mode: "external_standard",
    retentionTimeTargetMin: curve.retentionMin ?? analyte?.retentionMin ?? 0,
    toleranceMin: analyte?.toleranceMin ?? batch.config.toleranceMin,
    slope: curve.slope,
    intercept: curve.intercept,
    rSquared: Number(r2.toFixed(6)),
    ...(lodMgMl !== undefined ? { lodMgMl } : {}),
    ...(loqMgMl !== undefined ? { loqMgMl } : {}),
    unit: "mg/mL",
    ...(analyte?.molecularWeight !== undefined ? { molecularWeight: analyte.molecularWeight } : {}),
    ...(analyte?.productPerSubstrate !== undefined ? { stoichiometricCoeff: analyte.productPerSubstrate } : {}),
    points: curve.points.map((pt) => ({
      concentration: pt.concentrationMgMl,
      response: pt.area,
    })),
  };
}

export function convertHplcBatchToSpectrumPayload(
  batch: HplcBatch,
  projectId: string,
  experimentId?: string,
  conditionMap?: Readonly<Record<string, Record<string, number | string>>>,
): SpectrumQuantPayload {
  const calibrations: CalibrationModelRecord[] = [];
  const seenCompounds = new Set<string>();
  for (const curve of batch.curves) {
    const mapped = mapHplcCurveToCalibrationRecord(curve, batch);
    if (!mapped) continue;
    const key = `${compoundKey(mapped.analyteName)}:${mapped.slope.toFixed(3)}`;
    if (seenCompounds.has(key)) continue;
    seenCompounds.add(key);
    calibrations.push(mapped);
  }

  const reportById = new Map<string, HplcReport>();
  for (const r of batch.reports) reportById.set(r.id, r);

  const analyteById = new Map(batch.config.analytes.map((a) => [a.id, a]));

  const rawSamples: SpectrumSampleQuantRecord[] = batch.analysis.results
    .filter((res) => !res.excluded)
    .map((res) => {
      const report = reportById.get(res.id);
      const reportPeaks = report?.peaks ?? [];
      const totalArea =
        res.totalPeakArea ?? reportPeaks.reduce((sum, pk) => sum + (Number.isFinite(pk.area) ? pk.area : 0), 0);

      const measurementByPeakId = new Map(
        res.measurements.filter((m) => m.peakID).map((m) => [m.peakID!, m]),
      );

      const unifiedPeaks: UnifiedChromatogramPeak[] = reportPeaks.map((pk) => {
        const matched = measurementByPeakId.get(pk.id);
        const analyte = matched ? analyteById.get(matched.analyteID) : undefined;
        const fwhm = pk.widthMin && pk.widthMin > 0 ? pk.widthMin : 0.08;
        const plates = Math.round(5.545 * (pk.retentionMin / Math.max(0.005, fwhm)) ** 2);
        const concMgMl = matched?.concentrationMgMl ?? pk.amountMgMl;
        const mw = analyte?.molecularWeight;
        const concMmolL =
          concMgMl !== undefined && mw && mw > 0 ? Number(((concMgMl / mw) * 1000).toFixed(5)) : undefined;

        const role: UnifiedChromatogramPeak["compoundRole"] =
          matched?.role === "substrate"
            ? "substrate"
            : matched?.role === "product"
              ? "product"
              : matched?.role === "reference"
                ? "internal_standard"
                : pk.compound
                  ? "unknown"
                  : undefined;

        return {
          peakId: pk.id,
          retentionTimeMin: pk.retentionMin,
          startMin: Number(Math.max(0, pk.retentionMin - fwhm * 1.2).toFixed(4)),
          endMin: Number((pk.retentionMin + fwhm * 1.4).toFixed(4)),
          apexIntensity: pk.height ?? pk.area,
          heightAboveBaseline: pk.height ?? pk.area,
          area: pk.area,
          areaPct:
            pk.areaPercent ??
            (totalArea > 0 ? Number(((pk.area / totalArea) * 100).toFixed(3)) : 0),
          fwhmMin: fwhm,
          asymmetryFactor: 1.05,
          theoreticalPlatesN: plates,
          ...(matched?.compound || pk.compound ? { compoundName: matched?.compound ?? pk.compound } : {}),
          ...(role ? { compoundRole: role } : {}),
          ...(concMgMl !== undefined ? { calibratedConcentrationMgMl: concMgMl } : {}),
          ...(concMmolL !== undefined ? { calibratedConcentrationMmolL: concMmolL } : {}),
          ...(matched?.yieldPct !== undefined ? { yieldPct: Number(matched.yieldPct.toFixed(2)) } : {}),
          ...(matched?.selectivityPct !== undefined
            ? { selectivityPct: Number(matched.selectivityPct.toFixed(2)) }
            : {}),
          ...(matched?.role === "substrate" && res.conversionPct !== undefined
            ? { conversionPct: Number(res.conversionPct.toFixed(2)) }
            : {}),
        };
      });

      for (let i = 1; i < unifiedPeaks.length; i++) {
        const prev = unifiedPeaks[i - 1];
        const curr = unifiedPeaks[i];
        const denom = prev.fwhmMin + curr.fwhmMin;
        if (denom > 1e-6) {
          curr.resolutionRs = Number(((1.18 * (curr.retentionTimeMin - prev.retentionTimeMin)) / denom).toFixed(3));
        }
      }

      const productMeasurements = res.measurements.filter(
        (m) => m.role === "product" && m.yieldPct !== undefined && Number.isFinite(m.yieldPct),
      );
      productMeasurements.sort((a, b) => (b.yieldPct ?? 0) - (a.yieldPct ?? 0));
      const primaryProduct = productMeasurements[0];
      const totalProductYieldPct = productMeasurements.reduce((sum, m) => sum + (m.yieldPct ?? 0), 0);
      const massBalancePct =
        res.remainingPct !== undefined || productMeasurements.length > 0
          ? Number(((res.remainingPct ?? 0) + totalProductYieldPct).toFixed(2))
          : undefined;

      const productAreaPct = unifiedPeaks
        .filter((p) => p.compoundRole === "product")
        .reduce((sum, p) => sum + p.areaPct, 0);
      const purityPct =
        productAreaPct > 0
          ? Number(productAreaPct.toFixed(2))
          : unifiedPeaks.length > 0
            ? Number(Math.max(...unifiedPeaks.map((p) => p.areaPct)).toFixed(2))
            : undefined;

      const sampleWarnings = batch.analysis.warnings
        .filter((w) => w.file === res.path || (w.sample && w.sample === res.sample))
        .map((w) => `[${w.code}] ${w.reason}`);

      const replicateGroup =
        res.group && res.group !== "未分组" ? res.group : hplcSampleStem(res.sample);
      const conds = conditionMap?.[res.sample] ?? conditionMap?.[res.id];

      return {
        sampleId: res.sample,
        sampleName: res.sample,
        sourceFileName: res.path.split(/[/\\]/).at(-1) ?? res.path,
        vendorFormat: "agilent_chemstation_pdf",
        ...(replicateGroup ? { replicateGroup } : {}),
        ...(conds ? { conditionValues: { ...conds } } : {}),
        peaks: unifiedPeaks,
        metrics: {
          ...(primaryProduct?.yieldPct !== undefined
            ? { yieldPct: Number(primaryProduct.yieldPct.toFixed(2)) }
            : {}),
          ...(primaryProduct?.selectivityPct !== undefined
            ? { selectivityPct: Number(primaryProduct.selectivityPct.toFixed(2)) }
            : {}),
          ...(res.conversionPct !== undefined ? { conversionPct: Number(res.conversionPct.toFixed(2)) } : {}),
          ...(massBalancePct !== undefined ? { massBalancePct } : {}),
          ...(purityPct !== undefined ? { purityPct } : {}),
        },
        qcWarnings: sampleWarnings,
      };
    });

  const outlierChecked = evaluateBatchOutliersAndReplicates(rawSamples, 2.0);
  const topWarnings = [
    ...new Set([
      ...batch.analysis.warnings.slice(0, 25).map((w) => `${w.sample ?? w.file}: ${w.reason}`),
      ...outlierChecked.batchWarnings,
    ]),
  ];

  return {
    spectrumResultId: `spec-hplc-${batch.id}`,
    projectId,
    ...(experimentId ? { experimentId } : {}),
    linkedHplcBatchId: batch.id,
    title: `HPLC 定量批次 · ${batch.name}`,
    modality: "hplc",
    baselineMethod: "asls",
    pipelineCompletedStages: [...SPECTRUM_PIPELINE_STAGES],
    calibrations,
    samples: outlierChecked.samples,
    batchSummary: summarizeSpectrumBatch(outlierChecked.samples),
    createdAt: new Date().toISOString(),
    warnings: topWarnings,
  };
}

// ============================================================================
// Built-In Verified Calibration Presets & Public Multi-Vendor Benchmark Fixtures
// ============================================================================

export function getPhotoreactionCalibrationModels(
  profileId: "photoreaction-2025" | "photoreaction-2024" = "photoreaction-2025",
): CalibrationModelRecord[] {
  const profile = BENZOPHENONE_PHOTOREACTION_PRESET.profiles.find((p) => p.id === profileId)!;
  return profile.curves.map((entry) => {
    const def = BENZOPHENONE_PHOTOREACTION_PRESET.analytes.find((a) => a.key === entry.analyte)!;
    const points = entry.points.map((pt) => ({
      concentration: pt.concentrationMgMl,
      response: pt.area,
    }));
    const fitted = fitCalibrationModel({
      analyteName: def.reportName,
      mode: "external_standard",
      retentionTimeTargetMin: entry.retentionMin,
      toleranceMin: 0.12,
      unit: "mg/mL",
      molecularWeight: def.molecularWeight,
      stoichiometricCoeff: def.productPerSubstrate ?? 1,
      points,
    });
    return {
      ...fitted,
      slope: entry.slope,
      intercept: entry.intercept,
      rSquared: Number((entry.correlation * entry.correlation).toFixed(6)),
    };
  });
}

export function getHmfOxidationCalibrationModels(): CalibrationModelRecord[] {
  return [
    fitCalibrationModel({
      analyteName: "HMF",
      mode: "external_standard",
      retentionTimeTargetMin: 3.15,
      toleranceMin: 0.12,
      unit: "mmol/L",
      molecularWeight: 126.11,
      stoichiometricCoeff: 1,
      points: [
        { concentration: 0.2, response: 185.4 },
        { concentration: 1.0, response: 922.0 },
        { concentration: 2.5, response: 2308.5 },
        { concentration: 5.0, response: 4612.0 },
      ],
    }),
    fitCalibrationModel({
      analyteName: "DFF",
      mode: "external_standard",
      retentionTimeTargetMin: 4.85,
      toleranceMin: 0.12,
      unit: "mmol/L",
      molecularWeight: 124.09,
      stoichiometricCoeff: 1,
      points: [
        { concentration: 0.2, response: 242.1 },
        { concentration: 1.0, response: 1205.8 },
        { concentration: 2.5, response: 3011.2 },
        { concentration: 5.0, response: 6025.0 },
      ],
    }),
    fitCalibrationModel({
      analyteName: "FFCA",
      mode: "external_standard",
      retentionTimeTargetMin: 3.82,
      toleranceMin: 0.12,
      unit: "mmol/L",
      molecularWeight: 140.09,
      stoichiometricCoeff: 1,
      points: [
        { concentration: 0.1, response: 98.2 },
        { concentration: 0.5, response: 492.5 },
        { concentration: 1.5, response: 1474.0 },
        { concentration: 3.0, response: 2951.8 },
      ],
    }),
  ];
}

export interface SpectrumBenchmarkFixture {
  id: string;
  label: string;
  description: string;
  vendorFormat: InstrumentVendorFormat;
  files: RawInstrumentFileInput[];
  calibrations: CalibrationModelRecord[];
  reactionContext: ReactionQuantContext;
}

function buildSyntheticChromatogramPoints(
  tMax: number,
  dt: number,
  peaks: ReadonlyArray<{ rt: number; height: number; sigma: number; tau?: number }>,
  driftFn: (t: number) => number,
): Array<{ t: number; y: number }> {
  const n = Math.floor(tMax / dt) + 1;
  const out: Array<{ t: number; y: number }> = [];
  for (let i = 0; i < n; i++) {
    const t = Number((i * dt).toFixed(4));
    let signal = driftFn(t);
    for (const pk of peaks) {
      signal += evaluateComponentValue(
        t,
        pk.tau ? "emg" : "gaussian",
        pk.height,
        pk.rt,
        pk.sigma,
        pk.tau ?? 0,
      );
    }
    // Tiny deterministic ripple simulating detector floor noise
    const ripple = 0.18 * Math.sin(i * 1.73) + 0.11 * Math.cos(i * 2.91);
    out.push({ t, y: Number(Math.max(0, signal + ripple).toFixed(4)) });
  }
  return out;
}

export function createDad2DBenchmarkCsv(options?: { coElutingImpurity?: boolean }): string {
  const withImpurity = options?.coElutingImpurity ?? true;
  const wavelengths = [210, 225, 240, 254, 270, 285, 300, 320, 340];
  const gaussianWl = (wl: number, center: number, width: number) =>
    Math.exp(-0.5 * ((wl - center) / width) ** 2);

  // UV chromophore normalized profiles
  const uvBenzhydrol = wavelengths.map((w) => 0.95 * gaussianWl(w, 214, 16) + 0.18 * gaussianWl(w, 256, 12));
  const uvBenzophenone = wavelengths.map((w) => 0.65 * gaussianWl(w, 212, 15) + 1.0 * gaussianWl(w, 254, 18));
  const uvCoEluteA = wavelengths.map((w) => 1.0 * gaussianWl(w, 244, 15) + 0.15 * gaussianWl(w, 290, 20));
  const uvCoEluteB = wavelengths.map((w) => 0.2 * gaussianWl(w, 235, 14) + 1.0 * gaussianWl(w, 308, 19));
  const uvBenzopinacol = wavelengths.map((w) => 0.92 * gaussianWl(w, 216, 17) + 0.28 * gaussianWl(w, 258, 14));

  const dt = 0.025;
  const tMax = 6.8;
  const n = Math.floor(tMax / dt) + 1;
  const rows: string[] = [
    `# OpenReadout Synthetic Reference Benchmark: 2D HPLC-DAD Photoreduction + Co-Eluting Doublet`,
    `Time (min),${wavelengths.map((w) => `${w} nm`).join(",")}`,
  ];

  for (let i = 0; i < n; i++) {
    const t = i * dt;
    const c1 = 9200 * Math.exp(-0.5 * ((t - 2.0) / 0.055) ** 2); // Pure Benzhydrol (~67% yield)
    const c2 = 2400 * Math.exp(-0.5 * ((t - 2.98) / 0.06) ** 2); // Pure Benzophenone (~18% remaining -> 82% conversion)
    // Unresolved co-eluting doublet (separation 0.09 min ~ 1.2 * sigma -> single merged 1D peak with distinct UV spectra!)
    const c3a = 3600 * Math.exp(-0.5 * ((t - 4.36) / 0.075) ** 2); // Co-eluting A (lambda_max 244 nm)
    const c3b = withImpurity ? 2800 * Math.exp(-0.5 * ((t - 4.45) / 0.075) ** 2) : 0; // Co-eluting B (lambda_max 308 nm)
    const c4 = 1850 * Math.exp(-0.5 * ((t - 5.83) / 0.075) ** 2); // Pure Benzopinacol (~13% byproduct)

    const cells = wavelengths.map((w, j) => {
      const drift = (35 + 10 * t + 18 * Math.sin(t * 0.4)) * gaussianWl(w, 215, 70);
      const val =
        drift +
        c1 * uvBenzhydrol[j] +
        c2 * uvBenzophenone[j] +
        c3a * uvCoEluteA[j] +
        c3b * uvCoEluteB[j] +
        c4 * uvBenzopinacol[j];
      return val.toFixed(4);
    });
    rows.push(`${t.toFixed(4)},${cells.join(",")}`);
  }

  return rows.join("\n");
}

export function getBuiltinSpectrumBenchmarks(): SpectrumBenchmarkFixture[] {
  // 1. Agilent ChemStation CSV + 2D DAD Benzophenone Photoreduction Batch (3 replicate + condition runs)
  // Note: Areas in mAU*min in raw trace -> scaled so integral matches ChemStation mAU*s calibration (~1000-3200)
  const makeAgilentRun = (
    sampleId: string,
    conds: Record<string, number | string>,
    repGroup: string,
    amps: { bh: number; bp: number; pin: number },
  ): RawInstrumentFileInput => {
    const pts = buildSyntheticChromatogramPoints(
      6.8,
      0.02,
      [
        { rt: 2.001, height: amps.bh, sigma: 0.058, tau: 0.022 },
        { rt: 2.982, height: amps.bp, sigma: 0.062, tau: 0.024 },
        { rt: 5.834, height: amps.pin, sigma: 0.078, tau: 0.03 },
      ],
      (t) => 12 + 3.2 * t + 6 * Math.sin(t * 0.45),
    );
    const lines = [
      `# Agilent ChemStation 1260 Infinity VWD1 A, Wavelength=210 nm`,
      `# Data File: C:\\CHEM32\\1\\DATA\\PHOTO2025\\${sampleId}.D\\VWD1A.CSV`,
      `# Sample Name: ${sampleId}`,
      `Time (min),Response (mAU*s/min)`,
      ...pts.map((p) => `${p.t.toFixed(4)},${p.y.toFixed(4)}`),
    ];
    return {
      sampleId,
      sampleName: sampleId,
      fileName: `${sampleId}_Agilent_VWD210.csv`,
      content: lines.join("\n"),
      replicateGroup: repGroup,
      conditionValues: conds,
      durationMin: Number(conds.time_min ?? 120),
    };
  };

  // 2. Waters Empower .arw HMF -> DFF Selective Oxidation
  const makeWatersArwRun = (
    sampleId: string,
    conds: Record<string, number | string>,
    amps: { hmf: number; ffca: number; dff: number },
  ): RawInstrumentFileInput => {
    const pts = buildSyntheticChromatogramPoints(
      6.2,
      0.02,
      [
        { rt: 3.15, height: amps.hmf, sigma: 0.06, tau: 0.02 },
        { rt: 3.82, height: amps.ffca, sigma: 0.065, tau: 0.025 },
        { rt: 4.85, height: amps.dff, sigma: 0.07, tau: 0.025 },
      ],
      (t) => 8 + 2.4 * t,
    );
    const lines = [
      `"Empower 3 ASCII Export - Waters Acquity UPLC PDA"`,
      `"SampleName"\t"${sampleId}"`,
      `"Channel"\t"PDA 284.0 nm"`,
      `"Minutes"\t"AU"`,
      ...pts.map((p) => `${p.t.toFixed(4)}\t${p.y.toFixed(4)}`),
    ];
    return {
      sampleId,
      sampleName: sampleId,
      fileName: `${sampleId}_Empower.arw`,
      content: lines.join("\n"),
      replicateGroup: hplcSampleStem(sampleId),
      conditionValues: conds,
      durationMin: Number(conds.time_min ?? 240),
    };
  };

  // 3. Shimadzu LabSolutions .lcd ASCII Internal Standard Run
  const shimadzuPts = buildSyntheticChromatogramPoints(
    6.5,
    0.02,
    [
      { rt: 2.45, height: 14500, sigma: 0.055 }, // Biphenyl IS
      { rt: 3.92, height: 4200, sigma: 0.062 }, // Aryl Bromide Substrate
      { rt: 5.38, height: 26800, sigma: 0.072, tau: 0.028 }, // Biaryl Product
    ],
    (t) => 250 + 45 * t,
  );
  const shimadzuContent = [
    `[Header]`,
    `Application Name\tLabSolutions`,
    `Sample Name\tSUZUKI-R1-01`,
    `Sample ID\tSUZUKI-R1-01`,
    `[LC Chromatogram(Detector A-Ch1)]`,
    `Interval(msec)\t1200`,
    `# of Points\t${shimadzuPts.length}`,
    `Wavelength(nm)\t254`,
    `Intensity Units\tuV`,
    `R.Time (min)\tIntensity`,
    ...shimadzuPts.map((p) => `${p.t.toFixed(4)}\t${p.y.toFixed(2)}`),
  ].join("\n");

  const suzukiCalibrations: CalibrationModelRecord[] = [
    fitCalibrationModel({
      analyteName: "ArylBromide",
      mode: "internal_standard",
      internalStandardName: "Biphenyl-IS",
      retentionTimeTargetMin: 3.92,
      toleranceMin: 0.12,
      unit: "mmol/L",
      molecularWeight: 157.01,
      stoichiometricCoeff: 1,
      points: [
        { concentration: 0.1, response: 0.12 },
        { concentration: 0.5, response: 0.61 },
        { concentration: 1.0, response: 1.21 },
        { concentration: 2.0, response: 2.43 },
      ],
    }),
    fitCalibrationModel({
      analyteName: "BiarylProduct",
      mode: "internal_standard",
      internalStandardName: "Biphenyl-IS",
      retentionTimeTargetMin: 5.38,
      toleranceMin: 0.12,
      unit: "mmol/L",
      molecularWeight: 154.21,
      stoichiometricCoeff: 1,
      points: [
        { concentration: 0.1, response: 0.16 },
        { concentration: 0.5, response: 0.81 },
        { concentration: 1.0, response: 1.62 },
        { concentration: 2.0, response: 3.23 },
      ],
    }),
  ];

  return [
    {
      id: "dad-2d-photoreduction-coelution",
      label: "HPLC-DAD 二维峰纯度与重叠峰解卷积基准样板 (210–340 nm)",
      description:
        "合成参考基准：含二苯甲醇 (2.00 min, 纯峰)、二苯甲酮 (2.98 min, 纯峰)、4.34/4.50 min 共洗脱双组分重叠峰 (DAD 纯度 < 0.985，可一键 Gaussian/EMG 解卷积) 与苯频哪醇 (5.83 min)。",
      vendorFormat: "dad_2d_csv",
      files: [
        {
          sampleId: "DAD-BENCH-01",
          sampleName: "Photoreduction-DAD-2D-CoElution",
          fileName: "Photoreduction_DAD_210_340nm.csv",
          content: createDad2DBenchmarkCsv({ coElutingImpurity: true }),
          conditionValues: { temperature_C: 25, light_intensity_pct: 30, time_min: 120 },
        },
      ],
      calibrations: getPhotoreactionCalibrationModels("photoreaction-2025"),
      reactionContext: {
        initialSubstrateMmol: 0.2,
        reactionVolumeMl: 2.0,
        dilutionFactor: 100,
      },
    },
    {
      id: "agilent-photoreduction-batch",
      label: "Agilent ChemStation 二苯甲酮光还原多条件定量批次 (含平行样)",
      description:
        "4 组光还原反应条件（含平行样与高低转化率梯度），直接匹配内置 2025 六点核验外标曲线，可一键同步至 Optimization。",
      vendorFormat: "agilent_ch_csv",
      files: [
        makeAgilentRun("EXP-R1-01-1", { temperature_C: 25, light_pct: 30, time_min: 60 }, "EXP-R1-01", {
          bh: 5800,
          bp: 4500,
          pin: 1400,
        }),
        makeAgilentRun("EXP-R1-01-2", { temperature_C: 25, light_pct: 30, time_min: 60 }, "EXP-R1-01", {
          bh: 5920,
          bp: 4410,
          pin: 1360,
        }),
        makeAgilentRun("EXP-R1-02-1", { temperature_C: 30, light_pct: 50, time_min: 120 }, "EXP-R1-02", {
          bh: 10450,
          bp: 920,
          pin: 1050,
        }),
        makeAgilentRun("EXP-R1-03-1", { temperature_C: 35, light_pct: 80, time_min: 180 }, "EXP-R1-03", {
          bh: 7600,
          bp: 450,
          pin: 4200,
        }),
      ],
      calibrations: getPhotoreactionCalibrationModels("photoreaction-2025"),
      reactionContext: {
        initialSubstrateMmol: 0.2,
        reactionVolumeMl: 2.0,
        dilutionFactor: 100,
      },
    },
    {
      id: "waters-hmf-dff-oxidation",
      label: "Waters Empower (.arw) HMF → DFF 选择性氧化多条件批次",
      description:
        "Waters Empower PDA 284 nm 导出数据，定量 HMF 底物转化率、目标产物 DFF 产率与副产物 FFCA 选择性。",
      vendorFormat: "waters_empower_ascii",
      files: [
        makeWatersArwRun("HMF-OX-01", { temperature_C: 80, time_min: 180, catalyst: "CuBr2/TEMPO" }, {
          hmf: 8400,
          ffca: 1650,
          dff: 19800,
        }),
        makeWatersArwRun("HMF-OX-02", { temperature_C: 95, time_min: 240, catalyst: "Fe(NO3)3/TEMPO" }, {
          hmf: 1850,
          ffca: 2100,
          dff: 29400,
        }),
        makeWatersArwRun("HMF-OX-03", { temperature_C: 110, time_min: 360, catalyst: "Fe(NO3)3/TEMPO" }, {
          hmf: 420,
          ffca: 8900,
          dff: 21600,
        }),
      ],
      calibrations: getHmfOxidationCalibrationModels(),
      reactionContext: {
        initialSubstrateMmol: 0.5,
        reactionVolumeMl: 5.0,
        dilutionFactor: 20,
      },
    },
    {
      id: "shimadzu-suzuki-internal-standard",
      label: "Shimadzu LabSolutions (.lcd ASCII) 联苯内标法偶联反应样板",
      description:
        "Shimadzu LC 254 nm 文本谱图，采用联苯 (2.45 min) 内标法计算芳基溴转化率与联芳基主产物产率。",
      vendorFormat: "shimadzu_ascii",
      files: [
        {
          sampleId: "SUZUKI-R1-01",
          sampleName: "SUZUKI-R1-01",
          fileName: "SUZUKI_R1_01_Shimadzu.txt",
          content: shimadzuContent,
          conditionValues: { temperature_C: 85, ligand: "XPhos", base: "K3PO4", time_min: 120 },
          durationMin: 120,
        },
      ],
      calibrations: suzukiCalibrations,
      reactionContext: {
        initialSubstrateMmol: 0.25,
        reactionVolumeMl: 2.5,
        dilutionFactor: 50,
        internalStandardConcentration: 1.0,
        internalStandardRetentionMin: 2.45,
      },
    },
  ];
}
