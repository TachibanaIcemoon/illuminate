/**
 * Greene's Protecting Group Orthogonality & Cleavage Survival Matrix Engine.
 *
 * Curates 28 canonical protecting groups across 12 standard laboratory reagent
 * cleavage & synthetic reaction conditions (based on Wuts & Greene, *Greene's
 * Protective Groups in Organic Synthesis*), providing:
 * - Deterministic lookup of cleavage outcomes (`cleaved | partial | stable`) and
 *   mechanistic modes (`selective_deprotection | destructive_reaction | partial_lability | inert`)
 * - Selective deprotection & collateral conflict risk auditing on polyfunctional molecules
 * - Reaction-step condition survival auditing (e.g., `LiAlH4`, `n-BuLi`, `H2/Pd-C`)
 * - Pairwise bidirectional vs unidirectional (sequentially tuned) orthogonality classification
 * - Exact conflict-free multi-step sequential deprotection order planning via monotone spectator peeling
 * - GitHub-Flavored Markdown survival matrix generation for ELN protocols
 */

export type ProtectedFunctionalGroupClass =
  | "alcohol"
  | "diol"
  | "carbonyl"
  | "amine"
  | "carboxylic_acid";

export type ProtectingGroupId =
  | "TMS"
  | "TES"
  | "TBS"
  | "TIPS"
  | "TBDPS"
  | "Bn"
  | "PMB"
  | "Tr"
  | "MOM"
  | "THP"
  | "SEM"
  | "Ac"
  | "Bz"
  | "Piv"
  | "Acetonide"
  | "1,3-Dioxolane"
  | "Boc"
  | "Fmoc"
  | "Cbz"
  | "Alloc"
  | "Teoc"
  | "Ts"
  | "Ns"
  | "Me ester"
  | "tBu ester"
  | "TMSE"
  | "Bn ester"
  | "Allyl ester";

export type ReagentConditionId =
  | "TFA"
  | "AcOH/THF/H2O"
  | "TBAF"
  | "H2/Pd-C"
  | "K2CO3/MeOH"
  | "LiOH/THF/H2O"
  | "Piperidine"
  | "DDQ"
  | "Pd(PPh3)4/PhSiH3"
  | "PhSH/K2CO3"
  | "LiAlH4"
  | "n-BuLi";

export type ReagentMechanismCategory =
  | "bronsted_acid"
  | "fluoride_desilylation"
  | "hydrogenolysis"
  | "basic_solvolysis_saponification"
  | "amine_beta_elimination"
  | "oxidative_set"
  | "palladium_pi_allyl"
  | "thiolate_snar"
  | "hydride_reduction"
  | "organometallic_base_nucleophile";

/**
 * Greene survival status under a standard reagent condition:
 * - `"cleaved"`: Group does not survive (>80–99% removed or chemically altered).
 * - `"partial"`: Marginal survival (10–80% cleavage, sluggish hydrolysis, acyl/silyl
 *   migration, transesterification, or stoichiometric base consumption).
 * - `"stable"`: Orthogonal survival (<5% loss under standard reaction exposure).
 */
export type SurvivalOutcome = "cleaved" | "partial" | "stable";

/**
 * Distinguishes clean liberation of the parent functional group from destructive
 * functional-group transformations (e.g., `LiAlH4` reducing `Me ester` to `RCH2OH`,
 * or `H2/Pd-C` saturating `Alloc` to an uncleavable propyl carbamate).
 */
export type CleavageMode =
  | "selective_deprotection"
  | "destructive_reaction"
  | "partial_lability"
  | "inert";

export interface MatrixCellSpec {
  readonly outcome: SurvivalOutcome;
  readonly cleavageMode: CleavageMode;
  readonly note: string;
}

export interface CleavageInteractionCell extends MatrixCellSpec {
  readonly groupId: ProtectingGroupId;
  readonly conditionId: ReagentConditionId;
}

export interface ProtectingGroupEntry {
  readonly id: ProtectingGroupId;
  readonly fullName: string;
  readonly structuralFormula: string;
  readonly functionalGroupClass: ProtectedFunctionalGroupClass;
  /** Net mass shift (Da) relative to the unprotected parent functional group. */
  readonly molecularWeightDeltaDa: number;
  readonly aliases: ReadonlyArray<string>;
  readonly primaryDeprotectionConditions: ReadonlyArray<string>;
  readonly canonicalInstallation: string;
  readonly matrix: Readonly<Record<ReagentConditionId, MatrixCellSpec>>;
}

export interface ReagentConditionEntry {
  readonly id: ReagentConditionId;
  readonly label: string;
  readonly standardProtocol: string;
  readonly mechanismCategory: ReagentMechanismCategory;
  readonly aliases: ReadonlyArray<string>;
  readonly chemoselectivityNotes: string;
}

export type ConflictSeverity = "critical" | "moderate";

export interface ConflictRiskItem {
  readonly conditionId: ReagentConditionId;
  readonly affectedGroupId: ProtectingGroupId;
  readonly role: "target_to_remove" | "spectator_to_retain";
  readonly severity: ConflictSeverity;
  readonly outcome: SurvivalOutcome;
  readonly cleavageMode: CleavageMode;
  readonly explanation: string;
}

export type ConditionSelectivityClassification =
  | "orthogonal_selective"
  | "caution_partial_risk"
  | "conflict_non_selective"
  | "ineffective_or_destructive";

export interface ConditionAuditEvaluation {
  readonly conditionId: ReagentConditionId;
  readonly protocol: string;
  readonly classification: ConditionSelectivityClassification;
  /** Deterministic score in `[0, 100]`; `100` indicates crisp orthogonal selectivity. */
  readonly selectivityScore: number;
  readonly targetsCleanlyRemoved: ReadonlyArray<ProtectingGroupId>;
  readonly targetsIncompleteOrFailed: ReadonlyArray<ProtectingGroupId>;
  readonly spectatorsCleanlyRetained: ReadonlyArray<ProtectingGroupId>;
  readonly spectatorsPartialRisk: ReadonlyArray<ProtectingGroupId>;
  readonly spectatorsCollaterallyCleaved: ReadonlyArray<ProtectingGroupId>;
  readonly conflicts: ReadonlyArray<ConflictRiskItem>;
}

export interface SelectiveDeprotectionAuditInput {
  readonly targetGroupsToRemove: ReadonlyArray<string>;
  readonly spectatorGroupsToRetain?: ReadonlyArray<string>;
  readonly candidateConditions?: ReadonlyArray<string>;
}

export interface SelectiveDeprotectionAuditResult {
  readonly targetGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly spectatorGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly isOrthogonalSolutionAvailable: boolean;
  readonly recommendedConditionIds: ReadonlyArray<ReagentConditionId>;
  readonly cautionFallbackConditionIds: ReadonlyArray<ReagentConditionId>;
  readonly evaluations: ReadonlyArray<ConditionAuditEvaluation>;
}

export interface ConditionSurvivalAuditInput {
  readonly condition: string;
  readonly presentGroups: ReadonlyArray<string>;
}

export interface GroupSurvivalDetail {
  readonly groupId: ProtectingGroupId;
  readonly functionalGroupClass: ProtectedFunctionalGroupClass;
  readonly outcome: SurvivalOutcome;
  readonly cleavageMode: CleavageMode;
  readonly note: string;
}

export interface ConditionSurvivalAuditResult {
  readonly conditionId: ReagentConditionId;
  readonly standardProtocol: string;
  readonly isFullyCompatible: boolean;
  readonly hasSevereConflict: boolean;
  readonly stableGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly partialRiskGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly cleavedOrDestroyedGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly details: ReadonlyArray<GroupSurvivalDetail>;
  readonly conflictWarnings: ReadonlyArray<string>;
}

export type PairwiseOrthogonalityClass =
  | "mutually_orthogonal"
  | "unidirectionally_selective"
  | "non_orthogonal";

export interface PairwiseOrthogonalityResult {
  readonly groupA: ProtectingGroupId;
  readonly groupB: ProtectingGroupId;
  readonly classification: PairwiseOrthogonalityClass;
  /** Conditions that cleanly deprotect `groupA` while `groupB` remains `"stable"`. */
  readonly removeAWhileRetainingB: ReadonlyArray<ReagentConditionId>;
  /** Conditions that cleanly deprotect `groupB` while `groupA` remains `"stable"`. */
  readonly removeBWhileRetainingA: ReadonlyArray<ReagentConditionId>;
  readonly summary: string;
}

export interface DeprotectionSequenceStep {
  readonly stepNumber: number;
  readonly targetGroupId: ProtectingGroupId;
  readonly conditionId: ReagentConditionId;
  readonly standardProtocol: string;
  readonly retainedSpectatorGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly note: string;
}

export interface DeprotectionSequencePlanInput {
  readonly groups: ReadonlyArray<string>;
  /**
   * When `true`, validates only the exact removal sequence supplied in `groups`.
   * When `false` (default), searches all valid conflict-free removal permutations.
   */
  readonly enforceInputOrder?: boolean;
}

export interface DeprotectionSequencePlan {
  readonly requestedGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly enforceInputOrder: boolean;
  readonly feasible: boolean;
  readonly steps: ReadonlyArray<DeprotectionSequenceStep>;
  readonly unresolvableGroupIds: ReadonlyArray<ProtectingGroupId>;
  readonly summary: string;
}

function inert(note = "Survives intact under standard conditions."): MatrixCellSpec {
  return { outcome: "stable", cleavageMode: "inert", note };
}

function deprotect(note: string): MatrixCellSpec {
  return { outcome: "cleaved", cleavageMode: "selective_deprotection", note };
}

function partial(note: string): MatrixCellSpec {
  return { outcome: "partial", cleavageMode: "partial_lability", note };
}

