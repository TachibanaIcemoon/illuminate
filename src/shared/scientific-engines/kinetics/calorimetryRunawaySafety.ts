/**
 * Reaction Calorimetry & Stoessel Thermal Runaway Criticality Engine
 *
 * Deterministic chemical-reaction-engineering and thermal-process-safety engine implementing:
 * 1. Adiabatic Temperature Rise (`computeAdiabaticTemperatureRise`):
 *      ΔT_ad = q_rxn / c_p = (-ΔH_rxn * n_lim) / (m_tot * c_p) = (-ΔH_rxn * C_0) / (ρ * c_p)
 *    with Townsend-Tou thermal inertia Φ-factor correction (`computeThermalInertiaPhiFactor`)
 *    and Stoessel ΔT_ad severity classification (< 50 K low, 50..200 K medium, > 200 K high).
 * 2. Isothermal / Semi-Batch Reaction Calorimetry Heat-Flow Integration (`integrateCalorimetryHeatFlow`):
 *    Trapezoidal integration of RC1 / calorimeter heat-release profiles q(t), cumulative thermal
 *    conversion X_conv(t), and peak unreacted thermal accumulation X_ac(t) = X_feed(t) - X_conv(t).
 * 3. Maximum Temperature of the Synthesis Reaction (`computeMTSR`):
 *      MTSR = T_p + X_ac * ΔT_ad
 * 4. Adiabatic Time-to-Maximum-Rate (`computeAdiabaticTmr`) & T_D24 Solver (`solveTemperatureForTargetTmr`, `computeTd24`):
 *    Frank-Kamenetskii zero-order exponential approximation:
 *      TMR_ad(T) = (c_p * R * T^2) / (q(T) * E_a)
 *    and safeguarded Newton-Raphson inversion for T_D24 (temperature where TMR_ad(T_D24) = 24 h = 86,400 s).
 * 5. Stoessel Thermal Runaway Criticality Hazard Classes 1..5 (`classifyStoesselCriticality`, `evaluateReactionRunawaySafety`):
 *    Complete ranking of (T_p, MTSR, MTT, T_D24) per Francis Stoessel, "Thermal Safety of Chemical Processes".
 */

/** Universal molar gas constant R in J·mol⁻¹·K⁻¹ (SI 2019 exact definition). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.314462618;

/** Ice-point offset 0 °C in Kelvin. */
export const ZERO_CELSIUS_IN_KELVIN = 273.15;

/** Seconds per minute. */
export const SECONDS_PER_MINUTE = 60;

/** Seconds per hour. */
export const SECONDS_PER_HOUR = 3600;

/** Seconds in an 8-hour shift (28,800 s) for T_D8 operational response criterion. */
export const SECONDS_IN_8_HOURS = 8 * SECONDS_PER_HOUR;

/** Seconds in 24 hours (86,400 s) defining Stoessel's T_D24 decomposition threshold. */
export const SECONDS_IN_24_HOURS = 24 * SECONDS_PER_HOUR;

/** Stoessel low-to-medium adiabatic temperature rise threshold (50 K). */
export const STOESSEL_LOW_DELTA_T_AD_LIMIT_K = 50;

/** Stoessel medium-to-high adiabatic temperature rise threshold (200 K). */
export const STOESSEL_HIGH_DELTA_T_AD_LIMIT_K = 200;

/** Stoessel thermal runaway criticality hazard classes (1 = lowest hazard, 5 = critical runaway hazard). */
export type StoesselHazardClass = 1 | 2 | 3 | 4 | 5;

/** Stoessel adiabatic temperature rise severity category. */
export type AdiabaticTemperatureRiseSeverity = "low" | "medium" | "high";

/** Stoessel risk level descriptor aligned with hazard classes 1..5. */
export type StoesselRiskLevel =
  | "low"
  | "low_with_accumulation_limit"
  | "moderate_technical_boiloff"
  | "high_evaporative_barrier_dependent"
  | "critical_runaway";

/**
 * Converts Celsius temperature (°C) to absolute Kelvin temperature (K).
 * Throws a RangeError if non-finite or at/below absolute zero (-273.15 °C).
 */
export function celsiusToKelvin(temperatureC: number): number {
  if (!Number.isFinite(temperatureC)) {
    throw new RangeError("Temperature in Celsius must be a finite number.");
  }
  const temperatureK = temperatureC + ZERO_CELSIUS_IN_KELVIN;
  if (!(temperatureK > 0)) {
    throw new RangeError(
      `Temperature ${temperatureC} °C (${temperatureK} K) must be strictly above absolute zero (-273.15 °C).`,
    );
  }
  return temperatureK;
}

/**
 * Converts absolute Kelvin temperature (K) to Celsius (°C).
 * Throws a RangeError if non-finite or <= 0 K.
 */
export function kelvinToCelsius(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(
      `Temperature in Kelvin (${temperatureK}) must be a finite positive number (> 0 K).`,
    );
  }
  return temperatureK - ZERO_CELSIUS_IN_KELVIN;
}

function resolveTemperaturePairK(
  temperatureK: number | undefined,
  temperatureC: number | undefined,
  fieldLabel: string,
): number {
  if (temperatureK !== undefined && temperatureC !== undefined) {
    if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
      throw new RangeError(`${fieldLabel}K (${temperatureK}) must be finite and > 0 K.`);
    }
    const convertedK = celsiusToKelvin(temperatureC);
    if (Math.abs(temperatureK - convertedK) > 1e-4) {
      throw new RangeError(
        `Inconsistent ${fieldLabel}K (${temperatureK} K) and ${fieldLabel}C (${temperatureC} °C = ${convertedK} K).`,
      );
    }
    return temperatureK;
  }
  if (temperatureK !== undefined) {
    if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
      throw new RangeError(`${fieldLabel}K (${temperatureK}) must be finite and > 0 K.`);
    }
    return temperatureK;
  }
  if (temperatureC !== undefined) {
    return celsiusToKelvin(temperatureC);
  }
  throw new RangeError(`Either ${fieldLabel}K or ${fieldLabel}C must be provided.`);
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${name} (${value}) must be a finite positive number (> 0).`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} (${value}) must be a finite non-negative number (>= 0).`);
  }
}

// ============================================================================
// 1. Townsend-Tou Thermal Inertia (Φ-Factor)
// ============================================================================

export type ThermalInertiaPhiInput =
  | {
      readonly sampleMassKg: number;
      readonly sampleSpecificHeatJPerKgK: number;
      readonly vesselMassKg: number;
      readonly vesselSpecificHeatJPerKgK: number;
    }
  | {
      readonly sampleHeatCapacityJPerK: number;
      readonly vesselHeatCapacityJPerK: number;
    };

export interface ThermalInertiaPhiResult {
  /** Townsend-Tou thermal inertia factor Φ = 1 + C_vessel / C_sample (>= 1). */
  readonly phiFactor: number;
  /** Reaction sample heat capacity m_s * c_{p,s} in J·K⁻¹. */
  readonly sampleHeatCapacityJPerK: number;
  /** Test cell / vessel wall effective heat capacity m_v * c_{p,v} in J·K⁻¹. */
  readonly vesselHeatCapacityJPerK: number;
  /** Combined sample + cell heat capacity in J·K⁻¹. */
  readonly totalHeatCapacityJPerK: number;
}

/**
 * Computes the Townsend-Tou thermal inertia factor Φ = 1 + (m_vessel * c_{p,vessel}) / (m_sample * c_{p,sample})
 * used to correct ARC / bomb calorimetry measurements to true plant-scale adiabaticity (Φ -> 1).
 */
export function computeThermalInertiaPhiFactor(
  input: ThermalInertiaPhiInput,
): ThermalInertiaPhiResult {
  let sampleHeatCapacityJPerK: number;
  let vesselHeatCapacityJPerK: number;

  if ("sampleHeatCapacityJPerK" in input) {
    assertPositiveFinite(input.sampleHeatCapacityJPerK, "sampleHeatCapacityJPerK");
    assertNonNegativeFinite(input.vesselHeatCapacityJPerK, "vesselHeatCapacityJPerK");
    sampleHeatCapacityJPerK = input.sampleHeatCapacityJPerK;
    vesselHeatCapacityJPerK = input.vesselHeatCapacityJPerK;
  } else {
    assertPositiveFinite(input.sampleMassKg, "sampleMassKg");
    assertPositiveFinite(input.sampleSpecificHeatJPerKgK, "sampleSpecificHeatJPerKgK");
    assertNonNegativeFinite(input.vesselMassKg, "vesselMassKg");
    assertNonNegativeFinite(input.vesselSpecificHeatJPerKgK, "vesselSpecificHeatJPerKgK");
    sampleHeatCapacityJPerK = input.sampleMassKg * input.sampleSpecificHeatJPerKgK;
    vesselHeatCapacityJPerK = input.vesselMassKg * input.vesselSpecificHeatJPerKgK;
  }

  const totalHeatCapacityJPerK = sampleHeatCapacityJPerK + vesselHeatCapacityJPerK;
  const phiFactor = 1 + vesselHeatCapacityJPerK / sampleHeatCapacityJPerK;

  return {
    phiFactor,
    sampleHeatCapacityJPerK,
    vesselHeatCapacityJPerK,
    totalHeatCapacityJPerK,
  };
}

