/**
 * Marcus Electron-Transfer & Rehm-Weller Photoredox Driving Force Engine
 *
 * Deterministic physical-chemistry engine implementing:
 * 1. Rehm-Weller Gibbs free energy of photoinduced electron transfer (`deltaGPetEv`)
 *    with generalized IUPAC Coulombic work terms (`w_p - w_r`) and optional Weller
 *    Born solvation dielectric transfer correction (`deltaGS`).
 * 2. Excited-state photocatalyst redox potentials for oxidative and reductive
 *    quenching cycles (`E_1/2(PC+ / *PC)` and `E_1/2(*PC / PC-)`).
 * 3. Marcus outer-sphere dielectric-continuum (`lambdaOuterEv`) and inner-sphere
 *    harmonic bond-displacement (`lambdaInnerEv`) reorganization energy (`lambdaEv`).
 * 4. Classical/semiclassical Marcus activation barrier (`deltaGDaggerEv`),
 *    nonadiabatic Fermi-Golden-Rule rate constant (`kEtPerSec`), Landau-Zener
 *    adiabaticity crossover (`electronicTransmissionKappa`), distance-attenuated
 *    superexchange tunneling, and Marcus inverted-region onset (`-lambdaEv`).
 * 5. Quantum-vibronic Marcus-Levich-Jortner (`kMljPerSec`) high-frequency mode
 *    summation and Fuoss-Eigen / Smoluchowski diffusion-corrected bimolecular
 *    photoredox quenching kinetics (`kQuenchPerMPerSec`, Stern-Volmer yield).
 *
 * References:
 * - Marcus, R. A. J. Chem. Phys. 1956, 24, 966-978.
 * - Rehm, D.; Weller, A. Isr. J. Chem. 1970, 8, 259-271.
 * - Weller, A. Pure Appl. Chem. 1982, 54, 1885-1888.
 * - Marcus, R. A.; Sutin, N. Biochim. Biophys. Acta 1985, 811, 265-322.
 * - Closs, G. L.; Miller, J. R. Science 1988, 240, 440-447.
 * - Braslavsky, S. E. (IUPAC) Pure Appl. Chem. 2007, 79, 293-465.
 */

export const MARCUS_PHYSICAL_CONSTANTS = {
  /** Elementary charge e (C), CODATA 2018 exact */
  ELEMENTARY_CHARGE_C: 1.602176634e-19,
  /** Boltzmann constant k_B (J K^-1), CODATA 2018 exact */
  BOLTZMANN_J_PER_K: 1.380649e-23,
  /** Boltzmann constant k_B / e (eV K^-1) */
  BOLTZMANN_EV_PER_K: 8.617333262145179e-5,
  /** Planck constant h (J s), CODATA 2018 exact */
  PLANCK_J_S: 6.62607015e-34,
  /** Reduced Planck constant hbar = h / (2*pi) (J s) */
  HBAR_J_S: 1.0545718176461565e-34,
  /** Reduced Planck constant hbar / e (eV s) */
  HBAR_EV_S: 6.582119569509066e-16,
  /** Vacuum permittivity epsilon_0 (F m^-1), CODATA 2018 */
  VACUUM_PERMITTIVITY_F_PER_M: 8.8541878128e-12,
  /** Avogadro constant N_A (mol^-1), CODATA 2018 exact */
  AVOGADRO_PER_MOL: 6.02214076e23,
  /** Molar gas constant R (J mol^-1 K^-1) */
  GAS_CONSTANT_J_PER_MOL_K: 8.31446261815324,
  /** Electrostatic constant e / (4 * pi * epsilon_0 * 1e-10 m/A) in eV * Angstrom */
  COULOMB_CONSTANT_EV_ANGSTROM: 14.39964547842567,
  /** Photon conversion h * c / e in eV * nm */
  PHOTON_HC_EV_NM: 1239.8419843320026,
  /** Energy unit conversion: 1 eV in kJ mol^-1 (Faraday / 1000) */
  EV_TO_KJ_PER_MOL: 96.48533212331002,
  /** Energy unit conversion: 1 eV in kcal mol^-1 (1 cal = 4.184 J) */
  EV_TO_KCAL_PER_MOL: 23.06054783061903,
  /** Force-constant unit conversion: 1 N m^-1 (J m^-2) in eV Angstrom^-2 */
  NEWTON_PER_M_TO_EV_PER_ANGSTROM2: 0.06241509074460763,
} as const;

export interface PhotoredoxSolventProperties {
  readonly key: PhotoredoxSolventKey;
  readonly name: string;
  /** Static relative permittivity epsilon_s at 298.15 K */
  readonly staticDielectric: number;
  /** Sodium D-line refractive index n_D at 298.15 K */
  readonly refractiveIndex: number;
  /** Optical dielectric constant epsilon_op = n_D^2 */
  readonly opticalDielectric: number;
  /** Dynamic viscosity eta (Pa s) at 298.15 K */
  readonly viscosityPaS: number;
}

export type PhotoredoxSolventKey =
  | "MeCN"
  | "DMF"
  | "DMSO"
  | "DCM"
  | "DCE"
  | "THF"
  | "acetone"
  | "MeOH"
  | "EtOH"
  | "toluene"
  | "H2O";

export const PHOTOREDOX_SOLVENTS: Readonly<
  Record<PhotoredoxSolventKey, PhotoredoxSolventProperties>
> = {
  MeCN: {
    key: "MeCN",
    name: "Acetonitrile",
    staticDielectric: 37.5,
    refractiveIndex: 1.344,
    opticalDielectric: 1.344 * 1.344,
    viscosityPaS: 3.41e-4,
  },
  DMF: {
    key: "DMF",
    name: "N,N-Dimethylformamide",
    staticDielectric: 36.7,
    refractiveIndex: 1.4305,
    opticalDielectric: 1.4305 * 1.4305,
    viscosityPaS: 7.94e-4,
  },
  DMSO: {
    key: "DMSO",
    name: "Dimethyl sulfoxide",
    staticDielectric: 46.7,
    refractiveIndex: 1.479,
    opticalDielectric: 1.479 * 1.479,
    viscosityPaS: 1.99e-3,
  },
  DCM: {
    key: "DCM",
    name: "Dichloromethane",
    staticDielectric: 8.93,
    refractiveIndex: 1.424,
    opticalDielectric: 1.424 * 1.424,
    viscosityPaS: 4.13e-4,
  },
  DCE: {
    key: "DCE",
    name: "1,2-Dichloroethane",
    staticDielectric: 10.36,
    refractiveIndex: 1.4448,
    opticalDielectric: 1.4448 * 1.4448,
    viscosityPaS: 7.79e-4,
  },
  THF: {
    key: "THF",
    name: "Tetrahydrofuran",
    staticDielectric: 7.58,
    refractiveIndex: 1.407,
    opticalDielectric: 1.407 * 1.407,
    viscosityPaS: 4.56e-4,
  },
  acetone: {
    key: "acetone",
    name: "Acetone",
    staticDielectric: 20.7,
    refractiveIndex: 1.3588,
    opticalDielectric: 1.3588 * 1.3588,
    viscosityPaS: 3.06e-4,
  },
  MeOH: {
    key: "MeOH",
    name: "Methanol",
    staticDielectric: 32.7,
    refractiveIndex: 1.3284,
    opticalDielectric: 1.3284 * 1.3284,
    viscosityPaS: 5.44e-4,
  },
  EtOH: {
    key: "EtOH",
    name: "Ethanol",
    staticDielectric: 24.5,
    refractiveIndex: 1.3611,
    opticalDielectric: 1.3611 * 1.3611,
    viscosityPaS: 1.074e-3,
  },
  toluene: {
    key: "toluene",
    name: "Toluene",
    staticDielectric: 2.38,
    refractiveIndex: 1.496,
    opticalDielectric: 1.496 * 1.496,
    viscosityPaS: 5.6e-4,
  },
  H2O: {
    key: "H2O",
    name: "Water",
    staticDielectric: 78.4,
    refractiveIndex: 1.333,
    opticalDielectric: 1.333 * 1.333,
    viscosityPaS: 8.9e-4,
  },
};

