/**
 * Plasmonic Au / Ag / Cu Nanoparticle Drude-Lorentz Dielectric & Quasi-Static Mie LSPR Simulator
 *
 * Implements deterministic condensed-matter & nano-optics equations:
 *   1. Multi-oscillator causal Drude-Lorentz complex permittivity:
 *        epsilon(E, R) = eps_inf - (f_0 * E_p^2) / (E * (E + i * Gamma_0(R)))
 *                        + sum_j (f_j * E_p^2) / ((E_j^2 - E^2) - i * Gamma_j * E)
 *      where photon energy E = (h * c / e) / lambda_nm (~1239.84198433 / lambda_nm eV).
 *   2. Kreibig electron-surface scattering size damping:
 *        Gamma_0(R) = Gamma_{0,bulk} + A * (hbar * v_F) / (e * R)
 *   3. Quasi-Static (Rayleigh dipole) & Modified Long-Wavelength Approximation (MLWA)
 *      Mie cross-sections in arbitrary non-absorbing host refractive index n_m (eps_m = n_m^2):
 *        g(lambda)   = (epsilon - eps_m) / (epsilon + 2 * eps_m)
 *        C_abs       = 4 * pi * k * R^3 * Im[g_eff]  (quasi-static: 24*pi^2*R^3*n_m^3/lambda * eps_2 / |eps + 2*eps_m|^2)
 *        C_sca       = (8 * pi / 3) * k^4 * R^6 * |g_eff|^2
 *        C_ext       = C_abs + C_sca
 *   4. Continuous sub-grid LSPR peak wavelength lambda_LSPR, FWHM, quality factor Q,
 *      colloidal molar extinction coefficient (M^-1 cm^-1), refractive-index sensitivity S (nm/RIU),
 *      and sensing figure of merit FOM = S / FWHM (RIU^-1).
 *
 * Strictly self-contained pure TypeScript module compatible with NodeNext and browser bundlers.
 */

export const PLANCK_CONSTANT_J_S = 6.62607015e-34;
export const REDUCED_PLANCK_CONSTANT_J_S = PLANCK_CONSTANT_J_S / (2 * Math.PI);
export const SPEED_OF_LIGHT_M_PER_S = 2.99792458e8;
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

/** Reduced Planck constant hbar/e in eV*s (~6.582119569509067e-16 eV*s). */
export const HBAR_EV_S = REDUCED_PLANCK_CONSTANT_J_S / ELEMENTARY_CHARGE_C;

/** Exact hc/e conversion constant in eV*nm (~1239.8419843320028 eV*nm). */
export const HC_EV_NM =
  (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S * 1e9) / ELEMENTARY_CHARGE_C;

/** Conversion factor from single-particle C_ext (nm^2) to colloidal molar extinction (M^-1 cm^-1). */
export const MOLAR_EXTINCTION_PER_NM2 =
  (1e-17 * AVOGADRO_CONSTANT_PER_MOL) / Math.LN10;

export const MIN_SUPPORTED_WAVELENGTH_NM = 200;
export const MAX_SUPPORTED_WAVELENGTH_NM = 2000;
export const DEFAULT_MIN_WAVELENGTH_NM = 300;
export const DEFAULT_MAX_WAVELENGTH_NM = 900;
export const DEFAULT_WAVELENGTH_STEP_NM = 1;

export type PlasmonicMetal = "Au" | "Ag" | "Cu";

export type MieDipoleApproximation = "quasi_static" | "mlwa";

export type DielectricModelPreset = "default_drude_lorentz" | "rakic_1998";

export type FwhmExtractionMethod =
  | "full_two_sided"
  | "red_half_width_doubled"
  | "unresolved";

export interface LorentzOscillator {
  /** Dimensionless oscillator strength f_j (weighted by E_p^2). */
  readonly strengthF: number;
  /** Lorentzian damping width Gamma_j in eV. */
  readonly dampingEv: number;
  /** Bound-electron interband resonance energy E_j = hbar * omega_j in eV. */
  readonly resonanceEnergyEv: number;
  /** Optional electronic band-transition label. */
  readonly transitionLabel?: string;
}

export interface PlasmonicMetalParameters {
  readonly metal: PlasmonicMetal;
  readonly name: string;
  /** High-frequency core dielectric background eps_inf. */
  readonly epsilonInfinity: number;
  /** Bulk plasma energy E_p = hbar * omega_p in eV. */
  readonly plasmaEnergyEv: number;
  /** Intraband free-electron Drude oscillator strength f_0. */
  readonly drudeStrengthF0: number;
  /** Bulk intraband Drude relaxation energy Gamma_{0,bulk} in eV. */
  readonly bulkDrudeDampingEv: number;
  /** Conduction-electron Fermi velocity v_F in m/s. */
  readonly fermiVelocityMPerS: number;
  /** Bulk free-electron mean free path l_inf = (hbar * v_F / e) / Gamma_{0,bulk} in nm. */
  readonly bulkMeanFreePathNm: number;
  /** Approximate d-band -> sp-conduction interband absorption onset in eV. */
  readonly interbandOnsetEv: number;
  /** Causal bound-electron Lorentzian interband oscillators. */
  readonly interbandOscillators: readonly LorentzOscillator[];
  /** Literature provenance of this parameterization. */
  readonly reference: string;
}

function computeMeanFreePathNm(fermiVelocityMPerS: number, dampingEv: number): number {
  return (HBAR_EV_S * fermiVelocityMPerS * 1e9) / dampingEv;
}

const AU_RAKIC_1998: PlasmonicMetalParameters = Object.freeze({
  metal: "Au",
  name: "Gold (Au)",
  epsilonInfinity: 1.0,
  plasmaEnergyEv: 9.03,
  drudeStrengthF0: 0.76,
  bulkDrudeDampingEv: 0.053,
  fermiVelocityMPerS: 1.4e6,
  bulkMeanFreePathNm: computeMeanFreePathNm(1.4e6, 0.053),
  interbandOnsetEv: 2.38,
  interbandOscillators: Object.freeze([
    { strengthF: 0.024, dampingEv: 0.241, resonanceEnergyEv: 0.415, transitionLabel: "Low-energy tail 1" },
    { strengthF: 0.01, dampingEv: 0.345, resonanceEnergyEv: 0.83, transitionLabel: "Low-energy tail 2" },
    { strengthF: 0.071, dampingEv: 0.87, resonanceEnergyEv: 2.969, transitionLabel: "5d -> 6sp L-point threshold" },
    { strengthF: 0.601, dampingEv: 2.494, resonanceEnergyEv: 4.304, transitionLabel: "5d -> 6sp X/L main band" },
    { strengthF: 4.384, dampingEv: 2.214, resonanceEnergyEv: 13.32, transitionLabel: "Deep-UV core polarization" },
  ]),
  reference: "Rakic et al., Appl. Opt. 37, 5271-5283 (1998); Kreibig & Vollmer (1995) v_F = 1.40e6 m/s",
});

const AG_RAKIC_1998: PlasmonicMetalParameters = Object.freeze({
  metal: "Ag",
  name: "Silver (Ag)",
  epsilonInfinity: 1.0,
  plasmaEnergyEv: 9.01,
  drudeStrengthF0: 0.845,
  bulkDrudeDampingEv: 0.048,
  fermiVelocityMPerS: 1.39e6,
  bulkMeanFreePathNm: computeMeanFreePathNm(1.39e6, 0.048),
  interbandOnsetEv: 3.88,
  interbandOscillators: Object.freeze([
    { strengthF: 0.065, dampingEv: 3.886, resonanceEnergyEv: 0.816, transitionLabel: "Intraband/defect tail" },
    { strengthF: 0.124, dampingEv: 0.452, resonanceEnergyEv: 4.481, transitionLabel: "4d -> 5sp L-point onset" },
    { strengthF: 0.011, dampingEv: 0.065, resonanceEnergyEv: 8.185, transitionLabel: "UV secondary peak" },
    { strengthF: 0.84, dampingEv: 0.916, resonanceEnergyEv: 9.083, transitionLabel: "4d -> 5sp main UV band" },
    { strengthF: 5.646, dampingEv: 2.419, resonanceEnergyEv: 20.29, transitionLabel: "Deep-UV core polarization" },
  ]),
  reference: "Rakic et al., Appl. Opt. 37, 5271-5283 (1998); Kreibig & Vollmer (1995) v_F = 1.39e6 m/s",
});

