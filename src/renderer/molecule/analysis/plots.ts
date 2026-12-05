import type { TrajectoryMetric } from "../analysis";
import type { CVSeries } from "../collectiveVariables";
import type { MoleculePlot } from "../plotExports";
import { lengthUnitLabel, type MoleculeDataset } from "../types";

function frameX(dataset: MoleculeDataset, frameIndex: number, useTimestep: boolean): number {
  return useTimestep ? dataset.frames[frameIndex]?.timestep ?? frameIndex + 1 : frameIndex + 1;
}

export function metricsPlot(dataset: MoleculeDataset, metrics: readonly TrajectoryMetric[]): MoleculePlot {
  const hasTimesteps = metrics.length > 0 && metrics.every((metric) => dataset.frames[metric.frameIndex]?.timestep !== undefined);
  return {
    title: "轨迹几何统计",
    xLabel: hasTimesteps ? "timestep" : "帧",
    yLabel: lengthUnitLabel(dataset),
    kind: "line",
    series: [
      {
        name: "对齐 RMSD",
        points: metrics.map((metric) => ({
          x: frameX(dataset, metric.frameIndex, hasTimesteps),
          y: metric.rmsd,
        })),
      },
      {
        name: "回转半径",
        points: metrics.map((metric) => ({
          x: frameX(dataset, metric.frameIndex, hasTimesteps),
          y: metric.radiusOfGyration,
        })),
      },
    ],
  };
}

export function cvPlot(series: CVSeries, useTimestep: boolean): MoleculePlot {
  const canUseTimestep = useTimestep && series.points.every((point) => point.timestep !== undefined);
  return {
    title: series.name,
    xLabel: canUseTimestep ? "timestep" : "帧",
    yLabel: series.unit,
    kind: "line",
    series: [{
      name: series.name,
      points: series.points.map((point) => ({
        x: canUseTimestep ? point.timestep! : point.frameIndex + 1,
        y: point.value,
      })),
    }],
  };
}