export type MarcusRegime = "normal" | "activationless" | "inverted";

export interface CoulombicWorkInput {
  /** Center-to-center donor-acceptor separation r_DA in Angstroms */
  readonly separationAngstrom: number;
  /** Solvent static relative permittivity epsilon_s */
  readonly solventStaticDielectric: number;
  /** Formal charge z_D of donor prior to electron transfer (default: 0) */
  readonly donorCharge?: number;
  /** Formal charge z_A of acceptor prior to electron transfer (default: 0) */
  readonly acceptorCharge?: number;
  /** Number of electrons transferred from donor to acceptor (default: 1) */
  readonly electronsTransferred?: number;
}

export interface CoulombicWorkResult {
  /** Precursor encounter-complex work w_r (eV) */
  readonly workReactantEv: number;
  /** Successor ion-pair encounter-complex work w_p (eV) */
  readonly workProductEv: number;
  /** Net Coulombic work term delta_w = w_p - w_r (eV) */
  readonly netCoulombicWorkEv: number;
  /** Net Coulombic work term delta_w in kJ mol^-1 */
  readonly netCoulombicWorkKjPerMol: number;
}

export interface RehmWellerInput {
  /** Ground-state donor oxidation potential E_1/2(D+ / D) in V vs reference electrode */
  readonly donorOxidationPotentialV: number;
  /** Ground-state acceptor reduction potential E_1/2(A / A-) in V vs same reference electrode */
  readonly acceptorReductionPotentialV: number;
  /** Zero-zero excited-state energy E_0,0 in eV (provide either excitationEnergyEv or excitationWavelengthNm) */
  readonly excitationEnergyEv?: number;
  /** Zero-zero transition wavelength lambda_0,0 in nm (converted to E_0,0 if excitationEnergyEv is omitted) */
  readonly excitationWavelengthNm?: number;
  /** Center-to-center donor-acceptor encounter distance r_DA in Angstroms */
  readonly separationAngstrom: number;
  /** Reaction solvent static relative permittivity epsilon_s */
  readonly solventStaticDielectric: number;
  /** Formal charge z_D of donor before PET (default: 0) */
  readonly donorCharge?: number;
  /** Formal charge z_A of acceptor before PET (default: 0) */
  readonly acceptorCharge?: number;
  /** Optional polarographic reference solvent dielectric epsilon_ref for Weller Born solvation correction */
  readonly referenceDielectricConstant?: number;
  /** Donor effective radius r_D (Angstrom), required only when referenceDielectricConstant differs from solventStaticDielectric */
  readonly donorRadiusAngstrom?: number;
  /** Acceptor effective radius r_A (Angstrom), required only when referenceDielectricConstant differs from solventStaticDielectric */
  readonly acceptorRadiusAngstrom?: number;
}

export interface RehmWellerResult {
  /** Excited-state zero-zero energy E_0,0 (eV) */
  readonly e00Ev: number;
  /** Ground-state redox potential gap e * [E_ox(D) - E_red(A)] (eV) */
  readonly redoxGapEv: number;
  /** Precursor encounter-complex electrostatic work w_r (eV) */
  readonly workReactantEv: number;
  /** Successor encounter-complex electrostatic work w_p (eV) */
  readonly workProductEv: number;
  /** Net Coulombic work term w_p - w_r (eV) */
  readonly coulombicWorkEv: number;
  /** Weller Born solvation dielectric correction deltaG_S (eV) */
  readonly bornSolvationCorrectionEv: number;
  /** Gibbs free energy of photoinduced electron transfer within encounter complex (eV) */
  readonly deltaGPetEv: number;
  /** Gibbs free energy of photoinduced electron transfer (kJ mol^-1) */
  readonly deltaGPetKjPerMol: number;
  /** Gibbs free energy of photoinduced electron transfer (kcal mol^-1) */
  readonly deltaGPetKcalPerMol: number;
  /** Free energy from separated ground/excited reactants to infinitely separated ions (eV) */
  readonly deltaGSeparatedIonsEv: number;
  /** True when deltaGPetEv < 0 (exergonic PET) */
  readonly isThermodynamicallyFavorable: boolean;
}

export interface ExcitedPhotocatalystInput {
  /** Ground-state oxidation potential E_1/2(PC+ / PC) in V (needed for oxidative quenching) */
  readonly groundOxidationPotentialV?: number;
  /** Ground-state reduction potential E_1/2(PC / PC-) in V (needed for reductive quenching) */
  readonly groundReductionPotentialV?: number;
  /** Excited-state zero-zero transition energy E_0,0 in eV */
  readonly excitationEnergyEv?: number;
  /** Excited-state zero-zero wavelength lambda_0,0 in nm */
  readonly excitationWavelengthNm?: number;
}

export interface ExcitedPhotocatalystResult {
  /** Zero-zero excited-state energy E_0,0 (eV) */
  readonly e00Ev: number;
  /** Excited-state oxidation potential E_1/2(PC+ / *PC) = E_1/2(PC+ / PC) - E_0,0 (V) */
  readonly excitedOxidationPotentialV: number | null;
  /** Excited-state reduction potential E_1/2(*PC / PC-) = E_1/2(PC / PC-) + E_0,0 (V) */
  readonly excitedReductionPotentialV: number | null;
}

export interface HarmonicBondMode {
  /** Force constant in reactant oxidation state f_j^R (N m^-1) */
  readonly reactantForceConstantNPerM: number;
  /** Force constant in product oxidation state f_j^P (N m^-1) */
  readonly productForceConstantNPerM: number;
  /** Equilibrium bond-length change Delta_q_j (Angstroms) */
  readonly deltaBondLengthAngstrom: number;
}

export interface MarcusReorganizationInput {
  /** Effective spherical radius of donor r_D (Angstroms) */
  readonly donorRadiusAngstrom: number;
  /** Effective spherical radius of acceptor r_A (Angstroms) */
  readonly acceptorRadiusAngstrom: number;
  /** Center-to-center distance r_DA in Angstroms (defaults to contact distance r_D + r_A) */
  readonly separationAngstrom?: number;
  /** Solvent static dielectric constant epsilon_s */
  readonly solventStaticDielectric: number;
  /** Solvent optical dielectric constant epsilon_op = n_D^2 (provide this or solventRefractiveIndex) */
  readonly solventOpticalDielectric?: number;
  /** Solvent refractive index n_D (used as n_D^2 if solventOpticalDielectric is omitted) */
  readonly solventRefractiveIndex?: number;
  /** Direct inner-sphere reorganization energy contribution lambda_i (eV, default: 0) */
  readonly lambdaInnerEv?: number;
  /** Optional intramolecular harmonic modes summed into lambda_i */
  readonly vibrationalModes?: ReadonlyArray<HarmonicBondMode>;
  /** Number of electrons transferred (default: 1) */
  readonly electronsTransferred?: number;
}

