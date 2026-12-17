/**
 * Semiconductor Mott-Schottky Space-Charge Capacitance, Flat-Band Potential (E_fb),
 * Donor/Acceptor Carrier Density (N_D / N_A) & Band-Alignment SVG Engine
 *
 * Implements deterministic 2019-SI electrochemical & semiconductor physics:
 *  1. Mott-Schottky linear regression of areal 1/C_sc^2 (cm^4 F^-2) vs E (V):
 *       n-type: 1/C_A^2 = +[2 / (ε_r ε_0 e N_D)] * (E - E_fb - k_B T / e)
 *       p-type: 1/C_A^2 = -[2 / (ε_r ε_0 e N_A)] * (E - E_fb + k_B T / e)
 *     including optional Helmholtz double-layer series-capacitance decoupling
 *     (1/C_sc = 1/C_meas - 1/C_H), single-frequency EIS (-Z'') conversion,
 *     automated depletion-window isolation, Debye screening length L_D, and
 *     space-charge depletion width W.
 *  2. Automatic conductivity classification:
 *       - n-type (positive Mott-Schottky slope -> E_fb = E_0 - k_B T / e, N_D)
 *       - p-type (negative Mott-Schottky slope -> E_fb = E_0 + k_B T / e, N_A)
 *       - p-n heterojunction (V-shaped or inverted-V dual opposite-slope branches ->
 *         extracting both (E_fb,n, N_D) and (E_fb,p, N_A), built-in potential V_bi,
 *         and abrupt anisotype Anderson junction depletion widths x_n, x_p, W_pn).
 *  3. Optical band-gap (E_g or λ_onset) coupling to position E_CB and E_VB across
 *     V vs NHE, V vs RHE, and eV vs Vacuum scales (via Boltzmann effective density
 *     of states N_C/N_V, fixed empirical offset, or flat-band approximation),
 *     auditing thermodynamic driving forces against aqueous NHE/RHE redox couples.
 *  4. Publication-grade standalone `<svg>` renderers for Mott-Schottky plots,
 *     semiconductor band-edge alignment diagrams, and dual-panel figures.
 */

/** 2019 SI exact elementary charge e (C). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** 2019 SI exact Boltzmann constant k_B (J K^-1). */
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;

/** 2019 SI exact Planck constant h (J s). */
export const PLANCK_CONSTANT_J_S = 6.62607015e-34;

/** Exact speed of light in vacuum c (m s^-1). */
export const SPEED_OF_LIGHT_M_PER_S = 2.99792458e8;

/** CODATA electron rest mass m_0 (kg). */
export const ELECTRON_MASS_KG = 9.1093837015e-31;

/** CODATA vacuum electric permittivity ε_0 in SI units (F m^-1). */
export const VACUUM_PERMITTIVITY_F_PER_M = 8.8541878128e-12;

/** CODATA vacuum electric permittivity ε_0 in electrochemical areal units (F cm^-1). */
export const VACUUM_PERMITTIVITY_F_PER_CM = 8.8541878128e-14;

/** 2019 SI exact molar gas constant R (J mol^-1 K^-1). */
export const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** Standard ambient electrochemical reference temperature T_0 (K). */
export const STANDARD_TEMPERATURE_K = 298.15;

/** Default neutral aqueous electrolyte pH (e.g., 0.5 M Na2SO4). */
export const DEFAULT_ELECTROLYTE_PH = 7.0;

/** IUPAC (Trasatti 1986) absolute vacuum energy offset of NHE/SHE at 298.15 K (eV): E_vac = -4.44 - e*E_NHE. */
export const IUPAC_NHE_VACUUM_OFFSET_EV = 4.44;

/** Exact photon wavelength-energy constant hc/e in eV·nm (~1239.84198433 eV·nm). */
export const HC_EV_NM =
  (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S * 1e9) / ELEMENTARY_CHARGE_C;

// ============================================================================
// Reference Electrodes & Redox Couple Definitions
// ============================================================================

export type ReferenceElectrodeScale =
  | "NHE"
  | "SHE"
  | "RHE"
  | "Ag/AgCl_sat"
  | "Ag/AgCl_3.5M"
  | "Ag/AgCl_3M"
  | "Ag/AgCl_1M"
  | "SCE"
  | "Hg/HgO_1M"
  | "Hg/HgO_0.1M"
  | "Hg/Hg2SO4_sat";

/** Standard reference electrode potentials E_ref (V vs NHE/SHE) at 298.15 K. */
export const REFERENCE_ELECTRODE_OFFSETS_V_VS_NHE_298K: Readonly<
  Record<Exclude<ReferenceElectrodeScale, "RHE">, number>
> = Object.freeze({
  NHE: 0.0,
  SHE: 0.0,
  "Ag/AgCl_sat": 0.197,
  "Ag/AgCl_3.5M": 0.205,
  "Ag/AgCl_3M": 0.21,
  "Ag/AgCl_1M": 0.235,
  SCE: 0.241,
  "Hg/HgO_1M": 0.098,
  "Hg/HgO_0.1M": 0.165,
  "Hg/Hg2SO4_sat": 0.64,
});

export type RedoxReactionRole = "reduction" | "oxidation";

export interface RedoxCoupleInput {
  readonly id: string;
  readonly label: string;
  /** Standard equilibrium potential E° at pH 0, 298.15 K (V vs NHE). */
  readonly standardPotentialVvsNheAtPh0: number;
  /** Stoichiometric protons transferred m in `Ox + m H+ + n e- <-> Red` (defaults to electronsTransferred for PCET). */
  readonly protonsTransferred?: number;
  /** Stoichiometric electrons transferred n > 0 in `Ox + m H+ + n e- <-> Red` (defaults to 1). */
  readonly electronsTransferred?: number;
  /** Whether photogenerated CB electrons ("reduction") or VB holes ("oxidation") drive the target reaction. */
  readonly role: RedoxReactionRole;
  readonly color?: string;
}

export type RedoxPresetName = "water_splitting" | "co2rr" | "ros_photocatalysis";

export const BUILTIN_REDOX_COUPLE_PRESETS: Readonly<
  Record<RedoxPresetName, ReadonlyArray<RedoxCoupleInput>>
> = Object.freeze({
  water_splitting: [
    {
      id: "HER",
      label: "H+/H2",
      standardPotentialVvsNheAtPh0: 0.0,
      protonsTransferred: 2,
      electronsTransferred: 2,
      role: "reduction",
      color: "#0284c7",
    },
    {
      id: "OER",
      label: "O2/H2O",
      standardPotentialVvsNheAtPh0: 1.229,
      protonsTransferred: 4,
      electronsTransferred: 4,
      role: "oxidation",
      color: "#dc2626",
    },
  ],
  co2rr: [
    {
      id: "CO2_CO",
      label: "CO2/CO",
      standardPotentialVvsNheAtPh0: -0.106,
      protonsTransferred: 2,
      electronsTransferred: 2,
      role: "reduction",
      color: "#7c3aed",
    },
    {
      id: "HER",
      label: "H+/H2",
      standardPotentialVvsNheAtPh0: 0.0,
      protonsTransferred: 2,
      electronsTransferred: 2,
      role: "reduction",
      color: "#0284c7",
    },
    {
      id: "CO2_CH4",
      label: "CO2/CH4",
      standardPotentialVvsNheAtPh0: 0.169,
      protonsTransferred: 8,
      electronsTransferred: 8,
      role: "reduction",
      color: "#0d9488",
    },
    {
      id: "OER",
      label: "O2/H2O",
      standardPotentialVvsNheAtPh0: 1.229,
      protonsTransferred: 4,
      electronsTransferred: 4,
      role: "oxidation",
      color: "#dc2626",
    },
  ],
  ros_photocatalysis: [
    {
      id: "O2_SUPEROXIDE",
      label: "O2/·O2-",
      standardPotentialVvsNheAtPh0: -0.33,
      protonsTransferred: 0,
      electronsTransferred: 1,
      role: "reduction",
      color: "#6366f1",
    },
    {
      id: "HER",
      label: "H+/H2",
      standardPotentialVvsNheAtPh0: 0.0,
      protonsTransferred: 2,
      electronsTransferred: 2,
      role: "reduction",
      color: "#0284c7",
    },
    {
      id: "OER",
      label: "O2/H2O",
      standardPotentialVvsNheAtPh0: 1.229,
      protonsTransferred: 4,
      electronsTransferred: 4,
      role: "oxidation",
      color: "#dc2626",
    },
    {
      id: "OH_RADICAL",
      label: "·OH/H2O",
      standardPotentialVvsNheAtPh0: 2.73,
      protonsTransferred: 1,
      electronsTransferred: 1,
      role: "oxidation",
      color: "#be123c",
    },
  ],
});

// ============================================================================
// Core Interfaces
// ============================================================================

export type CarrierConductivityType = "n-type" | "p-type";

export type DetectedJunctionConductivity =
  | "n-type"
  | "p-type"
  | "p-n_heterojunction";

export type BandOffsetMode = "boltzmann_dos" | "fixed" | "zero";

export type HeterojunctionAlignmentType =
  | "type_I_straddling"
  | "type_II_staggered"
  | "type_III_broken_gap";

export interface MottSchottkyPointInput {
  /** Applied electrode potential E in Volts vs the specified reference electrode. */
  readonly potentialV: number;
  /** Interfacial areal capacitance C/A in µF cm^-2 (microfarads per cm^2). */
  readonly capacitanceUfPerCm2?: number;
  /** Interfacial areal capacitance C/A in F cm^-2. */
  readonly capacitanceFPerCm2?: number;
  /** Total capacitance C in Farads (divided by areaCm2). */
  readonly capacitanceFarad?: number;
  /** Direct areal inverse squared capacitance 1/(C/A)^2 in cm^4 F^-2. */
  readonly invCapacitanceSqCm4PerF2?: number;
  /** Negated imaginary impedance -Z'' > 0 in Ohms for single-frequency EIS C = 1 / (2*pi*f*(-Z'')). */
  readonly zImagNegOhm?: number;
  /** Optional per-point AC frequency f in Hz when zImagNegOhm is supplied. */
  readonly frequencyHz?: number;
}

export interface EvaluatedMottSchottkyPoint {
  readonly potentialV: number;
  readonly potentialVvsNHE: number;
  readonly potentialVvsRHE: number;
  /** Measured areal capacitance C_meas/A in F cm^-2. */
  readonly measuredCapacitanceFPerCm2: number;
  /** Space-charge areal capacitance C_sc/A in F cm^-2 (equals measured unless Helmholtz correction applied). */
  readonly spaceChargeCapacitanceFPerCm2: number;
  /** Space-charge areal capacitance C_sc/A in µF cm^-2. */
  readonly spaceChargeCapacitanceUfPerCm2: number;
  /** Inverse squared space-charge areal capacitance 1/C_sc,A^2 in cm^4 F^-2. */
  readonly invCapacitanceSqCm4PerF2: number;
  /** Fitted 1/C_sc,A^2 value (cm^4 F^-2) if assigned to a linear depletion branch, else null. */
  readonly fittedInvCapacitanceSqCm4PerF2: number | null;
  /** Branch membership for this measurement. */
  readonly assignedBranch: "n-type" | "p-type" | "excluded";
}

export interface MottSchottkyBranchResult {
  readonly carrierType: CarrierConductivityType;
  /** Relative dielectric permittivity ε_r used for this branch. */
  readonly dielectricConstant: number;
  /** Linear slope d(1/C_A^2)/dE in cm^4 F^-2 V^-1 (>0 for n-type, <0 for p-type). */
  readonly slopeCm4PerF2V: number;
  /** Linear intercept at E = 0 (on input potential scale) in cm^4 F^-2. */
  readonly interceptCm4PerF2: number;
  /** Coefficient of determination R^2 in [0, 1] across the linear depletion window. */
  readonly rSquared: number;
  /** Extrapolated x-axis intercept E_0 = -intercept / slope (V vs input reference electrode). */
  readonly xInterceptPotentialV: number;
  /** Thermal voltage k_B T / e in Volts (~0.025693 V at 298.15 K). */
  readonly thermalVoltageV: number;
  /** Signed thermal shift applied to E_0 (-k_B T / e for n-type, +k_B T / e for p-type, or 0 if disabled). */
  readonly appliedThermalShiftV: number;
  /** Flat-band potential E_fb (V vs input reference electrode). */
  readonly flatBandPotentialV: number;
  /** Flat-band potential E_fb converted to V vs NHE. */
  readonly flatBandPotentialVvsNHE: number;
  /** Flat-band potential E_fb converted to V vs RHE at electrolyte pH & T. */
  readonly flatBandPotentialVvsRHE: number;
  /** Majority carrier doping density (N_D for n-type, N_A for p-type) in cm^-3. */
  readonly carrierDensityCm3: number;
  /** Donor density N_D in cm^-3 (populated for n-type, null for p-type). */
  readonly donorDensityCm3: number | null;
  /** Acceptor density N_A in cm^-3 (populated for p-type, null for n-type). */
  readonly acceptorDensityCm3: number | null;
  /** Semiconductor Debye screening length L_D = sqrt(ε_r ε_0 k_B T / (e^2 N)) in nm. */
  readonly debyeLengthNm: number;
  /** Maximum space-charge depletion width W across the fitted depletion window in nm. */
  readonly maxDepletionWidthNm: number;
  /** Depletion window bounds [E_start, E_end] in V vs input reference electrode. */
  readonly linearWindowPotentialV: readonly [number, number];
  /** Number of points included in the linear depletion regression. */
  readonly linearWindowPointCount: number;
}

