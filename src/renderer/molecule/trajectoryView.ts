import { atomicNumber } from "./elements";
import { displayBonds, inferVisualBonds, MAX_VIEW_BONDS } from "./bonds";
import { fractionalCoordinates, minimumImageVector, wrapPoint } from "./cellMath";
import {
  atomInFrame,
  periodicShifts,
  visibleAtomIndices,
  type AtomLabel,
  type MoleculeDisplaySettings,
} from "./moleculeView";
import {
  distanceBetween,
  type MoleculeAtom,
  type MoleculeCell,
  type MoleculeDataset,
  type Vector3Tuple,
} from "./types";

export const ORIGIN: Vector3Tuple = [0, 0, 0];

export function atomCaption(atom: MoleculeAtom, kind: AtomLabel): string {
  switch (kind) {
    case "serial":
      return "#" + atom.serial;
    case "index":
      return String(atom.index);
    case "identity":
      return (atom.element === "X" ? "?" : atom.element) + "·" + atom.serial;
    case "symbol":
      return atom.element === "X" ? "?" : atom.element;
    case "number":
      return "Z=" + (atomicNumber(atom.element) ?? "?");
    case "type":
      return atom.atomType ? "T" + atom.atomType : "?";
    default:
      return "";
  }
}

export function atomInventory(dataset: MoleculeDataset, frameIndex: number) {
  const counts = new Map<string, number>();
  const elements = new Map<string, number>();
  dataset.atoms.forEach((_, index) => {
    const atom = atomInFrame(dataset, index, frameIndex);
    if (atom.atomType) counts.set(atom.atomType, (counts.get(atom.atomType) ?? 0) + 1);
    elements.set(atom.element, (elements.get(atom.element) ?? 0) + 1);
  });
  return { counts, elements };
}

/** Validate source IDs, not array offsets. Reject an entire invalid selection. */
export function checkedSerials(dataset: MoleculeDataset, values: readonly number[]): number[] {
  const serials = [...new Set(values)];
  if (serials.length > 8) throw Error("一次最多选择 8 个原子。");
  const known = new Set(dataset.atoms.map((atom) => atom.serial));
  for (const id of serials) if (!known.has(id)) throw Error("找不到原子 ID " + id + "。");
  return serials;
}

export function parseSerials(dataset: MoleculeDataset, input: string): number[] {
  const result: number[] = [];
  for (const part of input
    .trim()
    .split(/[\s,，、;；]+/)
    .filter(Boolean)) {
    const match = /^#?(\d+)(?:[-–~](\d+))?$/.exec(part);
    if (!match) throw Error("请填写原子 ID，多个编号用逗号分隔。");
    const start = Number(match[1]),
      end = Number(match[2] ?? match[1]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || end - start > 7)
      throw Error("请输入有效的连续编号，最多 8 个。");
    for (let id = start; id <= end; id++) result.push(id);
  }
  if (!result.length) throw Error("请先输入原子 ID。");
  return checkedSerials(dataset, result);
}

export function latticeTranslation(cell: MoleculeCell, [a, b, c]: Vector3Tuple): Vector3Tuple {
  return [
    cell.a[0] * a + cell.b[0] * b + cell.c[0] * c,
    cell.a[1] * a + cell.b[1] * b + cell.c[1] * c,
    cell.a[2] * a + cell.b[2] * b + cell.c[2] * c,
  ];
}

export function repeatCounts(display: MoleculeDisplaySettings, cell?: MoleculeCell): Vector3Tuple {
  if (!cell) return [1, 1, 1];
  const count = (axis: number) =>
    cell.periodic?.[axis] === false
      ? 1
      : (display.repetitions?.[axis] ??
        1 +
          Math.floor(display.imageCount) *
            (Number(display.imageDirections[axis * 2]) + Number(display.imageDirections[axis * 2 + 1])));
  return [count(0), count(1), count(2)];
}

export interface SceneFrame {
  indices: number[];
  points: Vector3Tuple[];
  shifts: Vector3Tuple[];
  offsets: Vector3Tuple[];
  edges: [number, number][];
  sourceBonds: number;
  warning?: string;
}