const CU_RAKIC_1998: PlasmonicMetalParameters = Object.freeze({
  metal: "Cu",
  name: "Copper (Cu, Rakic 1998 Broadband LD)",
  epsilonInfinity: 1.0,
  plasmaEnergyEv: 10.83,
  drudeStrengthF0: 0.575,
  bulkDrudeDampingEv: 0.03,
  fermiVelocityMPerS: 1.57e6,
  bulkMeanFreePathNm: computeMeanFreePathNm(1.57e6, 0.03),
  interbandOnsetEv: 2.12,
  interbandOscillators: Object.freeze([
    { strengthF: 0.061, dampingEv: 0.378, resonanceEnergyEv: 0.291, transitionLabel: "IR intraband tail" },
    { strengthF: 0.104, dampingEv: 1.056, resonanceEnergyEv: 2.957, transitionLabel: "3d -> 4sp visible band" },
    { strengthF: 0.723, dampingEv: 3.213, resonanceEnergyEv: 5.3, transitionLabel: "3d -> 4sp UV band" },
    { strengthF: 0.638, dampingEv: 4.305, resonanceEnergyEv: 11.18, transitionLabel: "Deep-UV core polarization" },
  ]),
  reference: "Rakic et al., Appl. Opt. 37, 5271-5283 (1998); Ashcroft & Mermin v_F = 1.57e6 m/s",
});

/**
 * Visible-NIR Johnson & Christy (Phys. Rev. B 6, 4370, 1972) causal 4-oscillator Drude-Lorentz
 * parameterization for Copper, explicitly resolving the sharp 2.15 eV (577 nm) 3d -> 4sp L3 -> EF
 * band-edge onset responsible for Copper's experimental ~565-575 nm aqueous LSPR peak.
 */
const CU_JOHNSON_CHRISTY_DL: PlasmonicMetalParameters = Object.freeze({
  metal: "Cu",
  name: "Copper (Cu)",
  epsilonInfinity: 1.0,
  plasmaEnergyEv: 8.75,
  drudeStrengthF0: 1.0,
  bulkDrudeDampingEv: 0.075,
  fermiVelocityMPerS: 1.57e6,
  bulkMeanFreePathNm: computeMeanFreePathNm(1.57e6, 0.075),
  interbandOnsetEv: 2.12,
  interbandOscillators: Object.freeze([
    { strengthF: 0.032, dampingEv: 0.26, resonanceEnergyEv: 2.26, transitionLabel: "3d -> 4sp L3 -> EF band-edge onset" },
    { strengthF: 0.105, dampingEv: 0.75, resonanceEnergyEv: 2.72, transitionLabel: "3d -> 4sp X5/L3 visible band" },
    { strengthF: 0.46, dampingEv: 2.1, resonanceEnergyEv: 4.45, transitionLabel: "L2' -> L1 UV interband peak" },
    { strengthF: 3.45, dampingEv: 3.2, resonanceEnergyEv: 10.8, transitionLabel: "Deep-UV core polarization" },
  ]),
  reference: "Drude-Lorentz fit to Johnson & Christy, Phys. Rev. B 6, 4370 (1972); Chan et al., Nano Lett. 7, 1947 (2007)",
});

export const PLASMONIC_METAL_PARAMETERS: Readonly<
  Record<PlasmonicMetal, PlasmonicMetalParameters>
> = Object.freeze({
  Au: AU_RAKIC_1998,
  Ag: AG_RAKIC_1998,
  Cu: CU_JOHNSON_CHRISTY_DL,
});

export const RAKIC_1998_METAL_PARAMETERS: Readonly<
  Record<PlasmonicMetal, PlasmonicMetalParameters>
> = Object.freeze({
  Au: AU_RAKIC_1998,
  Ag: AG_RAKIC_1998,
  Cu: CU_RAKIC_1998,
});

export const COMMON_MEDIUM_REFRACTIVE_INDICES = Object.freeze({
  vacuum: 1.0,
  air: 1.00029,
  water: 1.333,
  ethanol: 1.361,
  acetone: 1.359,
  silica: 1.458,
  glycerol: 1.474,
  toluene: 1.496,
});

export interface SizeDampingInput {
  readonly metal: PlasmonicMetal;
  /** Nanoparticle sphere radius R in nm; omit for bulk metal limit (R -> infinity). */
  readonly radiusNm?: number;
  /** Dimensionless Kreibig surface-scattering constant A (default 1.0; set 0 to disable size damping). */
  readonly surfaceScatteringA?: number;
  readonly dielectricModel?: DielectricModelPreset;
  readonly customParameters?: PlasmonicMetalParameters;
}

export interface SizeDampingEvaluation {
  readonly metal: PlasmonicMetal;
  readonly radiusNm: number | null;
  readonly surfaceScatteringA: number;
  readonly bulkDampingEv: number;
  /** Kreibig surface collision broadening A * (hbar * v_F) / (e * R) in eV. */
  readonly surfaceDampingEv: number;
  /** Size-corrected intraband Drude damping Gamma_0(R) in eV. */
  readonly totalDampingEv: number;
  readonly bulkMeanFreePathNm: number;
  readonly effectiveMeanFreePathNm: number;
}

export interface DielectricEvaluationInput {
  readonly metal: PlasmonicMetal;
  /** Vacuum wavelength lambda in nm (supported domain: [200, 2000] nm). */
  readonly wavelengthNm: number;
  /** Optional nanoparticle radius R in nm for Kreibig v_F / R surface damping. */
  readonly radiusNm?: number;
  /** Kreibig surface scattering parameter A (default 1.0). */
  readonly surfaceScatteringA?: number;
  readonly dielectricModel?: DielectricModelPreset;
  readonly customParameters?: PlasmonicMetalParameters;
}

export interface DielectricEvaluationResult {
  readonly metal: PlasmonicMetal;
  readonly wavelengthNm: number;
  readonly photonEnergyEv: number;
  /** Real part of complex relative permittivity Re[epsilon(lambda, R)]. */
  readonly epsilonReal: number;
  /** Imaginary part of complex relative permittivity Im[epsilon(lambda, R)] (> 0 for passive metal). */
  readonly epsilonImag: number;
  /** Intraband Drude contribution to Re[epsilon] (including eps_inf). */
  readonly drudeReal: number;
  /** Intraband Drude contribution to Im[epsilon]. */
  readonly drudeImag: number;
  /** Bound-electron interband Lorentzian contribution to Re[epsilon]. */
  readonly interbandReal: number;
  /** Bound-electron interband Lorentzian contribution to Im[epsilon]. */
  readonly interbandImag: number;
  /** Real part n of complex refractive index sqrt(epsilon) = n + i*k. */
  readonly refractiveIndexN: number;
  /** Imaginary extinction coefficient k of complex refractive index sqrt(epsilon) = n + i*k. */
  readonly extinctionCoeffK: number;
  /** Effective size-damped Drude damping Gamma_0(R) in eV. */
  readonly effectiveDrudeDampingEv: number;
  /** Surface-scattering addition A * hbar * v_F / (e * R) in eV. */
  readonly surfaceDampingEv: number;
}

export interface SingleWavelengthMieInput {
  readonly metal: PlasmonicMetal;
  /** Spherical nanoparticle radius R in nm (valid range: (0, 500] nm). */
  readonly radiusNm: number;
  /** Vacuum excitation wavelength lambda in nm (valid range: [200, 2000] nm). */
  readonly wavelengthNm: number;
  /** Surrounding dielectric host medium refractive index n_m (valid range: [0.5, 5.0]). */
  readonly mediumRefractiveIndex: number;
  /** Kreibig surface-scattering parameter A (default 1.0). */
  readonly surfaceScatteringA?: number;
  /** Dipole electrodynamics model: pure "quasi_static" (default) or "mlwa" (retardation + radiative damping). */
  readonly approximation?: MieDipoleApproximation;
  readonly dielectricModel?: DielectricModelPreset;
  readonly customParameters?: PlasmonicMetalParameters;
}

