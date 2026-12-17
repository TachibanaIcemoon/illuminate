/**
 * Deterministic Water & Paired Organic Electrolyzer Cell Voltage Loss Breakdown
 * and Specific Energy (kWh/kg) Engine.
 *
 * Decomposes operating cell voltage V_cell into:
 *   1. Thermodynamic reversible potential E_rev(T, P) (Kirchhoff heat-capacity
 *      temperature integration + dry or water-vapor-saturated Nernst pressure shift
 *      for water electrolysis, or half-cell / Gibbs / Nernst reaction-quotient
 *      thermodynamics for hybrid & paired organic electrolysis).
 *   2. Kinetic activation overpotential: eta_kin = eta_an + |eta_cat|
 *      (direct input, Tafel, closed-form arcsinh symmetric Butler-Volmer, or
 *      bracketed Newton-Raphson general asymmetric Butler-Volmer).
 *   3. Ohmic drop: eta_ohm = j * ASR (from lumped HFR/ASR or decomposed
 *      membrane thickness/conductivity + electrolyte + interfacial contact resistances).
 *   4. Concentration / mass-transport overpotential: eta_mt = eta_mt,an + |eta_mt,cat|
 *      (direct input, Fickian limiting-current Nernst diffusion, or experimental
 *      iR-free / kinetic-extrapolated residual from measured V_cell).
 *
 * Computes HHV, LHV, reversible (Gibbs), and thermoneutral voltage & Faradaic energy
 * efficiencies, thermal heat balance j * (V_cell - E_tn(T)), and specific electrical
 * energy consumption in kWh/kg (and kWh/kmol, kWh/Nm^3) for H2 or single/paired
 * organic electrosynthesis products.
 */

// ============================================================================
// Physical & Standard Thermodynamic Constants (2019 SI / NIST-JANAF)
// ============================================================================

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** 2019 SI exact molar gas constant R = k_B * N_A (J mol^-1 K^-1). */
export const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;

/** Standard thermodynamic reference temperature T_0 (K, 25 °C). */
export const STANDARD_TEMPERATURE_K = 298.15;

/** IUPAC standard state reference pressure P^0 (bar, 10^5 Pa). */
export const STANDARD_PRESSURE_BAR = 1.0;

/** Critical temperature of water T_crit (K), upper bound for liquid water phase. */
export const WATER_CRITICAL_TEMPERATURE_K = 647.096;

/** Molecular weight of H2 (g mol^-1). */
export const H2_MOLAR_MASS_G_PER_MOL = 2.01588;

/** Molecular weight of O2 (g mol^-1). */
export const O2_MOLAR_MASS_G_PER_MOL = 31.9988;

/** Ideal gas molar volume at Normal conditions (0 °C, 101.325 kPa) in Nm^3 kmol^-1 (L mol^-1). */
export const NORMAL_MOLAR_VOLUME_NM3_PER_KMOL = 22.41396954;

/** Electrons transferred per H2 molecule in water electrolysis (H2O -> H2 + 1/2 O2). */
export const WATER_SPLITTING_ELECTRONS_PER_H2 = 2;

/**
 * NIST-JANAF standard enthalpy change for liquid water splitting
 * H2O(l) -> H2(g) + 1/2 O2(g) at 298.15 K, 1 bar (HHV basis, J mol^-1).
 */
export const WATER_STANDARD_ENTHALPY_HHV_J_PER_MOL = 285830.0;

/**
 * NIST-JANAF standard enthalpy change for water vapor splitting
 * H2O(g) -> H2(g) + 1/2 O2(g) at 298.15 K, 1 bar (LHV basis, J mol^-1).
 */
export const WATER_STANDARD_ENTHALPY_LHV_J_PER_MOL = 241826.0;

/**
 * NIST-JANAF standard entropy change for H2O(l) -> H2(g) + 1/2 O2(g) at 298.15 K, 1 bar:
 * S^0(H2,g) + 0.5 * S^0(O2,g) - S^0(H2O,l) = 130.680 + 0.5*205.152 - 69.950 = 163.306 J mol^-1 K^-1.
 */
export const WATER_STANDARD_ENTROPY_J_PER_MOL_K = 163.306;

/**
 * Standard molar heat capacity change DeltaC_p^0 for H2O(l) -> H2(g) + 1/2 O2(g) at 298.15 K:
 * C_p^0(H2,g) + 0.5 * C_p^0(O2,g) - C_p^0(H2O,l) = 28.836 + 0.5*29.378 - 75.327 = -31.802 J mol^-1 K^-1.
 */
export const WATER_DELTA_CP_J_PER_MOL_K = -31.802;

/** Standard reversible voltage of liquid water splitting at 298.15 K, 1 bar (~1.22889 V). */
export const WATER_STANDARD_REVERSIBLE_POTENTIAL_V =
  (WATER_STANDARD_ENTHALPY_HHV_J_PER_MOL -
    STANDARD_TEMPERATURE_K * WATER_STANDARD_ENTROPY_J_PER_MOL_K) /
  (WATER_SPLITTING_ELECTRONS_PER_H2 * FARADAY_CONSTANT_C_PER_MOL);

/** Standard HHV thermoneutral voltage of liquid water splitting at 298.15 K (~1.48121 V). */
export const WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V =
  WATER_STANDARD_ENTHALPY_HHV_J_PER_MOL /
  (WATER_SPLITTING_ELECTRONS_PER_H2 * FARADAY_CONSTANT_C_PER_MOL);

/** Standard LHV voltage equivalent of water splitting at 298.15 K (~1.25317 V). */
export const WATER_STANDARD_LHV_POTENTIAL_V =
  WATER_STANDARD_ENTHALPY_LHV_J_PER_MOL /
  (WATER_SPLITTING_ELECTRONS_PER_H2 * FARADAY_CONSTANT_C_PER_MOL);

/** Ideal thermodynamic HHV specific energy of H2 (~39.3859 kWh / kg H2). */
export const H2_IDEAL_HHV_KWH_PER_KG =
  WATER_STANDARD_ENTHALPY_HHV_J_PER_MOL / (3600 * H2_MOLAR_MASS_G_PER_MOL);

/** Ideal thermodynamic LHV specific energy of H2 (~33.3224 kWh / kg H2). */
export const H2_IDEAL_LHV_KWH_PER_KG =
  WATER_STANDARD_ENTHALPY_LHV_J_PER_MOL / (3600 * H2_MOLAR_MASS_G_PER_MOL);

// ============================================================================
// 1. Reversible Potential Thermodynamics (Water & Paired Organic)
// ============================================================================

export type GasHumidityMode = "dry" | "saturated";

export interface WaterReversiblePotentialInput {
  /** Cell operating temperature T in Kelvin (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Symmetric cell gas pressure in bar (defaults to 1.0 bar). */
  readonly pressureBar?: number;
  /** Cathode H2 compartment total pressure in bar (overrides pressureBar on cathode). */
  readonly cathodePressureBar?: number;
  /** Anode O2 compartment total pressure in bar (overrides pressureBar on anode). */
  readonly anodePressureBar?: number;
  /** Liquid water thermodynamic activity a_H2O in (0, 1] (defaults to 1.0 for pure water). */
  readonly waterActivity?: number;
  /**
   * Whether evolved H2 and O2 gas pressures represent dry partial pressures ("dry", default)
   * or total compartment pressures saturated with equilibrium water vapor ("saturated").
   */
  readonly gasHumidityMode?: GasHumidityMode;
}

export interface WaterReversiblePotentialResult {
  readonly temperatureK: number;
  readonly cathodeTotalPressureBar: number;
  readonly anodeTotalPressureBar: number;
  readonly waterActivity: number;
  readonly gasHumidityMode: GasHumidityMode;
  readonly waterSaturationVaporPressureBar: number;
  readonly waterVaporPartialPressureBar: number;
  readonly h2PartialPressureBar: number;
  readonly o2PartialPressureBar: number;
  readonly enthalpyHhvAtTempJPerMol: number;
  readonly entropyAtTempJPerMolK: number;
  readonly gibbsFreeEnergyStdAtTempJPerMol: number;
  /** Standard-pressure reversible voltage E^0_rev(T) at 1 bar dry gases (V). */
  readonly standardReversiblePotentialAtTempV: number;
  /** Operating-temperature HHV thermoneutral voltage E_tn(T) = DeltaH^0(T) / (2F) (V). */
  readonly thermoneutralPotentialAtTempV: number;
  /** Nernst pressure & water-activity shift E_rev(T, P) - E^0_rev(T) (V). */
  readonly nernstPressureShiftV: number;
  /** Total reversible cell voltage E_rev(T, P) (V). */
  readonly reversiblePotentialV: number;
}

/**
 * Computes liquid-water saturation vapor pressure P_sat(T) in bar using the
 * Arden Buck (1981/1996) equation (<0.02% error across 0–100 °C, smooth up to T_crit).
 */
export function computeWaterSaturationVaporPressureBar(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("Temperature must be a positive finite number in Kelvin.");
  }
  if (temperatureK >= WATER_CRITICAL_TEMPERATURE_K) {
    throw new Error(
      `Liquid-water saturation vapor pressure requires T < ${WATER_CRITICAL_TEMPERATURE_K} K.`,
    );
  }
  const tempC = temperatureK - 273.15;
  return (
    0.0061121 *
    Math.exp((18.678 - tempC / 234.5) * (tempC / (257.14 + tempC)))
  );
}

/**
 * Evaluates E_rev(T, P) and E_tn(T) for liquid water electrolysis via exact Kirchhoff
 * heat-capacity integration and Nernst partial-pressure thermodynamics.
 */
