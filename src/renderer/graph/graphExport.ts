import type { GraphScene } from "./GraphScene";
import type { GraphEdge } from "./graphData";
import { GRAPH_THEME_PALETTES, graphNodeColor, type GraphTheme } from "./graphTheme";
import type { GraphLabelPlacement, ProjectedGraphNode } from "./labelLayout";

export interface GraphPngOptions {
  width: number;
  height: number;
  theme: GraphTheme;
  mode: "2d" | "3d";
  scene: GraphScene | null;
  edges: readonly GraphEdge[];
  nodes: readonly ProjectedGraphNode[];
  labels: readonly GraphLabelPlacement[];
  pixelRatio?: number;
}

function roundedRectangle(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function fittedText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;
  const characters = [...text];
  while (characters.length > 1 && context.measureText(`${characters.join("")}…`).width > maxWidth) {
    characters.pop();
  }
  return `${characters.join("")}…`;
}

function drawFlatGraph(
  context: CanvasRenderingContext2D,
  options: GraphPngOptions,
): void {
  const palette = GRAPH_THEME_PALETTES[options.theme];
  const nodes = new Map(options.nodes.map((node) => [node.name, node] as const));
  const hasFocus = options.nodes.some(
    (node) => node.emphasis === "selected" || node.emphasis === "hovered",
  );

  context.lineCap = "round";
  for (const edge of options.edges) {
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) continue;
    const active = [source.emphasis, target.emphasis].some(
      (emphasis) => emphasis === "selected" || emphasis === "hovered",
    );
    context.beginPath();
    context.moveTo(source.x, source.y);
    context.lineTo(target.x, target.y);
    context.strokeStyle = active ? palette.selection : hasFocus ? palette.edgeMuted : graphNodeColor(source.name, options.theme, source.component);
    context.globalAlpha = active ? 0.92 : hasFocus ? 0.42 : 0.46;
    context.lineWidth = active ? 1.6 : 1;
    context.stroke();
  }

  for (const node of options.nodes) {
    const active = node.emphasis === "selected" || node.emphasis === "hovered";
    context.beginPath();
    context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
    context.fillStyle = active ? palette.selection : graphNodeColor(node.name, options.theme, node.component);
    context.globalAlpha = node.emphasis === "background" ? 0.42 : 0.96;
    context.fill();
    context.strokeStyle = active ? palette.selection : palette.outline;
    context.globalAlpha = 1;
    context.lineWidth = active ? 2.5 : 2;
    context.stroke();
  }
  context.globalAlpha = 1;
}

function drawLabels(context: CanvasRenderingContext2D, options: GraphPngOptions): void {
  const palette = GRAPH_THEME_PALETTES[options.theme];
  context.lineCap = "round";
  for (const label of options.labels) {
    const centerX = label.x + label.width / 2;
    const centerY = label.y + label.height / 2;
    if (Math.hypot(centerX - label.anchorX, centerY - label.anchorY) >= 64) {
      context.beginPath();
      context.moveTo(label.anchorX, label.anchorY);
      context.lineTo(centerX, centerY);
      context.strokeStyle = palette.secondary;
      context.globalAlpha = 0.45;
      context.lineWidth = 0.75;
      context.stroke();
    }
  }

  context.font = '500 12px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (const label of options.labels) {
    roundedRectangle(context, label.x, label.y, label.width, label.height, 13);
    context.fillStyle = palette.labelBackground;
    context.globalAlpha = label.emphasis === "background" ? 0.76 : 1;
    context.fill();
    context.strokeStyle =
      label.emphasis === "selected" || label.emphasis === "hovered"
        ? palette.selection
        : palette.labelBorder;
    context.lineWidth = 1;
    context.stroke();
    context.fillStyle =
      label.emphasis === "selected" || label.emphasis === "hovered"
        ? palette.selection
        : palette.labelText;
    context.globalAlpha = 1;
    context.fillText(
      fittedText(context, label.name, Math.max(1, label.width - 16)),
      label.x + label.width / 2,
      label.y + label.height / 2 + 0.5,
    );
  }
}

export async function createGraphPngBlob(options: GraphPngOptions): Promise<Blob> {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  const pixelRatio = Math.min(2, Math.max(1, options.pixelRatio ?? window.devicePixelRatio ?? 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建图片画布");
  context.scale(pixelRatio, pixelRatio);
  context.fillStyle = GRAPH_THEME_PALETTES[options.theme].background;
  context.fillRect(0, 0, width, height);

  if (options.mode === "3d") options.scene?.copyFrameTo(context, width, height);
  else drawFlatGraph(context, options);
  drawLabels(context, options);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG 编码失败"));
    }, "image/png");
  });
}

export function downloadGraphPng(blob: Blob, filename = "illuminate-knowledge-graph.png"): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
