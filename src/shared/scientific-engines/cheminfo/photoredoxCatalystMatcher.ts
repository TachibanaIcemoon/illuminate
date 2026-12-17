/**
 * Photoredox Catalyst Redox Window Atlas & Quenching Cycle Matcher
 *
 * Curated 24-photocatalyst database spanning Ru(II) polypyridyls, cyclometalated Ir(III)
 * complexes, Cu(I) earth-abundant complexes, cyanoarene TADF organophotocatalysts,
 * acridinium & pyrylium super-photooxidants, xanthene/thiazine green- & red-light dyes,
 * phenothiazine/phenoxazine strong photoreductants, and polyoxometalate direct-HAT catalysts.
 *
 * Implements:
 * - Reference electrode conversions (SCE, Fc+/Fc, Ag/AgCl, Ag/AgNO3, NHE)
 * - Rehm-Weller Gibbs free energy of photoinduced electron transfer (DeltaG_PET),
 *   including optional dielectric Coulombic work term Delta_w
 * - Bimolecular Rehm-Weller electron-transfer rate constant (k_q) and Stern-Volmer
 *   excited-state quenching fraction (eta_q) from excited-state lifetime tau
 * - Reductive and oxidative quenching cycle evaluation (both primary excited-state
 *   quenching and closed-cycle ground-state catalyst regeneration/turnover)
 * - Dexter triplet energy transfer (EnT) and direct HAT (TBADT) feasibility screening
 *
 * Canonical data sources:
 * - Prier, Rankic & MacMillan, Chem. Rev. 2013, 113, 5322-5363
 * - Romero & Nicewicz, Chem. Rev. 2016, 116, 10075-10166
 * - Speckmeier, Fischer & Zeitler, J. Am. Chem. Soc. 2018, 140, 15353-15365
 * - Capaldo & Ravelli, Eur. J. Org. Chem. 2017, 2056-2071
 */

export type ReferenceElectrode = 'SCE' | 'Fc+/Fc' | 'Ag/AgCl' | 'Ag/AgNO3' | 'NHE';

export type PhotocatalystFamily =
  | 'Ru-polypyridyl'
  | 'Ir-cyclometalated'
  | 'Earth-Abundant-Metal'
  | 'Cyanoarene-TADF'
  | 'Acridinium'
  | 'Xanthene-Organic'
  | 'Pyrylium-Photooxidant'
  | 'Phenothiazine-Photoreductant'
  | 'Polyoxometalate-HAT';

export type QuenchingCycleMode = 'reductive' | 'oxidative';

export type ThermodynamicFeasibilityTier =
  | 'exergonic'
  | 'isoergonic'
  | 'marginally_endergonic'
  | 'infeasible';

export interface PhotocatalystRecord {
  /** Canonical catalyst identifier (e.g., '[Ru(bpy)3]2+', 'fac-Ir(ppy)3', '4CzIPN'). */
  readonly id: string;
  /** Full chemical name. */
  readonly fullName: string;
  /** Common synthetic abbreviations and literature synonyms. */
  readonly aliases: readonly string[];
  /** Structural/mechanistic photocatalyst family. */
  readonly family: PhotocatalystFamily;
  /** True for purely organic photocatalysts (zero transition metals). */
  readonly metalFree: boolean;
  /** Formal charge n of the active ground-state photocatalyst core PC^n. */
  readonly groundCharge: number;
  /** Primary longest-wavelength absorption maximum lambda_max (nm). */
  readonly lambdaMaxNm: number;
  /** Practical preparative LED excitation window [minNm, maxTailNm]. */
  readonly excitationWindowNm: readonly [number, number];
  /** Standard commercial photoreactor LED peak wavelength (nm). */
  readonly recommendedLedNm: number;
  /** Zero-zero excited-state energy E_0,0 (eV). */
  readonly e00Ev: number;
  /** Triplet excited-state energy E_T (kcal/mol) for Dexter energy transfer. */
  readonly tripletEnergyKcalMol: number;
  /** Reactive excited-state lifetime tau (ns) in degassed polar solvent. */
  readonly tauNs: number;
  /** Ground-state oxidation couple E_1/2(PC^(n+1) / PC^n) in V vs SCE. */
  readonly eGroundOxV: number;
  /** Ground-state reduction couple E_1/2(PC^n / PC^(n-1)) in V vs SCE. */
  readonly eGroundRedV: number;
  /** Excited-state reduction couple E_1/2(*PC^n / PC^(n-1)) in V vs SCE (oxidizing power in reductive quenching). */
  readonly eExcitedRedV: number;
  /** Excited-state oxidation couple E_1/2(PC^(n+1) / *PC^n) in V vs SCE (reducing power in oxidative quenching). */
  readonly eExcitedOxV: number;
  /** Preferred mechanistic manifold under typical photoredox conditions. */
  readonly primaryCyclePreference: QuenchingCycleMode | 'ambiphilic';
  /** True if the excited catalyst performs direct hydrogen-atom transfer (HAT) from unactivated C-H bonds. */
  readonly supportsDirectHat: boolean;
  /** Approximate maximum cleavable C(sp3)-H bond dissociation energy (kcal/mol) for direct HAT catalysts. */
  readonly maxHatBdeKcalMol?: number;
  /** Mechanistic & experimental notes. */
  readonly notes: string;
}

export interface PhotocatalystRedoxWindowSummary {
  readonly catalystId: string;
  /** Maximum donor E_ox oxidizable by *PC in reductive quenching: E_1/2(*PC / PC^-). */
  readonly reductiveCycleMaxOxV: number;
  /** Minimum acceptor E_red reducible by PC^- in reductive-quenching turnover: E_1/2(PC / PC^-). */
  readonly reductiveCycleMinRedV: number;
  /** Potential span of reductive quenching cycle (V). */
  readonly reductiveCycleSpanV: number;
  /** Minimum acceptor E_red reducible by *PC in oxidative quenching: E_1/2(PC^+ / *PC). */
  readonly oxidativeCycleMinRedV: number;
  /** Maximum donor E_ox oxidizable by PC^+ in oxidative-quenching turnover: E_1/2(PC^+ / PC). */
  readonly oxidativeCycleMaxOxV: number;
  /** Potential span of oxidative quenching cycle (V). */
  readonly oxidativeCycleSpanV: number;
  /** Most negative reduction potential accessible across either excited or reduced-ground state (V vs SCE). */
  readonly envelopeMinRedV: number;
  /** Most positive oxidation potential accessible across either excited or oxidized-ground state (V vs SCE). */
  readonly envelopeMaxOxV: number;
  /** Total redox envelope width across both cycles (V). */
  readonly envelopeTotalSpanV: number;
  /** Planck-Einstein photon wavelength hc / E_0,0 corresponding to E_0,0 (nm). */
  readonly wavelengthEquivalentE00Nm: number;
}

export interface RehmWellerKineticsResult {
  /** Rehm-Weller activation free energy barrier DeltaG^dagger (eV). */
  readonly activationFreeEnergyEv: number;
  /** Bimolecular electron-transfer quenching rate constant k_q (M^-1 s^-1). */
  readonly kqM1S1: number;
  /** Stern-Volmer quenching constant K_SV = k_q * tau (M^-1). */
  readonly ksvM1: number;
  /** Fraction of excited photocatalyst states intercepted by quencher: K_SV*[Q] / (1 + K_SV*[Q]). */
  readonly quenchingFraction: number;
}

export interface TurnoverStepAssessment {
  /** Catalyst ground-state couple potential used for regeneration (V vs SCE). */
  readonly catalystGroundPotentialV: number;
  /** Substrate/co-reagent/intermediate potential used for regeneration (V vs SCE). */
  readonly targetPotentialVsSceV: number;
  /** Thermodynamic driving force E_cell (V); positive means spontaneous regeneration. */
  readonly drivingForceV: number;
  /** Gibbs free energy change DeltaG_turnover (eV); negative means exergonic regeneration. */
  readonly deltaGEv: number;
  /** Gibbs free energy change DeltaG_turnover (kJ/mol). */
  readonly deltaGKjMol: number;
  /** Gibbs free energy change DeltaG_turnover (kcal/mol). */
  readonly deltaGKcalMol: number;
  /** Feasibility tier of the ground-state catalyst turnover step. */
  readonly feasibility: ThermodynamicFeasibilityTier;
  /** True when deltaGEv <= maxEndergonicDeltaGEv. */
  readonly isFeasible: boolean;
}