function destructive(note: string): MatrixCellSpec {
  return { outcome: "cleaved", cleavageMode: "destructive_reaction", note };
}

/**
 * Curated 12 standard deprotection & synthetic reaction conditions.
 */
export const REAGENT_CONDITIONS: ReadonlyArray<ReagentConditionEntry> = [
  {
    id: "TFA",
    label: "TFA / CH2Cl2",
    standardProtocol: "20–50% CF3CO2H in CH2Cl2, rt, 0.5–2 h",
    mechanismCategory: "bronsted_acid",
    aliases: ["CF3COOH", "CF3CO2H", "TFA/DCM", "TFA/CH2Cl2", "trifluoroacetic acid"],
    chemoselectivityNotes:
      "Strong Brønsted acidolysis; cleaves Boc, tBu ester, Tr, THP, MOM, Acetonide, PMB, TMS, TES, TBS, Teoc, TMSE while sparing Fmoc, Cbz, Alloc, TBDPS, Bn, Ac, Bz, Piv, Me/Bn/Allyl esters.",
  },
  {
    id: "AcOH/THF/H2O",
    label: "AcOH / THF / H2O (3:1:1)",
    standardProtocol: "AcOH / THF / H2O (3:1:1 v/v/v), rt, 1–6 h",
    mechanismCategory: "bronsted_acid",
    aliases: ["AcOH", "aqueous AcOH", "80% AcOH", "AcOH-THF-H2O"],
    chemoselectivityNotes:
      "Mild weak-acid hydrolysis; selectively cleaves TMS, TES, THP, Tr, and Acetonide while leaving Boc, tBu ester, MOM, PMB, TIPS, and TBDPS intact.",
  },
  {
    id: "TBAF",
    label: "TBAF / THF",
    standardProtocol: "1.0 M Bu4NF in THF, rt, 0.5–2 h",
    mechanismCategory: "fluoride_desilylation",
    aliases: ["Bu4NF", "n-Bu4NF", "TBAF/THF", "tetrabutylammonium fluoride"],
    chemoselectivityNotes:
      "Fluoride desilylation (TMS, TES, TBS, TIPS, TBDPS) and β-silyl elimination (TMSE, Teoc); unbuffered basic fluoride in aprotic THF also cleaves Fmoc via E1cb deprotonation.",
  },
  {
    id: "H2/Pd-C",
    label: "H2, 10% Pd/C",
    standardProtocol: "H2 (1 atm), 10 wt% Pd/C, MeOH or EtOAc, rt, 1–12 h",
    mechanismCategory: "hydrogenolysis",
    aliases: ["H2/Pd/C", "Pd/C, H2", "Pd-C/H2", "hydrogenolysis", "H2 Pd-C"],
    chemoselectivityNotes:
      "Catalytic hydrogenolysis of Cbz, Bn, PMB, Tr, and Bn ester; caution: destructively saturates Alloc/Allyl ester alkenes to propyl groups and reduces Ns nitroarene to aniline.",
  },
  {
    id: "K2CO3/MeOH",
    label: "K2CO3 / MeOH",
    standardProtocol: "K2CO3 (1–2 eq) in anhydrous MeOH, rt, 0.5–3 h",
    mechanismCategory: "basic_solvolysis_saponification",
    aliases: ["K2CO3 in MeOH", "methanolysis", "K2CO3, MeOH"],
    chemoselectivityNotes:
      "Mild basic transesterification; cleaves Ac and Bz alcohol esters, TMS ethers, and Fmoc while sparing sterically hindered Piv, Boc, Cbz, TBS/TIPS/TBDPS, and Me/tBu esters.",
  },
  {
    id: "LiOH/THF/H2O",
    label: "LiOH / THF–H2O",
    standardProtocol: "LiOH·H2O (2–4 eq) in THF/MeOH/H2O (3:1:1), rt, 2–12 h",
    mechanismCategory: "basic_solvolysis_saponification",
    aliases: ["LiOH", "NaOH/THF/H2O", "aqueous LiOH", "saponification"],
    chemoselectivityNotes:
      "Aqueous hydroxide saponification; hydrolyzes Me/Bn/Allyl/TMSE carboxylic esters, Ac/Bz alcohol esters, TMS, and Fmoc while sparing tBu ester, Boc, Cbz, Alloc, TIPS, and alkyl ethers.",
  },
  {
    id: "Piperidine",
    label: "20% Piperidine / DMF",
    standardProtocol: "20% v/v Piperidine in DMF, rt, 15–30 min",
    mechanismCategory: "amine_beta_elimination",
    aliases: ["piperidine/DMF", "20% piperidine", "piperidine in DMF"],
    chemoselectivityNotes:
      "Canonical SPPS E1cb β-elimination reagent with dibenzofulvene scavenging; selectively cleaves Fmoc while leaving Boc, Cbz, Alloc, Teoc, Ns, Ts, tBu/Me/Bn/Allyl/TMSE esters, and TBS/TIPS/TBDPS untouched.",
  },
  {
    id: "DDQ",
    label: "DDQ / CH2Cl2–H2O",
    standardProtocol: "DDQ (1.2–1.5 eq) in CH2Cl2/H2O (18:1), rt, 1–3 h",
    mechanismCategory: "oxidative_set",
    aliases: ["DDQ/DCM/H2O", "2,3-dichloro-5,6-dicyano-1,4-benzoquinone"],
    chemoselectivityNotes:
      "Single-electron oxidative benzylic cleavage; selectively removes electron-rich PMB ethers in the presence of unactivated Bn ethers, silyl ethers (TBS/TIPS/TBDPS), esters, and carbamates.",
  },
  {
    id: "Pd(PPh3)4/PhSiH3",
    label: "Pd(PPh3)4 / PhSiH3",
    standardProtocol: "Pd(PPh3)4 (5 mol%), PhSiH3 (2 eq), CH2Cl2, rt, 0.5–2 h",
    mechanismCategory: "palladium_pi_allyl",
    aliases: ["Pd(0)", "Pd(PPh3)4", "Tsuji-Trost deallylation", "Pd(PPh3)4/morpholine"],
    chemoselectivityNotes:
      "Neutral Tsuji-Trost Pd(0) π-allyl transfer with phenylsilane scavenger; selectively cleaves Alloc and Allyl ester with full orthogonality toward Fmoc, Boc, Cbz, PMB, Bn, and silyl ethers.",
  },
  {
    id: "PhSH/K2CO3",
    label: "PhSH / K2CO3 / DMF",
    standardProtocol: "PhSH (2–3 eq), K2CO3 (3 eq) in DMF, rt, 1–3 h",
    mechanismCategory: "thiolate_snar",
    aliases: ["thiophenol/K2CO3", "Fukuyama nosyl cleavage", "PhSH, K2CO3"],
    chemoselectivityNotes:
      "Fukuyama Meisenheimer SnAr cleavage; selectively removes 2-/4-Ns (nosyl) sulfonamides while leaving Ts sulfonamides, Boc, Cbz, Alloc, Teoc, silyl ethers, and carboxylic esters intact.",
  },
  {
    id: "LiAlH4",
    label: "LiAlH4 / THF",
    standardProtocol: "LiAlH4 (1.5–3 eq) in anhydrous THF, 0 °C to rt, 1–4 h",
    mechanismCategory: "hydride_reduction",
    aliases: ["LAH", "LiAlH4/THF", "lithium aluminum hydride"],
    chemoselectivityNotes:
      "Strong complex metal hydride; reductively deprotects hindered alcohol esters (Ac, Bz, Piv -> ROH), spares alkyl/benzylic/acetal/TBS/TIPS ethers and Ts, but destructively reduces carboxylic esters to RCH2OH and carbamates to RNH-Me.",
  },
  {
    id: "n-BuLi",
    label: "n-BuLi / THF (-78 °C)",
    standardProtocol: "n-BuLi (1.6–2.5 M in hexanes), THF, -78 °C, 0.25–1 h",
    mechanismCategory: "organometallic_base_nucleophile",
    aliases: ["BuLi", "nBuLi", "n-butyllithium"],
    chemoselectivityNotes:
      "Strong organolithium base/nucleophile; tolerated by TBS, TIPS, TBDPS, TES, Bn, PMB, Tr, MOM, THP, SEM, Acetonide, 1,3-Dioxolane, and Ts at -78 °C, but attacks all esters, Fmoc, Cbz, Alloc, and Ns.",
  },
];

/**
 * Curated 28 Greene protecting groups across all 12 standard reagent conditions.
 */
