import { describe, expect, it } from "vitest";
import {
  evaluateAdme,
  evaluateAdmeFromGraph,
  evaluateAdmeFromSmiles,
  parseSmilesToAdmeGraph,
  type AdmeMolecularGraphInput,
} from "./admeLipinskiTpsaLogp.js";

describe("admeLipinskiTpsaLogp — Medicinal Chemistry ADME, Ertl TPSA, Wildman-Crippen cLogP & Bickerton QED", () => {
  it("evaluates Aspirin identically from aromatic and Kekule SMILES", () => {
    const aromatic = evaluateAdmeFromSmiles("CC(=O)Oc1ccccc1C(=O)O");
    const kekule = evaluateAdmeFromSmiles("CC(=O)OC1=CC=CC=C1C(=O)O");

    expect(aromatic.formula).toBe("C9H8O4");
    expect(aromatic.mw).toBeCloseTo(180.159, 2);
    expect(aromatic.exactMass).toBeCloseTo(180.042259, 5);
    expect(aromatic.heavyAtomCount).toBe(13);
    expect(aromatic.ringCount).toBe(1);
    expect(aromatic.aromaticRingCount).toBe(1);
    expect(aromatic.fractionCsp3).toBeCloseTo(1 / 9, 4);
    expect(aromatic.hbd).toBe(1);
    expect(aromatic.hba).toBe(4);
    expect(aromatic.rotatableBonds).toBe(3);
    expect(aromatic.tpsa).toBeCloseTo(63.6, 2);
    expect(aromatic.cLogP).toBeCloseTo(1.3102, 2);
    expect(aromatic.lipinski.strictPasses).toBe(true);
    expect(aromatic.lipinski.violations).toBe(0);
    expect(aromatic.veber.passes).toBe(true);
    expect(aromatic.qed).toBeGreaterThan(0.55);
    expect(aromatic.qed).toBeLessThanOrEqual(1);

    // Kekule perception must yield identical descriptors
    expect(kekule).toEqual(aromatic);
  });

  it("evaluates Paracetamol, Ibuprofen, and Caffeine against Veber amide/ring rules and Ertl TPSA", () => {
    const paracetamol = evaluateAdmeFromSmiles("CC(=O)Nc1ccc(O)cc1");
    expect(paracetamol.formula).toBe("C8H9NO2");
    expect(paracetamol.hbd).toBe(2);
    expect(paracetamol.hba).toBe(3);
    // Amide nitrogen lone pair is delocalized into C=O, leaving 2 pharmacophore acceptors
    expect(paracetamol.acceptorAtomCount).toBe(2);
    // Amide C(=O)-NH bond is excluded by Veber (2002); only NH-aryl bond is rotatable
    expect(paracetamol.rotatableBonds).toBe(1);
    expect(paracetamol.tpsa).toBeCloseTo(49.33, 2);

    const ibuprofen = evaluateAdmeFromSmiles("CC(C)Cc1ccc(C(C)C(=O)O)cc1");
    expect(ibuprofen.formula).toBe("C13H18O2");
    expect(ibuprofen.mw).toBeCloseTo(206.285, 2);
    expect(ibuprofen.hbd).toBe(1);
    expect(ibuprofen.hba).toBe(2);
    expect(ibuprofen.rotatableBonds).toBe(4);
    expect(ibuprofen.tpsa).toBeCloseTo(37.3, 2);
    expect(ibuprofen.cLogP).toBeGreaterThan(2.8);
    expect(ibuprofen.cLogP).toBeLessThan(3.8);
    expect(ibuprofen.qed).toBeGreaterThan(0.75);
    expect(ibuprofen.qedClass).toBe("attractive");

    const caffeine = evaluateAdmeFromSmiles("Cn1cnc2c1c(=O)n(C)c(=O)n2C");
    expect(caffeine.formula).toBe("C8H10N4O2");
    expect(caffeine.hbd).toBe(0);
    expect(caffeine.hba).toBe(6);
    expect(caffeine.acceptorAtomCount).toBe(3);
    expect(caffeine.rotatableBonds).toBe(0);
    expect(caffeine.aromaticRingCount).toBe(2);
    expect(caffeine.tpsa).toBeCloseTo(61.82, 2);
  });

  it("computes exact Ertl (2000) Table 1 TPSA across nitro, nitrile, epoxide, and sulfonamide S/P toggle", () => {
    // Nitrobenzene: [N+](=O)[O-] = 3.01 + 17.07 + 23.06 = 43.14 A^2
    const nitrobenzene = evaluateAdmeFromSmiles("c1ccccc1[N+](=O)[O-]");
    expect(nitrobenzene.tpsa).toBeCloseTo(43.14, 2);
    expect(nitrobenzene.structuralAlerts).toContain("nitro_group");

    // Benzonitrile (Ph-C#N -> 0 rotB) & Phenylacetonitrile (Ph-CH2-C#N -> 1 rotB, sp CH2-CN excluded)
    const benzonitrile = evaluateAdmeFromSmiles("c1ccccc1C#N");
    expect(benzonitrile.tpsa).toBeCloseTo(23.79, 2);
    expect(benzonitrile.rotatableBonds).toBe(0);
    const phenylacetonitrile = evaluateAdmeFromSmiles("c1ccccc1CC#N");
    expect(phenylacetonitrile.tpsa).toBeCloseTo(23.79, 2);
    expect(phenylacetonitrile.rotatableBonds).toBe(1);

    // Styrene oxide: 3-membered epoxide O = 12.53 A^2 (vs 9.23 A^2 acyclic ether)
    const styreneOxide = evaluateAdmeFromSmiles("c1ccccc1C2CO2");
    expect(styreneOxide.tpsa).toBeCloseTo(12.53, 2);
    expect(styreneOxide.structuralAlerts).toContain("epoxide_aziridine");

    // Sulfanilamide: 2 x -NH2 (2 * 26.02) + 2 x =O (2 * 17.07) = 86.18 A^2; + S(=O)2 (8.38) = 94.56 A^2
    const sulfanilamideDefault = evaluateAdmeFromSmiles("Nc1ccc(S(=O)(=O)N)cc1");
    expect(sulfanilamideDefault.hbd).toBe(4); // 4 N-H hydrogens (OH/NH sum)
    expect(sulfanilamideDefault.donorAtomCount).toBe(2); // 2 -NH2 donor heavy atoms
    expect(sulfanilamideDefault.tpsa).toBeCloseTo(86.18, 2);
    expect(sulfanilamideDefault.tpsaWithSP).toBeCloseTo(94.56, 2);

    const sulfanilamideSP = evaluateAdmeFromSmiles("Nc1ccc(S(=O)(=O)N)cc1", {
      includeSulfurPhosphorusInTpsa: true,
    });
    expect(sulfanilamideSP.tpsa).toBeCloseTo(94.56, 2);
  });

  it("matches Wildman-Crippen (1999) reference cLogP anchors and monotonic homologous increments", () => {
    expect(evaluateAdmeFromSmiles("CCO").cLogP).toBeCloseTo(-0.0014, 4);
    expect(evaluateAdmeFromSmiles("c1ccccc1").cLogP).toBeCloseTo(1.6866, 4);
    expect(evaluateAdmeFromSmiles("c1ccncc1").cLogP).toBeCloseTo(1.0816, 4);
    expect(evaluateAdmeFromSmiles("c1ccccc1C(=O)O").cLogP).toBeCloseTo(1.3848, 4);
    expect(evaluateAdmeFromSmiles("CCOCC").cLogP).toBeCloseTo(1.0428, 4);
    expect(evaluateAdmeFromSmiles("c1ccsc1").cLogP).toBeCloseTo(1.7481, 4);

    const alcohols = ["CCO", "CCCO", "CCCCO", "CCCCCO", "CCCCCCO"].map(
      (smi) => evaluateAdmeFromSmiles(smi).cLogP
    );
    for (let i = 1; i < alcohols.length; i++) {
      // Each sp3 CH2 (C1 + 2*H1 = 0.1441 + 0.2460 = +0.3901) increases cLogP by +0.3901
      expect(alcohols[i] - alcohols[i - 1]).toBeCloseTo(0.3901, 4);
    }
  });

  it("flags Lipinski Rule-of-Five (1-violation tolerance vs multi-violation) and Veber violations", () => {
    // DDT: MW = 354.48 (<= 500), HBD = 0, HBA = 0, cLogP > 5 -> exactly 1 Lipinski violation
    const ddt = evaluateAdmeFromSmiles("Clc1ccc(cc1)C(c2ccc(Cl)cc2)C(Cl)(Cl)Cl");
    expect(ddt.cLogP).toBeGreaterThan(5);
    expect(ddt.lipinski.violations).toBe(1);
    expect(ddt.lipinski.violatedCriteria).toEqual(["cLogP > 5"]);
    expect(ddt.lipinski.passes).toBe(true); // Canonical Lipinski allows <= 1 violation
    expect(ddt.lipinski.strictPasses).toBe(false);

    // Large polar flexible poly-peptide chain violating MW > 500, HBD > 5, HBA > 10, RotB > 10, TPSA > 140
    const heptaGlySer = evaluateAdmeFromSmiles(
      "NCC(=O)NC(CO)C(=O)NC(CO)C(=O)NC(CO)C(=O)NC(CO)C(=O)NC(CO)C(=O)NC(CO)C(=O)O"
    );
    expect(heptaGlySer.mw).toBeGreaterThan(500);
    expect(heptaGlySer.hbd).toBeGreaterThan(5);
    expect(heptaGlySer.hba).toBeGreaterThan(10);
    expect(heptaGlySer.rotatableBonds).toBeGreaterThan(10);
    expect(heptaGlySer.tpsa).toBeGreaterThan(140);
    expect(heptaGlySer.lipinski.passes).toBe(false);
    expect(heptaGlySer.lipinski.violations).toBe(3);
    expect(heptaGlySer.veber.passes).toBe(false);
    expect(heptaGlySer.veber.violations).toBe(2);
    expect(heptaGlySer.qed).toBeLessThan(0.2);
    expect(heptaGlySer.qedClass).toBe("unattractive");
  });

  it("distinguishes biphenyl inter-ring single bonds and fluorene vs carbazole fused aromaticity", () => {
    const biphenylImplicit = evaluateAdmeFromSmiles("c1ccccc1c2ccccc2");
    const biphenylExplicit = evaluateAdmeFromSmiles("c1ccccc1-c2ccccc2");
    expect(biphenylImplicit.formula).toBe("C12H10");
    expect(biphenylImplicit.ringCount).toBe(2);
    expect(biphenylImplicit.aromaticRingCount).toBe(2);
    expect(biphenylImplicit.rotatableBonds).toBe(1);
    expect(biphenylImplicit).toEqual(biphenylExplicit);

    // Fluorene has 3 rings total, but central cyclopentadiene-like CH2 ring is non-aromatic -> 2 aromatic rings
    const fluorene = parseSmilesToAdmeGraph("c1ccc2c(c1)Cc3ccccc23");
    expect(fluorene.formula).toBe("C13H10");
    expect(fluorene.ringCount).toBe(3);
    expect(fluorene.aromaticRingCount).toBe(2);

    // Carbazole central [nH] ring satisfies Huckel 6-pi -> all 3 rings are aromatic
    const carbazole = evaluateAdmeFromSmiles("c1ccc2c(c1)[nH]c3ccccc23");
    expect(carbazole.formula).toBe("C12H9N");
    expect(carbazole.ringCount).toBe(3);
    expect(carbazole.aromaticRingCount).toBe(3);
    expect(carbazole.tpsa).toBeCloseTo(15.79, 2);
  });

  it("evaluates pre-parsed molecular graphs with custom atom IDs and isotopic [2H] deuterium nodes", () => {
    // Ethanol graph with non-sequential atom IDs (10, 20, 30)
    const ethanolGraph: AdmeMolecularGraphInput = {
      atoms: [
        { id: 10, symbol: "C" },
        { id: 20, symbol: "C" },
        { id: 30, symbol: "O" },
      ],
      bonds: [
        { from: 10, to: 20, order: 1 },
        { from: 20, to: 30, order: 1 },
      ],
    };
    const fromGraph = evaluateAdmeFromGraph(ethanolGraph);
    const fromSmiles = evaluateAdme("CCO");
    expect(fromGraph).toEqual(fromSmiles);

    // Deuterated ethanol-OD: CCO[2H] -> same heavy-atom topology & TPSA, shifted monoisotopic exact mass
    const deuterated = evaluateAdmeFromSmiles("CCO[2H]");
    expect(deuterated.formula).toBe("C2H6O");
    expect(deuterated.heavyAtomCount).toBe(3);
    expect(deuterated.hbd).toBe(1);
    expect(deuterated.tpsa).toBeCloseTo(20.23, 2);
    expect(deuterated.exactMass - fromSmiles.exactMass).toBeCloseTo(
      2.014101778 - 1.007825032,
      5
    );
  });

  it("supports salt counterion desalting and penalizes reactive structural alerts in Bickerton QED", () => {
    const sodiumAspirinateSalt = "[Na+].[O-]C(=O)c1ccccc1OC(=O)C";
    const salted = evaluateAdmeFromSmiles(sodiumAspirinateSalt, { desalt: false });
    const desalted = evaluateAdmeFromSmiles(sodiumAspirinateSalt, { desalt: true });

    expect(salted.formula).toBe("C9H7NaO4");
    expect(salted.heavyAtomCount).toBe(14);
    expect(desalted.formula).toBe("C9H7O4-");
    expect(desalted.heavyAtomCount).toBe(13);

    // Acryloyl chloride (CH2=CH-C(=O)Cl) carries both michael_acceptor and acyl_halide alerts
    const acryloylChloride = evaluateAdmeFromSmiles("C=CC(=O)Cl");
    const propionamide = evaluateAdmeFromSmiles("CCC(=O)NCC");
    expect(acryloylChloride.structuralAlerts).toContain("acyl_halide");
    expect(acryloylChloride.structuralAlerts).toContain("michael_acceptor");
    expect(propionamide.structuralAlerts).toEqual([]);
    expect(acryloylChloride.qedComponents.structuralAlerts).toBeLessThan(
      propionamide.qedComponents.structuralAlerts
    );
    expect(acryloylChloride.qed).toBeLessThan(propionamide.qed);
  });

  it("throws descriptive errors on malformed SMILES or invalid molecular graphs", () => {
    expect(() => evaluateAdmeFromSmiles("")).toThrow(/empty/i);
    expect(() => evaluateAdmeFromSmiles("CC(O")).toThrow(/unclosed/i);
    expect(() => evaluateAdmeFromSmiles("c1ccccc")).toThrow(/ring closure/i);
    expect(() => evaluateAdmeFromSmiles("[C@H")).toThrow(/unclosed/i);
    expect(() => evaluateAdmeFromSmiles("C=1CCCCC-1")).toThrow(/conflicting bond/i);
    expect(() =>
      evaluateAdmeFromGraph({
        atoms: [{ id: 1, symbol: "C" }],
        bonds: [{ from: 1, to: 1, order: 1 }],
      })
    ).toThrow(/self-loop/i);
  });
});