export function computeWaterReversiblePotential(
  input: WaterReversiblePotentialInput = {},
): WaterReversiblePotentialResult {
  const temperatureK = input.temperatureK ?? STANDARD_TEMPERATURE_K;
  if (!Number.isFinite(temperatureK) || temperatureK < 250 || temperatureK >= WATER_CRITICAL_TEMPERATURE_K) {
    throw new Error(
      `Water electrolyzer temperatureK must lie in [250, ${WATER_CRITICAL_TEMPERATURE_K}) K.`,
    );
  }

  const basePressureBar = input.pressureBar ?? STANDARD_PRESSURE_BAR;
  const cathodeTotalPressureBar = input.cathodePressureBar ?? basePressureBar;
  const anodeTotalPressureBar = input.anodePressureBar ?? basePressureBar;
  if (
    !Number.isFinite(cathodeTotalPressureBar) ||
    cathodeTotalPressureBar <= 0 ||
    !Number.isFinite(anodeTotalPressureBar) ||
    anodeTotalPressureBar <= 0
  ) {
    throw new Error("Anode and cathode pressures must be positive finite numbers in bar.");
  }

  const waterActivity = input.waterActivity ?? 1.0;
  if (!Number.isFinite(waterActivity) || waterActivity <= 0 || waterActivity > 1.0) {
    throw new Error("waterActivity must be a finite number in (0, 1].");
  }

  const gasHumidityMode: GasHumidityMode = input.gasHumidityMode ?? "dry";
  const waterSaturationVaporPressureBar = computeWaterSaturationVaporPressureBar(temperatureK);
  const waterVaporPartialPressureBar =
    gasHumidityMode === "saturated" ? waterActivity * waterSaturationVaporPressureBar : 0;

  const h2PartialPressureBar = cathodeTotalPressureBar - waterVaporPartialPressureBar;
  const o2PartialPressureBar = anodeTotalPressureBar - waterVaporPartialPressureBar;

  if (h2PartialPressureBar <= 0 || o2PartialPressureBar <= 0) {
    throw new Error(
      `Electrode total pressure (P_cat=${cathodeTotalPressureBar} bar, P_an=${anodeTotalPressureBar} bar) ` +
        `must exceed equilibrium water vapor pressure (${waterVaporPartialPressureBar.toFixed(4)} bar) at ${temperatureK} K.`,
    );
  }

  const deltaT = temperatureK - STANDARD_TEMPERATURE_K;
  const enthalpyHhvAtTempJPerMol =
    WATER_STANDARD_ENTHALPY_HHV_J_PER_MOL + WATER_DELTA_CP_J_PER_MOL_K * deltaT;
  const entropyAtTempJPerMolK =
    WATER_STANDARD_ENTROPY_J_PER_MOL_K +
    WATER_DELTA_CP_J_PER_MOL_K * Math.log(temperatureK / STANDARD_TEMPERATURE_K);
  const gibbsFreeEnergyStdAtTempJPerMol =
    enthalpyHhvAtTempJPerMol - temperatureK * entropyAtTempJPerMolK;

  const twoF = WATER_SPLITTING_ELECTRONS_PER_H2 * FARADAY_CONSTANT_C_PER_MOL;
  const standardReversiblePotentialAtTempV = gibbsFreeEnergyStdAtTempJPerMol / twoF;
  const thermoneutralPotentialAtTempV = enthalpyHhvAtTempJPerMol / twoF;

  const reactionQuotient =
    ((h2PartialPressureBar / STANDARD_PRESSURE_BAR) *
      Math.sqrt(o2PartialPressureBar / STANDARD_PRESSURE_BAR)) /
    waterActivity;
  const nernstPressureShiftV =
    ((GAS_CONSTANT_J_PER_MOL_K * temperatureK) / twoF) * Math.log(reactionQuotient);

  return {
    temperatureK,
    cathodeTotalPressureBar,
    anodeTotalPressureBar,
    waterActivity,
    gasHumidityMode,
    waterSaturationVaporPressureBar,
    waterVaporPartialPressureBar,
    h2PartialPressureBar,
    o2PartialPressureBar,
    enthalpyHhvAtTempJPerMol,
    entropyAtTempJPerMolK,
    gibbsFreeEnergyStdAtTempJPerMol,
    standardReversiblePotentialAtTempV,
    thermoneutralPotentialAtTempV,
    nernstPressureShiftV,
    reversiblePotentialV: standardReversiblePotentialAtTempV + nernstPressureShiftV,
  };
}

export interface PairedOrganicReversiblePotentialInput {
  /** Operating temperature T in Kelvin (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Reference temperature T_0 for standard potentials / energies (defaults to 298.15 K). */
  readonly referenceTemperatureK?: number;
  /** Direct standard reversible cell voltage E^0_rev(T_0) in V (E^0_an - E^0_cat). */
  readonly standardReversiblePotentialV?: number;
  /** Anode half-cell equilibrium potential E^0_an (V vs common reference, e.g. RHE). */
  readonly anodeEquilibriumPotentialV?: number;
  /** Cathode half-cell equilibrium potential E^0_cat (V vs same reference, e.g. RHE). */
  readonly cathodeEquilibriumPotentialV?: number;
  /** Standard Gibbs free energy of overall cell reaction DeltaG^0 in kJ mol^-1 (requires cellElectronNumber). */
  readonly standardGibbsFreeEnergyKjPerMol?: number;
  /** Overall cell reaction stoichiometric electron transfer number n_cell (> 0). */
  readonly cellElectronNumber?: number;
  /** Overall reaction standard entropy change DeltaS^0 in J mol^-1 K^-1 (requires cellElectronNumber). */
  readonly entropyChangeJPerMolK?: number;
  /** Direct temperature coefficient dE_rev/dT in V K^-1 (alternative to entropyChangeJPerMolK). */
  readonly reversibleTempCoeffVPerK?: number;
  /** Dimensionless reaction quotient Q = prod(a_products^nu) / prod(a_reactants^nu) (> 0, defaults to 1.0). */
  readonly reactionQuotientQ?: number;
  /** Standard reaction enthalpy DeltaH^0 (HHV basis) in kJ mol^-1 (used for E_tn and HHV benchmark). */
  readonly standardEnthalpyHhvKjPerMol?: number;
  /** Standard reaction enthalpy DeltaH^0 (LHV basis) in kJ mol^-1. */
  readonly standardEnthalpyLhvKjPerMol?: number;
  /** Explicit HHV benchmark voltage equivalent in V (defaults to E_tn if enthalpy given, else water HHV or E^0_rev). */
  readonly hhvBenchmarkVoltageV?: number;
  /** Explicit LHV benchmark voltage equivalent in V. */
  readonly lhvBenchmarkVoltageV?: number;
}

export interface PairedOrganicReversiblePotentialResult {
  readonly temperatureK: number;
  readonly standardReversiblePotentialAtRefV: number;
  readonly temperatureShiftV: number;
  readonly nernstQuotientShiftV: number;
  readonly reversiblePotentialV: number;
  readonly thermoneutralPotentialAtTempV: number;
  readonly hhvBenchmarkVoltageV: number;
  readonly lhvBenchmarkVoltageV: number;
}

/**
 * Evaluates E_rev(T, Q) and benchmark enthalpy potentials for hybrid organic-assisted
 * water electrolysis (e.g. HMF -> FDCA || HER) or true paired organic electrosynthesis.
 */
