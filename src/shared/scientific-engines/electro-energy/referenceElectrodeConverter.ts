/**
 * Universal Reference Electrode Potential & pH/Temperature Nernst Converter
 *
 * Deterministic thermodynamic potential conversion across aqueous, alkaline,
 * battery, and non-aqueous organic electrochemical reference scales:
 * - SHE (Standard / Normal Hydrogen Electrode)
 * - RHE (Reversible Hydrogen Electrode, exact Nernst pH & P_H2 dependence)
 * - Ag/AgCl (sat. KCl, 3.0M KCl, 1.0M KCl)
 * - SCE (Saturated Calomel Electrode)
 * - Hg/HgO (1.0M KOH, 0.1M KOH)
 * - Hg/Hg2SO4 (Saturated K2SO4 Mercurous Sulfate Electrode, MSE)
 * - Li/Li+ (Metallic Lithium / Li+ with activity compensation)
 * - Fc/Fc+ (Ferrocene / Ferrocenium across non-aqueous & aqueous solvents)
 *
 * Physical constants follow exact 2019 SI / CODATA definitions:
 *   R = N_A * k_B = 8.31446261815324 J/(mol*K)
 *   F = N_A * e   = 96485.33212331002 C/mol
 */

/** Exact molar gas constant R in J/(mol*K) (2019 SI exact definition). */
export const GAS_CONSTANT_R = 8.31446261815324;

/** Exact Faraday constant F in C/mol (2019 SI exact definition). */
export const FARADAY_CONSTANT_F = 96485.33212331002;

/** Standard electrochemical reference temperature (25.00 °C) in Kelvin. */
export const STANDARD_TEMPERATURE_K = 298.15;

/** Celsius-to-Kelvin ice-point offset in Kelvin. */
export const CELSIUS_TO_KELVIN_OFFSET = 273.15;

/** Standard hydrogen pressure P° in bar (IUPAC 1982 standard state). */
export const STANDARD_PRESSURE_BAR = 1.0;

/**
 * IUPAC absolute potential of the Standard Hydrogen Electrode vs. vacuum electron
 * at rest at 298.15 K (Trasatti, Pure Appl. Chem. 1986, 58, 955-966), in Volts.
 * Vacuum Fermi energy: E_vac (eV) = -(E_vs_SHE + 4.44).
 */
export const SHE_ABSOLUTE_VACUUM_POTENTIAL_V = 4.44;

/** Canonical identifier for all supported electrochemical reference scales. */
export type ReferenceElectrodeId =
  | 'SHE'
  | 'RHE'
  | 'Ag/AgCl_sat'
  | 'Ag/AgCl_3.0M'
  | 'Ag/AgCl_1.0M'
  | 'SCE'
  | 'Hg/HgO_1.0M'
  | 'Hg/HgO_0.1M'
  | 'Hg/Hg2SO4'
  | 'Li/Li+'
  | 'Fc/Fc+';

/** Human-readable laboratory labels accepted alongside canonical identifiers. */
export type ReferenceElectrodeAlias =
  | 'NHE'
  | 'Ag/AgCl (sat. KCl)'
  | 'Ag/AgCl (3.0M)'
  | 'Ag/AgCl (3.0M KCl)'
  | 'Ag/AgCl (1.0M)'
  | 'Ag/AgCl (1.0M KCl)'
  | 'Hg/HgO (1.0M KOH)'
  | 'Hg/HgO (0.1M KOH)'
  | 'Hg/Hg2SO4 (sat. K2SO4)'
  | 'MSE';

/** Union of canonical IDs and standard display aliases. */
export type ReferenceElectrodeInput = ReferenceElectrodeId | ReferenceElectrodeAlias;

/** Supported solvents for Fc/Fc+ formal potential vs. aqueous SHE at 298.15 K. */
export type FcSolvent = 'MeCN' | 'DMF' | 'DMSO' | 'Acetone' | 'DCM' | 'THF' | 'H2O';

/**
 * Formal redox potentials of Ferrocenium/Ferrocene (Fc+/Fc) vs. aqueous SHE at 298.15 K (V).
 * Primary source: Pavlishchuk & Addison, Inorg. Chim. Acta 2000, 298, 97-102;
 * DCM & THF bridged via Connelly & Geiger, Chem. Rev. 1996, 96, 877-910.
 */
export const FC_SOLVENT_POTENTIALS_VS_SHE: Readonly<Record<FcSolvent, number>> = {
  MeCN: 0.624,
  DMF: 0.678,
  DMSO: 0.677,
  Acetone: 0.664,
  DCM: 0.7,
  THF: 0.801,
  H2O: 0.4,
};

export type ElectrodeCategory =
  | 'aqueous_standard'
  | 'pH_dependent'
  | 'aqueous_chloride'
  | 'aqueous_alkaline'
  | 'aqueous_sulfate'
  | 'nonaqueous_battery'
  | 'nonaqueous_organic';