export interface SemiconductorBandEdgePosition {
  readonly label: string;
  readonly carrierType: CarrierConductivityType;
  readonly bandGapEv: number;
  readonly bandOffsetMode: BandOffsetMode;
  /** Separation |E_majority_edge - E_fb| in Volts (eV/e). */
  readonly majorityCarrierBandOffsetV: number;
  /** Effective density of states N_C or N_V in cm^-3 when Boltzmann DOS mode is active, else null. */
  readonly effectiveDensityOfStatesCm3: number | null;
  /** True when carrierDensityCm3 >= effectiveDensityOfStatesCm3 in Boltzmann DOS mode. */
  readonly isDegenerateDoping: boolean;
  readonly flatBandPotentialVvsNHE: number;
  readonly flatBandPotentialVvsRHE: number;
  readonly fermiLevelEvVsVacuum: number;
  readonly conductionBandVvsNHE: number;
  readonly conductionBandVvsRHE: number;
  readonly conductionBandEvVsVacuum: number;
  readonly valenceBandVvsNHE: number;
  readonly valenceBandVvsRHE: number;
  readonly valenceBandEvVsVacuum: number;
}

export interface EvaluatedRedoxCouple {
  readonly id: string;
  readonly label: string;
  readonly role: RedoxReactionRole;
  readonly standardPotentialVvsNheAtPh0: number;
  readonly protonsTransferred: number;
  readonly electronsTransferred: number;
  readonly potentialVvsNHE: number;
  readonly potentialVvsRHE: number;
  readonly energyEvVsVacuum: number;
  /**
   * Thermodynamic driving force ΔE_drive (eV):
   *  - reduction: E_couple - E_CB (positive => CB electrons can reduce species)
   *  - oxidation: E_VB - E_couple (positive => VB holes can oxidize species)
   */
  readonly drivingForceEv: number;
  readonly thermodynamicallyFeasible: boolean;
  readonly color: string;
}

export interface PnHeterojunctionMetrics {
  /** Built-in potential V_bi = |E_fb,p - E_fb,n| in Volts. */
  readonly builtInPotentialV: number;
  /** Equilibrium n-side depletion penetration x_n in nm (abrupt Anderson heterojunction). */
  readonly nSideDepletionWidthNm: number;
  /** Equilibrium p-side depletion penetration x_p in nm (abrupt Anderson heterojunction). */
  readonly pSideDepletionWidthNm: number;
  /** Total equilibrium p-n junction depletion width W_pn = x_n + x_p in nm. */
  readonly totalJunctionDepletionWidthNm: number;
  /** Mott-Schottky dual-slope geometry ("V_shape_p_left_n_right" or "inverted_V_n_left_p_right"). */
  readonly profileTopology:
    | "V_shape_p_left_n_right"
    | "inverted_V_n_left_p_right";
  /** Band-edge heterojunction alignment regime when band gaps are provided. */
  readonly alignmentType: HeterojunctionAlignmentType | null;
  /** Signed conduction-band offset ΔE_CB = E_CB,n - E_CB,p (eV; >0 means p-side CB is more negative/reducing). */
  readonly conductionBandOffsetEv: number | null;
  /** Signed valence-band offset ΔE_VB = E_VB,n - E_VB,p (eV; >0 means n-side VB is more positive/oxidizing). */
  readonly valenceBandOffsetEv: number | null;
}

export interface MottSchottkySvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly materialName?: string;
  readonly nTypeLabel?: string;
  readonly pTypeLabel?: string;
  readonly backgroundColor?: string;
}

export interface AnalyzeMottSchottkyInput {
  readonly points: ReadonlyArray<MottSchottkyPointInput>;
  /** Relative permittivity (dielectric constant ε_r > 0) of the semiconductor. */
  readonly dielectricConstant: number;
  /** Optional distinct ε_r,n for the n-type phase in a p-n heterojunction (defaults to dielectricConstant). */
  readonly nTypeDielectricConstant?: number;
  /** Optional distinct ε_r,p for the p-type phase in a p-n heterojunction (defaults to dielectricConstant). */
  readonly pTypeDielectricConstant?: number;
  /** Geometric or electroactive electrode area A in cm^2 (defaults to 1.0 cm^2). */
  readonly areaCm2?: number;
  /** Shared AC impedance frequency f in Hz when points provide zImagNegOhm. */
  readonly frequencyHz?: number;
  /** Absolute temperature T in Kelvin (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Electrolyte pH for NHE <-> RHE and redox couple Nernst conversions (defaults to 7.0). */
  readonly pH?: number;
  /** Reference electrode scale of input `potentialV` values (defaults to "NHE"). */
  readonly referenceElectrode?: ReferenceElectrodeScale;
  /** Optional custom reference electrode potential E_ref in V vs NHE (overrides referenceElectrode). */
  readonly customReferenceOffsetVvsNHE?: number;
  /** Whether to include the ±k_B T / e majority-carrier thermal tail correction in E_fb (defaults to true). */
  readonly applyThermalCorrection?: boolean;
  /** Optional Helmholtz double-layer capacitance C_H in µF cm^-2 for series decoupling 1/C_sc = 1/C_meas - 1/C_H. */
  readonly helmholtzCapacitanceUfPerCm2?: number;
  /** Junction detection mode ("auto" [default], "single", or "pn_heterojunction"). */
  readonly junctionMode?: "auto" | "single" | "pn_heterojunction";
  /** Automatically isolate the linear depletion window when accumulation/saturation tails exist (defaults to true). */
  readonly autoSelectDepletionWindow?: boolean;
  /** Optional explicit potential bounds [E_min, E_max] (in input reference scale) for single-branch regression. */
  readonly depletionPotentialRangeV?: readonly [number, number];
  /** Minimum contiguous points required for an automatically selected depletion window (defaults to 4). */
  readonly minWindowPoints?: number;
  /** Optical band gap E_g in eV (e.g. from Tauc plot). */
  readonly bandGapEv?: number;
  /** Alternative optical absorption edge λ_onset in nm (converted via E_g = hc / λ_onset when bandGapEv omitted). */
  readonly absorptionOnsetWavelengthNm?: number;
  /** Optional distinct E_g,n (eV) for n-type component of a p-n heterojunction (defaults to bandGapEv). */
  readonly nTypeBandGapEv?: number;
  /** Optional distinct E_g,p (eV) for p-type component of a p-n heterojunction (defaults to bandGapEv). */
  readonly pTypeBandGapEv?: number;
  /** Explicit band-edge offset mode ("boltzmann_dos", "fixed", or "zero"). */
  readonly bandOffsetMode?: BandOffsetMode;
  /** Fixed majority-carrier band offset |E_edge - E_fb| in V (activates "fixed" mode when provided). */
  readonly majorityBandOffsetV?: number;
  /** Effective density of states N_C (n-type) or N_V (p-type) in cm^-3 for Boltzmann offset k_B T/e * ln(N_eff/N). */
  readonly effectiveDensityOfStatesCm3?: number;
  /** Carrier effective mass ratio m* / m_0 for computing N_C or N_V (defaults to 1.0 in boltzmann_dos mode). */
  readonly effectiveMassRatio?: number;
  /** Built-in redox couple preset ("water_splitting" [default], "co2rr", or "ros_photocatalysis"). */
  readonly redoxPreset?: RedoxPresetName;
  /** Custom redox couples (replaces preset when provided). */
  readonly redoxCouples?: ReadonlyArray<RedoxCoupleInput>;
  /** Absolute vacuum energy offset (eV) at 0 V vs NHE (defaults to IUPAC 4.44 eV). */
  readonly vacuumOffsetEvAtZeroNhe?: number;
  readonly materialName?: string;
  readonly nTypeLabel?: string;
  readonly pTypeLabel?: string;
  readonly svgOptions?: MottSchottkySvgOptions;
}

export interface MottSchottkyBandDiagramResult {
  readonly conductivityType: DetectedJunctionConductivity;
  readonly referenceElectrode: ReferenceElectrodeScale;
  readonly pH: number;
  readonly temperatureK: number;
  readonly thermalVoltageV: number;
  readonly nernstPhSlopeV: number;
  readonly areaCm2: number;
  /** Primary branch summary (for single n-type / p-type; equals nTypeBranch for p-n heterojunction). */
  readonly primaryBranch: MottSchottkyBranchResult;
  readonly nTypeBranch: MottSchottkyBranchResult | null;
  readonly pTypeBranch: MottSchottkyBranchResult | null;
  readonly heterojunction: PnHeterojunctionMetrics | null;
  /** Primary semiconductor band edges (populated when bandGapEv or absorptionOnsetWavelengthNm is supplied). */
  readonly bandEdges: SemiconductorBandEdgePosition | null;
  readonly nTypeBandEdges: SemiconductorBandEdgePosition | null;
  readonly pTypeBandEdges: SemiconductorBandEdgePosition | null;
  /** Evaluated aqueous redox couples at (pH, temperatureK) with thermodynamic driving forces. */
  readonly redoxCouples: ReadonlyArray<EvaluatedRedoxCouple>;
  readonly canDriveHer: boolean | null;
  readonly canDriveOer: boolean | null;
  readonly straddlesOverallWaterSplitting: boolean | null;
  readonly herOverpotentialMarginEv: number | null;
  readonly oerOverpotentialMarginEv: number | null;
  readonly evaluatedPoints: ReadonlyArray<EvaluatedMottSchottkyPoint>;
  /** Standalone Mott-Schottky `1/C^2 vs E` regression plot `<svg>`. */
  readonly mottSchottkySvg: string;
  /** Standalone semiconductor band-edge alignment `<svg>` vs NHE/RHE redox couples. */
  readonly bandAlignmentSvg: string;
  /** Publication-grade integrated dual-panel (Mott-Schottky + Band-Edge Alignment) `<svg>`. */
  readonly svg: string;
}

// ============================================================================
// Internal Math & Physics Helpers
// ============================================================================

interface LinearRegressionSummary {
  readonly slope: number;
  readonly intercept: number;
  readonly rSquared: number;
  readonly sse: number;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSvgColor(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (
    /^(#[0-9a-fA-F]{3,8}|rgba?\([^()<>"']+\)|hsla?\([^()<>"']+\)|[a-zA-Z]{3,24})$/.test(
      trimmed,
    )
  ) {
    return trimmed;
  }
  return fallback;
}

function fitOrdinaryLeastSquares(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): LinearRegressionSummary {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new Error("Mott-Schottky linear regression requires at least 2 data points.");
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0) {
    throw new Error(
      "Mott-Schottky linear regression requires at least 2 distinct electrode potentials.",
    );
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let sse = 0;
  for (let i = 0; i < n; i += 1) {
    const res = ys[i] - (intercept + slope * xs[i]);
    sse += res * res;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - sse / syy)) : sse <= 1e-30 ? 1 : 0;

  return { slope, intercept, rSquared, sse };
}

/**
 * Computes thermal voltage V_T = k_B * T / e in Volts (~0.02569258 V at 298.15 K).
 */
export function computeThermalVoltageV(
  temperatureK: number = STANDARD_TEMPERATURE_K,
): number {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError("temperatureK must be a finite positive number in Kelvin.");
  }
  return (BOLTZMANN_CONSTANT_J_PER_K * temperatureK) / ELEMENTARY_CHARGE_C;
}

/**
 * Computes 3D parabolic-band effective density of states N_C or N_V in cm^-3:
 *   N_eff(T) = 2 * (2 * pi * m* * k_B * T / h^2)^(3/2) * 10^-6
 * (~2.4862e19 cm^-3 at T = 298.15 K for m* / m_0 = 1.0).
 */