// ============================================================================
// 2. Adiabatic Temperature Rise (ΔT_ad)
// ============================================================================

export interface AdiabaticTemperatureRiseInput {
  /** Specific heat capacity of the reaction mixture c_p in J·kg⁻¹·K⁻¹ (> 0). */
  readonly specificHeatCapacityJPerKgK: number;
  /** Optional thermal inertia factor Φ >= 1 (default: 1.0 for plant-scale adiabaticity). */
  readonly phiFactor?: number;

  /** Specific exothermic reaction heat release q_rxn in J·kg⁻¹ (>= 0). */
  readonly specificHeatReleaseJPerKg?: number;
  /** Specific exothermic reaction heat release q_rxn in kJ·kg⁻¹ (>= 0). */
  readonly specificHeatReleaseKJPerKg?: number;

  /** Total exothermic heat released by the batch Q_tot in J (>= 0; requires `totalMassKg`). */
  readonly totalHeatReleaseJ?: number;
  /** Total exothermic heat released by the batch Q_tot in kJ (>= 0; requires `totalMassKg`). */
  readonly totalHeatReleaseKJ?: number;

  /**
   * Thermodynamic molar enthalpy of reaction ΔH_rxn in kJ·mol⁻¹ (negative for exothermic reactions, <= 0).
   * Exothermic heat per mole is -ΔH_rxn >= 0.
   */
  readonly reactionEnthalpyKJPerMol?: number;
  /**
   * Positive molar exothermic heat release Q_molar = -ΔH_rxn in kJ·mol⁻¹ (>= 0).
   * Alternative to `reactionEnthalpyKJPerMol`.
   */
  readonly exothermicHeatKJPerMol?: number;

  /** Moles of limiting reactant n_lim in mol (>= 0; used with `totalMassKg` and molar enthalpy). */
  readonly limitingMoles?: number;
  /** Total mass of the reaction mixture m_tot in kg (> 0). */
  readonly totalMassKg?: number;

  /** Initial molar concentration of limiting reactant C_0 in mol·L⁻¹ (>= 0; used with `densityKgPerL`). */
  readonly concentrationMolPerL?: number;
  /** Reaction mixture density ρ in kg·L⁻¹ (numerically equal to g·cm⁻³; > 0). */
  readonly densityKgPerL?: number;
}

export interface AdiabaticTemperatureRiseResult {
  /** True plant-scale (Φ = 1) adiabatic temperature rise ΔT_ad = q_rxn / c_p in Kelvin (K). */
  readonly deltaTAdK: number;
  /** Apparent adiabatic temperature rise ΔT_ad,app = ΔT_ad / Φ in a cell of thermal inertia Φ (K). */
  readonly apparentDeltaTAdK: number;
  /** Thermal inertia factor Φ >= 1 applied. */
  readonly phiFactor: number;
  /** Mixture specific heat capacity c_p in J·kg⁻¹·K⁻¹. */
  readonly specificHeatCapacityJPerKgK: number;
  /** Specific exothermic heat release q_rxn in J·kg⁻¹. */
  readonly specificHeatReleaseJPerKg: number;
  /** Specific exothermic heat release q_rxn in kJ·kg⁻¹. */
  readonly specificHeatReleaseKJPerKg: number;
  /** Stoessel ΔT_ad severity rating: < 50 K ("low"), 50..200 K ("medium"), > 200 K ("high"). */
  readonly severity: AdiabaticTemperatureRiseSeverity;
}

function classifyDeltaTAdSeverity(deltaTAdK: number): AdiabaticTemperatureRiseSeverity {
  if (deltaTAdK < STOESSEL_LOW_DELTA_T_AD_LIMIT_K) {
    return "low";
  }
  if (deltaTAdK <= STOESSEL_HIGH_DELTA_T_AD_LIMIT_K) {
    return "medium";
  }
  return "high";
}

function resolveMolarExothermicHeatJPerMol(
  input: Pick<AdiabaticTemperatureRiseInput, "reactionEnthalpyKJPerMol" | "exothermicHeatKJPerMol">,
): number | undefined {
  const hasEnthalpy = input.reactionEnthalpyKJPerMol !== undefined;
  const hasExotherm = input.exothermicHeatKJPerMol !== undefined;

  if (hasEnthalpy && hasExotherm) {
    throw new RangeError(
      "Provide either reactionEnthalpyKJPerMol (<= 0) or exothermicHeatKJPerMol (>= 0), not both.",
    );
  }
  if (hasEnthalpy) {
    const dh = input.reactionEnthalpyKJPerMol!;
    if (!Number.isFinite(dh) || dh > 0) {
      throw new RangeError(
        `reactionEnthalpyKJPerMol (${dh}) must be finite and <= 0 kJ/mol for an exothermic synthesis/decomposition reaction.`,
      );
    }
    return -dh * 1000;
  }
  if (hasExotherm) {
    const qMol = input.exothermicHeatKJPerMol!;
    assertNonNegativeFinite(qMol, "exothermicHeatKJPerMol");
    return qMol * 1000;
  }
  return undefined;
}

/**
 * Computes the adiabatic temperature rise ΔT_ad (K) of an exothermic chemical reaction
 * from specific reaction heat, total calorimeter heat, molar enthalpy + batch moles/mass,
 * or molar enthalpy + molarity/density.
 */
export function computeAdiabaticTemperatureRise(
  input: AdiabaticTemperatureRiseInput,
): AdiabaticTemperatureRiseResult {
  assertPositiveFinite(input.specificHeatCapacityJPerKgK, "specificHeatCapacityJPerKgK");
  const cp = input.specificHeatCapacityJPerKgK;

  const phiFactor = input.phiFactor ?? 1;
  if (!Number.isFinite(phiFactor) || phiFactor < 1) {
    throw new RangeError(`phiFactor (${phiFactor}) must be finite and >= 1.`);
  }

  let specificHeatReleaseJPerKg: number | undefined;
  let modesMatched = 0;

  // Mode A: Direct specific heat release (J/kg or kJ/kg)
  if (input.specificHeatReleaseJPerKg !== undefined) {
    assertNonNegativeFinite(input.specificHeatReleaseJPerKg, "specificHeatReleaseJPerKg");
    specificHeatReleaseJPerKg = input.specificHeatReleaseJPerKg;
    modesMatched += 1;
  }
  if (input.specificHeatReleaseKJPerKg !== undefined) {
    assertNonNegativeFinite(input.specificHeatReleaseKJPerKg, "specificHeatReleaseKJPerKg");
    specificHeatReleaseJPerKg = input.specificHeatReleaseKJPerKg * 1000;
    modesMatched += 1;
  }

  // Mode B: Total heat release (J or kJ) + totalMassKg
  if (input.totalHeatReleaseJ !== undefined || input.totalHeatReleaseKJ !== undefined) {
    if (input.totalHeatReleaseJ !== undefined && input.totalHeatReleaseKJ !== undefined) {
      throw new RangeError("Provide either totalHeatReleaseJ or totalHeatReleaseKJ, not both.");
    }
    if (input.totalMassKg === undefined) {
      throw new RangeError("totalMassKg (> 0) is required when totalHeatReleaseJ/KJ is used.");
    }
    assertPositiveFinite(input.totalMassKg, "totalMassKg");
    const totalJ =
      input.totalHeatReleaseJ !== undefined
        ? input.totalHeatReleaseJ
        : input.totalHeatReleaseKJ! * 1000;
    assertNonNegativeFinite(totalJ, "totalHeatRelease");
    specificHeatReleaseJPerKg = totalJ / input.totalMassKg;
    modesMatched += 1;
  }

  // Mode C & D: Molar enthalpy / exothermic heat
  const molarExothermicJPerMol = resolveMolarExothermicHeatJPerMol(input);
  if (molarExothermicJPerMol !== undefined) {
    const hasBatchMoles = input.limitingMoles !== undefined || input.totalMassKg !== undefined;
    const hasVolumetric =
      input.concentrationMolPerL !== undefined || input.densityKgPerL !== undefined;

    if (hasBatchMoles && hasVolumetric) {
      throw new RangeError(
        "Provide either (limitingMoles + totalMassKg) or (concentrationMolPerL + densityKgPerL), not both.",
      );
    }
    if (hasBatchMoles) {
      if (input.limitingMoles === undefined || input.totalMassKg === undefined) {
        throw new RangeError(
          "Both limitingMoles (>= 0) and totalMassKg (> 0) are required for batch molar ΔT_ad.",
        );
      }
      assertNonNegativeFinite(input.limitingMoles, "limitingMoles");
      assertPositiveFinite(input.totalMassKg, "totalMassKg");
      specificHeatReleaseJPerKg = (input.limitingMoles * molarExothermicJPerMol) / input.totalMassKg;
      modesMatched += 1;
    } else if (hasVolumetric) {
      if (input.concentrationMolPerL === undefined || input.densityKgPerL === undefined) {
        throw new RangeError(
          "Both concentrationMolPerL (>= 0) and densityKgPerL (> 0) are required for volumetric molar ΔT_ad.",
        );
      }
      assertNonNegativeFinite(input.concentrationMolPerL, "concentrationMolPerL");
      assertPositiveFinite(input.densityKgPerL, "densityKgPerL");
      specificHeatReleaseJPerKg =
        (input.concentrationMolPerL * molarExothermicJPerMol) / input.densityKgPerL;
      modesMatched += 1;
    } else {
      throw new RangeError(
        "Molar enthalpy requires either (limitingMoles + totalMassKg) or (concentrationMolPerL + densityKgPerL).",
      );
    }
  }

  if (modesMatched === 0 || specificHeatReleaseJPerKg === undefined) {
    throw new RangeError(
      "Insufficient heat-release specification to compute ΔT_ad: provide specificHeatRelease, totalHeatRelease + totalMassKg, or molar enthalpy + composition.",
    );
  }
  if (modesMatched > 1) {
    throw new RangeError(
      "Ambiguous ΔT_ad input: specify exactly one heat-release parameterization.",
    );
  }

  const deltaTAdK = specificHeatReleaseJPerKg / cp;
  const apparentDeltaTAdK = deltaTAdK / phiFactor;

  return {
    deltaTAdK,
    apparentDeltaTAdK,
    phiFactor,
    specificHeatCapacityJPerKgK: cp,
    specificHeatReleaseJPerKg,
    specificHeatReleaseKJPerKg: specificHeatReleaseJPerKg / 1000,
    severity: classifyDeltaTAdSeverity(deltaTAdK),
  };
}

