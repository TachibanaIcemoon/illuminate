import { covalentRadius } from "./elements";
import { minimumImageDistance, wrapPoint } from "./cellMath";
import { atomInFrame, type PairCutoff } from "./moleculeView";
import type { MoleculeAtom, MoleculeBond, MoleculeDataset, Vector3Tuple } from "./types";

const MAX_BOND_DISTANCE = 3.2;
const MIN_BOND_DISTANCE = 0.4;
const BOND_TOLERANCE = 1.25;

function binKey(position: Vector3Tuple): string {
  return `${Math.floor(position[0] / MAX_BOND_DISTANCE)},${Math.floor(
    position[1] / MAX_BOND_DISTANCE,
  )},${Math.floor(position[2] / MAX_BOND_DISTANCE)}`;
}

function cutoff(first: MoleculeAtom, second: MoleculeAtom): number | null {
  if (["H", "D"].includes(first.element) && ["H", "D"].includes(second.element)) {
    return null;
  }
  return Math.min(
    MAX_BOND_DISTANCE,
    BOND_TOLERANCE * (covalentRadius(first.element) + covalentRadius(second.element)),
  );
}

/** Spatially-binned distance inference. The result is deterministic and sorted. */
export function inferBonds(atoms: MoleculeAtom[], positions: Vector3Tuple[]): MoleculeBond[] {
  if (!atoms.length || atoms.length !== positions.length) return [];

  const bins = new Map<string, number[]>();
  positions.forEach((point, index) => {
    const key = binKey(point);
    const values = bins.get(key);
    if (values) values.push(index);
    else bins.set(key, [index]);
  });

  const result: MoleculeBond[] = [];
  positions.forEach((point, atomIndex) => {
    const cellX = Math.floor(point[0] / MAX_BOND_DISTANCE);
    const cellY = Math.floor(point[1] / MAX_BOND_DISTANCE);
    const cellZ = Math.floor(point[2] / MAX_BOND_DISTANCE);

    for (let x = -1; x <= 1; x += 1) {
      for (let y = -1; y <= 1; y += 1) {
        for (let z = -1; z <= 1; z += 1) {
          const nearby = bins.get(`${cellX + x},${cellY + y},${cellZ + z}`) ?? [];
          for (const otherIndex of nearby) {
            if (otherIndex <= atomIndex) continue;
            const limit = cutoff(atoms[atomIndex], atoms[otherIndex]);
            if (limit === null) continue;
            const other = positions[otherIndex];
            const dx = point[0] - other[0];
            const dy = point[1] - other[1];
            const dz = point[2] - other[2];
            const distanceSquared = dx * dx + dy * dy + dz * dz;
            if (distanceSquared > MIN_BOND_DISTANCE * MIN_BOND_DISTANCE && distanceSquared <= limit * limit) {
              result.push({ a: atomIndex, b: otherIndex, source: "inferred" });
            }
          }
        }
      }
    }
  });

  return result.sort((left, right) => left.a - right.a || left.b - right.b);
}

/** Keeps file connectivity and fills missing visual bonds for the current frame. */
export interface BondDisplayOptions {
  inferBonds: boolean;
  bondScale: number;
  fallbackCutoff: number;
  fixedCutoff?: number | null;
  pairCutoffs?: readonly PairCutoff[];
  showBonds?: boolean;
  useTopology?: boolean;
}

export const MAX_VIEW_BONDS = 200_000;
export const pairKey = (a: string, b: string) => JSON.stringify(a < b ? [a, b] : [b, a]);
export const pairSpecies = (atom: MoleculeAtom) =>
  atom.atomType ? "type:" + atom.atomType : "element:" + atom.element;

// Element rules can cover several force-field types. A type-specific override
// saved by an earlier version must still apply to just that original type.
const elementKey = (atom: MoleculeAtom) =>
  atom.element === "X" ? pairSpecies(atom) : "element:" + atom.element;

export function speciesLabel(key: string) {
  if (key.startsWith("type:")) return "类型 " + key.slice(5);
  if (key === "element:X") return "未知元素";
  return key.replace(/^element:/, "");
}

