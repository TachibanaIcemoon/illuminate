/**
 * Bordwell / Evans / Kütt-Leito Organic pKa (H2O / DMSO / MeCN) & Deprotonation Base Selector.
 *
 * Implements:
 * 1. Curated 42-functional-group organic acidity database spanning strong oxyacids, carboxylic acids,
 *    phenols, thiols, 1,3-dicarbonyl / active-methylene carbon acids, imides, sulfonamides, carbamates,
 *    amides, NH-heterocycles, ammonium/pyridinium/imidazolium salts, alcohols, Wittig phosphonium salts,
 *    carbonyl/ester/nitrile/sulfone alpha-C-H acids, terminal alkynes, and benzylic/allylic hydrocarbons
 *    across water (H2O), dimethyl sulfoxide (DMSO, Bordwell scale), and acetonitrile (MeCN, Kütt/Leito scale).
 * 2. Curated 22-base conjugate-acid pKa(BH+) catalog covering heteroaromatic amines, tertiary amines,
 *    amidines/guanidines, Schwesinger phosphazene, inorganic carbonates/phosphates, hydroxides/alkoxides,
 *    sodium hydride, bulky lithium amides (LiHMDS, LDA), and organolithium (n-BuLi).
 * 3. Thermodynamic proton-transfer equilibrium solver computing:
 *      - Henderson-Hasselbalch / buffered equilibrium deprotonation fraction:
 *          f_eq = 1 / (1 + 10^(pKa_substrate - pKa_BH+))
 *        classifying >99% quantitative (pKa_BH+ - pKa_sub >= 2.0) vs substantial reversible,
 *        catalytic reversible, and negligible regimes;
 *      - Exact closed-system stoichiometric mass-action conversion for arbitrary base equivalents E;
 *      - Standard proton-transfer free energy DeltaG° = R * T * ln(10) * (pKa_substrate - pKa_BH+);
 *      - Solvent autoprotolysis / lyate leveling-effect auditing.
 * 4. Organic synthesis nucleophilicity, process-safety (e.g., NaH + DMSO runaway decomposition),
 *    chemoselectivity (ester saponification / transesterification, N-alkylation quaternization,
 *    organolithium 1,2-addition, incomplete carbonyl enolization self-aldol), and ranked base selection.
 *
 * Standalone pure TypeScript module — zero external runtime dependencies.
 */

export type PkaSolvent = "H2O" | "DMSO" | "MeCN";

export type AcidicProtonType = "O-H" | "N-H" | "S-H" | "C-H";

export type FunctionalGroupCategory =
  | "strong_acid"
  | "carboxylic_acid"
  | "phenol_alcohol_oxime"
  | "thiol"
  | "active_methylene"
  | "imide_amide_sulfonamide"
  | "heterocyclic_nh"
  | "cationic_ammonium"
  | "carbonyl_nitrile_sulfone_ch"
  | "alkyne_benzylic_hydrocarbon_ch"
  | "ylide_precursor";

export type SubstrateIntrinsicSensitivity =
  | "self_aldol_carbonyl"
  | "ester_acyl_group"
  | "nitrile_group"
  | "electrophilic_ketone_aldehyde"
  | "nitro_group";

export type BaseNucleophilicity =
  | "non_nucleophilic"
  | "low"
  | "moderate"
  | "high"
  | "extreme";

export type BaseStericBulk = "unhindered" | "moderate" | "hindered" | "bulky";

export type BaseChemicalClass =
  | "heteroaromatic_amine"
  | "tertiary_amine"
  | "amidine_guanidine"
  | "phosphazene"
  | "inorganic_carbonate"
  | "inorganic_phosphate"
  | "hydroxide_alkoxide"
  | "metal_hydride"
  | "metal_amide"
  | "organolithium";

export type DeprotonationRegime =
  | "quantitative"
  | "substantial_reversible"
  | "catalytic_reversible"
  | "negligible";

export type ElectrophileContext =
  | "none"
  | "primary_alkyl_halide"
  | "secondary_alkyl_halide"
  | "acyl_chloride_anhydride"
  | "michael_acceptor"
  | "aldehyde_ketone"
  | "epoxide";

export type ReactionDeprotonationMode =
  | "stoichiometric_predeprotonation"
  | "in_situ_electrophile_trap"
  | "catalytic_reversible";

export type WarningSeverity = "info" | "warning" | "critical";

export type WarningCategory =
  | "process_safety"
  | "solvent_incompatibility"
  | "nucleophilic_side_reaction"
  | "selectivity_side_reaction";

export interface SolventPkaValues {
  readonly H2O: number;
  readonly DMSO: number;
  readonly MeCN: number;
}

export interface SolventLevelingMeta {
  readonly solvent: PkaSolvent;
  readonly canonicalName: string;
  readonly isProtic: boolean;
  readonly dielectricConstant: number;
  /** Conjugate-acid pKa of the protonated solvent cation (SH2+). */
  readonly lyoniumFloorPka: number;
  /** Conjugate-acid pKa of the neutral solvent (SH -> S- + H+); bases above this level the solvent. */
  readonly lyateCeilingPka: number;
  readonly lyateSpecies: string;
  readonly notes: string;
}

export interface OrganicFunctionalGroupEntry {
  readonly id: string;
  readonly name: string;
  readonly representativeCompound: string;
  readonly acidicProton: AcidicProtonType;
  readonly category: FunctionalGroupCategory;
  readonly pka: SolventPkaValues;
  /** Solvents in which the thermodynamic pKa exceeds solvent leveling and is literature-extrapolated. */
  readonly extrapolatedIn: readonly PkaSolvent[];
  readonly intrinsicSensitivities: readonly SubstrateIntrinsicSensitivity[];
  readonly aliases: readonly string[];
  readonly notes: string;
}

export interface DeprotonationBaseEntry {
  readonly id: string;
  readonly name: string;
  readonly formula: string;
  readonly conjugateAcidName: string;
  readonly baseClass: BaseChemicalClass;
  readonly pkaBHPlus: SolventPkaValues;
  readonly extrapolatedIn: readonly PkaSolvent[];
  readonly nucleophilicity: BaseNucleophilicity;
  readonly stericBulk: BaseStericBulk;
  /** True for inorganic carbonate/phosphate salts that act as solid-liquid suspensions in DMSO/MeCN. */
  readonly isHeterogeneousInAprotic: boolean;
  /** True for metal hydrides (NaH) where H2 evolution drives proton transfer irreversibly. */
  readonly isIrreversibleHydride: boolean;
  /** Specific alkoxide alkyl identity ("Me" | "tBu") for transesterification matching. */
  readonly alkoxideGroup?: "Me" | "tBu";
  readonly aliases: readonly string[];
  readonly notes: string;
}

export interface DeprotonationWarning {
  readonly code: string;
  readonly severity: WarningSeverity;
  readonly category: WarningCategory;
  readonly message: string;
  readonly mitigation: string;
}

export interface CustomSubstrateInput {
  readonly customPka: number;
  readonly name?: string;
  readonly acidicProton?: AcidicProtonType;
  readonly intrinsicSensitivities?: readonly SubstrateIntrinsicSensitivity[];
}

export interface CustomBaseInput {
  readonly customConjugateAcidPka: number;
  readonly name?: string;
  readonly nucleophilicity?: BaseNucleophilicity;
  readonly stericBulk?: BaseStericBulk;
  readonly baseClass?: BaseChemicalClass;
  readonly isHeterogeneousInAprotic?: boolean;
  readonly isIrreversibleHydride?: boolean;
}

export interface DeprotonationEvaluationInput {
  readonly substrate: string | CustomSubstrateInput;
  readonly base: string | CustomBaseInput;
  readonly solvent: PkaSolvent;
  /** Reaction temperature in Kelvin for DeltaG° calculation (default: 298.15 K). */
  readonly temperatureK?: number;
  /** Molar equivalents of base relative to substrate for closed-system calculation (default: 1.0). */
  readonly baseEquivalents?: number;
  readonly electrophilePresent?: ElectrophileContext;
  readonly reactionMode?: ReactionDeprotonationMode;
  /** Indicates an additional base-sensitive ester moiety is present elsewhere on the substrate. */
  readonly hasEsterGroup?: boolean;
  /** Indicates if any ester present is specifically a methyl ester (-CO2Me), mitigating NaOMe scrambling. */
  readonly isMethylEster?: boolean;
  /** Indicates an additional electrophilic nitrile (-CN) group is present on the substrate. */
  readonly hasNitrileGroup?: boolean;
  /** Indicates an epimerizable alpha-stereocenter is present on the substrate/product. */
  readonly hasBaseSensitiveChiralCenter?: boolean;
}

export interface DeprotonationEvaluationResult {
  readonly solvent: PkaSolvent;
  readonly substrateId: string;
  readonly substrateName: string;
  readonly acidicProton: AcidicProtonType;
  readonly substratePka: number;
  readonly baseId: string;
  readonly baseName: string;
  readonly baseConjugateAcidPka: number;
  /** Reaction Delta pKa = pKa(substrate) - pKa(BH+). Negative values favor deprotonation. */
  readonly deltaPka: number;
  /** Base strength advantage = pKa(BH+) - pKa(substrate) = log10(K_eq). >= 2.0 yields >99% deprotonation. */
  readonly basePkaAdvantage: number;
  readonly log10Keq: number;
  readonly equilibriumConstantKeq: number;
  /** Standard Gibbs free energy of proton transfer in kJ/mol at temperatureK. */
  readonly deltaGkJPerMol: number;
  /**
   * Canonical equilibrium deprotonation fraction:
   *   1 / (1 + 10^(pKa_substrate - pKa_BH+))
   */
  readonly deprotonationFraction: number;
  readonly deprotonationPercent: number;
  /** True when deprotonationFraction > 0.99 (i.e., pKa(BH+) - pKa(substrate) > 1.9956, ~ >= 2.0). */
  readonly isQuantitativeGt99Pct: boolean;
  /** Exact closed-system mass-action conversion fraction of substrate at the specified baseEquivalents. */
  readonly stoichiometricClosedSystemFraction: number;
  readonly regime: DeprotonationRegime;
  /** True when base pKa(BH+) exceeds the solvent's lyate leveling ceiling. */
  readonly isSolventLeveled: boolean;
  readonly effectiveLeveledBasePka: number;
  readonly effectiveLeveledFraction: number;
  readonly nucleophilicity: BaseNucleophilicity;
  readonly stericBulk: BaseStericBulk;
  readonly warnings: readonly DeprotonationWarning[];
  readonly hasCriticalHazard: boolean;
}

export type BaseSelectionTarget =
  | "quantitative"
  | "catalytic_reversible"
  | "mild_selective";