export interface MarcusReorganizationResult {
  /** Pekar dielectric factor (1 / epsilon_op - 1 / epsilon_s) */
  readonly pekarFactor: number;
  /** Two-sphere Marcus geometric factor (1 / (2 r_D) + 1 / (2 r_A) - 1 / r_DA) in Angstrom^-1 */
  readonly geometricFactorPerAngstrom: number;
  /** Outer-sphere solvent reorganization energy lambda_o (eV) */
  readonly lambdaOuterEv: number;
  /** Inner-sphere intramolecular reorganization energy lambda_i (eV) */
  readonly lambdaInnerEv: number;
  /** Total Marcus reorganization energy lambda = lambda_i + lambda_o (eV) */
  readonly lambdaEv: number;
  /** Total Marcus reorganization energy (kJ mol^-1) */
  readonly lambdaKjPerMol: number;
  /** Driving force DeltaG0 = -lambda at which the Marcus inverted region begins (eV) */
  readonly invertedRegionOnsetEv: number;
}

export interface MarcusEtInput {
  /** Standard reaction Gibbs free energy DeltaG0 (e.g., deltaGPetEv) in eV */
  readonly deltaGEv: number;
  /** Total Marcus reorganization energy lambda > 0 in eV */
  readonly lambdaEv: number;
  /** Electronic coupling matrix element |H_AB| in eV (at r_DA, or at contactDistanceAngstrom if tunnelingDecayBetaPerAngstrom is set) */
  readonly electronicCouplingEv: number;
  /** Temperature T in Kelvin (default: 298.15 K) */
  readonly temperatureK?: number;
  /** Center-to-center distance r_DA in Angstroms (optional, for superexchange distance decay) */
  readonly separationAngstrom?: number;
  /** Reference van der Waals contact distance r_0 in Angstroms (optional, for superexchange distance decay) */
  readonly contactDistanceAngstrom?: number;
  /** Superexchange distance-decay coefficient beta in Angstrom^-1: |H_AB(r)| = |H_AB,0| * exp(-0.5 * beta * (r - r_0)) */
  readonly tunnelingDecayBetaPerAngstrom?: number;
  /** Effective nuclear passage frequency nu_n in s^-1 for Landau-Zener adiabaticity calculation (default: 1e13 s^-1) */
  readonly nuclearFrequencyPerSec?: number;
  /** Tolerance around DeltaG0 = -lambda for classifying activationless regime (default: 1e-3 eV) */
  readonly activationlessToleranceEv?: number;
}

export interface MarcusEtResult {
  /** Reaction driving force DeltaG0 (eV) */
  readonly deltaGEv: number;
  /** Total Marcus reorganization energy lambda (eV) */
  readonly lambdaEv: number;
  /** Classical Marcus parabolic free-energy barrier DeltaG_dagger = (lambda + DeltaG0)^2 / (4 * lambda) (eV) */
  readonly deltaGDaggerEv: number;
  /** Classical Marcus free-energy barrier (kJ mol^-1) */
  readonly deltaGDaggerKjPerMol: number;
  /** Rehm-Weller empirical asymptotic barrier DeltaG0/2 + sqrt((DeltaG0/2)^2 + (lambda/4)^2) (eV) */
  readonly rehmWellerEmpiricalBarrierEv: number;
  /** Distance-adjusted electronic coupling |H_AB| (eV) */
  readonly effectiveCouplingEv: number;
  /** Classical Franck-Condon weighted density of states FCWD (eV^-1) */
  readonly franckCondonWeightedDensityPerEv: number;
  /** Semiclassical nonadiabatic Marcus electron-transfer rate constant k_ET (s^-1) */
  readonly kEtPerSec: number;
  /** Optimal activationless rate constant k_ET,max at DeltaG0 = -lambda (s^-1) */
  readonly kEtMaxPerSec: number;
  /** Dimensionless ratio k_ET / k_ET,max = exp(-DeltaG_dagger / (k_B * T)) */
  readonly rateRatioToActivationlessMax: number;
  /** Dimensionless Landau-Zener adiabaticity parameter gamma_LZ */
  readonly landauZenerGamma: number;
  /** Double-passage Landau-Zener electronic transmission coefficient kappa_el in [0, 1] */
  readonly electronicTransmissionKappa: number;
  /** Uniform nonadiabatic-to-adiabatic Landau-Zener rate constant kappa_el * nu_n * exp(-DeltaG_dagger / (k_B T)) (s^-1) */
  readonly kEtLandauZenerPerSec: number;
  /** Free energy DeltaG0 = -lambda marking onset of the Marcus inverted region (eV) */
  readonly invertedRegionOnsetEv: number;
  /** Exergonicity -DeltaG0 (eV) */
  readonly drivingForceMinusDeltaGEv: number;
  /** Excess exergonicity beyond inverted-region onset: -DeltaG0 - lambda (eV; > 0 in inverted region) */
  readonly excessDrivingForcePastInversionEv: number;
  /** True when reaction lies strictly inside the Marcus inverted region (-DeltaG0 > lambda + tol) */
  readonly isInvertedRegion: boolean;
  /** Marcus kinetic regime classification */
  readonly marcusRegime: MarcusRegime;
}

export interface MarcusLevichJortnerInput {
  /** Standard Gibbs free energy DeltaG0 (eV) */
  readonly deltaGEv: number;
  /** Outer-sphere classical reorganization energy lambda_o > 0 (eV) */
  readonly lambdaOuterEv: number;
  /** Inner-sphere high-frequency reorganization energy lambda_i >= 0 (eV) */
  readonly lambdaInnerEv: number;
  /** Effective intramolecular quantum vibrational mode energy hbar * omega_v > 0 (eV, typically ~0.18-0.20 eV) */
  readonly vibrationalQuantumEv: number;
  /** Electronic coupling |H_AB| (eV) */
  readonly electronicCouplingEv: number;
  /** Temperature T in Kelvin (default: 298.15 K) */
  readonly temperatureK?: number;
  /** Maximum vibronic product quantum number n_max summed (default: 30) */
  readonly maxVibrationalQuanta?: number;
}

export interface MarcusLevichJortnerResult {
  /** Huang-Rhys electron-vibrational coupling factor S = lambda_i / (hbar * omega_v) */
  readonly huangRhysFactorS: number;
  /** Total reorganization energy lambda = lambda_o + lambda_i (eV) */
  readonly lambdaEv: number;
  /** Quantum-vibronic Marcus-Levich-Jortner rate constant k_MLJ (s^-1) */
  readonly kMljPerSec: number;
  /** Classical semiclassical Marcus rate constant using total lambda for comparison (s^-1) */
  readonly kClassicalMarcusPerSec: number;
  /** Quantum vibronic enhancement ratio k_MLJ / k_ClassicalMarcus */
  readonly quantumEnhancementRatio: number;
  /** Dominant vibronic product channel n* contributing maximum partial rate */
  readonly dominantVibrationalQuantumN: number;
}

