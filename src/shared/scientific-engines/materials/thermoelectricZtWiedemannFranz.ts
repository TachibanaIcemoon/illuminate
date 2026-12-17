/**
 * Deterministic thermoelectric transport, Wiedemann-Franz thermal-conductivity
 * decomposition, Kim empirical Lorenz number, dimensionless figure of merit (zT),
 * and device / cumulative-temperature engineering conversion efficiency engine:
 *
 *  1. Kim empirical Lorenz number (Kim et al., APL Mater. 3, 041506, 2015):
 *       L [10^-8 W Ohm K^-2] = 1.5 + exp(-|S| / 116)   (S in uV K^-1),
 *     smoothly bridging the non-degenerate acoustic-phonon semiconductor limit
 *     (~1.49 x 10^-8 W Ohm K^-2) and the degenerate Sommerfeld metal limit
 *     (L_0 = (pi^2 / 3) (k_B / e)^2 ≈ 2.443 x 10^-8 W Ohm K^-2).
 *  2. Laser-flash thermal conductivity synthesis: kappa_tot = alpha_th * rho_m * C_p.
 *  3. Single-state thermoelectric analyzer: Seebeck power factor PF = S^2 * sigma,
 *     Wiedemann-Franz electronic/lattice split kappa_e = L * sigma * T,
 *     kappa_L = kappa_tot - kappa_e, and figure of merit zT = S^2 * sigma * T / kappa_tot.
 *  4. Constant-property / average-ZT Ioffe maximum power-generation efficiency eta_max
 *     and Peltier cooling COP_max.
 *  5. Multi-temperature cumulative engineering figure of merit (ZT)_eng, engineering
 *     power factor (PF)_eng, Thomson/Joule heat-flow weights, and engineering maximum
 *     conversion efficiency eta_max,eng (Kim et al., PNAS 112, 8205-8210, 2015).
 */

/** 2019 SI exact Boltzmann constant k_B (J K^-1). */
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;

/** 2019 SI exact elementary charge e (C). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Degenerate Fermi-liquid Sommerfeld Lorenz number L_0 = (pi^2 / 3) * (k_B / e)^2 (W Ohm K^-2). */
export const SOMMERFELD_LORENZ_NUMBER_W_OHM_PER_K2 =
  ((Math.PI * Math.PI) / 3) *
  Math.pow(BOLTZMANN_CONSTANT_J_PER_K / ELEMENTARY_CHARGE_C, 2);

/** Degenerate Sommerfeld Lorenz number L_0 expressed in 10^-8 W Ohm K^-2 (~2.44300455). */
export const SOMMERFELD_LORENZ_NUMBER_1E8_W_OHM_PER_K2 =
  SOMMERFELD_LORENZ_NUMBER_W_OHM_PER_K2 * 1e8;

/** Non-degenerate acoustic-phonon-scattering SPB limit L = 2 * (k_B / e)^2 (W Ohm K^-2). */
export const NON_DEGENERATE_LORENZ_NUMBER_W_OHM_PER_K2 =
  2 * Math.pow(BOLTZMANN_CONSTANT_J_PER_K / ELEMENTARY_CHARGE_C, 2);

/** Non-degenerate SPB limit Lorenz number expressed in 10^-8 W Ohm K^-2 (~1.48516865). */
export const NON_DEGENERATE_LORENZ_NUMBER_1E8_W_OHM_PER_K2 =
  NON_DEGENERATE_LORENZ_NUMBER_W_OHM_PER_K2 * 1e8;

/** Kim (2015) empirical non-degenerate baseline constant (10^-8 W Ohm K^-2). */
export const KIM_LORENZ_BASELINE_1E8 = 1.5;

/** Kim (2015) empirical Seebeck decay scale (uV K^-1). */
export const KIM_LORENZ_DECAY_SEEBECK_UV_PER_K = 116;

// ============================================================================
// 1. Kim Empirical Lorenz Number & Laser-Flash Thermal Conductivity
// ============================================================================

export type LorenzNumberModel = "kim" | "sommerfeld" | "non_degenerate" | "custom";

export type SemiconductorDegeneracyRegime =
  | "degenerate_metallic"
  | "intermediate_degenerate"
  | "non_degenerate";

export type CarrierPolarity = "p-type" | "n-type" | "compensated";

export interface KimLorenzResult {
  readonly seebeckUvPerK: number;
  readonly absSeebeckUvPerK: number;
  /** Kim empirical Lorenz number in units of 10^-8 W Ohm K^-2. */
  readonly lorenzNumber1e8WOhmPerK2: number;
  /** Kim empirical Lorenz number in SI units W Ohm K^-2 (V^2 K^-2). */
  readonly lorenzNumberWOhmPerK2: number;
  /** Ratio L_Kim / L_0 relative to the degenerate Sommerfeld limit (~2.443 x 10^-8 W Ohm K^-2). */
  readonly ratioToSommerfeldL0: number;
  readonly degeneracyRegime: SemiconductorDegeneracyRegime;
}

/**
 * Evaluates Kim et al.'s universal single-parabolic-band empirical Lorenz number:
 *   L [10^-8 W Ohm K^-2] = 1.5 + exp(-|S| / 116),
 * where S is the measured Seebeck coefficient in uV K^-1.
 */