export interface BaseSelectorOptions {
  readonly substrate: string | CustomSubstrateInput;
  readonly solvent: PkaSolvent;
  /** Target deprotonation strategy (default: "quantitative" for >99% deprotonation). */
  readonly target?: BaseSelectionTarget;
  readonly requireNonNucleophilic?: boolean;
  readonly electrophilePresent?: ElectrophileContext;
  readonly reactionMode?: ReactionDeprotonationMode;
  readonly hasEsterGroup?: boolean;
  readonly isMethylEster?: boolean;
  readonly hasNitrileGroup?: boolean;
  readonly hasBaseSensitiveChiralCenter?: boolean;
  /** Maximum top recommendations returned in topRecommendations (default: 5). */
  readonly maxResults?: number;
}

export interface RankedBaseRecommendation {
  readonly rank: number;
  readonly suitabilityScore: number;
  readonly isRecommended: boolean;
  readonly rationale: string;
  readonly evaluation: DeprotonationEvaluationResult;
}

export interface BaseSelectionReport {
  readonly solvent: PkaSolvent;
  readonly target: BaseSelectionTarget;
  readonly substrateId: string;
  readonly substrateName: string;
  readonly substratePka: number;
  readonly topRecommendations: readonly RankedBaseRecommendation[];
  readonly allCandidates: readonly RankedBaseRecommendation[];
}

export interface SolventPkaShiftReport {
  readonly substrateId: string;
  readonly substrateName: string;
  readonly acidicProton: AcidicProtonType;
  readonly pkaBySolvent: SolventPkaValues;
  /** Shift pKa(DMSO) - pKa(H2O): large positive (+6..+14) for neutral O-H acids, negative/small for R3NH+. */
  readonly dmsoMinusH2OShift: number;
  /** Shift pKa(MeCN) - pKa(DMSO): typically +8..+11 due to weaker anion/proton solvation in MeCN. */
  readonly mecnMinusDmsoShift: number;
  /** Shift pKa(MeCN) - pKa(H2O). */
  readonly mecnMinusH2OShift: number;
  readonly baseComparisonBySolvent?: Readonly<Record<PkaSolvent, DeprotonationEvaluationResult>>;
}

const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;
const LN_10 = Math.LN10;

export const SOLVENT_LEVELING_LIMITS: Readonly<Record<PkaSolvent, SolventLevelingMeta>> = {
  H2O: {
    solvent: "H2O",
    canonicalName: "Water (H2O)",
    isProtic: true,
    dielectricConstant: 78.4,
    lyoniumFloorPka: -1.74,
    lyateCeilingPka: 15.74,
    lyateSpecies: "HO- (hydroxide)",
    notes:
      "Strong H-bond donor and acceptor; levels bases with pKa(BH+) > 15.74 to hydroxide (HO-) and violently quenches organometallics/metal hydrides.",
  },
  DMSO: {
    solvent: "DMSO",
    canonicalName: "Dimethyl Sulfoxide (DMSO)",
    isProtic: false,
    dielectricConstant: 46.7,
    lyoniumFloorPka: -1.5,
    lyateCeilingPka: 35.1,
    lyateSpecies: "CH3SOCH2- (dimsyl anion)",
    notes:
      "Bordwell reference dipolar aprotic solvent; strong cation solvator (DN = 29.8) but poor anion H-bond donor. Levels bases above pKa 35.1 to dimsyl anion; hazardous runaway decomposition with NaH at elevated temperature.",
  },
  MeCN: {
    solvent: "MeCN",
    canonicalName: "Acetonitrile (MeCN)",
    isProtic: false,
    dielectricConstant: 37.5,
    lyoniumFloorPka: 0.0,
    lyateCeilingPka: 33.3,
    lyateSpecies: "-CH2CN (cyanomethyl anion)",
    notes:
      "Kütt/Leito aprotic polar reference solvent; weak H-bond donor and moderate acceptor (DN = 14.1), shifting neutral O-H/N-H pKa values +9 to +12 units above DMSO. Vulnerable to alpha-deprotonation or nitrile addition by strong organometallics/alkoxides.",
  },
};

/**
 * Curated 42-functional-group organic acidity catalog across H2O, DMSO (Bordwell), and MeCN (Kütt/Leito).
 */
