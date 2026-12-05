import type { IlluminateAPI } from "../../shared/ipc";

export interface ScientificWorkspaceProps {
  projectID?: string;
  className?: string;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}
export interface NumericTable {
  id: string;
  title: string;
  format: string;
  columns: string[];
  rows: (number | null)[][];
  notes: string[];
}
export interface SourceRecord {
  id: string;
  title: string;
  updatedAt: string;
  sourceName: string;
  source: Blob;
}
export interface PlotPoint {
  x: number;
  y: number;
  segment?: number;
}
export interface ChartSeries {
  name: string;
  points: PlotPoint[];
  color?: string;
  dashed?: boolean;
  kind?: "line" | "scatter" | "bar" | "sticks";
}
export interface NumericPlot {
  title: string;
  xLabel: string;
  yLabel: string;
  kind: "line" | "scatter" | "bar";
  series: ChartSeries[];
}
export const numberLabel = (value: number | null | undefined): string =>
  value == null || !Number.isFinite(value)
    ? "—"
    : Number(value.toPrecision(7)).toString();
export { messageOf } from "../utils/errors";
export const makeID = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;
