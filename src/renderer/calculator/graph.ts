import type { CurveFn } from "../../shared/calculator/expression";
import { validView, type Curve, type Viewport } from "./document";

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export function projection(view: Viewport, width: number, height: number) {
  const dx = (view.x1 - view.x0) / width,
    dy = (view.y1 - view.y0) / height;
  return {
    x: (v: number) => (v - view.x0) / dx,
    y: (v: number) => (view.y1 - v) / dy,
    world: (x: number, y: number) => ({ x: view.x0 + x * dx, y: view.y1 - y * dy }),
  };
}
export function zoom(view: Viewport, anchor: Point, factor: number): Viewport {
  const scale = (v: number, a: number) => a + (v - a) * factor;
  const v = {
    x0: scale(view.x0, anchor.x),
    x1: scale(view.x1, anchor.x),
    y0: scale(view.y0, anchor.y),
    y1: scale(view.y1, anchor.y),
  };
  // Prevent a single pixel from collapsing to less than a representable step.
  const distinct = (a: number, b: number) =>
    b - a > Number.EPSILON * 4096 * Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return validView(v) && distinct(v.x0, v.x1) && distinct(v.y0, v.y1) ? v : view;
}
export function move(view: Viewport, dx: number, dy: number) {
  const result = { x0: view.x0 + dx, x1: view.x1 + dx, y0: view.y0 + dy, y1: view.y1 + dy };
  return validView(result) ? result : view;
}

/** Frame the displayed functions over their current horizontal range. Values
 * near a pole should not squeeze the rest of the graph into a horizontal line.
 * Markers and measured extents are included without discarding outliers. */
export function fitCurves(
  view: Viewport,
  curves: Curve[],
  marks: Point[] = [],
  data?: {
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
  },
  baseline = false,
): Viewport | undefined {
  let { x0, x1 } = view;
  const visible = curves.filter((c) => !c.hidden);
  const includeX = (x: number) => {
    if (!Number.isFinite(x)) return;
    const pad = (x1 - x0) * 0.05;
    if (x <= x0) x0 = x - pad;
    if (x >= x1) x1 = x + pad;
  };
  if (data) {
    includeX(data.xMin);
    includeX(data.xMax);
  }
  for (const c of visible) if (c.vertical !== undefined) includeX(c.vertical);
  for (const m of marks) includeX(m.x);
  let low = Infinity,
    high = -Infinity;
  function include(y: number) {
    if (Number.isFinite(y)) {
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
  }
  if (data) {
    include(data.yMin);
    include(data.yMax);
  }
  for (const m of marks) include(m.y);
  for (const c of visible) {
    if (c.vertical !== undefined || c.role === "tangent") continue;
    const values: number[] = [];
    let broken = false;
    for (let i = 0; i <= 400; i++) {
      const x = x0 + ((x1 - x0) * i) / 400,
        y = c.evaluate(x);
      if (Number.isFinite(y)) values.push(y);
      if (i && c.gap?.(x - (x1 - x0) / 400, x)) broken = true;
    }
    if (values.length) {
      values.sort((a, b) => a - b);
      const trim = broken ? Math.floor(values.length * 0.025) : 0;
      include(values[trim]!);
      include(values[values.length - trim - 1]!);
    }
  }
  if (low === Infinity) {
    if (!visible.some((c) => c.vertical !== undefined)) return;
    const v = { ...view, x0, x1 };
    return validView(v) ? v : undefined;
  }
  if (baseline) include(0);
  const pad = low === high ? Math.abs(low) * 0.1 || 1 : Math.max((high - low) * 0.11, Math.abs(low) * 1e-11);
  const framed = { x0, x1, y0: low - pad, y1: high + pad };
  return validView(framed) ? framed : undefined;
}

export function ticks(lo: number, hi: number, px: number, distance = 74) {
  const ideal = (hi - lo) / Math.max(2, px / distance);
  const power = 10 ** Math.floor(Math.log10(ideal));
  const unit = ([1, 2, 2.5, 5, 10].find((t) => t >= ideal / power) ?? 10) * power;
  const first = Math.ceil(lo / unit);
  const values: number[] = [];
  for (let i = 0; i < 64; i++) {
    const v = (first + i) * unit;
    if (v > hi) break;
    if (Number.isFinite(v)) values.push(+v.toPrecision(14));
  }
  return { values, unit };
}
export function tickLabel(value: number) {
  if (value === 0) return "0";
  if (Math.abs(value) >= 1e6 || Math.abs(value) < 1e-4)
    return value
      .toExponential(2)
      .replace(/\.?0+e/, "e")
      .replaceAll("-", "−");
  return String(+value.toPrecision(8)).replaceAll("-", "−");
}

/** Subdivide steep sections, then clip to the viewport. A pole is a break even
 * when the sampling lattice happens to miss it. Never infer a zero from drawing. */
export function segments(fn: CurveFn, v: Viewport, size: Size, gap?: Curve["gap"]): Point[][] {
  const n = Math.min(2600, Math.max(120, Math.ceil(size.width * 1.15)));
  const span = v.y1 - v.y0,
    dx = (v.x1 - v.x0) / n;
  const pieces: Point[][] = [];
  let current: Point[] | undefined;
  let budget = n * 6;
  function connect(a: Point, b: Point, depth: number) {
    if (
      !Number.isFinite(a.y) ||
      !Number.isFinite(b.y) ||
      (a.y > v.y1 && b.y > v.y1) ||
      (a.y < v.y0 && b.y < v.y0)
    ) {
      current = undefined;
      return;
    }
    if (gap?.(a.x, b.x)) {
      current = undefined;
      return;
    }
    const jump = Math.abs(b.y - a.y);
    if (jump > span * 0.12) {
      if (budget <= 0 || !Number.isFinite(jump)) {
        current = undefined;
        return;
      }
      budget--;
      const x = a.x + (b.x - a.x) / 2,
        y = fn(x),
        mid = { x, y };
      if (!Number.isFinite(y)) {
        current = undefined;
        return;
      }
      const err = Math.abs(y - (a.y + b.y) / 2);
      if (err > span / Math.max(80, size.height)) {
        if (depth >= 9 || x === a.x || x === b.x) {
          current = undefined;
          return;
        }
        connect(a, mid, depth + 1);
        connect(mid, b, depth + 1);
        return;
      }
    }
    const clipped = (p: Point) => {
      const y = Math.max(v.y0, Math.min(v.y1, p.y));
      return y === p.y ? p : { x: a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y)), y };
    };
    const p = clipped(a),
      q = clipped(b);
    if (!current || current.at(-1)!.x !== p.x || current.at(-1)!.y !== p.y) {
      current = [p];
      pieces.push(current);
    }
    current.push(q);
    if (b.y !== q.y) current = undefined;
  }
  let a = { x: v.x0, y: fn(v.x0) };
  for (let i = 1; i <= n; i++) {
    const x = i === n ? v.x1 : v.x0 + i * dx;
    const b = { x, y: fn(x) };
    connect(a, b, 0);
    a = b;
  }
  return pieces;
}

