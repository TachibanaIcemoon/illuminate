/**
 * Early-Stage Catalytic Process Techno-Economic (`Simple TEA`) & E-Factor Carbon Footprint Screener.
 *
 * Implements deterministic process-chemistry calculations for early-stage (TRL 2–5) catalytic route
 * screening and scale-up feasibility assessment:
 * 1. Stoichiometric & Actual (yield-, excess-, and assay-adjusted) Raw-Material Cost (`$/kg product`),
 *    Trost Atom Economy (AE%), and per-reactant mass/cost attribution.
 * 2. Noble / Base Metal Catalyst Cost Contribution (`$/kg product`) as an exact function of
 *    `(metalPriceUsdPerG, loadingMolPercent | metalLoadingWtPercent, TON, recycleFraction, refiningLossPercent)`,
 *    supporting optional precious-metal refining fees and ligand/support make-up costs.
 * 3. Gross Margin Ratio `(sellingPrice - totalVariableCost) / sellingPrice`, break-even product price,
 *    and exact analytical Minimum Viable `TON` (& maximum viable `mol%` metal loading) required to meet
 *    either a direct catalyst `$/kg` ceiling or a target gross margin floor.
 * 4. Sheldon Simple/Organic/Complete E-Factors, ACS GCI Process Mass Intensity (`PMI = cEF + 1`),
 *    and Solvent + Process Energy Carbon Footprint (`kg CO2e / kg product`) accounting for solvent
 *    recovery fraction (virgin cradle-to-gate savings vs distillation recovery energy & waste disposal)
 *    and electrical/thermal reactor duties.
 *
 * Standalone pure TypeScript module — zero external runtime dependencies.
 */

export type CatalyticMetalCategory = "noble" | "base";

export type GridCarbonPresetId =
  | "renewable"
  | "nuclear_hydro"
  | "eu_average"
  | "us_average"
  | "global_average"
  | "coal_heavy";

export type EarlyStageTeaFeasibilityStatus =
  | "viable"
  | "marginal_ton_limited"
  | "catalyst_cost_prohibitive"
  | "raw_material_negative_margin";

export interface CatalyticMetalEntry {
  readonly symbol: string;
  readonly name: string;
  readonly atomicWeightGPerMol: number;
  readonly category: CatalyticMetalCategory;
  /** Indicative industrial benchmark metal price in USD/g (can always be overridden per evaluation). */
  readonly benchmarkPriceUsdPerG: number;
  /** Typical PGM smelter / hydrometallurgical refining loss % when reclaimed at scale. */
  readonly typicalRefiningLossPercent: number;
}

export interface SolventLcaEntry {
  readonly id: string;
  readonly canonicalName: string;
  readonly densityKgPerL: number;
  readonly specificHeatKjPerKgK: number;
  /** Cradle-to-gate virgin solvent manufacture GHG footprint (kg CO2e / kg virgin solvent). */
  readonly cradleToGateKgCo2ePerKg: number;
  /** Distillation / pervaporation solvent recovery thermal GHG burden (kg CO2e / kg recovered solvent). */
  readonly recoveryDistillationKgCo2ePerKg: number;
  /** End-of-life hazardous waste incineration / treatment net GHG burden (kg CO2e / kg unrecovered solvent). */
  readonly incinerationDisposalKgCo2ePerKg: number;
  readonly aliases: readonly string[];
}

export interface TeaReactantInput {
  readonly name: string;
  /** Molecular weight in g/mol (must be > 0). */
  readonly molecularWeightGPerMol: number;
  /** Bulk commercial purchase price in USD per kg of as-purchased material (must be >= 0). */
  readonly priceUsdPerKg: number;
  /** Stoichiometric coefficient ν_i in balanced reaction equation (default: 1, must be > 0). */
  readonly stoichiometricCoeff?: number;
  /**
   * Actual molar equivalents charged per unit reaction extent.
   * Defaults to `stoichiometricCoeff * (1 + (excessPercent ?? 0) / 100)`.
   */
  readonly molarEquivalentsCharged?: number;
  /** Convenience percentage molar excess over `stoichiometricCoeff` (e.g. 20 for 20% excess; default: 0). */
  readonly excessPercent?: number;
  /** Weight-fraction assay/purity of commercial material in (0, 1] (default: 1.0, e.g. 0.30 for 30 wt% aq. H2O2). */
  readonly assayWtFraction?: number;
}

export interface TeaProductSpec {
  readonly name?: string;
  /** Target product molecular weight in g/mol (must be > 0). */
  readonly molecularWeightGPerMol: number;
  /** Stoichiometric coefficient ν_P in balanced reaction equation (default: 1, must be > 0). */
  readonly stoichiometricCoeff?: number;
  /** Isolated molar yield percentage in (0, 100] relative to limiting reaction basis (default: 100). */
  readonly isolatedYieldPercent?: number;
  /** Target or market selling price of isolated product in USD/kg (optional for pure cost mode, > 0 for margin). */
  readonly sellingPriceUsdPerKg?: number;
}

export interface RawMaterialCostInput {
  readonly reactants: readonly TeaReactantInput[];
  readonly product: TeaProductSpec;
}

export interface ReactantCostBreakdownItem {
  readonly name: string;
  readonly molecularWeightGPerMol: number;
  readonly stoichiometricCoeff: number;
  readonly molarEquivalentsCharged: number;
  readonly assayWtFraction: number;
  readonly priceUsdPerKgAsPurchased: number;
  readonly effectivePriceUsdPerKgActive: number;
  readonly stoichiometricKgPerKgProduct: number;
  readonly actualChargedKgPerKgProduct: number;
  readonly stoichiometricCostUsdPerKgProduct: number;
  readonly actualCostUsdPerKgProduct: number;
  readonly shareOfRawMaterialCostPercent: number;
}

export interface RawMaterialCostResult {
  readonly atomEconomyPercent: number;
  readonly isolatedYieldPercent: number;
  /** Ideal raw-material cost at 100% yield and exact 1.0x stoichiometry ($/kg product). */
  readonly stoichiometricRawMaterialCostUsdPerKg: number;
  /** Actual yield-, excess-, and assay-adjusted raw-material cost ($/kg isolated product). */
  readonly rawMaterialCostUsdPerKg: number;
  /** Ratio `rawMaterialCostUsdPerKg / stoichiometricRawMaterialCostUsdPerKg` (>= 1 when excess >= 0). */
  readonly stoichiometryYieldPenaltyFactor: number;
  /** Total commercial raw-material mass charged per kg isolated product (kg / kg product). */
  readonly reactantMassKgPerKgProduct: number;
  readonly breakdown: readonly ReactantCostBreakdownItem[];
}

export interface CatalystCostInput {
  /** Metal symbol or name from `CATALYTIC_METAL_CATALOG` (e.g. "Pd", "Rh", "Ir", "Pt", "Ru", "Ni", "Cu", "Fe"). */
  readonly metal?: string;
  /** Explicit atomic weight of catalytic metal in g/mol (overrides catalog if provided; required if `metal` is custom). */
  readonly metalAtomicWeightGPerMol?: number;
  /** Metal price in USD/g (overrides catalog benchmark spot price when provided). */
  readonly metalPriceUsdPerG?: number;
  /** Target product molecular weight in g/mol (must be > 0). */
  readonly productMolecularWeightGPerMol: number;
  /** Product stoichiometric coefficient ν_P (default: 1). Used when deriving TON from `loadingMolPercent`. */
  readonly productStoichiometricCoeff?: number;
  /** Isolated product molar yield % in (0, 100] (default: 100). Used when deriving TON from `loadingMolPercent`. */
  readonly isolatedYieldPercent?: number;
  /**
   * Single-pass Turnover Number (`mol isolated product / mol catalytic metal`).
   * Provide either `ton` directly or `loadingMolPercent` (from which `ton = (ν_P * yieldPercent) / loadingMolPercent`).
   */
  readonly ton?: number;
  /**
   * Molar catalyst metal loading in `mol%` relative to 1 equiv limiting substrate (e.g. `0.5` for 0.5 mol%).
   * Used to compute `ton` when `ton` is omitted.
   */
  readonly loadingMolPercent?: number;
  /**
   * Active metal weight percentage on heterogeneous catalyst support in `(0, 100]`
   * (e.g. `5` for `5 wt% Pd/C`; defaults to `100` for pure-metal basis).
   */
  readonly metalLoadingWtPercent?: number;
  /**
   * Fraction of charged catalytic metal captured/recycled per cycle in `[0, 1]` (default: 0).
   * `1 - recycleFraction` is lost to process effluent/leaching.
   */
  readonly recycleFraction?: number;
  /**
   * Percentage of recovered metal lost during precious-metal refining or regeneration in `[0, 100]` (default: 0).
   * Net metal make-up fraction per pass is `1 - recycleFraction * (1 - refiningLossPercent / 100)`.
   */
  readonly refiningLossPercent?: number;
  /** Optional smelter/toll-refining treatment fee in USD per gram of recovered metal (default: 0). */
  readonly refiningFeeUsdPerGRecoveredMetal?: number;
  /**
   * Optional non-recovered ligand or support make-up cost per mole of metal charged per pass (USD / mol metal, default: 0).
   * Useful for specialized chiral phosphine ligands (e.g. Josiphos, Segphos) oxidized during PGM reclamation.
   */
  readonly unrecoveredLigandOrSupportUsdPerMolMetal?: number;
  /** Optional bulk heterogeneous support/fabrication price in USD/g of non-metal carrier unrecovered per pass (default: 0). */
  readonly supportCarrierPriceUsdPerG?: number;
  /** Optional allowable catalyst cost ceiling in USD/kg product to evaluate `minimumViableTon` directly. */
  readonly maxCatalystCostUsdPerKgProduct?: number;
}

export interface CatalystCostResult {
  readonly metalSymbol: string;
  readonly metalCategory: CatalyticMetalCategory;
  readonly metalAtomicWeightGPerMol: number;
  readonly metalPriceUsdPerG: number;
  readonly singlePassTon: number;
  readonly impliedLoadingMolPercent: number;
  readonly metalLoadingWtPercent: number;
  readonly recycleFraction: number;
  readonly refiningLossPercent: number;
  /** Fraction of single-pass metal inventory that must be purchased as fresh make-up: `1 - r * (1 - loss%/100)`. */
  readonly netMetalMakeupFraction: number;
  /** Effective cumulative TON per mole of freshly consumed metal (`singlePassTon / netMetalMakeupFraction`, or `Infinity`). */
  readonly effectiveCumulativeTon: number;
  /** Gross metal inventory charged into the reactor per kg isolated product (g metal / kg product). */
  readonly metalChargedGPerKgProduct: number;
  /** Gross bulk catalyst (metal + support) charged per kg isolated product (g bulk catalyst / kg product). */
  readonly bulkCatalystChargedGPerKgProduct: number;
  /** Net metal permanently consumed (leaching + refining loss) per kg isolated product (g metal / kg product). */
  readonly netMetalConsumedGPerKgProduct: number;
  /** Hypothetical single-pass metal cost without recycling ($/kg product). */
  readonly grossSinglePassMetalCostUsdPerKg: number;
  /** Net make-up metal cost contribution after recycling and refining loss ($/kg product). */
  readonly netMetalCostUsdPerKg: number;
  /** Toll-refining processing fee contribution ($/kg product). */
  readonly refiningFeeCostUsdPerKg: number;
  /** Unrecovered ligand & catalyst support cost contribution ($/kg product). */
  readonly ligandAndSupportCostUsdPerKg: number;
  /** Total catalyst cost contribution (`netMetalCost + refiningFeeCost + ligandAndSupportCost`, $/kg product). */
  readonly totalCatalystCostUsdPerKg: number;
  /** Minimum single-pass TON required to stay within `maxCatalystCostUsdPerKgProduct` (when provided). */
  readonly minimumViableTon?: number;
  /** Maximum viable `mol%` metal loading corresponding to `minimumViableTon` (when provided). */
  readonly maxViableLoadingMolPercent?: number;
}

