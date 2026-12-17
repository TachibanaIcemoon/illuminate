/**
 * Pulse CO/H2 Chemisorption Metal Dispersion & NH3/CO2-TPD Site Quantifier
 *
 * Pure deterministic heterogeneous-catalysis characterization engine covering:
 * 1. Pulse CO / H2 / O2 / N2O chemisorption uptake (from raw TCD pulse peak areas
 *    or pre-integrated uptake), active metal dispersion D%, active site density
 *    (umol/g), metallic surface area (m2/g_metal and m2/g_cat), mean metal
 *    crystallite diameter d_nm, and turnover frequency (TOF, s^-1 and h^-1).
 * 2. NH3-TPD (acidity) and CO2-TPD (basicity) baseline subtraction, pulse-loop
 *    or response-factor calibration, exact boundary-interpolated integration of
 *    weak / medium / strong site densities (umol/g), Redhead first-order
 *    desorption activation energy E_d (kJ/mol), and multi-Gaussian Levenberg-Marquardt
 *    peak deconvolution.
 * 3. Bifunctional metal-to-acid/base site balance quantification.
 */

export const AVOGADRO_CONSTANT = 6.02214076e23; // mol^-1
export const MOLAR_GAS_CONSTANT_J_MOL_K = 8.314462618; // J/(mol*K)
export const STP_TEMPERATURE_K = 273.15; // 0 degC
export const STP_PRESSURE_PA = 101325; // 1 atm
export const STP_MOLAR_VOLUME_CM3_PER_MOL =
  ((MOLAR_GAS_CONSTANT_J_MOL_K * STP_TEMPERATURE_K) / STP_PRESSURE_PA) * 1e6; // ~22413.9695 cm3(STP)/mol

export type SupportedMetalSymbol =
  | "Pt"
  | "Pd"
  | "Rh"
  | "Ru"
  | "Ir"
  | "Ni"
  | "Cu"
  | "Co"
  | "Fe"
  | "Ag"
  | "Au";

export interface MetalPhysicalConstants {
  readonly symbol: string;
  readonly atomicMassGPerMol: number;
  readonly densityGPerCm3: number;
  /** Mean cross-sectional area occupied by one surface metal atom (nm^2). */
  readonly atomicCrossSectionNm2: number;
}

/**
 * Curated IUPAC / Micromeritics AutoChem / Bergeret-Gallezot polycrystalline
 * low-index-plane average surface atom cross-sections, atomic weights, and densities.
 */
export const METAL_CHEMISORPTION_CATALOG: Readonly<
  Record<SupportedMetalSymbol, MetalPhysicalConstants>
> = {
  Pt: { symbol: "Pt", atomicMassGPerMol: 195.084, densityGPerCm3: 21.45, atomicCrossSectionNm2: 0.08 },
  Pd: { symbol: "Pd", atomicMassGPerMol: 106.42, densityGPerCm3: 12.02, atomicCrossSectionNm2: 0.0787 },
  Rh: { symbol: "Rh", atomicMassGPerMol: 102.9055, densityGPerCm3: 12.41, atomicCrossSectionNm2: 0.0752 },
  Ru: { symbol: "Ru", atomicMassGPerMol: 101.07, densityGPerCm3: 12.45, atomicCrossSectionNm2: 0.0613 },
  Ir: { symbol: "Ir", atomicMassGPerMol: 192.217, densityGPerCm3: 22.56, atomicCrossSectionNm2: 0.0769 },
  Ni: { symbol: "Ni", atomicMassGPerMol: 58.6934, densityGPerCm3: 8.908, atomicCrossSectionNm2: 0.0649 },
  Cu: { symbol: "Cu", atomicMassGPerMol: 63.546, densityGPerCm3: 8.96, atomicCrossSectionNm2: 0.068 },
  Co: { symbol: "Co", atomicMassGPerMol: 58.9332, densityGPerCm3: 8.9, atomicCrossSectionNm2: 0.0662 },
  Fe: { symbol: "Fe", atomicMassGPerMol: 55.845, densityGPerCm3: 7.874, atomicCrossSectionNm2: 0.0613 },
  Ag: { symbol: "Ag", atomicMassGPerMol: 107.8682, densityGPerCm3: 10.49, atomicCrossSectionNm2: 0.0869 },
  Au: { symbol: "Au", atomicMassGPerMol: 196.96657, densityGPerCm3: 19.32, atomicCrossSectionNm2: 0.0869 },
};

export type ChemisorptionProbeGas = "CO" | "H2" | "O2" | "N2O";

export type CrystalliteGeometry = "sphere" | "hemisphere" | "supported-cube" | "custom";

export type ApparentRateUnit =
  | "mol/(g_cat*s)"
  | "mmol/(g_cat*s)"
  | "umol/(g_cat*s)"
  | "mol/(g_cat*min)"
  | "mmol/(g_cat*min)"
  | "umol/(g_cat*min)"
  | "mol/(g_cat*h)"
  | "mmol/(g_cat*h)"
  | "umol/(g_cat*h)";

export interface PulseTitrationRawInput {
  /** Catalyst mass loaded in the quartz U-tube (g). */
  readonly sampleMassG: number;
  /** Calibrated injection loop volume (mL / cm^3). */
  readonly loopVolumeMl: number;
  /** Loop temperature in Kelvin (default 298.15 K). */
  readonly loopTemperatureK?: number;
  /** Loop absolute pressure in Pascals (default 101325 Pa). */
  readonly loopPressurePa?: number;
  /** Active gas mole fraction in the loop (e.g. 0.10 for 10% CO/He; default 1.0). */
  readonly activeGasFraction?: number;
  /** Eluted TCD peak areas for sequential injections until saturation. */
  readonly pulsePeakAreas: readonly number[];
  /**
   * Saturated (100% breakthrough) peak area reference. If omitted, estimated
   * as the mean of trailing saturated pulses within 2% of the maximum eluted peak area.
   */
  readonly saturatedReferenceArea?: number;
}

export interface DifferentialReactorRateInput {
  /** Inlet reactant molar flow rate F_0 (mol/s). */
  readonly molarFeedFlowMolPerS: number;
  /** Fractional conversion X (0 <= X <= 1; differential regime recommended X <= 0.15). */
  readonly conversionFraction: number;
  /** Catalyst bed mass m_cat (g). */
  readonly catalystMassG: number;
}