export function computePairedOrganicReversiblePotential(
  input: PairedOrganicReversiblePotentialInput,
): PairedOrganicReversiblePotentialResult {
  const temperatureK = input.temperatureK ?? STANDARD_TEMPERATURE_K;
  const referenceTemperatureK = input.referenceTemperatureK ?? STANDARD_TEMPERATURE_K;
  if (
    !Number.isFinite(temperatureK) ||
    temperatureK <= 0 ||
    !Number.isFinite(referenceTemperatureK) ||
    referenceTemperatureK <= 0
  ) {
    throw new Error("Temperatures must be positive finite numbers in Kelvin.");
  }

  let eRevRefV: number | undefined;
  if (input.standardReversiblePotentialV !== undefined) {
    if (!Number.isFinite(input.standardReversiblePotentialV)) {
      throw new Error("standardReversiblePotentialV must be finite.");
    }
    eRevRefV = input.standardReversiblePotentialV;
  } else if (
    input.anodeEquilibriumPotentialV !== undefined &&
    input.cathodeEquilibriumPotentialV !== undefined
  ) {
    if (
      !Number.isFinite(input.anodeEquilibriumPotentialV) ||
      !Number.isFinite(input.cathodeEquilibriumPotentialV)
    ) {
      throw new Error("Half-cell equilibrium potentials must be finite numbers.");
    }
    eRevRefV = input.anodeEquilibriumPotentialV - input.cathodeEquilibriumPotentialV;
  } else if (input.standardGibbsFreeEnergyKjPerMol !== undefined) {
    if (
      !Number.isFinite(input.standardGibbsFreeEnergyKjPerMol) ||
      input.cellElectronNumber === undefined ||
      !Number.isFinite(input.cellElectronNumber) ||
      input.cellElectronNumber <= 0
    ) {
      throw new Error(
        "standardGibbsFreeEnergyKjPerMol requires a positive finite cellElectronNumber.",
      );
    }
    eRevRefV =
      (input.standardGibbsFreeEnergyKjPerMol * 1000) /
      (input.cellElectronNumber * FARADAY_CONSTANT_C_PER_MOL);
  }

  if (eRevRefV === undefined) {
    throw new Error(
      "Paired organic configuration requires standardReversiblePotentialV, " +
        "(anodeEquilibriumPotentialV + cathodeEquilibriumPotentialV), or " +
        "(standardGibbsFreeEnergyKjPerMol + cellElectronNumber).",
    );
  }

  const deltaT = temperatureK - referenceTemperatureK;
  let temperatureShiftV = 0;
  let dEdT = 0;
  if (input.reversibleTempCoeffVPerK !== undefined) {
    if (!Number.isFinite(input.reversibleTempCoeffVPerK)) {
      throw new Error("reversibleTempCoeffVPerK must be finite.");
    }
    dEdT = input.reversibleTempCoeffVPerK;
    temperatureShiftV = dEdT * deltaT;
  } else if (input.entropyChangeJPerMolK !== undefined) {
    if (
      !Number.isFinite(input.entropyChangeJPerMolK) ||
      input.cellElectronNumber === undefined ||
      !Number.isFinite(input.cellElectronNumber) ||
      input.cellElectronNumber <= 0
    ) {
      throw new Error("entropyChangeJPerMolK requires a positive finite cellElectronNumber.");
    }
    dEdT =
      -input.entropyChangeJPerMolK /
      (input.cellElectronNumber * FARADAY_CONSTANT_C_PER_MOL);
    temperatureShiftV = dEdT * deltaT;
  }

  let nernstQuotientShiftV = 0;
  if (input.reactionQuotientQ !== undefined && input.reactionQuotientQ !== 1.0) {
    if (!Number.isFinite(input.reactionQuotientQ) || input.reactionQuotientQ <= 0) {
      throw new Error("reactionQuotientQ must be a positive finite number.");
    }
    if (
      input.cellElectronNumber === undefined ||
      !Number.isFinite(input.cellElectronNumber) ||
      input.cellElectronNumber <= 0
    ) {
      throw new Error("Non-unit reactionQuotientQ requires a positive finite cellElectronNumber.");
    }
    nernstQuotientShiftV =
      ((GAS_CONSTANT_J_PER_MOL_K * temperatureK) /
        (input.cellElectronNumber * FARADAY_CONSTANT_C_PER_MOL)) *
      Math.log(input.reactionQuotientQ);
  }

  const reversiblePotentialV = eRevRefV + temperatureShiftV + nernstQuotientShiftV;

  let hhvFromEnthalpyV: number | undefined;
  if (input.standardEnthalpyHhvKjPerMol !== undefined) {
    if (
      !Number.isFinite(input.standardEnthalpyHhvKjPerMol) ||
      input.cellElectronNumber === undefined ||
      input.cellElectronNumber <= 0
    ) {
      throw new Error("standardEnthalpyHhvKjPerMol requires a positive finite cellElectronNumber.");
    }
    hhvFromEnthalpyV =
      (input.standardEnthalpyHhvKjPerMol * 1000) /
      (input.cellElectronNumber * FARADAY_CONSTANT_C_PER_MOL);
  }

  let lhvFromEnthalpyV: number | undefined;
  if (input.standardEnthalpyLhvKjPerMol !== undefined) {
    if (
      !Number.isFinite(input.standardEnthalpyLhvKjPerMol) ||
      input.cellElectronNumber === undefined ||
      input.cellElectronNumber <= 0
    ) {
      throw new Error("standardEnthalpyLhvKjPerMol requires a positive finite cellElectronNumber.");
    }
    lhvFromEnthalpyV =
      (input.standardEnthalpyLhvKjPerMol * 1000) /
      (input.cellElectronNumber * FARADAY_CONSTANT_C_PER_MOL);
  }

  // Gibbs-Helmholtz relation: E_tn(T) = E^0_rev(T) - T * (dE^0_rev / dT) when DeltaH^0 is not directly supplied.
  const gibbsHelmholtzThermoneutralV = eRevRefV + temperatureShiftV - temperatureK * dEdT;
  const thermoneutralPotentialAtTempV =
    hhvFromEnthalpyV ?? input.hhvBenchmarkVoltageV ?? gibbsHelmholtzThermoneutralV;

  const hhvBenchmarkVoltageV =
    input.hhvBenchmarkVoltageV ?? hhvFromEnthalpyV ?? thermoneutralPotentialAtTempV;
  const lhvBenchmarkVoltageV =
    input.lhvBenchmarkVoltageV ?? lhvFromEnthalpyV ?? reversiblePotentialV;

  if (hhvBenchmarkVoltageV <= 0 || lhvBenchmarkVoltageV <= 0) {
    throw new Error("HHV and LHV benchmark voltages must be positive.");
  }

  return {
    temperatureK,
    standardReversiblePotentialAtRefV: eRevRefV,
    temperatureShiftV,
    nernstQuotientShiftV,
    reversiblePotentialV,
    thermoneutralPotentialAtTempV,
    hhvBenchmarkVoltageV,
    lhvBenchmarkVoltageV,
  };
}

// ============================================================================
// 2. Half-Cell Kinetic Activation Overpotential Solver
// ============================================================================

export interface DirectKineticSpec {
  readonly kind: "direct";
  /** Overpotential in Volts (for cathode, signed <= 0 or positive magnitude are both accepted). */
  readonly overpotentialV: number;
}

export interface TafelKineticSpec {
  readonly kind: "tafel";
  /** Exchange current density j_0 in A cm^-2 (> 0). */
  readonly exchangeCurrentDensityACm2: number;
  /** Tafel slope b in mV dec^-1 (> 0). Optional if chargeTransferCoeff is given. */
  readonly tafelSlopeMvPerDec?: number;
  /** Effective charge-transfer coefficient alpha (> 0), yielding b = (R*T*ln(10)) / (alpha*F). */
  readonly chargeTransferCoeff?: number;
}

export interface ArcsinhBvKineticSpec {
  readonly kind: "arcsinh_bv";
  /** Exchange current density j_0 in A cm^-2 (> 0). */
  readonly exchangeCurrentDensityACm2: number;
  /** Symmetric effective transfer coefficient alpha (> 0): j = 2 * j_0 * sinh(alpha * F * eta / (R*T)). */
  readonly chargeTransferCoeff: number;
}

export interface GeneralBvKineticSpec {
  readonly kind: "general_bv";
  /** Exchange current density j_0 in A cm^-2 (> 0). */
  readonly exchangeCurrentDensityACm2: number;
  /** Transfer coefficient in the active forward reaction direction (> 0). */
  readonly forwardTransferCoeff?: number;
  /** Transfer coefficient in the reverse back-reaction direction (> 0). */
  readonly reverseTransferCoeff?: number;
  /** Anodic transfer coefficient alpha_a (> 0), mapped automatically by electrode polarity. */
  readonly anodicTransferCoeff?: number;
  /** Cathodic transfer coefficient alpha_c (> 0), mapped automatically by electrode polarity. */
  readonly cathodicTransferCoeff?: number;
}

export type HalfCellKineticInput =
  | DirectKineticSpec
  | TafelKineticSpec
  | ArcsinhBvKineticSpec
  | GeneralBvKineticSpec;

export interface HalfCellKineticResult {
  readonly electrode: "anode" | "cathode";
  readonly kind: HalfCellKineticInput["kind"];
  /** Non-negative kinetic overpotential magnitude |eta| in V. */
  readonly magnitudeV: number;
  /** Signed overpotential in V (+eta_an >= 0 for anode, -|eta_cat| <= 0 for cathode). */
  readonly signedV: number;
  readonly clampedBelowExchangeCurrent: boolean;
}

/**
 * Solves exp(alpha_f * u) - exp(-alpha_r * u) = r (r = j / j_0 >= 0) for dimensionless
 * overpotential u = F * |eta| / (R * T) using a tight analytical bracket + damped Newton-Raphson.
 */
function solveGeneralButlerVolmerDimensionlessU(
  jOverJ0: number,
  alphaFwd: number,
  alphaRev: number,
): number {
  if (jOverJ0 <= 0) {
    return 0;
  }

  let uLow = jOverJ0 > 1 ? Math.log(jOverJ0) / alphaFwd : 0;
  let uHigh = Math.log(1 + jOverJ0) / alphaFwd;
  if (uHigh <= uLow) {
    // At astronomically large j/j0 (> 10^16) where ln(1 + r) == ln(r) in float64,
    // exp(-alpha_r * u) vanishes below machine epsilon so u = ln(r) / alphaFwd is exact.
    return Math.log(jOverJ0) / alphaFwd;
  }

  let u = 0.5 * (uLow + uHigh);
  const residualTol = 1e-14 * Math.max(1, jOverJ0);

  for (let iter = 0; iter < 60; iter += 1) {
    const expFwd = Math.exp(alphaFwd * u);
    const expRev = Math.exp(-alphaRev * u);
    const residual = expFwd - expRev - jOverJ0;

    if (
      Math.abs(residual) <= residualTol ||
      uHigh - uLow <= 1e-15 * Math.max(1, u)
    ) {
      return u;
    }

    if (residual < 0) {
      uLow = u;
    } else {
      uHigh = u;
    }

    const deriv = alphaFwd * expFwd + alphaRev * expRev;
    const candidate = u - residual / deriv;
    u = candidate > uLow && candidate < uHigh ? candidate : 0.5 * (uLow + uHigh);
  }

  return u;
}

/**
 * Evaluates half-cell activation overpotential for an anode or cathode at operating current density j.
 */
