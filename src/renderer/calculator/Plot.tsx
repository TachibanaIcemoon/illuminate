import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { sampled } from "../scientific/math";
import { axisTitle, display, type Calculation, type Mark, type Viewport } from "./document";
import { plottedAxes, type Sheet } from "./evaluate";
import {
  drawPath,
  integralPath,
  move,
  projection,
  tickLabel,
  ticks,
  zoom,
  type Point,
  type Size,
} from "./graph";

interface PlotProps {
  doc: Calculation;
  sheet: Sheet;
  svgRef: RefObject<SVGSVGElement | null>;
  onView: (v?: Viewport, gesture?: string) => void;
  onPoint: (x: number) => void;
  onFinish: () => void;
  inspectRow: (number: number) => void;
}
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const fromEvent = (e: { clientX: number; clientY: number }, node: SVGSVGElement) => {
  const box = node.getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top };
};
function useChartTheme() {
  const media = useMemo(() => window.matchMedia("(prefers-color-scheme:dark)"), []);
  const [dark, setDark] = useState(false);
  useLayoutEffect(() => {
    const doc = document.documentElement;
    const update = () => setDark(doc.dataset.theme ? doc.dataset.theme === "dark" : media.matches);
    const observer = new MutationObserver(update);
    observer.observe(doc, { attributes: true, attributeFilter: ["data-theme"] });
    media.addEventListener("change", update);
    update();
    return () => {
      observer.disconnect();
      media.removeEventListener("change", update);
    };
  }, [media]);
  return dark;
}
function palette(dark: boolean) {
  return dark
    ? {
        bg: "#0e1d32",
        minor: "#152942",
        major: "#223b5b",
        axis: "#7189a9",
        ink: "#c0d1ea",
        tag: "#142c48",
        rim: "#375272",
        dot: "#ffb268",
      }
    : {
        bg: "#ffffff",
        minor: "#f3f7fd",
        major: "#e2ebf8",
        axis: "#95abc7",
        ink: "#475f80",
        tag: "#f6faff",
        rim: "#cfdef5",
        dot: "#ae520f",
      };
}
function contrast(hex: string, dark: boolean) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return dark ? "#7ba7ff" : "#2164e9";
  if (!dark) return hex;
  return (
    "rgb(" + [1, 3, 5].map((i) => Math.round(95 + 0.62 * parseInt(hex.slice(i, i + 2), 16))).join(",") + ")"
  );
}
function labelBox(
  point: Point,
  box: Size,
  w: number,
  axisY: number,
  axisX: number,
  trace: (x: number) => number[],
) {
  let best = Infinity,
    at = { x: 6, y: 6 };
  const along = point.x > box.width * 0.6 ? -w - 14 : 14;
  for (const dy of [-44, 16, -65, 37, -90, 62, 27 - point.y, box.height - 56 - point.y]) {
    for (const dx of [along, -w - along, -w / 2, 6 - point.x, box.width - w - 6 - point.x]) {
      const x = clamp(point.x + dx, 6, box.width - w - 6),
        y = point.y + dy;
      if (
        y < 24 ||
        y > box.height - 53 ||
        (point.y > y - 9 && point.y < y + 37 && point.x > x - 10 && point.x < x + w + 10)
      )
        continue;
      let cost = Math.abs(x + w / 2 - point.x) * 0.26 + Math.abs(y + 14 - point.y) * 0.68;
      if (axisX >= x - 2 && axisX <= x + w + 24) cost += 24;
      if (axisY > y - 21 && axisY <= y + 30) cost += 62;
      if (cost >= best) continue;
      for (let at = x; at < x + w; at += 5) {
        if (trace(at).some((c) => c >= y - 3 && c <= y + 31)) {
          cost += 330;
          break;
        }
      }
      if (cost < best) {
        best = cost;
        at = { x, y };
      }
    }
  }
  return at;
}
function Tag({
  mark,
  view,
  size,
  theme,
  curves,
}: {
  mark: Mark;
  view: Viewport;
  size: Size;
  theme: ReturnType<typeof palette>;
  curves: Sheet["curves"];
}) {
  const map = projection(view, size.width, size.height);
  const point = { x: map.x(mark.x), y: map.y(mark.y) };
  const caption = "(" + display(mark.x, 5) + ", " + display(mark.y, 6) + ")";
  const w = Math.min(size.width - 10, caption.length * 7.5 + 18);
  const at = labelBox(point, size, w, map.y(0), map.x(0), (x) => {
    const v = map.world(x, 0).x;
    return curves.map((c) => map.y(c.evaluate(v)));
  });
  return (
    <g pointerEvents="none">
      <rect x={at.x} y={at.y} width={w} height={28} rx={10} fill={theme.tag} stroke={theme.rim} />
      <text
        x={at.x + w / 2}
        y={at.y + 18}
        textAnchor="middle"
        fontSize="12"
        fontWeight="600"
        fill={theme.ink}
      >
        {caption}
      </text>
    </g>
  );
}

