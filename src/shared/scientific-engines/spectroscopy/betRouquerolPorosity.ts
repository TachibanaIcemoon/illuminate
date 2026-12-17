/**
 * N2 / Ar Physisorption BET Surface Area, Automated Rouquerol Consistency Window
 * Selection, Harkins-Jura Statistical Thickness t-Plot Micropore Engine, and
 * Kelvin-Halsey BJH Mesopore Size Distribution Engine.
 *
 * Standards & References:
 * - Brunauer, Emmett, Teller, J. Am. Chem. Soc. 1938, 60, 309-319.
 * - Harkins, Jura, J. Am. Chem. Soc. 1944, 66, 1366-1373.
 * - Halsey, J. Chem. Phys. 1948, 16, 931-937.
 * - Barrett, Joyner, Halenda (BJH), J. Am. Chem. Soc. 1951, 73, 373-380.
 * - Rouquerol, Llewellyn, Rouquerol, Stud. Surf. Sci. Catal. 2007, 160, 49-56.
 * - Thommes et al. (IUPAC Technical Report), Pure Appl. Chem. 2015, 87, 1051-1069.
 * - ISO 9277:2022 (BET gas adsorption) & ISO 15901-2 (BJH mesopore analysis).
 *
 * Pure deterministic TypeScript — zero external dependencies, zero mocks.
 */

/** Avogadro constant N_A (mol^-1), exact CODATA 2018/2022 definition. */
export const AVOGADRO_CONSTANT = 6.02214076e23;

/** Molar gas constant R (J mol^-1 K^-1), exact CODATA 2018/2022 definition. */
export const MOLAR_GAS_CONSTANT = 8.314462618;

/** Standard molar ideal-gas volume at STP (273.15 K, 101325 Pa) in cm^3/mol. */
export const STP_MOLAR_VOLUME_CM3_PER_MOL = (MOLAR_GAS_CONSTANT * 273.15 * 1e6) / 101325;

/** Standard molar ideal-gas volume at STP in cm^3(STP)/mmol (~22.41397). */
export const STP_VOLUME_CM3_PER_MMOL = STP_MOLAR_VOLUME_CM3_PER_MOL / 1000;

export type PhysisorptionAdsorbateId = "N2" | "N2_77K" | "Ar" | "Ar_87K";

export type UptakeUnit = "cm3_STP_g" | "mmol_g" | "mol_kg";

export type ThicknessModel = "harkins-jura" | "halsey";

export interface AdsorbateProperties {
  /** Identifier of the adsorbate preset or custom probe gas. */
  readonly id: string;
  /** Isotherm measurement temperature T in Kelvin. */
  readonly temperatureK: number;
  /** Molecular cross-sectional area sigma_m in nm^2 (0.162 for N2 at 77K, 0.142 for Ar at 87K). */
  readonly crossSectionNm2: number;
  /** Molar mass M in g/mol. */
  readonly molarMassGPerMol: number;
  /** Bulk liquid density rho_liq at measurement temperature in g/cm^3. */
  readonly liquidDensityGPerCm3: number;
  /** Molar liquid volume V_L = M / rho_liq in cm^3/mol. */
  readonly molarLiquidVolumeCm3PerMol: number;
  /** Gurvich liquid-to-STP gas volume factor V_L / V_m,STP in cm^3(liq) / cm^3(STP). */
  readonly liquidVolumePerCm3Stp: number;
  /** Liquid surface tension gamma in mN/m (= 10^-3 N/m). */
  readonly surfaceTensionMnPerM: number;
  /** Statistical single-layer thickness t_mono in nm (0.354 for N2, 0.340 for Ar). */
  readonly monolayerThicknessNm: number;
  /** Meniscus contact angle theta in degrees for Kelvin capillary condensation (default: 0). */
  readonly contactAngleDeg: number;
}

export interface IsothermPoint {
  /** Relative pressure x = P / P0 in (0, 1). */
  readonly relativePressure: number;
  /** Specific gas uptake in the configured UptakeUnit (default: "cm3_STP_g"). */
  readonly uptake: number;
}

export interface NormalizedIsothermPoint {
  /** Relative pressure x = P / P0 in (0, 1). */
  readonly relativePressure: number;
  /** Specific uptake in mmol/g (= mol/kg). */
  readonly uptakeMmolPerG: number;
  /** Specific uptake in cm^3(STP)/g. */
  readonly uptakeCm3StpPerG: number;
  /** Equivalent condensed liquid volume in cm^3(liq)/g. */
  readonly liquidVolumeCm3PerG: number;
  /** Rouquerol transformed quantity n * (1 - P/P0) in mmol/g. */
  readonly rouquerolTransformMmolPerG: number;
  /** Linearized BET ordinate (P/P0) / [n * (1 - P/P0)] in g/mmol. */
  readonly betOrdinateGPerMmol: number;
}

export interface RouquerolCriteriaAudit {
  /** Criterion 1: n * (1 - P/P0) strictly increases across the entire selected window (and up to primary turnover). */
  readonly criterion1MonotonicRouquerol: boolean;
  /** Criterion 2: Fitted BET constant C > 0 (positive y-intercept) and monolayer capacity n_m > 0. */
  readonly criterion2PositiveC: boolean;
  /** Criterion 3: Monolayer capacity n_m falls within the adsorbed uptake bounds [n_min, n_max] of the window. */
  readonly criterion3MonolayerInWindow: boolean;
  /** Criterion 4: Interpolated P/P0 at n = n_m agrees with theoretical 1 / (sqrt(C) + 1) within 20%. */
  readonly criterion4PressureConsistency: boolean;
  /** True iff all four IUPAC / ISO 9277:2022 Rouquerol consistency criteria hold simultaneously. */
  readonly allFourPassed: boolean;
  /** Theoretical monolayer relative pressure x_m,calc = 1 / (sqrt(C) + 1) when C > 0, else NaN. */
  readonly theoreticalMonolayerPressure: number;
  /** Linearly interpolated relative pressure on the isotherm where n(x) = n_m (NaN if outside isotherm). */
  readonly interpolatedMonolayerPressure: number;
  /** Relative discrepancy |x(n_m) - x_m,calc| / x_m,calc (NaN if undefined). */
  readonly pressureConsistencyRelativeError: number;
}

export interface BetAnalysisOptions {
  /** Adsorbate preset ("N2", "N2_77K", "Ar", "Ar_87K") or custom property overrides (default: "N2_77K"). */
  readonly adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>;
  /** Unit of `IsothermPoint.uptake` (default: "cm3_STP_g"). */
  readonly uptakeUnit?: UptakeUnit;
  /** Minimum number of contiguous data points in automated window search (default: 4, auto-lowered to 3 if dataset has 3 points). */
  readonly minPoints?: number;
  /** Minimum relative pressure P/P0 considered during automated search (default: 0.0001). */
  readonly minSearchPressure?: number;
  /** Maximum relative pressure P/P0 considered during automated search (default: 0.30, auto-expanded to 0.35 if needed). */
  readonly maxSearchPressure?: number;
  /** Target minimum R^2 for top-tier Rouquerol compliance (default: 0.995). */
  readonly minRSquared?: number;
  /** Maximum relative discrepancy allowed for Rouquerol Criterion 4 (default: 0.20 = 20%). */
  readonly maxCriterion4RelativeError?: number;
  /** Optional explicit fixed pressure window [minP_P0, maxP_P0] bypassing automated search. */
  readonly fixedWindow?: readonly [number, number];
}

