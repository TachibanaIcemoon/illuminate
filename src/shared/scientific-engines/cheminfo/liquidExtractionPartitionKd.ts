/**
 * Multi-Stage Liquid-Liquid Extraction (K_D, pH-Dependent D(pH)) & Workup Drying-Agent Advisor.
 *
 * Implements:
 * 1. Exact pH-dependent distribution ratio D(pH) thermodynamics for monoprotic acids
 *    D_acid(pH) = K_D / (1 + 10^(pH - pKa)), monoprotic bases (conjugate-acid pKaH)
 *    D_base(pH) = K_D / (1 + 10^(pKa - pH)), amphoteric/zwitterionic solutes, and neutrals.
 * 2. Single-stage vs n-stage crosscurrent separatory-funnel extraction recovery %, equal-solvent-budget
 *    efficiency gain, stage-by-stage mass balance, minimum stages for target recovery %, and Kremser
 *    countercurrent cascade comparison.
 * 3. Selective pH-swing binary solute separation optimizer (carboxylic acid vs phenol vs amine vs neutral)
 *    with standard laboratory aqueous wash recommendations and back-extraction pH-swing planning.
 * 4. Emulsion risk diagnostics (density matching / phase inversion, water-miscible co-solvent carryover,
 *    alkaline soap formation, low interfacial tension, Pickering metal-hydroxide particulates).
 * 5. Workup desiccant advisor across MgSO4, Na2SO4, K2CO3, CaH2, 3A MS, and 4A MS with functional-group
 *    compatibility, pore-size exclusion (Williams & Lawton, J. Org. Chem. 2010), brine pre-wash logic,
 *    and quantitative desiccant dosage.
 *
 * Standalone pure TypeScript module — zero external or sibling runtime dependencies.
 */

export type SoluteIonizationClass = "neutral" | "acid" | "base" | "amphoteric";

export type DesiccantId = "MgSO4" | "Na2SO4" | "K2CO3" | "CaH2" | "3A MS" | "4A MS";

export type DryingGoal =
  | "routine_workup"
  | "ultra_dry_polishing"
  | "anhydrous_distillation";

export type FunctionalGroupSensitivity =
  | "carboxylic_acid"
  | "phenol"
  | "amine"
  | "chelating_polyamine"
  | "pyridine_heterocycle"
  | "epoxide"
  | "acetal_ketal"
  | "enol_ether"
  | "silyl_enol_ether"
  | "aldehyde"
  | "ketone"
  | "base_sensitive_ester"
  | "alcohol"
  | "nitrile"
  | "halide"
  | "neutral_hydrocarbon";

export type EmulsionRiskLevel = "low" | "moderate" | "high" | "critical";

export type AqueousWashType =
  | "water"
  | "dilute_hcl"
  | "citric_acid"
  | "sat_nahco3"
  | "sat_na2co3"
  | "dilute_naoh"
  | "sat_brine";

export interface ExtractionSolventEntry {
  readonly id: string;
  readonly canonicalName: string;
  readonly formula: string;
  readonly casNumber: string;
  readonly densityGPerMl: number;
  readonly boilingPointC: number;
  /** Dissolved water content in water-saturated organic phase at 20-25 C (wt%). */
  readonly waterInOrganicWtPct: number;
  /** Organic-water interfacial tension at 20-25 C (mN/m); 0 for fully water-miscible solvents. */
  readonly interfacialTensionMnPerM: number;
  readonly isWaterMiscible: boolean;
  /** Approximate critical molecular diameter in Angstroms (relevant to 3A/4A molecular sieve exclusion). */
  readonly criticalDiameterAngstrom: number;
  readonly baseHydrolysisSensitive: boolean;
  readonly cah2DistillationSafe: boolean;
  readonly aliases: readonly string[];
}

export interface DesiccantCatalogEntry {
  readonly id: DesiccantId;
  readonly chemicalName: string;
  readonly formula: string;
  readonly hydrationProduct: string;
  /** Theoretical stoichiometric capacity (g H2O / g anhydrous desiccant). */
  readonly theoreticalCapacityGPerG: number;
  /** Practical benchtop working capacity during contact time (g H2O / g desiccant). */
  readonly practicalCapacityGPerG: number;
  /** Typical contact time in minutes for batch drying. */
  readonly typicalContactTimeMin: number;
  /** Typical residual equilibrium water concentration in common organic solvents (ppm). */
  readonly typicalResidualWaterPpm: number;
  /** Maximum safe drying temperature in C before hydrate reversion (e.g. 32.4 C for Na2SO4.10H2O). */
  readonly maxOperatingTempC: number;
  readonly acidBaseCharacter: "mild_lewis_acid" | "neutral" | "basic" | "strongly_basic_reducing_hydride" | "microporous_sieve";
  /** Effective pore aperture in Angstroms for molecular sieves. */
  readonly poreDiameterAngstrom?: number;
}

export interface PhDistributionInput {
  /** Intrinsic neutral partition coefficient K_D = [S_neutral]_org / [S_neutral]_aq (> 0). */
  readonly kd?: number;
  /** Optional log10(K_D) input when kd is omitted (K_D = 10^logP). */
  readonly logP?: number;
  readonly ionizationClass?: SoluteIonizationClass;
  /** Aqueous phase pH (default: 7.0). */
  readonly pH?: number;
  /** Acid dissociation constant pKa (for "acid") or conjugate-acid pKaH of BH+ (for "base"). */
  readonly pKa?: number;
  /** Acidic deprotonation pKa for "amphoteric" solutes (neutral -> anion). */
  readonly pKaAcid?: number;
  /** Basic conjugate-acid pKaH for "amphoteric" solutes (cation -> neutral). */
  readonly pKaBase?: number;
  /** Optional ion-pair partition coefficient K_D,ion >= 0 (default: 0). */
  readonly ionPairKd?: number;
}

export interface PhDistributionResult {
  readonly kd: number;
  readonly logP: number;
  readonly pH: number;
  readonly ionizationClass: SoluteIonizationClass;
  /** Fraction of aqueous solute present in uncharged extractable form (0..1). */
  readonly neutralFractionAlpha: number;
  /** Fraction of aqueous solute present in ionized form (0..1). */
  readonly ionizedFraction: number;
  /** Effective pH-dependent distribution ratio D(pH) = [S]_org,total / [S]_aq,total. */
  readonly distributionRatioD: number;
  /** log10(D(pH)), clamped cleanly for extreme regimes. */
  readonly logD: number;
  readonly dominantPhaseAtEqualVolume: "organic" | "aqueous" | "equal";
}

export interface ExtractionStageStep {
  readonly stage: number;
  readonly organicVolumeMl: number;
  readonly extractionFactorE: number;
  readonly stageExtractedFractionOfInitial: number;
  readonly stageExtractedPct: number;
  readonly cumulativeRecoveryFraction: number;
  readonly cumulativeRecoveryPct: number;
  readonly residualAqueousFraction: number;
  readonly residualAqueousPct: number;
  readonly stageExtractedMassMg?: number;
  readonly cumulativeExtractedMassMg?: number;
  readonly residualAqueousMassMg?: number;
}

export interface MultiStageExtractionInput {
  /** Volume of aqueous feed phase in mL (must be > 0). */
  readonly aqueousVolumeMl: number;
  /** Organic solvent volume used in each extraction stage in mL. */
  readonly organicVolumePerStageMl?: number;
  /** Alternative: total organic solvent budget split equally across `stages`. */
  readonly totalOrganicVolumeMl?: number;
  /** Optional variable organic solvent volumes per stage (overrides stages & organicVolumePerStageMl). */
  readonly stageOrganicVolumesMl?: readonly number[];
  /** Number of sequential batch extraction stages n >= 1 (default: 3). */
  readonly stages?: number;
  /** Direct effective distribution ratio D >= 0 (overrides kd/logP when provided). */
  readonly distributionRatioD?: number;
  /** Intrinsic neutral partition coefficient K_D > 0. */
  readonly kd?: number;
  /** Alternative log10(K_D). */
  readonly logP?: number;
  readonly ionizationClass?: SoluteIonizationClass;
  readonly pH?: number;
  readonly pKa?: number;
  readonly pKaAcid?: number;
  readonly pKaBase?: number;
  readonly ionPairKd?: number;
  /** Optional initial solute mass in mg for mass-balance tracking. */
  readonly initialSoluteMassMg?: number;
  /** Target recovery percentage (0..100, exclusive of 100) for minimum-stages calculation (default: 99). */
  readonly targetRecoveryPct?: number;
}