export interface ChemisorptionInput {
  /** Supported metal symbol from catalog (or custom name when metalConstantsOverrides supplied). */
  readonly metal: SupportedMetalSymbol | string;
  /** Optional physical constant overrides (required if metal is not in catalog). */
  readonly metalConstantsOverrides?: Partial<MetalPhysicalConstants>;
  /** Active metal weight loading on the catalyst (wt%, 0 < wt% <= 100). */
  readonly metalLoadingWtPercent: number;
  /** Chemisorption probe molecule (default "CO"). */
  readonly probeGas?: ChemisorptionProbeGas;
  /**
   * Stoichiometry factor SF = surface metal atoms titrated per adsorbed gas molecule.
   * Defaults: CO -> 1 (linear M-CO), H2 -> 2 (dissociative 2 M-H), O2 -> 2, N2O -> 2.
   */
  readonly stoichiometryFactor?: number;
  /** Pre-integrated irreversible gas uptake in umol probe gas per g catalyst. */
  readonly uptakeUmolPerG?: number;
  /** Alternative pre-integrated gas uptake in cm^3(STP) per g catalyst. */
  readonly uptakeCm3StpPerG?: number;
  /** Alternative raw pulse titration peak sequence for automated loop integration. */
  readonly pulseTitration?: PulseTitrationRawInput;
  /** Particle shape model: sphere/hemisphere -> shapeFactor 6; supported-cube -> 5. */
  readonly geometry?: CrystalliteGeometry;
  /** Custom volume-to-surface shape factor g (required when geometry === "custom"). */
  readonly customShapeFactor?: number;
  /** Apparent catalytic reaction rate value for Turnover Frequency (TOF) calculation. */
  readonly apparentRate?: number;
  /** Unit of apparentRate (default "mol/(g_cat*s)"). */
  readonly apparentRateUnit?: ApparentRateUnit;
  /** Alternative differential plug-flow reactor data to derive apparent rate and TOF. */
  readonly differentialReactor?: DifferentialReactorRateInput;
}

export interface PulseBreakthroughDetail {
  readonly pulseDoseUmol: number;
  readonly saturatedReferenceArea: number;
  readonly adsorbedPerPulseUmol: readonly number[];
  readonly totalAdsorbedUmol: number;
}

export interface ChemisorptionResult {
  readonly metalConstants: MetalPhysicalConstants;
  readonly probeGas: ChemisorptionProbeGas;
  readonly stoichiometryFactor: number;
  readonly shapeFactor: number;
  readonly uptakeUmolPerG: number;
  readonly uptakeCm3StpPerG: number;
  readonly totalMetalUmolPerG: number;
  readonly activeSiteDensityUmolPerG: number;
  /** Active metal dispersion fraction (0..1, or >1 if spillover/polycarbonyl occurs). */
  readonly dispersionFraction: number;
  /** Active metal dispersion D% = 100 * dispersionFraction. */
  readonly dispersionPercent: number;
  readonly metallicAreaM2PerGMetal: number;
  readonly metallicAreaM2PerGCatalyst: number;
  /** Mean metal crystallite diameter d_nm = (g * 1000) / (rho * S_metal). */
  readonly crystalliteDiameterNm: number;
  readonly apparentRateMolPerGCatPerS?: number;
  readonly tofPerSecond?: number;
  readonly tofPerHour?: number;
  readonly pulseBreakthrough?: PulseBreakthroughDetail;
  readonly warnings: readonly string[];
}

export type TpdProbeGas = "NH3" | "CO2";
export type TpdSitePolarity = "acid" | "base";
export type TpdStrengthClass = "weak" | "medium" | "strong";
export type TpdBaselineMode = "none" | "constant-minimum" | "linear-endpoints";

export interface TpdDataPoint {
  readonly temperatureC: number;
  readonly signal: number;
}

export interface TpdTemperatureWindows {
  /** Upper temperature boundary (degC) for weak sites: T <= weakMaxC. */
  readonly weakMaxC: number;
  /** Upper temperature boundary (degC) for medium sites: weakMaxC < T <= mediumMaxC; strong is T > mediumMaxC. */
  readonly mediumMaxC: number;
}

export interface TpdPulseCalibrationInput {
  /** Known molar dose per calibration injection (umol). Overrides ideal-gas loop calculation if provided. */
  readonly pulseUmol?: number;
  /** Calibration loop volume in mL (used when pulseUmol is omitted). */
  readonly loopVolumeMl?: number;
  readonly loopTemperatureK?: number;
  readonly loopPressurePa?: number;
  readonly activeGasFraction?: number;
  /** Time-integrated detector peak areas (signal * min) of calibration pulses. */
  readonly calibrationPeakAreasSignalMin: readonly number[];
}

export interface TpdQuantificationInput {
  /** Probe molecule: "NH3" -> acid sites, "CO2" -> base sites. */
  readonly probeGas: TpdProbeGas;
  /** Catalyst sample mass (g). */
  readonly sampleMassG: number;
  /** Measured TPD profile (temperatureC vs detector signal). */
  readonly points: readonly TpdDataPoint[];
  /** Linear heating ramp beta (degC/min). Required for time-domain calibrations and Redhead E_d. */
  readonly heatingRateCPerMin?: number;
  /** Direct temperature-domain factor: umol desorbed per (signal * degC). */
  readonly umolPerSignalDegC?: number;
  /** Time-domain detector factor: umol desorbed per (signal * min). Requires heatingRateCPerMin. */
  readonly umolPerSignalMin?: number;
  /** Raw TCD/MS calibration loop pulses in (signal * min). Requires heatingRateCPerMin. */
  readonly pulseCalibration?: TpdPulseCalibrationInput;
  /** Baseline correction strategy (default "linear-endpoints"). */
  readonly baselineMode?: TpdBaselineMode;
  /** Clamp baseline-subtracted negative signal excursions to zero (default true). */
  readonly clampNegativeSignal?: boolean;
  /**
   * Custom weak / medium / strong temperature boundaries (degC).
   * Defaults: NH3 -> { weakMaxC: 250, mediumMaxC: 400 }; CO2 -> { weakMaxC: 200, mediumMaxC: 450 }.
   */
  readonly temperatureWindows?: TpdTemperatureWindows;
  /** Minimum relative peak height fraction (0..1) for local T_max peak detection (default 0.03). */
  readonly minPeakProminenceFraction?: number;
  /** First-order pre-exponential factor nu_1 (s^-1) for Redhead E_d (default 1e13 s^-1). */
  readonly preExponentialPerSecond?: number;
}

export interface TpdDetectedPeak {
  readonly peakTemperatureC: number;
  readonly peakTemperatureK: number;
  readonly netSignalHeight: number;
  readonly strengthClass: TpdStrengthClass;
  /** Exact Newton-Raphson Redhead first-order desorption activation energy (kJ/mol) when heatingRateCPerMin is supplied. */
  readonly redheadDesorptionEnergyKjPerMol?: number;
}

export interface TpdQuantificationResult {
  readonly probeGas: TpdProbeGas;
  readonly sitePolarity: TpdSitePolarity;
  readonly windows: TpdTemperatureWindows;
  readonly calibrationUmolPerSignalDegC: number;
  readonly calibrationPulseRsdPercent?: number;
  readonly weakSiteDensityUmolPerG: number;
  readonly mediumSiteDensityUmolPerG: number;
  readonly strongSiteDensityUmolPerG: number;
  readonly totalSiteDensityUmolPerG: number;
  readonly totalSiteDensityMmolPerG: number;
  readonly weakFractionPercent: number;
  readonly mediumFractionPercent: number;
  readonly strongFractionPercent: number;
  readonly baselineCorrectedPoints: readonly TpdDataPoint[];
  readonly detectedPeaks: readonly TpdDetectedPeak[];
  readonly warnings: readonly string[];
}

