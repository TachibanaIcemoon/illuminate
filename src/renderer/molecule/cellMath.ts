import type { MoleculeCell, Vector3Tuple } from "./types";

const FRACTIONAL_TOLERANCE = 1e-12;
const DEFAULT_PERIODIC: readonly [boolean, boolean, boolean] = [true, true, true];

function add(left: Vector3Tuple, right: Vector3Tuple): Vector3Tuple {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function subtract(left: Vector3Tuple, right: Vector3Tuple): Vector3Tuple {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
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

function length(vector: Vector3Tuple): number {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

function finiteVector(vector: Vector3Tuple): boolean {
  return vector.every(Number.isFinite);
}

interface CellTransform {
  determinant: number;
  reciprocalA: Vector3Tuple;
  reciprocalB: Vector3Tuple;
  reciprocalC: Vector3Tuple;
}

function cellTransform(cell: MoleculeCell): CellTransform | null {
  if (![cell.origin, cell.a, cell.b, cell.c].every(finiteVector)) return null;

  const bCrossC = cross(cell.b, cell.c);
  const cCrossA = cross(cell.c, cell.a);
  const aCrossB = cross(cell.a, cell.b);
  const determinant = dot(cell.a, bCrossC);
  const volumeScale = length(cell.a) * length(cell.b) * length(cell.c);
  if (
    !Number.isFinite(determinant) ||
    !Number.isFinite(volumeScale) ||
    volumeScale === 0 ||
    Math.abs(determinant) <= volumeScale * FRACTIONAL_TOLERANCE
  ) {
    return null;
  }

  return {
    determinant,
    reciprocalA: bCrossC,
    reciprocalB: cCrossA,
    reciprocalC: aCrossB,
  };
}

function fractionalVector(cell: MoleculeCell, vector: Vector3Tuple): Vector3Tuple | null {
  const transform = cellTransform(cell);
  if (!transform || !finiteVector(vector)) return null;
  return [
    dot(vector, transform.reciprocalA) / transform.determinant,
    dot(vector, transform.reciprocalB) / transform.determinant,
    dot(vector, transform.reciprocalC) / transform.determinant,
  ];
}

function cartesianVector(cell: MoleculeCell, fractional: Vector3Tuple): Vector3Tuple {
  return [
    cell.a[0] * fractional[0] + cell.b[0] * fractional[1] + cell.c[0] * fractional[2],
    cell.a[1] * fractional[0] + cell.b[1] * fractional[1] + cell.c[1] * fractional[2],
    cell.a[2] * fractional[0] + cell.b[2] * fractional[1] + cell.c[2] * fractional[2],
  ];
}

function nearestIntegerAwayFromZero(value: number): number {
  return value < 0 ? Math.ceil(value - 0.5) : Math.floor(value + 0.5);
}

/** The eight vertices of a parallelepiped cell, including its origin. */
export function cellCorners(cell: MoleculeCell): Vector3Tuple[] {
  const originA = add(cell.origin, cell.a);
  const originB = add(cell.origin, cell.b);
  const originC = add(cell.origin, cell.c);
  return [
    [...cell.origin],
    originA,
    originB,
    add(originA, cell.b),
    originC,
    add(originA, cell.c),
    add(originB, cell.c),
    add(add(originA, cell.b), cell.c),
  ];
}

/** Fractional coordinates relative to the cell origin, or null for a singular cell. */
export function fractionalCoordinates(cell: MoleculeCell, point: Vector3Tuple): Vector3Tuple | null {
  return fractionalVector(cell, subtract(point, cell.origin));
}

/**
 * Wrap a point into the cell along periodic axes. Non-periodic fractional
 * coordinates are preserved, which also works for skewed cells.
 */
export function wrapPoint(cell: MoleculeCell, point: Vector3Tuple): Vector3Tuple {
  const fractional = fractionalCoordinates(cell, point);
  if (!fractional) return [...point];
  const periodic = cell.periodic ?? DEFAULT_PERIODIC;
  const wrapped: Vector3Tuple = [
    periodic[0] ? fractional[0] - Math.floor(fractional[0]) : fractional[0],
    periodic[1] ? fractional[1] - Math.floor(fractional[1]) : fractional[1],
    periodic[2] ? fractional[2] - Math.floor(fractional[2]) : fractional[2],
  ];
  return add(cell.origin, cartesianVector(cell, wrapped));
}

/** Shortest lattice-image vector from `from` to `to` on enabled periodic axes. */
export function minimumImageVector(cell: MoleculeCell, from: Vector3Tuple, to: Vector3Tuple): Vector3Tuple {
  const direct = subtract(to, from);
  const fractional = fractionalVector(cell, direct);
  if (!fractional) return direct;
  const periodic = cell.periodic ?? DEFAULT_PERIODIC;
  const image: Vector3Tuple = [
    periodic[0] ? fractional[0] - nearestIntegerAwayFromZero(fractional[0]) : fractional[0],
    periodic[1] ? fractional[1] - nearestIntegerAwayFromZero(fractional[1]) : fractional[1],
    periodic[2] ? fractional[2] - nearestIntegerAwayFromZero(fractional[2]) : fractional[2],
  ];
  const base = cartesianVector(cell, image);
  if (!dot(cell.a, cell.b) && !dot(cell.a, cell.c) && !dot(cell.b, cell.c)) return base;
  // Independent fractional rounding need not give the closest Cartesian
  // image for tilted boxes. Compare the neighbouring lattice translations.
  let best = base;
  let squared = dot(base, base);
  const a = periodic[0] ? 1 : 0,
    b = periodic[1] ? 1 : 0,
    c = periodic[2] ? 1 : 0;
  for (let i = -a; i <= a; i++)
    for (let j = -b; j <= b; j++)
      for (let k = -c; k <= c; k++) {
        const x = base[0] + i * cell.a[0] + j * cell.b[0] + k * cell.c[0];
        const y = base[1] + i * cell.a[1] + j * cell.b[1] + k * cell.c[1];
        const z = base[2] + i * cell.a[2] + j * cell.b[2] + k * cell.c[2];
        const candidate = x * x + y * y + z * z;
        if (candidate < squared - 1e-12) {
          best = [x, y, z];
          squared = candidate;
        }
      }
  return best;
}

export function minimumImageDistance(cell: MoleculeCell, from: Vector3Tuple, to: Vector3Tuple): number {
  return length(minimumImageVector(cell, from, to));
}
