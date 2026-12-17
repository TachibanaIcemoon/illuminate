/**
 * CW-EPR g-Factor, Anisotropic g-Tensor & Radical Spin-Trap Hyperfine Fingerprint Analyzer.
 *
 * Implements exact CODATA Zeeman resonance mechanics:
 *   g = (h * nu_GHz * 1e9) / (mu_B * B_mT * 1e-3)
 * paramagnetic defect / transition-metal center classification (`O-vacancy ~2.003`, `Ti3+`,
 * `Cu2+`, `O2.-`), anisotropic Känzig-Cohen / Jahn-Teller g-tensor diagnostics, first-order
 * spin-Hamiltonian hyperfine stick/spectrum simulation, and spin-trap adduct fingerprint
 * matching (`DMPO-OH`, `DMPO-OOH/O2.-`, `DMPO-CH3`, `TEMP-1O2`) in Gauss and mT.
 *
 * Pure deterministic analytical physics & chemistry — zero external dependencies, zero mocks.
 */

/** CODATA 2018/2022 exact Planck constant h (J·s). */
export const PLANCK_H_J_S = 6.62607015e-34;

/** CODATA 2018/2022 Bohr magneton μ_B (J·T⁻¹). */
export const BOHR_MAGNETON_J_PER_T = 9.2740100783e-24;

/** CODATA 2018/2022 free-electron Landé g-factor magnitude |g_e|. */
export const FREE_ELECTRON_G = 2.00231930436256;

/** Exact magnetic field conversion: 1 mT = 10 Gauss. */
export const GAUSS_PER_MT = 10;

/** Wavenumber to electron-volt conversion factor (hc in eV·cm). */
const EV_PER_CM1 = 1.2398419843320026e-4;

export type MagneticFieldUnit = "mT" | "G" | "T";

export type HyperfineCouplingUnit = "G" | "mT" | "auto";

export type MicrowaveBand =
  | "L-band"
  | "S-band"
  | "C-band"
  | "X-band"
  | "K-band"
  | "Q-band"
  | "W-band"
  | "High-Field";

export type ParamagneticCenterClass =
  | "O-vacancy"
  | "Ti3+"
  | "Cu2+"
  | "O2.-"
  | "Fe3+"
  | "unclassified";

export type SpinTrapAdductId =
  | "DMPO-OH"
  | "DMPO-OOH/O2.-"
  | "DMPO-CH3"
  | "TEMP-1O2"
  | "DMPO-CO2.-"
  | "DMPOX";

export interface EprGFactorInput {
  /** Microwave bridge frequency ν in GHz (must be > 0). */
  readonly frequencyGHz: number;
  /** Resonant magnetic field B₀ in fieldUnit (default unit: "mT", must be > 0). */
  readonly field: number;
  /** Unit of `field` ("mT" default, "G" Gauss, or "T" Tesla). */
  readonly fieldUnit?: MagneticFieldUnit;
  /**
   * Optional internal marker calibration standard (e.g. DPPH g_ref = 2.0036, BDPA g_ref = 2.00254).
   * When provided, computes calibrated frequency & g_calibrated = g_ref * (B_ref / B_sample).
   */
  readonly referenceStandard?: {
    readonly referenceG: number;
    readonly referenceField: number;
    readonly referenceFieldUnit?: MagneticFieldUnit;
  };
}

export interface ParamagneticCandidateMatch {
  readonly species: Exclude<ParamagneticCenterClass, "unclassified">;
  readonly label: string;
  readonly confidence: number;
  readonly typicalGRange: readonly [number, number];
  readonly electronicConfig: string;
  readonly mechanismNote: string;
}

export interface ParamagneticClassificationResult {
  /** Primary classified paramagnetic species (`"O-vacancy"`, `"Ti3+"`, `"Cu2+"`, `"O2.-"`, `"Fe3+"`, or `"unclassified"`). */
  readonly species: ParamagneticCenterClass;
  /** Human-readable spectroscopic assignment summary. */
  readonly label: string;
  /** Confidence score in [0, 1]. */
  readonly confidence: number;
  /** Spin-orbit shift Δg = g - g_e relative to free electron (2.0023193). */
  readonly deltaG: number;
  /** Relative spin-orbit shift (g - g_e) / g_e * 1e6 in ppm. */
  readonly deltaGPpm: number;
  /** Qualitative spin-orbit coupling regime inferred from sign & magnitude of Δg. */
  readonly spinOrbitRegime:
    | "less-than-half-filled-d-shell (Δg < 0)"
    | "trapped-electron / free-radical (Δg ≈ 0)"
    | "oxygen-centered-π-radical (moderate Δg > 0)"
    | "more-than-half-filled-d-shell (large Δg > 0)"
    | "high-spin-half-filled-rhombic (g_eff ≈ 4.3)"
    | "outside-standard-g-window";
  /** Ranked candidate assignments with literature ranges. */
  readonly candidates: ParamagneticCandidateMatch[];
}

export interface EprGFactorResult {
  /** Effective Landé g-factor computed via g = (h * nu_GHz * 1e9) / (mu_B * B_mT * 1e-3). */
  readonly g: number;
  /** Uncalibrated direct Zeeman g-factor (identical to `g` unless `referenceStandard` is supplied). */
  readonly rawZeemanG: number;
  /** Effective microwave frequency in GHz (calibrated if `referenceStandard` was supplied). */
  readonly effectiveFrequencyGHz: number;
  /** Resonant magnetic field converted to millitesla (mT). */
  readonly fieldMt: number;
  /** Resonant magnetic field converted to Gauss (G). */
  readonly fieldGauss: number;
  /** Spin-orbit shift Δg = g - g_e. */
  readonly deltaG: number;
  /** Relative shift in ppm: ((g - g_e) / g_e) * 1e6. */
  readonly deltaGPpm: number;
  /** EPR microwave frequency band designation (e.g. "X-band", "Q-band", "W-band"). */
  readonly microwaveBand: MicrowaveBand;
  /** Automatic solid-state defect / paramagnetic center classification. */
  readonly classification: ParamagneticClassificationResult;
}

export type AnisotropicGTensorInput =
  | {
      readonly gParallel: number;
      readonly gPerpendicular: number;
      /** Optional oxygen spin-orbit coupling constant λ_O in cm⁻¹ for superoxide analysis (default: 135 cm⁻¹). */
      readonly oxygenSpinOrbitCm1?: number;
    }
  | {
      readonly gx: number;
      readonly gy: number;
      readonly gz: number;
      /** Optional oxygen spin-orbit coupling constant λ_O in cm⁻¹ for superoxide analysis (default: 135 cm⁻¹). */
      readonly oxygenSpinOrbitCm1?: number;
    };