export const ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG: readonly OrganicFunctionalGroupEntry[] = [
  {
    id: "sulfonic_acid",
    name: "Sulfonic Acid (RSO3H / ArSO3H)",
    representativeCompound: "Methanesulfonic acid / p-Toluenesulfonic acid",
    acidicProton: "O-H",
    category: "strong_acid",
    pka: { H2O: -1.9, DMSO: 1.6, MeCN: 8.5 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["sulfonic acid", "RSO3H", "MsOH", "TsOH", "p-TsOH", "methanesulfonic acid", "tosic acid"],
    notes: "Strong organic Brønsted acid; completely leveled in H2O and quantitatively neutralized by even weak pyridines.",
  },
  {
    id: "trifluoroacetic_acid",
    name: "Perfluorocarboxylic Acid (CF3CO2H)",
    representativeCompound: "Trifluoroacetic acid (TFA)",
    acidicProton: "O-H",
    category: "strong_acid",
    pka: { H2O: 0.23, DMSO: 3.45, MeCN: 12.65 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["TFA", "CF3COOH", "CF3CO2H", "trifluoroacetic acid", "perfluorocarboxylic acid"],
    notes: "Inductively activated carboxylic acid; exhibits strong homoconjugation (AHA-) in MeCN.",
  },
  {
    id: "aromatic_carboxylic_acid",
    name: "Aromatic Carboxylic Acid (ArCO2H)",
    representativeCompound: "Benzoic acid (PhCO2H)",
    acidicProton: "O-H",
    category: "carboxylic_acid",
    pka: { H2O: 4.2, DMSO: 11.1, MeCN: 21.51 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["benzoic acid", "ArCOOH", "ArCO2H", "PhCOOH", "aromatic carboxylic acid"],
    notes: "Classic oxyacid benchmark; shifts +6.9 pKa units from H2O to DMSO and +10.4 units from DMSO to MeCN.",
  },
  {
    id: "aliphatic_carboxylic_acid",
    name: "Aliphatic Carboxylic Acid (RCO2H)",
    representativeCompound: "Acetic acid (CH3CO2H)",
    acidicProton: "O-H",
    category: "carboxylic_acid",
    pka: { H2O: 4.76, DMSO: 12.3, MeCN: 23.51 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["carboxylic acid", "aliphatic carboxylic acid", "RCOOH", "RCO2H", "acetic acid", "HOAc", "CH3COOH"],
    notes: "Quantitatively deprotonated by Et3N in H2O, whereas neutral HOAc is thermodynamically favored over Et3NH+ in pure DMSO/MeCN.",
  },
  {
    id: "meldrums_acid",
    name: "Cyclic Acylal Malonate (Meldrum's Acid)",
    representativeCompound: "2,2-Dimethyl-1,3-dioxane-4,6-dione",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 4.97, DMSO: 7.32, MeCN: 17.9 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["ester_acyl_group"],
    aliases: ["Meldrum's acid", "Meldrums acid", "dioxanedione"],
    notes: "Anomalously acidic cyclic 1,3-diester (9 pKa units more acidic than acyclic diethyl malonate in DMSO) due to fixed E-ester conformation.",
  },
  {
    id: "pyridinium_salt",
    name: "Pyridinium Cation (ArNH+)",
    representativeCompound: "Pyridinium ion (C5H5NH+)",
    acidicProton: "N-H",
    category: "cationic_ammonium",
    pka: { H2O: 5.23, DMSO: 3.4, MeCN: 12.53 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["pyridinium", "PyH+", "C5H5NH+", "pyridinium salt", "pyridinium hydrochloride"],
    notes: "Charge-neutral dissociation (BH+ -> B + H+) makes pyridinium MORE acidic in DMSO (3.4) than in H2O (5.23).",
  },
  {
    id: "thiophenol",
    name: "Aromatic Thiol (ArSH)",
    representativeCompound: "Thiophenol (PhSH)",
    acidicProton: "S-H",
    category: "thiol",
    pka: { H2O: 6.62, DMSO: 10.3, MeCN: 20.8 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["thiophenol", "ArSH", "PhSH", "benzenethiol", "aryl thiol"],
    notes: "Polarizable thiolate anion exhibits a much smaller H2O -> DMSO shift (+3.7 units) than phenol (+8.05 units).",
  },
  {
    id: "imidazolium_salt",
    name: "Imidazolium Cation",
    representativeCompound: "1H-Imidazol-3-ium ion",
    acidicProton: "N-H",
    category: "cationic_ammonium",
    pka: { H2O: 6.95, DMSO: 6.4, MeCN: 14.9 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["imidazolium", "ImH+", "histidinium", "imidazolium salt"],
    notes: "Physiological pH buffer motif; neutral free-basing achieved mildly with NaHCO3/Et3N.",
  },
  {
    id: "4_nitrophenol",
    name: "Electron-Deficient Nitrophenol (4-O2N-ArOH)",
    representativeCompound: "4-Nitrophenol",
    acidicProton: "O-H",
    category: "phenol_alcohol_oxime",
    pka: { H2O: 7.15, DMSO: 10.8, MeCN: 20.7 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["nitro_group"],
    aliases: ["4-nitrophenol", "p-nitrophenol", "nitrophenol"],
    notes: "Resonance-delocalized phenoxide is 7.2 pKa units more acidic in DMSO than unsubstituted phenol.",
  },
  {
    id: "phthalimide",
    name: "Aromatic Cyclic Imide (Phthalimide)",
    representativeCompound: "Phthalimide",
    acidicProton: "N-H",
    category: "imide_amide_sulfonamide",
    pka: { H2O: 8.3, DMSO: 13.4, MeCN: 23.9 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["phthalimide", "Gabriel imide"],
    notes: "Gabriel primary-amine synthesis nucleophile precursor; cleanly deprotonated by K2CO3, Cs2CO3, or DBU in aprotic media.",
  },
  {
    id: "1_3_diketone",
    name: "1,3-Diketone Active Methylene (RCOCH2COR')",
    representativeCompound: "Acetylacetone (Pentane-2,4-dione)",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 8.95, DMSO: 13.3, MeCN: 23.0 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["electrophilic_ketone_aldehyde"],
    aliases: ["1,3-diketone", "beta-diketone", "acetylacetone", "acacH", "pentane-2,4-dione"],
    notes: "Delocalized beta-diketonate enolate; soft C- vs hard O-alkylation depends on counterion and leaving group.",
  },
  {
    id: "succinimide",
    name: "Aliphatic Cyclic Imide (Succinimide)",
    representativeCompound: "Succinimide",
    acidicProton: "N-H",
    category: "imide_amide_sulfonamide",
    pka: { H2O: 9.62, DMSO: 14.7, MeCN: 25.1 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["succinimide", "cyclic imide", "diacylamine"],
    notes: "Flanked by two carbonyls, lowering N-H pKa by ~11 units relative to simple carboxamides in DMSO.",
  },
  {
    id: "phenol",
    name: "Phenol (ArOH)",
    representativeCompound: "Phenol (PhOH)",
    acidicProton: "O-H",
    category: "phenol_alcohol_oxime",
    pka: { H2O: 9.95, DMSO: 18.0, MeCN: 29.14 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["phenol", "ArOH", "PhOH", "hydroxybenzene"],
    notes: "Williamson aryl ether precursor; K2CO3 or Cs2CO3 in DMSO/MeCN/acetone gives clean phenoxide generation.",
  },
  {
    id: "aryl_sulfonamide",
    name: "Primary / Secondary Sulfonamide (ArSO2NHR)",
    representativeCompound: "Benzenesulfonamide (PhSO2NH2)",
    acidicProton: "N-H",
    category: "imide_amide_sulfonamide",
    pka: { H2O: 10.1, DMSO: 16.1, MeCN: 25.8 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["sulfonamide", "ArSO2NHR", "ArSO2NH2", "benzenesulfonamide", "tosylamide", "TsNHR"],
    notes: "Readily N-alkylated under mild carbonate (K2CO3/Cs2CO3) or Mitsunobu conditions.",
  },
  {
    id: "nitroalkane",
    name: "Primary / Secondary Nitroalkane (RCH2NO2)",
    representativeCompound: "Nitromethane (CH3NO2)",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 10.2, DMSO: 17.2, MeCN: 27.0 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["nitro_group"],
    aliases: ["nitroalkane", "nitromethane", "CH3NO2", "RCH2NO2", "nitroethane"],
    notes: "Nitronate precursor for Henry (nitroaldol) and Michael additions; exhibits famous kinetic nitroalkane anomaly (slow proton transfer).",
  },
  {
    id: "aliphatic_thiol",
    name: "Aliphatic Thiol (RSH)",
    representativeCompound: "1-Butanethiol / Ethanethiol",
    acidicProton: "S-H",
    category: "thiol",
    pka: { H2O: 10.6, DMSO: 17.0, MeCN: 27.6 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["thiol", "aliphatic thiol", "alkyl thiol", "RSH", "mercaptan", "ethanethiol", "butanethiol"],
    notes: "Thiolate anions are exceptionally potent soft nucleophiles for thioetherification and thiol-Michael click reactions.",
  },
  {
    id: "beta_ketoester",
    name: "beta-Ketoester (RCOCH2CO2R')",
    representativeCompound: "Ethyl acetoacetate",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 10.68, DMSO: 14.2, MeCN: 24.4 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["ester_acyl_group", "electrophilic_ketone_aldehyde"],
    aliases: ["beta-ketoester", "acetoacetate", "ethyl acetoacetate", "3-oxoester"],
    notes: "Acetoacetic ester synthesis substrate; avoid aqueous NaOH during alkylation to prevent saponification/decarboxylation.",
  },
  {
    id: "trialkylammonium_salt",
    name: "Trialkylammonium Salt (R3NH+)",
    representativeCompound: "Triethylammonium ion (Et3NH+)",
    acidicProton: "N-H",
    category: "cationic_ammonium",
    pka: { H2O: 10.75, DMSO: 9.0, MeCN: 18.82 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["ammonium salt", "trialkylammonium", "R3NH+", "Et3NH+", "amine HCl salt"],
    notes: "Amine hydrochloride/TFA salt neutralization benchmark prior to amide coupling or reductive amination.",
  },
  {
    id: "malononitrile",
    name: "Malononitrile (CH2(CN)2)",
    representativeCompound: "Malononitrile",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 11.2, DMSO: 11.1, MeCN: 22.2 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["nitrile_group"],
    aliases: ["malononitrile", "dicyanomethane", "CH2(CN)2"],
    notes: "Compact linear cyanocarbon acid; practically identical pKa (~11.1) in H2O and DMSO and ideal for catalytic Knoevenagel condensations.",
  },
  {
    id: "2_pyridone_lactam",
    name: "Heterocyclic NH-Lactam / 2-Pyridone",
    representativeCompound: "2-Pyridone / Uracil",
    acidicProton: "N-H",
    category: "heterocyclic_nh",
    pka: { H2O: 11.6, DMSO: 17.0, MeCN: 27.2 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["2-pyridone", "pyridone", "uracil", "heterocyclic lactam"],
    notes: "Ambident N- vs O-alkylation substrate; Cs2CO3 or LiHMDS/K2CO3 with soft/hard electrophiles tunes regioselectivity.",
  },
  {
    id: "cyanoacetate_ester",
    name: "Cyanoacetate Ester (NC-CH2-CO2R)",
    representativeCompound: "Ethyl cyanoacetate",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 11.7, DMSO: 13.1, MeCN: 23.4 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["ester_acyl_group", "nitrile_group"],
    aliases: ["cyanoacetate", "ethyl cyanoacetate", "methyl cyanoacetate"],
    notes: "Contains both ester and nitrile groups — sensitive to hydroxide saponification, alkoxide transesterification, and RLi addition.",
  },
  {
    id: "oxime",
    name: "Aldoxime / Ketoxime (R2C=N-OH)",
    representativeCompound: "Acetoxime",
    acidicProton: "O-H",
    category: "phenol_alcohol_oxime",
    pka: { H2O: 12.4, DMSO: 20.1, MeCN: 30.2 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["oxime", "aldoxime", "ketoxime", "acetoxime", "R2C=NOH"],
    notes: "Alpha-effect oxyanion nucleophile; O-alkylation accomplished with Cs2CO3, KOtBu, or NaH.",
  },
  {
    id: "benzimidazole_azole",
    name: "Benzimidazole / 1,2,4-Triazole NH",
    representativeCompound: "Benzimidazole",
    acidicProton: "N-H",
    category: "heterocyclic_nh",
    pka: { H2O: 12.8, DMSO: 16.4, MeCN: 26.5 },
    extrapolatedIn: [],
    intrinsicSensitivities: [],
    aliases: ["benzimidazole", "1,2,4-triazole", "triazole", "azole NH"],
    notes: "Aromatic azole NH readily deprotonated by K2CO3/Cs2CO3 in polar aprotic solvents for N-arylation/alkylation.",
  },
  {
    id: "malonate_diester",
    name: "Malonate Diester (CH2(CO2R)2)",
    representativeCompound: "Diethyl malonate",
    acidicProton: "C-H",
    category: "active_methylene",
    pka: { H2O: 13.3, DMSO: 16.4, MeCN: 26.8 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["ester_acyl_group"],
    aliases: ["malonate", "diethyl malonate", "dimethyl malonate", "malonic ester"],
    notes: "Malonic ester synthesis benchmark; avoid NaOH (hydrolysis) and match alkoxide to ester alkyl group (NaOEt for diethyl malonate, NaOMe for dimethyl malonate) or use K2CO3/Cs2CO3/NaH.",
  },
  {
    id: "carbamate_nh",
    name: "Carbamate N-H (ROCONHR')",
    representativeCompound: "Ethyl N-phenylcarbamate / Boc-NHR",
    acidicProton: "N-H",
    category: "imide_amide_sulfonamide",
    pka: { H2O: 15.0, DMSO: 21.0, MeCN: 30.5 },
    extrapolatedIn: [],
    intrinsicSensitivities: ["ester_acyl_group"],
    aliases: ["carbamate", "Boc-NH", "Boc amine", "Cbz-NH", "urethane NH"],
    notes: "More acidic than simple carboxamides (~21 vs 25.5 in DMSO); N-alkylation typically uses NaH, Cs2CO3, or LiHMDS.",
  },
  {
    id: "secondary_carboxamide",
    name: "Primary / Secondary Carboxamide (RCONHR')",
    representativeCompound: "Acetamide / Acetanilide",
    acidicProton: "N-H",
    category: "imide_amide_sulfonamide",
    pka: { H2O: 15.1, DMSO: 25.5, MeCN: 34.5 },
    extrapolatedIn: ["MeCN"],
    intrinsicSensitivities: [],
    aliases: ["amide NH", "carboxamide", "secondary amide", "acetamide", "RCONHR"],
    notes: "Aliphatic amides have pKa ~25.5 in DMSO (acetanilides ~21.5); requires NaH, KOtBu, or LiHMDS for stoichiometric N-deprotonation.",
  },
  {
    id: "primary_alcohol",
    name: "Primary / Secondary Alkyl Alcohol (ROH)",
    representativeCompound: "Ethanol (CH3CH2OH)",
    acidicProton: "O-H",
    category: "phenol_alcohol_oxime",
    pka: { H2O: 15.9, DMSO: 29.8, MeCN: 31.2 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["alcohol", "primary alcohol", "secondary alcohol", "ROH", "ethanol", "EtOH", "methanol"],
    notes: "Massive +13.9 pKa shift from H2O (15.9) to DMSO (29.8) due to loss of H-bond stabilization of localized alkoxide RO-; Williamson etherification typically uses NaH or KOtBu/LiHMDS.",
  },
  {
    id: "indole_nh",
    name: "Indole N-H",
    representativeCompound: "1H-Indole",
    acidicProton: "N-H",
    category: "heterocyclic_nh",
    pka: { H2O: 16.2, DMSO: 21.0, MeCN: 31.3 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["indole", "indole NH", "1H-indole"],
    notes: "Deprotonated quantitatively by NaH, KOtBu, or LiHMDS (and reversibly by Cs2CO3/KOH in DMSO) for N1-protection/alkylation.",
  },
  {
    id: "aldehyde_alpha_ch",
    name: "Aldehyde alpha-C-H (RCH2CHO)",
    representativeCompound: "Acetaldehyde (CH3CHO)",
    acidicProton: "C-H",
    category: "carbonyl_nitrile_sulfone_ch",
    pka: { H2O: 16.7, DMSO: 24.4, MeCN: 27.5 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: ["self_aldol_carbonyl", "electrophilic_ketone_aldehyde"],
    aliases: ["aldehyde", "aldehyde alpha-CH", "acetaldehyde", "RCH2CHO"],
    notes: "Extremely prone to rapid self-aldol condensation if partially deprotonated; direct stoichiometric enolization requires bulky kinetic amides (LiHMDS/LDA at -78 °C) or enamine/aza-enolate equivalents.",
  },
  {
    id: "tertiary_alcohol",
    name: "Tertiary Alkyl Alcohol (R3COH)",
    representativeCompound: "tert-Butanol (t-BuOH)",
    acidicProton: "O-H",
    category: "phenol_alcohol_oxime",
    pka: { H2O: 17.0, DMSO: 32.2, MeCN: 33.5 },
    extrapolatedIn: ["H2O", "MeCN"],
    intrinsicSensitivities: [],
    aliases: ["tertiary alcohol", "t-BuOH", "tert-butanol", "R3COH"],
    notes: "Steric hindrance impairs solvation of t-BuO-, raising pKa to 32.2 in DMSO; quantitative alkoxide formation requires NaH, KH, or LDA/n-BuLi.",
  },
  {
    id: "pyrrole_nh",
    name: "Pyrrole N-H",
    representativeCompound: "1H-Pyrrole",
    acidicProton: "N-H",
    category: "heterocyclic_nh",
    pka: { H2O: 17.5, DMSO: 23.0, MeCN: 33.2 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["pyrrole", "pyrrole NH", "1H-pyrrole"],
    notes: "2 pKa units less acidic than indole in DMSO (23.0 vs 21.0); cleanly N-deprotonated by NaH, KOtBu, or LiHMDS.",
  },
  {
    id: "ketone_alpha_ch",
    name: "Ketone alpha-C-H (RCOCH2R')",
    representativeCompound: "Acetone (CH3COCH3)",
    acidicProton: "C-H",
    category: "carbonyl_nitrile_sulfone_ch",
    pka: { H2O: 19.3, DMSO: 26.5, MeCN: 29.5 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: ["self_aldol_carbonyl", "electrophilic_ketone_aldehyde"],
    aliases: ["ketone", "ketone alpha-CH", "acetone", "cyclohexanone", "RCOCH3"],
    notes: "Quantitative kinetic enolate generation requires LDA (pKa 35.7) or LiHMDS/KOtBu; sub-quantitative bases give reversible catalytic enolization (risk of self-aldol if untrapped).",
  },
  {
    id: "phosphonium_salt_wittig",
    name: "Alkyltriphenylphosphonium Salt (Ph3P+-CH2R)",
    representativeCompound: "Methyltriphenylphosphonium bromide",
    acidicProton: "C-H",
    category: "ylide_precursor",
    pka: { H2O: 21.5, DMSO: 22.4, MeCN: 28.5 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["phosphonium salt", "Wittig salt", "Wittig ylide precursor", "Ph3P+CH3"],
    notes: "Unstabilized Wittig ylide precursor (Bordwell DMSO pKa = 22.4); quantitatively deprotonated by LiHMDS, KOtBu, NaH, or LDA/n-BuLi in aprotic solvents.",
  },
  {
    id: "fluorene_benzylic_ch",
    name: "Cyclopentadienyl-Fused Benzylic C-H (Fluorene)",
    representativeCompound: "9H-Fluorene",
    acidicProton: "C-H",
    category: "alkyne_benzylic_hydrocarbon_ch",
    pka: { H2O: 22.6, DMSO: 22.6, MeCN: 29.0 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["fluorene", "9H-fluorene", "Fmoc-like benzylic CH"],
    notes: "Bordwell hydrocarbon indicator anchor (pKa 22.6 in DMSO) gaining aromatic 14-pi cyclopentadienyl stabilization upon deprotonation; models Fmoc E1cb cleavage acidity.",
  },
  {
    id: "terminal_alkyne",
    name: "Terminal Alkyne sp C-H (RC#CH)",
    representativeCompound: "Phenylacetylene (PhC#CH)",
    acidicProton: "C-H",
    category: "alkyne_benzylic_hydrocarbon_ch",
    pka: { H2O: 23.2, DMSO: 28.8, MeCN: 33.0 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["terminal alkyne", "alkyne", "acetylene", "phenylacetylene", "RC#CH"],
    notes: "50% s-character sp C-H acid; stoichiometric acetylide formation uses LDA, n-BuLi, or KOtBu/NaH, whereas Sonogashira Cu/Pd catalysis uses Et3N/DIPEA reversibly via pi-coordination.",
  },
  {
    id: "sulfone_alpha_ch",
    name: "Alkyl Sulfone alpha-C-H (RSO2CH2R')",
    representativeCompound: "Phenyl methyl sulfone (PhSO2CH3)",
    acidicProton: "C-H",
    category: "carbonyl_nitrile_sulfone_ch",
    pka: { H2O: 27.0, DMSO: 29.0, MeCN: 32.5 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: [],
    aliases: ["sulfone", "sulfone alpha-CH", "PhSO2CH3", "Julia sulfone"],
    notes: "Julia-Kocienski olefination carbon acid; quantitatively alpha-metalated by LDA, n-BuLi (on non-electrophilic sulfones), KOtBu, or NaH/KHMDS.",
  },
  {
    id: "ester_alpha_ch",
    name: "Aliphatic Ester alpha-C-H (RCH2CO2R')",
    representativeCompound: "Ethyl acetate (CH3CO2Et)",
    acidicProton: "C-H",
    category: "carbonyl_nitrile_sulfone_ch",
    pka: { H2O: 25.6, DMSO: 30.3, MeCN: 33.8 },
    extrapolatedIn: ["H2O", "MeCN"],
    intrinsicSensitivities: ["ester_acyl_group"],
    aliases: ["ester", "ester alpha-CH", "ethyl acetate", "RCH2CO2R"],
    notes: "Ester enolate generation requires bulky non-nucleophilic LDA (pKa 35.7) in THF at -78 °C; n-BuLi attacks the ester carbonyl and alkoxides cause Claisen/transesterification.",
  },
  {
    id: "nitrile_alpha_ch",
    name: "Aliphatic Nitrile alpha-C-H (RCH2CN)",
    representativeCompound: "Acetonitrile (CH3CN)",
    acidicProton: "C-H",
    category: "carbonyl_nitrile_sulfone_ch",
    pka: { H2O: 25.0, DMSO: 31.3, MeCN: 33.3 },
    extrapolatedIn: ["H2O"],
    intrinsicSensitivities: ["nitrile_group"],
    aliases: ["nitrile", "nitrile alpha-CH", "acetonitrile CH", "RCH2CN"],
    notes: "Alpha-cyano carbanion formation requires LDA (avoid n-BuLi nucleophilic addition to -CN giving ketimine/ketone).",
  },
  {
    id: "diphenylmethane_ch",
    name: "Diaryl Benzylic C-H (Ar2CH2)",
    representativeCompound: "Diphenylmethane (Ph2CH2)",
    acidicProton: "C-H",
    category: "alkyne_benzylic_hydrocarbon_ch",
    pka: { H2O: 32.3, DMSO: 32.3, MeCN: 36.5 },
    extrapolatedIn: ["H2O", "MeCN"],
    intrinsicSensitivities: [],
    aliases: ["diphenylmethane", "Ph2CH2", "diaryl benzylic CH"],
    notes: "Delocalized benzhydryl carbanion (pKa 32.3 in DMSO); quantitatively deprotonated by LDA (35.7) or n-BuLi (50).",
  },
  {
    id: "tertiary_amide_alpha_ch",
    name: "N,N-Dialkylamide alpha-C-H (RCH2CONR'2)",
    representativeCompound: "N,N-Dimethylacetamide (DMAc)",
    acidicProton: "C-H",
    category: "carbonyl_nitrile_sulfone_ch",
    pka: { H2O: 28.0, DMSO: 34.5, MeCN: 37.5 },
    extrapolatedIn: ["H2O", "MeCN"],
    intrinsicSensitivities: [],
    aliases: ["tertiary amide alpha-CH", "amide enolate", "DMAc alpha-CH", "Evans oxazolidinone-like amide"],
    notes: "Strong nitrogen lone-pair donation into C=O raises alpha-C-H pKa to ~34.5 in DMSO; requires LDA or s-BuLi/n-BuLi in THF.",
  },
  {
    id: "toluene_benzylic_ch",
    name: "Monoaryl Benzylic C-H (ArCH3)",
    representativeCompound: "Toluene (PhCH3)",
    acidicProton: "C-H",
    category: "alkyne_benzylic_hydrocarbon_ch",
    pka: { H2O: 41.0, DMSO: 43.0, MeCN: 45.0 },
    extrapolatedIn: ["H2O", "DMSO", "MeCN"],
    intrinsicSensitivities: [],
    aliases: ["toluene", "benzylic CH", "ArCH3", "PhCH3"],
    notes: "Weak hydrocarbon carbon acid (Bordwell extrapolated pKa ~43); requires n-BuLi / TMEDA or Schlosser superbase (n-BuLi + KOtBu) in hydrocarbon/ethereal media.",
  },
  {
    id: "allylic_aryl_sp2_ch",
    name: "Unactivated Allylic / Aromatic sp2 C-H",
    representativeCompound: "Propene / Benzene",
    acidicProton: "C-H",
    category: "alkyne_benzylic_hydrocarbon_ch",
    pka: { H2O: 43.0, DMSO: 43.0, MeCN: 45.5 },
    extrapolatedIn: ["H2O", "DMSO", "MeCN"],
    intrinsicSensitivities: [],
    aliases: ["allylic CH", "benzene CH", "aryl sp2 CH", "propene"],
    notes: "Requires organolithium (n-BuLi/s-BuLi, pKa ~50) in dry THF/hexane; impossible in H2O, DMSO, or MeCN due to solvent leveling/attack.",
  },
];

/**
 * Curated 22-base organic & inorganic laboratory base catalog with conjugate-acid pKa(BH+) across H2O, DMSO, and MeCN.
 */
export const DEPROTONATION_BASE_CATALOG: readonly DeprotonationBaseEntry[] = [
  {
    id: "pyridine",
    name: "Pyridine",
    formula: "C5H5N",
    conjugateAcidName: "Pyridinium (C5H5NH+)",
    baseClass: "heteroaromatic_amine",
    pkaBHPlus: { H2O: 5.23, DMSO: 3.4, MeCN: 12.53 },
    extrapolatedIn: [],
    nucleophilicity: "moderate",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["pyridine", "py", "C5H5N"],
    notes: "Mild HCl scavenger for acylation/sulfonylation; acts as nucleophilic acyl-transfer catalyst and quaternizes with reactive alkyl halides.",
  },
  {
    id: "2_6_lutidine",
    name: "2,6-Lutidine",
    formula: "C7H9N",
    conjugateAcidName: "2,6-Dimethylpyridinium",
    baseClass: "heteroaromatic_amine",
    pkaBHPlus: { H2O: 6.72, DMSO: 4.46, MeCN: 14.13 },
    extrapolatedIn: [],
    nucleophilicity: "non_nucleophilic",
    stericBulk: "hindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["2,6-lutidine", "lutidine", "2,6-dimethylpyridine"],
    notes: "Flanking ortho-methyl groups shield nitrogen, giving a gentle, strictly non-nucleophilic acid scavenger (standard for TBSOTf silylation without epimerization).",
  },
  {
    id: "nmm",
    name: "N-Methylmorpholine (NMM)",
    formula: "C5H11NO",
    conjugateAcidName: "N-Methylmorpholinium",
    baseClass: "tertiary_amine",
    pkaBHPlus: { H2O: 7.38, DMSO: 6.1, MeCN: 15.59 },
    extrapolatedIn: [],
    nucleophilicity: "low",
    stericBulk: "moderate",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["NMM", "N-methylmorpholine", "4-methylmorpholine"],
    notes: "Low-basicity tertiary amine favored in peptide mixed-anhydride couplings to minimize alpha-amino acid racemization.",
  },
  {
    id: "nahco3",
    name: "Sodium Bicarbonate (NaHCO3)",
    formula: "NaHCO3",
    conjugateAcidName: "Carbonic acid (H2CO3)",
    baseClass: "inorganic_carbonate",
    pkaBHPlus: { H2O: 6.35, DMSO: 14.5, MeCN: 19.0 },
    extrapolatedIn: ["DMSO", "MeCN"],
    nucleophilicity: "low",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: true,
    isIrreversibleHydride: false,
    aliases: ["NaHCO3", "sodium bicarbonate", "sodium hydrogen carbonate", "bicarbonate"],
    notes: "Gentle inorganic acid scavenger selectively deprotonating carboxylic/sulfonic acids while leaving phenols untouched in H2O.",
  },
  {
    id: "dabco",
    name: "DABCO (1,4-Diazabicyclo[2.2.2]octane)",
    formula: "C6H12N2",
    conjugateAcidName: "DABCO-H+",
    baseClass: "tertiary_amine",
    pkaBHPlus: { H2O: 8.82, DMSO: 8.93, MeCN: 18.29 },
    extrapolatedIn: [],
    nucleophilicity: "high",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["DABCO", "1,4-diazabicyclo[2.2.2]octane", "triethylenediamine"],
    notes: "Tied-back bicyclic cage exposes nitrogen lone pairs, making DABCO highly nucleophilic (Morita-Baylis-Hillman catalyst; rapidly quaternizes with alkyl halides).",
  },
  {
    id: "dmap",
    name: "DMAP (4-Dimethylaminopyridine)",
    formula: "C7H10N2",
    conjugateAcidName: "4-Dimethylaminopyridinium",
    baseClass: "heteroaromatic_amine",
    pkaBHPlus: { H2O: 9.6, DMSO: 8.5, MeCN: 17.95 },
    extrapolatedIn: [],
    nucleophilicity: "high",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["DMAP", "4-dimethylaminopyridine", "4-DMAP"],
    notes: "Potent nucleophilic Steglich acylation catalyst rather than an innocent Brønsted base; forms N-alkylpyridinium salts with primary halides.",
  },
  {
    id: "et3n",
    name: "Triethylamine (Et3N)",
    formula: "C6H15N",
    conjugateAcidName: "Triethylammonium (Et3NH+)",
    baseClass: "tertiary_amine",
    pkaBHPlus: { H2O: 10.75, DMSO: 9.0, MeCN: 18.82 },
    extrapolatedIn: [],
    nucleophilicity: "low",
    stericBulk: "moderate",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["Et3N", "TEA", "triethylamine", "NEt3"],
    notes: "Workhorse volatile tertiary amine base; slightly more nucleophilic than DIPEA toward unhindered primary iodides/bromides and acyl chlorides.",
  },
  {
    id: "dipea",
    name: "DIPEA (Hünig's Base, i-Pr2NEt)",
    formula: "C8H19N",
    conjugateAcidName: "Diisopropylethylammonium",
    baseClass: "tertiary_amine",
    pkaBHPlus: { H2O: 10.98, DMSO: 8.5, MeCN: 18.8 },
    extrapolatedIn: [],
    nucleophilicity: "non_nucleophilic",
    stericBulk: "hindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["DIPEA", "DIEA", "Hunig's base", "Hünig's base", "Hunigs base", "iPr2NEt", "N,N-diisopropylethylamine"],
    notes: "Benchmark sterically hindered non-nucleophilic tertiary amine; resists Menshutkin quaternization during amine alkylations and amide couplings.",
  },
  {
    id: "k2co3",
    name: "Potassium Carbonate (K2CO3)",
    formula: "K2CO3",
    conjugateAcidName: "Bicarbonate (HCO3-)",
    baseClass: "inorganic_carbonate",
    pkaBHPlus: { H2O: 10.33, DMSO: 20.5, MeCN: 23.5 },
    extrapolatedIn: ["DMSO", "MeCN"],
    nucleophilicity: "low",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: true,
    isIrreversibleHydride: false,
    aliases: ["K2CO3", "potassium carbonate"],
    notes: "Poorly solvated carbonate dianion exhibits much higher effective basicity in aprotic DMSO/MeCN (~20.5/23.5) than in H2O (10.33), cleanly deprotonating phenols, malonates, and imides as a solid suspension.",
  },
  {
    id: "cs2co3",
    name: "Cesium Carbonate (Cs2CO3)",
    formula: "Cs2CO3",
    conjugateAcidName: "Bicarbonate (HCO3-, Cs+ ion pair)",
    baseClass: "inorganic_carbonate",
    pkaBHPlus: { H2O: 10.33, DMSO: 22.0, MeCN: 25.0 },
    extrapolatedIn: ["DMSO", "MeCN"],
    nucleophilicity: "low",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: true,
    isIrreversibleHydride: false,
    aliases: ["Cs2CO3", "cesium carbonate", "caesium carbonate"],
    notes: "Large polarizable Cs+ cation enhances organic solubility and ion-pair dissociation ('cesium effect'), smoothly deprotonating phenols, sulfonamides, carbamates, and azoles.",
  },
  {
    id: "k3po4",
    name: "Potassium Phosphate Tribasic (K3PO4)",
    formula: "K3PO4",
    conjugateAcidName: "Hydrogen phosphate (HPO4^2-)",
    baseClass: "inorganic_phosphate",
    pkaBHPlus: { H2O: 12.32, DMSO: 21.0, MeCN: 24.0 },
    extrapolatedIn: ["DMSO", "MeCN"],
    nucleophilicity: "low",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: true,
    isIrreversibleHydride: false,
    aliases: ["K3PO4", "potassium phosphate", "potassium phosphate tribasic"],
    notes: "Inorganic cross-coupling (Suzuki/Buchwald-Hartwig) and alkylation base avoiding alkoxide/hydroxide ester cleavage when anhydrous.",
  },
  {
    id: "tmg",
    name: "TMG (1,1,3,3-Tetramethylguanidine)",
    formula: "C5H13N3",
    conjugateAcidName: "TMG-H+",
    baseClass: "amidine_guanidine",
    pkaBHPlus: { H2O: 13.6, DMSO: 13.2, MeCN: 23.3 },
    extrapolatedIn: [],
    nucleophilicity: "moderate",
    stericBulk: "moderate",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["TMG", "1,1,3,3-tetramethylguanidine", "tetramethylguanidine"],
    notes: "Homogeneous organic guanidine base for Henry/Michael reactions; imine N-H can undergo competitive acylation or alkylation.",
  },
  {
    id: "dbu",
    name: "DBU (1,8-Diazabicyclo[5.4.0]undec-7-ene)",
    formula: "C9H16N2",
    conjugateAcidName: "DBU-H+",
    baseClass: "amidine_guanidine",
    pkaBHPlus: { H2O: 13.5, DMSO: 13.9, MeCN: 24.34 },
    extrapolatedIn: [],
    nucleophilicity: "moderate",
    stericBulk: "moderate",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["DBU", "1,8-diazabicyclo[5.4.0]undec-7-ene"],
    notes: "Strong homogeneous amidine base for E2 dehydrohalogenation and active-methylene reactions; can act as a nucleophile toward primary halides, acyl chlorides, and Michael acceptors.",
  },
  {
    id: "tbd",
    name: "TBD (1,5,7-Triazabicyclo[4.4.0]dec-5-ene)",
    formula: "C7H13N3",
    conjugateAcidName: "TBD-H+",
    baseClass: "amidine_guanidine",
    pkaBHPlus: { H2O: 15.2, DMSO: 15.3, MeCN: 26.03 },
    extrapolatedIn: [],
    nucleophilicity: "moderate",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["TBD", "1,5,7-triazabicyclo[4.4.0]dec-5-ene"],
    notes: "Bicyclic guanidine organocatalyst (pKa 26.03 in MeCN); bifunctional H-bond donor/base that also catalyzes transesterification/aminolysis.",
  },
  {
    id: "bemp",
    name: "BEMP (Schwesinger P1 Phosphazene)",
    formula: "C14H32N4P",
    conjugateAcidName: "BEMP-H+",
    baseClass: "phosphazene",
    pkaBHPlus: { H2O: 16.5, DMSO: 16.9, MeCN: 27.63 },
    extrapolatedIn: ["H2O"],
    nucleophilicity: "non_nucleophilic",
    stericBulk: "bulky",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["BEMP", "phosphazene", "Schwesinger P1"],
    notes: "Sterically encumbered neutral organic phosphazene superbase; completely homogeneous and non-nucleophilic in MeCN/DMSO.",
  },
  {
    id: "naoh",
    name: "Sodium Hydroxide (NaOH)",
    formula: "NaOH",
    conjugateAcidName: "Water (H2O)",
    baseClass: "hydroxide_alkoxide",
    pkaBHPlus: { H2O: 15.74, DMSO: 31.4, MeCN: 32.0 },
    extrapolatedIn: ["MeCN"],
    nucleophilicity: "high",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: true,
    isIrreversibleHydride: false,
    aliases: ["NaOH", "KOH", "sodium hydroxide", "hydroxide"],
    notes: "Strong nucleophilic oxybase; saponifies esters and nitriles and drives SN2 hydrolysis/E2 elimination on alkyl halides.",
  },
  {
    id: "naome",
    name: "Sodium Methoxide (NaOMe)",
    formula: "CH3ONa",
    conjugateAcidName: "Methanol (CH3OH)",
    baseClass: "hydroxide_alkoxide",
    pkaBHPlus: { H2O: 15.5, DMSO: 29.0, MeCN: 30.5 },
    extrapolatedIn: ["MeCN"],
    nucleophilicity: "high",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    alkoxideGroup: "Me",
    aliases: ["NaOMe", "CH3ONa", "sodium methoxide", "MeONa"],
    notes: "Strong unhindered alkoxide; causes transesterification on non-methyl esters and SN2 etherification on primary alkyl halides.",
  },
  {
    id: "kotbu",
    name: "Potassium tert-Butoxide (KOtBu)",
    formula: "(CH3)3COK",
    conjugateAcidName: "tert-Butanol (t-BuOH)",
    baseClass: "hydroxide_alkoxide",
    pkaBHPlus: { H2O: 17.0, DMSO: 32.2, MeCN: 33.5 },
    extrapolatedIn: ["H2O", "MeCN"],
    nucleophilicity: "low",
    stericBulk: "bulky",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    alkoxideGroup: "tBu",
    aliases: ["KOtBu", "t-BuOK", "tBuOK", "potassium tert-butoxide", "potassium t-butoxide"],
    notes: "Sterically hindered strong alkoxide (Bordwell DMSO pKa = 32.2); favors E2 Hofmann elimination on alkyl halides and levels in H2O/MeCN.",
  },
  {
    id: "lihmds",
    name: "LiHMDS (Lithium bis(trimethylsilyl)amide)",
    formula: "LiN(Si(CH3)3)2",
    conjugateAcidName: "Hexamethyldisilazane (HMDS)",
    baseClass: "metal_amide",
    pkaBHPlus: { H2O: 25.8, DMSO: 25.8, MeCN: 34.0 },
    extrapolatedIn: ["H2O", "MeCN"],
    nucleophilicity: "non_nucleophilic",
    stericBulk: "bulky",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["LiHMDS", "LHMDS", "NaHMDS", "KHMDS", "LiN(SiMe3)2"],
    notes: "Bulky non-nucleophilic silylamide ideal for selective ketone/beta-dicarbonyl enolization and Wittig ylide generation (typically run in THF; moisture-sensitive).",
  },
  {
    id: "nah",
    name: "Sodium Hydride (NaH)",
    formula: "NaH",
    conjugateAcidName: "Dihydrogen (H2)",
    baseClass: "metal_hydride",
    pkaBHPlus: { H2O: 35.0, DMSO: 35.0, MeCN: 36.0 },
    extrapolatedIn: ["H2O", "MeCN"],
    nucleophilicity: "non_nucleophilic",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: true,
    isIrreversibleHydride: true,
    aliases: ["NaH", "KH", "sodium hydride"],
    notes: "Irreversible H2-evolving non-nucleophilic base for alcohols, amides, carbamates, and indoles in THF; CRITICAL explosion/runaway decomposition hazard in DMSO (and DMF) upon heating!",
  },
  {
    id: "lda",
    name: "LDA (Lithium diisopropylamide)",
    formula: "LiN(CH(CH3)2)2",
    conjugateAcidName: "Diisopropylamine (i-Pr2NH)",
    baseClass: "metal_amide",
    pkaBHPlus: { H2O: 35.7, DMSO: 35.7, MeCN: 42.0 },
    extrapolatedIn: ["H2O", "DMSO", "MeCN"],
    nucleophilicity: "non_nucleophilic",
    stericBulk: "bulky",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: false,
    aliases: ["LDA", "LiNiPr2", "lithium diisopropylamide"],
    notes: "Gold-standard bulky strong base (pKa 35.7) for quantitative kinetic enolization of ketones, esters, amides, and nitriles in THF at -78 °C; incompatible with H2O, DMSO, and MeCN.",
  },
  {
    id: "n_buli",
    name: "n-Butyllithium (n-BuLi)",
    formula: "C4H9Li",
    conjugateAcidName: "n-Butane (C4H10)",
    baseClass: "organolithium",
    pkaBHPlus: { H2O: 50.0, DMSO: 50.0, MeCN: 51.0 },
    extrapolatedIn: ["H2O", "DMSO", "MeCN"],
    nucleophilicity: "extreme",
    stericBulk: "unhindered",
    isHeterogeneousInAprotic: false,
    isIrreversibleHydride: true,
    aliases: ["n-BuLi", "nBuLi", "butyllithium", "n-butyllithium"],
    notes: "Organometallic superbase (pKa ~50) for terminal alkynes, directed ortho-metalation, and Li-halogen exchange in THF/hexanes; extremely nucleophilic toward carbonyls/esters/nitriles and violently destroyed by H2O/DMSO/MeCN.",
  },
];

function normalizeSearchKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9+#-]+/g, " ")
    .trim();
}

/**
 * Looks up a curated organic functional group entry by ID, name, representative compound, or alias.
 */
export function findFunctionalGroupPka(query: string): OrganicFunctionalGroupEntry | undefined {
  const key = normalizeSearchKey(query);
  if (!key) return undefined;

  for (const entry of ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG) {
    if (
      normalizeSearchKey(entry.id) === key ||
      normalizeSearchKey(entry.name) === key ||
      normalizeSearchKey(entry.representativeCompound) === key ||
      entry.aliases.some((alias) => normalizeSearchKey(alias) === key)
    ) {
      return entry;
    }
  }

  for (const entry of ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG) {
    if (
      normalizeSearchKey(entry.name).includes(key) ||
      normalizeSearchKey(entry.representativeCompound).includes(key) ||
      entry.aliases.some((alias) => normalizeSearchKey(alias).includes(key))
    ) {
      return entry;
    }
  }

  return undefined;
}

/**
 * Looks up a curated laboratory base entry by ID, name, formula, or alias.
 */
export function findBasePka(query: string): DeprotonationBaseEntry | undefined {
  const key = normalizeSearchKey(query);
  if (!key) return undefined;

  for (const entry of DEPROTONATION_BASE_CATALOG) {
    if (
      normalizeSearchKey(entry.id) === key ||
      normalizeSearchKey(entry.name) === key ||
      normalizeSearchKey(entry.formula) === key ||
      entry.aliases.some((alias) => normalizeSearchKey(alias) === key)
    ) {
      return entry;
    }
  }

  for (const entry of DEPROTONATION_BASE_CATALOG) {
    if (
      normalizeSearchKey(entry.name).includes(key) ||
      entry.aliases.some((alias) => normalizeSearchKey(alias).includes(key))
    ) {
      return entry;
    }
  }

  return undefined;
}

/**
 * Computes the equilibrium deprotonation fraction:
 *   f_eq = 1 / (1 + 10^(pKa_substrate - pKa_BH+))
 *
 * When pKa_BH+ - pKa_substrate >= 2.0, f_eq >= 1 / 1.01 = 0.990099 (>99% quantitative).
 */
export function computeEquilibriumDeprotonationFraction(
  substratePka: number,
  baseConjugateAcidPka: number
): number {
  if (!Number.isFinite(substratePka) || !Number.isFinite(baseConjugateAcidPka)) {
    throw new RangeError("substratePka and baseConjugateAcidPka must be finite numbers.");
  }
  const deltaPka = substratePka - baseConjugateAcidPka;
  if (deltaPka <= -300) return 1;
  if (deltaPka >= 300) return 0;
  return 1 / (1 + Math.pow(10, deltaPka));
}

/**
 * Computes the exact closed-system stoichiometric equilibrium conversion fraction x in [0, min(1, E)]
 * for HA (1 equiv) + B (E equiv) <-> A- + BH+ solving:
 *   x^2 / ((1 - x) * (E - x)) = K_eq = 10^(pKa_BH+ - pKa_substrate)
 * using an overflow- and cancellation-free Citardauq algebraic formulation.
 */
export function computeClosedSystemDeprotonationFraction(
  substratePka: number,
  baseConjugateAcidPka: number,
  baseEquivalents = 1.0
): number {
  if (!Number.isFinite(substratePka) || !Number.isFinite(baseConjugateAcidPka)) {
    throw new RangeError("substratePka and baseConjugateAcidPka must be finite numbers.");
  }
  if (!Number.isFinite(baseEquivalents) || baseEquivalents <= 0) {
    throw new RangeError("baseEquivalents must be a positive finite number.");
  }

  const E = baseEquivalents;
  const log10K = baseConjugateAcidPka - substratePka;

  if (Math.abs(E - 1.0) < 1e-12) {
    const halfDelta = (substratePka - baseConjugateAcidPka) / 2;
    if (halfDelta <= -300) return 1;
    if (halfDelta >= 300) return 0;
    return 1 / (1 + Math.pow(10, halfDelta));
  }

  if (log10K >= 0) {
    const u = log10K >= 300 ? 0 : Math.pow(10, -log10K);
    const denom = 1 + E + Math.sqrt((1 - E) * (1 - E) + 4 * E * u);
    return Math.min(1, Math.min(E, (2 * E) / denom));
  }

  if (log10K <= -300) return 0;
  const K = Math.pow(10, log10K);
  const sqrtK = Math.sqrt(K);
  const denom = sqrtK * (1 + E) + Math.sqrt(K * (1 - E) * (1 - E) + 4 * E);
  return Math.max(0, Math.min(1, Math.min(E, (2 * E * sqrtK) / denom)));
}

/**
 * Classifies the thermodynamic deprotonation regime from the equilibrium deprotonation fraction.
 */
export function classifyDeprotonationRegime(deprotonationFraction: number): DeprotonationRegime {
  if (deprotonationFraction > 0.99) return "quantitative";
  if (deprotonationFraction >= 0.5) return "substantial_reversible";
  if (deprotonationFraction >= 1e-4) return "catalytic_reversible";
  return "negligible";
}

interface ResolvedSubstrate {
  readonly id: string;
  readonly name: string;
  readonly acidicProton: AcidicProtonType;
  readonly pka: number;
  readonly sensitivities: ReadonlySet<SubstrateIntrinsicSensitivity>;
}

interface ResolvedBase {
  readonly id: string;
  readonly name: string;
  readonly pkaBHPlus: number;
  readonly nucleophilicity: BaseNucleophilicity;
  readonly stericBulk: BaseStericBulk;
  readonly baseClass: BaseChemicalClass;
  readonly isHeterogeneousInAprotic: boolean;
  readonly isIrreversibleHydride: boolean;
  readonly alkoxideGroup?: "Me" | "tBu";
}

function resolveSubstrate(
  substrate: string | CustomSubstrateInput,
  solvent: PkaSolvent
): ResolvedSubstrate {
  if (typeof substrate === "string") {
    const found = findFunctionalGroupPka(substrate);
    if (!found) {
      throw new Error(`Unknown organic functional group query: "${substrate}".`);
    }
    return {
      id: found.id,
      name: found.name,
      acidicProton: found.acidicProton,
      pka: found.pka[solvent],
      sensitivities: new Set(found.intrinsicSensitivities),
    };
  }
  if (!Number.isFinite(substrate.customPka)) {
    throw new RangeError("CustomSubstrateInput.customPka must be a finite number.");
  }
  return {
    id: "custom_substrate",
    name: substrate.name?.trim() || `Custom Substrate (pKa ${substrate.customPka})`,
    acidicProton: substrate.acidicProton ?? "C-H",
    pka: substrate.customPka,
    sensitivities: new Set(substrate.intrinsicSensitivities ?? []),
  };
}

function resolveBase(base: string | CustomBaseInput, solvent: PkaSolvent): ResolvedBase {
  if (typeof base === "string") {
    const found = findBasePka(base);
    if (!found) {
      throw new Error(`Unknown deprotonation base query: "${base}".`);
    }
    return {
      id: found.id,
      name: found.name,
      pkaBHPlus: found.pkaBHPlus[solvent],
      nucleophilicity: found.nucleophilicity,
      stericBulk: found.stericBulk,
      baseClass: found.baseClass,
      isHeterogeneousInAprotic: found.isHeterogeneousInAprotic,
      isIrreversibleHydride: found.isIrreversibleHydride,
      alkoxideGroup: found.alkoxideGroup,
    };
  }
  if (!Number.isFinite(base.customConjugateAcidPka)) {
    throw new RangeError("CustomBaseInput.customConjugateAcidPka must be a finite number.");
  }
  return {
    id: "custom_base",
    name: base.name?.trim() || `Custom Base (pKa(BH+) ${base.customConjugateAcidPka})`,
    pkaBHPlus: base.customConjugateAcidPka,
    nucleophilicity: base.nucleophilicity ?? "low",
    stericBulk: base.stericBulk ?? "moderate",
    baseClass: base.baseClass ?? "tertiary_amine",
    isHeterogeneousInAprotic: base.isHeterogeneousInAprotic ?? false,
    isIrreversibleHydride: base.isIrreversibleHydride ?? false,
  };
}

function buildDeprotonationWarnings(params: {
  solvent: PkaSolvent;
  sub: ResolvedSubstrate;
  base: ResolvedBase;
  deprotonationFraction: number;
  isSolventLeveled: boolean;
  electrophile: ElectrophileContext;
  reactionMode: ReactionDeprotonationMode;
  hasEster: boolean;
  isMethylEster: boolean;
  hasNitrile: boolean;
  hasChiralCenter: boolean;
}): DeprotonationWarning[] {
  const warnings: DeprotonationWarning[] = [];
  const {
    solvent,
    sub,
    base,
    deprotonationFraction,
    isSolventLeveled,
    electrophile,
    reactionMode,
    hasEster,
    isMethylEster,
    hasNitrile,
    hasChiralCenter,
  } = params;
  const solventMeta = SOLVENT_LEVELING_LIMITS[solvent];

  // 1. Process-safety & severe solvent-base incompatibilities
  if (base.isIrreversibleHydride && solvent === "DMSO") {
    warnings.push({
      code: "NAH_DMSO_RUNAWAY_HAZARD",
      severity: "critical",
      category: "process_safety",
      message: `${base.name} in DMSO poses a documented violent exothermic runaway decomposition hazard (dimsyl sodium decomposition above ~40–50 °C).`,
      mitigation: "Replace DMSO with dry THF (or 2-MeTHF), or substitute NaH with Cs2CO3 / KOtBu if compatible.",
    });
  }

  if (
    solvent === "H2O" &&
    (base.baseClass === "organolithium" ||
      base.baseClass === "metal_amide" ||
      base.baseClass === "metal_hydride")
  ) {
    warnings.push({
      code: "ORGANOMETALLIC_PROTIC_QUENCH",
      severity: "critical",
      category: "process_safety",
      message: `${base.name} reacts instantaneously and exothermically with protic H2O (complete base destruction and H2/alkane ignition hazard for NaH/n-BuLi).`,
      mitigation: "Switch to strictly anhydrous aprotic ethereal media (THF, 2-MeTHF, Et2O) under inert N2/Ar.",
    });
  }

  if (
    solvent === "MeCN" &&
    (base.baseClass === "organolithium" ||
      base.baseClass === "metal_amide" ||
      base.baseClass === "metal_hydride")
  ) {
    warnings.push({
      code: "STRONG_BASE_MECN_SOLVENT_ATTACK",
      severity: base.baseClass === "organolithium" || base.id === "lda" ? "critical" : "warning",
      category: "solvent_incompatibility",
      message: `${base.name} deprotonates MeCN (pKa(DMSO) = 31.3) or adds nucleophilically to the nitrile carbon of MeCN, consuming the base and generating cyanomethyl/ketenimine byproducts.`,
      mitigation: "Perform strong amide/organolithium/hydride deprotonations in anhydrous THF instead of MeCN.",
    });
  }

  if (solvent === "DMSO" && (base.baseClass === "organolithium" || base.id === "lda")) {
    warnings.push({
      code: "ORGANOLITHIUM_DMSO_ATTACK",
      severity: "critical",
      category: "solvent_incompatibility",
      message: `${base.name} rapidly deprotonates or attacks DMSO (dimsyl formation at pKa 35.1 / sulfoxide cleavage) rather than cleanly metalating the substrate.`,
      mitigation: "Run LDA and organolithium deprotonations in dry THF or hydrocarbon/ether mixtures at -78 °C to 0 °C.",
    });
  }

  if (isSolventLeveled) {
    warnings.push({
      code: "SOLVENT_LEVELING_EFFECT",
      severity: "warning",
      category: "solvent_incompatibility",
      message: `${base.name} (pKa(BH+) = ${base.pkaBHPlus.toFixed(2)}) exceeds the ${solvent} leveling ceiling (${solventMeta.lyateCeilingPka.toFixed(2)}), leveling active basicity to ${solventMeta.lyateSpecies}.`,
      mitigation: `Switch to a non-acidic ethereal solvent (e.g., THF) if full un-leveled basicity above ${solventMeta.lyateCeilingPka.toFixed(1)} is required.`,
    });
  }

  if (base.isHeterogeneousInAprotic && !solventMeta.isProtic && !base.isIrreversibleHydride) {
    warnings.push({
      code: "HETEROGENEOUS_INORGANIC_BASE_APROTIC",
      severity: "info",
      category: "solvent_incompatibility",
      message: `${base.name} has limited solubility in ${solvent} and operates via solid-liquid phase transfer; kinetics depend strongly on particle size and stirring.`,
      mitigation: "Use finely powdered anhydrous salt with vigorous agitation, or choose Cs2CO3 / homogeneous organic bases (DIPEA, DBU, BEMP) if faster homogeneous kinetics are needed.",
    });
  }

  // 2. Nucleophilic side reactions on substrate functional groups
  if (
    base.nucleophilicity === "extreme" &&
    (hasEster ||
      hasNitrile ||
      sub.sensitivities.has("electrophilic_ketone_aldehyde") ||
      sub.sensitivities.has("nitro_group") ||
      electrophile !== "none")
  ) {
    warnings.push({
      code: "ORGANOLITHIUM_NUCLEOPHILIC_ADDITION",
      severity: "critical",
      category: "nucleophilic_side_reaction",
      message: `${base.name} is an unhindered strong nucleophile that attacks carbonyls, esters, nitriles, nitro groups, or electrophiles via 1,2-addition / substitution instead of selective deprotonation.`,
      mitigation: "Replace n-BuLi with a sterically bulky non-nucleophilic lithium amide (LDA or LiHMDS).",
    });
  }

  if (base.id === "naoh" && hasEster) {
    warnings.push({
      code: "HYDROXIDE_ESTER_SAPONIFICATION",
      severity: "critical",
      category: "nucleophilic_side_reaction",
      message: "Hydroxide (NaOH/KOH) causes irreversible nucleophilic acyl saponification (ester hydrolysis to carboxylate).",
      mitigation: "Use non-hydrolytic anhydrous carbonates (K2CO3, Cs2CO3), hindered amines (DIPEA), or bulky amides/alkoxides (LiHMDS, KOtBu).",
    });
  }

  if (base.alkoxideGroup === "Me" && hasEster && !isMethylEster) {
    warnings.push({
      code: "ALKOXIDE_TRANSESTERIFICATION_SCRAMBLING",
      severity: "warning",
      category: "nucleophilic_side_reaction",
      message: "Sodium methoxide (NaOMe) causes competitive transesterification scrambling on non-methyl esters (-CO2R -> -CO2Me).",
      mitigation: "Match the alkoxide base to the substrate ester alkyl group (e.g., NaOEt for ethyl esters), or use K2CO3, Cs2CO3, NaH, or LiHMDS.",
    });
  }

  // 3. Electrophile trapping / in-situ nucleophilic competition
  if (
    (electrophile === "primary_alkyl_halide" || electrophile === "acyl_chloride_anhydride") &&
    (base.nucleophilicity === "high" || base.nucleophilicity === "moderate") &&
    (base.baseClass === "heteroaromatic_amine" ||
      base.baseClass === "tertiary_amine" ||
      base.baseClass === "amidine_guanidine")
  ) {
    warnings.push({
      code: "AMINE_BASE_N_ALKYLATION_OR_ACYLATION",
      severity: base.nucleophilicity === "high" ? "warning" : "info",
      category: "nucleophilic_side_reaction",
      message: `${base.name} (${base.nucleophilicity} nucleophilicity) can undergo competitive Menshutkin N-alkylation quaternization or N-acylation with ${electrophile.replace(/_/g, " ")}.`,
      mitigation: "Switch to sterically hindered non-nucleophilic DIPEA (Hünig's base), 2,6-lutidine, BEMP, or inorganic K2CO3/Cs2CO3.",
    });
  }

  if (
    electrophile === "secondary_alkyl_halide" &&
    (base.baseClass === "hydroxide_alkoxide" || base.baseClass === "amidine_guanidine")
  ) {
    warnings.push({
      code: "COMPETITIVE_E2_ELIMINATION",
      severity: "warning",
      category: "nucleophilic_side_reaction",
      message: `${base.name} promotes competitive E2 dehydrohalogenation of secondary alkyl halides to alkenes.`,
      mitigation: "Pre-form the substrate anion stoichiometrically before adding the electrophile at low temperature, or use milder Cs2CO3/K2CO3.",
    });
  }

  if (
    electrophile === "michael_acceptor" &&
    (base.id === "dbu" || base.id === "dabco" || base.id === "dmap" || base.id === "naome")
  ) {
    warnings.push({
      code: "NUCLEOPHILIC_CONJUGATE_ADDITION_TO_ACCEPTOR",
      severity: "warning",
      category: "nucleophilic_side_reaction",
      message: `${base.name} adds reversibly/irreversibly to activated Michael acceptors (Morita-Baylis-Hillman or oxa/aza-Michael pathway).`,
      mitigation: "Use non-nucleophilic DIPEA, BEMP, K2CO3, or catalytic LiHMDS/KOtBu.",
    });
  }

  // 4. Carbonyl self-aldol & stereochemical selectivity warnings
  if (
    sub.sensitivities.has("self_aldol_carbonyl") &&
    reactionMode !== "catalytic_reversible" &&
    deprotonationFraction >= 1e-4 &&
    deprotonationFraction <= 0.99
  ) {
    warnings.push({
      code: "INCOMPLETE_ENOLIZATION_SELF_ALDOL_RISK",
      severity: "warning",
      category: "selectivity_side_reaction",
      message: `Reversible partial deprotonation (${(deprotonationFraction * 100).toFixed(2)}%) leaves enolate coexisting with unreacted aldehyde/ketone, driving rapid self-aldol condensation.`,
      mitigation: "Use >= 1.05 equiv of a bulky strong amide base (LDA or LiHMDS in THF at -78 °C) for >99% irreversible kinetic pre-enolization.",
    });
  }

  if (
    hasChiralCenter &&
    (base.pkaBHPlus >= 13.0 ||
      base.baseClass === "amidine_guanidine" ||
      base.baseClass === "hydroxide_alkoxide")
  ) {
    warnings.push({
      code: "CHIRAL_CENTER_EPIMERIZATION_RISK",
      severity: "warning",
      category: "selectivity_side_reaction",
      message: `Strong or reversible homogeneous base (${base.name}) risks alpha-stereocenter epimerization / racemization.`,
      mitigation: "Use sterically hindered mild bases such as 2,6-lutidine, NMM, or DIPEA under controlled low-temperature conditions.",
    });
  }

  return warnings;
}

/**
 * Evaluates thermodynamic proton-transfer equilibrium, deprotonation fraction, solvent leveling,
 * and nucleophilicity / side-reaction warnings for a substrate + base pair in H2O, DMSO, or MeCN.
 */
export function evaluateDeprotonation(
  input: DeprotonationEvaluationInput
): DeprotonationEvaluationResult {
  const solvent = input.solvent;
  if (!(solvent in SOLVENT_LEVELING_LIMITS)) {
    throw new Error(`Unsupported solvent "${String(solvent)}"; expected "H2O", "DMSO", or "MeCN".`);
  }
  const temperatureK = input.temperatureK ?? 298.15;
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError("temperatureK must be a positive finite number.");
  }
  const baseEquivalents = input.baseEquivalents ?? 1.0;

  const sub = resolveSubstrate(input.substrate, solvent);
  const base = resolveBase(input.base, solvent);

  const deltaPka = sub.pka - base.pkaBHPlus;
  const basePkaAdvantage = base.pkaBHPlus - sub.pka;
  const log10Keq = basePkaAdvantage;
  const equilibriumConstantKeq =
    log10Keq >= 300 ? Number.POSITIVE_INFINITY : log10Keq <= -300 ? 0 : Math.pow(10, log10Keq);
  const deltaGkJPerMol = (GAS_CONSTANT_J_PER_MOL_K * temperatureK * LN_10 * deltaPka) / 1000;

  const deprotonationFraction = computeEquilibriumDeprotonationFraction(sub.pka, base.pkaBHPlus);
  const deprotonationPercent = deprotonationFraction * 100;
  const isQuantitativeGt99Pct = deprotonationFraction > 0.99;
  const stoichiometricClosedSystemFraction = computeClosedSystemDeprotonationFraction(
    sub.pka,
    base.pkaBHPlus,
    baseEquivalents
  );
  const regime = classifyDeprotonationRegime(deprotonationFraction);

  const ceiling = SOLVENT_LEVELING_LIMITS[solvent].lyateCeilingPka;
  const isSolventLeveled = base.pkaBHPlus > ceiling;
  const effectiveLeveledBasePka = Math.min(base.pkaBHPlus, ceiling);
  const effectiveLeveledFraction = computeEquilibriumDeprotonationFraction(
    sub.pka,
    effectiveLeveledBasePka
  );

  const warnings = buildDeprotonationWarnings({
    solvent,
    sub,
    base,
    deprotonationFraction,
    isSolventLeveled,
    electrophile: input.electrophilePresent ?? "none",
    reactionMode: input.reactionMode ?? "stoichiometric_predeprotonation",
    hasEster: Boolean(input.hasEsterGroup) || sub.sensitivities.has("ester_acyl_group"),
    isMethylEster: Boolean(input.isMethylEster),
    hasNitrile: Boolean(input.hasNitrileGroup) || sub.sensitivities.has("nitrile_group"),
    hasChiralCenter: Boolean(input.hasBaseSensitiveChiralCenter),
  });

  const hasCriticalHazard = warnings.some((w) => w.severity === "critical");

  return {
    solvent,
    substrateId: sub.id,
    substrateName: sub.name,
    acidicProton: sub.acidicProton,
    substratePka: sub.pka,
    baseId: base.id,
    baseName: base.name,
    baseConjugateAcidPka: base.pkaBHPlus,
    deltaPka,
    basePkaAdvantage,
    log10Keq,
    equilibriumConstantKeq,
    deltaGkJPerMol,
    deprotonationFraction,
    deprotonationPercent,
    isQuantitativeGt99Pct,
    stoichiometricClosedSystemFraction,
    regime,
    isSolventLeveled,
    effectiveLeveledBasePka,
    effectiveLeveledFraction,
    nucleophilicity: base.nucleophilicity,
    stericBulk: base.stericBulk,
    warnings,
    hasCriticalHazard,
  };
}

function scoreCandidateBase(
  evalResult: DeprotonationEvaluationResult,
  target: BaseSelectionTarget,
  requireNonNucleophilic: boolean
): { score: number; isRecommended: boolean; rationale: string } {
  let score = 0;
  const adv = evalResult.basePkaAdvantage;
  const frac = evalResult.deprotonationFraction;

  if (target === "quantitative" || target === "mild_selective") {
    if (frac > 0.99) {
      // Ideal quantitative window: +2.0 to +6.0 pKa units above substrate (avoids superbase overkill)
      const idealExcess = target === "mild_selective" ? 2.8 : 3.8;
      const excessPenaltyCoef = target === "mild_selective" ? 3.2 : 1.8;
      const distance = Math.max(0, adv - idealExcess);
      score = 100 - Math.min(40, distance * excessPenaltyCoef);
    } else if (frac >= 0.5) {
      score = 45 + (frac - 0.5) * 40;
    } else {
      score = Math.max(0, frac * 40);
    }
  } else {
    // "catalytic_reversible": optimal steady-state catalytic window is 0.1% .. 50% (adv in [-3.0, 0.0])
    if (frac >= 1e-3 && frac <= 0.5) {
      const centerAdv = -1.2;
      score = 100 - Math.min(25, Math.abs(adv - centerAdv) * 10);
    } else if (frac > 0.5 && frac <= 0.99) {
      score = 72 - (frac - 0.5) * 30;
    } else if (frac >= 1e-4 && frac < 1e-3) {
      score = 55;
    } else if (frac > 0.99) {
      score = Math.max(10, 40 - (adv - 2) * 3);
    } else {
      score = 5;
    }
  }

  if (requireNonNucleophilic) {
    if (evalResult.nucleophilicity === "extreme") score -= 50;
    else if (evalResult.nucleophilicity === "high") score -= 35;
    else if (evalResult.nucleophilicity === "moderate") score -= 18;
    else if (evalResult.nucleophilicity === "non_nucleophilic") score += 4;
  } else {
    if (evalResult.nucleophilicity === "extreme") score -= 20;
    else if (evalResult.nucleophilicity === "high") score -= 8;
    else if (evalResult.nucleophilicity === "non_nucleophilic") score += 2;
  }

  for (const w of evalResult.warnings) {
    if (w.severity === "critical") score -= 65;
    else if (w.severity === "warning") score -= 20;
    else score -= 3;
  }

  const clampedScore = Math.max(0, Math.min(100, Number(score.toFixed(2))));

  const meetsRegime =
    target === "catalytic_reversible"
      ? evalResult.regime === "catalytic_reversible"
      : evalResult.isQuantitativeGt99Pct;

  const isRecommended =
    meetsRegime &&
    !evalResult.hasCriticalHazard &&
    (!requireNonNucleophilic ||
      evalResult.nucleophilicity === "non_nucleophilic" ||
      evalResult.nucleophilicity === "low");

  const pctStr =
    evalResult.deprotonationPercent >= 99.99
      ? ">99.99%"
      : `${evalResult.deprotonationPercent.toFixed(2)}%`;

  const rationale = evalResult.hasCriticalHazard
    ? `Rejected due to critical hazard/incompatibility (${evalResult.warnings
        .filter((w) => w.severity === "critical")
        .map((w) => w.code)
        .join(", ")}).`
    : `${pctStr} equilibrium deprotonation (${evalResult.regime}, Delta pKa advantage ${
        adv >= 0 ? "+" : ""
      }${adv.toFixed(2)} in ${evalResult.solvent}, ${evalResult.nucleophilicity} nucleophilicity).`;

  return { score: clampedScore, isRecommended, rationale };
}

/**
 * Ranks all 22 curated bases for a given substrate, solvent, and synthetic reaction context,
 * returning the mildest, most selective, solvent-compatible base recommendations.
 */
export function recommendBasesForSubstrate(options: BaseSelectorOptions): BaseSelectionReport {
  const target = options.target ?? "quantitative";
  const requireNonNucleophilic = Boolean(options.requireNonNucleophilic);
  const maxResults = Math.max(1, options.maxResults ?? 5);
  const reactionMode: ReactionDeprotonationMode =
    options.reactionMode ??
    (target === "catalytic_reversible"
      ? "catalytic_reversible"
      : "stoichiometric_predeprotonation");

  const sub = resolveSubstrate(options.substrate, options.solvent);

  const rawScored = DEPROTONATION_BASE_CATALOG.map((baseEntry) => {
    const evaluation = evaluateDeprotonation({
      substrate: options.substrate,
      base: baseEntry.id,
      solvent: options.solvent,
      electrophilePresent: options.electrophilePresent,
      reactionMode,
      hasEsterGroup: options.hasEsterGroup,
      isMethylEster: options.isMethylEster,
      hasNitrileGroup: options.hasNitrileGroup,
      hasBaseSensitiveChiralCenter: options.hasBaseSensitiveChiralCenter,
    });
    const { score, isRecommended, rationale } = scoreCandidateBase(
      evaluation,
      target,
      requireNonNucleophilic
    );
    return { score, isRecommended, rationale, evaluation };
  });

  rawScored.sort((a, b) => {
    if (a.isRecommended !== b.isRecommended) return a.isRecommended ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return Math.abs(a.evaluation.basePkaAdvantage) - Math.abs(b.evaluation.basePkaAdvantage);
  });

  const allCandidates: RankedBaseRecommendation[] = rawScored.map((item, idx) => ({
    rank: idx + 1,
    suitabilityScore: item.score,
    isRecommended: item.isRecommended,
    rationale: item.rationale,
    evaluation: item.evaluation,
  }));

  return {
    solvent: options.solvent,
    target,
    substrateId: sub.id,
    substrateName: sub.name,
    substratePka: sub.pka,
    topRecommendations: allCandidates.slice(0, maxResults),
    allCandidates,
  };
}

/**
 * Compares a substrate's pKa shifts across H2O, DMSO, and MeCN (and optionally evaluates a specific
 * base across all three solvents to expose protic-to-aprotic equilibrium inversions).
 */
export function compareSolventPkaShift(
  substrateQuery: string,
  baseQuery?: string
): SolventPkaShiftReport {
  const foundSub = findFunctionalGroupPka(substrateQuery);
  if (!foundSub) {
    throw new Error(`Unknown organic functional group query: "${substrateQuery}".`);
  }

  let baseComparisonBySolvent: Record<PkaSolvent, DeprotonationEvaluationResult> | undefined;
  if (baseQuery !== undefined) {
    const solvents: readonly PkaSolvent[] = ["H2O", "DMSO", "MeCN"];
    const record = {} as Record<PkaSolvent, DeprotonationEvaluationResult>;
    for (const s of solvents) {
      record[s] = evaluateDeprotonation({
        substrate: foundSub.id,
        base: baseQuery,
        solvent: s,
      });
    }
    baseComparisonBySolvent = record;
  }

  return {
    substrateId: foundSub.id,
    substrateName: foundSub.name,
    acidicProton: foundSub.acidicProton,
    pkaBySolvent: foundSub.pka,
    dmsoMinusH2OShift: Number((foundSub.pka.DMSO - foundSub.pka.H2O).toFixed(2)),
    mecnMinusDmsoShift: Number((foundSub.pka.MeCN - foundSub.pka.DMSO).toFixed(2)),
    mecnMinusH2OShift: Number((foundSub.pka.MeCN - foundSub.pka.H2O).toFixed(2)),
    baseComparisonBySolvent,
  };
}
