import { describe, expect, it } from "vitest";
import {
  balanceChemicalEquation,
  buildStoichiometryMatrix,
  parseChemicalSpeciesFormula,
  parseReactionEquationString,
  solveIntegerNullspace,
} from "./algebraicRedoxBalancer.js";

describe("algebraicRedoxBalancer exact rational nullspace & redox engine", () => {
  it("balances classic permanganate + iron(II) acidic ionic redox and verifies A * v = 0", () => {
    const res = balanceChemicalEquation(
      "MnO4- + Fe2+ + H+ -> Mn2+ + Fe3+ + H2O",
    );

    expect(res.balancedEquation).toBe(
      "MnO4- + 5 Fe2+ + 8 H+ -> Mn2+ + 5 Fe3+ + 4 H2O",
    );
    expect(res.reactantCoefficients).toEqual([1, 5, 8]);
    expect(res.productCoefficients).toEqual([1, 5, 4]);
    expect(res.allCoefficients).toEqual([1, 5, 8, 1, 5, 4]);

    // Verify stoichiometry matrix dimensions, rank, nullity, and exact A * v = 0
    expect(res.stoichiometryMatrix.rowLabels).toEqual([
      "Mn",
      "O",
      "Fe",
      "H",
      "charge",
    ]);
    expect(res.stoichiometryMatrix.rank).toBe(5);
    expect(res.stoichiometryMatrix.nullity).toBe(1);
    for (const row of res.stoichiometryMatrix.matrix) {
      const dot = row.reduce(
        (acc, val, idx) => acc + val * res.allCoefficients[idx],
        0,
      );
      expect(dot).toBe(0);
    }

    expect(res.netReactantCharge).toBe(17);
    expect(res.netProductCharge).toBe(17);
    expect(res.isChargeBalanced).toBe(true);
    expect(res.isRedox).toBe(true);
    expect(res.isHalfReaction).toBe(false);
    expect(res.oxidizingAgents).toEqual(["MnO4-"]);
    expect(res.reducingAgents).toEqual(["Fe2+"]);
    expect(res.electronsTransferred).toBe(5);
  });

  it("auto-completes H+ and H2O in acidic medium for skeletal dichromate oxidation of ethanol", () => {
    const res = balanceChemicalEquation(
      "Cr2O7^2- + C2H5OH -> Cr3+ + CH3COOH",
      { medium: "acidic" },
    );

    expect(res.balancedEquation).toBe(
      "2 Cr2O7^2- + 3 C2H5OH + 16 H+ -> 4 Cr3+ + 3 CH3COOH + 11 H2O",
    );
    expect(res.reactantCoefficients).toEqual([2, 3, 16]);
    expect(res.productCoefficients).toEqual([4, 3, 11]);
    expect(res.reactants[2].formula).toBe("H+");
    expect(res.reactants[2].autoCompletedByMedium).toBe(true);
    expect(res.products[2].formula).toBe("H2O");
    expect(res.products[2].autoCompletedByMedium).toBe(true);

    // Cr(+6 -> +3) x 4 = 12 e-; C(-2 -> 0) x 6 = 12 e-
    expect(res.oxidizingAgents).toEqual(["Cr2O7^2-"]);
    expect(res.reducingAgents).toEqual(["C2H5OH"]);
    expect(res.electronsTransferred).toBe(12);
    expect(res.netReactantCharge).toBe(12);
    expect(res.netProductCharge).toBe(12);
  });

  it("auto-completes OH- and H2O on the correct sides in basic aqueous medium", () => {
    const permanganateIodide = balanceChemicalEquation(
      "MnO4- + I- -> MnO2 + IO3-",
      { medium: "basic" },
    );
    expect(permanganateIodide.balancedEquation).toBe(
      "2 MnO4- + I- + H2O -> 2 MnO2 + IO3- + 2 OH-",
    );
    expect(permanganateIodide.oxidizingAgents).toEqual(["MnO4-"]);
    expect(permanganateIodide.reducingAgents).toEqual(["I-"]);
    expect(permanganateIodide.electronsTransferred).toBe(6);
    expect(permanganateIodide.netReactantCharge).toBe(-3);
    expect(permanganateIodide.netProductCharge).toBe(-3);

    const chromiteHypochlorite = balanceChemicalEquation({
      reactants: ["Cr(OH)3", "ClO-"],
      products: ["CrO4^2-", "Cl-"],
      medium: "basic",
    });
    expect(chromiteHypochlorite.balancedEquation).toBe(
      "2 Cr(OH)3 + 3 ClO- + 4 OH- -> 2 CrO4^2- + 3 Cl- + 5 H2O",
    );
    expect(chromiteHypochlorite.oxidizingAgents).toEqual(["ClO-"]);
    expect(chromiteHypochlorite.reducingAgents).toEqual(["Cr(OH)3"]);
    expect(chromiteHypochlorite.electronsTransferred).toBe(6);
  });

  it("handles fractional average carbon oxidation states in organic oxidations without floating-point drift", () => {
    // Toluene (OS_C = -8/7) -> Benzoic acid (OS_C = -2/7) with KMnO4 / H2SO4
    const tolueneOx = balanceChemicalEquation(
      "C7H8 + KMnO4 + H2SO4 -> C7H6O2 + K2SO4 + MnSO4 + H2O",
    );
    expect(tolueneOx.reactantCoefficients).toEqual([5, 6, 9]);
    expect(tolueneOx.productCoefficients).toEqual([5, 3, 6, 14]);
    expect(tolueneOx.reactants[0].exactOxidationStates.C).toBe("-8/7");
    expect(tolueneOx.products[0].exactOxidationStates.C).toBe("-2/7");
    // H2SO4 is pure acid/spectator-sulfate provider, NOT an oxidizing or reducing agent
    expect(tolueneOx.oxidizingAgents).toEqual(["KMnO4"]);
    expect(tolueneOx.reducingAgents).toEqual(["C7H8"]);
    expect(tolueneOx.electronsTransferred).toBe(30);

    // Aerobic oxidation of 5-HMF (C6H6O3, OS_C = 0) to FDCA (C6H4O5, OS_C = +1)
    const hmfOx = balanceChemicalEquation("C6H6O3 + O2 -> C6H4O5 + H2O");
    expect(hmfOx.balancedEquation).toBe(
      "2 C6H6O3 + 3 O2 -> 2 C6H4O5 + 2 H2O",
    );
    expect(hmfOx.oxidizingAgents).toEqual(["O2"]);
    expect(hmfOx.reducingAgents).toEqual(["C6H6O3"]);
    expect(hmfOx.electronsTransferred).toBe(12);
  });

  it("identifies disproportionation, spectator cancellation, and non-crossing comproportionation electrons", () => {
    // Chlorine disproportionation in hot alkali: Cl2 acts as BOTH oxidizing and reducing agent (5 e-)
    const cl2Disp = balanceChemicalEquation("Cl2 -> Cl- + ClO3-", {
      medium: "basic",
    });
    expect(cl2Disp.balancedEquation).toBe(
      "3 Cl2 + 6 OH- -> 5 Cl- + ClO3- + 3 H2O",
    );
    expect(cl2Disp.isDisproportionation).toBe(true);
    expect(cl2Disp.oxidizingAgents).toEqual(["Cl2"]);
    expect(cl2Disp.reducingAgents).toEqual(["Cl2"]);
    expect(cl2Disp.electronsTransferred).toBe(5);

    // Comproportionation with 1 spectator Cl- staying in KCl: 5 e- transferred (not 6!)
    const kclo3Hcl = balanceChemicalEquation(
      "KClO3 + HCl -> KCl + Cl2 + H2O",
    );
    expect(kclo3Hcl.balancedEquation).toBe(
      "KClO3 + 6 HCl -> KCl + 3 Cl2 + 3 H2O",
    );
    expect(kclo3Hcl.isComproportionation).toBe(true);
    expect(kclo3Hcl.oxidizingAgents).toEqual(["KClO3"]);
    expect(kclo3Hcl.reducingAgents).toEqual(["HCl"]);
    expect(kclo3Hcl.electronsTransferred).toBe(5);

    // Partial acid/oxidant reaction: 2 of 4 HNO3 act as spectator NO3- in Cu(NO3)2 -> exact 2 e-
    const cuNitric = balanceChemicalEquation(
      "Cu + HNO3 -> Cu(NO3)2 + NO2 + H2O",
    );
    expect(cuNitric.balancedEquation).toBe(
      "Cu + 4 HNO3 -> Cu(NO3)2 + 2 NO2 + 2 H2O",
    );
    expect(cuNitric.oxidizingAgents).toEqual(["HNO3"]);
    expect(cuNitric.reducingAgents).toEqual(["Cu"]);
    expect(cuNitric.electronsTransferred).toBe(2);

    // Multi-element oxidation inside a single reducing agent: pyrite 4 Fe(+2->+3) + 8 S(-1->+4) = 44 e-
    const pyriteRoast = balanceChemicalEquation("FeS2 + O2 -> Fe2O3 + SO2");
    expect(pyriteRoast.balancedEquation).toBe(
      "4 FeS2 + 11 O2 -> 2 Fe2O3 + 8 SO2",
    );
    expect(pyriteRoast.oxidizingAgents).toEqual(["O2"]);
    expect(pyriteRoast.reducingAgents).toEqual(["FeS2"]);
    expect(pyriteRoast.electronsTransferred).toBe(44);
  });

  it("solves high-coefficient nested coordination-complex redox equations via fraction-free bigint elimination", () => {
    const res = balanceChemicalEquation(
      "[Cr(N2H4CO)6]4[Cr(CN)6]3 + KMnO4 + H2SO4 -> K2Cr2O7 + MnSO4 + CO2 + KNO3 + K2SO4 + H2O",
    );

    expect(res.reactantCoefficients).toEqual([10, 1176, 1399]);
    expect(res.productCoefficients).toEqual([35, 1176, 420, 660, 223, 1879]);
    expect(
      Object.values(res.elementBalanceCheck).every((audit) => audit.balanced),
    ).toBe(true);
    expect(res.oxidizingAgents).toEqual(["KMnO4"]);
    expect(res.reducingAgents).toEqual(["[Cr(N2H4CO)6]4[Cr(CN)6]3"]);
    // 1176 Mn(+7 -> +2) = 1176 * 5 = 5880 electrons
    expect(res.electronsTransferred).toBe(5880);
  });

  it("supports electrochemical half-reactions, complex-ion brackets, Unicode superscripts, and hydrates", () => {
    const halfRxn = balanceChemicalEquation("Cr₂O₇²⁻ + e⁻ -> Cr³⁺", {
      medium: "acidic",
    });
    expect(halfRxn.isHalfReaction).toBe(true);
    expect(halfRxn.reactantCoefficients).toEqual([1, 6, 14]);
    expect(halfRxn.productCoefficients).toEqual([2, 7]);
    expect(halfRxn.electronsTransferred).toBe(6);
    expect(halfRxn.oxidizingAgents).toEqual(["Cr2O7^2-"]);

    const ferrocyanide = balanceChemicalEquation(
      "[Fe(CN)6]4- -> [Fe(CN)6]3- + e-",
    );
    expect(ferrocyanide.isHalfReaction).toBe(true);
    expect(ferrocyanide.reactants[0].oxidationStates.Fe).toBe(2);
    expect(ferrocyanide.products[0].oxidationStates.Fe).toBe(3);
    expect(ferrocyanide.reducingAgents).toEqual(["[Fe(CN)6]4-"]);
    expect(ferrocyanide.electronsTransferred).toBe(1);

    const hydrate = parseChemicalSpeciesFormula("CuSO4·5H2O(s)");
    expect(hydrate.phase).toBe("(s)");
    expect(hydrate.charge).toBe(0);
    expect(hydrate.elements).toEqual({ Cu: 1, S: 1, O: 9, H: 10 });
    expect(hydrate.oxidationStates.Cu).toBe(2);
    expect(hydrate.oxidationStates.S).toBe(6);

    const unspacedEq = parseReactionEquationString(
      "Fe2++MnO4-+H+->Fe3++Mn2++H2O",
    );
    expect(unspacedEq.reactants).toEqual(["Fe2+", "MnO4-", "H+"]);
    expect(unspacedEq.products).toEqual(["Fe3+", "Mn2+", "H2O"]);
  });

  it("classifies non-redox precipitation/metathesis with 0 electrons and computes multi-vector integer nullspaces", () => {
    const metathesis = balanceChemicalEquation(
      "Al2(SO4)3 + Ca(OH)2 -> Al(OH)3 + CaSO4",
    );
    expect(metathesis.balancedEquation).toBe(
      "Al2(SO4)3 + 3 Ca(OH)2 -> 2 Al(OH)3 + 3 CaSO4",
    );
    expect(metathesis.isRedox).toBe(false);
    expect(metathesis.electronsTransferred).toBe(0);
    expect(metathesis.oxidizingAgents).toEqual([]);
    expect(metathesis.reducingAgents).toEqual([]);

    // Multi-dimensional nullspace test (2x4 matrix of rank 2 -> nullity 2)
    const A = [
      [2, -1, 0, -1],
      [0, 2, -1, -2],
    ];
    const ns = solveIntegerNullspace(A);
    expect(ns.rank).toBe(2);
    expect(ns.nullity).toBe(2);
    expect(ns.basis).toHaveLength(2);
    for (const vec of ns.basis) {
      for (const row of A) {
        const dot = row.reduce((s, a, idx) => s + a * vec[idx], 0);
        expect(dot).toBe(0);
      }
    }
  });

  it("rejects impossible equations, underdetermined multi-pathway reactions, and malformed formulas", () => {
    // Missing O and H without acidic/basic medium enabled
    expect(() =>
      balanceChemicalEquation("MnO4- + Fe2+ -> Mn2+ + Fe3+"),
    ).toThrow(/acidic|basic|element mismatch/i);

    // Classic 2-pathway underdetermined system: KMnO4+H2O2 redox + H2O2 self-decomposition (nullity = 2)
    const multiPathMatrix = buildStoichiometryMatrix(
      ["KMnO4", "H2O2", "H2SO4"],
      ["K2SO4", "MnSO4", "O2", "H2O"],
    );
    expect(multiPathMatrix.nullity).toBe(2);
    expect(() =>
      balanceChemicalEquation(
        "KMnO4 + H2O2 + H2SO4 -> K2SO4 + MnSO4 + O2 + H2O",
      ),
    ).toThrow(/Underdetermined.*nullity = 2/i);

    // Invalid element symbol & unclosed bracket
    expect(() => parseChemicalSpeciesFormula("Mno4-")).toThrow(
      /Unknown chemical element|Unexpected character/i,
    );
    expect(() => parseChemicalSpeciesFormula("Ca(OH2")).toThrow(
      /Missing closing bracket/i,
    );
  });
});
