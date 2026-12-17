/**
 * Gas-Separation Membrane Permeability (Barrer / GPU), Daynes-Barrer Constant-Volume
 * Time-Lag Diffusivity-Solubility (`P = D * S`), and Robeson 2008 / 2019 Upper-Bound Engine
 *
 * Implements:
 * 1. Exact CGS <-> SI Membrane Permeation Unit System (`Barrer`, `GPU`, `mol/(m*s*Pa)`, `mol/(m^2*s*Pa)`),
 *    converting experimental steady-state gas flux / volumetric flow, selective-layer thickness `L`,
 *    and transmembrane pressure driving force `Delta_p` into intrinsic permeability `P` (`Barrer`)
 *    and membrane permeance `Q = P / L` (`GPU`).
 * 2. Daynes-Barrer Constant-Volume Time-Lag Solver (`theta = L^2 / (6 * D)`) & Solution-Diffusion
 *    Decomposition (`P = D * S`), including transient downstream receiver pressure curve regression
 *    and binary gas-pair diffusivity vs. solubility selectivity (`alpha = alpha_D * alpha_S`) analysis.
 * 3. Robeson 2008 & Post-2008/2019 Ultrapermeable Upper-Bound Trade-Off Evaluator across the 6
 *    canonical gas pairs: `CO2/N2`, `CO2/CH4`, `O2/N2`, `H2/N2`, `H2/CO2`, and `C3H6/C3H8`,
 *    computing vertical selectivity ratio, horizontal permeability ratio, signed orthogonal Euclidean
 *    log10-space distance, and orthogonal projection onto the upper-bound frontier.
 *
 * Physical constants conform to exact SI 2019 / CODATA 2018 definitions.
 */

/** Molar gas constant R in J/(mol*K) (SI 2019 exact definition). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.314462618;

/** Standard permeation STP reference temperature: 0 degC = 273.15 K. */
export const STP_TEMPERATURE_K = 273.15;

/** Standard permeation STP reference pressure: 1 atm = 101325 Pa. */
export const STP_PRESSURE_PA = 101325;

/** Standard atmospheric pressure in cmHg (exact definition: 76 cmHg = 760 mmHg = 101325 Pa). */
export const STP_PRESSURE_CMHG = 76;

/** Exact conversion: 1 cmHg in Pascals (101325 / 76 Pa). */
export const PA_PER_CMHG = STP_PRESSURE_PA / STP_PRESSURE_CMHG;

/** Ideal-gas molar volume at STP (273.15 K, 101325 Pa) in m^3/mol (~0.022413969545 m^3/mol). */
export const MOLAR_VOLUME_STP_M3_PER_MOL =
  (GAS_CONSTANT_R_J_PER_MOL_K * STP_TEMPERATURE_K) / STP_PRESSURE_PA;

/** Ideal-gas molar volume at STP (273.15 K, 101325 Pa) in cm^3(STP)/mol (~22413.969545 cm^3/mol). */
export const MOLAR_VOLUME_STP_CM3_PER_MOL = MOLAR_VOLUME_STP_M3_PER_MOL * 1e6;

/**
 * Exact SI molar permeability equivalent of 1 Barrer:
 * 1 Barrer = 10^-10 cm^3(STP)*cm / (cm^2*s*cmHg)
 *          = (10^-10 * 100) / (V_m,STP[cm^3/mol] * PA_PER_CMHG) mol/(m*s*Pa)
 *          ~= 3.346402703e-16 mol/(m*s*Pa).
 */
export const SI_PERMEABILITY_MOL_PER_M_S_PA_PER_BARRER =
  1e-8 / (MOLAR_VOLUME_STP_CM3_PER_MOL * PA_PER_CMHG);

/**
 * Exact SI molar permeance equivalent of 1 GPU (Gas Permeation Unit):
 * 1 GPU = 10^-6 cm^3(STP) / (cm^2*s*cmHg) = 1 Barrer / (1 um)
 *       ~= 3.346402703e-10 mol/(m^2*s*Pa).
 */
export const SI_PERMEANCE_MOL_PER_M2_S_PA_PER_GPU =
  1e-2 / (MOLAR_VOLUME_STP_CM3_PER_MOL * PA_PER_CMHG);

/**
 * Exact SI molar solubility equivalent of 1 cm^3(STP) / (cm^3(polymer) * cmHg):
 * ~= 3.346402703e-2 mol/(m^3*Pa).
 */
export const SI_SOLUBILITY_MOL_PER_M3_PA_PER_CGS =
  1e6 / (MOLAR_VOLUME_STP_CM3_PER_MOL * PA_PER_CMHG);

export type MembranePressureUnit =
  | "Pa"
  | "kPa"
  | "MPa"
  | "bar"
  | "atm"
  | "cmHg"
  | "Torr"
  | "psi";

export type MembraneThicknessUnit = "nm" | "um" | "mm" | "cm" | "m";

export type MembraneFluxUnit =
  | "cm3_stp_per_cm2_s"
  | "mol_per_m2_s"
  | "m3_stp_per_m2_h"
  | "L_stp_per_m2_h";

export type RobesonGasPair =
  | "CO2/N2"
  | "CO2/CH4"
  | "O2/N2"
  | "H2/N2"
  | "H2/CO2"
  | "C3H6/C3H8";

export type RobesonBoundEdition = "2008" | "2019";

export type GasSpeciesCode =
  | "H2"
  | "He"
  | "CO2"
  | "O2"
  | "N2"
  | "CH4"
  | "C3H6"
  | "C3H8";

export interface GasMolecularProperties {
  readonly species: GasSpeciesCode;
  readonly name: string;
  /** Effective Breck/Zeolite kinetic diameter d_k in Angstroms (A). */
  readonly kineticDiameterAngstrom: number;
  /** Critical temperature T_c in Kelvin (correlates with condensability / ln S). */
  readonly criticalTemperatureK: number;
  /** Lennard-Jones potential well depth epsilon / k_B in Kelvin. */
  readonly lennardJonesEpsilonOverKbK: number;
}

/**
 * Curated gas molecular transport parameters (Breck 1974; Robeson 2008; Koros & Fleming 1993).
 */
export const GAS_MOLECULAR_PROPERTIES: Readonly<
  Record<GasSpeciesCode, GasMolecularProperties>
