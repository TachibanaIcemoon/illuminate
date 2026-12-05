import { renderToStaticMarkup } from "react-dom/server";
import { DrawingArtwork } from "./DrawingArtwork";
import type { ChemicalDrawing } from "./types";

/** Render the same artwork as the editor from a fixed document, independent of
 * the currently mounted workspace, camera, selection and zoom. */
export function drawingSVG(drawing: ChemicalDrawing) {
  const points = drawing.atoms.map(a => ({ x: a.x, y: a.y }));
  for (const a of drawing.annotations) {
    points.push({ x: a.x, y: a.y }, { x: a.endX, y: a.endY });
    if (a.kind === "text") points.push({ x: a.x + a.text.length * 8, y: a.y + 18 });
  }
  const minX = Math.min(0, ...points.map(p => p.x)) - 45, minY = Math.min(0, ...points.map(p => p.y)) - 45;
  const width = Math.max(160, Math.max(0, ...points.map(p => p.x)) - minX + 45);
  const height = Math.max(120, Math.max(0, ...points.map(p => p.y)) - minY + 45);
  const scale = Math.min(2, 1600 / width, 1200 / height);
  return renderToStaticMarkup(<svg xmlns="http://www.w3.org/2000/svg" width={Math.ceil(width * scale)} height={Math.ceil(height * scale)} viewBox={`${minX} ${minY} ${width} ${height}`} color="#17202a" style={{ background: "white", color: "#17202a", fontFamily: "Arial, sans-serif" }}>
    <rect x={minX} y={minY} width={width} height={height} fill="white" />
    <DrawingArtwork doc={drawing} selection={{ atoms: [], bonds: [], annotations: [] }} showHydrogens={false} />
  </svg>).replaceAll("var(--ink)", "#17202a");
}

export async function drawingImageBytes(drawing: ChemicalDrawing, format: "svg" | "png"): Promise<Uint8Array> {
  const svg = drawingSVG(drawing);
  if (format === "svg") return new TextEncoder().encode(svg);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image(); image.src = url; await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth * 2; canvas.height = image.naturalHeight * 2;
    const context = canvas.getContext("2d"); if (!context) throw Error("当前环境无法导出PNG。");
    context.fillStyle = "white"; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png) throw Error("PNG导出失败。");
    return new Uint8Array(await png.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}