export interface PhotoredoxMarcusAnalysisInput {
  /** Donor ground-state oxidation potential E_1/2(D+ / D) in V */
  readonly donorOxidationPotentialV: number;
  /** Acceptor ground-state reduction potential E_1/2(A / A-) in V */
  readonly acceptorReductionPotentialV: number;
  /** Zero-zero excited-state energy E_0,0 in eV */
  readonly excitationEnergyEv?: number;
  /** Zero-zero transition wavelength lambda_0,0 in nm */
  readonly excitationWavelengthNm?: number;
  /** Donor spherical radius r_D in Angstroms */
  readonly donorRadiusAngstrom: number;
  /** Acceptor spherical radius r_A in Angstroms */
  readonly acceptorRadiusAngstrom: number;
  /** Encounter separation r_DA in Angstroms (defaults to r_D + r_A) */
  readonly separationAngstrom?: number;
  /** Built-in solvent preset key (e.g., "MeCN", "DCM", "toluene") */
  readonly solvent?: PhotoredoxSolventKey;
  /** Custom solvent static dielectric constant epsilon_s (overrides preset) */
  readonly solventStaticDielectric?: number;
  /** Custom solvent optical dielectric constant epsilon_op = n_D^2 (overrides preset) */
  readonly solventOpticalDielectric?: number;
  /** Custom solvent dynamic viscosity eta in Pa s (overrides preset, optional for bimolecular diffusion) */
  readonly solventViscosityPaS?: number;
  /** Inner-sphere reorganization energy lambda_i in eV (default: 0) */
  readonly lambdaInnerEv?: number;
  /** Direct override for total Marcus reorganization energy lambda in eV (if omitted, computed from continuum + lambdaInnerEv) */
  readonly lambdaOverrideEv?: number;
  /** Electronic coupling |H_AB| in eV */
  readonly electronicCouplingEv: number;
  /** Donor formal charge z_D prior to PET (default: 0) */
  readonly donorCharge?: number;
  /** Acceptor formal charge z_A prior to PET (default: 0) */
  readonly acceptorCharge?: number;
  /** Temperature T in Kelvin (default: 298.15 K) */
  readonly temperatureK?: number;
  /** Excited-state unquenched lifetime tau_0 in nanoseconds (optional, for Stern-Volmer PET quantum efficiency) */
  readonly excitedLifetimeNs?: number;
  /** Quencher molar concentration [Q] in mol L^-1 (optional, for Stern-Volmer PET quantum efficiency) */
  readonly quencherConcentrationM?: number;
}

export interface BimolecularQuenchingResult {
  /** Debye-Smoluchowski diffusion encounter rate constant k_d (M^-1 s^-1) */
  readonly kDiffusionPerMPerSec: number;
  /** Fuoss-Eigen precursor encounter association constant K_A (M^-1) */
  readonly encounterEquilibriumPerM: number;
  /** Encounter dissociation rate constant k_-d = k_d / K_A (s^-1) */
  readonly kDissociationPerSec: number;
  /** Steady-state observed bimolecular PET quenching rate constant k_q (M^-1 s^-1) */
  readonly kQuenchPerMPerSec: number;
  /** Fraction of diffusion control k_q / k_d in [0, 1] */
  readonly diffusionControlFraction: number;
  /** Stern-Volmer PET quenching efficiency Phi_q in [0, 1] when excitedLifetimeNs and quencherConcentrationM are provided */
  readonly sternVolmerQuenchingYield: number | null;
}

export interface PhotoredoxMarcusAnalysisResult {
  readonly rehmWeller: RehmWellerResult;
  readonly reorganization: MarcusReorganizationResult;
  readonly marcusEt: MarcusEtResult;
  readonly bimolecularQuenching: BimolecularQuenchingResult | null;
}

export interface MarcusParabolaPoint {
  readonly deltaGEv: number;
  readonly drivingForceMinusDeltaGEv: number;
  readonly deltaGDaggerEv: number;
  readonly kEtPerSec: number;
  readonly log10KEt: number;
  readonly marcusRegime: MarcusRegime;
}

export interface MarcusParabolaScanInput {
  /** Total Marcus reorganization energy lambda > 0 (eV) */
  readonly lambdaEv: number;
  /** Electronic coupling |H_AB| > 0 (eV) */
  readonly electronicCouplingEv: number;
  /** Minimum (most negative) DeltaG0 in scan range (eV, e.g. -2.5) */
  readonly minDeltaGEv: number;
  /** Maximum (most positive) DeltaG0 in scan range (eV, e.g. +0.25) */
  readonly maxDeltaGEv: number;
  /** Number of uniformly spaced grid points >= 3 (default: 41) */
  readonly numPoints?: number;
  /** Temperature T in Kelvin (default: 298.15 K) */
  readonly temperatureK?: number;
}

export interface MarcusParabolaScanResult {
  readonly invertedRegionOnsetEv: number;
  readonly optimalDeltaGEv: number;
  readonly kEtMaxPerSec: number;
  readonly points: ReadonlyArray<MarcusParabolaPoint>;
}

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function assertPositiveNumber(value: number, name: string): void {
  assertFiniteNumber(value, name);
  if (value <= 0) {
    throw new RangeError(`${name} must be strictly positive (received ${String(value)}).`);
  }
}

function assertNonNegativeNumber(value: number, name: string): void {
  assertFiniteNumber(value, name);
  if (value < 0) {
    throw new RangeError(`${name} must be non-negative (received ${String(value)}).`);
  }
}

function resolveExcitationEnergyEv(
  excitationEnergyEv?: number,
  excitationWavelengthNm?: number,
): number {
  if (excitationEnergyEv !== undefined) {
    assertNonNegativeNumber(excitationEnergyEv, "excitationEnergyEv");
    return excitationEnergyEv;
  }
  if (excitationWavelengthNm !== undefined) {
    return wavelengthNmToEnergyEv(excitationWavelengthNm);
  }
  throw new RangeError(
    "Either excitationEnergyEv or excitationWavelengthNm must be provided.",
  );
}

/**
 * Converts a zero-zero photon transition wavelength lambda_0,0 (nm) to energy E_0,0 (eV).
 */
export function wavelengthNmToEnergyEv(wavelengthNm: number): number {
  assertPositiveNumber(wavelengthNm, "wavelengthNm");
  return MARCUS_PHYSICAL_CONSTANTS.PHOTON_HC_EV_NM / wavelengthNm;
}

/**
 * Computes reactant (`w_r`), product (`w_p`), and net (`w_p - w_r`) electrostatic
 * Coulombic work terms in eV for transferring `electronsTransferred` electrons
 * from donor (initial charge `z_D`) to acceptor (initial charge `z_A`) at separation `r_DA`.
 */
export function computeCoulombicWorkEv(
  input: CoulombicWorkInput,
): CoulombicWorkResult {
  assertPositiveNumber(input.separationAngstrom, "separationAngstrom");
  assertPositiveNumber(input.solventStaticDielectric, "solventStaticDielectric");

  const zD = input.donorCharge ?? 0;
  const zA = input.acceptorCharge ?? 0;
  const nE = input.electronsTransferred ?? 1;
  assertFiniteNumber(zD, "donorCharge");
  assertFiniteNumber(zA, "acceptorCharge");
  assertPositiveNumber(nE, "electronsTransferred");

  const scaleEv =
    MARCUS_PHYSICAL_CONSTANTS.COULOMB_CONSTANT_EV_ANGSTROM /
    (input.solventStaticDielectric * input.separationAngstrom);

  const workReactantEv = zD * zA * scaleEv;
  const workProductEv = (zD + nE) * (zA - nE) * scaleEv;
  const netCoulombicWorkEv = workProductEv - workReactantEv;

  return {
    workReactantEv,
    workProductEv,
    netCoulombicWorkEv,
    netCoulombicWorkKjPerMol:
      netCoulombicWorkEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KJ_PER_MOL,
  };
}

