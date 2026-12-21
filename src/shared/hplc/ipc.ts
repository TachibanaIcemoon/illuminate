import type { CalibrationPoint, HplcBatch, HplcBatchSummary, HplcConfig } from "./types.js";
import type { HplcStatisticsPreset, HplcStatisticsPresetInput, HplcStatisticsSettings } from "./statistics-layout.js";

export const hplcChannels = {
  list: "hplc:list", get: "hplc:get", pick: "hplc:pick", drop: "hplc:drop",
  progress: "hplc:progress", save: "hplc:save", calibration: "hplc:calibration",
  useCurve: "hplc:use-curve", export: "hplc:export", original: "hplc:original",
  workbook: "hplc:reference-workbook",
  statisticsSettings: "hplc:statistics-settings", saveStatisticsPreset: "hplc:save-statistics-preset",
  selectStatisticsPreset: "hplc:select-statistics-preset",
} as const;

export const HPLC_FILES = ["pdf", "rar", "zip", "xlsx", "xls", "csv", "png", "jpg", "jpeg"];
export const HPLC_FILE_LIMIT = 1_000;
export const HPLC_BYTES_LIMIT = 256 * 1024 * 1024;
export const HPLC_SINGLE_LIMIT = 64 * 1024 * 1024;
export type HplcExportKind = "xlsx" | "csv" | "pdf" | "png" | "svg";
export interface HplcUpload { path: string; bytes: Uint8Array }
export interface HplcProgress { done: number; discovered: number; file: string }
export interface HplcCalibrationInput {
  baseID?: string;
  compound: string;
  source: string;
  fileID?: string;
  retentionMin?: number;
  slope?: number;
  intercept?: number;
  correlation?: number;
  residualSD?: number;
  rangeMgMl?: [number, number];
  points: CalibrationPoint[];
}

export interface HplcStatisticsAPI {
  get(id: string): Promise<HplcBatch>;
  statisticsSettings(id: string): Promise<HplcStatisticsSettings>;
  saveStatisticsPreset(value: HplcStatisticsPresetInput): Promise<HplcStatisticsPreset>;
  selectStatisticsPreset(id: string, presetId: string | null): Promise<void>;
}

export interface HplcAPI extends HplcStatisticsAPI {
  list(): Promise<HplcBatchSummary[]>;
  pick(mode: "files" | "folder", projectID?: string): Promise<HplcBatch | undefined>;
  drop(files: HplcUpload[], projectID?: string): Promise<HplcBatch>;
  onProgress(callback: (progress: HplcProgress) => void): () => void;
  save(id: string, revision: number, config: HplcConfig): Promise<HplcBatch>;
  calibration(id: string, revision: number, input: HplcCalibrationInput): Promise<HplcBatch>;
  useCurve(id: string, revision: number, sourceBatch: string, curve: string): Promise<HplcBatch>;
  export(ids: string[], kind: HplcExportKind, bytes?: Uint8Array): Promise<string | undefined>;
  original(id: string, fileID: string): Promise<string | undefined>;
  referenceWorkbook(): Promise<Uint8Array | undefined>;
}