export function computeKineticOverpotential(
  spec: HalfCellKineticInput,
  electrode: "anode" | "cathode",
  currentDensityACm2: number,
  temperatureK: number = STANDARD_TEMPERATURE_K,
): HalfCellKineticResult {
  if (!Number.isFinite(currentDensityACm2) || currentDensityACm2 < 0) {
    throw new Error("currentDensityACm2 must be a non-negative finite number.");
  }
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a positive finite number.");
  }

  const thermalVoltageV = (GAS_CONSTANT_J_PER_MOL_K * temperatureK) / FARADAY_CONSTANT_C_PER_MOL;

  if (spec.kind === "direct") {
    if (!Number.isFinite(spec.overpotentialV)) {
      throw new Error(`${electrode} direct overpotentialV must be finite.`);
    }
    if (electrode === "anode" && spec.overpotentialV < 0) {
      throw new Error("Anode kinetic overpotential eta_an must be non-negative.");
    }
    const magnitudeV = Math.abs(spec.overpotentialV);
    return {
      electrode,
      kind: "direct",
      magnitudeV,
      signedV: electrode === "anode" ? magnitudeV : -magnitudeV,
      clampedBelowExchangeCurrent: false,
    };
  }

  if (!Number.isFinite(spec.exchangeCurrentDensityACm2) || spec.exchangeCurrentDensityACm2 <= 0) {
    throw new Error(`${electrode} exchangeCurrentDensityACm2 must be positive and finite.`);
  }

  if (currentDensityACm2 === 0) {
    return {
      electrode,
      kind: spec.kind,
      magnitudeV: 0,
      signedV: 0,
      clampedBelowExchangeCurrent: false,
    };
  }

  if (spec.kind === "tafel") {
    let slopeVPerDec: number;
    if (spec.tafelSlopeMvPerDec !== undefined) {
      if (!Number.isFinite(spec.tafelSlopeMvPerDec) || spec.tafelSlopeMvPerDec <= 0) {
        throw new Error(`${electrode} tafelSlopeMvPerDec must be positive and finite.`);
      }
      slopeVPerDec = spec.tafelSlopeMvPerDec * 1e-3;
    } else if (spec.chargeTransferCoeff !== undefined) {
      if (!Number.isFinite(spec.chargeTransferCoeff) || spec.chargeTransferCoeff <= 0) {
        throw new Error(`${electrode} chargeTransferCoeff must be positive and finite.`);
      }
      slopeVPerDec = (thermalVoltageV * Math.LN10) / spec.chargeTransferCoeff;
    } else {
      throw new Error(
        `${electrode} Tafel kinetics requires either tafelSlopeMvPerDec or chargeTransferCoeff.`,
      );
    }

    const rawEtaV = slopeVPerDec * Math.log10(currentDensityACm2 / spec.exchangeCurrentDensityACm2);
    const clampedBelowExchangeCurrent = rawEtaV < 0;
    const magnitudeV = Math.max(0, rawEtaV);
    return {
      electrode,
      kind: "tafel",
      magnitudeV,
      signedV: electrode === "anode" ? magnitudeV : -magnitudeV,
      clampedBelowExchangeCurrent,
    };
  }

  if (spec.kind === "arcsinh_bv") {
    if (!Number.isFinite(spec.chargeTransferCoeff) || spec.chargeTransferCoeff <= 0) {
      throw new Error(`${electrode} chargeTransferCoeff must be positive and finite.`);
    }
    const magnitudeV =
      (thermalVoltageV / spec.chargeTransferCoeff) *
      Math.asinh(currentDensityACm2 / (2 * spec.exchangeCurrentDensityACm2));
    return {
      electrode,
      kind: "arcsinh_bv",
      magnitudeV,
      signedV: electrode === "anode" ? magnitudeV : -magnitudeV,
      clampedBelowExchangeCurrent: false,
    };
  }

  const alphaFwd =
    spec.forwardTransferCoeff ??
    (electrode === "anode" ? spec.anodicTransferCoeff : spec.cathodicTransferCoeff);
  const alphaRev =
    spec.reverseTransferCoeff ??
    (electrode === "anode" ? spec.cathodicTransferCoeff : spec.anodicTransferCoeff);

  if (
    alphaFwd === undefined ||
    !Number.isFinite(alphaFwd) ||
    alphaFwd <= 0 ||
    alphaRev === undefined ||
    !Number.isFinite(alphaRev) ||
    alphaRev <= 0
  ) {
    throw new Error(
      `${electrode} general_bv kinetics requires positive finite forward/reverse (or anodic/cathodic) transfer coefficients.`,
    );
  }

  const u = solveGeneralButlerVolmerDimensionlessU(
    currentDensityACm2 / spec.exchangeCurrentDensityACm2,
    alphaFwd,
    alphaRev,
  );
  const magnitudeV = thermalVoltageV * u;

  return {
    electrode,
    kind: "general_bv",
    magnitudeV,
    signedV: electrode === "anode" ? magnitudeV : -magnitudeV,
    clampedBelowExchangeCurrent: false,
  };
}

// ============================================================================
// 3. Ohmic Area-Specific Resistance (ASR) & Mass-Transport Overpotential
// ============================================================================

export interface AsrSpecificationInput {
  /** Lumped cell area-specific resistance (e.g. EIS HFR) in Ohm cm^2 (>= 0). */
  readonly asrOhmCm2?: number;
  /** Membrane / separator thickness in micrometers (> 0). */
  readonly membraneThicknessUm?: number;
  /** Membrane / separator thickness in centimeters (> 0). */
  readonly membraneThicknessCm?: number;
  /** Membrane effective ionic conductivity in S cm^-1 (> 0). */
  readonly membraneConductivitySCm?: number;
  /** Membrane effective ionic conductivity in mS cm^-1 (> 0). */
  readonly membraneConductivityMsPerCm?: number;
  /** Liquid electrolyte gap area-specific resistance in Ohm cm^2 (>= 0). */
  readonly electrolyteResistanceOhmCm2?: number;
  /** Electronic & interfacial PTL/bipolar-plate contact resistance in Ohm cm^2 (>= 0). */
  readonly contactResistanceOhmCm2?: number;
}

export interface AsrBreakdownResult {
  readonly totalAsrOhmCm2: number;
  readonly membraneResistanceOhmCm2: number;
  readonly electrolyteResistanceOhmCm2: number;
  readonly contactResistanceOhmCm2: number;
  readonly lumpedUnattributedOhmCm2: number;
}

/**
 * Computes total Area-Specific Resistance (ASR, Ohm cm^2) from either a lumped HFR value
 * or additive physical stack resistances (membrane delta/sigma + electrolyte + contact).
 */
export function computeAreaSpecificResistance(
  input: AsrSpecificationInput = {},
): AsrBreakdownResult {
  let membraneThicknessCm: number | undefined;
  if (input.membraneThicknessCm !== undefined && input.membraneThicknessUm !== undefined) {
    if (Math.abs(input.membraneThicknessCm - input.membraneThicknessUm * 1e-4) > 1e-9) {
      throw new Error("Conflicting membraneThicknessCm and membraneThicknessUm provided.");
    }
    membraneThicknessCm = input.membraneThicknessCm;
  } else if (input.membraneThicknessCm !== undefined) {
    membraneThicknessCm = input.membraneThicknessCm;
  } else if (input.membraneThicknessUm !== undefined) {
    membraneThicknessCm = input.membraneThicknessUm * 1e-4;
  }

  let membraneConductivitySCm: number | undefined;
  if (
    input.membraneConductivitySCm !== undefined &&
    input.membraneConductivityMsPerCm !== undefined
  ) {
    if (
      Math.abs(input.membraneConductivitySCm - input.membraneConductivityMsPerCm * 1e-3) > 1e-9
    ) {
      throw new Error(
        "Conflicting membraneConductivitySCm and membraneConductivityMsPerCm provided.",
      );
    }
    membraneConductivitySCm = input.membraneConductivitySCm;
  } else if (input.membraneConductivitySCm !== undefined) {
    membraneConductivitySCm = input.membraneConductivitySCm;
  } else if (input.membraneConductivityMsPerCm !== undefined) {
    membraneConductivitySCm = input.membraneConductivityMsPerCm * 1e-3;
  }

  let membraneResistanceOhmCm2 = 0;
  if (membraneThicknessCm !== undefined || membraneConductivitySCm !== undefined) {
    if (
      membraneThicknessCm === undefined ||
      !Number.isFinite(membraneThicknessCm) ||
      membraneThicknessCm < 0 ||
      membraneConductivitySCm === undefined ||
      !Number.isFinite(membraneConductivitySCm) ||
      membraneConductivitySCm <= 0
    ) {
      throw new Error(
        "Membrane ASR requires both non-negative membrane thickness and positive conductivity.",
      );
    }
    membraneResistanceOhmCm2 = membraneThicknessCm / membraneConductivitySCm;
  }

  const electrolyteResistanceOhmCm2 = input.electrolyteResistanceOhmCm2 ?? 0;
  const contactResistanceOhmCm2 = input.contactResistanceOhmCm2 ?? 0;
  if (
    !Number.isFinite(electrolyteResistanceOhmCm2) ||
    electrolyteResistanceOhmCm2 < 0 ||
    !Number.isFinite(contactResistanceOhmCm2) ||
    contactResistanceOhmCm2 < 0
  ) {
    throw new Error("Electrolyte and contact resistances must be non-negative finite numbers.");
  }

  const componentSum =
    membraneResistanceOhmCm2 + electrolyteResistanceOhmCm2 + contactResistanceOhmCm2;

  if (input.asrOhmCm2 !== undefined) {
    if (!Number.isFinite(input.asrOhmCm2) || input.asrOhmCm2 < 0) {
      throw new Error("asrOhmCm2 must be a non-negative finite number.");
    }
    if (componentSum > 0 && input.asrOhmCm2 + 1e-12 < componentSum) {
      throw new Error(
        `Lumped asrOhmCm2 (${input.asrOhmCm2}) cannot be smaller than sum of specified component resistances (${componentSum}).`,
      );
    }
    return {
      totalAsrOhmCm2: input.asrOhmCm2,
      membraneResistanceOhmCm2,
      electrolyteResistanceOhmCm2,
      contactResistanceOhmCm2,
      lumpedUnattributedOhmCm2: Math.max(0, input.asrOhmCm2 - componentSum),
    };
  }

  return {
    totalAsrOhmCm2: componentSum,
    membraneResistanceOhmCm2,
    electrolyteResistanceOhmCm2,
    contactResistanceOhmCm2,
    lumpedUnattributedOhmCm2: 0,
  };
}

export interface MassTransportInput {
  /** Lumped cell concentration / mass-transport overpotential eta_mt in V (>= 0). */
  readonly massTransportOverpotentialV?: number;
  /** Direct anode concentration / bubble-transport overpotential in V (>= 0). */
  readonly anodeMassTransportOverpotentialV?: number;
  /** Direct cathode concentration overpotential in V (signed <= 0 or magnitude >= 0). */
  readonly cathodeMassTransportOverpotentialV?: number;
  /** Anode mass-transport limiting current density j_lim,an in A cm^-2 (> j). */
  readonly anodeLimitingCurrentACm2?: number;
  /** Effective electron stoichiometry nu_an in -(R*T / (nu_an*F)) * ln(1 - j / j_lim,an) (defaults to 4). */
  readonly anodeMassTransportElectrons?: number;
  /** Cathode mass-transport limiting current density j_lim,cat in A cm^-2 (> j). */
  readonly cathodeLimitingCurrentACm2?: number;
  /** Effective electron stoichiometry nu_cat in -(R*T / (nu_cat*F)) * ln(1 - j / j_lim,cat) (defaults to 2). */
  readonly cathodeMassTransportElectrons?: number;
}

