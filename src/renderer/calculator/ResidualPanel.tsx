import { useEffect, useRef, useState } from "react";
import { display, type Curve } from "./document";
import type { Pairs } from "./observations";
import { residualBatches, type ComparisonReport } from "./residuals";
import { Icon } from "../components/Icon";

export function Residuals({
  pairs,
  curves,
  unit,
  inspect,
  hide,
}: {
  pairs: Pairs;
  curves: Curve[];
  unit: string;
  inspect: (row: number) => void;
  hide: () => void;
}) {
  const [report, setReport] = useState<ComparisonReport>();
  const [id, select] = useState(""),
    [row, setRow] = useState<number>();
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const iter = residualBatches(pairs, curves);
    const more = () => {
      const started = performance.now();
      while (active) {
        const result = iter.next();
        if (result.done) {
          setReport(result.value);
          return;
        }
        if (performance.now() - started > 9) {
          timer = setTimeout(more, 1);
          return;
        }
      }
    };
    if (pairs.summary.count < 2500) more();
    else {
      setReport(undefined);
      timer = setTimeout(more, 180);
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [curves, pairs]);
  const selected = report?.lines.find((l) => l.id === id) ?? report?.lines[0];
  const [size, resize] = useState({ width: 540, height: 85 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) resize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [!!selected, !!report?.count]);
  const header = (
    <header>
      <strong>残差</strong>
      <span>观测值 − 预测值{unit ? " (" + unit + ")" : ""}</span>
      <div className="calc-space" />
      <button type="button" aria-label="收起残差" onClick={hide}>
        <Icon name="close" size={14} />
      </button>
    </header>
  );
  if (!selected || !report?.count)
    return (
      <section className="calc-residual">
        {header}
        <div className="calc-note">
          {!report
            ? "正在计算完整选区…"
            : !selected
              ? "请先添加曲线，或启用线性拟合。"
              : "没有所有曲线均能计算的观测行。请检查定义域。"}
        </div>
      </section>
    );
  const { width, height } = size;
  const abs = Math.abs(selected.worst!.residual) || 1;
  const X = (x: number) =>
    report.xMax === report.xMin
      ? width / 2
      : 8 + ((width - 16) * (x - report.xMin)) / (report.xMax - report.xMin);
  const Y = (y: number) => height / 2 - (y / abs) * (height / 2 - 9);
  const focused = selected.points.find((p) => p.row === row) ?? selected.worst!;
  return (
    <section className="calc-residual">
      {header}
      <div className="calc-residual-scores" aria-label="同一选区的误差">
        {report.lines.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={r.id === selected.id}
            title={r.label}
            onClick={() => {
              select(r.id);
              setRow(undefined);
            }}
          >
            <i style={{ background: r.color }} />
            <span>{r.label}</span>RMSE {display(r.rmse, 5)}
          </button>
        ))}
      </div>
      <svg
        ref={ref}
        viewBox={"0 0 " + width + " " + height}
        role="img"
        aria-label={"残差图，最大绝对误差在第 " + selected.worst!.row + " 行"}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect(),
            x = e.clientX - box.left,
            y = e.clientY - box.top;
          const dist = (p: typeof focused) => Math.hypot(X(p.x) - x, Y(p.residual) - y);
          const near = selected.points.reduce((a, b) => (dist(a) < dist(b) ? a : b));
          setRow(near.row);
        }}
      >
        <line
          x1="0"
          x2={width}
          y1={height / 2}
          y2={height / 2}
          stroke="var(--line-strong)"
          strokeDasharray="5 4"
        />
        {selected.points.map((p) => (
          <circle
            key={p.row}
            cx={X(p.x)}
            cy={Y(p.residual)}
            r={p === focused ? 6 : 3.2}
            stroke={p === focused ? "var(--ink)" : "none"}
            fill={selected.color}
          >
            <title>{"行 " + p.row + " · " + display(p.residual)}</title>
          </circle>
        ))}
      </svg>
      <div className="calc-residual-detail">
        <button type="button" onClick={() => inspect(focused.row)}>
          定位第 {focused.row} 行
        </button>
        <span>观测 {display(focused.observed, 6)}</span>
        <span>预测 {display(focused.predicted, 6)}</span>
        <span>差 {display(focused.residual, 6)}</span>
        <small>
          共同 {report.count} 对{report.excluded ? " · 域外 " + report.excluded : ""} · MAE{" "}
          {display(selected.mae, 5)}
          {report.count > 1200 ? " · 分桶显示最大偏差" : ""}
        </small>
      </div>
    </section>
  );
}