export interface MultiStageExtractionResult {
  readonly effectiveDistributionRatioD: number;
  readonly logD: number;
  readonly neutralFractionAlpha: number;
  readonly aqueousVolumeMl: number;
  readonly stages: number;
  readonly organicVolumePerStageMl: number;
  readonly totalOrganicVolumeMl: number;
  /** Average per-stage extraction factor E = D * V_org,stage / V_aq. */
  readonly extractionFactorPerStage: number;
  /** Recovery % from a single extraction using one stage's aliquot V_org,stage. */
  readonly singleStageOneAliquotRecoveryPct: number;
  /** Recovery % if the entire total organic solvent budget V_org,total were used in 1 single wash. */
  readonly singleStageFullBudgetRecoveryPct: number;
  readonly multiStageRecoveryFraction: number;
  readonly multiStageRecoveryPct: number;
  readonly residualAqueousFraction: number;
  readonly residualAqueousPct: number;
  /** Percentage-point recovery gain of n stages over 1 stage with identical total organic solvent volume. */
  readonly multiStageGainOverSingleBudgetPct: number;
  /** Theoretical n-stage Kremser countercurrent extraction recovery % for process comparison. */
  readonly countercurrentRecoveryPct: number;
  /** Minimum stages of `organicVolumePerStageMl` needed to reach `targetRecoveryPct` (null if D = 0). */
  readonly minimumStagesForTargetRecovery: number | null;
  readonly targetRecoveryPct: number;
  readonly extractedMassMg?: number;
  readonly residualAqueousMassMg?: number;
  readonly stageBreakdown: readonly ExtractionStageStep[];
}

export interface SeparableSoluteSpec {
  readonly name: string;
  readonly kd?: number;
  readonly logP?: number;
  readonly ionizationClass: SoluteIonizationClass;
  readonly pKa?: number;
  readonly pKaAcid?: number;
  readonly pKaBase?: number;
}

export interface PhSwingSeparationInput {
  readonly soluteA: SeparableSoluteSpec;
  readonly soluteB: SeparableSoluteSpec;
  readonly aqueousVolumeMl?: number;
  readonly organicVolumePerStageMl?: number;
  readonly stages?: number;
  readonly phMin?: number;
  readonly phMax?: number;
  readonly phStep?: number;
}

export interface PhSwingSeparationResult {
  readonly optimalPh: number;
  readonly recommendedAqueousReagent: string;
  readonly organicPhaseSolute: string;
  readonly aqueousPhaseSolute: string;
  readonly organicSoluteRecoveryPct: number;
  readonly aqueousSoluteRetentionPct: number;
  /** Contamination % of the aqueous-targeted solute co-extracted into the organic phase. */
  readonly organicCrossContaminationPct: number;
  /** Molar purity % of the organic extract assuming equimolar feed. */
  readonly equimolarOrganicPurityPct: number;
  /** Separation selectivity factor alpha = D_organic / D_aqueous at optimalPh. */
  readonly separationFactorAlpha: number;
  /** Net orthogonal separation index |R_A,org - R_B,org| in percentage points (0..100). */
  readonly separationEfficiencyScorePct: number;
  readonly distributionRatioA: number;
  readonly distributionRatioB: number;
  /** Optional second-step pH to neutralize/back-extract the aqueous-retained ionizable solute into fresh organic solvent. */
  readonly backExtractionPh?: number;
  readonly backExtractionReagent?: string;
  readonly backExtractionRecoveryPct?: number;
}

export interface EmulsionAuditInput {
  readonly organicSolvent: string;
  readonly organicDensityOverrideGPerMl?: number;
  readonly aqueousWashType?: AqueousWashType;
  readonly aqueousPh?: number;
  readonly aqueousDensityGPerMl?: number;
  /** Volume % of water-miscible co-solvent (MeOH, EtOH, THF, DMF, DMSO, acetone) remaining in feed. */
  readonly miscibleCosolventFractionPct?: number;
  readonly hasAmphiphilicOrSurfactantSolute?: boolean;
  readonly hasMetalSaltsOrParticulates?: boolean;
  readonly vigorousShaking?: boolean;
}

export interface EmulsionRiskAssessment {
  readonly solventMatched: boolean;
  readonly canonicalOrganicSolvent: string;
  readonly isWaterMiscibleFailure: boolean;
  readonly organicDensityGPerMl: number;
  readonly aqueousDensityGPerMl: number;
  readonly densityDifferenceGPerMl: number;
  readonly organicLayerPosition: "top" | "bottom" | "ambiguous_inversion_risk";
  readonly interfacialTensionMnPerM: number;
  readonly riskLevel: EmulsionRiskLevel;
  readonly riskScore100: number;
  readonly warnings: readonly string[];
  readonly mitigationActions: readonly string[];
}

export interface DesiccantAdvisorInput {
  readonly organicSolvent: string;
  readonly organicVolumeMl?: number;
  readonly functionalGroups?: readonly FunctionalGroupSensitivity[];
  readonly soluteIonizationClass?: SoluteIonizationClass;
  readonly dryingGoal?: DryingGoal;
  readonly ambientTempC?: number;
  /** Explicit override; when omitted, brine pre-wash is auto-recommended for wet solvents (>= 1 wt% H2O). */
  readonly includeBrinePreWash?: boolean;
}

export interface DesiccantCandidateEvaluation {
  readonly id: DesiccantId;
  readonly chemicalName: string;
  readonly compatible: boolean;
  readonly suitabilityScore: number;
  readonly recommendedMassG: number;
  readonly contactTimeMin: number;
  readonly expectedResidualWaterPpm: number;
  readonly advantages: readonly string[];
  readonly incompatibilities: readonly string[];
}

export interface DesiccantAdvisorResult {
  readonly optimalDesiccant: DesiccantId;
  readonly canonicalOrganicSolvent: string;
  readonly dryingGoal: DryingGoal;
  readonly recommendedBrinePreWash: boolean;
  readonly brinePreWashReason?: string;
  readonly estimatedDissolvedWaterG: number;
  readonly recommendedDesiccantMassG: number;
  readonly recommendedContactTimeMin: number;
  readonly expectedResidualWaterPpm: number;
  readonly rankedCandidates: readonly DesiccantCandidateEvaluation[];
  readonly protocolSummary: string;
}

export interface CompleteExtractionWorkupInput extends MultiStageExtractionInput {
  readonly organicSolvent: string;
  readonly aqueousWashType?: AqueousWashType;
  readonly miscibleCosolventFractionPct?: number;
  readonly hasAmphiphilicOrSurfactantSolute?: boolean;
  readonly hasMetalSaltsOrParticulates?: boolean;
  readonly functionalGroups?: readonly FunctionalGroupSensitivity[];
  readonly dryingGoal?: DryingGoal;
  readonly ambientTempC?: number;
}

export interface CompleteExtractionWorkupPlan {
  readonly extraction: MultiStageExtractionResult;
  readonly emulsionAudit: EmulsionRiskAssessment;
  readonly desiccantPlan: DesiccantAdvisorResult;
}