export interface GaussianComponentGuess {
  readonly centerC: number;
  readonly amplitude?: number;
  readonly sigmaC?: number;
}

export interface TpdGaussianDeconvolutionInput extends TpdQuantificationInput {
  /** Initial component centers/guesses; if omitted, seeded from detected peaks or window centers. */
  readonly initialComponents?: readonly GaussianComponentGuess[];
  /** Maximum Levenberg-Marquardt iterations (default 120). */
  readonly maxIterations?: number;
}

export interface FittedTpdGaussianPeak {
  readonly centerC: number;
  readonly amplitude: number;
  readonly sigmaC: number;
  readonly fwhmC: number;
  readonly areaSignalDegC: number;
  readonly siteDensityUmolPerG: number;
  readonly strengthClass: TpdStrengthClass;
  readonly redheadDesorptionEnergyKjPerMol?: number;
}

export interface TpdGaussianDeconvolutionResult {
  readonly components: readonly FittedTpdGaussianPeak[];
  readonly weakDeconvolvedUmolPerG: number;
  readonly mediumDeconvolvedUmolPerG: number;
  readonly strongDeconvolvedUmolPerG: number;
  readonly totalDeconvolvedUmolPerG: number;
  readonly rSquared: number;
  readonly rmseSignal: number;
  readonly iterations: number;
}

export interface BifunctionalCatalystBalanceResult {
  readonly chemisorption: ChemisorptionResult;
  readonly tpd: TpdQuantificationResult;
  /** Ratio n_metal_surface / n_total_tpd_sites. */
  readonly metalToTotalSiteRatio: number;
  /** Ratio n_metal_surface / n_strong_tpd_sites (key Weisz-Guisnet bifunctional balance parameter). */
  readonly metalToStrongSiteRatio: number;
  /** Qualitative bifunctional regime classification. */
  readonly balanceRegime:
    | "metal-deficient"
    | "balanced-bifunctional"
    | "metal-rich"
    | "no-strong-sites";
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number, got ${String(value)}.`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative finite number, got ${String(value)}.`);
  }
}

export function defaultStoichiometryFactor(probeGas: ChemisorptionProbeGas): number {
  switch (probeGas) {
    case "CO":
      return 1;
    case "H2":
    case "O2":
    case "N2O":
      return 2;
  }
}

export function idealGasLoopDoseUmol(
  loopVolumeMl: number,
  loopTemperatureK = 298.15,
  loopPressurePa = STP_PRESSURE_PA,
  activeGasFraction = 1.0,
): number {
  assertPositiveFinite(loopVolumeMl, "loopVolumeMl");
  assertPositiveFinite(loopTemperatureK, "loopTemperatureK");
  assertPositiveFinite(loopPressurePa, "loopPressurePa");
  if (!Number.isFinite(activeGasFraction) || activeGasFraction <= 0 || activeGasFraction > 1) {
    throw new RangeError(
      `activeGasFraction must lie in (0, 1], got ${String(activeGasFraction)}.`,
    );
  }
  // (P [Pa] * V [mL] * 1e-6 [m3/mL] * y) / (R * T) * 1e6 [umol/mol] -> 1e-6 * 1e6 = 1
  return (loopPressurePa * loopVolumeMl * activeGasFraction) / (MOLAR_GAS_CONSTANT_J_MOL_K * loopTemperatureK);
}

function convertApparentRateToMolPerGCatPerS(value: number, unit: ApparentRateUnit): number {
  assertNonNegativeFinite(value, "apparentRate");
  switch (unit) {
    case "mol/(g_cat*s)":
      return value;
    case "mmol/(g_cat*s)":
      return value * 1e-3;
    case "umol/(g_cat*s)":
      return value * 1e-6;
    case "mol/(g_cat*min)":
      return value / 60;
    case "mmol/(g_cat*min)":
      return (value * 1e-3) / 60;
    case "umol/(g_cat*min)":
      return (value * 1e-6) / 60;
    case "mol/(g_cat*h)":
      return value / 3600;
    case "mmol/(g_cat*h)":
      return (value * 1e-3) / 3600;
    case "umol/(g_cat*h)":
      return (value * 1e-6) / 3600;
  }
}

function resolveMetalConstants(
  metal: SupportedMetalSymbol | string,
  overrides?: Partial<MetalPhysicalConstants>,
): MetalPhysicalConstants {
  const catalogEntry = (
    METAL_CHEMISORPTION_CATALOG as Readonly<Record<string, MetalPhysicalConstants | undefined>>
  )[metal];
  const atomicMassGPerMol = overrides?.atomicMassGPerMol ?? catalogEntry?.atomicMassGPerMol;
  const densityGPerCm3 = overrides?.densityGPerCm3 ?? catalogEntry?.densityGPerCm3;
  const atomicCrossSectionNm2 =
    overrides?.atomicCrossSectionNm2 ?? catalogEntry?.atomicCrossSectionNm2;

  if (
    atomicMassGPerMol === undefined ||
    densityGPerCm3 === undefined ||
    atomicCrossSectionNm2 === undefined
  ) {
    throw new Error(
      `Unknown metal "${metal}"; supply atomicMassGPerMol, densityGPerCm3, and atomicCrossSectionNm2 in metalConstantsOverrides.`,
    );
  }
  assertPositiveFinite(atomicMassGPerMol, "atomicMassGPerMol");
  assertPositiveFinite(densityGPerCm3, "densityGPerCm3");
  assertPositiveFinite(atomicCrossSectionNm2, "atomicCrossSectionNm2");

  return {
    symbol: overrides?.symbol ?? catalogEntry?.symbol ?? metal,
    atomicMassGPerMol,
    densityGPerCm3,
    atomicCrossSectionNm2,
  };
}

function integratePulseTitration(raw: PulseTitrationRawInput): {
  uptakeUmolPerG: number;
  detail: PulseBreakthroughDetail;
} {
  assertPositiveFinite(raw.sampleMassG, "pulseTitration.sampleMassG");
  if (raw.pulsePeakAreas.length === 0) {
    throw new RangeError("pulseTitration.pulsePeakAreas must contain at least one pulse.");
  }
  for (let i = 0; i < raw.pulsePeakAreas.length; i += 1) {
    assertNonNegativeFinite(raw.pulsePeakAreas[i]!, `pulsePeakAreas[${i}]`);
  }

  const pulseDoseUmol = idealGasLoopDoseUmol(
    raw.loopVolumeMl,
    raw.loopTemperatureK ?? 298.15,
    raw.loopPressurePa ?? STP_PRESSURE_PA,
    raw.activeGasFraction ?? 1.0,
  );

  let saturatedReferenceArea: number;
  if (raw.saturatedReferenceArea !== undefined) {
    assertPositiveFinite(raw.saturatedReferenceArea, "pulseTitration.saturatedReferenceArea");
    saturatedReferenceArea = raw.saturatedReferenceArea;
  } else {
    const maxArea = Math.max(...raw.pulsePeakAreas);
    assertPositiveFinite(maxArea, "maximum pulsePeakArea");
    const trailingPlateau: number[] = [];
    for (let i = raw.pulsePeakAreas.length - 1; i >= 0; i -= 1) {
      const area = raw.pulsePeakAreas[i]!;
      if (area >= 0.98 * maxArea) {
        trailingPlateau.push(area);
      } else {
        break;
      }
    }
    saturatedReferenceArea =
      trailingPlateau.reduce((acc, v) => acc + v, 0) / trailingPlateau.length;
  }

  const adsorbedPerPulseUmol = raw.pulsePeakAreas.map((area) => {
    const fractionAdsorbed = Math.max(0, 1 - area / saturatedReferenceArea);
    return pulseDoseUmol * fractionAdsorbed;
  });
  const totalAdsorbedUmol = adsorbedPerPulseUmol.reduce((acc, v) => acc + v, 0);

  return {
    uptakeUmolPerG: totalAdsorbedUmol / raw.sampleMassG,
    detail: {
      pulseDoseUmol,
      saturatedReferenceArea,
      adsorbedPerPulseUmol,
      totalAdsorbedUmol,
    },
  };
}