/**
 * Computes excited-state redox potentials of a photocatalyst *PC:
 * - Oxidative quenching (*PC as reductant): E_1/2(PC+ / *PC) = E_1/2(PC+ / PC) - E_0,0
 * - Reductive quenching (*PC as oxidant):   E_1/2(*PC / PC-) = E_1/2(PC / PC-) + E_0,0
 */
export function computeExcitedStateRedoxPotentials(
  input: ExcitedPhotocatalystInput,
): ExcitedPhotocatalystResult {
  const e00Ev = resolveExcitationEnergyEv(
    input.excitationEnergyEv,
    input.excitationWavelengthNm,
  );

  if (
    input.groundOxidationPotentialV === undefined &&
    input.groundReductionPotentialV === undefined
  ) {
    throw new RangeError(
      "At least one of groundOxidationPotentialV or groundReductionPotentialV must be provided.",
    );
  }

  let excitedOxidationPotentialV: number | null = null;
  if (input.groundOxidationPotentialV !== undefined) {
    assertFiniteNumber(
      input.groundOxidationPotentialV,
      "groundOxidationPotentialV",
    );
    excitedOxidationPotentialV = input.groundOxidationPotentialV - e00Ev;
  }

  let excitedReductionPotentialV: number | null = null;
  if (input.groundReductionPotentialV !== undefined) {
    assertFiniteNumber(
      input.groundReductionPotentialV,
      "groundReductionPotentialV",
    );
    excitedReductionPotentialV = input.groundReductionPotentialV + e00Ev;
  }

  return {
    e00Ev,
    excitedOxidationPotentialV,
    excitedReductionPotentialV,
  };
}

/**
 * Computes the IUPAC / Rehm-Weller Gibbs free energy of photoinduced electron transfer
 * (`deltaGPetEv`) including generalized charge-dependent Coulombic work (`w_p - w_r`)
 * and optional Weller Born dielectric solvation transfer correction (`deltaG_S`).
 */
export function computeRehmWellerDrivingForce(
  input: RehmWellerInput,
): RehmWellerResult {
  assertFiniteNumber(
    input.donorOxidationPotentialV,
    "donorOxidationPotentialV",
  );
  assertFiniteNumber(
    input.acceptorReductionPotentialV,
    "acceptorReductionPotentialV",
  );
  assertPositiveNumber(input.separationAngstrom, "separationAngstrom");
  assertPositiveNumber(input.solventStaticDielectric, "solventStaticDielectric");

  const e00Ev = resolveExcitationEnergyEv(
    input.excitationEnergyEv,
    input.excitationWavelengthNm,
  );

  const zD = input.donorCharge ?? 0;
  const zA = input.acceptorCharge ?? 0;
  const coulomb = computeCoulombicWorkEv({
    separationAngstrom: input.separationAngstrom,
    solventStaticDielectric: input.solventStaticDielectric,
    donorCharge: zD,
    acceptorCharge: zA,
    electronsTransferred: 1,
  });

  let bornSolvationCorrectionEv = 0;
  if (
    input.referenceDielectricConstant !== undefined &&
    Math.abs(input.referenceDielectricConstant - input.solventStaticDielectric) >
      1e-12
  ) {
    assertPositiveNumber(
      input.referenceDielectricConstant,
      "referenceDielectricConstant",
    );
    if (
      input.donorRadiusAngstrom === undefined ||
      input.acceptorRadiusAngstrom === undefined
    ) {
      throw new RangeError(
        "donorRadiusAngstrom and acceptorRadiusAngstrom are required when referenceDielectricConstant differs from solventStaticDielectric.",
      );
    }
    assertPositiveNumber(input.donorRadiusAngstrom, "donorRadiusAngstrom");
    assertPositiveNumber(input.acceptorRadiusAngstrom, "acceptorRadiusAngstrom");

    const donorChargeFactor =
      ((zD + 1) * (zD + 1) - zD * zD) / input.donorRadiusAngstrom;
    const acceptorChargeFactor =
      ((zA - 1) * (zA - 1) - zA * zA) / input.acceptorRadiusAngstrom;

    bornSolvationCorrectionEv =
      0.5 *
      MARCUS_PHYSICAL_CONSTANTS.COULOMB_CONSTANT_EV_ANGSTROM *
      (donorChargeFactor + acceptorChargeFactor) *
      (1 / input.solventStaticDielectric - 1 / input.referenceDielectricConstant);
  }

  const redoxGapEv =
    input.donorOxidationPotentialV - input.acceptorReductionPotentialV;
  const deltaGSeparatedIonsEv = redoxGapEv - e00Ev + bornSolvationCorrectionEv;
  const deltaGPetEv = deltaGSeparatedIonsEv + coulomb.netCoulombicWorkEv;

  return {
    e00Ev,
    redoxGapEv,
    workReactantEv: coulomb.workReactantEv,
    workProductEv: coulomb.workProductEv,
    coulombicWorkEv: coulomb.netCoulombicWorkEv,
    bornSolvationCorrectionEv,
    deltaGPetEv,
    deltaGPetKjPerMol:
      deltaGPetEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KJ_PER_MOL,
    deltaGPetKcalPerMol:
      deltaGPetEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KCAL_PER_MOL,
    deltaGSeparatedIonsEv,
    isThermodynamicallyFavorable: deltaGPetEv < 0,
  };
}

/**
 * Computes Marcus outer-sphere dielectric-continuum reorganization energy (`lambdaOuterEv`),
 * inner-sphere harmonic vibrational reorganization energy (`lambdaInnerEv`), total
 * reorganization energy (`lambdaEv`), and Marcus inverted-region onset (`-lambdaEv`).
 */