export interface QuenchingCycleAssessment {
  readonly mode: QuenchingCycleMode;
  /** Excited-state redox couple of the photocatalyst (V vs SCE). */
  readonly catalystExcitedPotentialV: number;
  /** Quencher redox potential converted to V vs SCE. */
  readonly substratePotentialVsSceV: number;
  /** Electrostatic work term Delta_w (eV) applied in Rehm-Weller equation (0 when disabled). */
  readonly coulombicWorkEv: number;
  /** Net electrochemical driving force -DeltaG_PET (V); positive is favorable. */
  readonly overpotentialV: number;
  /** Gibbs free energy of photoinduced electron transfer DeltaG_PET (eV). */
  readonly deltaGEv: number;
  /** Gibbs free energy of photoinduced electron transfer DeltaG_PET (kJ/mol). */
  readonly deltaGKjMol: number;
  /** Gibbs free energy of photoinduced electron transfer DeltaG_PET (kcal/mol). */
  readonly deltaGKcalMol: number;
  /** Thermodynamic feasibility classification for the primary quenching step. */
  readonly quenchFeasibility: ThermodynamicFeasibilityTier;
  /** True if primary excited-state quenching meets maxEndergonicDeltaGEv threshold. */
  readonly isQuenchFeasible: boolean;
  /** Estimated Rehm-Weller PET rate and Stern-Volmer efficiency at query [Q]. */
  readonly kinetics: RehmWellerKineticsResult;
  /** Optional ground-state catalyst regeneration assessment when counter-redox potential is supplied. */
  readonly turnoverStep: TurnoverStepAssessment | null;
  /** True if quenching (and turnover, when requireClosedCycle is active) is feasible. */
  readonly isCycleFeasible: boolean;
}

export interface PhotoredoxMatchQuery {
  /** Oxidation potential E_1/2(ox) of electron-rich substrate / donor quencher. */
  readonly substrateEOxV?: number;
  /** Reduction potential E_1/2(red) of electron-poor substrate / acceptor quencher. */
  readonly substrateERedV?: number;
  /** Explicit reduction potential for ground-state catalyst turnover in a reductive quenching cycle. */
  readonly turnoverERedV?: number;
  /** Explicit oxidation potential for ground-state catalyst turnover in an oxidative quenching cycle. */
  readonly turnoverEOxV?: number;
  /** Reference electrode for all input potentials (default: 'SCE'). */
  readonly referenceElectrode?: ReferenceElectrode;
  /** Filter or prefer a specific quenching manifold ('reductive' | 'oxidative' | 'any', default: 'any'). */
  readonly preferredCycle?: QuenchingCycleMode | 'any';
  /** Require ground-state catalyst turnover step to also be feasible whenever a counter-potential is present (default: true). */
  readonly requireClosedCycle?: boolean;
  /** Maximum endergonic DeltaG (eV) tolerated for irreversible fragmentation-driven ET (default: 0.05 eV). */
  readonly maxEndergonicDeltaGEv?: number;
  /** Target LED excitation wavelength (nm), e.g., 365, 390, 427, 450, 530, 660. */
  readonly irradiationWavelengthNm?: number;
  /** Exclude catalysts whose excitationWindowNm does not contain irradiationWavelengthNm (default: false). */
  readonly strictWavelengthFilter?: boolean;
  /** Restrict candidates to metal-free organic photocatalysts (default: false). */
  readonly metalFreeOnly?: boolean;
  /** Optional allow-list of photocatalyst families. */
  readonly families?: readonly PhotocatalystFamily[];
  /** Optional minimum triplet energy E_T (kcal/mol) filter. */
  readonly minTripletEnergyKcalMol?: number;
  /** Quencher concentration [Q] in mol/L for Stern-Volmer quenching kinetics (default: 0.1 M). */
  readonly quencherConcentrationM?: number;
  /** Reaction temperature in Kelvin (default: 298.15 K). */
  readonly temperatureK?: number;
  /** Include Rehm-Weller Coulombic work correction Delta_w (default: false). */
  readonly includeCoulombicWork?: boolean;
  /** Relative dielectric permittivity epsilon_r of solvent (default: 36.64 for MeCN). */
  readonly solventDielectric?: number;
  /** Encounter complex center-to-center distance r_DA in Angstroms (default: 7.0 A). */
  readonly encounterDistanceAngstrom?: number;
  /** Formal charge of electron-donor substrate prior to ET (default: 0). */
  readonly donorCharge?: number;
  /** Formal charge of electron-acceptor substrate prior to ET (default: 0). */
  readonly acceptorCharge?: number;
}

export interface PhotoredoxCatalystMatch {
  readonly catalyst: PhotocatalystRecord;
  readonly redoxWindow: PhotocatalystRedoxWindowSummary;
  /** Best feasible (or least-endergonic) quenching cycle mode for this query. */
  readonly bestCycleMode: QuenchingCycleMode;
  readonly reductiveCycle: QuenchingCycleAssessment | null;
  readonly oxidativeCycle: QuenchingCycleAssessment | null;
  /** True if at least one allowed cycle satisfies all thermodynamic & wavelength constraints. */
  readonly isFeasible: boolean;
  /** True if irradiationWavelengthNm is omitted or falls within catalyst.excitationWindowNm. */
  readonly wavelengthCompatible: boolean;
  /** Composite thermodynamic, kinetic (tau/eta_q), selectivity, and LED score in [0, 100]. */
  readonly suitabilityScore: number;
  /** Actionable mechanistic warnings and recommendations. */
  readonly diagnostics: readonly string[];
}

export interface PhotoredoxMatchReport {
  readonly queryNormalizedVsSce: {
    readonly substrateEOxVsSceV?: number;
    readonly substrateERedVsSceV?: number;
    readonly turnoverERedVsSceV?: number;
    readonly turnoverEOxVsSceV?: number;
    readonly maxEndergonicDeltaGEv: number;
  };
  /** Ranked feasible catalyst matches (highest suitabilityScore first). */
  readonly feasibleMatches: readonly PhotoredoxCatalystMatch[];
  /** Full evaluation of all candidate catalysts after family/metal-free filtering, sorted by suitability. */
  readonly allEvaluated: readonly PhotoredoxCatalystMatch[];
}

export interface TripletSensitizerMatch {
  readonly catalyst: PhotocatalystRecord;
  readonly substrateTripletEnergyKcalMol: number;
  /** DeltaG_EnT = E_T(substrate) - E_T(catalyst) in kcal/mol; negative is exergonic Dexter transfer. */
  readonly deltaGEnTKcalMol: number;
  readonly isFeasible: boolean;
  readonly wavelengthCompatible: boolean;
}

export interface DirectHatAssessment {
  readonly catalyst: PhotocatalystRecord;
  readonly substrateChBdeKcalMol: number;
  /** Estimated driving margin = maxHatBdeKcalMol - substrateChBdeKcalMol (kcal/mol). */
  readonly bdeMarginKcalMol: number;
  readonly polarityMatched: boolean;
  readonly isFeasible: boolean;
  readonly rationale: string;
}

/** Faraday constant in kJ / (mol * V), numerically equal to kJ/mol per eV. */
const EV_TO_KJ_MOL = 96.48533212;
/** Conversion factor from eV to kcal/mol. */
const EV_TO_KCAL_MOL = 23.060548;
/** Boltzmann constant k_B in eV / K. */
const KB_EV_PER_K = 8.617333262e-5;
/** Planck-Einstein hc constant in eV * nm. */
const HC_EV_NM = 1239.841984;
/** Electrostatic constant e^2 / (4 * pi * epsilon_0) in eV * Angstrom. */
const COULOMB_EV_ANGSTROM = 14.399645;
/** Diffusion-controlled bimolecular rate constant in MeCN at 298 K (M^-1 s^-1). */
const DEFAULT_K_DIFF_M1_S1 = 1.9e10;
/** Rehm-Weller intrinsic electron-transfer barrier DeltaG_0^dagger (2.4 kcal/mol = 0.104 eV). */
const DEFAULT_INTRINSIC_BARRIER_EV = 0.104;

/**
 * Potential offset E(ref vs SCE) in Volts such that:
 *   E(vs SCE) = E(vs ref) + REFERENCE_OFFSET_TO_SCE_V[ref]
 */
const REFERENCE_OFFSET_TO_SCE_V: Readonly<Record<ReferenceElectrode, number>> = {
  SCE: 0.0,
  'Fc+/Fc': 0.38, // Ferrocenium/ferrocene in MeCN vs aqueous SCE (Pavlishchuk & Addison)
  'Ag/AgCl': -0.045, // Sat. KCl (+0.197 V vs NHE) relative to SCE (+0.242 V vs NHE)
  'Ag/AgNO3': 0.3, // 0.01 M AgNO3 in MeCN vs SCE
  NHE: -0.241, // Normal Hydrogen Electrode (0.000 V) relative to SCE (+0.241 V vs NHE)
};

