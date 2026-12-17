/**
 * Cyclic Voltammetry (CV) Kinetic, Diffusive & Surface-Redox Analysis Engine
 *
 * Implements deterministic physical-electrochemistry algorithms for:
 * 1. Redox couple peak metrics (`E_1/2`, `DeltaE_p`, `|i_pa / i_pc|`, reversibility diagnostics)
 *    and raw cyclic voltammogram peak extraction with optional linear pre-peak baseline subtraction.
 * 2. Randles-Sevcik planar-diffusion peak current prediction and multi-scan-rate `|i_p|` vs `v^(1/2)`
 *    linear regression extracting bulk chemical diffusivity `D (cm^2/s)` for reversible and
 *    totally irreversible electron-transfer mechanisms at arbitrary temperature `T`.
 * 3. Dunn power-law `log10(|i|) = a + b log10(v)` (`b = 0.5` semi-infinite diffusion vs `b = 1.0`
 *    surface capacitive/pseudocapacitive control) and quantitative current separation
 *    `i(V) / v^(1/2) = k1 * v^(1/2) + k2` (both single-potential and potential-integrated CV profile).
 * 4. Laviron (J. Electroanal. Chem. 1979, 101, 19-28) surface-confined diffusionless redox kinetics:
 *    Trumpet-plot transfer coefficient `alpha`, apparent surface heterogeneous rate constant `k_s (s^-1)`
 *    via both Laviron Eq. 16 (`n * DeltaE_p > 200 mV`) and exact exponential-integrator master-ODE
 *    working-curve inversion across all `DeltaE_p > 0`, plus surface coverage `Gamma (mol/cm^2)`.
 */

export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;
export const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;
export const DEFAULT_TEMPERATURE_K = 298.15;

/**
 * Exact dimensionless Nicholson-Shain peak current function `sqrt(pi) * chi_max(sigma * t)`
 * for Nernstian reversible planar linear sweep voltammetry (Bard & Faulkner, Eq. 6.2.18).
 */
export const RANDLES_SEVCIK_REVERSIBLE_CHI = 0.4462913;

/**
 * Dimensionless Delahay / Nicholson-Shain peak current function `sqrt(pi) * chi_max(b * t)`
 * for totally irreversible planar linear sweep voltammetry (Bard & Faulkner, Eq. 6.5.13).
 */
export const RANDLES_SEVCIK_IRREVERSIBLE_CHI = 0.4958;

export type CvReversibilityRegime =
  | 'surface-reversible'
  | 'diffusion-reversible'
  | 'quasi-reversible'
  | 'irreversible';

export interface CvRedoxMetricsInput {
  /** Anodic (oxidation) peak potential E_pa in Volts. */
  epaV: number;
  /** Cathodic (reduction) peak potential E_pc in Volts. */
  epcV: number;
  /** Anodic baseline-corrected peak current i_pa in Amperes (optional). */
  ipaA?: number;
  /** Cathodic baseline-corrected peak current i_pc in Amperes (optional). */
  ipcA?: number;
  /** Stoichiometric electron transfer number n (default 1). */
  electrons?: number;
  /** Absolute temperature T in Kelvin (default 298.15 K). */
  temperatureK?: number;
}

export interface CvRedoxMetricsResult {
  /** Half-wave potential estimate E_1/2 = (E_pa + E_pc) / 2 in Volts. */
  eHalfV: number;
  /** Peak-to-peak potential separation DeltaE_p = E_pa - E_pc in Volts. */
  deltaEpV: number;
  /** Peak-to-peak potential separation DeltaE_p in millivolts. */
  deltaEpMv: number;
  /** Theoretical Nernstian planar-diffusion reversible limit 2.218 * R * T / (n * F) in Volts (~57.0/n mV at 298.15 K). */
  theoreticalReversibleDeltaEpV: number;
  /** Nernstian decade slope ln(10) * R * T / (n * F) in Volts (~59.16/n mV at 298.15 K). */
  nernstSlopeV: number;
  /** Ratio |i_pa| / |i_pc| when both anodic and cathodic peak currents are supplied. */
  peakCurrentRatio: number | null;
  /** Diagnostic kinetic/transport reversibility classification. */
  reversibilityRegime: CvReversibilityRegime;
}

export interface CvPotentialCurrentPoint {
  potentialV: number;
  currentA: number;
}

export interface CvCycleWaveformInput {
  /** Forward (anodic, increasing potential) sweep points. */
  anodicSweep: ReadonlyArray<CvPotentialCurrentPoint>;
  /** Reverse (cathodic, decreasing potential) sweep points. */
  cathodicSweep: ReadonlyArray<CvPotentialCurrentPoint>;
  /** Optional potential window [minV, maxV] on the anodic sweep to fit a linear pre-peak baseline. */
  anodicBaselineWindowV?: readonly [number, number];
  /** Optional potential window [minV, maxV] on the cathodic sweep to fit a linear pre-peak baseline. */
  cathodicBaselineWindowV?: readonly [number, number];
  /** Stoichiometric electron number n (default 1). */
  electrons?: number;
  /** Absolute temperature T in Kelvin (default 298.15 K). */
  temperatureK?: number;
}

export interface CvExtractedPeaksResult extends CvRedoxMetricsResult {
  epaV: number;
  epcV: number;
  /** Raw anodic peak current before baseline subtraction (A). */
  rawIpaA: number;
  /** Raw cathodic peak current before baseline subtraction (A). */
  rawIpcA: number;
  /** Baseline-corrected anodic peak current i_pa (A). */
  ipaA: number;
  /** Baseline-corrected cathodic peak current i_pc (A). */
  ipcA: number;
}

export type RandlesSevcikMechanism = 'reversible' | 'irreversible';

export interface RandlesSevcikForwardInput {
  /** Number of electrons transferred n. */
  electrons: number;
  /** Electroactive electrode area A in cm^2. */
  areaCm2: number;
  /** Bulk redox species concentration C* in mol/cm^3 (note: 1 M = 1e-3 mol/cm^3). */
  concentrationMolPerCm3?: number;
  /** Convenience alternative: bulk concentration in mol/L (M); converted internally via 1e-3 mol/cm^3 per M. */
  concentrationMolar?: number;
  /** Chemical diffusion coefficient D in cm^2/s. */
  diffusivityCm2PerS: number;
  /** Potential scan rate v in V/s. */
  scanRateVs: number;
  /** Absolute temperature T in Kelvin (default 298.15 K). */
  temperatureK?: number;
  /** Electron-transfer regime (default 'reversible'). */
  mechanism?: RandlesSevcikMechanism;
  /** Charge-transfer coefficient alpha in (0, 1) (required when mechanism === 'irreversible', default 0.5). */
  alpha?: number;
  /** Electrons transferred up to and including the rate-determining step n_alpha (default 1). */
  nAlpha?: number;
}

export interface RandlesSevcikScanPoint {
  /** Potential scan rate v in V/s. */
  scanRateVs: number;
  /** Baseline-corrected peak current i_p in Amperes (signed or magnitude; |i_p| is regressed). */
  peakCurrentA: number;
  /** Optional anodic peak potential E_pa (V) at this scan rate. */
  epaV?: number;
  /** Optional cathodic peak potential E_pc (V) at this scan rate. */
  epcV?: number;
}

export interface RandlesSevcikFitInput {
  /** Multi-scan-rate CV peak measurements (minimum 2 scan rates). */
  scans: ReadonlyArray<RandlesSevcikScanPoint>;
  /** Total stoichiometric electron number n. */
  electrons: number;
  /** Electroactive electrode area A in cm^2. */
  areaCm2: number;
  /** Bulk redox concentration C* in mol/cm^3 (1 M = 1e-3 mol/cm^3). */
  concentrationMolPerCm3?: number;
  /** Convenience alternative: bulk concentration in mol/L (M). */
  concentrationMolar?: number;
  /** Absolute temperature T in Kelvin (default 298.15 K). */
  temperatureK?: number;
  /** Electron-transfer mechanism (default 'reversible'). */
  mechanism?: RandlesSevcikMechanism;
  /** Transfer coefficient alpha in (0, 1) for totally irreversible fit (default 0.5). */
  alpha?: number;
  /** Rate-determining electron count n_alpha for totally irreversible fit (default 1). */
  nAlpha?: number;
  /** If true, constrains linear fit |i_p| = slope * v^(1/2) through the origin (default false). */
  forceThroughOrigin?: boolean;
}