/**
 * Computes active metal dispersion D%, surface site density (umol/g), metallic
 * surface area, mean crystallite diameter d_nm, and turnover frequency (TOF).
 */
export function quantifyPulseChemisorption(input: ChemisorptionInput): ChemisorptionResult {
  const warnings: string[] = [];
  const metalConstants = resolveMetalConstants(input.metal, input.metalConstantsOverrides);

  if (
    !Number.isFinite(input.metalLoadingWtPercent) ||
    input.metalLoadingWtPercent <= 0 ||
    input.metalLoadingWtPercent > 100
  ) {
    throw new RangeError(
      `metalLoadingWtPercent must lie in (0, 100], got ${String(input.metalLoadingWtPercent)}.`,
    );
  }

  const probeGas: ChemisorptionProbeGas = input.probeGas ?? "CO";
  const stoichiometryFactor =
    input.stoichiometryFactor ?? defaultStoichiometryFactor(probeGas);
  assertPositiveFinite(stoichiometryFactor, "stoichiometryFactor");

  const geometry: CrystalliteGeometry = input.geometry ?? "sphere";
  let shapeFactor: number;
  if (geometry === "sphere" || geometry === "hemisphere") {
    shapeFactor = 6;
  } else if (geometry === "supported-cube") {
    shapeFactor = 5;
  } else {
    if (input.customShapeFactor === undefined) {
      throw new Error('customShapeFactor is required when geometry is "custom".');
    }
    assertPositiveFinite(input.customShapeFactor, "customShapeFactor");
    shapeFactor = input.customShapeFactor;
  }

  const uptakeSourceCount =
    (input.uptakeUmolPerG !== undefined ? 1 : 0) +
    (input.uptakeCm3StpPerG !== undefined ? 1 : 0) +
    (input.pulseTitration !== undefined ? 1 : 0);
  if (uptakeSourceCount !== 1) {
    throw new Error(
      "Specify exactly one gas uptake source: uptakeUmolPerG, uptakeCm3StpPerG, or pulseTitration.",
    );
  }

  let uptakeUmolPerG: number;
  let pulseBreakthrough: PulseBreakthroughDetail | undefined;
  if (input.uptakeUmolPerG !== undefined) {
    assertNonNegativeFinite(input.uptakeUmolPerG, "uptakeUmolPerG");
    uptakeUmolPerG = input.uptakeUmolPerG;
  } else if (input.uptakeCm3StpPerG !== undefined) {
    assertNonNegativeFinite(input.uptakeCm3StpPerG, "uptakeCm3StpPerG");
    uptakeUmolPerG = (input.uptakeCm3StpPerG / STP_MOLAR_VOLUME_CM3_PER_MOL) * 1e6;
  } else {
    const integrated = integratePulseTitration(input.pulseTitration!);
    uptakeUmolPerG = integrated.uptakeUmolPerG;
    pulseBreakthrough = integrated.detail;
  }

  const uptakeCm3StpPerG = (uptakeUmolPerG * 1e-6) * STP_MOLAR_VOLUME_CM3_PER_MOL;
  const weightFraction = input.metalLoadingWtPercent / 100;
  const totalMetalUmolPerG = (weightFraction / metalConstants.atomicMassGPerMol) * 1e6;
  const activeSiteDensityUmolPerG = stoichiometryFactor * uptakeUmolPerG;
  const dispersionFraction = activeSiteDensityUmolPerG / totalMetalUmolPerG;
  const dispersionPercent = dispersionFraction * 100;

  if (dispersionPercent > 100) {
    warnings.push(
      `Computed dispersion (${dispersionPercent.toFixed(2)}%) exceeds 100%: inspect for H2 spillover, gem-dicarbonyl formation, support reduction, or stoichiometry mismatch.`,
    );
  }
  if (probeGas === "CO" && metalConstants.symbol === "Pd" && input.stoichiometryFactor === undefined) {
    warnings.push(
      "Pd frequently forms mixed linear and bridged CO adlayers (effective SF ~ 1.1-2.0); verify IR linear/bridged ratio.",
    );
  }

  // Surface area: activeSiteDensity (umol/g_cat) * 1e-6 (mol/umol) * N_A * (a_m * 1e-18 m2)
  const metallicAreaM2PerGCatalyst =
    activeSiteDensityUmolPerG *
    1e-6 *
    AVOGADRO_CONSTANT *
    (metalConstants.atomicCrossSectionNm2 * 1e-18);
  const metallicAreaM2PerGMetal = metallicAreaM2PerGCatalyst / weightFraction;

  const crystalliteDiameterNm =
    metallicAreaM2PerGMetal > 0
      ? (shapeFactor * 1000) / (metalConstants.densityGPerCm3 * metallicAreaM2PerGMetal)
      : Number.POSITIVE_INFINITY;

  if (input.apparentRate !== undefined && input.differentialReactor !== undefined) {
    throw new Error("Provide either apparentRate or differentialReactor, not both.");
  }

  let apparentRateMolPerGCatPerS: number | undefined;
  if (input.apparentRate !== undefined) {
    apparentRateMolPerGCatPerS = convertApparentRateToMolPerGCatPerS(
      input.apparentRate,
      input.apparentRateUnit ?? "mol/(g_cat*s)",
    );
  } else if (input.differentialReactor !== undefined) {
    const dr = input.differentialReactor;
    assertNonNegativeFinite(dr.molarFeedFlowMolPerS, "differentialReactor.molarFeedFlowMolPerS");
    assertPositiveFinite(dr.catalystMassG, "differentialReactor.catalystMassG");
    if (
      !Number.isFinite(dr.conversionFraction) ||
      dr.conversionFraction < 0 ||
      dr.conversionFraction > 1
    ) {
      throw new RangeError(
        `conversionFraction must lie in [0, 1], got ${String(dr.conversionFraction)}.`,
      );
    }
    if (dr.conversionFraction > 0.15) {
      warnings.push(
        `Conversion (${(dr.conversionFraction * 100).toFixed(1)}%) exceeds 15% differential-reactor threshold; apparent rate reflects integral average rate.`,
      );
    }
    apparentRateMolPerGCatPerS = (dr.molarFeedFlowMolPerS * dr.conversionFraction) / dr.catalystMassG;
  }

  let tofPerSecond: number | undefined;
  let tofPerHour: number | undefined;
  if (apparentRateMolPerGCatPerS !== undefined) {
    const activeSitesMolPerG = activeSiteDensityUmolPerG * 1e-6;
    tofPerSecond =
      activeSitesMolPerG > 0
        ? apparentRateMolPerGCatPerS / activeSitesMolPerG
        : apparentRateMolPerGCatPerS === 0
          ? 0
          : Number.POSITIVE_INFINITY;
    tofPerHour = tofPerSecond * 3600;
  }

  return {
    metalConstants,
    probeGas,
    stoichiometryFactor,
    shapeFactor,
    uptakeUmolPerG,
    uptakeCm3StpPerG,
    totalMetalUmolPerG,
    activeSiteDensityUmolPerG,
    dispersionFraction,
    dispersionPercent,
    metallicAreaM2PerGMetal,
    metallicAreaM2PerGCatalyst,
    crystalliteDiameterNm,
    apparentRateMolPerGCatPerS,
    tofPerSecond,
    tofPerHour,
    pulseBreakthrough,
    warnings,
  };
}