export function computeEffectiveDensityOfStatesCm3(
  temperatureK: number = STANDARD_TEMPERATURE_K,
  effectiveMassRatio = 1.0,
): number {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError("temperatureK must be a finite positive number in Kelvin.");
  }
  if (!Number.isFinite(effectiveMassRatio) || effectiveMassRatio <= 0) {
    throw new RangeError("effectiveMassRatio (m*/m_0) must be a finite positive number.");
  }
  const effectiveMassKg = effectiveMassRatio * ELECTRON_MASS_KG;
  const basePerM2 =
    (2 * Math.PI * effectiveMassKg * BOLTZMANN_CONSTANT_J_PER_K * temperatureK) /
    (PLANCK_CONSTANT_J_S * PLANCK_CONSTANT_J_S);
  return 2 * Math.pow(basePerM2, 1.5) * 1e-6;
}

/**
 * Converts a potential from a reference electrode scale to both V vs NHE and V vs RHE
 * with exact temperature-dependent Nernstian pH compensation:
 *   E_RHE = E_NHE + (k_B * T / e) * ln(10) * pH
 */
export function convertPotentialToNheAndRhe(
  potentialV: number,
  referenceElectrode: ReferenceElectrodeScale = "NHE",
  pH: number = DEFAULT_ELECTROLYTE_PH,
  temperatureK: number = STANDARD_TEMPERATURE_K,
  customReferenceOffsetVvsNHE?: number,
): {
  readonly potentialVvsNHE: number;
  readonly potentialVvsRHE: number;
  readonly nernstPhSlopeV: number;
} {
  if (!Number.isFinite(potentialV)) {
    throw new RangeError("potentialV must be a finite number.");
  }
  if (!Number.isFinite(pH) || pH < -2 || pH > 16) {
    throw new RangeError("pH must lie within [-2, 16].");
  }
  const thermalV = computeThermalVoltageV(temperatureK);
  const nernstPhSlopeV = thermalV * Math.LN10;

  if (customReferenceOffsetVvsNHE !== undefined) {
    if (!Number.isFinite(customReferenceOffsetVvsNHE)) {
      throw new RangeError("customReferenceOffsetVvsNHE must be a finite number.");
    }
    const potentialVvsNHE = potentialV + customReferenceOffsetVvsNHE;
    return {
      potentialVvsNHE,
      potentialVvsRHE: potentialVvsNHE + nernstPhSlopeV * pH,
      nernstPhSlopeV,
    };
  }

  if (referenceElectrode === "RHE") {
    const potentialVvsRHE = potentialV;
    const potentialVvsNHE = potentialVvsRHE - nernstPhSlopeV * pH;
    return { potentialVvsNHE, potentialVvsRHE, nernstPhSlopeV };
  }

  const offset = REFERENCE_ELECTRODE_OFFSETS_V_VS_NHE_298K[referenceElectrode];
  if (offset === undefined) {
    throw new RangeError(`Unsupported referenceElectrode "${String(referenceElectrode)}".`);
  }
  const potentialVvsNHE = potentialV + offset;
  return {
    potentialVvsNHE,
    potentialVvsRHE: potentialVvsNHE + nernstPhSlopeV * pH,
    nernstPhSlopeV,
  };
}

interface NormalizedMsPoint {
  readonly potentialV: number;
  readonly potentialVvsNHE: number;
  readonly potentialVvsRHE: number;
  readonly measuredCapacitanceFPerCm2: number;
  readonly spaceChargeCapacitanceFPerCm2: number;
  readonly invCapacitanceSqCm4PerF2: number;
}

function normalizeMottSchottkyPoint(
  pt: MottSchottkyPointInput,
  index: number,
  areaCm2: number,
  sharedFrequencyHz: number | undefined,
  helmholtzFPerCm2: number | undefined,
  referenceElectrode: ReferenceElectrodeScale,
  pH: number,
  temperatureK: number,
  customReferenceOffsetVvsNHE: number | undefined,
): NormalizedMsPoint {
  if (!pt || !Number.isFinite(pt.potentialV)) {
    throw new Error(`Invalid non-finite potentialV at Mott-Schottky point index ${index}.`);
  }

  let measuredCapFPerCm2: number;
  if (pt.invCapacitanceSqCm4PerF2 !== undefined) {
    if (
      !Number.isFinite(pt.invCapacitanceSqCm4PerF2) ||
      pt.invCapacitanceSqCm4PerF2 <= 0
    ) {
      throw new Error(
        `invCapacitanceSqCm4PerF2 must be a finite positive number at index ${index}.`,
      );
    }
    measuredCapFPerCm2 = 1 / Math.sqrt(pt.invCapacitanceSqCm4PerF2);
  } else if (pt.capacitanceFPerCm2 !== undefined) {
    if (!Number.isFinite(pt.capacitanceFPerCm2) || pt.capacitanceFPerCm2 <= 0) {
      throw new Error(
        `capacitanceFPerCm2 must be a finite positive number at index ${index}.`,
      );
    }
    measuredCapFPerCm2 = pt.capacitanceFPerCm2;
  } else if (pt.capacitanceUfPerCm2 !== undefined) {
    if (!Number.isFinite(pt.capacitanceUfPerCm2) || pt.capacitanceUfPerCm2 <= 0) {
      throw new Error(
        `capacitanceUfPerCm2 must be a finite positive number at index ${index}.`,
      );
    }
    measuredCapFPerCm2 = pt.capacitanceUfPerCm2 * 1e-6;
  } else if (pt.capacitanceFarad !== undefined) {
    if (!Number.isFinite(pt.capacitanceFarad) || pt.capacitanceFarad <= 0) {
      throw new Error(
        `capacitanceFarad must be a finite positive number at index ${index}.`,
      );
    }
    measuredCapFPerCm2 = pt.capacitanceFarad / areaCm2;
  } else if (pt.zImagNegOhm !== undefined) {
    if (!Number.isFinite(pt.zImagNegOhm) || pt.zImagNegOhm <= 0) {
      throw new Error(
        `zImagNegOhm (-Z'') must be a finite positive resistance in Ohms at index ${index}.`,
      );
    }
    const freq = pt.frequencyHz ?? sharedFrequencyHz;
    if (freq === undefined || !Number.isFinite(freq) || freq <= 0) {
      throw new Error(
        `A positive frequencyHz is required to convert zImagNegOhm to capacitance at index ${index}.`,
      );
    }
    const totalCapFarad = 1 / (2 * Math.PI * freq * pt.zImagNegOhm);
    measuredCapFPerCm2 = totalCapFarad / areaCm2;
  } else {
    throw new Error(
      `Mott-Schottky point at index ${index} must provide capacitanceUfPerCm2, capacitanceFPerCm2, capacitanceFarad, invCapacitanceSqCm4PerF2, or zImagNegOhm.`,
    );
  }

  let spaceChargeCapacitanceFPerCm2 = measuredCapFPerCm2;
  let invCapacitanceSqCm4PerF2: number;

  if (helmholtzFPerCm2 !== undefined) {
    if (measuredCapFPerCm2 >= helmholtzFPerCm2) {
      throw new Error(
        `Measured capacitance (${(measuredCapFPerCm2 * 1e6).toFixed(3)} µF/cm^2) at index ${index} reaches or exceeds Helmholtz capacitance C_H (${(helmholtzFPerCm2 * 1e6).toFixed(3)} µF/cm^2).`,
      );
    }
    const invCsc = 1 / measuredCapFPerCm2 - 1 / helmholtzFPerCm2;
    spaceChargeCapacitanceFPerCm2 = 1 / invCsc;
    invCapacitanceSqCm4PerF2 = invCsc * invCsc;
  } else if (pt.invCapacitanceSqCm4PerF2 !== undefined) {
    invCapacitanceSqCm4PerF2 = pt.invCapacitanceSqCm4PerF2;
  } else {
    invCapacitanceSqCm4PerF2 =
      1 / (spaceChargeCapacitanceFPerCm2 * spaceChargeCapacitanceFPerCm2);
  }

  const converted = convertPotentialToNheAndRhe(
    pt.potentialV,
    referenceElectrode,
    pH,
    temperatureK,
    customReferenceOffsetVvsNHE,
  );

  return {
    potentialV: pt.potentialV,
    potentialVvsNHE: converted.potentialVvsNHE,
    potentialVvsRHE: converted.potentialVvsRHE,
    measuredCapacitanceFPerCm2: measuredCapFPerCm2,
    spaceChargeCapacitanceFPerCm2,
    invCapacitanceSqCm4PerF2,
  };
}

interface SelectedWindowFit {
  readonly startIdx: number;
  readonly endIdx: number;
  readonly regression: LinearRegressionSummary;
}

function hasDistinctValues(xs: ReadonlyArray<number>): boolean {
  if (xs.length < 2) return false;
  const first = xs[0];
  for (let i = 1; i < xs.length; i += 1) {
    if (Math.abs(xs[i] - first) > 1e-15) return true;
  }
  return false;
}

function selectBestDepletionWindow(
  points: ReadonlyArray<NormalizedMsPoint>,
  offsetIdx: number,
  autoSelect: boolean,
  minWindowPoints: number,
  minSpanFraction = 0.45,
): SelectedWindowFit {
  const xs = points.map((p) => p.potentialV);
  const ys = points.map((p) => p.invCapacitanceSqCm4PerF2);
  const fullFit = fitOrdinaryLeastSquares(xs, ys);

  const effectiveMin = Math.max(2, Math.min(minWindowPoints, points.length));
  if (!autoSelect || points.length <= effectiveMin || fullFit.rSquared >= 0.995) {
    return {
      startIdx: offsetIdx,
      endIdx: offsetIdx + points.length - 1,
      regression: fullFit,
    };
  }

  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const totalSpanY = maxY - minY;
  if (totalSpanY <= 0) {
    return {
      startIdx: offsetIdx,
      endIdx: offsetIdx + points.length - 1,
      regression: fullFit,
    };
  }

  const candidates: Array<{
    start: number;
    end: number;
    count: number;
    spanY: number;
    fit: LinearRegressionSummary;
  }> = [];

  let bestR2 = fullFit.rSquared;

  for (let start = 0; start <= points.length - effectiveMin; start += 1) {
    for (let end = start + effectiveMin - 1; end < points.length; end += 1) {
      const subX = xs.slice(start, end + 1);
      if (!hasDistinctValues(subX)) continue;
      const subY = ys.slice(start, end + 1);
      const spanY = Math.max(...subY) - Math.min(...subY);
      if (spanY < minSpanFraction * totalSpanY) continue;
      const fit = fitOrdinaryLeastSquares(subX, subY);
      candidates.push({
        start,
        end,
        count: end - start + 1,
        spanY,
        fit,
      });
      if (fit.rSquared > bestR2) {
        bestR2 = fit.rSquared;
      }
    }
  }

  // Only trim tails when a sub-window genuinely eliminates a nonlinear accumulation/saturation bend.
  if (candidates.length === 0 || bestR2 - fullFit.rSquared < 0.015) {
    return {
      startIdx: offsetIdx,
      endIdx: offsetIdx + points.length - 1,
      regression: fullFit,
    };
  }

  const nearOptimal = candidates.filter((c) => c.fit.rSquared >= bestR2 - 0.0015);
  nearOptimal.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (Math.abs(b.spanY - a.spanY) > 1e-12) return b.spanY - a.spanY;
    return b.fit.rSquared - a.fit.rSquared;
  });

  const chosen = nearOptimal[0];
  return {
    startIdx: offsetIdx + chosen.start,
    endIdx: offsetIdx + chosen.end,
    regression: chosen.fit,
  };
}

interface DualBranchDetection {
  readonly leftFit: SelectedWindowFit;
  readonly rightFit: SelectedWindowFit;
  readonly topology:
    | "V_shape_p_left_n_right"
    | "inverted_V_n_left_p_right";
}