/**
 * Curated 24-Photocatalyst Redox & Photophysical Atlas (all potentials in V vs SCE).
 */
export const PHOTOREDOX_CATALYST_ATLAS: readonly PhotocatalystRecord[] = [
  {
    id: '[Ru(bpy)3]2+',
    fullName: "Tris(2,2'-bipyridine)ruthenium(II)",
    aliases: ['Ru(bpy)3', 'Ru(bpy)3Cl2', 'Ru(bpy)3(PF6)2', '[Ru(bpy)3](PF6)2'],
    family: 'Ru-polypyridyl',
    metalFree: false,
    groundCharge: 2,
    lambdaMaxNm: 452,
    excitationWindowNm: [400, 490],
    recommendedLedNm: 450,
    e00Ev: 2.12,
    tripletEnergyKcalMol: 48.9,
    tauNs: 1100,
    eGroundOxV: 1.29,
    eGroundRedV: -1.33,
    eExcitedRedV: 0.77,
    eExcitedOxV: -0.81,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Benchmark visible-light MLCT photocatalyst; long 1.1 us triplet lifetime in MeCN.',
  },
  {
    id: '[Ru(bpz)3]2+',
    fullName: "Tris(2,2'-bipyrazine)ruthenium(II)",
    aliases: ['Ru(bpz)3', '[Ru(bpz)3](PF6)2'],
    family: 'Ru-polypyridyl',
    metalFree: false,
    groundCharge: 2,
    lambdaMaxNm: 443,
    excitationWindowNm: [395, 485],
    recommendedLedNm: 450,
    e00Ev: 2.13,
    tripletEnergyKcalMol: 49.1,
    tauNs: 740,
    eGroundOxV: 1.86,
    eGroundRedV: -0.8,
    eExcitedRedV: 1.45,
    eExcitedOxV: -0.26,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Electron-deficient Ru(II) photooxidant; classical catalyst for radical-cation [2+2] cycloadditions.',
  },
  {
    id: '[Ru(bpm)3]2+',
    fullName: "Tris(2,2'-bipyrimidine)ruthenium(II)",
    aliases: ['Ru(bpm)3', '[Ru(bpm)3](PF6)2'],
    family: 'Ru-polypyridyl',
    metalFree: false,
    groundCharge: 2,
    lambdaMaxNm: 454,
    excitationWindowNm: [400, 490],
    recommendedLedNm: 450,
    e00Ev: 1.9,
    tripletEnergyKcalMol: 46.5,
    tauNs: 130,
    eGroundOxV: 1.69,
    eGroundRedV: -0.91,
    eExcitedRedV: 0.99,
    eExcitedOxV: -0.21,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Intermediate oxidizing Ru(II) polypyridyl complex bridging [Ru(bpy)3]2+ and [Ru(bpz)3]2+.',
  },
  {
    id: '[Ru(phen)3]2+',
    fullName: 'Tris(1,10-phenanthroline)ruthenium(II)',
    aliases: ['Ru(phen)3', 'Ru(phen)3Cl2', '[Ru(phen)3](PF6)2'],
    family: 'Ru-polypyridyl',
    metalFree: false,
    groundCharge: 2,
    lambdaMaxNm: 447,
    excitationWindowNm: [395, 485],
    recommendedLedNm: 450,
    e00Ev: 2.15,
    tripletEnergyKcalMol: 49.6,
    tauNs: 500,
    eGroundOxV: 1.26,
    eGroundRedV: -1.36,
    eExcitedRedV: 0.82,
    eExcitedOxV: -0.87,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Rigid phenanthroline analogue of [Ru(bpy)3]2+ with slightly stronger excited-state redox span.',
  },
  {
    id: 'fac-Ir(ppy)3',
    fullName: 'fac-Tris(2-phenylpyridinato-C2,N)iridium(III)',
    aliases: ['Ir(ppy)3', 'fac-[Ir(ppy)3]'],
    family: 'Ir-cyclometalated',
    metalFree: false,
    groundCharge: 0,
    lambdaMaxNm: 375,
    excitationWindowNm: [365, 465],
    recommendedLedNm: 427,
    e00Ev: 2.5,
    tripletEnergyKcalMol: 57.8,
    tauNs: 1900,
    eGroundOxV: 0.77,
    eGroundRedV: -2.19,
    eExcitedRedV: 0.31,
    eExcitedOxV: -1.73,
    primaryCyclePreference: 'oxidative',
    supportsDirectHat: false,
    notes: 'Canonical neutral Ir(III) strong photoreductant (-1.73 V vs SCE) and high-E_T triplet sensitizer.',
  },
  {
    id: '[Ir(ppy)2(dtbbpy)]+',
    fullName: "[4,4'-Bis(tert-butyl)-2,2'-bipyridine]bis(2-phenylpyridinato)iridium(III)",
    aliases: ['Ir(ppy)2(dtbbpy)PF6', '[Ir(ppy)2(dtbbpy)]PF6'],
    family: 'Ir-cyclometalated',
    metalFree: false,
    groundCharge: 1,
    lambdaMaxNm: 380,
    excitationWindowNm: [370, 480],
    recommendedLedNm: 450,
    e00Ev: 2.17,
    tripletEnergyKcalMol: 49.2,
    tauNs: 557,
    eGroundOxV: 1.21,
    eGroundRedV: -1.51,
    eExcitedRedV: 0.66,
    eExcitedOxV: -0.96,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Workhorse cationic Ir(III) complex with strong ground-state Ir(II) reducing power (-1.51 V).',
  },
  {
    id: '[Ir(dF(CF3)ppy)2(dtbbpy)]+',
    fullName: "[4,4'-Bis(tert-butyl)-2,2'-bipyridine]bis[3,5-difluoro-2-[5-(trifluoromethyl)-2-pyridinyl]phenyl]iridium(III)",
    aliases: ['Ir-dFCF3ppy', '[Ir(dF(CF3)ppy)2(dtbbpy)]PF6', 'Ir[dF(CF3)ppy]2(dtbbpy)PF6'],
    family: 'Ir-cyclometalated',
    metalFree: false,
    groundCharge: 1,
    lambdaMaxNm: 380,
    excitationWindowNm: [365, 460],
    recommendedLedNm: 427,
    e00Ev: 2.58,
    tripletEnergyKcalMol: 60.1,
    tauNs: 2300,
    eGroundOxV: 1.69,
    eGroundRedV: -1.37,
    eExcitedRedV: 1.21,
    eExcitedOxV: -0.89,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Premier dual Ni/photoredox & decarboxylative cross-coupling catalyst (+1.21 V / -1.37 V reductive cycle; E_T = 60.1 kcal/mol).',
  },
  {
    id: '[Ir(dF(Me)ppy)2(dtbbpy)]+',
    fullName: "[4,4'-Bis(tert-butyl)-2,2'-bipyridine]bis[3,5-difluoro-2-(5-methyl-2-pyridinyl)phenyl]iridium(III)",
    aliases: ['[Ir(dF(Me)ppy)2(dtbbpy)]PF6', 'Ir[dF(Me)ppy]2(dtbbpy)+'],
    family: 'Ir-cyclometalated',
    metalFree: false,
    groundCharge: 1,
    lambdaMaxNm: 368,
    excitationWindowNm: [365, 455],
    recommendedLedNm: 427,
    e00Ev: 2.41,
    tripletEnergyKcalMol: 56.4,
    tauNs: 1400,
    eGroundOxV: 1.49,
    eGroundRedV: -1.44,
    eExcitedRedV: 0.97,
    eExcitedOxV: -0.92,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Tuned fluorophenyl-methylpyridine Ir(III) complex widely used in oxidative PCET.',
  },
  {
    id: 'fac-Ir(dFppy)3',
    fullName: 'fac-Tris[2-(2,4-difluorophenyl)pyridinato-C2,N]iridium(III)',
    aliases: ['Ir(dFppy)3', '[Ir(dFppy)3]'],
    family: 'Ir-cyclometalated',
    metalFree: false,
    groundCharge: 0,
    lambdaMaxNm: 375,
    excitationWindowNm: [365, 445],
    recommendedLedNm: 405,
    e00Ev: 2.65,
    tripletEnergyKcalMol: 60.1,
    tauNs: 1600,
    eGroundOxV: 1.14,
    eGroundRedV: -2.11,
    eExcitedRedV: 0.54,
    eExcitedOxV: -1.51,
    primaryCyclePreference: 'oxidative',
    supportsDirectHat: false,
    notes: 'High triplet energy (60.1 kcal/mol) neutral fluorinated Ir(III) sensitizer and strong photoreductant.',
  },
  {
    id: "[Ir(dF(CF3)ppy)2(5,5'-dCF3-bpy)]+",
    fullName: "[5,5'-Bis(trifluoromethyl)-2,2'-bipyridine]bis[3,5-difluoro-2-[5-(trifluoromethyl)-2-pyridinyl]phenyl]iridium(III)",
    aliases: ['[Ir(dF(CF3)ppy)2(5,5-dCF3bpy)]PF6', 'Knowles-Ir-dCF3bpy'],
    family: 'Ir-cyclometalated',
    metalFree: false,
    groundCharge: 1,
    lambdaMaxNm: 395,
    excitationWindowNm: [370, 470],
    recommendedLedNm: 450,
    e00Ev: 2.37,
    tripletEnergyKcalMol: 54.6,
    tauNs: 2400,
    eGroundOxV: 1.94,
    eGroundRedV: -0.69,
    eExcitedRedV: 1.68,
    eExcitedOxV: -0.43,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Strongly oxidizing perfluorinated Ir(III) photocatalyst (+1.68 V excited oxidant; long 2.4 us lifetime).',
  },
  {
    id: '[Cu(dap)2]+',
    fullName: 'Bis[2,9-bis(4-methoxyphenyl)-1,10-phenanthroline]copper(I)',
    aliases: ['Cu(dap)2Cl', '[Cu(dap)2]Cl', 'Cu(dap)2+'],
    family: 'Earth-Abundant-Metal',
    metalFree: false,
    groundCharge: 1,
    lambdaMaxNm: 537,
    excitationWindowNm: [440, 580],
    recommendedLedNm: 530,
    e00Ev: 2.05,
    tripletEnergyKcalMol: 47.3,
    tauNs: 270,
    eGroundOxV: 0.62,
    eGroundRedV: -1.65,
    eExcitedRedV: 0.4,
    eExcitedOxV: -1.43,
    primaryCyclePreference: 'oxidative',
    supportsDirectHat: false,
    notes: 'Earth-abundant green-light Cu(I) photoreductant (-1.43 V) supporting inner-sphere radical rebound (ATRA).',
  },
  {
    id: '4CzIPN',
    fullName: '1,2,3,5-Tetrakis(carbazol-9-yl)-4,6-dicyanobenzene',
    aliases: ['2,4,5,6-tetra(9H-carbazol-9-yl)isophthalonitrile'],
    family: 'Cyanoarene-TADF',
    metalFree: true,
    groundCharge: 0,
    lambdaMaxNm: 435,
    excitationWindowNm: [390, 475],
    recommendedLedNm: 450,
    e00Ev: 2.67,
    tripletEnergyKcalMol: 59.6,
    tauNs: 5100,
    eGroundOxV: 1.49,
    eGroundRedV: -1.24,
    eExcitedRedV: 1.43,
    eExcitedOxV: -1.18,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Benchmark metal-free TADF organophotocatalyst; broad 2.67 V redox window and 5.1 us delayed lifetime.',
  },
  {
    id: '3DPAFIPN',
    fullName: '2,4,6-Tris(diphenylamino)-5-fluoroisophthalonitrile',
    aliases: ['3-DPAFIPN'],
    family: 'Cyanoarene-TADF',
    metalFree: true,
    groundCharge: 0,
    lambdaMaxNm: 395,
    excitationWindowNm: [380, 465],
    recommendedLedNm: 450,
    e00Ev: 2.68,
    tripletEnergyKcalMol: 58.8,
    tauNs: 4200,
    eGroundOxV: 1.3,
    eGroundRedV: -1.59,
    eExcitedRedV: 1.09,
    eExcitedOxV: -1.38,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Electron-rich cyanoarene TADF catalyst with enhanced ground (-1.59 V) and excited (-1.38 V) reducing power.',
  },
  {
    id: '3DPA2FBN',
    fullName: '2,4,6-Tris(diphenylamino)-3,5-difluorobenzonitrile',
    aliases: ['3-DPA2FBN'],
    family: 'Cyanoarene-TADF',
    metalFree: true,
    groundCharge: 0,
    lambdaMaxNm: 385,
    excitationWindowNm: [375, 455],
    recommendedLedNm: 427,
    e00Ev: 2.84,
    tripletEnergyKcalMol: 61.1,
    tauNs: 4200,
    eGroundOxV: 1.24,
    eGroundRedV: -1.92,
    eExcitedRedV: 0.92,
    eExcitedOxV: -1.6,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Strongly reducing TADF benzonitrile (-1.60 V excited, -1.92 V radical anion) replacing fac-Ir(ppy)3.',
  },
  {
    id: '4ClCzIPN',
    fullName: '1,2,3,5-Tetrakis(3,6-dichlorocarbazol-9-yl)-4,6-dicyanobenzene',
    aliases: ['4-ClCzIPN', 'Octachloro-4CzIPN'],
    family: 'Cyanoarene-TADF',
    metalFree: true,
    groundCharge: 0,
    lambdaMaxNm: 420,
    excitationWindowNm: [385, 465],
    recommendedLedNm: 440,
    e00Ev: 2.77,
    tripletEnergyKcalMol: 60.4,
    tauNs: 2900,
    eGroundOxV: 1.79,
    eGroundRedV: -1.06,
    eExcitedRedV: 1.71,
    eExcitedOxV: -0.98,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Chlorinated TADF cyanoarene offering strong +1.71 V excited-state oxidizing power.',
  },
  {
    id: 'Mes-Acr+',
    fullName: '9-Mesityl-10-methylacridinium',
    aliases: ['[Mes-Acr-Me]+', 'Mes-Acr-Me+', 'Fukuzumi catalyst', '9-mesityl-10-methylacridinium perchlorate'],
    family: 'Acridinium',
    metalFree: true,
    groundCharge: 1,
    lambdaMaxNm: 430,
    excitationWindowNm: [390, 465],
    recommendedLedNm: 450,
    e00Ev: 2.63,
    tripletEnergyKcalMol: 54.7,
    tauNs: 6,
    eGroundOxV: 2.2,
    eGroundRedV: -0.57,
    eExcitedRedV: 2.06,
    eExcitedOxV: -0.43,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Fukuzumi acridinium super-photooxidant (+2.06 V vs SCE); oxidizes unactivated alkenes and arenes via reductive quenching.',
  },
  {
    id: 'Mes-tBu2-Acr-Ph+',
    fullName: '9-Mesityl-3,6-di-tert-butyl-10-phenylacridinium',
    aliases: ['Nicewicz catalyst', 'Mes-Acr-Ph+', '[Mes-tBu2-Acr-Ph]BF4'],
    family: 'Acridinium',
    metalFree: true,
    groundCharge: 1,
    lambdaMaxNm: 422,
    excitationWindowNm: [390, 465],
    recommendedLedNm: 450,
    e00Ev: 2.67,
    tripletEnergyKcalMol: 55.2,
    tauNs: 14,
    eGroundOxV: 2.25,
    eGroundRedV: -0.59,
    eExcitedRedV: 2.08,
    eExcitedOxV: -0.42,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Sterically shielded N-phenyl acridinium resisting radical addition/bleaching with 14 ns singlet CT lifetime.',
  },
  {
    id: 'TPT+',
    fullName: '2,4,6-Triphenylpyrylium',
    aliases: ['TPP+', 'Triphenylpyrylium tetrafluoroborate', '[TPT]BF4'],
    family: 'Pyrylium-Photooxidant',
    metalFree: true,
    groundCharge: 1,
    lambdaMaxNm: 406,
    excitationWindowNm: [370, 445],
    recommendedLedNm: 405,
    e00Ev: 2.84,
    tripletEnergyKcalMol: 53.0,
    tauNs: 4.2,
    eGroundOxV: 2.5,
    eGroundRedV: -0.29,
    eExcitedRedV: 2.55,
    eExcitedOxV: -0.34,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Extreme singlet photooxidant (+2.55 V vs SCE); charge-shift reductive quenching avoids back-electron-transfer Coulomb attraction.',
  },
  {
    id: 'Eosin Y',
    fullName: "2',4',5',7'-Tetrabromofluorescein dianion",
    aliases: ['EY', 'EY2-', 'Eosin Y disodium'],
    family: 'Xanthene-Organic',
    metalFree: true,
    groundCharge: -2,
    lambdaMaxNm: 539,
    excitationWindowNm: [480, 560],
    recommendedLedNm: 530,
    e00Ev: 1.89,
    tripletEnergyKcalMol: 43.6,
    tauNs: 24000,
    eGroundOxV: 0.78,
    eGroundRedV: -1.06,
    eExcitedRedV: 0.83,
    eExcitedOxV: -1.11,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Inexpensive green-light (530 nm) xanthene dye operating from its 24 us triplet state in polar basic media.',
  },
  {
    id: 'Rose Bengal',
    fullName: "4,5,6,7-Tetrachloro-2',4',5',7'-tetraiodofluorescein dianion",
    aliases: ['RB', 'RB2-', 'Rose Bengal disodium'],
    family: 'Xanthene-Organic',
    metalFree: true,
    groundCharge: -2,
    lambdaMaxNm: 549,
    excitationWindowNm: [495, 575],
    recommendedLedNm: 530,
    e00Ev: 1.8,
    tripletEnergyKcalMol: 40.9,
    tauNs: 95000,
    eGroundOxV: 0.84,
    eGroundRedV: -0.99,
    eExcitedRedV: 0.81,
    eExcitedOxV: -0.96,
    primaryCyclePreference: 'ambiphilic',
    supportsDirectHat: false,
    notes: 'Green-light halogenated xanthene with high intersystem crossing yield; also potent 1O2 sensitizer under air.',
  },
  {
    id: 'Methylene Blue',
    fullName: '3,7-Bis(dimethylamino)phenothiazin-5-ium',
    aliases: ['MB+', 'Methylene Blue chloride'],
    family: 'Xanthene-Organic',
    metalFree: true,
    groundCharge: 1,
    lambdaMaxNm: 665,
    excitationWindowNm: [590, 685],
    recommendedLedNm: 660,
    e00Ev: 1.44,
    tripletEnergyKcalMol: 33.2,
    tauNs: 32000,
    eGroundOxV: 1.13,
    eGroundRedV: -0.3,
    eExcitedRedV: 1.14,
    eExcitedOxV: -0.31,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: false,
    notes: 'Deep-red (660 nm) penetrating thiazine triplet photooxidant (+1.14 V) eliminating blue/UV functional-group photolysis.',
  },
  {
    id: 'Ph-PTZ',
    fullName: '10-Phenyl-10H-phenothiazine',
    aliases: ['PTH', '10-phenylphenothiazine', 'N-phenylphenothiazine'],
    family: 'Phenothiazine-Photoreductant',
    metalFree: true,
    groundCharge: 0,
    lambdaMaxNm: 320,
    excitationWindowNm: [350, 405],
    recommendedLedNm: 390,
    e00Ev: 2.78,
    tripletEnergyKcalMol: 57.0,
    tauNs: 4.5,
    eGroundOxV: 0.68,
    eGroundRedV: -2.95,
    eExcitedRedV: -0.17,
    eExcitedOxV: -2.1,
    primaryCyclePreference: 'oxidative',
    supportsDirectHat: false,
    notes: 'Potent metal-free photoreductant (-2.10 V vs SCE) capable of mesolytic reduction of unactivated aryl halides under 390 nm LEDs.',
  },
  {
    id: 'Ph-Phenoxazine',
    fullName: '3,7-Di(4-biphenyl)-10-(1-naphthyl)-10H-phenoxazine',
    aliases: ['Miyake phenoxazine', 'Naphthyl-biphenyl-phenoxazine'],
    family: 'Phenothiazine-Photoreductant',
    metalFree: true,
    groundCharge: 0,
    lambdaMaxNm: 388,
    excitationWindowNm: [370, 450],
    recommendedLedNm: 405,
    e00Ev: 2.45,
    tripletEnergyKcalMol: 56.5,
    tauNs: 480000,
    eGroundOxV: 0.65,
    eGroundRedV: -2.6,
    eExcitedRedV: -0.15,
    eExcitedOxV: -1.8,
    primaryCyclePreference: 'oxidative',
    supportsDirectHat: false,
    notes: 'Visible-light CT-triplet phenoxazine photoreductant (-1.80 V triplet; ultralong 480 us lifetime for O-ATRP & dehalogenation).',
  },
  {
    id: 'TBADT',
    fullName: 'Tetra-n-butylammonium decatungstate',
    aliases: ['(nBu4N)4[W10O32]', '[W10O32]4-', 'decatungstate'],
    family: 'Polyoxometalate-HAT',
    metalFree: false,
    groundCharge: -4,
    lambdaMaxNm: 324,
    excitationWindowNm: [340, 400],
    recommendedLedNm: 390,
    e00Ev: 2.85,
    tripletEnergyKcalMol: 61.0,
    tauNs: 55,
    eGroundOxV: 2.4,
    eGroundRedV: -0.97,
    eExcitedRedV: 1.88,
    eExcitedOxV: -0.45,
    primaryCyclePreference: 'reductive',
    supportsDirectHat: true,
    maxHatBdeKcalMol: 98,
    notes: 'Polyoxometalate direct C(sp3)-H HAT catalyst (cleaves hydridic/unactivated C-H up to ~98 kcal/mol) & +1.88 V SET photooxidant under 365-390 nm LEDs.',
  },
];