const pixel = (n: number) => Number(n.toFixed(2));
export function drawPath(c: Curve, view: Viewport, size: Size) {
  const map = projection(view, size.width, size.height);
  if (c.vertical !== undefined) {
    return c.vertical < view.x0 || c.vertical > view.x1
      ? ""
      : "M" + pixel(map.x(c.vertical)) + " 0 V" + size.height;
  }
  return segments(c.evaluate, view, size, c.gap)
    .map((points) => "M" + points.map((p) => pixel(map.x(p.x)) + " " + pixel(map.y(p.y))).join("L"))
    .join("");
}
export function integralPath(c: Curve, view: Viewport, size: Size, bounds: [number, number]) {
  const x0 = Math.max(view.x0, Math.min(...bounds)),
    x1 = Math.min(view.x1, Math.max(...bounds));
  if (x1 <= x0) return "";
  const map = projection(view, size.width, size.height);
  const baseline = Math.max(0, Math.min(size.height, pixel(map.y(0))));
  return segments(c.evaluate, { ...view, x0, x1 }, size, c.gap)
    .map(
      (points) =>
        "M" +
        pixel(map.x(points[0]!.x)) +
        " " +
        baseline +
        points.map((p) => "L" + pixel(map.x(p.x)) + " " + pixel(map.y(p.y))).join("") +
        "V" +
        baseline +
        "Z",
    )
    .join("");
}

/** Fast interactive estimate. Only the worker response is used for saved numerical results. */
export function estimateTangent(f: CurveFn, x: number) {
  const h = 1e-5 * Math.max(1, Math.abs(x)),
    y = f(x),
    l = (y - f(x - h)) / h,
    r = (f(x + h) - y) / h;
  if (![l, r, y].every(Number.isFinite) || Math.abs(l - r) > 1e-3 * Math.max(1, Math.abs(l), Math.abs(r)))
    return;
  return { value: y, slope: (l + r) / 2 };
}