export const PROTECTING_GROUPS: ReadonlyArray<ProtectingGroupEntry> = [
  {
    id: "TMS",
    fullName: "Trimethylsilyl ether",
    structuralFormula: "RO-SiMe3",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 72.18,
    aliases: ["trimethylsilyl", "-OTMS", "OTMS"],
    primaryDeprotectionConditions: ["AcOH/THF/H2O", "TBAF", "K2CO3/MeOH", "TFA"],
    canonicalInstallation: "TMSCl, Et3N or Imidazole, CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: deprotect("Instantaneous acidolysis of unhindered Si-O bond."),
      "AcOH/THF/H2O": deprotect("Rapid mild-acid hydrolysis at rt."),
      TBAF: deprotect("Instantaneous fluoride desilylation."),
      "H2/Pd-C": partial("Prone to protic methanolysis on Pd/C surfaces."),
      "K2CO3/MeOH": deprotect("Rapid basic methanolysis at rt."),
      "LiOH/THF/H2O": deprotect("Rapid aqueous basic hydrolysis."),
      Piperidine: partial("Susceptible to cleavage by nucleophilic secondary amine and trace H2O."),
      DDQ: partial("Partially hydrolyzed in wet CH2Cl2/H2O DDQ medium."),
      "Pd(PPh3)4/PhSiH3": inert("Survives anhydrous neutral Pd(0)/PhSiH3."),
      "PhSH/K2CO3": partial("Partially cleaved under basic polar DMF conditions."),
      LiAlH4: deprotect("Unhindered TMS ethers are cleaved by LiAlH4 to liberate ROH."),
      "n-BuLi": partial("Susceptible to nucleophilic Si attack (BuSiMe3 extrusion) by n-BuLi."),
    },
  },
  {
    id: "TES",
    fullName: "Triethylsilyl ether",
    structuralFormula: "RO-SiEt3",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 114.26,
    aliases: ["triethylsilyl", "-OTES", "OTES"],
    primaryDeprotectionConditions: ["AcOH/THF/H2O", "TBAF", "TFA"],
    canonicalInstallation: "TESCl or TESOTf, Imidazole or 2,6-Lutidine, CH2Cl2, 0 °C",
    matrix: {
      TFA: deprotect("Rapid Brønsted acidolysis."),
      "AcOH/THF/H2O": deprotect("Clean selective hydrolysis (10–100x faster than TBS; spares TIPS/TBDPS/Boc)."),
      TBAF: deprotect("Rapid fluoride desilylation."),
      "H2/Pd-C": inert("Survives neutral hydrogenolysis in acid-free EtOAc/MeOH."),
      "K2CO3/MeOH": partial("Primary TES ethers undergo sluggish methanolysis in K2CO3/MeOH."),
      "LiOH/THF/H2O": partial("Gradual hydrolysis in aqueous hydroxide."),
      Piperidine: inert(),
      DDQ: partial("Primary TES ethers may partially hydrolyze in biphasic DDQ/H2O."),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert("Survives LiAlH4 in THF at 0 °C to rt."),
      "n-BuLi": inert("Stable to n-BuLi at -78 °C."),
    },
  },
  {
    id: "TBS",
    fullName: "tert-Butyldimethylsilyl ether",
    structuralFormula: "RO-SiMe2tBu",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 114.26,
    aliases: ["TBDMS", "t-butyldimethylsilyl", "-OTBS", "OTBS", "OTBDMS"],
    primaryDeprotectionConditions: ["TBAF", "TFA"],
    canonicalInstallation: "TBSCl, Imidazole, DMF or TBSOTf, 2,6-Lutidine, CH2Cl2",
    matrix: {
      TFA: deprotect("Cleaved by 20–50% TFA in CH2Cl2 at rt (primary > secondary TBS)."),
      "AcOH/THF/H2O": partial("Primary TBS ethers slowly hydrolyze over prolonged exposure (6–24 h); secondary TBS mostly survives short runs."),
      TBAF: deprotect("Canonical quantitative fluoride desilylation at rt."),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert("Orthogonal to Ac/Bz ester methanolysis."),
      "LiOH/THF/H2O": inert("Survives rt aqueous ester saponification."),
      Piperidine: inert("Orthogonal to Fmoc removal."),
      DDQ: inert("Orthogonal to PMB oxidative cleavage."),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Alloc/Allyl cleavage."),
      "PhSH/K2CO3": inert("Orthogonal to Ns cleavage."),
      LiAlH4: inert("Survives LiAlH4 in THF at 0 °C to rt (cleaves only upon prolonged reflux)."),
      "n-BuLi": inert("Stable to n-BuLi at -78 °C (avoid warming with adjacent carbanions to prevent retro-Brook migration)."),
    },
  },
  {
    id: "TIPS",
    fullName: "Triisopropylsilyl ether",
    structuralFormula: "RO-Si(iPr)3",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 156.34,
    aliases: ["triisopropylsilyl", "-OTIPS", "OTIPS"],
    primaryDeprotectionConditions: ["TBAF"],
    canonicalInstallation: "TIPSOTf, 2,6-Lutidine, CH2Cl2, 0 °C or TIPSCl, Imidazole, DMF",
    matrix: {
      TFA: partial("More acid-resistant than TBS, but 50% TFA/CH2Cl2 causes partial cleavage over 1–2 h."),
      "AcOH/THF/H2O": inert("Completely stable to mild AcOH (orthogonal to TES, THP, Tr, Acetonide)."),
      TBAF: deprotect("Cleanly desilylated by 1 M TBAF in THF at rt."),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert("Resistant to LiAlH4 reduction."),
      "n-BuLi": inert("Sterically shielded against n-BuLi at -78 °C."),
    },
  },
  {
    id: "TBDPS",
    fullName: "tert-Butyldiphenylsilyl ether",
    structuralFormula: "RO-SiPh2tBu",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 238.40,
    aliases: ["t-butyldiphenylsilyl", "-OTBDPS", "OTBDPS"],
    primaryDeprotectionConditions: ["TBAF"],
    canonicalInstallation: "TBDPSCl, Imidazole, DMF or CH2Cl2, rt",
    matrix: {
      TFA: inert("~100–250x more acid-stable than TBS; survives standard TFA Boc/tBu cleavage."),
      "AcOH/THF/H2O": inert(),
      TBAF: deprotect("Cleanly cleaved by 1 M TBAF in THF at rt."),
      "H2/Pd-C": inert("Survives 1 atm H2 over Pd/C (orthogonal to Bn and Cbz)."),
      "K2CO3/MeOH": inert("Survives mild rt K2CO3/MeOH."),
      "LiOH/THF/H2O": partial("Prolonged exposure to aqueous hydroxide can slowly cleave primary TBDPS ethers."),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: partial("Susceptible to partial Si-O cleavage by LiAlH4 in THF at rt."),
      "n-BuLi": inert("Survives n-BuLi in THF at -78 °C."),
    },
  },
  {
    id: "Bn",
    fullName: "Benzyl ether",
    structuralFormula: "RO-CH2Ph",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 90.12,
    aliases: ["benzyl", "benzyl ether", "-OBn", "OBn"],
    primaryDeprotectionConditions: ["H2/Pd-C"],
    canonicalInstallation: "BnBr, NaH, TBAI (cat.), THF or DMF, 0 °C to rt",
    matrix: {
      TFA: inert("Survives TFA at rt (requires BCl3, TMSI, or HBr to cleave acidolytically)."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert(),
      "H2/Pd-C": deprotect("Canonical neutral hydrogenolysis yielding ROH + toluene."),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: inert("Unactivated benzyl ethers survive rt DDQ (orthogonal to PMB)."),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert("Completely inert to LiAlH4."),
      "n-BuLi": inert("Survives n-BuLi at -78 °C ([1,2]-Wittig rearrangement requires warming with strong base)."),
    },
  },
  {
    id: "PMB",
    fullName: "p-Methoxybenzyl ether",
    structuralFormula: "RO-CH2C6H4-4-OMe",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 120.15,
    aliases: ["MPM", "4-methoxybenzyl", "para-methoxybenzyl", "-OPMB", "OPMB"],
    primaryDeprotectionConditions: ["DDQ", "TFA", "H2/Pd-C"],
    canonicalInstallation: "PMBCl, NaH, DMF or PMB-OC(=NH)CCl3, CSA (cat.), CH2Cl2",
    matrix: {
      TFA: deprotect("Rapid acidolysis via stabilized p-methoxybenzyl carbocation."),
      "AcOH/THF/H2O": inert("Survives mild weak-acid hydrolysis at rt."),
      TBAF: inert(),
      "H2/Pd-C": deprotect("Hydrogenolyzed over 10% Pd/C under H2."),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: deprotect("Canonical selective oxidative cleavage to ROH + p-anisaldehyde."),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert(),
      "n-BuLi": inert("Stable at -78 °C."),
    },
  },
  {
    id: "Tr",
    fullName: "Trityl (Triphenylmethyl) ether",
    structuralFormula: "RO-CPh3",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 242.32,
    aliases: ["Trt", "trityl", "triphenylmethyl", "-OTr", "OTr", "-OTrt"],
    primaryDeprotectionConditions: ["AcOH/THF/H2O", "TFA", "H2/Pd-C"],
    canonicalInstallation: "TrCl, Pyridine or Et3N, DMAP (cat.), CH2Cl2, rt (selective for primary OH)",
    matrix: {
      TFA: deprotect("Instantaneous detritylation in TFA/CH2Cl2 (add Et3SiH/iPr3SiH scavenger for clean trapping)."),
      "AcOH/THF/H2O": deprotect("Clean mild-acid detritylation sparing Boc and TBDPS."),
      TBAF: inert(),
      "H2/Pd-C": deprotect("Hydrogenolyzed over Pd/C to ROH + Ph3CH."),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: partial("Mild acidity of wet DDQ medium can cause partial detritylation."),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert(),
      "n-BuLi": inert("Stable to n-BuLi at -78 °C."),
    },
  },
  {
    id: "MOM",
    fullName: "Methoxymethyl acetal",
    structuralFormula: "RO-CH2OMe",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 44.05,
    aliases: ["methoxymethyl", "-OMOM", "OMOM"],
    primaryDeprotectionConditions: ["TFA"],
    canonicalInstallation: "MOMCl, iPr2NEt (DIPEA), CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: deprotect("Acidolytic acetal cleavage in 50% TFA/CH2Cl2 (or HCl/MeOH)."),
      "AcOH/THF/H2O": inert("Significantly more acid-stable than THP/Acetonide; survives rt AcOH/THF/H2O."),
      TBAF: inert(),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert(),
      "n-BuLi": inert("Stable at -78 °C; classic directed ortho-metalation (DoM) group."),
    },
  },
  {
    id: "THP",
    fullName: "Tetrahydropyranyl acetal",
    structuralFormula: "RO-(2-Tetrahydropyranyl)",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 84.12,
    aliases: ["tetrahydropyranyl", "-OTHP", "OTHP"],
    primaryDeprotectionConditions: ["AcOH/THF/H2O", "TFA"],
    canonicalInstallation: "3,4-Dihydro-2H-pyran (DHP), PPTS or TsOH (cat.), CH2Cl2, rt",
    matrix: {
      TFA: deprotect("Rapid acidolysis."),
      "AcOH/THF/H2O": deprotect("Standard mild-acid THP hydrolysis sparing Boc, MOM, TIPS, and TBDPS."),
      TBAF: inert(),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: partial("Trace acidic byproducts in wet DDQ can partially hydrolyze THP acetals."),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert(),
      "n-BuLi": inert("Completely stable to organolithiums at -78 °C."),
    },
  },
  {
    id: "SEM",
    fullName: "2-(Trimethylsilyl)ethoxymethyl acetal",
    structuralFormula: "RO-CH2OCH2CH2SiMe3",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 130.26,
    aliases: ["2-(trimethylsilyl)ethoxymethyl", "-OSEM", "OSEM"],
    primaryDeprotectionConditions: ["TFA"],
    canonicalInstallation: "SEMCl, iPr2NEt (DIPEA), CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: deprotect("Cleaved by 50%–neat TFA in CH2Cl2 at rt."),
      "AcOH/THF/H2O": inert("Survives mild AcOH at rt."),
      TBAF: partial("Phenolic/heterocyclic SEM cleaves at rt; aliphatic SEM is sluggish in 1 M TBAF/THF at rt without warming (45–65 °C) or DMPU/CsF."),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert(),
      "n-BuLi": inert("Stable at -78 °C; used as N/O-directing group for lithiation."),
    },
  },
  {
    id: "Ac",
    fullName: "Acetyl ester",
    structuralFormula: "RO-C(=O)Me",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 42.04,
    aliases: ["acetyl", "acetate", "-OAc", "OAc"],
    primaryDeprotectionConditions: ["K2CO3/MeOH", "LiOH/THF/H2O", "LiAlH4"],
    canonicalInstallation: "Ac2O, Pyridine or Et3N, DMAP (cat.), CH2Cl2, rt",
    matrix: {
      TFA: inert("Survives anhydrous TFA/CH2Cl2."),
      "AcOH/THF/H2O": inert(),
      TBAF: partial("Basic commercial TBAF·3H2O can induce O-acyl migration or partial cleavage of phenolic/primary acetates."),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": deprotect("Canonical rapid Zemplén-style methanolysis at rt (spares Piv and Me ester)."),
      "LiOH/THF/H2O": deprotect("Rapid aqueous saponification."),
      Piperidine: partial("Phenolic acetates cleave rapidly and primary aliphatic acetates slowly aminolyze in 20% piperidine/DMF."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": partial("Basic K2CO3/DMF can cause acyl migration or partial cleavage of labile/phenolic acetates."),
      LiAlH4: deprotect("Reductive ester cleavage liberates free alcohol ROH (+ EtOH)."),
      "n-BuLi": destructive("Rapid nucleophilic 1,2-addition / α-enolization consumes ≥2 eq n-BuLi (gives MeC(OH)Bu2 + ROLi)."),
    },
  },
  {
    id: "Bz",
    fullName: "Benzoyl ester",
    structuralFormula: "RO-C(=O)Ph",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 104.11,
    aliases: ["benzoyl", "benzoate", "-OBz", "OBz"],
    primaryDeprotectionConditions: ["K2CO3/MeOH", "LiOH/THF/H2O", "LiAlH4"],
    canonicalInstallation: "BzCl, Pyridine or Et3N, DMAP (cat.), CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: inert(),
      "AcOH/THF/H2O": inert(),
      TBAF: inert("More resistant to acyl migration and basic fluoride than Ac."),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": deprotect("Clean methanolysis in K2CO3/MeOH at rt (2–4 h)."),
      "LiOH/THF/H2O": deprotect("Clean aqueous hydroxide saponification."),
      Piperidine: inert("Aliphatic benzoates survive brief 20% piperidine/DMF Fmoc removal."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: deprotect("Reductive cleavage liberates free ROH (+ PhCH2OH byproduct)."),
      "n-BuLi": destructive("Nucleophilic addition of 2 eq n-BuLi to ester carbonyl yields PhC(OH)Bu2 + ROLi."),
    },
  },
  {
    id: "Piv",
    fullName: "Pivaloyl (Trimethylacetyl) ester",
    structuralFormula: "RO-C(=O)tBu",
    functionalGroupClass: "alcohol",
    molecularWeightDeltaDa: 84.12,
    aliases: ["pivaloyl", "pivalate", "trimethylacetyl", "-OPiv", "OPiv"],
    primaryDeprotectionConditions: ["LiAlH4"],
    canonicalInstallation: "PivCl, Pyridine, DMAP (cat.), CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: inert(),
      "AcOH/THF/H2O": inert(),
      TBAF: inert(),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert("Sterically hindered t-Bu group resists K2CO3/MeOH at rt (orthogonal to Ac)."),
      "LiOH/THF/H2O": partial("Very sluggish hydrolysis at rt due to severe neopentyl-like steric hindrance."),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: deprotect("Canonical reductive cleavage of sterically hindered pivalate esters to ROH (also DIBAL-H at -78 °C)."),
      "n-BuLi": destructive("Nucleophilic carbonyl addition yields tBuC(=O)Bu / tBuC(OH)Bu2 + ROLi."),
    },
  },
  {
    id: "Acetonide",
    fullName: "Isopropylidene ketal (Diol Acetonide)",
    structuralFormula: "(RO)2CMe2",
    functionalGroupClass: "diol",
    molecularWeightDeltaDa: 40.06,
    aliases: ["isopropylidene", "isopropylidene ketal", "acetonide ketal"],
    primaryDeprotectionConditions: ["AcOH/THF/H2O", "TFA"],
    canonicalInstallation: "2,2-Dimethoxypropane, PPTS or CSA (cat.), Acetone or DMF, rt",
    matrix: {
      TFA: deprotect("Rapid acidolysis in wet TFA/CH2Cl2."),
      "AcOH/THF/H2O": deprotect("Classic mild-acid hydrolysis regenerating 1,2- or 1,3-diol."),
      TBAF: inert(),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: partial("Biphasic wet DDQ can slowly hydrolyze strained or terminal acetonides."),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert(),
      "n-BuLi": inert(),
    },
  },
  {
    id: "1,3-Dioxolane",
    fullName: "1,3-Dioxolane cyclic ethylene acetal/ketal",
    structuralFormula: "R2C(OCH2CH2O)",
    functionalGroupClass: "carbonyl",
    molecularWeightDeltaDa: 44.05,
    aliases: ["dioxolane", "ethylene ketal", "ethylene acetal", "cyclic acetal"],
    primaryDeprotectionConditions: ["TFA"],
    canonicalInstallation: "HOCH2CH2OH, TsOH (cat.), PhMe, Dean-Stark reflux",
    matrix: {
      TFA: deprotect("Cleaved by wet TFA / aqueous strong acid to regenerate aldehyde or ketone."),
      "AcOH/THF/H2O": partial("Unstrained ketone dioxolanes hydrolyze moderately; aromatic/aldehyde dioxolanes often require heating or stronger acid."),
      TBAF: inert(),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert(),
      LiAlH4: inert("Canonical carbonyl protection against LiAlH4 hydride reduction."),
      "n-BuLi": inert("Canonical carbonyl protection against organolithium addition at -78 °C."),
    },
  },
  {
    id: "Boc",
    fullName: "tert-Butyloxycarbonyl carbamate",
    structuralFormula: "RNH-C(=O)OtBu",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 100.12,
    aliases: ["t-Boc", "tert-butoxycarbonyl", "N-Boc", "-NBoc"],
    primaryDeprotectionConditions: ["TFA"],
    canonicalInstallation: "Boc2O, Et3N or NaHCO3, THF/H2O or CH2Cl2, rt",
    matrix: {
      TFA: deprotect("Canonical quantitative acidolysis (extrudes CO2 + isobutylene; neutralized to free amine)."),
      "AcOH/THF/H2O": inert("Completely stable to mild AcOH (orthogonal to THP, TES, Tr, Acetonide)."),
      TBAF: inert("Survives 1 M TBAF in THF at rt (orthogonal to TBS/TIPS/TBDPS, Teoc, and TMSE)."),
      "H2/Pd-C": inert("Orthogonal to Cbz and Bn hydrogenolysis."),
      "K2CO3/MeOH": inert("Orthogonal to Ac/Bz ester methanolysis."),
      "LiOH/THF/H2O": inert("Survives aqueous ester saponification."),
      Piperidine: inert("Canonical SPPS orthogonality to Fmoc."),
      DDQ: inert("Orthogonal to PMB cleavage."),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Alloc/Allyl cleavage."),
      "PhSH/K2CO3": inert("Orthogonal to Ns cleavage."),
      LiAlH4: destructive("Reduced by LiAlH4 to N-methylamine (RNH-Me) rather than regenerating primary RNH2."),
      "n-BuLi": partial("Secondary RNH-Boc consumes 1 eq n-BuLi via N-deprotonation (or Beak α-lithiation); tertiary R2N-Boc survives at -78 °C."),
    },
  },
  {
    id: "Fmoc",
    fullName: "9-Fluorenylmethyloxycarbonyl carbamate",
    structuralFormula: "RNH-C(=O)OCH2-(9-Fluorenyl)",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 222.24,
    aliases: ["9-fluorenylmethoxycarbonyl", "N-Fmoc", "-NFmoc"],
    primaryDeprotectionConditions: ["Piperidine", "TBAF", "K2CO3/MeOH", "LiOH/THF/H2O"],
    canonicalInstallation: "Fmoc-Cl or Fmoc-OSu, NaHCO3, Dioxane/H2O, 0 °C to rt",
    matrix: {
      TFA: inert("100% stable to TFA (foundation of Fmoc/tBu solid-phase peptide synthesis)."),
      "AcOH/THF/H2O": inert(),
      TBAF: deprotect("Unbuffered basic F- in aprotic THF rapidly deprotonates fluorenyl C9-H (E1cb cleavage; add AcOH if Fmoc retention is desired, though desilylation slows)."),
      "H2/Pd-C": partial("Undergoes sluggish hydrogenolysis over Pd/C upon multi-hour H2 exposure."),
      "K2CO3/MeOH": deprotect("Base-promoted E1cb β-elimination in basic MeOH."),
      "LiOH/THF/H2O": deprotect("Rapid base-promoted E1cb cleavage."),
      Piperidine: deprotect("Canonical rapid E1cb deprotection with piperidine scavenging dibenzofulvene."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Stable under neutral PhSiH3 scavenger (avoid basic secondary amine scavengers like morpholine)."),
      "PhSH/K2CO3": partial("Basic K2CO3 in polar DMF induces partial E1cb Fmoc loss."),
      LiAlH4: destructive("Cleaved and reduced by LiAlH4."),
      "n-BuLi": destructive("Immediate fluorenyl C9-H deprotonation and E1cb fragmentation at -78 °C."),
    },
  },
  {
    id: "Cbz",
    fullName: "Benzyloxycarbonyl carbamate",
    structuralFormula: "RNH-C(=O)OBn",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 134.13,
    aliases: ["Z", "carbobenzyloxy", "N-Cbz", "-NCbz"],
    primaryDeprotectionConditions: ["H2/Pd-C"],
    canonicalInstallation: "CbzCl, NaHCO3 or Et3N, THF/H2O or CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: inert("Survives rt TFA/CH2Cl2 (requires HBr/AcOH or refluxing neat TFA for acidolysis)."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert(),
      "H2/Pd-C": deprotect("Canonical clean hydrogenolysis + spontaneous decarboxylation to RNH2 + toluene + CO2."),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert("Survives rt ester saponification."),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert("Orthogonal to PMB."),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Alloc."),
      "PhSH/K2CO3": inert("Orthogonal to Ns."),
      LiAlH4: destructive("Reduced by LiAlH4 to N-methylamine (RNH-Me) + BnOH."),
      "n-BuLi": destructive("Susceptible to nucleophilic acyl attack and benzylic lithiation by n-BuLi."),
    },
  },
  {
    id: "Alloc",
    fullName: "Allyloxycarbonyl carbamate",
    structuralFormula: "RNH-C(=O)OCH2CH=CH2",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 84.07,
    aliases: ["Aloc", "allyloxycarbonyl", "N-Alloc", "-NAlloc"],
    primaryDeprotectionConditions: ["Pd(PPh3)4/PhSiH3"],
    canonicalInstallation: "AllocCl, Et3N or Pyridine, CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: inert("Orthogonal to Boc and tBu ester."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert("Orthogonal to silyl ethers, Teoc, and TMSE."),
      "H2/Pd-C": destructive("Hydrogenates the terminal alkene into an uncleavable n-propyloxycarbonyl (Proc) carbamate without releasing RNH2!"),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": deprotect("Canonical Tsuji-Trost Pd(0) π-allyl transfer + decarboxylation liberating free RNH2."),
      "PhSH/K2CO3": inert("Orthogonal to Ns."),
      LiAlH4: destructive("Reduced by LiAlH4 to N-methylamine (RNH-Me)."),
      "n-BuLi": destructive("Nucleophilic acyl addition by n-BuLi."),
    },
  },
  {
    id: "Teoc",
    fullName: "2-(Trimethylsilyl)ethoxycarbonyl carbamate",
    structuralFormula: "RNH-C(=O)OCH2CH2SiMe3",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 144.24,
    aliases: ["2-(trimethylsilyl)ethoxycarbonyl", "N-Teoc", "-NTeoc"],
    primaryDeprotectionConditions: ["TBAF", "TFA"],
    canonicalInstallation: "Teoc-ONp or Teoc-OSu, Et3N, DMF or THF, rt",
    matrix: {
      TFA: deprotect("Acidolytic fragmentation in 50%–neat TFA/CH2Cl2 at rt."),
      "AcOH/THF/H2O": inert(),
      TBAF: deprotect("Canonical fluoride-induced Grob β-elimination yielding RNH2 + Me3SiF + C2H4 + CO2."),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Alloc."),
      "PhSH/K2CO3": inert(),
      LiAlH4: destructive("Reduced by LiAlH4 to N-methylamine (RNH-Me)."),
      "n-BuLi": partial("Secondary RNH-Teoc consumes 1 eq n-BuLi (NH deprotonation) with partial carbonyl attack risk."),
    },
  },
  {
    id: "Ts",
    fullName: "p-Toluenesulfonyl (Tosyl) sulfonamide",
    structuralFormula: "RNH-SO2C6H4-4-Me",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 154.19,
    aliases: ["tosyl", "p-toluenesulfonyl", "N-Ts", "-NTs"],
    primaryDeprotectionConditions: ["Na/Naphthalene in DME (-78 °C) or Mg/MeOH (external to 12 mild/standard conditions)"],
    canonicalInstallation: "TsCl, Et3N or Pyridine, CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: inert(),
      "AcOH/THF/H2O": inert(),
      TBAF: inert(),
      "H2/Pd-C": inert(),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert(),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert(),
      "PhSH/K2CO3": inert("Completely inert to thiolate SnAr (orthogonal to Ns)."),
      LiAlH4: inert("Exceptionally robust; sulfonamides resist LiAlH4 reduction at 0 °C to rt."),
      "n-BuLi": inert("S-N bond survives n-BuLi at -78 °C (secondary RNH-Ts forms RN(Li)Ts and regenerates intact upon quench)."),
    },
  },
  {
    id: "Ns",
    fullName: "2- or 4-Nitrobenzenesulfonyl (Nosyl) sulfonamide",
    structuralFormula: "RNH-SO2C6H4NO2",
    functionalGroupClass: "amine",
    molecularWeightDeltaDa: 185.16,
    aliases: ["nosyl", "o-Ns", "p-Ns", "2-Ns", "4-Ns", "N-Ns", "-NNs"],
    primaryDeprotectionConditions: ["PhSH/K2CO3"],
    canonicalInstallation: "2-NsCl or 4-NsCl, Et3N or Pyridine, CH2Cl2, 0 °C to rt",
    matrix: {
      TFA: inert("Orthogonal to Boc and tBu ester."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert("Orthogonal to silyl ethers."),
      "H2/Pd-C": destructive("Reduces the -NO2 group to an aniline (-NH2), permanently disabling PhSH SnAr deprotection without cleaving the S-N bond!"),
      "K2CO3/MeOH": inert(),
      "LiOH/THF/H2O": inert(),
      Piperidine: inert("Survives 20% piperidine/DMF (requires soft thiolate nucleophile for Meisenheimer SnAr)."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Alloc."),
      "PhSH/K2CO3": deprotect("Canonical Fukuyama SnAr Meisenheimer complex fragmentation yielding free RNH2 + SO2 + O2NC6H4SPh."),
      LiAlH4: destructive("Destructively reduces nitroaromatic ring to aniline/azo mixtures."),
      "n-BuLi": destructive("Single-electron transfer and nucleophilic addition of n-BuLi to electron-deficient nitroarene."),
    },
  },
  {
    id: "Me ester",
    fullName: "Methyl carboxylic ester",
    structuralFormula: "RC(=O)OMe",
    functionalGroupClass: "carboxylic_acid",
    molecularWeightDeltaDa: 14.03,
    aliases: ["methyl ester", "CO2Me", "COOMe", "-CO2Me", "Me_ester"],
    primaryDeprotectionConditions: ["LiOH/THF/H2O"],
    canonicalInstallation: "TMSCHN2, PhMe/MeOH or SOCl2, MeOH or MeI, K2CO3, DMF",
    matrix: {
      TFA: inert("Orthogonal to tBu ester and Boc."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert("Orthogonal to TMSE and silyl ethers."),
      "H2/Pd-C": inert("Orthogonal to Bn ester."),
      "K2CO3/MeOH": inert("Degenerate methoxide exchange in anhydrous MeOH preserves RCO2Me intact (orthogonal to RO-Ac cleavage)."),
      "LiOH/THF/H2O": deprotect("Canonical aqueous hydroxide saponification yielding RCO2H upon acidic workup."),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Allyl ester."),
      "PhSH/K2CO3": inert("Survives PhSH/K2CO3 at rt (demethylation requires harsh heating/LiCl)."),
      LiAlH4: destructive("Irreversibly reduces carboxylic ester to primary alcohol RCH2OH instead of regenerating RCO2H!"),
      "n-BuLi": destructive("Double 1,2-nucleophilic addition converts methyl ester into tertiary alcohol RC(OH)Bu2!"),
    },
  },
  {
    id: "tBu ester",
    fullName: "tert-Butyl carboxylic ester",
    structuralFormula: "RC(=O)OtBu",
    functionalGroupClass: "carboxylic_acid",
    molecularWeightDeltaDa: 56.11,
    aliases: ["t-Bu ester", "tert-butyl ester", "CO2tBu", "COOtBu", "-CO2tBu", "tBu_ester"],
    primaryDeprotectionConditions: ["TFA"],
    canonicalInstallation: "Isobutylene, H2SO4 (cat.) or Boc2O, DMAP, t-BuOH or t-BuOC(=NH)CCl3",
    matrix: {
      TFA: deprotect("Canonical acidolysis in TFA/CH2Cl2 yielding RCO2H + isobutylene."),
      "AcOH/THF/H2O": inert("Survives mild weak-acid hydrolysis."),
      TBAF: inert("Orthogonal to TMSE and silyl ethers."),
      "H2/Pd-C": inert("Orthogonal to Bn ester."),
      "K2CO3/MeOH": inert("Sterically shielded against basic methanolysis."),
      "LiOH/THF/H2O": inert("Sterically hindered t-Bu ester survives rt LiOH saponification of methyl/benzyl/allyl esters!"),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Allyl ester."),
      "PhSH/K2CO3": inert(),
      LiAlH4: destructive("Reduced by LiAlH4 in THF at rt to primary alcohol RCH2OH."),
      "n-BuLi": destructive("Susceptible to 1,2-nucleophilic carbonyl attack / α-deprotonation by n-BuLi."),
    },
  },
  {
    id: "TMSE",
    fullName: "2-(Trimethylsilyl)ethyl carboxylic ester",
    structuralFormula: "RC(=O)OCH2CH2SiMe3",
    functionalGroupClass: "carboxylic_acid",
    molecularWeightDeltaDa: 100.23,
    aliases: ["TMSE ester", "2-(trimethylsilyl)ethyl ester", "CO2TMSE", "-CO2TMSE"],
    primaryDeprotectionConditions: ["TBAF", "TFA", "LiOH/THF/H2O"],
    canonicalInstallation: "Me3SiCH2CH2OH, EDC·HCl, DMAP (cat.), CH2Cl2, rt",
    matrix: {
      TFA: deprotect("Acidolytic β-silyl fragmentation in 50%–neat TFA/CH2Cl2."),
      "AcOH/THF/H2O": inert(),
      TBAF: deprotect("Canonical fluoride-induced Grob β-elimination liberating RCO2H + Me3SiF + ethylene."),
      "H2/Pd-C": inert("Orthogonal to Bn ester."),
      "K2CO3/MeOH": partial("Undergoes partial transesterification to methyl ester (RCO2Me) in K2CO3/MeOH, destroying fluoride cleavability!"),
      "LiOH/THF/H2O": deprotect("Primary alkyl ester saponifies cleanly in aqueous LiOH."),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Allyl ester."),
      "PhSH/K2CO3": inert(),
      LiAlH4: destructive("Reduced by LiAlH4 to primary alcohol RCH2OH."),
      "n-BuLi": destructive("Nucleophilic 1,2-addition of n-BuLi to ester carbonyl."),
    },
  },
  {
    id: "Bn ester",
    fullName: "Benzyl carboxylic ester",
    structuralFormula: "RC(=O)OBn",
    functionalGroupClass: "carboxylic_acid",
    molecularWeightDeltaDa: 90.12,
    aliases: ["benzyl ester", "CO2Bn", "COOBn", "-CO2Bn", "Bn_ester"],
    primaryDeprotectionConditions: ["H2/Pd-C", "LiOH/THF/H2O"],
    canonicalInstallation: "BnBr, K2CO3, DMF or BnOH, EDC·HCl, DMAP, CH2Cl2",
    matrix: {
      TFA: inert("Orthogonal to tBu ester and Boc."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert("Orthogonal to TMSE."),
      "H2/Pd-C": deprotect("Canonical neutral hydrogenolysis to RCO2H + toluene."),
      "K2CO3/MeOH": partial("Transesterifies to methyl ester (RCO2Me) in K2CO3/MeOH, forfeiting hydrogenolytic cleavability!"),
      "LiOH/THF/H2O": deprotect("Saponifies cleanly to RCO2H."),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": inert("Orthogonal to Allyl ester."),
      "PhSH/K2CO3": inert(),
      LiAlH4: destructive("Reduced by LiAlH4 to primary alcohol RCH2OH (+ BnOH)."),
      "n-BuLi": destructive("Nucleophilic 1,2-addition of n-BuLi to ester carbonyl."),
    },
  },
  {
    id: "Allyl ester",
    fullName: "Allyl carboxylic ester",
    structuralFormula: "RC(=O)OCH2CH=CH2",
    functionalGroupClass: "carboxylic_acid",
    molecularWeightDeltaDa: 40.06,
    aliases: ["allyl ester", "CO2Allyl", "COOAllyl", "-CO2Allyl", "Allyl_ester"],
    primaryDeprotectionConditions: ["Pd(PPh3)4/PhSiH3", "LiOH/THF/H2O"],
    canonicalInstallation: "AllylBr, K2CO3, DMF or AllylOH, EDC·HCl, DMAP, CH2Cl2",
    matrix: {
      TFA: inert("Orthogonal to tBu ester and Boc."),
      "AcOH/THF/H2O": inert(),
      TBAF: inert("Orthogonal to TMSE."),
      "H2/Pd-C": destructive("Hydrogenates terminal alkene to uncleavable n-propyl ester (RCO2Pr) instead of regenerating RCO2H!"),
      "K2CO3/MeOH": partial("Transesterifies to methyl ester (RCO2Me) in K2CO3/MeOH!"),
      "LiOH/THF/H2O": deprotect("Saponifies cleanly to RCO2H."),
      Piperidine: inert("Orthogonal to Fmoc."),
      DDQ: inert(),
      "Pd(PPh3)4/PhSiH3": deprotect("Canonical neutral Tsuji-Trost Pd(0) deallylation to RCO2H."),
      "PhSH/K2CO3": inert(),
      LiAlH4: destructive("Reduced by LiAlH4 to primary alcohol RCH2OH."),
      "n-BuLi": destructive("Nucleophilic 1,2-addition of n-BuLi to ester carbonyl."),
    },
  },
];

function normalizeLookupToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "")
    .replace(/[·•]/g, "");
}

const GROUP_BY_TOKEN: ReadonlyMap<string, ProtectingGroupEntry> = (() => {
  const map = new Map<string, ProtectingGroupEntry>();
  for (const entry of PROTECTING_GROUPS) {
    map.set(normalizeLookupToken(entry.id), entry);
    map.set(normalizeLookupToken(entry.fullName), entry);
    for (const alias of entry.aliases) {
      map.set(normalizeLookupToken(alias), entry);
    }
  }
  return map;
})();

const CONDITION_BY_TOKEN: ReadonlyMap<string, ReagentConditionEntry> = (() => {
  const map = new Map<string, ReagentConditionEntry>();
  for (const cond of REAGENT_CONDITIONS) {
    map.set(normalizeLookupToken(cond.id), cond);
    map.set(normalizeLookupToken(cond.label), cond);
    for (const alias of cond.aliases) {
      map.set(normalizeLookupToken(alias), cond);
    }
  }
  return map;
})();

/**
 * Resolves a protecting group by canonical ID, full name, or common alias
 * (e.g., `"TBS"` / `"TBDMS"`, `"Cbz"` / `"Z"`, `"Me ester"` / `"COOMe"`).
 */
export function resolveProtectingGroup(nameOrAlias: string): ProtectingGroupEntry {
  if (typeof nameOrAlias !== "string" || nameOrAlias.trim().length === 0) {
    throw new Error("Protecting group identifier must be a non-empty string.");
  }
  const hit = GROUP_BY_TOKEN.get(normalizeLookupToken(nameOrAlias));
  if (!hit) {
    const validIds = PROTECTING_GROUPS.map((g) => g.id).join(", ");
    throw new Error(
      `Unknown protecting group "${nameOrAlias}". Supported groups (${PROTECTING_GROUPS.length}): ${validIds}.`,
    );
  }
  return hit;
}

/**
 * Resolves a reagent condition by canonical ID, label, or common alias
 * (e.g., `"H2/Pd-C"` / `"Pd/C, H2"`, `"n-BuLi"` / `"BuLi"`).
 */
export function resolveReagentCondition(nameOrAlias: string): ReagentConditionEntry {
  if (typeof nameOrAlias !== "string" || nameOrAlias.trim().length === 0) {
    throw new Error("Reagent condition identifier must be a non-empty string.");
  }
  const hit = CONDITION_BY_TOKEN.get(normalizeLookupToken(nameOrAlias));
  if (!hit) {
    const validIds = REAGENT_CONDITIONS.map((c) => c.id).join(", ");
    throw new Error(
      `Unknown reagent condition "${nameOrAlias}". Supported conditions (${REAGENT_CONDITIONS.length}): ${validIds}.`,
    );
  }
  return hit;
}

/**
 * Looks up the deterministic Greene interaction cell for `(group, condition)`.
 */
export function getCleavageInteraction(
  group: string,
  condition: string,
): CleavageInteractionCell {
  const groupEntry = resolveProtectingGroup(group);
  const condEntry = resolveReagentCondition(condition);
  const spec = groupEntry.matrix[condEntry.id];
  return {
    groupId: groupEntry.id,
    conditionId: condEntry.id,
    outcome: spec.outcome,
    cleavageMode: spec.cleavageMode,
    note: spec.note,
  };
}

function deduplicateGroups(names: ReadonlyArray<string>): ProtectingGroupEntry[] {
  const seen = new Set<ProtectingGroupId>();
  const result: ProtectingGroupEntry[] = [];
  for (const name of names) {
    const entry = resolveProtectingGroup(name);
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      result.push(entry);
    }
  }
  return result;
}

