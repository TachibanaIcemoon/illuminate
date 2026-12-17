import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  classifyChem21Solvent,
  evaluateGreenChemistryMetrics,
  formatGreenChemistryReportMarkdown,
} from "../../../shared/scientific-engines/greenChemistryMetrics";
import {
  computeStoichiometryWeighingSheet,
  EXOTHERMIC_SCALE_UP_WARNING,
  formatWeighingSheetCsv,
  formatWeighingSheetMarkdown,
  MICRO_WEIGHING_WARNING,
} from "../../../shared/scientific-engines/stoichiometryWeighing";
import { GreenStoichiometryPanel } from "./GreenStoichiometryPanel";

describe("GreenStoichiometryPanel SSR & Green Chemistry / Stoichiometry Engines", () => {
  it("1. renders default <GreenStoichiometryPanel /> SSR markup with 5-axis SVG radar, AE / RME / PMI / E-Factor cards, and CHEM21 solvent EHS badge", () => {
    const html = renderToStaticMarkup(createElement(GreenStoichiometryPanel, {}));

    expect(html).toContain('data-testid="design-green-chemistry-panel"');
    expect(html).toContain('data-testid="green-chemistry-radar-svg"');
    expect(html).toContain("<svg");
    expect(html).toContain('data-testid="green-overall-grade-badge"');
    expect(html).toContain('data-testid="green-metric-card-ae"');
    expect(html).toContain("AE");
    expect(html).toContain('data-testid="green-metric-card-rme"');
    expect(html).toContain("RME");
    expect(html).toContain('data-testid="green-metric-card-pmi"');
    expect(html).toContain("PMI");
    expect(html).toContain('data-testid="green-metric-card-efactor"');
    expect(html).toContain('data-testid="chem21-solvent-card"');
    expect(html).toContain('data-testid="chem21-solvent-tier-badge"');
    expect(html).toContain("CHEM21");
    expect(html).toContain('data-testid="export-green-chemistry-markdown-btn"');
  });

  it("2. renders 100% Atom Economy aqueous Diels-Alder vs hazardous DMF coupling inputs with CHEM21 replacement prompt", () => {
    const greenWaterHtml = renderToStaticMarkup(
      createElement(GreenStoichiometryPanel, {
        initialInput: {
          reactionTitle: "On-Water 100% Atom-Economic Diels-Alder Cycloaddition",
          primarySolvent: "Water",
          solventVolumeMl: 1.0,
          reactants: [
            {
              name: "Furfuryl Diene",
              molecularWeightGPerMol: 68.07,
              stoichiometricCoeff: 1,
              massMg: 136.14,
            },
            {
              name: "Maleic Anhydride",
              molecularWeightGPerMol: 98.1,
              stoichiometricCoeff: 1,
              massMg: 196.2,
            },
          ],
          product: {
            name: "Bicyclic Cycloadduct",
            molecularWeightGPerMol: 166.17,
            isolatedMassMg: 319.0,
          },
          conditions: {
            temperatureC: 25,
            timeHours: 2,
            heatingMode: "ambient",
          },
          catalystProfile: {
            mode: "catalyst_free",
            loadingMolPercent: 0,
            recyclable: false,
          },
        },
      }),
    );

    expect(greenWaterHtml).toContain('data-testid="design-green-chemistry-panel"');
    expect(greenWaterHtml).toContain("100.0%");
    expect(greenWaterHtml).toContain('data-tier="recommended"');
    expect(greenWaterHtml).toContain("CHEM21 Recommended");

    const hazardousDmfHtml = renderToStaticMarkup(
      createElement(GreenStoichiometryPanel, {
        initialInput: {
          reactionTitle: "Legacy HATU Amide Coupling in DMF",
          primarySolvent: "DMF",
          solventVolumeMl: 8.0,
          waterMassMg: 10000,
          reactants: [
            {
              name: "Benzoic Acid",
              molecularWeightGPerMol: 122.12,
              stoichiometricCoeff: 1,
              massMg: 122.12,
            },
            {
              name: "Benzylamine",
              molecularWeightGPerMol: 107.15,
              stoichiometricCoeff: 1,
              massMg: 128.58,
            },
            {
              name: "HATU",
              molecularWeightGPerMol: 380.23,
              stoichiometricCoeff: 1,
              massMg: 456.28,
            },
          ],
          product: {
            name: "N-Benzylbenzamide",
            molecularWeightGPerMol: 211.26,
            isolatedMassMg: 168.0,
          },
          conditions: {
            temperatureC: 90,
            timeHours: 16,
            heatingMode: "thermal",
          },
          catalystProfile: {
            mode: "stoichiometric_activating_reagent",
            loadingMolPercent: 100,
            recyclable: false,
          },
        },
      }),
    );

    expect(hazardousDmfHtml).toContain('data-tier="hazardous"');
    expect(hazardousDmfHtml).toContain("CHEM21 Hazardous");
    expect(hazardousDmfHtml).toContain('data-testid="apply-greener-solvent-btn"');
    expect(hazardousDmfHtml).toContain("一键替换为");
  });

  it("3. integrates quantitative ACS GCI / CHEM21 metrics (PMI === cEF + 1) and bench stoichiometry weighing / scale-up safety engines", () => {
    const dmfClass = classifyChem21Solvent("DMF");
    expect(dmfClass.matched).toBe(true);
    expect(dmfClass.tier).toBe("hazardous");
    expect(dmfClass.isHazardousOrRestricted).toBe(true);
    expect(dmfClass.greenerAlternatives.length).toBeGreaterThan(0);

    const greenEval = evaluateGreenChemistryMetrics({
      reactionTitle: "Aerobic Catalytic Oxidation of HMF to DFF",
      primarySolvent: "EtOAc",
      solventVolumeMl: 1.5,
      reactants: [
        {
          name: "HMF",
          molecularWeightGPerMol: 126.11,
          stoichiometricCoeff: 1,
          massMg: 252.22,
        },
        {
          name: "O2",
          molecularWeightGPerMol: 32.0,
          stoichiometricCoeff: 0.5,
          massMg: 32.0,
        },
      ],
      product: {
        name: "DFF",
        molecularWeightGPerMol: 124.09,
        isolatedMassMg: 231.0,
      },
      auxiliaries: [
        { name: "CuOx/CeO2", role: "catalyst", massMg: 12.0 },
      ],
      conditions: { temperatureC: 55, timeHours: 4, heatingMode: "thermal" },
      catalystProfile: {
        mode: "earth_abundant_heterogeneous",
        loadingMolPercent: 2.0,
        recyclable: true,
      },
    });

    // Exact mass-balance invariant: PMI = cEF + 1
    expect(greenEval.processMassIntensity).toBeCloseTo(
      greenEval.eFactorComplete + 1,
      6,
    );
    expect(greenEval.atomEconomyPercent).toBeCloseTo(
      (124.09 / (126.11 + 0.5 * 32.0)) * 100,
      2,
    );
    expect(greenEval.solventAssessment.tier).toBe("recommended");

    const mdReport = formatGreenChemistryReportMarkdown(greenEval);
    expect(mdReport).toContain("CHEM21");
    expect(mdReport).toContain("PMI");

    // Bench stoichiometry weighing sheet: micro-weighing (< 2 mg) & 20x exothermic scale-up (>= 20 mmol)
    const microSheet = computeStoichiometryWeighingSheet({
      title: "HMF Micro-Scale Screening",
      limitingSubstrateMmol: 0.2,
      scaleMultiplier: 1,
      reagents: [
        {
          name: "HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
          equivalents: 1.0,
          purityPercent: 98,
        },
        {
          name: "Pd(OAc)2",
          role: "catalyst",
          phase: "solid",
          molecularWeightGPerMol: 224.51,
          molPercent: 2.0,
          purityPercent: 99,
        },
        {
          name: "Pyridine",
          role: "base_additive",
          phase: "neat_liquid",
          molecularWeightGPerMol: 79.1,
          equivalents: 2.0,
          densityGPerMl: 0.982,
        },
        {
          name: "TEMPO (0.1 M in MeCN)",
          role: "catalyst",
          phase: "stock_solution",
          molPercent: 5.0,
          molarityMolPerL: 0.1,
        },
        {
          name: "EtOAc",
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: 0.2,
        },
      ],
    });

    // Pd(OAc)2 at 0.2 mmol * 2 mol% = 0.004 mmol -> ~0.91 mg (< 2 mg -> micro-weighing warning)
    expect(microSheet.rows[1]?.weighMassMg).toBeLessThan(2.0);
    expect(
      microSheet.warnings.some((w) => w.includes(MICRO_WEIGHING_WARNING)),
    ).toBe(true);
    // TEMPO stock: 0.2 mmol * 5 mol% = 0.01 mmol at 0.1 M = 0.1 mL = 100 uL
    expect(microSheet.rows[3]?.dispenseVolumeUl).toBeCloseTo(100, 3);
    // EtOAc solvent at 0.2 M for 0.2 mmol = 1.0 mL
    expect(microSheet.totalSolventVolumeMl).toBeCloseTo(1.0, 4);

    const scaleUpSheet = computeStoichiometryWeighingSheet({
      title: "HMF 25 mmol Gram-Scale Oxidation",
      limitingSubstrateMmol: 1.25,
      scaleMultiplier: 20,
      reagents: [
        {
          name: "HMF",
          role: "limiting_substrate",
          phase: "solid",
          molecularWeightGPerMol: 126.11,
          equivalents: 1.0,
        },
      ],
    });
    expect(scaleUpSheet.effectiveScaleMmol).toBeCloseTo(25.0, 4);
    expect(scaleUpSheet.isExothermicScaleUp).toBe(true);
    expect(scaleUpSheet.warnings).toContain(EXOTHERMIC_SCALE_UP_WARNING);

    const weighingMd = formatWeighingSheetMarkdown(microSheet);
    expect(weighingMd).toContain("HMF Micro-Scale Screening");
    expect(weighingMd).toContain("Pd(OAc)2");

    const weighingCsv = formatWeighingSheetCsv(scaleUpSheet);
    expect(weighingCsv.startsWith("\uFEFF")).toBe(true);
    expect(weighingCsv).toContain("HMF");
    expect(weighingCsv).toContain("exothermic scale-up");
  });
});
