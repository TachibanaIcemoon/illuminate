import { useRef, type ReactNode } from "react";
import type { HplcCurve } from "../../shared/hplc/types";
import { exportPlotPng, exportPlotSvg } from "../scientific/WorkbenchPlot";
import { num } from "./HplcParts";

export const hplcChartColors = ["#245fb7", "#137c79", "#905eb1", "#c56c1a", "#526e94", "#ad5263"];
const width = 820, height = 298;
const left = 76, right = 24, top = 38, bottom = 59;
const plotWidth = width - left - right, plotHeight = height - top - bottom;
const textStyle = { fontFamily: 'Segoe UI, "Microsoft YaHei", sans-serif', fontSize: 12, fill: "#263950" };
const grid = "#d9e3ee";
const rangeTicks = (lower: number, upper: number, count: number) => Array.from({ length: count }, (_, i) => lower + (upper - lower) * i / (count - 1));
const tick = (value: number) => Number(value.toPrecision(4)).toString();

function Plot({ title, yTitle, low, high, children }: {
  title: string; yTitle: string; low: number; high: number; children(y: (value: number) => number): ReactNode;
}) {
  const y = (n: number) => top + plotHeight * (high - n) / (high - low || 1);
  return <svg xmlns="http://www.w3.org/2000/svg" width={width} height={height} viewBox={"0 0 " + width + " " + height}
    aria-label={title} role="img" style={textStyle}>
    <rect width={width} height={height} rx={13} fill="#fff" />
    <text x={18} y={24} fontWeight={650}>{title}</text>
    <text transform={"translate(16 " + (top + plotHeight / 2) + ") rotate(-90)"} textAnchor="middle">{yTitle}</text>
    {rangeTicks(low, high, 6).map((n, i) => <g key={i}>
      <line x1={left} y1={y(n)} x2={width - right} y2={y(n)} stroke={grid} />
      <text x={left - 8} y={y(n) + 4} textAnchor="end" fontSize={10}>{tick(n)}</text>
    </g>)}
    <line x1={left} y1={top} x2={left} y2={top + plotHeight} stroke="#8b9eb2" />
    {children(y)}
  </svg>;
}