function deduplicateConditions(
  names: ReadonlyArray<string> | undefined,
): ReadonlyArray<ReagentConditionEntry> {
  if (names === undefined) {
    return REAGENT_CONDITIONS;
  }
  if (names.length === 0) {
    throw new Error('"candidateConditions" cannot be an empty array when specified.');
  }
  const seen = new Set<ReagentConditionId>();
  const result: ReagentConditionEntry[] = [];
  for (const name of names) {
    const entry = resolveReagentCondition(name);
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      result.push(entry);
    }
  }
  return result;
}

/**
 * Audits candidate deprotection conditions to cleanly remove `targetGroupsToRemove`
 * while preserving all `spectatorGroupsToRetain` on the same molecule, quantifying
 * selectivity scores and collateral or destructive conflict risks.
 */
export function auditSelectiveDeprotection(
  input: SelectiveDeprotectionAuditInput,
): SelectiveDeprotectionAuditResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("SelectiveDeprotectionAuditInput must be an object.");
  }
  if (
    !Array.isArray(input.targetGroupsToRemove) ||
    input.targetGroupsToRemove.length === 0
  ) {
    throw new Error('"targetGroupsToRemove" must be a non-empty array of protecting groups.');
  }

  const targets = deduplicateGroups(input.targetGroupsToRemove);
  const spectators = deduplicateGroups(input.spectatorGroupsToRetain ?? []);
  const targetSet = new Set<ProtectingGroupId>(targets.map((t) => t.id));

  for (const spec of spectators) {
    if (targetSet.has(spec.id)) {
      throw new Error(
        `Protecting group "${spec.id}" cannot appear in both "targetGroupsToRemove" and "spectatorGroupsToRetain".`,
      );
    }
  }

  const candidateConditions = deduplicateConditions(input.candidateConditions);

  const evaluations: ConditionAuditEvaluation[] = candidateConditions.map((cond) => {
    const targetsCleanlyRemoved: ProtectingGroupId[] = [];
    const targetsIncompleteOrFailed: ProtectingGroupId[] = [];
    const spectatorsCleanlyRetained: ProtectingGroupId[] = [];
    const spectatorsPartialRisk: ProtectingGroupId[] = [];
    const spectatorsCollaterallyCleaved: ProtectingGroupId[] = [];
    const conflicts: ConflictRiskItem[] = [];

    let hasDestructiveTargetReaction = false;

    for (const target of targets) {
      const cell = target.matrix[cond.id];
      if (cell.outcome === "cleaved" && cell.cleavageMode === "selective_deprotection") {
        targetsCleanlyRemoved.push(target.id);
      } else {
        targetsIncompleteOrFailed.push(target.id);
        if (cell.cleavageMode === "destructive_reaction") {
          hasDestructiveTargetReaction = true;
          conflicts.push({
            conditionId: cond.id,
            affectedGroupId: target.id,
            role: "target_to_remove",
            severity: "critical",
            outcome: cell.outcome,
            cleavageMode: cell.cleavageMode,
            explanation: `Destructive reaction on target ${target.id}: ${cell.note}`,
          });
        } else if (cell.outcome === "partial") {
          conflicts.push({
            conditionId: cond.id,
            affectedGroupId: target.id,
            role: "target_to_remove",
            severity: "moderate",
            outcome: cell.outcome,
            cleavageMode: cell.cleavageMode,
            explanation: `Incomplete cleavage of target ${target.id}: ${cell.note}`,
          });
        }
      }
    }

    for (const spectator of spectators) {
      const cell = spectator.matrix[cond.id];
      if (cell.outcome === "stable") {
        spectatorsCleanlyRetained.push(spectator.id);
      } else if (cell.outcome === "partial") {
        spectatorsPartialRisk.push(spectator.id);
        conflicts.push({
          conditionId: cond.id,
          affectedGroupId: spectator.id,
          role: "spectator_to_retain",
          severity: "moderate",
          outcome: cell.outcome,
          cleavageMode: cell.cleavageMode,
          explanation: `Partial lability / side-reaction risk on spectator ${spectator.id}: ${cell.note}`,
        });
      } else {
        spectatorsCollaterallyCleaved.push(spectator.id);
        conflicts.push({
          conditionId: cond.id,
          affectedGroupId: spectator.id,
          role: "spectator_to_retain",
          severity: "critical",
          outcome: cell.outcome,
          cleavageMode: cell.cleavageMode,
          explanation:
            cell.cleavageMode === "destructive_reaction"
              ? `Destructive alteration of spectator ${spectator.id}: ${cell.note}`
              : `Collateral cleavage of spectator ${spectator.id}: ${cell.note}`,
        });
      }
    }

    const allTargetsClean = targetsCleanlyRemoved.length === targets.length;
    const noSpectatorCleaved = spectatorsCollaterallyCleaved.length === 0;
    const noSpectatorPartial = spectatorsPartialRisk.length === 0;

    let classification: ConditionSelectivityClassification;
    if (allTargetsClean && noSpectatorCleaved && noSpectatorPartial) {
      classification = "orthogonal_selective";
    } else if (allTargetsClean && noSpectatorCleaved) {
      classification = "caution_partial_risk";
    } else if (
      !hasDestructiveTargetReaction &&
      targetsCleanlyRemoved.length > 0 &&
      spectatorsCollaterallyCleaved.length > 0
    ) {
      classification = "conflict_non_selective";
    } else {
      classification = "ineffective_or_destructive";
    }

    // Deterministic score in [0, 100]:
    // Target removal contributes up to 60 pts (or 100 pts if no spectators exist);
    // Spectator retention contributes up to 40 pts, minus harsh penalties for collateral cleavage.
    const targetFraction = targetsCleanlyRemoved.length / targets.length;
    let rawScore: number;
    if (hasDestructiveTargetReaction || targetsCleanlyRemoved.length === 0) {
      rawScore = 0;
    } else if (spectators.length === 0) {
      rawScore = Math.round(targetFraction * 100);
    } else {
      const targetPoints = targetFraction * 60;
      const spectatorUnit = 40 / spectators.length;
      const spectatorPoints =
        spectatorsCleanlyRetained.length * spectatorUnit +
        spectatorsPartialRisk.length * (spectatorUnit * 0.4) -
        spectatorsCollaterallyCleaved.length * 35;
      rawScore = Math.max(0, Math.min(100, Math.round(targetPoints + spectatorPoints)));
      if (classification !== "orthogonal_selective" && rawScore === 100) {
        rawScore = 95;
      }
    }

    return {
      conditionId: cond.id,
      protocol: cond.standardProtocol,
      classification,
      selectivityScore: rawScore,
      targetsCleanlyRemoved,
      targetsIncompleteOrFailed,
      spectatorsCleanlyRetained,
      spectatorsPartialRisk,
      spectatorsCollaterallyCleaved,
      conflicts,
    };
  });

  const classPriority: Record<ConditionSelectivityClassification, number> = {
    orthogonal_selective: 0,
    caution_partial_risk: 1,
    conflict_non_selective: 2,
    ineffective_or_destructive: 3,
  };

  evaluations.sort((a, b) => {
    const classDiff = classPriority[a.classification] - classPriority[b.classification];
    if (classDiff !== 0) {
      return classDiff;
    }
    if (b.selectivityScore !== a.selectivityScore) {
      return b.selectivityScore - a.selectivityScore;
    }
    return 0;
  });

  const recommendedConditionIds = evaluations
    .filter((e) => e.classification === "orthogonal_selective")
    .map((e) => e.conditionId);

  const cautionFallbackConditionIds = evaluations
    .filter((e) => e.classification === "caution_partial_risk")
    .map((e) => e.conditionId);

  return {
    targetGroupIds: targets.map((t) => t.id),
    spectatorGroupIds: spectators.map((s) => s.id),
    isOrthogonalSolutionAvailable: recommendedConditionIds.length > 0,
    recommendedConditionIds,
    cautionFallbackConditionIds,
    evaluations,
  };
}