export interface MinimumViableTonInput {
  readonly metal?: string;
  readonly metalAtomicWeightGPerMol?: number;
  readonly metalPriceUsdPerG?: number;
  readonly productMolecularWeightGPerMol: number;
  readonly productStoichiometricCoeff?: number;
  readonly isolatedYieldPercent?: number;
  readonly metalLoadingWtPercent?: number;
  readonly recycleFraction?: number;
  readonly refiningLossPercent?: number;
  readonly refiningFeeUsdPerGRecoveredMetal?: number;
  readonly unrecoveredLigandOrSupportUsdPerMolMetal?: number;
  readonly supportCarrierPriceUsdPerG?: number;
  /** Direct catalyst cost budget in USD/kg product. */
  readonly maxCatalystCostUsdPerKgProduct?: number;
  /** Product selling price in USD/kg (used with `nonCatalystCostUsdPerKg` and `targetGrossMarginRatio`). */
  readonly productSellingPriceUsdPerKg?: number;
  /** Sum of raw-material and other non-catalyst variable costs in USD/kg product (default: 0). */
  readonly nonCatalystCostUsdPerKg?: number;
  /** Target minimum gross margin ratio `(price - totalCost) / price` in `(-Infinity, 1)` (default: 0 for break-even). */
  readonly targetGrossMarginRatio?: number;
}

export interface MinimumViableTonResult {
  /** Effective allowable catalyst cost budget ($/kg product). May be <= 0 if non-catalyst costs already exceed budget. */
  readonly allowableCatalystBudgetUsdPerKg: number;
  /** True when non-catalyst costs leave a strictly positive catalyst cost budget (`allowableCatalystBudgetUsdPerKg >= 0`). */
  readonly isViableAtInfiniteTon: boolean;
  /** Minimum required single-pass TON (`Infinity` when `allowableCatalystBudgetUsdPerKg <= 0` and catalyst loss > 0). */
  readonly minimumViableTon: number;
  /** Minimum required effective cumulative TON across all recycles (`minimumViableTon / netMetalMakeupFraction`). */
  readonly minimumViableEffectiveCumulativeTon: number;
  /** Maximum viable metal loading (`mol%` vs limiting substrate) corresponding to `minimumViableTon` (`0` if `Infinity`). */
  readonly maxViableLoadingMolPercent: number;
}

export interface SolventUsageCarbonInput {
  readonly name: string;
  /** Gross solvent mass charged per kg isolated product (kg solvent / kg product). */
  readonly massKgPerKgProduct?: number;
  /** Convenience gross solvent volume per kg isolated product (L / kg product), converted via density. */
  readonly volumeLPerKgProduct?: number;
  /** Optional custom density in kg/L (overrides catalog density when converting `volumeLPerKgProduct`). */
  readonly densityKgPerL?: number;
  /** Fraction of solvent recovered and recycled via distillation/separation in `[0, 1]` (default: 0). */
  readonly recycleFraction?: number;
  /** Explicit water flag (auto-detected when `name` resolves to Water). */
  readonly isWater?: boolean;
  /** Optional virgin solvent purchase price in USD/kg (contributes to variable cost when provided; default: 0). */
  readonly priceUsdPerKg?: number;
  /** Override cradle-to-gate virgin production emission factor (kg CO2e / kg virgin solvent). */
  readonly cradleToGateKgCo2ePerKg?: number;
  /** Override distillation recovery thermal emission factor (kg CO2e / kg recovered solvent). */
  readonly recoveryDistillationKgCo2ePerKg?: number;
  /** Override end-of-life waste incineration/treatment emission factor (kg CO2e / kg unrecovered solvent). */
  readonly incinerationDisposalKgCo2ePerKg?: number;
}

export interface ProcessEnergyCarbonInput {
  /** Direct electrical energy consumption in kWh per kg isolated product. */
  readonly electricityKwhPerKgProduct?: number;
  /** Grid carbon intensity preset (default: "global_average" = 0.42 kg CO2e / kWh). */
  readonly gridPreset?: GridCarbonPresetId;
  /** Explicit grid emission factor in kg CO2e / kWh (overrides `gridPreset` when provided). */
  readonly gridEmissionFactorKgCo2ePerKwh?: number;
  /** Optional electricity tariff in USD/kWh (contributes to variable utility cost when provided; default: 0). */
  readonly electricityPriceUsdPerKwh?: number;
  /** Direct thermal heating / steam duty in MJ per kg isolated product. */
  readonly thermalEnergyMjPerKgProduct?: number;
  /**
   * Thermal heat-source emission factor in kg CO2e / MJ delivered heat
   * (default: 0.068 kg CO2e / MJ for an 82%-efficient industrial natural-gas steam boiler).
   */
  readonly thermalEmissionFactorKgCo2ePerMj?: number;
  /** Optional thermal utility price in USD/MJ (contributes to variable utility cost when provided; default: 0). */
  readonly thermalPriceUsdPerMj?: number;
  /**
   * Optional bench/pilot reaction conditions used to estimate thermodynamic sensible + holding heating
   * (when `temperatureC > 25` and `thermalEnergyMjPerKgProduct` is omitted) or chiller cooling electricity
   * (when `temperatureC < 15` and `electricityKwhPerKgProduct` is omitted).
   */
  readonly reactionConditions?: {
    readonly temperatureC: number;
    readonly timeHours: number;
    /** Ambient reference temperature in °C (default: 25). */
    readonly ambientTemperatureC?: number;
    /** Fractional jacket heat-maintenance loss per hour relative to sensible duty (default: 0.15 h^-1). */
    readonly jacketLossFractionPerHour?: number;
  };
}

export interface SolventEnergyCarbonInput {
  /** Reactant mass charged per kg isolated product (kg / kg product, must be >= 0). */
  readonly reactantMassKgPerKgProduct: number;
  /** Gross bulk catalyst mass charged per kg isolated product (kg / kg product, default: 0). */
  readonly grossCatalystMassKgPerKgProduct?: number;
  /** Net unrecovered bulk catalyst mass per kg isolated product (kg / kg product, default: grossCatalystMass). */
  readonly netCatalystMassKgPerKgProduct?: number;
  /** Non-solvent solid/workup auxiliary mass (e.g. silica, drying salt) in kg / kg product (default: 0). */
  readonly solidAuxiliaryMassKgPerKgProduct?: number;
  readonly solvents?: readonly SolventUsageCarbonInput[];
  /**
   * Whether unrecovered organic solvent waste incurs end-of-life incineration/treatment CO2e
   * when `incinerationDisposalKgCo2ePerKg` is not explicitly overridden (default: true).
   */
  readonly includeEndOfLifeDisposalCo2e?: boolean;
  readonly energy?: ProcessEnergyCarbonInput;
}

export interface SolventCarbonBreakdownItem {
  readonly name: string;
  readonly canonicalName: string;
  readonly isWater: boolean;
  readonly grossMassKgPerKgProduct: number;
  readonly recycleFraction: number;
  readonly netMakeupMassKgPerKgProduct: number;
  readonly recoveredMassKgPerKgProduct: number;
  readonly virginProductionKgCo2ePerKgProduct: number;
  readonly recoveryDistillationKgCo2ePerKgProduct: number;
  readonly wasteDisposalKgCo2ePerKgProduct: number;
  readonly totalKgCo2ePerKgProduct: number;
  readonly makeupCostUsdPerKgProduct: number;
}

export interface SolventEnergyCarbonResult {
  /** Simple E-Factor (excludes all organic solvents and water): non-solvent waste per kg product. */
  readonly eFactorSimple: number;
  /** Sheldon Organic Net E-Factor (includes unrecovered organic solvents, excludes water). */
  readonly eFactorOrganicNet: number;
  /** Complete Net E-Factor (all unrecovered waste including unrecovered water, after recycling). */
  readonly eFactorCompleteNet: number;
  /** Complete Gross E-Factor (all charged inputs before solvent/catalyst recycling minus 1 kg product). */
  readonly eFactorCompleteGross: number;
  /** Net Process Mass Intensity (`PMI_net === eFactorCompleteNet + 1`). */
  readonly processMassIntensityNet: number;
  /** Gross Process Mass Intensity (`PMI_gross === eFactorCompleteGross + 1`). */
  readonly processMassIntensityGross: number;
  readonly grossOrganicSolventKgPerKgProduct: number;
  readonly netOrganicSolventWasteKgPerKgProduct: number;
  readonly grossWaterKgPerKgProduct: number;
  readonly netWaterWasteKgPerKgProduct: number;
  readonly solventVirginKgCo2ePerKgProduct: number;
  readonly solventRecoveryKgCo2ePerKgProduct: number;
  readonly solventDisposalKgCo2ePerKgProduct: number;
  /** Total solvent lifecycle GHG footprint (virgin make-up + distillation recovery + waste treatment, kg CO2e / kg product). */
  readonly solventKgCo2ePerKgProduct: number;
  readonly electricityKwhPerKgProduct: number;
  readonly thermalEnergyMjPerKgProduct: number;
  readonly electricityKgCo2ePerKgProduct: number;
  readonly thermalKgCo2ePerKgProduct: number;
  /** Total process energy GHG footprint (electricity + thermal heating, kg CO2e / kg product). */
  readonly energyKgCo2ePerKgProduct: number;
  /** Combined solvent + process energy carbon footprint (`solventKgCo2ePerKgProduct + energyKgCo2ePerKgProduct`). */
  readonly totalSolventEnergyKgCo2ePerKgProduct: number;
  readonly solventMakeupCostUsdPerKgProduct: number;
  readonly energyUtilityCostUsdPerKgProduct: number;
  readonly solventBreakdown: readonly SolventCarbonBreakdownItem[];
}

export interface EarlyStageCatalystTeaInput {
  readonly processTitle?: string;
  readonly reactants: readonly TeaReactantInput[];
  readonly product: TeaProductSpec;
  readonly catalyst: Omit<
    CatalystCostInput,
    "productMolecularWeightGPerMol" | "productStoichiometricCoeff" | "isolatedYieldPercent"
  >;
  readonly solvents?: readonly SolventUsageCarbonInput[];
  readonly solidAuxiliaryMassKgPerKgProduct?: number;
  readonly includeEndOfLifeDisposalCo2e?: boolean;
  readonly energy?: ProcessEnergyCarbonInput;
  /** Target gross margin ratio `(sellingPrice - totalVariableCost) / sellingPrice` in `[0, 1)` (default: 0.35). */
  readonly targetGrossMarginRatio?: number;
  /** Optional explicit ceiling on catalyst cost contribution ($/kg product). */
  readonly maxCatalystCostUsdPerKgProduct?: number;
}