export interface MassTransportBreakdownResult {
  readonly anodeMassTransportOverpotentialV: number;
  readonly absCathodeMassTransportOverpotentialV: number;
  readonly totalMassTransportOverpotentialV: number;
  readonly source: "direct" | "limiting_current" | "zero_default";
}

/**
 * Evaluates concentration / mass-transport losses from direct values or Fickian Nernstian
 * limiting-current diffusion: eta_mt = -(R*T / (nu_e * F)) * ln(1 - j / j_lim).
 */
export function computeMassTransportOverpotential(
  input: MassTransportInput | undefined,
  currentDensityACm2: number,
  temperatureK: number = STANDARD_TEMPERATURE_K,
): MassTransportBreakdownResult {
  if (!input) {
    return {
      anodeMassTransportOverpotentialV: 0,
      absCathodeMassTransportOverpotentialV: 0,
      totalMassTransportOverpotentialV: 0,
      source: "zero_default",
    };
  }

  if (input.massTransportOverpotentialV !== undefined) {
    if (!Number.isFinite(input.massTransportOverpotentialV) || input.massTransportOverpotentialV < 0) {
      throw new Error("massTransportOverpotentialV must be a non-negative finite number.");
    }
    return {
      anodeMassTransportOverpotentialV: input.massTransportOverpotentialV,
      absCathodeMassTransportOverpotentialV: 0,
      totalMassTransportOverpotentialV: input.massTransportOverpotentialV,
      source: "direct",
    };
  }

  const thermalVoltageV = (GAS_CONSTANT_J_PER_MOL_K * temperatureK) / FARADAY_CONSTANT_C_PER_MOL;
  let etaAn = 0;
  let etaCatAbs = 0;
  let usedDirect = false;
  let usedLimiting = false;

  if (input.anodeMassTransportOverpotentialV !== undefined) {
    if (
      !Number.isFinite(input.anodeMassTransportOverpotentialV) ||
      input.anodeMassTransportOverpotentialV < 0
    ) {
      throw new Error("anodeMassTransportOverpotentialV must be non-negative and finite.");
    }
    etaAn = input.anodeMassTransportOverpotentialV;
    usedDirect = true;
  } else if (input.anodeLimitingCurrentACm2 !== undefined) {
    if (
      !Number.isFinite(input.anodeLimitingCurrentACm2) ||
      input.anodeLimitingCurrentACm2 <= 0
    ) {
      throw new Error("anodeLimitingCurrentACm2 must be positive and finite.");
    }
    if (currentDensityACm2 >= input.anodeLimitingCurrentACm2) {
      throw new Error(
        `Operating current density (${currentDensityACm2} A cm^-2) reaches or exceeds anode limiting current (${input.anodeLimitingCurrentACm2} A cm^-2).`,
      );
    }
    const nuAn = input.anodeMassTransportElectrons ?? 4;
    if (!Number.isFinite(nuAn) || nuAn <= 0) {
      throw new Error("anodeMassTransportElectrons must be positive and finite.");
    }
    etaAn =
      currentDensityACm2 === 0
        ? 0
        : -(thermalVoltageV / nuAn) * Math.log(1 - currentDensityACm2 / input.anodeLimitingCurrentACm2);
    usedLimiting = true;
  }

  if (input.cathodeMassTransportOverpotentialV !== undefined) {
    if (!Number.isFinite(input.cathodeMassTransportOverpotentialV)) {
      throw new Error("cathodeMassTransportOverpotentialV must be finite.");
    }
    etaCatAbs = Math.abs(input.cathodeMassTransportOverpotentialV);
    usedDirect = true;
  } else if (input.cathodeLimitingCurrentACm2 !== undefined) {
    if (
      !Number.isFinite(input.cathodeLimitingCurrentACm2) ||
      input.cathodeLimitingCurrentACm2 <= 0
    ) {
      throw new Error("cathodeLimitingCurrentACm2 must be positive and finite.");
    }
    if (currentDensityACm2 >= input.cathodeLimitingCurrentACm2) {
      throw new Error(
        `Operating current density (${currentDensityACm2} A cm^-2) reaches or exceeds cathode limiting current (${input.cathodeLimitingCurrentACm2} A cm^-2).`,
      );
    }
    const nuCat = input.cathodeMassTransportElectrons ?? 2;
    if (!Number.isFinite(nuCat) || nuCat <= 0) {
      throw new Error("cathodeMassTransportElectrons must be positive and finite.");
    }
    etaCatAbs =
      currentDensityACm2 === 0
        ? 0
        : -(thermalVoltageV / nuCat) *
          Math.log(1 - currentDensityACm2 / input.cathodeLimitingCurrentACm2);
    usedLimiting = true;
  }

  return {
    anodeMassTransportOverpotentialV: etaAn,
    absCathodeMassTransportOverpotentialV: etaCatAbs,
    totalMassTransportOverpotentialV: etaAn + etaCatAbs,
    source: usedLimiting ? "limiting_current" : usedDirect ? "direct" : "zero_default",
  };
}

// ============================================================================
// 4. Specific Energy (kWh/kg) & Paired Co-Product Metrics
// ============================================================================

export interface ProductSpecInput {
  /** Product chemical label (defaults to "H2" in water mode). */
  readonly name?: string;
  /** Product molar mass M in g mol^-1 (> 0, defaults to 2.01588 for H2). */
  readonly molarMassGPerMol?: number;
  /** Stoichiometric electrons n transferred per molecule of product (> 0, defaults to 2 for H2). */
  readonly electronsPerMolecule?: number;
  /** Faradaic efficiency FE in (0, 1] (defaults to 1.0). */
  readonly faradaicEfficiency?: number;
  /** Whether product is an ideal gas at STP/Normal conditions so kWh/Nm^3 is defined (defaults to true for H2). */
  readonly isGaseousProduct?: boolean;
}

export interface ProductSpecificEnergyMetrics {
  readonly name: string;
  readonly molarMassGPerMol: number;
  readonly electronsPerMolecule: number;
  readonly faradaicEfficiency: number;
  /** Specific electrical energy consumption: (n * F * V_cell) / (3600 * FE * M_g_mol) in kWh / kg. */
  readonly specificEnergyKwhPerKg: number;
  /** Molar specific electrical energy consumption in kWh / kmol. */
  readonly specificEnergyKwhPerKmol: number;
  /** Volumetric specific energy in kWh / Nm^3 (0 °C, 101.325 kPa) for gaseous products, else null. */
  readonly specificEnergyKwhPerNm3Gas: number | null;
  /** Areal molar production rate at operating current density j in mmol cm^-2 h^-1. */
  readonly productionFluxMmolPerCm2PerHour: number;
  /** Areal mass production rate at operating current density j in g cm^-2 h^-1. */
  readonly productionRateGPerCm2PerHour: number;
}

/**
 * Computes mass, molar, and (optional) normal-gas volumetric specific electrical energy
 * consumption and areal production rates for an electrosynthesis product.
 */
export function computeProductSpecificEnergy(
  cellVoltageV: number,
  currentDensityACm2: number,
  product: ProductSpecInput,
): ProductSpecificEnergyMetrics {
  if (!Number.isFinite(cellVoltageV) || cellVoltageV < 0) {
    throw new Error("cellVoltageV must be a non-negative finite number.");
  }
  if (!Number.isFinite(currentDensityACm2) || currentDensityACm2 < 0) {
    throw new Error("currentDensityACm2 must be a non-negative finite number.");
  }

  const name = product.name ?? "H2";
  const molarMassGPerMol = product.molarMassGPerMol ?? H2_MOLAR_MASS_G_PER_MOL;
  const electronsPerMolecule = product.electronsPerMolecule ?? WATER_SPLITTING_ELECTRONS_PER_H2;
  const faradaicEfficiency = product.faradaicEfficiency ?? 1.0;
  const isGaseousProduct = product.isGaseousProduct ?? name === "H2";

  if (!Number.isFinite(molarMassGPerMol) || molarMassGPerMol <= 0) {
    throw new Error(`Product "${name}" molarMassGPerMol must be positive and finite.`);
  }
  if (!Number.isFinite(electronsPerMolecule) || electronsPerMolecule <= 0) {
    throw new Error(`Product "${name}" electronsPerMolecule must be positive and finite.`);
  }
  if (
    !Number.isFinite(faradaicEfficiency) ||
    faradaicEfficiency <= 0 ||
    faradaicEfficiency > 1.0
  ) {
    throw new Error(`Product "${name}" faradaicEfficiency must lie in (0, 1].`);
  }

  const specificEnergyKwhPerKmol =
    (electronsPerMolecule * FARADAY_CONSTANT_C_PER_MOL * cellVoltageV) /
    (3600 * faradaicEfficiency);
  const specificEnergyKwhPerKg = specificEnergyKwhPerKmol / molarMassGPerMol;
  const specificEnergyKwhPerNm3Gas = isGaseousProduct
    ? specificEnergyKwhPerKmol / NORMAL_MOLAR_VOLUME_NM3_PER_KMOL
    : null;

  const molPerCm2PerHour =
    (currentDensityACm2 * faradaicEfficiency * 3600) /
    (electronsPerMolecule * FARADAY_CONSTANT_C_PER_MOL);
  const productionFluxMmolPerCm2PerHour = molPerCm2PerHour * 1000;
  const productionRateGPerCm2PerHour = molPerCm2PerHour * molarMassGPerMol;

  return {
    name,
    molarMassGPerMol,
    electronsPerMolecule,
    faradaicEfficiency,
    specificEnergyKwhPerKg,
    specificEnergyKwhPerKmol,
    specificEnergyKwhPerNm3Gas,
    productionFluxMmolPerCm2PerHour,
    productionRateGPerCm2PerHour,
  };
}