export function cutoffChoices(dataset: MoleculeDataset, frameIndex: number, rules: readonly PairCutoff[]) {
  const groups = new Map<string, Set<string>>();
  const types = new Map<string, Set<string>>();
  for (let i = 0; i < dataset.atoms.length; i++) {
    const atom = atomInFrame(dataset, i, frameIndex);
    const type = pairSpecies(atom), group = elementKey(atom);
    if (!groups.has(group)) groups.set(group, new Set());
    if (!types.has(type)) types.set(type, new Set());
    groups.get(group)!.add(type);
    types.get(type)!.add(group);
  }
  const used = new Set(rules.flatMap(r => [r.first, r.second]));
  const names = new Map<string, string>();
  const aliases = new Map<string, string>();
  const sorted = [...types.keys()].sort((a,b) => a.localeCompare(b, undefined, {numeric:true}));
  for (const type of sorted) {
    const elements = types.get(type)!;
    for (const group of elements) {
      // A 1:1 mapping keeps the type key so relabelling never orphans a rule.
      const unique = groups.get(group)!.size === 1 && elements.size === 1;
      const key = unique && !used.has(group) ? type : group;
      names.set(key, speciesLabel(group));
      aliases.set(group, key);
      if (key !== type && used.has(type)) {
        const label = elements.size === 1 ? speciesLabel(group) + " · " : "";
        names.set(type, label + speciesLabel(type));
      }
    }
    aliases.set(type, type);
  }
  return { names, aliases };
}

const visualRadii: Record<string, number> = {
  H: 1,
  D: 1,
  B: 2,
  Al: 2,
  C: 1.667,
  N: 1.542,
  O: 1.52,
  F: 1.458,
  Si: 2.083,
  P: 1.792,
  S: 1.792,
  Cl: 2.25,
  Br: 1.833,
  I: 1.958,
  Mg: 1.333,
  Ca: 1.333,
  Na: 1.333,
  K: 1.75,
  Cu: 1.375,
  Zn: 1.375,
  Ni: 1.625,
  Au: 1.625,
  Pd: 1.63,
  Ag: 1.708,
  Pt: 1.708,
};
const massHints: Array<[string, number]> = [
  ["H", 1.008],
  ["C", 12.011],
  ["N", 14.007],
  ["O", 15.999],
  ["F", 18.998],
  ["Na", 22.99],
  ["Mg", 24.305],
  ["Al", 26.982],
  ["Si", 28.085],
  ["P", 30.974],
  ["S", 32.06],
  ["Cl", 35.45],
  ["K", 39.098],
  ["Ca", 40.078],
  ["Fe", 55.845],
  ["Ni", 58.693],
  ["Cu", 63.546],
  ["Zn", 65.38],
  ["Br", 79.904],
  ["Pd", 106.42],
  ["Ag", 107.868],
  ["I", 126.904],
  ["Pt", 195.084],
  ["Au", 196.967],
];
function bondElement(atom: MoleculeAtom, dataset: MoleculeDataset): string {
  if (atom.element !== "X") return atom.element;
  const mass = dataset.typeMasses?.[atom.atomType ?? ""];
  if (!mass) return "X";
  return (
    massHints
      .filter(([, reference]) => Math.abs(mass - reference) <= Math.max(0.35, reference * 0.02))
      .sort((a, b) => Math.abs(a[1] - mass) - Math.abs(b[1] - mass))[0]?.[0] ?? "X"
  );
}

