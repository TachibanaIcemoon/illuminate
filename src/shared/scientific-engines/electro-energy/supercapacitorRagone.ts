/**
 * Supercapacitor Nonlinear Integral Capacitance, ESR Drop & Ragone Plot Engine
 *
 * Implements deterministic electrochemical characterization algorithms based on:
 * - IUPAC / Laheäär et al. (Electrochim. Acta 2015, 184, 25–33) & Mathis, Simon, Gogotsi et al.
 *   (Adv. Energy Mater. 2019, 9, 1902007) energy-integral capacitance for nonlinear
 *   pseudocapacitive and hybrid asymmetric Galvanostatic Charge-Discharge (GCD) curves.
 * - Akinwolemiwa, Peng & Chen (J. Electrochem. Soc. 2015, 162, A5054) potential-window-invariant
 *   integral capacitance for three-electrode half-cell measurements.
 * - Stoller & Ruoff (Energy Environ. Sci. 2010, 3, 1294–1301) & IEC 62391-1 IR-drop back-extrapolation
 *   Equivalent Series Resistance (ESR) and symmetric two-electrode cell vs single-electrode
 *   normalization (gravimetric F/g, areal mF/cm², volumetric F/cm³).
 * - Cyclic Voltammetry (CV) closed-contour polygon integration (DC leakage-invariant) and
 *   cathodic energy-integral capacitance.
 * - Multi-rate Ragone plot analysis (Wh/kg vs W/kg and Wh/L vs W/L) with multi-current
 *   IR-drop linear-regression ESR, rate retention %, RC relaxation time constant τ₀, and
 *   publication-grade log-log SVG renderer with constant-discharge-time isochrones.
 */

/** Conversion constant: 1 Wh = 3600 J. */
export const JOULES_PER_WATT_HOUR = 3600;

/** Default series color palette for multi-device Ragone plots. */
const DEFAULT_RAGONE_SERIES_COLORS: ReadonlyArray<string> = [
  "#2563eb",
  "#ea580c",
  "#16a34a",
  "#9333ea",
  "#dc2626",
  "#0891b2",
  "#ca8a04",
  "#4f46e5",
];

export type SupercapacitorCellConfiguration =
  | "two_electrode_symmetric"
  | "two_electrode_asymmetric"
  | "three_electrode";

export type SupercapacitorDischargeRegime =
  | "ideal_edlc"
  | "pseudocapacitive_quasi_linear"
  | "battery_like_nonlinear";

export type IrTransitionMode = "charge_to_discharge" | "ocv_to_discharge";

export interface SupercapacitorNormalizationInput {
  /**
   * Active material mass in grams (g).
   * - For 2-electrode full cells: total active mass of BOTH electrodes (m_+ + m_-).
   * - For 3-electrode half-cells: active mass of the working electrode.
   */
  readonly activeMassGrams?: number;
  /** Convenience active material mass in milligrams (mg); used when activeMassGrams is omitted. */
  readonly activeMassMg?: number;
  /** Geometric electrode or cell footprint area in cm^2. */
  readonly electrodeAreaCm2?: number;
  /** Active electrode or device volume in cm^3. */
  readonly electrodeVolumeCm3?: number;
  /**
   * Convenience active film/device thickness in micrometers (µm); multiplied by
   * electrodeAreaCm2 * 1e-4 when electrodeVolumeCm3 is omitted.
   */
  readonly electrodeThicknessUm?: number;
  /**
   * Electrochemical cell configuration.
   * Defaults to `"three_electrode"` if minimum potential < 0 V, else `"two_electrode_symmetric"`.
   */
  readonly cellConfiguration?: SupercapacitorCellConfiguration;
}

export interface ResolvedSupercapacitorNormalization {
  readonly activeMassGrams: number | null;
  readonly electrodeAreaCm2: number | null;
  readonly electrodeVolumeCm3: number | null;
  readonly cellConfiguration: SupercapacitorCellConfiguration;
}

// ============================================================================
// 1. Galvanostatic Charge-Discharge (GCD) Capacitance, IR Drop & ESR Engine
// ============================================================================

export interface GcdTimePotentialPoint {
  readonly timeSec: number;
  readonly potentialV: number;
  /** Optional explicit phase marker (`"charge"`, `"rest"`, or `"discharge"`). */
  readonly phase?: "charge" | "rest" | "discharge";
}

export interface AnalyzeGcdSupercapacitorInput extends SupercapacitorNormalizationInput {
  /** Time-potential trace (either full charge-[rest]-discharge cycle or discharge branch). */
  readonly points: ReadonlyArray<GcdTimePotentialPoint>;
  /** Constant discharge current magnitude I_d in Amperes (A, > 0). */
  readonly dischargeCurrentAmp?: number;
  /** Alias for symmetric charge/discharge current magnitude I in Amperes (A, > 0). */
  readonly currentAmp?: number;
  /** Convenience discharge current magnitude in milliamperes (mA, > 0). */
  readonly currentMa?: number;
  /** Convenience gravimetric current density in A/g (> 0; requires activeMassGrams or activeMassMg). */
  readonly currentDensityAPerG?: number;
  /** Convenience areal current density in mA/cm^2 (> 0; requires electrodeAreaCm2). */
  readonly currentDensityMaPerCm2?: number;
  /**
   * Optional charge current magnitude I_c in Amperes (A, > 0) when asymmetric charge/discharge
   * currents are used. Defaults to dischargeCurrentAmp.
   */
  readonly chargeCurrentAmp?: number;
  /**
   * Optional explicit pre-reversal peak or open-circuit potential (V) for discharge-only traces
   * whose first point is already recorded after the ohmic IR drop.
   */
  readonly preDischargePotentialV?: number;
  /** Optional explicit ohmic voltage drop ΔV_IR (V, >= 0) for discharge-only traces. */
  readonly irDropVolts?: number;
  /**
   * Current step transition mode governing ESR = ΔV_IR / ΔI:
   * - `"charge_to_discharge"`: ΔI = I_charge + I_discharge (= 2*I for symmetric GCD)
   * - `"ocv_to_discharge"`: ΔI = I_discharge (discharge initiated from open-circuit rest)
   * Auto-detected from `"charge"` vs `"rest"` segments when omitted.
   */
  readonly irTransitionMode?: IrTransitionMode;
}

export interface GcdSupercapacitorResult {
  readonly cellConfiguration: SupercapacitorCellConfiguration;
  readonly dischargeCurrentAmp: number;
  readonly chargeCurrentAmp: number;
  readonly irTransitionMode: IrTransitionMode;
  readonly currentStepDeltaIAmp: number;

  /** Pre-drop peak/OCV potential V_peak (V). */
  readonly peakPotentialV: number;
  /** Post-IR-drop initial effective discharge potential V_max,eff (V). */
  readonly effectiveMaxPotentialV: number;
  /** Discharge cutoff potential V_min (V). */
  readonly minPotentialV: number;
  /** Nominal voltage window V_peak - V_min (V). */
  readonly nominalVoltageWindowV: number;
  /** Effective capacitive voltage window excluding ohmic drop: V_max,eff - V_min (V). */
  readonly effectiveVoltageWindowV: number;

  /** Instantaneous ohmic drop ΔV_IR = V_peak - V_max,eff (V). */
  readonly irDropVolts: number;
  /** Equivalent series resistance ESR = ΔV_IR / ΔI (Ohm). */
  readonly esrOhm: number;
  /** Area-specific resistance ESR * A (Ohm cm^2) when electrodeAreaCm2 is provided. */
  readonly arealEsrOhmCm2: number | null;
  /** Mass-normalized resistance ESR * m (Ohm g) when active mass is provided. */
  readonly gravimetricEsrOhmG: number | null;

  readonly dischargeTimeSec: number;
  readonly chargeTimeSec: number | null;
  readonly dischargeChargeCoulombs: number;
  readonly dischargeCapacityMah: number;
  readonly chargeCoulombs: number | null;
  readonly coulombicEfficiencyPercent: number | null;
  readonly energyEfficiencyPercent: number | null;

  /** Linear constant-slope capacitance C_linear = I_d * Δt_d / ΔV_eff (F). */
  readonly linearCapacitanceF: number;
  /** Nominal-window linear capacitance I_d * Δt_d / ΔV_nominal (F, without IR-drop exclusion). */
  readonly nominalLinearCapacitanceF: number;
  /**
   * IUPAC energy-integral capacitance (F):
   * - 2-electrode cells (V_min >= 0): 2 * I_d * ∫ V(t) dt / (V_max,eff^2 - V_min^2)
   * - 3-electrode half-cells: 2 * I_d * ∫ (V(t) - V_min) dt / (V_max,eff - V_min)^2
   */
  readonly iupacIntegralCapacitanceF: number;
  /** Potential-offset-invariant window integral capacitance 2 * I_d * ∫ (V(t) - V_min) dt / ΔV_eff^2 (F). */
  readonly windowIntegralCapacitanceF: number;
  /** Ratio C_iupac / C_linear (1.0 for ideal triangular EDLC; != 1.0 for nonlinear curves). */
  readonly nonlinearityRatio: number;
  readonly dischargeRegime: SupercapacitorDischargeRegime;

  /** Discharged electrical energy (J). */
  readonly dischargeEnergyJoules: number;
  /** Average discharge power E_discharge / Δt_d (W). */
  readonly averageDischargePowerWatts: number;
  /** Matched-impedance theoretical peak power V_peak^2 / (4 * ESR) (W) when ESR > 0. */
  readonly matchedPeakPowerWatts: number | null;

  // Normalized Capacitances
  readonly linearSpecificCapacitanceFPerG: number | null;
  readonly iupacSpecificCapacitanceFPerG: number | null;
  /**
   * Derived single-electrode specific capacitance 4 * C_cell / m_total (F/g)
   * for symmetric 2-electrode cells (Stoller & Ruoff Eq. 6); null otherwise.
   */
  readonly symmetricSingleElectrodeLinearFPerG: number | null;
  readonly symmetricSingleElectrodeIupacFPerG: number | null;

  readonly linearArealCapacitanceFPerCm2: number | null;
  readonly linearArealCapacitanceMfPerCm2: number | null;
  readonly iupacArealCapacitanceFPerCm2: number | null;
  readonly iupacArealCapacitanceMfPerCm2: number | null;

  readonly linearVolumetricCapacitanceFPerCm3: number | null;
  readonly iupacVolumetricCapacitanceFPerCm3: number | null;

  // Ragone Energy & Power Densities
  readonly specificEnergyWhPerKg: number | null;
  readonly specificPowerWPerKg: number | null;
  readonly matchedPeakSpecificPowerWPerKg: number | null;

  readonly arealEnergyUWhPerCm2: number | null;
  readonly arealPowerMwPerCm2: number | null;

  readonly volumetricEnergyWhPerL: number | null;
  readonly volumetricPowerWPerL: number | null;
}

// ============================================================================
// 2. Cyclic Voltammetry (CV) Integral Capacitance Engine
// ============================================================================

export interface CvPotentialCurrentPoint {
  readonly potentialV: number;
  /** Measured current I in Amperes (A). Optional if currentMa is provided. */
  readonly currentAmp?: number;
  /** Convenience measured current in milliamperes (mA). */
  readonly currentMa?: number;
}