/**
 * Solves the exact first-order Redhead transcendental desorption equation:
 *   E_d / (R * T_p^2) = (nu_1 / beta_K_s) * exp(-E_d / (R * T_p))
 * via Newton-Raphson on x + ln(x) = ln(nu_1 * T_p / beta_K_s), where x = E_d / (R * T_p).
 */
export function solveRedheadDesorptionEnergyKjPerMol(
  peakTemperatureK: number,
  heatingRateCPerMin: number,
  preExponentialPerSecond = 1e13,
): number {
  assertPositiveFinite(peakTemperatureK, "peakTemperatureK");
  assertPositiveFinite(heatingRateCPerMin, "heatingRateCPerMin");
  assertPositiveFinite(preExponentialPerSecond, "preExponentialPerSecond");

  const betaKPerS = heatingRateCPerMin / 60;
  const ratio = (preExponentialPerSecond * peakTemperatureK) / betaKPerS;
  if (ratio <= Math.E) {
    throw new RangeError(
      "Redhead dimensionless pre-exponential ratio nu_1 * T_p / beta must exceed e.",
    );
  }
  const c = Math.log(ratio);
  let x = Math.max(1, c - 3.64);
  for (let iter = 0; iter < 12; iter += 1) {
    const fx = x + Math.log(x) - c;
    const dfx = 1 + 1 / x;
    const step = fx / dfx;
    x -= step;
    if (Math.abs(step) <= 1e-14 * x) {
      break;
    }
  }
  return (x * MOLAR_GAS_CONSTANT_J_MOL_K * peakTemperatureK) / 1000;
}

export function defaultTpdTemperatureWindows(probeGas: TpdProbeGas): TpdTemperatureWindows {
  return probeGas === "NH3"
    ? { weakMaxC: 250, mediumMaxC: 400 }
    : { weakMaxC: 200, mediumMaxC: 450 };
}

export function classifyTpdSiteStrength(
  temperatureC: number,
  windows: TpdTemperatureWindows,
): TpdStrengthClass {
  if (temperatureC <= windows.weakMaxC) {
    return "weak";
  }
  if (temperatureC <= windows.mediumMaxC) {
    return "medium";
  }
  return "strong";
}

function prepareSortedBaselineCorrectedTpd(
  points: readonly TpdDataPoint[],
  baselineMode: TpdBaselineMode,
  clampNegative: boolean,
): TpdDataPoint[] {
  if (points.length < 3) {
    throw new RangeError("TPD profile requires at least 3 data points.");
  }
  const sorted = [...points].sort((a, b) => a.temperatureC - b.temperatureC);
  for (let i = 0; i < sorted.length; i += 1) {
    const pt = sorted[i]!;
    if (!Number.isFinite(pt.temperatureC) || !Number.isFinite(pt.signal)) {
      throw new RangeError(`Non-finite TPD point at sorted index ${i}.`);
    }
    if (i > 0 && pt.temperatureC <= sorted[i - 1]!.temperatureC) {
      throw new RangeError(
        `Duplicate temperatureC (${pt.temperatureC} degC) in TPD curve; temperatures must be strictly distinct.`,
      );
    }
  }

  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const minSignal = Math.min(...sorted.map((p) => p.signal));

  return sorted.map((p) => {
    let baseline = 0;
    if (baselineMode === "constant-minimum") {
      baseline = minSignal;
    } else if (baselineMode === "linear-endpoints") {
      const frac = (p.temperatureC - first.temperatureC) / (last.temperatureC - first.temperatureC);
      baseline = first.signal + frac * (last.signal - first.signal);
    }
    const net = p.signal - baseline;
    return {
      temperatureC: p.temperatureC,
      signal: clampNegative ? Math.max(0, net) : net,
    };
  });
}

/**
 * Exact piecewise-linear integration over [lowC, highC] with linear boundary clipping,
 * guaranteeing exact partition additivity across adjacent temperature windows.
 */
function integratePiecewiseWindow(
  points: readonly TpdDataPoint[],
  lowC: number,
  highC: number,
): number {
  if (highC <= lowC) {
    return 0;
  }
  let area = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const u = Math.max(p0.temperatureC, lowC);
    const v = Math.min(p1.temperatureC, highC);
    if (v > u) {
      const slope = (p1.signal - p0.signal) / (p1.temperatureC - p0.temperatureC);
      const yu = p0.signal + slope * (u - p0.temperatureC);
      const yv = p0.signal + slope * (v - p0.temperatureC);
      area += 0.5 * (yu + yv) * (v - u);
    }
  }
  return area;
}