export function computeKimLorenzNumber(seebeckUvPerK: number): KimLorenzResult {
  if (!Number.isFinite(seebeckUvPerK)) {
    throw new Error("seebeckUvPerK must be a finite number.");
  }

  const absSeebeckUvPerK = Math.abs(seebeckUvPerK);
  const lorenzNumber1e8WOhmPerK2 =
    KIM_LORENZ_BASELINE_1E8 +
    Math.exp(-absSeebeckUvPerK / KIM_LORENZ_DECAY_SEEBECK_UV_PER_K);
  const lorenzNumberWOhmPerK2 = lorenzNumber1e8WOhmPerK2 * 1e-8;

  let degeneracyRegime: SemiconductorDegeneracyRegime;
  if (absSeebeckUvPerK < 50) {
    degeneracyRegime = "degenerate_metallic";
  } else if (absSeebeckUvPerK <= 200) {
    degeneracyRegime = "intermediate_degenerate";
  } else {
    degeneracyRegime = "non_degenerate";
  }

  return {
    seebeckUvPerK,
    absSeebeckUvPerK,
    lorenzNumber1e8WOhmPerK2,
    lorenzNumberWOhmPerK2,
    ratioToSommerfeldL0:
      lorenzNumberWOhmPerK2 / SOMMERFELD_LORENZ_NUMBER_W_OHM_PER_K2,
    degeneracyRegime,
  };
}

export interface LaserFlashThermalConductivityInput {
  /** Thermal diffusivity alpha_th from laser flash analysis (mm^2 s^-1). */
  readonly thermalDiffusivityMm2PerS: number;
  /** Bulk geometric or Archimedes density rho_m (g cm^-3). */
  readonly densityGPerCm3: number;
  /** Isobaric specific heat capacity C_p (J g^-1 K^-1). */
  readonly specificHeatJPerGK: number;
}

export interface LaserFlashThermalConductivityResult {
  readonly thermalDiffusivityM2PerS: number;
  readonly densityKgPerM3: number;
  readonly specificHeatJPerKgK: number;
  readonly totalThermalConductivityWPerMK: number;
}

/**
 * Computes total thermal conductivity kappa_tot = alpha_th * rho_m * C_p (W m^-1 K^-1)
 * from standard experimental LFA units (mm^2 s^-1, g cm^-3, J g^-1 K^-1).
 */
export function computeLaserFlashThermalConductivity(
  input: LaserFlashThermalConductivityInput,
): LaserFlashThermalConductivityResult {
  const { thermalDiffusivityMm2PerS, densityGPerCm3, specificHeatJPerGK } = input;
  if (!Number.isFinite(thermalDiffusivityMm2PerS) || thermalDiffusivityMm2PerS <= 0) {
    throw new Error("thermalDiffusivityMm2PerS must be a finite positive number.");
  }
  if (!Number.isFinite(densityGPerCm3) || densityGPerCm3 <= 0) {
    throw new Error("densityGPerCm3 must be a finite positive number.");
  }
  if (!Number.isFinite(specificHeatJPerGK) || specificHeatJPerGK <= 0) {
    throw new Error("specificHeatJPerGK must be a finite positive number.");
  }

  const thermalDiffusivityM2PerS = thermalDiffusivityMm2PerS * 1e-6;
  const densityKgPerM3 = densityGPerCm3 * 1e3;
  const specificHeatJPerKgK = specificHeatJPerGK * 1e3;
  const totalThermalConductivityWPerMK =
    thermalDiffusivityM2PerS * densityKgPerM3 * specificHeatJPerKgK;

  return {
    thermalDiffusivityM2PerS,
    densityKgPerM3,
    specificHeatJPerKgK,
    totalThermalConductivityWPerMK,
  };
}

// ============================================================================
// 2. Single-Temperature Thermoelectric State & Wiedemann-Franz Analyzer
// ============================================================================

export interface ThermoelectricStateInput {
  /** Absolute temperature T (K, must be > 0). */
  readonly temperatureK: number;
  /** Seebeck coefficient S in uV K^-1 (provide either seebeckUvPerK or seebeckVPerK). */
  readonly seebeckUvPerK?: number;
  /** Seebeck coefficient S in V K^-1 (provide either seebeckUvPerK or seebeckVPerK). */
  readonly seebeckVPerK?: number;
  /** Electrical conductivity sigma in SI S m^-1 (provide exactly one electrical transport field). */
  readonly electricalConductivitySPerM?: number;
  /** Electrical conductivity sigma in CGS S cm^-1 (1 S cm^-1 = 100 S m^-1). */
  readonly electricalConductivitySPerCm?: number;
  /** Electrical resistivity rho in SI Ohm m (sigma = 1 / rho). */
  readonly electricalResistivityOhmM?: number;
  /** Electrical resistivity rho in mOhm cm (1 mOhm cm = 10^-5 Ohm m). */
  readonly electricalResistivityMOhmCm?: number;
  /** Total thermal conductivity kappa_tot in W m^-1 K^-1 (provide either total or lattice kappa). */
  readonly totalThermalConductivityWPerMK?: number;
  /** Lattice (phonon) thermal conductivity kappa_L in W m^-1 K^-1 (synthesizes kappa_tot = kappa_e + kappa_L). */
  readonly latticeThermalConductivityWPerMK?: number;
  /** Lorenz number model for Wiedemann-Franz kappa_e = L * sigma * T (defaults to "kim"). */
  readonly lorenzModel?: LorenzNumberModel;
  /** Required when lorenzModel === "custom": Lorenz number in 10^-8 W Ohm K^-2 (> 0). */
  readonly customLorenzNumber1e8WOhmPerK2?: number;
}