// ============================================================================
// 3. Reaction Calorimetry Heat-Flow Integration & Semi-Batch Accumulation
// ============================================================================

export interface CalorimetryPowerSample {
  /** Elapsed time t in seconds (strictly increasing across samples). */
  readonly timeS: number;
  /** Baseline-corrected exothermic reaction heat-release rate q_rxn(t) in Watts (>= 0). */
  readonly heatFlowW: number;
  /** Optional cumulative fraction of limiting reagent dosed X_feed(t) in [0, 1]. */
  readonly dosedFraction?: number;
}

export interface CalorimetryProfilePoint {
  readonly timeS: number;
  readonly heatFlowW: number;
  readonly cumulativeHeatJ: number;
  readonly thermalConversionFraction: number;
  readonly dosedFraction: number | undefined;
  readonly thermalAccumulationFraction: number | undefined;
}

export interface CalorimetryHeatFlowInput {
  /** Time-resolved calorimeter heat-flow trace (>= 2 samples with strictly increasing timeS). */
  readonly samples: ReadonlyArray<CalorimetryPowerSample>;
  /** Final/reference reaction mixture mass m_tot in kg (> 0). */
  readonly totalMassKg: number;
  /** Specific heat capacity c_p in J·kg⁻¹·K⁻¹ (> 0). */
  readonly specificHeatCapacityJPerKgK: number;
  /** Optional total moles of limiting reagent n_lim (> 0) to extract ΔH_rxn in kJ·mol⁻¹. */
  readonly limitingMoles?: number;
  /**
   * Optional constant-rate semi-batch dosing duration t_dose in seconds (> 0) starting at samples[0].timeS.
   * Used to compute X_feed(t) = clamp((t - t_0) / t_dose, 0, 1) when sample-level `dosedFraction` is omitted.
   */
  readonly dosingDurationS?: number;
}

export interface CalorimetryHeatFlowResult {
  readonly totalHeatReleaseJ: number;
  readonly totalHeatReleaseKJ: number;
  readonly specificHeatReleaseJPerKg: number;
  readonly deltaTAdK: number;
  readonly peakHeatFlowW: number;
  readonly peakSpecificPowerWPerKg: number;
  readonly reactionEnthalpyKJPerMol: number | undefined;
  readonly exothermicHeatKJPerMol: number | undefined;
  readonly maxThermalAccumulationFraction: number | undefined;
  readonly timeAtMaxAccumulationS: number | undefined;
  readonly maxAccumulatedDeltaTAdK: number | undefined;
  readonly profile: readonly CalorimetryProfilePoint[];
}

/**
 * Integrates an isothermal / semi-batch reaction calorimetry (RC1) heat-flow curve q_rxn(t)
 * via the trapezoidal rule to determine total reaction heat Q_tot, ΔT_ad, ΔH_rxn,
 * thermal conversion X_conv(t), and maximum unreacted semi-batch thermal accumulation X_ac,max.
 */
export function integrateCalorimetryHeatFlow(
  input: CalorimetryHeatFlowInput,
): CalorimetryHeatFlowResult {
  if (!Array.isArray(input.samples) || input.samples.length < 2) {
    throw new RangeError("At least 2 calorimetry power samples are required for integration.");
  }
  assertPositiveFinite(input.totalMassKg, "totalMassKg");
  assertPositiveFinite(input.specificHeatCapacityJPerKgK, "specificHeatCapacityJPerKgK");

  if (input.limitingMoles !== undefined) {
    assertPositiveFinite(input.limitingMoles, "limitingMoles");
  }
  if (input.dosingDurationS !== undefined) {
    assertPositiveFinite(input.dosingDurationS, "dosingDurationS");
  }

  const n = input.samples.length;
  const cumulativeHeatsJ = new Array<number>(n);
  let runningHeatJ = 0;
  let peakHeatFlowW = 0;

  const hasPerSampleDosing = input.samples.every((s) => s.dosedFraction !== undefined);
  const hasAnySampleDosing = input.samples.some((s) => s.dosedFraction !== undefined);
  if (hasAnySampleDosing && !hasPerSampleDosing) {
    throw new RangeError(
      "If dosedFraction is provided on calorimetry samples, it must be provided on all samples.",
    );
  }

  for (let i = 0; i < n; i += 1) {
    const sample = input.samples[i]!;
    if (!Number.isFinite(sample.timeS)) {
      throw new RangeError(`Sample at index ${i} has non-finite timeS (${sample.timeS}).`);
    }
    assertNonNegativeFinite(sample.heatFlowW, `samples[${i}].heatFlowW`);
    if (sample.dosedFraction !== undefined) {
      if (
        !Number.isFinite(sample.dosedFraction) ||
        sample.dosedFraction < 0 ||
        sample.dosedFraction > 1
      ) {
        throw new RangeError(
          `samples[${i}].dosedFraction (${sample.dosedFraction}) must lie in [0, 1].`,
        );
      }
    }

    if (i > 0) {
      const prev = input.samples[i - 1]!;
      const dt = sample.timeS - prev.timeS;
      if (!(dt > 0)) {
        throw new RangeError(
          `Calorimetry sample times must be strictly increasing (index ${i - 1}: ${prev.timeS} s, index ${i}: ${sample.timeS} s).`,
        );
      }
      runningHeatJ += 0.5 * (prev.heatFlowW + sample.heatFlowW) * dt;
    }

    cumulativeHeatsJ[i] = runningHeatJ;
    if (sample.heatFlowW > peakHeatFlowW) {
      peakHeatFlowW = sample.heatFlowW;
    }
  }

  const totalHeatReleaseJ = runningHeatJ;
  const totalHeatReleaseKJ = totalHeatReleaseJ / 1000;
  const specificHeatReleaseJPerKg = totalHeatReleaseJ / input.totalMassKg;
  const deltaTAdK = specificHeatReleaseJPerKg / input.specificHeatCapacityJPerKgK;
  const peakSpecificPowerWPerKg = peakHeatFlowW / input.totalMassKg;

  const exothermicHeatKJPerMol =
    input.limitingMoles !== undefined ? totalHeatReleaseKJ / input.limitingMoles : undefined;
  const reactionEnthalpyKJPerMol =
    exothermicHeatKJPerMol !== undefined ? -exothermicHeatKJPerMol : undefined;

  const t0 = input.samples[0]!.timeS;
  const trackAccumulation = hasPerSampleDosing || input.dosingDurationS !== undefined;
  let maxThermalAccumulationFraction: number | undefined = trackAccumulation ? 0 : undefined;
  let timeAtMaxAccumulationS: number | undefined = trackAccumulation ? t0 : undefined;

  const profile: CalorimetryProfilePoint[] = new Array<CalorimetryProfilePoint>(n);
  for (let i = 0; i < n; i += 1) {
    const sample = input.samples[i]!;
    const cumJ = cumulativeHeatsJ[i]!;
    const thermalConversionFraction =
      totalHeatReleaseJ > 0 ? Math.min(1, Math.max(0, cumJ / totalHeatReleaseJ)) : 0;

    let dosedFraction: number | undefined;
    let thermalAccumulationFraction: number | undefined;

    if (hasPerSampleDosing) {
      dosedFraction = sample.dosedFraction!;
    } else if (input.dosingDurationS !== undefined) {
      dosedFraction = Math.min(1, Math.max(0, (sample.timeS - t0) / input.dosingDurationS));
    }

    if (dosedFraction !== undefined) {
      thermalAccumulationFraction = Math.max(0, dosedFraction - thermalConversionFraction);
      if (thermalAccumulationFraction > maxThermalAccumulationFraction!) {
        maxThermalAccumulationFraction = thermalAccumulationFraction;
        timeAtMaxAccumulationS = sample.timeS;
      }
    }

    profile[i] = {
      timeS: sample.timeS,
      heatFlowW: sample.heatFlowW,
      cumulativeHeatJ: cumJ,
      thermalConversionFraction,
      dosedFraction,
      thermalAccumulationFraction,
    };
  }

  const maxAccumulatedDeltaTAdK =
    maxThermalAccumulationFraction !== undefined
      ? maxThermalAccumulationFraction * deltaTAdK
      : undefined;

  return {
    totalHeatReleaseJ,
    totalHeatReleaseKJ,
    specificHeatReleaseJPerKg,
    deltaTAdK,
    peakHeatFlowW,
    peakSpecificPowerWPerKg,
    reactionEnthalpyKJPerMol,
    exothermicHeatKJPerMol,
    maxThermalAccumulationFraction,
    timeAtMaxAccumulationS,
    maxAccumulatedDeltaTAdK,
    profile,
  };
}

