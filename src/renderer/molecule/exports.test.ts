import { describe, expect, it } from "vitest";
import { trajectoryMetrics } from "./analysis";
import { moleculeToXyz, trajectoryMetricsToCsv } from "./exports";
import { parseXyz } from "./parsers";
import { MoleculeParseError } from "./types";

describe("local text exports", () => {
  const dataset = parseXyz(
    "2\nfirst units=nm\nC -0.1 0 0\nO 0.1 0 0\n2\nsecond\nC -0.2 0 0\nO 0.2 0 0\n",
  );

  it("round-trips normalized trajectory coordinates through XYZ", () => {
    const reparsed = parseXyz(moleculeToXyz(dataset));
    expect(reparsed.sourceUnit).toBe("angstrom");
    expect(reparsed.frames).toHaveLength(2);
    expect(reparsed.frames[0].positions).toEqual(dataset.frames[0].positions);
    expect(reparsed.frames[1].positions).toEqual(dataset.frames[1].positions);
  });

  it("exports metrics with explicit Å columns and escaped labels", () => {
    const metrics = trajectoryMetrics(dataset);
    metrics[1] = { ...metrics[1], label: "second, measured" };
    const csv = trajectoryMetricsToCsv(metrics);

    expect(csv).toContain("rmsd_angstrom,radius_of_gyration_angstrom");
    expect(csv).toContain('2,"second, measured"');
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("rejects an unavailable frame index", () => {
    expect(() => moleculeToXyz(dataset, [9])).toThrowError(MoleculeParseError);
  });
});