export interface ThermoelectricStateResult {
  readonly temperatureK: number;
  readonly carrierType: CarrierPolarity;
  readonly seebeckUvPerK: number;
  readonly seebeckVPerK: number;
  readonly electricalConductivitySPerM: number;
  readonly electricalConductivitySPerCm: number;
  readonly electricalResistivityOhmM: number;
  /** Seebeck power factor S^2 * sigma in SI W m^-1 K^-2. */
  readonly powerFactorWPerMK2: number;
  /** Seebeck power factor S^2 * sigma in mW m^-1 K^-2. */
  readonly powerFactorMwPerMK2: number;
  /** Seebeck power factor S^2 * sigma in uW cm^-1 K^-2 (1 mW m^-1 K^-2 = 10 uW cm^-1 K^-2). */
  readonly powerFactorUwPerCmK2: number;
  readonly lorenzModel: LorenzNumberModel;
  /** Lorenz number L in 10^-8 W Ohm K^-2. */
  readonly lorenzNumber1e8WOhmPerK2: number;
  /** Lorenz number L in SI W Ohm K^-2. */
  readonly lorenzNumberWOhmPerK2: number;
  /** Electronic thermal conductivity kappa_e = L * sigma * T (W m^-1 K^-1). */
  readonly electronicThermalConductivityWPerMK: number;
  /** Exact algebraic lattice thermal conductivity kappa_L = kappa_tot - L * sigma * T (W m^-1 K^-1). */
  readonly latticeThermalConductivityWPerMK: number;
  /** Non-negative clamped lattice thermal conductivity max(0, kappa_L) (W m^-1 K^-1). */
  readonly clampedLatticeThermalConductivityWPerMK: number;
  /** Total thermal conductivity kappa_tot = kappa_e + kappa_L (W m^-1 K^-1). */
  readonly totalThermalConductivityWPerMK: number;
  /** Electronic fraction kappa_e / kappa_tot. */
  readonly electronicThermalFraction: number;
  /** Lattice fraction kappa_L / kappa_tot. */
  readonly latticeThermalFraction: number;
  /** True when L * sigma * T > kappa_tot (signals Lorenz overestimate or Wiedemann-Franz violation). */
  readonly unphysicalNegativeKappaL: boolean;
  /** Dimensional figure of merit z = S^2 * sigma / kappa_tot (K^-1). */
  readonly zPerK: number;
  /** Dimensionless thermoelectric figure of merit zT = S^2 * sigma * T / kappa_tot. */
  readonly zT: number;
}

function resolveSeebeckCoefficients(input: ThermoelectricStateInput): {
  seebeckUvPerK: number;
  seebeckVPerK: number;
} {
  const hasUv = input.seebeckUvPerK !== undefined;
  const hasV = input.seebeckVPerK !== undefined;
  if (!hasUv && !hasV) {
    throw new Error("Either seebeckUvPerK or seebeckVPerK must be provided.");
  }
  if (hasUv && hasV) {
    throw new Error("Provide either seebeckUvPerK or seebeckVPerK, not both.");
  }
  if (hasUv) {
    const uv = input.seebeckUvPerK as number;
    if (!Number.isFinite(uv)) {
      throw new Error("seebeckUvPerK must be a finite number.");
    }
    return { seebeckUvPerK: uv, seebeckVPerK: uv * 1e-6 };
  }
  const v = input.seebeckVPerK as number;
  if (!Number.isFinite(v)) {
    throw new Error("seebeckVPerK must be a finite number.");
  }
  return { seebeckUvPerK: v * 1e6, seebeckVPerK: v };
}

function resolveElectricalConductivitySPerM(input: ThermoelectricStateInput): number {
  const providedCount =
    (input.electricalConductivitySPerM !== undefined ? 1 : 0) +
    (input.electricalConductivitySPerCm !== undefined ? 1 : 0) +
    (input.electricalResistivityOhmM !== undefined ? 1 : 0) +
    (input.electricalResistivityMOhmCm !== undefined ? 1 : 0);

  if (providedCount === 0) {
    throw new Error(
      "One electrical transport parameter (electricalConductivitySPerM, electricalConductivitySPerCm, electricalResistivityOhmM, or electricalResistivityMOhmCm) is required.",
    );
  }
  if (providedCount > 1) {
    throw new Error(
      "Provide exactly one electrical transport field to avoid ambiguous unit overrides.",
    );
  }

  if (input.electricalConductivitySPerM !== undefined) {
    const sigma = input.electricalConductivitySPerM;
    if (!Number.isFinite(sigma) || sigma <= 0) {
      throw new Error("electricalConductivitySPerM must be a finite positive number.");
    }
    return sigma;
  }
  if (input.electricalConductivitySPerCm !== undefined) {
    const sigmaCm = input.electricalConductivitySPerCm;
    if (!Number.isFinite(sigmaCm) || sigmaCm <= 0) {
      throw new Error("electricalConductivitySPerCm must be a finite positive number.");
    }
    return sigmaCm * 100;
  }
  if (input.electricalResistivityOhmM !== undefined) {
    const rho = input.electricalResistivityOhmM;
    if (!Number.isFinite(rho) || rho <= 0) {
      throw new Error("electricalResistivityOhmM must be a finite positive number.");
    }
    return 1 / rho;
  }

  const rhoMOhmCm = input.electricalResistivityMOhmCm as number;
  if (!Number.isFinite(rhoMOhmCm) || rhoMOhmCm <= 0) {
    throw new Error("electricalResistivityMOhmCm must be a finite positive number.");
  }
  // 1 mOhm cm = 1e-3 Ohm * 1e-2 m = 1e-5 Ohm m
  return 1 / (rhoMOhmCm * 1e-5);
}