export function computeMarcusReorganizationEnergy(
  input: MarcusReorganizationInput,
): MarcusReorganizationResult {
  assertPositiveNumber(input.donorRadiusAngstrom, "donorRadiusAngstrom");
  assertPositiveNumber(input.acceptorRadiusAngstrom, "acceptorRadiusAngstrom");
  assertPositiveNumber(input.solventStaticDielectric, "solventStaticDielectric");

  const separationAngstrom =
    input.separationAngstrom ??
    input.donorRadiusAngstrom + input.acceptorRadiusAngstrom;
  assertPositiveNumber(separationAngstrom, "separationAngstrom");

  let opticalDielectric: number;
  if (input.solventOpticalDielectric !== undefined) {
    assertPositiveNumber(
      input.solventOpticalDielectric,
      "solventOpticalDielectric",
    );
    opticalDielectric = input.solventOpticalDielectric;
  } else if (input.solventRefractiveIndex !== undefined) {
    assertPositiveNumber(
      input.solventRefractiveIndex,
      "solventRefractiveIndex",
    );
    opticalDielectric =
      input.solventRefractiveIndex * input.solventRefractiveIndex;
  } else {
    throw new RangeError(
      "Either solventOpticalDielectric or solventRefractiveIndex must be provided.",
    );
  }

  const rawPekarFactor =
    1 / opticalDielectric - 1 / input.solventStaticDielectric;
  if (rawPekarFactor < -1e-12) {
    throw new RangeError(
      `solventStaticDielectric (${input.solventStaticDielectric}) cannot be smaller than solventOpticalDielectric (${opticalDielectric}).`,
    );
  }
  const pekarFactor = Math.max(0, rawPekarFactor);

  const geometricFactorPerAngstrom =
    1 / (2 * input.donorRadiusAngstrom) +
    1 / (2 * input.acceptorRadiusAngstrom) -
    1 / separationAngstrom;
  if (geometricFactorPerAngstrom <= 0) {
    throw new RangeError(
      `separationAngstrom (${separationAngstrom}) violates the Marcus two-sphere continuum limit (geometric factor <= 0).`,
    );
  }

  const nE = input.electronsTransferred ?? 1;
  assertPositiveNumber(nE, "electronsTransferred");

  const lambdaOuterEv =
    nE *
    nE *
    MARCUS_PHYSICAL_CONSTANTS.COULOMB_CONSTANT_EV_ANGSTROM *
    geometricFactorPerAngstrom *
    pekarFactor;

  let lambdaInnerEv = input.lambdaInnerEv ?? 0;
  assertNonNegativeNumber(lambdaInnerEv, "lambdaInnerEv");

  if (input.vibrationalModes !== undefined) {
    for (const mode of input.vibrationalModes) {
      assertPositiveNumber(
        mode.reactantForceConstantNPerM,
        "reactantForceConstantNPerM",
      );
      assertPositiveNumber(
        mode.productForceConstantNPerM,
        "productForceConstantNPerM",
      );
      assertFiniteNumber(
        mode.deltaBondLengthAngstrom,
        "deltaBondLengthAngstrom",
      );
      const reducedForceConstantNPerM =
        (2 *
          mode.reactantForceConstantNPerM *
          mode.productForceConstantNPerM) /
        (mode.reactantForceConstantNPerM + mode.productForceConstantNPerM);
      const reducedForceConstantEvPerA2 =
        reducedForceConstantNPerM *
        MARCUS_PHYSICAL_CONSTANTS.NEWTON_PER_M_TO_EV_PER_ANGSTROM2;
      lambdaInnerEv +=
        0.5 *
        reducedForceConstantEvPerA2 *
        mode.deltaBondLengthAngstrom *
        mode.deltaBondLengthAngstrom;
    }
  }

  const lambdaEv = lambdaOuterEv + lambdaInnerEv;
  if (lambdaEv <= 0) {
    throw new RangeError(
      "Total Marcus reorganization energy lambdaEv must be strictly positive.",
    );
  }

  return {
    pekarFactor,
    geometricFactorPerAngstrom,
    lambdaOuterEv,
    lambdaInnerEv,
    lambdaEv,
    lambdaKjPerMol: lambdaEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KJ_PER_MOL,
    invertedRegionOnsetEv: -lambdaEv,
  };
}

/**
 * Evaluates Marcus activation barrier (`deltaGDaggerEv`), semiclassical nonadiabatic
 * electron-transfer rate constant (`kEtPerSec`), Landau-Zener adiabaticity crossover,
 * and Marcus inverted-region onset diagnostics.
 */
export function evaluateMarcusElectronTransfer(
  input: MarcusEtInput,
): MarcusEtResult {
  assertFiniteNumber(input.deltaGEv, "deltaGEv");
  assertPositiveNumber(input.lambdaEv, "lambdaEv");
  assertNonNegativeNumber(input.electronicCouplingEv, "electronicCouplingEv");

  const temperatureK = input.temperatureK ?? 298.15;
  assertPositiveNumber(temperatureK, "temperatureK");

  const nuclearFrequencyPerSec = input.nuclearFrequencyPerSec ?? 1e13;
  assertPositiveNumber(nuclearFrequencyPerSec, "nuclearFrequencyPerSec");

  const activationlessToleranceEv = input.activationlessToleranceEv ?? 1e-3;
  assertNonNegativeNumber(
    activationlessToleranceEv,
    "activationlessToleranceEv",
  );

  let effectiveCouplingEv = input.electronicCouplingEv;
  if (input.tunnelingDecayBetaPerAngstrom !== undefined) {
    assertNonNegativeNumber(
      input.tunnelingDecayBetaPerAngstrom,
      "tunnelingDecayBetaPerAngstrom",
    );
    if (
      input.separationAngstrom === undefined ||
      input.contactDistanceAngstrom === undefined
    ) {
      throw new RangeError(
        "separationAngstrom and contactDistanceAngstrom are required when tunnelingDecayBetaPerAngstrom is specified.",
      );
    }
    assertPositiveNumber(input.separationAngstrom, "separationAngstrom");
    assertPositiveNumber(
      input.contactDistanceAngstrom,
      "contactDistanceAngstrom",
    );
    effectiveCouplingEv =
      input.electronicCouplingEv *
      Math.exp(
        -0.5 *
          input.tunnelingDecayBetaPerAngstrom *
          (input.separationAngstrom - input.contactDistanceAngstrom),
      );
  }

  const { deltaGEv, lambdaEv } = input;
  const kBT = MARCUS_PHYSICAL_CONSTANTS.BOLTZMANN_EV_PER_K * temperatureK;

  const sumLambdaDeltaG = lambdaEv + deltaGEv;
  const deltaGDaggerEv = (sumLambdaDeltaG * sumLambdaDeltaG) / (4 * lambdaEv);
  const halfDeltaG = 0.5 * deltaGEv;
  const quarterLambda = 0.25 * lambdaEv;
  const rehmWellerEmpiricalBarrierEv =
    halfDeltaG +
    Math.sqrt(halfDeltaG * halfDeltaG + quarterLambda * quarterLambda);

  const rateRatioToActivationlessMax = Math.exp(-deltaGDaggerEv / kBT);
  const fcwdPrefactorPerEv = 1 / Math.sqrt(4 * Math.PI * lambdaEv * kBT);
  const franckCondonWeightedDensityPerEv =
    fcwdPrefactorPerEv * rateRatioToActivationlessMax;

  const goldenRulePrefactor =
    ((2 * Math.PI) / MARCUS_PHYSICAL_CONSTANTS.HBAR_EV_S) *
    effectiveCouplingEv *
    effectiveCouplingEv;

  const kEtMaxPerSec = goldenRulePrefactor * fcwdPrefactorPerEv;
  const kEtPerSec = goldenRulePrefactor * franckCondonWeightedDensityPerEv;

  // Exact Marcus-Sutin (1985) Landau-Zener double-passage crossover:
  // As |H_AB| -> 0, kappa_el -> 4*pi*gamma_LZ = k_ET,max / nu_n, so k_LZ -> k_ET identically.
  const twoPiGammaLz =
    ((effectiveCouplingEv * effectiveCouplingEv) /
      (2 * MARCUS_PHYSICAL_CONSTANTS.HBAR_EV_S * nuclearFrequencyPerSec)) *
    Math.sqrt(Math.PI / (lambdaEv * kBT));
  const landauZenerGamma = twoPiGammaLz / (2 * Math.PI);
  const oneMinusExp = -Math.expm1(-twoPiGammaLz);
  const electronicTransmissionKappa =
    twoPiGammaLz === 0 ? 0 : (2 * oneMinusExp) / (1 + oneMinusExp);
  const kEtLandauZenerPerSec =
    electronicTransmissionKappa *
    nuclearFrequencyPerSec *
    rateRatioToActivationlessMax;

  const invertedRegionOnsetEv = -lambdaEv;
  const drivingForceMinusDeltaGEv = -deltaGEv;
  const excessDrivingForcePastInversionEv = -(deltaGEv + lambdaEv);

  let marcusRegime: MarcusRegime;
  if (Math.abs(deltaGEv + lambdaEv) <= activationlessToleranceEv) {
    marcusRegime = "activationless";
  } else if (excessDrivingForcePastInversionEv > activationlessToleranceEv) {
    marcusRegime = "inverted";
  } else {
    marcusRegime = "normal";
  }

  return {
    deltaGEv,
    lambdaEv,
    deltaGDaggerEv,
    deltaGDaggerKjPerMol:
      deltaGDaggerEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KJ_PER_MOL,
    rehmWellerEmpiricalBarrierEv,
    effectiveCouplingEv,
    franckCondonWeightedDensityPerEv,
    kEtPerSec,
    kEtMaxPerSec,
    rateRatioToActivationlessMax,
    landauZenerGamma,
    electronicTransmissionKappa,
    kEtLandauZenerPerSec,
    invertedRegionOnsetEv,
    drivingForceMinusDeltaGEv,
    excessDrivingForcePastInversionEv,
    isInvertedRegion: marcusRegime === "inverted",
    marcusRegime,
  };
}