// ============================================================================
// 4. Maximum Temperature of the Synthesis Reaction (MTSR)
// ============================================================================

export interface MtsrInput {
  /** Process operating temperature T_p in Kelvin (> 0 K). */
  readonly processTemperatureK?: number;
  /** Process operating temperature T_p in Celsius (> -273.15 °C). */
  readonly processTemperatureC?: number;
  /** Full-conversion adiabatic temperature rise ΔT_ad of the synthesis reaction in Kelvin (>= 0 K). */
  readonly deltaTAdK: number;
  /**
   * Unreacted thermal accumulation fraction X_ac in [0, 1] at the moment of cooling failure
   * (default: 1.0 for batch operation or worst-case 100% accumulation).
   */
  readonly thermalAccumulationFraction?: number;
  /**
   * Semi-batch cumulative dosed fraction X_feed in [0, 1].
   * When paired with `thermalConversionFraction`, computes X_ac = max(0, X_feed - X_conv).
   */
  readonly dosedFraction?: number;
  /**
   * Cumulative thermal conversion fraction X_conv = Q_released / Q_total in [0, 1].
   */
  readonly thermalConversionFraction?: number;
}

export interface MtsrResult {
  readonly processTemperatureK: number;
  readonly processTemperatureC: number;
  readonly deltaTAdK: number;
  readonly thermalAccumulationFraction: number;
  /** Adiabatic temperature rise of the accumulated inventory X_ac * ΔT_ad in K. */
  readonly accumulatedDeltaTAdK: number;
  /** Maximum Temperature of the Synthesis Reaction MTSR = T_p + X_ac * ΔT_ad in Kelvin. */
  readonly mtsrK: number;
  /** Maximum Temperature of the Synthesis Reaction MTSR in Celsius. */
  readonly mtsrC: number;
}

function resolveAccumulationFraction(
  input: Pick<
    MtsrInput,
    "thermalAccumulationFraction" | "dosedFraction" | "thermalConversionFraction"
  >,
): number {
  const hasDirect = input.thermalAccumulationFraction !== undefined;
  const hasDosedOrConv =
    input.dosedFraction !== undefined || input.thermalConversionFraction !== undefined;

  if (hasDirect && hasDosedOrConv) {
    throw new RangeError(
      "Provide either thermalAccumulationFraction directly or (dosedFraction + thermalConversionFraction), not both.",
    );
  }

  if (hasDirect) {
    const xAc = input.thermalAccumulationFraction!;
    if (!Number.isFinite(xAc) || xAc < 0 || xAc > 1) {
      throw new RangeError(`thermalAccumulationFraction (${xAc}) must be finite and in [0, 1].`);
    }
    return xAc;
  }

  if (hasDosedOrConv) {
    if (input.dosedFraction === undefined || input.thermalConversionFraction === undefined) {
      throw new RangeError(
        "Both dosedFraction and thermalConversionFraction must be provided together.",
      );
    }
    const xFeed = input.dosedFraction;
    const xConv = input.thermalConversionFraction;
    if (!Number.isFinite(xFeed) || xFeed < 0 || xFeed > 1) {
      throw new RangeError(`dosedFraction (${xFeed}) must be finite and in [0, 1].`);
    }
    if (!Number.isFinite(xConv) || xConv < 0 || xConv > 1) {
      throw new RangeError(`thermalConversionFraction (${xConv}) must be finite and in [0, 1].`);
    }
    if (xConv > xFeed + 1e-9) {
      throw new RangeError(
        `thermalConversionFraction (${xConv}) cannot exceed dosedFraction (${xFeed}).`,
      );
    }
    return Math.max(0, xFeed - xConv);
  }

  return 1;
}

/**
 * Computes Stoessel's Maximum Temperature of the Synthesis Reaction:
 *   MTSR = T_p + X_ac * ΔT_ad
 */
export function computeMTSR(input: MtsrInput): MtsrResult {
  const processTemperatureK = resolveTemperaturePairK(
    input.processTemperatureK,
    input.processTemperatureC,
    "processTemperature",
  );
  assertNonNegativeFinite(input.deltaTAdK, "deltaTAdK");
  const thermalAccumulationFraction = resolveAccumulationFraction(input);

  const accumulatedDeltaTAdK = thermalAccumulationFraction * input.deltaTAdK;
  const mtsrK = processTemperatureK + accumulatedDeltaTAdK;

  return {
    processTemperatureK,
    processTemperatureC: kelvinToCelsius(processTemperatureK),
    deltaTAdK: input.deltaTAdK,
    thermalAccumulationFraction,
    accumulatedDeltaTAdK,
    mtsrK,
    mtsrC: kelvinToCelsius(mtsrK),
  };
}

// ============================================================================
// 5. Adiabatic Time-to-Maximum-Rate TMR_ad(T) (Frank-Kamenetskii) & T_D24
// ============================================================================

/**
 * Temperature-dependent decomposition heat-release kinetics q(T) [W·kg⁻¹] parameterization:
 * - Reference power mode: `q(T) = q_ref * exp((E_a / R) * (1 / T_ref - 1 / T))`
 * - Arrhenius mode: `q(T) = q_decomp * A * exp(-E_a / (R * T))`
 *   where `q_decomp` is given via `specificDecompositionHeatJPerKg`, `specificDecompositionHeatKJPerKg`,
 *   or `c_p * deltaTAdDecompK`.
 */
export interface DecompositionKineticsModel {
  /** Decomposition activation energy E_a in kJ·mol⁻¹ (> 0). */
  readonly activationEnergyKJPerMol: number;
  /** Mixture specific heat capacity c_p in J·kg⁻¹·K⁻¹ (> 0). */
  readonly specificHeatCapacityJPerKgK: number;
  /** Optional thermal inertia factor Φ >= 1 (default: 1.0). */
  readonly phiFactor?: number;

  /** Reference specific heat-release power q_ref in W·kg⁻¹ (> 0) measured at T_ref. */
  readonly refSpecificPowerWPerKg?: number;
  /** Reference temperature T_ref in Kelvin (> 0 K) paired with `refSpecificPowerWPerKg`. */
  readonly refTemperatureK?: number;
  /** Reference temperature T_ref in Celsius (> -273.15 °C) paired with `refSpecificPowerWPerKg`. */
  readonly refTemperatureC?: number;

  /** Arrhenius pre-exponential frequency factor A in s⁻¹ (> 0). */
  readonly preExponentialPerS?: number;
  /** Natural logarithm ln(A / s⁻¹) as an overflow-safe alternative to `preExponentialPerS`. */
  readonly lnPreExponentialPerS?: number;
  /** Specific exothermic decomposition heat q_decomp in J·kg⁻¹ (> 0). */
  readonly specificDecompositionHeatJPerKg?: number;
  /** Specific exothermic decomposition heat q_decomp in kJ·kg⁻¹ (> 0). */
  readonly specificDecompositionHeatKJPerKg?: number;
  /** Adiabatic temperature rise of the decomposition reaction ΔT_ad,decomp in K (> 0; gives q_decomp = c_p * ΔT_ad,decomp). */
  readonly deltaTAdDecompK?: number;
}

export interface AdiabaticTmrInput extends DecompositionKineticsModel {
  /** Initial temperature T_0 in Kelvin (> 0 K) at which TMR_ad(T_0) is evaluated. */
  readonly temperatureK?: number;
  /** Initial temperature T_0 in Celsius (> -273.15 °C) at which TMR_ad(T_0) is evaluated. */
  readonly temperatureC?: number;
  /**
   * Optional direct specific heat-release power q(T_0) in W·kg⁻¹ (> 0) measured directly at T_0.
   * When supplied, `refSpecificPowerWPerKg` / Arrhenius parameters are not required.
   */
  readonly specificPowerAtTempWPerKg?: number;
}

