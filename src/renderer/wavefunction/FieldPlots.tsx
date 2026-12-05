import { useEffect, useRef, type RefObject } from "react";
import {
  cross,
  dot,
  gridIndex,
  length,
  normalize,
  type ElectronicVolume,
  type PlaneSample,
  type Vec3,
} from "../../shared/wavefunction";
import { palette } from "./geometry";
const labels = ["a", "b", "c"];
export function SlicePlot({
  volume,
  field,
  axis,
  index,
  canvasRef,
}: {
  volume: ElectronicVolume;
  field: number;
  axis: number;
  index: number;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const u = (axis + 1) % 3,
      w = (axis + 2) % 3,
      nu = volume.dimensions[u],
      nv = volume.dimensions[w],
      uf = normalize(volume.steps[u]),
      du = length(volume.steps[u]),
      dvx = dot(volume.steps[w], uf),
      dvy = length(cross(volume.steps[u], volume.steps[w])) / du,
      nx = nu - (volume.periodic ? 0 : 1),
      ny = nv - (volume.periodic ? 0 : 1);
    let min = Infinity,
      max = -Infinity;
    const q: Vec3 = [0, 0, 0];
    q[axis] = index;
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        q[u] = i;
        q[w] = j;
        const n = volume.fields[field].values[gridIndex(volume, ...q)];
        min = Math.min(min, n);
        max = Math.max(max, n);
      }
    if (min < 0) {
      const e = Math.max(Math.abs(min), Math.abs(max));
      min = -e;
      max = e;
    }
    canvas.width = 1000;
    canvas.height = 720;
    ctx.fillStyle = "#fafaf8";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (nx <= 0 || ny <= 0) {
      ctx.fillStyle = "#333a42";
      ctx.font = "18px sans-serif";
      ctx.fillText(
        "此网格平面只有一行或一列节点，没有二维空间面积；可导出CSV读取样点。",
        30,
        55,
      );
      return;
    }
    const corners = [
        [0, 0],
        [nx * du, 0],
        [ny * dvx, ny * dvy],
        [nx * du + ny * dvx, ny * dvy],
      ],
      xmin = Math.min(...corners.map((p) => p[0])),
      xmax = Math.max(...corners.map((p) => p[0])),
      scale = Math.min(
        840 / Math.max(xmax - xmin, 1e-8),
        530 / Math.max(ny * dvy, 1e-8),
      ),
      ox = 80 - xmin * scale,
      oy = 620;
    ctx.save();
    ctx.transform(du * scale, 0, dvx * scale, -dvy * scale, ox, oy);
    ctx.beginPath();
    ctx.rect(0, 0, nx, ny);
    ctx.clip();
    const kind = volume.fields[field].kind;
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        q[u] = i;
        q[w] = j;
        const v = volume.fields[field].values[gridIndex(volume, ...q)],
          rgb = palette(
            v,
            min,
            max,
            kind === "interactionDensity"
              ? kind
              : min < 0 || kind === "potential"
                ? "potential"
                : "sequential",
          );
        ctx.fillStyle = `rgb(${rgb.map((c) => Math.round(c * 255)).join(",")})`;
        // Finite grids are nodal: each endpoint gets half a display cell.
        // Periodic grids have one sample per voxel, without a duplicate endpoint.
        ctx.fillRect(
          volume.periodic ? i : i - 0.5,
          volume.periodic ? j : j - 0.5,
          1.001,
          1.001,
        );
      }
    ctx.restore();
    ctx.fillStyle = "#333a42";
    ctx.font = "18px sans-serif";
    ctx.fillText(
      `${volume.fields[field].title} · ${labels[axis]} = ${index} · 网格平面`,
      40,
      36,
    );
    ctx.font = "16px sans-serif";
    ctx.fillText(
      `${labels[u]}方向 ${nx * du} Å；${labels[w]}方向 ${ny * length(volume.steps[w])} Å（保持晶格夹角）`,
      40,
      672,
    );
    ctx.fillText(
      `色标 ${min.toPrecision(5)} → ${max.toPrecision(5)}；${volume.fields[field].unit}；SHA256 ${volume.source.sha256.slice(0, 16)}`,
      40,
      702,
    );
  }, [volume, field, axis, index, canvasRef]);
  return (
    <canvas
      className="wf-plot"
      ref={canvasRef}
      aria-label="按网格基矢绘制的真实数值切片"
    />
  );
}
export function PlanePlot({
  points,
  title,
  unit,
  canvasRef,
}: {
  points: PlaneSample[];
  title: string;
  unit: string;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !points.length) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = 1000;
    canvas.height = 560;
    ctx.fillStyle = "#fafaf8";
    ctx.fillRect(0, 0, 1000, 560);
    let min = Infinity,
      max = -Infinity;
    for (const p of points) {
      min = Math.min(min, p.mean);
      max = Math.max(max, p.mean);
    }
    const pad = (max - min) * 0.08 || Math.abs(max) * 0.05 || 1;
    min -= pad;
    max += pad;
    const right = points.at(-1)!.distance || 1,
      px = (x: number) => 85 + (x / right) * 865,
      py = (y: number) => 460 - ((y - min) / (max - min)) * 380;
    ctx.font = "16px sans-serif";
    ctx.fillStyle = "#3e454c";
    ctx.fillText(title + " · 平面平均", 40, 35);
    ctx.strokeStyle = "#c9cdd0";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const y = min + ((max - min) * i) / 5;
      ctx.beginPath();
      ctx.moveTo(85, py(y));
      ctx.lineTo(950, py(y));
      ctx.stroke();
      ctx.fillText(y.toPrecision(4), 7, py(y) + 5);
      const x = (right * i) / 5;
      ctx.fillText(x.toPrecision(4), px(x) - 15, 490);
    }
    ctx.fillText("法向距离 / Å", 780, 530);
    ctx.fillText(unit, 15, 65);
    ctx.beginPath();
    points.forEach((p, i) => {
      if (i === 0) ctx.moveTo(px(p.distance), py(p.mean));
      else ctx.lineTo(px(p.distance), py(p.mean));
    });
    ctx.strokeStyle = "#3f79bb";
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [points, title, unit, canvasRef]);
  return (
    <canvas
      className="wf-plot"
      ref={canvasRef}
      aria-label="平面平均曲线，横轴为晶格面法向距离"
    />
  );
}