interface PlotLayerProps {
  size: Size;
  sheet: Sheet;
  doc: Calculation;
  dark: boolean;
}
const Layers = memo(function Layers({ size, sheet, doc, dark }: PlotLayerProps) {
  const { width: W, height: H } = size,
    { view: v } = sheet,
    theme = palette(dark);
  const map = projection(v, W, H);
  const X = map.x,
    Y = map.y;
  const xt = ticks(v.x0, v.x1, W, 74),
    yt = ticks(v.y0, v.y1, H, 57);
  const zeroX = clamp(X(0), 0.5, W - 0.5),
    zeroY = clamp(Y(0), 0.5, H - 0.5);
  const labelsY = zeroY > H - 32 ? zeroY - 9 : zeroY + 17;
  const curves = sheet.curves.filter((c) => !c.hidden);
  const points = sheet.pairs?.summary.points ?? [];
  const visible = useMemo(() => displayed(sheet, W), [sheet.pairs, W]);
  const labels = plottedAxes(doc, sheet);
  const xTitle = axisTitle(labels.x, labels.xUnit),
    yTitle = axisTitle(labels.y, labels.yUnit);
  const trim = (text: string) => (text.length > 36 ? text.slice(0, 35) + "…" : text);
  const round = (val: number) => Math.round(val) + 0.5;
  const minor = (first: number, count: number, step: number) =>
    Array.from({ length: count * 5 + 11 }, (_, i) => first + ((i - 5) * step) / 5);
  const onScreen = (m: Point) => m.x >= v.x0 && m.x <= v.x1 && m.y >= v.y0 && m.y <= v.y1;
  const markers = sheet.marks.filter(onScreen);
  const probe = doc.probe;
  return (
    <>
      <rect width={W} height={H} fill={theme.bg} />
      <g strokeWidth={1} shapeRendering="crispEdges">
        {xt.values.length > 0 &&
          minor(xt.values[0]!, xt.values.length, xt.unit).map((v, i) => (
            <line
              key={"x" + i}
              x1={round(X(v))}
              y1={0}
              x2={round(X(v))}
              y2={H}
              stroke={i % 5 ? theme.minor : theme.major}
            />
          ))}
        {yt.values.length > 0 &&
          minor(yt.values[0]!, yt.values.length, yt.unit).map((v, i) => (
            <line
              key={"y" + i}
              y1={round(Y(v))}
              x1={0}
              y2={round(Y(v))}
              x2={W}
              stroke={i % 5 ? theme.minor : theme.major}
            />
          ))}
        <path
          d={"M0 " + round(zeroY) + "H" + W + "M" + round(zeroX) + " 0V" + H}
          stroke={theme.axis}
          fill="none"
        />
      </g>
      {doc.model === "kinetics" && markers.length > 0 && (
        <g strokeDasharray="4 5">
          <line x1={zeroX} y1={Y(markers[0]!.y)} x2={W} y2={Y(markers[0]!.y)} stroke={theme.axis} />
          {markers.map((m, i) => (
            <line
              key={i}
              x1={X(m.x)}
              x2={X(m.x)}
              y1={Y(m.y)}
              y2={zeroY}
              stroke={contrast(m.color, dark)}
              opacity=".75"
            />
          ))}
        </g>
      )}
      {curves.map((c) => (
        <g key={c.id}>
          {probe?.kind === "integral" && probe.lineID === c.id && (
            <path
              d={integralPath(c, v, size, probe.interval)}
              fill={contrast(c.color, dark)}
              fillOpacity=".13"
            />
          )}
          {c.role === "fit" && sheet.pairs && sheet.pairs.xMin < sheet.pairs.xMax ? (
            <g data-line-id={c.id} stroke={contrast(c.color, dark)} fill="none">
              {[
                [v.x0, Math.min(v.x1, sheet.pairs.xMin)],
                [Math.max(v.x0, sheet.pairs.xMin), Math.min(v.x1, sheet.pairs.xMax)],
                [Math.max(v.x0, sheet.pairs.xMax), v.x1],
              ].map(
                ([x0, x1], i) =>
                  x0! < x1! && (
                    <path
                      key={i}
                      d={drawPath(
                        { ...c, evaluate: (x) => (x < x0! || x > x1! ? NaN : c.evaluate(x)) },
                        v,
                        size,
                      )}
                      strokeWidth={i === 1 ? 2.6 : 2}
                      strokeDasharray={i === 1 && !c.dashed ? undefined : "6 5"}
                      opacity={i === 1 ? 1 : 0.75}
                    />
                  ),
              )}
            </g>
          ) : (
            <path
              d={drawPath(c, v, size)}
              data-line-id={c.id}
              stroke={contrast(c.color, dark)}
              strokeWidth={c.role === "tangent" ? 2 : 2.65}
              strokeDasharray={c.dashed ? "7 6" : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
          )}
        </g>
      ))}
      <g
        fontSize={12}
        fill={theme.ink}
        stroke={theme.bg}
        strokeWidth={3.5}
        strokeLinejoin="round"
        paintOrder="stroke fill"
        pointerEvents="none"
      >
        {xt.values
          .filter(
            (t) =>
              X(t) > Math.max(20, 5 + tickLabel(t).length * 3.6) &&
              X(t) < W - Math.max(25, 5 + tickLabel(t).length * 3.6) &&
              (!t || Math.abs(X(t) - zeroX) > 16) &&
              (labelsY < H - 29 || X(t) < W - 40 - 10 * trim(xTitle).length),
          )
          .map((t) => (
            <text key={t} x={X(t) + (t === 0 ? -10 : 0)} y={labelsY} textAnchor="middle">
              {tickLabel(t)}
            </text>
          ))}
        {yt.values
          .filter((t) => Y(t) > 26 && Y(t) < H - 15 && Math.abs(Y(t) - zeroY) > 18)
          .map((t) => (
            <text
              key={t}
              x={zeroX < Math.max(52, tickLabel(t).length * 7.5 + 11) ? zeroX + 7 : zeroX - 7}
              y={Y(t) + 4}
              textAnchor={zeroX < Math.max(52, tickLabel(t).length * 7.5 + 11) ? "start" : "end"}
            >
              {tickLabel(t)}
            </text>
          ))}
        <text x={W - 11} y={H - 11} fontSize={13} fontWeight="500" textAnchor="end">
          {trim(xTitle)}
        </text>
        <text x={12} y={19} fontSize={13} fontWeight="500">
          {trim(yTitle)}
        </text>
      </g>
      <g fill={theme.dot} stroke={theme.bg} strokeWidth={1.2}>
        {visible.filter(onScreen).map((p, i) => (
          <circle
            key={i}
            cx={X(p.x)}
            cy={Y(p.y)}
            r={points.length > 500 ? 2.3 : points.length > 32 ? 4.2 : 5}
            data-sample={i}
          />
        ))}
      </g>
      {markers.map((p, i) => (
        <g key={i} data-mark={p.label}>
          <title>{p.label + " (" + display(p.x) + ", " + display(p.y) + ")"}</title>
          {probe?.kind === "slope" && (
            <circle cx={X(p.x)} cy={Y(p.y)} r={13} fill={contrast(p.color, dark)} fillOpacity={0.15} />
          )}
          <circle
            cx={X(p.x)}
            cy={Y(p.y)}
            r={6}
            fill={contrast(p.color, dark)}
            stroke={theme.bg}
            strokeWidth={2.2}
          />
        </g>
      ))}
      {markers.length === 1 && <Tag mark={markers[0]!} size={size} view={v} theme={theme} curves={curves} />}
      {markers.length === 2 &&
        Math.abs(X(markers[0]!.x) - X(markers[1]!.x)) > 144 &&
        markers.map((m, i) => {
          const left = m.x < markers[1 - i]!.x;
          const y = clamp(Y(m.y) - 23, 18, H - 16);
          const caption =
            doc.model === "kinetics" ? display(m.x, 5) + " min" : labels.x + " = " + display(m.x, 6);
          const w = caption.length * 7 + 19,
            x = clamp(X(m.x) + (left ? 1 : -1) * (w / 2 + 6), w / 2 + 3, W - w / 2 - 3);
          return (
            <g key={i}>
              <rect
                x={x - w / 2}
                y={y - 13}
                width={w}
                height={25}
                rx={10}
                fill={theme.tag}
                stroke={theme.rim}
              />
              <text x={x} y={y + 4} textAnchor="middle" fontSize="12" fontWeight="600" fill={theme.ink}>
                {caption}
              </text>
            </g>
          );
        })}
    </>
  );
});

function displayed(sheet: Sheet, width: number) {
  const points = sheet.pairs?.summary.points ?? [];
  return sampled(points, Math.min(3500, Math.round(width * 3)));
}
export function Plot({ doc, sheet, svgRef, onView, onPoint, onFinish, inspectRow }: PlotProps) {
  const [size, setSize] = useState({ width: 680, height: 430 }),
    [hover, setHover] = useState<Point>();
  const [pin, pinAt] = useState<{ line: string; x: number }>();
  const dark = useChartTheme(),
    box = useRef<HTMLDivElement>(null);
  const drag = useRef<
    | { id: number; start: Point; view: Viewport; point: boolean; readout?: string; changed: boolean }
    | undefined
  >(undefined);
  const { view, curves } = sheet;
  const vRef = useRef(view),
    actions = useRef({ onView, onFinish });
  vRef.current = view;
  actions.current = { onView, onFinish };
  useLayoutEffect(() => {
    const holder = box.current!;
    const update = () => {
      if (holder.clientWidth > 60 && holder.clientHeight > 60)
        setSize({ width: holder.clientWidth, height: holder.clientHeight });
    };
    const observer = new ResizeObserver(update);
    observer.observe(holder);
    update();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const svg = svgRef.current!;
    let end: ReturnType<typeof setTimeout> | undefined;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const p = fromEvent(event, svg),
        v = vRef.current;
      const center = projection(v, svg.clientWidth, svg.clientHeight).world(p.x, p.y);
      const next = zoom(
        v,
        center,
        Math.exp(clamp(event.deltaY * (event.deltaMode === 1 ? 15 : 1) * 0.0016, -0.7, 0.7)),
      );
      vRef.current = next;
      actions.current.onView(next, "drag:wheel");
      clearTimeout(end);
      end = setTimeout(() => actions.current.onFinish(), 180);
    };
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => {
      clearTimeout(end);
      svg.removeEventListener("wheel", wheel);
    };
  }, [svgRef]);
  const map = projection(view, size.width, size.height);
  const active = curves.filter((c) => !c.hidden);
  const closeTo = (position: Point) => {
    const world = map.world(position.x, position.y);
    let best: { id: string; mark: Mark; distance: number } | undefined;
    for (const c of active) {
      const y = c.evaluate(world.x);
      if (!Number.isFinite(y) || y < view.y0 || y > view.y1) continue;
      const distance = Math.abs(map.y(y) - position.y);
      if (!best || distance < best.distance)
        best = { id: c.id, mark: { x: world.x, y, label: c.label, color: c.color }, distance };
    }
    return best;
  };
  const pinned = pin && !doc.probe ? active.find((c) => c.id === pin.line) : undefined;
  const pinY = pinned && pin ? pinned.evaluate(pin.x) : NaN;
  const marker =
    pinned &&
    pin &&
    Number.isFinite(pinY) &&
    pin.x >= view.x0 &&
    pin.x <= view.x1 &&
    pinY >= view.y0 &&
    pinY <= view.y1
      ? { x: pin.x, y: pinY, label: pinned.label, color: pinned.color }
      : undefined;
  const dots = useMemo(() => displayed(sheet, size.width), [sheet.pairs, size.width]);
  const nearest = (at: Point) => {
    let best: (typeof dots)[number] | undefined,
      dist = 13;
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
    for (const dot of dots) {
      const delta = Math.hypot(map.x(dot.x) - at.x, map.y(dot.y) - at.y);
      if (delta < dist) {
        best = dot;
        dist = delta;
      }
    }
    return best;
  };
  const onDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const start = fromEvent(event, event.currentTarget);
    const point =
      doc.probe?.kind === "slope" &&
      sheet.marks.some(
        (m) => m.label === "切点" && Math.hypot(map.x(m.x) - start.x, map.y(m.y) - start.y) < 21,
      );
    const readout =
      marker && Math.hypot(map.x(marker.x) - start.x, map.y(marker.y) - start.y) < 17 ? pin?.line : undefined;
    drag.current = { id: event.pointerId, start, view, point, readout, changed: false };
    setHover(undefined);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("grabbing");
  };
  const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const p = fromEvent(event, event.currentTarget),
      current = drag.current;
    if (current?.id === event.pointerId) {
      const dx = p.x - current.start.x,
        dy = p.y - current.start.y;
      if (!current.changed && Math.abs(dx) + Math.abs(dy) < 2) return;
      current.changed = true;
      const v = current.view;
      if (current.point) onPoint(+map.world(clamp(p.x, 0, size.width), p.y).x.toPrecision(6));
      else if (current.readout)
        pinAt({ line: current.readout, x: map.world(clamp(p.x, 0, size.width), p.y).x });
      else
        onView(move(v, (-dx * (v.x1 - v.x0)) / size.width, (dy * (v.y1 - v.y0)) / size.height), "drag:pan");
    } else if (!current) setHover(p);
  };
  const end = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const { changed, start, point, readout } = drag.current;
    const click = event.type === "pointerup" && !changed && !point;
    const dot = click ? nearest(start) : undefined;
    if (dot && sheet.pairs) {
      pinAt(undefined);
      const index = sheet.pairs.summary.points.indexOf(dot);
      if (index >= 0) inspectRow(sheet.pairs.sourceRows[index]!);
    } else if (click && !doc.probe) {
      const nearest = closeTo(start);
      pinAt(
        !readout && nearest && nearest.distance <= 18 ? { line: nearest.id, x: nearest.mark.x } : undefined,
      );
    }
    drag.current = undefined;
    event.currentTarget.classList.remove("grabbing");
    onFinish();
  };
  const colors = palette(dark);
  const hoverDot = !marker && hover && nearest(hover);
  const hoverMark =
    marker ??
    (hoverDot
      ? { x: hoverDot.x, y: hoverDot.y, label: "观测值", color: colors.dot }
      : hover && closeTo(hover)?.mark);
  return (
    <div className="calc-plot" ref={box}>
      <svg
        ref={svgRef}
        viewBox={"0 0 " + size.width + " " + size.height}
        width={size.width}
        height={size.height}
        className="calc-svg"
        role="img"
        aria-label={doc.title + " · 函数与数据图"}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onPointerLeave={() => setHover(undefined)}
        onDoubleClick={() => {
          pinAt(undefined);
          onView();
        }}
        fontFamily="Segoe UI, Microsoft YaHei UI, sans-serif"
      >
        <Layers size={size} sheet={sheet} doc={doc} dark={dark} />
        {hoverMark && !doc.probe && (
          <g data-screen-only="" data-fixed-point={marker ? marker.x : undefined} pointerEvents="none">
            <line
              x1={map.x(hoverMark.x)}
              x2={map.x(hoverMark.x)}
              y1={0}
              y2={size.height}
              stroke={colors.axis}
              strokeDasharray="3 5"
            />
            {marker && (
              <circle
                cx={map.x(marker.x)}
                cy={map.y(marker.y)}
                r="12"
                fill={contrast(marker.color, dark)}
                fillOpacity=".16"
              />
            )}
            <circle
              cx={map.x(hoverMark.x)}
              cy={map.y(hoverMark.y)}
              r="5.5"
              fill={contrast(hoverMark.color, dark)}
              stroke={colors.bg}
              strokeWidth={2}
            />
            <Tag mark={hoverMark} view={view} size={size} theme={colors} curves={active} />
          </g>
        )}
      </svg>
    </div>
  );
}