export const EXTRACTION_SOLVENT_CATALOG: readonly ExtractionSolventEntry[] = [
  {
    id: "dcm",
    canonicalName: "Dichloromethane (DCM)",
    formula: "CH2Cl2",
    casNumber: "75-09-2",
    densityGPerMl: 1.325,
    boilingPointC: 39.6,
    waterInOrganicWtPct: 0.2,
    interfacialTensionMnPerM: 28.3,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 4.7,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["dcm", "dichloromethane", "methylene chloride", "ch2cl2"],
  },
  {
    id: "chcl3",
    canonicalName: "Chloroform (CHCl3)",
    formula: "CHCl3",
    casNumber: "67-66-3",
    densityGPerMl: 1.489,
    boilingPointC: 61.2,
    waterInOrganicWtPct: 0.08,
    interfacialTensionMnPerM: 32.8,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.4,
    baseHydrolysisSensitive: true, // strong base forms dichlorocarbene (:CCl2)
    cah2DistillationSafe: false, // CaH2 + CHCl3 explosion/dechlorination hazard
    aliases: ["chcl3", "chloroform", "trichloromethane"],
  },
  {
    id: "etoac",
    canonicalName: "Ethyl Acetate (EtOAc)",
    formula: "C4H8O2",
    casNumber: "141-78-6",
    densityGPerMl: 0.902,
    boilingPointC: 77.1,
    waterInOrganicWtPct: 3.3,
    interfacialTensionMnPerM: 6.8,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.2,
    baseHydrolysisSensitive: true,
    cah2DistillationSafe: false,
    aliases: ["etoac", "ethyl acetate", "ea", "etac"],
  },
  {
    id: "et2o",
    canonicalName: "Diethyl Ether (Et2O)",
    formula: "C4H10O",
    casNumber: "60-29-7",
    densityGPerMl: 0.713,
    boilingPointC: 34.6,
    waterInOrganicWtPct: 1.5,
    interfacialTensionMnPerM: 10.7,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.1,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["et2o", "diethyl ether", "ether", "ethoxyethane"],
  },
  {
    id: "mtbe",
    canonicalName: "Methyl tert-Butyl Ether (MTBE)",
    formula: "C5H12O",
    casNumber: "1634-04-4",
    densityGPerMl: 0.74,
    boilingPointC: 55.2,
    waterInOrganicWtPct: 1.4,
    interfacialTensionMnPerM: 10.5,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.6,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["mtbe", "methyl tert-butyl ether", "tbme", "tert-butyl methyl ether"],
  },
  {
    id: "2-methf",
    canonicalName: "2-Methyltetrahydrofuran (2-MeTHF)",
    formula: "C5H10O",
    casNumber: "96-47-9",
    densityGPerMl: 0.854,
    boilingPointC: 80.2,
    waterInOrganicWtPct: 4.4,
    interfacialTensionMnPerM: 5.5,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.4,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["2-methf", "2methf", "2-methyltetrahydrofuran", "2-methyl-thf"],
  },
  {
    id: "cpme",
    canonicalName: "Cyclopentyl Methyl Ether (CPME)",
    formula: "C6H12O",
    casNumber: "5614-37-9",
    densityGPerMl: 0.86,
    boilingPointC: 106.0,
    waterInOrganicWtPct: 0.3,
    interfacialTensionMnPerM: 12.5,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.8,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["cpme", "cyclopentyl methyl ether"],
  },
  {
    id: "toluene",
    canonicalName: "Toluene",
    formula: "C7H8",
    casNumber: "108-88-3",
    densityGPerMl: 0.867,
    boilingPointC: 110.6,
    waterInOrganicWtPct: 0.033,
    interfacialTensionMnPerM: 36.1,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.8,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["toluene", "phme", "methylbenzene"],
  },
  {
    id: "hexane",
    canonicalName: "Hexanes",
    formula: "C6H14",
    casNumber: "110-54-3",
    densityGPerMl: 0.659,
    boilingPointC: 68.7,
    waterInOrganicWtPct: 0.01,
    interfacialTensionMnPerM: 50.8,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 4.9,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["hexane", "hexanes", "n-hexane"],
  },
  {
    id: "heptane",
    canonicalName: "n-Heptane",
    formula: "C7H16",
    casNumber: "142-82-5",
    densityGPerMl: 0.684,
    boilingPointC: 98.4,
    waterInOrganicWtPct: 0.01,
    interfacialTensionMnPerM: 50.2,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 4.9,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["heptane", "n-heptane"],
  },
  {
    id: "n-buoh",
    canonicalName: "1-Butanol (n-BuOH)",
    formula: "C4H10O",
    casNumber: "71-36-3",
    densityGPerMl: 0.81,
    boilingPointC: 117.7,
    waterInOrganicWtPct: 20.1,
    interfacialTensionMnPerM: 1.8,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 5.0,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: false,
    aliases: ["n-buoh", "1-butanol", "butanol", "n-butanol"],
  },
  {
    id: "thf",
    canonicalName: "Tetrahydrofuran (THF)",
    formula: "C4H8O",
    casNumber: "109-99-9",
    densityGPerMl: 0.889,
    boilingPointC: 66.0,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 4.9,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["thf", "tetrahydrofuran"],
  },
  {
    id: "mecn",
    canonicalName: "Acetonitrile (MeCN)",
    formula: "C2H3N",
    casNumber: "75-05-8",
    densityGPerMl: 0.786,
    boilingPointC: 81.6,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 3.4,
    baseHydrolysisSensitive: true,
    cah2DistillationSafe: false, // forms polymeric reduction/deprotonation products with strong hydrides
    aliases: ["mecn", "acetonitrile", "ch3cn", "acn"],
  },
  {
    id: "meoh",
    canonicalName: "Methanol (MeOH)",
    formula: "CH4O",
    casNumber: "67-56-1",
    densityGPerMl: 0.792,
    boilingPointC: 64.7,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 3.6,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: false,
    aliases: ["meoh", "methanol", "ch3oh"],
  },
  {
    id: "etoh",
    canonicalName: "Ethanol (EtOH)",
    formula: "C2H6O",
    casNumber: "64-17-5",
    densityGPerMl: 0.789,
    boilingPointC: 78.4,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 4.5,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: false,
    aliases: ["etoh", "ethanol"],
  },
  {
    id: "acetone",
    canonicalName: "Acetone",
    formula: "C3H6O",
    casNumber: "67-64-1",
    densityGPerMl: 0.784,
    boilingPointC: 56.1,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 4.3,
    baseHydrolysisSensitive: true,
    cah2DistillationSafe: false,
    aliases: ["acetone", "2-propanone"],
  },
  {
    id: "dmf",
    canonicalName: "N,N-Dimethylformamide (DMF)",
    formula: "C3H7NO",
    casNumber: "68-12-2",
    densityGPerMl: 0.944,
    boilingPointC: 153.0,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 5.2,
    baseHydrolysisSensitive: true,
    cah2DistillationSafe: false,
    aliases: ["dmf", "n,n-dimethylformamide", "dimethylformamide"],
  },
  {
    id: "dmso",
    canonicalName: "Dimethyl Sulfoxide (DMSO)",
    formula: "C2H6OS",
    casNumber: "67-68-5",
    densityGPerMl: 1.1,
    boilingPointC: 189.0,
    waterInOrganicWtPct: 100,
    interfacialTensionMnPerM: 0,
    isWaterMiscible: true,
    criticalDiameterAngstrom: 5.0,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: false, // dimsyl hydride runaway hazard on heating with strong hydrides!
    aliases: ["dmso", "dimethyl sulfoxide"],
  },
  {
    id: "et3n",
    canonicalName: "Triethylamine (Et3N)",
    formula: "C6H15N",
    casNumber: "121-44-8",
    densityGPerMl: 0.726,
    boilingPointC: 89.3,
    waterInOrganicWtPct: 4.6,
    interfacialTensionMnPerM: 9.0,
    isWaterMiscible: false,
    criticalDiameterAngstrom: 6.1,
    baseHydrolysisSensitive: false,
    cah2DistillationSafe: true,
    aliases: ["et3n", "triethylamine", "tea"],
  },
];

export const DESICCANT_CATALOG: readonly DesiccantCatalogEntry[] = [
  {
    id: "MgSO4",
    chemicalName: "Anhydrous Magnesium Sulfate",
    formula: "MgSO4",
    hydrationProduct: "MgSO4·7H2O",
    theoreticalCapacityGPerG: 1.046,
    practicalCapacityGPerG: 0.35,
    typicalContactTimeMin: 10,
    typicalResidualWaterPpm: 120,
    maxOperatingTempC: 65,
    acidBaseCharacter: "mild_lewis_acid",
  },
  {
    id: "Na2SO4",
    chemicalName: "Anhydrous Sodium Sulfate",
    formula: "Na2SO4",
    hydrationProduct: "Na2SO4·10H2O",
    theoreticalCapacityGPerG: 1.268,
    practicalCapacityGPerG: 0.3,
    typicalContactTimeMin: 30,
    typicalResidualWaterPpm: 650,
    maxOperatingTempC: 32.4,
    acidBaseCharacter: "neutral",
  },
  {
    id: "K2CO3",
    chemicalName: "Anhydrous Potassium Carbonate",
    formula: "K2CO3",
    hydrationProduct: "K2CO3·1.5H2O",
    theoreticalCapacityGPerG: 0.195,
    practicalCapacityGPerG: 0.12,
    typicalContactTimeMin: 25,
    typicalResidualWaterPpm: 400,
    maxOperatingTempC: 80,
    acidBaseCharacter: "basic",
  },
  {
    id: "CaH2",
    chemicalName: "Calcium Hydride",
    formula: "CaH2",
    hydrationProduct: "Ca(OH)2 + 2 H2(g)",
    theoreticalCapacityGPerG: 0.856,
    practicalCapacityGPerG: 0.4,
    typicalContactTimeMin: 120,
    typicalResidualWaterPpm: 5,
    maxOperatingTempC: 150,
    acidBaseCharacter: "strongly_basic_reducing_hydride",
  },
  {
    id: "3A MS",
    chemicalName: "Activated 3 Å Molecular Sieves (K-A Zeolite)",
    formula: "K9Na3[(AlO2)12(SiO2)12]",
    hydrationProduct: "Micropore physisorbed H2O (< 3.0 Å)",
    theoreticalCapacityGPerG: 0.2,
    practicalCapacityGPerG: 0.16,
    typicalContactTimeMin: 360,
    typicalResidualWaterPpm: 8,
    maxOperatingTempC: 75,
    acidBaseCharacter: "microporous_sieve",
    poreDiameterAngstrom: 3.0,
  },
  {
    id: "4A MS",
    chemicalName: "Activated 4 Å Molecular Sieves (Na-A Zeolite)",
    formula: "Na12[(AlO2)12(SiO2)12]",
    hydrationProduct: "Micropore physisorbed H2O (< 4.0 Å)",
    theoreticalCapacityGPerG: 0.22,
    practicalCapacityGPerG: 0.18,
    typicalContactTimeMin: 360,
    typicalResidualWaterPpm: 8,
    maxOperatingTempC: 75,
    acidBaseCharacter: "microporous_sieve",
    poreDiameterAngstrom: 4.0,
  },
];