function resolveLorenzNumber(
  seebeckUvPerK: number,
  lorenzModel: LorenzNumberModel,
  customLorenzNumber1e8WOhmPerK2?: number,
): {
  lorenzNumber1e8WOhmPerK2: number;
  lorenzNumberWOhmPerK2: number;
} {
  switch (lorenzModel) {
    case "kim": {
      const kim = computeKimLorenzNumber(seebeckUvPerK);
      return {
        lorenzNumber1e8WOhmPerK2: kim.lorenzNumber1e8WOhmPerK2,
        lorenzNumberWOhmPerK2: kim.lorenzNumberWOhmPerK2,
      };
    }
    case "sommerfeld":
      return {
        lorenzNumber1e8WOhmPerK2: SOMMERFELD_LORENZ_NUMBER_1E8_W_OHM_PER_K2,
        lorenzNumberWOhmPerK2: SOMMERFELD_LORENZ_NUMBER_W_OHM_PER_K2,
      };
    case "non_degenerate":
      return {
        lorenzNumber1e8WOhmPerK2: NON_DEGENERATE_LORENZ_NUMBER_1E8_W_OHM_PER_K2,
        lorenzNumberWOhmPerK2: NON_DEGENERATE_LORENZ_NUMBER_W_OHM_PER_K2,
      };
    case "custom": {
      if (
        customLorenzNumber1e8WOhmPerK2 === undefined ||
        !Number.isFinite(customLorenzNumber1e8WOhmPerK2) ||
        customLorenzNumber1e8WOhmPerK2 <= 0
      ) {
        throw new Error(
          "customLorenzNumber1e8WOhmPerK2 must be a finite positive number when lorenzModel is 'custom'.",
        );
      }
      return {
        lorenzNumber1e8WOhmPerK2: customLorenzNumber1e8WOhmPerK2,
        lorenzNumberWOhmPerK2: customLorenzNumber1e8WOhmPerK2 * 1e-8,
      };
    }
  }
}

/**
 * Computes Seebeck power factor S^2 * sigma, Lorenz number L, Wiedemann-Franz
 * electronic/lattice thermal conductivities (kappa_e = L * sigma * T,
 * kappa_L = kappa_tot - kappa_e), and dimensionless figure of merit zT.
 */
export function evaluateThermoelectricState(
  input: ThermoelectricStateInput,
): ThermoelectricStateResult {
  const { temperatureK, lorenzModel = "kim", customLorenzNumber1e8WOhmPerK2 } = input;
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a finite positive temperature in Kelvin.");
  }

  const { seebeckUvPerK, seebeckVPerK } = resolveSeebeckCoefficients(input);
  const electricalConductivitySPerM = resolveElectricalConductivitySPerM(input);
  const electricalConductivitySPerCm = electricalConductivitySPerM * 1e-2;
  const electricalResistivityOhmM = 1 / electricalConductivitySPerM;

  const hasKappaTot = input.totalThermalConductivityWPerMK !== undefined;
  const hasKappaL = input.latticeThermalConductivityWPerMK !== undefined;
  if (!hasKappaTot && !hasKappaL) {
    throw new Error(
      "Either totalThermalConductivityWPerMK or latticeThermalConductivityWPerMK must be provided.",
    );
  }
  if (hasKappaTot && hasKappaL) {
    throw new Error(
      "Provide either totalThermalConductivityWPerMK or latticeThermalConductivityWPerMK, not both.",
    );
  }

  const { lorenzNumber1e8WOhmPerK2, lorenzNumberWOhmPerK2 } = resolveLorenzNumber(
    seebeckUvPerK,
    lorenzModel,
    customLorenzNumber1e8WOhmPerK2,
  );

  const electronicThermalConductivityWPerMK =
    lorenzNumberWOhmPerK2 * electricalConductivitySPerM * temperatureK;

  let totalThermalConductivityWPerMK: number;
  let latticeThermalConductivityWPerMK: number;

  if (hasKappaTot) {
    totalThermalConductivityWPerMK = input.totalThermalConductivityWPerMK as number;
    if (
      !Number.isFinite(totalThermalConductivityWPerMK) ||
      totalThermalConductivityWPerMK <= 0
    ) {
      throw new Error(
        "totalThermalConductivityWPerMK must be a finite positive number.",
      );
    }
    latticeThermalConductivityWPerMK =
      totalThermalConductivityWPerMK - electronicThermalConductivityWPerMK;
  } else {
    latticeThermalConductivityWPerMK = input.latticeThermalConductivityWPerMK as number;
    if (
      !Number.isFinite(latticeThermalConductivityWPerMK) ||
      latticeThermalConductivityWPerMK < 0
    ) {
      throw new Error(
        "latticeThermalConductivityWPerMK must be a finite non-negative number.",
      );
    }
    totalThermalConductivityWPerMK =
      electronicThermalConductivityWPerMK + latticeThermalConductivityWPerMK;
    if (totalThermalConductivityWPerMK <= 0) {
      throw new Error(
        "Total synthesized thermal conductivity (kappa_e + kappa_L) must be positive.",
      );
    }
  }

  const powerFactorWPerMK2 =
    seebeckVPerK * seebeckVPerK * electricalConductivitySPerM;
  const powerFactorMwPerMK2 = powerFactorWPerMK2 * 1e3;
  const powerFactorUwPerCmK2 = powerFactorWPerMK2 * 1e4;

  const zPerK = powerFactorWPerMK2 / totalThermalConductivityWPerMK;
  const zT = zPerK * temperatureK;

  let carrierType: CarrierPolarity;
  if (Math.abs(seebeckUvPerK) <= 1e-9) {
    carrierType = "compensated";
  } else if (seebeckUvPerK > 0) {
    carrierType = "p-type";
  } else {
    carrierType = "n-type";
  }

  return {
    temperatureK,
    carrierType,
    seebeckUvPerK,
    seebeckVPerK,
    electricalConductivitySPerM,
    electricalConductivitySPerCm,
    electricalResistivityOhmM,
    powerFactorWPerMK2,
    powerFactorMwPerMK2,
    powerFactorUwPerCmK2,
    lorenzModel,
    lorenzNumber1e8WOhmPerK2,
    lorenzNumberWOhmPerK2,
    electronicThermalConductivityWPerMK,
    latticeThermalConductivityWPerMK,
    clampedLatticeThermalConductivityWPerMK: Math.max(
      0,
      latticeThermalConductivityWPerMK,
    ),
    totalThermalConductivityWPerMK,
    electronicThermalFraction:
      electronicThermalConductivityWPerMK / totalThermalConductivityWPerMK,
    latticeThermalFraction:
      latticeThermalConductivityWPerMK / totalThermalConductivityWPerMK,
    unphysicalNegativeKappaL: latticeThermalConductivityWPerMK < 0,
    zPerK,
    zT,
  };
}