export function inferVisualBonds(
  dataset: MoleculeDataset,
  frameIndex: number,
  options: BondDisplayOptions,
): MoleculeBond[] {
  const frame = dataset.frames[frameIndex];
  const atoms = dataset.atoms.map((_, index) => atomInFrame(dataset, index, frameIndex));
  const elements = atoms.map((atom) => bondElement(atom, dataset));
  const rules = new Map(options.pairCutoffs?.map((pair) => [pairKey(pair.first, pair.second), pair.distance]));
  const species = rules.size ? atoms.map(pairSpecies) : [];
  const groups = rules.size ? atoms.map(elementKey) : [];
  const ruleFor = (i: number, j: number) => {
    const a = species[i], b = species[j], x = groups[i], y = groups[j];
    return rules.get(pairKey(a, b))
      ?? (b === y ? undefined : rules.get(pairKey(a, y)))
      ?? (a === x ? undefined : rules.get(pairKey(x, b)))
      ?? (a === x || b === y ? undefined : rules.get(pairKey(x, y)));
  };
  const points = frame.cell ? frame.positions.map((point) => wrapPoint(frame.cell!, point)) : frame.positions;
  const size = Math.max(
    options.fixedCutoff ?? Math.max(3.2 * options.bondScale, options.fallbackCutoff),
    ...rules.values(),
  );
  const bins = new Map<string, number[]>();
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  const key = (point: readonly number[]) => point.map((value) => Math.floor(value / size)).join(",");
  points.forEach((point, index) => {
    point.forEach((value, axis) => {
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    });
    const bin = key(point),
      entries = bins.get(bin);
    if (entries) entries.push(index);
    else bins.set(bin, [index]);
  });
  const translations: number[][] = [[0, 0, 0]];
  if (frame.cell) {
    const cell = frame.cell;
    const flags = cell.periodic ?? [true, true, true];
    translations.length = 0;
    for (const x of flags[0] ? [-1, 0, 1] : [0])
      for (const y of flags[1] ? [-1, 0, 1] : [0])
        for (const z of flags[2] ? [-1, 0, 1] : [0])
          translations.push([0, 1, 2].map((axis) => x * cell.a[axis] + y * cell.b[axis] + z * cell.c[axis]));
  }
  const result: MoleculeBond[] = [];
  let checks = 0;
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const seen = new Set<number>();
    for (const shift of translations) {
      const probe = point.map((value, axis) => value + shift[axis]);
      if (probe.some((value, axis) => value < min[axis] - size || value > max[axis] + size)) continue;
      const bin = probe.map((value) => Math.floor(value / size));
      for (let x = -1; x <= 1; x += 1)
        for (let y = -1; y <= 1; y += 1)
          for (let z = -1; z <= 1; z += 1) {
            for (const other of bins.get(`${bin[0] + x},${bin[1] + y},${bin[2] + z}`) ?? []) {
              if (++checks > 12_000_000 || result.length >= MAX_VIEW_BONDS)
                throw new RangeError("候选键过多，请减小成键截断距离。");
              if (other <= index || seen.has(other)) continue;
              seen.add(other);
              const first = elements[index],
                second = elements[other];
              const chosen =
                (rules.size ? ruleFor(index, other) : undefined) ??
                options.fixedCutoff;
              if (chosen === 0 || (chosen == null && ["H", "D"].includes(first) && ["H", "D"].includes(second)))
                continue;
              const cutoff =
                chosen ??
                (first === "X" || second === "X"
                  ? options.fallbackCutoff
                  : 0.6 * ((visualRadii[first] ?? 2.25) + (visualRadii[second] ?? 2.25)) * options.bondScale);
              const distance = frame.cell
                ? minimumImageDistance(frame.cell, point, points[other])
                : Math.hypot(...point.map((value, axis) => value - points[other][axis]));
              if (distance > (chosen == null ? 0.1 : 1e-8) && distance <= cutoff)
                result.push({ a: index, b: other, source: "inferred" });
            }
          }
    }
  }
  return result;
}

export function displayBonds(
  dataset: MoleculeDataset,
  frameIndex: number,
  options?: BondDisplayOptions,
): MoleculeBond[] {
  if (options?.showBonds === false) return [];
  const frame = dataset.frames[frameIndex];
  if (!frame) return dataset.bonds;
  const combined = new Map<string, MoleculeBond>();
  for (const bond of dataset.bonds)
    if (!options || (options.useTopology !== false && bond.source === "explicit"))
      combined.set(`${bond.a}:${bond.b}`, bond);
  for (const bond of options
    ? options.inferBonds
      ? inferVisualBonds(dataset, frameIndex, options)
      : []
    : inferBonds(dataset.atoms, frame.positions)) {
    const key = `${bond.a}:${bond.b}`;
    if (!combined.has(key)) combined.set(key, bond);
  }
  return [...combined.values()].sort((left, right) => left.a - right.a || left.b - right.b);
}