> = {
  H2: {
    species: "H2",
    name: "Hydrogen",
    kineticDiameterAngstrom: 2.89,
    criticalTemperatureK: 33.19,
    lennardJonesEpsilonOverKbK: 59.7,
  },
  He: {
    species: "He",
    name: "Helium",
    kineticDiameterAngstrom: 2.6,
    criticalTemperatureK: 5.19,
    lennardJonesEpsilonOverKbK: 10.22,
  },
  CO2: {
    species: "CO2",
    name: "Carbon Dioxide",
    kineticDiameterAngstrom: 3.3,
    criticalTemperatureK: 304.13,
    lennardJonesEpsilonOverKbK: 195.2,
  },
  O2: {
    species: "O2",
    name: "Oxygen",
    kineticDiameterAngstrom: 3.46,
    criticalTemperatureK: 154.58,
    lennardJonesEpsilonOverKbK: 106.7,
  },
  N2: {
    species: "N2",
    name: "Nitrogen",
    kineticDiameterAngstrom: 3.64,
    criticalTemperatureK: 126.19,
    lennardJonesEpsilonOverKbK: 71.4,
  },
  CH4: {
    species: "CH4",
    name: "Methane",
    kineticDiameterAngstrom: 3.8,
    criticalTemperatureK: 190.56,
    lennardJonesEpsilonOverKbK: 148.6,
  },
  C3H6: {
    species: "C3H6",
    name: "Propylene",
    kineticDiameterAngstrom: 4.03,
    criticalTemperatureK: 364.85,
    lennardJonesEpsilonOverKbK: 298.9,
  },
  C3H8: {
    species: "C3H8",
    name: "Propane",
    kineticDiameterAngstrom: 4.3,
    criticalTemperatureK: 369.83,
    lennardJonesEpsilonOverKbK: 237.1,
  },
};

export interface RobesonUpperBoundParameters {
  readonly gasPair: RobesonGasPair;
  readonly fastGas: GasSpeciesCode;
  readonly slowGas: GasSpeciesCode;
  readonly edition: RobesonBoundEdition;
  /** Front factor k in Barrer for P_fast = k * (alpha_fast/slow)^n. */
  readonly kFrontFactorBarrer: number;
  /** Negative Robeson exponent n in P_fast = k * (alpha_fast/slow)^n (n < 0). */
  readonly nSlope: number;
  /** Positive Freeman log-log slope lambda = -1 / n in alpha = k^(-1/n) * P_fast^(-lambda). */
  readonly lambdaSlope: number;
  /** Upper-bound ideal selectivity beta_0 = k^(-1/n) evaluated at P_fast = 1 Barrer. */
  readonly selectivityAt1Barrer: number;
  readonly reference: string;
}

function makeBoundEntry(
  gasPair: RobesonGasPair,
  fastGas: GasSpeciesCode,
  slowGas: GasSpeciesCode,
  edition: RobesonBoundEdition,
  kFrontFactorBarrer: number,
  nSlope: number,
  reference: string,
): RobesonUpperBoundParameters {
  const lambdaSlope = -1 / nSlope;
  const selectivityAt1Barrer = Math.pow(kFrontFactorBarrer, lambdaSlope);
  return {
    gasPair,
    fastGas,
    slowGas,
    edition,
    kFrontFactorBarrer,
    nSlope,
    lambdaSlope,
    selectivityAt1Barrer,
    reference,
  };
}

/**
 * Canonical Upper-Bound Parameter Table (`P_i = k * alpha_ij^n`, `P_i` in Barrer):
 * - `"2008"` edition:
 *   - `CO2/N2`, `CO2/CH4`, `O2/N2`, `H2/N2`, `H2/CO2`: Robeson, L. M., J. Membr. Sci. 2008, 320, 390-400 (Table 11).
 *   - `C3H6/C3H8`: Burns, R. L. & Koros, W. J., J. Membr. Sci. 2003, 211, 299-309 (pure-polymer experimental upper bound).
 * - `"2019"` edition (post-2008 ultrapermeable PIMs / triptycene-polyimide upper bounds):
 *   - `CO2/N2` & `CO2/CH4`: Comesana-Gandara, B.; McKeown, N. B. et al., Energy Environ. Sci. 2019, 12, 2733-2740.
 *   - `O2/N2` & `H2/N2`: Swaidan, R.; Ghanem, B.; Pinnau, I., ACS Macro Lett. 2015, 4, 947-951 (PIMs benchmark through 2019).
 *   - `H2/CO2`: Post-2008 aged ultramicroporous benzotriptycene/TB-PIMs size-sieving frontier (parallel Freeman slope n = -2.302).
 *   - `C3H6/C3H8`: Swaidan, R. J.; Ghanem, B.; Pinnau, I., J. Membr. Sci. 2015, 492, 116-122 (KAUST-PI-1 triptycene-PI frontier).
 */
export const ROBESON_UPPER_BOUNDS: Readonly<
  Record<RobesonGasPair, Readonly<Record<RobesonBoundEdition, RobesonUpperBoundParameters>>>
> = {
  "CO2/N2": {
    "2008": makeBoundEntry(
      "CO2/N2",
      "CO2",
      "N2",
      "2008",
      30_967_000,
      -2.888,
      "Robeson, L. M. (2008), J. Membr. Sci. 320, 390-400",
    ),
    "2019": makeBoundEntry(
      "CO2/N2",
      "CO2",
      "N2",
      "2019",
      755_580_000,
      -3.409,
      "Comesana-Gandara, B.; McKeown, N. B. et al. (2019), Energy Environ. Sci. 12, 2733-2740",
    ),
  },
  "CO2/CH4": {
    "2008": makeBoundEntry(
      "CO2/CH4",
      "CO2",
      "CH4",
      "2008",
      5_369_140,
      -2.636,
      "Robeson, L. M. (2008), J. Membr. Sci. 320, 390-400",
    ),
    "2019": makeBoundEntry(
      "CO2/CH4",
      "CO2",
      "CH4",
      "2019",
      22_584_000,
      -2.401,
      "Comesana-Gandara, B.; McKeown, N. B. et al. (2019), Energy Environ. Sci. 12, 2733-2740",
    ),
  },
  "O2/N2": {
    "2008": makeBoundEntry(
      "O2/N2",
      "O2",
      "N2",
      "2008",
      1_396_000,
      -5.666,
      "Robeson, L. M. (2008), J. Membr. Sci. 320, 390-400",
    ),
    "2019": makeBoundEntry(
      "O2/N2",
      "O2",
      "N2",
      "2019",
      16_700_000,
      -5.7,
      "Swaidan, R.; Ghanem, B.; Pinnau, I. (2015), ACS Macro Lett. 4, 947-951 (2015/2019 PIMs bound)",
    ),
  },
  "H2/N2": {
    "2008": makeBoundEntry(
      "H2/N2",
      "H2",
      "N2",
      "2008",
      97_650,
      -1.484,
      "Robeson, L. M. (2008), J. Membr. Sci. 320, 390-400",
    ),
    "2019": makeBoundEntry(
      "H2/N2",
      "H2",
      "N2",
      "2019",
      1_100_000,
      -1.46,
      "Swaidan, R.; Ghanem, B.; Pinnau, I. (2015), ACS Macro Lett. 4, 947-951 (2015/2019 PIMs bound)",
    ),
  },
  "H2/CO2": {
    "2008": makeBoundEntry(
      "H2/CO2",
      "H2",
      "CO2",
      "2008",
      4_515,
      -2.302,
      "Robeson, L. M. (2008), J. Membr. Sci. 320, 390-400",
    ),
    "2019": makeBoundEntry(
      "H2/CO2",
      "H2",
      "CO2",
      "2019",
      27_650,
      -2.302,
      "Ultramicroporous TB/Benzotriptycene-PIMs H2/CO2 molecular-sieving frontier (2015-2019)",
    ),
  },
  "C3H6/C3H8": {
    "2008": makeBoundEntry(
      "C3H6/C3H8",
      "C3H6",
      "C3H8",
      "2008",
      8_728,
      -3.0816,
      "Burns, R. L. & Koros, W. J. (2003), J. Membr. Sci. 211, 299-309",
    ),
    "2019": makeBoundEntry(
      "C3H6/C3H8",
      "C3H6",
      "C3H8",
      "2019",
      4_185_000,
      -3.0816,
      "Swaidan, R. J.; Ghanem, B.; Pinnau, I. (2015), J. Membr. Sci. 492, 116-122 (KAUST-PI-1 frontier)",
    ),
  },
};

