import { useEffect, useMemo, useState, type PointerEvent } from "react";
import {
  buildLocalHplcCommentary,
  datasetFromHplcBatch,
  hplcCurveToCsv,
  parseLocalHplcCurveQuery,
  resolveHplcCurve,
  suggestHplcCurvePrompts,
  type HplcCurveCommentary,
  type HplcCurveSpec,
  type ResolvedHplcCurve,
} from "../../shared/hplc/curve-assistant";
import type { HplcAPI } from "../../shared/hplc/ipc";
import {
  hplcSampleStatistics,
  hplcStatisticsAnomaly,
  resolveHplcStatisticsPreset,
} from "../../shared/hplc/statistics";
import type { HplcStatisticsSettings } from "../../shared/hplc/statistics-layout";
import { hplcTrendSegments } from "../../shared/hplc/trends";
import type { HplcBatch } from "../../shared/hplc/types";
import { Icon } from "../components/Icon";
import { hplcChartColors } from "../hplc/HplcCharts";
import { num, shortFile } from "../hplc/HplcParts";
import "../hplc/hplc.css";
import { downloadText } from "../utils/download";
import { resolveHplcClient } from "./hplcTools";
import type { ResearchHplcBatchResult } from "./types";

export interface HplcConversationCardProps {
  result: ResearchHplcBatchResult;
  hplcAPI?: Partial<HplcAPI>;
  onOpenBatch(batchID: string,chart?:boolean): void;
}