export interface ReferenceElectrodeSpec {
  readonly id: ReferenceElectrodeId;
  readonly label: string;
  readonly halfReaction: string;
  readonly electrolyte: string;
  readonly category: ElectrodeCategory;
  /** Potential vs. SHE at 298.15 K (25.0 °C) in Volts (at pH = 0 for RHE, MeCN for Fc/Fc+). */
  readonly standardPotentialVsShe298V: number;
  /**
   * Isothermal temperature coefficient d(E_ref vs SHE)/dT around 298.15 K in V/K.
   * For RHE, temperature dependence is evaluated via the exact Nernst equation instead.
   */
  readonly isothermalTempCoeffVPerK: number;
  /** Recommended electrolyte pH operating window [minPh, maxPh] for aqueous probes. */
  readonly recommendedPhWindow: readonly [number, number] | null;
  readonly containsChloride: boolean;
}

/**
 * Curated electrochemical reference electrode specifications at 298.15 K (25.0 °C).
 * Sources:
 * - Bard & Faulkner, Electrochemical Methods (2nd/3rd ed.), Table 1.1 & Appendix C
 * - Ives & Janz, Reference Electrodes: Theory and Practice
 * - Nickell et al., J. Electrochem. Soc. 2006, 153, A785 (Hg/HgO in KOH)
 * - Bratsch, J. Phys. Chem. Ref. Data 1989, 18, 1-21 (Li+/Li entropy)
 * - Pavlishchuk & Addison, Inorg. Chim. Acta 2000, 298, 97-102 (Fc+/Fc)
 */
export const REFERENCE_ELECTRODE_SPECS: Readonly<
  Record<ReferenceElectrodeId, ReferenceElectrodeSpec>
> = {
  SHE: {
    id: 'SHE',
    label: 'SHE (Standard Hydrogen Electrode)',
    halfReaction: '2 H+ (a = 1) + 2 e- <-> H2 (g, 1 bar)',
    electrolyte: 'Aqueous H+ (unit activity), P(H2) = 1.0 bar',
    category: 'aqueous_standard',
    standardPotentialVsShe298V: 0.0,
    isothermalTempCoeffVPerK: 0.0,
    recommendedPhWindow: [-2, 16],
    containsChloride: false,
  },
  RHE: {
    id: 'RHE',
    label: 'RHE (Reversible Hydrogen Electrode)',
    halfReaction: '2 H+ (working pH) + 2 e- <-> H2 (g, P_H2)',
    electrolyte: 'Working electrolyte at operating pH and T',
    category: 'pH_dependent',
    standardPotentialVsShe298V: 0.0,
    isothermalTempCoeffVPerK: 0.0,
    recommendedPhWindow: [-2, 16],
    containsChloride: false,
  },
  'Ag/AgCl_sat': {
    id: 'Ag/AgCl_sat',
    label: 'Ag/AgCl (sat. KCl)',
    halfReaction: 'AgCl (s) + e- <-> Ag (s) + Cl- (sat. KCl)',
    electrolyte: 'Saturated aqueous KCl (~4.16 M at 25 °C)',
    category: 'aqueous_chloride',
    standardPotentialVsShe298V: 0.197,
    isothermalTempCoeffVPerK: -1.01e-3,
    recommendedPhWindow: [0, 12],
    containsChloride: true,
  },
  'Ag/AgCl_3.0M': {
    id: 'Ag/AgCl_3.0M',
    label: 'Ag/AgCl (3.0M KCl)',
    halfReaction: 'AgCl (s) + e- <-> Ag (s) + Cl- (3.0 M KCl)',
    electrolyte: '3.0 M aqueous KCl',
    category: 'aqueous_chloride',
    standardPotentialVsShe298V: 0.21,
    isothermalTempCoeffVPerK: -0.7e-3,
    recommendedPhWindow: [0, 12],
    containsChloride: true,
  },
  'Ag/AgCl_1.0M': {
    id: 'Ag/AgCl_1.0M',
    label: 'Ag/AgCl (1.0M KCl)',
    halfReaction: 'AgCl (s) + e- <-> Ag (s) + Cl- (1.0 M KCl)',
    electrolyte: '1.0 M aqueous KCl',
    category: 'aqueous_chloride',
    standardPotentialVsShe298V: 0.235,
    isothermalTempCoeffVPerK: -0.61e-3,
    recommendedPhWindow: [0, 12],
    containsChloride: true,
  },
  SCE: {
    id: 'SCE',
    label: 'SCE (Saturated Calomel Electrode)',
    halfReaction: 'Hg2Cl2 (s) + 2 e- <-> 2 Hg (l) + 2 Cl- (sat. KCl)',
    electrolyte: 'Saturated aqueous KCl',
    category: 'aqueous_chloride',
    standardPotentialVsShe298V: 0.2412,
    isothermalTempCoeffVPerK: -0.661e-3,
    recommendedPhWindow: [0, 12],
    containsChloride: true,
  },
  'Hg/HgO_1.0M': {
    id: 'Hg/HgO_1.0M',
    label: 'Hg/HgO (1.0M KOH)',
    halfReaction: 'HgO (s) + H2O + 2 e- <-> Hg (l) + 2 OH- (1.0 M KOH)',
    electrolyte: '1.0 M aqueous KOH',
    category: 'aqueous_alkaline',
    standardPotentialVsShe298V: 0.098,
    isothermalTempCoeffVPerK: -1.12e-3,
    recommendedPhWindow: [9, 15],
    containsChloride: false,
  },
  'Hg/HgO_0.1M': {
    id: 'Hg/HgO_0.1M',
    label: 'Hg/HgO (0.1M KOH)',
    halfReaction: 'HgO (s) + H2O + 2 e- <-> Hg (l) + 2 OH- (0.1 M KOH)',
    electrolyte: '0.1 M aqueous KOH',
    category: 'aqueous_alkaline',
    standardPotentialVsShe298V: 0.165,
    isothermalTempCoeffVPerK: -0.92e-3,
    recommendedPhWindow: [9, 15],
    containsChloride: false,
  },
  'Hg/Hg2SO4': {
    id: 'Hg/Hg2SO4',
    label: 'Hg/Hg2SO4 (sat. K2SO4)',
    halfReaction: 'Hg2SO4 (s) + 2 e- <-> 2 Hg (l) + SO4^2- (sat. K2SO4)',
    electrolyte: 'Saturated aqueous K2SO4 (chloride-free)',
    category: 'aqueous_sulfate',
    standardPotentialVsShe298V: 0.64,
    isothermalTempCoeffVPerK: -0.8e-3,
    recommendedPhWindow: [0, 10],
    containsChloride: false,
  },
  'Li/Li+': {
    id: 'Li/Li+',
    label: 'Li/Li+ (a = 1.0)',
    halfReaction: 'Li+ + e- <-> Li (s)',
    electrolyte: 'Li+ electrolyte (unit activity reference)',
    category: 'nonaqueous_battery',
    standardPotentialVsShe298V: -3.0401,
    isothermalTempCoeffVPerK: -0.534e-3,
    recommendedPhWindow: null,
    containsChloride: false,
  },
  'Fc/Fc+': {
    id: 'Fc/Fc+',
    label: 'Fc/Fc+ (Ferrocene/Ferrocenium)',
    halfReaction: 'Fc+ + e- <-> Fc',
    electrolyte: 'Non-aqueous supporting electrolyte (default MeCN)',
    category: 'nonaqueous_organic',
    standardPotentialVsShe298V: 0.624,
    isothermalTempCoeffVPerK: 0.08e-3,
    recommendedPhWindow: null,
    containsChloride: false,
  },
};

