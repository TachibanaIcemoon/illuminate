import { minimumImageVector } from "./cellMath";
import { parseCoordinationGroup, rationalSwitching } from "./coordinationGroups";
import {
  lengthUnitLabel,
  type MoleculeDataset,
  type MoleculeFrame,
  type Vector3Tuple,
} from "./types";

export type CVKind = "distance" | "angle" | "dihedral" | "coordination";

interface CVDefinitionBase {
  id: string;
  name: string;
  kind: CVKind;
  /** Stable source serial, not an array index. */
  atom1: number;
  /** Retained on geometry definitions when a controlled editor uses one common shape. */
  cutoff?: number;
  element?: string;
}

export interface DistanceCVDefinition extends CVDefinitionBase {
  kind: "distance";
  atom2: number;
  atom3?: number;
  atom4?: number;
}

export interface AngleCVDefinition extends CVDefinitionBase {
  kind: "angle";
  atom2: number;
  atom3: number;
  atom4?: number;
}

export interface DihedralCVDefinition extends CVDefinitionBase {
  kind: "dihedral";
  atom2: number;
  atom3: number;
  atom4: number;
}

export interface CoordinationCVDefinition extends CVDefinitionBase {
  kind: "coordination";
  cutoff: number;
  /** Optional element symbol filter; force-field atom types are not elements. */
  element?: string;
  atom2?: number;
  atom3?: number;
  atom4?: number;
  /** Present for the new grouped RATIONAL definition; absent retains legacy fixed-cutoff counts. */
  groupA?: string;
  groupB?: string;
  nn?: number;
  mm?: number;
  d0?: number;
}

export type CVDefinition =
  | DistanceCVDefinition
  | AngleCVDefinition
  | DihedralCVDefinition
  | CoordinationCVDefinition;

export interface CVPoint {
  /** Zero-based trajectory frame index. */
  frameIndex: number;
  timestep?: number;
  value: number;
}

export interface CVSeries {
  id: string;
  name: string;
  unit: string;
  points: CVPoint[];
}

export class CVComputationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CVComputationError";
  }
}

interface ResolvedDistance {
  kind: "distance";
  definition: DistanceCVDefinition;
  indices: readonly [number, number];
}

interface ResolvedAngle {
  kind: "angle";
  definition: AngleCVDefinition;
  indices: readonly [number, number, number];
}

interface ResolvedDihedral {
  kind: "dihedral";
  definition: DihedralCVDefinition;
  indices: readonly [number, number, number, number];
}

interface ResolvedCoordination {
  kind: "coordination";
  definition: CoordinationCVDefinition;
  indices: readonly [number];
  wantedElement: string;
  groupA?: number[];
  groupB?: number[];
}

type ResolvedCV =
  | ResolvedDistance
  | ResolvedAngle
  | ResolvedDihedral
  | ResolvedCoordination;

const MAX_COORDINATION_COMPARISONS = 50_000_000;
const GEOMETRY_EPSILON = 1e-12;

function subtract(left: Vector3Tuple, right: Vector3Tuple): Vector3Tuple {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}