export interface AnisotropicGTensorAnalysis {
  /** Principal g-values sorted ascending [g_min, g_mid, g_max]. */
  readonly principalValuesSorted: readonly [number, number, number];
  /** Isotropic average g_iso = (g_1 + g_2 + g_3) / 3. */
  readonly gIso: number;
  /** Root-mean-square powder average g_rms = sqrt((g_1² + g_2² + g_3²) / 3). */
  readonly gRms: number;
  /** Total anisotropy span Δg_aniso = g_max - g_min. */
  readonly anisotropySpan: number;
  /** Tensor symmetry class ("isotropic", "axial", or "orthorhombic"). */
  readonly symmetry: "isotropic" | "axial" | "orthorhombic";
  /** Rhombicity index |g_1 - g_2| / (g_3 - 0.5*(g_1 + g_2)) in [0, 1] when anisotropic. */
  readonly rhombicity: number;
  /** Classified paramagnetic species accounting for full 3D principal tensor signature. */
  readonly species: ParamagneticCenterClass;
  /** Confidence score in [0, 1]. */
  readonly confidence: number;
  /** Cu²⁺ Jahn-Teller ground-state orbital & Hathaway G exchange parameter when species === "Cu2+". */
  readonly cu2JahnTeller?: {
    readonly groundStateOrbital: "d_x2-y2 (elongated octahedral / square-planar)" | "d_z2 (compressed octahedral / trigonal-bipyramidal)";
    readonly hathawayGParameter: number;
    readonly negligibleExchangeCoupling: boolean;
  };
  /** Känzig-Cohen π_g* surface crystal-field splitting Δ when species === "O2.-". */
  readonly superoxideKanzigCohen?: {
    readonly crystalFieldSplittingCm1: number;
    readonly crystalFieldSplittingEv: number;
    readonly inferredSurfaceCationSite: "M4+ (e.g. Ti4+, Ce4+, Sn4+)" | "M3+ (e.g. Al3+, La3+, Y3+)" | "M2+ (e.g. Zn2+, Mg2+, Ca2+)";
  };
}

export interface HyperfineStickLine {
  /** Line offset relative to center field B₀ in Gauss (G). */
  readonly offsetGauss: number;
  /** Line offset relative to center field B₀ in millitesla (mT). */
  readonly offsetMt: number;
  /** Degeneracy / relative stick intensity weight. */
  readonly relativeIntensity: number;
}

export interface SpinTrapStickPattern {
  /** Number of resolved hyperfine lines after merging lines closer than resolution threshold. */
  readonly lineCount: number;
  /** Normalized integer/fractional intensity ratio string (e.g. "1:2:2:1", "1:1:1", "1:1:1:1:1:1"). */
  readonly intensityRatioPattern: string;
  /** Total hyperfine spectral width (outermost peak-to-outermost peak) in Gauss. */
  readonly totalSpanGauss: number;
  /** Total hyperfine spectral width in mT. */
  readonly totalSpanMt: number;
  /** Individual resolved stick transitions ordered from low field to high field. */
  readonly lines: HyperfineStickLine[];
}

export interface SpinTrapReferenceEntry {
  readonly adductId: SpinTrapAdductId;
  readonly variantId: string;
  readonly spinTrapReagent: "DMPO" | "TEMP";
  readonly trappedSpecies: "•OH" | "O2•- / •OOH" | "•CH3" | "1O2" | "CO2•-" | "non-radical oxidation (DMPOX)";
  readonly solventMatrix: string;
  readonly aNGauss: number;
  readonly aHGauss: number;
  readonly aHGammaGauss: number;
  readonly betaProtonCount: 0 | 1 | 2;
  readonly typicalG: number;
  readonly expectedMultiplet: string;
  readonly diagnosticNote: string;
}

export interface SpinTrapMatchInput {
  /** Nitroxide ¹⁴N (I = 1) hyperfine splitting constant a_N (in Gauss or mT). */
  readonly aN: number;
  /** Primary β-proton ¹H (I = 1/2) hyperfine splitting constant a_H (0 for TEMP-1O2). */
  readonly aH: number;
  /** Optional secondary γ-proton ¹H (I = 1/2) hyperfine splitting constant a_H^γ (e.g. ~1.25 G for DMPO-OOH). */
  readonly aHGamma?: number;
  /** Input coupling unit: "G" (Gauss), "mT" (millitesla), or "auto" (default: "auto"). */
  readonly unit?: HyperfineCouplingUnit;
  /** Optional measured isotropic g-factor (default: FREE_ELECTRON_G ~ 2.0055 nitroxide for MHz conversion). */
  readonly gValue?: number;
  /** Optional line-merging resolution threshold in Gauss for stick multiplet calculation (default: 0.35 G). */
  readonly mergeResolutionGauss?: number;
  /** Maximum Euclidean error in Gauss considered an acceptable confident match (default: 2.2 G). */
  readonly toleranceGauss?: number;
}

export interface SpinTrapCandidateScore {
  readonly adductId: SpinTrapAdductId;
  readonly variantId: string;
  readonly spinTrapReagent: "DMPO" | "TEMP";
  readonly trappedSpecies: string;
  readonly solventMatrix: string;
  readonly referenceANGauss: number;
  readonly referenceAHGauss: number;
  readonly referenceAHGammaGauss: number;
  /** Euclidean distance in (a_N, a_H[, a_H_gamma]) space in Gauss. */
  readonly distanceGauss: number;
  /** Euclidean distance in mT. */
  readonly distanceMt: number;
  /** Normalized similarity score in (0, 1]. */
  readonly similarityScore: number;
  readonly expectedMultiplet: string;
  readonly diagnosticNote: string;
}

export interface SpinTrapMatchResult {
  /** Best-matching canonical spin-trap adduct (`"DMPO-OH"`, `"DMPO-OOH/O2.-"`, `"DMPO-CH3"`, `"TEMP-1O2"`, etc.), or null if outside tolerance. */
  readonly matchedAdduct: SpinTrapAdductId | null;
  /** Whether the closest reference entry falls within `toleranceGauss`. */
  readonly isConfidentMatch: boolean;
  /** Best candidate details (always populated with nearest library entry). */
  readonly bestCandidate: SpinTrapCandidateScore;
  /** Detected or specified input unit ("G" or "mT"). */
  readonly resolvedUnit: "G" | "mT";
  /** Standardized ¹⁴N hyperfine coupling in Gauss. */
  readonly aNGauss: number;
  /** Standardized ¹⁴N hyperfine coupling in mT. */
  readonly aNMt: number;
  /** Standardized ¹⁴N hyperfine coupling in MHz. */
  readonly aNMhz: number;
  /** Standardized β-¹H hyperfine coupling in Gauss. */
  readonly aHGauss: number;
  /** Standardized β-¹H hyperfine coupling in mT. */
  readonly aHMt: number;
  /** Standardized β-¹H hyperfine coupling in MHz. */
  readonly aHMhz: number;
  /** Standardized γ-¹H hyperfine coupling in Gauss (0 when absent). */
  readonly aHGammaGauss: number;
  /** Standardized γ-¹H hyperfine coupling in mT (0 when absent). */
  readonly aHGammaMt: number;
  /** Ratio a_H / a_N (diagnostic: ~0 for TEMP-1O2, ~0.80 for DMPO-OOH, ~1.00 for DMPO-OH, ~1.43 for DMPO-CH3). */
  readonly aHToANRatio: number;
  /** Quantum-mechanical first-order hyperfine stick multiplet generated from measured couplings. */
  readonly stickPattern: SpinTrapStickPattern;
  /** All reference candidates ranked by ascending Euclidean distance. */
  readonly rankedCandidates: SpinTrapCandidateScore[];
}

export interface CwEprSimulationOptions {
  /** Isotropic g-factor of the radical or defect center (must be > 0). */
  readonly g: number;
  /** Microwave frequency ν in GHz (default: 9.80 GHz X-band). */
  readonly frequencyGHz?: number;
  /** Peak-to-peak first-derivative linewidth ΔB_pp in mT (default: 0.12 mT = 1.2 G). */
  readonly linewidthMt?: number;
  /** Line shape profile ("lorentzian" default or "gaussian"). */
  readonly lineShape?: "lorentzian" | "gaussian";
  /** Optional ¹⁴N (I = 1) hyperfine coupling in mT (default: 0). */
  readonly aNMt?: number;
  /** Optional primary β-¹H (I = 1/2) hyperfine coupling in mT (default: 0). */
  readonly aHMt?: number;
  /** Optional secondary γ-¹H (I = 1/2) hyperfine coupling in mT (default: 0). */
  readonly aHGammaMt?: number;
  /** Optional field sweep start in mT (auto-padded around multiplet when omitted). */
  readonly startFieldMt?: number;
  /** Optional field sweep end in mT (auto-padded around multiplet when omitted). */
  readonly endFieldMt?: number;
  /** Number of grid points across the magnetic field sweep (default: 501). */
  readonly numPoints?: number;
}

