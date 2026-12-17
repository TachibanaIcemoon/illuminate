import { describe, expect, it } from "vitest";
import {
  FARADAY_CONSTANT_C_PER_MOL,
  FARADAY_CONSTANT_MAH_PER_MOL,
  SUPPORTING_ELECTROLYTE_CATALOG,
  classifyCurrentDensityRegime,
  computeElectrosynthesisYieldAndFaradaicEfficiency,
  computeImmersedElectrodeAreaCm2,
  computeSupportingElectrolyte,
  formatElectrolysisDuration,
  planElectrosynthesisFaraday,
  resolveSupportingElectrolyte,
  scaleElectrosynthesisPlan,
} from "./electrosynthesisFaradayScale.js";

describe("electrosynthesisFaradayScale preparative organic electrosynthesis engine", () => {
  it("computes Q_theo, duration t_min at 2.2 F/mol, current density j, Bu4NPF6 mass, and FE% from isolated yield", () => {
    // 0.50 mmol substrate, 2e^- oxidation, 2.2 F/mol (10% excess), 10.0 mA constant current,
    // 0.8 cm x 2.5 cm single-face graphite plate (2.0 cm^2 => j = 5.0 mA/cm^2),
    // 5.0 mL of 0.10 M Bu4NPF6, 82.5% isolated yield => FE = 82.5% * (2.0 / 2.2) = 75.0%.
    const plan = planElectrosynthesisFaraday({
      substrateMmol: 0.5,
      electronsPerMolecule: 2,
      chargeEquivalentsFPerMol: 2.2,
      appliedCurrentMa: 10.0,
      electrodeGeometry: {
        kind: "plate",
        widthCm: 0.8,
        immersedDepthCm: 2.5,
        activeFaces: 1,
      },
      counterElectrodeAreaCm2: 2.5,
      reactionVolumeMl: 5.0,
      supportingElectrolyte: {
        electrolyte: "Bu4NPF6",
        concentrationM: 0.1,
      },
      isolatedYieldPercent: 82.5,
    });

    const expectedQTheo = 0.5e-3 * 2 * FARADAY_CONSTANT_C_PER_MOL; // 96.48533212 C
    const expectedQApplied = 0.5e-3 * 2.2 * FARADAY_CONSTANT_C_PER_MOL; // 106.133865332 C
    const expectedDurationSec = expectedQApplied / 0.01; // 10613.3865332 s

    expect(FARADAY_CONSTANT_MAH_PER_MOL).toBeCloseTo(26801.48114444, 6);
    expect(plan.substrateMol).toBeCloseTo(5.0e-4, 10);
    expect(plan.substrateConcentrationM).toBeCloseTo(0.1, 10);
    expect(plan.theoreticalChargeCoulombs).toBeCloseTo(expectedQTheo, 8);
    expect(plan.theoreticalChargeMah).toBeCloseTo(expectedQTheo / 3.6, 8);
    expect(plan.appliedChargeCoulombs).toBeCloseTo(expectedQApplied, 8);
    expect(plan.chargeExcessRatio).toBeCloseTo(1.1, 10);
    expect(plan.chargeExcessPercent).toBeCloseTo(10.0, 8);
    expect(plan.chargeRegime).toBe("superstoichiometric_excess");

    expect(plan.durationSec).toBeCloseTo(expectedDurationSec, 6);
    expect(plan.durationMin).toBeCloseTo(expectedDurationSec / 60, 8); // ~176.8898 min
    expect(plan.formattedDuration).toBe("2 h 56 min 53 s");

    expect(plan.electrodeAreaCm2).toBeCloseTo(2.0, 10);
    expect(plan.currentDensityMaPerCm2).toBeCloseTo(5.0, 10);
    expect(plan.counterCurrentDensityMaPerCm2).toBeCloseTo(4.0, 10);
    expect(plan.currentDensityRegime).toBe("standard_preparative");

    expect(plan.supportingElectrolyte).not.toBeNull();
    expect(plan.supportingElectrolyte?.electrolyte.id).toBe("Bu4NPF6");
    expect(plan.supportingElectrolyte?.amountMmol).toBeCloseTo(0.5, 10);
    expect(plan.supportingElectrolyte?.pureMassMg).toBeCloseTo(
      0.5 * SUPPORTING_ELECTROLYTE_CATALOG.Bu4NPF6.molarMassGPerMol,
      6,
    ); // 193.715 mg
    expect(plan.supportingElectrolyte?.electrolyteToSubstrateRatio).toBeCloseTo(1.0, 10);

    expect(plan.postRunEfficiency).not.toBeNull();
    expect(plan.postRunEfficiency?.isolatedProductMmol).toBeCloseTo(0.4125, 10);
    expect(plan.postRunEfficiency?.faradaicEfficiencyPercent).toBeCloseTo(75.0, 8);
    expect(plan.postRunEfficiency?.exceedsSinglePassFaradaicLimit).toBe(false);
  });

  it("calculates purity-corrected LiClO4, alias lookup for TBAPF6/TBAB, custom salts, and safety warnings", () => {
    // 0.20 M LiClO4 (106.39 g/mol) in 10.0 mL at 98.0% reagent assay purity
    const liClo4 = computeSupportingElectrolyte({
      electrolyte: "LiClO4",
      reactionVolumeMl: 10.0,
      concentrationM: 0.2,
      purityPercent: 98.0,
      substrateMmol: 1.0,
    });

    expect(liClo4.amountMmol).toBeCloseTo(2.0, 10);
    expect(liClo4.pureMassMg).toBeCloseTo(212.78, 6);
    expect(liClo4.weighMassMg).toBeCloseTo(212.78 / 0.98, 6);
    expect(liClo4.electrolyteToSubstrateRatio).toBeCloseTo(2.0, 10);
    expect(liClo4.warnings.some((w) => /perchlorate/i.test(w))).toBe(true);

    // Alias resolution & redox-active halide warning + low-conductivity (< 0.02 M) warning
    expect(resolveSupportingElectrolyte("n-Bu4NPF6").id).toBe("Bu4NPF6");
    expect(resolveSupportingElectrolyte("TBAPF6").id).toBe("Bu4NPF6");
    const tbabLowConc = computeSupportingElectrolyte({
      electrolyte: "TBAB",
      reactionVolumeMl: 20.0,
      concentrationM: 0.01,
    });
    expect(tbabLowConc.electrolyte.id).toBe("Bu4NBr");
    expect(tbabLowConc.pureMassMg).toBeCloseTo(0.2 * 322.37, 6);
    expect(tbabLowConc.warnings.some((w) => /REDOX NOTE/i.test(w))).toBe(true);
    expect(tbabLowConc.warnings.some((w) => /LOW CONDUCTIVITY/i.test(w))).toBe(true);

    // Custom supporting electrolyte (e.g., Bu4NBArF4, MW = 1105.68 g/mol)
    const customSalt = computeSupportingElectrolyte({
      electrolyte: {
        name: "Bu4NBArF4",
        formula: "C48H48BF24N",
        molarMassGPerMol: 1105.68,
      },
      reactionVolumeMl: 4.0,
      concentrationM: 0.05,
    });
    expect(customSalt.electrolyte.id).toBe("custom");
    expect(customSalt.pureMassMg).toBeCloseTo(0.2 * 1105.68, 6);
  });

  it("solves required current I_mA for targetDurationMin from substrate mass and computes cell energetics + STY", () => {
    // 180.20 mg substrate (MW 180.20 g/mol => 1.00 mmol), z = 2, 2.5 F/mol, finish in 120.0 min
    const plan = planElectrosynthesisFaraday({
      substrateMassMg: 180.2,
      substrateMolarMassGPerMol: 180.2,
      electronsPerMolecule: 2,
      chargeEquivalentsFPerMol: 2.5,
      targetDurationMin: 120.0,
      electrodeAreaCm2: 4.0,
      reactionVolumeMl: 10.0,
      averageCellVoltageV: 3.6,
      productMolarMassGPerMol: 210.23,
      isolatedYieldPercent: 80.0,
    });

    const expectedChargeC = 1.0e-3 * 2.5 * FARADAY_CONSTANT_C_PER_MOL; // 241.2133303 C
    const expectedCurrentMa = (expectedChargeC / (120 * 60)) * 1000; // ~33.50185 mA

    expect(plan.substrateMmol).toBeCloseTo(1.0, 10);
    expect(plan.durationMin).toBeCloseTo(120.0, 10);
    expect(plan.appliedCurrentMa).toBeCloseTo(expectedCurrentMa, 8);
    expect(plan.currentDensityMaPerCm2).toBeCloseTo(expectedCurrentMa / 4.0, 8);

    // Isolated product: 0.80 mmol * 210.23 mg/mmol = 168.184 mg = 0.168184 g in 0.010 L over 2.0 h
    // STY = 0.168184 / (0.010 * 2.0) = 8.4092 g L^-1 h^-1
    expect(plan.postRunEfficiency?.isolatedProductMassMg).toBeCloseTo(168.184, 6);
    expect(plan.postRunEfficiency?.faradaicEfficiencyPercent).toBeCloseTo(
      80.0 * (2.0 / 2.5),
      8,
    ); // 64.0%
    expect(plan.spaceTimeYieldGPerLPerHour).toBeCloseTo(8.4092, 6);

    expect(plan.energetics).not.toBeNull();
    const expectedEnergyJ = expectedChargeC * 3.6;
    const expectedEnergyKwh = expectedEnergyJ / 3_600_000;
    expect(plan.energetics?.totalEnergyJoules).toBeCloseTo(expectedEnergyJ, 6);
    expect(plan.energetics?.specificEnergyKwhPerKgProduct).toBeCloseTo(
      expectedEnergyKwh / (0.168184 * 1e-3),
      6,
    );
  });

  it("handles 2:1 Kolbe homocoupling dimerization stoichiometry accurately from weighed isolated dimer mass", () => {
    // 2 RCOOH -> R-R + 2 CO2 + 2 H+ + 2 e^-:
    // z = 1 electron per RCOOH molecule, substrateEquivalentsPerProduct = 2 RCOOH per dimer R-R.
    // 2.00 mmol RCOOH => Q_theo = 2.00e-3 * 1 * F; theoretical max dimer = 1.00 mmol.
    // Passed 1.20 F/mol substrate => Q_passed = 2.40e-3 * F.
    // Isolated 151.68 mg dimer (MW 202.24 g/mol => 0.750 mmol dimer = 75.0% isolated yield).
    // Productive charge = 0.750e-3 mol dimer * 2 e^-/dimer * F = 1.50e-3 * F => FE = 1.50 / 2.40 = 62.5%!
    const fe = computeElectrosynthesisYieldAndFaradaicEfficiency({
      substrateMmol: 2.0,
      electronsPerMolecule: 1,
      substrateEquivalentsPerProduct: 2,
      chargeEquivalentsFPerMol: 1.2,
      productMolarMassGPerMol: 202.24,
      isolatedProductMassMg: 151.68,
    });

    expect(fe.theoreticalMaxProductMmol).toBeCloseTo(1.0, 10);
    expect(fe.isolatedProductMmol).toBeCloseTo(0.75, 8);
    expect(fe.isolatedYieldPercent).toBeCloseTo(75.0, 8);
    expect(fe.electronsPerProductMolecule).toBe(2);
    expect(fe.productiveChargeCoulombs).toBeCloseTo(
      1.5e-3 * FARADAY_CONSTANT_C_PER_MOL,
      6,
    );
    expect(fe.faradaicEfficiencyPercent).toBeCloseTo(62.5, 8);
  });

  it("flags electro-initiated radical-chain reactions with substoichiometric F/mol and >100% apparent FE", () => {
    // Radical-polar crossover initiated with 0.20 F/mol for nominal 1e^- reaction giving 86.0% isolated yield
    const chainPlan = planElectrosynthesisFaraday({
      substrateMmol: 1.0,
      electronsPerMolecule: 1,
      chargeEquivalentsFPerMol: 0.2,
      appliedCurrentMa: 5.0,
      isolatedYieldPercent: 86.0,
    });

    expect(chainPlan.chargeRegime).toBe("substoichiometric_catalytic");
    expect(chainPlan.postRunEfficiency?.faradaicEfficiencyPercent).toBeCloseTo(
      430.0,
      8,
    );
    expect(chainPlan.postRunEfficiency?.exceedsSinglePassFaradaicLimit).toBe(true);
    expect(chainPlan.warnings.some((w) => /SUBSTOICHIOMETRIC CHARGE/i.test(w))).toBe(
      true,
    );
    expect(chainPlan.warnings.some((w) => /APPARENT FE > 100%/i.test(w))).toBe(true);
  });

  it("computes plate (with 3D edges) and cylindrical rod wetted electrode areas and current density regimes", () => {
    // Double-sided plate: 1.0 cm wide x 2.0 cm deep x 0.2 cm thick
    // Planar = 2 * 1.0 * 2.0 = 4.0 cm^2; edges = 2 * 0.2 * 2.0 + 1.0 * 0.2 = 1.0 cm^2 => total 5.0 cm^2
    const plateArea = computeImmersedElectrodeAreaCm2({
      kind: "plate",
      widthCm: 1.0,
      immersedDepthCm: 2.0,
      thicknessCm: 0.2,
      activeFaces: 2,
      includeEdges: true,
    });
    expect(plateArea).toBeCloseTo(5.0, 10);

    // Cylindrical rod: d = 0.6 cm (r = 0.3 cm), immersed L = 3.0 cm
    const rodWithTip = computeImmersedElectrodeAreaCm2({
      kind: "rod",
      diameterCm: 0.6,
      immersedDepthCm: 3.0,
      includeBottomDisk: true,
    });
    const rodNoTip = computeImmersedElectrodeAreaCm2({
      kind: "rod",
      diameterCm: 0.6,
      immersedDepthCm: 3.0,
      includeBottomDisk: false,
    });
    expect(rodNoTip).toBeCloseTo(Math.PI * 0.6 * 3.0, 10);
    expect(rodWithTip - rodNoTip).toBeCloseTo(Math.PI * 0.3 * 0.3, 10);

    expect(classifyCurrentDensityRegime(0.4)).toBe("low_analytical");
    expect(classifyCurrentDensityRegime(12.0)).toBe("standard_preparative");
    expect(classifyCurrentDensityRegime(45.0)).toBe("high_intensity");
    expect(classifyCurrentDensityRegime(150.0)).toBe("extreme_overdrive");
    expect(formatElectrolysisDuration(59.7)).toBe("1 min 0 s");
  });

  it("evaluates actual Faradaic efficiency when electrolysis is stopped early via actualDurationMin", () => {
    // Planned 2.4 F/mol on 0.50 mmol (z = 2) at 16.080888687 mA (~120 min planned),
    // stopped early at 90.0 min (1.8 F/mol actual passed) with 90.0% isolated yield => 100.0% FE!
    const currentFor2p4FIn120Min =
      ((0.5e-3 * 2.4 * FARADAY_CONSTANT_C_PER_MOL) / (120 * 60)) * 1000;

    const plan = planElectrosynthesisFaraday({
      substrateMmol: 0.5,
      electronsPerMolecule: 2,
      chargeEquivalentsFPerMol: 2.4,
      appliedCurrentMa: currentFor2p4FIn120Min,
      actualDurationMin: 90.0,
      isolatedYieldPercent: 90.0,
    });

    expect(plan.durationMin).toBeCloseTo(120.0, 8);
    expect(plan.postRunEfficiency?.passedChargeEquivalentsFPerMol).toBeCloseTo(
      1.8,
      8,
    );
    expect(plan.postRunEfficiency?.faradaicEfficiencyPercent).toBeCloseTo(100.0, 8);
  });

  it("scales preparative electrosynthesis at constant current density j across fixed-area, max-time, and numbering-up modes", () => {
    const discoveryInput = {
      substrateMmol: 0.5,
      electronsPerMolecule: 2,
      chargeEquivalentsFPerMol: 2.2,
      appliedCurrentMa: 10.0,
      electrodeAreaCm2: 2.0, // j_ref = 5.0 mA/cm^2
      reactionVolumeMl: 5.0,
      supportingElectrolyte: {
        electrolyte: "Bu4NPF6" as const,
        concentrationM: 0.1,
      },
    };

    // 1) Fixed 40.0 cm^2 parallel-plate reactor for 25.0 mmol (50x scale): I = 200 mA, V = 250 mL
    const fixedAreaScale = scaleElectrosynthesisPlan({
      reference: discoveryInput,
      targetSubstrateMmol: 25.0,
      targetElectrodeAreaCm2: 40.0,
    });
    expect(fixedAreaScale.scaleFactor).toBeCloseTo(50.0, 10);
    expect(fixedAreaScale.preservedCurrentDensityMaPerCm2).toBeCloseTo(5.0, 10);
    expect(fixedAreaScale.scalingStrategy).toBe("fixed_target_electrode_area");
    expect(fixedAreaScale.scaledPlan.appliedCurrentMa).toBeCloseTo(200.0, 10);
    expect(fixedAreaScale.scaledPlan.currentDensityMaPerCm2).toBeCloseTo(5.0, 10);
    expect(fixedAreaScale.scaledPlan.reactionVolumeMl).toBeCloseTo(250.0, 10);
    expect(fixedAreaScale.scaledPlan.supportingElectrolyte?.pureMassG).toBeCloseTo(
      50 * (0.0005 * 387.43),
      6,
    );

    // 2) Duration-constrained scale-up: complete 25.0 mmol within 120.0 min at j = 5.0 mA/cm^2
    const timeConstrainedScale = scaleElectrosynthesisPlan({
      reference: fixedAreaScale.referencePlan,
      targetSubstrateMmol: 25.0,
      maxDurationMin: 120.0,
    });
    expect(timeConstrainedScale.scalingStrategy).toBe(
      "duration_constrained_electrode_sizing",
    );
    expect(timeConstrainedScale.scaledPlan.durationMin).toBeCloseTo(120.0, 8);
    expect(timeConstrainedScale.scaledPlan.currentDensityMaPerCm2).toBeCloseTo(
      5.0,
      8,
    );

    // 3) Proportional numbering-up: preserves both j = 5.0 mA/cm^2 and original durationMin
    const numberedUp = scaleElectrosynthesisPlan({
      reference: discoveryInput,
      targetSubstrateMmol: 25.0,
    });
    expect(numberedUp.scalingStrategy).toBe("proportional_area_numbering_up");
    expect(numberedUp.scaledPlan.electrodeAreaCm2).toBeCloseTo(100.0, 10);
    expect(numberedUp.scaledPlan.appliedCurrentMa).toBeCloseTo(500.0, 10);
    expect(numberedUp.scaledPlan.durationMin).toBeCloseTo(
      numberedUp.referencePlan.durationMin,
      8,
    );
  });

  it("enforces strict validation guardrails on malformed physical and stoichiometric inputs", () => {
    expect(() =>
      planElectrosynthesisFaraday({
        substrateMmol: 0,
        electronsPerMolecule: 2,
        appliedCurrentMa: 10,
      }),
    ).toThrow(/substrateMmol/i);

    expect(() =>
      planElectrosynthesisFaraday({
        substrateMmol: 1.0,
        electronsPerMolecule: 2,
        appliedCurrentMa: 10,
        targetDurationMin: 60,
      }),
    ).toThrow(/not both/i);

    expect(() =>
      planElectrosynthesisFaraday({
        substrateMmol: 1.0,
        electronsPerMolecule: 2,
        appliedCurrentMa: 10,
        supportingElectrolyte: {
          electrolyte: "Bu4NPF6",
          concentrationM: 0.1,
        },
      }),
    ).toThrow(/reactionVolumeMl is required/i);

    expect(() => resolveSupportingElectrolyte("UnknownMagicalSalt")).toThrow(
      /Unknown supporting electrolyte/i,
    );

    expect(() =>
      computeElectrosynthesisYieldAndFaradaicEfficiency({
        substrateMmol: 1.0,
        electronsPerMolecule: 2,
        chargeEquivalentsFPerMol: 2.2,
        isolatedProductMmol: 1.05, // 105% > 100% theoretical max
      }),
    ).toThrow(/exceeds theoretical maximum/i);

    expect(() =>
      scaleElectrosynthesisPlan({
        reference: {
          substrateMmol: 0.5,
          electronsPerMolecule: 2,
          appliedCurrentMa: 10, // no electrodeAreaCm2!
        },
        targetSubstrateMmol: 10.0,
      }),
    ).toThrow(/electrodeAreaCm2/i);
  });
});
