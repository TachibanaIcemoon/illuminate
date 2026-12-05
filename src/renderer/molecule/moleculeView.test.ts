import { describe, expect, it } from "vitest";
import { applyTypeMapping, defaultMoleculeDisplay, periodicShifts, visibleAtomIndices } from "./moleculeView";
import { parseXyz } from "./parsers";
import { moleculeToXyz } from "./exports";

describe("molecular view contracts", () => {
  it("keeps per-frame type mapping and heavy-atom selection consistent", () => {
    const data = parseXyz("2\nunits=raw\nX 0 0 0\nX 1 0 0\n");
    data.atoms = data.atoms.map((atom, index) => ({ ...atom, atomType: String(index + 1) }));
    data.frames.push({ label: "changed types", positions: [[0, 0, 0], [2, 0, 0]], atomTypes: ["2", "1"] });
    const mapped = applyTypeMapping(data, "1=H,2=O");
    const view = { ...defaultMoleculeDisplay(), filter: "heavy" as const };
    expect(visibleAtomIndices(mapped, 0, view)).toEqual([1]);
    expect(visibleAtomIndices(mapped, 1, view)).toEqual([0]);
    expect(data.atoms.map(atom => atom.element)).toEqual(["X", "X"]);
    const roundtrip = parseXyz(moleculeToXyz(mapped, [1]));
    expect(roundtrip.unit).toBe("raw");
    expect(roundtrip.atoms.map(atom => atom.element)).toEqual(["O", "H"]);
  });
  it("does not draw replicas along nonperiodic axes and applies the nearest-image cap", () => {
    const display = { ...defaultMoleculeDisplay(), imageDirections: [true, true, true, true, true, true], imageCount: 3 };
    const shifts = periodicShifts(display, 192, [true, true, false]);
    expect(shifts.length).toBe(49);
    expect(shifts.every(point => point[2] === 0)).toBe(true);
    const limited = periodicShifts(display, 1000);
    expect(limited.length).toBe(13);
    expect(limited[0]).toEqual([0, 0, 0]);
  });
});