/**
 * Computes the quantum-vibronic Marcus-Levich-Jortner single-high-frequency-mode
 * electron-transfer rate constant `kMljPerSec`, capturing vibronic Franck-Condon
 * progression asymmetry (`S^n exp(-S) / n!`) in the deep Marcus inverted region.
 */
export function computeMarcusLevichJortnerRate(
  input: MarcusLevichJortnerInput,
): MarcusLevichJortnerResult {
  assertFiniteNumber(input.deltaGEv, "deltaGEv");
  assertPositiveNumber(input.lambdaOuterEv, "lambdaOuterEv");
  assertNonNegativeNumber(input.lambdaInnerEv, "lambdaInnerEv");
  assertPositiveNumber(input.vibrationalQuantumEv, "vibrationalQuantumEv");
  assertNonNegativeNumber(input.electronicCouplingEv, "electronicCouplingEv");

  const temperatureK = input.temperatureK ?? 298.15;
  assertPositiveNumber(temperatureK, "temperatureK");

  const maxVibrationalQuanta = input.maxVibrationalQuanta ?? 30;
  if (
    !Number.isInteger(maxVibrationalQuanta) ||
    maxVibrationalQuanta < 0 ||
    maxVibrationalQuanta > 500
  ) {
    throw new RangeError(
      `maxVibrationalQuanta must be an integer between 0 and 500 (received ${String(maxVibrationalQuanta)}).`,
    );
  }

  const kBT = MARCUS_PHYSICAL_CONSTANTS.BOLTZMANN_EV_PER_K * temperatureK;
  const S = input.lambdaInnerEv / input.vibrationalQuantumEv;
  const expMinusS = Math.exp(-S);

  const prefactor =
    ((2 * Math.PI) / MARCUS_PHYSICAL_CONSTANTS.HBAR_EV_S) *
    input.electronicCouplingEv *
    input.electronicCouplingEv *
    (1 / Math.sqrt(4 * Math.PI * input.lambdaOuterEv * kBT));

  let poissonWeight = expMinusS; // n = 0: e^-S * S^0 / 0!
  let vibronicSum = 0;
  let maxChannelWeight = -1;
  let dominantVibrationalQuantumN = 0;

  for (let n = 0; n <= maxVibrationalQuanta; n++) {
    if (n > 0) {
      poissonWeight = (poissonWeight * S) / n;
    }
    const effectiveShift =
      input.deltaGEv + input.lambdaOuterEv + n * input.vibrationalQuantumEv;
    const channelFcwd =
      poissonWeight *
      Math.exp(
        -(effectiveShift * effectiveShift) / (4 * input.lambdaOuterEv * kBT),
      );
    vibronicSum += channelFcwd;
    if (channelFcwd > maxChannelWeight) {
      maxChannelWeight = channelFcwd;
      dominantVibrationalQuantumN = n;
    }
  }

  const kMljPerSec = prefactor * vibronicSum;
  const lambdaEv = input.lambdaOuterEv + input.lambdaInnerEv;
  const classical = evaluateMarcusElectronTransfer({
    deltaGEv: input.deltaGEv,
    lambdaEv,
    electronicCouplingEv: input.electronicCouplingEv,
    temperatureK,
  });

  const quantumEnhancementRatio =
    classical.kEtPerSec > 0 ? kMljPerSec / classical.kEtPerSec : 1;

  return {
    huangRhysFactorS: S,
    lambdaEv,
    kMljPerSec,
    kClassicalMarcusPerSec: classical.kEtPerSec,
    quantumEnhancementRatio,
    dominantVibrationalQuantumN,
  };
}

/**
 * End-to-end photoredox PET + Marcus kinetics analyzer:
 * Resolves solvent dielectric/viscosity parameters, computes Rehm-Weller `deltaGPetEv`,
 * Marcus `lambdaEv`, `deltaGDaggerEv`, semiclassical `k_ET`, inverted-region status,
 * and Smoluchowski / Fuoss-Eigen diffusion-limited bimolecular quenching `k_q`.
 */
