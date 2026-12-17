import { describe, expect, it } from "vitest";
import {
  CHEM21_SOLVENT_CATALOG,
  classifyChem21Solvent,
  evaluateGreenChemistryMetrics,
  formatGreenChemistryReportMarkdown,
} from "./greenChemistryMetrics.js";

describe("ACS GCI / CHEM21 Green Chemistry Metrics Engine", () => {
  it("contains 35+ laboratory solvents in CHEM21 catalog with valid (S, H, E) scores in 1..10", () => {
    expect(CHEM21_SOLVENT_CATALOG.length).toBeGreaterThanOrEqual(35);

    const required25 = [
      "water",
      "EtOH",
      "iPrOH",
      "EtOAc",
      "anisole",
      "MeOH",
      "acetone",
      "2-MeTHF",
      "Cyrene",
      "DMSO",
      "MeCN",
      "toluene",
      "THF",
      "cyclohexane",
      "1,4-dioxane",
      "DCM",
      "DMF",
      "DMAc",
      "NMP",
      "DCE",
      "CHCl3",
      "CCl4",
      "benzene",
      "diethyl ether",
      "hexane",
    ];

    for (const solvent of required25) {
      const classified = classifyChem21Solvent(solvent);
      expect(classified.matched, `Expected "${solvent}" to match CHEM21 catalog`).toBe(true);
      for (const score of classified.sheScores) {
        expect(score).toBeGreaterThanOrEqual(1);
        expect(score).toBeLessThanOrEqual(10);
      }
      expect(classified.recommendedReplacement.length).toBeGreaterThan(3);
    }
  });

  it("classifies CHEM21 recommended solvents (water, EtOH, iPrOH, EtOAc, anisole, Cyrene, acetone)", () => {
    const water = classifyChem21Solvent("water");
    expect(water.tier).toBe("recommended");
    expect(water.sheScores).toEqual([1, 1, 1]);
    expect(water.isHazardousOrRestricted).toBe(false);
    expect(water.greennessScore100).toBe(100);

    const etoac = classifyChem21Solvent("EtOAc");
    expect(etoac.tier).toBe("recommended");
    expect(etoac.isHazardousOrRestricted).toBe(false);
    expect(etoac.greennessScore100).toBeGreaterThanOrEqual(76);

    for (const name of ["EtOH", "iPrOH", "anisole", "Cyrene", "acetone"]) {
      const res = classifyChem21Solvent(name);
      expect(res.tier).toBe("recommended");
      expect(res.isHazardousOrRestricted).toBe(false);
    }
  });

  it("classifies CHEM21 problematic solvents (MeOH, 2-MeTHF, DMSO, MeCN, toluene, THF, cyclohexane)", () => {
    for (const name of ["MeOH", "2-MeTHF", "DMSO", "MeCN", "toluene", "THF", "cyclohexane"]) {
      const res = classifyChem21Solvent(name);
      expect(res.tier).toBe("problematic");
      expect(res.isHazardousOrRestricted).toBe(false);
      expect(res.greenerAlternatives.length).toBeGreaterThan(0);
    }

    // MeOH carries H=7 (H370 specific target organ toxicity) -> replace with EtOH or iPrOH
    const meoh = classifyChem21Solvent("MeOH");
    expect(meoh.healthScore).toBe(7);
    expect(meoh.recommendedReplacement).toMatch(/EtOH|iPrOH/);
  });

  it("classifies CHEM21 hazardous and highly_hazardous solvents (DMF, DMAc, NMP, DCM, 1,4-dioxane, DCE, CHCl3, CCl4, benzene, diethyl ether, hexane)", () => {
    for (const hazardousName of ["DMF", "DMAc", "NMP", "DCM", "1,4-dioxane"]) {
      const res = classifyChem21Solvent(hazardousName);
      expect(res.tier).toBe("hazardous");
      expect(res.isHazardousOrRestricted).toBe(true);
    }

    // Dipolar aprotic reprotoxins (H360D) carry H=9 and recommend Cyrene / Propylene carbonate
    const dmf = classifyChem21Solvent("DMF");
    expect(dmf.healthScore).toBe(9);
    expect(dmf.recommendedReplacement).toMatch(/Cyrene/);

    const dcm = classifyChem21Solvent("DCM");
    expect(dcm.tier).toBe("hazardous");
    expect(dcm.recommendedReplacement).toMatch(/EtOAc/);

    for (const severeName of ["DCE", "CHCl3", "CCl4", "benzene", "diethyl ether", "hexane"]) {
      const res = classifyChem21Solvent(severeName);
      expect(res.tier).toBe("highly_hazardous");
      expect(res.isHazardousOrRestricted).toBe(true);
      expect(res.greennessScore100).toBeLessThanOrEqual(20);
    }

    expect(classifyChem21Solvent("DCE").healthScore).toBe(10);
    expect(classifyChem21Solvent("benzene").healthScore).toBe(10);
    expect(classifyChem21Solvent("diethyl ether").safetyScore).toBe(10);
    expect(classifyChem21Solvent("CCl4").environmentScore).toBe(10);
  });

  it("resolves chemical aliases, Chinese names, CAS numbers, and mixed-solvent worst-case tiers", () => {
    expect(classifyChem21Solvent("CH2Cl2").id).toBe("dcm");
    expect(classifyChem21Solvent("二甲基甲酰胺").id).toBe("dmf");
    expect(classifyChem21Solvent("107-06-2").id).toBe("dce");
    expect(classifyChem21Solvent("solvent-free").tier).toBe("recommended");

    // Binary eluent EtOAc / Hexane (1:4) must inherit the worst-case "highly_hazardous" tier from hexane
    const mixture = classifyChem21Solvent("EtOAc / Hexane (1:4)");
    expect(mixture.matched).toBe(true);
    expect(mixture.tier).toBe("highly_hazardous");
    expect(mixture.isHazardousOrRestricted).toBe(true);
    expect(mixture.mixtureComponents).toEqual(["EtOAc", "Hexane"]);
  });

  it("computes exact Atom Economy (AE) honoring stoichiometric coefficients ν_i", () => {
    // 100% Atom-Economic Diels-Alder: 1,3-butadiene (54.09) + maleic anhydride (98.06) -> adduct (152.15)
    const dielsAlder = evaluateGreenChemistryMetrics({
      reactants: [
        { name: "1,3-Butadiene", molecularWeightGPerMol: 54.09, massG: 0.5409 },
        { name: "Maleic anhydride", molecularWeightGPerMol: 98.06, massG: 0.9806 },
      ],
      product: {
        name: "Cycloadduct",
        molecularWeightGPerMol: 152.15,
        isolatedMassG: 1.4454,
      },
      primarySolvent: "Water",
      solventMassG: 2.0,
    });
    expect(dielsAlder.atomEconomyPercent).toBeCloseTo(100.0, 4);

    // Aerobic oxidation: HMF (126.11) + 0.5 O2 (32.00) -> DFF (124.09) + H2O (18.02)
    // AE = 124.09 / (126.11 + 0.5 * 32.00) * 100 = 124.09 / 142.11 * 100 = 87.31968%
    const aerobicHmf = evaluateGreenChemistryMetrics({
      reactants: [
        { name: "HMF", molecularWeightGPerMol: 126.11, stoichiometricCoeff: 1, massMg: 126.11 },
        { name: "O2", molecularWeightGPerMol: 32.0, stoichiometricCoeff: 0.5, massMg: 16.0 },
      ],
      product: {
        name: "DFF",
        molecularWeightGPerMol: 124.09,
        isolatedMassMg: 118.0,
      },
      primarySolvent: "EtOAc",
      solventMassMg: 1200,
    });
    expect(aerobicHmf.atomEconomyPercent).toBeCloseTo((124.09 / 142.11) * 100, 4);
  });

  it("computes exact Reaction Mass Efficiency (RME) and Optimum Efficiency (OE = RME / AE * 100%)", () => {
    // Reactants charged with 1.5 eq excess on reactant B:
    // A: MW 100, 1.00 g (10 mmol); B: MW 50, 0.75 g (15 mmol, 1.5 eq) -> total reactant mass = 1.75 g
    // Product: MW 132 (AE = 132 / 150 * 100 = 88.0%), isolated 1.188 g (90% molar yield)
    // RME = 1.188 / 1.75 * 100 = 67.885714%
    // OE = (67.885714 / 88.0) * 100 = 77.142857%
    const result = evaluateGreenChemistryMetrics({
      reactants: [
        { name: "Substrate A", molecularWeightGPerMol: 100, stoichiometricCoeff: 1, massG: 1.0 },
        { name: "Reagent B (1.5 eq)", molecularWeightGPerMol: 50, stoichiometricCoeff: 1, massG: 0.75 },
      ],
      product: {
        name: "Product P",
        molecularWeightGPerMol: 132,
        isolatedMassG: 1.188,
      },
      primarySolvent: "EtOH",
      solventMassG: 4.0,
    });

    expect(result.atomEconomyPercent).toBeCloseTo(88.0, 5);
    expect(result.reactionMassEfficiencyPercent).toBeCloseTo((1.188 / 1.75) * 100, 5);
    expect(result.optimumEfficiencyPercent).toBeCloseTo(
      (result.reactionMassEfficiencyPercent / result.atomEconomyPercent) * 100,
      5,
    );
  });

  it("strictly satisfies PMI === eFactorComplete + 1 across diverse mass scales", () => {
    const scales = [
      { reactantMassG: 0.315, solventMassG: 3.412, waterMassG: 5.109, productMassG: 0.247 },
      { reactantMassG: 2.5, solventMassG: 12.0, waterMassG: 0, productMassG: 2.1 },
      { reactantMassG: 10.0, solventMassG: 0, waterMassG: 0, productMassG: 3.0 },
    ];

    for (const s of scales) {
      const res = evaluateGreenChemistryMetrics({
        reactants: [{ name: "Sub", molecularWeightGPerMol: 150, massG: s.reactantMassG }],
        product: { molecularWeightGPerMol: 150, isolatedMassG: s.productMassG },
        primarySolvent: "EtOAc",
        solventMassG: s.solventMassG,
        waterMassG: s.waterMassG,
      });

      const totalMass = s.reactantMassG + s.solventMassG + s.waterMassG;
      expect(res.eFactorComplete).toBeCloseTo((totalMass - s.productMassG) / s.productMassG, 10);
      expect(res.processMassIntensity).toBeCloseTo(totalMass / s.productMassG, 10);
      // Strict floating-point algebraic identity required by ACS GCI / CHEM21 definition
      expect(res.processMassIntensity).toBe(res.eFactorComplete + 1);
    }
  });

  it("distinguishes Simple E-Factor (sEF) from Complete E-Factor (cEF) when excluding solvents and water", () => {
    // Reactants: 1.0 g, Catalyst: 0.05 g, Organic solvent: 8.0 g, Workup water: 10.0 g, Product: 0.70 g
    // Total inputs = 19.05 g -> cEF = (19.05 - 0.70) / 0.70 = 26.214286, PMI = 27.214286
    // Default sEF (excluding water AND solvents): simple inputs = 1.05 g -> sEF = (1.05 - 0.70) / 0.70 = 0.50
    const baseInput = {
      reactants: [{ name: "Substrate", molecularWeightGPerMol: 120, massG: 1.0 }],
      product: { molecularWeightGPerMol: 100, isolatedMassG: 0.7 },
      primarySolvent: "iPrOH",
      solventMassG: 8.0,
      waterMassG: 10.0,
      auxiliaries: [{ name: "CuOx/CeO2", role: "catalyst" as const, massG: 0.05 }],
    };

    const excludingSolvents = evaluateGreenChemistryMetrics({
      ...baseInput,
      excludeSolventsFromSimpleEFactor: true,
    });
    expect(excludingSolvents.eFactorSimple).toBeCloseTo((1.05 - 0.7) / 0.7, 6);
    expect(excludingSolvents.eFactorComplete).toBeCloseTo((19.05 - 0.7) / 0.7, 6);

    // When excludeSolventsFromSimpleEFactor is false, only water (10.0 g) is excluded (simple inputs = 9.05 g)
    const keepingSolvents = evaluateGreenChemistryMetrics({
      ...baseInput,
      excludeSolventsFromSimpleEFactor: false,
    });
    expect(keepingSolvents.eFactorSimple).toBeCloseTo((9.05 - 0.7) / 0.7, 6);
    expect(keepingSolvents.eFactorComplete).toBeCloseTo(excludingSolvents.eFactorComplete, 10);
  });

  it("computes bounded 5-axis radarScores (0..100) and awards A+/A to green protocols vs D to wasteful hazardous protocols", () => {
    const greenProtocol = evaluateGreenChemistryMetrics({
      reactionTitle: "On-Water Catalytic Oxidation",
      reactants: [
        { name: "HMF", molecularWeightGPerMol: 126.11, massMg: 252.2 },
        { name: "O2", molecularWeightGPerMol: 32.0, stoichiometricCoeff: 0.5, massMg: 32.0 },
      ],
      product: { name: "DFF", molecularWeightGPerMol: 124.09, isolatedMassMg: 236.0 },
      primarySolvent: "water",
      solventVolumeMl: 0.8,
      conditions: { temperatureC: 35, timeHours: 3, heatingMode: "photochemical_led" },
      catalystProfile: {
        mode: "earth_abundant_heterogeneous",
        loadingMolPercent: 1.0,
        recyclable: true,
      },
    });

    const legacyProtocol = evaluateGreenChemistryMetrics({
      reactionTitle: "Classical Stoichiometric Coupling in DMF",
      reactants: [
        { name: "Acid", molecularWeightGPerMol: 122.12, massMg: 122.1 },
        { name: "Amine", molecularWeightGPerMol: 107.15, massMg: 140.0 },
        { name: "HATU", molecularWeightGPerMol: 380.23, massMg: 490.0 },
      ],
      product: { name: "Amide", molecularWeightGPerMol: 211.26, isolatedMassMg: 150.0 },
      primarySolvent: "DMF",
      solventVolumeMl: 12.0,
      waterMassMg: 20000,
      conditions: { temperatureC: 135, timeHours: 24, heatingMode: "reflux" },
      catalystProfile: { mode: "stoichiometric_activating_reagent" },
    });

    for (const scores of [greenProtocol.radarScores, legacyProtocol.radarScores]) {
      for (const val of Object.values(scores)) {
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(100);
      }
    }

    expect(["A+", "A"]).toContain(greenProtocol.grade);
    expect(legacyProtocol.grade).toBe("D");
    expect(greenProtocol.overallScore100).toBeGreaterThan(legacyProtocol.overallScore100 + 40);
  });

  it("enforces CHEM21 EHS grade ceiling so reactions in highly_hazardous DCE or benzene cannot exceed grade C", () => {
    const highYieldInBenzene = evaluateGreenChemistryMetrics({
      reactants: [
        { name: "Diene", molecularWeightGPerMol: 68.07, massG: 0.68 },
        { name: "Dienophile", molecularWeightGPerMol: 98.1, massG: 0.98 },
      ],
      product: { molecularWeightGPerMol: 166.17, isolatedMassG: 1.62 },
      primarySolvent: "benzene",
      solventMassG: 0.5,
      conditions: { temperatureC: 25, timeHours: 1 },
      catalystProfile: { mode: "catalyst_free" },
    });

    expect(["C", "D"]).toContain(highYieldInBenzene.grade);
    expect(highYieldInBenzene.warnings.some((w) => /Benzene/i.test(w))).toBe(true);
  });

  it("generates a complete Markdown green chemistry assessment report with formulas, CHEM21 scores, and mass inventory", () => {
    const evaluation = evaluateGreenChemistryMetrics({
      reactionTitle: "HMF to DFF in DCM (Baseline)",
      reactants: [
        { name: "HMF", molecularWeightGPerMol: 126.11, massMg: 126.1 },
        { name: "O2", molecularWeightGPerMol: 32.0, stoichiometricCoeff: 0.5, massMg: 16.0 },
      ],
      product: { name: "DFF", molecularWeightGPerMol: 124.09, isolatedMassMg: 110.0 },
      primarySolvent: "DCM",
      solventVolumeMl: 5.0,
    });

    const markdown = formatGreenChemistryReportMarkdown(evaluation);
    expect(markdown).toContain("# ACS GCI / CHEM21 Green Chemistry Assessment Report");
    expect(markdown).toContain("Atom Economy (AE)");
    expect(markdown).toContain("Process Mass Intensity (PMI)");
    expect(markdown).toContain("DCM");
    expect(markdown).toContain("EtOAc");
    expect(markdown).toContain("S = 1");
    expect(markdown).toContain("H = 7");
  });
});
