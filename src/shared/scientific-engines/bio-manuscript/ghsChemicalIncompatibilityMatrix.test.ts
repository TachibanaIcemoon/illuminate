import { describe, expect, it } from "vitest";
import {
  auditReactionOrWasteMixture,
  classifyReagentHazardGroup,
  evaluateBinaryIncompatibility,
  getSafeQuenchProcedure,
  listReactiveHazardGroups,
} from "./ghsChemicalIncompatibilityMatrix.js";

describe("ghsChemicalIncompatibilityMatrix", () => {
  it("exposes all 18 EPA/NOAA reactive hazard groups and classifies modified lab reagent names", () => {
    const groups = listReactiveHazardGroups();
    expect(groups).toHaveLength(18);
    expect(groups.map((g) => g.epaGroupNumber)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    ]);
    expect(new Set(groups.map((g) => g.id)).size).toBe(18);

    const nah = classifyReagentHazardGroup("60% NaH in mineral oil");
    expect(nah.isRecognized).toBe(true);
    expect(nah.primaryGroup).toBe("STRONG_REDUCING_HYDRIDES");
    expect(nah.ghsHazardStatements).toContain("H260");

    const hno3 = classifyReagentHazardGroup("conc. HNO3");
    expect(hno3.primaryGroup).toBe("ACIDS_OXIDIZING");

    const pdc = classifyReagentHazardGroup("10% Pd-C");
    expect(pdc.primaryGroup).toBe("PYROPHORIC_HYDROGENATION_CATALYSTS");

    const nbuli = classifyReagentHazardGroup("2.5 M n-BuLi in hexanes");
    expect(nbuli.primaryGroup).toBe("PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS");

    const piranha = classifyReagentHazardGroup("spent piranha solution");
    expect(piranha.primaryGroup).toBe("STRONG_OXIDIZERS_PEROXIDES");
    expect(piranha.secondaryGroups).toContain("ACIDS_STRONG_NON_OXIDIZING");
  });

  it("flags NaH / KOtBu + DMF / DMSO polar aprotic thermal runaways symmetrically with onset temperatures", () => {
    const nahDmf = evaluateBinaryIncompatibility("NaH", "DMF");
    const dmfNah = evaluateBinaryIncompatibility("N,N-dimethylformamide", "60% NaH");
    expect(nahDmf.severity).toBe("CRITICAL");
    expect(nahDmf.isCompatible).toBe(false);
    expect(nahDmf.onsetTemperatureC).toBe(26);
    expect(nahDmf.consequences).toContain("THERMAL_RUNAWAY");
    expect(nahDmf.consequences).toContain("FLAMMABLE_GAS_H2");
    expect(dmfNah.severity).toBe(nahDmf.severity);
    expect(dmfNah.onsetTemperatureC).toBe(nahDmf.onsetTemperatureC);
    expect(dmfNah.consequences).toEqual(nahDmf.consequences);

    const nahDmso = evaluateBinaryIncompatibility("sodium hydride", "DMSO");
    expect(nahDmso.severity).toBe("CRITICAL");
    expect(nahDmso.onsetTemperatureC).toBe(40);
    expect(nahDmso.consequences).toContain("THERMAL_RUNAWAY");

    const kotbuDmso = evaluateBinaryIncompatibility("KOtBu", "DMSO");
    expect(kotbuDmso.severity).toBe("CRITICAL");
    expect(kotbuDmso.onsetTemperatureC).toBe(50);
    expect(kotbuDmso.consequences).toContain("THERMAL_RUNAWAY");

    const kotbuDmf = evaluateBinaryIncompatibility("t-BuOK", "DMF");
    expect(kotbuDmf.severity).toBe("CRITICAL");
    expect(kotbuDmf.consequences).toContain("THERMAL_RUNAWAY");
  });

  it("flags acid + NaCN / NaN3 / bleach lethal & explosive gas evolution (including weak carboxylic acids)", () => {
    const hclNacn = evaluateBinaryIncompatibility("HCl", "NaCN");
    expect(hclNacn.severity).toBe("CRITICAL");
    expect(hclNacn.consequences).toContain("TOXIC_GAS_HCN");
    expect(hclNacn.hazardousProducts.join(" ")).toContain("HCN");

    // Even weak acetic acid (pKa 4.76) protonates CN- (HCN pKa 9.21), N3- (HN3 pKa 4.65), and bleach!
    const acohKcn = evaluateBinaryIncompatibility("AcOH", "KCN");
    expect(acohKcn.severity).toBe("CRITICAL");
    expect(acohKcn.consequences).toContain("TOXIC_GAS_HCN");

    const h2so4Nan3 = evaluateBinaryIncompatibility("H2SO4", "NaN3");
    expect(h2so4Nan3.severity).toBe("CRITICAL");
    expect(h2so4Nan3.consequences).toContain("TOXIC_EXPLOSIVE_GAS_HN3");
    expect(h2so4Nan3.hazardousProducts.join(" ")).toContain("HN3");

    const hclBleach = evaluateBinaryIncompatibility("1 M HCl", "household bleach");
    expect(hclBleach.severity).toBe("CRITICAL");
    expect(hclBleach.consequences).toContain("TOXIC_GAS_CL2");
    expect(hclBleach.hazardousProducts.join(" ")).toContain("Cl2");

    // Secondary azide hazards: bleach + NaN3 -> ClN3 explosion; NaN3 + DCM -> diazidomethane explosion
    const bleachAzide = evaluateBinaryIncompatibility("NaOCl", "sodium azide");
    expect(bleachAzide.severity).toBe("CRITICAL");
    expect(bleachAzide.hazardousProducts.join(" ")).toContain("ClN3");

    const dcmAzide = evaluateBinaryIncompatibility("DCM", "NaN3");
    expect(dcmAzide.severity).toBe("CRITICAL");
    expect(dcmAzide.consequences).toContain("EXPLOSION_DETONATION");
    expect(dcmAzide.hazardousProducts.join(" ")).toContain("CH2(N3)2");
  });

  it("flags piranha solution + organic solvents as CRITICAL explosion / TATP detonation hazards", () => {
    const piranhaAcetone = evaluateBinaryIncompatibility("piranha", "acetone");
    expect(piranhaAcetone.severity).toBe("CRITICAL");
    expect(piranhaAcetone.consequences).toContain("EXPLOSION_DETONATION");
    expect(piranhaAcetone.consequences).toContain("THERMAL_RUNAWAY");
    expect(piranhaAcetone.hazardousProducts.join(" ")).toContain("TATP");

    for (const solvent of ["iPrOH", "EtOH", "THF", "DMF", "DCM", "hexane"]) {
      const result = evaluateBinaryIncompatibility(solvent, "H2SO4 + H2O2");
      expect(result.severity).toBe("CRITICAL");
      expect(result.isCompatible).toBe(false);
      expect(result.consequences).toContain("EXPLOSION_DETONATION");
    }
  });

  it("flags oxidizing mineral acids (HNO3 / HClO4) + alcohols as CRITICAL nitration/oxidation explosions", () => {
    const hno3Etoh = evaluateBinaryIncompatibility("HNO3", "EtOH");
    expect(hno3Etoh.severity).toBe("CRITICAL");
    expect(hno3Etoh.consequences).toContain("EXPLOSION_DETONATION");
    expect(hno3Etoh.consequences).toContain("THERMAL_RUNAWAY");
    expect(hno3Etoh.consequences).toContain("TOXIC_GAS_NO2");

    const hno3Meoh = evaluateBinaryIncompatibility("MeOH", "fuming nitric acid");
    expect(hno3Meoh.severity).toBe("CRITICAL");
    expect(hno3Meoh.consequences).toContain("EXPLOSION_DETONATION");

    const hclo4Glycerol = evaluateBinaryIncompatibility("HClO4", "glycerol");
    expect(hclo4Glycerol.severity).toBe("CRITICAL");
    expect(hclo4Glycerol.consequences).toContain("EXPLOSION_DETONATION");
  });

  it("distinguishes Class A (iPr2O) and Class B (THF / Et2O) peroxide-forming ethers with air vs water", () => {
    const thfAir = evaluateBinaryIncompatibility("THF", "air");
    expect(thfAir.severity).toBe("INCOMPATIBLE");
    expect(thfAir.consequences).toContain("PEROXIDE_AUTOOXIDATION");

    const et2oO2 = evaluateBinaryIncompatibility("Et2O", "O2");
    expect(et2oO2.severity).toBe("INCOMPATIBLE");
    expect(et2oO2.consequences).toContain("PEROXIDE_AUTOOXIDATION");

    const ipr2oAir = evaluateBinaryIncompatibility("diisopropyl ether", "air");
    expect(ipr2oAir.severity).toBe("CRITICAL");
    expect(ipr2oAir.consequences).toContain("PEROXIDE_AUTOOXIDATION");
    expect(ipr2oAir.consequences).toContain("EXPLOSION_DETONATION");

    // THF + liquid water is a standard benign co-solvent system
    const thfWater = evaluateBinaryIncompatibility("THF", "H2O");
    expect(thfWater.severity).toBe("SAFE");
    expect(thfWater.isCompatible).toBe(true);
  });

  it("flags RLi, Grignard, and Pd-C pyrophoric hazards with air and MeOH while permitting safe media", () => {
    const tbuliAir = evaluateBinaryIncompatibility("t-BuLi", "air");
    expect(tbuliAir.severity).toBe("CRITICAL");
    expect(tbuliAir.consequences).toContain("PYROPHORIC_FIRE");

    const nbuliMeoh = evaluateBinaryIncompatibility("n-BuLi", "MeOH");
    expect(nbuliMeoh.severity).toBe("CRITICAL");
    expect(nbuliMeoh.consequences).toContain("PYROPHORIC_FIRE");
    expect(nbuliMeoh.consequences).toContain("FLAMMABLE_GAS_ALKANE");

    const grignardMeoh = evaluateBinaryIncompatibility("PhMgBr", "MeOH");
    expect(grignardMeoh.severity).toBe("CRITICAL");
    expect(grignardMeoh.consequences).toContain("PYROPHORIC_FIRE");

    const pdcAir = evaluateBinaryIncompatibility("Pd-C", "air");
    expect(pdcAir.severity).toBe("CRITICAL");
    expect(pdcAir.consequences).toContain("PYROPHORIC_FIRE");

    const pdcMeoh = evaluateBinaryIncompatibility("10% Pd/C", "MeOH");
    expect(pdcMeoh.severity).toBe("CRITICAL");
    expect(pdcMeoh.consequences).toContain("PYROPHORIC_FIRE");

    // Safe / temperature-controlled combinations
    expect(evaluateBinaryIncompatibility("Pd/C", "H2O").severity).toBe("SAFE");
    expect(evaluateBinaryIncompatibility("n-BuLi", "hexanes").severity).toBe("SAFE");
    expect(evaluateBinaryIncompatibility("MeMgBr", "THF").severity).toBe("SAFE");
    const nbuliThf = evaluateBinaryIncompatibility("n-BuLi", "THF");
    expect(nbuliThf.severity).toBe("CAUTION");
    expect(nbuliThf.onsetTemperatureC).toBe(0);
  });

  it("returns tailored deterministic safe quench procedures for hydrides, RLi, Pd/C, piranha, and NaCN", () => {
    const lahQuench = getSafeQuenchProcedure("LiAlH4");
    expect(lahQuench.inertAtmosphereRequired).toBe(true);
    expect(lahQuench.quenchReagentSequence.join(" ")).toContain("Fieser");
    expect(lahQuench.quenchReagentSequence.join(" ")).toContain("15% aq. NaOH");

    const rliQuench = getSafeQuenchProcedure("t-BuLi");
    expect(rliQuench.inertAtmosphereRequired).toBe(true);
    expect(rliQuench.recommendedTemperatureC).toContain("-78 °C");
    expect(rliQuench.quenchReagentSequence.join(" ")).toContain("iPrOH");

    const pdcQuench = getSafeQuenchProcedure("Pd-C");
    expect(pdcQuench.wasteStreamCategory).toBe("SUBMERGED_CATALYST_SOLID");
    expect(pdcQuench.quenchReagentSequence.join(" ")).toContain("Celite");
    expect(pdcQuench.forbiddenQuenchAgents.join(" ")).toContain("dry");

    const piranhaQuench = getSafeQuenchProcedure("piranha");
    expect(piranhaQuench.wasteStreamCategory).toBe("AQUEOUS_OXIDIZER_INORGANIC");
    expect(piranhaQuench.quenchReagentSequence.join(" ")).toContain("Crushed ice");
    expect(piranhaQuench.forbiddenQuenchAgents.join(" ")).toContain("acetone");

    const nacnQuench = getSafeQuenchProcedure("NaCN");
    expect(nacnQuench.wasteStreamCategory).toBe("AQUEOUS_ALKALINE_CYANIDE_AZIDE");
    expect(nacnQuench.quenchReagentSequence.join(" ")).toContain("pH >= 12");
  });

  it("audits multi-component mixtures for pairwise flags, peroxide shelf-life limits, and waste segregation", () => {
    const safeWorkup = auditReactionOrWasteMixture(["EtOAc", "hexanes", "brine"]);
    expect(safeWorkup.isSafeToMix).toBe(true);
    expect(safeWorkup.overallSeverity).toBe("SAFE");
    expect(safeWorkup.pairwiseFlags).toHaveLength(0);

    const dangerousWaste = auditReactionOrWasteMixture([
      "spent piranha",
      "acetone",
      "DCM",
      "THF",
      "iPr2O",
    ]);
    expect(dangerousWaste.isSafeToMix).toBe(false);
    expect(dangerousWaste.overallSeverity).toBe("CRITICAL");
    expect(dangerousWaste.pairwiseFlags.length).toBeGreaterThanOrEqual(4);
    expect(dangerousWaste.pairwiseFlags[0]?.severity).toBe("CRITICAL");

    expect(dangerousWaste.peroxideWarnings).toHaveLength(2);
    const classAWarn = dangerousWaste.peroxideWarnings.find(
      (w) => w.peroxideClass === "CLASS_A_SEVERE_STORAGE"
    );
    const classBWarn = dangerousWaste.peroxideWarnings.find(
      (w) => w.peroxideClass === "CLASS_B_CONCENTRATION"
    );
    expect(classAWarn?.maxOpenedStorageMonths).toBe(3);
    expect(classBWarn?.maxOpenedStorageMonths).toBe(6);

    expect(dangerousWaste.wasteSegregationWarnings.length).toBeGreaterThanOrEqual(2);
    expect(dangerousWaste.wasteSegregationWarnings.join(" ")).toContain("HALOGENATED");
    expect(dangerousWaste.wasteSegregationWarnings.join(" ")).toContain("CRITICAL WASTE VIOLATION");
  });
});