export interface EarlyStageCatalystTeaResult {
  readonly processTitle: string;
  readonly rawMaterials: RawMaterialCostResult;
  readonly catalyst: CatalystCostResult;
  readonly carbonAndEFactor: SolventEnergyCarbonResult;
  /** Stoichiometric ideal raw-material cost ($/kg product). */
  readonly stoichiometricRawMaterialCostUsdPerKg: number;
  /** Actual yield- & excess-adjusted raw-material cost ($/kg product). */
  readonly rawMaterialCostUsdPerKg: number;
  /** Net catalyst cost contribution ($/kg product). */
  readonly catalystCostUsdPerKg: number;
  /** Solvent make-up + energy utility cost when prices are supplied ($/kg product). */
  readonly solventAndEnergyCostUsdPerKg: number;
  /** Total variable production cost (`rawMaterialCost + catalystCost + solventAndEnergyCost`, $/kg product). */
  readonly totalVariableCostUsdPerKg: number;
  /** Catalyst share of total variable cost (%). */
  readonly catalystShareOfVariableCostPercent: number;
  /** Break-even selling price (`totalVariableCostUsdPerKg`, $/kg product). */
  readonly breakEvenSellingPriceUsdPerKg: number;
  readonly productSellingPriceUsdPerKg?: number;
  /** Gross profit (`sellingPrice - totalVariableCost`, $/kg product) when `sellingPriceUsdPerKg` is provided. */
  readonly grossProfitUsdPerKg?: number;
  /** Gross margin ratio `(sellingPrice - totalVariableCost) / sellingPrice` when `sellingPriceUsdPerKg` is provided. */
  readonly grossMarginRatio?: number;
  /** Gross margin percentage `grossMarginRatio * 100` when `sellingPriceUsdPerKg` is provided. */
  readonly grossMarginPercent?: number;
  readonly targetGrossMarginRatio: number;
  /** Minimum single-pass TON required to break even (`grossMarginRatio = 0`) when `sellingPriceUsdPerKg` is provided. */
  readonly breakEvenMinimumViableTon?: number;
  /** Minimum single-pass TON required to satisfy `targetGrossMarginRatio` and/or `maxCatalystCostUsdPerKgProduct`. */
  readonly minimumViableTon: number;
  /** Maximum viable `mol%` metal loading corresponding to `minimumViableTon`. */
  readonly maxViableLoadingMolPercent: number;
  readonly solventKgCo2ePerKgProduct: number;
  readonly energyKgCo2ePerKgProduct: number;
  readonly totalSolventEnergyKgCo2ePerKgProduct: number;
  readonly dominantCarbonHotspot: "solvent_virgin_and_disposal" | "solvent_recovery_distillation" | "electricity" | "thermal_heating" | "negligible";
  readonly feasibilityStatus: EarlyStageTeaFeasibilityStatus;
  readonly recommendations: readonly string[];
  readonly warnings: readonly string[];
}

// ============================================================================
// Reference Catalogs: Noble/Base Catalytic Metals, Solvents LCA, & Grid Carbon
// ============================================================================

export const CATALYTIC_METAL_CATALOG: readonly CatalyticMetalEntry[] = [
  // --- Noble / Platinum Group & Coinage Metals ---
  {
    symbol: "Pd",
    name: "Palladium",
    atomicWeightGPerMol: 106.42,
    category: "noble",
    benchmarkPriceUsdPerG: 35.0,
    typicalRefiningLossPercent: 4.0,
  },
  {
    symbol: "Rh",
    name: "Rhodium",
    atomicWeightGPerMol: 102.9055,
    category: "noble",
    benchmarkPriceUsdPerG: 155.0,
    typicalRefiningLossPercent: 5.0,
  },
  {
    symbol: "Ir",
    name: "Iridium",
    atomicWeightGPerMol: 192.217,
    category: "noble",
    benchmarkPriceUsdPerG: 160.0,
    typicalRefiningLossPercent: 6.0,
  },
  {
    symbol: "Pt",
    name: "Platinum",
    atomicWeightGPerMol: 195.084,
    category: "noble",
    benchmarkPriceUsdPerG: 32.0,
    typicalRefiningLossPercent: 3.5,
  },
  {
    symbol: "Ru",
    name: "Ruthenium",
    atomicWeightGPerMol: 101.07,
    category: "noble",
    benchmarkPriceUsdPerG: 16.0,
    typicalRefiningLossPercent: 7.0,
  },
  {
    symbol: "Au",
    name: "Gold",
    atomicWeightGPerMol: 196.96657,
    category: "noble",
    benchmarkPriceUsdPerG: 85.0,
    typicalRefiningLossPercent: 2.0,
  },
  {
    symbol: "Ag",
    name: "Silver",
    atomicWeightGPerMol: 107.8682,
    category: "noble",
    benchmarkPriceUsdPerG: 1.05,
    typicalRefiningLossPercent: 3.0,
  },
  // --- Earth-Abundant Base Transition Metals ---
  {
    symbol: "Ni",
    name: "Nickel",
    atomicWeightGPerMol: 58.6934,
    category: "base",
    benchmarkPriceUsdPerG: 0.018,
    typicalRefiningLossPercent: 0,
  },
  {
    symbol: "Cu",
    name: "Copper",
    atomicWeightGPerMol: 63.546,
    category: "base",
    benchmarkPriceUsdPerG: 0.01,
    typicalRefiningLossPercent: 0,
  },
  {
    symbol: "Co",
    name: "Cobalt",
    atomicWeightGPerMol: 58.93319,
    category: "base",
    benchmarkPriceUsdPerG: 0.033,
    typicalRefiningLossPercent: 0,
  },
  {
    symbol: "Fe",
    name: "Iron",
    atomicWeightGPerMol: 55.845,
    category: "base",
    benchmarkPriceUsdPerG: 0.0015,
    typicalRefiningLossPercent: 0,
  },
  {
    symbol: "Mn",
    name: "Manganese",
    atomicWeightGPerMol: 54.93804,
    category: "base",
    benchmarkPriceUsdPerG: 0.0025,
    typicalRefiningLossPercent: 0,
  },
  {
    symbol: "Zn",
    name: "Zinc",
    atomicWeightGPerMol: 65.38,
    category: "base",
    benchmarkPriceUsdPerG: 0.003,
    typicalRefiningLossPercent: 0,
  },
  {
    symbol: "Ti",
    name: "Titanium",
    atomicWeightGPerMol: 47.867,
    category: "base",
    benchmarkPriceUsdPerG: 0.012,
    typicalRefiningLossPercent: 0,
  },
];

/**
 * Solvent Lifecycle GHG Catalog (ecoinvent / GSK Capello-Hungerbühler / ACS GCI PMI-LCA benchmarks).
 * Values in `kg CO2e / kg solvent` for virgin production, distillation recovery, and waste incineration/treatment.
 */