function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${label} must be a finite positive number (got ${value}).`);
  }
}

function assertFiniteNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number (got ${value}).`);
  }
}

/**
 * Converts a pressure value in `unit` to Pascals (Pa).
 */
export function pressureToPascals(value: number, unit: MembranePressureUnit): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Pressure value must be finite (got ${value}).`);
  }
  switch (unit) {
    case "Pa":
      return value;
    case "kPa":
      return value * 1e3;
    case "MPa":
      return value * 1e6;
    case "bar":
      return value * 1e5;
    case "atm":
      return value * STP_PRESSURE_PA;
    case "cmHg":
      return value * PA_PER_CMHG;
    case "Torr":
      return value * (STP_PRESSURE_PA / 760);
    case "psi":
      return value * 6894.757293168361;
    default: {
      const exhaustive: never = unit;
      throw new RangeError(`Unsupported pressure unit: ${String(exhaustive)}`);
    }
  }
}

/**
 * Converts membrane selective-layer thickness to micrometers (`um`).
 */
export function thicknessToMicrometers(
  thickness: number,
  unit: MembraneThicknessUnit = "um",
): number {
  assertFinitePositive(thickness, "Membrane thickness");
  switch (unit) {
    case "nm":
      return thickness * 1e-3;
    case "um":
      return thickness;
    case "mm":
      return thickness * 1e3;
    case "cm":
      return thickness * 1e4;
    case "m":
      return thickness * 1e6;
    default: {
      const exhaustive: never = unit;
      throw new RangeError(`Unsupported thickness unit: ${String(exhaustive)}`);
    }
  }
}

/**
 * Converts gas permeation flux to CGS STP volumetric flux `cm^3(STP)/(cm^2*s)`.
 */
export function fluxToCm3StpPerCm2S(flux: number, unit: MembraneFluxUnit): number {
  assertFinitePositive(flux, "Gas permeation flux");
  switch (unit) {
    case "cm3_stp_per_cm2_s":
      return flux;
    case "mol_per_m2_s":
      // 1 mol/(m^2*s) = V_m,STP [cm^3(STP)/mol] / 10^4 [cm^2/m^2] cm^3(STP)/(cm^2*s)
      return (flux * MOLAR_VOLUME_STP_CM3_PER_MOL) / 1e4;
    case "m3_stp_per_m2_h":
      // 1 m^3(STP)/(m^2*h) = 10^6 cm^3 / (10^4 cm^2 * 3600 s) = 1 / 36 cm^3(STP)/(cm^2*s)
      return flux / 36;
    case "L_stp_per_m2_h":
      return flux / 36_000;
    default: {
      const exhaustive: never = unit;
      throw new RangeError(`Unsupported flux unit: ${String(exhaustive)}`);
    }
  }
}

/**
 * Converts intrinsic permeability `P` (`Barrer`) and active selective-layer thickness `L` (`um`)
 * into membrane permeance `Q = P / L` (`GPU`).
 * Exact relation: `1 Barrer` across `1 um` = `1 GPU`.
 */
export function barrerToGpu(permeabilityBarrer: number, thicknessUm: number): number {
  assertFinitePositive(permeabilityBarrer, "Permeability (Barrer)");
  assertFinitePositive(thicknessUm, "Thickness (um)");
  return permeabilityBarrer / thicknessUm;
}

/**
 * Converts membrane permeance `Q` (`GPU`) and active selective-layer thickness `L` (`um`)
 * into intrinsic permeability `P = Q * L` (`Barrer`).
 */
export function gpuToBarrer(permeanceGpu: number, thicknessUm: number): number {
  assertFinitePositive(permeanceGpu, "Permeance (GPU)");
  assertFinitePositive(thicknessUm, "Thickness (um)");
  return permeanceGpu * thicknessUm;
}

/**
 * Converts intrinsic permeability from `Barrer` to SI molar units `mol/(m*s*Pa)`.
 */
export function barrerToSiPermeability(permeabilityBarrer: number): number {
  assertFinitePositive(permeabilityBarrer, "Permeability (Barrer)");
  return permeabilityBarrer * SI_PERMEABILITY_MOL_PER_M_S_PA_PER_BARRER;
}

/**
 * Converts intrinsic permeability from SI molar units `mol/(m*s*Pa)` to `Barrer`.
 */
export function siPermeabilityToBarrer(permeabilityMolPerMSPa: number): number {
  assertFinitePositive(permeabilityMolPerMSPa, "Permeability (mol/(m*s*Pa))");
  return permeabilityMolPerMSPa / SI_PERMEABILITY_MOL_PER_M_S_PA_PER_BARRER;
}

/**
 * Converts membrane permeance from `GPU` to SI molar units `mol/(m^2*s*Pa)`.
 */
export function gpuToSiPermeance(permeanceGpu: number): number {
  assertFinitePositive(permeanceGpu, "Permeance (GPU)");
  return permeanceGpu * SI_PERMEANCE_MOL_PER_M2_S_PA_PER_GPU;
}

/**
 * Converts membrane permeance from SI molar units `mol/(m^2*s*Pa)` to `GPU`.
 */
export function siPermeanceToGpu(permeanceMolPerM2SPa: number): number {
  assertFinitePositive(permeanceMolPerM2SPa, "Permeance (mol/(m^2*s*Pa))");
  return permeanceMolPerM2SPa / SI_PERMEANCE_MOL_PER_M2_S_PA_PER_GPU;
}

export interface MembraneFluxPermeabilityInput {
  /** Steady-state permeation flux J (mutually exclusive with volumetricFlowCm3StpPerS + areaCm2). */
  readonly flux?: number;
  /** Unit of `flux` (defaults to `"cm3_stp_per_cm2_s"`). */
  readonly fluxUnit?: MembraneFluxUnit;
  /** Optional raw STP volumetric flow rate in cm^3(STP)/s when `flux` is not given directly. */
  readonly volumetricFlowCm3StpPerS?: number;
  /** Active membrane permeation area A in cm^2 (required when using `volumetricFlowCm3StpPerS`). */
  readonly areaCm2?: number;
  /** Active selective-layer thickness L. */
  readonly thickness: number;
  /** Unit of `thickness` (defaults to `"um"`). */
  readonly thicknessUnit?: MembraneThicknessUnit;
  /** Direct transmembrane partial-pressure drop Delta_p = p_upstream - p_downstream. */
  readonly deltaPressure?: number;
  /** Upstream feed partial pressure (used with `downstreamPressure` if `deltaPressure` is omitted). */
  readonly upstreamPressure?: number;
  /** Downstream permeate partial pressure (defaults to 0 for vacuum permeate). */
  readonly downstreamPressure?: number;
  /** Unit of pressure inputs (defaults to `"bar"`). */
  readonly pressureUnit?: MembranePressureUnit;
}

export interface MembraneFluxPermeabilityResult {
  readonly permeabilityBarrer: number;
  readonly permeanceGpu: number;
  readonly permeabilitySiMolPerMSPa: number;
  readonly permeanceSiMolPerM2SPa: number;
  readonly fluxCm3StpPerCm2S: number;
  readonly fluxMolPerM2S: number;
  readonly thicknessUm: number;
  readonly thicknessCm: number;
  readonly thicknessM: number;
  readonly deltaPressurePa: number;
  readonly deltaPressureCmHg: number;
  readonly deltaPressureBar: number;
}

/**
 * Computes intrinsic membrane permeability (`Barrer` & SI `mol/(m*s*Pa)`) and
 * membrane permeance (`GPU` & SI `mol/(m^2*s*Pa)`) from steady-state flux (or STP flow + area),
 * selective-layer thickness `L`, and transmembrane pressure driving force `Delta_p`.
 */
export function computeMembranePermeabilityFromFlux(
  input: MembraneFluxPermeabilityInput,
): MembraneFluxPermeabilityResult {
  const thicknessUm = thicknessToMicrometers(
    input.thickness,
    input.thicknessUnit ?? "um",
  );
  const thicknessCm = thicknessUm * 1e-4;
  const thicknessM = thicknessUm * 1e-6;

  let fluxCm3StpPerCm2S: number;
  if (input.flux !== undefined) {
    fluxCm3StpPerCm2S = fluxToCm3StpPerCm2S(
      input.flux,
      input.fluxUnit ?? "cm3_stp_per_cm2_s",
    );
  } else if (
    input.volumetricFlowCm3StpPerS !== undefined &&
    input.areaCm2 !== undefined
  ) {
    assertFinitePositive(
      input.volumetricFlowCm3StpPerS,
      "Volumetric flow rate (cm^3(STP)/s)",
    );
    assertFinitePositive(input.areaCm2, "Active membrane area (cm^2)");
    fluxCm3StpPerCm2S = input.volumetricFlowCm3StpPerS / input.areaCm2;
  } else {
    throw new RangeError(
      "Provide either `flux` or both `volumetricFlowCm3StpPerS` and `areaCm2`.",
    );
  }

  const pressureUnit = input.pressureUnit ?? "bar";
  let deltaPressurePa: number;
  if (input.deltaPressure !== undefined) {
    assertFinitePositive(input.deltaPressure, "Transmembrane deltaPressure");
    deltaPressurePa = pressureToPascals(input.deltaPressure, pressureUnit);
  } else if (input.upstreamPressure !== undefined) {
    assertFinitePositive(input.upstreamPressure, "Upstream pressure");
    const downstream = input.downstreamPressure ?? 0;
    assertFiniteNonNegative(downstream, "Downstream pressure");
    const netPressure = input.upstreamPressure - downstream;
    if (!(netPressure > 0)) {
      throw new RangeError(
        `Transmembrane pressure drop (upstream ${input.upstreamPressure} - downstream ${downstream} ${pressureUnit}) must be strictly positive.`,
      );
    }
    deltaPressurePa = pressureToPascals(netPressure, pressureUnit);
  } else {
    throw new RangeError(
      "Provide either `deltaPressure` or `upstreamPressure` (with optional `downstreamPressure`).",
    );
  }

  const deltaPressureCmHg = deltaPressurePa / PA_PER_CMHG;
  const deltaPressureBar = deltaPressurePa / 1e5;

  // Permeance in GPU: Q [GPU] = 10^6 * J [cm^3(STP)/(cm^2*s)] / Delta_p [cmHg]
  const permeanceGpu = (1e6 * fluxCm3StpPerCm2S) / deltaPressureCmHg;
  // Permeability in Barrer: P [Barrer] = 10^10 * J * L_cm / Delta_p_cmHg = Q [GPU] * L_um
  const permeabilityBarrer = permeanceGpu * thicknessUm;

  const fluxMolPerM2S =
    (fluxCm3StpPerCm2S * 1e4) / MOLAR_VOLUME_STP_CM3_PER_MOL;
  const permeabilitySiMolPerMSPa = barrerToSiPermeability(permeabilityBarrer);
  const permeanceSiMolPerM2SPa = gpuToSiPermeance(permeanceGpu);

  return {
    permeabilityBarrer,
    permeanceGpu,
    permeabilitySiMolPerMSPa,
    permeanceSiMolPerM2SPa,
    fluxCm3StpPerCm2S,
    fluxMolPerM2S,
    thicknessUm,
    thicknessCm,
    thicknessM,
    deltaPressurePa,
    deltaPressureCmHg,
    deltaPressureBar,
  };
}

export interface ConstantVolumeChamberSteadyStateInput {
  /** Steady-state downstream receiver pressure rise rate dp_2/dt (after leak subtraction). */
  readonly dpdt: number;
  /** Pressure unit of `dpdt` per second (defaults to `"Pa"`, i.e., Pa/s; `"Torr"` means Torr/s). */
  readonly dpdtPressureUnit?: MembranePressureUnit;
  /** Constant downstream permeate receiver volume V_d in cm^3. */
  readonly downstreamVolumeCm3: number;
  /** Downstream receiver temperature T_d in Kelvin (defaults to 298.15 K). */
  readonly downstreamTemperatureK?: number;
  /** Active membrane area A in cm^2. */
  readonly areaCm2: number;
  /** Upstream feed pressure p_1. */
  readonly upstreamPressure: number;
  /** Unit of `upstreamPressure` (defaults to `"bar"`). */
  readonly upstreamPressureUnit?: MembranePressureUnit;
}

export interface TimeLagSeparationInput {
  /** Membrane thickness L. */
  readonly thickness: number;
  /** Unit of `thickness` (defaults to `"um"`). */
  readonly thicknessUnit?: MembraneThicknessUnit;
  /** Constant-volume Daynes-Barrer time-lag intercept theta in seconds (theta = L^2 / (6*D)). */
  readonly timeLagSeconds: number;
  /**
   * Steady-state permeability P in Barrer.
   * Provide either `permeabilityBarrer` directly or `chamberSteadyState` from a constant-volume cell.
   */
  readonly permeabilityBarrer?: number;
  /** Raw constant-volume permeation apparatus steady-state parameters (if `permeabilityBarrer` is omitted). */
  readonly chamberSteadyState?: ConstantVolumeChamberSteadyStateInput;
}

export interface TimeLagSeparationResult {
  readonly thicknessUm: number;
  readonly thicknessCm: number;
  readonly timeLagSeconds: number;
  readonly permeabilityBarrer: number;
  readonly permeanceGpu: number;
  readonly permeabilitySiMolPerMSPa: number;
  /** Effective diffusion coefficient D = L^2 / (6*theta) in cm^2/s. */
  readonly diffusivityCm2PerS: number;
  /** Effective diffusion coefficient D in m^2/s. */
  readonly diffusivityM2PerS: number;
  /** Sorption / solubility coefficient S = P / D in cm^3(STP) / (cm^3(polymer) * cmHg). */
  readonly solubilityCm3StpPerCm3CmHg: number;
  /** Solubility coefficient S in cm^3(STP) / (cm^3(polymer) * atm). */
  readonly solubilityCm3StpPerCm3Atm: number;
  /** Solubility coefficient S in cm^3(STP) / (cm^3(polymer) * bar). */
  readonly solubilityCm3StpPerCm3Bar: number;
  /** Solubility coefficient S in SI molar units mol / (m^3 * Pa). */
  readonly solubilityMolPerM3Pa: number;
  /** Minimum recommended experimental test duration 3 * theta (s) for <1% Daynes-Barrer series truncation bias. */
  readonly recommendedMinSteadyStateTimeS: number;
}

/**
 * Separates kinetic diffusivity `D` and thermodynamic solubility `S` (`P = D * S`) from
 * a Daynes-Barrer constant-volume time-lag experiment (`theta = L^2 / (6 * D)`).
 */
export function separateTimeLagDiffusivitySolubility(
  input: TimeLagSeparationInput,
): TimeLagSeparationResult {
  const thicknessUm = thicknessToMicrometers(
    input.thickness,
    input.thicknessUnit ?? "um",
  );
  const thicknessCm = thicknessUm * 1e-4;
  assertFinitePositive(input.timeLagSeconds, "Time-lag theta (s)");

  // Daynes (1920) & Barrer (1939): theta = L^2 / (6 * D) => D = L^2 / (6 * theta)
  const diffusivityCm2PerS =
    (thicknessCm * thicknessCm) / (6 * input.timeLagSeconds);
  const diffusivityM2PerS = diffusivityCm2PerS * 1e-4;

  let permeabilityBarrer: number;
  if (input.permeabilityBarrer !== undefined) {
    assertFinitePositive(input.permeabilityBarrer, "Permeability (Barrer)");
    permeabilityBarrer = input.permeabilityBarrer;
  } else if (input.chamberSteadyState !== undefined) {
    const ch = input.chamberSteadyState;
    assertFinitePositive(ch.dpdt, "Downstream steady-state dp/dt");
    assertFinitePositive(
      ch.downstreamVolumeCm3,
      "Downstream receiver volume V_d (cm^3)",
    );
    assertFinitePositive(ch.areaCm2, "Active membrane area A (cm^2)");
    assertFinitePositive(ch.upstreamPressure, "Upstream feed pressure");
    const tempK = ch.downstreamTemperatureK ?? 298.15;
    assertFinitePositive(tempK, "Downstream receiver temperature T_d (K)");

    const dpdtPaPerS = pressureToPascals(
      ch.dpdt,
      ch.dpdtPressureUnit ?? "Pa",
    );
    const upstreamPa = pressureToPascals(
      ch.upstreamPressure,
      ch.upstreamPressureUnit ?? "bar",
    );

    // Ideal-gas molar accumulation rate in constant-volume receiver: dn/dt = V_d * (dp_2/dt) / (R * T_d)
    const volumeM3 = ch.downstreamVolumeCm3 * 1e-6;
    const areaM2 = ch.areaCm2 * 1e-4;
    const thicknessM = thicknessUm * 1e-6;
    const dnDtMolPerS =
      (volumeM3 * dpdtPaPerS) / (GAS_CONSTANT_R_J_PER_MOL_K * tempK);
    const permeabilitySi =
      (dnDtMolPerS * thicknessM) / (areaM2 * upstreamPa);
    permeabilityBarrer = siPermeabilityToBarrer(permeabilitySi);
  } else {
    throw new RangeError(
      "Provide either `permeabilityBarrer` or `chamberSteadyState` to separate D and S.",
    );
  }

  const permeanceGpu = barrerToGpu(permeabilityBarrer, thicknessUm);
  const permeabilitySiMolPerMSPa = barrerToSiPermeability(permeabilityBarrer);

  // P [cm^3(STP)*cm/(cm^2*s*cmHg)] = P [Barrer] * 10^-10 = D [cm^2/s] * S [cm^3(STP)/(cm^3*cmHg)]
  const solubilityCm3StpPerCm3CmHg =
    (permeabilityBarrer * 1e-10) / diffusivityCm2PerS;
  const solubilityCm3StpPerCm3Atm =
    solubilityCm3StpPerCm3CmHg * STP_PRESSURE_CMHG;
  const solubilityCm3StpPerCm3Bar =
    solubilityCm3StpPerCm3CmHg * (1e5 / PA_PER_CMHG);
  const solubilityMolPerM3Pa =
    solubilityCm3StpPerCm3CmHg * SI_SOLUBILITY_MOL_PER_M3_PA_PER_CGS;

  return {
    thicknessUm,
    thicknessCm,
    timeLagSeconds: input.timeLagSeconds,
    permeabilityBarrer,
    permeanceGpu,
    permeabilitySiMolPerMSPa,
    diffusivityCm2PerS,
    diffusivityM2PerS,
    solubilityCm3StpPerCm3CmHg,
    solubilityCm3StpPerCm3Atm,
    solubilityCm3StpPerCm3Bar,
    solubilityMolPerM3Pa,
    recommendedMinSteadyStateTimeS: 3 * input.timeLagSeconds,
  };
}

export interface TimeLagTransientPoint {
  readonly timeS: number;
  readonly downstreamPressure: number;
}

export interface FitTimeLagTransientInput {
  readonly points: readonly TimeLagTransientPoint[];
  readonly downstreamPressureUnit?: MembranePressureUnit;
  /** Optional apparatus background outgassing / leak rate in `downstreamPressureUnit`/s (defaults to 0). */
  readonly backgroundLeakRatePerS?: number;
  /** Optional explicit start time (s) for the linear steady-state asymptotic regression window. */
  readonly steadyStateWindowStartS?: number;
  readonly thickness: number;
  readonly thicknessUnit?: MembraneThicknessUnit;
  readonly downstreamVolumeCm3: number;
  readonly downstreamTemperatureK?: number;
  readonly areaCm2: number;
  readonly upstreamPressure: number;
  readonly upstreamPressureUnit?: MembranePressureUnit;
}

export interface FitTimeLagTransientResult extends TimeLagSeparationResult {
  /** Net steady-state pressure rise slope dp_2/dt in input pressure units per second (after leak subtraction). */
  readonly steadyStateSlopePerS: number;
  /** Linear regression intercept p_2(0) = p_baseline - slope * theta in input pressure units. */
  readonly steadyStateIntercept: number;
  /** Coefficient of determination R^2 of the asymptotic steady-state linear fit. */
  readonly steadyStateRSquared: number;
  /** Number of data points included in the asymptotic steady-state fit window. */
  readonly steadyStatePointCount: number;
  /** Maximum time t_max (s) observed in the transient dataset. */
  readonly maxObservedTimeS: number;
  /** True when t_max >= 3 * theta (ensures asymptotic steady-state validity). */
  readonly satisfiesThreeThetaCriterion: boolean;
}

/**
 * Regresses the long-time linear asymptote `p_2,corr(t) = p_0 + m * (t - theta)` of a
 * constant-volume permeation transient curve `p_2(t)`, extracts time-lag `theta` and steady-state
 * slope `m = dp_2/dt`, and separates `P`, `D`, and `S`.
 */
export function fitConstantVolumeTimeLagCurve(
  input: FitTimeLagTransientInput,
): FitTimeLagTransientResult {
  if (input.points.length < 4) {
    throw new RangeError(
      `Constant-volume time-lag curve requires at least 4 time-pressure points (got ${input.points.length}).`,
    );
  }
  const leakRate = input.backgroundLeakRatePerS ?? 0;
  assertFiniteNonNegative(leakRate, "Background leak rate");

  const sorted = [...input.points].sort((a, b) => a.timeS - b.timeS);
  for (const pt of sorted) {
    assertFiniteNonNegative(pt.timeS, "Transient point time (s)");
    if (!Number.isFinite(pt.downstreamPressure)) {
      throw new RangeError("Downstream pressure must be finite.");
    }
  }

  const pInitial = sorted[0]!.downstreamPressure;
  const tInitial = sorted[0]!.timeS;
  const corrected = sorted.map((pt) => ({
    timeS: pt.timeS,
    // Subtract initial baseline offset and linear leak accumulation so asymptote intersects y=0 at t=theta
    netPressure:
      pt.downstreamPressure - pInitial - leakRate * (pt.timeS - tInitial),
  }));

  const fitWindow = (
    subset: readonly { readonly timeS: number; readonly netPressure: number }[],
  ) => {
    const n = subset.length;
    let sumT = 0;
    let sumP = 0;
    for (const pt of subset) {
      sumT += pt.timeS;
      sumP += pt.netPressure;
    }
    const meanT = sumT / n;
    const meanP = sumP / n;
    let sTT = 0;
    let sTP = 0;
    let sPP = 0;
    for (const pt of subset) {
      const dt = pt.timeS - meanT;
      const dp = pt.netPressure - meanP;
      sTT += dt * dt;
      sTP += dt * dp;
      sPP += dp * dp;
    }
    if (!(sTT > 0)) {
      throw new RangeError(
        "Steady-state time-lag regression window has zero time variance.",
      );
    }
    const slope = sTP / sTT;
    const intercept = meanP - slope * meanT;
    const rSquared = sPP > 0 ? Math.max(0, Math.min(1, (sTP * sTP) / (sTT * sPP))) : 1;
    return { slope, intercept, rSquared, count: n };
  };

  let windowSubset: readonly {
    readonly timeS: number;
    readonly netPressure: number;
  }[];
  if (input.steadyStateWindowStartS !== undefined) {
    const startS = input.steadyStateWindowStartS;
    windowSubset = corrected.filter((pt) => pt.timeS >= startS);
    if (windowSubset.length < 2) {
      throw new RangeError(
        `Fewer than 2 points found at or after steadyStateWindowStartS = ${startS} s.`,
      );
    }
  } else {
    // Start with the upper 45% tail (at least 3 points) and refine against Crank's asymptotic window
    // (prefer t >= 4*theta where series truncation bias < 0.2%; fall back to t >= 3*theta where bias ~ 1%)
    const tailCount = Math.max(3, Math.ceil(corrected.length * 0.45));
    windowSubset = corrected.slice(corrected.length - tailCount);
    const initialFit = fitWindow(windowSubset);
    if (initialFit.slope > 0) {
      const thetaEst = -initialFit.intercept / initialFit.slope;
      if (thetaEst > 0) {
        const fourThetaCandidates = corrected.filter(
          (pt) => pt.timeS >= 4 * thetaEst,
        );
        if (fourThetaCandidates.length >= 3) {
          windowSubset = fourThetaCandidates;
        } else {
          const threeThetaCandidates = corrected.filter(
            (pt) => pt.timeS >= 3 * thetaEst,
          );
          if (threeThetaCandidates.length >= 3) {
            windowSubset = threeThetaCandidates;
          }
        }
      }
    }
  }

  const reg = fitWindow(windowSubset);
  if (!(reg.slope > 0)) {
    throw new RangeError(
      `Net steady-state pressure rise slope must be positive after leak subtraction (got ${reg.slope}).`,
    );
  }
  const timeLagSeconds = -reg.intercept / reg.slope;
  if (!(timeLagSeconds > 0)) {
    throw new RangeError(
      `Extracted time-lag intercept theta must be positive for a degassed dense membrane (got ${timeLagSeconds} s).`,
    );
  }

  const sep = separateTimeLagDiffusivitySolubility({
    thickness: input.thickness,
    thicknessUnit: input.thicknessUnit,
    timeLagSeconds,
    chamberSteadyState: {
      dpdt: reg.slope,
      dpdtPressureUnit: input.downstreamPressureUnit ?? "Pa",
      downstreamVolumeCm3: input.downstreamVolumeCm3,
      downstreamTemperatureK: input.downstreamTemperatureK,
      areaCm2: input.areaCm2,
      upstreamPressure: input.upstreamPressure,
      upstreamPressureUnit: input.upstreamPressureUnit,
    },
  });

  const maxObservedTimeS = sorted[sorted.length - 1]!.timeS;

  return {
    ...sep,
    steadyStateSlopePerS: reg.slope,
    steadyStateIntercept: pInitial + reg.intercept,
    steadyStateRSquared: reg.rSquared,
    steadyStatePointCount: reg.count,
    maxObservedTimeS,
    satisfiesThreeThetaCriterion: maxObservedTimeS >= 3 * timeLagSeconds,
  };
}

export type PermselectivityMechanism =
  | "diffusivity-selective"
  | "solubility-selective"
  | "synergistic-balanced";

export interface GasTransportTriplet {
  readonly permeabilityBarrer: number;
  readonly diffusivityCm2PerS: number;
  readonly solubilityCm3StpPerCm3CmHg?: number;
}

export interface PermselectivityDecompositionResult {
  readonly idealPermselectivity: number;
  readonly diffusivitySelectivity: number;
  readonly solubilitySelectivity: number;
  /** Fractional contribution ln(alpha_D) / ln(alpha_total) when alpha_total != 1. */
  readonly logDiffusivityContributionFraction: number | undefined;
  /** Fractional contribution ln(alpha_S) / ln(alpha_total) when alpha_total != 1. */
  readonly logSolubilityContributionFraction: number | undefined;
  readonly dominantMechanism: PermselectivityMechanism;
}

/**
 * Decomposes ideal gas-pair permselectivity `alpha_A/B = P_A / P_B` into kinetic
 * diffusivity selectivity `alpha_D = D_A / D_B` and thermodynamic solubility selectivity
 * `alpha_S = S_A / S_B` (`alpha_A/B = alpha_D * alpha_S`).
 */
export function decomposePermselectivity(
  fastGas: GasTransportTriplet,
  slowGas: GasTransportTriplet,
): PermselectivityDecompositionResult {
  assertFinitePositive(fastGas.permeabilityBarrer, "Fast-gas permeability (Barrer)");
  assertFinitePositive(slowGas.permeabilityBarrer, "Slow-gas permeability (Barrer)");
  assertFinitePositive(fastGas.diffusivityCm2PerS, "Fast-gas diffusivity (cm^2/s)");
  assertFinitePositive(slowGas.diffusivityCm2PerS, "Slow-gas diffusivity (cm^2/s)");

  const sFast =
    fastGas.solubilityCm3StpPerCm3CmHg ??
    (fastGas.permeabilityBarrer * 1e-10) / fastGas.diffusivityCm2PerS;
  const sSlow =
    slowGas.solubilityCm3StpPerCm3CmHg ??
    (slowGas.permeabilityBarrer * 1e-10) / slowGas.diffusivityCm2PerS;
  assertFinitePositive(sFast, "Fast-gas solubility");
  assertFinitePositive(sSlow, "Slow-gas solubility");

  const diffusivitySelectivity =
    fastGas.diffusivityCm2PerS / slowGas.diffusivityCm2PerS;
  const solubilitySelectivity = sFast / sSlow;
  const idealPermselectivity =
    fastGas.permeabilityBarrer / slowGas.permeabilityBarrer;

  const lnAlpha = Math.log(idealPermselectivity);
  const lnAlphaD = Math.log(diffusivitySelectivity);
  const lnAlphaS = Math.log(solubilitySelectivity);

  const hasNonUnitAlpha = Math.abs(lnAlpha) > 1e-12;
  const logDiffusivityContributionFraction = hasNonUnitAlpha
    ? lnAlphaD / lnAlpha
    : undefined;
  const logSolubilityContributionFraction = hasNonUnitAlpha
    ? lnAlphaS / lnAlpha
    : undefined;

  let dominantMechanism: PermselectivityMechanism;
  if (
    lnAlphaD > 0 &&
    lnAlphaS > 0 &&
    Math.abs(lnAlphaD - lnAlphaS) <= 0.25 * Math.abs(lnAlpha)
  ) {
    dominantMechanism = "synergistic-balanced";
  } else if (Math.abs(lnAlphaD) >= Math.abs(lnAlphaS)) {
    dominantMechanism = "diffusivity-selective";
  } else {
    dominantMechanism = "solubility-selective";
  }

  return {
    idealPermselectivity,
    diffusivitySelectivity,
    solubilitySelectivity,
    logDiffusivityContributionFraction,
    logSolubilityContributionFraction,
    dominantMechanism,
  };
}

/**
 * Normalizes flexible gas-pair labels (e.g. `"co2 / n2"`, `"C3H6-C3H8"`) to a canonical `RobesonGasPair`.
 */
export function parseRobesonGasPair(gasPairInput: string): RobesonGasPair {
  const normalized = gasPairInput
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[-_]/g, "/");
  if (
    normalized === "CO2/N2" ||
    normalized === "CO2/CH4" ||
    normalized === "O2/N2" ||
    normalized === "H2/N2" ||
    normalized === "H2/CO2" ||
    normalized === "C3H6/C3H8"
  ) {
    return normalized;
  }
  throw new RangeError(
    `Unsupported Robeson gas pair "${gasPairInput}". Supported pairs: CO2/N2, CO2/CH4, O2/N2, H2/N2, H2/CO2, C3H6/C3H8.`,
  );
}

export interface SingleUpperBoundDistanceMetrics {
  readonly edition: RobesonBoundEdition;
  readonly parameters: RobesonUpperBoundParameters;
  /** Upper-bound selectivity alpha_UB(P_fast) = (P_fast / k)^(1/n) at the membrane's fast-gas permeability. */
  readonly upperBoundSelectivityAtP: number;
  /** Upper-bound permeability P_UB(alpha) = k * alpha^n in Barrer at the membrane's selectivity. */
  readonly upperBoundPermeabilityAtAlphaBarrer: number;
  /** Selectivity ratio alpha / alpha_UB(P_fast) (> 1 surpasses upper bound). */
  readonly selectivityRatioToUpperBound: number;
  /** Permeability ratio P_fast / P_UB(alpha) (> 1 surpasses upper bound). */
  readonly permeabilityRatioToUpperBound: number;
  /** Signed vertical distance in decades: log10(alpha) - log10(alpha_UB(P_fast)). */
  readonly verticalLog10Distance: number;
  /** Signed horizontal distance in decades: log10(P_fast) - log10(P_UB(alpha)). */
  readonly horizontalLog10Distance: number;
  /**
   * Signed perpendicular Euclidean distance in (log10 P_fast, log10 alpha) decades:
   * d_perp = (lambda * log10(P_fast) + log10(alpha) - lambda * log10(k)) / sqrt(1 + lambda^2).
   * Positive above the upper bound, 0 on the upper bound, negative below the upper bound.
   */
  readonly signedOrthogonalLog10Distance: number;
  /** Fast-gas permeability (Barrer) of the closest orthogonal projection point on the upper bound line. */
  readonly projectedPermeabilityOnBoundBarrer: number;
  /** Ideal selectivity of the closest orthogonal projection point on the upper bound line. */
  readonly projectedSelectivityOnBound: number;
  /** True when `signedOrthogonalLog10Distance > 0` (membrane exceeds this upper bound). */
  readonly surpassesUpperBound: boolean;
}

export type RobesonPerformanceTier =
  | "surpasses_2019_upper_bound"
  | "between_2008_and_2019_upper_bounds"
  | "near_2008_upper_bound"
  | "conventional_below_2008_upper_bound";

export interface RobesonEvaluationInput {
  readonly gasPair: RobesonGasPair | string;
  /** Permeability of the fast (more permeable, first-listed) gas in Barrer (e.g. P_CO2 for CO2/N2). */
  readonly fastGasPermeabilityBarrer: number;
  /** Permeability of the slow (second-listed) gas in Barrer (provide either this or `idealSelectivity`). */
  readonly slowGasPermeabilityBarrer?: number;
  /** Ideal selectivity alpha_ij = P_fast / P_slow (provide either this or `slowGasPermeabilityBarrer`). */
  readonly idealSelectivity?: number;
}

export interface RobesonEvaluationResult {
  readonly gasPair: RobesonGasPair;
  readonly fastGas: GasSpeciesCode;
  readonly slowGas: GasSpeciesCode;
  readonly fastGasPermeabilityBarrer: number;
  readonly slowGasPermeabilityBarrer: number;
  readonly idealSelectivity: number;
  readonly log10FastPermeability: number;
  readonly log10Selectivity: number;
  readonly bound2008: SingleUpperBoundDistanceMetrics;
  readonly bound2019: SingleUpperBoundDistanceMetrics;
  readonly performanceTier: RobesonPerformanceTier;
}

/**
 * Evaluates exact trade-off distance metrics of `(P_fast, alpha)` against a single
 * upper-bound parameterization `P_fast = k * alpha^n`.
 */
export function evaluateSingleUpperBound(
  fastGasPermeabilityBarrer: number,
  idealSelectivity: number,
  parameters: RobesonUpperBoundParameters,
): SingleUpperBoundDistanceMetrics {
  assertFinitePositive(
    fastGasPermeabilityBarrer,
    "Fast-gas permeability (Barrer)",
  );
  assertFinitePositive(idealSelectivity, "Ideal selectivity alpha");

  const { kFrontFactorBarrer: k, nSlope: n, lambdaSlope: lambda, edition } =
    parameters;

  const upperBoundSelectivityAtP = Math.pow(
    fastGasPermeabilityBarrer / k,
    1 / n,
  );
  const upperBoundPermeabilityAtAlphaBarrer = k * Math.pow(idealSelectivity, n);

  const selectivityRatioToUpperBound =
    idealSelectivity / upperBoundSelectivityAtP;
  const permeabilityRatioToUpperBound =
    fastGasPermeabilityBarrer / upperBoundPermeabilityAtAlphaBarrer;

  const log10P = Math.log10(fastGasPermeabilityBarrer);
  const log10Alpha = Math.log10(idealSelectivity);
  const log10K = Math.log10(k);

  const verticalLog10Distance =
    log10Alpha - Math.log10(upperBoundSelectivityAtP);
  const horizontalLog10Distance =
    log10P - Math.log10(upperBoundPermeabilityAtAlphaBarrer);

  const normFactor = Math.hypot(1, lambda);
  const signedOrthogonalLog10Distance =
    (lambda * log10P + log10Alpha - lambda * log10K) / normFactor;

  const log10PProj =
    log10P - (signedOrthogonalLog10Distance * lambda) / normFactor;
  const log10AlphaProj =
    log10Alpha - signedOrthogonalLog10Distance / normFactor;

  return {
    edition,
    parameters,
    upperBoundSelectivityAtP,
    upperBoundPermeabilityAtAlphaBarrer,
    selectivityRatioToUpperBound,
    permeabilityRatioToUpperBound,
    verticalLog10Distance,
    horizontalLog10Distance,
    signedOrthogonalLog10Distance,
    projectedPermeabilityOnBoundBarrer: Math.pow(10, log10PProj),
    projectedSelectivityOnBound: Math.pow(10, log10AlphaProj),
    surpassesUpperBound: signedOrthogonalLog10Distance > 0,
  };
}

/**
 * Evaluates a membrane's `(P_fast, P_slow)` or `(P_fast, alpha)` gas-separation performance
 * relative to both the Robeson 2008 and Post-2008/2019 Ultrapermeable Upper Bounds for
 * `CO2/N2`, `CO2/CH4`, `O2/N2`, `H2/N2`, `H2/CO2`, or `C3H6/C3H8`.
 */
export function evaluateRobesonUpperBound(
  input: RobesonEvaluationInput,
): RobesonEvaluationResult {
  const gasPair = parseRobesonGasPair(input.gasPair);
  const fastP = input.fastGasPermeabilityBarrer;
  assertFinitePositive(fastP, "Fast-gas permeability (Barrer)");

  let slowP: number;
  let alpha: number;
  if (input.idealSelectivity !== undefined) {
    assertFinitePositive(input.idealSelectivity, "Ideal selectivity alpha");
    alpha = input.idealSelectivity;
    slowP = fastP / alpha;
  } else if (input.slowGasPermeabilityBarrer !== undefined) {
    assertFinitePositive(
      input.slowGasPermeabilityBarrer,
      "Slow-gas permeability (Barrer)",
    );
    slowP = input.slowGasPermeabilityBarrer;
    alpha = fastP / slowP;
  } else {
    throw new RangeError(
      "Provide either `slowGasPermeabilityBarrer` or `idealSelectivity`.",
    );
  }

  const pairBounds = ROBESON_UPPER_BOUNDS[gasPair];
  const bound2008 = evaluateSingleUpperBound(fastP, alpha, pairBounds["2008"]);
  const bound2019 = evaluateSingleUpperBound(fastP, alpha, pairBounds["2019"]);

  let performanceTier: RobesonPerformanceTier;
  if (bound2019.signedOrthogonalLog10Distance > 0) {
    performanceTier = "surpasses_2019_upper_bound";
  } else if (bound2008.signedOrthogonalLog10Distance >= 0) {
    performanceTier = "between_2008_and_2019_upper_bounds";
  } else if (bound2008.signedOrthogonalLog10Distance >= -0.15) {
    performanceTier = "near_2008_upper_bound";
  } else {
    performanceTier = "conventional_below_2008_upper_bound";
  }

  return {
    gasPair,
    fastGas: pairBounds["2008"].fastGas,
    slowGas: pairBounds["2008"].slowGas,
    fastGasPermeabilityBarrer: fastP,
    slowGasPermeabilityBarrer: slowP,
    idealSelectivity: alpha,
    log10FastPermeability: Math.log10(fastP),
    log10Selectivity: Math.log10(alpha),
    bound2008,
    bound2019,
    performanceTier,
  };
}

export interface FreemanSlopePrediction {
  readonly gasPair: RobesonGasPair;
  readonly fastGasKineticDiameterAngstrom: number;
  readonly slowGasKineticDiameterAngstrom: number;
  /** Theoretical Freeman (1999) slope lambda_theo = (d_slow / d_fast)^2 - 1. */
  readonly theoreticalLambdaSlope: number;
  /** Theoretical Robeson exponent n_theo = -1 / lambda_theo. */
  readonly theoreticalRobesonNSlope: number;
  /** Empirical Robeson 2008 lambda = -1 / n_2008 for comparison. */
  readonly empirical2008LambdaSlope: number;
}

/**
 * Computes Freeman's (Macromolecules 1999, 32, 375-380) theoretical molecular-sieving
 * upper-bound slope `lambda_AB = (d_B / d_A)^2 - 1` (`n_AB = -1 / lambda_AB`) from Breck
 * gas kinetic diameters and compares against the empirical 2008 upper-bound slope.
 */
export function predictFreemanTheoreticalSlope(
  gasPairInput: RobesonGasPair | string,
): FreemanSlopePrediction {
  const gasPair = parseRobesonGasPair(gasPairInput);
  const bound2008 = ROBESON_UPPER_BOUNDS[gasPair]["2008"];
  const dFast = GAS_MOLECULAR_PROPERTIES[bound2008.fastGas].kineticDiameterAngstrom;
  const dSlow = GAS_MOLECULAR_PROPERTIES[bound2008.slowGas].kineticDiameterAngstrom;
  const ratio = dSlow / dFast;
  const theoreticalLambdaSlope = ratio * ratio - 1;
  const theoreticalRobesonNSlope = -1 / theoreticalLambdaSlope;

  return {
    gasPair,
    fastGasKineticDiameterAngstrom: dFast,
    slowGasKineticDiameterAngstrom: dSlow,
    theoreticalLambdaSlope,
    theoreticalRobesonNSlope,
    empirical2008LambdaSlope: bound2008.lambdaSlope,
  };
}