const ALL_ELECTRODE_IDS: readonly ReferenceElectrodeId[] = [
  'SHE',
  'RHE',
  'Ag/AgCl_sat',
  'Ag/AgCl_3.0M',
  'Ag/AgCl_1.0M',
  'SCE',
  'Hg/HgO_1.0M',
  'Hg/HgO_0.1M',
  'Hg/Hg2SO4',
  'Li/Li+',
  'Fc/Fc+',
];

export interface ElectrodePotentialOptions {
  /** Electrolyte pH (required when evaluating RHE). */
  readonly pH?: number;
  /** Working cell temperature in Kelvin (default 298.15 K). Mutually consistent with temperatureC. */
  readonly temperatureK?: number;
  /** Working cell temperature in degrees Celsius (default 25.0 °C). */
  readonly temperatureC?: number;
  /**
   * Physical temperature of the reference electrode body in Kelvin.
   * Defaults to cell temperature (`temperatureK`) when `includeElectrodeThermalDrift` is true,
   * or 298.15 K when `includeElectrodeThermalDrift` is false (e.g., external 25 °C Luggin salt bridge).
   */
  readonly referenceTemperatureK?: number;
  /**
   * Whether to apply isothermal dE_ref/dT drift to non-SHE/RHE reference probes
   * when `referenceTemperatureK` is not explicitly provided. Defaults to true.
   */
  readonly includeElectrodeThermalDrift?: boolean;
  /** H2 partial pressure in bar for RHE Nernst evaluation (default 1.0 bar). */
  readonly hydrogenPartialPressureBar?: number;
  /** Effective Li+ thermodynamic activity a(Li+) for Li/Li+ Nernst shift (default 1.0). */
  readonly liIonActivity?: number;
  /** Solvent medium for Fc/Fc+ formal potential vs. SHE (default 'MeCN'). */
  readonly fcSolvent?: FcSolvent;
  /** Optional experimentally calibrated potentials vs. SHE (V) overriding nominal defaults. */
  readonly customPotentialsVsShe?: Partial<Record<ReferenceElectrodeId, number>>;
}

export interface ReferenceConversionRequest extends ElectrodePotentialOptions {
  /** Measured working electrode potential in Volts vs. `from` reference scale. */
  readonly potentialV: number;
  /** Source reference electrode scale. */
  readonly from: ReferenceElectrodeInput | string;
  /** Target reference electrode scale. */
  readonly to: ReferenceElectrodeInput | string;
  /**
   * Optional residual liquid junction potential E_j (V) added when mapping
   * source reading onto the thermodynamic SHE scale (default 0 V).
   */
  readonly liquidJunctionPotentialV?: number;
}