export interface AnalyzeCvSupercapacitorInput extends SupercapacitorNormalizationInput {
  /** Closed or full-cycle CV sweep points (anodic + cathodic branches). */
  readonly points: ReadonlyArray<CvPotentialCurrentPoint>;
  /** Potential scan rate ν in mV/s (> 0). Optional if scanRateVPerSec is provided. */
  readonly scanRateMvPerSec?: number;
  /** Potential scan rate ν in V/s (> 0). */
  readonly scanRateVPerSec?: number;
}

export interface CvSupercapacitorResult {
  readonly cellConfiguration: SupercapacitorCellConfiguration;
  readonly scanRateVPerSec: number;
  readonly scanRateMvPerSec: number;
  readonly minPotentialV: number;
  readonly maxPotentialV: number;
  readonly voltageWindowV: number;
  /** Effective cathodic discharge sweep duration ΔV / ν (s). */
  readonly effectiveDischargeTimeSec: number;

  /** Enclosed CV polygon loop area |∮ I(V) dV| in A·V (= Watts). */
  readonly enclosedLoopAreaAmpVolts: number;
  /** Anodic forward-sweep integrated charge Q_anodic (C). */
  readonly anodicChargeCoulombs: number;
  /** Cathodic reverse-sweep integrated charge magnitude |Q_cathodic| (C). */
  readonly cathodicChargeCoulombs: number;
  /** CV Coulombic efficiency |Q_cathodic| / Q_anodic * 100 (%). */
  readonly coulombicEfficiencyPercent: number | null;

  /** Standard full-loop integral capacitance C_loop = |∮ I dV| / (2 * ν * ΔV) (F). */
  readonly loopIntegralCapacitanceF: number;
  /** Cathodic discharge charge capacitance |Q_cathodic| / ΔV (F). */
  readonly cathodicChargeCapacitanceF: number;
  /**
   * IUPAC cathodic energy-integral capacitance from cathodic discharge sweep:
   * - 2-electrode (V_min >= 0): 2 * E_cathodic / (V_max^2 - V_min^2)
   * - 3-electrode: 2 * E_window,cathodic / (V_max - V_min)^2
   */
  readonly iupacEnergyIntegralCapacitanceF: number;

  /** Cathodic sweep delivered electrical energy (J). */
  readonly cathodicDischargeEnergyJoules: number;
  /** Cathodic sweep average discharge power E_cathodic / (ΔV / ν) (W). */
  readonly averageDischargePowerWatts: number;

  // Normalized Capacitances (based on full-loop & IUPAC energy-integral)
  readonly loopSpecificCapacitanceFPerG: number | null;
  readonly iupacSpecificCapacitanceFPerG: number | null;
  readonly symmetricSingleElectrodeLoopFPerG: number | null;
  readonly symmetricSingleElectrodeIupacFPerG: number | null;

  readonly loopArealCapacitanceFPerCm2: number | null;
  readonly loopArealCapacitanceMfPerCm2: number | null;
  readonly iupacArealCapacitanceFPerCm2: number | null;
  readonly iupacArealCapacitanceMfPerCm2: number | null;

  readonly loopVolumetricCapacitanceFPerCm3: number | null;
  readonly iupacVolumetricCapacitanceFPerCm3: number | null;

  // Ragone Energy & Power Densities
  readonly specificEnergyWhPerKg: number | null;
  readonly specificPowerWPerKg: number | null;
  readonly arealEnergyUWhPerCm2: number | null;
  readonly arealPowerMwPerCm2: number | null;
  readonly volumetricEnergyWhPerL: number | null;
  readonly volumetricPowerWPerL: number | null;
}

// ============================================================================
// 3. Multi-Rate Ragone Plot & SVG Diagram Interfaces
// ============================================================================

export interface RagoneDirectPointInput {
  readonly label?: string;
  readonly specificPowerWPerKg: number;
  readonly specificEnergyWhPerKg: number;
  readonly dischargeTimeSec?: number;
  readonly volumetricPowerWPerL?: number;
  readonly volumetricEnergyWhPerL?: number;
}

export interface RagoneGcdRunInput extends AnalyzeGcdSupercapacitorInput {
  readonly label?: string;
}

export interface RagoneCvRunInput extends AnalyzeCvSupercapacitorInput {
  readonly label?: string;
}

export interface SupercapacitorRagoneSeriesInput extends SupercapacitorNormalizationInput {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
  readonly gcdRuns?: ReadonlyArray<RagoneGcdRunInput>;
  readonly cvRuns?: ReadonlyArray<RagoneCvRunInput>;
  readonly directPoints?: ReadonlyArray<RagoneDirectPointInput>;
}

export interface RagoneCoordinatePoint {
  readonly label: string;
  readonly sourceKind: "gcd" | "cv" | "direct";
  readonly rateValue: number | null;
  readonly rateUnit: "A" | "A/g" | "mV/s" | null;
  readonly dischargeTimeSec: number;

  readonly specificEnergyWhPerKg: number | null;
  readonly specificPowerWPerKg: number | null;
  readonly volumetricEnergyWhPerL: number | null;
  readonly volumetricPowerWPerL: number | null;
  readonly arealEnergyUWhPerCm2: number | null;
  readonly arealPowerMwPerCm2: number | null;

  readonly linearCapacitanceF: number | null;
  readonly iupacIntegralCapacitanceF: number | null;
  readonly specificCapacitanceFPerG: number | null;
  readonly arealCapacitanceMfPerCm2: number | null;
  readonly volumetricCapacitanceFPerCm3: number | null;

  readonly irDropVolts: number | null;
  readonly esrOhm: number | null;
  readonly currentStepDeltaIAmp: number | null;
}

export interface MultiRateEsrRegressionSummary {
  readonly esrOhm: number;
  readonly interceptVolts: number;
  readonly rSquared: number;
  readonly pointCount: number;
}

export interface SupercapacitorRagoneSeriesAnalysis {
  readonly seriesId: string;
  readonly seriesName: string;
  readonly color: string;
  readonly points: ReadonlyArray<RagoneCoordinatePoint>;
  readonly maxSpecificEnergyWhPerKg: number | null;
  readonly powerAtMaxEnergyWPerKg: number | null;
  readonly maxSpecificPowerWPerKg: number | null;
  readonly energyAtMaxPowerWhPerKg: number | null;
  readonly maxVolumetricEnergyWhPerL: number | null;
  readonly maxVolumetricPowerWPerL: number | null;
  /** % of lowest-rate IUPAC integral capacitance retained at highest rate. */
  readonly capacitanceRetentionPercent: number | null;
  /** % of lowest-rate energy density retained at highest rate. */
  readonly energyRetentionPercent: number | null;
  /** Mean single-curve ESR across GCD runs (Ohm). */
  readonly meanEsrOhm: number | null;
  /** Multi-current OLS regression of ΔV_IR vs ΔI across >= 2 distinct GCD rates. */
  readonly multiRateRegressionEsr: MultiRateEsrRegressionSummary | null;
  /** Characteristic RC relaxation time constant τ_0 = ESR * C_int,low-rate (s). */
  readonly characteristicRelaxationTimeSec: number | null;
}

export interface RagoneSvgRenderOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly subtitle?: string;
  /** `"gravimetric"` renders Wh/kg vs W/kg (default); `"volumetric"` renders Wh/L vs W/L. */
  readonly metricMode?: "gravimetric" | "volumetric";
  /** Draw dashed diagonal constant-discharge-time isochrones τ = E / P (defaults to true). */
  readonly showTimeIsochrones?: boolean;
  /** Annotate individual rate labels next to Ragone data markers (defaults to true). */
  readonly showPointLabels?: boolean;
}

export interface AnalyzeSupercapacitorRagoneInput {
  readonly series: ReadonlyArray<SupercapacitorRagoneSeriesInput>;
  readonly svgOptions?: RagoneSvgRenderOptions;
}

export interface SupercapacitorRagoneResult {
  readonly series: ReadonlyArray<SupercapacitorRagoneSeriesAnalysis>;
  readonly highestEnergySeriesId: string | null;
  readonly highestPowerSeriesId: string | null;
  readonly bestRateRetentionSeriesId: string | null;
  readonly svg: string;
}

// ============================================================================
// Internal Numerical & Validation Helpers
// ============================================================================

interface LinearRegressionSummary {
  readonly slope: number;
  readonly intercept: number;
  readonly rSquared: number;
}