export const SOLVENT_LCA_CARBON_CATALOG: readonly SolventLcaEntry[] = [
  {
    id: "water",
    canonicalName: "Water",
    densityKgPerL: 0.998,
    specificHeatKjPerKgK: 4.184,
    cradleToGateKgCo2ePerKg: 0.002,
    recoveryDistillationKgCo2ePerKg: 0.28,
    incinerationDisposalKgCo2ePerKg: 0.05,
    aliases: ["water", "h2o", "aqueous", "di water", "deionized water"],
  },
  {
    id: "etoh",
    canonicalName: "EtOH",
    densityKgPerL: 0.789,
    specificHeatKjPerKgK: 2.44,
    cradleToGateKgCo2ePerKg: 0.95,
    recoveryDistillationKgCo2ePerKg: 0.24,
    incinerationDisposalKgCo2ePerKg: 0.35,
    aliases: ["etoh", "ethanol", "ethyl alcohol"],
  },
  {
    id: "meoh",
    canonicalName: "MeOH",
    densityKgPerL: 0.792,
    specificHeatKjPerKgK: 2.53,
    cradleToGateKgCo2ePerKg: 0.82,
    recoveryDistillationKgCo2ePerKg: 0.26,
    incinerationDisposalKgCo2ePerKg: 1.1,
    aliases: ["meoh", "methanol", "ch3oh"],
  },
  {
    id: "iproh",
    canonicalName: "iPrOH",
    densityKgPerL: 0.786,
    specificHeatKjPerKgK: 2.6,
    cradleToGateKgCo2ePerKg: 1.45,
    recoveryDistillationKgCo2ePerKg: 0.23,
    incinerationDisposalKgCo2ePerKg: 1.75,
    aliases: ["iproh", "ipa", "isopropanol", "2-propanol"],
  },
  {
    id: "etoac",
    canonicalName: "EtOAc",
    densityKgPerL: 0.902,
    specificHeatKjPerKgK: 1.94,
    cradleToGateKgCo2ePerKg: 1.55,
    recoveryDistillationKgCo2ePerKg: 0.2,
    incinerationDisposalKgCo2ePerKg: 1.5,
    aliases: ["etoac", "ea", "ethyl acetate"],
  },
  {
    id: "iproac",
    canonicalName: "iPrOAc",
    densityKgPerL: 0.872,
    specificHeatKjPerKgK: 1.96,
    cradleToGateKgCo2ePerKg: 1.62,
    recoveryDistillationKgCo2ePerKg: 0.21,
    incinerationDisposalKgCo2ePerKg: 1.65,
    aliases: ["iproac", "isopropyl acetate"],
  },
  {
    id: "acetone",
    canonicalName: "Acetone",
    densityKgPerL: 0.784,
    specificHeatKjPerKgK: 2.17,
    cradleToGateKgCo2ePerKg: 1.68,
    recoveryDistillationKgCo2ePerKg: 0.19,
    incinerationDisposalKgCo2ePerKg: 1.82,
    aliases: ["acetone", "2-propanone", "propanone"],
  },
  {
    id: "anisole",
    canonicalName: "Anisole",
    densityKgPerL: 0.995,
    specificHeatKjPerKgK: 1.84,
    cradleToGateKgCo2ePerKg: 2.05,
    recoveryDistillationKgCo2ePerKg: 0.28,
    incinerationDisposalKgCo2ePerKg: 2.15,
    aliases: ["anisole", "methoxybenzene", "phome"],
  },
  {
    id: "cyrene",
    canonicalName: "Cyrene",
    densityKgPerL: 1.25,
    specificHeatKjPerKgK: 1.75,
    cradleToGateKgCo2ePerKg: 1.15,
    recoveryDistillationKgCo2ePerKg: 0.36,
    incinerationDisposalKgCo2ePerKg: 0.45,
    aliases: ["cyrene", "dihydrolevoglucosenone"],
  },
  {
    id: "dmc",
    canonicalName: "DMC",
    densityKgPerL: 1.069,
    specificHeatKjPerKgK: 1.84,
    cradleToGateKgCo2ePerKg: 1.38,
    recoveryDistillationKgCo2ePerKg: 0.22,
    incinerationDisposalKgCo2ePerKg: 1.18,
    aliases: ["dmc", "dimethyl carbonate"],
  },
  {
    id: "2-methf",
    canonicalName: "2-MeTHF",
    densityKgPerL: 0.854,
    specificHeatKjPerKgK: 1.88,
    cradleToGateKgCo2ePerKg: 1.65,
    recoveryDistillationKgCo2ePerKg: 0.21,
    incinerationDisposalKgCo2ePerKg: 0.75,
    aliases: ["2-methf", "2methf", "methf", "2-methyltetrahydrofuran"],
  },
  {
    id: "cpme",
    canonicalName: "CPME",
    densityKgPerL: 0.86,
    specificHeatKjPerKgK: 1.85,
    cradleToGateKgCo2ePerKg: 2.35,
    recoveryDistillationKgCo2ePerKg: 0.23,
    incinerationDisposalKgCo2ePerKg: 2.1,
    aliases: ["cpme", "cyclopentyl methyl ether"],
  },
  {
    id: "toluene",
    canonicalName: "Toluene",
    densityKgPerL: 0.867,
    specificHeatKjPerKgK: 1.71,
    cradleToGateKgCo2ePerKg: 1.45,
    recoveryDistillationKgCo2ePerKg: 0.22,
    incinerationDisposalKgCo2ePerKg: 2.65,
    aliases: ["toluene", "phme", "methylbenzene"],
  },
  {
    id: "thf",
    canonicalName: "THF",
    densityKgPerL: 0.889,
    specificHeatKjPerKgK: 1.72,
    cradleToGateKgCo2ePerKg: 3.2,
    recoveryDistillationKgCo2ePerKg: 0.24,
    incinerationDisposalKgCo2ePerKg: 1.95,
    aliases: ["thf", "tetrahydrofuran"],
  },
  {
    id: "mecn",
    canonicalName: "MeCN",
    densityKgPerL: 0.786,
    specificHeatKjPerKgK: 2.23,
    cradleToGateKgCo2ePerKg: 3.4,
    recoveryDistillationKgCo2ePerKg: 0.27,
    incinerationDisposalKgCo2ePerKg: 1.9,
    aliases: ["mecn", "acn", "acetonitrile", "ch3cn"],
  },
  {
    id: "dmso",
    canonicalName: "DMSO",
    densityKgPerL: 1.1,
    specificHeatKjPerKgK: 1.96,
    cradleToGateKgCo2ePerKg: 2.25,
    recoveryDistillationKgCo2ePerKg: 0.42,
    incinerationDisposalKgCo2ePerKg: 1.45,
    aliases: ["dmso", "dimethyl sulfoxide"],
  },
  {
    id: "dmf",
    canonicalName: "DMF",
    densityKgPerL: 0.944,
    specificHeatKjPerKgK: 2.06,
    cradleToGateKgCo2ePerKg: 2.65,
    recoveryDistillationKgCo2ePerKg: 0.35,
    incinerationDisposalKgCo2ePerKg: 1.85,
    aliases: ["dmf", "n,n-dimethylformamide", "dimethylformamide"],
  },
  {
    id: "dmac",
    canonicalName: "DMAc",
    densityKgPerL: 0.937,
    specificHeatKjPerKgK: 2.02,
    cradleToGateKgCo2ePerKg: 2.85,
    recoveryDistillationKgCo2ePerKg: 0.37,
    incinerationDisposalKgCo2ePerKg: 1.92,
    aliases: ["dmac", "dma", "n,n-dimethylacetamide"],
  },
  {
    id: "nmp",
    canonicalName: "NMP",
    densityKgPerL: 1.028,
    specificHeatKjPerKgK: 1.78,
    cradleToGateKgCo2ePerKg: 4.1,
    recoveryDistillationKgCo2ePerKg: 0.41,
    incinerationDisposalKgCo2ePerKg: 2.05,
    aliases: ["nmp", "n-methyl-2-pyrrolidone", "n-methylpyrrolidone"],
  },
  {
    id: "1,4-dioxane",
    canonicalName: "1,4-Dioxane",
    densityKgPerL: 1.033,
    specificHeatKjPerKgK: 1.73,
    cradleToGateKgCo2ePerKg: 2.95,
    recoveryDistillationKgCo2ePerKg: 0.25,
    incinerationDisposalKgCo2ePerKg: 1.7,
    aliases: ["1,4-dioxane", "dioxane"],
  },
  {
    id: "dcm",
    canonicalName: "DCM",
    densityKgPerL: 1.326,
    specificHeatKjPerKgK: 1.19,
    cradleToGateKgCo2ePerKg: 3.5,
    recoveryDistillationKgCo2ePerKg: 0.18,
    incinerationDisposalKgCo2ePerKg: 1.35,
    aliases: ["dcm", "ch2cl2", "dichloromethane", "methylene chloride"],
  },
  {
    id: "dce",
    canonicalName: "DCE",
    densityKgPerL: 1.253,
    specificHeatKjPerKgK: 1.3,
    cradleToGateKgCo2ePerKg: 2.9,
    recoveryDistillationKgCo2ePerKg: 0.22,
    incinerationDisposalKgCo2ePerKg: 1.55,
    aliases: ["dce", "1,2-dichloroethane"],
  },
  {
    id: "heptane",
    canonicalName: "Heptane",
    densityKgPerL: 0.684,
    specificHeatKjPerKgK: 2.24,
    cradleToGateKgCo2ePerKg: 1.2,
    recoveryDistillationKgCo2ePerKg: 0.2,
    incinerationDisposalKgCo2ePerKg: 2.45,
    aliases: ["heptane", "n-heptane"],
  },
  {
    id: "hexane",
    canonicalName: "Hexane",
    densityKgPerL: 0.659,
    specificHeatKjPerKgK: 2.26,
    cradleToGateKgCo2ePerKg: 1.15,
    recoveryDistillationKgCo2ePerKg: 0.19,
    incinerationDisposalKgCo2ePerKg: 2.42,
    aliases: ["hexane", "n-hexane", "hexanes"],
  },
];

export const GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH: Readonly<Record<GridCarbonPresetId, number>> = {
  renewable: 0.02,
  nuclear_hydro: 0.015,
  eu_average: 0.23,
  us_average: 0.38,
  global_average: 0.42,
  coal_heavy: 0.65,
};

const DEFAULT_SOLVENT_FALLBACK: SolventLcaEntry = {
  id: "generic-organic",
  canonicalName: "Generic Organic Solvent",
  densityKgPerL: 0.88,
  specificHeatKjPerKgK: 1.9,
  cradleToGateKgCo2ePerKg: 2.2,
  recoveryDistillationKgCo2ePerKg: 0.26,
  incinerationDisposalKgCo2ePerKg: 1.8,
  aliases: [],
};

const DEFAULT_NATURAL_GAS_STEAM_KG_CO2E_PER_MJ = 0.068;

// ============================================================================
// Lookup & Validation Helpers
// ============================================================================

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a finite number > 0 (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a finite number >= 0 (received ${String(value)}).`);
  }
}

function assertBoundedFraction(value: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must lie in [${min}, ${max}] (received ${String(value)}).`);
  }
}

/**
 * Looks up a catalytic metal by chemical symbol or English name (case-insensitive).
 */
export function lookupCatalyticMetal(symbolOrName: string): CatalyticMetalEntry | undefined {
  const normalized = symbolOrName.trim().toLowerCase();
  if (!normalized) return undefined;
  return CATALYTIC_METAL_CATALOG.find(
    (entry) =>
      entry.symbol.toLowerCase() === normalized || entry.name.toLowerCase() === normalized,
  );
}

/**
 * Resolves a solvent name/alias against `SOLVENT_LCA_CARBON_CATALOG`, returning a conservative
 * generic organic solvent profile when an uncommon custom solvent is queried.
 */
export function lookupSolventCarbonFactor(query: string): SolventLcaEntry {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return DEFAULT_SOLVENT_FALLBACK;
  const matched = SOLVENT_LCA_CARBON_CATALOG.find(
    (entry) =>
      entry.id === normalized ||
      entry.canonicalName.toLowerCase() === normalized ||
      entry.aliases.some((alias) => alias === normalized),
  );
  if (matched) return matched;
  return {
    ...DEFAULT_SOLVENT_FALLBACK,
    canonicalName: query.trim(),
  };
}

interface ResolvedMetalSpec {
  readonly symbol: string;
  readonly category: CatalyticMetalCategory;
  readonly atomicWeightGPerMol: number;
  readonly priceUsdPerG: number;
}

function resolveMetalSpec(input: {
  readonly metal?: string;
  readonly metalAtomicWeightGPerMol?: number;
  readonly metalPriceUsdPerG?: number;
}): ResolvedMetalSpec {
  const catalogEntry = input.metal ? lookupCatalyticMetal(input.metal) : undefined;
  const atomicWeightGPerMol =
    input.metalAtomicWeightGPerMol ?? catalogEntry?.atomicWeightGPerMol;
  if (atomicWeightGPerMol === undefined) {
    throw new Error(
      `Unknown catalytic metal "${input.metal ?? ""}". Provide a catalog symbol (e.g. "Pd", "Rh", "Ni", "Cu", "Fe") or explicit metalAtomicWeightGPerMol.`,
    );
  }
  assertPositiveFinite(atomicWeightGPerMol, "metalAtomicWeightGPerMol");

  const priceUsdPerG = input.metalPriceUsdPerG ?? catalogEntry?.benchmarkPriceUsdPerG;
  if (priceUsdPerG === undefined) {
    throw new Error(
      `metalPriceUsdPerG is required when using a custom metal not in CATALYTIC_METAL_CATALOG.`,
    );
  }
  assertNonNegativeFinite(priceUsdPerG, "metalPriceUsdPerG");

  const category: CatalyticMetalCategory =
    catalogEntry?.category ?? (priceUsdPerG >= 0.5 ? "noble" : "base");
  return {
    symbol: catalogEntry?.symbol ?? (input.metal?.trim() || "CustomMetal"),
    category,
    atomicWeightGPerMol,
    priceUsdPerG,
  };
}

// ============================================================================
// 1. Stoichiometric & Actual Raw-Material Cost (`$/kg product`)
// ============================================================================

/**
 * Computes theoretical stoichiometric raw-material cost (`$/kg product`), actual yield/excess/assay-adjusted
 * raw-material cost (`$/kg isolated product`), Trost Atom Economy (`%`), and per-reactant cost attribution.
 */