// ============================================================================
// 3. Ioffe / Constant-Property Device Efficiency & Peltier Cooling COP
// ============================================================================

export interface ThermoelectricDeviceEfficiencyInput {
  /** Hot-side reservoir temperature T_h (K). */
  readonly hotSideTemperatureK: number;
  /** Cold-side heatsink temperature T_c (K, must satisfy 0 < T_c < T_h). */
  readonly coldSideTemperatureK: number;
  /** Dimensionless average figure of merit Z * T_avg >= 0 (provide either zTAverage or zPerK). */
  readonly zTAverage?: number;
  /** Dimensional figure of merit Z in K^-1 >= 0 (gives Z * T_avg = Z * (T_h + T_c) / 2). */
  readonly zPerK?: number;
}

export interface ThermoelectricDeviceEfficiencyResult {
  readonly hotSideTemperatureK: number;
  readonly coldSideTemperatureK: number;
  readonly deltaTK: number;
  readonly averageTemperatureK: number;
  readonly zTAverage: number;
  readonly zPerK: number;
  /** Thermodynamic Carnot limit eta_C = (T_h - T_c) / T_h (fraction 0..1). */
  readonly carnotEfficiency: number;
  readonly carnotEfficiencyPercent: number;
  /** Optimal external-to-internal resistance ratio m_opt = R_L / R_int = sqrt(1 + Z * T_avg). */
  readonly optimalLoadResistanceRatio: number;
  /** Maximum thermoelectric power-generation conversion efficiency eta_max (fraction 0..1). */
  readonly maxEfficiency: number;
  readonly maxEfficiencyPercent: number;
  /** Reduced efficiency fraction eta_max / eta_Carnot (0..1). */
  readonly relativeCarnotFraction: number;
  /** Maximum achievable zero-load Peltier cooling temperature span DeltaT_max = 0.5 * Z * T_c^2 (K). */
  readonly peltierMaxDeltaTK: number;
  /** Whether active Peltier cooling against (T_h - T_c) achieves positive net heat pumping. */
  readonly peltierCoolingFeasible: boolean;
  /** Maximum Peltier cooling Coefficient of Performance COP_max (null when DeltaT >= DeltaT_max). */
  readonly peltierMaxCop: number | null;
}

/**
 * Computes maximum thermoelectric power-generation efficiency:
 *   eta_max = ((T_h - T_c) / T_h) * (sqrt(1 + Z * T_avg) - 1) / (sqrt(1 + Z * T_avg) + T_c / T_h),
 * optimal resistance matching ratio m_opt = sqrt(1 + Z * T_avg), and Peltier cooling COP_max.
 */