export interface ReferenceConversionResult {
  /** Converted working electrode potential vs. `to` reference scale in Volts. */
  readonly convertedPotentialV: number;
  /** Converted working electrode potential vs. `to` reference scale in millivolts. */
  readonly convertedPotentialMv: number;
  /** Normalized canonical source reference electrode ID. */
  readonly from: ReferenceElectrodeId;
  /** Normalized canonical target reference electrode ID. */
  readonly to: ReferenceElectrodeId;
  /** Working electrode potential vs. SHE in Volts. */
  readonly potentialVsSheV: number;
  /** Working electrode potential vs. RHE in Volts (present whenever `pH` is provided). */
  readonly potentialVsRheV: number | null;
  /**
   * Absolute electron Fermi energy relative to vacuum level in eV:
   * E_vac (eV) = -(E_vs_SHE + 4.44).
   */
  readonly vacuumEnergyEv: number;
  /** Exact Nernst decadic slope (R*T/F)*ln(10) at cell temperature T in V/pH. */
  readonly nernstSlopeVPerPh: number;
  /** Exact Nernst pH term (R*T/F)*ln(10)*pH in Volts (0 when pH is omitted). */
  readonly nernstPhShiftV: number;
  /** Hydrogen partial-pressure Nernst term (R*T/(2*F))*ln(P_H2 / 1 bar) in Volts. */
  readonly hydrogenPressureShiftV: number;
  /** Effective potential of the `from` reference electrode vs. SHE in Volts. */
  readonly sourceReferenceVsSheV: number;
  /** Effective potential of the `to` reference electrode vs. SHE in Volts. */
  readonly targetReferenceVsSheV: number;
  /** Resolved working cell temperature in Kelvin. */
  readonly cellTemperatureK: number;
  /** Resolved working cell temperature in degrees Celsius. */
  readonly cellTemperatureC: number;
  /** Resolved reference electrode body temperature in Kelvin. */
  readonly referenceTemperatureK: number;
  /** Working electrode potential simultaneously projected onto all available scales (V). */
  readonly allScalesV: Partial<Record<ReferenceElectrodeId, number>>;
  /** Human-readable equation trace documenting the conversion terms. */
  readonly formulaSummary: string;
  /** Non-fatal electrochemical experimental compatibility warnings. */
  readonly warnings: readonly string[];
}

export interface RheCalibrationInput {
  /** Reference electrode being calibrated against a Pt/H2 RHE crossover test. */
  readonly electrode: ReferenceElectrodeInput | string;
  /**
   * Measured HER/HOR zero-current crossover potential of clean Pt in H2-saturated
   * electrolyte against the test reference electrode, in Volts (typically negative for Ag/AgCl, SCE, Hg/HgO).
   */
  readonly measuredRheZeroCurrentVsRefV: number;
  /** Electrolyte pH of the H2-saturated calibration solution. */
  readonly pH: number;
  /** Calibration cell temperature in Kelvin (default 298.15 K). */
  readonly temperatureK?: number;
  /** Calibration cell temperature in degrees Celsius. */
  readonly temperatureC?: number;
  /** H2 partial pressure in bar during calibration (default 1.0 bar). */
  readonly hydrogenPartialPressureBar?: number;
}

export type ReferenceHealthStatus = 'healthy' | 'moderate_drift' | 'replace_or_refill';

export interface RheCalibrationResult {
  readonly electrode: ReferenceElectrodeId;
  /** Experimentally calibrated E_ref vs. SHE (V) derived from RHE crossover. */
  readonly calibratedPotentialVsSheV: number;
  /** Nominal textbook E_ref vs. SHE (V) at the calibration temperature. */
  readonly nominalPotentialVsSheV: number;
  /** Direct additive shift to convert E_vs_Ref -> E_vs_RHE in this electrolyte: E_RHE = E_Ref + directShiftToRheV. */
  readonly directShiftToRheV: number;
  /** Signed offset (calibrated - nominal) in millivolts. */
  readonly driftFromNominalMv: number;
  /** Diagnostic status: |drift| <= 5 mV healthy, <= 15 mV moderate_drift, > 15 mV replace_or_refill. */
  readonly healthStatus: ReferenceHealthStatus;
}