function resolveTpdCalibration(input: TpdQuantificationInput): {
  umolPerSignalDegC: number;
  pulseRsdPercent?: number;
} {
  const calCount =
    (input.umolPerSignalDegC !== undefined ? 1 : 0) +
    (input.umolPerSignalMin !== undefined ? 1 : 0) +
    (input.pulseCalibration !== undefined ? 1 : 0);
  if (calCount !== 1) {
    throw new Error(
      "Specify exactly one TPD calibration source: umolPerSignalDegC, umolPerSignalMin, or pulseCalibration.",
    );
  }

  if (input.umolPerSignalDegC !== undefined) {
    assertPositiveFinite(input.umolPerSignalDegC, "umolPerSignalDegC");
    return { umolPerSignalDegC: input.umolPerSignalDegC };
  }

  if (input.heatingRateCPerMin === undefined) {
    throw new Error("heatingRateCPerMin is required when calibrating in the time domain.");
  }
  assertPositiveFinite(input.heatingRateCPerMin, "heatingRateCPerMin");

  if (input.umolPerSignalMin !== undefined) {
    assertPositiveFinite(input.umolPerSignalMin, "umolPerSignalMin");
    return {
      umolPerSignalDegC: input.umolPerSignalMin / input.heatingRateCPerMin,
    };
  }

  const pc = input.pulseCalibration!;
  if (pc.calibrationPeakAreasSignalMin.length === 0) {
    throw new RangeError("pulseCalibration.calibrationPeakAreasSignalMin must not be empty.");
  }
  for (let i = 0; i < pc.calibrationPeakAreasSignalMin.length; i += 1) {
    assertPositiveFinite(
      pc.calibrationPeakAreasSignalMin[i]!,
      `calibrationPeakAreasSignalMin[${i}]`,
    );
  }

  let pulseUmol: number;
  if (pc.pulseUmol !== undefined) {
    assertPositiveFinite(pc.pulseUmol, "pulseCalibration.pulseUmol");
    pulseUmol = pc.pulseUmol;
  } else if (pc.loopVolumeMl !== undefined) {
    pulseUmol = idealGasLoopDoseUmol(
      pc.loopVolumeMl,
      pc.loopTemperatureK ?? 298.15,
      pc.loopPressurePa ?? STP_PRESSURE_PA,
      pc.activeGasFraction ?? 1.0,
    );
  } else {
    throw new Error("pulseCalibration requires either pulseUmol or loopVolumeMl.");
  }

  const areas = pc.calibrationPeakAreasSignalMin;
  const meanArea = areas.reduce((acc, a) => acc + a, 0) / areas.length;
  let pulseRsdPercent: number | undefined;
  if (areas.length >= 2) {
    const variance =
      areas.reduce((acc, a) => acc + (a - meanArea) ** 2, 0) / (areas.length - 1);
    pulseRsdPercent = (Math.sqrt(variance) / meanArea) * 100;
  }
  const umolPerSignalMin = pulseUmol / meanArea;
  return {
    umolPerSignalDegC: umolPerSignalMin / input.heatingRateCPerMin,
    pulseRsdPercent,
  };
}

function detectTpdPeaks(
  netPoints: readonly TpdDataPoint[],
  windows: TpdTemperatureWindows,
  minProminenceFraction: number,
  heatingRateCPerMin: number | undefined,
  preExponentialPerSecond: number,
): TpdDetectedPeak[] {
  const maxSignal = Math.max(...netPoints.map((p) => p.signal));
  if (maxSignal <= 0) {
    return [];
  }
  const threshold = maxSignal * minProminenceFraction;
  const peaks: TpdDetectedPeak[] = [];

  for (let i = 1; i < netPoints.length - 1; i += 1) {
    const prev = netPoints[i - 1]!;
    const curr = netPoints[i]!;
    const next = netPoints[i + 1]!;
    const isLocalMax =
      curr.signal >= threshold &&
      curr.signal >= prev.signal &&
      curr.signal >= next.signal &&
      (curr.signal > prev.signal || curr.signal > next.signal);
    if (!isLocalMax) {
      continue;
    }

    // 3-point quadratic vertex refinement on non-uniform grid
    let peakTempC = curr.temperatureC;
    let peakHeight = curr.signal;
    const x0 = prev.temperatureC - curr.temperatureC;
    const x2 = next.temperatureC - curr.temperatureC;
    const y0 = prev.signal - curr.signal;
    const y2 = next.signal - curr.signal;
    const denom = x0 * x2 * (x0 - x2);
    if (Math.abs(denom) > 1e-12) {
      const a = (x2 * y0 - x0 * y2) / denom;
      const b = (x0 * x0 * y2 - x2 * x2 * y0) / denom;
      if (a < 0) {
        const dx = -b / (2 * a);
        if (dx >= x0 && dx <= x2) {
          peakTempC = curr.temperatureC + dx;
          peakHeight = curr.signal + a * dx * dx + b * dx;
        }
      }
    }

    // Deduplicate flat-top adjacent plateaus
    const lastPeak = peaks[peaks.length - 1];
    if (lastPeak !== undefined && Math.abs(peakTempC - lastPeak.peakTemperatureC) < 1e-6) {
      continue;
    }

    const peakTempK = peakTempC + 273.15;
    const redheadDesorptionEnergyKjPerMol =
      heatingRateCPerMin !== undefined && peakTempK > 0
        ? solveRedheadDesorptionEnergyKjPerMol(
            peakTempK,
            heatingRateCPerMin,
            preExponentialPerSecond,
          )
        : undefined;

    peaks.push({
      peakTemperatureC: peakTempC,
      peakTemperatureK: peakTempK,
      netSignalHeight: peakHeight,
      strengthClass: classifyTpdSiteStrength(peakTempC, windows),
      redheadDesorptionEnergyKjPerMol,
    });
  }
  return peaks;
}

/**
 * Quantifies NH3-TPD (acid) or CO2-TPD (base) weak, medium, strong, and total
 * surface site densities (umol/g), detects desorption peaks T_max, and computes
 * exact Redhead first-order desorption activation energies E_d (kJ/mol).
 */