function normalizeIdentifier(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * Look up a photocatalyst in the 24-catalyst atlas by canonical ID, full name, or synonym/alias.
 */
export function getPhotocatalystById(idOrAlias: string): PhotocatalystRecord | undefined {
  const key = normalizeIdentifier(idOrAlias);
  if (!key) {
    return undefined;
  }
  return PHOTOREDOX_CATALYST_ATLAS.find(
    (cat) =>
      normalizeIdentifier(cat.id) === key ||
      normalizeIdentifier(cat.fullName) === key ||
      cat.aliases.some((alias) => normalizeIdentifier(alias) === key),
  );
}

/**
 * Convert an electrochemical half-wave potential from `reference` to Volts vs SCE.
 */
export function convertPotentialToSce(
  potentialV: number,
  reference: ReferenceElectrode = 'SCE',
): number {
  if (!Number.isFinite(potentialV)) {
    throw new RangeError(`Electrode potential must be a finite number (got ${String(potentialV)}).`);
  }
  const offset = REFERENCE_OFFSET_TO_SCE_V[reference];
  if (offset === undefined) {
    throw new RangeError(`Unsupported reference electrode: ${String(reference)}.`);
  }
  return roundTo(potentialV + offset, 4);
}

/**
 * Convert an electrochemical half-wave potential from Volts vs SCE to `targetReference`.
 */
export function convertPotentialFromSce(
  potentialVsSceV: number,
  targetReference: ReferenceElectrode,
): number {
  if (!Number.isFinite(potentialVsSceV)) {
    throw new RangeError(
      `Potential vs SCE must be a finite number (got ${String(potentialVsSceV)}).`,
    );
  }
  const offset = REFERENCE_OFFSET_TO_SCE_V[targetReference];
  if (offset === undefined) {
    throw new RangeError(`Unsupported target reference electrode: ${String(targetReference)}.`);
  }
  return roundTo(potentialVsSceV - offset, 4);
}

/**
 * Compute full redox window metrics for a photocatalyst across both reductive and oxidative quenching cycles.
 */
export function computePhotocatalystRedoxWindow(
  catalyst: PhotocatalystRecord,
): PhotocatalystRedoxWindowSummary {
  const reductiveCycleMaxOxV = catalyst.eExcitedRedV;
  const reductiveCycleMinRedV = catalyst.eGroundRedV;
  const reductiveCycleSpanV = roundTo(reductiveCycleMaxOxV - reductiveCycleMinRedV, 4);

  const oxidativeCycleMinRedV = catalyst.eExcitedOxV;
  const oxidativeCycleMaxOxV = catalyst.eGroundOxV;
  const oxidativeCycleSpanV = roundTo(oxidativeCycleMaxOxV - oxidativeCycleMinRedV, 4);

  const envelopeMinRedV = Math.min(oxidativeCycleMinRedV, reductiveCycleMinRedV);
  const envelopeMaxOxV = Math.max(reductiveCycleMaxOxV, oxidativeCycleMaxOxV);
  const envelopeTotalSpanV = roundTo(envelopeMaxOxV - envelopeMinRedV, 4);

  return {
    catalystId: catalyst.id,
    reductiveCycleMaxOxV,
    reductiveCycleMinRedV,
    reductiveCycleSpanV,
    oxidativeCycleMinRedV,
    oxidativeCycleMaxOxV,
    oxidativeCycleSpanV,
    envelopeMinRedV,
    envelopeMaxOxV,
    envelopeTotalSpanV,
    wavelengthEquivalentE00Nm: roundTo(HC_EV_NM / catalyst.e00Ev, 2),
  };
}

/**
 * Classify Gibbs free energy of electron transfer into standard photoredox feasibility tiers.
 */
export function classifyThermodynamicFeasibility(deltaGEv: number): ThermodynamicFeasibilityTier {
  if (deltaGEv <= -0.05) {
    return 'exergonic';
  }
  if (deltaGEv <= 0.05) {
    return 'isoergonic';
  }
  if (deltaGEv <= 0.2) {
    return 'marginally_endergonic';
  }
  return 'infeasible';
}

/**
 * Compute Rehm-Weller electron-transfer activation barrier, bimolecular quenching rate constant k_q,
 * and Stern-Volmer excited-state quenching efficiency eta_q.
 */
export function computeRehmWellerQuenchingKinetics(params: {
  readonly deltaGEv: number;
  readonly tauNs: number;
  readonly quencherConcentrationM?: number;
  readonly temperatureK?: number;
  readonly kDiffM1S1?: number;
  readonly intrinsicBarrierEv?: number;
}): RehmWellerKineticsResult {
  const {
    deltaGEv,
    tauNs,
    quencherConcentrationM = 0.1,
    temperatureK = 298.15,
    kDiffM1S1 = DEFAULT_K_DIFF_M1_S1,
    intrinsicBarrierEv = DEFAULT_INTRINSIC_BARRIER_EV,
  } = params;

  if (!Number.isFinite(deltaGEv)) {
    throw new RangeError('deltaGEv must be finite.');
  }
  if (!Number.isFinite(tauNs) || tauNs <= 0) {
    throw new RangeError('tauNs must be a positive finite number.');
  }
  if (!Number.isFinite(quencherConcentrationM) || quencherConcentrationM <= 0) {
    throw new RangeError('quencherConcentrationM must be a positive finite number.');
  }
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError('temperatureK must be a positive finite number.');
  }

  const halfDg = 0.5 * deltaGEv;
  const activationFreeEnergyEv =
    halfDg + Math.sqrt(halfDg * halfDg + intrinsicBarrierEv * intrinsicBarrierEv);

  const thermalEv = KB_EV_PER_K * temperatureK;
  // Clamp exponents to prevent IEEE-754 overflow for strongly uphill ET
  const expBarrier = Math.exp(Math.min(100, activationFreeEnergyEv / thermalEv));
  const expThermodynamic = Math.exp(Math.min(100, deltaGEv / thermalEv));

  const kqM1S1 = kDiffM1S1 / (1 + 0.25 * (expBarrier + expThermodynamic));
  const tauSeconds = tauNs * 1e-9;
  const ksvM1 = kqM1S1 * tauSeconds;
  const ksvQ = ksvM1 * quencherConcentrationM;
  const quenchingFraction = ksvQ / (1 + ksvQ);

  return {
    activationFreeEnergyEv: roundTo(activationFreeEnergyEv, 5),
    kqM1S1,
    ksvM1,
    quenchingFraction: roundTo(quenchingFraction, 6),
  };
}