const ALIAS_LOOKUP: Readonly<Record<string, ReferenceElectrodeId>> = {
  she: 'SHE',
  nhe: 'SHE',
  'standardhydrogenelectrode': 'SHE',
  'normalhydrogenelectrode': 'SHE',
  rhe: 'RHE',
  'reversiblehydrogenelectrode': 'RHE',
  'ag/agcl_sat': 'Ag/AgCl_sat',
  'ag/agcl(sat.kcl)': 'Ag/AgCl_sat',
  'ag/agcl(satkcl)': 'Ag/AgCl_sat',
  'ag/agcl(sat.)': 'Ag/AgCl_sat',
  'ag/agcl(sat)': 'Ag/AgCl_sat',
  'ag/agclsat.kcl': 'Ag/AgCl_sat',
  'ag/agclsatkcl': 'Ag/AgCl_sat',
  'ag/agcl(saturatedkcl)': 'Ag/AgCl_sat',
  'ag/agcl_3.0m': 'Ag/AgCl_3.0M',
  'ag/agcl_3m': 'Ag/AgCl_3.0M',
  'ag/agcl(3.0m)': 'Ag/AgCl_3.0M',
  'ag/agcl(3.0mkcl)': 'Ag/AgCl_3.0M',
  'ag/agcl(3m)': 'Ag/AgCl_3.0M',
  'ag/agcl(3mkcl)': 'Ag/AgCl_3.0M',
  'ag/agcl3.0mkcl': 'Ag/AgCl_3.0M',
  'ag/agcl3.0m': 'Ag/AgCl_3.0M',
  'ag/agcl_1.0m': 'Ag/AgCl_1.0M',
  'ag/agcl_1m': 'Ag/AgCl_1.0M',
  'ag/agcl(1.0m)': 'Ag/AgCl_1.0M',
  'ag/agcl(1.0mkcl)': 'Ag/AgCl_1.0M',
  'ag/agcl(1m)': 'Ag/AgCl_1.0M',
  'ag/agcl(1mkcl)': 'Ag/AgCl_1.0M',
  'ag/agcl1.0mkcl': 'Ag/AgCl_1.0M',
  'ag/agcl1.0m': 'Ag/AgCl_1.0M',
  sce: 'SCE',
  'saturatedcalomelelectrode': 'SCE',
  'hg/hg2cl2': 'SCE',
  'hg/hg2cl2(sat.kcl)': 'SCE',
  'hg/hgo_1.0m': 'Hg/HgO_1.0M',
  'hg/hgo_1m': 'Hg/HgO_1.0M',
  'hg/hgo_1.0m_koh': 'Hg/HgO_1.0M',
  'hg/hgo(1.0mkoh)': 'Hg/HgO_1.0M',
  'hg/hgo(1mkoh)': 'Hg/HgO_1.0M',
  'hg/hgo(1.0mnaoh)': 'Hg/HgO_1.0M',
  'hg/hgo(1.0m)': 'Hg/HgO_1.0M',
  'hg/hgo(1m)': 'Hg/HgO_1.0M',
  'hg/hgo1.0mkoh': 'Hg/HgO_1.0M',
  'hg/hgo_0.1m': 'Hg/HgO_0.1M',
  'hg/hgo_0.1m_koh': 'Hg/HgO_0.1M',
  'hg/hgo(0.1mkoh)': 'Hg/HgO_0.1M',
  'hg/hgo(0.1mnaoh)': 'Hg/HgO_0.1M',
  'hg/hgo(0.1m)': 'Hg/HgO_0.1M',
  'hg/hgo0.1mkoh': 'Hg/HgO_0.1M',
  'hg/hg2so4': 'Hg/Hg2SO4',
  'hg/hg2so4_sat': 'Hg/Hg2SO4',
  'hg/hg2so4(sat.k2so4)': 'Hg/Hg2SO4',
  'hg/hg2so4(satk2so4)': 'Hg/Hg2SO4',
  'hg/hg2so4(sat)': 'Hg/Hg2SO4',
  mse: 'Hg/Hg2SO4',
  'li/li+': 'Li/Li+',
  'li+/li': 'Li/Li+',
  'fc/fc+': 'Fc/Fc+',
  'fc+/fc': 'Fc/Fc+',
  'ferrocene/ferrocenium': 'Fc/Fc+',
};

/**
 * Normalizes a canonical ID or human-readable reference electrode label into a
 * strict `ReferenceElectrodeId`.
 */
export function normalizeReferenceElectrodeId(
  electrode: ReferenceElectrodeInput | string,
): ReferenceElectrodeId {
  if (typeof electrode !== 'string' || electrode.trim().length === 0) {
    throw new Error('Reference electrode identifier must be a non-empty string.');
  }
  const compactKey = electrode.trim().toLowerCase().replace(/\s+/g, '');
  const resolved = ALIAS_LOOKUP[compactKey];
  if (!resolved) {
    throw new Error(
      `Unsupported reference electrode "${electrode}". Supported scales: ${ALL_ELECTRODE_IDS.join(', ')}.`,
    );
  }
  return resolved;
}

function resolveCellTemperatureK(temperatureK?: number, temperatureC?: number): number {
  if (temperatureK !== undefined && (!Number.isFinite(temperatureK) || temperatureK <= 0)) {
    throw new RangeError(`temperatureK must be a finite positive number in Kelvin, got ${temperatureK}.`);
  }
  if (
    temperatureC !== undefined &&
    (!Number.isFinite(temperatureC) || temperatureC <= -CELSIUS_TO_KELVIN_OFFSET)
  ) {
    throw new RangeError(
      `temperatureC must be greater than absolute zero (-273.15 °C), got ${temperatureC}.`,
    );
  }
  if (temperatureK !== undefined && temperatureC !== undefined) {
    const convertedK = temperatureC + CELSIUS_TO_KELVIN_OFFSET;
    if (Math.abs(temperatureK - convertedK) > 1e-3) {
      throw new RangeError(
        `Conflicting temperature inputs: temperatureK (${temperatureK} K) does not match temperatureC (${temperatureC} °C = ${convertedK} K).`,
      );
    }
    return temperatureK;
  }
  if (temperatureK !== undefined) {
    return temperatureK;
  }
  if (temperatureC !== undefined) {
    return temperatureC + CELSIUS_TO_KELVIN_OFFSET;
  }
  return STANDARD_TEMPERATURE_K;
}

