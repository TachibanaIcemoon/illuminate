import { describe, expect, it } from "vitest";
import { computeCVSeries } from "./collectiveVariables";
import {
  parseCoordinationGroup,
  rationalSwitching,
} from "./coordinationGroups";
import { parseMoleculeText } from "./parsers";

describe("grouped PLUMED RATIONAL coordination", () => {
  it("keeps stable serial references and rejects absent or unbounded groups", () => {
    expect(parseCoordinationGroup("1-3,2,5", [1, 2, 3, 5])).toEqual([
      1, 2, 3, 5,
    ]);
    expect(parseCoordinationGroup("all", [9, 3, 9])).toEqual([3, 9]);
    expect(() => parseCoordinationGroup("1-1000000000", [1, 2])).toThrow();
    expect(() => parseCoordinationGroup("1,4", [1, 2])).toThrow();
  });
  it("uses the finite limit at R0 and counts self-group pairs once", () => {
    expect(rationalSwitching(2, 2)).toBe(0.5);
    expect(rationalSwitching(2, 2, 0, 6, 0)).toBe(0.5);
    expect(rationalSwitching(0, 2)).toBe(1);
    const dataset = parseMoleculeText("2\npair\nO 0 0 0\nH 2 0 0\n", "xyz");
    const base = {
      id: "cn",
      name: "CN",
      kind: "coordination" as const,
      atom1: 1,
      cutoff: 2,
    };
    expect(
      computeCVSeries(dataset, [{ ...base, groupA: "all", nn: 6, mm: 12 }])[0]
        .points[0].value,
    ).toBe(0.5);
    expect(
      computeCVSeries(dataset, [
        { ...base, groupA: "1", groupB: "2", nn: 6, mm: 12 },
      ])[0].points[0].value,
    ).toBe(0.5);
    expect(computeCVSeries(dataset, [base])[0].points[0].value).toBe(1);
  });
});