export function HplcConversationCard({
  result,
  hplcAPI,
  onOpenBatch,
}: HplcConversationCardProps) {
  const [batch, setBatch] = useState<HplcBatch>();
  const [settings, setSettings] = useState<HplcStatisticsSettings>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [customSpec, setCustomSpec] = useState<HplcCurveSpec>();
  const [customCommentary, setCustomCommentary] = useState<HplcCurveCommentary>();
  const [expandedRows, setExpandedRows] = useState(false);
  const [preview,setPreview] = useState(false);

  useEffect(() => {
    if (!preview) return;
    let alive = true;
    setLoading(true);
    setLoadError("");
    setCustomSpec(undefined);
    setCustomCommentary(undefined);
    const client = resolveHplcClient(hplcAPI);
    if (!client) {
      setLoading(false);
      return;
    }
    void client
      .get(result.batchID)
      .then(async (loaded) => {
        if (!alive) return;
        setBatch(loaded);
        if (client.statisticsSettings) {
          try {
            const nextSettings = await client.statisticsSettings(loaded.id);
            if (alive) setSettings(nextSettings);
          } catch {
            /* Optional preset settings */
          }
        }
      })
      .catch((cause: unknown) => {
        if (alive) {
          setLoadError(
            cause instanceof Error ? cause.message : "未能读取批次详情。",
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [result.batchID, hplcAPI, preview]);

  const preset = useMemo(
    () => (batch && settings ? resolveHplcStatisticsPreset(batch, settings) : undefined),
    [batch, settings],
  );
  const dataset = useMemo(
    () => (batch ? datasetFromHplcBatch(batch, preset) : undefined),
    [batch, preset],
  );
  const table = useMemo(
    () => (batch ? hplcSampleStatistics([batch], preset) : undefined),
    [batch, preset],
  );

  const activeSpec = useMemo(() => {
    if (customSpec) return customSpec;
    if (result.spec) return result.spec;
    if (!dataset) return undefined;
    const defaultPrompt =
      suggestHplcCurvePrompts(dataset)[0] ?? "生成主要产物产率随样品编号变化的曲线";
    return parseLocalHplcCurveQuery(defaultPrompt, dataset);
  }, [customSpec, result.spec, dataset]);

  const resolved = useMemo(
    () => (dataset && activeSpec ? resolveHplcCurve(dataset, activeSpec) : undefined),
    [dataset, activeSpec],
  );

  const commentary = useMemo(() => {
    if (customCommentary) return customCommentary;
    if (result.commentary) return result.commentary;
    return resolved ? buildLocalHplcCommentary(resolved) : undefined;
  }, [customCommentary, result.commentary, resolved]);

  const promptChips = useMemo(
    () => (dataset ? suggestHplcCurvePrompts(dataset).slice(0, 4) : []),
    [dataset],
  );

  const previewLimit = expandedRows ? 25 : 8;
  const previewRows = table?.rows.slice(0, previewLimit) ?? [];

  return (
    <section
      className="hplc-card"
      aria-label={"HPLC 批次分析卡片 · " + result.batchName}
      style={{
        marginTop: 10,
        marginBottom: 8,
        padding: "14px 15px",
        display: "grid",
        gap: 11,
      }}
    >
      <div className="hplc-row" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
            <Icon name="chart" size={17} />
            <strong style={{ fontSize: 14, color: "var(--ink)" }}>
              {result.batchName}
            </strong>
            {commentary && (
              <span
                className="hplc-state"
                data-state={commentary.source === "ai" ? "parsed" : undefined}
              >
                {commentary.source === "ai"
                  ? `DeepSeek · ${commentary.model ?? "AI"}`
                  : "本地统计核验"}
              </span>
            )}
          </div>
          <div className="batch-brief">{result.sampleCount} 个样品 · {result.quantifiedCount} 个已定量 · {result.anomalyCount} 个待核对</div>
          {preview && batch?.config.reaction.conditionNotes && (
            <p
              style={{
                margin: "4px 0 0",
                fontSize: 12,
                color: "var(--graphite)",
              }}
            >
              {batch.config.reaction.conditionNotes}
            </p>
          )}
        </div>
        <div className="hplc-actions">
          <button type="button" className="button secondary-button hplc-small" aria-expanded={preview} onClick={()=>setPreview(v=>!v)}>
            {preview?"收起预览":"预览"}
          </button>
          {result.spec && <button type="button" className="button secondary-button hplc-small"
            onClick={()=>onOpenBatch(result.batchID,true)}>打开曲线</button>}
          {preview && resolved && resolved.series.length > 0 && (
            <button
              type="button"
              className="button secondary-button hplc-small"
              onClick={() =>
                downloadText(
                  `${result.batchName}-curve.csv`,
                  hplcCurveToCsv(resolved),
                )
              }
            >
              导出曲线 CSV
            </button>
          )}
          <button
            type="button"
            className="button primary-button hplc-small"
            onClick={() => onOpenBatch(result.batchID)}
          >
            打开统计表
          </button>
        </div>
      </div>

      {preview && <>
      <dl
        className="hplc-metrics"
        style={{
          margin: 0,
          gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))",
        }}
      >
        <div style={{ padding: "8px 10px" }}>
          <dt>样品总数</dt>
          <dd style={{ fontSize: 18 }}>{result.sampleCount}</dd>
        </div>
        <div style={{ padding: "8px 10px" }}>
          <dt>已定量</dt>
          <dd style={{ fontSize: 18 }}>{result.quantifiedCount}</dd>
        </div>
        <div data-alert={result.anomalyCount > 0} style={{ padding: "8px 10px" }}>
          <dt>待复核/异常</dt>
          <dd style={{ fontSize: 18 }}>{result.anomalyCount}</dd>
        </div>
        {batch && (
          <>
            <div style={{ padding: "8px 10px" }}>
              <dt>标准曲线</dt>
              <dd style={{ fontSize: 18 }}>{batch.curves.length}</dd>
            </div>
            <div style={{ padding: "8px 10px" }}>
              <dt>实验分组</dt>
              <dd style={{ fontSize: 18 }}>{dataset?.groups.length ?? 0}</dd>
            </div>
          </>
        )}
      </dl>

      {loading && (
        <p className="hplc-caption" role="status" style={{ margin: 0 }}>
          正在读取批次曲线与分栏统计表…
        </p>
      )}
      {loadError && (
        <p className="hplc-inline-warning" role="alert" style={{ margin: 0 }}>
          {loadError}
        </p>
      )}

      {resolved && resolved.series.length > 0 && dataset && (
        <div style={{ display: "grid", gap: 8 }}>
          {promptChips.length > 1 && (
            <div
              style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}
              aria-label="快速切换曲线视图"
            >
              <small style={{ color: "var(--graphite)", fontSize: 11 }}>快捷曲线：</small>
              {promptChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="button secondary-button hplc-small"
                  style={{ fontSize: 11, padding: "2px 8px", minHeight: 24 }}
                  onClick={() => {
                    const nextSpec = parseLocalHplcCurveQuery(chip, dataset);
                    const nextResolved = resolveHplcCurve(dataset, nextSpec);
                    setCustomSpec(nextSpec);
                    setCustomCommentary(buildLocalHplcCommentary(nextResolved));
                  }}
                >
                  {chip.length > 26 ? chip.slice(0, 25) + "…" : chip}
                </button>
              ))}
              {customSpec && (
                <button
                  type="button"
                  className="button hplc-small"
                  style={{ fontSize: 11, padding: "2px 8px", minHeight: 24 }}
                  onClick={() => {
                    setCustomSpec(undefined);
                    setCustomCommentary(undefined);
                  }}
                >
                  恢复初始曲线
                </button>
              )}
            </div>
          )}
          <EmbeddedResolvedCurvePlot resolved={resolved} />
        </div>
      )}

      {commentary && (
        <div
          style={{
            padding: "9px 11px",
            borderRadius: 10,
            border: "1px solid var(--line)",
            background: "var(--paper)",
            fontSize: 12.5,
            lineHeight: 1.55,
          }}
        >
          <strong style={{ display: "block", color: "var(--ink)", marginBottom: 4 }}>
            {commentary.headline}
          </strong>
          {commentary.findings.length > 0 && (
            <ul style={{ margin: "4px 0 0", paddingLeft: 18, color: "var(--ink)" }}>
              {commentary.findings.slice(0, 4).map((finding, index) => (
                <li key={index}>{finding}</li>
              ))}
            </ul>
          )}
          {commentary.anomalies.length > 0 && (
            <p
              style={{
                margin: "6px 0 0",
                color: "var(--warning)",
                fontSize: 12,
              }}
            >
              异常提示：{commentary.anomalies.slice(0, 3).join("；")}
            </p>
          )}
        </div>
      )}

      {table && previewRows.length > 0 && (
        <div style={{ display: "grid", gap: 6, minWidth: 0 }}>
          <div className="hplc-row">
            <strong style={{ fontSize: 12.5, color: "var(--ink)" }}>
              内置分栏样品统计预览（前 {previewRows.length} / {table.rows.length} 行）
            </strong>
            {table.rows.length > 8 && (
              <button
                type="button"
                className="button secondary-button hplc-small"
                onClick={() => setExpandedRows((value) => !value)}
              >
                {expandedRows ? "收起至前 8 行" : `展开前 ${Math.min(25, table.rows.length)} 行`}
              </button>
            )}
          </div>
          <CompactMultiHeaderPreview table={table} rows={previewRows} />
        </div>
      )}
      </>}
    </section>
  );
}