function validatePh(pH: number): void {
  if (!Number.isFinite(pH) || pH < -5 || pH > 20) {
    throw new RangeError(`pH must be a finite number within [-5, 20], got ${pH}.`);
  }
}

/**
 * Computes the exact Nernst decadic slope (R * T / F) * ln(10) in V per pH unit
 * (or V per decade for a single-electron transfer) at temperature T (Kelvin).
 *
 * At T = 298.15 K, returns 0.05915934968478233 V/pH (~59.159 mV/pH).
 */
export function computeNernstDecadicSlope(temperatureK: number = STANDARD_TEMPERATURE_K): number {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError(`temperatureK must be a finite positive number, got ${temperatureK}.`);
  }
  return ((GAS_CONSTANT_R * temperatureK) / FARADAY_CONSTANT_F) * Math.LN10;
}

/**
 * Computes the thermodynamic potential of a reference electrode relative to SHE (in Volts)
 * under the specified operating conditions.
 */
export function computeElectrodePotentialVsShe(
  electrode: ReferenceElectrodeInput | string,
  options: ElectrodePotentialOptions = {},
): number {
  const id = normalizeReferenceElectrodeId(electrode);
  const cellTempK = resolveCellTemperatureK(options.temperatureK, options.temperatureC);

  const includeDrift = options.includeElectrodeThermalDrift ?? true;
  const refTempK =
    options.referenceTemperatureK !== undefined
      ? options.referenceTemperatureK
      : includeDrift
        ? cellTempK
        : STANDARD_TEMPERATURE_K;

  if (!Number.isFinite(refTempK) || refTempK <= 0) {
    throw new RangeError(
      `referenceTemperatureK must be a finite positive number in Kelvin, got ${refTempK}.`,
    );
  }

  const customOverride = options.customPotentialsVsShe?.[id];
  if (customOverride !== undefined) {
    if (!Number.isFinite(customOverride)) {
      throw new RangeError(`Custom potential override for ${id} must be a finite number.`);
    }
    return customOverride;
  }

  if (id === 'SHE') {
    return 0.0;
  }

  if (id === 'RHE') {
    if (options.pH === undefined) {
      throw new Error('Electrolyte pH is required when converting to or from RHE.');
    }
    validatePh(options.pH);
    const pH2Bar = options.hydrogenPartialPressureBar ?? STANDARD_PRESSURE_BAR;
    if (!Number.isFinite(pH2Bar) || pH2Bar <= 0) {
      throw new RangeError(
        `hydrogenPartialPressureBar must be a finite positive pressure in bar, got ${pH2Bar}.`,
      );
    }
    const slope = computeNernstDecadicSlope(cellTempK);
    const pressureTerm =
      ((GAS_CONSTANT_R * cellTempK) / (2 * FARADAY_CONSTANT_F)) *
      Math.log(pH2Bar / STANDARD_PRESSURE_BAR);
    return -slope * options.pH - pressureTerm;
  }

  const spec = REFERENCE_ELECTRODE_SPECS[id];
  let base298V = spec.standardPotentialVsShe298V;

  if (id === 'Fc/Fc+' && options.fcSolvent !== undefined) {
    const solventPotential = FC_SOLVENT_POTENTIALS_VS_SHE[options.fcSolvent];
    if (solventPotential === undefined) {
      throw new Error(`Unsupported Fc/Fc+ solvent "${String(options.fcSolvent)}".`);
    }
    base298V = solventPotential;
  }

  let potentialVsShe = base298V + spec.isothermalTempCoeffVPerK * (refTempK - STANDARD_TEMPERATURE_K);

  if (id === 'Li/Li+' && options.liIonActivity !== undefined) {
    if (!Number.isFinite(options.liIonActivity) || options.liIonActivity <= 0) {
      throw new RangeError(
        `liIonActivity must be a finite positive number, got ${options.liIonActivity}.`,
      );
    }
    potentialVsShe +=
      ((GAS_CONSTANT_R * cellTempK) / FARADAY_CONSTANT_F) * Math.log(options.liIonActivity);
  }

  return potentialVsShe;
}