export function computeThermoelectricDeviceEfficiency(
  input: ThermoelectricDeviceEfficiencyInput,
): ThermoelectricDeviceEfficiencyResult {
  const { hotSideTemperatureK, coldSideTemperatureK } = input;
  if (!Number.isFinite(coldSideTemperatureK) || coldSideTemperatureK <= 0) {
    throw new Error("coldSideTemperatureK must be a finite positive temperature in Kelvin.");
  }
  if (
    !Number.isFinite(hotSideTemperatureK) ||
    hotSideTemperatureK <= coldSideTemperatureK
  ) {
    throw new Error(
      "hotSideTemperatureK must be finite and strictly greater than coldSideTemperatureK.",
    );
  }

  const hasZt = input.zTAverage !== undefined;
  const hasZ = input.zPerK !== undefined;
  if (!hasZt && !hasZ) {
    throw new Error("Either zTAverage or zPerK must be provided.");
  }
  if (hasZt && hasZ) {
    throw new Error("Provide either zTAverage or zPerK, not both.");
  }

  const deltaTK = hotSideTemperatureK - coldSideTemperatureK;
  const averageTemperatureK = 0.5 * (hotSideTemperatureK + coldSideTemperatureK);

  let zTAverage: number;
  let zPerK: number;
  if (hasZt) {
    zTAverage = input.zTAverage as number;
    if (!Number.isFinite(zTAverage) || zTAverage < 0) {
      throw new Error("zTAverage must be a finite non-negative number.");
    }
    zPerK = zTAverage / averageTemperatureK;
  } else {
    zPerK = input.zPerK as number;
    if (!Number.isFinite(zPerK) || zPerK < 0) {
      throw new Error("zPerK must be a finite non-negative number.");
    }
    zTAverage = zPerK * averageTemperatureK;
  }

  const carnotEfficiency = deltaTK / hotSideTemperatureK;
  const mOpt = Math.sqrt(1 + zTAverage);
  const tcOverTh = coldSideTemperatureK / hotSideTemperatureK;
  const relativeCarnotFraction = (mOpt - 1) / (mOpt + tcOverTh);
  const maxEfficiency = carnotEfficiency * relativeCarnotFraction;

  const peltierMaxDeltaTK = 0.5 * zPerK * coldSideTemperatureK * coldSideTemperatureK;
  const thOverTc = hotSideTemperatureK / coldSideTemperatureK;
  const peltierCoolingFeasible = mOpt > thOverTc;
  const peltierMaxCop = peltierCoolingFeasible
    ? (coldSideTemperatureK / deltaTK) * ((mOpt - thOverTc) / (mOpt + 1))
    : null;

  return {
    hotSideTemperatureK,
    coldSideTemperatureK,
    deltaTK,
    averageTemperatureK,
    zTAverage,
    zPerK,
    carnotEfficiency,
    carnotEfficiencyPercent: carnotEfficiency * 100,
    optimalLoadResistanceRatio: mOpt,
    maxEfficiency,
    maxEfficiencyPercent: maxEfficiency * 100,
    relativeCarnotFraction,
    peltierMaxDeltaTK,
    peltierCoolingFeasible,
    peltierMaxCop,
  };
}

// ============================================================================
// 4. Multi-Temperature Engineering (ZT)_eng & Conversion Efficiency (Kim 2015)
// ============================================================================

export interface EngineeringThermoelectricCurveInput {
  /** Temperature-dependent thermoelectric measurements (at least 2 distinct temperatures). */
  readonly points: ReadonlyArray<ThermoelectricStateInput>;
  /** Cold-side boundary T_c (K); defaults to minimum temperature in points. */
  readonly coldSideTemperatureK?: number;
  /** Hot-side boundary T_h (K); defaults to maximum temperature in points. */
  readonly hotSideTemperatureK?: number;
  /** Thermoelectric leg length L in meters for matched-load power density P_d,max (defaults to 2e-3 m = 2 mm). */
  readonly legLengthM?: number;
}

export interface EngineeringThermoelectricCurveResult {
  readonly coldSideTemperatureK: number;
  readonly hotSideTemperatureK: number;
  readonly deltaTK: number;
  readonly legLengthM: number;
  readonly evaluatedPoints: ReadonlyArray<ThermoelectricStateResult>;
  readonly peakZt: number;
  readonly peakZtTemperatureK: number;
  /** Trapezoidal temperature-integrated mean figure of merit (1 / DeltaT) * int_{T_c}^{T_h} zT(T) dT. */
  readonly averageZt: number;
  /** Open-circuit Seebeck voltage V_oc = int_{T_c}^{T_h} S(T) dT (V). */
  readonly openCircuitVoltageV: number;
  /** Kim et al. (PNAS 2015) engineering power factor (PF)_eng = V_oc^2 / int rho(T) dT (W m^-1 K^-1). */
  readonly engineeringPowerFactorWPerMK: number;
  /** Matched-load (R_L = R_int) maximum electrical output power density P_d,max (W m^-2). */
  readonly matchedLoadPowerDensityWPerM2: number;
  /** Matched-load maximum electrical output power density in W cm^-2. */
  readonly matchedLoadPowerDensityWPerCm2: number;
  /** Kim et al. (PNAS 2015) cumulative dimensionless engineering figure of merit (ZT)_eng. */
  readonly zTEngineering: number;
  /** Combined Peltier + Thomson hot-side dimensionless weighting coefficient alpha_hat. */
  readonly alphaHatWeight: number;
  /** Cumulative Joule-heat hot-side return fraction W_J (0.5 for temperature-independent resistivity). */
  readonly jouleHeatWeightWj: number;
  /** Optimal resistance ratio m_opt,eng maximizing cumulative temperature-dependent efficiency. */
  readonly optimalEngineeringLoadRatio: number;
  readonly carnotEfficiency: number;
  readonly carnotEfficiencyPercent: number;
  /** Kim et al. (PNAS 2015) cumulative engineering maximum conversion efficiency eta_max,eng (0..1). */
  readonly engineeringMaxEfficiency: number;
  readonly engineeringMaxEfficiencyPercent: number;
  /** Classic Ioffe efficiency evaluated using temperature-averaged zT for side-by-side comparison. */
  readonly ioffeMaxEfficiencyFromAverageZt: number;
  readonly ioffeMaxEfficiencyFromAverageZtPercent: number;
}

interface ClippedTransportNode {
  readonly temperatureK: number;
  readonly seebeckVPerK: number;
  readonly resistivityOhmM: number;
  readonly totalKappaWPerMK: number;
  readonly zT: number;
}