export interface CwEprSimulationResult {
  /** Center resonant field B₀ in mT corresponding to `g` and `frequencyGHz`. */
  readonly centerFieldMt: number;
  /** Magnetic field abscissa vector B in mT. */
  readonly fieldMt: number[];
  /** Simulated first-derivative CW-EPR signal dχ''/dB. */
  readonly dYdB: number[];
  /** Underlying hyperfine stick pattern. */
  readonly stickPattern: SpinTrapStickPattern;
}

export interface SingleLineCwEprAnalysis {
  /** Interpolated zero-crossing resonant magnetic field B₀ in mT. */
  readonly zeroCrossingFieldMt: number;
  /** Interpolated zero-crossing resonant magnetic field B₀ in Gauss. */
  readonly zeroCrossingFieldGauss: number;
  /** Positive lobe peak field B_max in mT. */
  readonly positivePeakFieldMt: number;
  /** Negative lobe trough field B_min in mT. */
  readonly negativeTroughFieldMt: number;
  /** Peak-to-peak linewidth ΔB_pp = |B_min - B_max| in mT. */
  readonly peakToPeakLinewidthMt: number;
  /** Peak-to-peak linewidth ΔB_pp in Gauss. */
  readonly peakToPeakLinewidthGauss: number;
  /** Peak-to-peak signal amplitude (I_max - I_min). */
  readonly peakToPeakAmplitude: number;
  /** Dyson asymmetry parameter A/B = |I_max| / |I_min| (1.0 for symmetric Lorentzian/Gaussian). */
  readonly dysonAsymmetryRatio: number;
  /** Double integral of dY/dB over field sweep (proportional to total unpaired spin concentration). */
  readonly doubleIntegralArea: number;
  /** Computed Zeeman g-factor and defect classification at B₀. */
  readonly gFactorResult: EprGFactorResult;
}

/**
 * Curated Spin-Trap Hyperfine Fingerprint Reference Library (Buettner, Free Radic. Biol. Med. 1987;
 * Dvoranová et al., Appl. Catal. B 2014).
 */
export const SPIN_TRAP_REFERENCE_LIBRARY: readonly SpinTrapReferenceEntry[] = [
  {
    adductId: "DMPO-OH",
    variantId: "DMPO-OH_aqueous",
    spinTrapReagent: "DMPO",
    trappedSpecies: "•OH",
    solventMatrix: "H2O / aqueous buffer",
    aNGauss: 14.9,
    aHGauss: 14.9,
    aHGammaGauss: 0,
    betaProtonCount: 1,
    typicalG: 2.0057,
    expectedMultiplet: "1:2:2:1 quartet (4 lines, a_N ≈ a_H^β)",
    diagnosticNote:
      "Characteristic 1:2:2:1 quartet of DMPO-•OH in water; confirm genuine •OH vs Forrester-Hepburn nucleophilic hydration or DMPO-OOH decay via DMSO/MeOH scavenger control.",
  },
  {
    adductId: "DMPO-OOH/O2.-",
    variantId: "DMPO-OOH_aqueous_MeOH",
    spinTrapReagent: "DMPO",
    trappedSpecies: "O2•- / •OOH",
    solventMatrix: "MeOH or H2O",
    aNGauss: 14.2,
    aHGauss: 11.4,
    aHGammaGauss: 1.25,
    betaProtonCount: 1,
    typicalG: 2.0058,
    expectedMultiplet: "6 primary lines (split into 12 lines by a_H^γ ≈ 1.25 G)",
    diagnosticNote:
      "Superoxide / hydroperoxyl spin adduct DMPO-OOH/O2•- (a_H^β < a_N, ratio ~0.80); stabilized in MeOH relative to pure water where t_1/2 < 1 min.",
  },
  {
    adductId: "DMPO-OOH/O2.-",
    variantId: "DMPO-O2.-_DMSO",
    spinTrapReagent: "DMPO",
    trappedSpecies: "O2•- / •OOH",
    solventMatrix: "DMSO (aprotic)",
    aNGauss: 12.9,
    aHGauss: 10.4,
    aHGammaGauss: 1.35,
    betaProtonCount: 1,
    typicalG: 2.0059,
    expectedMultiplet: "6 primary lines (split into 12 lines by a_H^γ ≈ 1.35 G)",
    diagnosticNote:
      "Superoxide radical anion adduct DMPO-O2•- in aprotic DMSO (a_H^β / a_N ≈ 0.81).",
  },
  {
    adductId: "DMPO-CH3",
    variantId: "DMPO-CH3_aqueous",
    spinTrapReagent: "DMPO",
    trappedSpecies: "•CH3",
    solventMatrix: "H2O (or H2O + DMSO •OH scavenger)",
    aNGauss: 16.4,
    aHGauss: 23.4,
    aHGammaGauss: 0,
    betaProtonCount: 1,
    typicalG: 2.0055,
    expectedMultiplet: "1:1:1:1:1:1 sextet (6 equal lines, a_H^β > a_N)",
    diagnosticNote:
      "Carbon-centered methyl radical adduct DMPO-•CH3 (a_H^β / a_N ≈ 1.43); frequently observed as secondary proof of •OH when DMSO is added (•OH + DMSO → •CH3 + CH3SO2H).",
  },
  {
    adductId: "DMPO-CH3",
    variantId: "DMPO-CH3_organic",
    spinTrapReagent: "DMPO",
    trappedSpecies: "•CH3",
    solventMatrix: "MeOH / MeCN / organic media",
    aNGauss: 14.8,
    aHGauss: 21.5,
    aHGammaGauss: 0,
    betaProtonCount: 1,
    typicalG: 2.0056,
    expectedMultiplet: "1:1:1:1:1:1 sextet (6 equal lines, a_H^β > a_N)",
    diagnosticNote:
      "Carbon-centered methyl / alkyl radical adduct DMPO-•CH3 in organic solvent (a_H^β / a_N ≈ 1.45).",
  },
  {
    adductId: "TEMP-1O2",
    variantId: "TEMP-1O2_aqueous",
    spinTrapReagent: "TEMP",
    trappedSpecies: "1O2",
    solventMatrix: "H2O / aqueous buffer",
    aNGauss: 17.0,
    aHGauss: 0,
    aHGammaGauss: 0,
    betaProtonCount: 0,
    typicalG: 2.0056,
    expectedMultiplet: "1:1:1 triplet (3 equal lines, no β-H)",
    diagnosticNote:
      "Singlet oxygen (¹O₂) oxidation of TEMP yielding nitroxide radical TEMPO (a_N ≈ 16.9–17.3 G in water, a_H = 0); verify against hole-mediated TEMP⁺• oxidation using NaN₃ / L-histidine quencher.",
  },
  {
    adductId: "TEMP-1O2",
    variantId: "TEMP-1O2_organic",
    spinTrapReagent: "TEMP",
    trappedSpecies: "1O2",
    solventMatrix: "MeOH / MeCN / organic media",
    aNGauss: 16.0,
    aHGauss: 0,
    aHGammaGauss: 0,
    betaProtonCount: 0,
    typicalG: 2.0059,
    expectedMultiplet: "1:1:1 triplet (3 equal lines, no β-H)",
    diagnosticNote:
      "Singlet oxygen (¹O₂) oxidation of TEMP yielding TEMPO in organic solvent (a_N ≈ 15.6–16.3 G, a_H = 0).",
  },
  {
    adductId: "DMPO-CO2.-",
    variantId: "DMPO-CO2.-_aqueous",
    spinTrapReagent: "DMPO",
    trappedSpecies: "CO2•-",
    solventMatrix: "H2O + formate",
    aNGauss: 15.6,
    aHGauss: 18.7,
    aHGammaGauss: 0,
    betaProtonCount: 1,
    typicalG: 2.0056,
    expectedMultiplet: "1:1:1:1:1:1 sextet (6 equal lines)",
    diagnosticNote:
      "Carboxyl radical anion adduct DMPO-CO2•- generated via •OH/h⁺ oxidation of formate.",
  },
  {
    adductId: "DMPOX",
    variantId: "DMPOX_oxidation_artifact",
    spinTrapReagent: "DMPO",
    trappedSpecies: "non-radical oxidation (DMPOX)",
    solventMatrix: "H2O / oxidizing metal catalyst",
    aNGauss: 7.2,
    aHGauss: 4.1,
    aHGammaGauss: 0,
    betaProtonCount: 2,
    typicalG: 2.0065,
    expectedMultiplet: "7-line / triplet-of-triplets (a_N ≈ 7.2 G, 2 eq. γ-H ≈ 4.1 G)",
    diagnosticNote:
      "5,5-Dimethyl-2-pyrrolidone-N-oxyl (DMPOX): direct 2-electron / high-valent metal-oxo oxidation product of DMPO rather than genuine free-radical trapping!",
  },
] as const;