export interface RandlesSevcikFitResult {
  /** Extracted diffusion coefficient D in cm^2/s. */
  diffusivityCm2PerS: number;
  /** Extracted diffusion coefficient D in SI m^2/s (1 cm^2/s = 1e-4 m^2/s). */
  diffusivityM2PerS: number;
  /** Regression slope d|i_p| / d(v^(1/2)) in A * s^(1/2) * V^(-1/2). */
  slopeAPerSqrtVs: number;
  /** Regression intercept in Amperes (0 when forceThroughOrigin is true). */
  interceptA: number;
  /** Coefficient of determination R^2 of |i_p| vs v^(1/2). */
  rSquared: number;
  /** Root-mean-square error of fitted peak currents in Amperes. */
  rmseA: number;
  /** Temperature-dependent Randles-Sevcik constant chi * F^(3/2) / (R * T)^(1/2) (~2.6864e5 at 298.15 K reversible). */
  randlesSevcikConstant: number;
  /** Bulk concentration resolved in mol/cm^3. */
  concentrationMolPerCm3: number;
  /** Mean E_1/2 (V) across scans that provided both epaV and epcV, or null. */
  meanEHalfV: number | null;
  /** Mean DeltaE_p (V) across scans that provided both epaV and epcV, or null. */
  meanDeltaEpV: number | null;
  /** Change in DeltaE_p from lowest to highest scan rate (V), or null. */
  deltaEpDriftV: number | null;
}

export type DunnStorageRegime =
  | 'diffusion-controlled'
  | 'mixed-control'
  | 'capacitive-controlled';

export interface DunnScanRateCurrentPoint {
  /** Potential scan rate v in V/s. */
  scanRateVs: number;
  /** Measured current i in Amperes (non-zero; |i| is used in log-log regression). */
  currentA: number;
}

export interface DunnBValueResult {
  /** Power-law exponent b in log10(|i|) = a + b * log10(v). */
  bValue: number;
  /** Base-10 logarithmic intercept a = log10(prefactor). */
  interceptLog10: number;
  /** Power-law prefactor 10^a such that |i| = prefactor * v^b. */
  prefactor: number;
  /** Coefficient of determination R^2 in log10-log10 space. */
  rSquared: number;
  /** Root-mean-square residual in log10(|i|). */
  rmseLog10: number;
  /** Kinetic charge-storage classification based on b-value. */
  storageRegime: DunnStorageRegime;
}

export interface DunnSinglePotentialInput {
  /** Currents measured at the same fixed potential V (and same sweep direction) across >= 2 scan rates. */
  points: ReadonlyArray<DunnScanRateCurrentPoint>;
  /** Optional potential V (Volts) label for reporting. */
  potentialV?: number;
  /** Optional arbitrary scan rate v (V/s) at which to evaluate predicted capacitive/diffusive fractions. */
  evaluateAtScanRateVs?: number;
  /**
   * If true, clamps minor negative k1 or k2 regression overshoots to 0 when computing [0, 1] fractions
   * (default false preserves exact unconstrained linear-algebra fractions).
   */
  clampFractionsToUnitInterval?: boolean;
}

export interface DunnScanRateBreakdown {
  scanRateVs: number;
  measuredCurrentA: number;
  fittedCurrentA: number;
  /** Surface capacitive contribution k1 * v in Amperes. */
  capacitiveCurrentA: number;
  /** Semi-infinite diffusion-controlled contribution k2 * v^(1/2) in Amperes. */
  diffusiveCurrentA: number;
  /** Capacitive fraction (k1 * v) / (k1 * v + k2 * v^(1/2)). */
  capacitiveFraction: number;
  /** Diffusive fraction (k2 * v^(1/2)) / (k1 * v + k2 * v^(1/2)). */
  diffusiveFraction: number;
}

export interface DunnSinglePotentialResult {
  potentialV: number | null;
  /** Capacitive coefficient k1 in A / (V/s) from i(V) / v^(1/2) = k1 * v^(1/2) + k2. */
  k1Capacitive: number;
  /** Diffusion-controlled coefficient k2 in A / (V/s)^(1/2) from i(V) / v^(1/2) = k1 * v^(1/2) + k2. */
  k2Diffusive: number;
  /** Coefficient of determination R^2 of i / v^(1/2) vs v^(1/2). */
  rSquared: number;
  /** Power-law exponent b from log10(|i|) vs log10(v) on the same dataset. */
  bValue: number;
  /** Storage regime inferred from bValue. */
  storageRegime: DunnStorageRegime;
  /** Per-scan-rate capacitive vs diffusive decomposition. */
  breakdownByScanRate: DunnScanRateBreakdown[];
  /** Optional decomposition evaluated at `evaluateAtScanRateVs`. */
  evaluatedPoint: Omit<DunnScanRateBreakdown, 'measuredCurrentA'> | null;
}

export interface DunnVoltammogramScanSeries {
  /** Scan rate v in V/s. */
  scanRateVs: number;
  /** Current array i(V) in Amperes aligned 1-to-1 with `potentialsV`. */
  currentsA: ReadonlyArray<number>;
}

export interface DunnVoltammogramProfileInput {
  /** Monotonic potential grid V_0, V_1, ..., V_{M-1} in Volts (minimum 2 potentials). */
  potentialsV: ReadonlyArray<number>;
  /** Multi-scan-rate current profiles sampled at `potentialsV` (minimum 2 scan rates). */
  series: ReadonlyArray<DunnVoltammogramScanSeries>;
}

export interface DunnIntegratedScanSummary {
  scanRateVs: number;
  /** Trapezoidal integral of |i_cap(V, v)| dV (A * V = Watts). */
  integratedCapacitiveAreaAV: number;
  /** Trapezoidal integral of |i_diff(V, v)| dV (A * V). */
  integratedDiffusiveAreaAV: number;
  /** Trapezoidal integral of |i_cap(V, v)| + |i_diff(V, v)| dV (A * V). */
  integratedTotalFittedAreaAV: number;
  /** Integrated whole-sweep capacitive contribution fraction in [0, 1]. */
  integratedCapacitiveFraction: number;
  /** Integrated whole-sweep diffusive contribution fraction in [0, 1]. */
  integratedDiffusiveFraction: number;
}

export interface DunnVoltammogramProfileResult {
  /** Potential-resolved k1(V), k2(V), and b(V) fits across `potentialsV`. */
  perPotential: DunnSinglePotentialResult[];
  /** Potential-integrated capacitive vs diffusive charge/area fractions at each scan rate. */
  integratedByScanRate: DunnIntegratedScanSummary[];
}

export interface LavironOdeSimulationResult {
  /** Dimensionless Laviron kinetic parameter m = (R * T * k_s) / (n * F * v). */
  m: number;
  /** Cathodic transfer coefficient alpha in (0, 1). */
  alpha: number;
  /** Dimensionless anodic peak overpotential eta_pa = (n * F / (R * T)) * (E_pa - E^0'). */
  etaPa: number;
  /** Dimensionless cathodic peak overpotential eta_pc = (n * F / (R * T)) * (E_pc - E^0'). */
  etaPc: number;
  /** Dimensionless peak-to-peak separation Delta_eta_p = eta_pa - eta_pc. */
  deltaEtaP: number;
  /** Dimensionless anodic peak current psi_pa = max(d_theta / d_eta). */
  psiPa: number;
  /** Dimensionless cathodic peak current psi_pc = max(-d_theta / d_eta). */
  psiPc: number;
}

export type LavironSolverMethod = 'auto' | 'asymptotic' | 'general-ode';

export interface LavironSingleScanInput {
  /** Peak-to-peak separation DeltaE_p = E_pa - E_pc in Volts (must be > 0). */
  deltaEpV: number;
  /** Potential scan rate v in V/s. */
  scanRateVs: number;
  /** Stoichiometric electron transfer number n (default 1). */
  electrons?: number;
  /** Cathodic transfer coefficient alpha in (0, 1) (default 0.5). */
  alpha?: number;
  /** Absolute temperature T in Kelvin (default 298.15 K). */
  temperatureK?: number;
  /**
   * Solver mode:
   * - 'asymptotic': closed-form Laviron (1979) Eq. 16 (accurate for n * DeltaE_p > 0.200 V)
   * - 'general-ode': exact Laviron master-ODE working-curve inversion across all DeltaE_p > 0
   * - 'auto' (default): uses exact master-ODE for n * DeltaE_p < 0.360 V and seamless Eq. 16 above
   */
  method?: LavironSolverMethod;
}