// ============================================================================
// 5. Complete Single-Point Electrolyzer Cell Voltage Loss Breakdown Engine
// ============================================================================

export type ElectrolyzerMode = "water" | "paired_organic";

export interface ElectrolyzerVoltageBreakdownInput {
  /** Electrolyzer chemistry mode ("water" default, or "paired_organic"). */
  readonly mode?: ElectrolyzerMode;
  /** Operating current density j in A cm^-2 (>= 0). Either this or currentDensityMaPerCm2 is required. */
  readonly currentDensityACm2?: number;
  /** Operating current density j in mA cm^-2 (>= 0). Converted via 1000 mA cm^-2 = 1 A cm^-2. */
  readonly currentDensityMaPerCm2?: number;

  /** Water electrolysis T/P/humidity configuration (used when mode === "water"). */
  readonly waterConditions?: WaterReversiblePotentialInput;
  /** Paired or hybrid organic electrolysis thermodynamic configuration (required when mode === "paired_organic"). */
  readonly pairedOrganicConditions?: PairedOrganicReversiblePotentialInput;

  /** Shorthand direct anode activation overpotential eta_an in V (>= 0). */
  readonly anodeKineticOverpotentialV?: number;
  /** Shorthand direct cathode activation overpotential eta_cat in V (signed <= 0 or magnitude >= 0). */
  readonly cathodeKineticOverpotentialV?: number;
  /** Rich anode kinetic model (direct, Tafel, arcsinh_bv, or general_bv). */
  readonly anodeKinetics?: HalfCellKineticInput;
  /** Rich cathode kinetic model (direct, Tafel, arcsinh_bv, or general_bv). */
  readonly cathodeKinetics?: HalfCellKineticInput;

  /** Shorthand lumped cell ASR / HFR in Ohm cm^2 (>= 0). */
  readonly asrOhmCm2?: number;
  /** Detailed membrane + electrolyte + contact ASR breakdown specification. */
  readonly asrSpec?: AsrSpecificationInput;

  /** Shorthand direct lumped concentration / mass-transport overpotential eta_mt in V (>= 0). */
  readonly massTransportOverpotentialV?: number;
  /** Detailed anode/cathode mass-transport or limiting-current specification. */
  readonly massTransport?: MassTransportInput;

  /**
   * Optional experimentally measured cell voltage V_cell in V.
   * - When mass-transport overpotential is NOT explicitly specified, eta_mt is extracted as
   *   the experimental residual: V_cell - (E_rev + eta_an + |eta_cat| + j * ASR).
   * - When mass-transport IS explicitly specified, V_cell is compared against the modeled sum
   *   and reported via unaccountedResidualV.
   */
  readonly measuredCellVoltageV?: number;

  /** Primary product specification (defaults to H2: M = 2.01588 g/mol, n = 2, FE = 1.0). */
  readonly primaryProduct?: ProductSpecInput;
  /** Shorthand Faradaic efficiency in (0, 1] for the primary product (overrides primaryProduct.faradaicEfficiency). */
  readonly faradaicEfficiency?: number;
  /** Optional paired co-product produced simultaneously on the counter-electrode (e.g. FDCA + H2 or FDCA + BHMF). */
  readonly coProduct?: Required<Pick<ProductSpecInput, "name" | "molarMassGPerMol" | "electronsPerMolecule">> &
    Pick<ProductSpecInput, "faradaicEfficiency" | "isGaseousProduct">;
}

export interface VoltageLossShares {
  readonly reversible: number;
  readonly anodeKinetic: number;
  readonly cathodeKinetic: number;
  readonly totalKinetic: number;
  readonly ohmic: number;
  readonly massTransport: number;
}

export interface OverpotentialLossShares {
  readonly anodeKinetic: number;
  readonly cathodeKinetic: number;
  readonly totalKinetic: number;
  readonly ohmic: number;
  readonly massTransport: number;
}

export interface PairedCoProductionMetrics {
  readonly coProduct: ProductSpecificEnergyMetrics;
  /** Combined electrical energy per total kg of (primary + co-product) simultaneously synthesized: 1 / (1/W_1 + 1/W_2). */
  readonly combinedPairedSpecificEnergyKwhPerKg: number;
  /** Combined Faradaic electron utilization FE_primary + FE_coProduct (up to 2.0 = 200% in paired electrolysis). */
  readonly totalFaradaicUtilization: number;
}

export interface ElectrolyzerVoltageBreakdownResult {
  readonly mode: ElectrolyzerMode;
  readonly temperatureK: number;
  readonly currentDensityACm2: number;
  readonly currentDensityMaPerCm2: number;

  // Core voltage decomposition: V_cell = E_rev(T,P) + (eta_an + |eta_cat|) + j*ASR + eta_mt
  readonly cellVoltageV: number;
  readonly irFreeCellVoltageV: number;
  readonly reversiblePotentialV: number;
  readonly anodeKineticOverpotentialV: number;
  readonly cathodeKineticOverpotentialSignedV: number;
  readonly absCathodeKineticOverpotentialV: number;
  readonly totalKineticOverpotentialV: number;
  readonly asrOhmCm2: number;
  readonly asrBreakdown: AsrBreakdownResult;
  readonly ohmicOverpotentialV: number;
  readonly anodeMassTransportOverpotentialV: number;
  readonly absCathodeMassTransportOverpotentialV: number;
  readonly massTransportOverpotentialV: number;
  readonly massTransportSource: "direct" | "limiting_current" | "measured_residual" | "zero_default";
  readonly totalOverpotentialV: number;
  readonly unaccountedResidualV: number;

  // Fractional shares
  readonly voltageShares: VoltageLossShares;
  readonly overpotentialShares: OverpotentialLossShares;

  // Benchmark potentials & efficiencies
  readonly hhvBenchmarkVoltageV: number;
  readonly lhvBenchmarkVoltageV: number;
  readonly thermoneutralVoltageAtTempV: number;
  readonly reversibleVoltageEfficiency: number;
  readonly reversibleVoltageEfficiencyPercent: number;
  readonly hhvVoltageEfficiency: number;
  readonly hhvVoltageEfficiencyPercent: number;
  readonly lhvVoltageEfficiency: number;
  readonly lhvVoltageEfficiencyPercent: number;
  readonly thermoneutralVoltageEfficiency: number;
  readonly gibbsEnergyEfficiency: number;
  readonly hhvEnergyEfficiency: number;
  readonly lhvEnergyEfficiency: number;

  // Specific energy & production metrics
  readonly specificEnergyKwhPerKg: number;
  readonly specificEnergyKwhPerKmol: number;
  readonly specificEnergyKwhPerNm3Gas: number | null;
  readonly primaryProduct: ProductSpecificEnergyMetrics;
  readonly pairedSystem: PairedCoProductionMetrics | null;

  // Thermal & power densities
  readonly powerDensityWPerCm2: number;
  /** Net waste heat flux j * (V_cell - E_tn(T)) in W cm^-2 (>0 exothermic, <0 endothermic). */
  readonly netThermalHeatFluxWPerCm2: number;
}

function resolveCurrentDensityACm2(
  currentDensityACm2: number | undefined,
  currentDensityMaPerCm2: number | undefined,
): number {
  if (currentDensityACm2 !== undefined && currentDensityMaPerCm2 !== undefined) {
    if (Math.abs(currentDensityACm2 - currentDensityMaPerCm2 * 1e-3) > 1e-9) {
      throw new Error(
        `Conflicting currentDensityACm2 (${currentDensityACm2}) and currentDensityMaPerCm2 (${currentDensityMaPerCm2}).`,
      );
    }
    if (!Number.isFinite(currentDensityACm2) || currentDensityACm2 < 0) {
      throw new Error("Operating current density must be a non-negative finite number.");
    }
    return currentDensityACm2;
  }
  if (currentDensityACm2 !== undefined) {
    if (!Number.isFinite(currentDensityACm2) || currentDensityACm2 < 0) {
      throw new Error("currentDensityACm2 must be a non-negative finite number.");
    }
    return currentDensityACm2;
  }
  if (currentDensityMaPerCm2 !== undefined) {
    if (!Number.isFinite(currentDensityMaPerCm2) || currentDensityMaPerCm2 < 0) {
      throw new Error("currentDensityMaPerCm2 must be a non-negative finite number.");
    }
    return currentDensityMaPerCm2 * 1e-3;
  }
  throw new Error("Either currentDensityACm2 or currentDensityMaPerCm2 must be provided.");
}

/**
 * Decomposes water or paired organic electrolyzer operating voltage V_cell into
 * E_rev(T, P), kinetic (eta_an + |eta_cat|), ohmic (j * ASR), and mass-transport (eta_mt),
 * computing HHV/LHV voltage & energy efficiencies and kWh/kg specific energy.
 */
