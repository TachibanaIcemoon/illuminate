import { describe, expect, it } from "vitest";
import {
  STANDARD_ATM_MBAR,
  STANDARD_ATM_TORR,
  calculateRequiredVacuumForBoilingPoint,
  calculateVacuumBoilingPoint,
  convertPressure,
  findRotavapSolvent,
  lookupBinaryAzeotrope,
  lookupSolventMiscibility,
  planDeanStarkWaterRemoval,
  recommendRotavapSettings,
} from "./rotavapVacuumAzeotrope.js";

describe("rotavapVacuumAzeotrope scientific engine", () => {
  it("converts pressure units accurately and preserves 1 atm normal boiling point", () => {
    expect(convertPressure(1, "atm", "mbar")).toBeCloseTo(STANDARD_ATM_MBAR, 8);
    expect(convertPressure(1, "atm", "Torr")).toBeCloseTo(STANDARD_ATM_TORR, 8);
    expect(convertPressure(760, "mmHg", "kPa")).toBeCloseTo(101.325, 8);
    expect(convertPressure(100, "mbar", "Pa")).toBeCloseTo(10000, 8);
    expect(convertPressure(100, "Torr", "mbar")).toBeCloseTo(133.3223684, 5);

    const at1Atm = calculateVacuumBoilingPoint({
      solvent: "toluene",
      pressure: 760,
      pressureUnit: "Torr",
    });
    expect(at1Atm.boilingPointC).toBeCloseTo(110.6, 8);
    expect(at1Atm.boilingPointDepressionC).toBeCloseTo(0, 8);
  });

  it("evaluates exact Clausius-Clapeyron forward/inverse round-trips for custom and catalog solvents", () => {
    // Analytical check: T1 = 120 °C (393.15 K), DeltaH_vap = 40.0 kJ/mol, P2 = 38 Torr (P2/P1 = 0.05)
    // 1/T2 = 1/393.15 - (8.314462618 / 40000) * ln(0.05) = 0.0025435584 + 0.0006226975 = 0.0031662559 K^-1 -> T2 = 315.8304 K (42.6804 °C)
    const custom = calculateVacuumBoilingPoint({
      solvent: {
        name: "Model Ester",
        normalBoilingPointC: 120,
        deltaHVapKjPerMol: 40.0,
      },
      pressure: 38,
      pressureUnit: "Torr",
    });
    expect(custom.deltaHVapSource).toBe("user");
    expect(custom.boilingPointC).toBeCloseTo(42.6804, 3);

    // Trouton fallback when deltaHVapKjPerMol is omitted
    const trouton = calculateVacuumBoilingPoint({
      solvent: { normalBoilingPointC: 150, hydrogenBondingClass: "protic" },
      pressure: 20,
      pressureUnit: "mbar",
    });
    expect(trouton.deltaHVapSource).toBe("trouton_estimate");
    expect(trouton.troutonEntropyJPerMolK).toBeCloseTo(109, 6);
    expect(trouton.boilingPointC).toBeLessThan(150);

    // Forward <-> Inverse round-trip and Buchi benchmark check for DMF & Water at 40 °C vapor
    const dmfReq = calculateRequiredVacuumForBoilingPoint({
      solvent: "DMF",
      targetBoilingPointC: 40,
    });
    expect(dmfReq.requiredPressureMbar).toBeCloseTo(11.0, 0);
    const dmfRoundTrip = calculateVacuumBoilingPoint({
      solvent: "DMF",
      pressure: dmfReq.requiredPressureTorr,
      pressureUnit: "Torr",
    });
    expect(dmfRoundTrip.boilingPointC).toBeCloseTo(40, 8);

    const waterReq = calculateRequiredVacuumForBoilingPoint({
      solvent: "H2O",
      targetBoilingPointC: 40,
    });
    expect(waterReq.requiredPressureMbar).toBeCloseTo(74.2, 0);
  });

  it("applies the canonical 20-40-60 rotavap rule cleanly for standard mid-boiling solvents", () => {
    const etoac = recommendRotavapSettings({ solvent: "EtOAc" });
    expect(etoac.solventId).toBe("ethyl_acetate");
    expect(etoac.bathTempC).toBe(60);
    expect(etoac.targetVaporTempC).toBe(40);
    expect(etoac.chillerTempC).toBe(20);
    expect(etoac.adjustedForConstraint).toBe(false);
    expect(etoac.recommendedVacuumMbar).toBeGreaterThan(240);
    expect(etoac.recommendedVacuumMbar).toBeLessThan(265);
    expect(etoac.pumpRequirement).toBe("gentle_diaphragm_gt_100mbar");

    // Heat-sensitive substrate at 40 °C bath -> 20 °C vapor -> 0 °C chiller
    const gentle = recommendRotavapSettings({ solvent: "EtOAc", bathTempC: 40 });
    expect(gentle.bathTempC).toBe(40);
    expect(gentle.targetVaporTempC).toBe(20);
    expect(gentle.chillerTempC).toBe(0);
    expect(gentle.recommendedVacuumMbar).toBeLessThan(etoac.recommendedVacuumMbar);
  });

  it("enforces volatile pressure caps, peroxide warnings, condenser freezing safety, and pump floors", () => {
    // Diethyl ether boils at 34.6 °C at 1 atm -> 40 °C vapor exceeds atmospheric pressure
    const ether = recommendRotavapSettings({ solvent: "Et2O" });
    expect(ether.unconstrained204060.pressureMbar).toBeGreaterThan(STANDARD_ATM_MBAR);
    expect(ether.adjustedForConstraint).toBe(true);
    expect(ether.recommendedVacuumMbar).toBeLessThanOrEqual(850);
    expect(ether.bathTempC).toBe(40);
    expect(ether.targetVaporTempC).toBe(20);
    expect(ether.warnings.some((w) => w.includes("Peroxide hazard"))).toBe(true);

    // tert-Butanol freezes at +25.5 °C -> 20 °C chiller risks freezing solid on condenser coils
    const tbuoh = recommendRotavapSettings({ solvent: "t-BuOH" });
    expect(tbuoh.condenserFreezingRisk).toBe(true);
    expect(tbuoh.chillerTempC).toBeGreaterThan(25.5);

    // DMSO with a 10 mbar diaphragm pump floor raises required vapor & bath temperatures
    const dmso = recommendRotavapSettings({ solvent: "DMSO", minPumpVacuumMbar: 10 });
    expect(dmso.adjustedForConstraint).toBe(true);
    expect(dmso.recommendedVacuumMbar).toBeCloseTo(10, 6);
    expect(dmso.bathTempC).toBeGreaterThan(80);
  });

  it("predicts aqueous and non-aqueous liquid-liquid miscibility and density-ordered phase layers", () => {
    const dcmWater = lookupSolventMiscibility("water", "DCM");
    expect(dcmWater.classification).toBe("immiscible");
    expect(dcmWater.formsTwoPhases).toBe(true);
    expect(dcmWater.upperLayerSolventId).toBe("water");
    expect(dcmWater.lowerLayerSolventId).toBe("dichloromethane");

    const etoacWater = lookupSolventMiscibility("Water", "Ethyl acetate");
    expect(etoacWater.formsTwoPhases).toBe(true);
    expect(etoacWater.upperLayerSolventId).toBe("ethyl_acetate");
    expect(etoacWater.lowerLayerSolventId).toBe("water");

    const thfWater = lookupSolventMiscibility("THF", "water");
    expect(thfWater.classification).toBe("miscible");
    expect(thfWater.formsTwoPhases).toBe(false);
    expect(thfWater.upperLayerSolventId).toBeNull();

    // Non-aqueous defatting pairs vs miscible alcohol-alkane pair
    const hexMecn = lookupSolventMiscibility("MeCN", "n-hexane");
    expect(hexMecn.classification).toBe("immiscible");
    expect(hexMecn.upperLayerSolventId).toBe("hexane");
    expect(hexMecn.lowerLayerSolventId).toBe("acetonitrile");

    const hepMeoh = lookupSolventMiscibility("heptane", "MeOH");
    expect(hepMeoh.classification).toBe("immiscible");

    const hexEtoh = lookupSolventMiscibility("hexane", "EtOH");
    expect(hexEtoh.classification).toBe("miscible");
  });

  it("identifies minimum-boiling, maximum-boiling, and zeotropic binary pairs symmetrically", () => {
    // Classic negative-deviation maximum-boiling azeotrope: Chloroform + Acetone (64.7 °C)
    const ab = lookupBinaryAzeotrope("CHCl3", "acetone");
    const ba = lookupBinaryAzeotrope("acetone", "CHCl3");
    expect(ab.formsAzeotrope).toBe(true);
    expect(ab.behavior).toBe("maximum_boiling");
    expect(ab.azeotropeBoilingPointC).toBeCloseTo(64.7, 2);
    expect(ab.azeotropeBoilingPointC!).toBeGreaterThan(ab.solventA.normalBoilingPointC);
    expect(ab.azeotropeBoilingPointC!).toBeGreaterThan(ab.solventB.normalBoilingPointC);
    expect(ab.componentA!.weightPercent).toBeCloseTo(78.5, 2);
    expect(ba.componentB!.weightPercent).toBeCloseTo(78.5, 2);
    expect(
      ab.componentA!.moleFraction + ab.componentB!.moleFraction
    ).toBeCloseTo(1.0, 10);

    // Rotavap AcOH chaser: Toluene + Acetic acid
    const tolAcoh = lookupBinaryAzeotrope("toluene", "AcOH");
    expect(tolAcoh.formsAzeotrope).toBe(true);
    expect(tolAcoh.behavior).toBe("minimum_boiling");
    expect(tolAcoh.azeotropeBoilingPointC).toBeCloseTo(100.6, 2);
    expect(tolAcoh.componentB!.weightPercent).toBeCloseTo(28.0, 2);

    // Zeotropic mixture at 1 atm: Methanol + Water
    const meohWater = lookupBinaryAzeotrope("MeOH", "H2O");
    expect(meohWater.formsAzeotrope).toBe(false);
    expect(meohWater.azeotropeBoilingPointC).toBeNull();
  });

  it("distinguishes standard top-return vs heavy-solvent bottom-return Dean-Stark traps", () => {
    // 100 mmol condensation generating 1 equiv H2O (1.8015 g H2O)
    const tolPlan = planDeanStarkWaterRemoval({
      entrainerSolvent: "PhMe",
      reactionScaleMmol: 100,
      equivalentsWaterFormed: 1,
      trapSideArmVolumeMl: 10,
    });
    expect(tolPlan.suitableForContinuousDeanStarkTrap).toBe(true);
    expect(tolPlan.trapType).toBe("standard_top_return");
    expect(tolPlan.azeotropeBoilingPointC).toBeCloseTo(84.1, 2);
    expect(tolPlan.waterWeightPercentInAzeotrope).toBeCloseTo(20.2, 2);
    expect(tolPlan.waterMassGrams).toBeCloseTo(1.8015, 4);
    expect(tolPlan.deanStarkTrapPrimeVolumeMl).toBe(10);

    // Chloroform is denser than water (1.489 g/mL) -> must use bottom-return heavy-solvent trap
    const chcl3Plan = planDeanStarkWaterRemoval({
      entrainerSolvent: "CHCl3",
      waterToRemoveGrams: 1.0,
    });
    expect(chcl3Plan.suitableForContinuousDeanStarkTrap).toBe(true);
    expect(chcl3Plan.trapType).toBe("heavy_solvent_bottom_return");
    expect(chcl3Plan.warnings.some((w) => w.includes("bottom-return"))).toBe(true);
  });

  it("computes single-pass rotavap azeotropic water-chasing volumes for homogeneous azeotropes", () => {
    // Removing 2.0 g H2O via MeCN (16.3 wt% H2O, 83.7 wt% MeCN, rho = 0.786 g/mL)
    // Total distillate = 2.0 / 0.163 = 12.2699 g -> MeCN co-distilled = 10.2699 g -> 13.066 mL
    const mecnPlan = planDeanStarkWaterRemoval({
      entrainerSolvent: "MeCN",
      waterToRemoveGrams: 2.0,
    });
    expect(mecnPlan.formsWaterAzeotrope).toBe(true);
    expect(mecnPlan.suitableForContinuousDeanStarkTrap).toBe(false);
    expect(mecnPlan.suitableForRotavapCoevaporation).toBe(true);
    expect(mecnPlan.trapType).toBe(
      "not_applicable_homogeneous_use_sieves_or_coevaporation"
    );
    expect(mecnPlan.singlePassDistillateGrams!).toBeCloseTo(2.0 / 0.163, 3);
    expect(mecnPlan.singlePassEntrainerCoDistilledMl!).toBeCloseTo(
      (2.0 / 0.163 - 2.0) / 0.786,
      2
    );

    // Zeotropic methanol cannot azeotropically strip water
    const meohPlan = planDeanStarkWaterRemoval({
      entrainerSolvent: "MeOH",
      waterToRemoveMl: 1.0,
    });
    expect(meohPlan.formsWaterAzeotrope).toBe(false);
    expect(meohPlan.suitableForRotavapCoevaporation).toBe(false);
    expect(meohPlan.trapType).toBe("not_applicable_zeotropic");
  });

  it("validates inputs and rejects unphysical pressures, temperatures, or unknown solvents", () => {
    expect(findRotavapSolvent("nonexistent_solvent_xyz")).toBeUndefined();
    expect(() => convertPressure(0, "mbar", "Torr")).toThrow(RangeError);
    expect(() => convertPressure(-15, "Torr", "mbar")).toThrow(RangeError);
    expect(() =>
      calculateVacuumBoilingPoint({
        solvent: { normalBoilingPointC: -300, deltaHVapKjPerMol: 20 },
        pressure: 100,
      })
    ).toThrow(RangeError);
    expect(() =>
      planDeanStarkWaterRemoval({
        entrainerSolvent: "water",
        waterToRemoveGrams: 1,
      })
    ).toThrow(/cannot be water/i);
  });
});
