import { describe, expect, it } from "vitest";
import {
  areDimensionVectorsEqual,
  convertScientificUnit,
  convertScientificUnitDetailed,
  DimensionalMismatchError,
  formatDimensionVector,
  getUnitDimensionVector,
  normalizeToCoherentSi,
  verifyDimensionalCompatibility,
  verifyExactSiCompatibility,
} from "./unitDimensionalNormalizer.js";

describe("unitDimensionalNormalizer", () => {
  it("resolves exact 6-element SI dimension vectors [M, L, T, Theta, N, I] across domains and compound units", () => {
    // Energy (J, eV, Ha): kg * m^2 * s^-2 -> [1, 2, -2, 0, 0, 0]
    expect(getUnitDimensionVector("eV")).toEqual([1, 2, -2, 0, 0, 0]);
    expect(getUnitDimensionVector("Ha")).toEqual([1, 2, -2, 0, 0, 0]);
    expect(getUnitDimensionVector("kg*m^2/s^2")).toEqual([1, 2, -2, 0, 0, 0]);
    expect(getUnitDimensionVector("V*A*s")).toEqual([1, 2, -2, 0, 0, 0]);

    // Molar energy (kJ/mol, kcal/mol): kg * m^2 * s^-2 * mol^-1 -> [1, 2, -2, 0, -1, 0]
    expect(getUnitDimensionVector("kJ/mol")).toEqual([1, 2, -2, 0, -1, 0]);
    expect(getUnitDimensionVector("kcal/mol")).toEqual([1, 2, -2, 0, -1, 0]);

    // Wavenumber (cm-1): m^-1 -> [0, -1, 0, 0, 0, 0]
    expect(getUnitDimensionVector("cm-1")).toEqual([0, -1, 0, 0, 0, 0]);
    expect(getUnitDimensionVector("cm⁻¹")).toEqual([0, -1, 0, 0, 0, 0]);

    // Pressure (Pa..psi): kg * m^-1 * s^-2 -> [1, -1, -2, 0, 0, 0]
    expect(getUnitDimensionVector("Pa")).toEqual([1, -1, -2, 0, 0, 0]);
    expect(getUnitDimensionVector("psi")).toEqual([1, -1, -2, 0, 0, 0]);
    expect(getUnitDimensionVector("N/m^2")).toEqual([1, -1, -2, 0, 0, 0]);

    // Molar concentration (M..mol/m3): m^-3 * mol -> [0, -3, 0, 0, 1, 0]
    expect(getUnitDimensionVector("M")).toEqual([0, -3, 0, 0, 1, 0]);
    expect(getUnitDimensionVector("mol/m3")).toEqual([0, -3, 0, 0, 1, 0]);

    // Compound molar heat capacity J/(mol*K) -> [1, 2, -2, -1, -1, 0]
    expect(getUnitDimensionVector("J/(mol*K)")).toEqual([1, 2, -2, -1, -1, 0]);
    expect(areDimensionVectorsEqual(getUnitDimensionVector("Pa"), getUnitDimensionVector("kg m-1 s-2"))).toBe(true);
  });

  it("verifies strict SI dimensional compatibility and identifies CODATA physical-constant bridges", () => {
    const pressureMatch = verifyDimensionalCompatibility("atm", "Torr");
    expect(pressureMatch.exactSiMatch).toBe(true);
    expect(pressureMatch.compatible).toBe(true);
    expect(pressureMatch.bridge).toBe("exact_si");
    expect(pressureMatch.differenceVector).toEqual([0, 0, 0, 0, 0, 0]);

    const avogadroBridge = verifyDimensionalCompatibility("eV", "kJ/mol");
    expect(avogadroBridge.exactSiMatch).toBe(false);
    expect(avogadroBridge.compatible).toBe(true);
    expect(avogadroBridge.bridge).toBe("avogadro_constant");
    expect(avogadroBridge.differenceVector).toEqual([0, 0, 0, 0, 1, 0]);

    const strictRejected = verifyDimensionalCompatibility("eV", "kJ/mol", { strictSiOnly: true });
    expect(strictRejected.exactSiMatch).toBe(false);
    expect(strictRejected.compatible).toBe(false);
    expect(verifyExactSiCompatibility("eV", "Ha")).toBe(true);
    expect(verifyExactSiCompatibility("eV", "cm-1")).toBe(false);

    const planckBridge = verifyDimensionalCompatibility("Ha", "cm-1");
    expect(planckBridge.bridge).toBe("planck_speed_of_light");
    expect(planckBridge.compatible).toBe(true);

    const molarWavenumberBridge = verifyDimensionalCompatibility("kcal/mol", "cm-1");
    expect(molarWavenumberBridge.bridge).toBe("planck_c_avogadro");
    expect(molarWavenumberBridge.compatible).toBe(true);

    const crossDomainMismatch = verifyDimensionalCompatibility("MPa", "mM");
    expect(crossDomainMismatch.exactSiMatch).toBe(false);
    expect(crossDomainMismatch.compatible).toBe(false);
    expect(crossDomainMismatch.bridge).toBe("none");
  });

  it("converts energy accurately across kJ/mol, kcal/mol, eV, cm-1, and Ha using CODATA constants", () => {
    // Exact thermochemical calorie definition: 1 kcal/mol = 4.184 kJ/mol
    expect(convertScientificUnit(1, "kcal/mol", "kJ/mol")).toBeCloseTo(4.184, 12);
    expect(convertScientificUnit(41.84, "kJ/mol", "kcal/mol")).toBeCloseTo(10, 12);

    // 1 Ha (Hartree) conversions
    expect(convertScientificUnit(1, "Ha", "eV")).toBeCloseTo(27.211386245988, 9);
    expect(convertScientificUnit(1, "Ha", "kJ/mol")).toBeCloseTo(2625.49963948, 6);
    expect(convertScientificUnit(1, "Ha", "kcal/mol")).toBeCloseTo(627.50947406, 6);
    expect(convertScientificUnit(1, "Ha", "cm-1")).toBeCloseTo(219474.6313632, 5);

    // 1 eV conversions
    expect(convertScientificUnit(1, "eV", "kJ/mol")).toBeCloseTo(96.4853321233, 7);
    expect(convertScientificUnit(1, "eV", "kcal/mol")).toBeCloseTo(23.0605478306, 7);
    expect(convertScientificUnit(1, "eV", "cm-1")).toBeCloseTo(8065.54393735, 6);

    // Spectroscopic 1000 cm-1 to molar energy
    expect(convertScientificUnit(1000, "cm-1", "kJ/mol")).toBeCloseTo(11.9626565583, 7);
  });

  it("converts pressure accurately across Pa, kPa, MPa, bar, atm, Torr, and psi", () => {
    expect(convertScientificUnit(1, "atm", "Pa")).toBeCloseTo(101325, 10);
    expect(convertScientificUnit(1, "atm", "kPa")).toBeCloseTo(101.325, 10);
    expect(convertScientificUnit(1, "atm", "MPa")).toBeCloseTo(0.101325, 12);
    expect(convertScientificUnit(1, "atm", "bar")).toBeCloseTo(1.01325, 10);
    expect(convertScientificUnit(1, "atm", "Torr")).toBeCloseTo(760, 10);
    expect(convertScientificUnit(1, "atm", "psi")).toBeCloseTo(14.6959487755, 8);

    expect(convertScientificUnit(1, "bar", "kPa")).toBeCloseTo(100, 10);
    expect(convertScientificUnit(1, "MPa", "bar")).toBeCloseTo(10, 10);
    expect(convertScientificUnit(760, "Torr", "kPa")).toBeCloseTo(101.325, 10);
    expect(convertScientificUnit(1, "psi", "Pa")).toBeCloseTo(6894.757293168, 7);
  });

  it("converts concentration accurately across M, mM, uM, and mol/m3 including Unicode typography", () => {
    // 1 M = 1 mol/L = 1000 mol/m^3 = 1000 mM = 1e6 uM
    expect(convertScientificUnit(1, "M", "mol/m3")).toBeCloseTo(1000, 12);
    expect(convertScientificUnit(1, "M", "mM")).toBeCloseTo(1000, 12);
    expect(convertScientificUnit(1, "M", "uM")).toBeCloseTo(1e6, 8);

    // 1 mM === 1 mol/m^3 exactly
    expect(convertScientificUnit(2.5, "mM", "mol/m3")).toBeCloseTo(2.5, 12);
    expect(convertScientificUnit(250, "uM", "mol/m3")).toBeCloseTo(0.25, 12);
    expect(convertScientificUnit(250, "μM", "mM")).toBeCloseTo(0.25, 12);
    expect(convertScientificUnit(500, "µM", "M")).toBeCloseTo(0.0005, 12);
    expect(convertScientificUnit(42, "mol/m³", "mM")).toBeCloseTo(42, 12);
  });

  it("preserves high-precision multi-hop round-trip invertibility across all three domains", () => {
    // Energy 5-cycle: Ha -> eV -> kcal/mol -> kJ/mol -> cm-1 -> Ha
    const e0 = 0.045;
    const e1 = convertScientificUnit(e0, "Ha", "eV");
    const e2 = convertScientificUnit(e1, "eV", "kcal/mol");
    const e3 = convertScientificUnit(e2, "kcal/mol", "kJ/mol");
    const e4 = convertScientificUnit(e3, "kJ/mol", "cm-1");
    const e5 = convertScientificUnit(e4, "cm-1", "Ha");
    expect(e5).toBeCloseTo(e0, 12);

    // Pressure 7-cycle: atm -> Pa -> kPa -> MPa -> bar -> psi -> Torr -> atm
    const p0 = 2.4;
    const pChain = ["atm", "Pa", "kPa", "MPa", "bar", "psi", "Torr", "atm"] as const;
    let pVal = p0;
    for (let i = 0; i < pChain.length - 1; i += 1) {
      pVal = convertScientificUnit(pVal, pChain[i]!, pChain[i + 1]!);
    }
    expect(pVal).toBeCloseTo(p0, 11);

    // Concentration 4-cycle: M -> mM -> uM -> mol/m3 -> M
    const c0 = 0.0125;
    const c1 = convertScientificUnit(c0, "M", "mM");
    const c2 = convertScientificUnit(c1, "mM", "uM");
    const c3 = convertScientificUnit(c2, "uM", "mol/m3");
    const c4 = convertScientificUnit(c3, "mol/m3", "M");
    expect(c4).toBeCloseTo(c0, 12);
  });

  it("supports compound algebraic SI unit expressions in conversion and detailed audit reports", () => {
    expect(convertScientificUnit(2500, "N/m^2", "kPa")).toBeCloseTo(2.5, 12);
    expect(convertScientificUnit(1, "kJ*mol^-1", "J/mol")).toBeCloseTo(1000, 12);
    expect(convertScientificUnit(0.5, "mol/dm^3", "mM")).toBeCloseTo(500, 12);

    const detail = convertScientificUnitDetailed(2, "eV", "kJ/mol");
    expect(detail.canonicalFromUnit).toBe("eV");
    expect(detail.canonicalToUnit).toBe("kJ/mol");
    expect(detail.exactSiMatch).toBe(false);
    expect(detail.bridge).toBe("avogadro_constant");
    expect(detail.effectiveFactor).toBeCloseTo(96.4853321233, 7);
    expect(detail.convertedValue).toBeCloseTo(192.9706642466, 7);
  });

  it("normalizes quantities to coherent SI base units and formats dimension vectors cleanly", () => {
    const normPressure = normalizeToCoherentSi(2, "atm");
    expect(normPressure.siValue).toBeCloseTo(202650, 10);
    expect(normPressure.dimension).toEqual([1, -1, -2, 0, 0, 0]);
    expect(normPressure.siUnitExpression).toBe("kg m^-1 s^-2");
    expect(formatDimensionVector(normPressure.dimension)).toBe("M^1 L^-1 T^-2");
    expect(formatDimensionVector([0, 0, 0, 0, 0, 0])).toBe("1");

    const normTemp = normalizeToCoherentSi(25, "°C");
    expect(normTemp.siValue).toBeCloseTo(298.15, 10);
    expect(normTemp.dimension).toEqual([0, 0, 0, 1, 0, 0]);
    expect(convertScientificUnit(100, "degC", "K")).toBeCloseTo(373.15, 10);
  });

  it("throws deterministic errors for incompatible dimensions, non-finite values, and invalid units", () => {
    expect(() => convertScientificUnit(1, "atm", "kJ/mol")).toThrowError(DimensionalMismatchError);
    expect(() => convertScientificUnit(10, "M", "Pa")).toThrowError(DimensionalMismatchError);
    expect(() => convertScientificUnit(1, "cm-1", "mol/m3")).toThrowError(DimensionalMismatchError);
    expect(() =>
      convertScientificUnit(1, "eV", "kJ/mol", { strictSiOnly: true }),
    ).toThrowError(DimensionalMismatchError);

    expect(() => convertScientificUnit(Number.NaN, "Pa", "kPa")).toThrowError(RangeError);
    expect(() => convertScientificUnit(Number.POSITIVE_INFINITY, "M", "mM")).toThrowError(RangeError);
    expect(() => getUnitDimensionVector("")).toThrowError();
    expect(() => getUnitDimensionVector("unknownUnitXYZ")).toThrowError();
  });
});