function scale(vector: Vector3Tuple, factor: number): Vector3Tuple {
  return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

function dot(left: Vector3Tuple, right: Vector3Tuple): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function cross(left: Vector3Tuple, right: Vector3Tuple): Vector3Tuple {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function vectorLength(vector: Vector3Tuple): number {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

function normalized(vector: Vector3Tuple, magnitude: number): Vector3Tuple {
  return scale(vector, 1 / magnitude);
}

function finitePoint(point: Vector3Tuple): boolean {
  return point.every(Number.isFinite);
}

function checkCancellation(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  signal.throwIfAborted();
}

function assertDefinitionIdentity(definition: CVDefinition, ids: Set<string>): void {
  if (!definition.id.trim()) throw new CVComputationError("集体变量 ID 不能为空。");
  if (ids.has(definition.id)) {
    throw new CVComputationError(`集体变量 ID “${definition.id}”重复。`);
  }
  ids.add(definition.id);
  if (!definition.name.trim()) throw new CVComputationError("集体变量名称不能为空。");
}

function serialLookup(dataset: MoleculeDataset): Map<number, number> {
  const lookup = new Map<number, number>();
  dataset.atoms.forEach((atom, index) => {
    if (!Number.isSafeInteger(atom.serial)) {
      throw new CVComputationError(`第 ${index + 1} 个原子的 serial 无效。`);
    }
    if (lookup.has(atom.serial)) {
      throw new CVComputationError(`原子 serial ${atom.serial} 重复，无法稳定定位。`);
    }
    lookup.set(atom.serial, index);
  });
  return lookup;
}

function resolveSerial(lookup: ReadonlyMap<number, number>, serial: number): number {
  if (!Number.isSafeInteger(serial)) {
    throw new CVComputationError(`原子 serial ${String(serial)} 无效。`);
  }
  const index = lookup.get(serial);
  if (index === undefined) throw new CVComputationError(`找不到原子 serial ${serial}。`);
  return index;
}

function assertDistinct(serials: readonly number[], label: string): void {
  if (new Set(serials).size !== serials.length) {
    const count = ["", "一个", "两个", "三个", "四个"][serials.length] ?? `${serials.length}个`;
    throw new CVComputationError(`${label}需要${count}不同的原子。`);
  }
}

function resolveDefinitions(
  dataset: MoleculeDataset,
  definitions: readonly CVDefinition[],
): ResolvedCV[] {
  const lookup = serialLookup(dataset);
  const ids = new Set<string>();
  return definitions.map((definition) => {
    assertDefinitionIdentity(definition, ids);
    switch (definition.kind) {
      case "distance": {
        assertDistinct([definition.atom1, definition.atom2], "距离");
        return {
          kind: "distance",
          definition,
          indices: [
            resolveSerial(lookup, definition.atom1),
            resolveSerial(lookup, definition.atom2),
          ],
        };
      }
      case "angle": {
        assertDistinct([definition.atom1, definition.atom2, definition.atom3], "角度");
        return {
          kind: "angle",
          definition,
          indices: [
            resolveSerial(lookup, definition.atom1),
            resolveSerial(lookup, definition.atom2),
            resolveSerial(lookup, definition.atom3),
          ],
        };
      }
      case "dihedral": {
        assertDistinct(
          [definition.atom1, definition.atom2, definition.atom3, definition.atom4],
          "二面角",
        );
        return {
          kind: "dihedral",
          definition,
          indices: [
            resolveSerial(lookup, definition.atom1),
            resolveSerial(lookup, definition.atom2),
            resolveSerial(lookup, definition.atom3),
            resolveSerial(lookup, definition.atom4),
          ],
        };
      }
      case "coordination": {
        if (!Number.isFinite(definition.cutoff) || definition.cutoff <= 0) {
          throw new CVComputationError("配位数截断距离必须大于 0。");
        }
        if (definition.groupA !== undefined) {
          const available = [...lookup.keys()];
          const groupA = parseCoordinationGroup(definition.groupA, available).map((serial) => resolveSerial(lookup, serial));
          if (!groupA.length) throw new CVComputationError("COORDINATION 需要填写 GROUPA。" );
          const groupB = definition.groupB?.trim() ? parseCoordinationGroup(definition.groupB, available).map((serial) => resolveSerial(lookup, serial)) : undefined;
          rationalSwitching(0, definition.cutoff, definition.d0, definition.nn, definition.mm);
          return { kind: "coordination", definition, indices: [0], wantedElement: "", groupA, groupB };
        }
        return {
          kind: "coordination",
          definition,
          indices: [resolveSerial(lookup, definition.atom1)],
          wantedElement: definition.element?.trim().toUpperCase() ?? "",
        };
      }
    }
  });
}

function validateFrame(
  dataset: MoleculeDataset,
  frame: MoleculeFrame,
  frameIndex: number,
): void {
  if (frame.positions.length !== dataset.atoms.length) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的坐标数量与原子数量不一致。`);
  }
  if (frame.elements && frame.elements.length !== dataset.atoms.length) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的元素列表与原子数量不一致。`);
  }
  if (frame.timestep !== undefined && !Number.isFinite(frame.timestep)) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的时间步无效。`);
  }
  if (!frame.positions.every(finitePoint)) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧包含无效坐标。`);
  }
}

