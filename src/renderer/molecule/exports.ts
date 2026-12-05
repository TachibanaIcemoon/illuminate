import type { TrajectoryMetric } from "./analysis";
import { lengthUnitLabel, MoleculeParseError, type MoleculeDataset } from "./types";

function coordinate(value: number): string {
  // Six decimals preserves sub-microångström display precision without noisy output.
  return value.toFixed(6);
}

/** Exports selected frames in canonical ångström XYZ form. */
export function moleculeToXyz(
  dataset: MoleculeDataset,
  frameIndices: readonly number[] = dataset.frames.map((_, index) => index),
  atomIndices: readonly number[] = dataset.atoms.map((_, index) => index),
): string {
  if (!frameIndices.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "至少选择一帧后才能导出 XYZ。" );
  }
  const blocks = frameIndices.map((frameIndex) => {
    const frame = dataset.frames[frameIndex];
    if (!frame) {
      throw new MoleculeParseError("INCONSISTENT_FRAMES", `轨迹中不存在第 ${frameIndex + 1} 帧。`);
    }
    const lines = atomIndices.map((atomIndex) => {
      const atom = dataset.atoms[atomIndex];
      if (!atom) throw new MoleculeParseError("INVALID_ATOM", "导出所选原子不存在。");
      const point = frame.positions[atomIndex];
      return `${frame.elements?.[atomIndex] ?? atom.element} ${coordinate(point[0])} ${coordinate(point[1])} ${coordinate(point[2])}`;
    });
    return [
      String(atomIndices.length),
      `${dataset.title} | frame=${frameIndex + 1} | units=${dataset.unit}`,
      ...lines,
    ].join("\n");
  });
  return `${blocks.join("\n")}\n`;
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function trajectoryMetricsToCsv(metrics: readonly TrajectoryMetric[], dataset?: MoleculeDataset): string {
  const label = dataset ? lengthUnitLabel(dataset) : "angstrom";
  const unit = label === "Å" ? "angstrom" : label;
  const header = `frame,label,rmsd_${unit},radius_of_gyration_${unit}${dataset ? ",timestep" : ""}`;
  const rows = metrics.map((metric) =>
    [
      String(metric.frameIndex + 1),
      csvCell(metric.label),
      metric.rmsd.toFixed(8),
      metric.radiusOfGyration.toFixed(8),
      ...(dataset ? [String(dataset.frames[metric.frameIndex]?.timestep ?? "")] : []),
    ].join(","),
  );
  return `${[header, ...rows].join("\r\n")}\r\n`;
}