function fitOrdinaryLeastSquares(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): LinearRegressionSummary {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new Error("Linear regression requires at least 2 paired data points.");
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i]!;
    sumY += ys[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0) {
    throw new Error("Linear regression requires distinct independent variable values.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = ys[i]! - (intercept + slope * xs[i]!);
    ssRes += residual * residual;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;

  return { slope, intercept, rSquared };
}

function resolveNormalization(
  input: SupercapacitorNormalizationInput,
  minPotentialV: number,
): ResolvedSupercapacitorNormalization {
  let activeMassGrams: number | null = null;
  if (input.activeMassGrams !== undefined) {
    if (!Number.isFinite(input.activeMassGrams) || input.activeMassGrams <= 0) {
      throw new Error("activeMassGrams must be a finite positive number.");
    }
    activeMassGrams = input.activeMassGrams;
  } else if (input.activeMassMg !== undefined) {
    if (!Number.isFinite(input.activeMassMg) || input.activeMassMg <= 0) {
      throw new Error("activeMassMg must be a finite positive number.");
    }
    activeMassGrams = input.activeMassMg * 1e-3;
  }

  let electrodeAreaCm2: number | null = null;
  if (input.electrodeAreaCm2 !== undefined) {
    if (!Number.isFinite(input.electrodeAreaCm2) || input.electrodeAreaCm2 <= 0) {
      throw new Error("electrodeAreaCm2 must be a finite positive number.");
    }
    electrodeAreaCm2 = input.electrodeAreaCm2;
  }

  let electrodeVolumeCm3: number | null = null;
  if (input.electrodeVolumeCm3 !== undefined) {
    if (!Number.isFinite(input.electrodeVolumeCm3) || input.electrodeVolumeCm3 <= 0) {
      throw new Error("electrodeVolumeCm3 must be a finite positive number.");
    }
    electrodeVolumeCm3 = input.electrodeVolumeCm3;
  } else if (input.electrodeThicknessUm !== undefined) {
    if (!Number.isFinite(input.electrodeThicknessUm) || input.electrodeThicknessUm <= 0) {
      throw new Error("electrodeThicknessUm must be a finite positive number.");
    }
    if (electrodeAreaCm2 !== null) {
      // 1 µm = 10^-4 cm => V (cm^3) = A (cm^2) * d (µm) * 10^-4
      electrodeVolumeCm3 = electrodeAreaCm2 * input.electrodeThicknessUm * 1e-4;
    }
  }

  const cellConfiguration: SupercapacitorCellConfiguration =
    input.cellConfiguration ??
    (minPotentialV < -1e-9 ? "three_electrode" : "two_electrode_symmetric");

  return {
    activeMassGrams,
    electrodeAreaCm2,
    electrodeVolumeCm3,
    cellConfiguration,
  };
}

function mergeNormalization(
  parent: SupercapacitorNormalizationInput,
  child: SupercapacitorNormalizationInput,
): SupercapacitorNormalizationInput {
  return {
    activeMassGrams: child.activeMassGrams ?? parent.activeMassGrams,
    activeMassMg:
      child.activeMassGrams !== undefined
        ? undefined
        : (child.activeMassMg ?? parent.activeMassMg),
    electrodeAreaCm2: child.electrodeAreaCm2 ?? parent.electrodeAreaCm2,
    electrodeVolumeCm3: child.electrodeVolumeCm3 ?? parent.electrodeVolumeCm3,
    electrodeThicknessUm:
      child.electrodeVolumeCm3 !== undefined
        ? undefined
        : (child.electrodeThicknessUm ?? parent.electrodeThicknessUm),
    cellConfiguration: child.cellConfiguration ?? parent.cellConfiguration,
  };
}

function resolveGcdCurrents(
  input: AnalyzeGcdSupercapacitorInput,
  norm: ResolvedSupercapacitorNormalization,
): { readonly dischargeCurrentAmp: number; readonly chargeCurrentAmp: number } {
  let dischargeCurrentAmp: number | null = null;

  if (input.dischargeCurrentAmp !== undefined) {
    dischargeCurrentAmp = input.dischargeCurrentAmp;
  } else if (input.currentAmp !== undefined) {
    dischargeCurrentAmp = input.currentAmp;
  } else if (input.currentMa !== undefined) {
    dischargeCurrentAmp = input.currentMa * 1e-3;
  } else if (input.currentDensityAPerG !== undefined) {
    if (!Number.isFinite(input.currentDensityAPerG) || input.currentDensityAPerG <= 0) {
      throw new Error("currentDensityAPerG must be a finite positive number.");
    }
    if (norm.activeMassGrams === null) {
      throw new Error(
        "activeMassGrams (or activeMassMg) is required when specifying currentDensityAPerG.",
      );
    }
    dischargeCurrentAmp = input.currentDensityAPerG * norm.activeMassGrams;
  } else if (input.currentDensityMaPerCm2 !== undefined) {
    if (
      !Number.isFinite(input.currentDensityMaPerCm2) ||
      input.currentDensityMaPerCm2 <= 0
    ) {
      throw new Error("currentDensityMaPerCm2 must be a finite positive number.");
    }
    if (norm.electrodeAreaCm2 === null) {
      throw new Error(
        "electrodeAreaCm2 is required when specifying currentDensityMaPerCm2.",
      );
    }
    dischargeCurrentAmp =
      input.currentDensityMaPerCm2 * 1e-3 * norm.electrodeAreaCm2;
  }

  if (
    dischargeCurrentAmp === null ||
    !Number.isFinite(dischargeCurrentAmp) ||
    dischargeCurrentAmp <= 0
  ) {
    throw new Error(
      "A finite positive discharge current must be provided (dischargeCurrentAmp, currentAmp, currentMa, currentDensityAPerG, or currentDensityMaPerCm2).",
    );
  }

  const chargeCurrentAmp =
    input.chargeCurrentAmp !== undefined ? input.chargeCurrentAmp : dischargeCurrentAmp;

  if (!Number.isFinite(chargeCurrentAmp) || chargeCurrentAmp <= 0) {
    throw new Error("chargeCurrentAmp must be a finite positive number.");
  }

  return { dischargeCurrentAmp, chargeCurrentAmp };
}

function classifyDischargeRegime(
  nonlinearityRatio: number,
): SupercapacitorDischargeRegime {
  const deviation = Math.abs(nonlinearityRatio - 1);
  if (deviation <= 0.05) {
    return "ideal_edlc";
  }
  if (deviation <= 0.15) {
    return "pseudocapacitive_quasi_linear";
  }
  return "battery_like_nonlinear";
}

/**
 * IEC 62391-1 linear back-extrapolation of initial post-reversal discharge points
 * back to `reversalTimeSec` to isolate instantaneous ohmic drop ΔV_IR from capacitive
 * voltage decay during discrete potentiostat sampling intervals.
 */
function backExtrapolatePostDropPotential(
  rawDischarge: ReadonlyArray<{ readonly timeSec: number; readonly potentialV: number }>,
  reversalTimeSec: number,
  preDropPotentialV: number,
): number {
  const first = rawDischarge[0]!;
  const dt0 = first.timeSec - reversalTimeSec;
  if (dt0 <= 1e-9 || rawDischarge.length < 2) {
    return Math.min(preDropPotentialV, first.potentialV);
  }

  const totalSpan = Math.max(
    1e-9,
    rawDischarge[rawDischarge.length - 1]!.timeSec - first.timeSec,
  );
  const localWindow: Array<{ readonly timeSec: number; readonly potentialV: number }> = [
    first,
  ];
  for (let i = 1; i < rawDischarge.length && localWindow.length < 4; i += 1) {
    const pt = rawDischarge[i]!;
    if (i === 1 || pt.timeSec - first.timeSec <= 0.1 * totalSpan) {
      if (pt.timeSec > localWindow[localWindow.length - 1]!.timeSec + 1e-12) {
        localWindow.push(pt);
      }
    } else {
      break;
    }
  }

  if (localWindow.length < 2) {
    return Math.min(preDropPotentialV, first.potentialV);
  }

  const ols = fitOrdinaryLeastSquares(
    localWindow.map((p) => p.timeSec),
    localWindow.map((p) => p.potentialV),
  );
  const extrapolated = ols.intercept + ols.slope * reversalTimeSec;
  return Math.min(preDropPotentialV, Math.max(first.potentialV, extrapolated));
}

function integrateTrapezoidalPotentialTime(
  pts: ReadonlyArray<{ readonly timeSec: number; readonly potentialV: number }>,
): number {
  let area = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const dt = pts[i + 1]!.timeSec - pts[i]!.timeSec;
    if (dt > 0) {
      area += 0.5 * (pts[i]!.potentialV + pts[i + 1]!.potentialV) * dt;
    }
  }
  return area;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSvgColor(raw: string | undefined, fallback = "#2563eb"): string {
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

// ============================================================================
// Public Electrochemical Analysis Functions
// ============================================================================

/**
 * Analyzes a Galvanostatic Charge-Discharge (GCD) trace to extract:
 * - Instantaneous `IR_drop` and Equivalent Series Resistance (`ESR`)
 * - Linear constant-slope capacitance and IUPAC energy-integral nonlinear capacitance
 * - Gravimetric (`F/g`), symmetric single-electrode (`4*C_cell/m_total`), areal (`mF/cm²`),
 *   and volumetric (`F/cm³`) normalizations
 * - Coulombic efficiency (`CE%`), round-trip energy efficiency (`EE%`), and Ragone plot
 *   specific/volumetric/areal energy & power coordinates.
 */
export function analyzeGcdSupercapacitor(
  input: AnalyzeGcdSupercapacitorInput,
): GcdSupercapacitorResult {
  const { points } = input;
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("GCD supercapacitor analysis requires at least 2 data points.");
  }
  if (
    input.irDropVolts !== undefined &&
    (!Number.isFinite(input.irDropVolts) || input.irDropVolts < 0)
  ) {
    throw new Error("irDropVolts must be a finite non-negative number.");
  }
  if (
    input.preDischargePotentialV !== undefined &&
    !Number.isFinite(input.preDischargePotentialV)
  ) {
    throw new Error("preDischargePotentialV must be a finite number.");
  }

  const indexed = points
    .map((pt, index) => {
      if (!pt || !Number.isFinite(pt.timeSec) || !Number.isFinite(pt.potentialV)) {
        throw new Error(`Invalid non-finite GCD point at index ${index}.`);
      }
      return {
        timeSec: pt.timeSec,
        potentialV: pt.potentialV,
        phase: pt.phase,
        index,
      };
    })
    .sort((a, b) => a.timeSec - b.timeSec || a.index - b.index);

  if (indexed[indexed.length - 1]!.timeSec <= indexed[0]!.timeSec) {
    throw new Error("GCD points must span a strictly positive time duration.");
  }

  const hasExplicitPhase = indexed.some((pt) => pt.phase !== undefined);

  let chargeSegment: Array<{ readonly timeSec: number; readonly potentialV: number }> = [];
  let dischargeSegment: Array<{ readonly timeSec: number; readonly potentialV: number }> = [];
  let detectedTransitionMode: IrTransitionMode = "charge_to_discharge";
  let peakPotentialV: number;
  let effectiveMaxPotentialV: number;

  if (hasExplicitPhase) {
    const chargePts = indexed.filter((p) => p.phase === "charge");
    const restPts = indexed.filter((p) => p.phase === "rest");
    const rawDischarge = indexed.filter((p) => p.phase === "discharge");

    if (rawDischarge.length < 2) {
      throw new Error(
        "Explicitly phased GCD trace must include at least 2 'discharge' points.",
      );
    }

    chargeSegment = chargePts.map((p) => ({
      timeSec: p.timeSec,
      potentialV: p.potentialV,
    }));

    if (restPts.length > 0) {
      detectedTransitionMode = "ocv_to_discharge";
      const lastRest = restPts[restPts.length - 1]!;
      const preDropV = input.preDischargePotentialV ?? lastRest.potentialV;
      const postDropV =
        input.irDropVolts !== undefined
          ? preDropV - input.irDropVolts
          : backExtrapolatePostDropPotential(rawDischarge, lastRest.timeSec, preDropV);
      peakPotentialV = preDropV;
      effectiveMaxPotentialV = postDropV;
      dischargeSegment =
        rawDischarge[0]!.timeSec > lastRest.timeSec + 1e-9
          ? [
              { timeSec: lastRest.timeSec, potentialV: postDropV },
              ...rawDischarge.map((p) => ({
                timeSec: p.timeSec,
                potentialV: p.potentialV,
              })),
            ]
          : rawDischarge.map((p, idx) => ({
              timeSec: p.timeSec,
              potentialV: idx === 0 ? postDropV : p.potentialV,
            }));
    } else if (chargePts.length > 0) {
      detectedTransitionMode = "charge_to_discharge";
      const lastCharge = chargePts[chargePts.length - 1]!;
      const preDropV = input.preDischargePotentialV ?? lastCharge.potentialV;
      const postDropV =
        input.irDropVolts !== undefined
          ? preDropV - input.irDropVolts
          : backExtrapolatePostDropPotential(rawDischarge, lastCharge.timeSec, preDropV);
      peakPotentialV = preDropV;
      effectiveMaxPotentialV = postDropV;
      dischargeSegment =
        rawDischarge[0]!.timeSec > lastCharge.timeSec + 1e-9
          ? [
              { timeSec: lastCharge.timeSec, potentialV: postDropV },
              ...rawDischarge.map((p) => ({
                timeSec: p.timeSec,
                potentialV: p.potentialV,
              })),
            ]
          : rawDischarge.map((p, idx) => ({
              timeSec: p.timeSec,
              potentialV: idx === 0 ? postDropV : p.potentialV,
            }));
    } else {
      const firstD = rawDischarge[0]!;
      effectiveMaxPotentialV = firstD.potentialV;
      if (input.irDropVolts !== undefined) {
        peakPotentialV = effectiveMaxPotentialV + input.irDropVolts;
      } else if (input.preDischargePotentialV !== undefined) {
        if (input.preDischargePotentialV < effectiveMaxPotentialV - 1e-12) {
          throw new Error(
            "preDischargePotentialV cannot be lower than initial discharge potential.",
          );
        }
        peakPotentialV = Math.max(effectiveMaxPotentialV, input.preDischargePotentialV);
      } else {
        peakPotentialV = effectiveMaxPotentialV;
      }
      dischargeSegment = rawDischarge.map((p) => ({
        timeSec: p.timeSec,
        potentialV: p.potentialV,
      }));
    }
  } else {
    let peakIdx = 0;
    for (let i = 1; i < indexed.length; i += 1) {
      if (indexed[i]!.potentialV >= indexed[peakIdx]!.potentialV - 1e-12) {
        if (indexed[i]!.potentialV > indexed[peakIdx]!.potentialV + 1e-12) {
          peakIdx = i;
        } else if (i === peakIdx + 1) {
          peakIdx = i;
        }
      }
    }

    const firstV = indexed[0]!.potentialV;
    const peakPt = indexed[peakIdx]!;
    const lastV = indexed[indexed.length - 1]!.potentialV;

    const hasRisingChargeBranch =
      peakIdx > 0 &&
      peakIdx < indexed.length - 1 &&
      peakPt.potentialV > firstV + 1e-9 &&
      peakPt.potentialV > lastV + 1e-9;

    if (hasRisingChargeBranch) {
      chargeSegment = indexed.slice(0, peakIdx + 1).map((p) => ({
        timeSec: p.timeSec,
        potentialV: p.potentialV,
      }));
      const rawDischarge = indexed.slice(peakIdx + 1).map((p) => ({
        timeSec: p.timeSec,
        potentialV: p.potentialV,
      }));

      peakPotentialV = input.preDischargePotentialV ?? peakPt.potentialV;

      if (input.irDropVolts !== undefined) {
        effectiveMaxPotentialV = peakPotentialV - input.irDropVolts;
      } else if (rawDischarge.length === 1) {
        effectiveMaxPotentialV = peakPotentialV;
      } else {
        effectiveMaxPotentialV = backExtrapolatePostDropPotential(
          rawDischarge,
          peakPt.timeSec,
          peakPotentialV,
        );
      }

      dischargeSegment =
        rawDischarge[0]!.timeSec > peakPt.timeSec + 1e-9
          ? [
              { timeSec: peakPt.timeSec, potentialV: effectiveMaxPotentialV },
              ...rawDischarge,
            ]
          : rawDischarge.map((p, idx) => ({
              timeSec: p.timeSec,
              potentialV: idx === 0 ? effectiveMaxPotentialV : p.potentialV,
            }));
    } else {
      const p0 = indexed[0]!;
      const p1 = indexed[1]!;
      const totalSpan = indexed[indexed.length - 1]!.timeSec - p0.timeSec;
      const dt01 = p1.timeSec - p0.timeSec;
      const dv01 = p0.potentialV - p1.potentialV;

      let hasEmbeddedInstantaneousDrop = false;
      if (
        indexed.length >= 3 &&
        dv01 > 0 &&
        input.irDropVolts === undefined &&
        input.preDischargePotentialV === undefined
      ) {
        if (dt01 <= 1e-6) {
          hasEmbeddedInstantaneousDrop = true;
        } else if (dt01 <= 0.01 * totalSpan) {
          const restSpan = indexed[indexed.length - 1]!.timeSec - p1.timeSec;
          const restDv = p1.potentialV - indexed[indexed.length - 1]!.potentialV;
          const avgPostSlope = restSpan > 0 ? restDv / restSpan : 0;
          const initialStepSlope = dv01 / dt01;
          if (avgPostSlope > 0 && initialStepSlope > 12 * avgPostSlope) {
            hasEmbeddedInstantaneousDrop = true;
          }
        }
      }

      if (hasEmbeddedInstantaneousDrop) {
        const postPts = indexed.slice(1).map((p) => ({
          timeSec: p.timeSec,
          potentialV: p.potentialV,
        }));
        peakPotentialV = p0.potentialV;
        effectiveMaxPotentialV = backExtrapolatePostDropPotential(
          postPts,
          p0.timeSec,
          peakPotentialV,
        );
        dischargeSegment =
          postPts[0]!.timeSec > p0.timeSec + 1e-9
            ? [{ timeSec: p0.timeSec, potentialV: effectiveMaxPotentialV }, ...postPts]
            : postPts.map((p, idx) => ({
                timeSec: p.timeSec,
                potentialV: idx === 0 ? effectiveMaxPotentialV : p.potentialV,
              }));
      } else {
        effectiveMaxPotentialV = p0.potentialV;
        if (input.irDropVolts !== undefined) {
          peakPotentialV = effectiveMaxPotentialV + input.irDropVolts;
        } else if (input.preDischargePotentialV !== undefined) {
          if (input.preDischargePotentialV < effectiveMaxPotentialV - 1e-12) {
            throw new Error(
              "preDischargePotentialV cannot be lower than initial discharge potential.",
            );
          }
          peakPotentialV = Math.max(
            effectiveMaxPotentialV,
            input.preDischargePotentialV,
          );
        } else {
          peakPotentialV = effectiveMaxPotentialV;
        }
        dischargeSegment = indexed.map((p) => ({
          timeSec: p.timeSec,
          potentialV: p.potentialV,
        }));
      }
    }
  }

  const minPotentialV = dischargeSegment[dischargeSegment.length - 1]!.potentialV;
  const effectiveVoltageWindowV = effectiveMaxPotentialV - minPotentialV;
  const nominalVoltageWindowV = peakPotentialV - minPotentialV;

  if (effectiveVoltageWindowV <= 1e-9 || nominalVoltageWindowV <= 1e-9) {
    throw new Error(
      "Discharge curve must exhibit a strictly positive effective voltage drop (V_max,eff > V_min).",
    );
  }

  const dischargeTimeSec =
    dischargeSegment[dischargeSegment.length - 1]!.timeSec -
    dischargeSegment[0]!.timeSec;
  if (dischargeTimeSec <= 0) {
    throw new Error("Discharge segment must span a strictly positive time duration.");
  }

  const norm = resolveNormalization(input, minPotentialV);
  const { dischargeCurrentAmp, chargeCurrentAmp } = resolveGcdCurrents(input, norm);

  const irTransitionMode: IrTransitionMode =
    input.irTransitionMode ?? detectedTransitionMode;
  const currentStepDeltaIAmp =
    irTransitionMode === "charge_to_discharge"
      ? chargeCurrentAmp + dischargeCurrentAmp
      : dischargeCurrentAmp;

  const irDropVolts = Math.max(0, peakPotentialV - effectiveMaxPotentialV);
  const esrOhm = irDropVolts / currentStepDeltaIAmp;

  const arealEsrOhmCm2 =
    norm.electrodeAreaCm2 !== null ? esrOhm * norm.electrodeAreaCm2 : null;
  const gravimetricEsrOhmG =
    norm.activeMassGrams !== null ? esrOhm * norm.activeMassGrams : null;

  const dischargeChargeCoulombs = dischargeCurrentAmp * dischargeTimeSec;
  const dischargeCapacityMah = dischargeChargeCoulombs / 3.6;

  const integralVdt = integrateTrapezoidalPotentialTime(dischargeSegment);
  const integralRelativeVdt = integralVdt - minPotentialV * dischargeTimeSec;

  const windowEnergyJoules = Math.max(0, dischargeCurrentAmp * integralRelativeVdt);
  const windowIntegralCapacitanceF =
    (2 * windowEnergyJoules) / (effectiveVoltageWindowV * effectiveVoltageWindowV);

  const useTwoTerminalAbsoluteEnergy =
    norm.cellConfiguration !== "three_electrode" && minPotentialV >= -1e-9;

  let dischargeEnergyJoules: number;
  let iupacIntegralCapacitanceF: number;

  if (useTwoTerminalAbsoluteEnergy) {
    dischargeEnergyJoules = Math.max(0, dischargeCurrentAmp * integralVdt);
    const diffSquares =
      effectiveMaxPotentialV * effectiveMaxPotentialV - minPotentialV * minPotentialV;
    iupacIntegralCapacitanceF =
      diffSquares > 1e-12
        ? (2 * dischargeEnergyJoules) / diffSquares
        : windowIntegralCapacitanceF;
  } else {
    dischargeEnergyJoules = windowEnergyJoules;
    iupacIntegralCapacitanceF = windowIntegralCapacitanceF;
  }

  const linearCapacitanceF = dischargeChargeCoulombs / effectiveVoltageWindowV;
  const nominalLinearCapacitanceF = dischargeChargeCoulombs / nominalVoltageWindowV;

  const nonlinearityRatio = iupacIntegralCapacitanceF / linearCapacitanceF;
  const dischargeRegime = classifyDischargeRegime(nonlinearityRatio);

  const averageDischargePowerWatts = dischargeEnergyJoules / dischargeTimeSec;
  const matchedPeakPowerWatts =
    esrOhm > 1e-15 ? (peakPotentialV * peakPotentialV) / (4 * esrOhm) : null;

  let chargeTimeSec: number | null = null;
  let chargeCoulombs: number | null = null;
  let coulombicEfficiencyPercent: number | null = null;
  let energyEfficiencyPercent: number | null = null;

  if (chargeSegment.length >= 2) {
    const dtCharge =
      chargeSegment[chargeSegment.length - 1]!.timeSec - chargeSegment[0]!.timeSec;
    if (dtCharge > 0) {
      chargeTimeSec = dtCharge;
      chargeCoulombs = chargeCurrentAmp * dtCharge;
      coulombicEfficiencyPercent = (dischargeChargeCoulombs / chargeCoulombs) * 100;

      const chargeIntegralVdt = integrateTrapezoidalPotentialTime(chargeSegment);
      const chargeMinV = chargeSegment[0]!.potentialV;
      const chargeEnergyJoules = useTwoTerminalAbsoluteEnergy
        ? chargeCurrentAmp * chargeIntegralVdt
        : chargeCurrentAmp * (chargeIntegralVdt - chargeMinV * dtCharge);
      if (chargeEnergyJoules > 1e-15) {
        energyEfficiencyPercent = (dischargeEnergyJoules / chargeEnergyJoules) * 100;
      }
    }
  }

  const linearSpecificCapacitanceFPerG =
    norm.activeMassGrams !== null ? linearCapacitanceF / norm.activeMassGrams : null;
  const iupacSpecificCapacitanceFPerG =
    norm.activeMassGrams !== null
      ? iupacIntegralCapacitanceF / norm.activeMassGrams
      : null;

  const isSymmetricTwoElectrode =
    norm.cellConfiguration === "two_electrode_symmetric";
  const symmetricSingleElectrodeLinearFPerG =
    isSymmetricTwoElectrode && linearSpecificCapacitanceFPerG !== null
      ? 4 * linearSpecificCapacitanceFPerG
      : null;
  const symmetricSingleElectrodeIupacFPerG =
    isSymmetricTwoElectrode && iupacSpecificCapacitanceFPerG !== null
      ? 4 * iupacSpecificCapacitanceFPerG
      : null;

  const linearArealCapacitanceFPerCm2 =
    norm.electrodeAreaCm2 !== null ? linearCapacitanceF / norm.electrodeAreaCm2 : null;
  const linearArealCapacitanceMfPerCm2 =
    linearArealCapacitanceFPerCm2 !== null
      ? linearArealCapacitanceFPerCm2 * 1000
      : null;
  const iupacArealCapacitanceFPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? iupacIntegralCapacitanceF / norm.electrodeAreaCm2
      : null;
  const iupacArealCapacitanceMfPerCm2 =
    iupacArealCapacitanceFPerCm2 !== null
      ? iupacArealCapacitanceFPerCm2 * 1000
      : null;

  const linearVolumetricCapacitanceFPerCm3 =
    norm.electrodeVolumeCm3 !== null
      ? linearCapacitanceF / norm.electrodeVolumeCm3
      : null;
  const iupacVolumetricCapacitanceFPerCm3 =
    norm.electrodeVolumeCm3 !== null
      ? iupacIntegralCapacitanceF / norm.electrodeVolumeCm3
      : null;

  const specificEnergyWhPerKg =
    norm.activeMassGrams !== null
      ? dischargeEnergyJoules / (3.6 * norm.activeMassGrams)
      : null;
  const specificPowerWPerKg =
    norm.activeMassGrams !== null
      ? (1000 * averageDischargePowerWatts) / norm.activeMassGrams
      : null;
  const matchedPeakSpecificPowerWPerKg =
    norm.activeMassGrams !== null && matchedPeakPowerWatts !== null
      ? (1000 * matchedPeakPowerWatts) / norm.activeMassGrams
      : null;

  const arealEnergyUWhPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? (dischargeEnergyJoules * 1e6) /
        (JOULES_PER_WATT_HOUR * norm.electrodeAreaCm2)
      : null;
  const arealPowerMwPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? (averageDischargePowerWatts * 1e3) / norm.electrodeAreaCm2
      : null;

  const volumetricEnergyWhPerL =
    norm.electrodeVolumeCm3 !== null
      ? dischargeEnergyJoules / (3.6 * norm.electrodeVolumeCm3)
      : null;
  const volumetricPowerWPerL =
    norm.electrodeVolumeCm3 !== null
      ? (1000 * averageDischargePowerWatts) / norm.electrodeVolumeCm3
      : null;

  return {
    cellConfiguration: norm.cellConfiguration,
    dischargeCurrentAmp,
    chargeCurrentAmp,
    irTransitionMode,
    currentStepDeltaIAmp,
    peakPotentialV,
    effectiveMaxPotentialV,
    minPotentialV,
    nominalVoltageWindowV,
    effectiveVoltageWindowV,
    irDropVolts,
    esrOhm,
    arealEsrOhmCm2,
    gravimetricEsrOhmG,
    dischargeTimeSec,
    chargeTimeSec,
    dischargeChargeCoulombs,
    dischargeCapacityMah,
    chargeCoulombs,
    coulombicEfficiencyPercent,
    energyEfficiencyPercent,
    linearCapacitanceF,
    nominalLinearCapacitanceF,
    iupacIntegralCapacitanceF,
    windowIntegralCapacitanceF,
    nonlinearityRatio,
    dischargeRegime,
    dischargeEnergyJoules,
    averageDischargePowerWatts,
    matchedPeakPowerWatts,
    linearSpecificCapacitanceFPerG,
    iupacSpecificCapacitanceFPerG,
    symmetricSingleElectrodeLinearFPerG,
    symmetricSingleElectrodeIupacFPerG,
    linearArealCapacitanceFPerCm2,
    linearArealCapacitanceMfPerCm2,
    iupacArealCapacitanceFPerCm2,
    iupacArealCapacitanceMfPerCm2,
    linearVolumetricCapacitanceFPerCm3,
    iupacVolumetricCapacitanceFPerCm3,
    specificEnergyWhPerKg,
    specificPowerWPerKg,
    matchedPeakSpecificPowerWPerKg,
    arealEnergyUWhPerCm2,
    arealPowerMwPerCm2,
    volumetricEnergyWhPerL,
    volumetricPowerWPerL,
  };
}

/**
 * Analyzes a Cyclic Voltammetry (CV) loop to compute:
 * - Closed-contour full-loop integral capacitance `C_loop = |∮ I(V) dV| / (2 * ν * ΔV)`
 *   (invariant to constant DC leakage offsets and mid-window starting potentials)
 * - Anodic/cathodic sweep charges & CV Coulombic efficiency
 * - Cathodic discharge energy-integral capacitance and specific/areal/volumetric Ragone metrics.
 */
export function analyzeCvSupercapacitor(
  input: AnalyzeCvSupercapacitorInput,
): CvSupercapacitorResult {
  const { points } = input;
  if (!Array.isArray(points) || points.length < 3) {
    throw new Error("CV supercapacitor analysis requires at least 3 data points.");
  }

  let scanRateVPerSec: number;
  if (input.scanRateVPerSec !== undefined) {
    if (!Number.isFinite(input.scanRateVPerSec) || input.scanRateVPerSec <= 0) {
      throw new Error("scanRateVPerSec must be a finite positive number.");
    }
    scanRateVPerSec = input.scanRateVPerSec;
  } else if (input.scanRateMvPerSec !== undefined) {
    if (!Number.isFinite(input.scanRateMvPerSec) || input.scanRateMvPerSec <= 0) {
      throw new Error("scanRateMvPerSec must be a finite positive number.");
    }
    scanRateVPerSec = input.scanRateMvPerSec * 1e-3;
  } else {
    throw new Error("Either scanRateMvPerSec or scanRateVPerSec must be provided.");
  }
  const scanRateMvPerSec = scanRateVPerSec * 1000;

  let minPotentialV = Number.POSITIVE_INFINITY;
  let maxPotentialV = Number.NEGATIVE_INFINITY;

  const parsed = points.map((pt, index) => {
    if (!pt || !Number.isFinite(pt.potentialV)) {
      throw new Error(`Invalid non-finite CV potentialV at index ${index}.`);
    }
    const currentAmp =
      pt.currentAmp !== undefined
        ? pt.currentAmp
        : pt.currentMa !== undefined
          ? pt.currentMa * 1e-3
          : NaN;
    if (!Number.isFinite(currentAmp)) {
      throw new Error(
        `Invalid or missing CV current (currentAmp or currentMa) at index ${index}.`,
      );
    }
    if (pt.potentialV < minPotentialV) minPotentialV = pt.potentialV;
    if (pt.potentialV > maxPotentialV) maxPotentialV = pt.potentialV;
    return { potentialV: pt.potentialV, currentAmp };
  });

  const voltageWindowV = maxPotentialV - minPotentialV;
  if (voltageWindowV <= 1e-9) {
    throw new Error("CV trace must span a strictly positive potential window (ΔV > 0).");
  }

  const first = parsed[0]!;
  const last = parsed[parsed.length - 1]!;
  const closed =
    Math.abs(last.potentialV - first.potentialV) <= 1e-12 &&
    Math.abs(last.currentAmp - first.currentAmp) <= 1e-15
      ? parsed
      : [...parsed, first];

  let signedContourAreaAmpVolts = 0;
  let anodicSignedCharge = 0;
  let cathodicDischargeCharge = 0;
  let cathodicTerminalEnergyJoules = 0;
  let cathodicWindowEnergyJoules = 0;

  for (let i = 0; i < closed.length - 1; i += 1) {
    const a = closed[i]!;
    const b = closed[i + 1]!;
    const dV = b.potentialV - a.potentialV;
    if (Math.abs(dV) <= 1e-15) {
      continue;
    }
    const avgI = 0.5 * (a.currentAmp + b.currentAmp);
    const midV = 0.5 * (a.potentialV + b.potentialV);
    signedContourAreaAmpVolts += avgI * dV;

    if (dV > 0) {
      anodicSignedCharge += (avgI * dV) / scanRateVPerSec;
    } else {
      // Cathodic sweep: dV < 0, dt = -dV / ν > 0, discharge current magnitude = -avgI
      // Notice (-avgI) * (-dV / ν) === (avgI * dV) / ν > 0 when avgI < 0
      const stepDischargeCharge = (avgI * dV) / scanRateVPerSec;
      cathodicDischargeCharge += stepDischargeCharge;
      cathodicTerminalEnergyJoules += stepDischargeCharge * midV;
      cathodicWindowEnergyJoules += stepDischargeCharge * (midV - minPotentialV);
    }
  }

  const enclosedLoopAreaAmpVolts = Math.abs(signedContourAreaAmpVolts);
  if (enclosedLoopAreaAmpVolts <= 1e-18) {
    throw new Error("CV trace encloses zero voltammogram area.");
  }

  const norm = resolveNormalization(input, minPotentialV);

  const loopIntegralCapacitanceF =
    enclosedLoopAreaAmpVolts / (2 * scanRateVPerSec * voltageWindowV);

  const anodicChargeCoulombs = Math.max(0, anodicSignedCharge);
  const cathodicChargeCoulombs = Math.max(0, cathodicDischargeCharge);
  const cathodicChargeCapacitanceF = cathodicChargeCoulombs / voltageWindowV;
  const coulombicEfficiencyPercent =
    anodicChargeCoulombs > 1e-15
      ? (cathodicChargeCoulombs / anodicChargeCoulombs) * 100
      : null;

  const effectiveDischargeTimeSec = voltageWindowV / scanRateVPerSec;
  const useTwoTerminalAbsoluteEnergy =
    norm.cellConfiguration !== "three_electrode" && minPotentialV >= -1e-9;

  let cathodicDischargeEnergyJoules: number;
  let iupacEnergyIntegralCapacitanceF: number;

  if (useTwoTerminalAbsoluteEnergy && cathodicTerminalEnergyJoules > 0) {
    cathodicDischargeEnergyJoules = cathodicTerminalEnergyJoules;
    const diffSquares = maxPotentialV * maxPotentialV - minPotentialV * minPotentialV;
    iupacEnergyIntegralCapacitanceF =
      diffSquares > 1e-12
        ? (2 * cathodicDischargeEnergyJoules) / diffSquares
        : loopIntegralCapacitanceF;
  } else if (cathodicWindowEnergyJoules > 0) {
    cathodicDischargeEnergyJoules = cathodicWindowEnergyJoules;
    iupacEnergyIntegralCapacitanceF =
      (2 * cathodicDischargeEnergyJoules) / (voltageWindowV * voltageWindowV);
  } else {
    // Fallback when a constant DC offset shifted the entire CV loop above I = 0
    iupacEnergyIntegralCapacitanceF = loopIntegralCapacitanceF;
    cathodicDischargeEnergyJoules = useTwoTerminalAbsoluteEnergy
      ? 0.5 *
        loopIntegralCapacitanceF *
        (maxPotentialV * maxPotentialV - minPotentialV * minPotentialV)
      : 0.5 * loopIntegralCapacitanceF * voltageWindowV * voltageWindowV;
  }

  const averageDischargePowerWatts =
    cathodicDischargeEnergyJoules / effectiveDischargeTimeSec;

  const loopSpecificCapacitanceFPerG =
    norm.activeMassGrams !== null
      ? loopIntegralCapacitanceF / norm.activeMassGrams
      : null;
  const iupacSpecificCapacitanceFPerG =
    norm.activeMassGrams !== null
      ? iupacEnergyIntegralCapacitanceF / norm.activeMassGrams
      : null;

  const isSymmetricTwoElectrode =
    norm.cellConfiguration === "two_electrode_symmetric";
  const symmetricSingleElectrodeLoopFPerG =
    isSymmetricTwoElectrode && loopSpecificCapacitanceFPerG !== null
      ? 4 * loopSpecificCapacitanceFPerG
      : null;
  const symmetricSingleElectrodeIupacFPerG =
    isSymmetricTwoElectrode && iupacSpecificCapacitanceFPerG !== null
      ? 4 * iupacSpecificCapacitanceFPerG
      : null;

  const loopArealCapacitanceFPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? loopIntegralCapacitanceF / norm.electrodeAreaCm2
      : null;
  const loopArealCapacitanceMfPerCm2 =
    loopArealCapacitanceFPerCm2 !== null
      ? loopArealCapacitanceFPerCm2 * 1000
      : null;
  const iupacArealCapacitanceFPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? iupacEnergyIntegralCapacitanceF / norm.electrodeAreaCm2
      : null;
  const iupacArealCapacitanceMfPerCm2 =
    iupacArealCapacitanceFPerCm2 !== null
      ? iupacArealCapacitanceFPerCm2 * 1000
      : null;

  const loopVolumetricCapacitanceFPerCm3 =
    norm.electrodeVolumeCm3 !== null
      ? loopIntegralCapacitanceF / norm.electrodeVolumeCm3
      : null;
  const iupacVolumetricCapacitanceFPerCm3 =
    norm.electrodeVolumeCm3 !== null
      ? iupacEnergyIntegralCapacitanceF / norm.electrodeVolumeCm3
      : null;

  const specificEnergyWhPerKg =
    norm.activeMassGrams !== null
      ? cathodicDischargeEnergyJoules / (3.6 * norm.activeMassGrams)
      : null;
  const specificPowerWPerKg =
    norm.activeMassGrams !== null
      ? (1000 * averageDischargePowerWatts) / norm.activeMassGrams
      : null;

  const arealEnergyUWhPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? (cathodicDischargeEnergyJoules * 1e6) /
        (JOULES_PER_WATT_HOUR * norm.electrodeAreaCm2)
      : null;
  const arealPowerMwPerCm2 =
    norm.electrodeAreaCm2 !== null
      ? (averageDischargePowerWatts * 1e3) / norm.electrodeAreaCm2
      : null;

  const volumetricEnergyWhPerL =
    norm.electrodeVolumeCm3 !== null
      ? cathodicDischargeEnergyJoules / (3.6 * norm.electrodeVolumeCm3)
      : null;
  const volumetricPowerWPerL =
    norm.electrodeVolumeCm3 !== null
      ? (1000 * averageDischargePowerWatts) / norm.electrodeVolumeCm3
      : null;

  return {
    cellConfiguration: norm.cellConfiguration,
    scanRateVPerSec,
    scanRateMvPerSec,
    minPotentialV,
    maxPotentialV,
    voltageWindowV,
    effectiveDischargeTimeSec,
    enclosedLoopAreaAmpVolts,
    anodicChargeCoulombs,
    cathodicChargeCoulombs,
    coulombicEfficiencyPercent,
    loopIntegralCapacitanceF,
    cathodicChargeCapacitanceF,
    iupacEnergyIntegralCapacitanceF,
    cathodicDischargeEnergyJoules,
    averageDischargePowerWatts,
    loopSpecificCapacitanceFPerG,
    iupacSpecificCapacitanceFPerG,
    symmetricSingleElectrodeLoopFPerG,
    symmetricSingleElectrodeIupacFPerG,
    loopArealCapacitanceFPerCm2,
    loopArealCapacitanceMfPerCm2,
    iupacArealCapacitanceFPerCm2,
    iupacArealCapacitanceMfPerCm2,
    loopVolumetricCapacitanceFPerCm3,
    iupacVolumetricCapacitanceFPerCm3,
    specificEnergyWhPerKg,
    specificPowerWPerKg,
    arealEnergyUWhPerCm2,
    arealPowerMwPerCm2,
    volumetricEnergyWhPerL,
    volumetricPowerWPerL,
  };
}

// ============================================================================
// 3. Multi-Rate Ragone Plot Analyzer & Standalone Log-Log SVG Renderer
// ============================================================================

function analyzeSingleRagoneSeries(
  seriesInput: SupercapacitorRagoneSeriesInput,
  seriesIndex: number,
): SupercapacitorRagoneSeriesAnalysis {
  if (!seriesInput || typeof seriesInput.id !== "string" || !seriesInput.id.trim()) {
    throw new Error(`Ragone series at index ${seriesIndex} requires a non-empty id.`);
  }

  const color = sanitizeSvgColor(
    seriesInput.color,
    DEFAULT_RAGONE_SERIES_COLORS[seriesIndex % DEFAULT_RAGONE_SERIES_COLORS.length],
  );

  const collectedPoints: RagoneCoordinatePoint[] = [];

  for (const run of seriesInput.gcdRuns ?? []) {
    const mergedInput: AnalyzeGcdSupercapacitorInput = {
      ...run,
      ...mergeNormalization(seriesInput, run),
    };
    const res = analyzeGcdSupercapacitor(mergedInput);
    const hasAPerG = run.currentDensityAPerG !== undefined;
    const rateValue = hasAPerG ? run.currentDensityAPerG! : res.dischargeCurrentAmp;
    const rateUnit: "A/g" | "A" = hasAPerG ? "A/g" : "A";
    const label =
      run.label ??
      (hasAPerG
        ? `${Number(rateValue.toPrecision(4))} A/g`
        : `${Number(rateValue.toPrecision(4))} A`);

    collectedPoints.push({
      label,
      sourceKind: "gcd",
      rateValue,
      rateUnit,
      dischargeTimeSec: res.dischargeTimeSec,
      specificEnergyWhPerKg: res.specificEnergyWhPerKg,
      specificPowerWPerKg: res.specificPowerWPerKg,
      volumetricEnergyWhPerL: res.volumetricEnergyWhPerL,
      volumetricPowerWPerL: res.volumetricPowerWPerL,
      arealEnergyUWhPerCm2: res.arealEnergyUWhPerCm2,
      arealPowerMwPerCm2: res.arealPowerMwPerCm2,
      linearCapacitanceF: res.linearCapacitanceF,
      iupacIntegralCapacitanceF: res.iupacIntegralCapacitanceF,
      specificCapacitanceFPerG: res.iupacSpecificCapacitanceFPerG,
      arealCapacitanceMfPerCm2: res.iupacArealCapacitanceMfPerCm2,
      volumetricCapacitanceFPerCm3: res.iupacVolumetricCapacitanceFPerCm3,
      irDropVolts: res.irDropVolts,
      esrOhm: res.esrOhm,
      currentStepDeltaIAmp: res.currentStepDeltaIAmp,
    });
  }

  for (const run of seriesInput.cvRuns ?? []) {
    const mergedInput: AnalyzeCvSupercapacitorInput = {
      ...run,
      ...mergeNormalization(seriesInput, run),
    };
    const res = analyzeCvSupercapacitor(mergedInput);
    const label =
      run.label ?? `${Number(res.scanRateMvPerSec.toPrecision(4))} mV/s`;

    collectedPoints.push({
      label,
      sourceKind: "cv",
      rateValue: res.scanRateMvPerSec,
      rateUnit: "mV/s",
      dischargeTimeSec: res.effectiveDischargeTimeSec,
      specificEnergyWhPerKg: res.specificEnergyWhPerKg,
      specificPowerWPerKg: res.specificPowerWPerKg,
      volumetricEnergyWhPerL: res.volumetricEnergyWhPerL,
      volumetricPowerWPerL: res.volumetricPowerWPerL,
      arealEnergyUWhPerCm2: res.arealEnergyUWhPerCm2,
      arealPowerMwPerCm2: res.arealPowerMwPerCm2,
      linearCapacitanceF: res.loopIntegralCapacitanceF,
      iupacIntegralCapacitanceF: res.iupacEnergyIntegralCapacitanceF,
      specificCapacitanceFPerG: res.iupacSpecificCapacitanceFPerG,
      arealCapacitanceMfPerCm2: res.iupacArealCapacitanceMfPerCm2,
      volumetricCapacitanceFPerCm3: res.iupacVolumetricCapacitanceFPerCm3,
      irDropVolts: null,
      esrOhm: null,
      currentStepDeltaIAmp: null,
    });
  }

  for (let dIdx = 0; dIdx < (seriesInput.directPoints ?? []).length; dIdx += 1) {
    const dp = seriesInput.directPoints![dIdx]!;
    if (
      !Number.isFinite(dp.specificPowerWPerKg) ||
      dp.specificPowerWPerKg <= 0 ||
      !Number.isFinite(dp.specificEnergyWhPerKg) ||
      dp.specificEnergyWhPerKg <= 0
    ) {
      throw new Error(
        `Direct Ragone point at index ${dIdx} in series '${seriesInput.id}' must have finite positive specificPowerWPerKg and specificEnergyWhPerKg.`,
      );
    }
    const impliedTimeSec =
      dp.dischargeTimeSec !== undefined &&
      Number.isFinite(dp.dischargeTimeSec) &&
      dp.dischargeTimeSec > 0
        ? dp.dischargeTimeSec
        : (dp.specificEnergyWhPerKg * JOULES_PER_WATT_HOUR) / dp.specificPowerWPerKg;

    collectedPoints.push({
      label: dp.label ?? `Pt ${dIdx + 1}`,
      sourceKind: "direct",
      rateValue: null,
      rateUnit: null,
      dischargeTimeSec: impliedTimeSec,
      specificEnergyWhPerKg: dp.specificEnergyWhPerKg,
      specificPowerWPerKg: dp.specificPowerWPerKg,
      volumetricEnergyWhPerL: dp.volumetricEnergyWhPerL ?? null,
      volumetricPowerWPerL: dp.volumetricPowerWPerL ?? null,
      arealEnergyUWhPerCm2: null,
      arealPowerMwPerCm2: null,
      linearCapacitanceF: null,
      iupacIntegralCapacitanceF: null,
      specificCapacitanceFPerG: null,
      arealCapacitanceMfPerCm2: null,
      volumetricCapacitanceFPerCm3: null,
      irDropVolts: null,
      esrOhm: null,
      currentStepDeltaIAmp: null,
    });
  }

  if (collectedPoints.length === 0) {
    throw new Error(
      `Ragone series '${seriesInput.id}' must contain at least one gcdRun, cvRun, or directPoint.`,
    );
  }

  // Order from lowest rate (longest discharge time / lowest power) to highest rate (shortest discharge time / highest power)
  const points = [...collectedPoints].sort((a, b) => {
    const pA = a.specificPowerWPerKg ?? a.volumetricPowerWPerL ?? 0;
    const pB = b.specificPowerWPerKg ?? b.volumetricPowerWPerL ?? 0;
    if (Math.abs(b.dischargeTimeSec - a.dischargeTimeSec) > 1e-12) {
      return b.dischargeTimeSec - a.dischargeTimeSec;
    }
    return pA - pB;
  });

  let maxSpecificEnergyWhPerKg: number | null = null;
  let powerAtMaxEnergyWPerKg: number | null = null;
  let maxSpecificPowerWPerKg: number | null = null;
  let energyAtMaxPowerWhPerKg: number | null = null;
  let maxVolumetricEnergyWhPerL: number | null = null;
  let maxVolumetricPowerWPerL: number | null = null;

  for (const pt of points) {
    if (
      pt.specificEnergyWhPerKg !== null &&
      (maxSpecificEnergyWhPerKg === null ||
        pt.specificEnergyWhPerKg > maxSpecificEnergyWhPerKg)
    ) {
      maxSpecificEnergyWhPerKg = pt.specificEnergyWhPerKg;
      powerAtMaxEnergyWPerKg = pt.specificPowerWPerKg;
    }
    if (
      pt.specificPowerWPerKg !== null &&
      (maxSpecificPowerWPerKg === null ||
        pt.specificPowerWPerKg > maxSpecificPowerWPerKg)
    ) {
      maxSpecificPowerWPerKg = pt.specificPowerWPerKg;
      energyAtMaxPowerWhPerKg = pt.specificEnergyWhPerKg;
    }
    if (
      pt.volumetricEnergyWhPerL !== null &&
      (maxVolumetricEnergyWhPerL === null ||
        pt.volumetricEnergyWhPerL > maxVolumetricEnergyWhPerL)
    ) {
      maxVolumetricEnergyWhPerL = pt.volumetricEnergyWhPerL;
    }
    if (
      pt.volumetricPowerWPerL !== null &&
      (maxVolumetricPowerWPerL === null ||
        pt.volumetricPowerWPerL > maxVolumetricPowerWPerL)
    ) {
      maxVolumetricPowerWPerL = pt.volumetricPowerWPerL;
    }
  }

  const lowRatePt = points[0]!;
  const highRatePt = points[points.length - 1]!;

  let capacitanceRetentionPercent: number | null = null;
  if (
    points.length >= 2 &&
    lowRatePt.iupacIntegralCapacitanceF !== null &&
    lowRatePt.iupacIntegralCapacitanceF > 0 &&
    highRatePt.iupacIntegralCapacitanceF !== null
  ) {
    capacitanceRetentionPercent =
      (highRatePt.iupacIntegralCapacitanceF / lowRatePt.iupacIntegralCapacitanceF) *
      100;
  }

  let energyRetentionPercent: number | null = null;
  if (points.length >= 2) {
    const lowE = lowRatePt.specificEnergyWhPerKg ?? lowRatePt.volumetricEnergyWhPerL;
    const highE =
      highRatePt.specificEnergyWhPerKg ?? highRatePt.volumetricEnergyWhPerL;
    if (lowE !== null && lowE > 0 && highE !== null) {
      energyRetentionPercent = (highE / lowE) * 100;
    }
  }

  const gcdPointsWithEsr = points.filter(
    (p) =>
      p.sourceKind === "gcd" &&
      p.esrOhm !== null &&
      p.irDropVolts !== null &&
      p.currentStepDeltaIAmp !== null,
  );

  let meanEsrOhm: number | null = null;
  if (gcdPointsWithEsr.length > 0) {
    const sumEsr = gcdPointsWithEsr.reduce((acc, p) => acc + p.esrOhm!, 0);
    meanEsrOhm = sumEsr / gcdPointsWithEsr.length;
  }

  let multiRateRegressionEsr: MultiRateEsrRegressionSummary | null = null;
  if (gcdPointsWithEsr.length >= 2) {
    const deltaIs = gcdPointsWithEsr.map((p) => p.currentStepDeltaIAmp!);
    const minDI = Math.min(...deltaIs);
    const maxDI = Math.max(...deltaIs);
    if (maxDI - minDI > 1e-12) {
      const ols = fitOrdinaryLeastSquares(
        deltaIs,
        gcdPointsWithEsr.map((p) => p.irDropVolts!),
      );
      if (ols.slope >= 0) {
        multiRateRegressionEsr = {
          esrOhm: ols.slope,
          interceptVolts: ols.intercept,
          rSquared: ols.rSquared,
          pointCount: gcdPointsWithEsr.length,
        };
      }
    }
  }

  const representativeEsr = multiRateRegressionEsr?.esrOhm ?? meanEsrOhm;
  const characteristicRelaxationTimeSec =
    representativeEsr !== null &&
    lowRatePt.iupacIntegralCapacitanceF !== null &&
    lowRatePt.iupacIntegralCapacitanceF > 0
      ? representativeEsr * lowRatePt.iupacIntegralCapacitanceF
      : null;

  return {
    seriesId: seriesInput.id,
    seriesName: seriesInput.name || seriesInput.id,
    color,
    points,
    maxSpecificEnergyWhPerKg,
    powerAtMaxEnergyWPerKg,
    maxSpecificPowerWPerKg,
    energyAtMaxPowerWhPerKg,
    maxVolumetricEnergyWhPerL,
    maxVolumetricPowerWPerL,
    capacitanceRetentionPercent,
    energyRetentionPercent,
    meanEsrOhm,
    multiRateRegressionEsr,
    characteristicRelaxationTimeSec,
  };
}

function formatLogDecadeLabel(exponent: number): string {
  if (exponent === 0) return "1";
  if (exponent === 1) return "10";
  if (exponent === 2) return "100";
  if (exponent === 3) return "1000";
  if (exponent === -1) return "0.1";
  if (exponent === -2) return "0.01";
  return `10^${exponent}`;
}

function formatIsochroneDuration(tauSec: number): string {
  if (Math.abs(tauSec - 3600) < 1e-6) return "1 h";
  if (Math.abs(tauSec - 600) < 1e-6) return "10 min";
  if (Math.abs(tauSec - 60) < 1e-6) return "1 min";
  if (tauSec >= 1) return `${tauSec} s`;
  return `${tauSec} s`;
}

/**
 * Renders a publication-grade log-log Ragone plot `<svg>` (`Wh/kg vs W/kg` or `Wh/L vs W/L`)
 * with decade major/minor logarithmic grids, clipped diagonal constant-discharge-time
 * isochrones (`τ = E / P`), multi-series curves, data markers, rate annotations, and legend.
 */
export function renderSupercapacitorRagoneSvg(
  seriesInputOrResult:
    | ReadonlyArray<SupercapacitorRagoneSeriesAnalysis>
    | { readonly series: ReadonlyArray<SupercapacitorRagoneSeriesAnalysis> },
  opts: RagoneSvgRenderOptions = {},
): string {
  const seriesList: ReadonlyArray<SupercapacitorRagoneSeriesAnalysis> = Array.isArray(
    seriesInputOrResult,
  )
    ? seriesInputOrResult
    : (seriesInputOrResult as { readonly series: ReadonlyArray<SupercapacitorRagoneSeriesAnalysis> }).series;

  const width = opts.width && opts.width >= 360 ? Math.round(opts.width) : 760;
  const height = opts.height && opts.height >= 260 ? Math.round(opts.height) : 460;
  const metricMode = opts.metricMode ?? "gravimetric";
  const showTimeIsochrones = opts.showTimeIsochrones !== false;
  const showPointLabels = opts.showPointLabels !== false;

  const defaultTitle =
    metricMode === "volumetric"
      ? "Supercapacitor Volumetric Ragone Plot (Wh/L vs W/L)"
      : "Supercapacitor Ragone Plot (Wh/kg vs W/kg)";
  const title = opts.title ?? defaultTitle;
  const xAxisLabel =
    metricMode === "volumetric"
      ? "Volumetric Power Density P (W/L)"
      : "Specific Power Density P (W/kg)";
  const yAxisLabel =
    metricMode === "volumetric"
      ? "Volumetric Energy Density E (Wh/L)"
      : "Specific Energy Density E (Wh/kg)";

  interface PlottableSeries {
    readonly analysis: SupercapacitorRagoneSeriesAnalysis;
    readonly coords: ReadonlyArray<{
      readonly label: string;
      readonly power: number;
      readonly energy: number;
      readonly logP: number;
      readonly logE: number;
      readonly dischargeTimeSec: number;
    }>;
  }

  const allLogP: number[] = [];
  const allLogE: number[] = [];

  const plottableSeries: PlottableSeries[] = seriesList
    .map((s) => {
      const coords = s.points
        .map((pt) => {
          const power =
            metricMode === "volumetric"
              ? pt.volumetricPowerWPerL
              : pt.specificPowerWPerKg;
          const energy =
            metricMode === "volumetric"
              ? pt.volumetricEnergyWhPerL
              : pt.specificEnergyWhPerKg;
          if (
            power === null ||
            energy === null ||
            !Number.isFinite(power) ||
            !Number.isFinite(energy) ||
            power <= 0 ||
            energy <= 0
          ) {
            return null;
          }
          const logP = Math.log10(power);
          const logE = Math.log10(energy);
          allLogP.push(logP);
          allLogE.push(logE);
          return {
            label: pt.label,
            power,
            energy,
            logP,
            logE,
            dischargeTimeSec: pt.dischargeTimeSec,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
      return { analysis: s, coords };
    })
    .filter((s) => s.coords.length > 0);

  if (plottableSeries.length === 0) {
    throw new Error(
      `No positive ${metricMode} (power, energy) coordinates available to render Ragone SVG. Provide activeMassGrams/activeMassMg for gravimetric mode or electrodeVolumeCm3 for volumetric mode.`,
    );
  }

  const minExpP = Math.floor(Math.min(...allLogP) - 0.18);
  const maxExpP = Math.max(minExpP + 1, Math.ceil(Math.max(...allLogP) + 0.22));
  const minExpE = Math.floor(Math.min(...allLogE) - 0.22);
  const maxExpE = Math.max(minExpE + 1, Math.ceil(Math.max(...allLogE) + 0.22));

  const spanLogP = maxExpP - minExpP;
  const spanLogE = maxExpE - minExpE;

  const legendRows = Math.ceil(plottableSeries.length / 2);
  const plotLeft = 82;
  const plotRight = width - 32;
  const plotTop = opts.subtitle ? 72 : 58;
  const plotBottom = height - (64 + Math.max(0, legendRows - 1) * 18);
  const plotWidth = Math.max(120, plotRight - plotLeft);
  const plotHeight = Math.max(120, plotBottom - plotTop);

  const xToPx = (logP: number): number =>
    Number((plotLeft + ((logP - minExpP) / spanLogP) * plotWidth).toFixed(2));
  const yToPx = (logE: number): number =>
    Number((plotBottom - ((logE - minExpE) / spanLogE) * plotHeight).toFixed(2));

  const gridAndAxesSvg: string[] = [];

  // X-axis major decade grid & minor log ticks
  for (let expP = minExpP; expP <= maxExpP; expP += 1) {
    const px = xToPx(expP);
    gridAndAxesSvg.push(
      `    <line class="ragone-grid-major-x" x1="${px}" y1="${plotTop}" x2="${px}" y2="${plotBottom}" stroke="#e2e8f0" stroke-width="1" />`,
      `    <line class="ragone-tick-x" x1="${px}" y1="${plotBottom}" x2="${px}" y2="${plotBottom + 5}" stroke="#334155" stroke-width="1.2" />`,
      `    <text x="${px}" y="${plotBottom + 18}" text-anchor="middle" font-size="10.5" fill="#334155" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(formatLogDecadeLabel(expP))}</text>`,
    );
    if (expP < maxExpP) {
      for (let m = 2; m <= 9; m += 1) {
        const minorPx = xToPx(expP + Math.log10(m));
        gridAndAxesSvg.push(
          `    <line class="ragone-grid-minor-x" x1="${minorPx}" y1="${plotTop}" x2="${minorPx}" y2="${plotBottom}" stroke="#f1f5f9" stroke-width="0.7" />`,
          `    <line x1="${minorPx}" y1="${plotBottom}" x2="${minorPx}" y2="${plotBottom + 2.8}" stroke="#64748b" stroke-width="0.8" />`,
        );
      }
    }
  }

  // Y-axis major decade grid & minor log ticks
  for (let expE = minExpE; expE <= maxExpE; expE += 1) {
    const py = yToPx(expE);
    gridAndAxesSvg.push(
      `    <line class="ragone-grid-major-y" x1="${plotLeft}" y1="${py}" x2="${plotRight}" y2="${py}" stroke="#e2e8f0" stroke-width="1" />`,
      `    <line class="ragone-tick-y" x1="${plotLeft - 5}" y1="${py}" x2="${plotLeft}" y2="${py}" stroke="#334155" stroke-width="1.2" />`,
      `    <text x="${plotLeft - 9}" y="${(py + 3.8).toFixed(2)}" text-anchor="end" font-size="10.5" fill="#334155" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(formatLogDecadeLabel(expE))}</text>`,
    );
    if (expE < maxExpE) {
      for (let m = 2; m <= 9; m += 1) {
        const minorPy = yToPx(expE + Math.log10(m));
        gridAndAxesSvg.push(
          `    <line class="ragone-grid-minor-y" x1="${plotLeft}" y1="${minorPy}" x2="${plotRight}" y2="${minorPy}" stroke="#f1f5f9" stroke-width="0.7" />`,
          `    <line x1="${plotLeft - 2.8}" y1="${minorPy}" x2="${plotLeft}" y2="${minorPy}" stroke="#64748b" stroke-width="0.8" />`,
        );
      }
    }
  }

  // Diagonal constant-discharge-time isochrones: log10(E) = log10(P) + log10(tau / 3600)
  const isochronesSvg: string[] = [];
  if (showTimeIsochrones) {
    const candidateTausSec = [0.01, 0.1, 1, 10, 60, 100, 600, 3600];
    for (const tauSec of candidateTausSec) {
      const offset = Math.log10(tauSec / JOULES_PER_WATT_HOUR);
      // Clip segment logE = logP + offset to box [minExpP, maxExpP] x [minExpE, maxExpE]
      const logPStart = Math.max(minExpP, minExpE - offset);
      const logPEnd = Math.min(maxExpP, maxExpE - offset);
      if (logPEnd - logPStart < 0.25) {
        continue;
      }
      const x1 = xToPx(logPStart);
      const y1 = yToPx(logPStart + offset);
      const x2 = xToPx(logPEnd);
      const y2 = yToPx(logPEnd + offset);
      const labelLogP = logPStart + 0.78 * (logPEnd - logPStart);
      const lx = xToPx(labelLogP);
      const ly = Number((yToPx(labelLogP + offset) - 4).toFixed(2));

      isochronesSvg.push(
        `    <line class="ragone-isochrone" data-tau-sec="${tauSec}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 4" opacity="0.8" />`,
        `    <text class="ragone-isochrone-label" x="${lx}" y="${ly}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">τ = ${escapeXml(formatIsochroneDuration(tauSec))}</text>`,
      );
    }
  }

  // Series curves & markers
  const trajectoriesSvg: string[] = [];
  const markersSvg: string[] = [];
  const labelsSvg: string[] = [];

  for (const item of plottableSeries) {
    const { analysis, coords } = item;
    const color = sanitizeSvgColor(analysis.color);
    if (coords.length >= 2) {
      const polyPoints = coords
        .map((c) => `${xToPx(c.logP)},${yToPx(c.logE)}`)
        .join(" ");
      trajectoriesSvg.push(
        `    <polyline class="ragone-curve" data-series="${escapeXml(analysis.seriesId)}" points="${polyPoints}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />`,
      );
    }

    coords.forEach((c, idx) => {
      const cx = xToPx(c.logP);
      const cy = yToPx(c.logE);
      const powerAttr =
        metricMode === "volumetric"
          ? `data-power-w-l="${c.power.toFixed(4)}"`
          : `data-power-w-kg="${c.power.toFixed(4)}"`;
      const energyAttr =
        metricMode === "volumetric"
          ? `data-energy-wh-l="${c.energy.toFixed(4)}"`
          : `data-energy-wh-kg="${c.energy.toFixed(4)}"`;

      markersSvg.push(
        `    <circle class="ragone-point" data-series="${escapeXml(analysis.seriesId)}" ${powerAttr} ${energyAttr} cx="${cx}" cy="${cy}" r="4.2" fill="${color}" stroke="#ffffff" stroke-width="1.6" />`,
      );

      if (showPointLabels && (coords.length <= 8 || idx === 0 || idx === coords.length - 1)) {
        const nearRight = cx > plotRight - 56;
        const anchor = nearRight ? "end" : "start";
        const dx = nearRight ? -7 : 7;
        const dy = cy < plotTop + 18 ? 12 : -6;
        labelsSvg.push(
          `    <text class="ragone-point-label" x="${(cx + dx).toFixed(2)}" y="${(cy + dy).toFixed(2)}" text-anchor="${anchor}" font-size="9.5" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(c.label)}</text>`,
        );
      }
    });
  }

  // Legend
  const legendSvg: string[] = [];
  const legendBaseY = plotBottom + 44;
  const colWidth = Math.floor((width - plotLeft - 24) / 2);
  plottableSeries.forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const lx = plotLeft + col * colWidth;
    const ly = legendBaseY + row * 18;
    const s = item.analysis;
    const maxE =
      metricMode === "volumetric"
        ? s.maxVolumetricEnergyWhPerL
        : s.maxSpecificEnergyWhPerKg;
    const maxP =
      metricMode === "volumetric"
        ? s.maxVolumetricPowerWPerL
        : s.maxSpecificPowerWPerKg;
    const eUnit = metricMode === "volumetric" ? "Wh/L" : "Wh/kg";
    const pUnit = metricMode === "volumetric" ? "W/L" : "W/kg";
    const statsSuffix =
      maxE !== null && maxP !== null
        ? ` (E_max=${maxE.toFixed(1)} ${eUnit}, P_max=${maxP.toFixed(0)} ${pUnit})`
        : "";

    legendSvg.push(
      `    <line x1="${lx}" y1="${ly - 3.5}" x2="${lx + 16}" y2="${ly - 3.5}" stroke="${sanitizeSvgColor(s.color)}" stroke-width="2.5" />`,
      `    <circle cx="${lx + 8}" cy="${ly - 3.5}" r="3.2" fill="${sanitizeSvgColor(s.color)}" stroke="#ffffff" stroke-width="1.2" />`,
      `    <text x="${lx + 22}" y="${ly}" font-size="10.5" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(s.seriesName + statsSuffix)}</text>`,
    );
  });

  const subtitleSvg = opts.subtitle
    ? `\n  <text x="${(width / 2).toFixed(2)}" y="46" text-anchor="middle" font-size="11.5" fill="#64748b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(opts.subtitle)}</text>`
    : "";

  const yLabelCenterY = ((plotTop + plotBottom) / 2).toFixed(2);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <defs>`,
    `    <clipPath id="ragone-plot-clip">`,
    `      <rect x="${plotLeft}" y="${plotTop}" width="${plotWidth}" height="${plotHeight}" />`,
    `    </clipPath>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="8" />`,
    `  <text x="${(width / 2).toFixed(2)}" y="26" text-anchor="middle" font-size="14.5" font-weight="600" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(title)}</text>${subtitleSvg}`,
    `  <g class="ragone-grid-and-axes">`,
    ...gridAndAxesSvg,
    `    <rect x="${plotLeft}" y="${plotTop}" width="${plotWidth}" height="${plotHeight}" fill="none" stroke="#334155" stroke-width="1.3" />`,
    `  </g>`,
    `  <g class="ragone-isochrones" clip-path="url(#ragone-plot-clip)">`,
    ...isochronesSvg,
    `  </g>`,
    `  <g class="ragone-trajectories" clip-path="url(#ragone-plot-clip)">`,
    ...trajectoriesSvg,
    `  </g>`,
    `  <g class="ragone-markers">`,
    ...markersSvg,
    ...labelsSvg,
    `  </g>`,
    `  <text x="${((plotLeft + plotRight) / 2).toFixed(2)}" y="${plotBottom + 32}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(xAxisLabel)}</text>`,
    `  <text transform="translate(22, ${yLabelCenterY}) rotate(-90)" text-anchor="middle" font-size="11.5" font-weight="600" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(yAxisLabel)}</text>`,
    `  <g class="ragone-legend">`,
    ...legendSvg,
    `  </g>`,
    `</svg>`,
  ].join("\n");
}