export interface PlasmonicSpectrumPoint {
  readonly wavelengthNm: number;
  readonly photonEnergyEv: number;
  readonly epsilonReal: number;
  readonly epsilonImag: number;
  readonly refractiveIndexN: number;
  readonly extinctionCoeffK: number;
  /** Dimensionless Mie size parameter x = 2 * pi * n_m * R / lambda. */
  readonly sizeParameterX: number;
  /** Real part of dimensionless dipole polarizability factor alpha / (4 * pi * R^3). */
  readonly polarizabilityFactorReal: number;
  /** Imaginary part of dimensionless dipole polarizability factor alpha / (4 * pi * R^3). */
  readonly polarizabilityFactorImag: number;
  /** Squared modulus |alpha / (4 * pi * R^3)|^2. */
  readonly polarizabilityModulusSquared: number;
  /** Frohlich resonance detuning Re[epsilon(lambda)] + 2 * n_m^2 (crosses 0 at Frohlich frequency). */
  readonly frohlichDetuningReal: number;
  /** Extinction cross-section C_ext = C_abs + C_sca in nm^2. */
  readonly cExtNm2: number;
  /** Scattering cross-section C_sca in nm^2. */
  readonly cScaNm2: number;
  /** Absorption cross-section C_abs in nm^2. */
  readonly cAbsNm2: number;
  /** Dimensionless extinction efficiency Q_ext = C_ext / (pi * R^2). */
  readonly qExt: number;
  /** Dimensionless scattering efficiency Q_sca = C_sca / (pi * R^2). */
  readonly qSca: number;
  /** Dimensionless absorption efficiency Q_abs = C_abs / (pi * R^2). */
  readonly qAbs: number;
  /** Single-particle scattering albedo C_sca / C_ext in [0, 1]. */
  readonly scatteringAlbedo: number;
  /** Nanoparticle colloidal molar extinction coefficient in M^-1 cm^-1. */
  readonly molarExtinctionPerMPerCm: number;
}

export interface PlasmonicSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly backgroundColor?: string;
}

export interface PlasmonicLsprSimulationInput {
  readonly metal: PlasmonicMetal;
  /** Spherical nanoparticle radius R in nm (e.g. 10 nm for a 20 nm diameter nanosphere). */
  readonly radiusNm: number;
  /** Surrounding host medium refractive index n_m (default 1.333 for liquid water). */
  readonly mediumRefractiveIndex?: number;
  /** Minimum wavelength in nm (default 300 nm). */
  readonly minWavelengthNm?: number;
  /** Maximum wavelength in nm (default 900 nm). */
  readonly maxWavelengthNm?: number;
  /** Spectral sampling interval in nm (default 1.0 nm). */
  readonly stepNm?: number;
  /** Kreibig surface-scattering coefficient A (default 1.0; set 0 for bulk permittivity). */
  readonly surfaceScatteringA?: number;
  /** Dipole solver mode: "quasi_static" (default) or "mlwa". */
  readonly approximation?: MieDipoleApproximation;
  readonly dielectricModel?: DielectricModelPreset;
  readonly customParameters?: PlasmonicMetalParameters;
  /** Refractive index perturbation delta_n for central-difference d(lambda_LSPR)/d(n_m) (default 0.005 RIU). */
  readonly sensitivityDeltaRiu?: number;
  /** Whether to evaluate local refractive-index sensitivity S (nm/RIU) (default true). */
  readonly computeSensitivity?: boolean;
  /** Whether to render standalone publication SVG spectrum (default true). */
  readonly renderSvg?: boolean;
  readonly svgOptions?: PlasmonicSvgOptions;
}

export interface PlasmonicLsprSimulationResult {
  readonly metal: PlasmonicMetal;
  readonly radiusNm: number;
  readonly diameterNm: number;
  readonly geometricCrossSectionNm2: number;
  readonly volumeNm3: number;
  readonly mediumRefractiveIndex: number;
  readonly mediumDielectricConstant: number;
  readonly surfaceScatteringA: number;
  readonly approximation: MieDipoleApproximation;
  readonly dielectricModel: DielectricModelPreset;
  readonly sizeDamping: SizeDampingEvaluation;
  readonly spectrum: readonly PlasmonicSpectrumPoint[];
  /** Sub-grid refined Localized Surface Plasmon Resonance peak wavelength lambda_LSPR in nm. */
  readonly lambdaLsprNm: number;
  /** Discrete sampled grid wavelength closest to lambda_LSPR in nm. */
  readonly peakGridWavelengthNm: number;
  /** LSPR peak photon energy in eV. */
  readonly lsprPhotonEnergyEv: number;
  /** Peak extinction cross-section C_ext(lambda_LSPR) in nm^2. */
  readonly peakCExtNm2: number;
  /** Scattering cross-section at lambda_LSPR in nm^2. */
  readonly peakCScaNm2: number;
  /** Absorption cross-section at lambda_LSPR in nm^2. */
  readonly peakCAbsNm2: number;
  /** Peak extinction efficiency Q_ext(lambda_LSPR) = C_ext / (pi * R^2). */
  readonly peakQExt: number;
  /** Scattering-to-extinction ratio C_sca / C_ext at lambda_LSPR. */
  readonly peakScatteringAlbedo: number;
  /** Colloidal nanoparticle molar extinction coefficient at lambda_LSPR in M^-1 cm^-1. */
  readonly peakMolarExtinctionPerMPerCm: number;
  /** Wavelength (nm) where Re[epsilon(lambda)] = -2 * n_m^2, or null if outside window. */
  readonly frohlichWavelengthNm: number | null;
  /** Full-width at half-maximum of C_ext peak in nm. */
  readonly fwhmNm: number | null;
  /** Full-width at half-maximum of C_ext peak in eV. */
  readonly fwhmEv: number | null;
  readonly fwhmMethod: FwhmExtractionMethod;
  /** Dimensionless plasmon resonance quality factor Q = E_LSPR / FWHM_eV. */
  readonly qualityFactor: number | null;
  /** Local refractive-index sensitivity S = d(lambda_LSPR) / d(n_m) in nm/RIU. */
  readonly refractiveIndexSensitivityNmPerRiu: number | null;
  /** Plasmonic refractive-index sensing Figure of Merit FOM = S / FWHM_nm in RIU^-1. */
  readonly figureOfMeritPerRiu: number | null;
  /** Mie size parameter x = 2 * pi * n_m * R / lambda_LSPR at resonance. */
  readonly sizeParameterAtPeak: number;
  /** True when 1.5 nm <= R and x_peak <= 0.30 (strict Rayleigh dipole validity window). */
  readonly withinQuasiStaticRegime: boolean;
  readonly physicalWarnings: readonly string[];
  readonly svg: string;
}

export interface RefractiveIndexSensitivityInput {
  readonly metal: PlasmonicMetal;
  readonly radiusNm: number;
  /** List of at least 2 distinct medium refractive indices n_m (default: [1.0, 1.333, 1.361, 1.40, 1.458, 1.496]). */
  readonly mediumRefractiveIndices?: readonly number[];
  readonly minWavelengthNm?: number;
  readonly maxWavelengthNm?: number;
  readonly stepNm?: number;
  readonly surfaceScatteringA?: number;
  readonly approximation?: MieDipoleApproximation;
  readonly dielectricModel?: DielectricModelPreset;
  readonly customParameters?: PlasmonicMetalParameters;
}

export interface RefractiveIndexSensitivityPoint {
  readonly mediumRefractiveIndex: number;
  readonly lambdaLsprNm: number;
  readonly lsprPhotonEnergyEv: number;
  readonly peakCExtNm2: number;
  readonly peakQExt: number;
  readonly fwhmNm: number | null;
}