export function computeStoichiometricRawMaterialCost(
  input: RawMaterialCostInput,
): RawMaterialCostResult {
  if (!input.reactants || input.reactants.length === 0) {
    throw new Error("At least one reactant is required to compute raw-material cost.");
  }

  const productMw = input.product.molecularWeightGPerMol;
  assertPositiveFinite(productMw, "product.molecularWeightGPerMol");

  const productCoeff = input.product.stoichiometricCoeff ?? 1;
  assertPositiveFinite(productCoeff, "product.stoichiometricCoeff");

  const isolatedYieldPercent = input.product.isolatedYieldPercent ?? 100;
  if (!Number.isFinite(isolatedYieldPercent) || isolatedYieldPercent <= 0 || isolatedYieldPercent > 100) {
    throw new Error(
      `product.isolatedYieldPercent must lie in (0, 100] (received ${String(isolatedYieldPercent)}).`,
    );
  }
  const yieldFraction = isolatedYieldPercent / 100;

  const stoichProductMassPerMolBasis = productCoeff * productMw;
  const actualProductMassPerMolBasis = stoichProductMassPerMolBasis * yieldFraction;

  let stoichReactantMwSum = 0;
  let stoichCostNumerator = 0;
  let actualCostNumerator = 0;
  let totalChargedMassKgPerKgProduct = 0;

  const preliminaryItems: Array<Omit<ReactantCostBreakdownItem, "shareOfRawMaterialCostPercent">> = [];

  for (const reactant of input.reactants) {
    assertPositiveFinite(
      reactant.molecularWeightGPerMol,
      `reactant[${reactant.name}].molecularWeightGPerMol`,
    );
    assertNonNegativeFinite(reactant.priceUsdPerKg, `reactant[${reactant.name}].priceUsdPerKg`);

    const stoichCoeff = reactant.stoichiometricCoeff ?? 1;
    assertPositiveFinite(stoichCoeff, `reactant[${reactant.name}].stoichiometricCoeff`);

    const assay = reactant.assayWtFraction ?? 1;
    if (!Number.isFinite(assay) || assay <= 0 || assay > 1) {
      throw new Error(
        `reactant[${reactant.name}].assayWtFraction must lie in (0, 1] (received ${String(assay)}).`,
      );
    }

    const excessPercent = reactant.excessPercent ?? 0;
    if (!Number.isFinite(excessPercent) || excessPercent < -100) {
      throw new Error(
        `reactant[${reactant.name}].excessPercent must be > -100 (received ${String(excessPercent)}).`,
      );
    }

    const chargedEquiv =
      reactant.molarEquivalentsCharged ?? stoichCoeff * (1 + excessPercent / 100);
    assertPositiveFinite(chargedEquiv, `reactant[${reactant.name}].molarEquivalentsCharged`);

    const effectivePriceUsdPerKgActive = reactant.priceUsdPerKg / assay;

    // Stoichiometric active mass basis for Atom Economy; commercial mass basis (1 / assay) for purchase cost
    stoichReactantMwSum += stoichCoeff * reactant.molecularWeightGPerMol;

    const stoichCommercialKgPerKgProd =
      (stoichCoeff * reactant.molecularWeightGPerMol) / (assay * stoichProductMassPerMolBasis);
    const actualCommercialKgPerKgProd =
      (chargedEquiv * reactant.molecularWeightGPerMol) / (assay * actualProductMassPerMolBasis);

    const itemStoichCost = stoichCommercialKgPerKgProd * reactant.priceUsdPerKg;
    const itemActualCost = actualCommercialKgPerKgProd * reactant.priceUsdPerKg;

    stoichCostNumerator += itemStoichCost;
    actualCostNumerator += itemActualCost;
    totalChargedMassKgPerKgProduct += actualCommercialKgPerKgProd;

    preliminaryItems.push({
      name: reactant.name,
      molecularWeightGPerMol: reactant.molecularWeightGPerMol,
      stoichiometricCoeff: stoichCoeff,
      molarEquivalentsCharged: chargedEquiv,
      assayWtFraction: assay,
      priceUsdPerKgAsPurchased: reactant.priceUsdPerKg,
      effectivePriceUsdPerKgActive,
      stoichiometricKgPerKgProduct: stoichCommercialKgPerKgProd,
      actualChargedKgPerKgProduct: actualCommercialKgPerKgProd,
      stoichiometricCostUsdPerKgProduct: itemStoichCost,
      actualCostUsdPerKgProduct: itemActualCost,
    });
  }

  const atomEconomyPercent = (stoichProductMassPerMolBasis / stoichReactantMwSum) * 100;
  const breakdown: ReactantCostBreakdownItem[] = preliminaryItems.map((item) => ({
    ...item,
    shareOfRawMaterialCostPercent:
      actualCostNumerator > 0 ? (item.actualCostUsdPerKgProduct / actualCostNumerator) * 100 : 0,
  }));

  const penaltyFactor =
    stoichCostNumerator > 0 ? actualCostNumerator / stoichCostNumerator : 1 / yieldFraction;

  return {
    atomEconomyPercent,
    isolatedYieldPercent,
    stoichiometricRawMaterialCostUsdPerKg: stoichCostNumerator,
    rawMaterialCostUsdPerKg: actualCostNumerator,
    stoichiometryYieldPenaltyFactor: penaltyFactor,
    reactantMassKgPerKgProduct: totalChargedMassKgPerKgProduct,
    breakdown,
  };
}

// ============================================================================
// 2. Catalyst Cost Contribution (`$/kg product`) & Minimum Viable `TON` Solver
// ============================================================================

interface PerMolMetalCostFactors {
  readonly metalSpec: ResolvedMetalSpec;
  readonly metalLoadingWtPercent: number;
  readonly recycleFraction: number;
  readonly refiningLossPercent: number;
  readonly netMetalMakeupFraction: number;
  readonly netMetalUsdPerMolMetalCharged: number;
  readonly refiningFeeUsdPerMolMetalCharged: number;
  readonly ligandAndSupportUsdPerMolMetalCharged: number;
  readonly totalNetUsdPerMolMetalCharged: number;
}

function computePerMolMetalCostFactors(input: {
  readonly metal?: string;
  readonly metalAtomicWeightGPerMol?: number;
  readonly metalPriceUsdPerG?: number;
  readonly metalLoadingWtPercent?: number;
  readonly recycleFraction?: number;
  readonly refiningLossPercent?: number;
  readonly refiningFeeUsdPerGRecoveredMetal?: number;
  readonly unrecoveredLigandOrSupportUsdPerMolMetal?: number;
  readonly supportCarrierPriceUsdPerG?: number;
}): PerMolMetalCostFactors {
  const metalSpec = resolveMetalSpec(input);

  const metalLoadingWtPercent = input.metalLoadingWtPercent ?? 100;
  if (
    !Number.isFinite(metalLoadingWtPercent) ||
    metalLoadingWtPercent <= 0 ||
    metalLoadingWtPercent > 100
  ) {
    throw new Error(
      `metalLoadingWtPercent must lie in (0, 100] (received ${String(metalLoadingWtPercent)}).`,
    );
  }

  const recycleFraction = input.recycleFraction ?? 0;
  assertBoundedFraction(recycleFraction, 0, 1, "recycleFraction");

  const refiningLossPercent = input.refiningLossPercent ?? 0;
  assertBoundedFraction(refiningLossPercent, 0, 100, "refiningLossPercent");

  const refiningFeeUsdPerG = input.refiningFeeUsdPerGRecoveredMetal ?? 0;
  assertNonNegativeFinite(refiningFeeUsdPerG, "refiningFeeUsdPerGRecoveredMetal");

  const ligandUsdPerMolMetal = input.unrecoveredLigandOrSupportUsdPerMolMetal ?? 0;
  assertNonNegativeFinite(ligandUsdPerMolMetal, "unrecoveredLigandOrSupportUsdPerMolMetal");

  const supportCarrierUsdPerG = input.supportCarrierPriceUsdPerG ?? 0;
  assertNonNegativeFinite(supportCarrierUsdPerG, "supportCarrierPriceUsdPerG");

  const refiningLossFraction = refiningLossPercent / 100;
  const netMetalMakeupFraction = 1 - recycleFraction * (1 - refiningLossFraction);

  const aw = metalSpec.atomicWeightGPerMol;
  const netMetalUsdPerMolMetalCharged = aw * metalSpec.priceUsdPerG * netMetalMakeupFraction;
  const refiningFeeUsdPerMolMetalCharged = aw * recycleFraction * refiningFeeUsdPerG;

  // Non-metal carrier grams per mole of metal charged = AW * ((100 / wt%) - 1); unrecovered fraction = (1 - r)
  const nonMetalCarrierGPerMolMetal = aw * (100 / metalLoadingWtPercent - 1);
  const unrecoveredSupportUsdPerMolMetal =
    nonMetalCarrierGPerMolMetal * (1 - recycleFraction) * supportCarrierUsdPerG;

  const ligandAndSupportUsdPerMolMetalCharged =
    ligandUsdPerMolMetal + unrecoveredSupportUsdPerMolMetal;

  return {
    metalSpec,
    metalLoadingWtPercent,
    recycleFraction,
    refiningLossPercent,
    netMetalMakeupFraction,
    netMetalUsdPerMolMetalCharged,
    refiningFeeUsdPerMolMetalCharged,
    ligandAndSupportUsdPerMolMetalCharged,
    totalNetUsdPerMolMetalCharged:
      netMetalUsdPerMolMetalCharged +
      refiningFeeUsdPerMolMetalCharged +
      ligandAndSupportUsdPerMolMetalCharged,
  };
}

/**
 * Computes analytical Minimum Viable `TON` (single-pass and cumulative) and Maximum Viable `mol%` metal loading
 * needed to keep catalyst cost within either `maxCatalystCostUsdPerKgProduct` or the margin-derived budget
 * `productSellingPriceUsdPerKg * (1 - targetGrossMarginRatio) - nonCatalystCostUsdPerKg`.
 */