function computeCoulombicWorkEv(params: {
  donorChargeBefore: number;
  acceptorChargeBefore: number;
  solventDielectric: number;
  encounterDistanceAngstrom: number;
}): number {
  const { donorChargeBefore, acceptorChargeBefore, solventDielectric, encounterDistanceAngstrom } =
    params;
  if (solventDielectric <= 0 || encounterDistanceAngstrom <= 0) {
    throw new RangeError('solventDielectric and encounterDistanceAngstrom must be positive.');
  }
  // w_p - w_r = (e^2 / (4*pi*eps0*eps_r*r)) * [(z_D + 1)*(z_A - 1) - z_D*z_A]
  const chargeFactor = acceptorChargeBefore - donorChargeBefore - 1;
  return (COULOMB_EV_ANGSTROM / (solventDielectric * encounterDistanceAngstrom)) * chargeFactor;
}

function buildTurnoverStep(params: {
  mode: QuenchingCycleMode;
  catalyst: PhotocatalystRecord;
  targetPotentialVsSceV: number;
  maxEndergonicDeltaGEv: number;
}): TurnoverStepAssessment {
  const { mode, catalyst, targetPotentialVsSceV, maxEndergonicDeltaGEv } = params;
  // In reductive quenching turnover, PC^(n-1) reduces target acceptor:
  //   DeltaG_turnover = E_1/2(PC^n / PC^(n-1)) - E_red(target)
  // In oxidative quenching turnover, PC^(n+1) oxidizes target donor:
  //   DeltaG_turnover = E_ox(target) - E_1/2(PC^(n+1) / PC^n)
  const catalystGroundPotentialV =
    mode === 'reductive' ? catalyst.eGroundRedV : catalyst.eGroundOxV;
  const deltaGEv =
    mode === 'reductive'
      ? roundTo(catalystGroundPotentialV - targetPotentialVsSceV, 4)
      : roundTo(targetPotentialVsSceV - catalystGroundPotentialV, 4);

  return {
    catalystGroundPotentialV,
    targetPotentialVsSceV,
    drivingForceV: roundTo(-deltaGEv, 4),
    deltaGEv,
    deltaGKjMol: roundTo(deltaGEv * EV_TO_KJ_MOL, 2),
    deltaGKcalMol: roundTo(deltaGEv * EV_TO_KCAL_MOL, 2),
    feasibility: classifyThermodynamicFeasibility(deltaGEv),
    isFeasible: deltaGEv <= maxEndergonicDeltaGEv,
  };
}