const AQUEOUS_WASH_DEFAULTS: Record<
  AqueousWashType,
  { readonly densityGPerMl: number; readonly defaultPh: number }
> = {
  water: { densityGPerMl: 0.998, defaultPh: 7.0 },
  dilute_hcl: { densityGPerMl: 1.018, defaultPh: 1.0 },
  citric_acid: { densityGPerMl: 1.04, defaultPh: 2.3 },
  sat_nahco3: { densityGPerMl: 1.07, defaultPh: 8.3 },
  sat_na2co3: { densityGPerMl: 1.19, defaultPh: 11.4 },
  dilute_naoh: { densityGPerMl: 1.042, defaultPh: 13.0 },
  sat_brine: { densityGPerMl: 1.2, defaultPh: 7.0 },
};

function normalizeLookupToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function resolveIntrinsicKd(kd?: number, logP?: number): number {
  if (kd !== undefined) {
    if (!Number.isFinite(kd) || kd <= 0) {
      throw new Error(`Intrinsic partition coefficient kd must be finite and > 0 (received ${kd}).`);
    }
    return kd;
  }
  if (logP !== undefined) {
    if (!Number.isFinite(logP)) {
      throw new Error(`logP must be a finite number (received ${logP}).`);
    }
    return Math.pow(10, logP);
  }
  throw new Error("Either kd (> 0) or logP must be provided.");
}

/**
 * Look up an organic extraction solvent by canonical name, abbreviation, formula, or CAS number.
 */
export function lookupExtractionSolvent(query: string): ExtractionSolventEntry | undefined {
  const token = normalizeLookupToken(query);
  if (!token) return undefined;
  return EXTRACTION_SOLVENT_CATALOG.find(
    (entry) =>
      entry.id === token ||
      normalizeLookupToken(entry.canonicalName) === token ||
      entry.casNumber === token ||
      entry.aliases.includes(token),
  );
}

/**
 * Compute pH-dependent liquid-liquid distribution ratio D(pH):
 * - Monoprotic acid:  D(pH) = K_D / (1 + 10^(pH - pKa))
 * - Monoprotic base:  D(pH) = K_D / (1 + 10^(pKa - pH))  (where pKa is conjugate-acid pKaH of BH+)
 * - Amphoteric:       D(pH) = K_D / (1 + 10^(pKaBase - pH) + 10^(pH - pKaAcid))
 * - Neutral:          D(pH) = K_D
 */
export function computePhDependentDistributionRatio(
  input: PhDistributionInput,
): PhDistributionResult {
  const kd = resolveIntrinsicKd(input.kd, input.logP);
  const logP = Math.log10(kd);
  const ionizationClass: SoluteIonizationClass = input.ionizationClass ?? "neutral";
  const pH = input.pH ?? 7.0;
  if (!Number.isFinite(pH) || pH < -2 || pH > 16) {
    throw new Error(`pH must be within [-2, 16] (received ${pH}).`);
  }
  const ionPairKd = input.ionPairKd ?? 0;
  if (!Number.isFinite(ionPairKd) || ionPairKd < 0) {
    throw new Error(`ionPairKd must be >= 0 (received ${ionPairKd}).`);
  }

  let neutralFractionAlpha = 1;
  if (ionizationClass === "acid") {
    if (input.pKa === undefined || !Number.isFinite(input.pKa)) {
      throw new Error("pKa is required for an 'acid' solute.");
    }
    const exponent = pH - input.pKa;
    neutralFractionAlpha = exponent > 100 ? 0 : 1 / (1 + Math.pow(10, exponent));
  } else if (ionizationClass === "base") {
    if (input.pKa === undefined || !Number.isFinite(input.pKa)) {
      throw new Error("Conjugate-acid pKa (pKaH) is required for a 'base' solute.");
    }
    const exponent = input.pKa - pH;
    neutralFractionAlpha = exponent > 100 ? 0 : 1 / (1 + Math.pow(10, exponent));
  } else if (ionizationClass === "amphoteric") {
    if (
      input.pKaAcid === undefined ||
      input.pKaBase === undefined ||
      !Number.isFinite(input.pKaAcid) ||
      !Number.isFinite(input.pKaBase)
    ) {
      throw new Error("Both pKaBase and pKaAcid are required for an 'amphoteric' solute.");
    }
    const expBase = input.pKaBase - pH;
    const expAcid = pH - input.pKaAcid;
    if (expBase > 100 || expAcid > 100) {
      neutralFractionAlpha = 0;
    } else {
      neutralFractionAlpha = 1 / (1 + Math.pow(10, expBase) + Math.pow(10, expAcid));
    }
  }

  const ionizedFraction = Math.max(0, 1 - neutralFractionAlpha);
  const distributionRatioD = kd * neutralFractionAlpha + ionPairKd * ionizedFraction;
  const logD = distributionRatioD > 0 ? Math.log10(distributionRatioD) : -300;
  const dominantPhaseAtEqualVolume =
    Math.abs(distributionRatioD - 1) < 1e-9
      ? "equal"
      : distributionRatioD > 1
        ? "organic"
        : "aqueous";

  return {
    kd,
    logP: roundTo(logP, 6),
    pH,
    ionizationClass,
    neutralFractionAlpha,
    ionizedFraction,
    distributionRatioD,
    logD: roundTo(logD, 6),
    dominantPhaseAtEqualVolume,
  };
}

/**
 * Calculate single-stage vs n-stage crosscurrent (and Kremser countercurrent) liquid-liquid extraction
 * recovery %, per-stage mass balance, equal-budget efficiency gain, and minimum stages for target recovery.
 */