export interface AdiabaticTmrResult {
  readonly temperatureK: number;
  readonly temperatureC: number;
  /** Specific heat-release rate q(T) in W·kg⁻¹ at `temperatureK`. */
  readonly specificPowerWPerKg: number;
  readonly activationEnergyKJPerMol: number;
  readonly activationEnergyJPerMol: number;
  readonly specificHeatCapacityJPerKgK: number;
  /**
   * Frank-Kamenetskii characteristic temperature interval ΔT_FK = R * T² / E_a (K),
   * over which reaction power increases by a factor of e (~2.718).
   */
  readonly frankKamenetskiiDeltaTK: number;
  /** Temperature increment ln(2) * R * T² / E_a (K) that doubles the heat-release rate. */
  readonly rateDoublingDeltaTK: number;
  /** True plant-scale (Φ = 1) Frank-Kamenetskii adiabatic Time-to-Maximum-Rate TMR_ad(T) in seconds. */
  readonly tmrAdSeconds: number;
  /** Plant-scale TMR_ad(T) in minutes. */
  readonly tmrAdMinutes: number;
  /** Plant-scale TMR_ad(T) in hours. */
  readonly tmrAdHours: number;
  /** Thermal inertia factor Φ >= 1. */
  readonly phiFactor: number;
  /** Apparent cell adiabatic TMR = Φ * TMR_ad(T) in seconds. */
  readonly phiCorrectedTmrAdSeconds: number;
  /** Apparent cell adiabatic TMR = Φ * TMR_ad(T) in hours. */
  readonly phiCorrectedTmrAdHours: number;
}

export interface TargetTmrTemperatureResult {
  /** Solved temperature T in Kelvin at which plant-scale TMR_ad(T) = `targetTmrSeconds`. */
  readonly temperatureK: number;
  /** Solved temperature T in Celsius (e.g., T_D24 in °C when target = 24 h). */
  readonly temperatureC: number;
  readonly targetTmrSeconds: number;
  readonly targetTmrHours: number;
  /** Forward-verified plant-scale TMR_ad(T) in seconds at the solved temperature. */
  readonly verifiedTmrAdSeconds: number;
  /** Decomposition specific heat-release power q(T) in W·kg⁻¹ at the solved temperature. */
  readonly specificPowerWPerKg: number;
}

interface NormalizedDecompositionModel {
  readonly eaJPerMol: number;
  readonly eaKJPerMol: number;
  readonly cpJPerKgK: number;
  readonly phiFactor: number;
  /** ln(q_inf) such that ln(q(T)) = lnQInf - eaJPerMol / (R * T), evaluated without exp overflow. */
  readonly lnQInf: number;
  readonly anchorTemperatureK: number;
}

function normalizeDecompositionModel(
  model: DecompositionKineticsModel,
): NormalizedDecompositionModel {
  assertPositiveFinite(model.activationEnergyKJPerMol, "activationEnergyKJPerMol");
  assertPositiveFinite(model.specificHeatCapacityJPerKgK, "specificHeatCapacityJPerKgK");
  const eaKJPerMol = model.activationEnergyKJPerMol;
  const eaJPerMol = eaKJPerMol * 1000;
  const cpJPerKgK = model.specificHeatCapacityJPerKgK;

  const phiFactor = model.phiFactor ?? 1;
  if (!Number.isFinite(phiFactor) || phiFactor < 1) {
    throw new RangeError(`phiFactor (${phiFactor}) must be finite and >= 1.`);
  }

  const hasRefMode =
    model.refSpecificPowerWPerKg !== undefined ||
    model.refTemperatureK !== undefined ||
    model.refTemperatureC !== undefined;

  const hasArrheniusMode =
    model.preExponentialPerS !== undefined ||
    model.lnPreExponentialPerS !== undefined ||
    model.specificDecompositionHeatJPerKg !== undefined ||
    model.specificDecompositionHeatKJPerKg !== undefined ||
    model.deltaTAdDecompK !== undefined;

  if (hasRefMode && hasArrheniusMode) {
    throw new RangeError(
      "Specify decomposition kinetics using either (refSpecificPowerWPerKg + refTemperature) or Arrhenius (preExponential + decompositionHeat), not both.",
    );
  }

  if (hasRefMode) {
    if (model.refSpecificPowerWPerKg === undefined) {
      throw new RangeError("refSpecificPowerWPerKg (> 0) is required in reference-power mode.");
    }
    assertPositiveFinite(model.refSpecificPowerWPerKg, "refSpecificPowerWPerKg");
    const tRefK = resolveTemperaturePairK(
      model.refTemperatureK,
      model.refTemperatureC,
      "refTemperature",
    );
    const lnQInf =
      Math.log(model.refSpecificPowerWPerKg) + eaJPerMol / (GAS_CONSTANT_R_J_PER_MOL_K * tRefK);
    return {
      eaJPerMol,
      eaKJPerMol,
      cpJPerKgK,
      phiFactor,
      lnQInf,
      anchorTemperatureK: tRefK,
    };
  }

  if (hasArrheniusMode) {
    if (
      model.preExponentialPerS !== undefined &&
      model.lnPreExponentialPerS !== undefined
    ) {
      throw new RangeError("Provide either preExponentialPerS or lnPreExponentialPerS, not both.");
    }
    let lnA: number;
    if (model.preExponentialPerS !== undefined) {
      assertPositiveFinite(model.preExponentialPerS, "preExponentialPerS");
      lnA = Math.log(model.preExponentialPerS);
    } else if (model.lnPreExponentialPerS !== undefined) {
      if (!Number.isFinite(model.lnPreExponentialPerS)) {
        throw new RangeError("lnPreExponentialPerS must be a finite number.");
      }
      lnA = model.lnPreExponentialPerS;
    } else {
      throw new RangeError(
        "Arrhenius decomposition kinetics requires preExponentialPerS or lnPreExponentialPerS.",
      );
    }

    let qDecompJPerKg: number | undefined;
    let heatSpecs = 0;
    if (model.specificDecompositionHeatJPerKg !== undefined) {
      assertPositiveFinite(
        model.specificDecompositionHeatJPerKg,
        "specificDecompositionHeatJPerKg",
      );
      qDecompJPerKg = model.specificDecompositionHeatJPerKg;
      heatSpecs += 1;
    }
    if (model.specificDecompositionHeatKJPerKg !== undefined) {
      assertPositiveFinite(
        model.specificDecompositionHeatKJPerKg,
        "specificDecompositionHeatKJPerKg",
      );
      qDecompJPerKg = model.specificDecompositionHeatKJPerKg * 1000;
      heatSpecs += 1;
    }
    if (model.deltaTAdDecompK !== undefined) {
      assertPositiveFinite(model.deltaTAdDecompK, "deltaTAdDecompK");
      qDecompJPerKg = cpJPerKgK * model.deltaTAdDecompK;
      heatSpecs += 1;
    }

    if (heatSpecs !== 1 || qDecompJPerKg === undefined) {
      throw new RangeError(
        "Specify exactly one of specificDecompositionHeatJPerKg, specificDecompositionHeatKJPerKg, or deltaTAdDecompK.",
      );
    }

    return {
      eaJPerMol,
      eaKJPerMol,
      cpJPerKgK,
      phiFactor,
      lnQInf: Math.log(qDecompJPerKg) + lnA,
      anchorTemperatureK: 373.15,
    };
  }

  throw new RangeError(
    "Insufficient decomposition kinetics: provide (refSpecificPowerWPerKg + refTemperature) or Arrhenius (preExponential + decompositionHeat).",
  );
}

/**
 * Evaluates the specific exothermic heat-release rate q(T) in W·kg⁻¹ at `temperatureK`
 * from a temperature-dependent `DecompositionKineticsModel`.
 */
export function evaluateDecompositionSpecificPowerWPerKg(
  model: DecompositionKineticsModel,
  temperatureK: number,
): number {
  assertPositiveFinite(temperatureK, "temperatureK");
  const norm = normalizeDecompositionModel(model);
  const lnQ = norm.lnQInf - norm.eaJPerMol / (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK);
  const q = Math.exp(lnQ);
  if (!Number.isFinite(q) || !(q > 0)) {
    throw new RangeError(
      `Computed specific heat power q(${temperatureK} K) = ${q} W/kg underflowed or overflowed IEEE-754 bounds.`,
    );
  }
  return q;
}

/**
 * Computes the adiabatic Time-to-Maximum-Rate TMR_ad(T) using the Frank-Kamenetskii
 * zero-order exponential approximation:
 *   TMR_ad(T) = (c_p * R * T^2) / (q(T) * E_a)
 */
