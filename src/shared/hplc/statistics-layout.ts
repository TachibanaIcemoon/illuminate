export const hplcStatisticsMetrics = {
  concentration: { label: "HPLC (mg/mL)", digits: 6 },
  mass: { label: "反应液总质量 (mg)", digits: 4 },
  yield: { label: "产率 (%)", digits: 2, percentage: true },
  remaining: { label: "剩余量 (%)", digits: 2, percentage: true },
  conversion: { label: "转化率 (%)", digits: 2, percentage: true },
  selectivity: { label: "选择性 (%)", digits: 2, percentage: true },
  area: { label: "峰面积", digits: 4 },
  retention: { label: "保留时间 (min)", digits: 3 },
  amount: { label: "物质的量 (mmol)", digits: 6 },
} as const;

export type HplcStatisticMetric = keyof typeof hplcStatisticsMetrics;
export interface HplcStatisticColumn {
  metric: HplcStatisticMetric;
  label?: string;
}

export interface HplcStatisticGroup {
  compound: string;
  title: string;
  columns: HplcStatisticColumn[];
}

export interface HplcStatisticsPresetInput {
  name: string;
  autoMatch: boolean;
  groups: HplcStatisticGroup[];
}

export interface HplcStatisticsPreset extends HplcStatisticsPresetInput {
  id: string;
}

export interface HplcStatisticsSettings {
  selectedPresetId: string | null;
  presets: HplcStatisticsPreset[];
}

export const HPLC_LOCAL_BATCH_ROUTE = "/__illuminate-local/hplc";