export function HplcChartFrame({ title, children, onExport, legend }: {
  title: string; children: ReactNode; onExport(kind: "svg" | "png", data: () => Promise<Uint8Array>): void;
  legend?: string[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  async function toBytes(kind: "svg" | "png") {
    if (!ref.current) throw new Error("当前没有可导出的色谱图表。");
    return kind === "svg" ? new TextEncoder().encode(exportPlotSvg(ref.current))
      : new Uint8Array(await (await exportPlotPng(ref.current)).arrayBuffer());
  }
  return <div className="hplc-figure">
    <div ref={ref} className="hplc-chart-scroll" tabIndex={0} aria-label={title}><div data-plot-export>{children}</div></div>
    <div className="hplc-row hplc-figure-foot">
      <div className="hplc-legend">{legend?.map((label, i) => <span key={label}>
        <i style={{ backgroundColor: hplcChartColors[i % hplcChartColors.length] }} />{label}
      </span>)}</div>
      <div className="hplc-actions"><button className="button hplc-small" type="button" onClick={() => onExport("png", () => toBytes("png"))}>PNG 图表</button>
        <button className="button hplc-small" type="button" onClick={() => onExport("svg", () => toBytes("svg"))}>SVG 图表</button></div>
    </div>
  </div>;
}

export interface ChartCategory {
  label: string;
  values: { value?: number; sd?: number; n?: number }[];
}

export function HplcBars({ categories, series, title, unit, stacked = false }: {
  categories: ChartCategory[]; series: string[]; title: string; unit: string; stacked?: boolean;
}) {
  const limits = categories.map(({ values }) => {
    const numbers = values.flatMap(({ value, sd }) => value === undefined ? [] : [value - (sd ?? 0), value + (sd ?? 0)]);
    return stacked ? [0, values.reduce((sum, item) => sum + (item.value ?? 0), 0)] : numbers;
  }).flat();
  const low = Math.min(0, ...limits);
  const high = Math.max(0, ...limits);
  const slot = plotWidth / Math.max(1, categories.length);
  const itemWidth = Math.min(44, slot * .79 / Math.max(1, stacked ? 1 : series.length));
  const totalWidth = itemWidth * (stacked ? 1 : series.length);
  return <Plot title={title} yTitle={unit} low={low * 1.08} high={high * 1.08 || 1}>{(y) => <>
    <line x1={left} y1={y(0)} x2={width - right} y2={y(0)} stroke="#99acc1" />
    {categories.map(({ label, values }, index) => {
      const center = left + slot * (index + .5);
      let base = 0;
      return <g key={label + index}>
        {values.map(({ value, sd, n }, s) => {
          if (value === undefined || !Number.isFinite(value)) return null;
          const x = center - totalWidth / 2 + (stacked ? 0 : s * itemWidth);
          const start = stacked ? base : 0;
          if (stacked) base += value;
          const a = y(start), b = y(start + value);
          const cx = x + itemWidth / 2;
          return <g key={s}>
            <rect x={x + 1} y={Math.min(a, b)} width={Math.max(.6, itemWidth - 2)} height={Math.max(1, Math.abs(a - b))}
              rx={stacked ? 0 : 2} fill={hplcChartColors[s % hplcChartColors.length]}>
              <title>{label} · {series[s]} · {num(value)}{sd === undefined ? "" : " ± " + num(sd)}{n === undefined ? "" : " · n=" + n}</title>
            </rect>
            {sd !== undefined && !stacked && <path d={"M " + cx + " " + y(value - sd) + " V " + y(value + sd) +
              " M " + (cx - 4) + " " + y(value - sd) + " h 8 M " + (cx - 4) + " " + y(value + sd) + " h 8"} stroke="#162840" />}
          </g>;
        })}
        <text x={center} y={top + plotHeight + 17} fontSize={10} textAnchor={categories.length > 7 ? "end" : "middle"}
          transform={categories.length > 7 ? "rotate(-26 " + center + " " + (top + plotHeight + 17) + ")" : undefined}>
          <title>{label}</title>{label.length > (categories.length > 10 ? 10 : 21) ? label.slice(0, categories.length > 10 ? 10 : 21) + "…" : label}
        </text>
      </g>;
    })}
  </>}</Plot>;
}

export function HplcCurvePlot({ curves, residuals = false }: { curves: HplcCurve[]; residuals?: boolean }) {
  const hasPoints = curves.some((curve) => curve.points.some((point) => !residuals || point.residual !== undefined));
  const ranges = curves.flatMap((curve) => curve.rangeMgMl ? [curve.rangeMgMl] : curve.points.length ? [[
    Math.min(...curve.points.map((point) => point.concentrationMgMl)), Math.max(...curve.points.map((point) => point.concentrationMgMl)),
  ]] : []);
  if (!ranges.length || (residuals && !hasPoints)) return null;
  const minX = Math.min(...ranges.map((range) => range[0])), maxX = Math.max(...ranges.map((range) => range[1]));
  const x = (n: number) => left + plotWidth * (n - minX) / (maxX - minX || 1);
  const bounds = curves.flatMap((curve) => [
    ...curve.points.flatMap((point) => residuals ? point.residual === undefined ? [] : [point.residual] : [point.area]),
    ...(!residuals && curve.slope !== undefined && curve.intercept !== undefined
      ? (curve.rangeMgMl ?? (curves.length === 1 ? [minX, maxX] : [])).map((n) => curve.slope! * n + curve.intercept!) : []),
  ]);
  const lower = Math.min(0, ...bounds), upper = Math.max(0, ...bounds);
  return <Plot title={residuals ? "校准残差" : "校准曲线"} yTitle={residuals ? "面积残差" : "峰面积"}
    low={lower * 1.08} high={upper * 1.08 || 1}>{(y) => <>
    <line x1={left} y1={y(0)} x2={width - right} y2={y(0)} stroke="#99acc1" />
    {rangeTicks(minX, maxX, 6).map((n, i) => <text key={i} x={x(n)} y={top + plotHeight + 20} textAnchor="middle" fontSize={10}>{tick(n)}</text>)}
    <text x={left + plotWidth / 2} y={height - 12} textAnchor="middle">标准品浓度 (mg/mL)</text>
    {curves.map((curve, i) => {
      const color = hplcChartColors[i % hplcChartColors.length], range = curve.rangeMgMl ?? (curves.length === 1 ? [minX, maxX] : undefined);
      const fitted = (n: number) => (curve.slope ?? 0) * n + (curve.intercept ?? 0);
      return <g key={curve.id + i}>
        {!residuals && range && curve.slope !== undefined && curve.intercept !== undefined &&
          <line x1={x(range[0])} y1={y(fitted(range[0]))} x2={x(range[1])} y2={y(fitted(range[1]))} stroke={color} strokeWidth={2} />}
        {curve.points.map((point, j) => {
          const value = residuals ? point.residual : point.area;
          return value === undefined ? null : <circle key={j} cx={x(point.concentrationMgMl)} cy={y(value)} r={4} fill={color}>
            <title>{curve.compound} · {num(point.concentrationMgMl)} mg/mL · {num(value)}</title>
          </circle>;
        })}
      </g>;
    })}
  </>}</Plot>;
}