export interface BetSurfaceAreaResult {
  /** Specific BET surface area S_BET in m^2/g. */
  readonly sBetM2PerG: number;
  /** Analytical OLS propagation standard uncertainty sigma(S_BET) in m^2/g. */
  readonly sBetStdErrM2PerG: number;
  /** Single-point BET surface area evaluated at the upper bound of the selected window in m^2/g. */
  readonly singlePointSBetM2PerG: number;
  /** Dimensionless BET energetic constant C = exp((E_1 - E_L) / RT). */
  readonly betC: number;
  /** Monolayer adsorption capacity n_m in mmol/g. */
  readonly monolayerCapacityMmolPerG: number;
  /** Monolayer adsorption capacity V_m in cm^3(STP)/g. */
  readonly monolayerCapacityCm3StpPerG: number;
  /** OLS slope (C - 1) / (n_m * C) in g/mmol. */
  readonly slopeGPerMmol: number;
  /** OLS intercept 1 / (n_m * C) in g/mmol. */
  readonly interceptGPerMmol: number;
  /** Coefficient of determination R^2 of the linearized BET plot. */
  readonly rSquared: number;
  /** Selected relative pressure window [minP_P0, maxP_P0]. */
  readonly windowRelativePressure: readonly [number, number];
  /** Zero-based inclusive index bounds [startIndex, endIndex] within the normalized sorted points array. */
  readonly windowIndices: readonly [number, number];
  /** Number of points used in the linear BET regression. */
  readonly pointCount: number;
  /** Relative pressure P/P0 where n * (1 - P/P0) reaches its primary Rouquerol maximum. */
  readonly rouquerolMaxRelativePressure: number;
  /** Full IUPAC / ISO 9277:2022 4-criterion Rouquerol audit for the selected window. */
  readonly criteriaAudit: RouquerolCriteriaAudit;
  /** Resolved adsorbate physical constants used in the calculation. */
  readonly adsorbate: AdsorbateProperties;
  /** Normalized sorted isotherm points with Rouquerol & BET transforms. */
  readonly normalizedPoints: NormalizedIsothermPoint[];
  /** Subset of normalized isotherm points belonging to the selected BET window. */
  readonly fittedPoints: NormalizedIsothermPoint[];
}

export interface TPlotPoint {
  readonly relativePressure: number;
  readonly thicknessNm: number;
  readonly uptakeCm3StpPerG: number;
  readonly liquidVolumeCm3PerG: number;
  readonly fittedLiquidVolumeCm3PerG: number;
}

export interface TPlotOptions {
  /** Adsorbate preset or overrides (default: "N2_77K"). */
  readonly adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>;
  /** Unit of `IsothermPoint.uptake` (default: "cm3_STP_g"). */
  readonly uptakeUnit?: UptakeUnit;
  /** Statistical film thickness equation (default: "harkins-jura"). */
  readonly thicknessModel?: ThicknessModel;
  /** Statistical thickness linear fitting window [t_min, t_max] in nm (default: [0.35, 0.60]). */
  readonly thicknessRangeNm?: readonly [number, number];
  /** Optional explicit relative pressure fitting window [minP_P0, maxP_P0] overriding thicknessRangeNm. */
  readonly pressureRange?: readonly [number, number];
  /** Optional pre-computed S_BET (m^2/g) used to report S_micro = max(0, S_BET - S_ext). */
  readonly sBetM2PerG?: number;
}

export interface TPlotResult {
  /** Micropore liquid volume V_micro = max(0, intercept) in cm^3/g. */
  readonly microporeVolumeCm3PerG: number;
  /** Unclamped raw OLS liquid-volume y-intercept in cm^3/g. */
  readonly rawInterceptCm3PerG: number;
  /** External (mesopore + macropore + outer particle) surface area S_ext in m^2/g. */
  readonly externalSurfaceAreaM2PerG: number;
  /** Micropore surface area S_micro = max(0, S_BET - S_ext) in m^2/g (0 if sBetM2PerG omitted). */
  readonly microporeSurfaceAreaM2PerG: number;
  /** OLS slope dV_liq / dt in cm^3(liq) g^-1 nm^-1 (= S_ext / 1000). */
  readonly slopeLiquidCm3PerGNm: number;
  /** Coefficient of determination R^2 of the t-plot linear regression. */
  readonly rSquared: number;
  /** Thickness equation used ("harkins-jura" or "halsey"). */
  readonly thicknessModel: ThicknessModel;
  /** Effective thickness bounds [t_min, t_max] (nm) spanned by the fitted points. */
  readonly fittedThicknessRangeNm: readonly [number, number];
  /** Points included in the linear t-plot regression. */
  readonly fittedPoints: TPlotPoint[];
  /** Full t-plot curve across all valid isotherm points. */
  readonly curvePoints: TPlotPoint[];
}

export interface BjhPoreBin {
  /** Upper relative pressure x_{k-1} of the BJH step. */
  readonly upperRelativePressure: number;
  /** Lower relative pressure x_k of the BJH step. */
  readonly lowerRelativePressure: number;
  /** Mean pore diameter D_p = 2 * r_p in nm for this interval. */
  readonly poreDiameterNm: number;
  /** Mean pore radius r_p = r_K + t in nm for this interval. */
  readonly poreRadiusNm: number;
  /** Upper pore diameter D_p(x_{k-1}) in nm. */
  readonly upperPoreDiameterNm: number;
  /** Lower pore diameter D_p(x_k) in nm. */
  readonly lowerPoreDiameterNm: number;
  /** Kelvin core radius r_K(x_k) at the end of the step in nm. */
  readonly kelvinRadiusNm: number;
  /** Halsey adsorbed film thickness t(x_k) at the end of the step in nm. */
  readonly filmThicknessNm: number;
  /** Total measured liquid volume change V_{k-1} - V_k in cm^3/g. */
  readonly rawDeltaLiquidVolumeCm3PerG: number;
  /** Annular wall-film thinning volume desorbed from larger already-open pores in cm^3/g. */
  readonly filmThinningVolumeCm3PerG: number;
  /** True cylindrical pore volume Delta V_p in cm^3/g assigned to this pore diameter bin. */
  readonly deltaPoreVolumeCm3PerG: number;
  /** Cylindrical pore wall surface area Delta A_p = 4000 * Delta V_p / D_p in m^2/g. */
  readonly deltaPoreAreaM2PerG: number;
  /** Differential pore size distribution dV / dD in cm^3 g^-1 nm^-1. */
  readonly dVdD: number;
  /** Logarithmic differential pore size distribution dV / d(log10 D) in cm^3/g. */
  readonly dVdLog10D: number;
  /** Running cumulative pore volume sum_{j <= k} Delta V_{p,j} in cm^3/g. */
  readonly cumulativeVolumeCm3PerG: number;
  /** Running cumulative pore wall area sum_{j <= k} Delta A_{p,j} in m^2/g. */
  readonly cumulativeAreaM2PerG: number;
}

export interface BjhOptions {
  /** Adsorbate preset or overrides (default: "N2_77K"). */
  readonly adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>;
  /** Unit of `IsothermPoint.uptake` (default: "cm3_STP_g"). */
  readonly uptakeUnit?: UptakeUnit;
  /** Lower relative pressure cutoff for BJH capillary condensation (default: 0.35, avoiding tensile-strength cavitation artifacts). */
  readonly minRelativePressure?: number;
  /** Upper relative pressure cutoff for BJH analysis (default: 0.998). */
  readonly maxRelativePressure?: number;
  /** Statistical film thickness model used alongside Kelvin core radius (default: "halsey"). */
  readonly thicknessModel?: ThicknessModel;
}

export interface BjhPoreDistributionResult {
  /** Step-by-step BJH pore size distribution bins ordered from largest to smallest pore diameter. */
  readonly bins: BjhPoreBin[];
  /** Total cumulative BJH pore volume across all analyzed bins in cm^3/g. */
  readonly cumulativePoreVolumeCm3PerG: number;
  /** Cumulative BJH pore volume strictly within IUPAC mesopore bounds (2 nm <= D_p <= 50 nm) in cm^3/g. */
  readonly mesoporeVolume2To50NmCm3PerG: number;
  /** Total cumulative BJH cylindrical pore wall area in m^2/g. */
  readonly cumulativePoreAreaM2PerG: number;
  /** Hydraulic average cylindrical pore diameter 4000 * V_cum / A_cum in nm (0 if V_cum = 0). */
  readonly averagePoreDiameterNm: number;
  /** Volume-weighted mean pore diameter sum(D_k * Delta V_k) / sum(Delta V_k) in nm. */
  readonly volumeWeightedMeanDiameterNm: number;
  /** Peak (modal) pore diameter maximizing dV / dD in nm. */
  readonly modalPoreDiameterNm: number;
  /** Peak (modal) pore diameter maximizing IUPAC dV / d(log10 D) in nm. */
  readonly modalLogPoreDiameterNm: number;
}