function collectCompatibilityWarnings(
  from: ReferenceElectrodeId,
  to: ReferenceElectrodeId,
  cellTempK: number,
  refTempK: number,
  pH: number | undefined,
): string[] {
  const warnings: string[] = [];
  const involved: ReferenceElectrodeId[] = from === to ? [from] : [from, to];

  for (const id of involved) {
    const spec = REFERENCE_ELECTRODE_SPECS[id];
    if (pH !== undefined && spec.recommendedPhWindow !== null) {
      const [minPh, maxPh] = spec.recommendedPhWindow;
      if (pH > maxPh && spec.category === 'aqueous_chloride') {
        warnings.push(
          `${spec.label} operated at alkaline pH ${pH.toFixed(2)} (> ${maxPh}): OH- ingress causes Ag2O/HgO formation and junction drift; Hg/HgO is recommended.`,
        );
      } else if (pH < minPh && spec.category === 'aqueous_alkaline') {
        warnings.push(
          `${spec.label} operated at pH ${pH.toFixed(2)} (< ${minPh}): acidic/neutral media dissolve HgO and destabilize potential; Ag/AgCl or Hg/Hg2SO4 is recommended.`,
        );
      } else if ((pH < minPh || pH > maxPh) && spec.category === 'aqueous_sulfate') {
        warnings.push(
          `${spec.label} operated at pH ${pH.toFixed(2)} outside recommended window [${minPh}, ${maxPh}].`,
        );
      }
    }

    const probeTemp = id === 'RHE' || id === 'SHE' ? cellTempK : refTempK;
    const isAqueousProbe =
      spec.category === 'aqueous_chloride' ||
      spec.category === 'aqueous_alkaline' ||
      spec.category === 'aqueous_sulfate';
    if (isAqueousProbe && (probeTemp < 273.15 || probeTemp > 373.15)) {
      warnings.push(
        `${spec.label} temperature (${(probeTemp - CELSIUS_TO_KELVIN_OFFSET).toFixed(1)} °C) lies outside the 0–100 °C ambient-pressure liquid water window; consider an external room-temperature bridge.`,
      );
    }
    if (id === 'SCE' && probeTemp > 353.15) {
      warnings.push(
        `SCE disproportionates above 80 °C (${(probeTemp - CELSIUS_TO_KELVIN_OFFSET).toFixed(1)} °C); Ag/AgCl or an external bridge is recommended.`,
      );
    }
  }

  return warnings;
}

/**
 * Converts a working electrode potential between any two supported reference scales
 * with exact (R*T / F) * ln(10) * pH and temperature compensation, returning full
 * thermodynamic breakdown and simultaneous projections onto all reference scales.
 */
export function convertReferencePotential(
  request: ReferenceConversionRequest,
): ReferenceConversionResult {
  if (!Number.isFinite(request.potentialV)) {
    throw new RangeError(`potentialV must be a finite number in Volts, got ${request.potentialV}.`);
  }

  const fromId = normalizeReferenceElectrodeId(request.from);
  const toId = normalizeReferenceElectrodeId(request.to);
  const cellTempK = resolveCellTemperatureK(request.temperatureK, request.temperatureC);
  const cellTempC = cellTempK - CELSIUS_TO_KELVIN_OFFSET;

  if (request.pH !== undefined) {
    validatePh(request.pH);
  }
  if ((fromId === 'RHE' || toId === 'RHE') && request.pH === undefined) {
    throw new Error('Electrolyte pH is required when converting to or from RHE.');
  }

  const pH2Bar = request.hydrogenPartialPressureBar ?? STANDARD_PRESSURE_BAR;
  if (!Number.isFinite(pH2Bar) || pH2Bar <= 0) {
    throw new RangeError(
      `hydrogenPartialPressureBar must be a finite positive number in bar, got ${pH2Bar}.`,
    );
  }

  const junctionV = request.liquidJunctionPotentialV ?? 0;
  if (!Number.isFinite(junctionV)) {
    throw new RangeError(
      `liquidJunctionPotentialV must be a finite number in Volts, got ${junctionV}.`,
    );
  }

  const includeDrift = request.includeElectrodeThermalDrift ?? true;
  const refTempK =
    request.referenceTemperatureK !== undefined
      ? request.referenceTemperatureK
      : includeDrift
        ? cellTempK
        : STANDARD_TEMPERATURE_K;

  if (!Number.isFinite(refTempK) || refTempK <= 0) {
    throw new RangeError(
      `referenceTemperatureK must be a finite positive number in Kelvin, got ${refTempK}.`,
    );
  }

  const evalOptions: ElectrodePotentialOptions = {
    pH: request.pH,
    temperatureK: cellTempK,
    referenceTemperatureK: refTempK,
    includeElectrodeThermalDrift: includeDrift,
    hydrogenPartialPressureBar: pH2Bar,
    liIonActivity: request.liIonActivity,
    fcSolvent: request.fcSolvent,
    customPotentialsVsShe: request.customPotentialsVsShe,
  };

  const sourceRefVsSheV = computeElectrodePotentialVsShe(fromId, evalOptions);
  const targetRefVsSheV = computeElectrodePotentialVsShe(toId, evalOptions);

  const nernstSlopeVPerPh = computeNernstDecadicSlope(cellTempK);
  const nernstPhShiftV = request.pH !== undefined ? nernstSlopeVPerPh * request.pH : 0;
  const hydrogenPressureShiftV =
    ((GAS_CONSTANT_R * cellTempK) / (2 * FARADAY_CONSTANT_F)) *
    Math.log(pH2Bar / STANDARD_PRESSURE_BAR);

  // Master thermodynamic conversion: E(WE vs SHE) = E(WE vs From) + E(From vs SHE) + E_j
  const potentialVsSheV = request.potentialV + sourceRefVsSheV + junctionV;
  const convertedPotentialV =
    fromId === toId && junctionV === 0 ? request.potentialV : potentialVsSheV - targetRefVsSheV;

  const allScalesV: Partial<Record<ReferenceElectrodeId, number>> = {};
  for (const scaleId of ALL_ELECTRODE_IDS) {
    if (scaleId === 'RHE' && request.pH === undefined) {
      continue;
    }
    const scaleRefVsShe = computeElectrodePotentialVsShe(scaleId, evalOptions);
    allScalesV[scaleId] = potentialVsSheV - scaleRefVsShe;
  }

  const potentialVsRheV = allScalesV.RHE ?? null;
  const vacuumEnergyEv = -(potentialVsSheV + SHE_ABSOLUTE_VACUUM_POTENTIAL_V);

  const warnings = collectCompatibilityWarnings(fromId, toId, cellTempK, refTempK, request.pH);

  const formulaSummary =
    `E(vs ${toId}) = E(vs ${fromId}) [${request.potentialV.toFixed(4)} V] ` +
    `+ E(${fromId} vs SHE) [${sourceRefVsSheV.toFixed(4)} V] ` +
    `- E(${toId} vs SHE) [${targetRefVsSheV.toFixed(4)} V]` +
    (junctionV !== 0 ? ` + E_j [${junctionV.toFixed(4)} V]` : '') +
    ` = ${convertedPotentialV.toFixed(4)} V (T = ${cellTempK.toFixed(2)} K, slope = ${(nernstSlopeVPerPh * 1000).toFixed(3)} mV/pH)`;

  return {
    convertedPotentialV,
    convertedPotentialMv: convertedPotentialV * 1000,
    from: fromId,
    to: toId,
    potentialVsSheV,
    potentialVsRheV,
    vacuumEnergyEv,
    nernstSlopeVPerPh,
    nernstPhShiftV,
    hydrogenPressureShiftV,
    sourceReferenceVsSheV: sourceRefVsSheV,
    targetReferenceVsSheV: targetRefVsSheV,
    cellTemperatureK: cellTempK,
    cellTemperatureC: cellTempC,
    referenceTemperatureK: refTempK,
    allScalesV,
    formulaSummary,
    warnings,
  };
}