function convertFieldToMt(value: number, unit: MagneticFieldUnit = "mT"): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`Magnetic field must be a finite positive number; received ${String(value)}.`);
  }
  switch (unit) {
    case "mT":
      return value;
    case "G":
      return value / GAUSS_PER_MT;
    case "T":
      return value * 1000;
  }
}

/**
 * Classifies microwave spectrometer band from frequency ν in GHz.
 */
export function classifyMicrowaveBand(frequencyGHz: number): MicrowaveBand {
  if (frequencyGHz < 2.0) return "L-band";
  if (frequencyGHz < 4.0) return "S-band";
  if (frequencyGHz < 8.0) return "C-band";
  if (frequencyGHz < 12.5) return "X-band";
  if (frequencyGHz < 26.5) return "K-band";
  if (frequencyGHz < 50.0) return "Q-band";
  if (frequencyGHz < 110.0) return "W-band";
  return "High-Field";
}

/**
 * Computes resonant magnetic field B₀ in mT for a target Landé g-factor and microwave frequency ν (GHz):
 *   B_mT = (h * nu_GHz * 1e9) / (mu_B * g * 1e-3)
 */
export function computeResonantFieldMt(frequencyGHz: number, g: number): number {
  if (!Number.isFinite(frequencyGHz) || frequencyGHz <= 0) {
    throw new RangeError(`Microwave frequency must be > 0 GHz; received ${String(frequencyGHz)}.`);
  }
  if (!Number.isFinite(g) || g <= 0) {
    throw new RangeError(`Landé g-factor must be > 0; received ${String(g)}.`);
  }
  return (PLANCK_H_J_S * frequencyGHz * 1e9) / (BOHR_MAGNETON_J_PER_T * g * 1e-3);
}

/**
 * Classifies an isotropic or single-feature effective CW-EPR Landé g-factor into canonical
 * solid-state catalytic defect / transition-metal centers (`O-vacancy ~2.003`, `Ti3+`, `Cu2+`, `O2.-`).
 */
export function classifyParamagneticGValue(g: number): ParamagneticClassificationResult {
  if (!Number.isFinite(g) || g <= 0) {
    throw new RangeError(`Landé g-factor must be a finite positive number; received ${String(g)}.`);
  }

  const deltaG = g - FREE_ELECTRON_G;
  const deltaGPpm = (deltaG / FREE_ELECTRON_G) * 1e6;

  const rawProfiles: ReadonlyArray<{
    readonly species: Exclude<ParamagneticCenterClass, "unclassified">;
    readonly label: string;
    readonly range: readonly [number, number];
    readonly idealCenter: number;
    readonly halfWidth: number;
    readonly electronicConfig: string;
    readonly mechanismNote: string;
  }> = [
    {
      species: "Ti3+",
      label: "Paramagnetic Ti³⁺ (3d¹ lattice or surface reduced site)",
      range: [1.88, 1.999],
      idealCenter: 1.968,
      halfWidth: 0.032,
      electronicConfig: "3d¹ (S = 1/2)",
      mechanismNote:
        "Less-than-half-filled 3d¹ shell yields negative spin-orbit shift (g < g_e = 2.0023); typical anatase/rutile Ti³⁺ spans g = 1.94–1.99.",
    },
    {
      species: "O-vacancy",
      label: "Single-electron-trapped Oxygen Vacancy (V_O• / F⁺-center, g ≈ 2.003)",
      range: [1.999, 2.0055],
      idealCenter: 2.003,
      halfWidth: 0.0022,
      electronicConfig: "V_O• trapped e⁻ (S = 1/2)",
      mechanismNote:
        "Unpaired electron localized in an oxide anion vacancy (or carbon-centered radical) exhibits weak orbital angular momentum quenching near g ≈ 2.002–2.004 (canonical ~2.003).",
    },
    {
      species: "O2.-",
      label: "Surface-Adsorbed Superoxide Radical Anion (O₂•⁻)",
      range: [2.0055, 2.055],
      idealCenter: 2.022,
      halfWidth: 0.018,
      electronicConfig: "π_g*³ (S = 1/2)",
      mechanismNote:
        "Känzig-Cohen orthorhombic π_g* splitting on cationic oxide sites produces moderate positive Δg > 0 (g_yy ≈ 2.009, g_iso ≈ 2.011–2.018, g_zz ≈ 2.018–2.052).",
    },
    {
      species: "Cu2+",
      label: "Paramagnetic Cu²⁺ (3d⁹ Jahn-Teller site)",
      range: [2.055, 2.48],
      idealCenter: 2.16,
      halfWidth: 0.14,
      electronicConfig: "3d⁹ (S = 1/2, I(⁶³/⁶⁵Cu) = 3/2)",
      mechanismNote:
        "More-than-half-filled 3d⁹ hole with large negative λ_SO (-829 cm⁻¹) yields strongly positive g-factors (g_⊥ ≈ 2.05–2.10, g_iso ≈ 2.12–2.20, g_∥ ≈ 2.20–2.42).",
    },
    {
      species: "Fe3+",
      label: "High-Spin Rhombic Fe³⁺ (3d⁵, g_eff ≈ 4.27)",
      range: [4.15, 4.42],
      idealCenter: 4.27,
      halfWidth: 0.1,
      electronicConfig: "3d⁵ high-spin (S = 5/2, E/D ≈ 1/3)",
      mechanismNote:
        "Middle Kramers doublet in strongly rhombic zero-field splitting limit (E/D = 1/3) produces isotropic effective g_eff ≈ 30/7 ≈ 4.286.",
    },
  ];

  const candidates: ParamagneticCandidateMatch[] = rawProfiles
    .map((p) => {
      const inBounds = g >= p.range[0] && g <= p.range[1];
      const normDist = Math.abs(g - p.idealCenter) / p.halfWidth;
      const baseConf = Math.exp(-0.35 * normDist * normDist);
      const confidence = inBounds
        ? Math.min(0.99, Math.max(0.55, baseConf))
        : Math.max(0.01, 0.35 * Math.exp(-1.5 * normDist * normDist));
      return {
        species: p.species,
        label: p.label,
        confidence,
        typicalGRange: p.range,
        electronicConfig: p.electronicConfig,
        mechanismNote: p.mechanismNote,
      };
    })
    .sort((a, b) => b.confidence - a.confidence);

  let primarySpecies: ParamagneticCenterClass = "unclassified";
  let primaryLabel = "Unclassified paramagnetic center (outside canonical g-windows)";
  let primaryConfidence = 0.2;

  if (g >= 1.88 && g < 1.999) {
    primarySpecies = "Ti3+";
  } else if (g >= 1.999 && g <= 2.0055) {
    primarySpecies = "O-vacancy";
  } else if (g > 2.0055 && g < 2.055) {
    primarySpecies = "O2.-";
  } else if (g >= 2.055 && g <= 2.48) {
    primarySpecies = "Cu2+";
  } else if (g >= 4.15 && g <= 4.42) {
    primarySpecies = "Fe3+";
  }

  if (primarySpecies !== "unclassified") {
    const matched = candidates.find((c) => c.species === primarySpecies)!;
    primaryLabel = matched.label;
    primaryConfidence = matched.confidence;
    // Guarantee the matched window species leads the ranked candidate list
    const idx = candidates.indexOf(matched);
    if (idx > 0) {
      candidates.splice(idx, 1);
      candidates.unshift(matched);
    }
  }

  let spinOrbitRegime: ParamagneticClassificationResult["spinOrbitRegime"];
  if (g >= 4.15 && g <= 4.42) {
    spinOrbitRegime = "high-spin-half-filled-rhombic (g_eff ≈ 4.3)";
  } else if (g >= 1.88 && g < 1.999) {
    spinOrbitRegime = "less-than-half-filled-d-shell (Δg < 0)";
  } else if (g >= 1.999 && g <= 2.0055) {
    spinOrbitRegime = "trapped-electron / free-radical (Δg ≈ 0)";
  } else if (g > 2.0055 && g < 2.055) {
    spinOrbitRegime = "oxygen-centered-π-radical (moderate Δg > 0)";
  } else if (g >= 2.055 && g <= 2.48) {
    spinOrbitRegime = "more-than-half-filled-d-shell (large Δg > 0)";
  } else {
    spinOrbitRegime = "outside-standard-g-window";
  }

  return {
    species: primarySpecies,
    label: primaryLabel,
    confidence: primaryConfidence,
    deltaG,
    deltaGPpm,
    spinOrbitRegime,
    candidates,
  };
}