export function analyzePhotoredoxMarcusEt(
  input: PhotoredoxMarcusAnalysisInput,
): PhotoredoxMarcusAnalysisResult {
  assertPositiveNumber(input.donorRadiusAngstrom, "donorRadiusAngstrom");
  assertPositiveNumber(input.acceptorRadiusAngstrom, "acceptorRadiusAngstrom");

  const separationAngstrom =
    input.separationAngstrom ??
    input.donorRadiusAngstrom + input.acceptorRadiusAngstrom;
  assertPositiveNumber(separationAngstrom, "separationAngstrom");

  const preset =
    input.solvent !== undefined ? PHOTOREDOX_SOLVENTS[input.solvent] : undefined;
  const solventStaticDielectric =
    input.solventStaticDielectric ?? preset?.staticDielectric;
  const solventOpticalDielectric =
    input.solventOpticalDielectric ?? preset?.opticalDielectric;
  const solventViscosityPaS =
    input.solventViscosityPaS ?? preset?.viscosityPaS;

  if (solventStaticDielectric === undefined) {
    throw new RangeError(
      "Either a built-in solvent key or custom solventStaticDielectric must be provided.",
    );
  }
  if (
    solventOpticalDielectric === undefined &&
    input.lambdaOverrideEv === undefined
  ) {
    throw new RangeError(
      "Either a built-in solvent key, solventOpticalDielectric, or lambdaOverrideEv must be provided.",
    );
  }

  const temperatureK = input.temperatureK ?? 298.15;
  assertPositiveNumber(temperatureK, "temperatureK");

  const rehmWeller = computeRehmWellerDrivingForce({
    donorOxidationPotentialV: input.donorOxidationPotentialV,
    acceptorReductionPotentialV: input.acceptorReductionPotentialV,
    excitationEnergyEv: input.excitationEnergyEv,
    excitationWavelengthNm: input.excitationWavelengthNm,
    separationAngstrom,
    solventStaticDielectric,
    donorCharge: input.donorCharge,
    acceptorCharge: input.acceptorCharge,
  });

  let reorganization: MarcusReorganizationResult;
  if (input.lambdaOverrideEv !== undefined) {
    assertPositiveNumber(input.lambdaOverrideEv, "lambdaOverrideEv");
    const lambdaInnerEv = input.lambdaInnerEv ?? 0;
    assertNonNegativeNumber(lambdaInnerEv, "lambdaInnerEv");
    if (lambdaInnerEv > input.lambdaOverrideEv) {
      throw new RangeError(
        "lambdaInnerEv cannot exceed lambdaOverrideEv.",
      );
    }
    const geometricFactorPerAngstrom =
      1 / (2 * input.donorRadiusAngstrom) +
      1 / (2 * input.acceptorRadiusAngstrom) -
      1 / separationAngstrom;
    const pekarFactor =
      solventOpticalDielectric !== undefined
        ? Math.max(0, 1 / solventOpticalDielectric - 1 / solventStaticDielectric)
        : 0;
    reorganization = {
      pekarFactor,
      geometricFactorPerAngstrom,
      lambdaOuterEv: input.lambdaOverrideEv - lambdaInnerEv,
      lambdaInnerEv,
      lambdaEv: input.lambdaOverrideEv,
      lambdaKjPerMol:
        input.lambdaOverrideEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KJ_PER_MOL,
      invertedRegionOnsetEv: -input.lambdaOverrideEv,
    };
  } else {
    reorganization = computeMarcusReorganizationEnergy({
      donorRadiusAngstrom: input.donorRadiusAngstrom,
      acceptorRadiusAngstrom: input.acceptorRadiusAngstrom,
      separationAngstrom,
      solventStaticDielectric,
      solventOpticalDielectric,
      lambdaInnerEv: input.lambdaInnerEv,
    });
  }

  const marcusEt = evaluateMarcusElectronTransfer({
    deltaGEv: rehmWeller.deltaGPetEv,
    lambdaEv: reorganization.lambdaEv,
    electronicCouplingEv: input.electronicCouplingEv,
    temperatureK,
  });

  let bimolecularQuenching: BimolecularQuenchingResult | null = null;
  if (solventViscosityPaS !== undefined) {
    assertPositiveNumber(solventViscosityPaS, "solventViscosityPaS");
    const kBT = MARCUS_PHYSICAL_CONSTANTS.BOLTZMANN_EV_PER_K * temperatureK;
    // Smoluchowski neutral encounter rate in SI -> M^-1 s^-1:
    // k_d0 = 1000 * (2 * R * T / (3 * eta)) * (1/r_D + 1/r_A) * r_DA
    const radiiFactor =
      (1 / input.donorRadiusAngstrom + 1 / input.acceptorRadiusAngstrom) *
      separationAngstrom;
    const kDiffusionNeutral =
      ((2000 *
        MARCUS_PHYSICAL_CONSTANTS.GAS_CONSTANT_J_PER_MOL_K *
        temperatureK) /
        (3 * solventViscosityPaS)) *
      radiiFactor;

    const uWork = rehmWeller.workReactantEv / kBT;
    const debyeFactor =
      Math.abs(uWork) < 1e-6
        ? 1 - 0.5 * uWork + (uWork * uWork) / 12
        : uWork / Math.expm1(uWork);
    const kDiffusionPerMPerSec = kDiffusionNeutral * debyeFactor;

    // Fuoss-Eigen precursor association constant K_A (L mol^-1):
    const rMeters = separationAngstrom * 1e-10;
    const encounterEquilibriumPerM =
      ((4 * Math.PI) / 3) *
      MARCUS_PHYSICAL_CONSTANTS.AVOGADRO_PER_MOL *
      rMeters *
      rMeters *
      rMeters *
      1000 *
      Math.exp(-uWork);

    const kDissociationPerSec = kDiffusionPerMPerSec / encounterEquilibriumPerM;
    const kQuenchPerMPerSec =
      marcusEt.kEtPerSec === 0
        ? 0
        : (kDiffusionPerMPerSec * marcusEt.kEtPerSec) /
          (kDissociationPerSec + marcusEt.kEtPerSec);
    const diffusionControlFraction =
      kDiffusionPerMPerSec > 0 ? kQuenchPerMPerSec / kDiffusionPerMPerSec : 0;

    let sternVolmerQuenchingYield: number | null = null;
    if (
      input.excitedLifetimeNs !== undefined &&
      input.quencherConcentrationM !== undefined
    ) {
      assertPositiveNumber(input.excitedLifetimeNs, "excitedLifetimeNs");
      assertNonNegativeNumber(
        input.quencherConcentrationM,
        "quencherConcentrationM",
      );
      const tau0Sec = input.excitedLifetimeNs * 1e-9;
      const ksvProduct =
        kQuenchPerMPerSec * tau0Sec * input.quencherConcentrationM;
      sternVolmerQuenchingYield = ksvProduct / (1 + ksvProduct);
    }

    bimolecularQuenching = {
      kDiffusionPerMPerSec,
      encounterEquilibriumPerM,
      kDissociationPerSec,
      kQuenchPerMPerSec,
      diffusionControlFraction,
      sternVolmerQuenchingYield,
    };
  }

  return {
    rehmWeller,
    reorganization,
    marcusEt,
    bimolecularQuenching,
  };
}

/**
 * Generates a free-energy scan across the Marcus parabola (`k_ET` vs `DeltaG0`),
 * capturing the normal region rise, activationless peak at `DeltaG0 = -lambda`,
 * and inverted-region turnover.
 */
export function scanMarcusParabola(
  input: MarcusParabolaScanInput,
): MarcusParabolaScanResult {
  assertPositiveNumber(input.lambdaEv, "lambdaEv");
  assertPositiveNumber(input.electronicCouplingEv, "electronicCouplingEv");
  assertFiniteNumber(input.minDeltaGEv, "minDeltaGEv");
  assertFiniteNumber(input.maxDeltaGEv, "maxDeltaGEv");

  if (input.maxDeltaGEv <= input.minDeltaGEv) {
    throw new RangeError(
      `maxDeltaGEv (${input.maxDeltaGEv}) must be greater than minDeltaGEv (${input.minDeltaGEv}).`,
    );
  }

  const numPoints = input.numPoints ?? 41;
  if (!Number.isInteger(numPoints) || numPoints < 3) {
    throw new RangeError(
      `numPoints must be an integer >= 3 (received ${String(numPoints)}).`,
    );
  }

  const temperatureK = input.temperatureK ?? 298.15;
  assertPositiveNumber(temperatureK, "temperatureK");

  const peakEval = evaluateMarcusElectronTransfer({
    deltaGEv: -input.lambdaEv,
    lambdaEv: input.lambdaEv,
    electronicCouplingEv: input.electronicCouplingEv,
    temperatureK,
  });

  const step = (input.maxDeltaGEv - input.minDeltaGEv) / (numPoints - 1);
  const points: MarcusParabolaPoint[] = [];

  for (let i = 0; i < numPoints; i++) {
    const deltaGEv =
      i === numPoints - 1
        ? input.maxDeltaGEv
        : input.minDeltaGEv + i * step;
    const res = evaluateMarcusElectronTransfer({
      deltaGEv,
      lambdaEv: input.lambdaEv,
      electronicCouplingEv: input.electronicCouplingEv,
      temperatureK,
    });
    points.push({
      deltaGEv,
      drivingForceMinusDeltaGEv: res.drivingForceMinusDeltaGEv,
      deltaGDaggerEv: res.deltaGDaggerEv,
      kEtPerSec: res.kEtPerSec,
      log10KEt: Math.log10(res.kEtPerSec),
      marcusRegime: res.marcusRegime,
    });
  }

  return {
    invertedRegionOnsetEv: -input.lambdaEv,
    optimalDeltaGEv: -input.lambdaEv,
    kEtMaxPerSec: peakEval.kEtMaxPerSec,
    points,
  };
}
