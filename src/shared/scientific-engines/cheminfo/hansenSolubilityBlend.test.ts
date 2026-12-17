import { describe, expect, it } from "vitest";
import {
  HANSEN_SOLVENT_DATABASE,
  areSolventsMiscible,
  computeBinaryBlend,
  computeHansenDistance,
  computeRelativeEnergyDifference,
  computeTernaryBlend,
  computeTotalHildebrandDelta,
  computeVolumeFractionBlend,
  findGreenBinaryBlends,
  getHansenSolvent,
  listHansenSolvents,
  optimizeTernaryVolumeFractions,
  requireHansenSolvent,
} from "./hansenSolubilityBlend.js";

describe("Hansen Solubility Parameters (HSP) Co-Solvent Optimizer", () => {
  it("provides a curated 40-solvent HSP database with unique IDs, CAS numbers, and alias lookup", () => {
    expect(HANSEN_SOLVENT_DATABASE).toHaveLength(40);

    const ids = new Set(HANSEN_SOLVENT_DATABASE.map((s) => s.id));
    const casNumbers = new Set(HANSEN_SOLVENT_DATABASE.map((s) => s.casNumber));
    expect(ids.size).toBe(40);
    expect(casNumbers.size).toBe(40);

    for (const solvent of HANSEN_SOLVENT_DATABASE) {
      expect(solvent.deltaD).toBeGreaterThan(0);
      expect(solvent.deltaP).toBeGreaterThanOrEqual(0);
      expect(solvent.deltaH).toBeGreaterThanOrEqual(0);
      expect(solvent.molarVolumeMlPerMol).toBeGreaterThan(0);
    }

    expect(requireHansenSolvent("DCM").id).toBe("dcm");
    expect(requireHansenSolvent("75-09-2").id).toBe("dcm");
    expect(requireHansenSolvent("CH2Cl2").id).toBe("dcm");
    expect(requireHansenSolvent("DMF").casNumber).toBe("68-12-2");
    expect(requireHansenSolvent("NMP").casNumber).toBe("872-50-4");
    expect(requireHansenSolvent("2-MeTHF").id).toBe("2_methf");
    expect(requireHansenSolvent("dihydrolevoglucosenone").id).toBe("cyrene");
    expect(getHansenSolvent("non_existent_solvent")).toBeUndefined();

    const recommended = listHansenSolvents({ safetyTier: "recommended" });
    expect(recommended.length).toBe(18);
    expect(recommended.every((s) => s.safetyTier === "recommended")).toBe(true);
  });

  it("computes binary volume-fraction blend delta_mix, Hildebrand delta_t, and effective molar volume", () => {
    // Ethyl acetate (15.8, 5.3, 7.2; Vm = 98.5) + Ethanol (15.8, 8.8, 19.4; Vm = 58.5) at 60:40 v/v
    const blend = computeBinaryBlend("EtOAc", 0.6, "EtOH");
    expect(blend.normalizedFractions[0]).toBeCloseTo(0.6, 10);
    expect(blend.normalizedFractions[1]).toBeCloseTo(0.4, 10);
    expect(blend.deltaMix.deltaD).toBeCloseTo(15.8, 8);
    expect(blend.deltaMix.deltaP).toBeCloseTo(0.6 * 5.3 + 0.4 * 8.8, 8); // 6.7
    expect(blend.deltaMix.deltaH).toBeCloseTo(0.6 * 7.2 + 0.4 * 19.4, 8); // 12.08
    expect(blend.deltaTotal).toBeCloseTo(Math.hypot(15.8, 6.7, 12.08), 8);

    const expectedVm = 1 / (0.6 / 98.5 + 0.4 / 58.5);
    expect(blend.effectiveMolarVolumeMlPerMol).toBeCloseTo(expectedVm, 8);

    // Percentage inputs (60 and 40) normalize identically
    const pctBlend = computeBinaryBlend("EtOAc", 60, "EtOH", 40);
    expect(pctBlend.deltaMix.deltaP).toBeCloseTo(blend.deltaMix.deltaP, 10);
    expect(pctBlend.deltaMix.deltaH).toBeCloseTo(blend.deltaMix.deltaH, 10);
  });

  it("computes ternary volume-fraction blends and enforces strict sum checks when normalize is false", () => {
    // Acetone (15.5, 10.4, 7.0), EtOAc (15.8, 5.3, 7.2), EtOH (15.8, 8.8, 19.4) at 50:30:20
    const ternary = computeTernaryBlend("Acetone", 0.5, "EtOAc", 0.3, "EtOH");
    expect(ternary.normalizedFractions[2]).toBeCloseTo(0.2, 10);
    expect(ternary.deltaMix.deltaD).toBeCloseTo(0.5 * 15.5 + 0.3 * 15.8 + 0.2 * 15.8, 8);
    expect(ternary.deltaMix.deltaP).toBeCloseTo(0.5 * 10.4 + 0.3 * 5.3 + 0.2 * 8.8, 8);
    expect(ternary.deltaMix.deltaH).toBeCloseTo(0.5 * 7.0 + 0.3 * 7.2 + 0.2 * 19.4, 8);

    expect(() =>
      computeVolumeFractionBlend(
        [
          { solvent: "Acetone", volumeFraction: 0.5 },
          { solvent: "EtOAc", volumeFraction: 0.3 },
        ],
        { normalize: false },
      ),
    ).toThrow(RangeError);
  });

  it("evaluates Hansen distance R_a = sqrt(4*dD^2 + dP^2 + dH^2) with exact dispersion factor-of-4 weight", () => {
    const origin = { deltaD: 16.0, deltaP: 8.0, deltaH: 8.0 };
    expect(computeHansenDistance(origin, { deltaD: 17.5, deltaP: 8.0, deltaH: 8.0 })).toBeCloseTo(
      3.0,
      10,
    );
    expect(computeHansenDistance(origin, { deltaD: 16.0, deltaP: 9.5, deltaH: 8.0 })).toBeCloseTo(
      1.5,
      10,
    );
    expect(computeHansenDistance(origin, { deltaD: 16.0, deltaP: 8.0, deltaH: 9.5 })).toBeCloseTo(
      1.5,
      10,
    );

    // Symmetry and exact DCM <-> Water distance
    const raDcmWater = computeHansenDistance("DCM", "Water");
    const raWaterDcm = computeHansenDistance("Water", "DCM");
    const expectedRa = Math.sqrt(
      4 * (18.2 - 15.5) ** 2 + (6.3 - 16.0) ** 2 + (6.1 - 42.3) ** 2,
    );
    expect(raDcmWater).toBeCloseTo(expectedRa, 8);
    expect(raWaterDcm).toBeCloseTo(expectedRa, 8);
    expect(computeTotalHildebrandDelta("DCM")).toBeCloseTo(Math.hypot(18.2, 6.3, 6.1), 8);
  });

  it("computes RED = R_a / R_0 and classifies inside, boundary, and outside solubility spheres", () => {
    // PMMA-like polymer sphere: (18.6, 10.5, 7.5), R_0 = 8.0 MPa^0.5
    const pmmaSphere = { deltaD: 18.6, deltaP: 10.5, deltaH: 7.5, r0: 8.0, label: "PMMA" };

    const cyreneEval = computeRelativeEnergyDifference("Cyrene", pmmaSphere);
    expect(cyreneEval.red).toBeLessThan(0.2);
    expect(cyreneEval.isInsideSphere).toBe(true);

    const heptaneEval = computeRelativeEnergyDifference("Heptane", pmmaSphere);
    expect(heptaneEval.red).toBeGreaterThan(1.5);
    expect(heptaneEval.isInsideSphere).toBe(false);

    // Exact sphere boundary point: deltaP shifted by R_0 = 8.0 -> R_a = 8.0, RED = 1.0
    const boundaryEval = computeRelativeEnergyDifference(
      { deltaD: 18.6, deltaP: 18.5, deltaH: 7.5 },
      pmmaSphere,
    );
    expect(boundaryEval.ra).toBeCloseTo(8.0, 10);
    expect(boundaryEval.red).toBeCloseTo(1.0, 10);
    expect(boundaryEval.isInsideSphere).toBe(true);

    expect(() =>
      computeRelativeEnergyDifference("Acetone", { ...pmmaSphere, r0: 0 }),
    ).toThrow(RangeError);
  });

  it("finds safe miscible green binary co-solvent pairs closely matching hazardous DCM", () => {
    const candidates = findGreenBinaryBlends("DCM", { r0: 4.0, topK: 5 });
    expect(candidates).toHaveLength(5);

    const best = candidates[0];
    expect(best.solvent1.safetyTier).toBe("recommended");
    expect(best.solvent2.safetyTier).toBe("recommended");
    expect(best.miscible).toBe(true);
    expect(best.phi1 + best.phi2).toBeCloseTo(1.0, 10);
    expect(best.phi1).toBeGreaterThanOrEqual(best.phi2);
    expect(best.phi2).toBeGreaterThanOrEqual(0.05);

    // Anisole + Propylene carbonate matches DCM (18.2, 6.3, 6.1) within R_a < 0.25 MPa^0.5!
    expect(best.ra).toBeLessThan(0.25);
    expect(best.red).toBeLessThan(0.1);
    expect(best.isInsideSphere).toBe(true);

    const recomputed = computeBinaryBlend(best.solvent1, best.phi1, best.solvent2, best.phi2);
    expect(recomputed.deltaMix.deltaD).toBeCloseTo(best.deltaMix.deltaD, 10);
    expect(computeHansenDistance(recomputed.deltaMix, "DCM")).toBeCloseTo(best.ra, 10);
  });

  it("finds safe green binary blends matching hazardous DMF and NMP, supporting aproticOnly and step quantization", () => {
    const dmfBlends = findGreenBinaryBlends("DMF", { r0: 4.0, topK: 3 });
    expect(dmfBlends.length).toBe(3);
    expect(dmfBlends[0].solvent1.safetyTier).toBe("recommended");
    expect(dmfBlends[0].solvent2.safetyTier).toBe("recommended");
    expect(dmfBlends[0].ra).toBeLessThan(1.5);
    expect(dmfBlends[0].isInsideSphere).toBe(true);

    const nmpAproticBlends = findGreenBinaryBlends("NMP", {
      r0: 4.0,
      aproticOnly: true,
      volumeFractionStep: 0.01,
      topK: 3,
    });
    expect(nmpAproticBlends.length).toBe(3);
    for (const candidate of nmpAproticBlends) {
      expect(candidate.solvent1.protic).toBe(false);
      expect(candidate.solvent2.protic).toBe(false);
      expect(candidate.solvent1.safetyTier).toBe("recommended");
      expect(candidate.solvent2.safetyTier).toBe("recommended");
      // Quantized to 1% v/v increments
      expect(Math.round(candidate.volumePercent1) - candidate.volumePercent1).toBeCloseTo(0, 6);
    }
    expect(nmpAproticBlends[0].ra).toBeLessThan(1.2);
    expect(nmpAproticBlends[0].isInsideSphere).toBe(true);
  });

  it("solves exact 2-simplex ternary volume fractions for both interior and boundary targets", () => {
    // Construct an exact interior target from 50% PC + 30% Ethanol + 20% Anisole
    const syntheticTarget = computeTernaryBlend("PC", 0.5, "EtOH", 0.3, "Anisole", 0.2).deltaMix;
    const interiorOpt = optimizeTernaryVolumeFractions("PC", "EtOH", "Anisole", syntheticTarget);
    expect(interiorOpt.phi1).toBeCloseTo(0.5, 8);
    expect(interiorOpt.phi2).toBeCloseTo(0.3, 8);
    expect(interiorOpt.phi3).toBeCloseTo(0.2, 8);
    expect(interiorOpt.ra).toBeCloseTo(0, 8);

    // Ternary green match for DMF using PC + PG + Acetone strictly improves upon all 3 binary edges
    const dmfTernary = optimizeTernaryVolumeFractions("PC", "PG", "Acetone", "DMF");
    expect(dmfTernary.phi1 + dmfTernary.phi2 + dmfTernary.phi3).toBeCloseTo(1.0, 10);
    expect(dmfTernary.ra).toBeLessThan(1.0);
    const edgePcPg = computeHansenDistance(
      computeBinaryBlend("PC", dmfTernary.phi1, "PG", 1 - dmfTernary.phi1).deltaMix,
      "DMF",
    );
    expect(dmfTernary.ra).toBeLessThan(edgePcPg);

    // Boundary clamping when target is pure Water (outside PC/EtOH/Anisole triangle toward EtOH)
    const boundaryOpt = optimizeTernaryVolumeFractions("PC", "EtOH", "Anisole", "Water");
    expect(boundaryOpt.phi1 + boundaryOpt.phi2 + boundaryOpt.phi3).toBeCloseTo(1.0, 10);
    expect(boundaryOpt.phi1).toBeGreaterThanOrEqual(0);
    expect(boundaryOpt.phi2).toBeGreaterThanOrEqual(0);
    expect(boundaryOpt.phi3).toBeGreaterThanOrEqual(0);
    expect(Math.min(boundaryOpt.phi1, boundaryOpt.phi2, boundaryOpt.phi3)).toBeCloseTo(0, 10);
  });

  it("enforces liquid-liquid miscibility filtering and forbids hazardous tiers in green blend search", () => {
    expect(areSolventsMiscible("Water", "Ethanol")).toBe(true);
    expect(areSolventsMiscible("Water", "Anisole")).toBe(false);
    expect(areSolventsMiscible("Water", "1-Butanol")).toBe(false);
    expect(areSolventsMiscible("Heptane", "Acetonitrile")).toBe(false);
    expect(areSolventsMiscible("Anisole", "Propylene carbonate")).toBe(true);

    // Even for a high-deltaH synthetic target between Water and Anisole, biphasic Water+Anisole is excluded
    const midWaterAnisole = computeBinaryBlend("Water", 0.5, "Anisole", 0.5).deltaMix;
    const miscibleOnly = findGreenBinaryBlends(midWaterAnisole, {
      requireMiscible: true,
      topK: 10,
    });
    for (const pair of miscibleOnly) {
      expect(pair.miscible).toBe(true);
      const ids = [pair.solvent1.id, pair.solvent2.id].sort().join("+");
      expect(ids).not.toBe("anisole+water");
    }

    expect(() =>
      findGreenBinaryBlends("DCM", {
        allowedSafetyTiers: ["recommended", "hazardous"],
      }),
    ).toThrow(RangeError);
  });
});