function CompactMultiHeaderPreview({
  table,
  rows,
}: {
  table: ReturnType<typeof hplcSampleStatistics>;
  rows: ReturnType<typeof hplcSampleStatistics>["rows"];
}) {
  // Keep compact conversation preview focused on compound columns + key trailing QC columns
  const compoundColCount = table.compounds.reduce(
    (sum, group) => sum + group.headers.length,
    0,
  );
  const keptTrailingLabels = new Set(["转化率 (%)", "样品状态", "定量及质量提示", "来源文件"]);
  const trailingIndices = table.trailing
    .map((label, offset) => ({ label, index: 1 + compoundColCount + offset }))
    .filter(({ label }) => keptTrailingLabels.has(label));

  return (
    <div
      className="hplc-workbook-scroll hplc-live-sheet"
      style={{ marginTop: 0, maxHeight: 280 }}
      tabIndex={0}
      aria-label="HPLC 批次内置统计表预览"
    >
      <table className="hplc-workbook-grid hplc-live-grid" aria-label="内置统计表预览">
        <thead>
          <tr>
            <th rowSpan={2} scope="col" data-pinned="true">
              编号
            </th>
            {table.compounds.map((group, index) => (
              <th
                key={group.key}
                colSpan={group.headers.length}
                scope="colgroup"
                data-band={index % 3}
              >
                {group.title}
              </th>
            ))}
            {trailingIndices.length > 0 && (
              <th colSpan={trailingIndices.length} scope="colgroup">
                核对与状态
              </th>
            )}
          </tr>
          <tr>
            {table.compounds.flatMap((group, index) =>
              group.headers.map((label, column) => (
                <th key={`${group.key}:${column}`} scope="col" data-band={index % 3}>
                  {label}
                </th>
              )),
            )}
            {trailingIndices.map(({ label }) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-excluded={row.sample.excluded}>
              <th
                scope="row"
                data-pinned="true"
                title={row.sample.path}
                data-review={row.sample.excluded || undefined}
              >
                {String(row.values[0] ?? "—")}
              </th>
              {Array.from({ length: compoundColCount }, (_, idx) => {
                const column = idx + 1;
                const value = row.values[column];
                const format = table.formats[column];
                if (typeof value === "number") {
                  return (
                    <td
                      key={column}
                      data-amount="true"
                      data-anomaly={
                        hplcStatisticsAnomaly(value, format?.percentage) || undefined
                      }
                    >
                      {format ? value.toFixed(format.digits) : num(value)}
                    </td>
                  );
                }
                return <td key={column}>{value ?? "—"}</td>;
              })}
              {trailingIndices.map(({ label, index }) => {
                const value = row.values[index];
                const format = table.formats[index];
                if (typeof value === "number") {
                  return (
                    <td
                      key={index}
                      data-amount="true"
                      data-anomaly={
                        hplcStatisticsAnomaly(value, format?.percentage) || undefined
                      }
                    >
                      {format ? value.toFixed(format.digits) : num(value)}
                    </td>
                  );
                }
                if (label === "样品状态") {
                  return (
                    <td key={index}>
                      <span
                        className="hplc-state"
                        data-state={row.sample.excluded ? "review" : "parsed"}
                      >
                        {value}
                      </span>
                    </td>
                  );
                }
                return (
                  <td
                    key={index}
                    data-review={(label === "定量及质量提示" && !!value) || undefined}
                    title={typeof value === "string" ? value : undefined}
                  >
                    {label === "来源文件" && typeof value === "string"
                      ? shortFile(value)
                      : value ?? ""}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmbeddedResolvedCurvePlot({ resolved }: { resolved: ResolvedHplcCurve }) {
  const [hovered, setHovered] = useState(-1);
  const [pinned, setPinned] = useState(0);

  if (resolved.chartKind === "scatter" && resolved.scatter && resolved.series.length >= 2) {
    return <EmbeddedScatterPlot resolved={resolved} />;
  }

  const categories = resolved.categories;
  const focus =
    hovered >= 0 && hovered < categories.length
      ? hovered
      : Math.min(Math.max(0, pinned), Math.max(0, categories.length - 1));
  const width = Math.max(660, Math.min(2_600, categories.length * (resolved.chartKind === "bar" ? 38 : 10) + 110));
  const height = 270;
  const left = 74;
  const right = 22;
  const top = 26;
  const bottom = 58;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  let lowest = Infinity;
  let highest = -Infinity;
  for (const series of resolved.series) {
    series.values.forEach((value, idx) => {
      if (value === undefined || !Number.isFinite(value)) return;
      const sd = series.sd?.[idx] ?? 0;
      lowest = Math.min(lowest, value - sd);
      highest = Math.max(highest, value + sd);
    });
  }
  if (!Number.isFinite(lowest) || !Number.isFinite(highest)) {
    lowest = 0;
    highest = 100;
  }
  const span = highest - lowest || Math.abs(highest) || 1;
  const min = resolved.chartKind === "bar" && lowest >= 0 ? 0 : lowest >= 0 ? Math.max(0, lowest - span * 0.08) : lowest - span * 0.08;
  const max = highest + span * 0.09;
  const y = (value: number) => top + ((max - value) * plotHeight) / (max - min || 1);
  const xLine = (index: number) =>
    left + (categories.length <= 1 ? plotWidth / 2 : (plotWidth * index) / (categories.length - 1));
  const slotWidth = plotWidth / Math.max(1, categories.length);
  const xCategory = (index: number) =>
    resolved.chartKind === "bar" ? left + slotWidth * (index + 0.5) : xLine(index);

  const tickCount = Math.min(categories.length, Math.max(2, Math.floor(plotWidth / 105)));
  const xTicks =
    categories.length <= 1
      ? [0]
      : Array.from({ length: tickCount }, (_, i) =>
          Math.round((i * (categories.length - 1)) / (tickCount - 1 || 1)),
        );
  const yTicks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);

  const locateIndex = (event: PointerEvent<SVGSVGElement>) => {
    if (!categories.length) return -1;
    const rect = event.currentTarget.getBoundingClientRect();
    const scaled = ((event.clientX - rect.left) * width) / (rect.width || width);
    if (scaled < left - 8 || scaled > width - right + 8) return -1;
    if (resolved.chartKind === "bar") {
      return Math.min(
        categories.length - 1,
        Math.max(0, Math.floor((scaled - left) / slotWidth)),
      );
    }
    return Math.min(
      categories.length - 1,
      Math.max(0, Math.round(((scaled - left) * (categories.length - 1)) / (plotWidth || 1))),
    );
  };

  const activeCategory = categories[focus];

  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div className="hplc-chart-scroll" tabIndex={0} aria-label={resolved.title}>
        <svg
          className="hplc-trend-svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          style={{ minWidth: Math.min(width, 560) }}
          role="img"
          aria-label={resolved.title}
          onPointerMove={(event) => setHovered(locateIndex(event))}
          onPointerLeave={() => setHovered(-1)}
          onPointerDown={(event) => {
            const idx = locateIndex(event);
            if (idx >= 0) setPinned(idx);
          }}
        >
          <rect width={width} height={height} fill="#ffffff" />
          <text x={left} y={17} fontWeight={650} fontSize={12} fill="#1d3552">
            {resolved.title}
          </text>
          <text
            transform={`translate(16 ${top + plotHeight / 2}) rotate(-90)`}
            textAnchor="middle"
            fontSize={11}
          >
            {resolved.yLabel}
          </text>
          {yTicks.map((value, index) => (
            <g key={index} className="hplc-trend-tick">
              <line x1={left} y1={y(value)} x2={width - right} y2={y(value)} stroke="#dbe5f0" />
              <text x={left - 7} y={y(value) + 4} textAnchor="end">
                {Number(value.toPrecision(4)).toString()}
              </text>
            </g>
          ))}
          <path
            d={`M ${left} ${top} V ${top + plotHeight} H ${width - right}`}
            fill="none"
            stroke="#7f92aa"
          />
          {resolved.percentage && min < 100 && max > 100 && (
            <line
              x1={left}
              x2={width - right}
              y1={y(100)}
              y2={y(100)}
              stroke="#b46960"
              strokeDasharray="4 4"
            />
          )}
          {focus >= 0 && categories.length > 0 && (
            <line
              x1={xCategory(focus)}
              x2={xCategory(focus)}
              y1={top}
              y2={top + plotHeight}
              stroke="#a0b3c9"
              strokeDasharray="3 3"
            />
          )}
          {xTicks.map((index, tickIdx) => {
            const label = categories[index]?.label ?? "";
            return (
              <text
                key={`${index}:${tickIdx}`}
                className="hplc-trend-tick"
                x={xCategory(index)}
                y={top + plotHeight + 18}
                textAnchor={
                  categories.length === 1
                    ? "middle"
                    : tickIdx === 0
                      ? "start"
                      : tickIdx === xTicks.length - 1
                        ? "end"
                        : "middle"
                }
              >
                <title>{label}</title>
                {label.length > 15 ? label.slice(0, 14) + "…" : label}
              </text>
            );
          })}
          <text x={left + plotWidth / 2} y={height - 10} textAnchor="middle" fontSize={11}>
            {resolved.xLabel}
          </text>

          {resolved.chartKind === "bar"
            ? categories.map((category, catIdx) => {
                const barWidth = Math.min(
                  34,
                  (slotWidth * 0.78) / Math.max(1, resolved.series.length),
                );
                const groupTotal = barWidth * resolved.series.length;
                const center = xCategory(catIdx);
                return (
                  <g key={category.id}>
                    {resolved.series.map((series, sIdx) => {
                      const value = series.values[catIdx];
                      if (value === undefined || !Number.isFinite(value)) return null;
                      const color = hplcChartColors[sIdx % hplcChartColors.length];
                      const bx = center - groupTotal / 2 + sIdx * barWidth;
                      const y0 = y(Math.max(0, min));
                      const y1 = y(value);
                      const sd = series.sd?.[catIdx];
                      const cx = bx + barWidth / 2;
                      return (
                        <g key={series.id}>
                          <rect
                            x={bx + 1}
                            y={Math.min(y0, y1)}
                            width={Math.max(1, barWidth - 2)}
                            height={Math.max(1, Math.abs(y0 - y1))}
                            rx={2}
                            fill={color}
                          >
                            <title>
                              {category.label} · {series.label}: {value.toFixed(series.digits)}
                              {series.unit}
                            </title>
                          </rect>
                          {sd !== undefined && sd > 0 && (
                            <path
                              d={`M ${cx} ${y(value - sd)} V ${y(value + sd)} M ${cx - 3} ${y(value - sd)} h 6 M ${cx - 3} ${y(value + sd)} h 6`}
                              stroke="#1b2e44"
                            />
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })
            : resolved.series.map((series, sIdx) => {
                const color = hplcChartColors[sIdx % hplcChartColors.length];
                const showDots = categories.length <= 150;
                return (
                  <g key={series.id}>
                    {hplcTrendSegments(series.values).map((segment) => (
                      <g key={segment[0].index}>
                        {segment.length > 1 && (
                          <polyline
                            points={segment
                              .map(({ index, value }) => `${xLine(index)},${y(value)}`)
                              .join(" ")}
                            fill="none"
                            stroke={color}
                            strokeWidth={1.85}
                            strokeLinejoin="round"
                          />
                        )}
                        {segment.map(({ index, value }) => {
                          const anomaly = hplcStatisticsAnomaly(value, series.percentage);
                          if (!showDots && !anomaly && index !== focus && segment.length > 1) {
                            return null;
                          }
                          return (
                            <circle
                              key={index}
                              cx={xLine(index)}
                              cy={y(value)}
                              r={anomaly || index === focus ? 3.9 : 2.2}
                              fill={anomaly ? "#b63832" : color}
                              stroke="#ffffff"
                              strokeWidth={anomaly || index === focus ? 1.1 : 0.5}
                            >
                              <title>
                                {categories[index]?.label} · {series.label} ·{" "}
                                {value.toFixed(series.digits)}
                                {series.unit}
                              </title>
                            </circle>
                          );
                        })}
                      </g>
                    ))}
                  </g>
                );
              })}
        </svg>
      </div>

      <div className="hplc-row" style={{ fontSize: 12 }}>
        <div className="hplc-legend">
          {resolved.series.map((series, index) => (
            <span key={series.id}>
              <i
                style={{
                  backgroundColor: hplcChartColors[index % hplcChartColors.length],
                }}
              />
              {series.label}
            </span>
          ))}
        </div>
        {activeCategory && (
          <div className="hplc-trend-values">
            <span>
              <strong>{activeCategory.label}</strong>
              {activeCategory.group && activeCategory.group !== activeCategory.label
                ? ` (${activeCategory.group})`
                : ""}
            </span>
            {resolved.series.map((series) => {
              const val = series.values[focus];
              return (
                <span
                  key={series.id}
                  data-anomaly={
                    (val !== undefined &&
                      hplcStatisticsAnomaly(val, series.percentage)) ||
                    undefined
                  }
                >
                  {series.label}:{" "}
                  <strong>
                    {val === undefined
                      ? "—"
                      : `${val.toFixed(series.digits)}${series.unit === "%" ? "%" : series.unit ? " " + series.unit : ""}`}
                  </strong>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function EmbeddedScatterPlot({ resolved }: { resolved: ResolvedHplcCurve }) {
  const scatter = resolved.scatter!;
  const points = scatter.points;
  const width = 660;
  const height = 265;
  const left = 74;
  const right = 24;
  const top = 28;
  const bottom = 52;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 1;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 1;
  const padX = (maxX - minX || 1) * 0.08;
  const padY = (maxY - minY || 1) * 0.08;
  const x0 = minX - padX;
  const x1 = maxX + padX;
  const y0 = minY - padY;
  const y1 = maxY + padY;
  const sx = (v: number) => left + ((v - x0) * plotWidth) / (x1 - x0 || 1);
  const sy = (v: number) => top + ((y1 - v) * plotHeight) / (y1 - y0 || 1);
  const xTicks = Array.from({ length: 5 }, (_, i) => x0 + ((x1 - x0) * i) / 4);
  const yTicks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);

  return (
    <div className="hplc-chart-scroll" tabIndex={0} aria-label={resolved.title}>
      <svg
        className="hplc-trend-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ minWidth: 540 }}
        role="img"
        aria-label={resolved.title}
      >
        <rect width={width} height={height} fill="#ffffff" />
        <text x={left} y={18} fontWeight={650} fontSize={12} fill="#1d3552">
          {resolved.title}
          {scatter.fit ? ` · R² = ${scatter.fit.r2.toFixed(3)} (n = ${scatter.fit.n})` : ""}
        </text>
        <text
          transform={`translate(16 ${top + plotHeight / 2}) rotate(-90)`}
          textAnchor="middle"
          fontSize={11}
        >
          {resolved.yLabel}
        </text>
        {yTicks.map((val, idx) => (
          <g key={idx} className="hplc-trend-tick">
            <line x1={left} y1={sy(val)} x2={width - right} y2={sy(val)} stroke="#dbe5f0" />
            <text x={left - 7} y={sy(val) + 4} textAnchor="end">
              {Number(val.toPrecision(4)).toString()}
            </text>
          </g>
        ))}
        {xTicks.map((val, idx) => (
          <text
            key={idx}
            className="hplc-trend-tick"
            x={sx(val)}
            y={top + plotHeight + 18}
            textAnchor="middle"
          >
            {Number(val.toPrecision(4)).toString()}
          </text>
        ))}
        <path
          d={`M ${left} ${top} V ${top + plotHeight} H ${width - right}`}
          fill="none"
          stroke="#7f92aa"
        />
        <text x={left + plotWidth / 2} y={height - 10} textAnchor="middle" fontSize={11}>
          {resolved.xLabel}
        </text>
        {scatter.fit && xs.length >= 2 && (
          <line
            x1={sx(minX)}
            y1={sy(scatter.fit.slope * minX + scatter.fit.intercept)}
            x2={sx(maxX)}
            y2={sy(scatter.fit.slope * maxX + scatter.fit.intercept)}
            stroke="#137c79"
            strokeWidth={1.8}
            strokeDasharray="5 4"
          />
        )}
        {points.map((point) => (
          <circle
            key={point.id}
            cx={sx(point.x)}
            cy={sy(point.y)}
            r={3.6}
            fill={hplcChartColors[0]}
            stroke="#ffffff"
            strokeWidth={0.9}
          >
            <title>
              {point.label}: ({Number(point.x.toPrecision(4))}, {Number(point.y.toPrecision(4))})
            </title>
          </circle>
        ))}
      </svg>
    </div>
  );
}