function interpolateNodeAtTemperature(
  left: ClippedTransportNode,
  right: ClippedTransportNode,
  targetT: number,
): ClippedTransportNode {
  const span = right.temperatureK - left.temperatureK;
  const frac = span <= 0 ? 0 : (targetT - left.temperatureK) / span;
  const seebeckVPerK =
    left.seebeckVPerK + frac * (right.seebeckVPerK - left.seebeckVPerK);
  const resistivityOhmM =
    left.resistivityOhmM + frac * (right.resistivityOhmM - left.resistivityOhmM);
  const totalKappaWPerMK =
    left.totalKappaWPerMK + frac * (right.totalKappaWPerMK - left.totalKappaWPerMK);
  const zT =
    ((seebeckVPerK * seebeckVPerK) / (resistivityOhmM * totalKappaWPerMK)) * targetT;

  return {
    temperatureK: targetT,
    seebeckVPerK,
    resistivityOhmM,
    totalKappaWPerMK,
    zT,
  };
}

/**
 * Evaluates a multi-temperature thermoelectric transport dataset across [T_c, T_h],
 * computing per-point Wiedemann-Franz splits, peak & average zT, and Kim et al.
 * (PNAS 112, 8205, 2015) cumulative engineering figure of merit (ZT)_eng and
 * engineering conversion efficiency eta_max,eng (accounting for Thomson & asymmetric Joule heat).
 */
