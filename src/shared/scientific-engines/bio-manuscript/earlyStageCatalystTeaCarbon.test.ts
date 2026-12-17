import { describe, expect, it } from "vitest";
import {
  CATALYTIC_METAL_CATALOG,
  GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH,
  SOLVENT_LCA_CARBON_CATALOG,
  computeCatalystCostContribution,
  computeMinimumViableTon,
  computeSolventEnergyCarbonFootprint,
  computeStoichiometricRawMaterialCost,
  evaluateEarlyStageCatalystTeaCarbon,
  formatEarlyStageCatalystTeaMarkdown,
  lookupCatalyticMetal,
} from "./earlyStageCatalystTeaCarbon.js";

describe("Early-Stage Catalytic Process Simple TEA & E-Factor Carbon Footprint Screener", () => {
  it("computes exact stoichiometric vs yield-, excess-, and assay-adjusted raw-material cost ($/kg product)", () => {
    // Suzuki-Miyaura coupling:
    // 4-Chloroanisole (MW 142.58, $12/kg, 1.0 eq) + PhB(OH)2 (MW 121.93, $35/kg, 1.15 eq) + K2CO3 (MW 138.21, $1.80/kg, 2.0 eq)
    // -> 4-Methoxybiphenyl (MW 184.23), 90% isolated yield
    const suzukiRm = computeStoichiometricRawMaterialCost({
      reactants: [
        { name: "4-Chloroanisole", molecularWeightGPerMol: 142.58, priceUsdPerKg: 12.0 },
        {
          name: "Phenylboronic acid",
          molecularWeightGPerMol: 121.93,
          priceUsdPerKg: 35.0,
          excessPercent: 15,
        },
        {
          name: "K2CO3",
          molecularWeightGPerMol: 138.21,
          priceUsdPerKg: 1.8,
          stoichiometricCoeff: 1,
          molarEquivalentsCharged: 2.0,
        },
      ],
      product: {
        name: "4-Methoxybiphenyl",
        molecularWeightGPerMol: 184.23,
        isolatedYieldPercent: 90,
      },
    });

    const expectedStoich = (142.58 * 12.0 + 121.93 * 35.0 + 138.21 * 1.8) / 184.23;
    const expectedActual =
      (1.0 * 142.58 * 12.0 + 1.15 * 121.93 * 35.0 + 2.0 * 138.21 * 1.8) / (0.9 * 184.23);

    expect(suzukiRm.stoichiometricRawMaterialCostUsdPerKg).toBeCloseTo(expectedStoich, 6);
    expect(suzukiRm.rawMaterialCostUsdPerKg).toBeCloseTo(expectedActual, 6);
    expect(suzukiRm.atomEconomyPercent).toBeCloseTo(
      (184.23 / (142.58 + 121.93 + 138.21)) * 100,
      6,
    );

    const shareSum = suzukiRm.breakdown.reduce(
      (acc, item) => acc + item.shareOfRawMaterialCostPercent,
      0,
    );
    expect(shareSum).toBeCloseTo(100, 8);

    // Aqueous 30 wt% H2O2 epoxidation check (assayWtFraction = 0.30 triples commercial H2O2 mass purchased)
    const epoxRm = computeStoichiometricRawMaterialCost({
      reactants: [
        { name: "Cyclohexene", molecularWeightGPerMol: 82.14, priceUsdPerKg: 3.5 },
        {
          name: "30 wt% H2O2",
          molecularWeightGPerMol: 34.01,
          priceUsdPerKg: 0.6,
          assayWtFraction: 0.3,
          molarEquivalentsCharged: 1.1,
        },
      ],
      product: { molecularWeightGPerMol: 98.14, isolatedYieldPercent: 95 },
    });
    const expectedH2o2ActualCost = ((1.1 * 34.01) / (0.3 * 0.95 * 98.14)) * 0.6;
    expect(epoxRm.breakdown[1].effectivePriceUsdPerKgActive).toBeCloseTo(2.0, 8);
    expect(epoxRm.breakdown[1].actualCostUsdPerKgProduct).toBeCloseTo(expectedH2o2ActualCost, 6);
  });

  it("computes noble and base metal catalyst cost contribution equivalently from loadingMolPercent or explicit TON", () => {
    expect(CATALYTIC_METAL_CATALOG.length).toBeGreaterThanOrEqual(12);
    expect(lookupCatalyticMetal("Palladium")?.symbol).toBe("Pd");
    expect(lookupCatalyticMetal("Fe")?.category).toBe("base");

    // 0.25 mol% Pd at 90% yield -> single-pass TON = 90 / 0.25 = 360
    const fromLoading = computeCatalystCostContribution({
      metal: "Pd",
      metalPriceUsdPerG: 40.0,
      productMolecularWeightGPerMol: 200.0,
      isolatedYieldPercent: 90,
      loadingMolPercent: 0.25,
    });

    const fromTon = computeCatalystCostContribution({
      metal: "Pd",
      metalPriceUsdPerG: 40.0,
      productMolecularWeightGPerMol: 200.0,
      isolatedYieldPercent: 90,
      ton: 360,
    });

    expect(fromLoading.singlePassTon).toBeCloseTo(360, 8);
    expect(fromTon.impliedLoadingMolPercent).toBeCloseTo(0.25, 8);
    expect(fromLoading.totalCatalystCostUsdPerKg).toBeCloseTo(
      fromTon.totalCatalystCostUsdPerKg,
      10,
    );

    // Exact check: m_Pd = 1000 * 106.42 / (200 * 360) = 1.47805556 g Pd/kg -> * $40/g = $59.122222/kg
    expect(fromLoading.metalChargedGPerKgProduct).toBeCloseTo(106420 / 72000, 6);
    expect(fromLoading.totalCatalystCostUsdPerKg).toBeCloseTo((106420 / 72000) * 40.0, 6);

    // Base metal Fe at 2.0 mol% (TON = 45) without recycle costs pennies per kg
    const ironCat = computeCatalystCostContribution({
      metal: "Fe",
      metalPriceUsdPerG: 0.002,
      productMolecularWeightGPerMol: 200.0,
      isolatedYieldPercent: 90,
      loadingMolPercent: 2.0,
    });
    expect(ironCat.metalCategory).toBe("base");
    expect(ironCat.singlePassTon).toBeCloseTo(45, 8);
    expect(ironCat.totalCatalystCostUsdPerKg).toBeLessThan(0.02);
  });

  it("models PGM recycle fraction, smelter refining loss %, heterogeneous wt% carrier loading, and ligand make-up", () => {
    // 5 wt% Pd/C at TON = 1000, MW_P = 250, Pd = $35/g, 90% catalyst recovery, 5% PGM refining loss
    // f_makeup = 1 - 0.90 * (1 - 0.05) = 1 - 0.855 = 0.145
    const pdOnCarbon = computeCatalystCostContribution({
      metal: "Pd",
      metalPriceUsdPerG: 35.0,
      productMolecularWeightGPerMol: 250.0,
      ton: 1000,
      metalLoadingWtPercent: 5,
      recycleFraction: 0.9,
      refiningLossPercent: 5,
      refiningFeeUsdPerGRecoveredMetal: 1.5,
      supportCarrierPriceUsdPerG: 0.04,
    });

    const expectedPdChargedG = (1000 * 106.42) / (250 * 1000); // 0.42568 g Pd / kg product
    expect(pdOnCarbon.netMetalMakeupFraction).toBeCloseTo(0.145, 10);
    expect(pdOnCarbon.effectiveCumulativeTon).toBeCloseTo(1000 / 0.145, 6);
    expect(pdOnCarbon.metalChargedGPerKgProduct).toBeCloseTo(expectedPdChargedG, 8);
    // 5 wt% Pd/C means bulk catalyst mass is 20x pure Pd mass
    expect(pdOnCarbon.bulkCatalystChargedGPerKgProduct).toBeCloseTo(expectedPdChargedG * 20, 8);
    expect(pdOnCarbon.netMetalConsumedGPerKgProduct).toBeCloseTo(expectedPdChargedG * 0.145, 8);
    expect(pdOnCarbon.netMetalCostUsdPerKg).toBeCloseTo(expectedPdChargedG * 0.145 * 35.0, 6);
    expect(pdOnCarbon.refiningFeeCostUsdPerKg).toBeCloseTo(expectedPdChargedG * 0.9 * 1.5, 6);

    // Idealized 100% lossless catalyst recycle yields 0 net metal cost and infinite cumulative TON
    const lossless = computeCatalystCostContribution({
      metal: "Rh",
      productMolecularWeightGPerMol: 200,
      ton: 500,
      recycleFraction: 1.0,
      refiningLossPercent: 0,
    });
    expect(lossless.netMetalMakeupFraction).toBe(0);
    expect(lossless.effectiveCumulativeTon).toBe(Number.POSITIVE_INFINITY);
    expect(lossless.totalCatalystCostUsdPerKg).toBe(0);
  });

  it("solves exact analytical Minimum Viable TON and Maximum Viable mol% Loading matching target gross margin", () => {
    // Product MW 180, selling price $150/kg, raw-material cost $45/kg, target gross margin ratio = 0.50
    // Max total variable cost = 150 * (1 - 0.50) = $75/kg -> allowable catalyst budget = 75 - 45 = $30/kg
    const minTon = computeMinimumViableTon({
      metal: "Rh",
      metalPriceUsdPerG: 150.0,
      productMolecularWeightGPerMol: 180.0,
      isolatedYieldPercent: 88,
      recycleFraction: 0.85,
      refiningLossPercent: 4.0,
      unrecoveredLigandOrSupportUsdPerMolMetal: 1200, // chiral diphosphine ligand destroyed per pass
      productSellingPriceUsdPerKg: 150.0,
      nonCatalystCostUsdPerKg: 45.0,
      targetGrossMarginRatio: 0.5,
    });

    expect(minTon.allowableCatalystBudgetUsdPerKg).toBeCloseTo(30.0, 8);
    expect(minTon.isViableAtInfiniteTon).toBe(true);
    expect(Number.isFinite(minTon.minimumViableTon)).toBe(true);

    // Evaluating catalyst cost at minimumViableTon must reproduce the $30.00/kg budget identically
    const verifyAtBoundary = computeCatalystCostContribution({
      metal: "Rh",
      metalPriceUsdPerG: 150.0,
      productMolecularWeightGPerMol: 180.0,
      isolatedYieldPercent: 88,
      ton: minTon.minimumViableTon,
      recycleFraction: 0.85,
      refiningLossPercent: 4.0,
      unrecoveredLigandOrSupportUsdPerMolMetal: 1200,
    });

    expect(verifyAtBoundary.totalCatalystCostUsdPerKg).toBeCloseTo(30.0, 8);
    expect(verifyAtBoundary.impliedLoadingMolPercent).toBeCloseTo(
      minTon.maxViableLoadingMolPercent,
      8,
    );
  });

  it("flags raw-material negative margin when non-catalyst costs already exceed allowable selling-price budget", () => {
    const infeasible = computeMinimumViableTon({
      metal: "Pd",
      metalPriceUsdPerG: 35.0,
      productMolecularWeightGPerMol: 160.0,
      productSellingPriceUsdPerKg: 40.0,
      nonCatalystCostUsdPerKg: 46.0,
      targetGrossMarginRatio: 0,
    });

    expect(infeasible.allowableCatalystBudgetUsdPerKg).toBeCloseTo(-6.0, 8);
    expect(infeasible.isViableAtInfiniteTon).toBe(false);
    expect(infeasible.minimumViableTon).toBe(Number.POSITIVE_INFINITY);
    expect(infeasible.maxViableLoadingMolPercent).toBe(0);
  });

  it("computes Simple, Organic Net, Complete Net/Gross E-Factors and strictly satisfies PMI === cEF + 1", () => {
    // Per 1 kg isolated product:
    // Reactants: 1.45 kg, Solid silica auxiliary: 0.25 kg, Catalyst gross: 0.04 kg (net unrecovered: 0.01 kg)
    // EtOAc: 10.0 kg gross with 85% recovery (net waste: 1.5 kg), Aqueous wash water: 6.0 kg (0% recovery)
    const res = computeSolventEnergyCarbonFootprint({
      reactantMassKgPerKgProduct: 1.45,
      grossCatalystMassKgPerKgProduct: 0.04,
      netCatalystMassKgPerKgProduct: 0.01,
      solidAuxiliaryMassKgPerKgProduct: 0.25,
      solvents: [
        { name: "EtOAc", massKgPerKgProduct: 10.0, recycleFraction: 0.85 },
        { name: "Water", massKgPerKgProduct: 6.0, recycleFraction: 0 },
      ],
    });

    // Simple inputs = 1.45 + 0.01 + 0.25 = 1.71 kg -> sEF = 0.71
    expect(res.eFactorSimple).toBeCloseTo(0.71, 8);
    // Organic net E-factor adds 1.50 kg unrecovered EtOAc -> 2.21
    expect(res.eFactorOrganicNet).toBeCloseTo(2.21, 8);
    // Complete net E-factor adds 6.00 kg water -> 8.21, PMI_net = 9.21
    expect(res.eFactorCompleteNet).toBeCloseTo(8.21, 8);
    expect(res.processMassIntensityNet).toBe(res.eFactorCompleteNet + 1);
    // Complete gross E-factor = (1.45 + 0.04 + 0.25 + 10.0 + 6.0) - 1 = 16.74, PMI_gross = 17.74
    expect(res.eFactorCompleteGross).toBeCloseTo(16.74, 8);
    expect(res.processMassIntensityGross).toBe(res.eFactorCompleteGross + 1);
  });

  it("quantifies solvent carbon footprint savings from distillation recovery vs virgin synthesis and waste incineration", () => {
    expect(SOLVENT_LCA_CARBON_CATALOG.length).toBeGreaterThanOrEqual(20);

    // 10 L/kg THF (density 0.889 kg/L => 8.89 kg/kg): cradle = 3.20, recovery = 0.24, incineration = 1.95 kg CO2e/kg
    const unrecycledThf = computeSolventEnergyCarbonFootprint({
      reactantMassKgPerKgProduct: 1.2,
      solvents: [{ name: "THF", volumeLPerKgProduct: 10.0, recycleFraction: 0 }],
    });

    const recycledThf = computeSolventEnergyCarbonFootprint({
      reactantMassKgPerKgProduct: 1.2,
      solvents: [{ name: "THF", volumeLPerKgProduct: 10.0, recycleFraction: 0.9 }],
    });

    expect(unrecycledThf.solventKgCo2ePerKgProduct).toBeCloseTo(8.89 * (3.2 + 1.95), 5);
    // At 90% recovery: 10% virgin + disposal (0.889 * 5.15) + 90% distillation (8.001 * 0.24)
    expect(recycledThf.solventVirginKgCo2ePerKgProduct).toBeCloseTo(0.889 * 3.2, 5);
    expect(recycledThf.solventDisposalKgCo2ePerKgProduct).toBeCloseTo(0.889 * 1.95, 5);
    expect(recycledThf.solventRecoveryKgCo2ePerKgProduct).toBeCloseTo(8.001 * 0.24, 5);
    expect(recycledThf.solventKgCo2ePerKgProduct).toBeLessThan(
      unrecycledThf.solventKgCo2ePerKgProduct * 0.16,
    );
  });

  it("computes process energy kg CO2e / kg product from grid presets, thermal MJ, and cryogenic chiller duties", () => {
    const directCoal = computeSolventEnergyCarbonFootprint({
      reactantMassKgPerKgProduct: 1.3,
      energy: {
        electricityKwhPerKgProduct: 4.0,
        gridPreset: "coal_heavy",
        thermalEnergyMjPerKgProduct: 15.0,
        thermalEmissionFactorKgCo2ePerMj: 0.068,
      },
    });

    const directRenewable = computeSolventEnergyCarbonFootprint({
      reactantMassKgPerKgProduct: 1.3,
      energy: {
        electricityKwhPerKgProduct: 4.0,
        gridPreset: "renewable",
        thermalEnergyMjPerKgProduct: 15.0,
        thermalEmissionFactorKgCo2ePerMj: 0.068,
      },
    });

    expect(directCoal.electricityKgCo2ePerKgProduct).toBeCloseTo(
      4.0 * GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH.coal_heavy,
      8,
    );
    expect(directCoal.thermalKgCo2ePerKgProduct).toBeCloseTo(15.0 * 0.068, 8);
    expect(directRenewable.energyKgCo2ePerKgProduct).toBeLessThan(
      directCoal.energyKgCo2ePerKgProduct * 0.35,
    );

    // Cryogenic -78 °C lithiation in 10 kg/kg THF for 4 h incurs automatic chiller electrical penalty
    const cryogenic = computeSolventEnergyCarbonFootprint({
      reactantMassKgPerKgProduct: 1.5,
      solvents: [{ name: "THF", massKgPerKgProduct: 10.0, recycleFraction: 0.8 }],
      energy: {
        gridPreset: "us_average",
        reactionConditions: { temperatureC: -78, timeHours: 4 },
      },
    });
    expect(cryogenic.electricityKwhPerKgProduct).toBeGreaterThan(1.5);
    expect(cryogenic.electricityKgCo2ePerKgProduct).toBeGreaterThan(0.5);
  });

  it("evaluates end-to-end Simple TEA & carbon screening, formats SI Markdown, and enforces strict validation", () => {
    // Bench discovery protocol: 1.5 mol% Pd unrecycled in unrecycled DMF -> economically prohibitive
    const benchRoute = evaluateEarlyStageCatalystTeaCarbon({
      processTitle: "Discovery Cross-Coupling (1.5 mol% Pd in DMF)",
      reactants: [
        { name: "Aryl chloride", molecularWeightGPerMol: 150, priceUsdPerKg: 14 },
        { name: "Amine", molecularWeightGPerMol: 105, priceUsdPerKg: 22, excessPercent: 20 },
        { name: "NaOtBu", molecularWeightGPerMol: 96.1, priceUsdPerKg: 8, excessPercent: 40 },
      ],
      product: {
        name: "Diarylamine API Intermediate",
        molecularWeightGPerMol: 218.5,
        isolatedYieldPercent: 82,
        sellingPriceUsdPerKg: 140,
      },
      catalyst: {
        metal: "Pd",
        metalPriceUsdPerG: 38,
        loadingMolPercent: 1.5,
        recycleFraction: 0,
      },
      solvents: [{ name: "DMF", massKgPerKgProduct: 14, recycleFraction: 0 }],
      targetGrossMarginRatio: 0.4,
    });

    // Intensified process protocol: 0.04 mol% Pd (92% reclaimed, 4% refining loss) in 88%-recycled Anisole
    const scaledRoute = evaluateEarlyStageCatalystTeaCarbon({
      processTitle: "Intensified Process Coupling (0.04 mol% Pd in Anisole)",
      reactants: [
        { name: "Aryl chloride", molecularWeightGPerMol: 150, priceUsdPerKg: 14 },
        { name: "Amine", molecularWeightGPerMol: 105, priceUsdPerKg: 22, excessPercent: 5 },
        { name: "NaOtBu", molecularWeightGPerMol: 96.1, priceUsdPerKg: 8, excessPercent: 10 },
      ],
      product: {
        name: "Diarylamine API Intermediate",
        molecularWeightGPerMol: 218.5,
        isolatedYieldPercent: 93,
        sellingPriceUsdPerKg: 140,
      },
      catalyst: {
        metal: "Pd",
        metalPriceUsdPerG: 38,
        loadingMolPercent: 0.04,
        recycleFraction: 0.92,
        refiningLossPercent: 4,
      },
      solvents: [{ name: "Anisole", massKgPerKgProduct: 5, recycleFraction: 0.88 }],
      energy: {
        gridPreset: "eu_average",
        reactionConditions: { temperatureC: 110, timeHours: 6 },
      },
      targetGrossMarginRatio: 0.4,
    });

    expect(benchRoute.feasibilityStatus).toBe("catalyst_cost_prohibitive");
    expect(benchRoute.grossMarginRatio!).toBeLessThan(0);
    expect(benchRoute.warnings.length).toBeGreaterThan(0);

    expect(scaledRoute.feasibilityStatus).toBe("viable");
    expect(scaledRoute.grossMarginRatio!).toBeGreaterThan(0.55);
    expect(scaledRoute.catalyst.singlePassTon).toBeGreaterThan(scaledRoute.minimumViableTon);
    expect(scaledRoute.totalSolventEnergyKgCo2ePerKgProduct).toBeLessThan(
      benchRoute.totalSolventEnergyKgCo2ePerKgProduct * 0.1,
    );

    const markdown = formatEarlyStageCatalystTeaMarkdown(scaledRoute);
    expect(markdown).toContain("# Intensified Process Coupling");
    expect(markdown).toContain("Gross Margin Ratio");
    expect(markdown).toContain("Minimum Viable Single-Pass TON");
    expect(markdown).toContain("kg CO2e / kg");

    // Validation guardrails
    expect(() =>
      computeStoichiometricRawMaterialCost({
        reactants: [{ name: "A", molecularWeightGPerMol: -10, priceUsdPerKg: 5 }],
        product: { molecularWeightGPerMol: 100 },
      }),
    ).toThrow(/molecularWeightGPerMol/);

    expect(() =>
      computeCatalystCostContribution({
        metal: "Pd",
        productMolecularWeightGPerMol: 150,
        ton: 500,
        recycleFraction: 1.2,
      }),
    ).toThrow(/recycleFraction/);
  });
});