/**
 * Computes exact CW-EPR Landé g-factor:
 *   g = (h * nu_GHz * 1e9) / (mu_B * B_mT * 1e-3)
 * with optional internal reference standard calibration and automatic defect/ion classification.
 */
export function computeEprGFactor(input: EprGFactorInput): EprGFactorResult {
  const { frequencyGHz, field, fieldUnit = "mT", referenceStandard } = input;
  if (!Number.isFinite(frequencyGHz) || frequencyGHz <= 0) {
    throw new RangeError(`Microwave frequency must be > 0 GHz; received ${String(frequencyGHz)}.`);
  }

  const fieldMt = convertFieldToMt(field, fieldUnit);
  const fieldGauss = fieldMt * GAUSS_PER_MT;

  // Exact Zeeman g-factor formula required by specification:
  const rawZeemanG =
    (PLANCK_H_J_S * frequencyGHz * 1e9) / (BOHR_MAGNETON_J_PER_T * fieldMt * 1e-3);

  let effectiveFrequencyGHz = frequencyGHz;
  let g = rawZeemanG;

  if (referenceStandard !== undefined) {
    const { referenceG, referenceField, referenceFieldUnit = fieldUnit } = referenceStandard;
    if (!Number.isFinite(referenceG) || referenceG <= 0) {
      throw new RangeError(`Reference standard g-factor must be > 0; received ${String(referenceG)}.`);
    }
    const refFieldMt = convertFieldToMt(referenceField, referenceFieldUnit);
    // Exact spectrometer field-frequency lock calibration: h * nu_eff = g_ref * mu_B * B_ref
    effectiveFrequencyGHz =
      (referenceG * BOHR_MAGNETON_J_PER_T * refFieldMt * 1e-3) / (PLANCK_H_J_S * 1e9);
    g =
      (PLANCK_H_J_S * effectiveFrequencyGHz * 1e9) /
      (BOHR_MAGNETON_J_PER_T * fieldMt * 1e-3);
  }

  const deltaG = g - FREE_ELECTRON_G;
  const deltaGPpm = (deltaG / FREE_ELECTRON_G) * 1e6;
  const microwaveBand = classifyMicrowaveBand(effectiveFrequencyGHz);
  const classification = classifyParamagneticGValue(g);

  return {
    g,
    rawZeemanG,
    effectiveFrequencyGHz,
    fieldMt,
    fieldGauss,
    deltaG,
    deltaGPpm,
    microwaveBand,
    classification,
  };
}

/**
 * Analyzes an axial (g_∥, g_⊥) or orthorhombic (g_x, g_y, g_z) CW-EPR powder g-tensor,
 * extracting symmetry, rhombicity, Cu²⁺ Jahn-Teller orbital / Hathaway G parameter, or
 * O₂•⁻ Känzig-Cohen π_g* crystal-field splitting Δ and surface cation oxidation state.
 */