function detectPnHeterojunctionBranches(
  sortedPoints: ReadonlyArray<NormalizedMsPoint>,
  autoSelectWindow: boolean,
  strictAutoGate: boolean,
): DualBranchDetection | null {
  const n = sortedPoints.length;
  // At least 5 points needed to form two 3-point branches sharing a vertex (or 6 disjoint).
  if (n < 5) {
    return null;
  }

  const allX = sortedPoints.map((p) => p.potentialV);
  const allY = sortedPoints.map((p) => p.invCapacitanceSqCm4PerF2);
  if (!hasDistinctValues(allX)) {
    return null;
  }
  const singleFit = fitOrdinaryLeastSquares(allX, allY);
  if (strictAutoGate && singleFit.rSquared >= 0.985) {
    return null;
  }

  const totalSpanY = Math.max(...allY) - Math.min(...allY);
  if (totalSpanY <= 0) {
    return null;
  }

  const minBranchPoints = 3;
  const minR2 = strictAutoGate ? 0.92 : 0.65;
  const minGlobalSpanRatio = strictAutoGate ? 0.005 : 0.001;
  const minSelfModulation = strictAutoGate ? 0.18 : 0.05;

  let bestCandidate: {
    score: number;
    leftFit: SelectedWindowFit;
    rightFit: SelectedWindowFit;
    topology: "V_shape_p_left_n_right" | "inverted_V_n_left_p_right";
  } | null = null;

  for (let splitLeftEnd = minBranchPoints - 1; splitLeftEnd <= n - minBranchPoints; splitLeftEnd += 1) {
    const rightStarts =
      splitLeftEnd + 1 <= n - minBranchPoints
        ? [splitLeftEnd + 1, splitLeftEnd]
        : [splitLeftEnd];

    for (const splitRightStart of rightStarts) {
      if (n - splitRightStart < minBranchPoints) continue;

      const leftSlice = sortedPoints.slice(0, splitLeftEnd + 1);
      const rightSlice = sortedPoints.slice(splitRightStart);

      if (
        !hasDistinctValues(leftSlice.map((p) => p.potentialV)) ||
        !hasDistinctValues(rightSlice.map((p) => p.potentialV))
      ) {
        continue;
      }

      const leftWin = selectBestDepletionWindow(
        leftSlice,
        0,
        autoSelectWindow,
        minBranchPoints,
        0.5,
      );
      const rightWin = selectBestDepletionWindow(
        rightSlice,
        splitRightStart,
        autoSelectWindow,
        minBranchPoints,
        0.5,
      );

      const mL = leftWin.regression.slope;
      const mR = rightWin.regression.slope;
      if (Math.abs(mL) <= 1e-30 || Math.abs(mR) <= 1e-30) continue;
      if ((mL > 0 && mR > 0) || (mL < 0 && mR < 0)) continue;

      if (leftWin.regression.rSquared < minR2 || rightWin.regression.rSquared < minR2) {
        continue;
      }

      const dEL =
        sortedPoints[leftWin.endIdx].potentialV -
        sortedPoints[leftWin.startIdx].potentialV;
      const dER =
        sortedPoints[rightWin.endIdx].potentialV -
        sortedPoints[rightWin.startIdx].potentialV;
      const fitSpanL = Math.abs(mL * dEL);
      const fitSpanR = Math.abs(mR * dER);

      if (
        fitSpanL < minGlobalSpanRatio * totalSpanY ||
        fitSpanR < minGlobalSpanRatio * totalSpanY
      ) {
        continue;
      }

      let maxYL = 0;
      for (let i = leftWin.startIdx; i <= leftWin.endIdx; i += 1) {
        if (sortedPoints[i].invCapacitanceSqCm4PerF2 > maxYL) {
          maxYL = sortedPoints[i].invCapacitanceSqCm4PerF2;
        }
      }
      let maxYR = 0;
      for (let i = rightWin.startIdx; i <= rightWin.endIdx; i += 1) {
        if (sortedPoints[i].invCapacitanceSqCm4PerF2 > maxYR) {
          maxYR = sortedPoints[i].invCapacitanceSqCm4PerF2;
        }
      }

      const selfModL = maxYL > 0 ? fitSpanL / maxYL : 0;
      const selfModR = maxYR > 0 ? fitSpanR / maxYR : 0;
      if (selfModL < minSelfModulation || selfModR < minSelfModulation) {
        continue;
      }

      if (
        strictAutoGate &&
        singleFit.sse > 0 &&
        leftWin.regression.sse + rightWin.regression.sse > 0.15 * singleFit.sse
      ) {
        continue;
      }

      const leftCount = leftWin.endIdx - leftWin.startIdx + 1;
      const rightCount = rightWin.endIdx - rightWin.startIdx + 1;
      const sharedPenalty = leftWin.endIdx >= rightWin.startIdx ? 0.005 : 0;
      const meanR2 = 0.5 * (leftWin.regression.rSquared + rightWin.regression.rSquared);
      const coverageBonus = 0.025 * ((leftCount + rightCount) / n);
      const score = meanR2 + coverageBonus - sharedPenalty;

      const topology: "V_shape_p_left_n_right" | "inverted_V_n_left_p_right" =
        mL < 0 && mR > 0
          ? "V_shape_p_left_n_right"
          : "inverted_V_n_left_p_right";

      if (!bestCandidate || score > bestCandidate.score) {
        bestCandidate = {
          score,
          leftFit: leftWin,
          rightFit: rightWin,
          topology,
        };
      }
    }
  }

  if (!bestCandidate) {
    return null;
  }

  return {
    leftFit: bestCandidate.leftFit,
    rightFit: bestCandidate.rightFit,
    topology: bestCandidate.topology,
  };
}

function buildBranchResult(
  sortedPoints: ReadonlyArray<NormalizedMsPoint>,
  windowFit: SelectedWindowFit,
  dielectricConstant: number,
  thermalVoltageV: number,
  applyThermalCorrection: boolean,
  referenceElectrode: ReferenceElectrodeScale,
  pH: number,
  temperatureK: number,
  customReferenceOffsetVvsNHE: number | undefined,
): MottSchottkyBranchResult {
  const { slope, intercept, rSquared } = windowFit.regression;
  if (!Number.isFinite(slope) || Math.abs(slope) <= 1e-30) {
    throw new Error(
      "Mott-Schottky slope is zero; unable to determine semiconductor conductivity type or doping density.",
    );
  }

  const carrierType: CarrierConductivityType = slope > 0 ? "n-type" : "p-type";
  const xInterceptPotentialV = -intercept / slope;
  // First-principles Poisson-Boltzmann depletion correction:
  //   n-type (slope > 0): 1/C_A^2 = +K (E - E_fb - k_B T / e) => E_fb = E_0 - k_B T / e
  //   p-type (slope < 0): 1/C_A^2 = -K (E - E_fb + k_B T / e) => E_fb = E_0 + k_B T / e
  const appliedThermalShiftV = applyThermalCorrection
    ? carrierType === "n-type"
      ? -thermalVoltageV
      : thermalVoltageV
    : 0;
  const flatBandPotentialV = xInterceptPotentialV + appliedThermalShiftV;

  const fbConverted = convertPotentialToNheAndRhe(
    flatBandPotentialV,
    referenceElectrode,
    pH,
    temperatureK,
    customReferenceOffsetVvsNHE,
  );

  // N (cm^-3) = 2 / (ε_r * ε_0(F/cm) * e(C) * |slope|(cm^4 F^-2 V^-1))
  const carrierDensityCm3 =
    2 /
    (dielectricConstant *
      VACUUM_PERMITTIVITY_F_PER_CM *
      ELEMENTARY_CHARGE_C *
      Math.abs(slope));

  // Debye length L_D (cm) = sqrt(ε_r * ε_0 * V_T / (e * N)) -> * 1e7 nm/cm
  const debyeLengthCm = Math.sqrt(
    (dielectricConstant * VACUUM_PERMITTIVITY_F_PER_CM * thermalVoltageV) /
      (ELEMENTARY_CHARGE_C * carrierDensityCm3),
  );
  const debyeLengthNm = debyeLengthCm * 1e7;

  // Space-charge depletion width W(E) = ε_r * ε_0 / C_sc,A(E) across the fitted depletion window
  let maxDepletionWidthNm = 0;
  for (let idx = windowFit.startIdx; idx <= windowFit.endIdx; idx += 1) {
    const cScA = sortedPoints[idx].spaceChargeCapacitanceFPerCm2;
    const widthNm =
      ((dielectricConstant * VACUUM_PERMITTIVITY_F_PER_CM) / cScA) * 1e7;
    if (widthNm > maxDepletionWidthNm) {
      maxDepletionWidthNm = widthNm;
    }
  }

  return {
    carrierType,
    dielectricConstant,
    slopeCm4PerF2V: slope,
    interceptCm4PerF2: intercept,
    rSquared,
    xInterceptPotentialV,
    thermalVoltageV,
    appliedThermalShiftV,
    flatBandPotentialV,
    flatBandPotentialVvsNHE: fbConverted.potentialVvsNHE,
    flatBandPotentialVvsRHE: fbConverted.potentialVvsRHE,
    carrierDensityCm3,
    donorDensityCm3: carrierType === "n-type" ? carrierDensityCm3 : null,
    acceptorDensityCm3: carrierType === "p-type" ? carrierDensityCm3 : null,
    debyeLengthNm,
    maxDepletionWidthNm,
    linearWindowPotentialV: [
      sortedPoints[windowFit.startIdx].potentialV,
      sortedPoints[windowFit.endIdx].potentialV,
    ],
    linearWindowPointCount: windowFit.endIdx - windowFit.startIdx + 1,
  };
}

// ============================================================================
// Band-Edge Positioning & Redox Couple Evaluation
// ============================================================================

export interface ComputeBandEdgesInput {
  readonly label: string;
  readonly carrierType: CarrierConductivityType;
  readonly flatBandPotentialVvsNHE: number;
  readonly carrierDensityCm3: number;
  readonly bandGapEv: number;
  readonly pH?: number;
  readonly temperatureK?: number;
  readonly bandOffsetMode?: BandOffsetMode;
  readonly majorityBandOffsetV?: number;
  readonly effectiveDensityOfStatesCm3?: number;
  readonly effectiveMassRatio?: number;
  readonly vacuumOffsetEvAtZeroNhe?: number;
}

/**
 * Positions semiconductor conduction and valence band edges (E_CB, E_VB) across
 * V vs NHE, V vs RHE, and eV vs Vacuum scales from flat-band potential E_fb,
 * majority-carrier density (N_D or N_A), and optical band gap E_g.
 */
export function computeSemiconductorBandEdges(
  input: ComputeBandEdgesInput,
): SemiconductorBandEdgePosition {
  const {
    label,
    carrierType,
    flatBandPotentialVvsNHE,
    carrierDensityCm3,
    bandGapEv,
    pH = DEFAULT_ELECTROLYTE_PH,
    temperatureK = STANDARD_TEMPERATURE_K,
    majorityBandOffsetV,
    effectiveDensityOfStatesCm3: explicitDosCm3,
    effectiveMassRatio = 1.0,
    vacuumOffsetEvAtZeroNhe = IUPAC_NHE_VACUUM_OFFSET_EV,
  } = input;

  if (!Number.isFinite(flatBandPotentialVvsNHE)) {
    throw new RangeError("flatBandPotentialVvsNHE must be a finite number.");
  }
  if (!Number.isFinite(carrierDensityCm3) || carrierDensityCm3 <= 0) {
    throw new RangeError("carrierDensityCm3 must be a finite positive number.");
  }
  if (!Number.isFinite(bandGapEv) || bandGapEv <= 0 || bandGapEv > 15) {
    throw new RangeError("bandGapEv must lie within (0, 15] eV.");
  }
  if (!Number.isFinite(vacuumOffsetEvAtZeroNhe) || vacuumOffsetEvAtZeroNhe <= 0) {
    throw new RangeError("vacuumOffsetEvAtZeroNhe must be a finite positive energy in eV.");
  }

  const thermalVoltageV = computeThermalVoltageV(temperatureK);
  const nernstPhSlopeV = thermalVoltageV * Math.LN10;

  const resolvedMode: BandOffsetMode =
    input.bandOffsetMode ??
    (majorityBandOffsetV !== undefined ? "fixed" : "boltzmann_dos");

  let majorityCarrierBandOffsetV = 0;
  let effectiveDensityOfStatesCm3: number | null = null;
  let isDegenerateDoping = false;

  if (resolvedMode === "fixed") {
    const fixedVal = majorityBandOffsetV ?? 0;
    if (!Number.isFinite(fixedVal) || fixedVal < 0) {
      throw new RangeError("majorityBandOffsetV must be a finite non-negative voltage.");
    }
    majorityCarrierBandOffsetV = fixedVal;
  } else if (resolvedMode === "boltzmann_dos") {
    if (explicitDosCm3 !== undefined) {
      if (!Number.isFinite(explicitDosCm3) || explicitDosCm3 <= 0) {
        throw new RangeError(
          "effectiveDensityOfStatesCm3 must be a finite positive number.",
        );
      }
      effectiveDensityOfStatesCm3 = explicitDosCm3;
    } else {
      effectiveDensityOfStatesCm3 = computeEffectiveDensityOfStatesCm3(
        temperatureK,
        effectiveMassRatio,
      );
    }

    if (carrierDensityCm3 >= effectiveDensityOfStatesCm3) {
      isDegenerateDoping = true;
      majorityCarrierBandOffsetV = 0;
    } else {
      majorityCarrierBandOffsetV =
        thermalVoltageV * Math.log(effectiveDensityOfStatesCm3 / carrierDensityCm3);
    }
  } else if (resolvedMode === "zero") {
    majorityCarrierBandOffsetV = 0;
  } else {
    throw new RangeError(`Unsupported bandOffsetMode "${String(resolvedMode)}".`);
  }

  // On the electrochemical potential scale (V vs NHE):
  //   - Higher electron energy corresponds to MORE NEGATIVE potential.
  //   - For n-type: E_C lies ΔE above E_F in electron energy => E_CB = E_fb - ΔE, E_VB = E_CB + E_g.
  //   - For p-type: E_V lies ΔE below E_F in electron energy => E_VB = E_fb + ΔE, E_CB = E_VB - E_g.
  const conductionBandVvsNHE =
    carrierType === "n-type"
      ? flatBandPotentialVvsNHE - majorityCarrierBandOffsetV
      : flatBandPotentialVvsNHE + majorityCarrierBandOffsetV - bandGapEv;

  const valenceBandVvsNHE =
    carrierType === "n-type"
      ? conductionBandVvsNHE + bandGapEv
      : flatBandPotentialVvsNHE + majorityCarrierBandOffsetV;

  const rShift = nernstPhSlopeV * pH;
  const flatBandPotentialVvsRHE = flatBandPotentialVvsNHE + rShift;
  const conductionBandVvsRHE = conductionBandVvsNHE + rShift;
  const valenceBandVvsRHE = valenceBandVvsNHE + rShift;

  return {
    label,
    carrierType,
    bandGapEv,
    bandOffsetMode: resolvedMode,
    majorityCarrierBandOffsetV,
    effectiveDensityOfStatesCm3,
    isDegenerateDoping,
    flatBandPotentialVvsNHE,
    flatBandPotentialVvsRHE,
    fermiLevelEvVsVacuum: -vacuumOffsetEvAtZeroNhe - flatBandPotentialVvsNHE,
    conductionBandVvsNHE,
    conductionBandVvsRHE,
    conductionBandEvVsVacuum: -vacuumOffsetEvAtZeroNhe - conductionBandVvsNHE,
    valenceBandVvsNHE,
    valenceBandVvsRHE,
    valenceBandEvVsVacuum: -vacuumOffsetEvAtZeroNhe - valenceBandVvsNHE,
  };
}