export interface RefractiveIndexSensitivityResult {
  readonly metal: PlasmonicMetal;
  readonly radiusNm: number;
  readonly points: readonly RefractiveIndexSensitivityPoint[];
  /** Ordinary least-squares linear slope d(lambda_LSPR) / d(n_m) in nm/RIU. */
  readonly sensitivityNmPerRiu: number;
  /** Linear regression intercept at n_m = 0 in nm. */
  readonly interceptNm: number;
  /** Coefficient of determination R^2 in [0, 1] for lambda_LSPR vs n_m linearity. */
  readonly rSquared: number;
  readonly meanFwhmNm: number | null;
  readonly figureOfMeritPerRiu: number | null;
}

function assertFiniteRange(
  value: number,
  name: string,
  min: number,
  max: number,
  inclusiveMin = true,
  inclusiveMax = true,
): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
  const belowMin = inclusiveMin ? value < min : value <= min;
  const aboveMax = inclusiveMax ? value > max : value >= max;
  if (belowMin || aboveMax) {
    const left = inclusiveMin ? "[" : "(";
    const right = inclusiveMax ? "]" : ")";
    throw new RangeError(
      `${name} must lie within ${left}${min}, ${max}${right} (received ${value}).`,
    );
  }
}

function resolveMetalParameters(
  metal: PlasmonicMetal,
  dielectricModel: DielectricModelPreset = "default_drude_lorentz",
  customParameters?: PlasmonicMetalParameters,
): PlasmonicMetalParameters {
  if (customParameters) {
    return customParameters;
  }
  const table =
    dielectricModel === "rakic_1998"
      ? RAKIC_1998_METAL_PARAMETERS
      : PLASMONIC_METAL_PARAMETERS;
  const params = table[metal];
  if (!params) {
    throw new RangeError(
      `Unsupported plasmonic metal "${String(metal)}" (expected "Au", "Ag", or "Cu").`,
    );
  }
  return params;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Evaluates Kreibig electron-surface scattering size damping:
 *   Gamma_0(R) = Gamma_{0,bulk} + A * (hbar * v_F) / (e * R)
 */
export function computeSizeDampedDrudeGamma(
  input: SizeDampingInput,
): SizeDampingEvaluation {
  const surfaceScatteringA = input.surfaceScatteringA ?? 1.0;
  assertFiniteRange(surfaceScatteringA, "surfaceScatteringA", 0, 10, true, true);

  const params = resolveMetalParameters(
    input.metal,
    input.dielectricModel,
    input.customParameters,
  );

  let radiusNm: number | null = null;
  let surfaceDampingEv = 0;
  if (input.radiusNm !== undefined) {
    assertFiniteRange(input.radiusNm, "radiusNm", 0, 500, false, true);
    radiusNm = input.radiusNm;
    const radiusMeters = input.radiusNm * 1e-9;
    surfaceDampingEv =
      (surfaceScatteringA * HBAR_EV_S * params.fermiVelocityMPerS) / radiusMeters;
  }

  const bulkDampingEv = params.bulkDrudeDampingEv;
  const totalDampingEv = bulkDampingEv + surfaceDampingEv;
  const bulkMeanFreePathNm = computeMeanFreePathNm(
    params.fermiVelocityMPerS,
    bulkDampingEv,
  );
  const effectiveMeanFreePathNm = computeMeanFreePathNm(
    params.fermiVelocityMPerS,
    totalDampingEv,
  );

  return {
    metal: input.metal,
    radiusNm,
    surfaceScatteringA,
    bulkDampingEv,
    surfaceDampingEv,
    totalDampingEv,
    bulkMeanFreePathNm,
    effectiveMeanFreePathNm,
  };
}

/**
 * Evaluates the complex size-damped Drude-Lorentz dielectric function epsilon(lambda, R)
 * and complex refractive index n + i*k of Au, Ag, or Cu at wavelength lambda (nm).
 */
export function evaluateDrudeLorentzDielectric(
  input: DielectricEvaluationInput,
): DielectricEvaluationResult {
  assertFiniteRange(
    input.wavelengthNm,
    "wavelengthNm",
    MIN_SUPPORTED_WAVELENGTH_NM,
    MAX_SUPPORTED_WAVELENGTH_NM,
    true,
    true,
  );

  const params = resolveMetalParameters(
    input.metal,
    input.dielectricModel,
    input.customParameters,
  );
  const damping = computeSizeDampedDrudeGamma({
    metal: input.metal,
    radiusNm: input.radiusNm,
    surfaceScatteringA: input.surfaceScatteringA,
    dielectricModel: input.dielectricModel,
    customParameters: params,
  });

  const photonEnergyEv = HC_EV_NM / input.wavelengthNm;
  const e2 = photonEnergyEv * photonEnergyEv;
  const ep2 = params.plasmaEnergyEv * params.plasmaEnergyEv;
  const gamma0 = damping.totalDampingEv;

  // Intraband free-electron Drude term: eps_inf - f_0 * E_p^2 / (E * (E + i * Gamma_0(R)))
  const drudeDenom = e2 + gamma0 * gamma0;
  const omegaP0Sq = params.drudeStrengthF0 * ep2;
  const drudeReal = params.epsilonInfinity - omegaP0Sq / drudeDenom;
  const drudeImag = (omegaP0Sq * gamma0) / (photonEnergyEv * drudeDenom);

  // Bound-electron interband Lorentzian terms: sum_j f_j * E_p^2 / ((E_j^2 - E^2) - i * Gamma_j * E)
  let interbandReal = 0;
  let interbandImag = 0;
  for (const osc of params.interbandOscillators) {
    const deltaE2 = osc.resonanceEnergyEv * osc.resonanceEnergyEv - e2;
    const gammaE = osc.dampingEv * photonEnergyEv;
    const denom = deltaE2 * deltaE2 + gammaE * gammaE;
    const weightEp2 = osc.strengthF * ep2;
    interbandReal += (weightEp2 * deltaE2) / denom;
    interbandImag += (weightEp2 * gammaE) / denom;
  }

  const epsilonReal = drudeReal + interbandReal;
  const epsilonImag = drudeImag + interbandImag;

  const epsMod = Math.hypot(epsilonReal, epsilonImag);
  const refractiveIndexN = Math.sqrt(Math.max(0, 0.5 * (epsMod + epsilonReal)));
  const extinctionCoeffK = Math.sqrt(Math.max(0, 0.5 * (epsMod - epsilonReal)));

  return {
    metal: input.metal,
    wavelengthNm: input.wavelengthNm,
    photonEnergyEv,
    epsilonReal,
    epsilonImag,
    drudeReal,
    drudeImag,
    interbandReal,
    interbandImag,
    refractiveIndexN,
    extinctionCoeffK,
    effectiveDrudeDampingEv: gamma0,
    surfaceDampingEv: damping.surfaceDampingEv,
  };
}

/**
 * Computes single-wavelength extinction, scattering, and absorption cross-sections (nm^2),
 * dimensionless Mie efficiencies (Q_ext, Q_sca, Q_abs), and colloidal molar extinction (M^-1 cm^-1)
 * for a spherical plasmonic nanoparticle of radius R in medium refractive index n_m.
 */
export function computeMieDipoleCrossSections(
  input: SingleWavelengthMieInput,
): PlasmonicSpectrumPoint {
  assertFiniteRange(input.radiusNm, "radiusNm", 0, 500, false, true);
  assertFiniteRange(input.mediumRefractiveIndex, "mediumRefractiveIndex", 0.5, 5.0, true, true);
  const approximation: MieDipoleApproximation = input.approximation ?? "quasi_static";

  const diel = evaluateDrudeLorentzDielectric({
    metal: input.metal,
    wavelengthNm: input.wavelengthNm,
    radiusNm: input.radiusNm,
    surfaceScatteringA: input.surfaceScatteringA,
    dielectricModel: input.dielectricModel,
    customParameters: input.customParameters,
  });

  const epsM = input.mediumRefractiveIndex * input.mediumRefractiveIndex;
  const eps1 = diel.epsilonReal;
  const eps2 = diel.epsilonImag;

  // Clausius-Mossotti static dipole factor g = (eps - eps_m) / (eps + 2*eps_m)
  const frohlichDetuningReal = eps1 + 2 * epsM;
  const cmDenom = frohlichDetuningReal * frohlichDetuningReal + eps2 * eps2;
  const gReal = ((eps1 - epsM) * frohlichDetuningReal + eps2 * eps2) / cmDenom;
  const gImag = (3 * epsM * eps2) / cmDenom;

  const kPerNm = (2 * Math.PI * input.mediumRefractiveIndex) / input.wavelengthNm;
  const r = input.radiusNm;
  const x = kPerNm * r;

  let polarizabilityFactorReal = gReal;
  let polarizabilityFactorImag = gImag;
  let wModSq = 1.0;

  if (approximation === "mlwa") {
    // Modified Long-Wavelength Approximation: W = 1 - (x^2 + i*(2/3)*x^3) * g
    const x2 = x * x;
    const twoThirdsX3 = (2 / 3) * x2 * x;
    const wReal = 1 - x2 * gReal + twoThirdsX3 * gImag;
    const wImag = -x2 * gImag - twoThirdsX3 * gReal;
    wModSq = wReal * wReal + wImag * wImag;
    polarizabilityFactorReal = (gReal * wReal + gImag * wImag) / wModSq;
    polarizabilityFactorImag = (gImag * wReal - gReal * wImag) / wModSq;
  }

  const polarizabilityModulusSquared =
    polarizabilityFactorReal * polarizabilityFactorReal +
    polarizabilityFactorImag * polarizabilityFactorImag;

  const r2 = r * r;
  const r3 = r2 * r;
  const r6 = r3 * r3;
  const k4 = kPerNm * kPerNm * kPerNm * kPerNm;

  // Energy-conserving absorption, scattering, and total extinction cross-sections (in nm^2)
  const cAbsNm2 = Math.max(0, 4 * Math.PI * kPerNm * r3 * (gImag / wModSq));
  const cScaNm2 = Math.max(
    0,
    ((8 * Math.PI) / 3) * k4 * r6 * polarizabilityModulusSquared,
  );
  const cExtNm2 = cAbsNm2 + cScaNm2;

  const geometricCrossSectionNm2 = Math.PI * r2;
  const qExt = cExtNm2 / geometricCrossSectionNm2;
  const qSca = cScaNm2 / geometricCrossSectionNm2;
  const qAbs = cAbsNm2 / geometricCrossSectionNm2;
  const scatteringAlbedo = cExtNm2 > 0 ? Math.min(1, cScaNm2 / cExtNm2) : 0;
  const molarExtinctionPerMPerCm = cExtNm2 * MOLAR_EXTINCTION_PER_NM2;

  return {
    wavelengthNm: input.wavelengthNm,
    photonEnergyEv: diel.photonEnergyEv,
    epsilonReal: eps1,
    epsilonImag: eps2,
    refractiveIndexN: diel.refractiveIndexN,
    extinctionCoeffK: diel.extinctionCoeffK,
    sizeParameterX: x,
    polarizabilityFactorReal,
    polarizabilityFactorImag,
    polarizabilityModulusSquared,
    frohlichDetuningReal,
    cExtNm2,
    cScaNm2,
    cAbsNm2,
    qExt,
    qSca,
    qAbs,
    scatteringAlbedo,
    molarExtinctionPerMPerCm,
  };
}

function selectLsprGridPeakIndex(
  spectrum: readonly PlasmonicSpectrumPoint[],
  interbandOnsetEv: number,
): number {
  const n = spectrum.length;
  if (n <= 1) return 0;

  const maxPlasmonicEnergyEv = interbandOnsetEv + 0.55;
  const subInterbandPlasmonicMaxima: number[] = [];
  const negativeEpsilonMaxima: number[] = [];
  const allInteriorMaxima: number[] = [];

  for (let i = 1; i < n - 1; i++) {
    const prev = spectrum[i - 1].cExtNm2;
    const curr = spectrum[i].cExtNm2;
    const next = spectrum[i + 1].cExtNm2;
    const isLocalMax = curr >= prev && curr >= next && (curr > prev || curr > next);
    if (isLocalMax) {
      allInteriorMaxima.push(i);
      if (spectrum[i].epsilonReal < 0) {
        negativeEpsilonMaxima.push(i);
        if (spectrum[i].photonEnergyEv <= maxPlasmonicEnergyEv) {
          subInterbandPlasmonicMaxima.push(i);
        }
      }
    }
  }

  const candidates =
    subInterbandPlasmonicMaxima.length > 0
      ? subInterbandPlasmonicMaxima
      : negativeEpsilonMaxima.length > 0
        ? negativeEpsilonMaxima
        : allInteriorMaxima;

  if (candidates.length > 0) {
    let bestIdx = candidates[0];
    for (let k = 1; k < candidates.length; k++) {
      const idx = candidates[k];
      if (spectrum[idx].cExtNm2 > spectrum[bestIdx].cExtNm2) {
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  // Fallback for monotonic clipped spectral intervals
  let globalBest = 0;
  for (let i = 1; i < n; i++) {
    if (spectrum[i].cExtNm2 > spectrum[globalBest].cExtNm2) {
      globalBest = i;
    }
  }
  return globalBest;
}

function refinePeakWavelengthGoldenSection(
  evalAtWavelength: (wavelengthNm: number) => PlasmonicSpectrumPoint,
  leftNm: number,
  rightNm: number,
  iterations = 45,
): PlasmonicSpectrumPoint {
  const invPhi = (Math.sqrt(5) - 1) / 2; // ~0.61803398875
  let a = leftNm;
  let b = rightNm;
  let c = b - invPhi * (b - a);
  let d = a + invPhi * (b - a);
  let fc = evalAtWavelength(c).cExtNm2;
  let fd = evalAtWavelength(d).cExtNm2;

  for (let iter = 0; iter < iterations; iter++) {
    if (fc >= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - invPhi * (b - a);
      fc = evalAtWavelength(c).cExtNm2;
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + invPhi * (b - a);
      fd = evalAtWavelength(d).cExtNm2;
    }
  }

  return evalAtWavelength(0.5 * (a + b));
}

function findFrohlichZeroCrossingWavelength(
  spectrum: readonly PlasmonicSpectrumPoint[],
  targetPeakNm: number,
  evalDetuningAtWavelength: (wavelengthNm: number) => number,
): number | null {
  const crossings: number[] = [];
  for (let i = 0; i < spectrum.length - 1; i++) {
    const f0 = spectrum[i].frohlichDetuningReal;
    const f1 = spectrum[i + 1].frohlichDetuningReal;
    if (f0 === 0) {
      crossings.push(spectrum[i].wavelengthNm);
      continue;
    }
    if ((f0 > 0 && f1 < 0) || (f0 < 0 && f1 > 0)) {
      let lo = spectrum[i].wavelengthNm;
      let hi = spectrum[i + 1].wavelengthNm;
      let flo = f0;
      for (let iter = 0; iter < 40; iter++) {
        const mid = 0.5 * (lo + hi);
        const fmid = evalDetuningAtWavelength(mid);
        if (fmid === 0) {
          lo = mid;
          hi = mid;
          break;
        }
        if ((flo > 0 && fmid > 0) || (flo < 0 && fmid < 0)) {
          lo = mid;
          flo = fmid;
        } else {
          hi = mid;
        }
      }
      crossings.push(0.5 * (lo + hi));
    }
  }

  if (crossings.length === 0) return null;
  let best = crossings[0];
  for (let i = 1; i < crossings.length; i++) {
    if (Math.abs(crossings[i] - targetPeakNm) < Math.abs(best - targetPeakNm)) {
      best = crossings[i];
    }
  }
  return best;
}

function extractLsprFwhm(
  spectrum: readonly PlasmonicSpectrumPoint[],
  peakIdx: number,
  lambdaLsprNm: number,
  peakCExtNm2: number,
): {
  fwhmNm: number | null;
  fwhmEv: number | null;
  fwhmMethod: FwhmExtractionMethod;
  qualityFactor: number | null;
} {
  if (peakCExtNm2 <= 0 || spectrum.length < 3) {
    return {
      fwhmNm: null,
      fwhmEv: null,
      fwhmMethod: "unresolved",
      qualityFactor: null,
    };
  }

  const halfMax = 0.5 * peakCExtNm2;

  // Walk toward red (longer wavelengths) from peakIdx
  let rightCrossingNm: number | null = null;
  for (let i = peakIdx; i < spectrum.length - 1; i++) {
    const y0 = spectrum[i].cExtNm2;
    const y1 = spectrum[i + 1].cExtNm2;
    if (y0 >= halfMax && y1 <= halfMax) {
      const denom = y0 - y1;
      const frac = denom > 1e-18 ? (y0 - halfMax) / denom : 0;
      rightCrossingNm =
        spectrum[i].wavelengthNm +
        frac * (spectrum[i + 1].wavelengthNm - spectrum[i].wavelengthNm);
      break;
    }
  }

  // Walk toward blue (shorter wavelengths) from peakIdx, stopping if an interband valley rises back up
  let leftCrossingNm: number | null = null;
  let minSeenLeft = spectrum[peakIdx].cExtNm2;
  for (let i = peakIdx; i > 0; i--) {
    const yCurr = spectrum[i].cExtNm2;
    const yPrev = spectrum[i - 1].cExtNm2;
    if (yCurr >= halfMax && yPrev <= halfMax) {
      const denom = yCurr - yPrev;
      const frac = denom > 1e-18 ? (yCurr - halfMax) / denom : 0;
      leftCrossingNm =
        spectrum[i].wavelengthNm -
        frac * (spectrum[i].wavelengthNm - spectrum[i - 1].wavelengthNm);
      break;
    }
    if (yPrev < minSeenLeft) {
      minSeenLeft = yPrev;
    } else if (yPrev > yCurr * 1.08 && minSeenLeft > halfMax) {
      // Interband absorption wall prevented reaching half-maximum on the UV/blue side
      break;
    }
  }

  const lsprEnergyEv = HC_EV_NM / lambdaLsprNm;

  if (leftCrossingNm !== null && rightCrossingNm !== null && rightCrossingNm > leftCrossingNm) {
    const fwhmNm = rightCrossingNm - leftCrossingNm;
    const fwhmEv = HC_EV_NM / leftCrossingNm - HC_EV_NM / rightCrossingNm;
    const qualityFactor = fwhmEv > 0 ? lsprEnergyEv / fwhmEv : null;
    return {
      fwhmNm,
      fwhmEv,
      fwhmMethod: "full_two_sided",
      qualityFactor,
    };
  }

  if (rightCrossingNm !== null && rightCrossingNm > lambdaLsprNm) {
    // Classic noble-metal red-side half-width doubling to exclude UV interband continuum
    const redHalfWidthNm = rightCrossingNm - lambdaLsprNm;
    const redHalfWidthEv = lsprEnergyEv - HC_EV_NM / rightCrossingNm;
    const fwhmNm = 2 * redHalfWidthNm;
    const fwhmEv = 2 * redHalfWidthEv;
    const qualityFactor = fwhmEv > 0 ? lsprEnergyEv / fwhmEv : null;
    return {
      fwhmNm,
      fwhmEv,
      fwhmMethod: "red_half_width_doubled",
      qualityFactor,
    };
  }

  return {
    fwhmNm: null,
    fwhmEv: null,
    fwhmMethod: "unresolved",
    qualityFactor: null,
  };
}

function chooseNiceAxisMax(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 10;
  const padded = maxVal * 1.12;
  const exponent = Math.floor(Math.log10(padded));
  const frac = padded / 10 ** exponent;
  let nice: number;
  if (frac <= 1.2) nice = 1.2;
  else if (frac <= 1.5) nice = 1.5;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 3) nice = 3;
  else if (frac <= 4) nice = 4;
  else if (frac <= 5) nice = 5;
  else if (frac <= 6) nice = 6;
  else if (frac <= 8) nice = 8;
  else nice = 10;
  return nice * 10 ** exponent;
}

/**
 * Renders a standalone SVG chart of C_ext, C_abs, and C_sca across wavelength,
 * highlighting lambda_LSPR, refractive-index sensitivity (nm/RIU), and Kreibig size damping.
 */
export function renderPlasmonicExtinctionSvg(
  result: {
    readonly metal: PlasmonicMetal;
    readonly radiusNm: number;
    readonly mediumRefractiveIndex: number;
    readonly spectrum: readonly PlasmonicSpectrumPoint[];
    readonly lambdaLsprNm: number;
    readonly peakCExtNm2: number;
    readonly fwhmNm: number | null;
    readonly refractiveIndexSensitivityNmPerRiu: number | null;
  },
  options: PlasmonicSvgOptions = {},
): string {
  const width = options.width ?? 760;
  const height = options.height ?? 420;
  const bg = options.backgroundColor ?? "#ffffff";

  const padL = 74;
  const padR = 32;
  const padT = 62;
  const padB = 54;
  const plotW = Math.max(120, width - padL - padR);
  const plotH = Math.max(120, height - padT - padB);

  const pts = result.spectrum;
  const minW = pts.length > 0 ? pts[0].wavelengthNm : DEFAULT_MIN_WAVELENGTH_NM;
  const maxW =
    pts.length > 0 ? pts[pts.length - 1].wavelengthNm : DEFAULT_MAX_WAVELENGTH_NM;
  const spanW = Math.max(1, maxW - minW);

  const maxObservedCExt = pts.reduce((acc, p) => Math.max(acc, p.cExtNm2), result.peakCExtNm2);
  const maxY = chooseNiceAxisMax(maxObservedCExt);

  const sx = (nm: number): number =>
    padL + Math.max(0, Math.min(1, (nm - minW) / spanW)) * plotW;
  const sy = (cNm2: number): number =>
    padT + plotH - Math.max(0, Math.min(1, cNm2 / maxY)) * plotH;

  const headerTitle =
    options.title?.trim() ||
    `${result.metal} Nanosphere LSPR Extinction Spectrum (R = ${result.radiusNm} nm, n_m = ${result.mediumRefractiveIndex.toFixed(3)})`;

  const strokeColor =
    result.metal === "Au"
      ? "#b45309"
      : result.metal === "Ag"
        ? "#2563eb"
        : "#c2410c";

  const buildPath = (selector: (p: PlasmonicSpectrumPoint) => number): string =>
    pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${sx(p.wavelengthNm).toFixed(2)} ${sy(selector(p)).toFixed(2)}`)
      .join(" ");

  const extPath = pts.length >= 2 ? buildPath((p) => p.cExtNm2) : "";
  const absPath = pts.length >= 2 ? buildPath((p) => p.cAbsNm2) : "";
  const scaPath = pts.length >= 2 ? buildPath((p) => p.cScaNm2) : "";

  const xStep = spanW <= 200 ? 25 : spanW <= 450 ? 50 : 100;
  const firstTick = Math.ceil(minW / xStep) * xStep;
  const xTicks: number[] = [];
  for (let w = firstTick; w <= maxW + 1e-6; w += xStep) {
    xTicks.push(w);
  }

  const xTicksSvg = xTicks
    .map((w) => {
      const x = sx(w).toFixed(1);
      return [
        `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#e2e8f0" stroke-width="0.8" />`,
        `<text x="${x}" y="${padT + plotH + 18}" text-anchor="middle" font-size="11" font-family="system-ui, sans-serif" fill="#0f172a">${w}</text>`,
      ].join("");
    })
    .join("\n    ");

  const yTicksSvg = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = (padT + plotH * (1 - f)).toFixed(1);
      const val = maxY * f;
      const label = val >= 100 ? val.toFixed(0) : val >= 1 ? val.toFixed(2) : val.toExponential(2);
      return [
        `<line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="0.8" />`,
        `<text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" font-size="11" font-family="system-ui, sans-serif" fill="#334155">${label}</text>`,
      ].join("");
    })
    .join("\n    ");

  const peakX = sx(result.lambdaLsprNm).toFixed(2);
  const peakY = sy(result.peakCExtNm2).toFixed(2);
  const sensText =
    result.refractiveIndexSensitivityNmPerRiu !== null
      ? ` | S = ${result.refractiveIndexSensitivityNmPerRiu.toFixed(1)} nm/RIU`
      : "";
  const fwhmText =
    result.fwhmNm !== null ? ` | FWHM = ${result.fwhmNm.toFixed(1)} nm` : "";
  const badgeText = `λ_LSPR = ${result.lambdaLsprNm.toFixed(1)} nm${fwhmText}${sensText}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(headerTitle)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${escapeXml(bg)}" stroke="#e2e8f0" stroke-width="1" />
  <text x="${padL}" y="25" font-size="13.5" font-weight="700" font-family="system-ui, sans-serif" fill="#0f172a">${escapeXml(headerTitle)}</text>
  <text x="${padL}" y="44" font-size="11" font-weight="600" font-family="system-ui, sans-serif" fill="${strokeColor}">${escapeXml(badgeText)}</text>

  <g>
    ${yTicksSvg}
    ${xTicksSvg}
    <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#475569" stroke-width="1.2" />
  </g>

  <g>
    ${extPath ? `<path d="${extPath}" fill="none" stroke="${strokeColor}" stroke-width="2.4" data-series="c-ext" />` : ""}
    ${absPath ? `<path d="${absPath}" fill="none" stroke="#0f766e" stroke-width="1.5" stroke-dasharray="5 3" data-series="c-abs" />` : ""}
    ${scaPath ? `<path d="${scaPath}" fill="none" stroke="#6366f1" stroke-width="1.5" stroke-dasharray="2 3" data-series="c-sca" />` : ""}
    <line x1="${peakX}" y1="${padT}" x2="${peakX}" y2="${padT + plotH}" stroke="${strokeColor}" stroke-width="1.2" stroke-dasharray="4 3" />
    <circle cx="${peakX}" cy="${peakY}" r="4.8" fill="${strokeColor}" stroke="#ffffff" stroke-width="1.6" data-series="lspr-peak" />
  </g>

  <text x="${(padL + plotW / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="12" font-weight="600" font-family="system-ui, sans-serif" fill="#0f172a">Wavelength, λ (nm)</text>
  <text x="18" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" font-family="system-ui, sans-serif" fill="#0f172a" transform="rotate(-90 18 ${(padT + plotH / 2).toFixed(1)})">Cross-Section, C (nm²)</text>
</svg>`;
}