export function computeAdiabaticTmr(input: AdiabaticTmrInput): AdiabaticTmrResult {
  const temperatureK = resolveTemperaturePairK(
    input.temperatureK,
    input.temperatureC,
    "temperature",
  );
  assertPositiveFinite(input.activationEnergyKJPerMol, "activationEnergyKJPerMol");
  assertPositiveFinite(input.specificHeatCapacityJPerKgK, "specificHeatCapacityJPerKgK");

  const eaJPerMol = input.activationEnergyKJPerMol * 1000;
  const cp = input.specificHeatCapacityJPerKgK;
  const phiFactor = input.phiFactor ?? 1;
  if (!Number.isFinite(phiFactor) || phiFactor < 1) {
    throw new RangeError(`phiFactor (${phiFactor}) must be finite and >= 1.`);
  }

  if (!(eaJPerMol > 2 * GAS_CONSTANT_R_J_PER_MOL_K * temperatureK)) {
    throw new RangeError(
      `Frank-Kamenetskii approximation requires E_a (${input.activationEnergyKJPerMol} kJ/mol) > 2*R*T (${((2 * GAS_CONSTANT_R_J_PER_MOL_K * temperatureK) / 1000).toFixed(3)} kJ/mol) for self-accelerating thermal runaway.`,
    );
  }

  let specificPowerWPerKg: number;
  if (input.specificPowerAtTempWPerKg !== undefined) {
    const hasOtherKinetics =
      input.refSpecificPowerWPerKg !== undefined ||
      input.preExponentialPerS !== undefined ||
      input.lnPreExponentialPerS !== undefined;
    if (hasOtherKinetics) {
      throw new RangeError(
        "Provide either direct specificPowerAtTempWPerKg or a temperature-dependent kinetics model, not both.",
      );
    }
    assertPositiveFinite(input.specificPowerAtTempWPerKg, "specificPowerAtTempWPerKg");
    specificPowerWPerKg = input.specificPowerAtTempWPerKg;
  } else {
    specificPowerWPerKg = evaluateDecompositionSpecificPowerWPerKg(input, temperatureK);
  }

  const frankKamenetskiiDeltaTK =
    (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK * temperatureK) / eaJPerMol;
  const rateDoublingDeltaTK = Math.LN2 * frankKamenetskiiDeltaTK;

  const tmrAdSeconds = (cp * frankKamenetskiiDeltaTK) / specificPowerWPerKg;
  const phiCorrectedTmrAdSeconds = phiFactor * tmrAdSeconds;

  return {
    temperatureK,
    temperatureC: kelvinToCelsius(temperatureK),
    specificPowerWPerKg,
    activationEnergyKJPerMol: input.activationEnergyKJPerMol,
    activationEnergyJPerMol: eaJPerMol,
    specificHeatCapacityJPerKgK: cp,
    frankKamenetskiiDeltaTK,
    rateDoublingDeltaTK,
    tmrAdSeconds,
    tmrAdMinutes: tmrAdSeconds / SECONDS_PER_MINUTE,
    tmrAdHours: tmrAdSeconds / SECONDS_PER_HOUR,
    phiFactor,
    phiCorrectedTmrAdSeconds,
    phiCorrectedTmrAdHours: phiCorrectedTmrAdSeconds / SECONDS_PER_HOUR,
  };
}

/**
 * Solves TMR_ad(T) = `targetTmrSeconds` (plant-scale Φ = 1) for temperature T (K)
 * using safeguarded Newton-Raphson in log-TMR space over (0, E_a / (2 R)).
 * Defaults to `targetTmrSeconds = 86,400 s` (24 hours -> Stoessel's T_D24).
 */
export function solveTemperatureForTargetTmr(
  model: DecompositionKineticsModel,
  targetTmrSeconds: number = SECONDS_IN_24_HOURS,
): TargetTmrTemperatureResult {
  assertPositiveFinite(targetTmrSeconds, "targetTmrSeconds");
  const norm = normalizeDecompositionModel(model);

  const lnTarget = Math.log(targetTmrSeconds);
  const lnConst =
    Math.log(norm.cpJPerKgK * GAS_CONSTANT_R_J_PER_MOL_K) -
    Math.log(norm.eaJPerMol) -
    norm.lnQInf;
  const eaOverR = norm.eaJPerMol / GAS_CONSTANT_R_J_PER_MOL_K;

  // Monotone decreasing upper bound T_max = E_a / (2 R) where d(ln TMR_ad)/dT = 0
  const tMax = 0.5 * eaOverR;
  const evalLnTmr = (t: number): number => lnConst + 2 * Math.log(t) + eaOverR / t;

  const minAchievableLnTmr = evalLnTmr(tMax);
  if (!(lnTarget > minAchievableLnTmr)) {
    throw new RangeError(
      `targetTmrSeconds (${targetTmrSeconds} s) is below the minimum physically achievable Frank-Kamenetskii TMR_ad (${Math.exp(minAchievableLnTmr)} s at T_max = ${tMax.toFixed(1)} K).`,
    );
  }

  // Analytical 2-step fixed-point initial guess around anchorTemperatureK
  const denom0 = lnTarget - lnConst - 2 * Math.log(norm.anchorTemperatureK);
  let tGuess = denom0 > 0 ? eaOverR / denom0 : Math.min(373.15, 0.5 * tMax);
  if (!(tGuess > 0 && tGuess < tMax)) {
    tGuess = Math.min(373.15, 0.5 * tMax);
  } else {
    const denom1 = lnTarget - lnConst - 2 * Math.log(tGuess);
    if (denom1 > 0) {
      const refined = eaOverR / denom1;
      if (refined > 0 && refined < tMax) {
        tGuess = refined;
      }
    }
  }

  // Construct strict bracket [tLow, tHigh] with f(tLow) > 0 > f(tHigh) where f(T) = ln(TMR_ad) - lnTarget
  let tLow = tGuess;
  while (evalLnTmr(tLow) <= lnTarget) {
    tLow *= 0.5;
    if (tLow < 1e-9) {
      throw new RangeError("Failed to bracket lower temperature bound for target TMR_ad.");
    }
  }

  let tHigh = Math.min(tMax, Math.max(tGuess * 1.15, tLow * 1.5));
  while (tHigh < tMax && evalLnTmr(tHigh) >= lnTarget) {
    tHigh = Math.min(tMax, tHigh * 1.5);
  }

  // Safeguarded Newton-Raphson
  let t = tGuess > tLow && tGuess < tHigh ? tGuess : 0.5 * (tLow + tHigh);
  for (let iter = 0; iter < 64; iter += 1) {
    const f = evalLnTmr(t) - lnTarget;
    if (Math.abs(f) <= 1e-13) {
      break;
    }
    if (f > 0) {
      tLow = t;
    } else {
      tHigh = t;
    }

    const df = 2 / t - eaOverR / (t * t);
    const newtonNext = df !== 0 ? t - f / df : Number.NaN;
    const nextT =
      Number.isFinite(newtonNext) && newtonNext > tLow && newtonNext < tHigh
        ? newtonNext
        : 0.5 * (tLow + tHigh);

    if (Math.abs(nextT - t) <= 1e-13 * t) {
      t = nextT;
      break;
    }
    t = nextT;
  }

  const specificPowerWPerKg = Math.exp(norm.lnQInf - eaOverR / t);
  const verifiedTmrAdSeconds =
    (norm.cpJPerKgK * GAS_CONSTANT_R_J_PER_MOL_K * t * t) /
    (specificPowerWPerKg * norm.eaJPerMol);

  return {
    temperatureK: t,
    temperatureC: kelvinToCelsius(t),
    targetTmrSeconds,
    targetTmrHours: targetTmrSeconds / SECONDS_PER_HOUR,
    verifiedTmrAdSeconds,
    specificPowerWPerKg,
  };
}

/**
 * Computes Stoessel's T_D24 — the temperature at which plant-scale adiabatic
 * Time-to-Maximum-Rate TMR_ad(T_D24) equals 24 hours (86,400 s).
 */
export function computeTd24(model: DecompositionKineticsModel): TargetTmrTemperatureResult {
  return solveTemperatureForTargetTmr(model, SECONDS_IN_24_HOURS);
}

// ============================================================================
// 6. Stoessel Thermal Runaway Criticality Classes (1..5)
// ============================================================================

export interface StoesselCriticalityInput {
  /** Process operating temperature T_p in Kelvin (> 0 K). */
  readonly processTemperatureK?: number;
  /** Process operating temperature T_p in Celsius (> -273.15 °C). */
  readonly processTemperatureC?: number;

  /** Maximum Temperature of the Synthesis Reaction MTSR in Kelvin (>= T_p). */
  readonly mtsrK?: number;
  /** Maximum Temperature of the Synthesis Reaction MTSR in Celsius. */
  readonly mtsrC?: number;

  /** Maximum Temperature for Technical Reasons MTT (e.g., boiling point or MAWP limit) in Kelvin (>= T_p). */
  readonly mttK?: number;
  /** Maximum Temperature for Technical Reasons MTT in Celsius. */
  readonly mttC?: number;