export function analyzeAnisotropicGTensor(
  tensor: AnisotropicGTensorInput,
): AnisotropicGTensorAnalysis {
  let g1: number;
  let g2: number;
  let g3: number;
  if ("gParallel" in tensor) {
    g1 = tensor.gPerpendicular;
    g2 = tensor.gPerpendicular;
    g3 = tensor.gParallel;
  } else {
    g1 = tensor.gx;
    g2 = tensor.gy;
    g3 = tensor.gz;
  }

  if (
    !Number.isFinite(g1) ||
    !Number.isFinite(g2) ||
    !Number.isFinite(g3) ||
    g1 <= 0 ||
    g2 <= 0 ||
    g3 <= 0
  ) {
    throw new RangeError("All principal g-tensor components must be finite positive numbers.");
  }

  const sorted = [g1, g2, g3].sort((a, b) => a - b) as [number, number, number];
  const [gMin, gMid, gMax] = sorted;
  const gIso = (gMin + gMid + gMax) / 3;
  const gRms = Math.sqrt((gMin * gMin + gMid * gMid + gMax * gMax) / 3);
  const anisotropySpan = gMax - gMin;

  let symmetry: AnisotropicGTensorAnalysis["symmetry"];
  if (anisotropySpan < 0.0015) {
    symmetry = "isotropic";
  } else if (Math.abs(gMid - gMin) < 0.0015 || Math.abs(gMax - gMid) < 0.0015) {
    symmetry = "axial";
  } else {
    symmetry = "orthorhombic";
  }

  // Standard EPR rhombicity R = min(g_mid - g_min, g_max - g_mid) / axial_diff in [0, 1]
  let rhombicity = 0;
  if (anisotropySpan >= 0.0015) {
    const dLow = gMid - gMin;
    const dHigh = gMax - gMid;
    if (dHigh >= dLow) {
      const denom = gMax - 0.5 * (gMin + gMid);
      rhombicity = denom > 1e-12 ? Math.min(1, dLow / denom) : 0;
    } else {
      const denom = 0.5 * (gMid + gMax) - gMin;
      rhombicity = denom > 1e-12 ? Math.min(1, dHigh / denom) : 0;
    }
  }

  // Tensor-aware species classification
  let species: ParamagneticCenterClass;
  let confidence = 0.92;

  if (
    gMin >= 1.999 &&
    gMin <= 2.0055 &&
    gMid >= 2.006 &&
    gMid <= 2.015 &&
    gMax >= 2.015 &&
    gMax <= 2.095
  ) {
    // Unambiguous orthorhombic Känzig-Cohen superoxide tensor (even on MgO/ZnO where g_zz reaches ~2.05–2.08)
    species = "O2.-";
    confidence = 0.98;
  } else if (gMax < 2.0005 && gMin >= 1.85) {
    species = "Ti3+";
    confidence = 0.96;
  } else if (gMax >= 2.15 && gMid >= 2.03 && gMax <= 2.5) {
    species = "Cu2+";
    confidence = 0.97;
  } else if (anisotropySpan < 0.004 && gIso >= 1.999 && gIso <= 2.0055) {
    species = "O-vacancy";
    confidence = 0.95;
  } else {
    const fallback = classifyParamagneticGValue(gIso);
    species = fallback.species;
    confidence = fallback.confidence;
  }

  let cu2JahnTeller: AnisotropicGTensorAnalysis["cu2JahnTeller"];
  if (species === "Cu2+") {
    let gPar: number;
    let gPerp: number;
    if ("gParallel" in tensor) {
      gPar = tensor.gParallel;
      gPerp = tensor.gPerpendicular;
    } else {
      // Identify unique principal axis farthest from the mean of the other two
      const dMax = gMax - gMid;
      const dMin = gMid - gMin;
      if (dMax >= dMin) {
        gPar = gMax;
        gPerp = 0.5 * (gMin + gMid);
      } else {
        gPar = gMin;
        gPerp = 0.5 * (gMid + gMax);
      }
    }
    const groundStateOrbital =
      gPar >= gPerp
        ? "d_x2-y2 (elongated octahedral / square-planar)"
        : "d_z2 (compressed octahedral / trigonal-bipyramidal)";
    const denom = Math.max(Math.abs(gPerp - FREE_ELECTRON_G), 1e-6);
    const hathawayGParameter = (gPar - FREE_ELECTRON_G) / denom;
    cu2JahnTeller = {
      groundStateOrbital,
      hathawayGParameter,
      negligibleExchangeCoupling: hathawayGParameter > 4.0,
    };
  }

  let superoxideKanzigCohen: AnisotropicGTensorAnalysis["superoxideKanzigCohen"];
  if (species === "O2.-") {
    const lambdaOCm1 = tensor.oxygenSpinOrbitCm1 ?? 135;
    const deltaGzz = Math.max(gMax - FREE_ELECTRON_G, 1e-5);
    const crystalFieldSplittingCm1 = (2 * lambdaOCm1) / deltaGzz;
    const crystalFieldSplittingEv = crystalFieldSplittingCm1 * EV_PER_CM1;
    let inferredSurfaceCationSite: NonNullable<
      AnisotropicGTensorAnalysis["superoxideKanzigCohen"]
    >["inferredSurfaceCationSite"];
    if (gMax <= 2.038) {
      inferredSurfaceCationSite = "M4+ (e.g. Ti4+, Ce4+, Sn4+)";
    } else if (gMax <= 2.045) {
      inferredSurfaceCationSite = "M3+ (e.g. Al3+, La3+, Y3+)";
    } else {
      inferredSurfaceCationSite = "M2+ (e.g. Zn2+, Mg2+, Ca2+)";
    }
    superoxideKanzigCohen = {
      crystalFieldSplittingCm1,
      crystalFieldSplittingEv,
      inferredSurfaceCationSite,
    };
  }

  return {
    principalValuesSorted: sorted,
    gIso,
    gRms,
    anisotropySpan,
    symmetry,
    rhombicity,
    species,
    confidence,
    ...(cu2JahnTeller !== undefined ? { cu2JahnTeller } : {}),
    ...(superoxideKanzigCohen !== undefined ? { superoxideKanzigCohen } : {}),
  };
}