function classifyHeterojunctionAlignment(
  nBand: SemiconductorBandEdgePosition,
  pBand: SemiconductorBandEdgePosition,
): HeterojunctionAlignmentType {
  const cbN = nBand.conductionBandVvsNHE;
  const vbN = nBand.valenceBandVvsNHE;
  const cbP = pBand.conductionBandVvsNHE;
  const vbP = pBand.valenceBandVvsNHE;

  // Broken gap (Type-III): conduction band of one phase lies at or below (more positive V than) valence band of the other
  if (cbN >= vbP - 1e-9 || cbP >= vbN - 1e-9) {
    return "type_III_broken_gap";
  }

  // Straddling gap (Type-I): one gap completely encloses the other on the potential axis
  const nEnclosesP = cbN <= cbP + 1e-9 && vbN >= vbP - 1e-9;
  const pEnclosesN = cbP <= cbN + 1e-9 && vbP >= vbN - 1e-9;
  if (nEnclosesP || pEnclosesN) {
    return "type_I_straddling";
  }

  // Staggered gap (Type-II): CB and VB edges shift in the same direction with overlapping forbidden gaps
  return "type_II_staggered";
}

function evaluateRedoxCouples(
  couples: ReadonlyArray<RedoxCoupleInput>,
  pH: number,
  temperatureK: number,
  vacuumOffsetEvAtZeroNhe: number,
  activeConductionBandVvsNHE: number | null,
  activeValenceBandVvsNHE: number | null,
): EvaluatedRedoxCouple[] {
  const nernstPhSlopeV = computeThermalVoltageV(temperatureK) * Math.LN10;

  return couples.map((couple, idx) => {
    if (!Number.isFinite(couple.standardPotentialVvsNheAtPh0)) {
      throw new RangeError(
        `standardPotentialVvsNheAtPh0 must be finite at redox couple index ${idx}.`,
      );
    }
    const electrons = couple.electronsTransferred ?? 1;
    if (!Number.isFinite(electrons) || electrons <= 0) {
      throw new RangeError(
        `electronsTransferred must be positive at redox couple "${couple.id}".`,
      );
    }
    const protons = couple.protonsTransferred ?? electrons;
    if (!Number.isFinite(protons) || protons < 0) {
      throw new RangeError(
        `protonsTransferred must be non-negative at redox couple "${couple.id}".`,
      );
    }

    const potentialVvsNHE =
      couple.standardPotentialVvsNheAtPh0 -
      (protons / electrons) * nernstPhSlopeV * pH;
    const potentialVvsRHE = potentialVvsNHE + nernstPhSlopeV * pH;
    const energyEvVsVacuum = -vacuumOffsetEvAtZeroNhe - potentialVvsNHE;

    let drivingForceEv = 0;
    let thermodynamicallyFeasible = false;
    if (couple.role === "reduction" && activeConductionBandVvsNHE !== null) {
      drivingForceEv = potentialVvsNHE - activeConductionBandVvsNHE;
      thermodynamicallyFeasible = drivingForceEv > 0;
    } else if (couple.role === "oxidation" && activeValenceBandVvsNHE !== null) {
      drivingForceEv = activeValenceBandVvsNHE - potentialVvsNHE;
      thermodynamicallyFeasible = drivingForceEv > 0;
    }

    const defaultColor = couple.role === "reduction" ? "#0284c7" : "#dc2626";

    return {
      id: couple.id,
      label: couple.label,
      role: couple.role,
      standardPotentialVvsNheAtPh0: couple.standardPotentialVvsNheAtPh0,
      protonsTransferred: protons,
      electronsTransferred: electrons,
      potentialVvsNHE,
      potentialVvsRHE,
      energyEvVsVacuum,
      drivingForceEv,
      thermodynamicallyFeasible,
      color: sanitizeSvgColor(couple.color, defaultColor),
    };
  });
}

// ============================================================================
// Publication-Grade SVG Renderers
// ============================================================================

function chooseNiceStep(rawSpan: number, targetTicks = 5): number {
  const safeSpan = Math.max(1e-9, rawSpan);
  const rough = safeSpan / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm <= 1.2) return 1 * mag;
  if (norm <= 2.2) return 2 * mag;
  if (norm <= 2.8) return 2.5 * mag;
  if (norm <= 6.0) return 5 * mag;
  return 10 * mag;
}

function formatCarrierDensityText(densityCm3: number): string {
  if (!Number.isFinite(densityCm3) || densityCm3 <= 0) return "0";
  const exp = Math.floor(Math.log10(densityCm3));
  const mantissa = densityCm3 / Math.pow(10, exp);
  return `${mantissa.toFixed(2)}×10^${exp}`;
}

function renderMottSchottkyPanelGroup(
  points: ReadonlyArray<EvaluatedMottSchottkyPoint>,
  nBranch: MottSchottkyBranchResult | null,
  pBranch: MottSchottkyBranchResult | null,
  referenceElectrode: ReferenceElectrodeScale,
  box: { left: number; top: number; width: number; height: number },
): string {
  const padL = 62;
  const padR = 20;
  const padT = 36;
  const padB = 46;
  const plotL = box.left + padL;
  const plotT = box.top + padT;
  const plotW = Math.max(100, box.width - padL - padR);
  const plotH = Math.max(100, box.height - padT - padB);
  const plotR = plotL + plotW;
  const plotB = plotT + plotH;

  const potentials = points.map((p) => p.potentialV);
  if (nBranch) {
    potentials.push(nBranch.xInterceptPotentialV, nBranch.flatBandPotentialV);
  }
  if (pBranch) {
    potentials.push(pBranch.xInterceptPotentialV, pBranch.flatBandPotentialV);
  }

  const rawMinE = Math.min(...potentials);
  const rawMaxE = Math.max(...potentials);
  const rawSpanE = Math.max(0.2, rawMaxE - rawMinE);
  const eStep = chooseNiceStep(rawSpanE * 1.16, 5);
  const minE = Math.floor((rawMinE - rawSpanE * 0.08) / eStep) * eStep;
  const maxE = Math.ceil((rawMaxE + rawSpanE * 0.08) / eStep) * eStep;
  const spanE = Math.max(eStep, maxE - minE);

  const maxInvC2 = Math.max(
    1e-12,
    ...points.map((p) => p.invCapacitanceSqCm4PerF2),
  );
  const scaleExp = Math.floor(Math.log10(maxInvC2));
  const scaleFactor = Math.pow(10, scaleExp);
  const maxScaledY = (maxInvC2 / scaleFactor) * 1.15;
  const yStep = chooseNiceStep(maxScaledY, 5);
  const yAxisMax = Math.ceil(maxScaledY / yStep) * yStep;

  const sx = (e: number): number =>
    plotL + Math.max(0, Math.min(1, (e - minE) / spanE)) * plotW;
  const sy = (invC2: number): number => {
    const scaled = invC2 / scaleFactor;
    return plotB - Math.max(0, Math.min(1, scaled / yAxisMax)) * plotH;
  };

  const xTicks: string[] = [];
  for (let v = minE; v <= maxE + eStep * 1e-6; v += eStep) {
    const cleanV = Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(3));
    const px = sx(cleanV);
    xTicks.push(
      `<line x1="${px.toFixed(2)}" y1="${plotT}" x2="${px.toFixed(2)}" y2="${plotB}" stroke="#e2e8f0" stroke-width="0.9" />`,
      `<line x1="${px.toFixed(2)}" y1="${plotB}" x2="${px.toFixed(2)}" y2="${(plotB + 5).toFixed(2)}" stroke="#334155" stroke-width="1.1" />`,
      `<text x="${px.toFixed(2)}" y="${(plotB + 18).toFixed(2)}" text-anchor="middle" font-size="10.5" fill="#334155" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${cleanV.toFixed(2)}</text>`,
    );
  }

  const yTicks: string[] = [];
  for (let v = 0; v <= yAxisMax + yStep * 1e-6; v += yStep) {
    const py = plotB - (v / yAxisMax) * plotH;
    yTicks.push(
      `<line x1="${plotL}" y1="${py.toFixed(2)}" x2="${plotR}" y2="${py.toFixed(2)}" stroke="#e2e8f0" stroke-width="0.9" />`,
      `<line x1="${(plotL - 5).toFixed(2)}" y1="${py.toFixed(2)}" x2="${plotL}" y2="${py.toFixed(2)}" stroke="#334155" stroke-width="1.1" />`,
      `<text x="${(plotL - 8).toFixed(2)}" y="${(py + 3.8).toFixed(2)}" text-anchor="end" font-size="10.5" fill="#334155" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${v.toFixed(v % 1 === 0 ? 0 : 1)}</text>`,
    );
  }

  const branchOverlays: string[] = [];
  const renderBranchOverlay = (
    branch: MottSchottkyBranchResult,
    stroke: string,
    tag: string,
  ): void => {
    const [wStart, wEnd] = branch.linearWindowPotentialV;
    const yStart = branch.interceptCm4PerF2 + branch.slopeCm4PerF2V * wStart;
    const yEnd = branch.interceptCm4PerF2 + branch.slopeCm4PerF2V * wEnd;
    // Extrapolation line from E_0 (y = 0) to the nearer edge of the depletion window
    const nearEdgeE =
      Math.abs(wStart - branch.xInterceptPotentialV) <=
      Math.abs(wEnd - branch.xInterceptPotentialV)
        ? wStart
        : wEnd;
    const nearEdgeY = branch.interceptCm4PerF2 + branch.slopeCm4PerF2V * nearEdgeE;

    const x0Px = sx(branch.xInterceptPotentialV);
    const fbPx = sx(branch.flatBandPotentialV);

    branchOverlays.push(
      `<line data-role="ms-extrapolation" data-branch="${tag}" x1="${x0Px.toFixed(2)}" y1="${plotB.toFixed(2)}" x2="${sx(nearEdgeE).toFixed(2)}" y2="${sy(Math.max(0, nearEdgeY)).toFixed(2)}" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="5 3" />`,
      `<line data-role="ms-depletion-fit" data-branch="${tag}" x1="${sx(wStart).toFixed(2)}" y1="${sy(Math.max(0, yStart)).toFixed(2)}" x2="${sx(wEnd).toFixed(2)}" y2="${sy(Math.max(0, yEnd)).toFixed(2)}" stroke="${stroke}" stroke-width="2.4" />`,
      `<polygon data-role="ms-efb-marker" data-branch="${tag}" points="${fbPx.toFixed(2)},${(plotB - 5.5).toFixed(2)} ${(fbPx + 5.5).toFixed(2)},${plotB.toFixed(2)} ${fbPx.toFixed(2)},${(plotB + 5.5).toFixed(2)} ${(fbPx - 5.5).toFixed(2)},${plotB.toFixed(2)}" fill="${stroke}" stroke="#ffffff" stroke-width="1.2" />`,
    );
  };

  if (nBranch) renderBranchOverlay(nBranch, "#2563eb", "n-type");
  if (pBranch) renderBranchOverlay(pBranch, "#e11d48", "p-type");

  const pointCircles = points
    .map((pt) => {
      const cx = sx(pt.potentialV);
      const cy = sy(pt.invCapacitanceSqCm4PerF2);
      const fill =
        pt.assignedBranch === "n-type"
          ? "#2563eb"
          : pt.assignedBranch === "p-type"
            ? "#e11d48"
            : "#94a3b8";
      return `<circle data-role="ms-point" data-branch="${pt.assignedBranch}" cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="3.8" fill="${fill}" stroke="#ffffff" stroke-width="1.3" />`;
    })
    .join("\n      ");

  const summaryBadges: string[] = [];
  if (nBranch) {
    summaryBadges.push(
      `n-type: E_fb = ${nBranch.flatBandPotentialV.toFixed(3)} V, N_D = ${formatCarrierDensityText(nBranch.carrierDensityCm3)} cm^-3 (R²=${nBranch.rSquared.toFixed(3)})`,
    );
  }
  if (pBranch) {
    summaryBadges.push(
      `p-type: E_fb = ${pBranch.flatBandPotentialV.toFixed(3)} V, N_A = ${formatCarrierDensityText(pBranch.carrierDensityCm3)} cm^-3 (R²=${pBranch.rSquared.toFixed(3)})`,
    );
  }

  return `<g data-panel="mott-schottky">
    <text x="${plotL}" y="${box.top + 18}" font-size="12.5" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Mott-Schottky Linear Regression (1/C² vs E)</text>
    <text x="${plotL}" y="${box.top + 31}" font-size="10" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(summaryBadges.join("  |  "))}</text>
    <g>
      ${xTicks.join("\n      ")}
      ${yTicks.join("\n      ")}
      <rect x="${plotL}" y="${plotT}" width="${plotW}" height="${plotH}" fill="none" stroke="#475569" stroke-width="1.2" />
    </g>
    <g>
      ${branchOverlays.join("\n      ")}
      ${pointCircles}
    </g>
    <text x="${(plotL + plotW / 2).toFixed(2)}" y="${(box.top + box.height - 8).toFixed(2)}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Applied Potential, E (V vs ${escapeXml(referenceElectrode)})</text>
    <text x="${(box.left + 16).toFixed(2)}" y="${(plotT + plotH / 2).toFixed(2)}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif" transform="rotate(-90 ${(box.left + 16).toFixed(2)} ${(plotT + plotH / 2).toFixed(2)})">1 / C_sc² (10^${scaleExp} cm⁴ F⁻²)</text>
  </g>`;
}