  /** Temperature T_D24 at which secondary decomposition TMR_ad = 24 h in Kelvin (> 0 K). */
  readonly td24K?: number;
  /** Temperature T_D24 at which secondary decomposition TMR_ad = 24 h in Celsius. */
  readonly td24C?: number;

  /** Optional synthesis full-conversion ΔT_ad in K (>= 0) to compute `maxSafeAccumulationFractionForTd24`. */
  readonly deltaTAdK?: number;
}

export interface StoesselTemperatureMarginsK {
  /** Safety margin T_D24 - MTSR in K (positive means MTSR stays below T_D24). */
  readonly mtsrToTd24K: number;
  /** Technical boil-off margin MTT - MTSR in K (positive means MTSR stays below MTT). */
  readonly mtsrToMttK: number;
  /** Evaporative barrier margin T_D24 - MTT in K (positive means boiling at MTT stays below T_D24). */
  readonly mttToTd24K: number;
  /** Operating stability margin T_D24 - T_p in K (negative/zero means unstable at T_p). */
  readonly processToTd24K: number;
}

export interface StoesselCriticalityResult {
  /** Stoessel criticality hazard class in 1..5. */
  readonly hazardClass: StoesselHazardClass;
  /** Alias for `hazardClass` (1..5). */
  readonly stoesselClass: StoesselHazardClass;
  /** Structured engineering risk descriptor. */
  readonly riskLevel: StoesselRiskLevel;
  /** Canonical temperature hierarchy string (e.g., "Tp < MTSR < MTT < TD24"). */
  readonly temperatureHierarchy: string;
  readonly processTemperatureK: number;
  readonly processTemperatureC: number;
  readonly mtsrK: number;
  readonly mtsrC: number;
  readonly mttK: number;
  readonly mttC: number;
  readonly td24K: number;
  readonly td24C: number;
  /** True when MTSR >= MTT (synthesis runaway reaches solvent boiling point or technical pressure limit). */
  readonly reachesTechnicalLimitMtt: boolean;
  /** True when MTSR >= T_D24 (synthesis runaway can trigger secondary decomposition within 24 h). */
  readonly triggersSecondaryDecomposition: boolean;
  /** True when MTT < T_D24 (evaporative boiling at MTT caps temperature below T_D24). */
  readonly evaporativeBarrierProtectsDecomposition: boolean;
  /** True when T_D24 <= T_p (secondary decomposition TMR_ad <= 24 h even at normal operating temperature). */
  readonly unstableAtProcessTemperature: boolean;
  /** Signed safety margins in Kelvin between characteristic Stoessel temperatures. */
  readonly marginsK: StoesselTemperatureMarginsK;
  /**
   * Maximum allowable semi-batch accumulation fraction X_ac,max in [0, 1] such that MTSR <= T_D24,
   * computed as clamp((T_D24 - T_p) / ΔT_ad, 0, 1) when `deltaTAdK > 0` is provided.
   */
  readonly maxSafeAccumulationFractionForTd24: number | undefined;
  /** Process-safety engineering recommendations per Stoessel's criticality framework. */
  readonly recommendedSafetyMeasures: readonly string[];
}

function buildTemperatureHierarchyLabel(
  tpK: number,
  mtsrK: number,
  mttK: number,
  td24K: number,
): string {
  const entries = [
    { label: "Tp", value: tpK, order: 0 },
    { label: "MTSR", value: mtsrK, order: 1 },
    { label: "MTT", value: mttK, order: 2 },
    { label: "TD24", value: td24K, order: 3 },
  ].sort((a, b) => (a.value !== b.value ? a.value - b.value : a.order - b.order));

  let result = entries[0]!.label;
  for (let i = 1; i < entries.length; i += 1) {
    const rel = Math.abs(entries[i]!.value - entries[i - 1]!.value) <= 1e-9 ? " = " : " < ";
    result += `${rel}${entries[i]!.label}`;
  }
  return result;
}

/**
 * Classifies a chemical reaction scenario into Francis Stoessel's 5 Criticality Classes (1..5):
 * - Class 1 (`Tp <= MTSR < MTT <= TD24`): Neither MTT nor T_D24 reached; MTT acts as backup cap below T_D24.
 * - Class 2 (`Tp <= MTSR < TD24 < MTT`): Neither MTT nor T_D24 reached immediately, but prolonged adiabatic hold (> 24 h) could trigger decomposition before MTT.
 * - Class 3 (`Tp <= MTT <= MTSR < TD24`): Technical limit MTT (boiling/pressure) reached by synthesis, but secondary decomposition is never triggered (MTSR < T_D24).
 * - Class 4 (`Tp <= MTT < TD24 <= MTSR`): Secondary decomposition could be triggered at MTSR, but evaporative cooling at MTT (< T_D24) acts as an active thermal barrier.
 * - Class 5 (`MTSR >= TD24` and `TD24 <= MTT`, including `TD24 <= Tp`): Secondary decomposition triggered before MTT can protect (or boiling at MTT is already >= T_D24); critical runaway hazard.
 */
export function classifyStoesselCriticality(
  input: StoesselCriticalityInput,
): StoesselCriticalityResult {
  const tpK = resolveTemperaturePairK(
    input.processTemperatureK,
    input.processTemperatureC,
    "processTemperature",
  );
  const mtsrK = resolveTemperaturePairK(input.mtsrK, input.mtsrC, "mtsr");
  const mttK = resolveTemperaturePairK(input.mttK, input.mttC, "mtt");
  const td24K = resolveTemperaturePairK(input.td24K, input.td24C, "td24");

  if (mtsrK + 1e-9 < tpK) {
    throw new RangeError(
      `MTSR (${mtsrK} K) cannot be below processTemperatureK (${tpK} K) for an exothermic reaction.`,
    );
  }
  if (mttK + 1e-9 < tpK) {
    throw new RangeError(
      `Maximum Technical Temperature MTT (${mttK} K) cannot be below normal processTemperatureK (${tpK} K).`,
    );
  }

  let maxSafeAccumulationFractionForTd24: number | undefined;
  if (input.deltaTAdK !== undefined) {
    assertNonNegativeFinite(input.deltaTAdK, "deltaTAdK");
    if (input.deltaTAdK > 0) {
      maxSafeAccumulationFractionForTd24 = Math.min(
        1,
        Math.max(0, (td24K - tpK) / input.deltaTAdK),
      );
    } else {
      maxSafeAccumulationFractionForTd24 = td24K >= tpK ? 1 : 0;
    }
  }

  const reachesTechnicalLimitMtt = mtsrK >= mttK;
  const triggersSecondaryDecomposition = mtsrK >= td24K;
  const evaporativeBarrierProtectsDecomposition = mttK < td24K;
  const unstableAtProcessTemperature = td24K <= tpK;

  let hazardClass: StoesselHazardClass;
  let riskLevel: StoesselRiskLevel;
  let recommendedSafetyMeasures: readonly string[];

  if (!triggersSecondaryDecomposition) {
    // MTSR < TD24: Secondary decomposition is NOT triggered within 24 h
    if (!reachesTechnicalLimitMtt) {
      // MTSR < MTT
      if (mttK <= td24K) {
        hazardClass = 1;
        riskLevel = "low";
        recommendedSafetyMeasures = [
          "No special thermal runaway hardware required beyond standard process control.",
          "Evaporative boiling at MTT naturally caps temperature below TD24 even under extended isolation.",
        ];
      } else {
        hazardClass = 2;
        riskLevel = "low_with_accumulation_limit";
        recommendedSafetyMeasures = [
          "Avoid prolonged adiabatic isolation or uncooled hold times exceeding 24 hours after cooling loss.",
          "Provide backup agitation/cooling restoration or quench capability for multi-day power outages.",
        ];
      }
    } else {
      // MTT <= MTSR < TD24
      hazardClass = 3;
      riskLevel = "moderate_technical_boiloff";
      recommendedSafetyMeasures = [
        "Size reflux condenser or vapor relief system for peak synthesis boil-off rate at MTT.",
        "Ensure solvent loss during evaporative cooling does not concentrate batch to trigger decomposition.",
      ];
    }
  } else {
    // MTSR >= TD24: Synthesis runaway CAN trigger secondary decomposition
    if (evaporativeBarrierProtectsDecomposition) {
      // Tp <= MTT < TD24 <= MTSR
      hazardClass = 4;
      riskLevel = "high_evaporative_barrier_dependent";
      recommendedSafetyMeasures = [
        "Maintain an unobstructed evaporative cooling barrier at MTT (< TD24) via reliable reflux return or emergency pressure relief.",
        "Size emergency relief (DIERS two-phase venting) for peak synthesis heat release at MTT and prevent reactor over-pressurization.",
        "Consider reducing semi-batch feed rate to lower unreacted thermal accumulation so MTSR < TD24 (Class 1–3).",
      ];
    } else {
      // TD24 <= MTT and TD24 <= MTSR (includes TD24 <= Tp)
      hazardClass = 5;
      riskLevel = "critical_runaway";
      recommendedSafetyMeasures = unstableAtProcessTemperature
        ? [
            "CRITICAL: Secondary decomposition TMR_ad <= 24 h at normal operating temperature Tp; batch operation is inherently unstable.",
            "Redesign process immediately: lower operating temperature, switch to continuous micro/tubular flow reactor with minimal hold-up, or change synthetic route.",
          ]
        : [
            "CRITICAL: Evaporative boiling at MTT cannot prevent secondary decomposition because TD24 <= MTT.",
            "Redesign process to reduce MTSR below TD24 (e.g., feed-controlled semi-batch dosing with low X_ac, continuous flow reactor, or higher dilution).",
            "If redesign is infeasible, install SIL-rated safety instrumented interlocks (emergency quench/dump/inhibitor injection) independent of evaporative cooling.",
          ];
    }
  }

  return {
    hazardClass,
    stoesselClass: hazardClass,
    riskLevel,
    temperatureHierarchy: buildTemperatureHierarchyLabel(tpK, mtsrK, mttK, td24K),
    processTemperatureK: tpK,
    processTemperatureC: kelvinToCelsius(tpK),
    mtsrK,
    mtsrC: kelvinToCelsius(mtsrK),
    mttK,
    mttC: kelvinToCelsius(mttK),
    td24K,
    td24C: kelvinToCelsius(td24K),
    reachesTechnicalLimitMtt,
    triggersSecondaryDecomposition,
    evaporativeBarrierProtectsDecomposition,
    unstableAtProcessTemperature,
    marginsK: {
      mtsrToTd24K: td24K - mtsrK,
      mtsrToMttK: mttK - mtsrK,
      mttToTd24K: td24K - mttK,
      processToTd24K: td24K - tpK,
    },
    maxSafeAccumulationFractionForTd24,
    recommendedSafetyMeasures,
  };
}

