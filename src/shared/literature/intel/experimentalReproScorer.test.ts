import { describe, expect, it } from "vitest";
import {
  EXPERIMENTAL_REPRO_RUBRIC_IDS,
  scoreExperimentalCorpusReproducibility,
  scoreExperimentalReproducibility,
} from "./experimentalReproScorer.js";

const GOLD_SUZUKI_PARAGRAPH = [
  "To an oven-dried 25 mL Schlenk tube equipped with a magnetic stir bar under an argon atmosphere",
  "were added 4-bromotoluene (85.5 mg, 0.50 mmol, 1.0 equiv, Sigma-Aldrich, 99%),",
  "phenylboronic acid (73.2 mg, 0.60 mmol, 1.2 equiv, TCI, >98%), K2CO3 (138.2 mg, 1.00 mmol, 2.0 equiv),",
  "and Pd(PPh3)4 (17.3 mg, 0.015 mmol, 3.0 mol%).",
  "Anhydrous, degassed 1,4-dioxane (4.0 mL) and deionized H2O (1.0 mL) were injected via syringe,",
  "and the sealed mixture was stirred at 85 °C in an oil bath for 12 h.",
  "Upon cooling to room temperature, the reaction mixture was quenched with saturated aqueous NH4Cl (10 mL)",
  "and extracted with EtOAc (3 × 15 mL). The combined organic layers were washed with brine,",
  "dried over anhydrous Na2SO4, filtered, and concentrated under reduced pressure.",
  "The crude residue was purified by flash column chromatography on silica gel (hexanes/EtOAc = 20:1)",
  "to afford 4-methyl-1,1'-biphenyl as a white crystalline solid",
  "(79.1 mg, 94 ± 2% isolated yield, mean ± SD of n = 3 independent runs).",
].join(" ");

