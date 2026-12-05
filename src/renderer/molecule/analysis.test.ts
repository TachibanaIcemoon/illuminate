import { describe, expect, it } from "vitest";
import { alignedRmsd, radiusOfGyration, trajectoryMetrics } from "./analysis";
import { parseXyz } from "./parsers";
import { MoleculeParseError, type Vector3Tuple } from "./types";

const tetrahedron: Vector3Tuple[] = [
  [1, 1, 1],
  [-1, -1, 1],
  [-1, 1, -1],
  [1, -1, -1],
];

describe("trajectory geometry", () => {
  it("makes aligned RMSD invariant to a known rigid translation and rotation", () => {
    const rigidlyMoved = tetrahedron.map<Vector3Tuple>(([x, y, z]) => [
      -y + 10,
      x - 5,
      z + 3,
    ]);

    expect(alignedRmsd(tetrahedron, rigidlyMoved)).toBeCloseTo(0, 10);
    expect(radiusOfGyration(rigidlyMoved)).toBeCloseTo(Math.sqrt(3), 10);
  });

  it("detects a uniform deformation with an independent analytic value", () => {
    const doubled = tetrahedron.map<Vector3Tuple>(([x, y, z]) => [2 * x, 2 * y, 2 * z]);

    expect(alignedRmsd(tetrahedron, doubled)).toBeCloseTo(Math.sqrt(3), 10);
    expect(radiusOfGyration(doubled)).toBeCloseTo(Math.sqrt(12), 10);
  });

  it("does not incorrectly align a mirror reflection as a proper rotation", () => {
    const mirrored = tetrahedron.map<Vector3Tuple>(([x, y, z]) => [-x, y, z]);
    expect(alignedRmsd(tetrahedron, mirrored)).toBeCloseTo(2, 10);
  });

  it("rejects inconsistent coordinate sets", () => {
    expect(() => alignedRmsd(tetrahedron, tetrahedron.slice(1))).toThrowError(
      MoleculeParseError,
    );
  });

  it("reports one metric per parsed trajectory frame", () => {
    const dataset = parseXyz(
      "2\nfirst\nC -1 0 0\nC 1 0 0\n2\nstretched\nC -2 0 0\nC 2 0 0\n",
    );
    const metrics = trajectoryMetrics(dataset);

    expect(metrics).toHaveLength(2);
    expect(metrics[0]).toMatchObject({ frameIndex: 0, rmsd: 0, radiusOfGyration: 1 });
    expect(metrics[1].rmsd).toBeCloseTo(1, 10);
    expect(metrics[1].radiusOfGyration).toBeCloseTo(2, 10);
    expect(trajectoryMetrics(dataset, [0]).map(metric => [metric.rmsd, metric.radiusOfGyration])).toEqual([[0, 0], [0, 0]]);
    expect(() => trajectoryMetrics(dataset, [0, 0])).toThrowError(MoleculeParseError);
    expect(() => trajectoryMetrics(dataset, [2])).toThrowError(MoleculeParseError);
  });
});
