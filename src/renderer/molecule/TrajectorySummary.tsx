import type { TrajectoryMetric } from "./analysis";

export interface TrajectorySummaryProps {
  metrics: readonly TrajectoryMetric[];
  frameIndex: number;
  unit?: string;
}

function pointPath(
  metrics: readonly TrajectoryMetric[],
  value: (metric: TrajectoryMetric) => number,
  maximum: number,
): string {
  if (metrics.length < 2) return "";
  return metrics
    .map((metric, index) => {
      const x = 8 + (index / (metrics.length - 1)) * 244;
      const y = 61 - (value(metric) / maximum) * 52;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

export function TrajectorySummary({ metrics, frameIndex, unit = "Å" }: TrajectorySummaryProps) {
  const current = metrics[frameIndex];
  if (!current) return null;
  const maximum = Math.max(
    0.001,
    ...metrics.flatMap((metric) => [metric.rmsd, metric.radiusOfGyration]),
  );
  const rmsdPath = pointPath(metrics, (metric) => metric.rmsd, maximum);
  const gyrationPath = pointPath(metrics, (metric) => metric.radiusOfGyration, maximum);
  const currentX =
    metrics.length < 2 ? 8 : 8 + (frameIndex / (metrics.length - 1)) * 244;

  return (
    <section className="molecule-workspace__metrics" aria-label="轨迹几何读数">
      <div className="molecule-workspace__metric-values">
        <div>
          <span><i data-series="rmsd" />对齐 RMSD</span>
          <strong>{current.rmsd.toFixed(3)} {unit}</strong>
        </div>
        <div>
          <span><i data-series="gyration" />回转半径</span>
          <strong>{current.radiusOfGyration.toFixed(3)} {unit}</strong>
        </div>
      </div>
      {metrics.length > 1 ? (
        <svg
          className="molecule-workspace__metric-chart"
          viewBox="0 0 260 68"
          role="img"
          aria-label="各轨迹帧的 RMSD 与回转半径趋势"
          preserveAspectRatio="none"
        >
          <title>轨迹几何变化</title>
          <line x1="8" y1="61" x2="252" y2="61" className="metric-axis" />
          <line x1={currentX} y1="7" x2={currentX} y2="61" className="metric-current" />
          <path d={rmsdPath} className="metric-line metric-line--rmsd" />
          <path d={gyrationPath} className="metric-line metric-line--gyration" />
        </svg>
      ) : (
        <p className="molecule-workspace__single-frame-note">单帧结构以自身为 RMSD 参考。</p>
      )}
    </section>
  );
}