/**
 * Audits whether a set of protecting groups on a synthetic intermediate will survive
 * exposure to a given reaction condition (e.g., `n-BuLi`, `LiAlH4`, `H2/Pd-C`, `TBAF`).
 */
export function auditConditionSurvival(
  input: ConditionSurvivalAuditInput,
): ConditionSurvivalAuditResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("ConditionSurvivalAuditInput must be an object.");
  }
  if (!Array.isArray(input.presentGroups) || input.presentGroups.length === 0) {
    throw new Error('"presentGroups" must be a non-empty array of protecting groups.');
  }

  const cond = resolveReagentCondition(input.condition);
  const groups = deduplicateGroups(input.presentGroups);

  const stableGroupIds: ProtectingGroupId[] = [];
  const partialRiskGroupIds: ProtectingGroupId[] = [];
  const cleavedOrDestroyedGroupIds: ProtectingGroupId[] = [];
  const conflictWarnings: string[] = [];

  const details: GroupSurvivalDetail[] = groups.map((group) => {
    const cell = group.matrix[cond.id];
    if (cell.outcome === "stable") {
      stableGroupIds.push(group.id);
    } else if (cell.outcome === "partial") {
      partialRiskGroupIds.push(group.id);
      conflictWarnings.push(`[${group.id} — Partial Risk under ${cond.id}] ${cell.note}`);
    } else {
      cleavedOrDestroyedGroupIds.push(group.id);
      const tag =
        cell.cleavageMode === "destructive_reaction"
          ? "Destructive Conflict"
          : "Premature Cleavage";
      conflictWarnings.push(`[${group.id} — ${tag} under ${cond.id}] ${cell.note}`);
    }

    return {
      groupId: group.id,
      functionalGroupClass: group.functionalGroupClass,
      outcome: cell.outcome,
      cleavageMode: cell.cleavageMode,
      note: cell.note,
    };
  });

  return {
    conditionId: cond.id,
    standardProtocol: cond.standardProtocol,
    isFullyCompatible:
      partialRiskGroupIds.length === 0 && cleavedOrDestroyedGroupIds.length === 0,
    hasSevereConflict: cleavedOrDestroyedGroupIds.length > 0,
    stableGroupIds,
    partialRiskGroupIds,
    cleavedOrDestroyedGroupIds,
    details,
    conflictWarnings,
  };
}