export function computeElectrolyzerVoltageBreakdown(
  input: ElectrolyzerVoltageBreakdownInput,
): ElectrolyzerVoltageBreakdownResult {
  const jACm2 = resolveCurrentDensityACm2(
    input.currentDensityACm2,
    input.currentDensityMaPerCm2,
  );

  const mode: ElectrolyzerMode =
    input.mode ?? (input.pairedOrganicConditions ? "paired_organic" : "water");

  let temperatureK: number;
  let reversiblePotentialV: number;
  let thermoneutralVoltageAtTempV: number;
  let hhvBenchmarkVoltageV: number;
  let lhvBenchmarkVoltageV: number;

  if (mode === "water") {
    const waterThermo = computeWaterReversiblePotential(input.waterConditions);
    temperatureK = waterThermo.temperatureK;
    reversiblePotentialV = waterThermo.reversiblePotentialV;
    thermoneutralVoltageAtTempV = waterThermo.thermoneutralPotentialAtTempV;
    hhvBenchmarkVoltageV = WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V;
    lhvBenchmarkVoltageV = WATER_STANDARD_LHV_POTENTIAL_V;
  } else {
    if (!input.pairedOrganicConditions) {
      throw new Error(
        'Electrolyzer mode "paired_organic" requires pairedOrganicConditions.',
      );
    }
    const organicThermo = computePairedOrganicReversiblePotential(
      input.pairedOrganicConditions,
    );
    temperatureK = organicThermo.temperatureK;
    reversiblePotentialV = organicThermo.reversiblePotentialV;
    thermoneutralVoltageAtTempV = organicThermo.thermoneutralPotentialAtTempV;
    hhvBenchmarkVoltageV = organicThermo.hhvBenchmarkVoltageV;
    lhvBenchmarkVoltageV = organicThermo.lhvBenchmarkVoltageV;
  }

  // 1. Anode & Cathode Kinetic Overpotentials
  const anodeKineticSpec: HalfCellKineticInput =
    input.anodeKinetics ?? {
      kind: "direct",
      overpotentialV: input.anodeKineticOverpotentialV ?? 0,
    };
  const cathodeKineticSpec: HalfCellKineticInput =
    input.cathodeKinetics ?? {
      kind: "direct",
      overpotentialV: input.cathodeKineticOverpotentialV ?? 0,
    };

  const anodeKin = computeKineticOverpotential(
    anodeKineticSpec,
    "anode",
    jACm2,
    temperatureK,
  );
  const cathodeKin = computeKineticOverpotential(
    cathodeKineticSpec,
    "cathode",
    jACm2,
    temperatureK,
  );
  const anodeKineticOverpotentialV = anodeKin.magnitudeV;
  const absCathodeKineticOverpotentialV = cathodeKin.magnitudeV;
  const cathodeKineticOverpotentialSignedV = cathodeKin.signedV;
  const totalKineticOverpotentialV =
    anodeKineticOverpotentialV + absCathodeKineticOverpotentialV;

  // 2. Ohmic Overpotential: j * ASR
  const mergedAsrInput: AsrSpecificationInput = input.asrSpec
    ? input.asrOhmCm2 !== undefined && input.asrSpec.asrOhmCm2 === undefined
      ? { ...input.asrSpec, asrOhmCm2: input.asrOhmCm2 }
      : input.asrSpec
    : { asrOhmCm2: input.asrOhmCm2 ?? 0 };
  const asrBreakdown = computeAreaSpecificResistance(mergedAsrInput);
  const asrOhmCm2 = asrBreakdown.totalAsrOhmCm2;
  const ohmicOverpotentialV = jACm2 * asrOhmCm2;

  // 3. Concentration / Mass-Transport Overpotential (forward or measured residual)
  const hasExplicitMt =
    input.massTransportOverpotentialV !== undefined || input.massTransport !== undefined;
  const mergedMtInput: MassTransportInput | undefined = hasExplicitMt
    ? input.massTransport
      ? input.massTransportOverpotentialV !== undefined &&
        input.massTransport.massTransportOverpotentialV === undefined
        ? { ...input.massTransport, massTransportOverpotentialV: input.massTransportOverpotentialV }
        : input.massTransport
      : { massTransportOverpotentialV: input.massTransportOverpotentialV }
    : undefined;

  let anodeMassTransportOverpotentialV = 0;
  let absCathodeMassTransportOverpotentialV = 0;
  let massTransportOverpotentialV = 0;
  let massTransportSource: ElectrolyzerVoltageBreakdownResult["massTransportSource"] =
    "zero_default";
  let cellVoltageV: number;
  let unaccountedResidualV = 0;

  if (input.measuredCellVoltageV !== undefined) {
    if (!Number.isFinite(input.measuredCellVoltageV) || input.measuredCellVoltageV <= 0) {
      throw new Error("measuredCellVoltageV must be a positive finite number.");
    }
    if (!hasExplicitMt) {
      const residualMt =
        input.measuredCellVoltageV -
        (reversiblePotentialV + totalKineticOverpotentialV + ohmicOverpotentialV);
      if (residualMt < -1e-6) {
        throw new Error(
          `measuredCellVoltageV (${input.measuredCellVoltageV} V) is smaller than ` +
            `E_rev + eta_kin + j*ASR (${(reversiblePotentialV + totalKineticOverpotentialV + ohmicOverpotentialV).toFixed(6)} V).`,
        );
      }
      massTransportOverpotentialV = Math.max(0, residualMt);
      anodeMassTransportOverpotentialV = massTransportOverpotentialV;
      absCathodeMassTransportOverpotentialV = 0;
      massTransportSource = "measured_residual";
      cellVoltageV = input.measuredCellVoltageV;
    } else {
      const mtRes = computeMassTransportOverpotential(mergedMtInput, jACm2, temperatureK);
      anodeMassTransportOverpotentialV = mtRes.anodeMassTransportOverpotentialV;
      absCathodeMassTransportOverpotentialV = mtRes.absCathodeMassTransportOverpotentialV;
      massTransportOverpotentialV = mtRes.totalMassTransportOverpotentialV;
      massTransportSource = mtRes.source;
      const modeledSum =
        reversiblePotentialV +
        totalKineticOverpotentialV +
        ohmicOverpotentialV +
        massTransportOverpotentialV;
      cellVoltageV = input.measuredCellVoltageV;
      unaccountedResidualV = input.measuredCellVoltageV - modeledSum;
    }
  } else {
    const mtRes = computeMassTransportOverpotential(mergedMtInput, jACm2, temperatureK);
    anodeMassTransportOverpotentialV = mtRes.anodeMassTransportOverpotentialV;
    absCathodeMassTransportOverpotentialV = mtRes.absCathodeMassTransportOverpotentialV;
    massTransportOverpotentialV = mtRes.totalMassTransportOverpotentialV;
    massTransportSource = mtRes.source;
    cellVoltageV =
      reversiblePotentialV +
      totalKineticOverpotentialV +
      ohmicOverpotentialV +
      massTransportOverpotentialV;
  }

  if (cellVoltageV <= 0) {
    throw new Error(`Computed cellVoltageV (${cellVoltageV} V) must be strictly positive.`);
  }

  const totalOverpotentialV =
    totalKineticOverpotentialV + ohmicOverpotentialV + massTransportOverpotentialV;
  const irFreeCellVoltageV = cellVoltageV - ohmicOverpotentialV;

  const voltageShares: VoltageLossShares = {
    reversible: reversiblePotentialV / cellVoltageV,
    anodeKinetic: anodeKineticOverpotentialV / cellVoltageV,
    cathodeKinetic: absCathodeKineticOverpotentialV / cellVoltageV,
    totalKinetic: totalKineticOverpotentialV / cellVoltageV,
    ohmic: ohmicOverpotentialV / cellVoltageV,
    massTransport: massTransportOverpotentialV / cellVoltageV,
  };

  const overpotentialShares: OverpotentialLossShares =
    totalOverpotentialV > 0
      ? {
          anodeKinetic: anodeKineticOverpotentialV / totalOverpotentialV,
          cathodeKinetic: absCathodeKineticOverpotentialV / totalOverpotentialV,
          totalKinetic: totalKineticOverpotentialV / totalOverpotentialV,
          ohmic: ohmicOverpotentialV / totalOverpotentialV,
          massTransport: massTransportOverpotentialV / totalOverpotentialV,
        }
      : {
          anodeKinetic: 0,
          cathodeKinetic: 0,
          totalKinetic: 0,
          ohmic: 0,
          massTransport: 0,
        };

  // 4. Primary Product & Optional Paired Co-Product Specific Energy
  const primarySpec: ProductSpecInput = {
    ...input.primaryProduct,
    faradaicEfficiency:
      input.faradaicEfficiency ?? input.primaryProduct?.faradaicEfficiency ?? 1.0,
  };
  const primaryProduct = computeProductSpecificEnergy(cellVoltageV, jACm2, primarySpec);

  let pairedSystem: PairedCoProductionMetrics | null = null;
  if (input.coProduct) {
    const coProductMetrics = computeProductSpecificEnergy(
      cellVoltageV,
      jACm2,
      input.coProduct,
    );
    const combinedPairedSpecificEnergyKwhPerKg =
      1 /
      (1 / primaryProduct.specificEnergyKwhPerKg +
        1 / coProductMetrics.specificEnergyKwhPerKg);
    pairedSystem = {
      coProduct: coProductMetrics,
      combinedPairedSpecificEnergyKwhPerKg,
      totalFaradaicUtilization:
        primaryProduct.faradaicEfficiency + coProductMetrics.faradaicEfficiency,
    };
  }

  // 5. Voltage & Faradaic Energy Efficiencies
  const reversibleVoltageEfficiency = reversiblePotentialV / cellVoltageV;
  const hhvVoltageEfficiency = hhvBenchmarkVoltageV / cellVoltageV;
  const lhvVoltageEfficiency = lhvBenchmarkVoltageV / cellVoltageV;
  const thermoneutralVoltageEfficiency = thermoneutralVoltageAtTempV / cellVoltageV;

  const fe = primaryProduct.faradaicEfficiency;
  const gibbsEnergyEfficiency = fe * reversibleVoltageEfficiency;
  const hhvEnergyEfficiency = fe * hhvVoltageEfficiency;
  const lhvEnergyEfficiency = fe * lhvVoltageEfficiency;

  const powerDensityWPerCm2 = jACm2 * cellVoltageV;
  const netThermalHeatFluxWPerCm2 = jACm2 * (cellVoltageV - thermoneutralVoltageAtTempV);

  return {
    mode,
    temperatureK,
    currentDensityACm2: jACm2,
    currentDensityMaPerCm2: jACm2 * 1000,
    cellVoltageV,
    irFreeCellVoltageV,
    reversiblePotentialV,
    anodeKineticOverpotentialV,
    cathodeKineticOverpotentialSignedV,
    absCathodeKineticOverpotentialV,
    totalKineticOverpotentialV,
    asrOhmCm2,
    asrBreakdown,
    ohmicOverpotentialV,
    anodeMassTransportOverpotentialV,
    absCathodeMassTransportOverpotentialV,
    massTransportOverpotentialV,
    massTransportSource,
    totalOverpotentialV,
    unaccountedResidualV,
    voltageShares,
    overpotentialShares,
    hhvBenchmarkVoltageV,
    lhvBenchmarkVoltageV,
    thermoneutralVoltageAtTempV,
    reversibleVoltageEfficiency,
    reversibleVoltageEfficiencyPercent: reversibleVoltageEfficiency * 100,
    hhvVoltageEfficiency,
    hhvVoltageEfficiencyPercent: hhvVoltageEfficiency * 100,
    lhvVoltageEfficiency,
    lhvVoltageEfficiencyPercent: lhvVoltageEfficiency * 100,
    thermoneutralVoltageEfficiency,
    gibbsEnergyEfficiency,
    hhvEnergyEfficiency,
    lhvEnergyEfficiency,
    specificEnergyKwhPerKg: primaryProduct.specificEnergyKwhPerKg,
    specificEnergyKwhPerKmol: primaryProduct.specificEnergyKwhPerKmol,
    specificEnergyKwhPerNm3Gas: primaryProduct.specificEnergyKwhPerNm3Gas,
    primaryProduct,
    pairedSystem,
    powerDensityWPerCm2,
    netThermalHeatFluxWPerCm2,
  };
}