export function evaluateEngineeringThermoelectricCurve(
  input: EngineeringThermoelectricCurveInput,
): EngineeringThermoelectricCurveResult {
  const { points, legLengthM = 2e-3 } = input;
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error(
      "Engineering thermoelectric curve analysis requires at least 2 temperature points.",
    );
  }
  if (!Number.isFinite(legLengthM) || legLengthM <= 0) {
    throw new Error("legLengthM must be a finite positive leg length in meters.");
  }

  const evaluatedPoints = points
    .map((pt) => evaluateThermoelectricState(pt))
    .sort((a, b) => a.temperatureK - b.temperatureK);

  for (let i = 0; i < evaluatedPoints.length - 1; i += 1) {
    if (
      Math.abs(
        evaluatedPoints[i + 1].temperatureK - evaluatedPoints[i].temperatureK,
      ) <= 1e-9
    ) {
      throw new Error(
        `Duplicate temperature ${evaluatedPoints[i].temperatureK} K detected in points; temperatures must be strictly distinct.`,
      );
    }
  }

  const minMeasuredT = evaluatedPoints[0].temperatureK;
  const maxMeasuredT = evaluatedPoints[evaluatedPoints.length - 1].temperatureK;

  const coldSideTemperatureK = input.coldSideTemperatureK ?? minMeasuredT;
  const hotSideTemperatureK = input.hotSideTemperatureK ?? maxMeasuredT;

  if (!Number.isFinite(coldSideTemperatureK) || !Number.isFinite(hotSideTemperatureK)) {
    throw new Error(
      "coldSideTemperatureK and hotSideTemperatureK must be finite temperatures.",
    );
  }
  if (hotSideTemperatureK <= coldSideTemperatureK) {
    throw new Error(
      "hotSideTemperatureK must be strictly greater than coldSideTemperatureK.",
    );
  }
  if (
    coldSideTemperatureK < minMeasuredT - 1e-9 ||
    hotSideTemperatureK > maxMeasuredT + 1e-9
  ) {
    throw new Error(
      `Operating temperature window [${coldSideTemperatureK}, ${hotSideTemperatureK}] K must lie within measured span [${minMeasuredT}, ${maxMeasuredT}] K.`,
    );
  }

  let peakZt = -Infinity;
  let peakZtTemperatureK = evaluatedPoints[0].temperatureK;
  for (const pt of evaluatedPoints) {
    if (pt.zT > peakZt) {
      peakZt = pt.zT;
      peakZtTemperatureK = pt.temperatureK;
    }
  }

  const rawNodes: ClippedTransportNode[] = evaluatedPoints.map((pt) => ({
    temperatureK: pt.temperatureK,
    seebeckVPerK: pt.seebeckVPerK,
    resistivityOhmM: pt.electricalResistivityOhmM,
    totalKappaWPerMK: pt.totalThermalConductivityWPerMK,
    zT: pt.zT,
  }));

  // Build exact piecewise-linear nodes clipped to [coldSideTemperatureK, hotSideTemperatureK]
  const clippedNodes: ClippedTransportNode[] = [];
  for (let i = 0; i < rawNodes.length - 1; i += 1) {
    const left = rawNodes[i];
    const right = rawNodes[i + 1];
    if (right.temperatureK <= coldSideTemperatureK + 1e-12) {
      continue;
    }
    if (left.temperatureK >= hotSideTemperatureK - 1e-12) {
      break;
    }

    const segStartNode =
      left.temperatureK < coldSideTemperatureK
        ? interpolateNodeAtTemperature(left, right, coldSideTemperatureK)
        : left;
    const segEndNode =
      right.temperatureK > hotSideTemperatureK
        ? interpolateNodeAtTemperature(left, right, hotSideTemperatureK)
        : right;

    if (clippedNodes.length === 0) {
      clippedNodes.push(segStartNode);
    }
    clippedNodes.push(segEndNode);
  }

  const deltaTK = hotSideTemperatureK - coldSideTemperatureK;
  const carnotEfficiency = deltaTK / hotSideTemperatureK;

  let integralSeebeckV = 0;
  let integralResistivityOhmMK = 0;
  let integralKappaWPerM = 0;
  let integralZtK = 0;
  // Simpson-exact quadratic segment integrals for products of piecewise-linear properties and T:
  //   int_{T_c}^{T_h} rho(T) * (T - T_c) dT   and   int_{T_c}^{T_h} S(T) * (2T - T_c) dT
  let integralRhoWeightedJoule = 0;
  let integralSeebeckThomsonHot = 0;

  for (let i = 0; i < clippedNodes.length - 1; i += 1) {
    const a = clippedNodes[i];
    const b = clippedNodes[i + 1];
    const h = b.temperatureK - a.temperatureK;
    if (h <= 0) continue;

    integralSeebeckV += 0.5 * (a.seebeckVPerK + b.seebeckVPerK) * h;
    integralResistivityOhmMK += 0.5 * (a.resistivityOhmM + b.resistivityOhmM) * h;
    integralKappaWPerM += 0.5 * (a.totalKappaWPerMK + b.totalKappaWPerMK) * h;
    integralZtK += 0.5 * (a.zT + b.zT) * h;

    const tMid = 0.5 * (a.temperatureK + b.temperatureK);
    const rhoMid = 0.5 * (a.resistivityOhmM + b.resistivityOhmM);
    const sMid = 0.5 * (a.seebeckVPerK + b.seebeckVPerK);

    integralRhoWeightedJoule +=
      (h / 6) *
      (a.resistivityOhmM * (a.temperatureK - coldSideTemperatureK) +
        4 * rhoMid * (tMid - coldSideTemperatureK) +
        b.resistivityOhmM * (b.temperatureK - coldSideTemperatureK));

    integralSeebeckThomsonHot +=
      (h / 6) *
      (a.seebeckVPerK * (2 * a.temperatureK - coldSideTemperatureK) +
        4 * sMid * (2 * tMid - coldSideTemperatureK) +
        b.seebeckVPerK * (2 * b.temperatureK - coldSideTemperatureK));
  }

  const averageZt = integralZtK / deltaTK;
  const openCircuitVoltageV = integralSeebeckV;
  const jouleHeatWeightWj =
    integralRhoWeightedJoule / (deltaTK * integralResistivityOhmMK);

  const engineeringPowerFactorWPerMK =
    (openCircuitVoltageV * openCircuitVoltageV) / integralResistivityOhmMK;
  const matchedLoadPowerDensityWPerM2 =
    (engineeringPowerFactorWPerMK * deltaTK) / (4 * legLengthM);

  const zTEngineering =
    ((openCircuitVoltageV * openCircuitVoltageV) /
      (integralResistivityOhmMK * integralKappaWPerM)) *
    deltaTK;

  let alphaHatWeight = 1;
  let optimalEngineeringLoadRatio = 1;
  let engineeringMaxEfficiency = 0;

  if (Math.abs(openCircuitVoltageV) > 1e-15 && zTEngineering > 0) {
    // Integration-by-parts exact identity for Kim et al. (PNAS 2015) Peltier + Thomson weight:
    //   alpha_hat = [S(T_h)*T_h - int_{T_c}^{T_h} (int_T^{T_h} tau(T') dT') dT / DeltaT] / (T_h * V_oc / DeltaT)
    //             = int_{T_c}^{T_h} S(T) * (2T - T_c) dT / (T_h * V_oc)
    alphaHatWeight =
      integralSeebeckThomsonHot / (hotSideTemperatureK * openCircuitVoltageV);
    const alpha1 = alphaHatWeight - jouleHeatWeightWj * carnotEfficiency;
    const alpha2 = alphaHatWeight - 2 * jouleHeatWeightWj * carnotEfficiency;
    const radicand = 1 + (zTEngineering * alpha1) / carnotEfficiency;

    if (radicand > 1) {
      optimalEngineeringLoadRatio = Math.sqrt(radicand);
      const denom = alphaHatWeight * optimalEngineeringLoadRatio + alpha2;
      if (denom > 0) {
        engineeringMaxEfficiency =
          carnotEfficiency * ((optimalEngineeringLoadRatio - 1) / denom);
      }
    }
  }

  const ioffeComparison = computeThermoelectricDeviceEfficiency({
    hotSideTemperatureK,
    coldSideTemperatureK,
    zTAverage: Math.max(0, averageZt),
  });

  return {
    coldSideTemperatureK,
    hotSideTemperatureK,
    deltaTK,
    legLengthM,
    evaluatedPoints,
    peakZt,
    peakZtTemperatureK,
    averageZt,
    openCircuitVoltageV,
    engineeringPowerFactorWPerMK,
    matchedLoadPowerDensityWPerM2,
    matchedLoadPowerDensityWPerCm2: matchedLoadPowerDensityWPerM2 * 1e-4,
    zTEngineering,
    alphaHatWeight,
    jouleHeatWeightWj,
    optimalEngineeringLoadRatio,
    carnotEfficiency,
    carnotEfficiencyPercent: carnotEfficiency * 100,
    engineeringMaxEfficiency,
    engineeringMaxEfficiencyPercent: engineeringMaxEfficiency * 100,
    ioffeMaxEfficiencyFromAverageZt: ioffeComparison.maxEfficiency,
    ioffeMaxEfficiencyFromAverageZtPercent: ioffeComparison.maxEfficiencyPercent,
  };
}