function gcdInteger(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

/**
 * Generates first-order quantum-mechanical hyperfine stick multiplet for a nitroxide
 * spin adduct (¹⁴N I = 1, optional β-protons I = 1/2, optional γ-proton I = 1/2),
 * coalescing near-degenerate lines within `mergeResolutionGauss`.
 */
export function computeSpinTrapStickPattern(params: {
  readonly aNGauss: number;
  readonly aHGauss: number;
  readonly aHGammaGauss?: number;
  readonly betaProtonCount?: 0 | 1 | 2;
  readonly mergeResolutionGauss?: number;
}): SpinTrapStickPattern {
  const {
    aNGauss,
    aHGauss,
    aHGammaGauss = 0,
    betaProtonCount = aHGauss > 1e-6 ? 1 : 0,
    mergeResolutionGauss = 0.35,
  } = params;

  if (!Number.isFinite(aNGauss) || aNGauss < 0) {
    throw new RangeError(`aNGauss must be finite and >= 0; received ${String(aNGauss)}.`);
  }
  if (!Number.isFinite(aHGauss) || aHGauss < 0) {
    throw new RangeError(`aHGauss must be finite and >= 0; received ${String(aHGauss)}.`);
  }
  if (!Number.isFinite(aHGammaGauss) || aHGammaGauss < 0) {
    throw new RangeError(`aHGammaGauss must be finite and >= 0; received ${String(aHGammaGauss)}.`);
  }

  interface RawStick {
    offsetG: number;
    weight: number;
  }

  // Start at center B₀
  let sticks: RawStick[] = [{ offsetG: 0, weight: 1 }];

  // Couple ¹⁴N (I = 1 -> m_I in {-1, 0, +1})
  if (aNGauss > 1e-9) {
    const next: RawStick[] = [];
    for (const s of sticks) {
      next.push({ offsetG: s.offsetG - aNGauss, weight: s.weight });
      next.push({ offsetG: s.offsetG, weight: s.weight });
      next.push({ offsetG: s.offsetG + aNGauss, weight: s.weight });
    }
    sticks = next;
  }

  // Couple equivalent β-protons (each I = 1/2 -> m_I in {-1/2, +1/2})
  if (aHGauss > 1e-9 && betaProtonCount > 0) {
    for (let p = 0; p < betaProtonCount; p += 1) {
      const next: RawStick[] = [];
      for (const s of sticks) {
        next.push({ offsetG: s.offsetG - 0.5 * aHGauss, weight: s.weight });
        next.push({ offsetG: s.offsetG + 0.5 * aHGauss, weight: s.weight });
      }
      sticks = next;
    }
  }

  // Couple secondary γ-proton (I = 1/2 -> m_I in {-1/2, +1/2})
  if (aHGammaGauss > 1e-9) {
    const next: RawStick[] = [];
    for (const s of sticks) {
      next.push({ offsetG: s.offsetG - 0.5 * aHGammaGauss, weight: s.weight });
      next.push({ offsetG: s.offsetG + 0.5 * aHGammaGauss, weight: s.weight });
    }
    sticks = next;
  }

  sticks.sort((a, b) => a.offsetG - b.offsetG);

  // Coalesce degenerate / unresolved transitions within mergeResolutionGauss
  const merged: RawStick[] = [];
  const tol = Math.max(mergeResolutionGauss, 1e-6);
  for (const s of sticks) {
    const last = merged[merged.length - 1];
    if (last !== undefined && Math.abs(s.offsetG - last.offsetG) <= tol) {
      const totalW = last.weight + s.weight;
      last.offsetG = (last.offsetG * last.weight + s.offsetG * s.weight) / totalW;
      last.weight = totalW;
    } else {
      merged.push({ offsetG: s.offsetG, weight: s.weight });
    }
  }

  // Normalize integer weights by GCD
  let divisor = Math.round(merged[0]?.weight ?? 1);
  for (let i = 1; i < merged.length; i += 1) {
    divisor = gcdInteger(divisor, Math.round(merged[i]!.weight));
  }

  const lines: HyperfineStickLine[] = merged.map((m) => {
    const normW = Math.round(m.weight) / divisor;
    return {
      offsetGauss: Math.abs(m.offsetG) < 1e-12 ? 0 : m.offsetG,
      offsetMt: Math.abs(m.offsetG) < 1e-12 ? 0 : m.offsetG / GAUSS_PER_MT,
      relativeIntensity: normW,
    };
  });

  const intensityRatioPattern = lines.map((l) => String(l.relativeIntensity)).join(":");
  const firstOffset = lines[0]?.offsetGauss ?? 0;
  const lastOffset = lines[lines.length - 1]?.offsetGauss ?? 0;
  const totalSpanGauss = Math.max(0, lastOffset - firstOffset);

  return {
    lineCount: lines.length,
    intensityRatioPattern,
    totalSpanGauss,
    totalSpanMt: totalSpanGauss / GAUSS_PER_MT,
    lines,
  };
}

/**
 * Converts hyperfine coupling constant from mT to MHz at a given Landé g-factor:
 *   A_MHz = (g * mu_B * (a_mT * 1e-3)) / (h * 1e6)
 */
export function convertHyperfineMtToMhz(aMt: number, g: number = FREE_ELECTRON_G): number {
  return (g * BOHR_MAGNETON_J_PER_T * (aMt * 1e-3)) / (PLANCK_H_J_S * 1e6);
}

/**
 * Matches measured radical spin-trap hyperfine splitting constants `(a_N, a_H)` in Gauss or mT
 * against canonical spin adducts (`DMPO-OH`, `DMPO-OOH/O2.-`, `DMPO-CH3`, `TEMP-1O2`, `DMPO-CO2.-`, `DMPOX`).
 */
export function matchSpinTrapHyperfine(input: SpinTrapMatchInput): SpinTrapMatchResult {
  const {
    aN,
    aH,
    aHGamma = 0,
    unit = "auto",
    gValue = 2.0056,
    mergeResolutionGauss = 0.35,
    toleranceGauss = 2.2,
  } = input;

  if (!Number.isFinite(aN) || aN <= 0) {
    throw new RangeError(`Hyperfine coupling aN must be a finite positive number; received ${String(aN)}.`);
  }
  if (!Number.isFinite(aH) || aH < 0) {
    throw new RangeError(`Hyperfine coupling aH must be finite and >= 0; received ${String(aH)}.`);
  }
  if (!Number.isFinite(aHGamma) || aHGamma < 0) {
    throw new RangeError(
      `Secondary hyperfine coupling aHGamma must be finite and >= 0; received ${String(aHGamma)}.`,
    );
  }
  if (!Number.isFinite(gValue) || gValue <= 0) {
    throw new RangeError(`gValue must be > 0; received ${String(gValue)}.`);
  }

  // Nitroxide ¹⁴N couplings are 5–35 G in Gauss vs 0.5–3.5 mT in millitesla (disjoint by >10x)
  let resolvedUnit: "G" | "mT";
  if (unit === "G" || unit === "mT") {
    resolvedUnit = unit;
  } else {
    resolvedUnit = aN < 4.5 && aH < 4.5 ? "mT" : "G";
  }

  const scaleToGauss = resolvedUnit === "mT" ? GAUSS_PER_MT : 1;
  const aNGauss = aN * scaleToGauss;
  const aHGauss = aH * scaleToGauss;
  const aHGammaGauss = aHGamma * scaleToGauss;

  const aNMt = aNGauss / GAUSS_PER_MT;
  const aHMt = aHGauss / GAUSS_PER_MT;
  const aHGammaMt = aHGammaGauss / GAUSS_PER_MT;

  const aNMhz = convertHyperfineMtToMhz(aNMt, gValue);
  const aHMhz = convertHyperfineMtToMhz(aHMt, gValue);
  const aHToANRatio = aHGauss / aNGauss;

  const hasExplicitGamma = aHGammaGauss > 1e-6;
  const sigmaGauss = 1.4;

  const rankedCandidates: SpinTrapCandidateScore[] = SPIN_TRAP_REFERENCE_LIBRARY.map((entry) => {
    const dN = aNGauss - entry.aNGauss;
    const dH = aHGauss - entry.aHGauss;
    // Include γ-H discrepancy only when caller explicitly measured/supplied a_H^γ
    const dGamma = hasExplicitGamma ? aHGammaGauss - entry.aHGammaGauss : 0;
    const distSq = dN * dN + dH * dH + dGamma * dGamma;
    const distanceGauss = Math.sqrt(distSq);
    const similarityScore = Math.exp(-distSq / (2 * sigmaGauss * sigmaGauss));

    return {
      adductId: entry.adductId,
      variantId: entry.variantId,
      spinTrapReagent: entry.spinTrapReagent,
      trappedSpecies: entry.trappedSpecies,
      solventMatrix: entry.solventMatrix,
      referenceANGauss: entry.aNGauss,
      referenceAHGauss: entry.aHGauss,
      referenceAHGammaGauss: entry.aHGammaGauss,
      distanceGauss,
      distanceMt: distanceGauss / GAUSS_PER_MT,
      similarityScore,
      expectedMultiplet: entry.expectedMultiplet,
      diagnosticNote: entry.diagnosticNote,
    };
  }).sort((a, b) => a.distanceGauss - b.distanceGauss);

  const bestCandidate = rankedCandidates[0]!;
  const isConfidentMatch = bestCandidate.distanceGauss <= toleranceGauss;
  const matchedAdduct = isConfidentMatch ? bestCandidate.adductId : null;

  // Determine β-proton count from matched reference if DMPOX (2 eq. protons), otherwise 0 or 1
  const matchedLibEntry = SPIN_TRAP_REFERENCE_LIBRARY.find(
    (e) => e.variantId === bestCandidate.variantId,
  );
  const betaProtonCount: 0 | 1 | 2 =
    aHGauss <= 1e-6
      ? 0
      : isConfidentMatch && matchedLibEntry !== undefined
        ? matchedLibEntry.betaProtonCount
        : 1;

  const stickPattern = computeSpinTrapStickPattern({
    aNGauss,
    aHGauss,
    aHGammaGauss,
    betaProtonCount,
    mergeResolutionGauss,
  });

  return {
    matchedAdduct,
    isConfidentMatch,
    bestCandidate,
    resolvedUnit,
    aNGauss,
    aNMt,
    aNMhz,
    aHGauss,
    aHMt,
    aHMhz,
    aHGammaGauss,
    aHGammaMt,
    aHToANRatio,
    stickPattern,
    rankedCandidates,
  };
}

/**
 * Simulates a first-derivative CW-EPR spectrum dχ''/dB across magnetic field B (mT)
 * for an isotropic g-factor and optional nitroxide/proton hyperfine couplings.
 *
 * Line shapes are parameterized directly by peak-to-peak derivative linewidth ΔB_pp:
 *   - Lorentzian: Y'_L(u) = -(16 / 9) * u / (1 + u² / 3)², where u = (B - B_k) / (ΔB_pp / 2)
 *   - Gaussian:   Y'_G(u) = -u * exp((1 - u²) / 2),         where u = (B - B_k) / (ΔB_pp / 2)
 * Normalized so an isolated weight-1 transition attains +1 at B_k - ΔB_pp/2 and -1 at B_k + ΔB_pp/2.
 */
export function simulateFirstDerivativeEprSpectrum(
  options: CwEprSimulationOptions,
): CwEprSimulationResult {
  const {
    g,
    frequencyGHz = 9.8,
    linewidthMt = 0.12,
    lineShape = "lorentzian",
    aNMt = 0,
    aHMt = 0,
    aHGammaMt = 0,
    numPoints = 501,
  } = options;

  if (!Number.isFinite(linewidthMt) || linewidthMt <= 0) {
    throw new RangeError(`linewidthMt must be > 0; received ${String(linewidthMt)}.`);
  }
  const n = Math.max(3, Math.round(numPoints));
  const centerFieldMt = computeResonantFieldMt(frequencyGHz, g);

  const stickPattern = computeSpinTrapStickPattern({
    aNGauss: aNMt * GAUSS_PER_MT,
    aHGauss: aHMt * GAUSS_PER_MT,
    aHGammaGauss: aHGammaMt * GAUSS_PER_MT,
    mergeResolutionGauss: 1e-4,
  });

  const padMt = Math.max(6 * linewidthMt, 0.8);
  const startFieldMt =
    options.startFieldMt ?? centerFieldMt - 0.5 * stickPattern.totalSpanMt - padMt;
  const endFieldMt =
    options.endFieldMt ?? centerFieldMt + 0.5 * stickPattern.totalSpanMt + padMt;

  if (!Number.isFinite(startFieldMt) || !Number.isFinite(endFieldMt) || endFieldMt <= startFieldMt) {
    throw new RangeError("endFieldMt must be finite and strictly greater than startFieldMt.");
  }

  const halfPp = 0.5 * linewidthMt;
  const step = (endFieldMt - startFieldMt) / (n - 1);
  const fieldMt = new Array<number>(n);
  const dYdB = new Array<number>(n);

  for (let i = 0; i < n; i += 1) {
    const b = startFieldMt + i * step;
    fieldMt[i] = b;
    let sum = 0;
    for (const line of stickPattern.lines) {
      const bLine = centerFieldMt + line.offsetMt;
      const u = (b - bLine) / halfPp;
      if (lineShape === "lorentzian") {
        const denom = 1 + (u * u) / 3;
        sum += line.relativeIntensity * ((-16 / 9) * (u / (denom * denom)));
      } else {
        sum += line.relativeIntensity * (-u * Math.exp(0.5 * (1 - u * u)));
      }
    }
    dYdB[i] = sum;
  }

  return {
    centerFieldMt,
    fieldMt,
    dYdB,
    stickPattern,
  };
}

/**
 * Extracts sub-grid zero-crossing resonant field B₀, peak-to-peak linewidth ΔB_pp,
 * Dyson asymmetry A/B, double-integral spin area, and Zeeman g-factor classification
 * from a single-line first-derivative CW-EPR spectrum.
 */
export function analyzeSingleLineCwEprSpectrum(
  fieldMt: readonly number[],
  dYdB: readonly number[],
  frequencyGHz: number,
): SingleLineCwEprAnalysis {
  const n = fieldMt.length;
  if (n < 3 || dYdB.length !== n) {
    throw new RangeError("fieldMt and dYdB must have identical length >= 3.");
  }

  // Sort pairs by ascending magnetic field
  const pairs = fieldMt
    .map((b, idx) => ({ b, y: dYdB[idx]! }))
    .sort((p, q) => p.b - q.b);

  let maxIdx = 0;
  let minIdx = 0;
  for (let i = 1; i < n; i += 1) {
    if (pairs[i]!.y > pairs[maxIdx]!.y) maxIdx = i;
    if (pairs[i]!.y < pairs[minIdx]!.y) minIdx = i;
  }

  const positivePeakFieldMt = pairs[maxIdx]!.b;
  const negativeTroughFieldMt = pairs[minIdx]!.b;
  const maxVal = pairs[maxIdx]!.y;
  const minVal = pairs[minIdx]!.y;

  const lowIdx = Math.min(maxIdx, minIdx);
  const highIdx = Math.max(maxIdx, minIdx);

  // Locate zero crossing between the two extrema via linear interpolation
  let zeroCrossingFieldMt = 0.5 * (positivePeakFieldMt + negativeTroughFieldMt);
  for (let i = lowIdx; i < highIdx; i += 1) {
    const y0 = pairs[i]!.y;
    const y1 = pairs[i + 1]!.y;
    if ((y0 >= 0 && y1 <= 0) || (y0 <= 0 && y1 >= 0)) {
      const dy = y1 - y0;
      const frac = Math.abs(dy) > 1e-18 ? -y0 / dy : 0.5;
      zeroCrossingFieldMt = pairs[i]!.b + frac * (pairs[i + 1]!.b - pairs[i]!.b);
      break;
    }
  }

  const peakToPeakLinewidthMt = Math.abs(negativeTroughFieldMt - positivePeakFieldMt);
  const peakToPeakLinewidthGauss = peakToPeakLinewidthMt * GAUSS_PER_MT;
  const peakToPeakAmplitude = maxVal - minVal;
  const dysonAsymmetryRatio =
    Math.abs(minVal) > 1e-18 ? Math.abs(maxVal) / Math.abs(minVal) : 1;

  // First integral -> absorption spectrum A(B) with linear baseline drift removal so A(B_end) = 0
  const absorption = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    const db = pairs[i]!.b - pairs[i - 1]!.b;
    absorption[i] = absorption[i - 1]! + 0.5 * (pairs[i - 1]!.y + pairs[i]!.y) * db;
  }
  const bStart = pairs[0]!.b;
  const totalSpan = Math.max(pairs[n - 1]!.b - bStart, 1e-12);
  const endDrift = absorption[n - 1]!;
  for (let i = 0; i < n; i += 1) {
    const frac = (pairs[i]!.b - bStart) / totalSpan;
    absorption[i] = absorption[i]! - frac * endDrift;
  }

  // Second integral -> total spin absorption area
  let doubleIntegralArea = 0;
  for (let i = 1; i < n; i += 1) {
    const db = pairs[i]!.b - pairs[i - 1]!.b;
    doubleIntegralArea += 0.5 * (absorption[i - 1]! + absorption[i]!) * db;
  }
  doubleIntegralArea = Math.abs(doubleIntegralArea);

  const gFactorResult = computeEprGFactor({
    frequencyGHz,
    field: zeroCrossingFieldMt,
    fieldUnit: "mT",
  });

  return {
    zeroCrossingFieldMt,
    zeroCrossingFieldGauss: zeroCrossingFieldMt * GAUSS_PER_MT,
    positivePeakFieldMt,
    negativeTroughFieldMt,
    peakToPeakLinewidthMt,
    peakToPeakLinewidthGauss,
    peakToPeakAmplitude,
    dysonAsymmetryRatio,
    doubleIntegralArea,
    gFactorResult,
  };
}