export function calculateMultiStageExtraction(
  input: MultiStageExtractionInput,
): MultiStageExtractionResult {
  if (!Number.isFinite(input.aqueousVolumeMl) || input.aqueousVolumeMl <= 0) {
    throw new Error(`aqueousVolumeMl must be > 0 (received ${input.aqueousVolumeMl}).`);
  }

  let stageVolumes: number[];
  if (input.stageOrganicVolumesMl && input.stageOrganicVolumesMl.length > 0) {
    for (const v of input.stageOrganicVolumesMl) {
      if (!Number.isFinite(v) || v <= 0) {
        throw new Error(`All stageOrganicVolumesMl entries must be > 0 (received ${v}).`);
      }
    }
    stageVolumes = [...input.stageOrganicVolumesMl];
  } else {
    const stages = input.stages ?? 3;
    if (!Number.isInteger(stages) || stages < 1 || stages > 200) {
      throw new Error(`stages must be an integer between 1 and 200 (received ${stages}).`);
    }
    let perStageMl: number;
    if (input.organicVolumePerStageMl !== undefined) {
      if (!Number.isFinite(input.organicVolumePerStageMl) || input.organicVolumePerStageMl <= 0) {
        throw new Error(
          `organicVolumePerStageMl must be > 0 (received ${input.organicVolumePerStageMl}).`,
        );
      }
      perStageMl = input.organicVolumePerStageMl;
    } else if (input.totalOrganicVolumeMl !== undefined) {
      if (!Number.isFinite(input.totalOrganicVolumeMl) || input.totalOrganicVolumeMl <= 0) {
        throw new Error(
          `totalOrganicVolumeMl must be > 0 (received ${input.totalOrganicVolumeMl}).`,
        );
      }
      perStageMl = input.totalOrganicVolumeMl / stages;
    } else {
      throw new Error(
        "Provide organicVolumePerStageMl, totalOrganicVolumeMl, or stageOrganicVolumesMl.",
      );
    }
    stageVolumes = Array.from({ length: stages }, () => perStageMl);
  }

  const stages = stageVolumes.length;
  const totalOrganicVolumeMl = stageVolumes.reduce((acc, v) => acc + v, 0);
  const organicVolumePerStageMl = totalOrganicVolumeMl / stages;

  let effectiveD: number;
  let logD: number;
  let neutralFractionAlpha = 1;

  if (input.distributionRatioD !== undefined) {
    if (!Number.isFinite(input.distributionRatioD) || input.distributionRatioD < 0) {
      throw new Error(
        `distributionRatioD must be >= 0 (received ${input.distributionRatioD}).`,
      );
    }
    effectiveD = input.distributionRatioD;
    logD = effectiveD > 0 ? roundTo(Math.log10(effectiveD), 6) : -300;
  } else {
    const phDist = computePhDependentDistributionRatio({
      kd: input.kd,
      logP: input.logP,
      ionizationClass: input.ionizationClass,
      pH: input.pH,
      pKa: input.pKa,
      pKaAcid: input.pKaAcid,
      pKaBase: input.pKaBase,
      ionPairKd: input.ionPairKd,
    });
    effectiveD = phDist.distributionRatioD;
    logD = phDist.logD;
    neutralFractionAlpha = phDist.neutralFractionAlpha;
  }

  const targetRecoveryPct = input.targetRecoveryPct ?? 99;
  if (!Number.isFinite(targetRecoveryPct) || targetRecoveryPct <= 0 || targetRecoveryPct >= 100) {
    throw new Error(
      `targetRecoveryPct must be strictly between 0 and 100 (received ${targetRecoveryPct}).`,
    );
  }

  if (
    input.initialSoluteMassMg !== undefined &&
    (!Number.isFinite(input.initialSoluteMassMg) || input.initialSoluteMassMg < 0)
  ) {
    throw new Error(
      `initialSoluteMassMg must be >= 0 (received ${input.initialSoluteMassMg}).`,
    );
  }

  const stageBreakdown: ExtractionStageStep[] = [];
  let residualAqFraction = 1;

  for (let i = 0; i < stages; i += 1) {
    const vOrg = stageVolumes[i];
    const eStage = (effectiveD * vOrg) / input.aqueousVolumeMl;
    const stageRetainedRatio = 1 / (1 + eStage);
    const nextResidualFraction = residualAqFraction * stageRetainedRatio;
    const stageExtractedFraction = residualAqFraction - nextResidualFraction;
    const cumulativeRecoveryFraction = 1 - nextResidualFraction;

    stageBreakdown.push({
      stage: i + 1,
      organicVolumeMl: roundTo(vOrg, 4),
      extractionFactorE: roundTo(eStage, 6),
      stageExtractedFractionOfInitial: stageExtractedFraction,
      stageExtractedPct: roundTo(stageExtractedFraction * 100, 4),
      cumulativeRecoveryFraction,
      cumulativeRecoveryPct: roundTo(cumulativeRecoveryFraction * 100, 4),
      residualAqueousFraction: nextResidualFraction,
      residualAqueousPct: roundTo(nextResidualFraction * 100, 4),
      ...(input.initialSoluteMassMg !== undefined
        ? {
            stageExtractedMassMg: roundTo(input.initialSoluteMassMg * stageExtractedFraction, 4),
            cumulativeExtractedMassMg: roundTo(
              input.initialSoluteMassMg * cumulativeRecoveryFraction,
              4,
            ),
            residualAqueousMassMg: roundTo(input.initialSoluteMassMg * nextResidualFraction, 4),
          }
        : {}),
    });

    residualAqFraction = nextResidualFraction;
  }

  const multiStageRecoveryFraction = 1 - residualAqFraction;
  const multiStageRecoveryPct = roundTo(multiStageRecoveryFraction * 100, 4);
  const residualAqueousPct = roundTo(residualAqFraction * 100, 4);

  const firstAliquotE = (effectiveD * stageVolumes[0]) / input.aqueousVolumeMl;
  const singleStageOneAliquotRecoveryPct = roundTo((firstAliquotE / (1 + firstAliquotE)) * 100, 4);

  const fullBudgetE = (effectiveD * totalOrganicVolumeMl) / input.aqueousVolumeMl;
  const singleStageFullBudgetRecoveryPct = roundTo((fullBudgetE / (1 + fullBudgetE)) * 100, 4);
  const multiStageGainOverSingleBudgetPct = roundTo(
    (multiStageRecoveryFraction - fullBudgetE / (1 + fullBudgetE)) * 100,
    4,
  );

  const avgExtractionFactorE = (effectiveD * organicVolumePerStageMl) / input.aqueousVolumeMl;

  // Kremser equation for n-stage countercurrent cascade using per-stage flow ratio E_avg
  let countercurrentResidual: number;
  if (avgExtractionFactorE === 0) {
    countercurrentResidual = 1;
  } else if (Math.abs(avgExtractionFactorE - 1) < 1e-9) {
    countercurrentResidual = 1 / (stages + 1);
  } else if (avgExtractionFactorE > 1e6) {
    countercurrentResidual = 0;
  } else {
    const ePow = Math.pow(avgExtractionFactorE, stages + 1);
    countercurrentResidual = Number.isFinite(ePow)
      ? (avgExtractionFactorE - 1) / (ePow - 1)
      : 0;
  }
  const countercurrentRecoveryPct = roundTo((1 - countercurrentResidual) * 100, 4);

  let minimumStagesForTargetRecovery: number | null = null;
  if (avgExtractionFactorE > 0) {
    const targetResidual = 1 - targetRecoveryPct / 100;
    const exactStages = -Math.log(targetResidual) / Math.log(1 + avgExtractionFactorE);
    minimumStagesForTargetRecovery = Math.max(1, Math.ceil(exactStages - 1e-12));
  }

  return {
    effectiveDistributionRatioD: effectiveD,
    logD,
    neutralFractionAlpha,
    aqueousVolumeMl: input.aqueousVolumeMl,
    stages,
    organicVolumePerStageMl: roundTo(organicVolumePerStageMl, 4),
    totalOrganicVolumeMl: roundTo(totalOrganicVolumeMl, 4),
    extractionFactorPerStage: roundTo(avgExtractionFactorE, 6),
    singleStageOneAliquotRecoveryPct,
    singleStageFullBudgetRecoveryPct,
    multiStageRecoveryFraction,
    multiStageRecoveryPct,
    residualAqueousFraction: residualAqFraction,
    residualAqueousPct,
    multiStageGainOverSingleBudgetPct,
    countercurrentRecoveryPct,
    minimumStagesForTargetRecovery,
    targetRecoveryPct,
    ...(input.initialSoluteMassMg !== undefined
      ? {
          extractedMassMg: roundTo(input.initialSoluteMassMg * multiStageRecoveryFraction, 4),
          residualAqueousMassMg: roundTo(input.initialSoluteMassMg * residualAqFraction, 4),
        }
      : {}),
    stageBreakdown,
  };
}

function classifyAqueousReagentByPh(pH: number): string {
  if (pH <= 1.5) return "1 M HCl (pH ~1.0)";
  if (pH <= 3.2) return "10% aq. Citric acid or 1 M NaHSO4 (pH ~2.0–3.0)";
  if (pH <= 5.6) return "Acetate buffer (pH ~4.5–5.5)";
  if (pH <= 7.4) return "Neutral phosphate buffer / Water (pH ~7.0)";
  if (pH <= 9.2) return "Sat. aq. NaHCO3 (pH ~8.3)";
  if (pH <= 11.8) return "Sat. aq. Na2CO3 (pH ~11.4)";
  return "1 M NaOH (pH ~13.0)";
}

/**
 * Find the optimal aqueous pH to selectively partition two solutes into opposite phases
 * (one into organic extract, one retained in aqueous wash), plus optional pH-swing back-extraction.
 */