export function computeMinimumViableTon(input: MinimumViableTonInput): MinimumViableTonResult {
  assertPositiveFinite(input.productMolecularWeightGPerMol, "productMolecularWeightGPerMol");
  const productCoeff = input.productStoichiometricCoeff ?? 1;
  assertPositiveFinite(productCoeff, "productStoichiometricCoeff");
  const isolatedYieldPercent = input.isolatedYieldPercent ?? 100;
  if (!Number.isFinite(isolatedYieldPercent) || isolatedYieldPercent <= 0 || isolatedYieldPercent > 100) {
    throw new Error(
      `isolatedYieldPercent must lie in (0, 100] (received ${String(isolatedYieldPercent)}).`,
    );
  }

  const factors = computePerMolMetalCostFactors(input);

  const candidateBudgets: number[] = [];
  if (input.maxCatalystCostUsdPerKgProduct !== undefined) {
    if (!Number.isFinite(input.maxCatalystCostUsdPerKgProduct)) {
      throw new Error("maxCatalystCostUsdPerKgProduct must be finite.");
    }
    candidateBudgets.push(input.maxCatalystCostUsdPerKgProduct);
  }

  if (input.productSellingPriceUsdPerKg !== undefined) {
    assertPositiveFinite(input.productSellingPriceUsdPerKg, "productSellingPriceUsdPerKg");
    const nonCatalystCost = input.nonCatalystCostUsdPerKg ?? 0;
    assertNonNegativeFinite(nonCatalystCost, "nonCatalystCostUsdPerKg");
    const targetMargin = input.targetGrossMarginRatio ?? 0;
    if (!Number.isFinite(targetMargin) || targetMargin >= 1) {
      throw new Error(
        `targetGrossMarginRatio must be a finite number < 1 (received ${String(targetMargin)}).`,
      );
    }
    const marginBudget = input.productSellingPriceUsdPerKg * (1 - targetMargin) - nonCatalystCost;
    candidateBudgets.push(marginBudget);
  }

  if (candidateBudgets.length === 0) {
    throw new Error(
      "Provide maxCatalystCostUsdPerKgProduct and/or productSellingPriceUsdPerKg to compute minimumViableTon.",
    );
  }

  const allowableBudget = Math.min(...candidateBudgets);

  // Zero net catalyst cost per cycle (e.g., 100% lossless recycle with zero fees)
  if (factors.totalNetUsdPerMolMetalCharged === 0) {
    const viable = allowableBudget >= 0;
    return {
      allowableCatalystBudgetUsdPerKg: allowableBudget,
      isViableAtInfiniteTon: viable,
      minimumViableTon: viable ? 0 : Number.POSITIVE_INFINITY,
      minimumViableEffectiveCumulativeTon: viable ? 0 : Number.POSITIVE_INFINITY,
      maxViableLoadingMolPercent: viable ? Number.POSITIVE_INFINITY : 0,
    };
  }

  if (allowableBudget <= 0) {
    return {
      allowableCatalystBudgetUsdPerKg: allowableBudget,
      isViableAtInfiniteTon: false,
      minimumViableTon: Number.POSITIVE_INFINITY,
      minimumViableEffectiveCumulativeTon: Number.POSITIVE_INFINITY,
      maxViableLoadingMolPercent: 0,
    };
  }

  const minimumViableTon =
    (1000 * factors.totalNetUsdPerMolMetalCharged) /
    (input.productMolecularWeightGPerMol * allowableBudget);

  const minimumViableEffectiveCumulativeTon =
    factors.netMetalMakeupFraction > 0
      ? minimumViableTon / factors.netMetalMakeupFraction
      : Number.POSITIVE_INFINITY;

  const maxViableLoadingMolPercent = (productCoeff * isolatedYieldPercent) / minimumViableTon;

  return {
    allowableCatalystBudgetUsdPerKg: allowableBudget,
    isViableAtInfiniteTon: true,
    minimumViableTon,
    minimumViableEffectiveCumulativeTon,
    maxViableLoadingMolPercent,
  };
}

/**
 * Computes noble or base metal catalyst cost contribution (`$/kg product`) as a function of
 * `(metal $/g, loading, TON, recycle fraction, refining loss %)`.
 */
export function computeCatalystCostContribution(input: CatalystCostInput): CatalystCostResult {
  assertPositiveFinite(input.productMolecularWeightGPerMol, "productMolecularWeightGPerMol");

  const productCoeff = input.productStoichiometricCoeff ?? 1;
  assertPositiveFinite(productCoeff, "productStoichiometricCoeff");

  const isolatedYieldPercent = input.isolatedYieldPercent ?? 100;
  if (!Number.isFinite(isolatedYieldPercent) || isolatedYieldPercent <= 0 || isolatedYieldPercent > 100) {
    throw new Error(
      `isolatedYieldPercent must lie in (0, 100] (received ${String(isolatedYieldPercent)}).`,
    );
  }

  if (input.ton === undefined && input.loadingMolPercent === undefined) {
    throw new Error("Either `ton` or `loadingMolPercent` must be provided for catalyst cost evaluation.");
  }

  let singlePassTon: number;
  if (input.ton !== undefined) {
    assertPositiveFinite(input.ton, "ton");
    singlePassTon = input.ton;
  } else {
    assertPositiveFinite(input.loadingMolPercent!, "loadingMolPercent");
    singlePassTon = (productCoeff * isolatedYieldPercent) / input.loadingMolPercent!;
  }

  const impliedLoadingMolPercent = (productCoeff * isolatedYieldPercent) / singlePassTon;
  const factors = computePerMolMetalCostFactors(input);

  const molesMetalChargedPerKgProduct =
    1000 / (input.productMolecularWeightGPerMol * singlePassTon);

  const metalChargedGPerKgProduct =
    molesMetalChargedPerKgProduct * factors.metalSpec.atomicWeightGPerMol;
  const bulkCatalystChargedGPerKgProduct =
    metalChargedGPerKgProduct / (factors.metalLoadingWtPercent / 100);
  const netMetalConsumedGPerKgProduct =
    metalChargedGPerKgProduct * factors.netMetalMakeupFraction;

  const effectiveCumulativeTon =
    factors.netMetalMakeupFraction > 0
      ? singlePassTon / factors.netMetalMakeupFraction
      : Number.POSITIVE_INFINITY;

  const grossSinglePassMetalCostUsdPerKg =
    metalChargedGPerKgProduct * factors.metalSpec.priceUsdPerG;
  const netMetalCostUsdPerKg =
    molesMetalChargedPerKgProduct * factors.netMetalUsdPerMolMetalCharged;
  const refiningFeeCostUsdPerKg =
    molesMetalChargedPerKgProduct * factors.refiningFeeUsdPerMolMetalCharged;
  const ligandAndSupportCostUsdPerKg =
    molesMetalChargedPerKgProduct * factors.ligandAndSupportUsdPerMolMetalCharged;
  const totalCatalystCostUsdPerKg =
    netMetalCostUsdPerKg + refiningFeeCostUsdPerKg + ligandAndSupportCostUsdPerKg;

  let minimumViableTon: number | undefined;
  let maxViableLoadingMolPercent: number | undefined;
  if (input.maxCatalystCostUsdPerKgProduct !== undefined) {
    const minTonRes = computeMinimumViableTon({
      ...input,
      maxCatalystCostUsdPerKgProduct: input.maxCatalystCostUsdPerKgProduct,
    });
    minimumViableTon = minTonRes.minimumViableTon;
    maxViableLoadingMolPercent = minTonRes.maxViableLoadingMolPercent;
  }

  return {
    metalSymbol: factors.metalSpec.symbol,
    metalCategory: factors.metalSpec.category,
    metalAtomicWeightGPerMol: factors.metalSpec.atomicWeightGPerMol,
    metalPriceUsdPerG: factors.metalSpec.priceUsdPerG,
    singlePassTon,
    impliedLoadingMolPercent,
    metalLoadingWtPercent: factors.metalLoadingWtPercent,
    recycleFraction: factors.recycleFraction,
    refiningLossPercent: factors.refiningLossPercent,
    netMetalMakeupFraction: factors.netMetalMakeupFraction,
    effectiveCumulativeTon,
    metalChargedGPerKgProduct,
    bulkCatalystChargedGPerKgProduct,
    netMetalConsumedGPerKgProduct,
    grossSinglePassMetalCostUsdPerKg,
    netMetalCostUsdPerKg,
    refiningFeeCostUsdPerKg,
    ligandAndSupportCostUsdPerKg,
    totalCatalystCostUsdPerKg,
    minimumViableTon,
    maxViableLoadingMolPercent,
  };
}

// ============================================================================
// 3. E-Factor, PMI, & Solvent / Energy Carbon Footprint (`kg CO2e / kg product`)
// ============================================================================

function estimateChillerCop(temperatureC: number): number {
  if (temperatureC >= 0) return 2.5;
  if (temperatureC >= -25) return 1.6;
  if (temperatureC >= -50) return 1.05;
  return 0.45;
}

/**
 * Computes Sheldon Simple/Organic/Complete E-Factors, Process Mass Intensity (`PMI = cEF + 1`),
 * and Solvent + Process Energy Carbon Footprint (`kg CO2e / kg product`).
 */