/**
 * Evaluates bidirectional vs unidirectional (tuned lability) orthogonality
 * between two protecting groups across all 12 standard reagent conditions.
 */
export function evaluatePairwiseOrthogonality(
  groupA: string,
  groupB: string,
): PairwiseOrthogonalityResult {
  const entryA = resolveProtectingGroup(groupA);
  const entryB = resolveProtectingGroup(groupB);

  if (entryA.id === entryB.id) {
    throw new Error(
      `Cannot evaluate pairwise orthogonality of identical group "${entryA.id}" against itself.`,
    );
  }

  const removeAWhileRetainingB: ReagentConditionId[] = [];
  const removeBWhileRetainingA: ReagentConditionId[] = [];

  for (const cond of REAGENT_CONDITIONS) {
    const cellA = entryA.matrix[cond.id];
    const cellB = entryB.matrix[cond.id];

    if (
      cellA.outcome === "cleaved" &&
      cellA.cleavageMode === "selective_deprotection" &&
      cellB.outcome === "stable"
    ) {
      removeAWhileRetainingB.push(cond.id);
    }
    if (
      cellB.outcome === "cleaved" &&
      cellB.cleavageMode === "selective_deprotection" &&
      cellA.outcome === "stable"
    ) {
      removeBWhileRetainingA.push(cond.id);
    }
  }

  let classification: PairwiseOrthogonalityClass;
  let summary: string;

  if (removeAWhileRetainingB.length > 0 && removeBWhileRetainingA.length > 0) {
    classification = "mutually_orthogonal";
    summary = `${entryA.id} and ${entryB.id} are mutually orthogonal: remove ${entryA.id} via [${removeAWhileRetainingB.join(", ")}] or remove ${entryB.id} via [${removeBWhileRetainingA.join(", ")}].`;
  } else if (removeAWhileRetainingB.length > 0) {
    classification = "unidirectionally_selective";
    summary = `Unidirectional (sequential) selectivity: ${entryA.id} can be removed first in the presence of ${entryB.id} via [${removeAWhileRetainingB.join(", ")}], whereas standard cleavage of ${entryB.id} also affects ${entryA.id}.`;
  } else if (removeBWhileRetainingA.length > 0) {
    classification = "unidirectionally_selective";
    summary = `Unidirectional (sequential) selectivity: ${entryB.id} can be removed first in the presence of ${entryA.id} via [${removeBWhileRetainingA.join(", ")}], whereas standard cleavage of ${entryA.id} also affects ${entryB.id}.`;
  } else {
    classification = "non_orthogonal";
    summary = `${entryA.id} and ${entryB.id} are non-orthogonal across the 12 standard reagent conditions.`;
  }

  return {
    groupA: entryA.id,
    groupB: entryB.id,
    classification,
    removeAWhileRetainingB,
    removeBWhileRetainingA,
    summary,
  };
}

