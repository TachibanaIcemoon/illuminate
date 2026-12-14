import { Quaternion, Vector3, type PerspectiveCamera } from "three";
import { atomCaption } from "./trajectoryView";
import { atomInFrame, type MoleculeDisplaySettings } from "./moleculeView";
import type { MoleculeDataset } from "./types";

interface LabelAnchor {
  atom: number;
  position: Vector3;
  radius: number;
  selected: boolean;
  tracked: boolean;
  primary: boolean;
}

type Rect = { left: number; top: number; width: number; height: number };

function intersects(a: Rect, b: Rect) {
  return (
    a.left < b.left + b.width + 2 &&
    a.left + a.width + 2 > b.left &&
    a.top < b.top + b.height + 2 &&
    a.top + a.height + 2 > b.top
  );
}

function axes(ctx: CanvasRenderingContext2D, rotation: Quaternion, x: number, y: number) {
  const vectors = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  const items = vectors.map((v, i) => ({ v: v.applyQuaternion(rotation), i })).sort((a, b) => a.v.z - b.v.z);
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.font = "600 10px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { v, i } of items) {
    const dx = v.x * 24,
      dy = -v.y * 24;
    ctx.strokeStyle = ctx.fillStyle = ["#ed5963", "#10a578", "#3889fc"][i];
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();
    ctx.fillText("XYZ"[i], x + dx * 1.36, y + dy * 1.36);
  }
}

/** Labels are projected anew on orbit/pan/zoom and are composited in PNG exports. */
export function drawSceneOverlay(
  overlay: HTMLCanvasElement,
  camera: PerspectiveCamera,
  anchors: LabelAnchor[],
  display: MoleculeDisplaySettings,
  dataset: MoleculeDataset,
  frame: number,
  dark: boolean,
) {
  const ctx = overlay.getContext("2d");
  if (!ctx) return;
  const width = overlay.clientWidth,
    height = overlay.clientHeight;
  if (!width || !height) return;
  ctx.setTransform(overlay.width / width, 0, 0, overlay.height / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  axes(ctx, camera.quaternion.clone().invert(), 42, height - 42);
  const occupied: Rect[] = [{ left: 2, top: height - 84, width: 84, height: 84 }];
  ctx.font = "600 " + display.labelSize + 'px "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const projected = anchors
    .map((anchor) => {
      const view = anchor.position.clone().applyMatrix4(camera.matrixWorldInverse);
      const radius = (anchor.radius * camera.projectionMatrix.elements[5] * height) / (-2 * view.z);
      const p = view.applyMatrix4(camera.projectionMatrix);
      return { anchor, x: (p.x + 1) * width * 0.5, y: (1 - p.y) * height * 0.5, depth: p.z, radius };
    })
    .filter((p) => p.depth >= -1 && p.depth <= 1 && p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height);
  projected.sort(
    (a, b) =>
      Number(b.anchor.tracked || b.anchor.selected) - Number(a.anchor.tracked || a.anchor.selected) ||
      a.depth - b.depth,
  );
  let shown = 0,
    eligible = 0;
  for (const { anchor, x, y, radius } of projected) {
    const { tracked, selected } = anchor;
    const accent = tracked ? display.trailColor : dark ? "#53dcff" : "#1466f2";
    if (tracked || selected) {
      ctx.strokeStyle = dark ? "rgba(0,0,0,.6)" : "rgba(255,255,255,.9)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, radius + 3), 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (!anchor.primary) continue;
    const show =
      display.labels !== "off" &&
      (display.labelScope === "all" || (display.labelScope === "selected" ? selected : tracked));
    if (!show && !tracked) continue;
    eligible++;
    if (shown >= 800) continue;
    const atom = atomInFrame(dataset, anchor.atom, frame);
    const text = atomCaption(atom, show ? display.labels : "serial");
    const w = Math.ceil(ctx.measureText(text).width) + 10,
      h = display.labelSize + 7;
    const d = Math.min(48, radius + 3);
    const offsets = [
      [d, -h - d * 0.36],
      [-w - d, -h - d * 0.36],
      [d, d * 0.36],
      [-w - d, d * 0.36],
      [-w / 2, -h - d],
      [-w / 2, d],
    ];
    const places = offsets.map(([dx, dy]) => ({
      left: Math.max(2, Math.min(width - w - 2, Math.round(x + dx))),
      top: Math.max(2, Math.min(height - h - 2, Math.round(y + dy))),
      width: w,
      height: h,
    }));
    const free = display.labelAvoidOverlap
      ? places.find((r) => !occupied.some((q) => intersects(q, r)))
      : places[0];
    const rect = free ?? (selected || tracked ? places[0] : undefined);
    if (!rect) continue;
    occupied.push(rect);
    const { left, top } = rect;
    const fg = dark ? "#f1f6ff" : "#11254a";
    ctx.strokeStyle = tracked || selected ? accent : dark ? "rgba(193,217,251,.55)" : "rgba(49,73,119,.42)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(left + w / 2, top + h / 2);
    ctx.stroke();
    ctx.fillStyle = dark ? "rgba(12,29,54,.94)" : "rgba(255,255,255,.95)";
    ctx.beginPath();
    ctx.roundRect(left + 0.5, top + 0.5, w, h, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.fillText(text, left + w / 2 + 0.5, top + h / 2 + 1);
    shown++;
  }
  overlay.dataset.labels = String(shown);
  if (shown < eligible) {
    ctx.font = '12px "Segoe UI",sans-serif';
    ctx.fillStyle = dark ? "#f1f6ff" : "#243f68";
    ctx.textAlign = "right";
    ctx.fillText("标注 " + shown + " / " + eligible, width - 12, height - 16);
  }
}
export type { LabelAnchor };
