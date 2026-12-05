import { describe, expect, it } from "vitest";
import { arcCell } from "./arc";
import { formatFromFilename, parseMoleculeText } from "./parsers";

// The upstream Swift reference examples, including a non-orthogonal BIOSYM cell.
const biosym = "!BIOSYM archive 3\nPBC=ON\n\nwater\n!DATE first\nPBC 10 11 12 90 90 60\nO1 0 0 0 WAT 1 o O -0.8\nH1 0.8 0 0 WAT 1 h H 0.4\nend\nend\n\n!DATE second\nPBC 10 11 12 90 90 60\nO1 0 0 0 WAT 1 o O -0.8\nH1 0.9 0 0 WAT 1 h H 0.4\nend\nend\n";
const tinker = "2 water\n10 10 10 90 90 90\n9 H 0.8 0 0 2 3\n3 O 0 0 0 1 9\n2 next\n10 10 10 90 90 90\n3 O 0 0 0 1 9\n9 H 0.9 0 0 2 3\n";

describe("upstream ARC trajectory examples", () => {
  it("retains BIOSYM frames and the skewed cell in ångström", () => {
    const dataset = parseMoleculeText(biosym, "arc");
    expect(formatFromFilename("trajectory.ARC")).toBe("arc");
    expect(dataset.frames).toHaveLength(2);
    expect(dataset.frames[1].positions[1][0]).toBe(0.9);
    expect(dataset.frames[0].cell?.b[0]).toBeCloseTo(5.5, 10);
    expect(dataset.frames[0].cell?.b[1]).toBeCloseTo(11 * Math.sqrt(3) / 2, 10);
  });
  it("aligns shuffled nonconsecutive Tinker serials and retains topology", () => {
    const dataset = parseMoleculeText(tinker, "arc");
    expect(dataset.atoms.map((atom) => atom.serial)).toEqual([3, 9]);
    expect(dataset.frames[1].positions[1][0]).toBe(0.9);
    expect(dataset.bonds).toEqual([{ a: 0, b: 1, source: "explicit" }]);
  });
  it("detects BIOSYM after a BOM and leading blank lines", () => {
    const dataset = parseMoleculeText("\uFEFF\n  \n" + biosym, "arc");
    expect(dataset.frames).toHaveLength(2);
    expect(dataset.frames[1].positions[1][0]).toBe(0.9);
    expect(dataset.frames[0].cell?.b[0]).toBeCloseTo(5.5, 10);
  });
  it("rejects incomplete frames, identity changes and invalid topology/cells", () => {
    expect(() => parseMoleculeText(biosym.slice(0, -5), "arc")).toThrow();
    expect(() => parseMoleculeText(biosym.replace("H1 0.9", "H2 0.9"), "arc")).toThrow();
    expect(() => parseMoleculeText(tinker.replace("2 3", "2 99"), "arc")).toThrow();
    expect(() => arcCell([10, 10, 10, 90, 90, 0])).toThrow();
  });
});