function computeCycleSuitabilityScore(params: {
  catalyst: PhotocatalystRecord;
  cycle: QuenchingCycleAssessment;
  wavelengthCompatible: boolean;
  irradiationWavelengthNm?: number;
  maxEndergonicDeltaGEv: number;
}): number {
  const { catalyst, cycle, wavelengthCompatible, irradiationWavelengthNm, maxEndergonicDeltaGEv } =
    params;

  // 1. Kinetic Stern-Volmer interception score (0..45)
  const kineticScore = 45 * cycle.kinetics.quenchingFraction;

  // 2. Thermodynamic driving-force selectivity score (0..30)
  let thermoScore = 0;
  const dg = cycle.deltaGEv;
  if (dg <= -0.1 && dg >= -0.55) {
    thermoScore = 30; // Ideal mild-to-moderate exergonic window: fast PET without indiscriminate over-redox
  } else if (dg < -0.55) {
    // Gentle taper for large excess overpotential (> 0.55 V) down to 18 pts
    thermoScore = Math.max(18, 30 - 10 * (-0.55 - dg));
  } else if (dg <= maxEndergonicDeltaGEv) {
    // Interpolate across (-0.10 .. maxEndergonicDeltaGEv] from 30 down to 8
    const span = Math.max(0.05, maxEndergonicDeltaGEv - -0.1);
    const frac = (maxEndergonicDeltaGEv - dg) / span;
    thermoScore = 8 + 22 * Math.max(0, Math.min(1, frac));
  } else {
    // Endergonic beyond tolerance: decay rapidly toward 0
    thermoScore = Math.max(0, 6 * Math.exp(-(dg - maxEndergonicDeltaGEv) / 0.15));
  }

  // 3. Catalyst regeneration / closed-cycle score (0..15)
  let turnoverScore = 15;
  if (cycle.turnoverStep !== null) {
    if (cycle.turnoverStep.isFeasible) {
      turnoverScore = cycle.turnoverStep.deltaGEv <= -0.05 ? 15 : 11;
    } else {
      turnoverScore = Math.max(
        0,
        4 * Math.exp(-(cycle.turnoverStep.deltaGEv - maxEndergonicDeltaGEv) / 0.2),
      );
    }
  }

  // 4. Excitation wavelength alignment score (0..10)
  let wavelengthScore = 10;
  if (irradiationWavelengthNm !== undefined) {
    if (!wavelengthCompatible) {
      wavelengthScore = 0;
    } else {
      const distFromRec = Math.abs(irradiationWavelengthNm - catalyst.recommendedLedNm);
      wavelengthScore = Math.max(6, 10 - distFromRec / 12);
    }
  } else {
    // Slight preference for visible-light (>= 400 nm) over UV-A (< 400 nm) when unspecified
    wavelengthScore = catalyst.recommendedLedNm >= 400 ? 10 : 7.5;
  }

  const rawTotal = kineticScore + thermoScore + turnoverScore + wavelengthScore;
  const penaltyMultiplier = cycle.isCycleFeasible && wavelengthCompatible ? 1 : 0.45;
  return roundTo(Math.min(100, Math.max(0, rawTotal * penaltyMultiplier)), 2);
}

