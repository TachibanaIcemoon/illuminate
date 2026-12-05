import { useMemo, useRef, useState } from "react";
import {
  downloadBlob,
  downloadPlotText,
  plotToMarkdown,
  safeExportStem,
} from "../molecule/plotExports";
import { extent, sampled } from "./math";
import {
  messageOf,
  numberLabel,
  type NumericPlot,
  type PlotPoint,
} from "./types";

const COLORS = [
  "#2563eb",
  "#0d9488",
  "#c2410c",
  "#7c3aed",
  "#be123c",
  "#0369a1",
];
const W = 960,
  H = 460,
  M = { left: 82, top: 28, bottom: 64, right: 35 },
  CW = W - M.left - M.right,
  CH = H - M.top - M.bottom;
const padRange = (range: [number, number]): [number, number] =>
  range[0] === range[1]
    ? [
        range[0] - Math.max(0.5, Math.abs(range[0]) * 0.05),
        range[1] + Math.max(0.5, Math.abs(range[0]) * 0.05),
      ]
    : range;

export function WorkbenchPlot({
  plot,
  reverseX = false,
  peaks = [],
  selection,
  onSelect,
}: {
  plot: NumericPlot;
  reverseX?: boolean;
  peaks?: PlotPoint[];
  selection?: [number, number];
  onSelect?: (range: [number, number]) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null),
    drag = useRef<number | null>(null);
  const [cursor, setCursor] = useState<PlotPoint | null>(null),
    [preview, setPreview] = useState<[number, number] | null>(null);
  const series = useMemo(
    () =>
      plot.series.map((item) => ({
        ...item,
        points: sampled(item.points, 2200),
      })),
    [plot],
  );
  const totalHeight = H + Math.ceil(series.length / 3) * 23 + 12;
  const all = series.flatMap((item) => item.points),
    rawX = padRange(extent(all.map((point) => point.x))),
    rawY = padRange(extent(all.map((point) => point.y)));
  if (!all.length)
    return <div className="numeric-empty">当前选区没有可绘制的数值。</div>;
  const xRange: [number, number] = reverseX ? [rawX[1], rawX[0]] : rawX;
  const bar =
    plot.kind === "bar" || series.some((item) => item.kind === "sticks");
  const yRange: [number, number] = bar
    ? [Math.min(0, rawY[0]), Math.max(0, rawY[1])]
    : [
        rawY[0] - (rawY[1] - rawY[0]) * 0.06,
        rawY[1] + (rawY[1] - rawY[0]) * 0.08,
      ];
  const sx = (x: number) =>
    M.left + ((x - xRange[0]) / (xRange[1] - xRange[0])) * CW;
  const sy = (y: number) =>
    M.top + CH - ((y - yRange[0]) / (yRange[1] - yRange[0])) * CH;
  const fromClient = (clientX: number) => {
    const bounds = svgRef.current!.getBoundingClientRect(),
      px = ((clientX - bounds.left) * W) / bounds.width;
    return (
      xRange[0] +
      Math.max(0, Math.min(1, (px - M.left) / CW)) * (xRange[1] - xRange[0])
    );
  };
  const active = preview ?? selection;
  return (
    <figure className="numeric-chart" data-plot-export>
      <figcaption>{plot.title}</figcaption>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${totalHeight}`}
        role="img"
        aria-label={`${plot.title}，横轴${plot.xLabel}，纵轴${plot.yLabel}`}
        style={{ touchAction: "none" }}
        onPointerDown={(event) => {
          if (!onSelect) return;
          drag.current = fromClient(event.clientX);
          event.currentTarget.setPointerCapture(event.pointerId);
          setPreview(null);
        }}
        onPointerMove={(event) => {
          const x = fromClient(event.clientX);
          if (drag.current !== null)
            setPreview([Math.min(drag.current, x), Math.max(drag.current, x)]);
          let closest: PlotPoint | null = null,
            distance = Infinity;
          for (const point of series[0]?.points ?? []) {
            const d = Math.abs(point.x - x);
            if (d < distance) {
              closest = point;
              distance = d;
            }
          }
          setCursor(closest);
        }}
        onPointerUp={(event) => {
          if (drag.current === null) return;
          const x = fromClient(event.clientX);
          if (Math.abs(x - drag.current) > (rawX[1] - rawX[0]) * 0.001)
            onSelect?.([Math.min(x, drag.current), Math.max(x, drag.current)]);
          drag.current = null;
          setPreview(null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setPreview(null);
        }}
        onPointerLeave={() => {
          if (drag.current === null) setCursor(null);
        }}
      >
        <rect width={W} height={totalHeight} fill="var(--surface)" />
        <text x={M.left} y="18" style={{ fontSize: 14, fontWeight: 600 }}>
          {plot.title}
        </text>
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((ratio) => (
          <g key={ratio}>
            <line
              className="numeric-grid"
              x1={M.left}
              x2={W - M.right}
              y1={M.top + ratio * CH}
              y2={M.top + ratio * CH}
            />
            <text x={M.left - 10} y={M.top + ratio * CH + 4} textAnchor="end">
              {numberLabel(yRange[1] - ratio * (yRange[1] - yRange[0]))}
            </text>
            <text
              x={M.left + ratio * CW}
              y={H - M.bottom + 23}
              textAnchor="middle"
            >
              {numberLabel(xRange[0] + ratio * (xRange[1] - xRange[0]))}
            </text>
          </g>
        ))}
        {active && (
          <rect
            x={Math.min(sx(active[0]), sx(active[1]))}
            y={M.top}
            width={Math.abs(sx(active[1]) - sx(active[0]))}
            height={CH}
            fill="var(--system-blue)"
            opacity="0.12"
          />
        )}
        {series.map((item, index) => {
          const kind = item.kind ?? plot.kind,
            color = item.color ?? COLORS[index % COLORS.length];
          if (kind === "bar" || kind === "sticks") {
            const width =
              kind === "sticks"
                ? 1.8
                : Math.max(
                    1,
                    Math.min(
                      40,
                      (CW * 0.8) /
                        Math.max(1, item.points.length * series.length),
                    ),
                  );
            return (
              <g key={index}>
                {item.points.map((point, i) => (
                  <rect
                    key={i}
                    x={
                      sx(point.x) -
                      width / 2 +
                      (kind === "bar"
                        ? (index - (series.length - 1) / 2) * width
                        : 0)
                    }
                    y={Math.min(sy(0), sy(point.y))}
                    width={width}
                    height={Math.max(0.8, Math.abs(sy(0) - sy(point.y)))}
                    fill={color}
                  />
                ))}
              </g>
            );
          }
          if (kind === "scatter")
            return (
              <g key={index}>
                {item.points.map((point, i) => (
                  <circle
                    key={i}
                    cx={sx(point.x)}
                    cy={sy(point.y)}
                    r="3"
                    fill={color}
                  />
                ))}
              </g>
            );
          const path = item.points
            .map(
              (point, i) =>
                `${i && point.segment === item.points[i - 1].segment ? "L" : "M"}${sx(point.x).toFixed(2)} ${sy(point.y).toFixed(2)}`,
            )
            .join(" ");
          return (
            <path
              key={index}
              d={path}
              fill="none"
              stroke={color}
              strokeWidth={item.dashed ? 1.5 : 2}
              strokeDasharray={item.dashed ? "7 5" : undefined}
            />
          );
        })}
        {peaks.slice(0, 60).map((point, i) => (
          <g key={i}>
            <circle
              cx={sx(point.x)}
              cy={sy(point.y)}
              r="3"
              fill="var(--warning)"
            />
            <text
              x={sx(point.x)}
              y={sy(point.y) - 10 - (i % 2) * 13}
              textAnchor="middle"
            >
              {numberLabel(point.x)}
            </text>
          </g>
        ))}
        <path
          d={`M${M.left} ${M.top}V${H - M.bottom}H${W - M.right}`}
          fill="none"
          stroke="var(--line-strong)"
        />
        <text x={M.left + CW / 2} y={H - 12} textAnchor="middle">
          {plot.xLabel}
        </text>
        <text
          x="20"
          y={M.top + CH / 2}
          textAnchor="middle"
          transform={`rotate(-90 20 ${M.top + CH / 2})`}
        >
          {plot.yLabel}
        </text>
        {series.map((item, i) => {
          const left = M.left + ((i % 3) * CW) / 3,
            y = H + 18 + Math.floor(i / 3) * 23;
          return (
            <g key={i}>
              <title>{item.name}</title>
              <line
                x1={left}
                x2={left + 18}
                y1={y - 4}
                y2={y - 4}
                stroke={item.color ?? COLORS[i % COLORS.length]}
                strokeWidth="3"
                strokeDasharray={item.dashed ? "5 3" : undefined}
              />
              <text x={left + 25} y={y}>
                {item.name.length > 20
                  ? item.name.slice(0, 20) + "…"
                  : item.name}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="numeric-plot-caption">
        {cursor
          ? `X ${numberLabel(cursor.x)} · Y ${numberLabel(cursor.y)}`
          : onSelect
            ? "拖动选择X区间；数值计算使用完整数据。"
            : "图形按保留极值方式采样；导出数据保持完整。"}
      </div>
    </figure>
  );
}

export { HeatmapPlot } from "./HeatmapPlot";

function resolvedSvg(container: HTMLElement): {
  svg: string;
  width: number;
  height: number;
} {
  const node = container.querySelector<SVGSVGElement>("[data-plot-export] svg");
  if (!node) throw new Error("当前没有可导出的图表。");
  const clone = node.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const width = node.viewBox.baseVal.width || W,
    height = node.viewBox.baseVal.height || H;
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  const original = [node, ...Array.from(node.querySelectorAll("*"))],
    copied = [clone, ...Array.from(clone.querySelectorAll("*"))];
  copied.forEach((element, i) => {
    const style = getComputedStyle(original[i]);
    for (const key of [
      "fill",
      "stroke",
      "font-family",
      "font-size",
      "font-weight",
    ]) {
      if (/^url\(#/.test(element.getAttribute(key) ?? "")) continue;
      element.setAttribute(key, style.getPropertyValue(key));
    }
  });
  return { svg: new XMLSerializer().serializeToString(clone), width, height };
}
async function pngFromSvg(
  svg: string,
  width: number,
  height: number,
): Promise<Blob> {
  const source = URL.createObjectURL(
    new Blob([svg], { type: "image/svg+xml" }),
  );
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("图片渲染失败。"));
      image.src = source;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = height * 2;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前图形环境无法导出PNG。");
    context.scale(2, 2);
    context.drawImage(image, 0, 0, width, height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败。"))),
        "image/png",
      ),
    );
  } finally {
    URL.revokeObjectURL(source);
  }
}
export async function exportPlotPng(container: HTMLElement): Promise<Blob> {
  const { svg, width, height } = resolvedSvg(container);
  return pngFromSvg(svg, width, height);
}

export function exportPlotSvg(container: HTMLElement): string {
  return resolvedSvg(container).svg;
}

export function PlotExportButtons({
  container,
  plot,
  csv,
  summary,
  onError,
}: {
  container: React.RefObject<HTMLElement | null>;
  plot?: NumericPlot;
  csv: string;
  summary: string;
  onError: (error: string) => void;
}) {
  const stem = safeExportStem(plot?.title ?? "分析结果");
  const exportImage = async (format: "svg" | "png" | "pdf") => {
    try {
      if (!container.current) throw new Error("图表尚未加载。");
      const { svg, width, height } = resolvedSvg(container.current);
      if (format === "svg")
        downloadPlotText(svg, `${stem}.svg`, "image/svg+xml");
      else {
        const png = await pngFromSvg(svg, width, height);
        if (format === "png") downloadBlob(png, `${stem}.png`);
        else {
          const { PDFDocument } = await import("pdf-lib"),
            pdf = await PDFDocument.create(),
            image = await pdf.embedPng(await png.arrayBuffer());
          pdf
            .addPage([width, height])
            .drawImage(image, { x: 0, y: 0, width, height });
          downloadBlob(
            new Blob([new Uint8Array(await pdf.save())], {
              type: "application/pdf",
            }),
            `${stem}.pdf`,
          );
        }
      }
    } catch (error) {
      onError(messageOf(error));
    }
  };
  return (
    <div className="numeric-export">
      <button
        type="button"
        onClick={() =>
          downloadPlotText(csv, `${stem}.csv`, "text/csv;charset=utf-8")
        }
      >
        数据CSV
      </button>
      <button type="button" onClick={() => void exportImage("svg")}>
        矢量SVG
      </button>
      <button type="button" onClick={() => void exportImage("png")}>
        PNG
      </button>
      <button
        type="button"
        title="图形以高分辨率图片嵌入PDF；矢量图请选择SVG"
        onClick={() => void exportImage("pdf")}
      >
        PDF
      </button>
      <button
        type="button"
        onClick={() =>
          downloadPlotText(
            plot ? plotToMarkdown(plot, { summary }) : summary,
            `${stem}-报告.md`,
            "text/markdown;charset=utf-8",
          )
        }
      >
        报告
      </button>
    </div>
  );
}