/**
 * Performs complete multi-rate / multi-device supercapacitor Ragone analysis across
 * GCD current sweeps, CV scan-rate sweeps, and direct literature reference points,
 * returning rate-capability retention, multi-current regression ESR, RC time constants,
 * cross-series rankings, and a standalone log-log Ragone `<svg>`.
 */
export function analyzeSupercapacitorRagone(
  input: AnalyzeSupercapacitorRagoneInput,
): SupercapacitorRagoneResult {
  if (!input || !Array.isArray(input.series) || input.series.length === 0) {
    throw new Error("analyzeSupercapacitorRagone requires at least one series.");
  }

  const analyzedSeries = input.series.map((s, idx) =>
    analyzeSingleRagoneSeries(s, idx),
  );

  let highestEnergySeriesId: string | null = null;
  let bestEnergy = Number.NEGATIVE_INFINITY;

  let highestPowerSeriesId: string | null = null;
  let bestPower = Number.NEGATIVE_INFINITY;

  let bestRateRetentionSeriesId: string | null = null;
  let bestRetention = Number.NEGATIVE_INFINITY;

  for (const s of analyzedSeries) {
    const eMetric = s.maxSpecificEnergyWhPerKg ?? s.maxVolumetricEnergyWhPerL;
    if (eMetric !== null && eMetric > bestEnergy) {
      bestEnergy = eMetric;
      highestEnergySeriesId = s.seriesId;
    }

    const pMetric = s.maxSpecificPowerWPerKg ?? s.maxVolumetricPowerWPerL;
    if (pMetric !== null && pMetric > bestPower) {
      bestPower = pMetric;
      highestPowerSeriesId = s.seriesId;
    }

    const retMetric = s.capacitanceRetentionPercent ?? s.energyRetentionPercent;
    if (retMetric !== null && retMetric > bestRetention) {
      bestRetention = retMetric;
      bestRateRetentionSeriesId = s.seriesId;
    }
  }

  const svg = renderSupercapacitorRagoneSvg(analyzedSeries, input.svgOptions);

  return {
    series: analyzedSeries,
    highestEnergySeriesId,
    highestPowerSeriesId,
    bestRateRetentionSeriesId,
    svg,
  };
}