// ============================================================================
// 7. End-to-End Reaction Calorimetry & Runaway Safety Evaluator
// ============================================================================

export interface ReactionRunawaySafetyInput {
  /** Process operating temperature T_p in Kelvin (> 0 K). */
  readonly processTemperatureK?: number;
  /** Process operating temperature T_p in Celsius (> -273.15 °C). */
  readonly processTemperatureC?: number;

  /** Maximum Temperature for Technical Reasons MTT in Kelvin (>= T_p). */
  readonly mttK?: number;
  /** Maximum Temperature for Technical Reasons MTT in Celsius. */
  readonly mttC?: number;

  /** Either direct `deltaTAdK` (>= 0) or calorimetry/thermochemical parameters via `synthesisCalorimetry`. */
  readonly deltaTAdK?: number;
  readonly synthesisCalorimetry?: AdiabaticTemperatureRiseInput;

  /** Optional unreacted thermal accumulation fraction X_ac in [0, 1] (default: 1.0). */
  readonly thermalAccumulationFraction?: number;
  readonly dosedFraction?: number;
  readonly thermalConversionFraction?: number;

  /**
   * Secondary decomposition characterization: provide either direct `td24K` / `td24C`
   * or a kinetic model `decompositionKinetics` (which computes T_D24, T_D8, TMR_ad(T_p), and TMR_ad(MTSR)).
   */
  readonly td24K?: number;
  readonly td24C?: number;
  readonly decompositionKinetics?: DecompositionKineticsModel;
}

export interface ReactionRunawaySafetyResult {
  readonly deltaTAdK: number;
  readonly deltaTAdSeverity: AdiabaticTemperatureRiseSeverity;
  readonly synthesisRiseDetails: AdiabaticTemperatureRiseResult | undefined;
  readonly mtsr: MtsrResult;
  readonly td24K: number;
  readonly td24C: number;
  /** Temperature T_D8 (K) where decomposition TMR_ad = 8 hours (when `decompositionKinetics` is supplied). */
  readonly td8K: number | undefined;
  /** Temperature T_D8 (°C) where decomposition TMR_ad = 8 hours (when `decompositionKinetics` is supplied). */
  readonly td8C: number | undefined;
  /** Decomposition TMR_ad evaluated at T_p (when `decompositionKinetics` is supplied). */
  readonly tmrAdAtProcessTemp: AdiabaticTmrResult | undefined;
  /** Decomposition TMR_ad evaluated at MTSR (when `decompositionKinetics` is supplied). */
  readonly tmrAdAtMtsr: AdiabaticTmrResult | undefined;
  /** Decomposition TMR_ad evaluated at MTT (when `decompositionKinetics` is supplied). */
  readonly tmrAdAtMtt: AdiabaticTmrResult | undefined;
  readonly criticality: StoesselCriticalityResult;
  /** Convenience top-level Stoessel hazard class 1..5. */
  readonly hazardClass: StoesselHazardClass;
}

/**
 * Performs an end-to-end reaction calorimetry and Stoessel thermal runaway safety assessment:
 * computes ΔT_ad, MTSR, Frank-Kamenetskii TMR_ad(T_p / MTSR / MTT), T_D24, T_D8,
 * Stoessel Criticality Class (1..5), and maximum safe semi-batch accumulation X_ac,max.
 */
export function evaluateReactionRunawaySafety(
  input: ReactionRunawaySafetyInput,
): ReactionRunawaySafetyResult {
  if (input.deltaTAdK !== undefined && input.synthesisCalorimetry !== undefined) {
    throw new RangeError("Provide either deltaTAdK or synthesisCalorimetry, not both.");
  }

  let deltaTAdK: number;
  let synthesisRiseDetails: AdiabaticTemperatureRiseResult | undefined;
  if (input.synthesisCalorimetry !== undefined) {
    synthesisRiseDetails = computeAdiabaticTemperatureRise(input.synthesisCalorimetry);
    deltaTAdK = synthesisRiseDetails.deltaTAdK;
  } else if (input.deltaTAdK !== undefined) {
    assertNonNegativeFinite(input.deltaTAdK, "deltaTAdK");
    deltaTAdK = input.deltaTAdK;
  } else {
    throw new RangeError("Either deltaTAdK or synthesisCalorimetry must be provided.");
  }

  const mtsr = computeMTSR({
    processTemperatureK: input.processTemperatureK,
    processTemperatureC: input.processTemperatureC,
    deltaTAdK,
    thermalAccumulationFraction: input.thermalAccumulationFraction,
    dosedFraction: input.dosedFraction,
    thermalConversionFraction: input.thermalConversionFraction,
  });

  const mttK = resolveTemperaturePairK(input.mttK, input.mttC, "mtt");

  const hasDirectTd24 = input.td24K !== undefined || input.td24C !== undefined;
  const hasKinetics = input.decompositionKinetics !== undefined;
  if (hasDirectTd24 && hasKinetics) {
    throw new RangeError(
      "Provide either direct td24K/td24C or decompositionKinetics (which solves T_D24 automatically), not both.",
    );
  }
  if (!hasDirectTd24 && !hasKinetics) {
    throw new RangeError("Either td24K/td24C or decompositionKinetics must be provided.");
  }

  let td24K: number;
  let td8K: number | undefined;
  let td8C: number | undefined;
  let tmrAdAtProcessTemp: AdiabaticTmrResult | undefined;
  let tmrAdAtMtsr: AdiabaticTmrResult | undefined;
  let tmrAdAtMtt: AdiabaticTmrResult | undefined;

  if (hasKinetics) {
    const kin = input.decompositionKinetics!;
    const td24Solved = computeTd24(kin);
    td24K = td24Solved.temperatureK;

    const td8Solved = solveTemperatureForTargetTmr(kin, SECONDS_IN_8_HOURS);
    td8K = td8Solved.temperatureK;
    td8C = td8Solved.temperatureC;

    tmrAdAtProcessTemp = computeAdiabaticTmr({
      ...kin,
      temperatureK: mtsr.processTemperatureK,
    });
    tmrAdAtMtsr = computeAdiabaticTmr({
      ...kin,
      temperatureK: mtsr.mtsrK,
    });
    tmrAdAtMtt = computeAdiabaticTmr({
      ...kin,
      temperatureK: mttK,
    });
  } else {
    td24K = resolveTemperaturePairK(input.td24K, input.td24C, "td24");
  }

  const criticality = classifyStoesselCriticality({
    processTemperatureK: mtsr.processTemperatureK,
    mtsrK: mtsr.mtsrK,
    mttK,
    td24K,
    deltaTAdK,
  });

  return {
    deltaTAdK,
    deltaTAdSeverity: classifyDeltaTAdSeverity(deltaTAdK),
    synthesisRiseDetails,
    mtsr,
    td24K,
    td24C: kelvinToCelsius(td24K),
    td8K,
    td8C,
    tmrAdAtProcessTemp,
    tmrAdAtMtsr,
    tmrAdAtMtt,
    criticality,
    hazardClass: criticality.hazardClass,
  };
}
