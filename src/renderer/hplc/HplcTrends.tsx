import { useEffect, useMemo, useState, type PointerEvent } from "react";
import type { HplcStatisticsAPI } from "../../shared/hplc/ipc";
import { hplcStatisticsAnomaly, resolveHplcStatisticsPreset } from "../../shared/hplc/statistics";
import type { HplcStatisticsSettings } from "../../shared/hplc/statistics-layout";
import { hplcTrendData, hplcTrendSegments, type HplcTrendIndicator, type HplcTrendSample, type HplcTrendSeries } from "../../shared/hplc/trends";
import type { HplcBatch } from "../../shared/hplc/types";
import { hplcChartColors } from "./HplcCharts";

type DrawnSeries = HplcTrendSeries & { color: string };

export function HplcTrends({ batch, api }: { batch: HplcBatch; api: Pick<HplcStatisticsAPI, "statisticsSettings"> }) {
  const [settings, setSettings] = useState<HplcStatisticsSettings>();
  useEffect(() => {
    let active = true;
    void api.statisticsSettings(batch.id).then((value) => { if (active) setSettings(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [api, batch]);

  const preset = settings && resolveHplcStatisticsPreset(batch, settings);
  const { samples, indicators } = useMemo(() => hplcTrendData(batch, preset), [batch, preset]);
  return <HplcTrendChart
    samples={samples.map((sample) => ({ ...sample, label: sample.sample }))} indicators={indicators}
    title="样品趋势" description={batch.name + " · " + samples.length + " 个样品"} />;
}

export function HplcTrendChart({
  samples, indicators, title, description, axis = "样品编号", item = "样品",
  seriesLabel = "化合物", panelLabel = "数据曲线", embedded = false,
}: {
  samples: readonly HplcTrendSample[];
  indicators: readonly HplcTrendIndicator[];
  title: string;
  description: string;
  axis?: string;
  item?: string;
  seriesLabel?: string;
  panelLabel?: string;
  embedded?: boolean;
}) {
  const [metricID, setMetricID] = useState("");
  const [seriesID, setSeriesID] = useState("");
  const [group, setGroup] = useState("");
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [picked, setPicked] = useState("");
  const [hovered, setHovered] = useState("");
  const indicator = indicators.find(({ id }) => id === metricID) ?? indicators[0];
  const groups = [...new Set(samples.flatMap(({ group }) => group ? [group] : []))].sort();
  const selection = samples.flatMap((sample, index) => !group || sample.group === group ? [{ sample, index }] : []);
  const selectedSeries = indicator?.series.some(({ id }) => id === seriesID) ? seriesID : "";
  const curves = indicator?.series.flatMap((curve, index): DrawnSeries[] =>
    !selectedSeries || curve.id === selectedSeries ? [{
      ...curve, color: hplcChartColors[index % hplcChartColors.length],
      values: selection.map(({ sample, index }) => !includeExcluded && sample.excluded ? undefined : curve.values[index]),
      displayValues: curve.displayValues && selection.map(({ index }) => curve.displayValues?.[index]),
    }] : []) ?? [];
  const count = selection.filter((_, index) => curves.some(({ values }) => values[index] !== undefined)).length;
  const defaultRow = selection.findIndex((_, index) => curves.some(({ values }) => values[index] !== undefined));
  const exact = selection.findIndex(({ sample }) => sample.id === (hovered || picked));
  const focus = exact >= 0 ? exact : defaultRow;
  const inspected = selection[focus]?.sample;
  const hasAnomaly = curves.some(({ values }) => values.some((value) =>
    value !== undefined && hplcStatisticsAnomaly(value, indicator?.percentage)));

  return <section className={embedded ? "hplc-trends" : "hplc-card hplc-trends"} aria-label={panelLabel}>
    <div className="hplc-row hplc-section-head"><div>
      <h2>{title}</h2>
      <p title={description}>{description}</p>
    </div></div>
    {indicator ? <>
      <div className="hplc-filters hplc-trend-controls">
        <label>指标 <select aria-label="曲线指标" value={indicator.id} onChange={(event) => {
          setMetricID(event.target.value);
          setSeriesID("");
          setHovered("");
        }}>
          {indicators.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select></label>
        {indicator.series.length > 1 && <label>{seriesLabel} <select aria-label={"曲线" + seriesLabel} value={selectedSeries}
          onChange={(event) => setSeriesID(event.target.value)}>
          <option value="">全部{seriesLabel}</option>
          {indicator.series.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>}
        {groups.length > 1 && <label>实验组 <select aria-label="曲线实验组" value={group} onChange={(event) => {
          setGroup(event.target.value);
          setHovered("");
          setPicked("");
        }}>
          <option value="">全部实验组</option>{groups.map((name) => <option key={name}>{name}</option>)}
        </select></label>}
        {samples.some(({ excluded }) => excluded) && <label className="hplc-check">
          <input type="checkbox" checked={includeExcluded} onChange={(event) => setIncludeExcluded(event.target.checked)} />
          显示已排除{item}
        </label>}
        <span className="hplc-trend-coverage">{count} / {selection.length} 个{item}有绘制值</span>
      </div>
      {count > 0 ? <>
        <div className="hplc-chart-scroll" tabIndex={0} aria-label={item + "曲线绘图区"}>
          <TrendPlot samples={selection.map(({ sample }) => sample)} indicator={indicator} curves={curves} focus={focus}
            axis={axis} item={item}
            onPoint={(index) => setHovered(selection[index]?.sample.id ?? "")}
            onPin={(index) => setPicked(selection[index]?.sample.id ?? "")} />
        </div>
        <div className="hplc-legend hplc-trend-legend" aria-label="曲线图例">
          {curves.map(({ id, title, color }) => <span key={id}><i style={{ backgroundColor: color }} />{title}</span>)}
          {hasAnomaly && <span><i className="hplc-trend-anomaly-dot" />百分比超限</span>}
        </div>
        {inspected && <div className="hplc-row hplc-trend-readout">
          <label>查看{item} <select aria-label={"查看曲线" + item} value={inspected.id} onChange={(event) => {
            setHovered("");
            setPicked(event.target.value);
          }}>
            {selection.map(({ sample }, index) => <option key={sample.id} value={sample.id}>{index + 1} · {sample.label}</option>)}
          </select></label>
          <div className="hplc-trend-values" aria-label={"选中" + item + "数值"} title={inspected.path}>
            {inspected.detail && <span>{inspected.detail}</span>}
            {(inspected.review || inspected.excluded) && <span className="hplc-state" data-state="review">{inspected.review || "已排除"}</span>}
            {curves.map(({ id, title, values, displayValues }) => {
              const value = values[focus];
              return <span key={id} data-anomaly={value !== undefined && hplcStatisticsAnomaly(value, indicator.percentage) || undefined}>
                {title} <strong>{value === undefined ? "—" : displayValues?.[focus] ?? value.toFixed(indicator.digits)}</strong>
              </span>;
            })}
          </div>
        </div>}
      </> : <p className="hplc-empty" role="status">当前筛选下没有可绘制的数值。</p>}
    </> : <p className="hplc-empty" role="status">当前数据暂无可绘制的数值。</p>}
  </section>;
}

function TrendPlot({ samples, indicator, curves, focus, axis, item, onPoint, onPin }: {
  samples: readonly HplcTrendSample[];
  indicator: HplcTrendIndicator;
  curves: DrawnSeries[];
  focus: number;
  axis: string;
  item: string;
  onPoint(index: number): void;
  onPin(index: number): void;
}) {
  const width = Math.max(760, Math.min(3_800, samples.length * 9 + 100));
  const height = 380, left = 82, right = 25, top = 21, bottom = 69;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  let lowest = Infinity, highest = -Infinity;
  for (const series of curves) for (const n of series.values) {
    if (n === undefined) continue;
    lowest = Math.min(lowest, n);
    highest = Math.max(highest, n);
  }
  const padding = (highest - lowest || Math.abs(highest) || 1) * .07;
  const min = lowest >= 0 ? Math.max(0, lowest - padding) : lowest - padding;
  const max = highest + padding;
  const y = (value: number) => top + (max - value) * plotHeight / (max - min);
  const x = (index: number) => left + (samples.length === 1 ? plotWidth / 2 : plotWidth * index / (samples.length - 1));
  const tickCount = Math.min(samples.length, Math.max(2, Math.floor(plotWidth / 115)));
  const xTicks = Array.from({ length: tickCount }, (_, i) => Math.round(i * (samples.length - 1) / (tickCount - 1 || 1)));
  const yTicks = Array.from({ length: 6 }, (_, i) => min + (max - min) * i / 5);
  const pointIndex = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const scaled = (event.clientX - box.left) * width / box.width;
    if (scaled < left - 6 || scaled > width - right + 6) return -1;
    return Math.min(samples.length - 1, Math.max(0, Math.round((scaled - left) * (samples.length - 1) / plotWidth)));
  };
  const showPoints = samples.length <= 180;

  return <svg className="hplc-trend-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    style={{ minWidth: width }}
    role="img" aria-label={indicator.label + " " + item + "曲线"}
    onPointerMove={(event) => onPoint(pointIndex(event))} onPointerLeave={() => onPoint(-1)}
    onPointerDown={(event) => { const index = pointIndex(event); if (index >= 0) onPin(index); }}>
    <rect width={width} height={height} fill="#fff" />
    <text transform={`translate(17 ${top + plotHeight / 2}) rotate(-90)`} textAnchor="middle">{indicator.label}</text>
    {yTicks.map((value, index) => <g key={index} className="hplc-trend-tick">
      <line x1={left} y1={y(value)} x2={width - right} y2={y(value)} stroke="#dbe5f0" />
      <text x={left - 8} y={y(value) + 4} textAnchor="end">{Number(value.toPrecision(4)).toString()}</text>
    </g>)}
    <path d={`M ${left} ${top} V ${top + plotHeight} H ${width - right}`} fill="none" stroke="#7f92aa" />
    {indicator.percentage && min < 100 && max > 100 &&
      <line x1={left} x2={width - right} y1={y(100)} y2={y(100)} stroke="#b46960" strokeDasharray="4 4"><title>100%</title></line>}
    {focus >= 0 && <line x1={x(focus)} x2={x(focus)} y1={top} y2={top + plotHeight} stroke="#a0b3c9" strokeDasharray="4 4" />}
    {xTicks.map((index, tick) => <text key={index} className="hplc-trend-tick" x={x(index)} y={top + plotHeight + 20}
      textAnchor={samples.length === 1 ? "middle" : tick === 0 ? "start" : tick === xTicks.length - 1 ? "end" : "middle"}>
      <title>{samples[index].label}</title>
      {samples[index].label.length > 18 ? samples[index].label.slice(0, 17) + "…" : samples[index].label}
    </text>)}
    <text x={left + plotWidth / 2} y={height - 13} textAnchor="middle">{axis}</text>
    {curves.map((series) => <g key={series.id}>
      {hplcTrendSegments(series.values).map((segment) => <g key={segment[0].index}>
        {segment.length > 1 && <polyline data-series={series.title} points={segment.map(({ index, value }) => `${x(index)},${y(value)}`).join(" ")}
          fill="none" stroke={series.color} strokeWidth={1.8} strokeLinejoin="round" />}
        {segment.map(({ index, value }) => {
          const anomaly = hplcStatisticsAnomaly(value, indicator.percentage);
          if (!showPoints && !anomaly && index !== focus && segment.length > 1) return null;
          return <circle key={index} data-anomaly={anomaly || undefined} data-sample={samples[index].label}
            cx={x(index)} cy={y(value)} r={anomaly || index === focus ? 4.1 : 2.25}
            fill={anomaly ? "#b63832" : series.color} stroke="white" strokeWidth={anomaly || index === focus ? 1.2 : .55}>
            <title>{samples[index].label} · {series.title} · {series.displayValues?.[index] ?? value.toFixed(indicator.digits)}</title>
          </circle>;
        })}
      </g>)}
    </g>)}
  </svg>;
}