export type PorosityRegimeClassification =
  | "microporous"
  | "mesoporous"
  | "hierarchical-micro-mesoporous"
  | "non-porous-or-macroporous";

export interface PhysisorptionPorosityInput {
  /** Adsorption branch isotherm points (used for BET, Rouquerol, t-plot, and fallback BJH). */
  readonly adsorptionPoints: readonly IsothermPoint[];
  /** Optional desorption branch isotherm points (preferred for BJH mesopore distribution when supplied). */
  readonly desorptionPoints?: readonly IsothermPoint[];
  /** Adsorbate preset or overrides (default: "N2_77K"). */
  readonly adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>;
  /** Unit of uptake values across both branches (default: "cm3_STP_g"). */
  readonly uptakeUnit?: UptakeUnit;
  /** Optional BET / Rouquerol fine-tuning parameters. */
  readonly betOptions?: Omit<BetAnalysisOptions, "adsorbate" | "uptakeUnit">;
  /** Optional Harkins-Jura t-plot fine-tuning parameters. */
  readonly tPlotOptions?: Omit<TPlotOptions, "adsorbate" | "uptakeUnit" | "sBetM2PerG">;
  /** Optional Kelvin-Halsey BJH fine-tuning parameters. */
  readonly bjhOptions?: Omit<BjhOptions, "adsorbate" | "uptakeUnit">;
}

export interface PhysisorptionPorosityResult {
  readonly adsorbate: AdsorbateProperties;
  readonly bet: BetSurfaceAreaResult;
  readonly tPlot: TPlotResult;
  readonly bjh: BjhPoreDistributionResult;
  /** Which branch was analyzed by BJH ("desorption" when desorptionPoints supplied, else "adsorption"). */
  readonly bjhBranch: "desorption" | "adsorption";
  /** Gurvich total liquid pore volume evaluated at the highest relative pressure point in cm^3/g. */
  readonly totalPoreVolumeCm3PerG: number;
  /** Relative pressure P/P0 at which Gurvich total pore volume was evaluated. */
  readonly gurvichRelativePressure: number;
  /** Ratio V_micro / V_total in [0, 1] (0 if V_total = 0). */
  readonly microporeVolumeFraction: number;
  /** High-level IUPAC porous texture regime diagnosis. */
  readonly porosityRegime: PorosityRegimeClassification;
  /** Diagnostic notes & physical consistency warnings. */
  readonly notes: string[];
}

const ADSORBATE_PRESETS: Record<"N2_77K" | "Ar_87K", AdsorbateProperties> = {
  N2_77K: createCompleteAdsorbate({
    id: "N2_77K",
    temperatureK: 77.35,
    crossSectionNm2: 0.162,
    molarMassGPerMol: 28.0134,
    liquidDensityGPerCm3: 0.808,
    surfaceTensionMnPerM: 8.85,
    monolayerThicknessNm: 0.354,
    contactAngleDeg: 0,
  }),
  Ar_87K: createCompleteAdsorbate({
    id: "Ar_87K",
    temperatureK: 87.3,
    crossSectionNm2: 0.142,
    molarMassGPerMol: 39.948,
    liquidDensityGPerCm3: 1.3954,
    surfaceTensionMnPerM: 12.53,
    monolayerThicknessNm: 0.34,
    contactAngleDeg: 0,
  }),
};

function createCompleteAdsorbate(base: {
  id: string;
  temperatureK: number;
  crossSectionNm2: number;
  molarMassGPerMol: number;
  liquidDensityGPerCm3: number;
  surfaceTensionMnPerM: number;
  monolayerThicknessNm: number;
  contactAngleDeg: number;
}): AdsorbateProperties {
  const molarLiquidVolumeCm3PerMol = base.molarMassGPerMol / base.liquidDensityGPerCm3;
  const liquidVolumePerCm3Stp = molarLiquidVolumeCm3PerMol / STP_MOLAR_VOLUME_CM3_PER_MOL;
  return {
    ...base,
    molarLiquidVolumeCm3PerMol,
    liquidVolumePerCm3Stp,
  };
}

/**
 * Resolves an adsorbate identifier ("N2", "N2_77K", "Ar", "Ar_87K") or custom property overrides
 * into a complete set of self-consistent thermodynamic and geometric constants.
 */
export function resolveAdsorbateProperties(
  adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>,
): AdsorbateProperties {
  if (!adsorbate || adsorbate === "N2" || adsorbate === "N2_77K") {
    return ADSORBATE_PRESETS.N2_77K;
  }
  if (adsorbate === "Ar" || adsorbate === "Ar_87K") {
    return ADSORBATE_PRESETS.Ar_87K;
  }

  const presetBase =
    adsorbate.id === "Ar" || adsorbate.id === "Ar_87K"
      ? ADSORBATE_PRESETS.Ar_87K
      : ADSORBATE_PRESETS.N2_77K;

  const temperatureK = adsorbate.temperatureK ?? presetBase.temperatureK;
  const crossSectionNm2 = adsorbate.crossSectionNm2 ?? presetBase.crossSectionNm2;
  const molarMassGPerMol = adsorbate.molarMassGPerMol ?? presetBase.molarMassGPerMol;
  const liquidDensityGPerCm3 = adsorbate.liquidDensityGPerCm3 ?? presetBase.liquidDensityGPerCm3;
  const surfaceTensionMnPerM = adsorbate.surfaceTensionMnPerM ?? presetBase.surfaceTensionMnPerM;
  const monolayerThicknessNm = adsorbate.monolayerThicknessNm ?? presetBase.monolayerThicknessNm;
  const contactAngleDeg = adsorbate.contactAngleDeg ?? presetBase.contactAngleDeg;

  if (
    temperatureK <= 0 ||
    crossSectionNm2 <= 0 ||
    molarMassGPerMol <= 0 ||
    liquidDensityGPerCm3 <= 0 ||
    surfaceTensionMnPerM <= 0 ||
    monolayerThicknessNm <= 0
  ) {
    throw new RangeError("Adsorbate physical parameters must be strictly positive.");
  }

  const molarLiquidVolumeCm3PerMol =
    adsorbate.molarLiquidVolumeCm3PerMol ?? molarMassGPerMol / liquidDensityGPerCm3;
  const liquidVolumePerCm3Stp =
    adsorbate.liquidVolumePerCm3Stp ?? molarLiquidVolumeCm3PerMol / STP_MOLAR_VOLUME_CM3_PER_MOL;

  return {
    id: adsorbate.id ?? "custom",
    temperatureK,
    crossSectionNm2,
    molarMassGPerMol,
    liquidDensityGPerCm3,
    molarLiquidVolumeCm3PerMol,
    liquidVolumePerCm3Stp,
    surfaceTensionMnPerM,
    monolayerThicknessNm,
    contactAngleDeg,
  };
}

/** Converts specific gas uptake in the given unit into mmol/g. */
export function convertUptakeToMmolPerG(uptake: number, unit: UptakeUnit = "cm3_STP_g"): number {
  if (!Number.isFinite(uptake)) {
    throw new RangeError("Gas uptake must be a finite number.");
  }
  if (unit === "mmol_g" || unit === "mol_kg") {
    return uptake;
  }
  return uptake / STP_VOLUME_CM3_PER_MMOL;
}

/** Converts specific gas uptake from mmol/g into cm^3(STP)/g. */
export function convertMmolPerGToCm3StpPerG(mmolPerG: number): number {
  return mmolPerG * STP_VOLUME_CM3_PER_MMOL;
}