// ============================================================================
// 6. Experimental Polarization Curve Loss Breakdown (HFR + Tafel Extrapolation)
// ============================================================================

export interface ElectrolyzerPolarizationSample {
  readonly currentDensityACm2: number;
  readonly cellVoltageV: number;
  /** Per-point EIS high-frequency resistance (HFR) in Ohm cm^2; falls back to defaultAsrOhmCm2. */
  readonly asrOhmCm2?: number;
}

export interface PolarizationCurveBreakdownInput {
  readonly mode?: ElectrolyzerMode;
  readonly points: ReadonlyArray<ElectrolyzerPolarizationSample>;
  /** Default ASR / HFR in Ohm cm^2 when per-point asrOhmCm2 is omitted (required if any point omits asrOhmCm2). */
  readonly defaultAsrOhmCm2?: number;
  readonly waterConditions?: WaterReversiblePotentialInput;
  readonly pairedOrganicConditions?: PairedOrganicReversiblePotentialInput;
  /**
   * Low-current kinetic Tafel regression window [j_min, j_max] in A cm^-2 where mass-transport
   * losses are negligible (defaults to [0.005, 0.10] A cm^-2).
   */
  readonly kineticFitWindowACm2?: readonly [number, number];
  readonly primaryProduct?: ProductSpecInput;
  readonly faradaicEfficiency?: number;
}

export interface DecomposedPolarizationPoint {
  readonly currentDensityACm2: number;
  readonly cellVoltageV: number;
  readonly irFreeCellVoltageV: number;
  readonly reversiblePotentialV: number;
  readonly kineticOverpotentialV: number;
  readonly ohmicOverpotentialV: number;
  readonly massTransportOverpotentialV: number;
  readonly rawMassTransportOverpotentialV: number;
  readonly hhvVoltageEfficiency: number;
  readonly lhvVoltageEfficiency: number;
  readonly specificEnergyKwhPerKg: number;
}

export interface PolarizationCurveBreakdownResult {
  readonly mode: ElectrolyzerMode;
  readonly reversiblePotentialV: number;
  readonly kineticTafelSlopeMvPerDec: number;
  readonly effectiveExchangeCurrentACm2: number;
  readonly kineticFitRSquared: number;
  readonly kineticFitPointCount: number;
  readonly decomposedPoints: ReadonlyArray<DecomposedPolarizationPoint>;
}

/**
 * Decomposes a full experimental electrolyzer polarization curve (j, V_cell, HFR) into
 * reversible, Tafel-extrapolated kinetic, ohmic (j * HFR), and high-j mass-transport losses.
 */
export function decomposeElectrolyzerPolarizationCurve(
  input: PolarizationCurveBreakdownInput,
): PolarizationCurveBreakdownResult {
  if (input.points.length < 2) {
    throw new Error("Polarization curve decomposition requires at least 2 data points.");
  }

  const mode: ElectrolyzerMode =
    input.mode ?? (input.pairedOrganicConditions ? "paired_organic" : "water");

  let reversiblePotentialV: number;
  let hhvBenchmarkVoltageV: number;
  let lhvBenchmarkVoltageV: number;

  if (mode === "water") {
    const wt = computeWaterReversiblePotential(input.waterConditions);
    reversiblePotentialV = wt.reversiblePotentialV;
    hhvBenchmarkVoltageV = WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V;
    lhvBenchmarkVoltageV = WATER_STANDARD_LHV_POTENTIAL_V;
  } else {
    if (!input.pairedOrganicConditions) {
      throw new Error(
        'Polarization curve mode "paired_organic" requires pairedOrganicConditions.',
      );
    }
    const ot = computePairedOrganicReversiblePotential(input.pairedOrganicConditions);
    reversiblePotentialV = ot.reversiblePotentialV;
    hhvBenchmarkVoltageV = ot.hhvBenchmarkVoltageV;
    lhvBenchmarkVoltageV = ot.lhvBenchmarkVoltageV;
  }

  const [jMinFit, jMaxFit] = input.kineticFitWindowACm2 ?? [0.005, 0.1];
  if (!Number.isFinite(jMinFit) || !Number.isFinite(jMaxFit) || jMinFit <= 0 || jMaxFit <= jMinFit) {
    throw new Error("kineticFitWindowACm2 must be [jMin, jMax] with 0 < jMin < jMax.");
  }

  const xsLogJ: number[] = [];
  const ysEtaIrFree: number[] = [];

  const sortedPoints = [...input.points].sort(
    (a, b) => a.currentDensityACm2 - b.currentDensityACm2,
  );

  for (const pt of sortedPoints) {
    if (!Number.isFinite(pt.currentDensityACm2) || pt.currentDensityACm2 < 0) {
      throw new Error("All polarization points must have non-negative finite currentDensityACm2.");
    }
    if (!Number.isFinite(pt.cellVoltageV) || pt.cellVoltageV <= 0) {
      throw new Error("All polarization points must have positive finite cellVoltageV.");
    }
    const asr = pt.asrOhmCm2 ?? input.defaultAsrOhmCm2;
    if (asr === undefined || !Number.isFinite(asr) || asr < 0) {
      throw new Error(
        "Each polarization point requires a non-negative finite asrOhmCm2 or defaultAsrOhmCm2.",
      );
    }
    if (pt.currentDensityACm2 >= jMinFit - 1e-12 && pt.currentDensityACm2 <= jMaxFit + 1e-12) {
      const etaIrFree = pt.cellVoltageV - pt.currentDensityACm2 * asr - reversiblePotentialV;
      if (etaIrFree > 0) {
        xsLogJ.push(Math.log10(pt.currentDensityACm2));
        ysEtaIrFree.push(etaIrFree);
      }
    }
  }

  if (xsLogJ.length < 2) {
    throw new Error(
      `At least 2 active points with V_iR_free > E_rev are required inside kineticFitWindowACm2 [${jMinFit}, ${jMaxFit}].`,
    );
  }

  const n = xsLogJ.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xsLogJ[i];
    sumY += ysEtaIrFree[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xsLogJ[i] - meanX;
    const dy = ysEtaIrFree[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0) {
    throw new Error("Kinetic fit window points must have at least 2 distinct current densities.");
  }

  const slopeVPerDec = sxy / sxx;
  if (slopeVPerDec <= 0) {
    throw new Error("Fitted iR-free kinetic Tafel slope must be positive.");
  }
  const interceptV = meanY - slopeVPerDec * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const res = ysEtaIrFree[i] - (interceptV + slopeVPerDec * xsLogJ[i]);
    ssRes += res * res;
  }
  const kineticFitRSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;

  const effectiveExchangeCurrentACm2 = Math.pow(10, -interceptV / slopeVPerDec);
  const kineticTafelSlopeMvPerDec = slopeVPerDec * 1000;

  const primarySpec: ProductSpecInput = {
    ...input.primaryProduct,
    faradaicEfficiency:
      input.faradaicEfficiency ?? input.primaryProduct?.faradaicEfficiency ?? 1.0,
  };

  const decomposedPoints: DecomposedPolarizationPoint[] = sortedPoints.map((pt) => {
    const asr = (pt.asrOhmCm2 ?? input.defaultAsrOhmCm2) as number;
    const ohmicOverpotentialV = pt.currentDensityACm2 * asr;
    const irFreeCellVoltageV = pt.cellVoltageV - ohmicOverpotentialV;
    const kineticOverpotentialV =
      pt.currentDensityACm2 > 0
        ? Math.max(0, interceptV + slopeVPerDec * Math.log10(pt.currentDensityACm2))
        : 0;
    const rawMassTransportOverpotentialV =
      irFreeCellVoltageV - reversiblePotentialV - kineticOverpotentialV;
    const massTransportOverpotentialV = Math.max(0, rawMassTransportOverpotentialV);
    const prodMetrics = computeProductSpecificEnergy(
      pt.cellVoltageV,
      pt.currentDensityACm2,
      primarySpec,
    );

    return {
      currentDensityACm2: pt.currentDensityACm2,
      cellVoltageV: pt.cellVoltageV,
      irFreeCellVoltageV,
      reversiblePotentialV,
      kineticOverpotentialV,
      ohmicOverpotentialV,
      massTransportOverpotentialV,
      rawMassTransportOverpotentialV,
      hhvVoltageEfficiency: hhvBenchmarkVoltageV / pt.cellVoltageV,
      lhvVoltageEfficiency: lhvBenchmarkVoltageV / pt.cellVoltageV,
      specificEnergyKwhPerKg: prodMetrics.specificEnergyKwhPerKg,
    };
  });

  return {
    mode,
    reversiblePotentialV,
    kineticTafelSlopeMvPerDec,
    effectiveExchangeCurrentACm2,
    kineticFitRSquared,
    kineticFitPointCount: n,
    decomposedPoints,
  };
}