export function quantifyTpdSiteDensity(input: TpdQuantificationInput): TpdQuantificationResult {
  assertPositiveFinite(input.sampleMassG, "sampleMassG");
  const warnings: string[] = [];

  const windows = input.temperatureWindows ?? defaultTpdTemperatureWindows(input.probeGas);
  if (
    !Number.isFinite(windows.weakMaxC) ||
    !Number.isFinite(windows.mediumMaxC) ||
    windows.weakMaxC >= windows.mediumMaxC
  ) {
    throw new RangeError(
      `temperatureWindows requires weakMaxC < mediumMaxC, got ${windows.weakMaxC} and ${windows.mediumMaxC}.`,
    );
  }

  const minProminenceFraction = input.minPeakProminenceFraction ?? 0.03;
  if (
    !Number.isFinite(minProminenceFraction) ||
    minProminenceFraction < 0 ||
    minProminenceFraction > 1
  ) {
    throw new RangeError("minPeakProminenceFraction must lie in [0, 1].");
  }

  const preExponentialPerSecond = input.preExponentialPerSecond ?? 1e13;
  assertPositiveFinite(preExponentialPerSecond, "preExponentialPerSecond");

  const { umolPerSignalDegC, pulseRsdPercent } = resolveTpdCalibration(input);
  if (pulseRsdPercent !== undefined && pulseRsdPercent > 3.0) {
    warnings.push(
      `TPD pulse calibration peak area RSD (${pulseRsdPercent.toFixed(2)}%) exceeds 3.0%; check injection valve stability.`,
    );
  }

  const baselineMode = input.baselineMode ?? "linear-endpoints";
  const clampNegative = input.clampNegativeSignal ?? true;
  const netPoints = prepareSortedBaselineCorrectedTpd(input.points, baselineMode, clampNegative);

  const minTempC = netPoints[0]!.temperatureC;
  const maxTempC = netPoints[netPoints.length - 1]!.temperatureC;

  const weakArea = integratePiecewiseWindow(netPoints, minTempC, windows.weakMaxC);
  const mediumArea = integratePiecewiseWindow(netPoints, windows.weakMaxC, windows.mediumMaxC);
  const strongArea = integratePiecewiseWindow(netPoints, windows.mediumMaxC, maxTempC);
  const totalArea = weakArea + mediumArea + strongArea;

  const scaleToUmolPerG = umolPerSignalDegC / input.sampleMassG;
  const weakSiteDensityUmolPerG = weakArea * scaleToUmolPerG;
  const mediumSiteDensityUmolPerG = mediumArea * scaleToUmolPerG;
  const strongSiteDensityUmolPerG = strongArea * scaleToUmolPerG;
  const totalSiteDensityUmolPerG = totalArea * scaleToUmolPerG;
  const totalSiteDensityMmolPerG = totalSiteDensityUmolPerG * 1e-3;

  const weakFractionPercent =
    totalSiteDensityUmolPerG > 0 ? (weakSiteDensityUmolPerG / totalSiteDensityUmolPerG) * 100 : 0;
  const mediumFractionPercent =
    totalSiteDensityUmolPerG > 0
      ? (mediumSiteDensityUmolPerG / totalSiteDensityUmolPerG) * 100
      : 0;
  const strongFractionPercent =
    totalSiteDensityUmolPerG > 0
      ? (strongSiteDensityUmolPerG / totalSiteDensityUmolPerG) * 100
      : 0;

  if (input.probeGas === "NH3" && minTempC < 90 && weakFractionPercent > 40) {
    warnings.push(
      "TPD starts below 90 degC with >40% weak NH3 desorption; verify adequate purge of physisorbed NH3 at >= 100 degC.",
    );
  }

  const detectedPeaks = detectTpdPeaks(
    netPoints,
    windows,
    minProminenceFraction,
    input.heatingRateCPerMin,
    preExponentialPerSecond,
  );

  return {
    probeGas: input.probeGas,
    sitePolarity: input.probeGas === "NH3" ? "acid" : "base",
    windows,
    calibrationUmolPerSignalDegC: umolPerSignalDegC,
    calibrationPulseRsdPercent: pulseRsdPercent,
    weakSiteDensityUmolPerG,
    mediumSiteDensityUmolPerG,
    strongSiteDensityUmolPerG,
    totalSiteDensityUmolPerG,
    totalSiteDensityMmolPerG,
    weakFractionPercent,
    mediumFractionPercent,
    strongFractionPercent,
    baselineCorrectedPoints: netPoints,
    detectedPeaks,
    warnings,
  };
}

function solveLinearSystemGaussian(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const aug = matrix.map((row, idx) => [...row, rhs[idx]!]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col]![col]!);
    for (let row = col + 1; row < n; row += 1) {
      const candidate = Math.abs(aug[row]![col]!);
      if (candidate > maxVal) {
        maxVal = candidate;
        pivotRow = row;
      }
    }
    if (maxVal < 1e-14) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col]![col]!;
    for (let row = col + 1; row < n; row += 1) {
      const augRow = aug[row]!;
      const augCol = aug[col]!;
      const factor = augRow[col]! / pivot;
      for (let j = col; j <= n; j += 1) {
        augRow[j] = augRow[j]! - factor * augCol[j]!;
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = aug[row]![n]!;
    for (let j = row + 1; j < n; j += 1) {
      sum -= aug[row]![j]! * x[j]!;
    }
    x[row] = sum / aug[row]![row]!;
  }
  return x;
}

/**
 * Fits a sum of K Gaussian desorption bands to the baseline-corrected TPD curve
 * via damped Gauss-Newton (Levenberg-Marquardt) nonlinear least squares, assigning
 * each fitted component to weak / medium / strong site density (umol/g).
 */
