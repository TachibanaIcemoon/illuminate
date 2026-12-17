import { describe, expect, it } from "vitest";
import {
  computeStoichiometryWeighingSheet,
  EXOTHERMIC_SCALE_UP_WARNING,
  formatWeighingSheetCsv,
  formatWeighingSheetMarkdown,
  MICRO_WEIGHING_WARNING,
  ULTRA_MICRO_PIPETTING_WARNING,
  UTF8_BOM,
} from "./stoichiometryWeighing.js";

describe("stoichiometryWeighing scientific bench engine", () => {
  it("computes default 1.0 eq limiting substrate mass with purity correction in (0, 100]", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.0,
      reagents: [
        {
          name: "5-Hydroxymethylfurfural (HMF)",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
          purityPercent: 95,
        },
      ],
    });

    expect(sheet.scaleMultiplier).toBe(1);
    expect(sheet.effectiveScaleMmol).toBe(1);
    expect(sheet.rows).toHaveLength(1);

    const hmf = sheet.rows[0];
    expect(hmf.equivalents).toBe(1);
    expect(hmf.molPercent).toBe(100);
    expect(hmf.targetMmol).toBe(1);
    expect(hmf.pureMassMg).toBe(126.11);
    expect(hmf.weighMassMg).toBeCloseTo(126.11 / 0.95, 8);
    expect(hmf.dispenseVolumeUl).toBeUndefined();
    expect(hmf.dispenseVolumeMl).toBeUndefined();
    expect(hmf.warnings).toEqual([]);
  });

  it("converts purity-corrected neat liquid mass (mg) to dispense volume (uL & mL) via density (g/mL)", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.0,
      reagents: [
        {
          name: "Bromobenzene",
          role: "limiting_substrate",
          phase: "neat_liquid",
          molecularWeightGPerMol: 157.01,
          purityPercent: 99,
          densityGPerMl: 1.495,
        },
        {
          name: "Triethylamine (Et3N)",
          role: "base_additive",
          phase: "neat_liquid",
          equivalents: 1.5,
          molecularWeightGPerMol: 101.19,
          purityPercent: 99,
          densityGPerMl: 0.726,
        },
        {
          name: "Aniline (exact ratio check)",
          role: "reactant",
          phase: "neat_liquid",
          equivalents: 1.0,
          molecularWeightGPerMol: 100.0,
          purityPercent: 80,
          densityGPerMl: 1.25,
        },
      ],
    });

    const [bromobenzene, et3n, exactLiquid] = sheet.rows;

    const expectedBromobenzeneWeighMg = 157.01 / 0.99;
    expect(bromobenzene.weighMassMg).toBeCloseTo(expectedBromobenzeneWeighMg, 8);
    expect(bromobenzene.dispenseVolumeUl).toBeCloseTo(
      expectedBromobenzeneWeighMg / 1.495,
      8,
    );
    expect(bromobenzene.dispenseVolumeMl).toBeCloseTo(
      expectedBromobenzeneWeighMg / 1.495 / 1000,
      8,
    );

    const expectedEt3nPureMg = 1.5 * 101.19;
    const expectedEt3nWeighMg = expectedEt3nPureMg / 0.99;
    expect(et3n.targetMmol).toBe(1.5);
    expect(et3n.pureMassMg).toBeCloseTo(expectedEt3nPureMg, 8);
    expect(et3n.weighMassMg).toBeCloseTo(expectedEt3nWeighMg, 8);
    expect(et3n.dispenseVolumeUl).toBeCloseTo(expectedEt3nWeighMg / 0.726, 8);
    expect(et3n.dispenseVolumeMl).toBeCloseTo(
      expectedEt3nWeighMg / 0.726 / 1000,
      8,
    );

    // 1.0 mmol * 100 g/mol = 100 mg pure -> / 0.80 = 125 mg commercial -> / 1.25 g/mL = 100 uL = 0.1 mL
    expect(exactLiquid.pureMassMg).toBe(100);
    expect(exactLiquid.weighMassMg).toBe(125);
    expect(exactLiquid.dispenseVolumeUl).toBe(100);
    expect(exactLiquid.dispenseVolumeMl).toBe(0.1);
  });

  it("computes catalyst and ligand mol% stock-solution dispensing volumes from molarityMolPerL without false micro-weighing warnings", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 0.5,
      reagents: [
        {
          name: "Aryl Chloride",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 140.57,
        },
        {
          name: "Pd(OAc)2 (0.025 M in THF)",
          role: "catalyst",
          phase: "stock_solution",
          molPercent: 1.0,
          molecularWeightGPerMol: 224.51,
          molarityMolPerL: 0.025,
        },
        {
          name: "XPhos (0.05 M in THF)",
          role: "ligand",
          phase: "stock_solution",
          molPercent: 2.5,
          molarityMolPerL: 0.05,
        },
      ],
    });

    const [, pdStock, ligandStock] = sheet.rows;

    // 0.5 mmol * 1.0 mol% = 0.005 mmol; 0.005 mmol / 0.025 M = 0.2 mL = 200 uL
    expect(pdStock.equivalents).toBe(0.01);
    expect(pdStock.molPercent).toBe(1);
    expect(pdStock.targetMmol).toBe(0.005);
    expect(pdStock.pureMassMg).toBeCloseTo(0.005 * 224.51, 6); // 1.12255 mg active Pd(OAc)2
    expect(pdStock.weighMassMg).toBeUndefined();
    expect(pdStock.dispenseVolumeMl).toBe(0.2);
    expect(pdStock.dispenseVolumeUl).toBe(200);
    expect(pdStock.warnings).toEqual([]);

    // 0.5 mmol * 2.5 mol% = 0.0125 mmol; 0.0125 / 0.05 M = 0.25 mL = 250 uL (works even without MW)
    expect(ligandStock.equivalents).toBe(0.025);
    expect(ligandStock.targetMmol).toBe(0.0125);
    expect(ligandStock.dispenseVolumeMl).toBe(0.25);
    expect(ligandStock.dispenseVolumeUl).toBe(250);
    expect(ligandStock.warnings).toEqual([]);
  });

  it("supports stock-solution dispensing specified via mass concentration (concentrationMgPerMl)", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.0,
      reagents: [
        {
          name: "Substrate",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 150,
        },
        {
          name: "CuBr2 stock (5.0 mg/mL in MeCN)",
          role: "catalyst",
          phase: "stock_solution",
          molPercent: 2.0,
          molecularWeightGPerMol: 223.35,
          purityPercent: 98,
          concentrationMgPerMl: 5.0,
        },
      ],
    });

    const cuStock = sheet.rows[1];
    // targetMmol = 0.02 mmol -> pureMassMg = 4.467 mg -> commercial solute = 4.467 / 0.98 mg -> / 5.0 mg/mL
    const expectedMl = (0.02 * 223.35) / 0.98 / 5.0;
    expect(cuStock.targetMmol).toBe(0.02);
    expect(cuStock.pureMassMg).toBeCloseTo(4.467, 6);
    expect(cuStock.dispenseVolumeMl).toBeCloseTo(expectedMl, 8);
    expect(cuStock.dispenseVolumeUl).toBeCloseTo(expectedMl * 1000, 5);
  });

  it("calculates 0.2 M reaction solvent volume relative to effective limiting substrate scale and tracks co-solvents", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.0,
      reagents: [
        {
          name: "5-HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
        },
        {
          name: "MeCN",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.2,
        },
        {
          name: "H2O co-solvent",
          role: "solvent",
          phase: "solvent",
          fixedVolumeMl: 0.5,
        },
      ],
    });

    const [, mecn, water] = sheet.rows;
    // 1.0 mmol / 0.2 M = 5.0 mL = 5000 uL
    expect(mecn.dispenseVolumeMl).toBe(5);
    expect(mecn.dispenseVolumeUl).toBe(5000);
    expect(water.dispenseVolumeMl).toBe(0.5);
    expect(water.dispenseVolumeUl).toBe(500);

    expect(sheet.totalSolventVolumeMl).toBe(5.5);
    expect(sheet.totalLiquidVolumeMl).toBe(5.5);
    expect(sheet.effectiveOverallMolarityM).toBeCloseTo(1.0 / 5.5, 8);
  });

  it("applies scaleMultiplier for microscale screening (0.2x) and flags micro-weighing (< 2.0 mg) with exact boundary behavior", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.0,
      scaleMultiplier: 0.2,
      reagents: [
        {
          name: "5-HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
        },
        {
          name: "TEMPO (5 mol% solid)",
          role: "catalyst",
          phase: "solid",
          molPercent: 5.0,
          molecularWeightGPerMol: 156.25,
        },
        {
          name: "Boundary Additive (exact 2.0 mg)",
          role: "base_additive",
          phase: "solid",
          molPercent: 10.0,
          molecularWeightGPerMol: 100.0,
        },
        {
          name: "MeCN (0.2 M)",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.2,
        },
      ],
    });

    expect(sheet.effectiveScaleMmol).toBe(0.2);
    const [hmf, tempo, exactTwoMg, mecn] = sheet.rows;

    // 0.2 mmol * 126.11 = 25.222 mg (no warning)
    expect(hmf.weighMassMg).toBe(25.222);
    expect(hmf.warnings).toEqual([]);

    // 0.2 mmol * 0.05 = 0.01 mmol * 156.25 = 1.5625 mg (< 2.0 mg -> micro-weighing warning!)
    expect(tempo.targetMmol).toBe(0.01);
    expect(tempo.weighMassMg).toBe(1.5625);
    expect(tempo.warnings).toContain(MICRO_WEIGHING_WARNING);
    expect(
      sheet.warnings.some((w) =>
        w.includes("微量称量 (< 2 mg)：建议配制母液移液以减小天平误差"),
      ),
    ).toBe(true);

    // 0.2 mmol * 0.10 = 0.02 mmol * 100.0 = 2.0 mg (exact 2.0 mg boundary -> NO warning)
    expect(exactTwoMg.weighMassMg).toBe(2);
    expect(exactTwoMg.warnings).toEqual([]);

    // Solvent scales linearly with effectiveScaleMmol: 0.2 mmol / 0.2 M = 1.0 mL
    expect(mecn.dispenseVolumeMl).toBe(1);
    expect(sheet.isExothermicScaleUp).toBe(false);
  });

  it("flags ultra-micro pipetting (< 5.0 uL) on concentrated stock solutions & neat liquids while passing exact 5.0 uL", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 0.1,
      reagents: [
        {
          name: "Substrate",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 200,
        },
        {
          name: "Concentrated Pd Stock (0.5 M)",
          role: "catalyst",
          phase: "stock_solution",
          molPercent: 1.5,
          molarityMolPerL: 0.5,
        },
        {
          name: "Diluted Ligand Stock (exact 5.0 uL)",
          role: "ligand",
          phase: "stock_solution",
          molPercent: 2.5,
          molarityMolPerL: 0.5,
        },
        {
          name: "Trace Neat Liquid Additive",
          role: "base_additive",
          phase: "neat_liquid",
          molPercent: 3.0,
          molecularWeightGPerMol: 100,
          densityGPerMl: 1.0,
        },
      ],
    });

    const [, pdStock, exactFiveUl, traceNeat] = sheet.rows;

    // 0.1 mmol * 1.5% = 0.0015 mmol / 0.5 M = 0.003 mL = 3.0 uL (< 5.0 uL)
    expect(pdStock.dispenseVolumeUl).toBe(3);
    expect(pdStock.warnings).toEqual([ULTRA_MICRO_PIPETTING_WARNING]);

    // 0.1 mmol * 2.5% = 0.0025 mmol / 0.5 M = 0.005 mL = 5.0 uL (exact threshold -> no warning)
    expect(exactFiveUl.dispenseVolumeUl).toBe(5);
    expect(exactFiveUl.warnings).toEqual([]);

    // 0.1 mmol * 3.0% = 0.003 mmol * 100 = 0.3 mg (< 2 mg) & 0.3 uL (< 5 uL) -> flags BOTH warnings
    expect(traceNeat.weighMassMg).toBe(0.3);
    expect(traceNeat.dispenseVolumeUl).toBe(0.3);
    expect(traceNeat.warnings).toContain(MICRO_WEIGHING_WARNING);
    expect(traceNeat.warnings).toContain(ULTRA_MICRO_PIPETTING_WARNING);
  });

  it("flags exothermic scale-up warning when effectiveScaleMmol >= 20 mmol (e.g. 10x or 25x gram-scale prep)", () => {
    const belowThreshold = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.99,
      scaleMultiplier: 10,
      reagents: [
        {
          name: "5-HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
        },
      ],
    });
    expect(belowThreshold.effectiveScaleMmol).toBe(19.9);
    expect(belowThreshold.isExothermicScaleUp).toBe(false);
    expect(belowThreshold.warnings).toEqual([]);

    const atThreshold = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 2.0,
      scaleMultiplier: 10,
      reagents: [
        {
          name: "5-HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
        },
        {
          name: "MeCN",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.5,
        },
      ],
    });
    expect(atThreshold.effectiveScaleMmol).toBe(20);
    expect(atThreshold.isExothermicScaleUp).toBe(true);
    expect(atThreshold.warnings).toContain(EXOTHERMIC_SCALE_UP_WARNING);
    expect(atThreshold.rows[0].weighMassMg).toBe(2522.2);
    expect(atThreshold.rows[0].weighMassG).toBe(2.5222);
    expect(atThreshold.rows[1].dispenseVolumeMl).toBe(40);
  });

  it("formats a clean GFM Markdown weighing sheet with escaped pipes, gram/mL formatting, and bench warnings", () => {
    const sheet = computeStoichiometryWeighingSheet({
      title: "HMF 有氧氧化制备 DFF 放大实验投料单",
      limitingSubstrateMmol: 2.5,
      scaleMultiplier: 10,
      reagents: [
        {
          name: "5-HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
          purityPercent: 98,
        },
        {
          name: "Pd2(dba)3|CHCl3 adduct",
          role: "catalyst",
          phase: "solid",
          molPercent: 0.005,
          molecularWeightGPerMol: 1035.1,
        },
        {
          name: "MeCN",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.25,
        },
      ],
    });

    const markdown = formatWeighingSheetMarkdown(sheet);
    expect(markdown).toContain("## HMF 有氧氧化制备 DFF 放大实验投料单");
    expect(markdown).toContain("**有效反应规模**: 25 mmol");
    expect(markdown).toContain("Pd2(dba)3\\|CHCl3 adduct");
    expect(markdown).toContain("3.2171 g (3217.09 mg)");
    expect(markdown).toContain("100 mL");
    expect(markdown).toContain("### ⚠️ 实验台操作与安全预警");
    expect(markdown).toContain(MICRO_WEIGHING_WARNING);
    expect(markdown).toContain(EXOTHERMIC_SCALE_UP_WARNING);
  });

  it("exports UTF-8 BOM CSV with RFC 4180 quoting and spreadsheet formula-injection protection", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 2.0,
      scaleMultiplier: 10,
      reagents: [
        {
          name: '2,5-Bis(hydroxymethyl)furan ("BHMF")',
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 128.13,
          purityPercent: 96,
        },
        {
          name: "=SUM(1,2) Malicious Catalyst Label",
          role: "catalyst",
          phase: "stock_solution",
          molPercent: 1.0,
          molarityMolPerL: 0.1,
        },
        {
          name: "DMF",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.4,
        },
      ],
    });

    const csv = formatWeighingSheetCsv(sheet);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);

    const lines = csv.slice(UTF8_BOM.length).split("\r\n");
    expect(lines).toHaveLength(1 + sheet.rows.length);
    expect(lines[0]).toContain("Reagent (试剂名称)");
    expect(lines[0]).toContain("WeighMassMg (实际称量 mg)");
    expect(lines[0]).toContain("DispenseVolumeUl (移液体积 μL)");

    // Quoted comma + doubled internal quotes
    expect(lines[1]).toContain('"2,5-Bis(hydroxymethyl)furan (""BHMF"")"');
    // Formula-injection leading '=' neutralized with leading apostrophe
    expect(lines[2]).toContain("'=SUM(1,2) Malicious Catalyst Label");
    // Exothermic warning preserved on scale-up column
    expect(lines[3]).toContain(EXOTHERMIC_SCALE_UP_WARNING);
  });

  it("prioritizes explicit equivalents over molPercent and aggregates total solid mass & total liquid volume across mixed phases", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 1.0,
      reagents: [
        {
          name: "5-HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
        },
        {
          name: "K2CO3",
          role: "base_additive",
          phase: "solid",
          equivalents: 2.0,
          molPercent: 50, // explicit equivalents (2.0) must win per `equivalents ?? (molPercent / 100)`
          molecularWeightGPerMol: 138.21,
        },
        {
          name: "Cu(OTf)2 (0.1 M in MeCN)",
          role: "catalyst",
          phase: "stock_solution",
          molPercent: 5.0,
          molarityMolPerL: 0.1,
        },
        {
          name: "N-Methylimidazole",
          role: "ligand",
          phase: "neat_liquid",
          molPercent: 10.0,
          molecularWeightGPerMol: 82.1,
          densityGPerMl: 1.03,
        },
        {
          name: "MeCN",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.2,
        },
      ],
    });

    expect(sheet.rows[1].equivalents).toBe(2);
    expect(sheet.rows[1].targetMmol).toBe(2);
    expect(sheet.totalSolidWeighMassMg).toBeCloseTo(126.11 + 2 * 138.21, 6);

    // Liquid volume = 0.5 mL (Cu stock) + (8.21 / 1.03 / 1000) mL (NMI) + 5.0 mL (MeCN)
    const expectedNmiMl = 8.21 / 1.03 / 1000;
    expect(sheet.totalSolventVolumeMl).toBe(5);
    expect(sheet.totalLiquidVolumeMl).toBeCloseTo(5.5 + expectedNmiMl, 8);
    expect(sheet.effectiveOverallMolarityM).toBeCloseTo(
      1.0 / (5.5 + expectedNmiMl),
      8,
    );
  });

  it("back-calculates delivered mmol and equivalents when fixedVolumeMl is specified on stock solutions or neat liquids", () => {
    const sheet = computeStoichiometryWeighingSheet({
      limitingSubstrateMmol: 0.5,
      reagents: [
        {
          name: "Substrate",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 180,
        },
        {
          name: "n-BuLi (2.5 M in hexanes, fixed 0.24 mL)",
          role: "base_additive",
          phase: "stock_solution",
          fixedVolumeMl: 0.24,
          molarityMolPerL: 2.5,
        },
        {
          name: "Acetic Anhydride (fixed 0.10 mL)",
          role: "reactant",
          phase: "neat_liquid",
          fixedVolumeMl: 0.1,
          densityGPerMl: 1.082,
          molecularWeightGPerMol: 102.09,
          purityPercent: 99,
        },
      ],
    });

    const [, nBuli, ac2o] = sheet.rows;
    // 0.24 mL * 2.5 M = 0.60 mmol -> 0.60 / 0.50 = 1.2 eq
    expect(nBuli.dispenseVolumeUl).toBe(240);
    expect(nBuli.targetMmol).toBe(0.6);
    expect(nBuli.equivalents).toBe(1.2);
    expect(nBuli.molPercent).toBe(120);

    // 100 uL * 1.082 g/mL = 108.2 mg total -> * 0.99 = 107.118 mg pure -> / 102.09 g/mol
    expect(ac2o.dispenseVolumeUl).toBe(100);
    expect(ac2o.weighMassMg).toBe(108.2);
    expect(ac2o.pureMassMg).toBeCloseTo(108.2 * 0.99, 6);
    expect(ac2o.targetMmol).toBeCloseTo((108.2 * 0.99) / 102.09, 6);
  });

  it("rejects out-of-range purityPercent, non-positive scales, and incomplete reagent specifications", () => {
    expect(() =>
      computeStoichiometryWeighingSheet({
        limitingSubstrateMmol: 0,
        reagents: [
          {
            name: "A",
            role: "limiting_substrate",
            phase: "solid",
            molecularWeightGPerMol: 100,
          },
        ],
      }),
    ).toThrow(/limitingSubstrateMmol/);

    expect(() =>
      computeStoichiometryWeighingSheet({
        limitingSubstrateMmol: 1.0,
        scaleMultiplier: -0.5,
        reagents: [
          {
            name: "A",
            role: "limiting_substrate",
            phase: "solid",
            molecularWeightGPerMol: 100,
          },
        ],
      }),
    ).toThrow(/scaleMultiplier/);

    expect(() =>
      computeStoichiometryWeighingSheet({
        limitingSubstrateMmol: 1.0,
        reagents: [
          {
            name: "Zero Purity Solid",
            role: "limiting_substrate",
            phase: "solid",
            molecularWeightGPerMol: 100,
            purityPercent: 0,
          },
        ],
      }),
    ).toThrow(/purityPercent/);

    expect(() =>
      computeStoichiometryWeighingSheet({
        limitingSubstrateMmol: 1.0,
        reagents: [
          {
            name: "Over-100 Purity Solid",
            role: "limiting_substrate",
            phase: "solid",
            molecularWeightGPerMol: 100,
            purityPercent: 101,
          },
        ],
      }),
    ).toThrow(/purityPercent/);

    expect(() =>
      computeStoichiometryWeighingSheet({
        limitingSubstrateMmol: 1.0,
        reagents: [
          {
            name: "Missing MW Solid",
            role: "limiting_substrate",
            phase: "solid",
          },
        ],
      }),
    ).toThrow(/molecularWeightGPerMol/);

    expect(() =>
      computeStoichiometryWeighingSheet({
        limitingSubstrateMmol: 1.0,
        reagents: [
          {
            name: "Unquantified Solvent",
            role: "solvent",
            phase: "solvent",
          },
        ],
      }),
    ).toThrow(/solventConcentrationM/);
  });
});