/**
 * Simulates the full UV-Vis-NIR (`300..900 nm` default) plasmonic extinction, scattering,
 * and absorption spectrum of an Au, Ag, or Cu spherical nanoparticle in arbitrary host
 * medium refractive index n_m, extracting lambda_LSPR, FWHM, Q-factor, and nm/RIU sensitivity.
 */
export function simulatePlasmonicLsprSpectrum(
  input: PlasmonicLsprSimulationInput,
): PlasmonicLsprSimulationResult {
  assertFiniteRange(input.radiusNm, "radiusNm", 0, 500, false, true);

  const mediumRefractiveIndex = input.mediumRefractiveIndex ?? 1.333;
  assertFiniteRange(mediumRefractiveIndex, "mediumRefractiveIndex", 0.5, 5.0, true, true);

  const minWavelengthNm = input.minWavelengthNm ?? DEFAULT_MIN_WAVELENGTH_NM;
  const maxWavelengthNm = input.maxWavelengthNm ?? DEFAULT_MAX_WAVELENGTH_NM;
  const stepNm = input.stepNm ?? DEFAULT_WAVELENGTH_STEP_NM;

  assertFiniteRange(
    minWavelengthNm,
    "minWavelengthNm",
    MIN_SUPPORTED_WAVELENGTH_NM,
    MAX_SUPPORTED_WAVELENGTH_NM,
    true,
    true,
  );
  assertFiniteRange(
    maxWavelengthNm,
    "maxWavelengthNm",
    MIN_SUPPORTED_WAVELENGTH_NM,
    MAX_SUPPORTED_WAVELENGTH_NM,
    true,
    true,
  );
  if (maxWavelengthNm <= minWavelengthNm) {
    throw new RangeError(
      `maxWavelengthNm (${maxWavelengthNm}) must be strictly greater than minWavelengthNm (${minWavelengthNm}).`,
    );
  }
  assertFiniteRange(stepNm, "stepNm", 0.05, maxWavelengthNm - minWavelengthNm, true, true);

  const surfaceScatteringA = input.surfaceScatteringA ?? 1.0;
  const approximation: MieDipoleApproximation = input.approximation ?? "quasi_static";
  const dielectricModel: DielectricModelPreset =
    input.dielectricModel ?? "default_drude_lorentz";

  const params = resolveMetalParameters(
    input.metal,
    dielectricModel,
    input.customParameters,
  );
  const sizeDamping = computeSizeDampedDrudeGamma({
    metal: input.metal,
    radiusNm: input.radiusNm,
    surfaceScatteringA,
    dielectricModel,
    customParameters: params,
  });

  const evalPoint = (
    wavelengthNm: number,
    nMedium = mediumRefractiveIndex,
  ): PlasmonicSpectrumPoint =>
    computeMieDipoleCrossSections({
      metal: input.metal,
      radiusNm: input.radiusNm,
      wavelengthNm,
      mediumRefractiveIndex: nMedium,
      surfaceScatteringA,
      approximation,
      dielectricModel,
      customParameters: params,
    });

  const spectrum: PlasmonicSpectrumPoint[] = [];
  const count = Math.floor((maxWavelengthNm - minWavelengthNm) / stepNm + 1e-9);
  for (let i = 0; i <= count; i++) {
    const w = Math.min(maxWavelengthNm, minWavelengthNm + i * stepNm);
    spectrum.push(evalPoint(w));
  }
  if (spectrum[spectrum.length - 1].wavelengthNm < maxWavelengthNm - 1e-9) {
    spectrum.push(evalPoint(maxWavelengthNm));
  }

  const peakIdx = selectLsprGridPeakIndex(spectrum, params.interbandOnsetEv);
  const peakGridWavelengthNm = spectrum[peakIdx].wavelengthNm;

  const isInteriorPeak =
    peakIdx > 0 &&
    peakIdx < spectrum.length - 1 &&
    spectrum[peakIdx].cExtNm2 >= spectrum[peakIdx - 1].cExtNm2 &&
    spectrum[peakIdx].cExtNm2 >= spectrum[peakIdx + 1].cExtNm2;

  const refinedPeak = isInteriorPeak
    ? refinePeakWavelengthGoldenSection(
        (w) => evalPoint(w),
        spectrum[peakIdx - 1].wavelengthNm,
        spectrum[peakIdx + 1].wavelengthNm,
      )
    : spectrum[peakIdx];

  const lambdaLsprNm = refinedPeak.wavelengthNm;
  const frohlichWavelengthNm = findFrohlichZeroCrossingWavelength(
    spectrum,
    lambdaLsprNm,
    (w) => evalPoint(w).frohlichDetuningReal,
  );

  const { fwhmNm, fwhmEv, fwhmMethod, qualityFactor } = extractLsprFwhm(
    spectrum,
    peakIdx,
    lambdaLsprNm,
    refinedPeak.cExtNm2,
  );

  let refractiveIndexSensitivityNmPerRiu: number | null = null;
  const shouldComputeSensitivity = input.computeSensitivity ?? true;
  if (shouldComputeSensitivity) {
    const deltaN = input.sensitivityDeltaRiu ?? 0.005;
    assertFiniteRange(deltaN, "sensitivityDeltaRiu", 1e-4, 0.25, true, true);
    const nMinus = Math.max(0.5, mediumRefractiveIndex - deltaN);
    const nPlus = Math.min(5.0, mediumRefractiveIndex + deltaN);

    // Ensure padded local search window so central-difference shifts never clip
    const localMinW = Math.max(
      MIN_SUPPORTED_WAVELENGTH_NM,
      Math.min(minWavelengthNm, lambdaLsprNm - 80),
    );
    const localMaxW = Math.min(
      MAX_SUPPORTED_WAVELENGTH_NM,
      Math.max(maxWavelengthNm, lambdaLsprNm + 80),
    );
    const localStep = Math.min(stepNm, 1.0);

    const simMinus = simulatePlasmonicLsprSpectrum({
      ...input,
      mediumRefractiveIndex: nMinus,
      minWavelengthNm: localMinW,
      maxWavelengthNm: localMaxW,
      stepNm: localStep,
      computeSensitivity: false,
      renderSvg: false,
    });
    const simPlus = simulatePlasmonicLsprSpectrum({
      ...input,
      mediumRefractiveIndex: nPlus,
      minWavelengthNm: localMinW,
      maxWavelengthNm: localMaxW,
      stepNm: localStep,
      computeSensitivity: false,
      renderSvg: false,
    });

    refractiveIndexSensitivityNmPerRiu =
      (simPlus.lambdaLsprNm - simMinus.lambdaLsprNm) / (nPlus - nMinus);
  }

  const figureOfMeritPerRiu =
    refractiveIndexSensitivityNmPerRiu !== null && fwhmNm !== null && fwhmNm > 0
      ? refractiveIndexSensitivityNmPerRiu / fwhmNm
      : null;

  const sizeParameterAtPeak = refinedPeak.sizeParameterX;
  const withinQuasiStaticRegime =
    input.radiusNm >= 1.5 && sizeParameterAtPeak <= 0.3;

  const physicalWarnings: string[] = [];
  if (input.radiusNm < 1.5) {
    physicalWarnings.push(
      `Radius R = ${input.radiusNm} nm (< 1.5 nm) enters the sub-nanometer quantum-cluster regime where discrete electronic states and chemical interface damping supplement classical Kreibig v_F/R scattering.`,
    );
  }
  if (approximation === "quasi_static" && sizeParameterAtPeak > 0.3) {
    physicalWarnings.push(
      `Size parameter x = ${sizeParameterAtPeak.toFixed(3)} (> 0.30) at lambda_LSPR: electrodynamic retardation and quadrupole modes become significant; consider approximation: "mlwa" or full multipole Mie expansion.`,
    );
  }

  const r = input.radiusNm;
  const geometricCrossSectionNm2 = Math.PI * r * r;
  const volumeNm3 = (4 / 3) * Math.PI * r * r * r;

  const shouldRenderSvg = input.renderSvg ?? true;
  const svg = shouldRenderSvg
    ? renderPlasmonicExtinctionSvg(
        {
          metal: input.metal,
          radiusNm: input.radiusNm,
          mediumRefractiveIndex,
          spectrum,
          lambdaLsprNm,
          peakCExtNm2: refinedPeak.cExtNm2,
          fwhmNm,
          refractiveIndexSensitivityNmPerRiu,
        },
        input.svgOptions,
      )
    : "";

  return {
    metal: input.metal,
    radiusNm: input.radiusNm,
    diameterNm: 2 * input.radiusNm,
    geometricCrossSectionNm2,
    volumeNm3,
    mediumRefractiveIndex,
    mediumDielectricConstant: mediumRefractiveIndex * mediumRefractiveIndex,
    surfaceScatteringA,
    approximation,
    dielectricModel,
    sizeDamping,
    spectrum,
    lambdaLsprNm,
    peakGridWavelengthNm,
    lsprPhotonEnergyEv: refinedPeak.photonEnergyEv,
    peakCExtNm2: refinedPeak.cExtNm2,
    peakCScaNm2: refinedPeak.cScaNm2,
    peakCAbsNm2: refinedPeak.cAbsNm2,
    peakQExt: refinedPeak.qExt,
    peakScatteringAlbedo: refinedPeak.scatteringAlbedo,
    peakMolarExtinctionPerMPerCm: refinedPeak.molarExtinctionPerMPerCm,
    frohlichWavelengthNm,
    fwhmNm,
    fwhmEv,
    fwhmMethod,
    qualityFactor,
    refractiveIndexSensitivityNmPerRiu,
    figureOfMeritPerRiu,
    sizeParameterAtPeak,
    withinQuasiStaticRegime,
    physicalWarnings,
    svg,
  };
}