export interface LavironSingleScanResult {
  /** Apparent surface heterogeneous electron-transfer rate constant k_s in s^-1. */
  ksPerS: number;
  /** Dimensionless Laviron parameter m = (R * T / F) * k_s / (n * v). */
  lavironParameterM: number;
  /** Reciprocal parameter 1 / m = (n * F * v) / (R * T * k_s). */
  inverseM: number;
  /** Closed-form Laviron Eq. 16 estimate (null when Eq. 16 would extrapolate outside irreversible domain unless requested). */
  asymptoticEq16KsPerS: number | null;
  /** Whether closed-form asymptotic Eq. 16 was used as the primary solver. */
  usedAsymptoticFormula: boolean;
}

export interface LavironScanPoint {
  /** Potential scan rate v in V/s. */
  scanRateVs: number;
  /** Anodic peak potential E_pa in Volts. */
  epaV: number;
  /** Cathodic peak potential E_pc in Volts. */
  epcV: number;
  /** Optional baseline-corrected peak current |i_p| in Amperes (for surface coverage Gamma fit). */
  peakCurrentA?: number;
}

export interface LavironTrumpetFitInput {
  /** Multi-scan-rate surface-confined CV peak data (minimum 2 scan rates). */
  scans: ReadonlyArray<LavironScanPoint>;
  /** Stoichiometric electron transfer number n (default 1). */
  electrons?: number;
  /** Absolute temperature T in Kelvin (default 298.15 K). */
  temperatureK?: number;
  /** Optional known formal potential E^0' (V); if omitted, estimated from low-scan-rate E_1/2. */
  formalPotentialV?: number;
  /**
   * Optional fixed transfer coefficient alpha in (0, 1). If omitted, alpha is regressed from the
   * high-overpotential Trumpet-plot slopes dE_pa/d(ln v) and dE_pc/d(ln v) (or defaults to 0.5 when
   * fewer than 2 scans reach the irreversible branch).
   */
  fixedAlpha?: number;
  /**
   * Minimum n * DeltaE_p threshold in Volts to include a scan in the linear irreversible
   * Trumpet-plot slope regression (default 0.200 V per Laviron 1979).
   */
  irreversibleThresholdNV?: number;
  /** Optional electrode area A in cm^2 to compute surface coverage Gamma (mol/cm^2) from i_p vs v. */
  areaCm2?: number;
}

export interface LavironPerScanFit {
  scanRateVs: number;
  epaV: number;
  epcV: number;
  eHalfV: number;
  deltaEpV: number;
  ksGeneralPerS: number;
  ksAsymptoticEq16PerS: number | null;
  lavironParameterM: number;
  inIrreversibleTrumpetRegime: boolean;
}

export interface LavironTrumpetFitResult {
  /** Estimated or user-supplied formal potential E^0' in Volts. */
  formalPotentialV: number;
  /** Cathodic transfer coefficient alpha resolved from Trumpet slopes (or fixedAlpha / 0.5 fallback). */
  alpha: number;
  /** Cathodic transfer coefficient alpha_c = -R*T / (n * F * S_c) from cathodic Trumpet branch, or null. */
  alphaCathodicFromSlope: number | null;
  /** Anodic transfer coefficient 1 - alpha = R*T / (n * F * S_a) from anodic Trumpet branch, or null. */
  alphaAnodicFromSlope: number | null;
  /** Self-consistency apparent electron count (R*T/F) * (1/|S_c| + 1/S_a) from Trumpet slopes, or null. */
  apparentElectronsFromSlopes: number | null;
  /** Anodic high-scan-rate slope dE_pa / d(ln v) in V, or null. */
  anodicSlopeVPerLnV: number | null;
  /** Cathodic high-scan-rate slope dE_pc / d(ln v) in V, or null. */
  cathodicSlopeVPerLnV: number | null;
  /** Anodic high-scan-rate Tafel-like slope dE_pa / d(log10 v) in V/decade, or null. */
  anodicSlopeVPerDecade: number | null;
  /** Cathodic high-scan-rate Tafel-like slope dE_pc / d(log10 v) in V/decade, or null. */
  cathodicSlopeVPerDecade: number | null;
  /** R^2 of anodic high-scan-rate linear Trumpet branch, or null. */
  anodicRSquared: number | null;
  /** R^2 of cathodic high-scan-rate linear Trumpet branch, or null. */
  cathodicRSquared: number | null;
  /** Mean apparent surface rate constant k_s (s^-1) from exact general Laviron working curve across valid scans. */
  ksPerS: number;
  /** Sample standard deviation of k_s (s^-1) across scans. */
  ksStdPerS: number;
  /** Mean k_s (s^-1) computed strictly via closed-form Laviron Eq. 16 on irreversible-regime scans, or null. */
  ksAsymptoticMeanPerS: number | null;
  /** Surface-adsorbed electroactive coverage Gamma (mol/cm^2) from i_p = (n^2 F^2 A Gamma / (4 R T)) * v, or null. */
  surfaceCoverageMolPerCm2: number | null;
  /** Per-scan kinetic analysis details. */
  perScanResults: LavironPerScanFit[];
}

interface LinearRegressionStats {
  slope: number;
  intercept: number;
  rSquared: number;
  rmse: number;
}

function assertFinitePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a finite positive number (received ${String(value)}).`);
  }
}

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function resolveConcentrationMolPerCm3(
  concentrationMolPerCm3?: number,
  concentrationMolar?: number,
): number {
  if (concentrationMolPerCm3 !== undefined && concentrationMolar !== undefined) {
    const converted = concentrationMolar * 1e-3;
    if (Math.abs(concentrationMolPerCm3 - converted) > 1e-12 * Math.max(1e-18, converted)) {
      throw new Error(
        'Provide either concentrationMolPerCm3 or concentrationMolar, not conflicting values for both.',
      );
    }
    assertFinitePositive(concentrationMolPerCm3, 'concentrationMolPerCm3');
    return concentrationMolPerCm3;
  }
  if (concentrationMolPerCm3 !== undefined) {
    assertFinitePositive(concentrationMolPerCm3, 'concentrationMolPerCm3');
    return concentrationMolPerCm3;
  }
  if (concentrationMolar !== undefined) {
    assertFinitePositive(concentrationMolar, 'concentrationMolar');
    return concentrationMolar * 1e-3;
  }
  throw new Error('Either concentrationMolPerCm3 or concentrationMolar must be provided.');
}

function ordinaryLeastSquares(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
  forceThroughOrigin = false,
): LinearRegressionStats {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new Error('Linear regression requires at least 2 paired (x, y) observations.');
  }

  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanY += ys[i]!;
  }
  meanY /= n;

  let slope = 0;
  let intercept = 0;

  if (forceThroughOrigin) {
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < n; i++) {
      const x = xs[i]!;
      const y = ys[i]!;
      sxy += x * y;
      sxx += x * x;
    }
    if (sxx <= 0) {
      throw new Error('Independent variable x lacks non-zero variance for regression.');
    }
    slope = sxy / sxx;
    intercept = 0;
  } else {
    let meanX = 0;
    for (let i = 0; i < n; i++) {
      meanX += xs[i]!;
    }
    meanX /= n;

    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i]! - meanX;
      const dy = ys[i]! - meanY;
      sxx += dx * dx;
      sxy += dx * dy;
    }
    if (sxx <= 1e-30) {
      throw new Error('Independent variable x values must not all be identical.');
    }
    slope = sxy / sxx;
    intercept = meanY - slope * meanX;
  }

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const yHat = slope * xs[i]! + intercept;
    const err = ys[i]! - yHat;
    const dy = ys[i]! - meanY;
    ssRes += err * err;
    ssTot += dy * dy;
  }

  const rmse = Math.sqrt(ssRes / n);
  const rSquared = ssTot <= 1e-30 ? (ssRes <= 1e-30 ? 1 : 0) : Math.max(0, 1 - ssRes / ssTot);

  return { slope, intercept, rSquared, rmse };
}

/**
 * Computes half-wave potential `E_1/2`, peak separation `DeltaE_p`, `|i_pa / i_pc|`,
 * theoretical Nernstian planar-diffusion peak separation, and kinetic reversibility regime.
 */
export function computeCvRedoxMetrics(input: CvRedoxMetricsInput): CvRedoxMetricsResult {
  assertFiniteNumber(input.epaV, 'epaV');
  assertFiniteNumber(input.epcV, 'epcV');
  const electrons = input.electrons ?? 1;
  const temperatureK = input.temperatureK ?? DEFAULT_TEMPERATURE_K;
  assertFinitePositive(electrons, 'electrons');
  assertFinitePositive(temperatureK, 'temperatureK');

  const eHalfV = 0.5 * (input.epaV + input.epcV);
  const deltaEpV = input.epaV - input.epcV;
  const deltaEpMv = deltaEpV * 1000;

  const rtOverNf = (GAS_CONSTANT_J_PER_MOL_K * temperatureK) / (electrons * FARADAY_CONSTANT_C_PER_MOL);
  const theoreticalReversibleDeltaEpV = 2.218 * rtOverNf;
  const nernstSlopeV = Math.LN10 * rtOverNf;

  let peakCurrentRatio: number | null = null;
  if (input.ipaA !== undefined && input.ipcA !== undefined) {
    assertFiniteNumber(input.ipaA, 'ipaA');
    assertFiniteNumber(input.ipcA, 'ipcA');
    if (Math.abs(input.ipcA) > 0) {
      peakCurrentRatio = Math.abs(input.ipaA) / Math.abs(input.ipcA);
    }
  }

  const absDeltaEpV = Math.abs(deltaEpV);
  let reversibilityRegime: CvReversibilityRegime;
  if (absDeltaEpV < 0.5 * theoreticalReversibleDeltaEpV) {
    reversibilityRegime = 'surface-reversible';
  } else if (
    absDeltaEpV <= 1.2 * nernstSlopeV &&
    (peakCurrentRatio === null || (peakCurrentRatio >= 0.85 && peakCurrentRatio <= 1.15))
  ) {
    reversibilityRegime = 'diffusion-reversible';
  } else if (absDeltaEpV <= 0.2 / electrons) {
    reversibilityRegime = 'quasi-reversible';
  } else {
    reversibilityRegime = 'irreversible';
  }

  return {
    eHalfV,
    deltaEpV,
    deltaEpMv,
    theoreticalReversibleDeltaEpV,
    nernstSlopeV,
    peakCurrentRatio,
    reversibilityRegime,
  };
}

function fitBaselineInWindow(
  sweep: ReadonlyArray<CvPotentialCurrentPoint>,
  windowV?: readonly [number, number],
): { slope: number; intercept: number } {
  if (!windowV) {
    return { slope: 0, intercept: 0 };
  }
  const low = Math.min(windowV[0], windowV[1]);
  const high = Math.max(windowV[0], windowV[1]);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const pt of sweep) {
    if (pt.potentialV >= low && pt.potentialV <= high) {
      xs.push(pt.potentialV);
      ys.push(pt.currentA);
    }
  }
  if (xs.length < 2) {
    throw new Error(
      `Baseline window [${String(low)}, ${String(high)}] V matched fewer than 2 sweep points.`,
    );
  }
  const fit = ordinaryLeastSquares(xs, ys, false);
  return { slope: fit.slope, intercept: fit.intercept };
}

/**
 * Extracts anodic (`E_pa`, `i_pa`) and cathodic (`E_pc`, `i_pc`) redox peaks from raw CV sweep
 * arrays with optional linear pre-peak baseline extrapolation.
 */
export function extractCvPeaksFromCycle(input: CvCycleWaveformInput): CvExtractedPeaksResult {
  if (input.anodicSweep.length < 2 || input.cathodicSweep.length < 2) {
    throw new Error('Both anodicSweep and cathodicSweep must contain at least 2 points.');
  }

  const anodicBase = fitBaselineInWindow(input.anodicSweep, input.anodicBaselineWindowV);
  const cathodicBase = fitBaselineInWindow(input.cathodicSweep, input.cathodicBaselineWindowV);

  let bestAnodicIdx = 0;
  let bestAnodicCorr = -Infinity;
  for (let i = 0; i < input.anodicSweep.length; i++) {
    const pt = input.anodicSweep[i]!;
    assertFiniteNumber(pt.potentialV, 'anodicSweep.potentialV');
    assertFiniteNumber(pt.currentA, 'anodicSweep.currentA');
    const corr = pt.currentA - (anodicBase.slope * pt.potentialV + anodicBase.intercept);
    if (corr > bestAnodicCorr) {
      bestAnodicCorr = corr;
      bestAnodicIdx = i;
    }
  }

  let bestCathodicIdx = 0;
  let bestCathodicCorr = Infinity;
  for (let i = 0; i < input.cathodicSweep.length; i++) {
    const pt = input.cathodicSweep[i]!;
    assertFiniteNumber(pt.potentialV, 'cathodicSweep.potentialV');
    assertFiniteNumber(pt.currentA, 'cathodicSweep.currentA');
    const corr = pt.currentA - (cathodicBase.slope * pt.potentialV + cathodicBase.intercept);
    if (corr < bestCathodicCorr) {
      bestCathodicCorr = corr;
      bestCathodicIdx = i;
    }
  }

  const anodicPeak = input.anodicSweep[bestAnodicIdx]!;
  const cathodicPeak = input.cathodicSweep[bestCathodicIdx]!;

  const metrics = computeCvRedoxMetrics({
    epaV: anodicPeak.potentialV,
    epcV: cathodicPeak.potentialV,
    ipaA: bestAnodicCorr,
    ipcA: bestCathodicCorr,
    electrons: input.electrons,
    temperatureK: input.temperatureK,
  });

  return {
    ...metrics,
    epaV: anodicPeak.potentialV,
    epcV: cathodicPeak.potentialV,
    rawIpaA: anodicPeak.currentA,
    rawIpcA: cathodicPeak.currentA,
    ipaA: bestAnodicCorr,
    ipcA: bestCathodicCorr,
  };
}

/**
 * Predicts planar-diffusion CV peak current `i_p` (Amperes) via the general-temperature
 * Randles-Sevcik equation (reversible) or Delahay-Nicholson-Shain equation (totally irreversible).
 */
export function predictRandlesSevcikPeakCurrent(input: RandlesSevcikForwardInput): number {
  assertFinitePositive(input.electrons, 'electrons');
  assertFinitePositive(input.areaCm2, 'areaCm2');
  assertFinitePositive(input.diffusivityCm2PerS, 'diffusivityCm2PerS');
  assertFinitePositive(input.scanRateVs, 'scanRateVs');
  const temperatureK = input.temperatureK ?? DEFAULT_TEMPERATURE_K;
  assertFinitePositive(temperatureK, 'temperatureK');

  const cMolPerCm3 = resolveConcentrationMolPerCm3(
    input.concentrationMolPerCm3,
    input.concentrationMolar,
  );
  const mechanism = input.mechanism ?? 'reversible';
  const f32OverRt12 =
    Math.pow(FARADAY_CONSTANT_C_PER_MOL, 1.5) / Math.sqrt(GAS_CONSTANT_J_PER_MOL_K * temperatureK);

  if (mechanism === 'reversible') {
    return (
      RANDLES_SEVCIK_REVERSIBLE_CHI *
      f32OverRt12 *
      Math.pow(input.electrons, 1.5) *
      input.areaCm2 *
      cMolPerCm3 *
      Math.sqrt(input.diffusivityCm2PerS * input.scanRateVs)
    );
  }

  const alpha = input.alpha ?? 0.5;
  const nAlpha = input.nAlpha ?? 1;
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`alpha must lie strictly in (0, 1) (received ${String(alpha)}).`);
  }
  assertFinitePositive(nAlpha, 'nAlpha');

  return (
    RANDLES_SEVCIK_IRREVERSIBLE_CHI *
    f32OverRt12 *
    input.electrons *
    Math.sqrt(alpha * nAlpha) *
    input.areaCm2 *
    cMolPerCm3 *
    Math.sqrt(input.diffusivityCm2PerS * input.scanRateVs)
  );
}

/**
 * Regresses multi-scan-rate `|i_p|` vs `v^(1/2)` to determine chemical diffusion coefficient
 * `D (cm^2/s)` via the Randles-Sevcik equation, along with `E_1/2` and `DeltaE_p` diagnostics.
 */
export function fitRandlesSevcikDiffusivity(input: RandlesSevcikFitInput): RandlesSevcikFitResult {
  if (input.scans.length < 2) {
    throw new Error('Randles-Sevcik regression requires at least 2 scan-rate points.');
  }
  assertFinitePositive(input.electrons, 'electrons');
  assertFinitePositive(input.areaCm2, 'areaCm2');
  const temperatureK = input.temperatureK ?? DEFAULT_TEMPERATURE_K;
  assertFinitePositive(temperatureK, 'temperatureK');

  const concentrationMolPerCm3 = resolveConcentrationMolPerCm3(
    input.concentrationMolPerCm3,
    input.concentrationMolar,
  );
  const mechanism = input.mechanism ?? 'reversible';

  const sqrtVs: number[] = [];
  const absIpA: number[] = [];
  const pairedPotentials: Array<{ scanRateVs: number; eHalfV: number; deltaEpV: number }> = [];

  for (const scan of input.scans) {
    assertFinitePositive(scan.scanRateVs, 'scan.scanRateVs');
    assertFiniteNumber(scan.peakCurrentA, 'scan.peakCurrentA');
    if (Math.abs(scan.peakCurrentA) <= 0) {
      throw new Error('scan.peakCurrentA must be non-zero.');
    }
    sqrtVs.push(Math.sqrt(scan.scanRateVs));
    absIpA.push(Math.abs(scan.peakCurrentA));

    if (scan.epaV !== undefined && scan.epcV !== undefined) {
      assertFiniteNumber(scan.epaV, 'scan.epaV');
      assertFiniteNumber(scan.epcV, 'scan.epcV');
      pairedPotentials.push({
        scanRateVs: scan.scanRateVs,
        eHalfV: 0.5 * (scan.epaV + scan.epcV),
        deltaEpV: scan.epaV - scan.epcV,
      });
    }
  }

  const fit = ordinaryLeastSquares(sqrtVs, absIpA, input.forceThroughOrigin ?? false);
  if (fit.slope <= 0) {
    throw new Error(
      `Randles-Sevcik slope d|i_p|/d(v^0.5) must be positive (fitted ${String(fit.slope)}).`,
    );
  }

  const f32OverRt12 =
    Math.pow(FARADAY_CONSTANT_C_PER_MOL, 1.5) / Math.sqrt(GAS_CONSTANT_J_PER_MOL_K * temperatureK);

  let randlesSevcikConstant: number;
  let electronFactor: number;

  if (mechanism === 'reversible') {
    randlesSevcikConstant = RANDLES_SEVCIK_REVERSIBLE_CHI * f32OverRt12;
    electronFactor = Math.pow(input.electrons, 1.5);
  } else {
    const alpha = input.alpha ?? 0.5;
    const nAlpha = input.nAlpha ?? 1;
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
      throw new Error(`alpha must lie strictly in (0, 1) (received ${String(alpha)}).`);
    }
    assertFinitePositive(nAlpha, 'nAlpha');
    randlesSevcikConstant = RANDLES_SEVCIK_IRREVERSIBLE_CHI * f32OverRt12;
    electronFactor = input.electrons * Math.sqrt(alpha * nAlpha);
  }

  const sqrtD =
    fit.slope /
    (randlesSevcikConstant * electronFactor * input.areaCm2 * concentrationMolPerCm3);
  const diffusivityCm2PerS = sqrtD * sqrtD;
  const diffusivityM2PerS = diffusivityCm2PerS * 1e-4;

  let meanEHalfV: number | null = null;
  let meanDeltaEpV: number | null = null;
  let deltaEpDriftV: number | null = null;

  if (pairedPotentials.length > 0) {
    pairedPotentials.sort((a, b) => a.scanRateVs - b.scanRateVs);
    let sumEHalf = 0;
    let sumDeltaEp = 0;
    for (const item of pairedPotentials) {
      sumEHalf += item.eHalfV;
      sumDeltaEp += item.deltaEpV;
    }
    meanEHalfV = sumEHalf / pairedPotentials.length;
    meanDeltaEpV = sumDeltaEp / pairedPotentials.length;
    if (pairedPotentials.length >= 2) {
      deltaEpDriftV =
        pairedPotentials[pairedPotentials.length - 1]!.deltaEpV - pairedPotentials[0]!.deltaEpV;
    }
  }

  return {
    diffusivityCm2PerS,
    diffusivityM2PerS,
    slopeAPerSqrtVs: fit.slope,
    interceptA: fit.intercept,
    rSquared: fit.rSquared,
    rmseA: fit.rmse,
    randlesSevcikConstant,
    concentrationMolPerCm3,
    meanEHalfV,
    meanDeltaEpV,
    deltaEpDriftV,
  };
}

function classifyDunnBValue(bValue: number): DunnStorageRegime {
  if (bValue < 0.6) {
    return 'diffusion-controlled';
  }
  if (bValue <= 0.85) {
    return 'mixed-control';
  }
  return 'capacitive-controlled';
}

/**
 * Fits Dunn power-law `log10(|i|) = a + b * log10(v)` (`|i| = 10^a * v^b`), distinguishing
 * diffusion-controlled (`b ~ 0.5`) from surface-capacitive / pseudocapacitive (`b ~ 1.0`) behavior.
 */
export function fitDunnPowerLawBValue(
  points: ReadonlyArray<DunnScanRateCurrentPoint>,
): DunnBValueResult {
  if (points.length < 2) {
    throw new Error('Dunn b-value fit requires at least 2 scan-rate points.');
  }

  const logVs: number[] = [];
  const logIs: number[] = [];
  for (const pt of points) {
    assertFinitePositive(pt.scanRateVs, 'point.scanRateVs');
    assertFiniteNumber(pt.currentA, 'point.currentA');
    const absI = Math.abs(pt.currentA);
    if (absI <= 0) {
      throw new Error('point.currentA must be non-zero for logarithmic power-law regression.');
    }
    logVs.push(Math.log10(pt.scanRateVs));
    logIs.push(Math.log10(absI));
  }

  const fit = ordinaryLeastSquares(logVs, logIs, false);
  return {
    bValue: fit.slope,
    interceptLog10: fit.intercept,
    prefactor: Math.pow(10, fit.intercept),
    rSquared: fit.rSquared,
    rmseLog10: fit.rmse,
    storageRegime: classifyDunnBValue(fit.slope),
  };
}

function computeDunnFractionsAtRate(
  k1: number,
  k2: number,
  scanRateVs: number,
  clampFractions: boolean,
): Omit<DunnScanRateBreakdown, 'measuredCurrentA'> {
  const sqrtV = Math.sqrt(scanRateVs);
  const capacitiveCurrentA = k1 * scanRateVs;
  const diffusiveCurrentA = k2 * sqrtV;
  const fittedCurrentA = capacitiveCurrentA + diffusiveCurrentA;

  let capacitiveFraction: number;
  let diffusiveFraction: number;

  if (clampFractions) {
    const sameSign =
      (k1 >= 0 && k2 >= 0) || (k1 <= 0 && k2 <= 0);
    if (sameSign) {
      const denom = Math.abs(capacitiveCurrentA) + Math.abs(diffusiveCurrentA);
      capacitiveFraction = denom > 0 ? Math.abs(capacitiveCurrentA) / denom : 0;
    } else if (Math.abs(capacitiveCurrentA) >= Math.abs(diffusiveCurrentA)) {
      capacitiveFraction = 1;
    } else {
      capacitiveFraction = 0;
    }
    diffusiveFraction = 1 - capacitiveFraction;
  } else {
    capacitiveFraction =
      Math.abs(fittedCurrentA) > 1e-30 ? capacitiveCurrentA / fittedCurrentA : 0;
    diffusiveFraction = 1 - capacitiveFraction;
  }

  return {
    scanRateVs,
    fittedCurrentA,
    capacitiveCurrentA,
    diffusiveCurrentA,
    capacitiveFraction,
    diffusiveFraction,
  };
}

/**
 * Separates total current at fixed potential `V` into surface-capacitive (`k1 * v`) and
 * diffusion-controlled (`k2 * v^(1/2)`) contributions via Dunn's linear relation:
 * `i(V) / v^(1/2) = k1 * v^(1/2) + k2`.
 */
export function separateDunnCurrentAtPotential(
  input: DunnSinglePotentialInput,
): DunnSinglePotentialResult {
  if (input.points.length < 2) {
    throw new Error('Dunn capacitive/diffusive separation requires at least 2 scan-rate points.');
  }

  const sqrtVs: number[] = [];
  const iOverSqrtVs: number[] = [];
  let allNonZero = true;

  for (const pt of input.points) {
    assertFinitePositive(pt.scanRateVs, 'point.scanRateVs');
    assertFiniteNumber(pt.currentA, 'point.currentA');
    if (Math.abs(pt.currentA) <= 0) {
      allNonZero = false;
    }
    const sqrtV = Math.sqrt(pt.scanRateVs);
    sqrtVs.push(sqrtV);
    iOverSqrtVs.push(pt.currentA / sqrtV);
  }

  const fit = ordinaryLeastSquares(sqrtVs, iOverSqrtVs, false);
  const k1Capacitive = fit.slope;
  const k2Diffusive = fit.intercept;

  let bValue = 0.5;
  let storageRegime: DunnStorageRegime = 'mixed-control';
  if (allNonZero) {
    const bFit = fitDunnPowerLawBValue(input.points);
    bValue = bFit.bValue;
    storageRegime = bFit.storageRegime;
  }

  const clamp = input.clampFractionsToUnitInterval ?? false;
  const breakdownByScanRate: DunnScanRateBreakdown[] = input.points.map((pt) => {
    const calc = computeDunnFractionsAtRate(k1Capacitive, k2Diffusive, pt.scanRateVs, clamp);
    return {
      ...calc,
      measuredCurrentA: pt.currentA,
    };
  });

  let evaluatedPoint: Omit<DunnScanRateBreakdown, 'measuredCurrentA'> | null = null;
  if (input.evaluateAtScanRateVs !== undefined) {
    assertFinitePositive(input.evaluateAtScanRateVs, 'evaluateAtScanRateVs');
    evaluatedPoint = computeDunnFractionsAtRate(
      k1Capacitive,
      k2Diffusive,
      input.evaluateAtScanRateVs,
      clamp,
    );
  }

  return {
    potentialV: input.potentialV ?? null,
    k1Capacitive,
    k2Diffusive,
    rSquared: fit.rSquared,
    bValue,
    storageRegime,
    breakdownByScanRate,
    evaluatedPoint,
  };
}

/**
 * Performs potential-by-potential Dunn separation `i(V)/v^(1/2) = k1(V)*v^(1/2) + k2(V)` across
 * a CV potential grid and trapezoidally integrates `|i_cap(V, v)|` and `|i_diff(V, v)|` to obtain
 * whole-voltammogram capacitive vs diffusive charge fractions at each scan rate.
 */
export function separateDunnVoltammogramProfile(
  input: DunnVoltammogramProfileInput,
): DunnVoltammogramProfileResult {
  const numPotentials = input.potentialsV.length;
  const numScans = input.series.length;
  if (numPotentials < 2) {
    throw new Error('potentialsV must contain at least 2 potential grid points.');
  }
  if (numScans < 2) {
    throw new Error('series must contain at least 2 scan-rate curves.');
  }

  for (let m = 0; m < numPotentials; m++) {
    assertFiniteNumber(input.potentialsV[m]!, `potentialsV[${String(m)}]`);
  }
  for (const s of input.series) {
    assertFinitePositive(s.scanRateVs, 'series.scanRateVs');
    if (s.currentsA.length !== numPotentials) {
      throw new Error('Every series.currentsA array must match potentialsV.length.');
    }
  }

  const perPotential: DunnSinglePotentialResult[] = [];
  for (let m = 0; m < numPotentials; m++) {
    const pts: DunnScanRateCurrentPoint[] = input.series.map((s) => ({
      scanRateVs: s.scanRateVs,
      currentA: s.currentsA[m]!,
    }));
    perPotential.push(
      separateDunnCurrentAtPotential({
        points: pts,
        potentialV: input.potentialsV[m],
        clampFractionsToUnitInterval: true,
      }),
    );
  }

  const integratedByScanRate: DunnIntegratedScanSummary[] = input.series.map((s, scanIdx) => {
    let capArea = 0;
    let diffArea = 0;

    for (let m = 0; m < numPotentials - 1; m++) {
      const dV = Math.abs(input.potentialsV[m + 1]! - input.potentialsV[m]!);
      const b0 = perPotential[m]!.breakdownByScanRate[scanIdx]!;
      const b1 = perPotential[m + 1]!.breakdownByScanRate[scanIdx]!;

      const cap0 = Math.max(0, b0.capacitiveFraction) * Math.abs(b0.fittedCurrentA);
      const cap1 = Math.max(0, b1.capacitiveFraction) * Math.abs(b1.fittedCurrentA);
      const diff0 = Math.max(0, b0.diffusiveFraction) * Math.abs(b0.fittedCurrentA);
      const diff1 = Math.max(0, b1.diffusiveFraction) * Math.abs(b1.fittedCurrentA);

      capArea += 0.5 * (cap0 + cap1) * dV;
      diffArea += 0.5 * (diff0 + diff1) * dV;
    }

    const totalArea = capArea + diffArea;
    const integratedCapacitiveFraction = totalArea > 0 ? capArea / totalArea : 0;
    return {
      scanRateVs: s.scanRateVs,
      integratedCapacitiveAreaAV: capArea,
      integratedDiffusiveAreaAV: diffArea,
      integratedTotalFittedAreaAV: totalArea,
      integratedCapacitiveFraction,
      integratedDiffusiveFraction: 1 - integratedCapacitiveFraction,
    };
  });

  return {
    perPotential,
    integratedByScanRate,
  };
}

function phi1(z: number): number {
  if (z < 1e-6) {
    return 1 - 0.5 * z + (z * z) / 6;
  }
  return (1 - Math.exp(-z)) / z;
}

function thetaEquilibrium(eta: number): number {
  if (eta >= 0) {
    return 1 / (1 + Math.exp(-eta));
  }
  const expEta = Math.exp(eta);
  return expEta / (1 + expEta);
}

function interpolateQuadraticPeak(
  etaMidAtPeak: number,
  stepSign: number,
  h: number,
  yPrev: number,
  yPeak: number,
  yNext: number,
): { etaPeak: number; psiPeak: number } {
  const denom = yPrev - 2 * yPeak + yNext;
  if (Math.abs(denom) <= 1e-30) {
    return { etaPeak: etaMidAtPeak, psiPeak: yPeak };
  }
  const offsetSteps = 0.5 * ((yPrev - yNext) / denom);
  const clampedOffset = Math.max(-0.5, Math.min(0.5, offsetSteps));
  const etaPeak = etaMidAtPeak + stepSign * clampedOffset * h;
  const psiPeak = yPeak - 0.25 * (yPrev - yNext) * clampedOffset;
  return { etaPeak, psiPeak };
}

/**
 * Integrates Laviron's (1979) exact dimensionless surface-confined Langmuir Butler-Volmer ODE
 * `d(theta)/d(eta) = +/- m * [exp((1-alpha)*eta)*(1-theta) - exp(-alpha*eta)*theta]`
 * via an unconditionally A-stable second-order exponential integrator, yielding exact
 * dimensionless peak potentials `eta_pa`, `eta_pc` and peak separation `Delta_eta_p` for any `m > 0`.
 */
export function simulateLavironDimensionlessDeltaEp(
  m: number,
  alpha = 0.5,
): LavironOdeSimulationResult {
  assertFinitePositive(m, 'm');
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`alpha must lie strictly in (0, 1) (received ${String(alpha)}).`);
  }

  const asymEtaPa = m < 1 ? Math.log((1 - alpha) / m) / (1 - alpha) : 0;
  const asymEtaPc = m < 1 ? -Math.log(alpha / m) / alpha : 0;

  // Anodic sweep: start deep in reduced territory (eta_start <= -14) and sweep past the anodic peak
  const anodicStart = -14;
  const anodicEnd = Math.max(14, asymEtaPa + 8 / (1 - alpha));
  const anodicSteps = Math.max(2800, Math.min(12000, Math.ceil((anodicEnd - anodicStart) / 0.008)));
  const hAnodic = (anodicEnd - anodicStart) / anodicSteps;

  let theta = thetaEquilibrium(anodicStart);
  let thetaEqCurr = theta;
  const psiAnodic = new Float64Array(anodicSteps);
  let maxAnodicIdx = 0;
  let maxAnodicVal = -Infinity;

  for (let k = 0; k < anodicSteps; k++) {
    const etaCurr = anodicStart + k * hAnodic;
    const etaNext = etaCurr + hAnodic;
    const etaMid = etaCurr + 0.5 * hAnodic;
    const thetaEqNext = thetaEquilibrium(etaNext);

    const logLambdaMid =
      Math.log(m) +
      Math.log(Math.exp((1 - alpha) * etaMid) + Math.exp(-alpha * etaMid));
    const z = Math.exp(Math.min(700, logLambdaMid)) * hAnodic;
    const expMinusZ = z > 700 ? 0 : Math.exp(-z);

    const thetaNext =
      thetaEqNext +
      expMinusZ * (theta - thetaEqCurr) -
      (thetaEqNext - thetaEqCurr) * phi1(z);

    const psiMid = (thetaNext - theta) / hAnodic;
    psiAnodic[k] = psiMid;
    if (psiMid > maxAnodicVal) {
      maxAnodicVal = psiMid;
      maxAnodicIdx = k;
    }

    theta = thetaNext;
    thetaEqCurr = thetaEqNext;
  }

  let etaPa = anodicStart + (maxAnodicIdx + 0.5) * hAnodic;
  let psiPa = maxAnodicVal;
  if (maxAnodicIdx > 0 && maxAnodicIdx < anodicSteps - 1) {
    const interp = interpolateQuadraticPeak(
      etaPa,
      1,
      hAnodic,
      psiAnodic[maxAnodicIdx - 1]!,
      psiAnodic[maxAnodicIdx]!,
      psiAnodic[maxAnodicIdx + 1]!,
    );
    etaPa = interp.etaPeak;
    psiPa = interp.psiPeak;
  }

  // Cathodic sweep: start deep in oxidized territory (eta_start >= +14) and sweep past the cathodic peak
  const cathodicStart = 14;
  const cathodicEnd = Math.min(-14, asymEtaPc - 8 / alpha);
  const cathodicSpan = cathodicStart - cathodicEnd;
  const cathodicSteps = Math.max(2800, Math.min(12000, Math.ceil(cathodicSpan / 0.008)));
  const hCathodic = cathodicSpan / cathodicSteps;

  theta = thetaEquilibrium(cathodicStart);
  thetaEqCurr = theta;
  const psiCathodic = new Float64Array(cathodicSteps);
  let maxCathodicIdx = 0;
  let maxCathodicVal = -Infinity;

  for (let k = 0; k < cathodicSteps; k++) {
    const etaCurr = cathodicStart - k * hCathodic;
    const etaNext = etaCurr - hCathodic;
    const etaMid = etaCurr - 0.5 * hCathodic;
    const thetaEqNext = thetaEquilibrium(etaNext);

    const logLambdaMid =
      Math.log(m) +
      Math.log(Math.exp((1 - alpha) * etaMid) + Math.exp(-alpha * etaMid));
    const z = Math.exp(Math.min(700, logLambdaMid)) * hCathodic;
    const expMinusZ = z > 700 ? 0 : Math.exp(-z);

    const thetaNext =
      thetaEqNext +
      expMinusZ * (theta - thetaEqCurr) -
      (thetaEqNext - thetaEqCurr) * phi1(z);

    const psiMid = (theta - thetaNext) / hCathodic;
    psiCathodic[k] = psiMid;
    if (psiMid > maxCathodicVal) {
      maxCathodicVal = psiMid;
      maxCathodicIdx = k;
    }

    theta = thetaNext;
    thetaEqCurr = thetaEqNext;
  }

  let etaPc = cathodicStart - (maxCathodicIdx + 0.5) * hCathodic;
  let psiPc = maxCathodicVal;
  if (maxCathodicIdx > 0 && maxCathodicIdx < cathodicSteps - 1) {
    const interp = interpolateQuadraticPeak(
      etaPc,
      -1,
      hCathodic,
      psiCathodic[maxCathodicIdx - 1]!,
      psiCathodic[maxCathodicIdx]!,
      psiCathodic[maxCathodicIdx + 1]!,
    );
    etaPc = interp.etaPeak;
    psiPc = interp.psiPeak;
  }

  return {
    m,
    alpha,
    etaPa,
    etaPc,
    deltaEtaP: Math.max(0, etaPa - etaPc),
    psiPa,
    psiPc,
  };
}

function computeLavironAsymptoticM(deltaEtaP: number, alpha: number): number {
  const logM =
    alpha * Math.log(1 - alpha) +
    (1 - alpha) * Math.log(alpha) -
    alpha * (1 - alpha) * deltaEtaP;
  return Math.exp(logM);
}

/**
 * Solves for the apparent surface electron-transfer rate constant `k_s (s^-1)` at a single scan rate
 * from experimental `DeltaE_p` using Laviron's (1979) working curve and/or asymptotic Eq. 16.
 */
export function solveLavironKsAtScanRate(input: LavironSingleScanInput): LavironSingleScanResult {
  assertFinitePositive(input.deltaEpV, 'deltaEpV');
  assertFinitePositive(input.scanRateVs, 'scanRateVs');
  const electrons = input.electrons ?? 1;
  const alpha = input.alpha ?? 0.5;
  const temperatureK = input.temperatureK ?? DEFAULT_TEMPERATURE_K;
  assertFinitePositive(electrons, 'electrons');
  assertFinitePositive(temperatureK, 'temperatureK');
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`alpha must lie strictly in (0, 1) (received ${String(alpha)}).`);
  }

  const method = input.method ?? 'auto';
  const nfOverRt = (electrons * FARADAY_CONSTANT_C_PER_MOL) / (GAS_CONSTANT_J_PER_MOL_K * temperatureK);
  const deltaEtaP = input.deltaEpV * nfOverRt;

  const mAsym = computeLavironAsymptoticM(deltaEtaP, alpha);
  const ksAsym = mAsym * nfOverRt * input.scanRateVs;
  const inIrreversibleDomain = electrons * input.deltaEpV >= 0.2;

  if (method === 'asymptotic' || (method === 'auto' && deltaEtaP >= 14)) {
    return {
      ksPerS: ksAsym,
      lavironParameterM: mAsym,
      inverseM: 1 / mAsym,
      asymptoticEq16KsPerS: ksAsym,
      usedAsymptoticFormula: true,
    };
  }

  // Monotone bisection in ln(m): larger m => smaller Delta_eta_p
  let lnMLow = Math.min(-10, Math.log(mAsym) - 3);
  let lnMHigh = 8;

  while (simulateLavironDimensionlessDeltaEp(Math.exp(lnMLow), alpha).deltaEtaP < deltaEtaP) {
    lnMLow -= 4;
    if (lnMLow < -60) {
      break;
    }
  }
  while (simulateLavironDimensionlessDeltaEp(Math.exp(lnMHigh), alpha).deltaEtaP > deltaEtaP) {
    lnMHigh += 4;
    if (lnMHigh > 24) {
      break;
    }
  }

  for (let iter = 0; iter < 42; iter++) {
    const lnMMid = 0.5 * (lnMLow + lnMHigh);
    const simDelta = simulateLavironDimensionlessDeltaEp(Math.exp(lnMMid), alpha).deltaEtaP;
    if (simDelta > deltaEtaP) {
      // Simulated peak separation too large -> kinetic parameter m must be larger
      lnMLow = lnMMid;
    } else {
      lnMHigh = lnMMid;
    }
    if (lnMHigh - lnMLow < 1e-9) {
      break;
    }
  }

  const mSolved = Math.exp(0.5 * (lnMLow + lnMHigh));
  const ksPerS = mSolved * nfOverRt * input.scanRateVs;

  return {
    ksPerS,
    lavironParameterM: mSolved,
    inverseM: 1 / mSolved,
    asymptoticEq16KsPerS: inIrreversibleDomain ? ksAsym : null,
    usedAsymptoticFormula: false,
  };
}

/**
 * Multi-scan-rate Laviron (1979) Trumpet-Plot analyzer for surface-confined redox couples:
 * extracts formal potential `E^0'`, transfer coefficient `alpha` from high-scan-rate linear
 * `E_pa` & `E_pc` vs `ln(v)` branches, heterogeneous rate constant `k_s (s^-1)`, and optional
 * surface monolayer coverage `Gamma (mol/cm^2)` from `i_p` vs `v`.
 */