export function computeSolventEnergyCarbonFootprint(
  input: SolventEnergyCarbonInput,
): SolventEnergyCarbonResult {
  assertNonNegativeFinite(input.reactantMassKgPerKgProduct, "reactantMassKgPerKgProduct");

  const grossCatalystKg = input.grossCatalystMassKgPerKgProduct ?? 0;
  assertNonNegativeFinite(grossCatalystKg, "grossCatalystMassKgPerKgProduct");

  const netCatalystKg = input.netCatalystMassKgPerKgProduct ?? grossCatalystKg;
  assertNonNegativeFinite(netCatalystKg, "netCatalystMassKgPerKgProduct");

  const solidAuxKg = input.solidAuxiliaryMassKgPerKgProduct ?? 0;
  assertNonNegativeFinite(solidAuxKg, "solidAuxiliaryMassKgPerKgProduct");

  const includeDisposal = input.includeEndOfLifeDisposalCo2e ?? true;

  let grossOrganicSolventKg = 0;
  let netOrganicSolventKg = 0;
  let grossWaterKg = 0;
  let netWaterKg = 0;

  let solventVirginKgCo2e = 0;
  let solventRecoveryKgCo2e = 0;
  let solventDisposalKgCo2e = 0;
  let solventMakeupCostUsd = 0;
  let weightedHeatCapacityKjPerK = input.reactantMassKgPerKgProduct * 1.8;

  const solventBreakdown: SolventCarbonBreakdownItem[] = [];

  for (const s of input.solvents ?? []) {
    const lcaEntry = lookupSolventCarbonFactor(s.name);
    const density = s.densityKgPerL ?? lcaEntry.densityKgPerL;
    assertPositiveFinite(density, `solvent[${s.name}].densityKgPerL`);

    let grossMassKg: number;
    if (s.massKgPerKgProduct !== undefined) {
      assertNonNegativeFinite(s.massKgPerKgProduct, `solvent[${s.name}].massKgPerKgProduct`);
      grossMassKg = s.massKgPerKgProduct;
    } else if (s.volumeLPerKgProduct !== undefined) {
      assertNonNegativeFinite(s.volumeLPerKgProduct, `solvent[${s.name}].volumeLPerKgProduct`);
      grossMassKg = s.volumeLPerKgProduct * density;
    } else {
      throw new Error(
        `Solvent "${s.name}" requires either massKgPerKgProduct or volumeLPerKgProduct.`,
      );
    }

    const recycleFraction = s.recycleFraction ?? 0;
    assertBoundedFraction(recycleFraction, 0, 1, `solvent[${s.name}].recycleFraction`);

    const isWater = s.isWater ?? lcaEntry.id === "water";
    const netMakeupMassKg = grossMassKg * (1 - recycleFraction);
    const recoveredMassKg = grossMassKg * recycleFraction;

    if (isWater) {
      grossWaterKg += grossMassKg;
      netWaterKg += netMakeupMassKg;
    } else {
      grossOrganicSolventKg += grossMassKg;
      netOrganicSolventKg += netMakeupMassKg;
    }

    weightedHeatCapacityKjPerK += grossMassKg * lcaEntry.specificHeatKjPerKgK;

    const efCradle = s.cradleToGateKgCo2ePerKg ?? lcaEntry.cradleToGateKgCo2ePerKg;
    assertNonNegativeFinite(efCradle, `solvent[${s.name}].cradleToGateKgCo2ePerKg`);

    const efRecovery =
      s.recoveryDistillationKgCo2ePerKg ?? lcaEntry.recoveryDistillationKgCo2ePerKg;
    assertNonNegativeFinite(efRecovery, `solvent[${s.name}].recoveryDistillationKgCo2ePerKg`);

    const efDisposal =
      s.incinerationDisposalKgCo2ePerKg ??
      (includeDisposal ? lcaEntry.incinerationDisposalKgCo2ePerKg : 0);
    assertNonNegativeFinite(efDisposal, `solvent[${s.name}].incinerationDisposalKgCo2ePerKg`);

    const virginCo2e = netMakeupMassKg * efCradle;
    const recoveryCo2e = recoveredMassKg * efRecovery;
    const disposalCo2e = netMakeupMassKg * efDisposal;
    const totalItemCo2e = virginCo2e + recoveryCo2e + disposalCo2e;

    const pricePerKg = s.priceUsdPerKg ?? 0;
    assertNonNegativeFinite(pricePerKg, `solvent[${s.name}].priceUsdPerKg`);
    const itemMakeupCostUsd = netMakeupMassKg * pricePerKg;

    solventVirginKgCo2e += virginCo2e;
    solventRecoveryKgCo2e += recoveryCo2e;
    solventDisposalKgCo2e += disposalCo2e;
    solventMakeupCostUsd += itemMakeupCostUsd;

    solventBreakdown.push({
      name: s.name,
      canonicalName: lcaEntry.canonicalName,
      isWater,
      grossMassKgPerKgProduct: grossMassKg,
      recycleFraction,
      netMakeupMassKgPerKgProduct: netMakeupMassKg,
      recoveredMassKgPerKgProduct: recoveredMassKg,
      virginProductionKgCo2ePerKgProduct: virginCo2e,
      recoveryDistillationKgCo2ePerKgProduct: recoveryCo2e,
      wasteDisposalKgCo2ePerKgProduct: disposalCo2e,
      totalKgCo2ePerKgProduct: totalItemCo2e,
      makeupCostUsdPerKgProduct: itemMakeupCostUsd,
    });
  }

  // E-Factors & PMI (per 1.0 kg isolated product)
  const simpleInputsKg = input.reactantMassKgPerKgProduct + netCatalystKg + solidAuxKg;
  const eFactorSimple = Math.max(0, simpleInputsKg - 1);
  const eFactorOrganicNet = Math.max(0, simpleInputsKg + netOrganicSolventKg - 1);
  const netTotalInputsKg = Math.max(1, simpleInputsKg + netOrganicSolventKg + netWaterKg);
  const grossTotalInputsKg = Math.max(
    1,
    input.reactantMassKgPerKgProduct +
      grossCatalystKg +
      solidAuxKg +
      grossOrganicSolventKg +
      grossWaterKg,
  );

  const eFactorCompleteNet = netTotalInputsKg - 1;
  const processMassIntensityNet = eFactorCompleteNet + 1;
  const eFactorCompleteGross = grossTotalInputsKg - 1;
  const processMassIntensityGross = eFactorCompleteGross + 1;

  // Process Energy Carbon Footprint (Electricity + Thermal)
  const energyCfg = input.energy ?? {};
  const gridEf =
    energyCfg.gridEmissionFactorKgCo2ePerKwh ??
    GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH[energyCfg.gridPreset ?? "global_average"];
  assertNonNegativeFinite(gridEf, "gridEmissionFactorKgCo2ePerKwh");

  const thermalEf =
    energyCfg.thermalEmissionFactorKgCo2ePerMj ?? DEFAULT_NATURAL_GAS_STEAM_KG_CO2E_PER_MJ;
  assertNonNegativeFinite(thermalEf, "thermalEmissionFactorKgCo2ePerMj");

  let electricityKwh = energyCfg.electricityKwhPerKgProduct ?? 0;
  assertNonNegativeFinite(electricityKwh, "electricityKwhPerKgProduct");

  let thermalMj = energyCfg.thermalEnergyMjPerKgProduct ?? 0;
  assertNonNegativeFinite(thermalMj, "thermalEnergyMjPerKgProduct");

  if (energyCfg.reactionConditions) {
    const cond = energyCfg.reactionConditions;
    const ambientC = cond.ambientTemperatureC ?? 25;
    const lossPerHr = cond.jacketLossFractionPerHour ?? 0.15;
    assertNonNegativeFinite(cond.timeHours, "reactionConditions.timeHours");
    assertNonNegativeFinite(lossPerHr, "reactionConditions.jacketLossFractionPerHour");

    const holdMultiplier = 1 + lossPerHr * cond.timeHours;
    if (cond.temperatureC > ambientC && energyCfg.thermalEnergyMjPerKgProduct === undefined) {
      const deltaT = cond.temperatureC - ambientC;
      thermalMj = (weightedHeatCapacityKjPerK * deltaT * holdMultiplier) / 1000;
    } else if (
      cond.temperatureC < ambientC - 10 &&
      energyCfg.electricityKwhPerKgProduct === undefined
    ) {
      const deltaTCool = ambientC - cond.temperatureC;
      const coolingDutyMj = (weightedHeatCapacityKjPerK * deltaTCool * holdMultiplier) / 1000;
      const cop = estimateChillerCop(cond.temperatureC);
      electricityKwh = coolingDutyMj / (3.6 * cop);
    }
  }

  const electricityKgCo2e = electricityKwh * gridEf;
  const thermalKgCo2e = thermalMj * thermalEf;
  const energyKgCo2e = electricityKgCo2e + thermalKgCo2e;

  const solventKgCo2e = solventVirginKgCo2e + solventRecoveryKgCo2e + solventDisposalKgCo2e;
  const totalSolventEnergyKgCo2e = solventKgCo2e + energyKgCo2e;

  const elecPrice = energyCfg.electricityPriceUsdPerKwh ?? 0;
  assertNonNegativeFinite(elecPrice, "electricityPriceUsdPerKwh");
  const thermalPrice = energyCfg.thermalPriceUsdPerMj ?? 0;
  assertNonNegativeFinite(thermalPrice, "thermalPriceUsdPerMj");
  const energyUtilityCostUsd = electricityKwh * elecPrice + thermalMj * thermalPrice;

  return {
    eFactorSimple,
    eFactorOrganicNet,
    eFactorCompleteNet,
    eFactorCompleteGross,
    processMassIntensityNet,
    processMassIntensityGross,
    grossOrganicSolventKgPerKgProduct: grossOrganicSolventKg,
    netOrganicSolventWasteKgPerKgProduct: netOrganicSolventKg,
    grossWaterKgPerKgProduct: grossWaterKg,
    netWaterWasteKgPerKgProduct: netWaterKg,
    solventVirginKgCo2ePerKgProduct: solventVirginKgCo2e,
    solventRecoveryKgCo2ePerKgProduct: solventRecoveryKgCo2e,
    solventDisposalKgCo2ePerKgProduct: solventDisposalKgCo2e,
    solventKgCo2ePerKgProduct: solventKgCo2e,
    electricityKwhPerKgProduct: electricityKwh,
    thermalEnergyMjPerKgProduct: thermalMj,
    electricityKgCo2ePerKgProduct: electricityKgCo2e,
    thermalKgCo2ePerKgProduct: thermalKgCo2e,
    energyKgCo2ePerKgProduct: energyKgCo2e,
    totalSolventEnergyKgCo2ePerKgProduct: totalSolventEnergyKgCo2e,
    solventMakeupCostUsdPerKgProduct: solventMakeupCostUsd,
    energyUtilityCostUsdPerKgProduct: energyUtilityCostUsd,
    solventBreakdown,
  };
}

// ============================================================================
// 4. Unified Early-Stage Catalytic TEA & E-Factor Carbon Footprint Screener
// ============================================================================

/**
 * Evaluates full early-stage catalytic techno-economics (`Simple TEA`), gross margin ratio,
 * minimum viable `TON` targets, E-Factors/PMI, and solvent/energy `kg CO2e / kg product`.
 */
