import React, { useCallback, useMemo, useState } from "react";
import type {
  LiteratureSotaPoint,
  LiteratureVsMeasuredDiagnosis,
  MeasuredExperimentPoint,
} from "../../../shared/literature/advancedLookupContracts";
import { diagnoseMeasuredVsLiteratureSota } from "../../../shared/literature/sotaBenchmarkDiagnosis";
import type {
  OptimizationCampaignPayload,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationVariable,
} from "../../../shared/unified-skills/types";

export interface LiteratureSotaOverlayCardProps {
  topicTitle: string;
  sotaPoints: readonly LiteratureSotaPoint[];
  measuredPoints: readonly MeasuredExperimentPoint[];
  onDismiss?: () => void;
}

type SotaAxisMode = "temperature" | "index";

interface HoveredBenchmarkPoint {
  readonly kind: "literature" | "measured";
  readonly badge: string;
  readonly title: string;
  readonly yieldPercent: number;
  readonly selectivityPercent?: number;
  readonly temperatureC?: number;
  readonly timeHours?: number;
  readonly catalyst?: string;
  readonly solvent?: string;
}

const STATUS_META: Readonly<
  Record<
    LiteratureVsMeasuredDiagnosis["status"],
    { readonly label: string; readonly tone: "green" | "blue" | "warn" | "neutral" }
  >
> = {
  surpassed_sota: {
    label: "🏆 已超越文献 SOTA",
    tone: "green",
  },
  approaching_sota: {
    label: "⚡ 逼近文献最优",
    tone: "blue",
  },
  gap_identified: {
    label: "🔍 存在优化空间",
    tone: "warn",
  },
  no_measured_data: {
    label: "🔍 存在优化空间",
    tone: "neutral",
  },
};

function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackExecCopy(text));
  }
  return Promise.resolve(fallbackExecCopy(text));
}

