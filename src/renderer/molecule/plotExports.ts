export type MoleculePlotKind = "line" | "bar" | "scatter";

export interface MoleculePlotPoint {
  x: number;
  y: number;
}

export interface MoleculePlotSeries {
  name: string;
  points: MoleculePlotPoint[];
}

export interface MoleculePlot {
  title: string;
  xLabel: string;
  yLabel: string;
  kind: MoleculePlotKind;
  series: MoleculePlotSeries[];
}

export interface PlotMarkdownOptions {
  heading?: string;
  summary?: string;
  findings?: readonly string[];
}

const COLORS = ["#2563eb", "#0f766e", "#c2410c", "#7c3aed", "#be123c", "#0369a1"];

function xml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function markdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\r", " ").replaceAll("\n", " ");
}

function finitePoints(plot: MoleculePlot): MoleculePlotSeries[] {
  return plot.series
    .map((series) => ({
      name: series.name.trim() || "系列",
      points: series.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
    }))
    .filter((series) => series.points.length > 0);
}

export function normalizeMoleculePlot(value: unknown): MoleculePlot | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  const rawSeries = Array.isArray(candidate.series) ? candidate.series : [];
  const series = rawSeries.slice(0, 6).flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    const rawPoints = Array.isArray(raw.points) ? raw.points : [];
    const points = rawPoints.slice(0, 10_000).flatMap((point) => {
      if (!point || typeof point !== "object") return [];
      const item = point as Record<string, unknown>;
      const x = Number(item.x);
      const y = Number(item.y);
      return Number.isFinite(x) && Number.isFinite(y) ? [{ x, y }] : [];
    });
    return points.length
      ? [{ name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "系列", points }]
      : [];
  });
  if (!series.length) return undefined;
  const rawKind = typeof candidate.kind === "string" ? candidate.kind.toLowerCase() : "line";
  const kind: MoleculePlotKind = rawKind === "bar" || rawKind === "scatter" ? rawKind : "line";
  return {
    title: typeof candidate.title === "string" && candidate.title.trim()
      ? candidate.title.trim()
      : "分析图表",
    xLabel: typeof candidate.xLabel === "string"
      ? candidate.xLabel
      : typeof candidate.x_label === "string"
        ? candidate.x_label
        : "x",
    yLabel: typeof candidate.yLabel === "string"
      ? candidate.yLabel
      : typeof candidate.y_label === "string"
        ? candidate.y_label
        : "y",
    kind,
    series,
  };
}

export function plotToCsv(plot: MoleculePlot): string {
  const rows = ["series,x,y"];
  for (const series of finitePoints(plot)) {
    for (const point of series.points) {
      rows.push(`${csvCell(series.name)},${point.x},${point.y}`);
    }
  }
  return `${rows.join("\r\n")}\r\n`;
}