/** Converts specific gas uptake from mmol/g into condensed liquid volume cm^3(liq)/g. */
export function convertMmolPerGToLiquidCm3PerG(
  mmolPerG: number,
  adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>,
): number {
  const props = resolveAdsorbateProperties(adsorbate);
  return mmolPerG * 1e-3 * props.molarLiquidVolumeCm3PerMol;
}

/**
 * Harkins-Jura statistical adsorbed film thickness equation:
 *   t (nm) = 0.1 * sqrt( 13.99 / (0.034 - log10(P/P0)) )
 */
export function computeHarkinsJuraThicknessNm(relativePressure: number): number {
  if (!Number.isFinite(relativePressure) || relativePressure <= 0 || relativePressure >= 1) {
    throw new RangeError("Relative pressure P/P0 must satisfy 0 < P/P0 < 1.");
  }
  const denom = 0.034 - Math.log10(relativePressure);
  return 0.1 * Math.sqrt(13.99 / denom);
}

/**
 * Halsey statistical adsorbed film thickness equation:
 *   t (nm) = t_mono * ( -5.00 / ln(P/P0) )^(1/3)
 * Default t_mono = 0.354 nm (N2 hexagonal close-packed monolayer at 77.35 K).
 */
export function computeHalseyThicknessNm(
  relativePressure: number,
  monolayerThicknessNm = 0.354,
): number {
  if (!Number.isFinite(relativePressure) || relativePressure <= 0 || relativePressure >= 1) {
    throw new RangeError("Relative pressure P/P0 must satisfy 0 < P/P0 < 1.");
  }
  if (!Number.isFinite(monolayerThicknessNm) || monolayerThicknessNm <= 0) {
    throw new RangeError("Monolayer thickness must be strictly positive.");
  }
  return monolayerThicknessNm * Math.cbrt(-5.0 / Math.log(relativePressure));
}

/**
 * Cylindrical Kelvin capillary core radius r_K (nm):
 *   r_K = - (2 * gamma * V_L * cos(theta)) / (R * T * ln(P/P0))
 */
export function computeKelvinRadiusNm(
  relativePressure: number,
  adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>,
): number {
  if (!Number.isFinite(relativePressure) || relativePressure <= 0 || relativePressure >= 1) {
    throw new RangeError("Relative pressure P/P0 must satisfy 0 < P/P0 < 1.");
  }
  const props = resolveAdsorbateProperties(adsorbate);
  const gammaNPerM = props.surfaceTensionMnPerM * 1e-3;
  const vLM3PerMol = props.molarLiquidVolumeCm3PerMol * 1e-6;
  const cosTheta = Math.cos((props.contactAngleDeg * Math.PI) / 180);
  const rMeters =
    (-2 * gammaNPerM * vLM3PerMol * cosTheta) /
    (MOLAR_GAS_CONSTANT * props.temperatureK * Math.log(relativePressure));
  return rMeters * 1e9;
}

function evaluateThicknessNm(
  relativePressure: number,
  model: ThicknessModel,
  adsorbate: AdsorbateProperties,
): number {
  if (model === "harkins-jura") {
    const hjN2 = computeHarkinsJuraThicknessNm(relativePressure);
    return hjN2 * (adsorbate.monolayerThicknessNm / 0.354);
  }
  return computeHalseyThicknessNm(relativePressure, adsorbate.monolayerThicknessNm);
}

/**
 * Validates, converts, deduplicates, and sorts raw isotherm points by ascending P/P0.
 * An exact (0, 0) origin anchor point, if included in instrument exports, is safely ignored.
 */
export function normalizeIsothermPoints(
  points: readonly IsothermPoint[],
  adsorbate?: PhysisorptionAdsorbateId | Partial<AdsorbateProperties>,
  uptakeUnit: UptakeUnit = "cm3_STP_g",
  requirePositiveUptake = true,
): NormalizedIsothermPoint[] {
  const props = resolveAdsorbateProperties(adsorbate);
  const filtered: { x: number; mmol: number }[] = [];

  for (const pt of points) {
    const x = pt.relativePressure;
    const rawUptake = pt.uptake;
    if (!Number.isFinite(x) || !Number.isFinite(rawUptake)) {
      throw new RangeError("Isotherm points must contain finite relativePressure and uptake.");
    }
    if (x === 0 && rawUptake === 0) {
      continue;
    }
    if (x <= 0 || x >= 1) {
      throw new RangeError(
        `Relative pressure P/P0 (${x}) must satisfy 0 < P/P0 < 1 (excluding exact origin (0, 0)).`,
      );
    }
    if (requirePositiveUptake ? rawUptake <= 0 : rawUptake < 0) {
      throw new RangeError(`Gas uptake (${rawUptake}) must be ${requirePositiveUptake ? "> 0" : ">= 0"}.`);
    }
    filtered.push({
      x,
      mmol: convertUptakeToMmolPerG(rawUptake, uptakeUnit),
    });
  }

  filtered.sort((a, b) => a.x - b.x);

  // Merge duplicate relative pressures within 1e-12 tolerance by averaging uptake
  const merged: { x: number; mmol: number; count: number }[] = [];
  for (const item of filtered) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(item.x - prev.x) <= 1e-12) {
      const totalCount = prev.count + 1;
      prev.x = (prev.x * prev.count + item.x) / totalCount;
      prev.mmol = (prev.mmol * prev.count + item.mmol) / totalCount;
      prev.count = totalCount;
    } else {
      merged.push({ x: item.x, mmol: item.mmol, count: 1 });
    }
  }

  return merged.map(({ x, mmol }) => {
    const rouquerolTransformMmolPerG = mmol * (1 - x);
    const betOrdinateGPerMmol = rouquerolTransformMmolPerG > 0 ? x / rouquerolTransformMmolPerG : Number.NaN;
    return {
      relativePressure: x,
      uptakeMmolPerG: mmol,
      uptakeCm3StpPerG: convertMmolPerGToCm3StpPerG(mmol),
      liquidVolumeCm3PerG: mmol * 1e-3 * props.molarLiquidVolumeCm3PerMol,
      rouquerolTransformMmolPerG,
      betOrdinateGPerMmol,
    };
  });
}

interface OlsFit {
  readonly slope: number;
  readonly intercept: number;
  readonly rSquared: number;
  readonly sse: number;
  readonly sxx: number;
  readonly meanX: number;
  readonly count: number;
}

function fitOrdinaryLeastSquares(xs: readonly number[], ys: readonly number[]): OlsFit {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new RangeError("At least 2 points are required for linear regression.");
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
    throw new RangeError("Linear regression requires at least two distinct x values.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let sse = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = ys[i]! - (intercept + slope * xs[i]!);
    sse += residual * residual;
  }

  const rSquared = syy > 0 ? Math.max(0, 1 - sse / syy) : 1;
  return { slope, intercept, rSquared, sse, sxx, meanX, count: n };
}

/**
 * Locates the primary Rouquerol turnover index where n * (1 - P/P0) reaches its initial maximum
 * before micropore saturation plateau / decline.
 */
function findPrimaryRouquerolMaxIndex(
  normalized: readonly NormalizedIsothermPoint[],
  maxSearchPressure: number,
  minPoints: number,
): number {
  let maxUptakeInSearch = 0;
  let lastInSearch = normalized.length - 1;
  for (let i = 0; i < normalized.length; i += 1) {
    const pt = normalized[i]!;
    if (pt.relativePressure <= Math.max(maxSearchPressure, 0.5)) {
      maxUptakeInSearch = Math.max(maxUptakeInSearch, pt.uptakeMmolPerG);
    }
    if (pt.relativePressure <= maxSearchPressure) {
      lastInSearch = i;
    }
  }

  let hasRisen = false;
  for (let i = 0; i < normalized.length - 1; i += 1) {
    const curr = normalized[i]!;
    const next = normalized[i + 1]!;
    if (next.rouquerolTransformMmolPerG > curr.rouquerolTransformMmolPerG) {
      hasRisen = true;
    } else if (hasRisen) {
      // Ignore an isolated ultra-low-loading jitter at the first 1-2 points (< 5% loading)
      const significantLoading = curr.uptakeMmolPerG >= 0.05 * maxUptakeInSearch;
      if (significantLoading || i + 1 >= minPoints) {
        return i;
      }
      hasRisen = false;
    }
  }

  return Math.max(lastInSearch, 0);
}