export function optimizePhSwingSeparation(
  input: PhSwingSeparationInput,
): PhSwingSeparationResult {
  const aqueousVolumeMl = input.aqueousVolumeMl ?? 100;
  const organicVolumePerStageMl = input.organicVolumePerStageMl ?? 50;
  const stages = input.stages ?? 3;
  const phMin = input.phMin ?? 0.5;
  const phMax = input.phMax ?? 13.5;
  const phStep = input.phStep ?? 0.05;

  if (phMin >= phMax || phStep <= 0) {
    throw new Error("Invalid pH scan bounds: require phMin < phMax and phStep > 0.");
  }

  interface GridPoint {
    readonly pH: number;
    readonly dA: number;
    readonly dB: number;
    readonly alphaNeutralA: number;
    readonly alphaNeutralB: number;
    readonly recA: number;
    readonly recB: number;
    readonly diff: number;
    readonly robustScore: number;
    readonly alpha: number;
  }

  const points: GridPoint[] = [];
  const totalSteps = Math.round((phMax - phMin) / phStep);

  for (let i = 0; i <= totalSteps; i += 1) {
    const pH = roundTo(Math.min(phMax, phMin + i * phStep), 4);
    const distA = computePhDependentDistributionRatio({
      kd: input.soluteA.kd,
      logP: input.soluteA.logP,
      ionizationClass: input.soluteA.ionizationClass,
      pH,
      pKa: input.soluteA.pKa,
      pKaAcid: input.soluteA.pKaAcid,
      pKaBase: input.soluteA.pKaBase,
    });
    const distB = computePhDependentDistributionRatio({
      kd: input.soluteB.kd,
      logP: input.soluteB.logP,
      ionizationClass: input.soluteB.ionizationClass,
      pH,
      pKa: input.soluteB.pKa,
      pKaAcid: input.soluteB.pKaAcid,
      pKaBase: input.soluteB.pKaBase,
    });

    const eA = (distA.distributionRatioD * organicVolumePerStageMl) / aqueousVolumeMl;
    const eB = (distB.distributionRatioD * organicVolumePerStageMl) / aqueousVolumeMl;
    const recA = 1 - Math.pow(1 / (1 + eA), stages);
    const recB = 1 - Math.pow(1 / (1 + eB), stages);
    const diff = Math.abs(recA - recB);
    // Keep the organic-targeted solute >= 90% unionized when feasible for buffer-drift robustness
    const orgNeutralAlpha =
      recA >= recB ? distA.neutralFractionAlpha : distB.neutralFractionAlpha;
    const ionizationDriftPenalty =
      orgNeutralAlpha < 0.9 ? 0.05 * (0.9 - orgNeutralAlpha) : 0;
    const robustScore = diff - ionizationDriftPenalty;
    const highD = Math.max(distA.distributionRatioD, distB.distributionRatioD);
    const lowD = Math.max(Math.min(distA.distributionRatioD, distB.distributionRatioD), 1e-12);
    const alpha = highD / lowD;

    points.push({
      pH,
      dA: distA.distributionRatioD,
      dB: distB.distributionRatioD,
      alphaNeutralA: distA.neutralFractionAlpha,
      alphaNeutralB: distB.neutralFractionAlpha,
      recA,
      recB,
      diff,
      robustScore,
      alpha,
    });
  }

  const maxRobustScore = points.reduce(
    (m, pt) => (pt.robustScore > m ? pt.robustScore : m),
    -1,
  );
  // Within 0.10 percentage points (0.0010) of peak robust separation, prefer milder pH closest to 7.0
  const nearOptimal = points.filter((pt) => pt.robustScore >= maxRobustScore - 0.001);
  nearOptimal.sort((u, v) => {
    const mildDiff = Math.abs(u.pH - 7.0) - Math.abs(v.pH - 7.0);
    if (Math.abs(mildDiff) > 0.15) return mildDiff;
    return v.robustScore - u.robustScore;
  });
  const best = nearOptimal[0];

  const aIsOrganic = best.recA >= best.recB;
  const organicSoluteSpec = aIsOrganic ? input.soluteA : input.soluteB;
  const aqueousSoluteSpec = aIsOrganic ? input.soluteB : input.soluteA;
  const orgRec = aIsOrganic ? best.recA : best.recB;
  const aqCoExtract = aIsOrganic ? best.recB : best.recA;
  const aqRetained = 1 - aqCoExtract;
  const equimolarOrganicPurityPct =
    orgRec + aqCoExtract > 0 ? roundTo((orgRec / (orgRec + aqCoExtract)) * 100, 4) : 50;

  // Evaluate pH-swing back-extraction of the aqueous-retained ionizable solute into fresh organic solvent
  let backExtractionPh: number | undefined;
  let backExtractionReagent: string | undefined;
  let backExtractionRecoveryPct: number | undefined;

  if (aqueousSoluteSpec.ionizationClass === "acid" && aqueousSoluteSpec.pKa !== undefined) {
    backExtractionPh = roundTo(Math.max(1.0, Math.min(2.0, aqueousSoluteSpec.pKa - 3.0)), 2);
  } else if (aqueousSoluteSpec.ionizationClass === "base" && aqueousSoluteSpec.pKa !== undefined) {
    backExtractionPh = roundTo(Math.min(13.0, Math.max(12.0, aqueousSoluteSpec.pKa + 3.0)), 2);
  } else if (
    aqueousSoluteSpec.ionizationClass === "amphoteric" &&
    aqueousSoluteSpec.pKaAcid !== undefined &&
    aqueousSoluteSpec.pKaBase !== undefined
  ) {
    backExtractionPh = roundTo(
      0.5 * (aqueousSoluteSpec.pKaAcid + aqueousSoluteSpec.pKaBase),
      2,
    );
  }

  if (backExtractionPh !== undefined) {
    const backExt = calculateMultiStageExtraction({
      aqueousVolumeMl,
      organicVolumePerStageMl,
      stages,
      kd: aqueousSoluteSpec.kd,
      logP: aqueousSoluteSpec.logP,
      ionizationClass: aqueousSoluteSpec.ionizationClass,
      pH: backExtractionPh,
      pKa: aqueousSoluteSpec.pKa,
      pKaAcid: aqueousSoluteSpec.pKaAcid,
      pKaBase: aqueousSoluteSpec.pKaBase,
    });
    backExtractionReagent = classifyAqueousReagentByPh(backExtractionPh);
    backExtractionRecoveryPct = backExt.multiStageRecoveryPct;
  }

  return {
    optimalPh: best.pH,
    recommendedAqueousReagent: classifyAqueousReagentByPh(best.pH),
    organicPhaseSolute: organicSoluteSpec.name,
    aqueousPhaseSolute: aqueousSoluteSpec.name,
    organicSoluteRecoveryPct: roundTo(orgRec * 100, 4),
    aqueousSoluteRetentionPct: roundTo(aqRetained * 100, 4),
    organicCrossContaminationPct: roundTo(aqCoExtract * 100, 4),
    equimolarOrganicPurityPct,
    separationFactorAlpha: roundTo(best.alpha, 3),
    separationEfficiencyScorePct: roundTo(best.diff * 100, 4),
    distributionRatioA: best.dA,
    distributionRatioB: best.dB,
    ...(backExtractionPh !== undefined
      ? {
          backExtractionPh,
          backExtractionReagent,
          backExtractionRecoveryPct,
        }
      : {}),
  };
}

/**
 * Audit emulsion formation, phase-inversion, and hydrolysis risks during separatory-funnel extraction.
 */