/**
 * Plans an exact conflict-free sequential deprotection sequence (`Step 1 .. Step k`)
 * for a molecule carrying multiple protecting groups so that at every step, one
 * protecting group is cleanly removed (`selective_deprotection`) while all remaining
 * protecting groups yet to be removed stay `100% stable`.
 */
export function planOrthogonalDeprotectionSequence(
  input: DeprotectionSequencePlanInput | ReadonlyArray<string>,
): DeprotectionSequencePlan {
  const normalizedInput: DeprotectionSequencePlanInput = Array.isArray(input)
    ? { groups: input, enforceInputOrder: false }
    : (input as DeprotectionSequencePlanInput);

  if (
    !normalizedInput ||
    typeof normalizedInput !== "object" ||
    !Array.isArray(normalizedInput.groups) ||
    normalizedInput.groups.length === 0
  ) {
    throw new Error('"groups" must be a non-empty array of protecting groups.');
  }

  const entries = deduplicateGroups(normalizedInput.groups);
  const groupIds = entries.map((e) => e.id);
  const entryMap = new Map<ProtectingGroupId, ProtectingGroupEntry>(
    entries.map((e) => [e.id, e]),
  );
  const enforceInputOrder = normalizedInput.enforceInputOrder === true;

  function findCleanConditionForStep(
    targetId: ProtectingGroupId,
    remainingSpectators: ReadonlyArray<ProtectingGroupId>,
  ): ReagentConditionEntry | undefined {
    const targetEntry = entryMap.get(targetId)!;
    for (const cond of REAGENT_CONDITIONS) {
      const targetCell = targetEntry.matrix[cond.id];
      if (
        targetCell.outcome !== "cleaved" ||
        targetCell.cleavageMode !== "selective_deprotection"
      ) {
        continue;
      }
      const allSpectatorsStable = remainingSpectators.every(
        (specId) => entryMap.get(specId)!.matrix[cond.id].outcome === "stable",
      );
      if (allSpectatorsStable) {
        return cond;
      }
    }
    return undefined;
  }

  if (enforceInputOrder) {
    const steps: DeprotectionSequenceStep[] = [];
    for (let i = 0; i < groupIds.length; i++) {
      const targetId = groupIds[i];
      const spectators = groupIds.slice(i + 1);
      const cond = findCleanConditionForStep(targetId, spectators);
      if (!cond) {
        return {
          requestedGroupIds: groupIds,
          enforceInputOrder: true,
          feasible: false,
          steps,
          unresolvableGroupIds: groupIds.slice(i),
          summary: `Prescribed order blocked at step ${i + 1} (${targetId}): no standard condition cleanly removes ${targetId} while keeping [${spectators.join(", ")}] completely stable.`,
        };
      }
      steps.push({
        stepNumber: i + 1,
        targetGroupId: targetId,
        conditionId: cond.id,
        standardProtocol: cond.standardProtocol,
        retainedSpectatorGroupIds: spectators,
        note: entryMap.get(targetId)!.matrix[cond.id].note,
      });
    }

    return {
      requestedGroupIds: groupIds,
      enforceInputOrder: true,
      feasible: true,
      steps,
      unresolvableGroupIds: [],
      summary: steps
        .map((s) => `Step ${s.stepNumber}: remove ${s.targetGroupId} (${s.conditionId})`)
        .join(" -> "),
    };
  }

  // Exact Kahn-style monotone spectator-peeling solver (O(k^2 * |C|)):
  // Because spectator stability is anti-monotone under set inclusion
  // (Valid(g, R2) => Valid(g, R1) for R1 subseteq R2), peeling the first
  // group that has a clean condition leaving all currently remaining groups
  // stable is mathematically exact and yields the unique minimal unresolvable
  // core if a deadlock occurs.
  const remaining: ProtectingGroupId[] = [...groupIds];
  const steps: DeprotectionSequenceStep[] = [];

  while (remaining.length > 0) {
    let peeledInPass = false;

    for (let idx = 0; idx < remaining.length; idx++) {
      const targetId = remaining[idx];
      const spectators = remaining.filter((_, j) => j !== idx);
      const cond = findCleanConditionForStep(targetId, spectators);

      if (cond) {
        steps.push({
          stepNumber: steps.length + 1,
          targetGroupId: targetId,
          conditionId: cond.id,
          standardProtocol: cond.standardProtocol,
          retainedSpectatorGroupIds: spectators,
          note: entryMap.get(targetId)!.matrix[cond.id].note,
        });
        remaining.splice(idx, 1);
        peeledInPass = true;
        break;
      }
    }

    if (!peeledInPass) {
      return {
        requestedGroupIds: groupIds,
        enforceInputOrder: false,
        feasible: false,
        steps,
        unresolvableGroupIds: remaining,
        summary: `No complete conflict-free sequence exists under the 12 standard conditions; unresolved groups: [${remaining.join(", ")}].`,
      };
    }
  }

  return {
    requestedGroupIds: groupIds,
    enforceInputOrder: false,
    feasible: true,
    steps,
    unresolvableGroupIds: [],
    summary: steps
      .map((s) => `Step ${s.stepNumber}: remove ${s.targetGroupId} (${s.conditionId})`)
      .join(" -> "),
  };
}

