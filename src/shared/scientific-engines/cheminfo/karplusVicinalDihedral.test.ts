import { describe, expect, it } from "vitest";
import {
  classifyAlkeneCoupling,
  classifyCyclohexaneCoupling,
  classifyKlynePrelogRegion,
  computeKarplusCoupling,
  computeOrientedAltonaCoupling,
  deriveKarplusParameters,
  resolveSubstituentDeltaChi,
  solveKarplusDihedral,
} from "./karplusVicinalDihedral.js";

describe("karplusVicinalDihedral", () => {
  it("evaluates forward Karplus 3J_HH(phi) = A cos^2(phi) + B cos(phi) + C accurately across canonical angles", () => {
    // Karplus 1963 default: A = 9.0, B = -0.5, C = -0.28
    expect(computeKarplusCoupling(0)).toBeCloseTo(8.22, 6);
    expect(computeKarplusCoupling(60)).toBeCloseTo(1.72, 6);
    expect(computeKarplusCoupling(90)).toBeCloseTo(-0.28, 6);
    expect(computeKarplusCoupling(180)).toBeCloseTo(9.22, 6);
    expect(computeKarplusCoupling(-60)).toBeCloseTo(computeKarplusCoupling(60), 12);

    // Bothner-By 1965 preset: A = 10.0, B = -1.0, C = 2.0
    expect(computeKarplusCoupling(0, { preset: "bothnerBy1965" })).toBeCloseTo(11.0, 6);
    expect(computeKarplusCoupling(60, { preset: "bothnerBy1965" })).toBeCloseTo(4.0, 6);
    expect(computeKarplusCoupling(90, { preset: "bothnerBy1965" })).toBeCloseTo(2.0, 6);
    expect(computeKarplusCoupling(180, { preset: "bothnerBy1965" })).toBeCloseTo(13.0, 6);
  });

  it("applies Altona alpha/beta electronegativity adjustments and matches exact phase-symmetrized oriented coupling", () => {
    // Custom alpha O (3.50) with one beta C (2.60) -> (3.50 - 2.20) - 0.14*(2.60 - 2.20) = 1.244
    const methoxyCustom = resolveSubstituentDeltaChi({ alphaChi: 3.50, betaChis: [2.60] });
    expect(methoxyCustom.deltaChi).toBeCloseTo(1.244, 6);
    expect(methoxyCustom.deltaChi).toBeCloseTo(resolveSubstituentDeltaChi("OMe").deltaChi, 6);

    const unsubstituted = deriveKarplusParameters({ preset: "altona1980" });
    const fluorinated = deriveKarplusParameters({ substituents: ["F", "OH"] });
    const silylated = deriveKarplusParameters({ substituents: ["SiMe3"] });

    // Electronegative substituents attenuate antiperiplanar J(180), electropositive SiMe3 enhances it
    expect(fluorinated.jAt180DegHz).toBeLessThan(unsubstituted.jAt180DegHz);
    expect(silylated.jAt180DegHz).toBeGreaterThan(unsubstituted.jAt180DegHz);

    // Exact trigonometric identity check against average of xi = +1 and xi = -1 oriented Altona formula
    for (const phi of [25, 60, 112, 165]) {
      const symJ = computeKarplusCoupling(phi, { substituents: ["F", "OH", "alkyl"] });
      const orientedPlus = computeOrientedAltonaCoupling(phi, [
        { deltaChi: 1.70, xi: 1 },
        { deltaChi: 1.30, xi: 1 },
        { deltaChi: 0.344, xi: 1 },
      ]);
      const orientedMinus = computeOrientedAltonaCoupling(phi, [
        { deltaChi: 1.70, xi: -1 },
        { deltaChi: 1.30, xi: -1 },
        { deltaChi: 0.344, xi: -1 },
      ]);
      expect(symJ).toBeCloseTo(0.5 * (orientedPlus + orientedMinus), 10);
    }
  });

  it("solves two real inverse dihedral branches in [0, 180 deg] in the synclinal/anticlinal regime", () => {
    // Bothner-By: 10 cos^2(phi) - cos(phi) + 2 = 4.0 -> 10 u^2 - u - 2 = 0 -> u = 0.5 (60 deg) or u = -0.4 (113.578 deg)
    const result = solveKarplusDihedral(4.0, { preset: "bothnerBy1965" });

    expect(result.withinModelRange).toBe(true);
    expect(result.branchCount).toBe(2);
    expect(result.clampedResidualHz).toBe(0);

    const [acute, obtuse] = result.branches;
    expect(acute!.phiDeg).toBeCloseTo(60.0, 6);
    expect(acute!.cosPhi).toBeCloseTo(0.5, 6);
    expect(acute!.klynePrelogRegion).toBe("synclinal");
    expect(acute!.dJdPhiHzPerDeg).toBeLessThan(0);

    expect(obtuse!.phiDeg).toBeCloseTo((Math.acos(-0.4) * 180) / Math.PI, 6);
    expect(obtuse!.cosPhi).toBeCloseTo(-0.4, 6);
    expect(obtuse!.klynePrelogRegion).toBe("anticlinal");
    expect(obtuse!.dJdPhiHzPerDeg).toBeGreaterThan(0);

    // Round-trip forward verification
    for (const branch of result.branches) {
      expect(computeKarplusCoupling(branch.phiDeg, { preset: "bothnerBy1965" })).toBeCloseTo(4.0, 8);
    }
  });

  it("solves single-branch antiperiplanar roots when J(0) < J_obs <= J(180) and deduplicates tangent J_min", () => {
    // For Bothner-By, J(0) = 11.0 Hz and J(180) = 13.0 Hz, so J_obs = 12.0 Hz has only 1 physical root in [0, 180]
    const antiOnly = solveKarplusDihedral(12.0, { preset: "bothnerBy1965" });
    expect(antiOnly.branchCount).toBe(1);
    expect(antiOnly.branches[0]!.phiDeg).toBeGreaterThan(150);
    expect(antiOnly.branches[0]!.klynePrelogRegion).toBe("antiperiplanar");
    expect(
      computeKarplusCoupling(antiOnly.branches[0]!.phiDeg, { preset: "bothnerBy1965" }),
    ).toBeCloseTo(12.0, 8);

    // Tangent vertex minimum: J_min = C - B^2/(4A) = 2 - 1/40 = 1.975 Hz at cos(phi) = 0.05
    const vertex = solveKarplusDihedral(1.975, { preset: "bothnerBy1965" });
    expect(vertex.branchCount).toBe(1);
    expect(vertex.branches[0]!.cosPhi).toBeCloseTo(0.05, 6);
    expect(vertex.branches[0]!.phiDeg).toBeCloseTo((Math.acos(0.05) * 180) / Math.PI, 5);
    expect(vertex.branches[0]!.dJdPhiHzPerDeg).toBeCloseTo(0, 6);
  });

  it("reports empty exact branches and nearest physical boundary residuals when J_obs is outside [J_min, J_max]", () => {
    const aboveMax = solveKarplusDihedral(14.5, { preset: "bothnerBy1965" });
    expect(aboveMax.withinModelRange).toBe(false);
    expect(aboveMax.branchCount).toBe(0);
    expect(aboveMax.nearestBoundaryPhiDeg).toBeCloseTo(180, 6);
    expect(aboveMax.clampedResidualHz).toBeCloseTo(1.5, 6);

    const belowMin = solveKarplusDihedral(1.0, { preset: "bothnerBy1965" });
    expect(belowMin.withinModelRange).toBe(false);
    expect(belowMin.branchCount).toBe(0);
    expect(belowMin.nearestBoundaryPhiDeg).toBeCloseTo((Math.acos(0.05) * 180) / Math.PI, 5);
    expect(belowMin.clampedResidualHz).toBeCloseTo(1.0 - 1.975, 6);
  });

  it("classifies unsubstituted cyclohexane chair ax-ax, ax-eq, eq-eq, and ring-flip intermediate couplings", () => {
    const axAx = classifyCyclohexaneCoupling(12.4);
    expect(axAx.relationship).toBe("ax-ax");
    expect(axAx.confidence).toBe("high");
    expect(axAx.expectedAxAxHz).toBeCloseTo(13.12, 0);
    expect(axAx.estimatedDiaxialProtonFraction).toBeGreaterThan(0.9);

    const axEq = classifyCyclohexaneCoupling(4.3);
    expect(axEq.relationship).toBe("ax-eq");
    expect(axEq.expectedAxEqHz).toBeGreaterThan(axEq.expectedEqEqHz);

    const eqEq = classifyCyclohexaneCoupling(2.1);
    expect(eqEq.relationship).toBe("eq-eq");
    expect(eqEq.possibleRelationships).toEqual(["eq-eq"]);

    const ringFlip = classifyCyclohexaneCoupling(6.9);
    expect(ringFlip.relationship).toBe("intermediate-or-twist");
    expect(ringFlip.estimatedDiaxialProtonFraction).toBeGreaterThan(0.3);
    expect(ringFlip.estimatedDiaxialProtonFraction).toBeLessThan(0.6);
  });

  it("accurately classifies heavily oxygenated pyranose H1-H2 couplings (beta-D-glucose, alpha-D-glucose, alpha-D-mannose)", () => {
    const pyranoseSubstituents = ["OR", "OH", "OH"] as const;

    // beta-D-glucopyranose (1ax-2ax): experimental 3J_1,2 ~ 7.8 Hz (attenuated from 13 Hz by three oxygens)
    const betaGlc = classifyCyclohexaneCoupling(7.8, { substituents: pyranoseSubstituents });
    expect(betaGlc.relationship).toBe("ax-ax");
    expect(betaGlc.expectedAxAxHz).toBeLessThan(9.0);

    // alpha-D-glucopyranose (1eq-2ax): experimental 3J_1,2 ~ 3.7 Hz
    const alphaGlc = classifyCyclohexaneCoupling(3.7, { substituents: pyranoseSubstituents });
    expect(alphaGlc.relationship).toBe("ax-eq");

    // alpha-D-mannopyranose (1eq-2eq): experimental 3J_1,2 ~ 1.7 Hz
    const alphaMan = classifyCyclohexaneCoupling(1.7, { substituents: pyranoseSubstituents });
    expect(alphaMan.relationship).toBe("eq-eq");
  });

  it("classifies alkene E / Z stereochemistry including strongly electronegative 1,2-difluoroethene shifts", () => {
    const transAlkene = classifyAlkeneCoupling(15.8);
    expect(transAlkene.stereochemistry).toBe("E");
    expect(transAlkene.geometry).toBe("trans");
    expect(transAlkene.confidence).toBe("high");
    expect(transAlkene.estimatedDihedralPhiDeg).toBeGreaterThan(150);

    const cisAlkene = classifyAlkeneCoupling(9.6);
    expect(cisAlkene.stereochemistry).toBe("Z");
    expect(cisAlkene.geometry).toBe("cis");
    expect(cisAlkene.confidence).toBe("high");
    expect(cisAlkene.estimatedDihedralPhiDeg).toBeLessThan(30);

    const borderline = classifyAlkeneCoupling(12.0);
    expect(borderline.stereochemistry).toBe("ambiguous");

    const geminal = classifyAlkeneCoupling(1.8);
    expect(geminal.stereochemistry).toBe("out-of-range");

    // (E)-1,2-difluoroethene has experimental 3J_trans = 9.5 Hz (< 12 Hz!), requiring electronegativity shift
    const transDifluoroethene = classifyAlkeneCoupling(9.5, { substituents: ["F", "F"] });
    expect(transDifluoroethene.stereochemistry).toBe("E");
    expect(transDifluoroethene.geometry).toBe("trans");
    expect(transDifluoroethene.decisionBoundaryHz).toBeLessThan(6.0);
  });

  it("validates Klyne-Prelog torsion sectors and rejects non-finite or over-substituted inputs", () => {
    expect(classifyKlynePrelogRegion(0)).toBe("synperiplanar");
    expect(classifyKlynePrelogRegion(60)).toBe("synclinal");
    expect(classifyKlynePrelogRegion(120)).toBe("anticlinal");
    expect(classifyKlynePrelogRegion(180)).toBe("antiperiplanar");

    expect(() => computeKarplusCoupling(Number.NaN)).toThrow(RangeError);
    expect(() => solveKarplusDihedral(5.0, { A: 0, B: 0, C: 5.0 })).toThrow(RangeError);
    expect(() =>
      deriveKarplusParameters({ substituents: ["F", "F", "F", "F", "F"] }),
    ).toThrow(RangeError);
    expect(() =>
      classifyAlkeneCoupling(14.0, { substituents: ["Me", "Me", "Me"] }),
    ).toThrow(RangeError);
  });
});