export function plotToMarkdown(plot: MoleculePlot, options: PlotMarkdownOptions = {}): string {
  const heading = options.heading?.trim() || plot.title;
  const lines = [`# ${heading}`, ""];
  if (options.summary?.trim()) lines.push(options.summary.trim(), "");
  if (options.findings?.length) {
    lines.push("## 发现", "", ...options.findings.map((finding) => `- ${finding}`), "");
  }
  lines.push(`## 图表数据：${plot.title}`, "", `横轴：${plot.xLabel}　纵轴：${plot.yLabel}`, "");
  lines.push("| 序列 | x | y |", "| --- | ---: | ---: |");
  for (const series of finitePoints(plot)) {
    for (const point of series.points) {
      lines.push(`| ${markdownCell(series.name)} | ${point.x} | ${point.y} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function extent(values: readonly number[]): [number, number] {
  let minimum = Math.min(...values);
  let maximum = Math.max(...values);
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) return [0, 1];
  if (minimum === maximum) {
    const padding = Math.max(1, Math.abs(minimum) * 0.05);
    minimum -= padding;
    maximum += padding;
  }
  return [minimum, maximum];
}

function numericLabel(value: number): string {
  const magnitude = Math.abs(value);
  if ((magnitude > 0 && magnitude < 0.001) || magnitude >= 100_000) return value.toExponential(2);
  return Number(value.toPrecision(6)).toString();
}

export function plotToSvg(plot: MoleculePlot, width = 1_000, height = 600): string {
  const series = finitePoints(plot);
  const safeWidth = Math.max(320, Math.round(width));
  const safeHeight = Math.max(240, Math.round(height));
  const margin = { top: 84, right: 42, bottom: 78, left: 88 };
  const chartWidth = safeWidth - margin.left - margin.right;
  const chartHeight = safeHeight - margin.top - margin.bottom;
  const allPoints = series.flatMap((item) => item.points);
  const [xMin, xMax] = extent(allPoints.map((point) => point.x));
  let [rawYMin, rawYMax] = extent(allPoints.map((point) => point.y));
  if (plot.kind === "bar") {
    rawYMin = Math.min(0, rawYMin);
    rawYMax = Math.max(0, rawYMax);
  }
  const yPadding = Math.max((rawYMax - rawYMin) * 0.06, 1e-9);
  const yMin = rawYMin - yPadding;
  const yMax = rawYMax + yPadding;
  const sx = (x: number) => margin.left + ((x - xMin) / (xMax - xMin)) * chartWidth;
  const sy = (y: number) => margin.top + chartHeight - ((y - yMin) / (yMax - yMin)) * chartHeight;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}">`,
    "<rect width=\"100%\" height=\"100%\" fill=\"#ffffff\"/>",
    `<text x="${margin.left}" y="38" font-family="Segoe UI, sans-serif" font-size="24" font-weight="600" fill="#172033">${xml(plot.title)}</text>`,
  ];

  for (let tick = 0; tick <= 5; tick += 1) {
    const ratio = tick / 5;
    const x = margin.left + ratio * chartWidth;
    const y = margin.top + ratio * chartHeight;
    const xValue = xMin + ratio * (xMax - xMin);
    const yValue = yMax - ratio * (yMax - yMin);
    parts.push(
      `<line x1="${x}" y1="${margin.top}" x2="${x}" y2="${margin.top + chartHeight}" stroke="#edf1f7"/>`,
      `<line x1="${margin.left}" y1="${y}" x2="${margin.left + chartWidth}" y2="${y}" stroke="#edf1f7"/>`,
      `<text x="${x}" y="${margin.top + chartHeight + 24}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12" fill="#667085">${xml(numericLabel(xValue))}</text>`,
      `<text x="${margin.left - 12}" y="${y + 4}" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12" fill="#667085">${xml(numericLabel(yValue))}</text>`,
    );
  }
  parts.push(
    `<line x1="${margin.left}" y1="${margin.top + chartHeight}" x2="${margin.left + chartWidth}" y2="${margin.top + chartHeight}" stroke="#98a2b3"/>`,
    `<line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${margin.top + chartHeight}" stroke="#98a2b3"/>`,
    `<text x="${margin.left + chartWidth / 2}" y="${safeHeight - 22}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="14" fill="#475467">${xml(plot.xLabel)}</text>`,
    `<text x="22" y="${margin.top + chartHeight / 2}" transform="rotate(-90 22 ${margin.top + chartHeight / 2})" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="14" fill="#475467">${xml(plot.yLabel)}</text>`,
  );

  series.forEach((item, seriesIndex) => {
    const color = COLORS[seriesIndex % COLORS.length];
    if (plot.kind === "bar") {
      const totalBars = Math.max(1, item.points.length * series.length);
      const barWidth = Math.max(1.5, Math.min(28, chartWidth / totalBars * 0.72));
      item.points.forEach((point) => {
        const x = sx(point.x) + (seriesIndex - (series.length - 1) / 2) * barWidth;
        const base = sy(Math.max(0, yMin));
        const valueY = sy(point.y);
        parts.push(`<rect x="${x - barWidth / 2}" y="${Math.min(base, valueY)}" width="${barWidth}" height="${Math.max(1, Math.abs(base - valueY))}" rx="1.5" fill="${color}" opacity="0.86"/>`);
      });
    } else {
      if (plot.kind === "line" && item.points.length > 1) {
        const path = item.points.map((point, index) => `${index ? "L" : "M"}${sx(point.x).toFixed(2)} ${sy(point.y).toFixed(2)}`).join(" ");
        parts.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`);
      }
      const radius = plot.kind === "scatter" ? 4 : item.points.length < 160 ? 2.5 : 0;
      if (radius) {
        item.points.forEach((point) => parts.push(`<circle cx="${sx(point.x)}" cy="${sy(point.y)}" r="${radius}" fill="${color}"/>`));
      }
    }
    const legendX = margin.left + seriesIndex * 176;
    parts.push(
      `<line x1="${legendX}" y1="58" x2="${legendX + 22}" y2="58" stroke="${color}" stroke-width="3"/>`,
      `<text x="${legendX + 29}" y="63" font-family="Segoe UI, sans-serif" font-size="13" fill="#344054">${xml(item.name)}</text>`,
    );
  });
  parts.push("</svg>");
  return parts.join("");
}

export async function plotToPngBlob(
  plot: MoleculePlot,
  width = 1_000,
  height = 600,
  scale = 2,
): Promise<Blob> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new Error("当前环境不能生成 PNG。请在桌面界面中重试。");
  }
  const svg = plotToSvg(plot, width, height);
  const source = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.decoding = "async";
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("无法渲染图表图片。"));
    });
    image.src = url;
    await loaded;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前图形环境不能生成 PNG。");
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("无法生成 PNG 数据。")), "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadPlotText(contents: string, filename: string, mimeType: string): void {
  downloadBlob(new Blob([contents], { type: mimeType }), filename);
}

export function safeExportStem(value: string): string {
  return value.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "molecule";
}