function fallbackExecCopy(text: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function findPrimaryYieldMetric(
  objectives: readonly OptimizationObjective[],
  outputs: Readonly<Record<string, number>>,
): number | undefined {
  // 1. Prefer objective explicitly representing yield / conversion
  for (const obj of objectives) {
    if (/yield|产率|收率/i.test(obj.metric) || /yield|产率|收率/i.test(obj.label)) {
      const val = outputs[obj.metric];
      if (typeof val === "number" && Number.isFinite(val)) return val;
    }
  }
  for (const [key, val] of Object.entries(outputs)) {
    if (/yield|产率|收率/i.test(key) && typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  for (const obj of objectives) {
    if (/conversion|conv|转化/i.test(obj.metric) || /conversion|conv|转化/i.test(obj.label)) {
      const val = outputs[obj.metric];
      if (typeof val === "number" && Number.isFinite(val)) return val;
    }
  }
  for (const [key, val] of Object.entries(outputs)) {
    if (/conversion|conv|转化/i.test(key) && typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  // 2. Fall back to first maximize percentage objective (non-selectivity preferred)
  const nonSelectivityMax = objectives.find(
    (o) =>
      o.direction === "maximize" &&
      (o.unit === "%" || /pct|percent/i.test(o.metric)) &&
      !/selectivity|ee|选择性/i.test(o.metric),
  );
  if (nonSelectivityMax) {
    const val = outputs[nonSelectivityMax.metric];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  const firstMax = objectives.find((o) => o.direction === "maximize");
  if (firstMax) {
    const val = outputs[firstMax.metric];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return undefined;
}

function findSelectivityMetric(
  objectives: readonly OptimizationObjective[],
  outputs: Readonly<Record<string, number>>,
): number | undefined {
  for (const obj of objectives) {
    if (/selectivity|ee|选择性/i.test(obj.metric) || /selectivity|ee|选择性/i.test(obj.label)) {
      const val = outputs[obj.metric];
      if (typeof val === "number" && Number.isFinite(val)) return val;
    }
  }
  for (const [key, val] of Object.entries(outputs)) {
    if (/selectivity|\bee\b|选择性/i.test(key) && typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}

function extractObservationTemperatureC(
  obs: OptimizationObservation,
  variables: readonly OptimizationVariable[],
): number | undefined {
  for (const v of variables) {
    if (/temp|温度/i.test(v.key) || /temp|温度/i.test(v.label) || v.unit === "°C" || v.unit === "℃") {
      const raw = obs.inputs[v.key];
      const num = typeof raw === "number" ? raw : Number(raw);
      if (Number.isFinite(num)) return num;
    }
  }
  for (const [key, raw] of Object.entries(obs.inputs)) {
    if (/temp|温度/i.test(key)) {
      const num = typeof raw === "number" ? raw : Number(raw);
      if (Number.isFinite(num)) return num;
    }
  }
  return undefined;
}

function extractObservationTimeHours(
  obs: OptimizationObservation,
  variables: readonly OptimizationVariable[],
): number | undefined {
  for (const v of variables) {
    if (/time|duration|时间/i.test(v.key) || /time|duration|时间/i.test(v.label)) {
      const raw = obs.inputs[v.key];
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num) || num <= 0) continue;
      const isMinutes =
        /min|分钟/i.test(v.key) ||
        /min|分钟/i.test(v.unit ?? "") ||
        /分钟/i.test(v.label);
      return isMinutes ? Math.round((num / 60) * 100) / 100 : num;
    }
  }
  for (const [key, raw] of Object.entries(obs.inputs)) {
    if (/time|duration|时间/i.test(key)) {
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num) || num <= 0) continue;
      const isMinutes = /min|分钟/i.test(key);
      return isMinutes ? Math.round((num / 60) * 100) / 100 : num;
    }
  }
  return undefined;
}

function extractObservationSolvent(
  obs: OptimizationObservation,
  variables: readonly OptimizationVariable[],
): string | undefined {
  for (const v of variables) {
    if (/solvent|溶剂/i.test(v.key) || /solvent|溶剂/i.test(v.label)) {
      const val = obs.inputs[v.key];
      if (val !== undefined && String(val).trim()) return String(val).trim();
    }
  }
  for (const [key, val] of Object.entries(obs.inputs)) {
    if (/solvent|溶剂/i.test(key) && val !== undefined && String(val).trim()) {
      return String(val).trim();
    }
  }
  return undefined;
}

function extractObservationCatalyst(
  obs: OptimizationObservation,
  variables: readonly OptimizationVariable[],
): string | undefined {
  const parts: string[] = [];
  for (const v of variables) {
    if (/catalyst|cat\b|ligand|催化剂|配体/i.test(v.key) || /催化剂|配体/i.test(v.label)) {
      const val = obs.inputs[v.key];
      if (val !== undefined && String(val).trim()) {
        parts.push(String(val).trim());
      }
    } else if (/pdMolPct|catMolPct|loading/i.test(v.key)) {
      const val = obs.inputs[v.key];
      if (val !== undefined && String(val).trim()) {
        parts.push(`${val}${v.unit ? ` ${v.unit}` : " mol%"}`);
      }
    }
  }
  if (parts.length > 0) return parts.join(" · ");

  for (const [key, val] of Object.entries(obs.inputs)) {
    if (/catalyst|ligand|催化剂|配体/i.test(key) && val !== undefined && String(val).trim()) {
      return String(val).trim();
    }
  }
  return undefined;
}

/**
 * Maps feasible `campaign.observations` from `OptimizationWorkspace` into
 * normalized `MeasuredExperimentPoint[]` for real-time SOTA benchmark overlay.
 */
export function mapCampaignObservationsToMeasuredPoints(
  campaign: Pick<OptimizationCampaignPayload, "observations" | "variables" | "objectives">,
): MeasuredExperimentPoint[] {
  const points: MeasuredExperimentPoint[] = [];

  campaign.observations.forEach((obs, idx) => {
    if (!obs.feasible) return;
    const yieldPercent = findPrimaryYieldMetric(campaign.objectives, obs.outputs);
    if (yieldPercent === undefined || !Number.isFinite(yieldPercent)) return;

    const selectivityPercent = findSelectivityMetric(campaign.objectives, obs.outputs);
    const temperatureC = extractObservationTemperatureC(obs, campaign.variables);
    const timeHours = extractObservationTimeHours(obs, campaign.variables);
    const solvent = extractObservationSolvent(obs, campaign.variables);
    const catalyst = extractObservationCatalyst(obs, campaign.variables);
    const mappedSource: MeasuredExperimentPoint["source"] =
      obs.source === "spectrum"
        ? "spectrum"
        : obs.source === "design"
          ? "design"
          : "optimization";

    points.push({
      runId: obs.observationId,
      label: obs.sampleId || `Run #${idx + 1}`,
      source: mappedSource,
      yieldPercent,
      ...(selectivityPercent !== undefined ? { selectivityPercent } : {}),
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      ...(timeHours !== undefined ? { timeHours } : {}),
      ...(catalyst ? { catalyst } : {}),
      ...(solvent ? { solvent } : {}),
    });
  });

  return points;
}

function formatLiteratureMarkerLabel(pt: LiteratureSotaPoint, index: number): string {
  const refTag = /^\[.*\]$/.test(pt.sourceRef.trim())
    ? pt.sourceRef.trim()
    : `[#${index + 1}]`;
  const descriptors: string[] = [];
  if (pt.catalyst) {
    const shortCat =
      pt.catalyst.length > 12 ? `${pt.catalyst.slice(0, 11)}…` : pt.catalyst;
    descriptors.push(shortCat);
  }
  if (typeof pt.temperatureC === "number" && Number.isFinite(pt.temperatureC)) {
    descriptors.push(`${pt.temperatureC}°C`);
  }
  if (descriptors.length === 0) return refTag;
  return `${refTag} ${descriptors.join("·")}`;
}

export const LiteratureSotaOverlayCard: React.FC<LiteratureSotaOverlayCardProps> = ({
  topicTitle,
  sotaPoints,
  measuredPoints,
  onDismiss,
}) => {
  const hasAnyTemperature = useMemo(
    () =>
      sotaPoints.some(
        (p) => typeof p.temperatureC === "number" && Number.isFinite(p.temperatureC),
      ) ||
      measuredPoints.some(
        (p) => typeof p.temperatureC === "number" && Number.isFinite(p.temperatureC),
      ),
    [sotaPoints, measuredPoints],
  );

  const [axisPreference, setAxisPreference] = useState<SotaAxisMode | "auto">("auto");
  const [hovered, setHovered] = useState<HoveredBenchmarkPoint | null>(null);
  const [copiedDiscussion, setCopiedDiscussion] = useState(false);

  const effectiveAxisMode: SotaAxisMode =
    axisPreference === "auto"
      ? hasAnyTemperature
        ? "temperature"
        : "index"
      : axisPreference === "temperature" && !hasAnyTemperature
        ? "index"
        : axisPreference;

  const diagnosis = useMemo(
    () =>
      diagnoseMeasuredVsLiteratureSota({
        topicTitle: topicTitle.trim() || "当前优化课题",
        literaturePoints: sotaPoints,
        measuredPoints,
      }),
    [topicTitle, sotaPoints, measuredPoints],
  );

  const handleCopyDiscussion = useCallback(async () => {
    if (!diagnosis.discussionDraftParagraph) return;
    const ok = await copyTextWithFallback(diagnosis.discussionDraftParagraph);
    if (ok) {
      setCopiedDiscussion(true);
      setTimeout(() => setCopiedDiscussion(false), 2600);
    }
  }, [diagnosis.discussionDraftParagraph]);

  const chartGeometry = useMemo(() => {
    if (sotaPoints.length === 0) return null;

    const knownTemps = [
      ...sotaPoints.map((p) => p.temperatureC),
      ...measuredPoints.map((p) => p.temperatureC),
    ].filter((t): t is number => typeof t === "number" && Number.isFinite(t));

    const fallbackTemp =
      knownTemps.length > 0
        ? knownTemps.reduce((acc, v) => acc + v, 0) / knownTemps.length
        : 25;

    const litCoords = sotaPoints.map((pt, idx) => ({
      point: pt,
      index: idx,
      x:
        effectiveAxisMode === "temperature"
          ? typeof pt.temperatureC === "number" && Number.isFinite(pt.temperatureC)
            ? pt.temperatureC
            : fallbackTemp
          : idx + 1,
      y: pt.yieldPercent,
      markerLabel: formatLiteratureMarkerLabel(pt, idx),
    }));

    const measCoords = measuredPoints.map((pt, idx) => ({
      point: pt,
      index: idx,
      x:
        effectiveAxisMode === "temperature"
          ? typeof pt.temperatureC === "number" && Number.isFinite(pt.temperatureC)
            ? pt.temperatureC
            : fallbackTemp
          : sotaPoints.length + idx + 1,
      y: pt.yieldPercent,
      isBest:
        diagnosis.measuredBestRunId !== undefined
          ? pt.runId === diagnosis.measuredBestRunId
          : diagnosis.measuredBestYield !== undefined &&
            Math.abs(pt.yieldPercent - diagnosis.measuredBestYield) < 1e-6,
      surpassesSota: pt.yieldPercent >= diagnosis.literatureBestYield,
    }));

    const allX = [...litCoords.map((c) => c.x), ...measCoords.map((c) => c.x)];
    const allY = [
      ...litCoords.map((c) => c.y),
      ...measCoords.map((c) => c.y),
      diagnosis.literatureBestYield,
    ];

    const rawMinX = allX.length > 0 ? Math.min(...allX) : 0;
    const rawMaxX = allX.length > 0 ? Math.max(...allX) : 10;
    const spanRawX = Math.max(effectiveAxisMode === "temperature" ? 16 : 2, rawMaxX - rawMinX);
    const padX = spanRawX * 0.14;
    const loX = effectiveAxisMode === "index" ? Math.max(0.4, rawMinX - 0.6) : rawMinX - padX;
    const hiX =
      effectiveAxisMode === "index"
        ? Math.max(loX + 2, rawMaxX + 0.8)
        : Math.max(loX + 10, rawMaxX + padX);

    const rawMinY = allY.length > 0 ? Math.min(...allY) : 0;
    const rawMaxY = allY.length > 0 ? Math.max(...allY) : 100;
    const loY = Math.max(0, Math.floor((rawMinY - 10) / 5) * 5);
    const hiY = Math.min(106, Math.max(100, Math.ceil((rawMaxY + 6) / 5) * 5));

    return {
      litCoords,
      measCoords,
      loX,
      hiX,
      loY,
      hiY: Math.max(loY + 15, hiY),
    };
  }, [sotaPoints, measuredPoints, effectiveAxisMode, diagnosis]);

  if (sotaPoints.length === 0 || !chartGeometry) {
    return null;
  }

  const badgeMeta = STATUS_META[diagnosis.status];
  const deltaValue = diagnosis.yieldDeltaPercent;
  const formattedDelta =
    deltaValue !== undefined && Number.isFinite(deltaValue)
      ? `${deltaValue >= 0 ? "+" : ""}${deltaValue.toFixed(2)}%`
      : "待录入实测";

  return (
    <section
      className="opt-card opt-sota-card"
      data-testid="optimization-sota-overlay-card"
      aria-label="实测结果 vs 文献 SOTA 基准对比叠图"
    >
      <div className="opt-card-header">
        <div className="opt-sota-title-wrap">
          <div className="opt-item-meta">
            <span className="opt-skill-pill">文献 SOTA 基准叠图</span>
            <h3 className="opt-card-title">
              实测结果 vs 文献 SOTA 对标诊断 · {diagnosis.topicTitle}
            </h3>
            <span
              className="opt-sota-status-badge"
              data-tone={badgeMeta.tone}
              data-status={diagnosis.status}
              data-testid="optimization-sota-status-badge"
            >
              {badgeMeta.label}
            </span>
          </div>
          <p className="opt-card-subtitle">
            金色菱形 = 文献报道 SOTA 基准 ({sotaPoints.length} 组) · 蓝/绿圆点 = 本轮实测观测 ({measuredPoints.length} 组) · 金色虚线 = 文献最高收率基准线
          </p>
        </div>

        <div className="opt-item-meta">
          <div className="opt-sota-axis-toggle" role="group" aria-label="横轴维度切换">
            <button
              type="button"
              className="opt-btn opt-btn-xs"
              data-active={effectiveAxisMode === "temperature" ? "true" : "false"}
              disabled={!hasAnyTemperature}
              onClick={() => setAxisPreference("temperature")}
              title={hasAnyTemperature ? "按反应温度 (°C) 对齐对比温和度与收率" : "当前数据未包含温度数值，自动按序号展示"}
            >
              X 轴: 温度 °C
            </button>
            <button
              type="button"
              className="opt-btn opt-btn-xs"
              data-active={effectiveAxisMode === "index" ? "true" : "false"}
              onClick={() => setAxisPreference("index")}
            >
              X 轴: 序号 #
            </button>
          </div>
          {onDismiss && (
            <button
              type="button"
              className="opt-btn opt-btn-xs"
              onClick={onDismiss}
              aria-label="收起文献 SOTA 叠图"
            >
              收起叠图
            </button>
          )}
        </div>
      </div>

      {/* KPI Metrics Row: Literature Best, Measured Best, and ΔYield */}
      <div className="opt-sota-kpi-grid">
        <div className="opt-kpi-box opt-sota-kpi-lit">
          <span className="opt-kpi-label">文献 SOTA 最高收率 ({diagnosis.literatureBestRef})</span>
          <span className="opt-kpi-val">{diagnosis.literatureBestYield.toFixed(1)}%</span>
          <span className="opt-kpi-hint">
            {diagnosis.literatureBestConditionSummary || "文献报道最优反应条件"}
          </span>
        </div>

        <div className="opt-kpi-box opt-sota-kpi-meas">
          <span className="opt-kpi-label">
            当前实测最优收率{diagnosis.measuredBestRunId ? ` (${diagnosis.measuredBestRunId})` : ""}
          </span>
          <span className="opt-kpi-val">
            {diagnosis.measuredBestYield !== undefined
              ? `${diagnosis.measuredBestYield.toFixed(1)}%`
              : "—"}
          </span>
          <span className="opt-kpi-hint">
            {diagnosis.measuredBestConditionSummary || "导入定量或录入 Tell 实测点后自动更新"}
          </span>
        </div>

        <div
          className="opt-kpi-box opt-sota-kpi-delta"
          data-tone={
            deltaValue === undefined
              ? "neutral"
              : deltaValue >= 0.5
                ? "green"
                : deltaValue >= -5
                  ? "blue"
                  : "warn"
          }
          data-testid="optimization-sota-delta-card"
        >
          <span className="opt-kpi-label">ΔYield (实测最优 − 文献 SOTA)</span>
          <span className="opt-kpi-val" data-testid="optimization-sota-delta-yield">
            {formattedDelta}
          </span>
          <span className="opt-kpi-hint">
            {diagnosis.status === "surpassed_sota"
              ? "实测收率已超越文献报道最优值"
              : diagnosis.status === "approaching_sota"
                ? "实测表现已逼近文献报道最优区间"
                : measuredPoints.length === 0
                  ? "等待实测观测数据接入"
                  : "可结合下方温和度分析与 BO 推荐继续寻优"}
          </span>
        </div>
      </div>

      {/* Interactive Dual-Series SVG Benchmark Scatter Overlay */}
      <div className="opt-svg-frame opt-sota-svg-frame">
        <div className="opt-sota-legend">
          <span className="opt-sota-legend-item">
            <span className="opt-sota-diamond-swatch" aria-hidden="true" />
            文献 SOTA 基准 ({sotaPoints.length})
          </span>
          <span className="opt-sota-legend-item">
            <span className="opt-sota-circle-swatch" aria-hidden="true" />
            本轮实测运行 ({measuredPoints.length})
          </span>
          <span className="opt-sota-legend-item">
            <span className="opt-sota-line-swatch" aria-hidden="true" />
            SOTA 最高基准线 ({diagnosis.literatureBestYield.toFixed(1)}%)
          </span>
        </div>

        <svg
          viewBox="0 0 640 256"
          className="opt-svg opt-sota-svg"
          role="img"
          aria-label="文献 SOTA 基准与实测实验双序列散点对比图"
          data-testid="optimization-sota-svg-chart"
        >
          {(() => {
            const padL = 54;
            const padR = 26;
            const padT = 22;
            const padB = 40;
            const W = 640 - padL - padR;
            const H = 256 - padT - padB;
            const spanX = Math.max(1e-6, chartGeometry.hiX - chartGeometry.loX);
            const spanY = Math.max(1e-6, chartGeometry.hiY - chartGeometry.loY);
            const sx = (v: number) =>
              padL + Math.max(0, Math.min(1, (v - chartGeometry.loX) / spanX)) * W;
            const sy = (v: number) =>
              padT + H - Math.max(0, Math.min(1, (v - chartGeometry.loY) / spanY)) * H;

            const sotaBestY = sy(diagnosis.literatureBestYield);

            return (
              <>
                {/* Horizontal & Vertical Grid */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const yPos = padT + H * (1 - t);
                  const yVal = chartGeometry.loY + spanY * t;
                  const xPos = padL + W * t;
                  const xVal = chartGeometry.loX + spanX * t;
                  return (
                    <g key={t}>
                      <line
                        x1={padL}
                        y1={yPos}
                        x2={padL + W}
                        y2={yPos}
                        stroke="currentColor"
                        strokeOpacity={0.09}
                      />
                      <line
                        x1={xPos}
                        y1={padT}
                        x2={xPos}
                        y2={padT + H}
                        stroke="currentColor"
                        strokeOpacity={0.06}
                      />
                      <text
                        x={padL - 7}
                        y={yPos + 3.5}
                        textAnchor="end"
                        fontSize="10"
                        fill="currentColor"
                        opacity={0.7}
                      >
                        {yVal.toFixed(0)}%
                      </text>
                      <text
                        x={xPos}
                        y={padT + H + 15}
                        textAnchor="middle"
                        fontSize="10"
                        fill="currentColor"
                        opacity={0.7}
                      >
                        {effectiveAxisMode === "temperature"
                          ? `${xVal.toFixed(0)}°C`
                          : `#${Math.max(1, Math.round(xVal))}`}
                      </text>
                    </g>
                  );
                })}

                {/* Axes & Axis Titles */}
                <line
                  x1={padL}
                  y1={padT}
                  x2={padL}
                  y2={padT + H}
                  stroke="currentColor"
                  strokeOpacity={0.34}
                />
                <line
                  x1={padL}
                  y1={padT + H}
                  x2={padL + W}
                  y2={padT + H}
                  stroke="currentColor"
                  strokeOpacity={0.34}
                />
                <text
                  x={14}
                  y={padT + H / 2}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontWeight={600}
                  fill="currentColor"
                  opacity={0.75}
                  transform={`rotate(-90 14 ${padT + H / 2})`}
                >
                  收率 Yield (%)
                </text>
                <text
                  x={padL + W / 2}
                  y={248}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontWeight={600}
                  fill="currentColor"
                  opacity={0.75}
                >
                  {effectiveAxisMode === "temperature"
                    ? "反应温度 Temperature (°C)"
                    : "实验与文献基准序号 (#)"}
                </text>

                {/* Horizontal Dashed SOTA Best Reference Line */}
                <g data-testid="optimization-sota-best-ref-line">
                  <line
                    x1={padL}
                    y1={sotaBestY}
                    x2={padL + W}
                    y2={sotaBestY}
                    stroke="#d97706"
                    strokeWidth={1.8}
                    strokeDasharray="6 4"
                  />
                  <text
                    x={padL + W - 4}
                    y={Math.max(padT + 11, sotaBestY - 5)}
                    textAnchor="end"
                    fontSize="10"
                    fontWeight={650}
                    fill="#b45309"
                  >
                    SOTA 最优 {diagnosis.literatureBestYield.toFixed(1)}% ({diagnosis.literatureBestRef})
                  </text>
                </g>

                {/* Series 1: Literature SOTA Benchmarks (Amber / Gold Diamonds) */}
                {chartGeometry.litCoords.map(({ point, index, x, y, markerLabel }) => {
                  const cx = sx(x);
                  const cy = sy(y);
                  const r = 6.8;
                  const labelAbove = cy > padT + 20;
                  return (
                    <g
                      key={point.id || `lit-${index}`}
                      className="opt-sota-marker"
                      data-series="literature"
                      onMouseEnter={() =>
                        setHovered({
                          kind: "literature",
                          badge: point.sourceRef || `[#${index + 1}]`,
                          title: point.paperTitle,
                          yieldPercent: point.yieldPercent,
                          selectivityPercent: point.selectivityPercent,
                          temperatureC: point.temperatureC,
                          timeHours: point.timeHours,
                          catalyst: point.catalyst,
                          solvent: point.solvent,
                        })
                      }
                      onMouseLeave={() => setHovered(null)}
                    >
                      <title>
                        {`${point.sourceRef} ${point.paperTitle} | 收率 ${point.yieldPercent.toFixed(1)}%${
                          point.temperatureC !== undefined ? ` · ${point.temperatureC} °C` : ""
                        }${point.catalyst ? ` · ${point.catalyst}` : ""}${
                          point.solvent ? ` · ${point.solvent}` : ""
                        }`}
                      </title>
                      <polygon
                        points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}
                        fill="#f59e0b"
                        stroke="#b45309"
                        strokeWidth={1.6}
                      />
                      <text
                        x={cx}
                        y={labelAbove ? cy - 9.5 : cy + 16}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight={620}
                        fill="#92400e"
                      >
                        {markerLabel}
                      </text>
                    </g>
                  );
                })}

                {/* Series 2: My Measured Campaign Runs (Electric Blue / Emerald Circles) */}
                {chartGeometry.measCoords.map(
                  ({ point, index, x, y, isBest, surpassesSota }) => {
                    const cx = sx(x);
                    const cy = sy(y);
                    const fill = surpassesSota || isBest ? "#10b981" : "#1769e0";
                    const stroke = surpassesSota || isBest ? "#047857" : "#0f4cb3";
                    return (
                      <g
                        key={point.runId || `meas-${index}`}
                        className="opt-sota-marker"
                        data-series="measured"
                        onMouseEnter={() =>
                          setHovered({
                            kind: "measured",
                            badge: point.label,
                            title: `本轮实测观测 (${point.source})`,
                            yieldPercent: point.yieldPercent,
                            selectivityPercent: point.selectivityPercent,
                            temperatureC: point.temperatureC,
                            timeHours: point.timeHours,
                            catalyst: point.catalyst,
                            solvent: point.solvent,
                          })
                        }
                        onMouseLeave={() => setHovered(null)}
                      >
                        <title>
                          {`实测 ${point.label} | 收率 ${point.yieldPercent.toFixed(1)}%${
                            point.temperatureC !== undefined ? ` · ${point.temperatureC} °C` : ""
                          }${point.catalyst ? ` · ${point.catalyst}` : ""}${
                            point.solvent ? ` · ${point.solvent}` : ""
                          }`}
                        </title>
                        {(isBest || surpassesSota) && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={9.5}
                            fill={fill}
                            fillOpacity={0.18}
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isBest ? 6.2 : 5.2}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={1.6}
                        />
                        {isBest && (
                          <text
                            x={cx}
                            y={cy + 15.5}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight={650}
                            fill={stroke}
                          >
                            {point.label} ({point.yieldPercent.toFixed(1)}%)
                          </text>
                        )}
                      </g>
                    );
                  },
                )}
              </>
            );
          })()}
        </svg>

        {hovered && (
          <div className="opt-sota-hover-bar" role="status">
            <span
              className="opt-badge"
              data-tone={hovered.kind === "literature" ? "warn" : "blue"}
            >
              {hovered.kind === "literature" ? "文献 SOTA" : "本轮实测"} · {hovered.badge}
            </span>
            <strong>收率 {hovered.yieldPercent.toFixed(1)}%</strong>
            {hovered.selectivityPercent !== undefined && (
              <span>选择性 {hovered.selectivityPercent.toFixed(1)}%</span>
            )}
            {hovered.temperatureC !== undefined && <span>{hovered.temperatureC} °C</span>}
            {hovered.timeHours !== undefined && <span>{hovered.timeHours} h</span>}
            {hovered.catalyst && <span>催化剂: {hovered.catalyst}</span>}
            {hovered.solvent && <span>溶剂: {hovered.solvent}</span>}
            <span className="opt-sota-hover-title">{hovered.title}</span>
          </div>
        )}
      </div>

      {/* Condition Mildness & Gap Diagnosis Bullets + Discussion Copy Box */}
      <div className="opt-sota-bottom-grid">
        <div className="opt-sota-insights-box">
          <span className="opt-field-label">反应温和度与差距归因诊断</span>
          <ul className="opt-sota-insights-list">
            {diagnosis.diagnosticInsights.length > 0 ? (
              diagnosis.diagnosticInsights.map((insight, idx) => (
                <li key={idx}>{insight}</li>
              ))
            ) : (
              <li>
                文献最优条件：{diagnosis.literatureBestConditionSummary || diagnosis.literatureBestRef}（收率{" "}
                {diagnosis.literatureBestYield.toFixed(1)}%）。
              </li>
            )}
          </ul>
        </div>

        <div className="opt-sota-discussion-box">
          <div className="opt-sota-discussion-header">
            <span className="opt-field-label">论文 Discussion 对标论述草稿（含文献溯源引用）</span>
            <div className="opt-item-meta">
              {copiedDiscussion && (
                <span className="opt-badge" data-tone="green" role="status">
                  ✓ 已复制至剪贴板
                </span>
              )}
              <button
                type="button"
                className="opt-btn opt-btn-soft opt-btn-xs"
                data-testid="optimization-sota-copy-discussion"
                onClick={() => void handleCopyDiscussion()}
              >
                复制论文 Discussion 对比段落
              </button>
            </div>
          </div>
          <p className="opt-sota-discussion-text">
            {diagnosis.discussionDraftParagraph}
          </p>
        </div>
      </div>
    </section>
  );
};