/**
 * Interpolates relative pressure P/P0 on the sorted adsorption isotherm where uptake equals targetMmolPerG.
 */
function interpolatePressureAtUptake(
  normalized: readonly NormalizedIsothermPoint[],
  targetMmolPerG: number,
): number {
  if (!Number.isFinite(targetMmolPerG) || targetMmolPerG <= 0 || normalized.length === 0) {
    return Number.NaN;
  }
  const first = normalized[0]!;
  if (targetMmolPerG < first.uptakeMmolPerG) {
    // Linear extrapolation from (0, 0) to first measured point if below lowest uptake
    if (first.uptakeMmolPerG > 0) {
      return (targetMmolPerG / first.uptakeMmolPerG) * first.relativePressure;
    }
    return Number.NaN;
  }

  for (let i = 0; i < normalized.length - 1; i += 1) {
    const a = normalized[i]!;
    const b = normalized[i + 1]!;
    if (
      (a.uptakeMmolPerG <= targetMmolPerG && targetMmolPerG <= b.uptakeMmolPerG) ||
      Math.abs(a.uptakeMmolPerG - targetMmolPerG) <= 1e-12
    ) {
      const span = b.uptakeMmolPerG - a.uptakeMmolPerG;
      if (Math.abs(span) <= 1e-15) {
        return a.relativePressure;
      }
      const frac = (targetMmolPerG - a.uptakeMmolPerG) / span;
      return a.relativePressure + frac * (b.relativePressure - a.relativePressure);
    }
  }

  return Number.NaN;
}

function buildBetResultForSlice(
  normalized: NormalizedIsothermPoint[],
  startIdx: number,
  endIdx: number,
  rouquerolMaxIdx: number,
  adsorbate: AdsorbateProperties,
  maxCriterion4RelativeError: number,
): BetSurfaceAreaResult {
  const slice = normalized.slice(startIdx, endIdx + 1);
  const xs = slice.map((p) => p.relativePressure);
  const ys = slice.map((p) => p.betOrdinateGPerMmol);
  const ols = fitOrdinaryLeastSquares(xs, ys);

  const sumSlopeIntercept = ols.slope + ols.intercept;
  const nmMmolPerG = sumSlopeIntercept !== 0 ? 1 / sumSlopeIntercept : Number.NaN;
  const betC = ols.intercept !== 0 ? 1 + ols.slope / ols.intercept : Number.NaN;

  // Specific surface area conversion factor per 1 mmol/g:
  // (10^-3 mol/g) * N_A * (sigma_m * 10^-18 m^2) = N_A * sigma_m * 10^-21 m^2 / mmol
  const areaPerMmol = AVOGADRO_CONSTANT * adsorbate.crossSectionNm2 * 1e-21;
  const sBetM2PerG = nmMmolPerG * areaPerMmol;

  // ISO 9277 analytical OLS standard error of 1/n_m = intercept + slope = meanY + (1 - meanX) * slope
  let sBetStdErrM2PerG = 0;
  if (ols.count > 2 && Number.isFinite(nmMmolPerG) && nmMmolPerG > 0) {
    const sigma2 = ols.sse / (ols.count - 2);
    const varInvNm = sigma2 * (1 / ols.count + Math.pow(1 - ols.meanX, 2) / ols.sxx);
    const stdErrNm = nmMmolPerG * nmMmolPerG * Math.sqrt(Math.max(0, varInvNm));
    sBetStdErrM2PerG = stdErrNm * areaPerMmol;
  }

  const topPoint = slice[slice.length - 1]!;
  const singlePointSBetM2PerG = topPoint.rouquerolTransformMmolPerG * areaPerMmol;

  // Audit Criterion 1: strictly increasing n(1 - P/P0) across the window AND not past primary turnover
  let strictlyIncreasing = endIdx <= rouquerolMaxIdx;
  for (let k = startIdx; k < endIdx; k += 1) {
    if (
      normalized[k + 1]!.rouquerolTransformMmolPerG <= normalized[k]!.rouquerolTransformMmolPerG
    ) {
      strictlyIncreasing = false;
      break;
    }
  }

  // Audit Criterion 2: C > 0 and n_m > 0 (requires intercept > 0 and slope + intercept > 0)
  const criterion2PositiveC =
    Number.isFinite(betC) &&
    betC > 0 &&
    ols.intercept > 0 &&
    Number.isFinite(nmMmolPerG) &&
    nmMmolPerG > 0;

  // Audit Criterion 3: n_m lies inside [n(startIdx), n(endIdx)]
  const minWindowUptake = Math.min(slice[0]!.uptakeMmolPerG, topPoint.uptakeMmolPerG);
  const maxWindowUptake = Math.max(slice[0]!.uptakeMmolPerG, topPoint.uptakeMmolPerG);
  const criterion3MonolayerInWindow =
    criterion2PositiveC &&
    nmMmolPerG >= minWindowUptake * (1 - 1e-9) &&
    nmMmolPerG <= maxWindowUptake * (1 + 1e-9);

  // Audit Criterion 4: |x(n_m) - 1/(sqrt(C) + 1)| / (1/(sqrt(C) + 1)) <= 0.20
  const theoreticalMonolayerPressure = criterion2PositiveC ? 1 / (Math.sqrt(betC) + 1) : Number.NaN;
  const interpolatedMonolayerPressure = criterion2PositiveC
    ? interpolatePressureAtUptake(normalized, nmMmolPerG)
    : Number.NaN;
  const pressureConsistencyRelativeError =
    Number.isFinite(theoreticalMonolayerPressure) &&
    theoreticalMonolayerPressure > 0 &&
    Number.isFinite(interpolatedMonolayerPressure)
      ? Math.abs(interpolatedMonolayerPressure - theoreticalMonolayerPressure) /
        theoreticalMonolayerPressure
      : Number.NaN;

  const criterion4PressureConsistency =
    criterion2PositiveC &&
    Number.isFinite(pressureConsistencyRelativeError) &&
    pressureConsistencyRelativeError <= maxCriterion4RelativeError;

  const criteriaAudit: RouquerolCriteriaAudit = {
    criterion1MonotonicRouquerol: strictlyIncreasing,
    criterion2PositiveC,
    criterion3MonolayerInWindow,
    criterion4PressureConsistency,
    allFourPassed:
      strictlyIncreasing &&
      criterion2PositiveC &&
      criterion3MonolayerInWindow &&
      criterion4PressureConsistency,
    theoreticalMonolayerPressure,
    interpolatedMonolayerPressure,
    pressureConsistencyRelativeError,
  };

  return {
    sBetM2PerG,
    sBetStdErrM2PerG,
    singlePointSBetM2PerG,
    betC,
    monolayerCapacityMmolPerG: nmMmolPerG,
    monolayerCapacityCm3StpPerG: convertMmolPerGToCm3StpPerG(nmMmolPerG),
    slopeGPerMmol: ols.slope,
    interceptGPerMmol: ols.intercept,
    rSquared: ols.rSquared,
    windowRelativePressure: [slice[0]!.relativePressure, topPoint.relativePressure],
    windowIndices: [startIdx, endIdx],
    pointCount: slice.length,
    rouquerolMaxRelativePressure: normalized[rouquerolMaxIdx]!.relativePressure,
    criteriaAudit,
    adsorbate,
    normalizedPoints: normalized,
    fittedPoints: slice,
  };
}