export function deconvolveTpdGaussians(
  input: TpdGaussianDeconvolutionInput,
): TpdGaussianDeconvolutionResult {
  const base = quantifyTpdSiteDensity(input);
  const pts = base.baselineCorrectedPoints;
  const minT = pts[0]!.temperatureC;
  const maxT = pts[pts.length - 1]!.temperatureC;
  const spanT = maxT - minT;
  const maxY = Math.max(...pts.map((p) => p.signal), 1e-12);

  let seeds: GaussianComponentGuess[];
  if (input.initialComponents !== undefined && input.initialComponents.length > 0) {
    seeds = [...input.initialComponents];
  } else if (base.detectedPeaks.length > 0) {
    seeds = base.detectedPeaks.map((pk) => ({
      centerC: pk.peakTemperatureC,
      amplitude: pk.netSignalHeight,
      sigmaC: Math.max(15, spanT / (4 * Math.max(2, base.detectedPeaks.length))),
    }));
  } else {
    seeds = [
      { centerC: Math.max(minT, Math.min(maxT, 0.5 * (minT + base.windows.weakMaxC))) },
      { centerC: 0.5 * (base.windows.weakMaxC + base.windows.mediumMaxC) },
      { centerC: Math.max(minT, Math.min(maxT, 0.5 * (base.windows.mediumMaxC + maxT))) },
    ];
  }

  const k = seeds.length;
  if (pts.length < 3 * k) {
    throw new RangeError(
      `Deconvolving ${k} Gaussian components requires at least ${3 * k} data points.`,
    );
  }

  // Parameter vector p = [A_0, mu_0, sigma_0, A_1, mu_1, sigma_1, ...]
  const params = new Array<number>(3 * k);
  for (let j = 0; j < k; j += 1) {
    const s = seeds[j]!;
    const nearest = pts.reduce((best, pt) =>
      Math.abs(pt.temperatureC - s.centerC) < Math.abs(best.temperatureC - s.centerC) ? pt : best,
    );
    params[3 * j] = Math.max(1e-9, s.amplitude ?? Math.max(nearest.signal, 0.1 * maxY));
    params[3 * j + 1] = Math.min(maxT, Math.max(minT, s.centerC));
    params[3 * j + 2] = Math.max(2, s.sigmaC ?? spanT / (3 * k + 1));
  }

  const evalSse = (p: readonly number[]): { sse: number; residuals: number[] } => {
    const residuals = new Array<number>(pts.length);
    let sse = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const t = pts[i]!.temperatureC;
      let yHat = 0;
      for (let j = 0; j < k; j += 1) {
        const amp = p[3 * j]!;
        const mu = p[3 * j + 1]!;
        const sig = p[3 * j + 2]!;
        const z = (t - mu) / sig;
        yHat += amp * Math.exp(-0.5 * z * z);
      }
      const r = pts[i]!.signal - yHat;
      residuals[i] = r;
      sse += r * r;
    }
    return { sse, residuals };
  };

  const clampParams = (p: readonly number[]): number[] => {
    const next = [...p];
    for (let j = 0; j < k; j += 1) {
      next[3 * j] = Math.max(0, next[3 * j]!);
      next[3 * j + 1] = Math.min(maxT + 0.1 * spanT, Math.max(minT - 0.1 * spanT, next[3 * j + 1]!));
      next[3 * j + 2] = Math.min(spanT, Math.max(1.5, next[3 * j + 2]!));
    }
    return next;
  };

  const maxIterations = input.maxIterations ?? 120;
  const nParams = 3 * k;
  let lambda = 1e-3;
  let current = evalSse(params);
  let iterations = 0;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    iterations = iter + 1;
    const jtj: number[][] = Array.from({ length: nParams }, () =>
      new Array<number>(nParams).fill(0),
    );
    const jtr = new Array<number>(nParams).fill(0);
    const jacRow = new Array<number>(nParams).fill(0);

    for (let i = 0; i < pts.length; i += 1) {
      const t = pts[i]!.temperatureC;
      const r = current.residuals[i]!;
      for (let j = 0; j < k; j += 1) {
        const amp = params[3 * j]!;
        const mu = params[3 * j + 1]!;
        const sig = params[3 * j + 2]!;
        const dt = t - mu;
        const invSig = 1 / sig;
        const z = dt * invSig;
        const g = Math.exp(-0.5 * z * z);
        jacRow[3 * j] = g;
        jacRow[3 * j + 1] = amp * g * z * invSig;
        jacRow[3 * j + 2] = amp * g * z * z * invSig;
      }
      for (let a = 0; a < nParams; a += 1) {
        const ja = jacRow[a]!;
        jtr[a] = jtr[a]! + ja * r;
        const rowA = jtj[a]!;
        for (let b = a; b < nParams; b += 1) {
          rowA[b] = rowA[b]! + ja * jacRow[b]!;
        }
      }
    }
    for (let a = 0; a < nParams; a += 1) {
      for (let b = 0; b < a; b += 1) {
        jtj[a]![b] = jtj[b]![a]!;
      }
    }

    let accepted = false;
    for (let trial = 0; trial < 8; trial += 1) {
      const damped = jtj.map((row, idx) =>
        row.map((val, col) => (idx === col ? val + lambda * (val + 1e-6) : val)),
      );
      const step = solveLinearSystemGaussian(damped, jtr);
      if (step === null) {
        lambda *= 10;
        continue;
      }
      const candidateParams = clampParams(params.map((v, idx) => v + step[idx]!));
      const candidateEval = evalSse(candidateParams);
      if (candidateEval.sse <= current.sse) {
        const relImprovement =
          current.sse > 0 ? (current.sse - candidateEval.sse) / current.sse : 0;
        for (let idx = 0; idx < nParams; idx += 1) {
          params[idx] = candidateParams[idx]!;
        }
        current = candidateEval;
        lambda = Math.max(1e-9, lambda * 0.3);
        accepted = true;
        if (relImprovement < 1e-11) {
          iter = maxIterations;
        }
        break;
      }
      lambda *= 10;
    }
    if (!accepted && lambda > 1e10) {
      break;
    }
  }

  const meanY = pts.reduce((acc, p) => acc + p.signal, 0) / pts.length;
  const sst = pts.reduce((acc, p) => acc + (p.signal - meanY) ** 2, 0);
  const rSquared = sst > 0 ? Math.max(0, 1 - current.sse / sst) : 1;
  const rmseSignal = Math.sqrt(current.sse / pts.length);

  const scaleToUmolPerG = base.calibrationUmolPerSignalDegC / input.sampleMassG;
  const sqrtTwoPi = Math.sqrt(2 * Math.PI);
  const fwhmFactor = 2 * Math.sqrt(2 * Math.log(2));
  const preExp = input.preExponentialPerSecond ?? 1e13;

  const components: FittedTpdGaussianPeak[] = [];
  for (let j = 0; j < k; j += 1) {
    const amplitude = params[3 * j]!;
    const centerC = params[3 * j + 1]!;
    const sigmaC = params[3 * j + 2]!;
    const areaSignalDegC = amplitude * sigmaC * sqrtTwoPi;
    const siteDensityUmolPerG = areaSignalDegC * scaleToUmolPerG;
    const strengthClass = classifyTpdSiteStrength(centerC, base.windows);
    const centerK = centerC + 273.15;
    const redheadDesorptionEnergyKjPerMol =
      input.heatingRateCPerMin !== undefined && centerK > 0
        ? solveRedheadDesorptionEnergyKjPerMol(centerK, input.heatingRateCPerMin, preExp)
        : undefined;

    components.push({
      centerC,
      amplitude,
      sigmaC,
      fwhmC: fwhmFactor * sigmaC,
      areaSignalDegC,
      siteDensityUmolPerG,
      strengthClass,
      redheadDesorptionEnergyKjPerMol,
    });
  }
  components.sort((a, b) => a.centerC - b.centerC);

  let weakDeconvolvedUmolPerG = 0;
  let mediumDeconvolvedUmolPerG = 0;
  let strongDeconvolvedUmolPerG = 0;
  for (const comp of components) {
    if (comp.strengthClass === "weak") {
      weakDeconvolvedUmolPerG += comp.siteDensityUmolPerG;
    } else if (comp.strengthClass === "medium") {
      mediumDeconvolvedUmolPerG += comp.siteDensityUmolPerG;
    } else {
      strongDeconvolvedUmolPerG += comp.siteDensityUmolPerG;
    }
  }

  return {
    components,
    weakDeconvolvedUmolPerG,
    mediumDeconvolvedUmolPerG,
    strongDeconvolvedUmolPerG,
    totalDeconvolvedUmolPerG:
      weakDeconvolvedUmolPerG + mediumDeconvolvedUmolPerG + strongDeconvolvedUmolPerG,
    rSquared,
    rmseSignal,
    iterations,
  };
}

/**
 * Evaluates bifunctional metal-to-acid/base site balance (e.g. Pt/HZSM-5
 * hydroisomerization or Ni/MgAl-LDO reforming catalysts) combining pulse
 * chemisorption metal site density and NH3/CO2-TPD site density.
 */
export function evaluateBifunctionalSiteBalance(
  chemisorptionInput: ChemisorptionInput,
  tpdInput: TpdQuantificationInput,
): BifunctionalCatalystBalanceResult {
  const chemisorption = quantifyPulseChemisorption(chemisorptionInput);
  const tpd = quantifyTpdSiteDensity(tpdInput);

  const metalSites = chemisorption.activeSiteDensityUmolPerG;
  const metalToTotalSiteRatio =
    tpd.totalSiteDensityUmolPerG > 0
      ? metalSites / tpd.totalSiteDensityUmolPerG
      : Number.POSITIVE_INFINITY;
  const metalToStrongSiteRatio =
    tpd.strongSiteDensityUmolPerG > 0
      ? metalSites / tpd.strongSiteDensityUmolPerG
      : Number.POSITIVE_INFINITY;

  let balanceRegime: BifunctionalCatalystBalanceResult["balanceRegime"];
  if (tpd.strongSiteDensityUmolPerG <= 0) {
    balanceRegime = "no-strong-sites";
  } else if (metalToStrongSiteRatio < 0.03) {
    balanceRegime = "metal-deficient";
  } else if (metalToStrongSiteRatio <= 0.5) {
    balanceRegime = "balanced-bifunctional";
  } else {
    balanceRegime = "metal-rich";
  }

  return {
    chemisorption,
    tpd,
    metalToTotalSiteRatio,
    metalToStrongSiteRatio,
    balanceRegime,
  };
}
