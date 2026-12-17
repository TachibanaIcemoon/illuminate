import { describe, expect, it } from "vitest";
import {
  BARTEL_STABILITY_THRESHOLD,
  PAULING_OCTAHEDRAL_MIN,
  computeBartelPerovskiteProbability,
  computeBartelToleranceFactor,
  computeGoldschmidtToleranceFactor,
  computeOctahedralFactor,
  evaluatePerovskiteStability,
  getPerovskiteIon,
  listPerovskiteIons,
  resolvePerovskiteSiteIon,
  scanBinaryASitePerovskiteAlloy,
} from "./perovskiteGoldschmidtBartel.js";

describe("perovskiteGoldschmidtBartel scientific engine", () => {
  it("embeds 45+ curated Shannon & Kieslich A/B/X ions with coordination-specific site radii", () => {
    const allIons = listPerovskiteIons();
    expect(allIons.length).toBeGreaterThanOrEqual(45);

    const requiredSymbols = [
      "Cs+",
      "MA+",
      "FA+",
      "Rb+",
      "Ba2+",
      "Sr2+",
      "Ca2+",
      "La3+",
      "Pb2+",
      "Sn2+",
      "Ti4+",
      "Zr4+",
      "Fe3+",
      "Mn4+",
      "Ni2+",
      "Bi3+",
      "Ag+",
      "In3+",
      "O2-",
      "F-",
      "Cl-",
      "Br-",
      "I-",
    ];
    for (const sym of requiredSymbols) {
      expect(getPerovskiteIon(sym), `Expected ion ${sym} in registry`).toBeDefined();
    }

    // Pb2+ uses CN=12 (1.49 A) on A-site vs CN=6 (1.19 A) on B-site
    const pbOnA = resolvePerovskiteSiteIon("Pb2+", "A");
    const pbOnB = resolvePerovskiteSiteIon("Pb2+", "B");
    expect(pbOnA.radius_A).toBeCloseTo(1.49, 4);
    expect(pbOnA.coordinationUsed).toBe(12);
    expect(pbOnB.radius_A).toBeCloseTo(1.19, 4);
    expect(pbOnB.coordinationUsed).toBe(6);

    // Organic cation formula alias lookup
    const maAlias = resolvePerovskiteSiteIon("CH3NH3+", "A");
    expect(maAlias.symbol).toBe("MA+");
    expect(maAlias.radius_A).toBeCloseTo(2.17, 4);
  });

  it("evaluates archetypal cubic oxide perovskites SrTiO3 and PbTiO3 accurately", () => {
    const sto = evaluatePerovskiteStability({
      siteA: "Sr2+",
      siteB: "Ti4+",
      siteX: "O2-",
    });

    expect(sto.formula).toBe("SrTiO3");
    expect(sto.formulaType).toBe("ABX3");
    expect(sto.chargeNeutrality.isChargeNeutral).toBe(true);
    expect(sto.goldschmidtToleranceFactor).toBeCloseTo(1.001588, 5);
    expect(sto.octahedralFactor).toBeCloseTo(0.605 / 1.4, 6);
    expect(sto.bartelToleranceFactor).toBeCloseTo(3.803551, 5);
    expect(sto.bartelToleranceFactor).toBeLessThan(BARTEL_STABILITY_THRESHOLD);
    expect(sto.passesPaulingOctahedralRule).toBe(true);
    expect(sto.isBartelStable).toBe(true);
    expect(sto.stabilityClass).toBe("cubic");
    expect(sto.structuralSubregime).toBe("ideal-cubic");
    expect(sto.estimatedPseudoCubicLattice_A).toBeCloseTo(4.01, 4);

    // PbTiO3 automatically resolves 12-coordinate Pb2+ (1.49 A) on the A-site
    const pto = evaluatePerovskiteStability({
      siteA: "Pb2+",
      siteB: "Ti4+",
      siteX: "O2-",
    });
    expect(pto.effectiveRadii_A.rA).toBeCloseTo(1.49, 4);
    expect(pto.goldschmidtToleranceFactor).toBeCloseTo(1.019221, 5);
    expect(pto.isBartelStable).toBe(true);
    expect(pto.stabilityClass).toBe("cubic");
  });

  it("classifies hybrid organic-inorganic halide perovskites MAPbI3 and FAPbI3 as stable cubic phases", () => {
    const mapbi3 = evaluatePerovskiteStability({
      siteA: "MA+",
      siteB: "Pb2+",
      siteX: "I-",
    });
    expect(mapbi3.goldschmidtToleranceFactor).toBeCloseTo(0.911522, 5);
    expect(mapbi3.octahedralFactor).toBeCloseTo(1.19 / 2.2, 6);
    expect(mapbi3.bartelToleranceFactor).toBeCloseTo(3.88404, 5);
    expect(mapbi3.bartelProbability).toBeGreaterThan(0.8);
    expect(mapbi3.stabilityClass).toBe("cubic");

    const fapbi3 = evaluatePerovskiteStability({
      siteA: "FA+",
      siteB: "Pb2+",
      siteX: "I-",
    });
    expect(fapbi3.goldschmidtToleranceFactor).toBeCloseTo(0.986613, 5);
    expect(fapbi3.bartelToleranceFactor).toBeCloseTo(
      2.2 / 1.19 - (1 - (2.53 / 1.19) / Math.log(2.53 / 1.19)),
      8,
    );
    expect(fapbi3.stabilityClass).toBe("cubic");
  });

  it("predicts tilted orthorhombic Pnma symmetry for CsPbBr3 and YFeO3 (0.78 <= t < 0.90, tau < 4.18)", () => {
    const cspbbr3 = evaluatePerovskiteStability({
      siteA: "Cs+",
      siteB: "Pb2+",
      siteX: "Br-",
    });
    expect(cspbbr3.goldschmidtToleranceFactor).toBeCloseTo(0.861998, 5);
    expect(cspbbr3.octahedralFactor).toBeCloseTo(1.19 / 1.96, 6);
    expect(cspbbr3.bartelToleranceFactor).toBeCloseTo(4.101614, 5);
    expect(cspbbr3.isBartelStable).toBe(true);
    expect(cspbbr3.stabilityClass).toBe("orthorhombic");
    expect(cspbbr3.structuralSubregime).toBe("tilted-orthorhombic-Pnma");

    const yfeo3 = evaluatePerovskiteStability({
      siteA: "Y3+",
      siteB: "Fe3+",
      siteX: "O2-",
    });
    expect(yfeo3.goldschmidtToleranceFactor).toBeCloseTo(0.895553, 5);
    expect(yfeo3.isBartelStable).toBe(true);
    expect(yfeo3.stabilityClass).toBe("orthorhombic");
  });

  it("catches Goldschmidt false positives (CsPbI3, RbPbI3) via Bartel tau >= 4.18", () => {
    const cspbi3 = evaluatePerovskiteStability({
      siteA: "Cs+",
      siteB: "Pb2+",
      siteX: "I-",
    });
    // Goldschmidt t = 0.851 falsely falls inside [0.78, 0.90), but Bartel tau = 4.303 > 4.18
    expect(cspbi3.goldschmidtToleranceFactor).toBeCloseTo(0.851031, 5);
    expect(cspbi3.goldschmidtClass).toBe("orthorhombic");
    expect(cspbi3.bartelToleranceFactor).toBeCloseTo(4.303295, 5);
    expect(cspbi3.isBartelStable).toBe(false);
    expect(cspbi3.bartelOverridesGoldschmidt).toBe(true);
    expect(cspbi3.stabilityClass).toBe("non-perovskite");
    expect(cspbi3.structuralSubregime).toBe("bartel-unstable-non-perovskite");

    const rbpbi3 = evaluatePerovskiteStability({
      siteA: "Rb+",
      siteB: "Pb2+",
      siteX: "I-",
    });
    expect(rbpbi3.bartelToleranceFactor).toBeCloseTo(
      2.2 / 1.19 - (1 - (1.72 / 1.19) / Math.log(1.72 / 1.19)),
      8,
    );
    expect(rbpbi3.stabilityClass).toBe("non-perovskite");
  });

  it("identifies hexagonal over-tolerance (BaMnO3) and octahedral collapse (BaSiO3, CsNiCl3) as non-perovskites", () => {
    const bamno3 = evaluatePerovskiteStability({
      siteA: "Ba2+",
      siteB: "Mn4+",
      siteX: "O2-",
    });
    expect(bamno3.goldschmidtToleranceFactor).toBeCloseTo(1.102793, 5);
    expect(bamno3.stabilityClass).toBe("non-perovskite");
    expect(bamno3.structuralSubregime).toBe(
      "hexagonal-face-sharing-non-perovskite",
    );

    const basio3 = evaluatePerovskiteStability({
      siteA: "Ba2+",
      siteB: "Si4+",
      siteX: "O2-",
    });
    expect(basio3.octahedralFactor).toBeCloseTo(0.4 / 1.4, 6);
    expect(basio3.passesPaulingOctahedralRule).toBe(false);
    expect(basio3.stabilityClass).toBe("non-perovskite");
    expect(basio3.structuralSubregime).toBe(
      "octahedral-instability-non-perovskite",
    );

    const csnicl3 = evaluatePerovskiteStability({
      siteA: "Cs+",
      siteB: "Ni2+",
      siteX: "Cl-",
    });
    expect(csnicl3.octahedralFactor).toBeLessThan(PAULING_OCTAHEDRAL_MIN);
    expect(csnicl3.bartelToleranceFactor).toBeCloseTo(
      1.81 / 0.69 - (1 - (1.88 / 0.69) / Math.log(1.88 / 0.69)),
      8,
    );
    expect(csnicl3.stabilityClass).toBe("non-perovskite");
  });

  it("evaluates double perovskites A2BB'X6 (Cs2AgBiBr6, Cs2AgInCl6, La2NiMnO6) and rock-salt B/B' ordering", () => {
    const cs2agbibr6 = evaluatePerovskiteStability({
      siteA: "Cs+",
      siteB: "Ag+",
      siteBPrime: "Bi3+",
      siteX: "Br-",
    });
    expect(cs2agbibr6.formula).toBe("Cs2AgBiBr6");
    expect(cs2agbibr6.formulaType).toBe("A2BBPrimeX6");
    expect(cs2agbibr6.chargeNeutrality.isChargeNeutral).toBe(true);
    expect(cs2agbibr6.effectiveRadii_A.rB).toBeCloseTo(1.09, 5);
    expect(cs2agbibr6.goldschmidtToleranceFactor).toBeCloseTo(0.890261, 5);
    expect(cs2agbibr6.octahedralFactor).toBeCloseTo(1.09 / 1.96, 6);
    expect(cs2agbibr6.bartelToleranceFactor).toBeCloseTo(3.96236, 4);
    expect(cs2agbibr6.isBartelStable).toBe(true);
    expect(cs2agbibr6.doublePerovskiteMetrics).toBeDefined();
    expect(cs2agbibr6.doublePerovskiteMetrics?.deltaRB_A).toBeCloseTo(0.12, 5);
    expect(cs2agbibr6.doublePerovskiteMetrics?.chargeDifferenceDeltaNB).toBe(2);
    expect(
      cs2agbibr6.doublePerovskiteMetrics?.rockSaltOrderingTendency,
    ).toBe("strong");

    const cs2agincl6 = evaluatePerovskiteStability({
      siteA: "Cs+",
      siteB: "Ag+",
      siteBPrime: "In3+",
      siteX: "Cl-",
    });
    expect(cs2agincl6.effectiveRadii_A.rB).toBeCloseTo(0.975, 5);
    expect(cs2agincl6.goldschmidtToleranceFactor).toBeCloseTo(0.936885, 5);
    expect(cs2agincl6.bartelToleranceFactor).toBeCloseTo(3.793109, 5);
    expect(cs2agincl6.stabilityClass).toBe("cubic");

    const la2nimno6 = evaluatePerovskiteStability({
      siteA: "La3+",
      siteB: "Ni2+",
      siteBPrime: "Mn4+",
      siteX: "O2-",
    });
    expect(la2nimno6.formula).toBe("La2NiMnO6");
    expect(la2nimno6.chargeNeutrality.isChargeNeutral).toBe(true);
    expect(la2nimno6.goldschmidtToleranceFactor).toBeCloseTo(0.970955, 5);
    expect(la2nimno6.stabilityClass).toBe("cubic");
  });

  it("models multi-cation mixed-halide solid solutions and scans FA_(1-x)Cs_xPbI3 alloy phase boundaries", () => {
    const tripleCation = evaluatePerovskiteStability({
      siteA: [
        { ion: "Cs+", fraction: 0.05 },
        { ion: "FA+", fraction: 0.79 },
        { ion: "MA+", fraction: 0.16 },
      ],
      siteB: "Pb2+",
      siteX: [
        { ion: "I-", fraction: 0.83 },
        { ion: "Br-", fraction: 0.17 },
      ],
    });

    const expectedRA = 0.05 * 1.88 + 0.79 * 2.53 + 0.16 * 2.17;
    const expectedRX = 0.83 * 2.2 + 0.17 * 1.96;
    expect(tripleCation.formulaType).toBe("alloyed-ABX3");
    expect(tripleCation.effectiveRadii_A.rA).toBeCloseTo(expectedRA, 6);
    expect(tripleCation.effectiveRadii_A.rX).toBeCloseTo(expectedRX, 6);
    expect(tripleCation.cationSizeVarianceA_A2).toBeGreaterThan(0.03);
    expect(tripleCation.chargeNeutrality.isChargeNeutral).toBe(true);
    expect(tripleCation.stabilityClass).toBe("cubic");

    // Binary scan from pure FAPbI3 (x=0, cubic) to pure CsPbI3 (x=1, Bartel-unstable non-perovskite)
    const scan = scanBinaryASitePerovskiteAlloy({
      baseIonA: "FA+",
      dopantIonA: "Cs+",
      siteB: "Pb2+",
      siteX: "I-",
      steps: 100,
    });
    expect(scan.points).toHaveLength(101);
    expect(scan.points[0]?.stabilityClass).toBe("cubic");
    expect(scan.points[100]?.stabilityClass).toBe("non-perovskite");
    expect(scan.cubicStableWindowX).not.toBeNull();
    expect(scan.cubicStableWindowX!.minX).toBe(0);
    expect(scan.cubicStableWindowX!.maxX).toBeCloseTo(0.63, 2);
    expect(scan.bartelStableWindowX).not.toBeNull();
    expect(scan.bartelStableWindowX!.maxX).toBeCloseTo(0.9, 2);
    expect(scan.optimalCubicPoint?.dopantFractionX).toBe(0);
  });

  it("handles cation inversion (r_A <= r_B), custom ions, charge imbalance warnings, and invalid site errors", () => {
    // r_A <= r_B violates A > B perovskite topology
    expect(computeBartelToleranceFactor(1.0, 1.19, 2.2, 1)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(computeBartelPerovskiteProbability(Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeBartelPerovskiteProbability(BARTEL_STABILITY_THRESHOLD)).toBeCloseTo(
      0.5,
      6,
    );

    const inverted = evaluatePerovskiteStability({
      siteA: "Mg2+", // CN=12 fallback 0.89 A
      siteB: "Pb2+", // CN=6 1.19 A -> r_A < r_B
      siteX: "I-",
    });
    expect(inverted.stabilityClass).toBe("non-perovskite");
    expect(inverted.structuralSubregime).toBe(
      "cation-inversion-non-perovskite",
    );

    // Custom ion + intentional formal charge mismatch triggers warning without crashing
    const customOffValence = evaluatePerovskiteStability({
      siteA: { symbol: "CustomA+", radius_A: 2.25, oxidationState: 1 },
      siteB: "Ti4+",
      siteX: "O2-",
    });
    expect(customOffValence.chargeNeutrality.isChargeNeutral).toBe(false);
    expect(customOffValence.chargeNeutrality.netChargePerABX3).toBeCloseTo(-1, 6);
    expect(
      customOffValence.warnings.some((w) => w.includes("not charge-balanced")),
    ).toBe(true);

    // Direct primitive equation helpers and strict validation
    expect(computeGoldschmidtToleranceFactor(1.44, 0.605, 1.4)).toBeCloseTo(
      1.001588,
      5,
    );
    expect(computeOctahedralFactor(0.605, 1.4)).toBeCloseTo(0.432143, 5);
    expect(() =>
      evaluatePerovskiteStability({ siteA: "O2-", siteB: "Ti4+", siteX: "O2-" }),
    ).toThrow(/cannot occupy cation site A/);
    expect(() =>
      evaluatePerovskiteStability({
        siteA: "UnknownIon99+",
        siteB: "Ti4+",
        siteX: "O2-",
      }),
    ).toThrow(/Unknown ion/);
  });
});
