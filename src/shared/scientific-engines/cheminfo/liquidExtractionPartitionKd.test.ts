import { describe, expect, it } from "vitest";
import {
  DESICCANT_CATALOG,
  EXTRACTION_SOLVENT_CATALOG,
  calculateMultiStageExtraction,
  computePhDependentDistributionRatio,
  evaluateEmulsionRisk,
  lookupExtractionSolvent,
  optimizePhSwingSeparation,
  planLiquidExtractionWorkup,
  recommendWorkupDesiccant,
} from "./liquidExtractionPartitionKd.js";

describe("Multi-Stage Liquid-Liquid Extraction (K_D, D(pH)) & Workup Desiccant Engine", () => {
  it("proves n-stage extraction outperforms single-stage extraction for an identical total organic solvent budget", () => {
    // V_aq = 100 mL, total V_org = 150 mL split into 3 x 50 mL stages, K_D = 4.0 -> E_stage = 2.0
    const result = calculateMultiStageExtraction({
      aqueousVolumeMl: 100,
      totalOrganicVolumeMl: 150,
      stages: 3,
      kd: 4.0,
      initialSoluteMassMg: 540,
      targetRecoveryPct: 99,
    });

    expect(result.organicVolumePerStageMl).toBe(50);
    expect(result.extractionFactorPerStage).toBeCloseTo(2.0, 6);
    // 1 x 50 mL aliquot: 2 / (1 + 2) = 66.6667%
    expect(result.singleStageOneAliquotRecoveryPct).toBeCloseTo(66.6667, 3);
    // 1 x 150 mL full budget: 6 / (1 + 6) = 85.7143%
    expect(result.singleStageFullBudgetRecoveryPct).toBeCloseTo(85.7143, 3);
    // 3 x 50 mL crosscurrent: 1 - (1/3)^3 = 26/27 = 96.2963%
    expect(result.multiStageRecoveryPct).toBeCloseTo(96.2963, 3);
    expect(result.multiStageGainOverSingleBudgetPct).toBeCloseTo(10.582, 3);
    // Kremser 3-stage countercurrent at E = 2.0: 1 - (2 - 1)/(2^4 - 1) = 14/15 = 93.3333%
    expect(result.countercurrentRecoveryPct).toBeCloseTo(93.3333, 3);
    // Minimum 50 mL stages for >= 99% recovery: ceil(ln(100)/ln(3)) = 5
    expect(result.minimumStagesForTargetRecovery).toBe(5);

    // Exact per-stage mass balance on 540 mg initial solute: 360 mg, 120 mg, 40 mg -> 520 mg extracted, 20 mg left
    expect(result.stageBreakdown).toHaveLength(3);
    expect(result.stageBreakdown[0].stageExtractedMassMg).toBeCloseTo(360, 3);
    expect(result.stageBreakdown[1].stageExtractedMassMg).toBeCloseTo(120, 3);
    expect(result.stageBreakdown[2].stageExtractedMassMg).toBeCloseTo(40, 3);
    expect(result.extractedMassMg).toBeCloseTo(520, 3);
    expect(result.residualAqueousMassMg).toBeCloseTo(20, 3);
  });

  it("computes exact pH-dependent D(pH) = K_D / (1 + 10^(pH - pKa)) for weak acids and conjugate-acid bases", () => {
    // Benzoic acid: K_D = 50, pKa = 4.20
    const acidLowPh = computePhDependentDistributionRatio({
      kd: 50,
      ionizationClass: "acid",
      pKa: 4.2,
      pH: 1.2,
    });
    expect(acidLowPh.distributionRatioD).toBeCloseTo(50 / 1.001, 4);
    expect(acidLowPh.dominantPhaseAtEqualVolume).toBe("organic");

    const acidAtPka = computePhDependentDistributionRatio({
      kd: 50,
      ionizationClass: "acid",
      pKa: 4.2,
      pH: 4.2,
    });
    expect(acidAtPka.neutralFractionAlpha).toBeCloseTo(0.5, 6);
    expect(acidAtPka.distributionRatioD).toBeCloseTo(25.0, 6);

    const acidHighPh = computePhDependentDistributionRatio({
      kd: 50,
      ionizationClass: "acid",
      pKa: 4.2,
      pH: 8.2,
    });
    expect(acidHighPh.distributionRatioD).toBeCloseTo(50 / 10001, 6);
    expect(acidHighPh.dominantPhaseAtEqualVolume).toBe("aqueous");

    // Aliphatic amine: K_D = 40, conjugate-acid pKaH = 9.80
    const amineAcidic = computePhDependentDistributionRatio({
      kd: 40,
      ionizationClass: "base",
      pKa: 9.8,
      pH: 1.8,
    });
    expect(amineAcidic.distributionRatioD).toBeLessThan(1e-6);
    expect(amineAcidic.dominantPhaseAtEqualVolume).toBe("aqueous");

    const amineBasic = computePhDependentDistributionRatio({
      kd: 40,
      ionizationClass: "base",
      pKa: 9.8,
      pH: 12.8,
    });
    expect(amineBasic.distributionRatioD).toBeCloseTo(40 / 1.001, 4);
    expect(amineBasic.dominantPhaseAtEqualVolume).toBe("organic");
  });

  it("models amphoteric/zwitterionic distribution peaking at the isoelectric point pI", () => {
    // Aminophenol ampholyte: pKaBase = 5.5, pKaAcid = 10.3 -> pI = 7.9
    const atIsoelectric = computePhDependentDistributionRatio({
      kd: 20,
      ionizationClass: "amphoteric",
      pKaBase: 5.5,
      pKaAcid: 10.3,
      pH: 7.9,
    });
    const atStrongAcid = computePhDependentDistributionRatio({
      kd: 20,
      ionizationClass: "amphoteric",
      pKaBase: 5.5,
      pKaAcid: 10.3,
      pH: 2.0,
    });
    const atStrongBase = computePhDependentDistributionRatio({
      kd: 20,
      ionizationClass: "amphoteric",
      pKaBase: 5.5,
      pKaAcid: 10.3,
      pH: 13.0,
    });

    expect(atIsoelectric.neutralFractionAlpha).toBeGreaterThan(0.99);
    expect(atIsoelectric.distributionRatioD).toBeCloseTo(20 / (1 + 2 * Math.pow(10, -2.4)), 4);
    expect(atStrongAcid.distributionRatioD).toBeLessThan(0.01);
    expect(atStrongBase.distributionRatioD).toBeLessThan(0.05);
  });

  it("identifies the NaHCO3 pH ~8 window to separate a carboxylic acid from a weakly acidic phenol plus HCl back-extraction", () => {
    const sep = optimizePhSwingSeparation({
      soluteA: { name: "Benzoic acid", kd: 30, ionizationClass: "acid", pKa: 4.2 },
      soluteB: { name: "2-Naphthol", kd: 45, ionizationClass: "acid", pKa: 9.5 },
      aqueousVolumeMl: 100,
      organicVolumePerStageMl: 50,
      stages: 3,
    });

    expect(sep.optimalPh).toBeGreaterThanOrEqual(7.4);
    expect(sep.optimalPh).toBeLessThanOrEqual(8.8);
    expect(sep.recommendedAqueousReagent).toContain("NaHCO3");
    expect(sep.organicPhaseSolute).toBe("2-Naphthol");
    expect(sep.aqueousPhaseSolute).toBe("Benzoic acid");
    expect(sep.organicSoluteRecoveryPct).toBeGreaterThan(99.5);
    expect(sep.aqueousSoluteRetentionPct).toBeGreaterThan(99.0);
    expect(sep.equimolarOrganicPurityPct).toBeGreaterThan(99.0);

    // Acidifying the bicarbonate aqueous phase to pH ~1.2 back-extracts benzoic acid quantitatively
    expect(sep.backExtractionPh).toBeLessThanOrEqual(2.0);
    expect(sep.backExtractionRecoveryPct).toBeGreaterThan(99.5);
  });

  it("separates a basic amine from a neutral compound via acidic wash and alkaline NaOH pH-swing back-extraction", () => {
    const sep = optimizePhSwingSeparation({
      soluteA: { name: "Benzylamine", kd: 25, ionizationClass: "base", pKa: 9.35 },
      soluteB: { name: "Biphenyl", kd: 80, ionizationClass: "neutral" },
      aqueousVolumeMl: 100,
      organicVolumePerStageMl: 50,
      stages: 3,
    });

    expect(sep.optimalPh).toBeLessThanOrEqual(4.8);
    expect(sep.organicPhaseSolute).toBe("Biphenyl");
    expect(sep.aqueousPhaseSolute).toBe("Benzylamine");
    expect(sep.organicSoluteRecoveryPct).toBeGreaterThan(99.9);
    expect(sep.aqueousSoluteRetentionPct).toBeGreaterThan(99.8);
    expect(sep.backExtractionPh).toBeGreaterThanOrEqual(12.0);
    expect(sep.backExtractionReagent).toContain("NaOH");
    expect(sep.backExtractionRecoveryPct).toBeGreaterThan(99.5);
  });

  it("flags water-miscible solvent failure, density-match phase inversion, and Pickering particulate emulsions", () => {
    expect(EXTRACTION_SOLVENT_CATALOG.length).toBeGreaterThanOrEqual(15);
    expect(lookupExtractionSolvent("CH2Cl2")?.id).toBe("dcm");

    const miscible = evaluateEmulsionRisk({ organicSolvent: "THF" });
    expect(miscible.isWaterMiscibleFailure).toBe(true);
    expect(miscible.riskLevel).toBe("critical");

    const densityMatched = evaluateEmulsionRisk({
      organicSolvent: "EtOAc",
      organicDensityOverrideGPerMl: 1.01,
      aqueousWashType: "water",
    });
    expect(densityMatched.organicLayerPosition).toBe("ambiguous_inversion_risk");
    expect(densityMatched.warnings.some((w) => w.includes("density match"))).toBe(true);

    const dcmClean = evaluateEmulsionRisk({
      organicSolvent: "DCM",
      aqueousWashType: "water",
    });
    expect(dcmClean.organicLayerPosition).toBe("bottom");
    expect(dcmClean.riskLevel).toBe("low");

    const dcmAlkalinePickering = evaluateEmulsionRisk({
      organicSolvent: "DCM",
      aqueousWashType: "dilute_naoh",
      hasMetalSaltsOrParticulates: true,
    });
    expect(dcmAlkalinePickering.riskLevel).toBe("high");
    expect(
      dcmAlkalinePickering.mitigationActions.some(
        (m) => m.includes("Celite") || m.includes("Rochelle salt"),
      ),
    ).toBe(true);
  });

  it("selects MgSO4, Na2SO4, or K2CO3 appropriately for routine workups and enforces the 32.4 °C Na2SO4 limit", () => {
    expect(DESICCANT_CATALOG.map((d) => d.id)).toEqual([
      "MgSO4",
      "Na2SO4",
      "K2CO3",
      "CaH2",
      "3A MS",
      "4A MS",
    ]);

    // Carboxylic acid in wet EtOAc -> brine pre-wash + MgSO4; K2CO3 rejected
    const acidInEtoac = recommendWorkupDesiccant({
      organicSolvent: "EtOAc",
      organicVolumeMl: 150,
      functionalGroups: ["carboxylic_acid"],
      dryingGoal: "routine_workup",
    });
    expect(acidInEtoac.optimalDesiccant).toBe("MgSO4");
    expect(acidInEtoac.recommendedBrinePreWash).toBe(true);
    expect(
      acidInEtoac.rankedCandidates.find((c) => c.id === "K2CO3")?.compatible,
    ).toBe(false);

    // Acid-sensitive epoxide + acetal in Et2O -> MgSO4 & K2CO3 rejected -> neutral Na2SO4 selected
    const epoxideWorkup = recommendWorkupDesiccant({
      organicSolvent: "Et2O",
      organicVolumeMl: 100,
      functionalGroups: ["epoxide", "acetal_ketal"],
      dryingGoal: "routine_workup",
      ambientTempC: 22,
    });
    expect(epoxideWorkup.optimalDesiccant).toBe("Na2SO4");
    expect(
      epoxideWorkup.rankedCandidates.find((c) => c.id === "MgSO4")?.compatible,
    ).toBe(false);

    // Above 32.4 C, Glauber's salt Na2SO4·10H2O decomposes
    const hotNa2so4Check = recommendWorkupDesiccant({
      organicSolvent: "Et2O",
      functionalGroups: ["epoxide"],
      ambientTempC: 35,
    });
    expect(
      hotNa2so4Check.rankedCandidates.find((c) => c.id === "Na2SO4")?.compatible,
    ).toBe(false);

    // Basic amine extract in DCM -> K2CO3 optimal
    const amineWorkup = recommendWorkupDesiccant({
      organicSolvent: "DCM",
      organicVolumeMl: 100,
      functionalGroups: ["amine", "pyridine_heterocycle"],
      dryingGoal: "routine_workup",
    });
    expect(amineWorkup.optimalDesiccant).toBe("K2CO3");
  });

  it("distinguishes 3A MS vs 4A MS by pore-size exclusion and restricts CaH2 to compatible anhydrous distillations", () => {
    // Small polar solvents (MeOH, MeCN) co-adsorb into 4A MS -> 3A MS wins
    const dryMeoh = recommendWorkupDesiccant({
      organicSolvent: "MeOH",
      organicVolumeMl: 100,
      dryingGoal: "ultra_dry_polishing",
    });
    expect(dryMeoh.optimalDesiccant).toBe("3A MS");
    expect(dryMeoh.rankedCandidates.find((c) => c.id === "4A MS")?.compatible).toBe(false);
    expect(dryMeoh.rankedCandidates.find((c) => c.id === "CaH2")?.compatible).toBe(false);

    // Larger aprotic ether (THF) -> 4A MS wins for ultra-dry polishing
    const dryThf = recommendWorkupDesiccant({
      organicSolvent: "THF",
      organicVolumeMl: 250,
      dryingGoal: "ultra_dry_polishing",
    });
    expect(dryThf.optimalDesiccant).toBe("4A MS");
    expect(dryThf.expectedResidualWaterPpm).toBeLessThanOrEqual(15);

    // Inert-gas anhydrous distillation of Et3N -> CaH2 optimal; CHCl3 -> CaH2 forbidden
    const distillEt3n = recommendWorkupDesiccant({
      organicSolvent: "Et3N",
      organicVolumeMl: 200,
      dryingGoal: "anhydrous_distillation",
    });
    expect(distillEt3n.optimalDesiccant).toBe("CaH2");

    const distillChcl3 = recommendWorkupDesiccant({
      organicSolvent: "CHCl3",
      organicVolumeMl: 200,
      dryingGoal: "anhydrous_distillation",
    });
    expect(distillChcl3.rankedCandidates.find((c) => c.id === "CaH2")?.compatible).toBe(
      false,
    );
  });

  it("builds an integrated multi-stage extraction, emulsion audit, and desiccant workup plan", () => {
    const plan = planLiquidExtractionWorkup({
      organicSolvent: "2-MeTHF",
      aqueousVolumeMl: 80,
      organicVolumePerStageMl: 40,
      stages: 3,
      logP: 1.4, // K_D = 25.12
      ionizationClass: "base",
      pKa: 9.6,
      pH: 12.6,
      aqueousWashType: "dilute_naoh",
    });

    expect(plan.extraction.multiStageRecoveryPct).toBeGreaterThan(99.9);
    expect(plan.emulsionAudit.organicLayerPosition).toBe("top");
    expect(plan.desiccantPlan.recommendedBrinePreWash).toBe(true);
    expect(plan.desiccantPlan.optimalDesiccant).toBe("K2CO3");
  });
});
