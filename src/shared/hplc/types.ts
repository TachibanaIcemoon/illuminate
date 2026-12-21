export type ReportFormat = "area-percent" | "external-standard" | "peak-table";
export type HplcFormat = ReportFormat | "calibration" | "spreadsheet" | "archive" | "unidentified";
export type FileState = "parsed" | "review" | "failed" | "duplicate" | "skipped";

export interface HplcFile {
  id: string;
  path: string;
  sha256?: string;
  bytes?: number;
  format: HplcFormat;
  state: FileState;
  detail?: string;
  ocr?: boolean;
}

export interface HplcWarning {
  code: string;
  severity: "warning" | "error";
  file: string;
  sample?: string;
  reason: string;
  action: string;
}

export interface HplcPeak {
  id: string;
  number: number;
  retentionMin: number;
  type?: string;
  widthMin?: number;
  area: number;
  height?: number;
  areaPercent?: number;
  amountPerArea?: number;
  reportedAmount?: number;
  reportedAmountUnit?: string;
  amountMgMl?: number;
  compound?: string;
  wavelengthNm?: number;
  page?: number;
  line?: string;
}

export interface HplcReport {
  id: string;
  fileID: string;
  path: string;
  format: ReportFormat;
  sampleName?: string;
  injectionDate?: string;
  injectionVolumeUl?: number;
  wavelengthNm?: number;
  peaks: HplcPeak[];
  noPeaks?: boolean;
  notDetected?: { compound: string; retentionMin: number; page: number; line: string }[];
  mismatched: boolean;
}

export interface CalibrationPoint { concentrationMgMl: number; area: number; residual?: number }

export interface HplcCurve {
  id: string;
  compound: string;
  fileID?: string;
  reportID?: string;
  source: string;
  slope?: number;
  intercept?: number;
  correlation?: number;
  r2?: number;
  residualSD?: number;
  retentionMin?: number;
  rangeMgMl?: [number, number];
  points: CalibrationPoint[];
  /** Reports that share this (deduplicated or preset) curve; `reportID` stays the single-report binding. */
  reportIDs?: string[];
  method: "reported" | "fitted";
  review: "embedded" | "pending" | "reviewed";
}

export interface HplcReference {
  fileID: string;
  source: string;
  name: string;
  preview: string;
}

export interface HplcAnalyte {
  id: string;
  name: string;
  role: "substrate" | "product" | "reference";
  retentionMin?: number;
  /** Optional per-analyte RT window (min); otherwise max(config.toleranceMin, RT × 2.15%). */
  toleranceMin?: number;
  molecularWeight?: number;
  productPerSubstrate?: number;
  curveID?: string;
}

export interface HplcReaction {
  initialMassMg?: number;
  initialMmol?: number;
  volumeMl?: number;
  dilutionFactor?: number;
  sampleVolumeUl?: number;
  solventVolumeUl?: number;
  conditionNotes?: string;
}

export interface HplcReview {
  correctedName?: string;
  identityConfirmed?: boolean;
  group?: string;
  excluded?: boolean;
  peakIDs?: Record<string, string>;
}

export interface HplcConfig {
  analytes: HplcAnalyte[];
  toleranceMin: number;
  minCorrelation: number;
  reaction: HplcReaction;
  groupRules: { prefix: string; group: string }[];
  reviews: Record<string, HplcReview>;
}

export interface HplcMeasurement {
  analyteID: string;
  compound: string;
  role: HplcAnalyte["role"];
  state: "matched" | "not-detected" | "review";
  peakID?: string;
  retentionMin?: number;
  area?: number;
  curveID?: string;
  reportedMgMl?: number;
  calculatedMgMl?: number;
  differenceMgMl?: number;
  concentrationMgMl?: number;
  reactionConcentrationMgMl?: number;
  massMg?: number;
  amountMmol?: number;
  equivalentMmol?: number;
  yieldPct?: number;
  selectivityPct?: number;
}

export interface HplcResult {
  id: string;
  fileID: string;
  path: string;
  sample: string;
  group: string;
  excluded: boolean;
  totalPeakArea?: number;
  initialMmol?: number;
  dilutionFactor?: number;
  remainingMmol?: number;
  remainingPct?: number;
  consumedMmol?: number;
  conversionPct?: number;
  measurements: HplcMeasurement[];
}

export interface HplcAnalysis {
  results: HplcResult[];
  warnings: HplcWarning[];
}

export interface HplcAudit {
  at: string;
  operation: "import" | "settings" | "review" | "calibration";
  detail: string;
  changes?: Record<string, { before?: unknown; after?: unknown }>;
}

export interface HplcBatch {
  schema: 1;
  /** Existing, unscoped batches retain their original shape. */
  projectID?: string;
  id: string;
  name: string;
  createdAt: string;
  revision: number;
  files: HplcFile[];
  reports: HplcReport[];
  curves: HplcCurve[];
  references: HplcReference[];
  config: HplcConfig;
  importWarnings: HplcWarning[];
  analysis: HplcAnalysis;
  audit: HplcAudit[];
}

export interface HplcBatchSummary {
  id: string;
  projectID?: string;
  revision?: number;
  name: string;
  createdAt: string;
  samples: number;
  files: number;
}

export function defaultHplcConfig(analytes: HplcAnalyte[] = []): HplcConfig {
  return { analytes, toleranceMin: 0.1, minCorrelation: 0.99, reaction: {}, groupRules: [], reviews: {} };
}

export const compoundKey = (name: string): string => name.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

export function sampleNameFromPath(path: string): string {
  return path.split(/[/\\]/).at(-1)!.replace(/\.[^.]*$/, "");
}