/**
 * Evaluates and audits a specific user-designated BET relative pressure window [minP_P0, maxP_P0]
 * (e.g., for auditing classical [0.05, 0.30] against the 4 IUPAC Rouquerol consistency criteria).
 */
export function evaluateBetWindow(
  points: readonly IsothermPoint[],
  minRelativePressure: number,
  maxRelativePressure: number,
  options: BetAnalysisOptions = {},
): BetSurfaceAreaResult {
  const adsorbate = resolveAdsorbateProperties(options.adsorbate);
  const normalized = normalizeIsothermPoints(points, adsorbate, options.uptakeUnit ?? "cm3_STP_g");
  if (normalized.length < 2) {
    throw new RangeError("At least 2 valid adsorption points in (0, 1) are required for BET analysis.");
  }

  let startIdx = -1;
  let endIdx = -1;
  for (let i = 0; i < normalized.length; i += 1) {
    const x = normalized[i]!.relativePressure;
    if (x >= minRelativePressure - 1e-12 && x <= maxRelativePressure + 1e-12) {
      if (startIdx === -1) {
        startIdx = i;
      }
      endIdx = i;
    }
  }

  if (startIdx === -1 || endIdx - startIdx + 1 < 2) {
    throw new RangeError(
      `Fewer than 2 isotherm points lie within requested BET window [${minRelativePressure}, ${maxRelativePressure}].`,
    );
  }

  const rouquerolMaxIdx = findPrimaryRouquerolMaxIndex(
    normalized,
    Math.max(maxRelativePressure, options.maxSearchPressure ?? 0.35),
    2,
  );

  return buildBetResultForSlice(
    normalized,
    startIdx,
    endIdx,
    rouquerolMaxIdx,
    adsorbate,
    options.maxCriterion4RelativeError ?? 0.2,
  );
}

function selectBestRouquerolWindow(
  normalized: NormalizedIsothermPoint[],
  adsorbate: AdsorbateProperties,
  minLen: number,
  minSearchP: number,
  maxSearchP: number,
  minRSquared: number,
  maxCrit4Err: number,
): BetSurfaceAreaResult | null {
  const rouquerolMaxIdx = findPrimaryRouquerolMaxIndex(normalized, maxSearchP, minLen);
  const upperIdxLimit = Math.min(normalized.length - 1, rouquerolMaxIdx);

  let bestResult: BetSurfaceAreaResult | null = null;
  let bestTier = -1;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let i = 0; i <= upperIdxLimit - minLen + 1; i += 1) {
    if (normalized[i]!.relativePressure < minSearchP - 1e-12) {
      continue;
    }
    for (let j = i + minLen - 1; j <= upperIdxLimit; j += 1) {
      if (normalized[j]!.relativePressure > maxSearchP + 1e-12) {
        break;
      }
      // Fast check for strict monotonicity of n * (1 - P/P0)
      if (
        normalized[j]!.rouquerolTransformMmolPerG <=
        normalized[j - 1]!.rouquerolTransformMmolPerG
      ) {
        break;
      }

      const candidate = buildBetResultForSlice(
        normalized,
        i,
        j,
        rouquerolMaxIdx,
        adsorbate,
        maxCrit4Err,
      );
      const audit = candidate.criteriaAudit;
      if (!audit.criterion1MonotonicRouquerol || !audit.criterion2PositiveC) {
        continue;
      }

      let tier = 0;
      if (audit.allFourPassed && candidate.rSquared >= minRSquared) {
        tier = 4;
      } else if (audit.allFourPassed && candidate.rSquared >= 0.98) {
        tier = 3;
      } else if (audit.criterion3MonolayerInWindow && candidate.rSquared >= minRSquared) {
        tier = 2;
      } else if (candidate.rSquared >= minRSquared) {
        tier = 1;
      }

      const crit4Penalty = Number.isFinite(audit.pressureConsistencyRelativeError)
        ? 0.0002 * Math.min(audit.pressureConsistencyRelativeError, 2)
        : 0.0005;
      const pointBonus = 0.000005 * Math.min(candidate.pointCount, 12);
      const spanBonus =
        0.00002 *
        (candidate.windowRelativePressure[1] - candidate.windowRelativePressure[0]);
      const score = candidate.rSquared - crit4Penalty + pointBonus + spanBonus;

      if (tier > bestTier || (tier === bestTier && score > bestScore)) {
        bestTier = tier;
        bestScore = score;
        bestResult = candidate;
      }
    }
  }

  return bestResult;
}

/**
 * Automated IUPAC / ISO 9277:2022 Rouquerol-compliant BET specific surface area engine.
 *
 * Searches contiguous relative-pressure windows, enforcing:
 *   1. Hard Criterion 1: n * (1 - P/P0) strictly increasing across the entire window (and <= primary Rouquerol peak).
 *   2. Hard Criterion 2: BET constant C > 0 (positive intercept) and monolayer capacity n_m > 0.
 *   3. Tiered optimization for Criterion 3 (n_m inside window), Criterion 4 (|x(n_m) - 1/(sqrt(C)+1)| <= 20%),
 *      linearity R^2, and well-conditioned pressure span.
 */
export function computeRouquerolBetSurfaceArea(
  points: readonly IsothermPoint[],
  options: BetAnalysisOptions = {},
): BetSurfaceAreaResult {
  if (options.fixedWindow) {
    return evaluateBetWindow(points, options.fixedWindow[0], options.fixedWindow[1], options);
  }

  const adsorbate = resolveAdsorbateProperties(options.adsorbate);
  const normalized = normalizeIsothermPoints(points, adsorbate, options.uptakeUnit ?? "cm3_STP_g");
  if (normalized.length < 3) {
    throw new RangeError(
      "At least 3 valid adsorption points with 0 < P/P0 < 1 are required for Rouquerol BET selection.",
    );
  }

  const effectiveMinPoints = Math.max(
    3,
    Math.min(options.minPoints ?? 4, normalized.length),
  );
  const minSearchP = options.minSearchPressure ?? 1e-4;
  const explicitMaxSearchP = options.maxSearchPressure;
  const primaryMaxSearchP = explicitMaxSearchP ?? 0.3;
  const minRSquared = options.minRSquared ?? 0.995;
  const maxCrit4Err = options.maxCriterion4RelativeError ?? 0.2;

  let bestResult = selectBestRouquerolWindow(
    normalized,
    adsorbate,
    effectiveMinPoints,
    minSearchP,
    primaryMaxSearchP,
    minRSquared,
    maxCrit4Err,
  );
  if (!bestResult && effectiveMinPoints > 3) {
    bestResult = selectBestRouquerolWindow(
      normalized,
      adsorbate,
      3,
      minSearchP,
      primaryMaxSearchP,
      minRSquared,
      maxCrit4Err,
    );
  }
  if (!bestResult && explicitMaxSearchP === undefined) {
    bestResult = selectBestRouquerolWindow(
      normalized,
      adsorbate,
      3,
      minSearchP,
      0.35,
      minRSquared,
      maxCrit4Err,
    );
  }

  if (!bestResult) {
    throw new Error(
      "No Rouquerol-compliant BET pressure window found satisfying strictly increasing n(1 - P/P0) and C > 0.",
    );
  }

  return bestResult;
}

/**
 * Harkins-Jura (or Halsey) statistical thickness t-plot micropore volume (V_micro)
 * and external surface area (S_ext) engine.
 *
 * Physical balance after micropore filling:
 *   V_liq(t) [cm^3/g] = V_micro [cm^3/g] + 10^-3 * S_ext [m^2/g] * t [nm]
 */