/**
 * Batch-converts an entire potential sweep array (e.g., LSV, CV, or GCD trace)
 * between two reference scales in O(N) time using a single thermodynamic offset evaluation.
 */
export function convertPotentialSeries(
  potentialsV: readonly number[],
  options: Omit<ReferenceConversionRequest, 'potentialV'>,
): number[] {
  if (potentialsV.length === 0) {
    return [];
  }
  const zeroConversion = convertReferencePotential({
    ...options,
    potentialV: 0,
  });
  const additiveShiftV = zeroConversion.convertedPotentialV;
  return potentialsV.map((v, idx) => {
    if (!Number.isFinite(v)) {
      throw new RangeError(`potentialsV[${idx}] must be a finite number in Volts, got ${v}.`);
    }
    return v + additiveShiftV;
  });
}

/**
 * Evaluates experimental Pt/H2 RHE zero-current crossover calibration of a laboratory
 * reference electrode, extracting true calibrated E_ref vs. SHE, drift from nominal,
 * and probe maintenance health classification.
 */
export function calibrateReferenceAgainstRhe(input: RheCalibrationInput): RheCalibrationResult {
  const id = normalizeReferenceElectrodeId(input.electrode);
  if (id === 'RHE') {
    throw new Error('Cannot calibrate RHE against itself; specify the laboratory reference probe.');
  }
  if (!Number.isFinite(input.measuredRheZeroCurrentVsRefV)) {
    throw new RangeError(
      `measuredRheZeroCurrentVsRefV must be a finite number in Volts, got ${input.measuredRheZeroCurrentVsRefV}.`,
    );
  }
  validatePh(input.pH);

  const cellTempK = resolveCellTemperatureK(input.temperatureK, input.temperatureC);
  const pH2Bar = input.hydrogenPartialPressureBar ?? STANDARD_PRESSURE_BAR;
  if (!Number.isFinite(pH2Bar) || pH2Bar <= 0) {
    throw new RangeError(
      `hydrogenPartialPressureBar must be a finite positive pressure in bar, got ${pH2Bar}.`,
    );
  }

  // At HER/HOR crossover on Pt, E_WE = E_RHE. Hence E(RHE vs Ref) = measuredRheZeroCurrentVsRefV.
  // Therefore E(Ref vs RHE) = -measuredRheZeroCurrentVsRefV, and
  // E(Ref vs SHE) = E(RHE vs SHE) - measuredRheZeroCurrentVsRefV.
  const rheVsSheV = computeElectrodePotentialVsShe('RHE', {
    pH: input.pH,
    temperatureK: cellTempK,
    hydrogenPartialPressureBar: pH2Bar,
  });

  const calibratedPotentialVsSheV = rheVsSheV - input.measuredRheZeroCurrentVsRefV;
  const nominalPotentialVsSheV = computeElectrodePotentialVsShe(id, {
    pH: input.pH,
    temperatureK: cellTempK,
  });

  const driftFromNominalMv = (calibratedPotentialVsSheV - nominalPotentialVsSheV) * 1000;
  const absDriftMv = Math.abs(driftFromNominalMv);
  const healthStatus: ReferenceHealthStatus =
    absDriftMv <= 5 ? 'healthy' : absDriftMv <= 15 ? 'moderate_drift' : 'replace_or_refill';

  return {
    electrode: id,
    calibratedPotentialVsSheV,
    nominalPotentialVsSheV,
    directShiftToRheV: -input.measuredRheZeroCurrentVsRefV,
    driftFromNominalMv,
    healthStatus,
  };
}
