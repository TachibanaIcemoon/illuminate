import { useId, useMemo, useState } from "react";
import type { HeatmapResult } from "./math";
import { numberLabel } from "./types";
import {
  DEFAULT_HEATMAP_COLORS,
  gradientColor,
  heatmapPixels,
  heatmapStops,
  makeHeatmapSurface,
  type RGB,
} from "./heatmapSurface";

const W = 960,
  H = 530,
  LEFT = 82,
  TOP = 42,
  CW = 843,
  CH = 350;
export function HeatmapPlot({
  result,
  palette,
  reverse,
  customColors = DEFAULT_HEATMAP_COLORS,
}: {
  result: HeatmapResult;
  palette: string;
  reverse: boolean;
  customColors?: [RGB, RGB, RGB];
}) {
  const [hover, setHover] = useState("");
  const gradientID = "heatmap-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const stops = useMemo(
    () => heatmapStops(palette, customColors, reverse),
    [palette, customColors, reverse],
  );
  const surface = useMemo(
    () =>
      result.settings.rendering === "smooth"
        ? makeHeatmapSurface(result)
        : undefined,
    [result],
  );
  const image = useMemo(() => {
    if (!surface || typeof document === "undefined") return undefined;
    const size = 640,
      canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("当前图形环境无法渲染平滑热图，请切换网格显示。");
    const pixels = context.createImageData(size, size);
    pixels.data.set(heatmapPixels(surface, result.colorRange, stops, size));
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png");
  }, [surface, result.colorRange, stops]);
  const sx = (x: number) =>
    LEFT +
    ((x - result.xRange[0]) / (result.xRange[1] - result.xRange[0])) * CW;
  const sy = (y: number) =>
    TOP +
    CH -
    ((y - result.yRange[0]) / (result.yRange[1] - result.yRange[0])) * CH;
  const color = (value: number) =>
    `rgb(${gradientColor(stops, (value - result.colorRange[0]) / (result.colorRange[1] - result.colorRange[0])).join(",")})`;
  return (
    <figure className="numeric-chart" data-plot-export>
      <figcaption>
        {result.valueLabel} ·{" "}
        {result.settings.rendering === "smooth" ? "平滑显示" : "二维分箱"}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${result.xLabel}与${result.yLabel}的${result.valueLabel}热图`}
      >
        <rect width={W} height={H} fill="var(--surface)" />
        <text x={LEFT} y="21" style={{ fontSize: 15, fontWeight: 600 }}>
          {result.valueLabel} ·{" "}
          {result.settings.rendering === "smooth" ? "平滑显示" : "二维分箱"}
        </text>
        {image ? (
          <image
            href={image}
            x={LEFT}
            y={TOP}
            width={CW}
            height={CH}
            preserveAspectRatio="none"
          />
        ) : (
          result.cells.map((cell) => (
            <rect
              key={cell.id}
              x={sx(cell.xLower)}
              y={sy(cell.yUpper)}
              width={sx(cell.xUpper) - sx(cell.xLower) + 0.1}
              height={sy(cell.yLower) - sy(cell.yUpper) + 0.1}
              fill={color(cell.value)}
              onPointerEnter={() =>
                setHover(
                  `${numberLabel(cell.xLower)}…${numberLabel(cell.xUpper)} / ${numberLabel(cell.yLower)}…${numberLabel(cell.yUpper)}：${numberLabel(cell.value)}；n=${cell.count}`,
                )
              }
            />
          ))
        )}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <text x={LEFT + t * CW} y={TOP + CH + 23} textAnchor="middle">
              {numberLabel(
                result.xRange[0] + t * (result.xRange[1] - result.xRange[0]),
              )}
            </text>
            <text x={LEFT - 9} y={TOP + CH - t * CH + 4} textAnchor="end">
              {numberLabel(
                result.yRange[0] + t * (result.yRange[1] - result.yRange[0]),
              )}
            </text>
          </g>
        ))}
        <text x={LEFT + CW / 2} y="440" textAnchor="middle">
          {result.xLabel}
        </text>
        <text
          x="18"
          y={TOP + CH / 2}
          transform={`rotate(-90 18 ${TOP + CH / 2})`}
          textAnchor="middle"
        >
          {result.yLabel}
        </text>
        <defs>
          <linearGradient id={gradientID} x1="0%" y1="0%" x2="100%" y2="0%">
            {stops.map((color, i) => (
              <stop
                key={i}
                offset={`${(i / (stops.length - 1)) * 100}%`}
                stopColor={`rgb(${color.join(",")})`}
              />
            ))}
          </linearGradient>
        </defs>
        <text x={LEFT} y="464">
          颜色值：{result.valueLabel}
        </text>
        <rect
          x={LEFT}
          y="475"
          width={CW}
          height="14"
          fill={`url(#${gradientID})`}
        />
        <text x={LEFT} y="507">
          {numberLabel(result.colorRange[0])}
        </text>
        <text x={LEFT + CW} y="507" textAnchor="end">
          {numberLabel(result.colorRange[1])}
        </text>
      </svg>
      <div className="numeric-plot-caption">
        {hover ||
          `有效${result.usedRows}行 · 缺失${result.missingRows}行 · 范围外${result.outsideRows}行`}
      </div>
      <p className="numeric-note">
        {result.settings.rendering === "smooth"
          ? `仅显示使用Gaussian卷积（σ=${result.settings.smoothing}个网格）和双线性插值；按测量支持权重归一，远离测量的空白区域保持透明。CSV与统计保留原始分箱。`
          : "按原始网格显示；空白格没有测量值，不补造数值。"}
      </p>
    </figure>
  );
}
