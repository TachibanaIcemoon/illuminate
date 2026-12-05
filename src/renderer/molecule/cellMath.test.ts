import { describe, expect, it } from "vitest";
import type { MoleculeCell, Vector3Tuple } from "./types";
import {
  cellCorners,
  fractionalCoordinates,
  minimumImageDistance,
  minimumImageVector,
  wrapPoint,
} from "./cellMath";

function expectVector(actual: Vector3Tuple, expected: Vector3Tuple): void {
  expect(actual[0]).toBeCloseTo(expected[0], 12);
  expect(actual[1]).toBeCloseTo(expected[1], 12);
  expect(actual[2]).toBeCloseTo(expected[2], 12);
}

function cartesian(cell: MoleculeCell, fractional: Vector3Tuple): Vector3Tuple {
  return [
    cell.origin[0] +
      cell.a[0] * fractional[0] +
      cell.b[0] * fractional[1] +
      cell.c[0] * fractional[2],
    cell.origin[1] +
      cell.a[1] * fractional[0] +
      cell.b[1] * fractional[1] +
      cell.c[1] * fractional[2],
    cell.origin[2] +
      cell.a[2] * fractional[0] +
      cell.b[2] * fractional[1] +
      cell.c[2] * fractional[2],
  ];
}

describe("cellCorners", () => {
  it("returns all eight vertices for an offset orthogonal cell", () => {
    const cell: MoleculeCell = {
      origin: [1, 2, 3],
      a: [2, 0, 0],
      b: [0, 3, 0],
      c: [0, 0, 4],
    };
    expect(cellCorners(cell)).toEqual([
      [1, 2, 3],
      [3, 2, 3],
      [1, 5, 3],
      [3, 5, 3],
      [1, 2, 7],
      [3, 2, 7],
      [1, 5, 7],
      [3, 5, 7],
    ]);
  });

  it("uses vector combinations for a triclinic cell", () => {
    const cell: MoleculeCell = {
      origin: [-1, 1, 0.5],
      a: [2, 0, 0],
      b: [1, 2, 0],
      c: [0.5, 0.25, 3],
    };
    expect(cellCorners(cell).at(-1)).toEqual([2.5, 3.25, 3.5]);
  });
});

describe("fractionalCoordinates and wrapPoint", () => {
  it("round-trips points in a skewed triclinic cell", () => {
    const cell: MoleculeCell = {
      origin: [1, -2, 3],
      a: [2, 0, 0],
      b: [1, 2, 0],
      c: [0.5, 0.25, 3],
    };
    const point = cartesian(cell, [1.2, -0.2, 0.5]);
    expectVector(fractionalCoordinates(cell, point)!, [1.2, -0.2, 0.5]);
    expectVector(wrapPoint(cell, point), cartesian(cell, [0.2, 0.8, 0.5]));
  });

  it("wraps only enabled axes and leaves a non-periodic coordinate outside", () => {
    const cell: MoleculeCell = {
      origin: [1, 2, 3],
      a: [10, 0, 0],
      b: [0, 20, 0],
      c: [0, 0, 30],
      periodic: [true, false, true],
    };
    expectVector(wrapPoint(cell, [12, 27, 0]), [2, 27, 30]);
  });
});

describe("minimum-image geometry", () => {
  it("wraps fractional deltas through a skewed triclinic cell", () => {
    const cell: MoleculeCell = {
      origin: [5, 5, 5],
      a: [4, 0, 0],
      b: [1.5, 3, 0],
      c: [0.5, 0.25, 2],
    };
    const from = cartesian(cell, [0.1, 0.1, 0.1]);
    const to = cartesian(cell, [0.9, -0.6, 0.5]);
    const expected = cartesian({ ...cell, origin: [0, 0, 0] }, [-0.2, 0.3, 0.4]);
    expectVector(minimumImageVector(cell, from, to), expected);
    expect(minimumImageDistance(cell, from, to)).toBeCloseTo(Math.hypot(...expected), 12);
  });

  it("does not wrap disabled periodic axes", () => {
    const cell: MoleculeCell = {
      origin: [0, 0, 0],
      a: [10, 0, 0],
      b: [0, 10, 0],
      c: [0, 0, 10],
      periodic: [true, false, false],
    };
    expectVector(minimumImageVector(cell, [0.2, 0.2, 0], [9.8, 9.8, 0]), [-0.4, 9.6, 0]);
  });

  it("matches the original away-from-zero convention at an exact half-cell tie", () => {
    const cell: MoleculeCell = {
      origin: [0, 0, 0],
      a: [10, 0, 0],
      b: [0, 10, 0],
      c: [0, 0, 10],
    };
    expectVector(minimumImageVector(cell, [0, 0, 0], [5, 0, 0]), [-5, 0, 0]);
    expectVector(minimumImageVector(cell, [0, 0, 0], [-5, 0, 0]), [5, 0, 0]);
  });

  it("falls back to direct Cartesian geometry for a singular cell", () => {
    const singular: MoleculeCell = {
      origin: [0, 0, 0],
      a: [1, 0, 0],
      b: [2, 0, 0],
      c: [0, 0, 1],
    };
    expect(fractionalCoordinates(singular, [4, 5, 6])).toBeNull();
    expect(wrapPoint(singular, [4, 5, 6])).toEqual([4, 5, 6]);
    expect(minimumImageVector(singular, [1, 2, 3], [4, 6, 3])).toEqual([3, 4, 0]);
    expect(minimumImageDistance(singular, [1, 2, 3], [4, 6, 3])).toBe(5);
  });
});

