import { useEffect, useMemo, useRef, useState } from "react";

import type { MoleculePlot } from "../plotExports";

function downsample<T>(values: readonly T[], maximum = 600): readonly T[] {
  if (values.length <= maximum) return values;
  const stride = Math.ceil(values.length / maximum);
  const result = values.filter((_, index) => index % stride === 0);
  if (result[result.length - 1] !== values[values.length - 1]) result.push(values[values.length - 1]);
  return result;
}

const PREVIEW_PLOT_MIN_WIDTH = 220;
const PREVIEW_PLOT_MAX_WIDTH = 680;
const PREVIEW_PLOT_HEIGHT = 230;

function clampPreviewPlotWidth(value: number): number {
  return Math.max(PREVIEW_PLOT_MIN_WIDTH, Math.min(PREVIEW_PLOT_MAX_WIDTH, Math.round(value)));
}

function formatPreviewTick(value: number): string {
  const magnitude = Math.abs(value);
  if ((magnitude > 0 && magnitude < 0.001) || magnitude >= 10_000) return value.toExponential(2);
  return String(Number(value.toPrecision(4)));
}

export function PlotPreview({ plot }: { plot: MoleculePlot }) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [plotWidth, setPlotWidth] = useState(300);
  const series = useMemo(() => plot.series.map((item) => ({ ...item, points: [...downsample(item.points)] })), [plot]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const updateWidth = (measuredWidth = canvas.getBoundingClientRect().width) => {
      if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) return;
      const nextWidth = clampPreviewPlotWidth(measuredWidth);
      setPlotWidth((currentWidth) => currentWidth === nextWidth ? currentWidth : nextWidth);
    };
    updateWidth();
    if (typeof ResizeObserver === "undefined") {
      if (typeof window === "undefined") return;
      const handleWindowResize = () => updateWidth();
      window.addEventListener("resize", handleWindowResize);
      return () => window.removeEventListener("resize", handleWindowResize);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      updateWidth(entry?.contentRect.width);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  const all = series.flatMap((item) => item.points).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (!all.length) return <div className="molecule-analysis__plot-empty">没有可绘制的有限数值。</div>;
  let xMin = Math.min(...all.map((point) => point.x));
  let xMax = Math.max(...all.map((point) => point.x));
  let yMin = Math.min(...all.map((point) => point.y));
  let yMax = Math.max(...all.map((point) => point.y));
  if (plot.kind === "bar") { yMin = Math.min(0, yMin); yMax = Math.max(0, yMax); }
  if (xMin === xMax) { xMin -= 1; xMax += 1; }
  if (yMin === yMax) { yMin -= Math.max(1, Math.abs(yMin) * 0.05); yMax += Math.max(1, Math.abs(yMax) * 0.05); }
  const margins = { top: 12, right: 10, bottom: 35, left: 48 };
  const chartWidth = Math.max(1, plotWidth - margins.left - margins.right);
  const chartHeight = PREVIEW_PLOT_HEIGHT - margins.top - margins.bottom;
  const chartRight = margins.left + chartWidth;
  const chartBottom = margins.top + chartHeight;
  const x = (value: number) => margins.left + (value - xMin) / (xMax - xMin) * chartWidth;
  const y = (value: number) => chartBottom - (value - yMin) / (yMax - yMin) * chartHeight;
  const colors = ["#2563eb", "#0f766e", "#c2410c", "#7c3aed"];
  return (
    <figure className="molecule-analysis__plot">
      <figcaption>{plot.title}</figcaption>
      <div ref={canvasRef} className="molecule-analysis__plot-canvas">
        <svg viewBox={`0 0 ${plotWidth} ${PREVIEW_PLOT_HEIGHT}`} width={plotWidth} height={PREVIEW_PLOT_HEIGHT}
          role="img" aria-label={`${plot.title}，横轴 ${plot.xLabel}，纵轴 ${plot.yLabel}`}>
          <line className="plot-axis" x1={margins.left} y1={chartBottom} x2={chartRight} y2={chartBottom} />
          <line className="plot-axis" x1={margins.left} y1={margins.top} x2={margins.left} y2={chartBottom} />
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const tickY = margins.top + chartHeight * ratio;
            return <g key={ratio}>
              <line className="plot-grid" x1={margins.left} y1={tickY} x2={chartRight} y2={tickY} />
              <text x={margins.left - 6} y={tickY + 4} textAnchor="end">{formatPreviewTick(yMax - (yMax - yMin) * ratio)}</text>
            </g>;
          })}
          {series.map((item, index) => {
            const points = item.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
            const path = points.map((point, pointIndex) => `${pointIndex ? "L" : "M"}${x(point.x).toFixed(2)} ${y(point.y).toFixed(2)}`).join(" ");
            if (plot.kind === "bar") {
              const width = Math.max(1.5, Math.min(18, chartWidth * 0.8 / Math.max(1, all.length)));
              const baseline = y(0);
              return <g key={`${item.name}-${index}`}>{points.map((point, pointIndex) => {
                const valueY = y(point.y);
                const offset = (index - (series.length - 1) / 2) * width;
                return <rect key={pointIndex} x={x(point.x) + offset - width / 2} y={Math.min(baseline, valueY)}
                  width={width} height={Math.max(1, Math.abs(baseline - valueY))} rx="1.5" fill={colors[index % colors.length]} />;
              })}</g>;
            }
            return plot.kind === "scatter" ? points.map((point, pointIndex) => (
              <circle key={`${item.name}-${pointIndex}`} cx={x(point.x)} cy={y(point.y)} r="3.5" fill={colors[index % colors.length]} />
            )) : <path key={`${item.name}-${index}`} d={path} fill="none" stroke={colors[index % colors.length]} strokeWidth="2.4" vectorEffect="non-scaling-stroke" />;
          })}
          <text className="plot-label" x={margins.left + chartWidth / 2} y={PREVIEW_PLOT_HEIGHT - 3} textAnchor="middle">{plot.xLabel}</text>
          <text className="plot-label" x="12" y={margins.top + chartHeight / 2} textAnchor="middle"
            transform={`rotate(-90 12 ${margins.top + chartHeight / 2})`}>{plot.yLabel}</text>
          <text x={margins.left} y={chartBottom + 16}>{formatPreviewTick(xMin)}</text>
          <text x={chartRight} y={chartBottom + 16} textAnchor="end">{formatPreviewTick(xMax)}</text>
        </svg>
      </div>
      <div className="molecule-analysis__legend">
        {series.map((item, index) => <span key={`${item.name}-${index}`}><i style={{ background: colors[index % colors.length] }} />{item.name}</span>)}
      </div>
    </figure>
  );
}