export function fitLavironSurfaceKinetics(
  input: LavironTrumpetFitInput,
): LavironTrumpetFitResult {
  if (input.scans.length < 2) {
    throw new Error('Laviron Trumpet-Plot analysis requires at least 2 scan-rate points.');
  }

  const electrons = input.electrons ?? 1;
  const temperatureK = input.temperatureK ?? DEFAULT_TEMPERATURE_K;
  const irreversibleThresholdNV = input.irreversibleThresholdNV ?? 0.2;
  assertFinitePositive(electrons, 'electrons');
  assertFinitePositive(temperatureK, 'temperatureK');
  assertFinitePositive(irreversibleThresholdNV, 'irreversibleThresholdNV');

  if (input.fixedAlpha !== undefined) {
    if (!Number.isFinite(input.fixedAlpha) || input.fixedAlpha <= 0 || input.fixedAlpha >= 1) {
      throw new Error(`fixedAlpha must lie strictly in (0, 1) (received ${String(input.fixedAlpha)}).`);
    }
  }
  if (input.areaCm2 !== undefined) {
    assertFinitePositive(input.areaCm2, 'areaCm2');
  }

  const sortedScans = [...input.scans].sort((a, b) => a.scanRateVs - b.scanRateVs);
  for (const s of sortedScans) {
    assertFinitePositive(s.scanRateVs, 'scan.scanRateVs');
    assertFiniteNumber(s.epaV, 'scan.epaV');
    assertFiniteNumber(s.epcV, 'scan.epcV');
    if (s.epaV <= s.epcV) {
      throw new Error(
        `Laviron analysis requires E_pa > E_pc (DeltaE_p > 0) at scan rate ${String(s.scanRateVs)} V/s.`,
      );
    }
  }

  // Estimate E^0' from lowest scan-rate points unless user supplied formalPotentialV
  let formalPotentialV: number;
  if (input.formalPotentialV !== undefined) {
    assertFiniteNumber(input.formalPotentialV, 'formalPotentialV');
    formalPotentialV = input.formalPotentialV;
  } else {
    const lowCount = Math.min(2, sortedScans.length);
    let sumHalf = 0;
    for (let i = 0; i < lowCount; i++) {
      sumHalf += 0.5 * (sortedScans[i]!.epaV + sortedScans[i]!.epcV);
    }
    formalPotentialV = sumHalf / lowCount;
  }

  const highOverpotentialScans = sortedScans.filter(
    (s) => electrons * (s.epaV - s.epcV) >= irreversibleThresholdNV,
  );

  const rtOverF = (GAS_CONSTANT_J_PER_MOL_K * temperatureK) / FARADAY_CONSTANT_C_PER_MOL;
  const rtOverNf = rtOverF / electrons;

  let anodicSlopeVPerLnV: number | null = null;
  let cathodicSlopeVPerLnV: number | null = null;
  let anodicSlopeVPerDecade: number | null = null;
  let cathodicSlopeVPerDecade: number | null = null;
  let anodicRSquared: number | null = null;
  let cathodicRSquared: number | null = null;
  let alphaCathodicFromSlope: number | null = null;
  let alphaAnodicFromSlope: number | null = null;
  let apparentElectronsFromSlopes: number | null = null;
  let regressedAlpha: number | null = null;

  if (highOverpotentialScans.length >= 2) {
    const lnVs = highOverpotentialScans.map((s) => Math.log(s.scanRateVs));
    const epas = highOverpotentialScans.map((s) => s.epaV);
    const epcs = highOverpotentialScans.map((s) => s.epcV);

    const anodicFit = ordinaryLeastSquares(lnVs, epas, false);
    const cathodicFit = ordinaryLeastSquares(lnVs, epcs, false);

    anodicSlopeVPerLnV = anodicFit.slope;
    cathodicSlopeVPerLnV = cathodicFit.slope;
    anodicSlopeVPerDecade = anodicFit.slope * Math.LN10;
    cathodicSlopeVPerDecade = cathodicFit.slope * Math.LN10;
    anodicRSquared = anodicFit.rSquared;
    cathodicRSquared = cathodicFit.rSquared;

    if (anodicFit.slope > 0 && cathodicFit.slope < 0) {
      const absSc = Math.abs(cathodicFit.slope);
      const sa = anodicFit.slope;
      regressedAlpha = sa / (sa + absSc);
      alphaCathodicFromSlope = rtOverNf / absSc;
      alphaAnodicFromSlope = rtOverNf / sa;
      apparentElectronsFromSlopes = rtOverF * (1 / absSc + 1 / sa);
    }
  }

  const alpha = input.fixedAlpha ?? regressedAlpha ?? 0.5;

  const perScanResults: LavironPerScanFit[] = [];
  const ksAll: number[] = [];
  const ksAsymList: number[] = [];

  for (const s of sortedScans) {
    const deltaEpV = s.epaV - s.epcV;
    const eHalfV = 0.5 * (s.epaV + s.epcV);
    const inIrreversible = electrons * deltaEpV >= irreversibleThresholdNV;

    const solved = solveLavironKsAtScanRate({
      deltaEpV,
      scanRateVs: s.scanRateVs,
      electrons,
      alpha,
      temperatureK,
      method: 'auto',
    });

    const asymSolved = inIrreversible
      ? solveLavironKsAtScanRate({
          deltaEpV,
          scanRateVs: s.scanRateVs,
          electrons,
          alpha,
          temperatureK,
          method: 'asymptotic',
        }).ksPerS
      : null;

    ksAll.push(solved.ksPerS);
    if (asymSolved !== null) {
      ksAsymList.push(asymSolved);
    }

    perScanResults.push({
      scanRateVs: s.scanRateVs,
      epaV: s.epaV,
      epcV: s.epcV,
      eHalfV,
      deltaEpV,
      ksGeneralPerS: solved.ksPerS,
      ksAsymptoticEq16PerS: asymSolved,
      lavironParameterM: solved.lavironParameterM,
      inIrreversibleTrumpetRegime: inIrreversible,
    });
  }

  const ksPerS = ksAll.reduce((acc, v) => acc + v, 0) / ksAll.length;
  let ksVariance = 0;
  if (ksAll.length >= 2) {
    for (const v of ksAll) {
      const d = v - ksPerS;
      ksVariance += d * d;
    }
    ksVariance /= ksAll.length - 1;
  }
  const ksStdPerS = Math.sqrt(ksVariance);

  const ksAsymptoticMeanPerS =
    ksAsymList.length > 0
      ? ksAsymList.reduce((acc, v) => acc + v, 0) / ksAsymList.length
      : null;

  // Optional surface coverage Gamma (mol/cm^2) from reversible surface peak current i_p = (n^2 F^2 A Gamma / (4 R T)) * v
  let surfaceCoverageMolPerCm2: number | null = null;
  if (input.areaCm2 !== undefined) {
    const scansWithCurrent = sortedScans.filter(
      (s) => s.peakCurrentA !== undefined && Number.isFinite(s.peakCurrentA) && Math.abs(s.peakCurrentA) > 0,
    );
    if (scansWithCurrent.length >= 2) {
      const vs = scansWithCurrent.map((s) => s.scanRateVs);
      const ips = scansWithCurrent.map((s) => Math.abs(s.peakCurrentA!));
      const ipFit = ordinaryLeastSquares(vs, ips, false);
      if (ipFit.slope > 0) {
        surfaceCoverageMolPerCm2 =
          (4 * GAS_CONSTANT_J_PER_MOL_K * temperatureK * ipFit.slope) /
          (electrons * electrons * FARADAY_CONSTANT_C_PER_MOL * FARADAY_CONSTANT_C_PER_MOL * input.areaCm2);
      }
    }
  }

  return {
    formalPotentialV,
    alpha,
    alphaCathodicFromSlope,
    alphaAnodicFromSlope,
    apparentElectronsFromSlopes,
    anodicSlopeVPerLnV,
    cathodicSlopeVPerLnV,
    anodicSlopeVPerDecade,
    cathodicSlopeVPerDecade,
    anodicRSquared,
    cathodicRSquared,
    ksPerS,
    ksStdPerS,
    ksAsymptoticMeanPerS,
    surfaceCoverageMolPerCm2,
    perScanResults,
  };
}