export function computeHarkinsJuraTPlot(
  points: readonly IsothermPoint[],
  options: TPlotOptions = {},
): TPlotResult {
  const adsorbate = resolveAdsorbateProperties(options.adsorbate);
  const normalized = normalizeIsothermPoints(
    points,
    adsorbate,
    options.uptakeUnit ?? "cm3_STP_g",
    false,
  );
  if (normalized.length < 2) {
    throw new RangeError("At least 2 valid isotherm points in (0, 1) are required for t-plot analysis.");
  }

  const model: ThicknessModel = options.thicknessModel ?? "harkins-jura";
  const rawPoints = normalized.map((pt) => ({
    relativePressure: pt.relativePressure,
    thicknessNm: evaluateThicknessNm(pt.relativePressure, model, adsorbate),
    uptakeCm3StpPerG: pt.uptakeCm3StpPerG,
    liquidVolumeCm3PerG: pt.liquidVolumeCm3PerG,
  }));

  let selectedIndices: number[] = [];
  if (options.pressureRange) {
    const [minP, maxP] = options.pressureRange;
    for (let i = 0; i < rawPoints.length; i += 1) {
      const p = rawPoints[i]!.relativePressure;
      if (p >= minP - 1e-12 && p <= maxP + 1e-12) {
        selectedIndices.push(i);
      }
    }
  } else {
    const [minT, maxT] = options.thicknessRangeNm ?? [0.35, 0.6];
    for (let i = 0; i < rawPoints.length; i += 1) {
      const t = rawPoints[i]!.thicknessNm;
      if (t >= minT - 1e-12 && t <= maxT + 1e-12) {
        selectedIndices.push(i);
      }
    }

    // Fallback for sparse isotherms: select best linear >=3-point window within [0.30, 0.80] nm
    if (selectedIndices.length < 2) {
      const broadIndices: number[] = [];
      for (let i = 0; i < rawPoints.length; i += 1) {
        const t = rawPoints[i]!.thicknessNm;
        if (t >= 0.28 && t <= 0.85) {
          broadIndices.push(i);
        }
      }
      const pool = broadIndices.length >= 2 ? broadIndices : rawPoints.map((_, idx) => idx);
      const winLen = Math.min(4, pool.length);
      let bestR2 = Number.NEGATIVE_INFINITY;
      for (let start = 0; start <= pool.length - winLen; start += 1) {
        const sub = pool.slice(start, start + winLen);
        const ts = sub.map((idx) => rawPoints[idx]!.thicknessNm);
        const vs = sub.map((idx) => rawPoints[idx]!.liquidVolumeCm3PerG);
        const ols = fitOrdinaryLeastSquares(ts, vs);
        if (ols.slope >= 0 && ols.rSquared > bestR2) {
          bestR2 = ols.rSquared;
          selectedIndices = sub;
        }
      }
      if (selectedIndices.length < 2) {
        selectedIndices = pool.slice(0, Math.min(pool.length, 3));
      }
    }
  }

  if (selectedIndices.length < 2) {
    throw new RangeError("Fewer than 2 points fell inside the requested t-plot window.");
  }

  const ts = selectedIndices.map((idx) => rawPoints[idx]!.thicknessNm);
  const vs = selectedIndices.map((idx) => rawPoints[idx]!.liquidVolumeCm3PerG);
  const ols = fitOrdinaryLeastSquares(ts, vs);

  const rawInterceptCm3PerG = ols.intercept;
  const microporeVolumeCm3PerG = Math.max(0, rawInterceptCm3PerG);
  const slopeLiquidCm3PerGNm = ols.slope;
  const externalSurfaceAreaM2PerG = Math.max(0, 1000 * slopeLiquidCm3PerGNm);
  const microporeSurfaceAreaM2PerG =
    options.sBetM2PerG !== undefined
      ? Math.max(0, options.sBetM2PerG - externalSurfaceAreaM2PerG)
      : 0;

  const curvePoints: TPlotPoint[] = rawPoints.map((pt) => ({
    ...pt,
    fittedLiquidVolumeCm3PerG: rawInterceptCm3PerG + slopeLiquidCm3PerGNm * pt.thicknessNm,
  }));
  const fittedPoints = selectedIndices.map((idx) => curvePoints[idx]!);

  return {
    microporeVolumeCm3PerG,
    rawInterceptCm3PerG,
    externalSurfaceAreaM2PerG,
    microporeSurfaceAreaM2PerG,
    slopeLiquidCm3PerGNm,
    rSquared: ols.rSquared,
    thicknessModel: model,
    fittedThicknessRangeNm: [
      fittedPoints[0]!.thicknessNm,
      fittedPoints[fittedPoints.length - 1]!.thicknessNm,
    ],
    fittedPoints,
    curvePoints,
  };
}

/**
 * Barrett-Joyner-Halenda (BJH, 1951) Kelvin-Halsey cylindrical mesopore size distribution
 * engine with exact annular wall-film thinning subtraction.
 */