describe("experimentalReproScorer — 12-point experimental reproducibility rubric", () => {
  it("awards 100/100 with zero missing items to a complete isolated-yield synthetic procedure", () => {
    const report = scoreExperimentalReproducibility(GOLD_SUZUKI_PARAGRAPH);

    expect(report.maxPoints).toBe(12);
    expect(report.earnedPoints).toBe(12);
    expect(report.score).toBe(100);
    expect(report.grade).toBe("gold_standard");
    expect(report.yieldBasis).toBe("isolated");
    expect(report.missingItems).toEqual([]);
    expect(report.missingItemLabels).toEqual([]);
    expect(report.presentItems).toEqual(EXPERIMENTAL_REPRO_RUBRIC_IDS);
    expect(report.rubric).toHaveLength(12);
    for (const item of report.rubric) {
      expect(item.present).toBe(true);
      expect(item.evidence?.length).toBeGreaterThan(0);
    }
  });

  it("supports analytical NMR and GC yield bases as well as explicit catalyst-free and neat protocols", () => {
    const nmrNeatParagraph = [
      "In an Ar-filled glovebox, styrene (57.5 μL, 0.50 mmol, Alfa Aesar, ≥99%) and",
      "pinacolborane (87.0 μL, 0.60 mmol, freshly distilled) were combined under neat conditions",
      "under catalyst-free thermal activation and heated at 100 °C for 6 h.",
      "After cooling, the mixture was diluted with CDCl3 and filtered through a short plug of Celite;",
      "the crude filtrate was analyzed directly without isolation.",
      "Quantitative analysis using 1,3,5-trimethoxybenzene as internal standard gave 88.5 ± 1.4% 1H NMR yield (n = 3).",
    ].join(" ");

    const nmrReport = scoreExperimentalReproducibility(nmrNeatParagraph);
    expect(nmrReport.score).toBe(100);
    expect(nmrReport.earnedPoints).toBe(12);
    expect(nmrReport.yieldBasis).toBe("nmr");
    expect(nmrReport.missingItems).toEqual([]);

    const gcParagraph = nmrNeatParagraph.replace(
      "88.5 ± 1.4% 1H NMR yield",
      "could not be isolated; 88.5 ± 1.4% GC-FID yield",
    );
    const gcReport = scoreExperimentalReproducibility(gcParagraph);
    expect(gcReport.yieldBasis).toBe("gc");
    expect(gcReport.score).toBe(100);
  });

  it("flags unqualified bare percentage yields as missing an explicit isolated vs NMR/GC basis", () => {
    const bareYieldParagraph = [
      "Under N2 atmosphere, aryl bromide (92.0 mg, 0.50 mmol, Macklin, 99%) and NiCl2 (5.0 mol%)",
      "in anhydrous DMF (3.0 mL) were stirred at 70 °C for 8 h.",
      "The mixture was quenched with water, extracted with EtOAc, and purified by flash column chromatography",
      "to give the coupling product in 84% yield (RSD = 1.9%).",
    ].join(" ");

    const report = scoreExperimentalReproducibility(bareYieldParagraph);
    expect(report.yieldBasis).toBe("unspecified");
    expect(report.missingItems).toEqual(["yield_basis"]);
    expect(report.earnedPoints).toBe(11);
    expect(report.score).toBe(92);
  });

  it("requires both solvent grade and solvent volume, ignoring oven-dried glassware and workup drying salts", () => {
    const ungradedSolventParagraph = [
      "To an oven-dried 25 mL Schlenk tube under N2 were added indole (58.6 mg, 0.50 mmol, Aladdin, 99%)",
      "and CuI (10 mol%) in THF (5.0 mL), and the mixture was stirred at 60 °C for 10 h.",
      "The reaction was quenched with NH4Cl, extracted with EtOAc (3 × 10 mL), dried over anhydrous Na2SO4,",
      "concentrated in vacuo, and purified by silica gel column chromatography to afford 2a",
      "(91.0 mg, 89 ± 2% isolated yield).",
    ].join(" ");

    const noGradeReport = scoreExperimentalReproducibility(ungradedSolventParagraph);
    expect(noGradeReport.missingItems).toEqual(["solvent_grade_and_volume"]);
    const solventAudit = noGradeReport.rubric.find((r) => r.id === "solvent_grade_and_volume");
    expect(solventAudit?.present).toBe(false);
    expect(solventAudit?.diagnostic).toMatch(/grade\/quality/i);

    const noVolumeParagraph = ungradedSolventParagraph.replace(
      "in THF (5.0 mL)",
      "in anhydrous THF",
    );
    const noVolReport = scoreExperimentalReproducibility(noVolumeParagraph);
    expect(noVolReport.missingItems).toEqual(["solvent_grade_and_volume"]);
    const noVolAudit = noVolReport.rubric.find((r) => r.id === "solvent_grade_and_volume");
    expect(noVolAudit?.diagnostic).toMatch(/volume \(mL\) or molarity/i);
  });

  it("rejects catalyst mol%, molarity mol/L, molecular weight g/mol, flask size, and extraction washes as scale or reagent mass", () => {
    const decoyQuantitiesParagraph = [
      "To a 50 mL round-bottom flask under Ar was added substrate (MW = 171.04 g/mol, TCI)",
      "and Pd(OAc)2 (5.0 mol%) in anhydrous toluene (4.0 mL, 0.125 mol/L).",
      "The solution was refluxed for 4 h, quenched with brine (10 mL), extracted with DCM (3 × 15 mL),",
      "and purified by preparative TLC to give the product in 82 ± 3% NMR yield.",
    ].join(" ");

    const report = scoreExperimentalReproducibility(decoyQuantitiesParagraph);
    expect(report.missingItems).toContain("molar_scale");
    expect(report.missingItems).toContain("mass_or_volume");
    expect(report.presentItems).toContain("catalyst_loading");
    expect(report.presentItems).toContain("solvent_grade_and_volume");
  });

  it("does not confuse racemic (±)- prefixes or ambient temperature/pH tolerances with replicate error bars", () => {
    const racemicSingleRunParagraph = [
      "Under argon, ketone (60.1 mg, 0.50 mmol, Sigma-Aldrich, 99%), (±)-BINAP (6.0 mol%),",
      "and Pd2(dba)3 (2.5 mol%) in degassed dioxane (2.5 mL) buffered at pH 7.4 ± 0.1",
      "were stirred at 23 ± 2 °C for 16 h.",
      "The mixture was diluted with EtOAc, filtered through Celite, concentrated under reduced pressure,",
      "and purified by column chromatography to afford the alcohol (54.0 mg, 88% isolated yield).",
    ].join(" ");

    const report = scoreExperimentalReproducibility(racemicSingleRunParagraph);
    expect(report.missingItems).toEqual(["replicate_error_bars"]);
    expect(report.earnedPoints).toBe(11);
  });

  it("rejects vague 'overnight' time, HPLC retention time, mp °C, air-dried solids, and reagent pre-distillation as reaction/purification metadata", () => {
    const characterizationDecoyParagraph = [
      "Benzaldehyde (53.1 mg, 0.50 mmol, 99%, freshly distilled) and catalyst (2.0 mol%)",
      "in anhydrous MeCN (2.0 mL) were stirred overnight.",
      "The precipitate was quenched with water and air-dried to give a solid",
      "(mp 142–144 °C; 1H NMR (400 MHz, CDCl3) δ 7.26 (s, 3H); HPLC retention time = 12.4 min; 80 ± 2% isolated yield).",
    ].join(" ");

    const report = scoreExperimentalReproducibility(characterizationDecoyParagraph);
    expect(report.missingItems).toEqual([
      "temperature",
      "time",
      "atmosphere",
      "purification",
    ]);
    const timeAudit = report.rubric.find((r) => r.id === "time");
    expect(timeAudit?.diagnostic).toMatch(/overnight/i);
  });

  it("audits Chinese synthetic experimental paragraphs with 100% deterministic parity", () => {
    const zhParagraph =
      "在氮气保护下，向干燥的反应管中依次加入对溴甲苯 (85.5 mg, 0.50 mmol, 毕得医药, 99%)、苯硼酸 (73.2 mg, 0.60 mmol) 及 Pd(PPh3)4 (3.0 mol%)，随后注入无水四氢呋喃 (5.0 mL)，于 80 °C 下搅拌反应 12 小时。反应结束后冷却，加入水淬灭，乙酸乙酯萃取，合并有机相经饱和食盐水洗涤、无水硫酸钠干燥并减压浓缩。粗产物经硅胶柱色谱纯化，得到白色固体产物，分离产率 92 ± 2% (n = 3)。";

    const report = scoreExperimentalReproducibility(zhParagraph);
    expect(report.score).toBe(100);
    expect(report.earnedPoints).toBe(12);
    expect(report.yieldBasis).toBe("isolated");
    expect(report.missingItems).toEqual([]);
  });

  it("handles empty paragraphs cleanly and aggregates corpus-level missing-item frequencies", () => {
    const emptyReport = scoreExperimentalReproducibility("   \n\t  ");
    expect(emptyReport.score).toBe(0);
    expect(emptyReport.earnedPoints).toBe(0);
    expect(emptyReport.grade).toBe("insufficient");
    expect(emptyReport.yieldBasis).toBe("none");
    expect(emptyReport.missingItems).toEqual(EXPERIMENTAL_REPRO_RUBRIC_IDS);

    const minimalParagraph = "Stirred substrate (0.20 mmol) at 50 °C for 3 h.";
    const minimalReport = scoreExperimentalReproducibility(minimalParagraph);
    expect(minimalReport.earnedPoints).toBe(3);
    expect(minimalReport.score).toBe(25);
    expect(minimalReport.grade).toBe("insufficient");

    const corpus = scoreExperimentalCorpusReproducibility([
      GOLD_SUZUKI_PARAGRAPH,
      minimalParagraph,
      "",
    ]);
    expect(corpus.paragraphCount).toBe(3);
    expect(corpus.maxScore).toBe(100);
    expect(corpus.minScore).toBe(0);
    expect(corpus.meanScore).toBeCloseTo((100 + 25 + 0) / 3, 2);
    expect(corpus.missingFrequency.molar_scale).toBe(1);
    expect(corpus.missingFrequency.replicate_error_bars).toBe(2);
  });
});