export function evaluateEarlyStageCatalystTeaCarbon(
  input: EarlyStageCatalystTeaInput,
): EarlyStageCatalystTeaResult {
  const processTitle =
    input.processTitle?.trim() || "Early-Stage Catalytic Process TEA & Carbon Screening";

  const targetGrossMarginRatio = input.targetGrossMarginRatio ?? 0.35;
  if (!Number.isFinite(targetGrossMarginRatio) || targetGrossMarginRatio >= 1) {
    throw new Error(
      `targetGrossMarginRatio must be a finite number < 1 (received ${String(targetGrossMarginRatio)}).`,
    );
  }

  const rawMaterials = computeStoichiometricRawMaterialCost({
    reactants: input.reactants,
    product: input.product,
  });

  const catalyst = computeCatalystCostContribution({
    ...input.catalyst,
    productMolecularWeightGPerMol: input.product.molecularWeightGPerMol,
    productStoichiometricCoeff: input.product.stoichiometricCoeff,
    isolatedYieldPercent: input.product.isolatedYieldPercent,
    maxCatalystCostUsdPerKgProduct: input.maxCatalystCostUsdPerKgProduct,
  });

  const grossCatalystKg = catalyst.bulkCatalystChargedGPerKgProduct / 1000;
  const netCatalystKg = grossCatalystKg * (1 - catalyst.recycleFraction);

  const carbonAndEFactor = computeSolventEnergyCarbonFootprint({
    reactantMassKgPerKgProduct: rawMaterials.reactantMassKgPerKgProduct,
    grossCatalystMassKgPerKgProduct: grossCatalystKg,
    netCatalystMassKgPerKgProduct: netCatalystKg,
    solidAuxiliaryMassKgPerKgProduct: input.solidAuxiliaryMassKgPerKgProduct,
    solvents: input.solvents,
    includeEndOfLifeDisposalCo2e: input.includeEndOfLifeDisposalCo2e,
    energy: input.energy,
  });

  const rawMaterialCostUsdPerKg = rawMaterials.rawMaterialCostUsdPerKg;
  const catalystCostUsdPerKg = catalyst.totalCatalystCostUsdPerKg;
  const solventAndEnergyCostUsdPerKg =
    carbonAndEFactor.solventMakeupCostUsdPerKgProduct +
    carbonAndEFactor.energyUtilityCostUsdPerKgProduct;
  const nonCatalystCostUsdPerKg = rawMaterialCostUsdPerKg + solventAndEnergyCostUsdPerKg;
  const totalVariableCostUsdPerKg = nonCatalystCostUsdPerKg + catalystCostUsdPerKg;

  const catalystShareOfVariableCostPercent =
    totalVariableCostUsdPerKg > 0 ? (catalystCostUsdPerKg / totalVariableCostUsdPerKg) * 100 : 0;

  const sellingPrice = input.product.sellingPriceUsdPerKg;
  let grossProfitUsdPerKg: number | undefined;
  let grossMarginRatio: number | undefined;
  let grossMarginPercent: number | undefined;
  let breakEvenMinimumViableTon: number | undefined;

  if (sellingPrice !== undefined) {
    assertPositiveFinite(sellingPrice, "product.sellingPriceUsdPerKg");
    grossProfitUsdPerKg = sellingPrice - totalVariableCostUsdPerKg;
    grossMarginRatio = grossProfitUsdPerKg / sellingPrice;
    grossMarginPercent = grossMarginRatio * 100;

    breakEvenMinimumViableTon = computeMinimumViableTon({
      ...input.catalyst,
      productMolecularWeightGPerMol: input.product.molecularWeightGPerMol,
      productStoichiometricCoeff: input.product.stoichiometricCoeff,
      isolatedYieldPercent: input.product.isolatedYieldPercent,
      productSellingPriceUsdPerKg: sellingPrice,
      nonCatalystCostUsdPerKg,
      targetGrossMarginRatio: 0,
    }).minimumViableTon;
  }

  let minimumViableTon: number;
  let maxViableLoadingMolPercent: number;

  if (sellingPrice !== undefined || input.maxCatalystCostUsdPerKgProduct !== undefined) {
    const targetTonRes = computeMinimumViableTon({
      ...input.catalyst,
      productMolecularWeightGPerMol: input.product.molecularWeightGPerMol,
      productStoichiometricCoeff: input.product.stoichiometricCoeff,
      isolatedYieldPercent: input.product.isolatedYieldPercent,
      maxCatalystCostUsdPerKgProduct: input.maxCatalystCostUsdPerKgProduct,
      productSellingPriceUsdPerKg: sellingPrice,
      nonCatalystCostUsdPerKg,
      targetGrossMarginRatio,
    });
    minimumViableTon = targetTonRes.minimumViableTon;
    maxViableLoadingMolPercent = targetTonRes.maxViableLoadingMolPercent;
  } else {
    // Default benchmark when no product price or explicit catalyst cap is given: catalyst <= 15% of raw-material cost
    const fallbackBudget = Math.max(0.5, rawMaterialCostUsdPerKg * 0.15);
    const fallbackTonRes = computeMinimumViableTon({
      ...input.catalyst,
      productMolecularWeightGPerMol: input.product.molecularWeightGPerMol,
      productStoichiometricCoeff: input.product.stoichiometricCoeff,
      isolatedYieldPercent: input.product.isolatedYieldPercent,
      maxCatalystCostUsdPerKgProduct: fallbackBudget,
    });
    minimumViableTon = fallbackTonRes.minimumViableTon;
    maxViableLoadingMolPercent = fallbackTonRes.maxViableLoadingMolPercent;
  }

  // Carbon Hotspot Identification
  const virginPlusDisposalCo2e =
    carbonAndEFactor.solventVirginKgCo2ePerKgProduct +
    carbonAndEFactor.solventDisposalKgCo2ePerKgProduct;
  const hotspotCandidates = [
    { key: "solvent_virgin_and_disposal" as const, val: virginPlusDisposalCo2e },
    {
      key: "solvent_recovery_distillation" as const,
      val: carbonAndEFactor.solventRecoveryKgCo2ePerKgProduct,
    },
    { key: "electricity" as const, val: carbonAndEFactor.electricityKgCo2ePerKgProduct },
    { key: "thermal_heating" as const, val: carbonAndEFactor.thermalKgCo2ePerKgProduct },
  ];
  hotspotCandidates.sort((a, b) => b.val - a.val);
  const dominantCarbonHotspot =
    hotspotCandidates[0].val < 0.05 ? "negligible" : hotspotCandidates[0].key;

  // Feasibility Classification & Actionable Process Recommendations
  const warnings: string[] = [];
  const recommendations: string[] = [];
  let feasibilityStatus: EarlyStageTeaFeasibilityStatus = "viable";

  if (sellingPrice !== undefined && nonCatalystCostUsdPerKg >= sellingPrice) {
    feasibilityStatus = "raw_material_negative_margin";
    warnings.push(
      `Raw-material & non-catalyst costs ($${nonCatalystCostUsdPerKg.toFixed(2)}/kg) already exceed product selling price ($${sellingPrice.toFixed(2)}/kg); increasing catalyst TON alone cannot achieve positive gross margin.`,
    );
    recommendations.push(
      "Re-evaluate feedstock stoichiometry, eliminate excess expensive co-reagents, or improve isolated yield before optimizing catalyst TON.",
    );
  } else if (catalyst.singlePassTon < minimumViableTon) {
    const failsBreakEven =
      breakEvenMinimumViableTon !== undefined &&
      catalyst.singlePassTon < breakEvenMinimumViableTon;
    feasibilityStatus = failsBreakEven ? "catalyst_cost_prohibitive" : "marginal_ton_limited";
    warnings.push(
      `Current single-pass TON (${catalyst.singlePassTon.toFixed(0)}) is below minimum viable TON (${Number.isFinite(minimumViableTon) ? minimumViableTon.toFixed(0) : "∞"}, max ${maxViableLoadingMolPercent.toFixed(4)} mol% ${catalyst.metalSymbol}).`,
    );
  }

  if (catalyst.metalCategory === "noble" && catalyst.recycleFraction < 0.8) {
    recommendations.push(
      `Implement precious-metal capture/reclamation for ${catalyst.metalSymbol} (target >= 85–95% recovery); current recycle fraction (${(catalyst.recycleFraction * 100).toFixed(0)}%) forfeits $${(catalyst.grossSinglePassMetalCostUsdPerKg * (0.9 - Math.min(0.9, catalyst.recycleFraction))).toFixed(2)}/kg in recoverable PGM value.`,
    );
  }

  if (
    carbonAndEFactor.grossOrganicSolventKgPerKgProduct > 5 &&
    carbonAndEFactor.netOrganicSolventWasteKgPerKgProduct >
      0.3 * carbonAndEFactor.grossOrganicSolventKgPerKgProduct
  ) {
    recommendations.push(
      `Organic solvent waste (${carbonAndEFactor.netOrganicSolventWasteKgPerKgProduct.toFixed(1)} kg/kg product) dominates E-Factor and contributes ${virginPlusDisposalCo2e.toFixed(2)} kg CO2e/kg; intensify reaction concentration or target >= 85% distillation solvent recovery.`,
    );
  }

  if (rawMaterials.stoichiometryYieldPenaltyFactor > 1.35) {
    recommendations.push(
      `Yield/excess stoichiometry inflates raw-material cost by ${((rawMaterials.stoichiometryYieldPenaltyFactor - 1) * 100).toFixed(1)}% above theoretical ($${rawMaterials.stoichiometricRawMaterialCostUsdPerKg.toFixed(2)} -> $${rawMaterialCostUsdPerKg.toFixed(2)}/kg).`,
    );
  }

  return {
    processTitle,
    rawMaterials,
    catalyst,
    carbonAndEFactor,
    stoichiometricRawMaterialCostUsdPerKg: rawMaterials.stoichiometricRawMaterialCostUsdPerKg,
    rawMaterialCostUsdPerKg,
    catalystCostUsdPerKg,
    solventAndEnergyCostUsdPerKg,
    totalVariableCostUsdPerKg,
    catalystShareOfVariableCostPercent,
    breakEvenSellingPriceUsdPerKg: totalVariableCostUsdPerKg,
    productSellingPriceUsdPerKg: sellingPrice,
    grossProfitUsdPerKg,
    grossMarginRatio,
    grossMarginPercent,
    targetGrossMarginRatio,
    breakEvenMinimumViableTon,
    minimumViableTon,
    maxViableLoadingMolPercent,
    solventKgCo2ePerKgProduct: carbonAndEFactor.solventKgCo2ePerKgProduct,
    energyKgCo2ePerKgProduct: carbonAndEFactor.energyKgCo2ePerKgProduct,
    totalSolventEnergyKgCo2ePerKgProduct:
      carbonAndEFactor.totalSolventEnergyKgCo2ePerKgProduct,
    dominantCarbonHotspot,
    feasibilityStatus,
    recommendations,
    warnings,
  };
}

/**
 * Formats an `EarlyStageCatalystTeaResult` into a deterministic Markdown report suitable for
 * Supporting Information (SI) techno-economic & green-chemistry screening sections.
 */
export function formatEarlyStageCatalystTeaMarkdown(
  result: EarlyStageCatalystTeaResult,
): string {
  const lines: string[] = [
    `# ${result.processTitle}`,
    "",
    "## 1. Techno-Economic Summary (`$/kg Isolated Product`)",
    `- **Feasibility Status**: \`${result.feasibilityStatus}\``,
    `- **Stoichiometric Raw-Material Cost (100% yield)**: $${result.stoichiometricRawMaterialCostUsdPerKg.toFixed(2)} / kg`,
    `- **Actual Raw-Material Cost (${result.rawMaterials.isolatedYieldPercent.toFixed(1)}% yield)**: $${result.rawMaterialCostUsdPerKg.toFixed(2)} / kg`,
    `- **Catalyst Cost Contribution (${result.catalyst.metalSymbol}, TON = ${result.catalyst.singlePassTon.toFixed(0)})**: $${result.catalystCostUsdPerKg.toFixed(2)} / kg (${result.catalystShareOfVariableCostPercent.toFixed(1)}% of variable cost)`,
    `- **Total Variable Production Cost**: $${result.totalVariableCostUsdPerKg.toFixed(2)} / kg`,
  ];

  if (
    result.productSellingPriceUsdPerKg !== undefined &&
    result.grossMarginRatio !== undefined
  ) {
    lines.push(
      `- **Product Selling Price**: $${result.productSellingPriceUsdPerKg.toFixed(2)} / kg`,
      `- **Gross Margin Ratio**: ${result.grossMarginRatio.toFixed(4)} (${(result.grossMarginPercent ?? 0).toFixed(1)}%)`,
    );
  }

  lines.push(
    `- **Minimum Viable Single-Pass TON**: ${Number.isFinite(result.minimumViableTon) ? result.minimumViableTon.toFixed(0) : "Infeasible (raw materials exceed budget)"} (max loading: ${result.maxViableLoadingMolPercent.toFixed(4)} mol%)`,
    "",
    "## 2. E-Factor, PMI, & Carbon Footprint (`kg CO2e / kg Product`)",
    `- **Simple E-Factor (sEF)**: ${result.carbonAndEFactor.eFactorSimple.toFixed(2)} kg waste / kg`,
    `- **Sheldon Organic Net E-Factor**: ${result.carbonAndEFactor.eFactorOrganicNet.toFixed(2)} kg waste / kg`,
    `- **Complete Net E-Factor / Net PMI**: ${result.carbonAndEFactor.eFactorCompleteNet.toFixed(2)} / ${result.carbonAndEFactor.processMassIntensityNet.toFixed(2)}`,
    `- **Solvent Carbon Footprint**: ${result.solventKgCo2ePerKgProduct.toFixed(2)} kg CO2e / kg`,
    `- **Process Energy Carbon Footprint**: ${result.energyKgCo2ePerKgProduct.toFixed(2)} kg CO2e / kg`,
    `- **Total Solvent + Energy Footprint**: ${result.totalSolventEnergyKgCo2ePerKgProduct.toFixed(2)} kg CO2e / kg (hotspot: \`${result.dominantCarbonHotspot}\`)`,
  );

  return lines.join("\n");
}