export function evaluateEmulsionRisk(input: EmulsionAuditInput): EmulsionRiskAssessment {
  const matchedEntry = lookupExtractionSolvent(input.organicSolvent);
  const washDefaults = AQUEOUS_WASH_DEFAULTS[input.aqueousWashType ?? "water"];
  const aqueousDensity = input.aqueousDensityGPerMl ?? washDefaults.densityGPerMl;
  const aqueousPh = input.aqueousPh ?? washDefaults.defaultPh;
  const organicDensity =
    input.organicDensityOverrideGPerMl ?? matchedEntry?.densityGPerMl ?? 0.9;
  const interfacialTension = matchedEntry?.interfacialTensionMnPerM ?? 12.0;
  const isWaterMiscibleFailure = matchedEntry?.isWaterMiscible ?? false;
  const cosolventPct = input.miscibleCosolventFractionPct ?? 0;

  const warnings: string[] = [];
  const mitigations: string[] = [];
  let riskScore = 0;

  if (isWaterMiscibleFailure) {
    riskScore += 90;
    warnings.push(
      `${matchedEntry?.canonicalName ?? input.organicSolvent} is miscible with water and will not form two phases without salting-out or solvent swap.`,
    );
    mitigations.push(
      "Concentrate crude reaction mixture on a rotary evaporator and redissolve in a water-immiscible solvent (EtOAc, DCM, MTBE, or 2-MeTHF).",
    );
  }

  const densityDiff = Math.abs(organicDensity - aqueousDensity);
  let organicLayerPosition: "top" | "bottom" | "ambiguous_inversion_risk";
  if (isWaterMiscibleFailure || densityDiff < 0.05) {
    organicLayerPosition = "ambiguous_inversion_risk";
  } else if (organicDensity < aqueousDensity) {
    organicLayerPosition = "top";
  } else {
    organicLayerPosition = "bottom";
  }

  if (!isWaterMiscibleFailure) {
    if (densityDiff < 0.05) {
      riskScore += 45;
      warnings.push(
        `Severe density match (|Δρ| = ${roundTo(densityDiff, 3)} g/mL): Stokes settling velocity approaches zero and phase inversion is likely.`,
      );
      mitigations.push(
        "Adjust phase density difference by adding saturated NaCl brine to the aqueous phase or diluting organic layer with Et2O/hexanes (or pure DCM).",
      );
    } else if (densityDiff < 0.11) {
      riskScore += 22;
      warnings.push(
        `Narrow phase density difference (|Δρ| = ${roundTo(densityDiff, 3)} g/mL) slows droplet coalescence; verify top/bottom layer identity by water-drop test.`,
      );
      mitigations.push(
        "Confirm which layer is aqueous using a single drop of water before discarding either phase.",
      );
    }

    if (interfacialTension < 4.0) {
      riskScore += 35;
      warnings.push(
        `Very low organic-water interfacial tension (${interfacialTension} mN/m) causes fine micro-droplet dispersion and persistent emulsions.`,
      );
      mitigations.push(
        "Invert the separatory funnel gently 15–20 times instead of vigorous shaking.",
      );
    } else if (interfacialTension < 8.0) {
      riskScore += 15;
      warnings.push(
        `Moderate-low interfacial tension (${interfacialTension} mN/m) increases emulsion tendency under vigorous agitation.`,
      );
    }
  }

  if (cosolventPct >= 15) {
    riskScore += 35;
    warnings.push(
      `High water-miscible co-solvent carryover (${cosolventPct}% v/v) depresses interfacial tension and collapses phase partitioning.`,
    );
    mitigations.push(
      "Evaporate volatile water-miscible co-solvents (MeOH/EtOH/THF/acetone) prior to extraction, or dilute with >= 5x water/brine for DMF/DMSO.",
    );
  } else if (cosolventPct >= 5) {
    riskScore += 18;
    warnings.push(
      `Residual water-miscible co-solvent (${cosolventPct}% v/v) can stabilize interfacial rag layers.`,
    );
    mitigations.push("Add saturated NaCl brine to salt out residual co-solvent and sharpen phase boundary.");
  }

  if (aqueousPh >= 10.0 && (matchedEntry?.id === "dcm" || matchedEntry?.id === "chcl3")) {
    riskScore += 22;
    warnings.push(
      `Chlorinated solvent (${matchedEntry.canonicalName}) washed with alkaline aqueous phase (pH ${aqueousPh}) frequently forms stubborn interfacial emulsions.`,
    );
    mitigations.push(
      "Add 10–20% v/v saturated brine and swirl gently along the separatory funnel glass wall to break chlorinated-alkaline emulsions.",
    );
  }

  if (aqueousPh >= 12.2 && matchedEntry?.baseHydrolysisSensitive) {
    riskScore += 20;
    warnings.push(
      `Strong alkali (pH ${aqueousPh}) partially saponifies/reacts with ${matchedEntry.canonicalName} (e.g., EtOAc -> EtOH + OAc-), generating emulsifying co-solvents.`,
    );
    mitigations.push(
      "Keep alkaline contact brief with ice-cold aqueous base or switch extraction solvent to MTBE, 2-MeTHF, or DCM.",
    );
  }

  if (input.hasAmphiphilicOrSurfactantSolute) {
    riskScore += 30;
    warnings.push(
      "Amphiphilic/surfactant solute (or carboxylate/ammonium soap at alkaline/acidic pH) stabilizes oil-water interfaces.",
    );
    mitigations.push(
      "Increase aqueous ionic strength with saturated NaCl brine and allow quiet standing or mild centrifugation.",
    );
  }

  if (input.hasMetalSaltsOrParticulates) {
    riskScore += 32;
    warnings.push(
      "Insoluble metal hydroxides or fine particulates form armored Pickering emulsions / rag layers at the liquid-liquid interface.",
    );
    mitigations.push(
      "Filter the biphasic mixture through a Celite pad or complex Al3+/Cu2+/Fe3+ salts with Rochelle salt (sat. aq. potassium sodium tartrate) or EDTA.",
    );
  }

  if (input.vigorousShaking) {
    riskScore += 12;
  }

  const clampedScore = Math.min(100, riskScore);
  let riskLevel: EmulsionRiskLevel;
  if (isWaterMiscibleFailure || clampedScore >= 70) {
    riskLevel = "critical";
  } else if (clampedScore >= 45) {
    riskLevel = "high";
  } else if (clampedScore >= 20) {
    riskLevel = "moderate";
  } else {
    riskLevel = "low";
  }

  if (mitigations.length === 0) {
    mitigations.push("Standard separatory-funnel extraction with periodic venting is safe.");
  }

  return {
    solventMatched: matchedEntry !== undefined,
    canonicalOrganicSolvent: matchedEntry?.canonicalName ?? input.organicSolvent,
    isWaterMiscibleFailure,
    organicDensityGPerMl: organicDensity,
    aqueousDensityGPerMl: aqueousDensity,
    densityDifferenceGPerMl: roundTo(densityDiff, 4),
    organicLayerPosition,
    interfacialTensionMnPerM: interfacialTension,
    riskLevel,
    riskScore100: clampedScore,
    warnings,
    mitigationActions: mitigations,
  };
}

/**
 * Recommend the optimal workup or solvent-purification desiccant among
 * MgSO4, Na2SO4, K2CO3, CaH2, 3A MS, and 4A MS based on solvent water load,
 * molecular diameter, functional-group reactivity, temperature, and drying goal.
 */