export function computeKelvinHalseyBjh(
  points: readonly IsothermPoint[],
  options: BjhOptions = {},
): BjhPoreDistributionResult {
  const adsorbate = resolveAdsorbateProperties(options.adsorbate);
  const normalizedAsc = normalizeIsothermPoints(
    points,
    adsorbate,
    options.uptakeUnit ?? "cm3_STP_g",
    false,
  );

  const minP = options.minRelativePressure ?? 0.35;
  const maxP = options.maxRelativePressure ?? 0.998;
  const thicknessModel: ThicknessModel = options.thicknessModel ?? "halsey";

  // Filter into BJH capillary-condensation pressure range and sort DESCENDING by P/P0
  const branchDesc = normalizedAsc
    .filter((pt) => pt.relativePressure >= minP - 1e-12 && pt.relativePressure <= maxP + 1e-12)
    .sort((a, b) => b.relativePressure - a.relativePressure);

  if (branchDesc.length < 2) {
    throw new RangeError(
      `At least 2 points within [${minP}, ${maxP}] are required for Kelvin-Halsey BJH analysis.`,
    );
  }

  const rKelvin = branchDesc.map((pt) => computeKelvinRadiusNm(pt.relativePressure, adsorbate));
  const tFilm = branchDesc.map((pt) =>
    evaluateThicknessNm(pt.relativePressure, thicknessModel, adsorbate),
  );
  const rPore = branchDesc.map((_, idx) => rKelvin[idx]! + tFilm[idx]!);

  const openedGroups: { meanRadiusNm: number; deltaVolumeCm3PerG: number }[] = [];
  const bins: BjhPoreBin[] = [];

  let cumulativeVolumeCm3PerG = 0;
  let cumulativeAreaM2PerG = 0;
  let mesoporeVolume2To50NmCm3PerG = 0;
  let weightedDiameterSum = 0;

  let maxDVdD = -1;
  let modalPoreDiameterNm = 0;
  let maxDVdLog10D = -1;
  let modalLogPoreDiameterNm = 0;

  for (let k = 1; k < branchDesc.length; k += 1) {
    const prevPt = branchDesc[k - 1]!;
    const currPt = branchDesc[k]!;

    const tPrev = tFilm[k - 1]!;
    const tCurr = tFilm[k]!;
    const rPrev = rPore[k - 1]!;
    const rCurr = rPore[k]!;

    const meanRadiusNm = 0.5 * (rPrev + rCurr);
    const poreDiameterNm = 2 * meanRadiusNm;
    const upperPoreDiameterNm = 2 * rPrev;
    const lowerPoreDiameterNm = 2 * rCurr;

    const rawDeltaLiquidVolumeCm3PerG = prevPt.liquidVolumeCm3PerG - currPt.liquidVolumeCm3PerG;

    // Exact cylindrical annular film-thinning desorption from all previously emptied pore groups j < k:
    // delta V_film,j->k = Delta V_p,j * [ (r_p,j - t_k)^2 - (r_p,j - t_{k-1})^2 ] / r_p,j^2
    // Algebraically identical to BJH Eq. (6): 10^-3 * Delta A_p,j * ((r_p,j - t_mean) / r_p,j) * Delta t_k
    let filmThinningVolumeCm3PerG = 0;
    for (const grp of openedGroups) {
      const rp = grp.meanRadiusNm;
      const innerCurr = Math.max(0, rp - tCurr);
      const innerPrev = Math.max(0, rp - tPrev);
      const annulusFraction = (innerCurr * innerCurr - innerPrev * innerPrev) / (rp * rp);
      if (annulusFraction > 0) {
        filmThinningVolumeCm3PerG += grp.deltaVolumeCm3PerG * annulusFraction;
      }
    }

    const netCoreVolumeCm3PerG = rawDeltaLiquidVolumeCm3PerG - filmThinningVolumeCm3PerG;
    let deltaPoreVolumeCm3PerG = 0;
    let deltaPoreAreaM2PerG = 0;

    if (rawDeltaLiquidVolumeCm3PerG > 0 && netCoreVolumeCm3PerG > 0) {
      const effectiveCoreRadiusNm = Math.max(1e-6, meanRadiusNm - tCurr);
      const bjhGeometricFactor = Math.pow(meanRadiusNm / effectiveCoreRadiusNm, 2);
      deltaPoreVolumeCm3PerG = netCoreVolumeCm3PerG * bjhGeometricFactor;
      deltaPoreAreaM2PerG = (2000 * deltaPoreVolumeCm3PerG) / meanRadiusNm;
      openedGroups.push({
        meanRadiusNm,
        deltaVolumeCm3PerG: deltaPoreVolumeCm3PerG,
      });
    }

    cumulativeVolumeCm3PerG += deltaPoreVolumeCm3PerG;
    cumulativeAreaM2PerG += deltaPoreAreaM2PerG;
    weightedDiameterSum += poreDiameterNm * deltaPoreVolumeCm3PerG;

    if (poreDiameterNm >= 2 && poreDiameterNm <= 50) {
      mesoporeVolume2To50NmCm3PerG += deltaPoreVolumeCm3PerG;
    }

    const deltaD = Math.max(1e-12, upperPoreDiameterNm - lowerPoreDiameterNm);
    const deltaLog10D = Math.max(
      1e-12,
      Math.log10(upperPoreDiameterNm / Math.max(1e-12, lowerPoreDiameterNm)),
    );
    const dVdD = deltaPoreVolumeCm3PerG / deltaD;
    const dVdLog10D = deltaPoreVolumeCm3PerG / deltaLog10D;

    if (deltaPoreVolumeCm3PerG > 0 && dVdD > maxDVdD) {
      maxDVdD = dVdD;
      modalPoreDiameterNm = poreDiameterNm;
    }
    if (deltaPoreVolumeCm3PerG > 0 && dVdLog10D > maxDVdLog10D) {
      maxDVdLog10D = dVdLog10D;
      modalLogPoreDiameterNm = poreDiameterNm;
    }

    bins.push({
      upperRelativePressure: prevPt.relativePressure,
      lowerRelativePressure: currPt.relativePressure,
      poreDiameterNm,
      poreRadiusNm: meanRadiusNm,
      upperPoreDiameterNm,
      lowerPoreDiameterNm,
      kelvinRadiusNm: rKelvin[k]!,
      filmThicknessNm: tCurr,
      rawDeltaLiquidVolumeCm3PerG,
      filmThinningVolumeCm3PerG,
      deltaPoreVolumeCm3PerG,
      deltaPoreAreaM2PerG,
      dVdD,
      dVdLog10D,
      cumulativeVolumeCm3PerG,
      cumulativeAreaM2PerG,
    });
  }

  const averagePoreDiameterNm =
    cumulativeAreaM2PerG > 0 ? (4000 * cumulativeVolumeCm3PerG) / cumulativeAreaM2PerG : 0;
  const volumeWeightedMeanDiameterNm =
    cumulativeVolumeCm3PerG > 0 ? weightedDiameterSum / cumulativeVolumeCm3PerG : 0;

  return {
    bins,
    cumulativePoreVolumeCm3PerG: cumulativeVolumeCm3PerG,
    mesoporeVolume2To50NmCm3PerG,
    cumulativePoreAreaM2PerG: cumulativeAreaM2PerG,
    averagePoreDiameterNm,
    volumeWeightedMeanDiameterNm,
    modalPoreDiameterNm,
    modalLogPoreDiameterNm,
  };
}

/**
 * Full N2 / Ar physisorption porosity characterization pipeline:
 *   1. Automated Rouquerol-compliant BET specific surface area S_BET (m^2/g)
 *   2. Harkins-Jura t-plot micropore volume V_micro (cm^3/g) & external surface area S_ext (m^2/g)
 *   3. Kelvin-Halsey BJH mesopore size distribution (desorption branch preferred when provided)
 *   4. Gurvich total pore volume & IUPAC micro/mesoporous regime classification
 */
export function analyzePhysisorptionPorosity(
  input: PhysisorptionPorosityInput,
): PhysisorptionPorosityResult {
  const adsorbate = resolveAdsorbateProperties(input.adsorbate);
  const uptakeUnit = input.uptakeUnit ?? "cm3_STP_g";

  const bet = computeRouquerolBetSurfaceArea(input.adsorptionPoints, {
    ...input.betOptions,
    adsorbate,
    uptakeUnit,
  });

  const tPlot = computeHarkinsJuraTPlot(input.adsorptionPoints, {
    ...input.tPlotOptions,
    adsorbate,
    uptakeUnit,
    sBetM2PerG: bet.sBetM2PerG,
  });

  const bjhSourcePoints =
    input.desorptionPoints && input.desorptionPoints.length >= 2
      ? input.desorptionPoints
      : input.adsorptionPoints;
  const bjhBranch: "desorption" | "adsorption" =
    input.desorptionPoints && input.desorptionPoints.length >= 2 ? "desorption" : "adsorption";

  const bjh = computeKelvinHalseyBjh(bjhSourcePoints, {
    ...input.bjhOptions,
    adsorbate,
    uptakeUnit,
  });

  const topAdsorptionPt = bet.normalizedPoints[bet.normalizedPoints.length - 1]!;
  const totalPoreVolumeCm3PerG = topAdsorptionPt.liquidVolumeCm3PerG;
  const gurvichRelativePressure = topAdsorptionPt.relativePressure;
  const microporeVolumeFraction =
    totalPoreVolumeCm3PerG > 0
      ? Math.min(1, tPlot.microporeVolumeCm3PerG / totalPoreVolumeCm3PerG)
      : 0;

  const hasSubstantialMicropores =
    tPlot.microporeVolumeCm3PerG >= 0.02 && microporeVolumeFraction >= 0.15;
  const hasSubstantialMesopores = bjh.mesoporeVolume2To50NmCm3PerG >= 0.05;

  let porosityRegime: PorosityRegimeClassification;
  if (hasSubstantialMicropores && hasSubstantialMesopores) {
    porosityRegime = "hierarchical-micro-mesoporous";
  } else if (hasSubstantialMicropores) {
    porosityRegime = "microporous";
  } else if (hasSubstantialMesopores) {
    porosityRegime = "mesoporous";
  } else {
    porosityRegime = "non-porous-or-macroporous";
  }

  const notes: string[] = [];
  if (bet.windowRelativePressure[1] < 0.15) {
    notes.push(
      `Low-pressure Rouquerol BET window [${bet.windowRelativePressure[0].toFixed(3)}, ${bet.windowRelativePressure[1].toFixed(3)}] selected due to early micropore filling.`,
    );
  }
  if (!bet.criteriaAudit.allFourPassed) {
    notes.push(
      "Selected BET window satisfies Rouquerol monotonicity and C > 0, but dataset resolution did not simultaneously satisfy Criteria 3 & 4.",
    );
  }
  if (gurvichRelativePressure < 0.9) {
    notes.push(
      `Maximum adsorption P/P0 (${gurvichRelativePressure.toFixed(3)}) is below 0.90; Gurvich total pore volume may underestimate large mesopores.`,
    );
  }

  return {
    adsorbate,
    bet,
    tPlot,
    bjh,
    bjhBranch,
    totalPoreVolumeCm3PerG,
    gurvichRelativePressure,
    microporeVolumeFraction,
    porosityRegime,
    notes,
  };
}