function renderBandAlignmentPanelGroup(
  bands: ReadonlyArray<SemiconductorBandEdgePosition>,
  redoxCouples: ReadonlyArray<EvaluatedRedoxCouple>,
  pH: number,
  temperatureK: number,
  box: { left: number; top: number; width: number; height: number },
): string {
  const padL = 62;
  const padR = 62;
  const padT = 36;
  const padB = 34;
  const plotL = box.left + padL;
  const plotT = box.top + padT;
  const plotW = Math.max(120, box.width - padL - padR);
  const plotH = Math.max(120, box.height - padT - padB);
  const plotR = plotL + plotW;
  const plotB = plotT + plotH;

  const nernstPhSlopeV = computeThermalVoltageV(temperatureK) * Math.LN10;
  const rheShift = nernstPhSlopeV * pH;

  const allPotentialsNhe: number[] = [];
  for (const b of bands) {
    allPotentialsNhe.push(
      b.conductionBandVvsNHE,
      b.valenceBandVvsNHE,
      b.flatBandPotentialVvsNHE,
    );
  }
  for (const rc of redoxCouples) {
    allPotentialsNhe.push(rc.potentialVvsNHE);
  }
  if (allPotentialsNhe.length === 0) {
    allPotentialsNhe.push(-1.0, 2.5);
  }

  const rawMinV = Math.min(...allPotentialsNhe);
  const rawMaxV = Math.max(...allPotentialsNhe);
  const rawSpan = Math.max(1.2, rawMaxV - rawMinV);
  const stepV = chooseNiceStep(rawSpan * 1.28, 6);
  const minV = Math.floor((rawMinV - rawSpan * 0.16) / stepV) * stepV;
  const maxV = Math.ceil((rawMaxV + rawSpan * 0.16) / stepV) * stepV;
  const spanV = Math.max(stepV, maxV - minV);

  // Inverted electrochemical potential Y-axis:
  // More negative V vs NHE (higher electron energy, E_CB) sits near plotT (TOP);
  // More positive V vs NHE (lower electron energy, E_VB) sits near plotB (BOTTOM).
  const yOfNhe = (vNhe: number): number =>
    plotT + Math.max(0, Math.min(1, (vNhe - minV) / spanV)) * plotH;

  const axisTicks: string[] = [];
  for (let v = minV; v <= maxV + stepV * 1e-6; v += stepV) {
    const cleanNhe = Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(3));
    const cleanRhe = cleanNhe + rheShift;
    const py = yOfNhe(cleanNhe);
    axisTicks.push(
      `<line x1="${plotL}" y1="${py.toFixed(2)}" x2="${plotR}" y2="${py.toFixed(2)}" stroke="#f1f5f9" stroke-width="0.9" />`,
      `<line x1="${(plotL - 5).toFixed(2)}" y1="${py.toFixed(2)}" x2="${plotL}" y2="${py.toFixed(2)}" stroke="#334155" stroke-width="1.1" />`,
      `<text x="${(plotL - 8).toFixed(2)}" y="${(py + 3.8).toFixed(2)}" text-anchor="end" font-size="10.2" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${cleanNhe.toFixed(2)}</text>`,
      `<line x1="${plotR}" y1="${py.toFixed(2)}" x2="${(plotR + 5).toFixed(2)}" y2="${py.toFixed(2)}" stroke="#475569" stroke-width="1.1" />`,
      `<text x="${(plotR + 8).toFixed(2)}" y="${(py + 3.8).toFixed(2)}" text-anchor="start" font-size="10.2" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${cleanRhe.toFixed(2)}</text>`,
    );
  }

  const redoxLinesSvg = redoxCouples
    .map((rc) => {
      const py = yOfNhe(rc.potentialVvsNHE);
      const statusTag =
        bands.length > 0 ? (rc.thermodynamicallyFeasible ? "✓" : "✕") : "";
      const labelText = `${rc.label} (${rc.potentialVvsNHE.toFixed(2)} V NHE / ${rc.potentialVvsRHE.toFixed(2)} V RHE) ${statusTag}`.trim();
      return [
        `<g data-role="redox-couple" data-couple-id="${escapeXml(rc.id)}" data-feasible="${String(rc.thermodynamicallyFeasible)}">`,
        `  <line x1="${plotL}" y1="${py.toFixed(2)}" x2="${plotR}" y2="${py.toFixed(2)}" stroke="${rc.color}" stroke-width="1.5" stroke-dasharray="6 3" />`,
        `  <text x="${(plotR - 6).toFixed(2)}" y="${(py - 4.5).toFixed(2)}" text-anchor="end" font-size="9.8" font-weight="600" fill="${rc.color}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(labelText)}</text>`,
        `</g>`,
      ].join("\n      ");
    })
    .join("\n      ");

  const colCount = Math.max(1, bands.length);
  const usableColZone = plotW * (colCount === 1 ? 0.46 : 0.72);
  const startZoneX = plotL + (plotW - usableColZone) * 0.22;
  const colSlotW = usableColZone / colCount;
  const blockW = Math.min(112, Math.max(54, colSlotW * 0.74));

  const bandBlocksSvg = bands
    .map((band, idx) => {
      const cx = startZoneX + colSlotW * (idx + 0.5);
      const xLeft = cx - blockW / 2;
      const xRight = cx + blockW / 2;
      const yCb = yOfNhe(band.conductionBandVvsNHE);
      const yVb = yOfNhe(band.valenceBandVvsNHE);
      const yFb = yOfNhe(band.flatBandPotentialVvsNHE);

      const cbCapH = Math.min(22, Math.max(8, yCb - plotT));
      const vbCapH = Math.min(22, Math.max(8, plotB - yVb));
      const cbColor = band.carrierType === "n-type" ? "#2563eb" : "#7c3aed";
      const vbColor = band.carrierType === "n-type" ? "#0d9488" : "#e11d48";

      return [
        `<g data-role="semiconductor-band" data-carrier="${band.carrierType}" data-label="${escapeXml(band.label)}">`,
        `  <!-- Conduction Band (CB) block above E_CB -->`,
        `  <rect x="${xLeft.toFixed(2)}" y="${(yCb - cbCapH).toFixed(2)}" width="${blockW.toFixed(2)}" height="${cbCapH.toFixed(2)}" fill="${cbColor}" fill-opacity="0.18" stroke="none" />`,
        `  <line data-edge="E_CB" x1="${xLeft.toFixed(2)}" y1="${yCb.toFixed(2)}" x2="${xRight.toFixed(2)}" y2="${yCb.toFixed(2)}" stroke="${cbColor}" stroke-width="3.0" />`,
        `  <text x="${cx.toFixed(2)}" y="${(yCb - 5).toFixed(2)}" text-anchor="middle" font-size="9.8" font-weight="700" fill="${cbColor}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">E_CB = ${band.conductionBandVvsNHE.toFixed(2)} V</text>`,
        `  <!-- Valence Band (VB) block below E_VB -->`,
        `  <rect x="${xLeft.toFixed(2)}" y="${yVb.toFixed(2)}" width="${blockW.toFixed(2)}" height="${vbCapH.toFixed(2)}" fill="${vbColor}" fill-opacity="0.18" stroke="none" />`,
        `  <line data-edge="E_VB" x1="${xLeft.toFixed(2)}" y1="${yVb.toFixed(2)}" x2="${xRight.toFixed(2)}" y2="${yVb.toFixed(2)}" stroke="${vbColor}" stroke-width="3.0" />`,
        `  <text x="${cx.toFixed(2)}" y="${(yVb + 12.5).toFixed(2)}" text-anchor="middle" font-size="9.8" font-weight="700" fill="${vbColor}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">E_VB = ${band.valenceBandVvsNHE.toFixed(2)} V</text>`,
        `  <!-- Flat-Band / Fermi Level E_fb -->`,
        `  <line data-edge="E_fb" x1="${(xLeft + 3).toFixed(2)}" y1="${yFb.toFixed(2)}" x2="${(xRight - 3).toFixed(2)}" y2="${yFb.toFixed(2)}" stroke="#334155" stroke-width="1.4" stroke-dasharray="3 2.5" />`,
        `  <!-- Optical Band Gap E_g Span -->`,
        `  <line x1="${cx.toFixed(2)}" y1="${(yCb + 4).toFixed(2)}" x2="${cx.toFixed(2)}" y2="${(yVb - 4).toFixed(2)}" stroke="#475569" stroke-width="1.2" />`,
        `  <rect x="${(cx - 34).toFixed(2)}" y="${((yCb + yVb) / 2 - 9).toFixed(2)}" width="68" height="18" rx="4" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1" stroke-width="0.9" />`,
        `  <text x="${cx.toFixed(2)}" y="${((yCb + yVb) / 2 + 3.5).toFixed(2)}" text-anchor="middle" font-size="9.6" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">E_g = ${band.bandGapEv.toFixed(2)} eV</text>`,
        `  <text x="${cx.toFixed(2)}" y="${(plotB + 18).toFixed(2)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(band.label)} (${band.carrierType})</text>`,
        `</g>`,
      ].join("\n      ");
    })
    .join("\n      ");

  const emptyNotice =
    bands.length === 0
      ? `<text x="${(plotL + plotW / 2).toFixed(2)}" y="${(plotT + plotH / 2).toFixed(2)}" text-anchor="middle" font-size="11" fill="#64748b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Provide bandGapEv to position E_CB and E_VB</text>`
      : "";

  return `<g data-panel="band-alignment">
    <text x="${plotL}" y="${box.top + 18}" font-size="12.5" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Band-Edge Alignment vs NHE / RHE (pH ${pH.toFixed(1)})</text>
    <g>
      ${axisTicks.join("\n      ")}
      <rect x="${plotL}" y="${plotT}" width="${plotW}" height="${plotH}" fill="none" stroke="#475569" stroke-width="1.2" />
    </g>
    <g>
      ${redoxLinesSvg}
      ${bandBlocksSvg}
      ${emptyNotice}
    </g>
    <text x="${(box.left + 15).toFixed(2)}" y="${(plotT + plotH / 2).toFixed(2)}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif" transform="rotate(-90 ${(box.left + 15).toFixed(2)} ${(plotT + plotH / 2).toFixed(2)})">Potential, E (V vs NHE)</text>
    <text x="${(box.left + box.width - 12).toFixed(2)}" y="${(plotT + plotH / 2).toFixed(2)}" text-anchor="middle" font-size="11" font-weight="600" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif" transform="rotate(-90 ${(box.left + box.width - 12).toFixed(2)} ${(plotT + plotH / 2).toFixed(2)})">Potential, E (V vs RHE)</text>
  </g>`;
}