export function recommendWorkupDesiccant(
  input: DesiccantAdvisorInput,
): DesiccantAdvisorResult {
  const organicVolumeMl = input.organicVolumeMl ?? 100;
  if (!Number.isFinite(organicVolumeMl) || organicVolumeMl <= 0) {
    throw new Error(`organicVolumeMl must be > 0 (received ${organicVolumeMl}).`);
  }

  const dryingGoal: DryingGoal = input.dryingGoal ?? "routine_workup";
  const ambientTempC = input.ambientTempC ?? 22;
  const solventEntry = lookupExtractionSolvent(input.organicSolvent);
  const canonicalSolvent = solventEntry?.canonicalName ?? input.organicSolvent;
  const solventDensity = solventEntry?.densityGPerMl ?? 0.9;
  const solventId = solventEntry?.id ?? normalizeLookupToken(input.organicSolvent);
  const criticalDiameter = solventEntry?.criticalDiameterAngstrom ?? 5.0;

  // Water wt% in wet organic extract (cap water-miscible solvents to realistic trace 1.5 wt% for polishing/distillation)
  const rawWaterWtPct =
    solventEntry && !solventEntry.isWaterMiscible
      ? solventEntry.waterInOrganicWtPct
      : dryingGoal === "routine_workup"
        ? 2.0
        : 0.25;

  const autoBrineNeeded =
    dryingGoal === "routine_workup" &&
    !(solventEntry?.isWaterMiscible ?? false) &&
    rawWaterWtPct >= 1.0;
  const recommendedBrinePreWash = input.includeBrinePreWash ?? autoBrineNeeded;
  const brinePreWashReason = recommendedBrinePreWash
    ? `${canonicalSolvent} dissolves ~${rawWaterWtPct} wt% H2O; a saturated NaCl brine pre-wash removes ~65–75% of dissolved and entrained water before solid desiccant addition.`
    : undefined;

  const effectiveWaterWtPct =
    dryingGoal === "routine_workup"
      ? recommendedBrinePreWash
        ? rawWaterWtPct * 0.35
        : rawWaterWtPct
      : Math.min(rawWaterWtPct, 0.15);

  const organicMassG = organicVolumeMl * solventDensity;
  const estimatedDissolvedWaterG = roundTo((organicMassG * effectiveWaterWtPct) / 100, 4);

  const groups = new Set<FunctionalGroupSensitivity>(input.functionalGroups ?? []);
  if (input.soluteIonizationClass === "acid") {
    groups.add("carboxylic_acid");
  } else if (input.soluteIonizationClass === "base" && !groups.has("chelating_polyamine")) {
    groups.add("amine");
  }

  const isAcidSensitive =
    groups.has("epoxide") ||
    groups.has("acetal_ketal") ||
    groups.has("enol_ether") ||
    groups.has("silyl_enol_ether");
  const isAcidicSolute = groups.has("carboxylic_acid") || groups.has("phenol");
  const isBasicAmineSolute =
    groups.has("amine") ||
    groups.has("pyridine_heterocycle") ||
    groups.has("chelating_polyamine");
  const isBaseSensitive =
    groups.has("base_sensitive_ester") ||
    groups.has("epoxide") ||
    groups.has("silyl_enol_ether") ||
    groups.has("aldehyde");
  const isProticOrSmallPolarSolvent =
    solventId === "meoh" ||
    solventId === "etoh" ||
    solventId === "mecn" ||
    solventId === "acetone" ||
    solventId === "n-buoh" ||
    criticalDiameter <= 4.35 ||
    groups.has("alcohol");

  const safetyFactor = dryingGoal === "routine_workup" ? 2.5 : 4.0;
  const minBenchMassG = roundTo(Math.max(1.0, (organicVolumeMl / 100) * 2.0), 2);

  const evaluations: DesiccantCandidateEvaluation[] = DESICCANT_CATALOG.map((entry) => {
    const advantages: string[] = [];
    const incompatibilities: string[] = [];
    let compatible = true;
    let score = 50;

    const stoichMass = (estimatedDissolvedWaterG * safetyFactor) / entry.practicalCapacityGPerG;
    const recommendedMassG = roundTo(Math.max(minBenchMassG, stoichMass), 2);

    if (entry.id === "MgSO4") {
      advantages.push("Fastest bulk salt desiccant (~10 min) with high capacity and fine powder dispersion.");
      if (isAcidSensitive) {
        compatible = false;
        incompatibilities.push(
          "Mild Lewis acidity of Mg2+ catalyzes ring-opening/hydrolysis of epoxides, acetals/ketals, enol ethers, and silyl enol ethers.",
        );
      }
      if (groups.has("chelating_polyamine")) {
        compatible = false;
        incompatibilities.push(
          "Mg2+ chelates strongly to polyamines/diamines, trapping product on the filter cake.",
        );
      }
      if (compatible) {
        if (dryingGoal === "routine_workup") {
          score = isBasicAmineSolute ? 74 : 95;
        } else {
          score = 52;
          incompatibilities.push(
            "Residual equilibrium water (~120 ppm) is too high for ultra-dry (< 15 ppm) Schlenk/polishing requirements; use only as a pre-drying step.",
          );
        }
      }
    } else if (entry.id === "Na2SO4") {
      advantages.push("Completely neutral and non-chelating; granular crystals filter cleanly without Celite.");
      if (ambientTempC >= entry.maxOperatingTempC) {
        compatible = false;
        incompatibilities.push(
          `Ambient temperature (${ambientTempC} °C) exceeds Glauber's salt transition (32.4 °C), releasing bound water back into solution.`,
        );
      }
      if (compatible) {
        if (dryingGoal === "routine_workup") {
          score = isAcidSensitive || groups.has("chelating_polyamine") ? 94 : 83;
          if (isAcidSensitive) {
            advantages.push("Safe neutral choice for acid-labile epoxides, acetals, and enol ethers.");
          }
        } else {
          score = 45;
          incompatibilities.push(
            "Higher residual water (~650 ppm) requires subsequent molecular sieve polishing for ultra-dry applications.",
          );
        }
      }
    } else if (entry.id === "K2CO3") {
      advantages.push("Basic desiccant that simultaneously scavenges trace mineral acid and stabilizes free amines.");
      if (isAcidicSolute) {
        compatible = false;
        incompatibilities.push(
          "Deprotonates carboxylic acids and phenols into insoluble potassium salts, causing severe yield loss.",
        );
      }
      if (isBaseSensitive) {
        compatible = false;
        incompatibilities.push(
          "Basicity promotes hydrolysis/elimination/condensation of base-sensitive esters, epoxides, silyl enol ethers, or aldehydes.",
        );
      }
      if (compatible) {
        if (dryingGoal === "routine_workup") {
          if (isBasicAmineSolute) {
            score = 96;
            advantages.push("Optimal textbook desiccant for amine and pyridine organic extracts.");
          } else if (groups.has("acetal_ketal") || groups.has("enol_ether")) {
            score = 88;
            advantages.push("Protects acid-labile acetals/enol ethers against trace acid cleavage.");
          } else {
            score = 68;
          }
        } else {
          score = 42;
        }
      }
    } else if (entry.id === "CaH2") {
      advantages.push("Irreversible hydride reaction achieves < 5–10 ppm H2O during inert-gas distillation.");
      if (dryingGoal === "routine_workup") {
        compatible = false;
        incompatibilities.push(
          "Never add CaH2 directly to wet separatory-funnel extracts: reacts exothermically with bulk water releasing flammable H2 gas.",
        );
      }
      if (
        solventId === "chcl3" ||
        solventId === "meoh" ||
        solventId === "etoh" ||
        solventId === "n-buoh" ||
        solventId === "etoac" ||
        solventId === "acetone" ||
        solventId === "mecn" ||
        solventId === "dmf" ||
        solventId === "dmso" ||
        (solventEntry !== undefined && !solventEntry.cah2DistillationSafe)
      ) {
        compatible = false;
        incompatibilities.push(
          `Incompatible with ${canonicalSolvent}: risks violent H2 evolution (alcohols), Claisen/aldol condensation (EtOAc/acetone), dimsyl runaway (DMSO), or halocarbon explosion (CHCl3).`,
        );
      }
      if (
        isAcidicSolute ||
        groups.has("alcohol") ||
        groups.has("aldehyde") ||
        groups.has("ketone") ||
        groups.has("base_sensitive_ester") ||
        groups.has("epoxide")
      ) {
        compatible = false;
        incompatibilities.push(
          "Strong basic hydride deprotonates protic groups and induces aldol/Claisen side reactions with carbonyls/esters.",
        );
      }
      if (compatible) {
        score = dryingGoal === "anhydrous_distillation" ? 95 : 72;
      }
    } else if (entry.id === "3A MS") {
      advantages.push(
        "Size-selective 3.0 Å pores trap H2O (2.65 Å) while excluding MeOH (3.6 Å), EtOH (4.5 Å), and MeCN (3.4 Å) without co-adsorption exotherms.",
      );
      if (dryingGoal === "routine_workup") {
        score = 64;
        advantages.push("Best applied after bulk salt pre-drying to avoid saturating sieve capacity.");
      } else if (dryingGoal === "ultra_dry_polishing") {
        score = isProticOrSmallPolarSolvent || groups.has("aldehyde") ? 97 : 91;
      } else {
        score = isProticOrSmallPolarSolvent ? 93 : 88;
      }
    } else if (entry.id === "4A MS") {
      advantages.push("High micropore capacity (0.22 g/g) achieving < 10 ppm H2O in aprotic ethers, hydrocarbons, and DCM.");
      if (isProticOrSmallPolarSolvent) {
        compatible = false;
        incompatibilities.push(
          "4.0 Å pores co-adsorb small polar molecules (MeOH, EtOH, MeCN, acetone), generating heat and losing water selectivity; use 3A MS instead.",
        );
      }
      if (groups.has("aldehyde") || isAcidicSolute) {
        compatible = false;
        incompatibilities.push(
          "Slightly alkaline 4.0 Å Na-zeolite cavities promote aldehyde condensation or trap small acidic molecules; prefer 3A MS or MgSO4.",
        );
      }
      if (compatible) {
        if (dryingGoal === "routine_workup") {
          score = 62;
        } else if (dryingGoal === "ultra_dry_polishing") {
          score = 95;
        } else {
          score = 89;
        }
      }
    }

    if (!compatible) {
      score = Math.min(score, 15);
    }

    return {
      id: entry.id,
      chemicalName: entry.chemicalName,
      compatible,
      suitabilityScore: score,
      recommendedMassG,
      contactTimeMin: entry.typicalContactTimeMin,
      expectedResidualWaterPpm: entry.typicalResidualWaterPpm,
      advantages,
      incompatibilities,
    };
  });

  evaluations.sort((a, b) => {
    if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
    return b.suitabilityScore - a.suitabilityScore;
  });

  const winner = evaluations[0];
  const brineClause = recommendedBrinePreWash
    ? "Pre-wash organic phase once with saturated NaCl brine, then dry "
    : "Dry ";
  const protocolSummary = `${brineClause}${organicVolumeMl} mL ${canonicalSolvent} over ${winner.recommendedMassG} g ${winner.id} for ~${winner.contactTimeMin} min (expected residual H2O ~${winner.expectedResidualWaterPpm} ppm), then filter/decant.`;

  return {
    optimalDesiccant: winner.id,
    canonicalOrganicSolvent: canonicalSolvent,
    dryingGoal,
    recommendedBrinePreWash,
    ...(brinePreWashReason ? { brinePreWashReason } : {}),
    estimatedDissolvedWaterG,
    recommendedDesiccantMassG: winner.recommendedMassG,
    recommendedContactTimeMin: winner.contactTimeMin,
    expectedResidualWaterPpm: winner.expectedResidualWaterPpm,
    rankedCandidates: evaluations,
    protocolSummary,
  };
}

/**
 * End-to-end liquid-liquid extraction workup planner combining multi-stage extraction mass balance,
 * emulsion risk diagnostics, and workup desiccant selection.
 */
export function planLiquidExtractionWorkup(
  input: CompleteExtractionWorkupInput,
): CompleteExtractionWorkupPlan {
  const extraction = calculateMultiStageExtraction(input);
  const emulsionAudit = evaluateEmulsionRisk({
    organicSolvent: input.organicSolvent,
    aqueousWashType: input.aqueousWashType,
    aqueousPh: input.pH,
    miscibleCosolventFractionPct: input.miscibleCosolventFractionPct,
    hasAmphiphilicOrSurfactantSolute: input.hasAmphiphilicOrSurfactantSolute,
    hasMetalSaltsOrParticulates: input.hasMetalSaltsOrParticulates,
  });
  const desiccantPlan = recommendWorkupDesiccant({
    organicSolvent: input.organicSolvent,
    organicVolumeMl: extraction.totalOrganicVolumeMl,
    functionalGroups: input.functionalGroups,
    soluteIonizationClass: input.ionizationClass,
    dryingGoal: input.dryingGoal,
    ambientTempC: input.ambientTempC,
  });

  return {
    extraction,
    emulsionAudit,
    desiccantPlan,
  };
}