/**
 * Evaluate and rank the curated 24-photocatalyst atlas against substrate E_ox / E_red
 * for reductive and oxidative quenching cycles.
 */
export function matchPhotoredoxCatalysts(query: PhotoredoxMatchQuery): PhotoredoxMatchReport {
  const {
    substrateEOxV,
    substrateERedV,
    turnoverERedV,
    turnoverEOxV,
    referenceElectrode = 'SCE',
    preferredCycle = 'any',
    requireClosedCycle = true,
    maxEndergonicDeltaGEv = 0.05,
    irradiationWavelengthNm,
    strictWavelengthFilter = false,
    metalFreeOnly = false,
    families,
    minTripletEnergyKcalMol,
    quencherConcentrationM = 0.1,
    temperatureK = 298.15,
    includeCoulombicWork = false,
    solventDielectric = 36.64,
    encounterDistanceAngstrom = 7.0,
    donorCharge = 0,
    acceptorCharge = 0,
  } = query;

  if (substrateEOxV === undefined && substrateERedV === undefined) {
    throw new Error(
      'matchPhotoredoxCatalysts requires at least one of substrateEOxV or substrateERedV.',
    );
  }
  if (!Number.isFinite(maxEndergonicDeltaGEv)) {
    throw new RangeError('maxEndergonicDeltaGEv must be a finite number.');
  }
  if (
    irradiationWavelengthNm !== undefined &&
    (!Number.isFinite(irradiationWavelengthNm) || irradiationWavelengthNm <= 0)
  ) {
    throw new RangeError('irradiationWavelengthNm must be a positive finite wavelength in nm.');
  }

  const oxVsSce =
    substrateEOxV !== undefined
      ? convertPotentialToSce(substrateEOxV, referenceElectrode)
      : undefined;
  const redVsSce =
    substrateERedV !== undefined
      ? convertPotentialToSce(substrateERedV, referenceElectrode)
      : undefined;
  const explicitTurnoverRedVsSce =
    turnoverERedV !== undefined
      ? convertPotentialToSce(turnoverERedV, referenceElectrode)
      : undefined;
  const explicitTurnoverOxVsSce =
    turnoverEOxV !== undefined
      ? convertPotentialToSce(turnoverEOxV, referenceElectrode)
      : undefined;

  const effectiveReductiveTurnoverV = explicitTurnoverRedVsSce ?? redVsSce;
  const effectiveOxidativeTurnoverV = explicitTurnoverOxVsSce ?? oxVsSce;

  const familySet = families && families.length > 0 ? new Set(families) : null;

  const candidates = PHOTOREDOX_CATALYST_ATLAS.filter((cat) => {
    if (metalFreeOnly && !cat.metalFree) {
      return false;
    }
    if (familySet !== null && !familySet.has(cat.family)) {
      return false;
    }
    if (
      minTripletEnergyKcalMol !== undefined &&
      cat.tripletEnergyKcalMol < minTripletEnergyKcalMol
    ) {
      return false;
    }
    if (
      strictWavelengthFilter &&
      irradiationWavelengthNm !== undefined &&
      (irradiationWavelengthNm < cat.excitationWindowNm[0] ||
        irradiationWavelengthNm > cat.excitationWindowNm[1])
    ) {
      return false;
    }
    return true;
  });

  const evaluated: PhotoredoxCatalystMatch[] = candidates.map((catalyst) => {
    const redoxWindow = computePhotocatalystRedoxWindow(catalyst);
    const wavelengthCompatible =
      irradiationWavelengthNm === undefined ||
      (irradiationWavelengthNm >= catalyst.excitationWindowNm[0] &&
        irradiationWavelengthNm <= catalyst.excitationWindowNm[1]);

    // 1. Reductive quenching evaluation (*PC oxidizes substrateEOxV)
    let reductiveCycle: QuenchingCycleAssessment | null = null;
    if (oxVsSce !== undefined && (preferredCycle === 'any' || preferredCycle === 'reductive')) {
      const coulombicWorkEv = includeCoulombicWork
        ? roundTo(
            computeCoulombicWorkEv({
              donorChargeBefore: donorCharge,
              acceptorChargeBefore: catalyst.groundCharge,
              solventDielectric,
              encounterDistanceAngstrom,
            }),
            4,
          )
        : 0;
      const deltaGEv = roundTo(oxVsSce - catalyst.eExcitedRedV + coulombicWorkEv, 4);
      const isQuenchFeasible = deltaGEv <= maxEndergonicDeltaGEv;
      const kinetics = computeRehmWellerQuenchingKinetics({
        deltaGEv,
        tauNs: catalyst.tauNs,
        quencherConcentrationM,
        temperatureK,
      });
      const turnoverStep =
        effectiveReductiveTurnoverV !== undefined
          ? buildTurnoverStep({
              mode: 'reductive',
              catalyst,
              targetPotentialVsSceV: effectiveReductiveTurnoverV,
              maxEndergonicDeltaGEv,
            })
          : null;
      const isCycleFeasible =
        isQuenchFeasible && (!requireClosedCycle || turnoverStep === null || turnoverStep.isFeasible);

      reductiveCycle = {
        mode: 'reductive',
        catalystExcitedPotentialV: catalyst.eExcitedRedV,
        substratePotentialVsSceV: oxVsSce,
        coulombicWorkEv,
        overpotentialV: roundTo(-deltaGEv, 4),
        deltaGEv,
        deltaGKjMol: roundTo(deltaGEv * EV_TO_KJ_MOL, 2),
        deltaGKcalMol: roundTo(deltaGEv * EV_TO_KCAL_MOL, 2),
        quenchFeasibility: classifyThermodynamicFeasibility(deltaGEv),
        isQuenchFeasible,
        kinetics,
        turnoverStep,
        isCycleFeasible,
      };
    }

    // 2. Oxidative quenching evaluation (*PC reduces substrateERedV)
    let oxidativeCycle: QuenchingCycleAssessment | null = null;
    if (redVsSce !== undefined && (preferredCycle === 'any' || preferredCycle === 'oxidative')) {
      const coulombicWorkEv = includeCoulombicWork
        ? roundTo(
            computeCoulombicWorkEv({
              donorChargeBefore: catalyst.groundCharge,
              acceptorChargeBefore: acceptorCharge,
              solventDielectric,
              encounterDistanceAngstrom,
            }),
            4,
          )
        : 0;
      const deltaGEv = roundTo(catalyst.eExcitedOxV - redVsSce + coulombicWorkEv, 4);
      const isQuenchFeasible = deltaGEv <= maxEndergonicDeltaGEv;
      const kinetics = computeRehmWellerQuenchingKinetics({
        deltaGEv,
        tauNs: catalyst.tauNs,
        quencherConcentrationM,
        temperatureK,
      });
      const turnoverStep =
        effectiveOxidativeTurnoverV !== undefined
          ? buildTurnoverStep({
              mode: 'oxidative',
              catalyst,
              targetPotentialVsSceV: effectiveOxidativeTurnoverV,
              maxEndergonicDeltaGEv,
            })
          : null;
      const isCycleFeasible =
        isQuenchFeasible && (!requireClosedCycle || turnoverStep === null || turnoverStep.isFeasible);

      oxidativeCycle = {
        mode: 'oxidative',
        catalystExcitedPotentialV: catalyst.eExcitedOxV,
        substratePotentialVsSceV: redVsSce,
        coulombicWorkEv,
        overpotentialV: roundTo(-deltaGEv, 4),
        deltaGEv,
        deltaGKjMol: roundTo(deltaGEv * EV_TO_KJ_MOL, 2),
        deltaGKcalMol: roundTo(deltaGEv * EV_TO_KCAL_MOL, 2),
        quenchFeasibility: classifyThermodynamicFeasibility(deltaGEv),
        isQuenchFeasible,
        kinetics,
        turnoverStep,
        isCycleFeasible,
      };
    }

    const redScore =
      reductiveCycle !== null
        ? computeCycleSuitabilityScore({
            catalyst,
            cycle: reductiveCycle,
            wavelengthCompatible,
            irradiationWavelengthNm,
            maxEndergonicDeltaGEv,
          })
        : -1;
    const oxScore =
      oxidativeCycle !== null
        ? computeCycleSuitabilityScore({
            catalyst,
            cycle: oxidativeCycle,
            wavelengthCompatible,
            irradiationWavelengthNm,
            maxEndergonicDeltaGEv,
          })
        : -1;

    let bestCycleMode: QuenchingCycleMode;
    if (reductiveCycle !== null && oxidativeCycle !== null) {
      if (reductiveCycle.isCycleFeasible !== oxidativeCycle.isCycleFeasible) {
        bestCycleMode = reductiveCycle.isCycleFeasible ? 'reductive' : 'oxidative';
      } else {
        bestCycleMode = redScore >= oxScore ? 'reductive' : 'oxidative';
      }
    } else if (reductiveCycle !== null) {
      bestCycleMode = 'reductive';
    } else {
      bestCycleMode = 'oxidative';
    }

    const bestAssessment = bestCycleMode === 'reductive' ? reductiveCycle : oxidativeCycle;
    const suitabilityScore = Math.max(0, bestCycleMode === 'reductive' ? redScore : oxScore);
    const isFeasible = Boolean(bestAssessment?.isCycleFeasible) && wavelengthCompatible;

    const diagnostics: string[] = [];
    if (!wavelengthCompatible && irradiationWavelengthNm !== undefined) {
      diagnostics.push(
        `Requested ${irradiationWavelengthNm} nm LED falls outside ${catalyst.id} excitation window [${catalyst.excitationWindowNm[0]}-${catalyst.excitationWindowNm[1]} nm].`,
      );
    }
    if (bestAssessment !== null) {
      if (bestAssessment.overpotentialV > 0.8) {
        diagnostics.push(
          `High PET overpotential (+${bestAssessment.overpotentialV.toFixed(2)} V) may cause non-selective functional-group redox or radical over-oxidation/reduction.`,
        );
      }
      if (bestAssessment.isQuenchFeasible && bestAssessment.kinetics.quenchingFraction < 0.25) {
        diagnostics.push(
          `Short excited-state lifetime (${catalyst.tauNs} ns) yields low Stern-Volmer quenching fraction (${(bestAssessment.kinetics.quenchingFraction * 100).toFixed(1)}%); consider higher quencher concentration.`,
        );
      }
      if (
        bestAssessment.isQuenchFeasible &&
        bestAssessment.turnoverStep !== null &&
        !bestAssessment.turnoverStep.isFeasible
      ) {
        diagnostics.push(
          `Excited-state ${bestCycleMode} quenching is feasible (DeltaG = ${bestAssessment.deltaGEv.toFixed(2)} eV), but ground-state catalyst regeneration is endergonic (DeltaG = +${bestAssessment.turnoverStep.deltaGEv.toFixed(2)} eV).`,
        );
      }
    }
    if (
      bestCycleMode === 'oxidative' &&
      oxidativeCycle !== null &&
      !oxidativeCycle.isQuenchFeasible &&
      redVsSce !== undefined &&
      catalyst.eGroundRedV - redVsSce <= maxEndergonicDeltaGEv
    ) {
      diagnostics.push(
        `Direct *PC oxidative quenching cannot reduce substrate (${redVsSce.toFixed(2)} V), but reduced ground-state PC(n-1) (${catalyst.eGroundRedV.toFixed(2)} V vs SCE) can reduce it if paired with a sacrificial reductive quencher (e.g., iPr2NEt).`,
      );
    }

    return {
      catalyst,
      redoxWindow,
      bestCycleMode,
      reductiveCycle,
      oxidativeCycle,
      isFeasible,
      wavelengthCompatible,
      suitabilityScore,
      diagnostics,
    };
  });

  evaluated.sort((a, b) => {
    if (a.isFeasible !== b.isFeasible) {
      return a.isFeasible ? -1 : 1;
    }
    if (b.suitabilityScore !== a.suitabilityScore) {
      return b.suitabilityScore - a.suitabilityScore;
    }
    const aDg = (a.bestCycleMode === 'reductive' ? a.reductiveCycle : a.oxidativeCycle)?.deltaGEv ?? 0;
    const bDg = (b.bestCycleMode === 'reductive' ? b.reductiveCycle : b.oxidativeCycle)?.deltaGEv ?? 0;
    return aDg - bDg;
  });

  const feasibleMatches = evaluated.filter((item) => item.isFeasible);

  return {
    queryNormalizedVsSce: {
      substrateEOxVsSceV: oxVsSce,
      substrateERedVsSceV: redVsSce,
      turnoverERedVsSceV: effectiveReductiveTurnoverV,
      turnoverEOxVsSceV: effectiveOxidativeTurnoverV,
      maxEndergonicDeltaGEv,
    },
    feasibleMatches,
    allEvaluated: evaluated,
  };
}