// Edges reference actual displayed instances. A bond crossing a periodic
// boundary is drawn only where its endpoint image is present in the view.
export function makeSceneFrame(
  dataset: MoleculeDataset,
  frameIndex: number,
  display: MoleculeDisplaySettings,
): SceneFrame {
  const frame = dataset.frames[frameIndex];
  const indices = visibleAtomIndices(dataset, frameIndex, display);
  const cell = frame.cell;
  const points = cell && display.wrap ? frame.positions.map((p) => wrapPoint(cell, p)) : frame.positions;
  const shifts = cell ? periodicShifts(display, indices.length, cell.periodic) : [ORIGIN];
  const offsets = shifts.map((s) => (cell ? latticeTranslation(cell, s) : ORIGIN));
  const view: SceneFrame = { indices, points, shifts, offsets, edges: [], sourceBonds: 0 };
  if (cell && display.repetitions && repeatCounts(display, cell).reduce((p, v) => p * v, 1) !== shifts.length)
    view.warning = "超过显示上限，当前仅显示原胞。请减少复制数或筛选原子。";
  if (!display.showBonds || !indices.length || !shifts.length || display.style === "space-filling") return view;
  const lookup = new Map(indices.map((index, i) => [index, i]));
  const tiles = new Map(shifts.map((s, i) => [s.join(","), i]));
  try {
    const inferCopies = display.style !== "backbone" && display.inferBonds && shifts.length > 1;
    const bonds =
      display.style === "backbone"
        ? indices.slice(1).flatMap((b, i) => {
            const a = indices[i];
            return dataset.atoms[a].chain === dataset.atoms[b].chain && distanceBetween(points[a], points[b]) < 6
              ? [{ a, b, source: "backbone" }]
              : [];
          })
        : displayBonds(dataset, frameIndex, display);
    for (const bond of bonds) {
      const a = lookup.get(bond.a),
        b = lookup.get(bond.b);
      if (a === undefined || b === undefined) continue;
      view.sourceBonds++;
      if (inferCopies && bond.source === "inferred") continue;
      const p = points[bond.a],
        q = points[bond.b];
      let delta = ORIGIN;
      if (cell && (display.wrap || bond.source === "inferred")) {
        const v = minimumImageVector(cell, p, q);
        const diff: Vector3Tuple = [
          v[0] + p[0] - q[0] + cell.origin[0],
          v[1] + p[1] - q[1] + cell.origin[1],
          v[2] + p[2] - q[2] + cell.origin[2],
        ];
        const change = fractionalCoordinates(cell, diff);
        if (change) delta = [Math.round(change[0]), Math.round(change[1]), Math.round(change[2])];
      }
      for (let i = 0; i < shifts.length; i++) {
        const s = shifts[i];
        const target = delta.some(Boolean)
          ? tiles.get([s[0] + delta[0], s[1] + delta[1], s[2] + delta[2]].join(","))
          : i;
        if (target === undefined) continue;
        if (view.edges.length >= MAX_VIEW_BONDS) throw new RangeError("绘制键太多，请降低复制数或减小截断距离。");
        view.edges.push([i * indices.length + a, target * indices.length + b]);
      }
    }
    if (inferCopies) {
      // The nearest-image pair in one cell can represent several distinct
      // neighbours in a supercell, including two images of the same site.
      // Bin the finite display positions, with no periodic wrap at its edges.
      const atoms = indices.map((i) => atomInFrame(dataset, i, frameIndex));
      const positions = offsets.flatMap((offset) =>
        indices.map(
          (i): Vector3Tuple => [points[i][0] + offset[0], points[i][1] + offset[1], points[i][2] + offset[2]],
        ),
      );
      const replicated = {
        ...dataset,
        atoms: offsets.flatMap(() => atoms),
        bonds: [],
        frames: [{ positions, label: frame.label }],
      };
      const existing = new Set(view.edges.map(([a, b]) => Math.min(a, b) * positions.length + Math.max(a, b)));
      for (const bond of inferVisualBonds(replicated, 0, display)) {
        if (existing.has(bond.a * positions.length + bond.b)) continue;
        if (view.edges.length >= MAX_VIEW_BONDS) throw new RangeError("绘制键太多，请降低复制数或减小截断距离。");
        view.edges.push([bond.a, bond.b]);
      }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    view.warning = error.message;
    view.edges = [];
    view.sourceBonds = 0;
  }
  return view;
}

export function trackPath(dataset: MoleculeDataset, index: number, wrap: boolean) {
  const points = dataset.frames.map((frame) =>
    wrap && frame.cell ? wrapPoint(frame.cell, frame.positions[index]) : frame.positions[index],
  );
  const segments: Vector3Tuple[] = [];
  const ends = [0];
  for (let i = 1; i < points.length; i++) {
    const cell = dataset.frames[i].cell,
      a = points[i - 1],
      b = points[i];
    // Do not draw a spurious line across the entire cell on a seam crossing.
    if (!cell || !wrap || distanceBetween(a, b) <= Math.hypot(...minimumImageVector(cell, a, b)) + 0.00001)
      segments.push(a, b);
    ends.push(segments.length);
  }
  return { segments, ends };
}

export function traceRange(ends: number[], frameIndex: number, frames: number) {
  const first = frames ? ends[Math.max(0, frameIndex + 1 - Math.floor(frames))] : 0;
  return { first, count: (frames ? ends[frameIndex] : ends[ends.length - 1]) - first };
}

/** Split a minimum-image measurement at crossed cell faces, including tilted cells.
 * Both physical ends then touch the selected atoms in the primary cell. */
export function measurementSegments(a: Vector3Tuple, b: Vector3Tuple, cell?: MoleculeCell): Vector3Tuple[] {
  if (!cell) return [a, b];
  const delta = minimumImageVector(cell, a, b);
  const finish: Vector3Tuple = [a[0] + delta[0], a[1] + delta[1], a[2] + delta[2]];
  const f = fractionalCoordinates(cell, a),
    g = fractionalCoordinates(cell, finish);
  if (!f || !g) return [a, b];
  const cuts = [0, 1];
  for (let i = 0; i < 3; i++) {
    if (cell.periodic?.[i] === false || Math.abs(g[i] - f[i]) < 1e-10) continue;
    if (!Number.isSafeInteger(Math.floor(f[i])) || !Number.isSafeInteger(Math.floor(g[i]))) return [a, b];
    for (let face = Math.ceil(Math.min(f[i], g[i])); face <= Math.max(f[i], g[i]); face++) {
      const t = (face - f[i]) / (g[i] - f[i]);
      if (t > 0 && t < 1) cuts.push(t);
    }
  }
  cuts.sort((x, y) => x - y);
  const out: Vector3Tuple[] = [];
  const at = (t: number): Vector3Tuple => [a[0] + delta[0] * t, a[1] + delta[1] * t, a[2] + delta[2] * t];
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] < 1e-9) continue;
    const mid = at((cuts[i] + cuts[i - 1]) / 2),
      wrapped = wrapPoint(cell, mid);
    for (const t of [cuts[i - 1], cuts[i]]) {
      const point = at(t);
      out.push([point[0] + wrapped[0] - mid[0], point[1] + wrapped[1] - mid[1], point[2] + wrapped[2] - mid[2]]);
    }
  }
  return out;
}