/**
 * Renders a standalone publication-grade Mott-Schottky `<svg>` regression plot.
 */
export function renderMottSchottkyPlotSvg(
  data: {
    readonly evaluatedPoints: ReadonlyArray<EvaluatedMottSchottkyPoint>;
    readonly nTypeBranch: MottSchottkyBranchResult | null;
    readonly pTypeBranch: MottSchottkyBranchResult | null;
    readonly referenceElectrode: ReferenceElectrodeScale;
  },
  options: MottSchottkySvgOptions = {},
): string {
  const width = options.width && options.width >= 320 ? Math.round(options.width) : 520;
  const height = options.height && options.height >= 260 ? Math.round(options.height) : 400;
  const bg = sanitizeSvgColor(options.backgroundColor, "#ffffff");
  const title = options.title ?? "Mott-Schottky Linear Extrapolation";

  const panel = renderMottSchottkyPanelGroup(
    data.evaluatedPoints,
    data.nTypeBranch,
    data.pTypeBranch,
    data.referenceElectrode,
    { left: 6, top: 8, width: width - 12, height: height - 12 },
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="${bg}" stroke="#e2e8f0" stroke-width="1" />
  ${panel}
</svg>`;
}

/**
 * Renders a standalone publication-grade semiconductor band-edge alignment `<svg>`
 * comparing E_CB, E_fb, and E_VB against NHE and RHE aqueous redox couples.
 */
export function renderBandAlignmentSvg(
  data: {
    readonly bands: ReadonlyArray<SemiconductorBandEdgePosition>;
    readonly redoxCouples: ReadonlyArray<EvaluatedRedoxCouple>;
    readonly pH?: number;
    readonly temperatureK?: number;
  },
  options: MottSchottkySvgOptions = {},
): string {
  const width = options.width && options.width >= 320 ? Math.round(options.width) : 540;
  const height = options.height && options.height >= 260 ? Math.round(options.height) : 420;
  const bg = sanitizeSvgColor(options.backgroundColor, "#ffffff");
  const pH = data.pH ?? DEFAULT_ELECTROLYTE_PH;
  const temperatureK = data.temperatureK ?? STANDARD_TEMPERATURE_K;
  const title =
    options.title ?? `Semiconductor Band-Edge Alignment (pH ${pH.toFixed(1)})`;

  const panel = renderBandAlignmentPanelGroup(
    data.bands,
    data.redoxCouples,
    pH,
    temperatureK,
    { left: 6, top: 8, width: width - 12, height: height - 12 },
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="${bg}" stroke="#e2e8f0" stroke-width="1" />
  ${panel}
</svg>`;
}

/**
 * Renders an integrated dual-panel `<svg>` pairing the Mott-Schottky `1/C^2 vs E`
 * plot (left) with the NHE/RHE Band-Edge Alignment diagram (right).
 */
export function renderMottSchottkyBandDiagramSvg(
  data: {
    readonly evaluatedPoints: ReadonlyArray<EvaluatedMottSchottkyPoint>;
    readonly nTypeBranch: MottSchottkyBranchResult | null;
    readonly pTypeBranch: MottSchottkyBranchResult | null;
    readonly bands: ReadonlyArray<SemiconductorBandEdgePosition>;
    readonly redoxCouples: ReadonlyArray<EvaluatedRedoxCouple>;
    readonly referenceElectrode: ReferenceElectrodeScale;
    readonly pH: number;
    readonly temperatureK: number;
  },
  options: MottSchottkySvgOptions = {},
): string {
  const width = options.width && options.width >= 600 ? Math.round(options.width) : 920;
  const height = options.height && options.height >= 300 ? Math.round(options.height) : 440;
  const bg = sanitizeSvgColor(options.backgroundColor, "#ffffff");
  const headerTitle =
    options.title ??
    (options.materialName
      ? `Semiconductor Mott-Schottky & Band-Alignment · ${options.materialName}`
      : "Semiconductor Mott-Schottky & Band-Edge Alignment");

  const leftPanelW = Math.round((width - 24) * 0.48);
  const rightPanelW = width - 24 - leftPanelW - 12;

  const leftSvg = renderMottSchottkyPanelGroup(
    data.evaluatedPoints,
    data.nTypeBranch,
    data.pTypeBranch,
    data.referenceElectrode,
    { left: 10, top: 32, width: leftPanelW, height: height - 38 },
  );

  const rightSvg = renderBandAlignmentPanelGroup(
    data.bands,
    data.redoxCouples,
    data.pH,
    data.temperatureK,
    {
      left: 10 + leftPanelW + 12,
      top: 32,
      width: rightPanelW,
      height: height - 38,
    },
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(headerTitle)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${bg}" stroke="#e2e8f0" stroke-width="1" />
  <text x="20" y="22" font-size="14" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(headerTitle)}</text>
  <line x1="${(10 + leftPanelW + 6).toFixed(1)}" y1="36" x2="${(10 + leftPanelW + 6).toFixed(1)}" y2="${height - 14}" stroke="#e2e8f0" stroke-width="1.2" />
  ${leftSvg}
  ${rightSvg}
</svg>`;
}

// ============================================================================
// Main End-to-End Mott-Schottky & Band-Alignment Analysis Engine
// ============================================================================

/**
 * Regresses experimental Mott-Schottky space-charge capacitance data (`1/C^2 vs E`),
 * classifies `n`-type, `p`-type, or `p-n` heterojunction conductivity, applies the
 * exact `±k_B T / e` majority-carrier thermal correction to obtain flat-band potential
 * `E_fb` and carrier density (`N_D` / `N_A`), couples with optical band gap `E_g` to
 * position `E_CB, E_VB` vs NHE/RHE redox couples, and renders standalone `<svg>` diagrams.
 */
export function analyzeMottSchottkyBandDiagram(
  input: AnalyzeMottSchottkyInput,
): MottSchottkyBandDiagramResult {
  const {
    points,
    dielectricConstant,
    nTypeDielectricConstant = dielectricConstant,
    pTypeDielectricConstant = dielectricConstant,
    areaCm2 = 1.0,
    frequencyHz,
    temperatureK = STANDARD_TEMPERATURE_K,
    pH = DEFAULT_ELECTROLYTE_PH,
    referenceElectrode = "NHE",
    customReferenceOffsetVvsNHE,
    applyThermalCorrection = true,
    helmholtzCapacitanceUfPerCm2,
    junctionMode = "auto",
    autoSelectDepletionWindow = true,
    depletionPotentialRangeV,
    minWindowPoints = 4,
    bandGapEv,
    absorptionOnsetWavelengthNm,
    nTypeBandGapEv,
    pTypeBandGapEv,
    bandOffsetMode,
    majorityBandOffsetV,
    effectiveDensityOfStatesCm3,
    effectiveMassRatio,
    redoxPreset = "water_splitting",
    redoxCouples: customRedoxCouples,
    vacuumOffsetEvAtZeroNhe = IUPAC_NHE_VACUUM_OFFSET_EV,
    materialName,
    nTypeLabel,
    pTypeLabel,
    svgOptions,
  } = input;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("Mott-Schottky analysis requires at least 2 capacitance-potential points.");
  }
  if (!Number.isFinite(dielectricConstant) || dielectricConstant <= 0) {
    throw new RangeError("dielectricConstant (ε_r) must be a finite positive number.");
  }
  if (!Number.isFinite(nTypeDielectricConstant) || nTypeDielectricConstant <= 0) {
    throw new RangeError("nTypeDielectricConstant must be a finite positive number.");
  }
  if (!Number.isFinite(pTypeDielectricConstant) || pTypeDielectricConstant <= 0) {
    throw new RangeError("pTypeDielectricConstant must be a finite positive number.");
  }
  if (!Number.isFinite(areaCm2) || areaCm2 <= 0) {
    throw new RangeError("areaCm2 must be a finite positive electrode area in cm^2.");
  }
  if (!Number.isInteger(minWindowPoints) || minWindowPoints < 2) {
    throw new RangeError("minWindowPoints must be an integer >= 2.");
  }

  let helmholtzFPerCm2: number | undefined;
  if (helmholtzCapacitanceUfPerCm2 !== undefined) {
    if (
      !Number.isFinite(helmholtzCapacitanceUfPerCm2) ||
      helmholtzCapacitanceUfPerCm2 <= 0
    ) {
      throw new RangeError(
        "helmholtzCapacitanceUfPerCm2 must be a finite positive number.",
      );
    }
    helmholtzFPerCm2 = helmholtzCapacitanceUfPerCm2 * 1e-6;
  }

  const thermalVoltageV = computeThermalVoltageV(temperatureK);
  const nernstPhSlopeV = thermalVoltageV * Math.LN10;

  const sortedNormalized = points
    .map((pt, idx) =>
      normalizeMottSchottkyPoint(
        pt,
        idx,
        areaCm2,
        frequencyHz,
        helmholtzFPerCm2,
        referenceElectrode,
        pH,
        temperatureK,
        customReferenceOffsetVvsNHE,
      ),
    )
    .sort((a, b) => a.potentialV - b.potentialV);

  // Resolve shared optical band gap E_g (if provided directly or via λ_onset)
  let sharedBandGapEv: number | undefined = bandGapEv;
  if (sharedBandGapEv === undefined && absorptionOnsetWavelengthNm !== undefined) {
    if (
      !Number.isFinite(absorptionOnsetWavelengthNm) ||
      absorptionOnsetWavelengthNm < 100 ||
      absorptionOnsetWavelengthNm > 10000
    ) {
      throw new RangeError("absorptionOnsetWavelengthNm must lie within [100, 10000] nm.");
    }
    sharedBandGapEv = HC_EV_NM / absorptionOnsetWavelengthNm;
  }

  // Attempt dual-branch p-n heterojunction detection when allowed
  let dualDetection: DualBranchDetection | null = null;
  if (junctionMode === "pn_heterojunction") {
    dualDetection = detectPnHeterojunctionBranches(
      sortedNormalized,
      autoSelectDepletionWindow,
      false,
    );
    if (!dualDetection) {
      throw new Error(
        "Unable to identify opposite-slope n-type and p-type Mott-Schottky branches for pn_heterojunction mode.",
      );
    }
  } else if (junctionMode === "auto" && !depletionPotentialRangeV) {
    dualDetection = detectPnHeterojunctionBranches(
      sortedNormalized,
      autoSelectDepletionWindow,
      true,
    );
  }

  let conductivityType: DetectedJunctionConductivity;
  let nTypeBranch: MottSchottkyBranchResult | null = null;
  let pTypeBranch: MottSchottkyBranchResult | null = null;
  let primaryBranch: MottSchottkyBranchResult;
  let evaluatedPoints: EvaluatedMottSchottkyPoint[];

  if (dualDetection) {
    conductivityType = "p-n_heterojunction";
    const leftIsN = dualDetection.leftFit.regression.slope > 0;
    const nWin = leftIsN ? dualDetection.leftFit : dualDetection.rightFit;
    const pWin = leftIsN ? dualDetection.rightFit : dualDetection.leftFit;

    nTypeBranch = buildBranchResult(
      sortedNormalized,
      nWin,
      nTypeDielectricConstant,
      thermalVoltageV,
      applyThermalCorrection,
      referenceElectrode,
      pH,
      temperatureK,
      customReferenceOffsetVvsNHE,
    );
    pTypeBranch = buildBranchResult(
      sortedNormalized,
      pWin,
      pTypeDielectricConstant,
      thermalVoltageV,
      applyThermalCorrection,
      referenceElectrode,
      pH,
      temperatureK,
      customReferenceOffsetVvsNHE,
    );
    primaryBranch = nTypeBranch;

    evaluatedPoints = sortedNormalized.map((pt, idx) => {
      const inN = idx >= nWin.startIdx && idx <= nWin.endIdx;
      const inP = idx >= pWin.startIdx && idx <= pWin.endIdx;
      let assignedBranch: "n-type" | "p-type" | "excluded" = "excluded";
      let fittedInvC2: number | null = null;

      if (inN && !inP) {
        assignedBranch = "n-type";
        fittedInvC2 =
          nTypeBranch!.interceptCm4PerF2 +
          nTypeBranch!.slopeCm4PerF2V * pt.potentialV;
      } else if (inP && !inN) {
        assignedBranch = "p-type";
        fittedInvC2 =
          pTypeBranch!.interceptCm4PerF2 +
          pTypeBranch!.slopeCm4PerF2V * pt.potentialV;
      } else if (inN && inP) {
        const resN = Math.abs(
          pt.invCapacitanceSqCm4PerF2 -
            (nTypeBranch!.interceptCm4PerF2 +
              nTypeBranch!.slopeCm4PerF2V * pt.potentialV),
        );
        const resP = Math.abs(
          pt.invCapacitanceSqCm4PerF2 -
            (pTypeBranch!.interceptCm4PerF2 +
              pTypeBranch!.slopeCm4PerF2V * pt.potentialV),
        );
        if (resN <= resP) {
          assignedBranch = "n-type";
          fittedInvC2 =
            nTypeBranch!.interceptCm4PerF2 +
            nTypeBranch!.slopeCm4PerF2V * pt.potentialV;
        } else {
          assignedBranch = "p-type";
          fittedInvC2 =
            pTypeBranch!.interceptCm4PerF2 +
            pTypeBranch!.slopeCm4PerF2V * pt.potentialV;
        }
      }

      return {
        potentialV: pt.potentialV,
        potentialVvsNHE: pt.potentialVvsNHE,
        potentialVvsRHE: pt.potentialVvsRHE,
        measuredCapacitanceFPerCm2: pt.measuredCapacitanceFPerCm2,
        spaceChargeCapacitanceFPerCm2: pt.spaceChargeCapacitanceFPerCm2,
        spaceChargeCapacitanceUfPerCm2: pt.spaceChargeCapacitanceFPerCm2 * 1e6,
        invCapacitanceSqCm4PerF2: pt.invCapacitanceSqCm4PerF2,
        fittedInvCapacitanceSqCm4PerF2: fittedInvC2,
        assignedBranch,
      };
    });
  } else {
    let startPoolIdx = 0;
    let endPoolIdx = sortedNormalized.length - 1;

    if (depletionPotentialRangeV) {
      const [minE, maxE] = depletionPotentialRangeV;
      if (!Number.isFinite(minE) || !Number.isFinite(maxE) || maxE <= minE) {
        throw new RangeError(
          "depletionPotentialRangeV must specify [minE, maxE] with maxE > minE.",
        );
      }
      const indices: number[] = [];
      sortedNormalized.forEach((pt, idx) => {
        if (pt.potentialV >= minE - 1e-12 && pt.potentialV <= maxE + 1e-12) {
          indices.push(idx);
        }
      });
      if (indices.length < 2) {
        throw new Error(
          "Fewer than 2 Mott-Schottky points lie within depletionPotentialRangeV.",
        );
      }
      startPoolIdx = indices[0];
      endPoolIdx = indices[indices.length - 1];
    }

    const candidateSlice = sortedNormalized.slice(startPoolIdx, endPoolIdx + 1);
    const useAuto = depletionPotentialRangeV ? false : autoSelectDepletionWindow;
    const winFit = selectBestDepletionWindow(
      candidateSlice,
      startPoolIdx,
      useAuto,
      minWindowPoints,
    );

    const detectedCarrier: CarrierConductivityType =
      winFit.regression.slope > 0 ? "n-type" : "p-type";
    const branchEps =
      detectedCarrier === "n-type"
        ? nTypeDielectricConstant
        : pTypeDielectricConstant;

    primaryBranch = buildBranchResult(
      sortedNormalized,
      winFit,
      branchEps,
      thermalVoltageV,
      applyThermalCorrection,
      referenceElectrode,
      pH,
      temperatureK,
      customReferenceOffsetVvsNHE,
    );

    conductivityType = primaryBranch.carrierType;
    if (conductivityType === "n-type") {
      nTypeBranch = primaryBranch;
    } else {
      pTypeBranch = primaryBranch;
    }

    evaluatedPoints = sortedNormalized.map((pt, idx) => {
      const inWin = idx >= winFit.startIdx && idx <= winFit.endIdx;
      return {
        potentialV: pt.potentialV,
        potentialVvsNHE: pt.potentialVvsNHE,
        potentialVvsRHE: pt.potentialVvsRHE,
        measuredCapacitanceFPerCm2: pt.measuredCapacitanceFPerCm2,
        spaceChargeCapacitanceFPerCm2: pt.spaceChargeCapacitanceFPerCm2,
        spaceChargeCapacitanceUfPerCm2: pt.spaceChargeCapacitanceFPerCm2 * 1e6,
        invCapacitanceSqCm4PerF2: pt.invCapacitanceSqCm4PerF2,
        fittedInvCapacitanceSqCm4PerF2: inWin
          ? primaryBranch.interceptCm4PerF2 +
            primaryBranch.slopeCm4PerF2V * pt.potentialV
          : null,
        assignedBranch: inWin ? primaryBranch.carrierType : "excluded",
      };
    });
  }

  // Compute semiconductor band edges when optical band gap(s) are available
  const resolvedNBandGap = nTypeBandGapEv ?? sharedBandGapEv;
  const resolvedPBandGap = pTypeBandGapEv ?? sharedBandGapEv;

  const nTypeBandEdges =
    nTypeBranch && resolvedNBandGap !== undefined
      ? computeSemiconductorBandEdges({
          label:
            nTypeLabel ??
            (conductivityType === "p-n_heterojunction"
              ? "n-Domain"
              : materialName ?? "Semiconductor"),
          carrierType: "n-type",
          flatBandPotentialVvsNHE: nTypeBranch.flatBandPotentialVvsNHE,
          carrierDensityCm3: nTypeBranch.carrierDensityCm3,
          bandGapEv: resolvedNBandGap,
          pH,
          temperatureK,
          bandOffsetMode,
          majorityBandOffsetV,
          effectiveDensityOfStatesCm3,
          effectiveMassRatio,
          vacuumOffsetEvAtZeroNhe,
        })
      : null;

  const pTypeBandEdges =
    pTypeBranch && resolvedPBandGap !== undefined
      ? computeSemiconductorBandEdges({
          label:
            pTypeLabel ??
            (conductivityType === "p-n_heterojunction"
              ? "p-Domain"
              : materialName ?? "Semiconductor"),
          carrierType: "p-type",
          flatBandPotentialVvsNHE: pTypeBranch.flatBandPotentialVvsNHE,
          carrierDensityCm3: pTypeBranch.carrierDensityCm3,
          bandGapEv: resolvedPBandGap,
          pH,
          temperatureK,
          bandOffsetMode,
          majorityBandOffsetV,
          effectiveDensityOfStatesCm3,
          effectiveMassRatio,
          vacuumOffsetEvAtZeroNhe,
        })
      : null;

  const bandEdges =
    conductivityType === "p-type" ? pTypeBandEdges : nTypeBandEdges;

  // Build heterojunction physics metrics when dual p-n branches exist
  let heterojunction: PnHeterojunctionMetrics | null = null;
  if (conductivityType === "p-n_heterojunction" && nTypeBranch && pTypeBranch && dualDetection) {
    const builtInPotentialV = Math.abs(
      pTypeBranch.flatBandPotentialVvsNHE - nTypeBranch.flatBandPotentialVvsNHE,
    );
    const epsN = nTypeBranch.dielectricConstant * VACUUM_PERMITTIVITY_F_PER_CM;
    const epsP = pTypeBranch.dielectricConstant * VACUUM_PERMITTIVITY_F_PER_CM;
    const nD = nTypeBranch.carrierDensityCm3;
    const nA = pTypeBranch.carrierDensityCm3;
    const denom = epsP * nA + epsN * nD;

    const xNCm = Math.sqrt(
      (2 * epsN * epsP * nA * builtInPotentialV) /
        (ELEMENTARY_CHARGE_C * nD * denom),
    );
    const xPCm = Math.sqrt(
      (2 * epsN * epsP * nD * builtInPotentialV) /
        (ELEMENTARY_CHARGE_C * nA * denom),
    );
    const nSideDepletionWidthNm = xNCm * 1e7;
    const pSideDepletionWidthNm = xPCm * 1e7;

    let alignmentType: HeterojunctionAlignmentType | null = null;
    let conductionBandOffsetEv: number | null = null;
    let valenceBandOffsetEv: number | null = null;
    if (nTypeBandEdges && pTypeBandEdges) {
      alignmentType = classifyHeterojunctionAlignment(
        nTypeBandEdges,
        pTypeBandEdges,
      );
      conductionBandOffsetEv =
        nTypeBandEdges.conductionBandVvsNHE -
        pTypeBandEdges.conductionBandVvsNHE;
      valenceBandOffsetEv =
        nTypeBandEdges.valenceBandVvsNHE - pTypeBandEdges.valenceBandVvsNHE;
    }

    heterojunction = {
      builtInPotentialV,
      nSideDepletionWidthNm,
      pSideDepletionWidthNm,
      totalJunctionDepletionWidthNm:
        nSideDepletionWidthNm + pSideDepletionWidthNm,
      profileTopology: dualDetection.topology,
      alignmentType,
      conductionBandOffsetEv,
      valenceBandOffsetEv,
    };
  }

  // Active redox band edges (for a p-n heterojunction, the strongest available CB minimum and VB maximum across the junction)
  const availableBands: SemiconductorBandEdgePosition[] = [];
  if (pTypeBandEdges) availableBands.push(pTypeBandEdges);
  if (nTypeBandEdges) availableBands.push(nTypeBandEdges);

  const activeConductionBandVvsNHE =
    availableBands.length > 0
      ? Math.min(...availableBands.map((b) => b.conductionBandVvsNHE))
      : null;
  const activeValenceBandVvsNHE =
    availableBands.length > 0
      ? Math.max(...availableBands.map((b) => b.valenceBandVvsNHE))
      : null;

  const coupleDefinitions =
    customRedoxCouples ?? BUILTIN_REDOX_COUPLE_PRESETS[redoxPreset];
  if (!coupleDefinitions) {
    throw new RangeError(`Unsupported redoxPreset "${String(redoxPreset)}".`);
  }

  const evaluatedRedox = evaluateRedoxCouples(
    coupleDefinitions,
    pH,
    temperatureK,
    vacuumOffsetEvAtZeroNhe,
    activeConductionBandVvsNHE,
    activeValenceBandVvsNHE,
  );

  let canDriveHer: boolean | null = null;
  let canDriveOer: boolean | null = null;
  let straddlesOverallWaterSplitting: boolean | null = null;
  let herOverpotentialMarginEv: number | null = null;
  let oerOverpotentialMarginEv: number | null = null;

  if (activeConductionBandVvsNHE !== null && activeValenceBandVvsNHE !== null) {
    const activeCbRhe = activeConductionBandVvsNHE + nernstPhSlopeV * pH;
    const activeVbRhe = activeValenceBandVvsNHE + nernstPhSlopeV * pH;
    herOverpotentialMarginEv = 0.0 - activeCbRhe;
    oerOverpotentialMarginEv = activeVbRhe - 1.229;
    canDriveHer = herOverpotentialMarginEv > 0;
    canDriveOer = oerOverpotentialMarginEv > 0;
    straddlesOverallWaterSplitting = canDriveHer && canDriveOer;
  }

  const mergedSvgOpts: MottSchottkySvgOptions = {
    ...svgOptions,
    materialName: svgOptions?.materialName ?? materialName,
    nTypeLabel: svgOptions?.nTypeLabel ?? nTypeLabel,
    pTypeLabel: svgOptions?.pTypeLabel ?? pTypeLabel,
  };

  const mottSchottkySvg = renderMottSchottkyPlotSvg(
    {
      evaluatedPoints,
      nTypeBranch,
      pTypeBranch,
      referenceElectrode,
    },
    mergedSvgOpts,
  );

  const bandAlignmentSvg = renderBandAlignmentSvg(
    {
      bands: availableBands,
      redoxCouples: evaluatedRedox,
      pH,
      temperatureK,
    },
    mergedSvgOpts,
  );

  const svg = renderMottSchottkyBandDiagramSvg(
    {
      evaluatedPoints,
      nTypeBranch,
      pTypeBranch,
      bands: availableBands,
      redoxCouples: evaluatedRedox,
      referenceElectrode,
      pH,
      temperatureK,
    },
    mergedSvgOpts,
  );

  return {
    conductivityType,
    referenceElectrode,
    pH,
    temperatureK,
    thermalVoltageV,
    nernstPhSlopeV,
    areaCm2,
    primaryBranch,
    nTypeBranch,
    pTypeBranch,
    heterojunction,
    bandEdges,
    nTypeBandEdges,
    pTypeBandEdges,
    redoxCouples: evaluatedRedox,
    canDriveHer,
    canDriveOer,
    straddlesOverallWaterSplitting,
    herOverpotentialMarginEv,
    oerOverpotentialMarginEv,
    evaluatedPoints,
    mottSchottkySvg,
    bandAlignmentSvg,
    svg,
  };
}