function formatMatrixBadge(cell: MatrixCellSpec): string {
  if (cell.outcome === "stable") {
    return "Stable";
  }
  if (cell.outcome === "partial") {
    return "Partial";
  }
  if (cell.cleavageMode === "destructive_reaction") {
    return "Destructive";
  }
  return "Cleaved";
}

/**
 * Formats a GitHub-Flavored Markdown Greene cleavage & survival table for a subset
 * (or the complete 28 × 12 catalog) of protecting groups and reagent conditions.
 */
export function formatSurvivalMatrixMarkdown(options?: {
  readonly groups?: ReadonlyArray<string>;
  readonly conditions?: ReadonlyArray<string>;
}): string {
  const groups =
    options?.groups !== undefined
      ? deduplicateGroups(options.groups)
      : PROTECTING_GROUPS;
  const conditions = deduplicateConditions(options?.conditions);

  const lines: string[] = [];
  lines.push("## Greene's Protecting Group Cleavage & Survival Matrix");
  lines.push("");

  const headerCells = [
    "Protecting Group",
    "Class",
    ...conditions.map((c) => c.id),
  ];
  const alignCells = [":---", ":---", ...conditions.map(() => ":---:")];

  lines.push(`| ${headerCells.join(" | ")} |`);
  lines.push(`| ${alignCells.join(" | ")} |`);

  for (const group of groups) {
    const rowCells = [
      `**${group.id}**`,
      group.functionalGroupClass,
      ...conditions.map((c) => formatMatrixBadge(group.matrix[c.id])),
    ];
    lines.push(`| ${rowCells.join(" | ")} |`);
  }

  return lines.join("\n");
}