/**
 * Screen the 24-catalyst atlas for Dexter triplet energy transfer (EnT) photosensitizers
 * matching a target substrate triplet energy E_T (kcal/mol).
 */
export function matchTripletEnergySensitizers(
  substrateTripletEnergyKcalMol: number,
  options: {
    readonly metalFreeOnly?: boolean;
    readonly irradiationWavelengthNm?: number;
    readonly maxEndergonicKcalMol?: number;
  } = {},
): readonly TripletSensitizerMatch[] {
  if (!Number.isFinite(substrateTripletEnergyKcalMol) || substrateTripletEnergyKcalMol <= 0) {
    throw new RangeError('substrateTripletEnergyKcalMol must be a positive finite number.');
  }
  const { metalFreeOnly = false, irradiationWavelengthNm, maxEndergonicKcalMol = 1.0 } = options;

  return PHOTOREDOX_CATALYST_ATLAS.filter((cat) => !metalFreeOnly || cat.metalFree)
    .map((catalyst) => {
      const deltaGEnTKcalMol = roundTo(
        substrateTripletEnergyKcalMol - catalyst.tripletEnergyKcalMol,
        2,
      );
      const wavelengthCompatible =
        irradiationWavelengthNm === undefined ||
        (irradiationWavelengthNm >= catalyst.excitationWindowNm[0] &&
          irradiationWavelengthNm <= catalyst.excitationWindowNm[1]);
      return {
        catalyst,
        substrateTripletEnergyKcalMol,
        deltaGEnTKcalMol,
        isFeasible: deltaGEnTKcalMol <= maxEndergonicKcalMol && wavelengthCompatible,
        wavelengthCompatible,
      };
    })
    .sort((a, b) => {
      if (a.isFeasible !== b.isFeasible) {
        return a.isFeasible ? -1 : 1;
      }
      return a.deltaGEnTKcalMol - b.deltaGEnTKcalMol;
    });
}

/**
 * Screen direct-HAT photocatalysts (such as TBADT) against a substrate C(sp3)-H bond dissociation
 * energy (kcal/mol) and radical-philicity polarity match.
 */
export function evaluateDirectHatCatalysts(
  substrateChBdeKcalMol: number,
  substrateChPolarity: 'hydridic' | 'neutral' | 'protic' = 'neutral',
): readonly DirectHatAssessment[] {
  if (!Number.isFinite(substrateChBdeKcalMol) || substrateChBdeKcalMol <= 0) {
    throw new RangeError('substrateChBdeKcalMol must be a positive finite BDE in kcal/mol.');
  }

  return PHOTOREDOX_CATALYST_ATLAS.filter((cat) => cat.supportsDirectHat).map((catalyst) => {
    const maxBde = catalyst.maxHatBdeKcalMol ?? 0;
    const bdeMarginKcalMol = roundTo(maxBde - substrateChBdeKcalMol, 2);
    // Decatungstate wO excited state is strongly electrophilic: favors hydridic/neutral C-H over electron-poor protic C-H
    const polarityMatched = substrateChPolarity !== 'protic';
    const isFeasible = bdeMarginKcalMol >= 0 && polarityMatched;
    const rationale = !polarityMatched
      ? `${catalyst.id} features an electrophilic oxo excited state; electron-deficient/protic C-H bonds suffer kinetic polarity mismatch.`
      : bdeMarginKcalMol >= 0
        ? `${catalyst.id} cleaves ${substrateChPolarity} C-H bond (${substrateChBdeKcalMol} kcal/mol <= ${maxBde} kcal/mol ceiling, margin +${bdeMarginKcalMol} kcal/mol).`
        : `Substrate C-H BDE (${substrateChBdeKcalMol} kcal/mol) exceeds ${catalyst.id} direct-HAT ceiling (~${maxBde} kcal/mol).`;

    return {
      catalyst,
      substrateChBdeKcalMol,
      bdeMarginKcalMol,
      polarityMatched,
      isFeasible,
      rationale,
    };
  });
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}