/**
 * Performs a multi-medium refractive-index sweep n_m -> lambda_LSPR(n_m) and computes
 * ordinary least-squares refractive-index sensitivity S = d(lambda_LSPR)/d(n_m) (nm/RIU),
 * linearity R^2, and plasmonic sensing Figure of Merit FOM (RIU^-1).
 */
export function evaluateRefractiveIndexSensitivity(
  input: RefractiveIndexSensitivityInput,
): RefractiveIndexSensitivityResult {
  const indices = input.mediumRefractiveIndices ?? [
    1.0,
    1.333,
    1.361,
    1.4,
    1.458,
    1.496,
  ];
  if (indices.length < 2) {
    throw new RangeError(
      `mediumRefractiveIndices must contain at least 2 refractive index values (received ${indices.length}).`,
    );
  }

  const sortedIndices = [...indices].sort((a, b) => a - b);
  for (const nm of sortedIndices) {
    assertFiniteRange(nm, "mediumRefractiveIndices[]", 0.5, 5.0, true, true);
  }
  if (sortedIndices[sortedIndices.length - 1] - sortedIndices[0] <= 1e-9) {
    throw new RangeError(
      "mediumRefractiveIndices must contain at least two distinct refractive index values.",
    );
  }

  const points: RefractiveIndexSensitivityPoint[] = [];
  const fwhmSamples: number[] = [];

  for (const nm of sortedIndices) {
    const sim = simulatePlasmonicLsprSpectrum({
      metal: input.metal,
      radiusNm: input.radiusNm,
      mediumRefractiveIndex: nm,
      minWavelengthNm: input.minWavelengthNm,
      maxWavelengthNm: input.maxWavelengthNm,
      stepNm: input.stepNm,
      surfaceScatteringA: input.surfaceScatteringA,
      approximation: input.approximation,
      dielectricModel: input.dielectricModel,
      customParameters: input.customParameters,
      computeSensitivity: false,
      renderSvg: false,
    });

    points.push({
      mediumRefractiveIndex: nm,
      lambdaLsprNm: sim.lambdaLsprNm,
      lsprPhotonEnergyEv: sim.lsprPhotonEnergyEv,
      peakCExtNm2: sim.peakCExtNm2,
      peakQExt: sim.peakQExt,
      fwhmNm: sim.fwhmNm,
    });

    if (sim.fwhmNm !== null && sim.fwhmNm > 0) {
      fwhmSamples.push(sim.fwhmNm);
    }
  }

  // Ordinary least-squares regression: lambda_LSPR = S * n_m + b
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const pt of points) {
    sumX += pt.mediumRefractiveIndex;
    sumY += pt.lambdaLsprNm;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const pt of points) {
    const dx = pt.mediumRefractiveIndex - meanX;
    const dy = pt.lambdaLsprNm - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const sensitivityNmPerRiu = sxy / sxx;
  const interceptNm = meanY - sensitivityNmPerRiu * meanX;
  const rSquared =
    syy <= 1e-18 ? 1.0 : Math.max(0, Math.min(1, (sxy * sxy) / (sxx * syy)));

  const meanFwhmNm =
    fwhmSamples.length > 0
      ? fwhmSamples.reduce((a, b) => a + b, 0) / fwhmSamples.length
      : null;

  const figureOfMeritPerRiu =
    meanFwhmNm !== null && meanFwhmNm > 0
      ? sensitivityNmPerRiu / meanFwhmNm
      : null;

  return {
    metal: input.metal,
    radiusNm: input.radiusNm,
    points,
    sensitivityNmPerRiu,
    interceptNm,
    rSquared,
    meanFwhmNm,
    figureOfMeritPerRiu,
  };
}