function frameVector(
  frame: MoleculeFrame,
  fromIndex: number,
  toIndex: number,
): Vector3Tuple {
  const from = frame.positions[fromIndex];
  const to = frame.positions[toIndex];
  return frame.cell ? minimumImageVector(frame.cell, from, to) : subtract(to, from);
}

function distanceValue(frame: MoleculeFrame, first: number, second: number): number {
  return vectorLength(frameVector(frame, first, second));
}

function angleValue(
  frame: MoleculeFrame,
  first: number,
  center: number,
  third: number,
  frameIndex: number,
): number {
  const left = frameVector(frame, center, first);
  const right = frameVector(frame, center, third);
  const leftLength = vectorLength(left);
  const rightLength = vectorLength(right);
  if (leftLength === 0 || rightLength === 0) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的角度几何退化。`);
  }
  const cosine = dot(left, right) / (leftLength * rightLength);
  if (!Number.isFinite(cosine)) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的角度无法计算。`);
  }
  return Math.acos(Math.min(1, Math.max(-1, cosine))) * 180 / Math.PI;
}

function dihedralValue(
  frame: MoleculeFrame,
  first: number,
  second: number,
  third: number,
  fourth: number,
  frameIndex: number,
): number {
  const firstBond = frameVector(frame, second, first);
  const axis = frameVector(frame, second, third);
  const lastBond = frameVector(frame, third, fourth);
  const firstLength = vectorLength(firstBond);
  const axisLength = vectorLength(axis);
  const lastLength = vectorLength(lastBond);
  if (firstLength === 0 || axisLength === 0 || lastLength === 0) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的二面角几何退化。`);
  }

  const axisUnit = normalized(axis, axisLength);
  const firstNormalComponent = subtract(
    firstBond,
    scale(axisUnit, dot(firstBond, axisUnit)),
  );
  const lastNormalComponent = subtract(
    lastBond,
    scale(axisUnit, dot(lastBond, axisUnit)),
  );
  const firstNormalLength = vectorLength(firstNormalComponent);
  const lastNormalLength = vectorLength(lastNormalComponent);
  if (
    firstNormalLength <= firstLength * GEOMETRY_EPSILON ||
    lastNormalLength <= lastLength * GEOMETRY_EPSILON
  ) {
    throw new CVComputationError(`第 ${frameIndex + 1} 帧的二面角几何共线，无法定义。`);
  }

  const firstUnit = normalized(firstNormalComponent, firstNormalLength);
  const lastUnit = normalized(lastNormalComponent, lastNormalLength);
  const x = Math.min(1, Math.max(-1, dot(firstUnit, lastUnit)));
  const y = dot(cross(axisUnit, firstUnit), lastUnit);
  const degrees = Math.atan2(y, x) * 180 / Math.PI;
  return Object.is(degrees, -0) ? 0 : degrees;
}

function normalizedElement(value: string, frameIndex: number, atomIndex: number): string {
  const normalizedValue = value.trim().toUpperCase();
  if (!normalizedValue) {
    throw new CVComputationError(
      `第 ${frameIndex + 1} 帧的第 ${atomIndex + 1} 个元素标识为空。`,
    );
  }
  return normalizedValue;
}

function coordinationValue(
  dataset: MoleculeDataset,
  frame: MoleculeFrame,
  center: number,
  cutoff: number,
  wantedElement: string,
  frameIndex: number,
  signal: AbortSignal | undefined,
): number {
  let count = 0;
  for (let atomIndex = 0; atomIndex < dataset.atoms.length; atomIndex += 1) {
    if ((atomIndex & 4_095) === 0) checkCancellation(signal);
    if (atomIndex === center) continue;
    if (wantedElement) {
      const element = frame.elements?.[atomIndex] ?? dataset.atoms[atomIndex].element;
      if (normalizedElement(element, frameIndex, atomIndex) !== wantedElement) continue;
    }
    if (distanceValue(frame, center, atomIndex) <= cutoff) count += 1;
  }
  return count;
}

function seriesUnit(dataset: MoleculeDataset, definition: CVDefinition): string {
  if (definition.kind === "distance") return lengthUnitLabel(dataset);
  if (definition.kind === "coordination") return "个";
  return "°";
}

/**
 * Compute deterministic per-frame collective-variable series. Atom references
 * are resolved by stable source serials before any trajectory work begins.
 */
export function computeCVSeries(
  dataset: MoleculeDataset,
  definitions: readonly CVDefinition[],
  signal?: AbortSignal,
): CVSeries[] {
  if (dataset.frames.length === 0) {
    throw new CVComputationError("没有可分析的轨迹帧。");
  }
  if (definitions.length === 0) return [];
  checkCancellation(signal);

  const resolved = resolveDefinitions(dataset, definitions);
  const coordinationCount = resolved.filter(
    (item) => item.kind === "coordination",
  ).length;
  const groupComparisons = resolved.reduce((sum, item) => item.kind === "coordination" && item.groupA
    ? sum + item.groupA.length * (item.groupB?.length ?? Math.max(0, item.groupA.length - 1) / 2) : sum, 0);
  if (
    coordinationCount > 0 &&
    (dataset.atoms.length * dataset.frames.length * coordinationCount > MAX_COORDINATION_COMPARISONS ||
      groupComparisons * dataset.frames.length > MAX_COORDINATION_COMPARISONS)
  ) {
    throw new CVComputationError("配位数逐帧计算量过大，请缩短轨迹或减少集体变量。");
  }

  const result = resolved.map<CVSeries>((item) => ({
    id: item.definition.id,
    name: item.definition.name,
    unit: seriesUnit(dataset, item.definition),
    points: [],
  }));

  dataset.frames.forEach((frame, frameIndex) => {
    checkCancellation(signal);
    validateFrame(dataset, frame, frameIndex);
    resolved.forEach((item, seriesIndex) => {
      let value: number;
      switch (item.kind) {
        case "distance":
          value = distanceValue(frame, item.indices[0], item.indices[1]);
          break;
        case "angle":
          value = angleValue(
            frame,
            item.indices[0],
            item.indices[1],
            item.indices[2],
            frameIndex,
          );
          break;
        case "dihedral":
          value = dihedralValue(
            frame,
            item.indices[0],
            item.indices[1],
            item.indices[2],
            item.indices[3],
            frameIndex,
          );
          break;
        case "coordination":
          if (item.groupA) {
            value = 0;
            for (const [offset, first] of item.groupA.entries()) {
              checkCancellation(signal);
              for (const second of item.groupB ?? item.groupA.slice(offset + 1)) {
                if (first !== second) value += rationalSwitching(distanceValue(frame, first, second), item.definition.cutoff, item.definition.d0, item.definition.nn, item.definition.mm);
              }
            }
            break;
          }
          value = coordinationValue(
            dataset,
            frame,
            item.indices[0],
            item.definition.cutoff,
            item.wantedElement,
            frameIndex,
            signal,
          );
          break;
      }
      if (!Number.isFinite(value)) {
        throw new CVComputationError(`第 ${frameIndex + 1} 帧的“${item.definition.name}”结果无效。`);
      }
      result[seriesIndex].points.push({
        frameIndex,
        ...(frame.timestep === undefined ? {} : { timestep: frame.timestep }),
        value,
      });
    });
  });

  return result;
}

