/**
 * TGA / DTG Multi-Stage Step Segmentation, Kissinger Multi-Heating-Rate Kinetics,
 * and Single-Curve Coats-Redfern Activation Energy Engine.
 *
 * Implements:
 * - Generalized local-quadratic Savitzky-Golay smoothing and first/second derivatives
 *   (`-dm/dT` DTG and `d^2m/dT^2`) on uniform or non-uniform temperature grids.
 * - Multi-stage mass-loss step segmentation using exact 1D topographic peak prominence,
 *   3-point parabolic DTG peak refinement (`T_max`), ASTM E2550 / ISO 11358 extrapolated
 *   onset/endset tangent intersection (`T_onset`, `T_endset`), mass-balanced stage
 *   `deltaMassPercent`, and `residualAshPercent`.
 * - Multi-heating-rate Kissinger regression (`ln(beta / T_p^2)` vs `1 / T_p`,
 *   Anal. Chem. 1957, 29, 1702) yielding `E_a` (kJ/mol), `A` (s^-1 and min^-1), `R^2`,
 *   and standard error.
 * - Single-curve Coats-Redfern integral kinetics (`ln(g(alpha) / T^2)` vs `1 / T`,
 *   Nature 1964, 201, 68) across ICTAC solid-state reaction models (`F1`, `F2`, `F3`,
 *   `Fn`, `R2`, `R3`, `D1`, `D2`, `D3`, `D4`, `A2`, `A3`).
 * - Deterministic 4th-order Runge-Kutta (RK4) forward non-isothermal multi-stage
 *   pyrolysis TGA simulator.
 */

/** CODATA 2018 universal molar gas constant in J/(mol·K). */
export const R_GAS_J_MOL_K = 8.31446261815324;

/** Exact thermodynamic offset between Celsius and Kelvin. */
export const CELSIUS_TO_KELVIN_OFFSET = 273.15;

export type TemperatureUnit = 'C' | 'K';

export type TgaSmoothingMethod = 'savitzky-golay' | 'tricube-poly2' | 'none';

export interface TgaDataPoint {
  /** Sample temperature in `temperatureUnit` (default `'C'`). */
  temperature: number;
  /** Sample mass (either wt% 0..100 or absolute mass in mg when `massUnit: 'absolute'` or `initialMass` is set). */
  mass: number;
  /** Optional elapsed run time in minutes. */
  timeMin?: number;
}

export interface TgaDtgOptions {
  /** Unit of `temperature` in input points (default: `'C'`). */
  temperatureUnit?: TemperatureUnit;
  /**
   * How `mass` values are expressed:
   * - `'percent'` (default): values are already in wt% (unless `initialMass` is explicitly supplied).
   * - `'absolute'`: values are in absolute mass units (e.g. mg) and normalized to `100 * mass / initialMass`.
   */
  massUnit?: 'percent' | 'absolute';
  /** Optional reference initial sample mass for normalizing `mass` into wt%. */
  initialMass?: number;
  /** Smoothing & differentiation method (default: `'savitzky-golay'`). */
  smoothingMethod?: TgaSmoothingMethod;
  /** Odd local polynomial window width >= 3 (default: `7`). */
  smoothingWindow?: number;
  /** Minimum DTG peak height (`%/K`) to qualify as a decomposition stage (default: `max(0.005, 0.03 * maxDtg)`). */
  minPeakDtgRate?: number;
  /** Minimum topographic DTG prominence (`%/K`) to split adjacent stages (default: `max(0.003, 0.02 * maxDtg)`). */
  minPeakProminence?: number;
  /** Minimum temperature separation (`K` or `°C`) between adjacent DTG peaks (default: `8`). */
  minPeakSeparationTemp?: number;
  /** Minimum mass loss (wt%) required for a segmented stage (default: `0.5`). */
  minStepMassLossPercent?: number;
}

export interface TgaDtgPoint {
  /** Input temperature in the curve's `temperatureUnit`. */
  temperature: number;
  /** Absolute thermodynamic temperature in Kelvin (`K`). */
  temperatureK: number;
  /** Raw mass normalized to wt% (%). */
  rawMassPercent: number;
  /** Smoothed mass in wt% (%). */
  smoothedMassPercent: number;
  /** Smoothed derivative thermogravimetry rate `-dm/dT` in `%/K` (positive during mass loss). */
  dtg: number;
  /** Smoothed second derivative `d^2m/dT^2` in `%/K^2`. */
  d2mDt2: number;
}

export interface TgaMassLossStep {
  /** 1-based stage index (`1, 2, ...`). */
  stepNumber: number;
  /** Lower partition boundary temperature of this stage in curve `temperatureUnit`. */
  stepStartTemperature: number;
  /** Upper partition boundary temperature of this stage in curve `temperatureUnit`. */
  stepEndTemperature: number;
  /** ASTM E2550 / ISO 11358 extrapolated onset temperature (`T_onset`) in curve `temperatureUnit`. */
  T_onset: number;
  /** Parabolically refined DTG peak temperature (`T_max`) in curve `temperatureUnit`. */
  T_max: number;
  /** Extrapolated endset temperature (`T_endset`) in curve `temperatureUnit`. */
  T_endset: number;
  /** Extrapolated onset temperature in Kelvin (`K`). */
  onsetTemperatureK: number;
  /** DTG peak temperature in Kelvin (`K`) — suitable directly for Kissinger kinetic regression. */
  peakTemperatureK: number;
  /** Extrapolated endset temperature in Kelvin (`K`). */
  endsetTemperatureK: number;
  /** Maximum DTG mass-loss rate `-dm/dT` at `T_max` in `%/K`. */
  maxDtgRatePercentPerK: number;
  /** Smoothed mass (%) at the start boundary of this stage. */
  startMassPercent: number;
  /** Smoothed mass (%) at the end boundary of this stage. */
  endMassPercent: number;
  /** Stage mass loss in wt% (`startMassPercent - endMassPercent`). */
  deltaMassPercent: number;
  /** Start index in the sorted `points` array. */
  startIndex: number;
  /** Discrete index nearest the DTG peak in `points`. */
  peakIndex: number;
  /** End index in the sorted `points` array. */
  endIndex: number;
}

export interface TgaDtgAnalysisResult {
  /** Temperature unit used for `temperature`, `T_onset`, `T_max`, and `T_endset`. */
  temperatureUnit: TemperatureUnit;
  /** Sorted, deduplicated TGA/DTG profile points. */
  points: TgaDtgPoint[];
  /** Segmented mass-loss steps ordered by increasing temperature. */
  steps: TgaMassLossStep[];
  /** Initial smoothed mass percentage at the beginning of the run (%). */
  initialMassPercent: number;
  /** Total cumulative mass loss across the entire TGA curve (%). */
  totalMassLossPercent: number;
  /** Final smoothed residual mass / ash percentage at the end of the TGA curve (%). */
  residualAshPercent: number;
}

export interface KissingerDataPointInput {
  /** Constant linear heating rate `beta` in `K/min` (equivalent to `°C/min`). */
  heatingRateKPerMin: number;
  /** DTG peak maximum mass-loss temperature `T_p` in `temperatureUnit` (default: `'K'`). */
  peakTemperature: number;
  /** Temperature unit of `peakTemperature` (default: `'K'`). */
  temperatureUnit?: TemperatureUnit;
}

export interface KissingerFittedPoint {
  heatingRateKPerMin: number;
  peakTemperatureK: number;
  /** `1 / T_p` in `K^-1`. */
  invPeakTemperatureK: number;
  /** Measured `ln(beta / T_p^2)` with `beta` in `K/min` and `T_p` in `K`. */
  lnBetaOverTpSquared: number;
  /** OLS-predicted `ln(beta / T_p^2)`. */
  fittedLnBetaOverTpSquared: number;
  /** Residual (`measured - fitted`). */
  residual: number;
}

export interface KissingerFitResult {
  /** Apparent activation energy `E_a` in `kJ/mol`. */
  activationEnergyKjPerMol: number;
  /** Apparent activation energy `E_a` in `J/mol`. */
  activationEnergyJPerMol: number;
  /** Standard error of `E_a` in `kJ/mol` (`0` when `n === 2`). */
  activationEnergyStdErrKjPerMol: number;
  /** Pre-exponential frequency factor `A` in `s^-1` (assuming first-order Kissinger intercept). */
  preExponentialPerSecond: number;
  /** Pre-exponential frequency factor `A` in `min^-1`. */
  preExponentialPerMin: number;
  /** Natural logarithm `ln(A [s^-1])`. */
  lnPreExponentialPerSecond: number;
  /** OLS slope `-E_a / R` in `K`. */
  slopeK: number;
  /** OLS intercept `ln(A [min^-1] * R / E_a)`. */
  intercept: number;
  /** Coefficient of determination `R^2` (`0..1`). */
  rSquared: number;
  /** Individual transformed Kissinger coordinates and residuals. */
  points: KissingerFittedPoint[];
}

export interface MultiRateTgaRunInput {
  /** Constant linear heating rate `beta` in `K/min`. */
  heatingRateKPerMin: number;
  /** Raw TGA curve recorded at this heating rate. */
  curve: readonly TgaDataPoint[];
  /** Optional per-curve temperature unit override. */
  temperatureUnit?: TemperatureUnit;
}

export interface MultiRateKissingerOptions extends TgaDtgOptions {
  /** 1-based decomposition step number to track across all heating rates (default: `1`). */
  stepNumber?: number;
}

export interface KissingerFromCurvesResult {
  /** Kissinger linear regression result across all heating rates. */
  kissinger: KissingerFitResult;
  /** Underlying segmented TGA/DTG analyses sorted by heating rate. */
  analyses: Array<{
    heatingRateKPerMin: number;
    selectedStep: TgaMassLossStep;
    analysis: TgaDtgAnalysisResult;
  }>;
}

export type CoatsRedfernMechanism =
  | 'F1'
  | 'F2'
  | 'F3'
  | 'Fn'
  | 'R2'
  | 'R3'
  | 'D1'
  | 'D2'
  | 'D3'
  | 'D4'
  | 'A2'
  | 'A3';

export interface CoatsRedfernConversionPoint {
  /** Temperature in `temperatureUnit` (default `'C'` unless specified). */
  temperature: number;
  /** Fractional degree of conversion `alpha` in `(0, 1)`. */
  alpha: number;
}

export interface CoatsRedfernCurveInput {
  /** TGA mass-temperature curve (provide either `curve` or `conversionPoints`). */
  curve?: readonly TgaDataPoint[];
  /** Pre-computed fractional conversion profile (provide either `curve` or `conversionPoints`). */
  conversionPoints?: readonly CoatsRedfernConversionPoint[];
  /** Unit of input `temperature` values (default: `'C'`). */
  temperatureUnit?: TemperatureUnit;
  /** Constant heating rate `beta` in `K/min` used to compute pre-exponential factor `A` (default: `10`). */
  heatingRateKPerMin?: number;
  /** Optional temperature window `[minTemp, maxTemp]` in `temperatureUnit` isolating a single step. */
  temperatureWindow?: readonly [number, number];
  /** Optional explicit initial mass `m_0` for computing `alpha = (m_0 - m) / (m_0 - m_f)`. */
  initialMass?: number;
  /** Optional explicit final residual mass `m_f` for computing `alpha = (m_0 - m) / (m_0 - m_f)`. */
  finalMass?: number;
  /** Conversion fitting range `[alphaMin, alphaMax]` within `(0, 1)` (default: `[0.10, 0.90]`). */
  alphaRange?: readonly [number, number];
  /** Solid-state integral kinetic mechanism `g(alpha)` (default: `'F1'`, or `'Fn'` if `reactionOrder` is set). */
  mechanism?: CoatsRedfernMechanism;
  /** Reaction order `n` used when `mechanism` is `'Fn'` or omitted (default: `1`). */
  reactionOrder?: number;
}

export interface CoatsRedfernFittedPoint {
  temperatureK: number;
  alpha: number;
  gAlpha: number;
  /** `1 / T` in `K^-1`. */
  invTemperatureK: number;
  /** Measured `ln(g(alpha) / T^2)`. */
  lnGOverTSquared: number;
  /** OLS-fitted `ln(g(alpha) / T^2)`. */
  fittedLnGOverTSquared: number;
  residual: number;
}

export interface CoatsRedfernFitResult {
  mechanism: CoatsRedfernMechanism;
  reactionOrder: number;
  /** Apparent activation energy `E_a` in `kJ/mol`. */
  activationEnergyKjPerMol: number;
  /** Apparent activation energy `E_a` in `J/mol`. */
  activationEnergyJPerMol: number;
  /** Standard error of `E_a` in `kJ/mol`. */
  activationEnergyStdErrKjPerMol: number;
  /** Pre-exponential factor `A` in `s^-1`. */
  preExponentialPerSecond: number;
  /** Pre-exponential factor `A` in `min^-1`. */
  preExponentialPerMin: number;
  /** Heating rate `beta` (`K/min`) used to evaluate `A`. */
  heatingRateKPerMin: number;
  /** Mean temperature `T_bar` (`K`) over the fitted conversion range. */
  meanTemperatureK: number;
  /** Asymptotic correction factor `1 - 2*R*T_bar / E_a`. */
  asymptoticCorrectionFactor: number;
  /** OLS slope `-E_a / R` in `K`. */
  slopeK: number;
  /** OLS intercept. */
  intercept: number;
  /** Coefficient of determination `R^2`. */
  rSquared: number;
  /** Fitted Coats-Redfern points across the active `alpha` window. */
  points: CoatsRedfernFittedPoint[];
}

export interface PyrolysisStageSpec {
  /** Stage mass-loss contribution in wt% (`> 0`). */
  massLossPercent: number;
  /** Stage activation energy `E_a` in `kJ/mol`. */
  activationEnergyKjPerMol: number;
  /** Stage pre-exponential factor `A` in `s^-1`. */
  preExponentialPerSecond: number;
  /** Reaction order `n` in `f(alpha) = (1 - alpha)^n` (default: `1`). */
  reactionOrder?: number;
}

export interface PyrolysisSimulationParams {
  /** Start temperature in `temperatureUnit`. */
  startTemperature: number;
  /** End temperature in `temperatureUnit`. */
  endTemperature: number;
  /** Output temperature grid spacing (`> 0`). */
  temperatureStep: number;
  /** Temperature unit for input/output temperatures (default: `'C'`). */
  temperatureUnit?: TemperatureUnit;
  /** Constant linear heating rate `beta` in `K/min`. */
  heatingRateKPerMin: number;
  /** Initial sample mass percentage (default: `100`). */
  initialMassPercent?: number;
  /** Independent parallel/sequential devolatilization stages. */
  stages: readonly PyrolysisStageSpec[];
}

interface LinearRegressionStats {
  slope: number;
  intercept: number;
  rSquared: number;
  slopeStdErr: number;
  fittedY: number[];
}

/** Converts temperature to absolute Kelvin (`K`). */
export function toKelvin(temperature: number, unit: TemperatureUnit = 'C'): number {
  if (!Number.isFinite(temperature)) {
    throw new Error(`Invalid non-finite temperature: ${String(temperature)}`);
  }
  return unit === 'C' ? temperature + CELSIUS_TO_KELVIN_OFFSET : temperature;
}

/** Converts absolute Kelvin (`K`) to the target temperature unit. */
export function fromKelvin(temperatureK: number, unit: TemperatureUnit = 'C'): number {
  if (!Number.isFinite(temperatureK)) {
    throw new Error(`Invalid non-finite Kelvin temperature: ${String(temperatureK)}`);
  }
  return unit === 'C' ? temperatureK - CELSIUS_TO_KELVIN_OFFSET : temperatureK;
}

function fitOrdinaryLeastSquares(xs: readonly number[], ys: readonly number[]): LinearRegressionStats {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new Error(`Linear regression requires at least 2 paired data points (received ${n}).`);
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i]!;
    sumY += ys[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 1e-30) {
    throw new Error('Linear regression failed: independent variable has zero variance.');
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  const fittedY = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const yHat = intercept + slope * xs[i]!;
    fittedY[i] = yHat;
    const err = ys[i]! - yHat;
    ssRes += err * err;
  }

  const rSquared = syy <= 1e-30 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / syy));
  const slopeStdErr = n > 2 ? Math.sqrt(Math.max(0, ssRes / (n - 2)) / sxx) : 0;

  return { slope, intercept, rSquared, slopeStdErr, fittedY };
}

/**
 * Solves a 3x3 linear system `M * c = rhs` via Gaussian elimination with partial pivoting.
 * Returns `null` if the system is singular.
 */
function solve3x3(m: number[][], rhs: number[]): [number, number, number] | null {
  const a: number[][] = [
    [m[0]![0]!, m[0]![1]!, m[0]![2]!, rhs[0]!],
    [m[1]![0]!, m[1]![1]!, m[1]![2]!, rhs[1]!],
    [m[2]![0]!, m[2]![1]!, m[2]![2]!, rhs[2]!],
  ];

  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col]![col]!);
    for (let row = col + 1; row < 3; row++) {
      const candidate = Math.abs(a[row]![col]!);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-13) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = a[col]!;
      a[col] = a[pivotRow]!;
      a[pivotRow] = tmp;
    }

    const pivot = a[col]![col]!;
    for (let row = col + 1; row < 3; row++) {
      const factor = a[row]![col]! / pivot;
      for (let k = col; k < 4; k++) {
        a[row]![k]! -= factor * a[col]![k]!;
      }
    }
  }

  const x2 = a[2]![3]! / a[2]![2]!;
  const x1 = (a[1]![3]! - a[1]![2]! * x2) / a[1]![1]!;
  const x0 = (a[0]![3]! - a[0]![1]! * x1 - a[0]![2]! * x2) / a[0]![0]!;
  return [x0, x1, x2];
}

function prepareSortedNormalizedTgaPoints(
  points: readonly TgaDataPoint[],
  options?: TgaDtgOptions,
): Array<{ temperature: number; temperatureK: number; rawMassPercent: number }> {
  if (points.length < 5) {
    throw new Error(`TGA analysis requires at least 5 data points (received ${points.length}).`);
  }
  const temperatureUnit = options?.temperatureUnit ?? 'C';

  const valid = points.map((p, idx) => {
    if (!Number.isFinite(p.temperature) || !Number.isFinite(p.mass)) {
      throw new Error(`Non-finite temperature or mass at TGA point index ${idx}.`);
    }
    return { temperature: p.temperature, mass: p.mass };
  });

  valid.sort((a, b) => a.temperature - b.temperature);

  // Merge duplicate temperatures by averaging mass readings
  const merged: Array<{ temperature: number; mass: number }> = [];
  for (const pt of valid) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(pt.temperature - last.temperature) <= 1e-9) {
      last.mass = 0.5 * (last.mass + pt.mass);
    } else {
      merged.push({ temperature: pt.temperature, mass: pt.mass });
    }
  }

  if (merged.length < 5) {
    throw new Error(
      `TGA analysis requires at least 5 distinct temperature points after deduplication (received ${merged.length}).`,
    );
  }

  const massUnit = options?.massUnit ?? 'percent';
  const normalizeMass = massUnit === 'absolute' || options?.initialMass !== undefined;
  const referenceMass = options?.initialMass ?? merged[0]!.mass;
  if (normalizeMass && (!Number.isFinite(referenceMass) || referenceMass <= 0)) {
    throw new Error(`Initial reference mass must be positive (received ${String(referenceMass)}).`);
  }

  return merged.map((pt) => {
    const temperatureK = toKelvin(pt.temperature, temperatureUnit);
    if (temperatureK <= 0) {
      throw new Error(`Thermodynamic temperature must exceed 0 K (got ${temperatureK} K).`);
    }
    const rawMassPercent = normalizeMass ? (pt.mass / referenceMass) * 100 : pt.mass;
    return {
      temperature: pt.temperature,
      temperatureK,
      rawMassPercent,
    };
  });
}

/**
 * Computes smoothed TGA mass (%) and smoothed DTG (`-dm/dT` in `%/K`) via local
 * quadratic Savitzky-Golay polynomial regression across uniform or non-uniform grids.
 */
export function computeSmoothedDtg(
  points: readonly TgaDataPoint[],
  options?: TgaDtgOptions,
): TgaDtgPoint[] {
  const prepared = prepareSortedNormalizedTgaPoints(points, options);
  const n = prepared.length;
  const method = options?.smoothingMethod ?? 'savitzky-golay';

  let windowSize = method === 'none' ? 3 : Math.round(options?.smoothingWindow ?? 7);
  if (windowSize < 3) {
    windowSize = 3;
  }
  if (windowSize % 2 === 0) {
    windowSize += 1;
  }
  if (windowSize > n) {
    windowSize = n % 2 === 1 ? n : n - 1;
  }
  const half = Math.floor(windowSize / 2);

  const result: TgaDtgPoint[] = new Array<TgaDtgPoint>(n);

  for (let i = 0; i < n; i++) {
    let start = i - half;
    let end = i + half;
    if (start < 0) {
      end = Math.min(n - 1, end - start);
      start = 0;
    }
    if (end >= n) {
      start = Math.max(0, start - (end - (n - 1)));
      end = n - 1;
    }

    const ti = prepared[i]!.temperature;
    let maxDist = 0;
    for (let j = start; j <= end; j++) {
      const dist = Math.abs(prepared[j]!.temperature - ti);
      if (dist > maxDist) {
        maxDist = dist;
      }
    }
    const scale = maxDist > 0 ? maxDist : 1;

    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    let s4 = 0;
    let sy0 = 0;
    let sy1 = 0;
    let sy2 = 0;

    for (let j = start; j <= end; j++) {
      const u = (prepared[j]!.temperature - ti) / scale;
      const y = prepared[j]!.rawMassPercent;
      let w = 1;
      if (method === 'tricube-poly2') {
        const absU = Math.min(1, Math.abs(u));
        const oneMinusCube = 1 - absU * absU * absU;
        w = 0.05 + 0.95 * oneMinusCube * oneMinusCube * oneMinusCube;
      }
      const u2 = u * u;
      const wu = w * u;
      const wu2 = w * u2;

      s0 += w;
      s1 += wu;
      s2 += wu2;
      s3 += wu2 * u;
      s4 += wu2 * u2;
      sy0 += w * y;
      sy1 += wu * y;
      sy2 += wu2 * y;
    }

    const coeffs = solve3x3(
      [
        [s0, s1, s2],
        [s1, s2, s3],
        [s2, s3, s4],
      ],
      [sy0, sy1, sy2],
    );

    let smoothedMassPercent: number;
    let dmDt: number;
    let d2mDt2: number;

    if (coeffs) {
      smoothedMassPercent = coeffs[0];
      dmDt = coeffs[1] / scale;
      d2mDt2 = (2 * coeffs[2]) / (scale * scale);
    } else {
      smoothedMassPercent = prepared[i]!.rawMassPercent;
      const leftIdx = Math.max(0, i - 1);
      const rightIdx = Math.min(n - 1, i + 1);
      const dt = prepared[rightIdx]!.temperature - prepared[leftIdx]!.temperature;
      dmDt =
        dt > 0
          ? (prepared[rightIdx]!.rawMassPercent - prepared[leftIdx]!.rawMassPercent) / dt
          : 0;
      d2mDt2 = 0;
    }

    result[i] = {
      temperature: ti,
      temperatureK: prepared[i]!.temperatureK,
      rawMassPercent: prepared[i]!.rawMassPercent,
      smoothedMassPercent,
      dtg: -dmDt,
      d2mDt2,
    };
  }

  return result;
}

/**
 * Computes exact 1D topographic prominence of a local maximum at `peakIdx`.
 */
function computeTopographicProminence(dtgValues: readonly number[], peakIdx: number): number {
  const peakHeight = dtgValues[peakIdx]!;
  const n = dtgValues.length;

  let leftSaddle = peakHeight;
  let hasHigherLeft = false;
  for (let i = peakIdx - 1; i >= 0; i--) {
    const val = dtgValues[i]!;
    if (val > peakHeight || (val === peakHeight && i < peakIdx - 1)) {
      hasHigherLeft = true;
      break;
    }
    if (val < leftSaddle) {
      leftSaddle = val;
    }
  }

  let rightSaddle = peakHeight;
  let hasHigherRight = false;
  for (let i = peakIdx + 1; i < n; i++) {
    const val = dtgValues[i]!;
    if (val > peakHeight) {
      hasHigherRight = true;
      break;
    }
    if (val < rightSaddle) {
      rightSaddle = val;
    }
  }

  let referenceCol: number;
  if (hasHigherLeft && hasHigherRight) {
    referenceCol = Math.max(leftSaddle, rightSaddle);
  } else if (hasHigherLeft) {
    referenceCol = leftSaddle;
  } else if (hasHigherRight) {
    referenceCol = rightSaddle;
  } else {
    referenceCol = Math.max(0, Math.min(leftSaddle, rightSaddle));
  }

  return Math.max(0, peakHeight - referenceCol);
}

/**
 * Refines a discrete DTG maximum using 3-point non-uniform quadratic vertex interpolation.
 */
function refineDtgPeakParabola(
  points: readonly TgaDtgPoint[],
  peakIdx: number,
): { peakTemp: number; maxDtgRate: number; massAtPeak: number } {
  const center = points[peakIdx]!;
  if (peakIdx <= 0 || peakIdx >= points.length - 1) {
    return {
      peakTemp: center.temperature,
      maxDtgRate: center.dtg,
      massAtPeak: center.smoothedMassPercent,
    };
  }

  const left = points[peakIdx - 1]!;
  const right = points[peakIdx + 1]!;

  const d1 = left.temperature - center.temperature;
  const d3 = right.temperature - center.temperature;
  const dy1 = left.dtg - center.dtg;
  const dy3 = right.dtg - center.dtg;

  const denom = 2 * (d3 * dy1 - d1 * dy3);
  if (Math.abs(denom) <= 1e-15 || (dy1 > 0 && dy3 > 0)) {
    return {
      peakTemp: center.temperature,
      maxDtgRate: center.dtg,
      massAtPeak: center.smoothedMassPercent,
    };
  }

  const rawDelta = (d3 * d3 * dy1 - d1 * d1 * dy3) / denom;
  const delta = Math.max(d1, Math.min(d3, rawDelta));
  const b = (d1 * d1 * dy3 - d3 * d3 * dy1) / (d1 * d3 * (d1 - d3));

  const peakTemp = center.temperature + delta;
  const maxDtgRate = Math.max(center.dtg, center.dtg + 0.5 * b * delta);
  const massAtPeak =
    center.smoothedMassPercent - center.dtg * delta + 0.5 * center.d2mDt2 * delta * delta;

  return { peakTemp, maxDtgRate, massAtPeak };
}

/**
 * Evaluates ASTM E2550 / ISO 11358 extrapolated onset (`T_onset`) and endset (`T_endset`)
 * temperatures by intersecting pre/post baseline tangents with the steepest inflection
 * tangent at `T_max`.
 */
function computeStepExtrapolatedOnsetEndset(
  points: readonly TgaDtgPoint[],
  startIdx: number,
  peakIdx: number,
  endIdx: number,
  peakTemp: number,
  maxDtgRate: number,
  massAtPeak: number,
): { T_onset: number; T_endset: number } {
  const startPt = points[startIdx]!;
  const endPt = points[endIdx]!;

  if (maxDtgRate <= 1e-12) {
    return { T_onset: startPt.temperature, T_endset: endPt.temperature };
  }

  // Pre-step baseline: collect quiet pre-transition points near startIdx if non-overlapping plateau exists
  const preValleyDtg = Math.max(0, startPt.dtg);
  const isCleanPrePlateau = preValleyDtg <= 0.05 * maxDtgRate;
  let preBaselineAtPeak = startPt.smoothedMassPercent;
  let preBaselineDtg = 0;

  if (isCleanPrePlateau) {
    const dtgCutoff = preValleyDtg + 0.015 * (maxDtgRate - preValleyDtg);
    const baseXs: number[] = [];
    const baseYs: number[] = [];
    for (let i = startIdx; i < peakIdx; i++) {
      if (points[i]!.dtg <= dtgCutoff) {
        baseXs.push(points[i]!.temperature);
        baseYs.push(points[i]!.smoothedMassPercent);
      } else {
        break;
      }
    }
    if (baseXs.length >= 3 && baseXs[baseXs.length - 1]! - baseXs[0]! > 1e-6) {
      const ols = fitOrdinaryLeastSquares(baseXs, baseYs);
      // Anchor clamped baseline tangent at the OLS centroid (meanX, meanY) of the quiet plateau
      const meanX = baseXs.reduce((acc, v) => acc + v, 0) / baseXs.length;
      const meanY = baseYs.reduce((acc, v) => acc + v, 0) / baseYs.length;
      const clampedDtg = Math.max(0, Math.min(0.1 * maxDtgRate, -ols.slope));
      preBaselineDtg = clampedDtg;
      preBaselineAtPeak = meanY - clampedDtg * (peakTemp - meanX);
    }
  }

  const effectiveOnsetRate = Math.max(1e-12, maxDtgRate - preBaselineDtg);
  const rawOnset = peakTemp - Math.max(0, preBaselineAtPeak - massAtPeak) / effectiveOnsetRate;
  const T_onset = Math.max(startPt.temperature, Math.min(peakTemp, rawOnset));

  // Post-step baseline for T_endset
  const postValleyDtg = Math.max(0, endPt.dtg);
  const isCleanPostPlateau = postValleyDtg <= 0.05 * maxDtgRate;
  let postBaselineAtPeak = endPt.smoothedMassPercent;
  let postBaselineDtg = 0;

  if (isCleanPostPlateau) {
    const dtgCutoff = postValleyDtg + 0.015 * (maxDtgRate - postValleyDtg);
    const postXs: number[] = [];
    const postYs: number[] = [];
    for (let i = endIdx; i > peakIdx; i--) {
      if (points[i]!.dtg <= dtgCutoff) {
        postXs.push(points[i]!.temperature);
        postYs.push(points[i]!.smoothedMassPercent);
      } else {
        break;
      }
    }
    if (postXs.length >= 3 && Math.abs(postXs[postXs.length - 1]! - postXs[0]!) > 1e-6) {
      const ols = fitOrdinaryLeastSquares(postXs, postYs);
      const meanX = postXs.reduce((acc, v) => acc + v, 0) / postXs.length;
      const meanY = postYs.reduce((acc, v) => acc + v, 0) / postYs.length;
      const clampedDtg = Math.max(0, Math.min(0.1 * maxDtgRate, -ols.slope));
      postBaselineDtg = clampedDtg;
      postBaselineAtPeak = meanY + clampedDtg * (meanX - peakTemp);
    }
  }

  const effectiveEndsetRate = Math.max(1e-12, maxDtgRate - postBaselineDtg);
  const rawEndset = peakTemp + Math.max(0, massAtPeak - postBaselineAtPeak) / effectiveEndsetRate;
  const T_endset = Math.max(peakTemp, Math.min(endPt.temperature, rawEndset));

  return { T_onset, T_endset };
}

/**
 * Segments a TGA curve into smoothed DTG (`-dm/dT`), multi-stage mass-loss steps
 * (`T_onset`, `T_max`, `T_endset`, `deltaMassPercent`), and `residualAshPercent`.
 */
export function analyzeTgaDtgCurve(
  rawPoints: readonly TgaDataPoint[],
  options?: TgaDtgOptions,
): TgaDtgAnalysisResult {
  const temperatureUnit = options?.temperatureUnit ?? 'C';
  const points = computeSmoothedDtg(rawPoints, options);
  const n = points.length;

  const dtgValues = points.map((p) => p.dtg);
  let globalMaxDtg = 0;
  for (const val of dtgValues) {
    if (val > globalMaxDtg) {
      globalMaxDtg = val;
    }
  }

  const minPeakDtgRate = options?.minPeakDtgRate ?? Math.max(0.005, 0.03 * globalMaxDtg);
  const minProminence = options?.minPeakProminence ?? Math.max(0.003, 0.02 * globalMaxDtg);
  const minPeakSeparationTemp = options?.minPeakSeparationTemp ?? 8;
  const minStepMassLossPercent = options?.minStepMassLossPercent ?? 0.5;

  // Locate discrete interior/plateau maxima of DTG
  const rawCandidatePeaks: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const curr = dtgValues[i]!;
    if (curr < minPeakDtgRate) {
      continue;
    }
    if (curr >= dtgValues[i - 1]! && curr >= dtgValues[i + 1]!) {
      if (curr > dtgValues[i - 1]! || curr > dtgValues[i + 1]!) {
        // Avoid double-adding flat tops: keep leftmost of an exact flat plateau
        if (rawCandidatePeaks.length > 0 && rawCandidatePeaks[rawCandidatePeaks.length - 1] === i - 1) {
          continue;
        }
        rawCandidatePeaks.push(i);
      }
    }
  }

  // Filter by exact 1D topographic prominence
  let peaks = rawCandidatePeaks.filter(
    (idx) => computeTopographicProminence(dtgValues, idx) >= minProminence,
  );

  // Enforce minimum temperature separation between adjacent surviving peaks (keep taller peak)
  if (peaks.length > 1) {
    const mergedPeaks: number[] = [];
    for (const idx of peaks) {
      const prev = mergedPeaks[mergedPeaks.length - 1];
      if (
        prev !== undefined &&
        points[idx]!.temperature - points[prev]!.temperature < minPeakSeparationTemp
      ) {
        if (dtgValues[idx]! > dtgValues[prev]!) {
          mergedPeaks[mergedPeaks.length - 1] = idx;
        }
      } else {
        mergedPeaks.push(idx);
      }
    }
    peaks = mergedPeaks;
  }

  const computeValleyBoundaries = (activePeaks: readonly number[]): number[] => {
    const boundaries = new Array<number>(activePeaks.length + 1);
    boundaries[0] = 0;
    for (let k = 0; k < activePeaks.length - 1; k++) {
      const leftPeak = activePeaks[k]!;
      const rightPeak = activePeaks[k + 1]!;
      let minIdx = leftPeak;
      let minVal = dtgValues[leftPeak]!;
      for (let i = leftPeak + 1; i <= rightPeak; i++) {
        if (dtgValues[i]! < minVal) {
          minVal = dtgValues[i]!;
          minIdx = i;
        }
      }
      boundaries[k + 1] = minIdx;
    }
    boundaries[activePeaks.length] = n - 1;
    return boundaries;
  };

  // Iteratively prune micro-steps whose mass loss is below minStepMassLossPercent while preserving mass balance
  while (peaks.length > 0) {
    const boundaries = computeValleyBoundaries(peaks);
    let weakestIdx = -1;
    let smallestLoss = Infinity;
    for (let k = 0; k < peaks.length; k++) {
      const loss =
        points[boundaries[k]!]!.smoothedMassPercent -
        points[boundaries[k + 1]!]!.smoothedMassPercent;
      if (loss < minStepMassLossPercent && loss < smallestLoss) {
        smallestLoss = loss;
        weakestIdx = k;
      }
    }
    if (weakestIdx === -1) {
      break;
    }
    peaks.splice(weakestIdx, 1);
  }

  const finalBoundaries = peaks.length > 0 ? computeValleyBoundaries(peaks) : [];
  const steps: TgaMassLossStep[] = [];

  for (let k = 0; k < peaks.length; k++) {
    const startIndex = finalBoundaries[k]!;
    const endIndex = finalBoundaries[k + 1]!;
    const peakIndex = peaks[k]!;

    const { peakTemp, maxDtgRate, massAtPeak } = refineDtgPeakParabola(points, peakIndex);
    const { T_onset, T_endset } = computeStepExtrapolatedOnsetEndset(
      points,
      startIndex,
      peakIndex,
      endIndex,
      peakTemp,
      maxDtgRate,
      massAtPeak,
    );

    const startMassPercent = points[startIndex]!.smoothedMassPercent;
    const endMassPercent = points[endIndex]!.smoothedMassPercent;
    const deltaMassPercent = Math.max(0, startMassPercent - endMassPercent);

    steps.push({
      stepNumber: k + 1,
      stepStartTemperature: points[startIndex]!.temperature,
      stepEndTemperature: points[endIndex]!.temperature,
      T_onset,
      T_max: peakTemp,
      T_endset,
      onsetTemperatureK: toKelvin(T_onset, temperatureUnit),
      peakTemperatureK: toKelvin(peakTemp, temperatureUnit),
      endsetTemperatureK: toKelvin(T_endset, temperatureUnit),
      maxDtgRatePercentPerK: maxDtgRate,
      startMassPercent,
      endMassPercent,
      deltaMassPercent,
      startIndex,
      peakIndex,
      endIndex,
    });
  }

  const initialMassPercent = points[0]!.smoothedMassPercent;
  const residualAshPercent = points[n - 1]!.smoothedMassPercent;
  const totalMassLossPercent = Math.max(0, initialMassPercent - residualAshPercent);

  return {
    temperatureUnit,
    points,
    steps,
    initialMassPercent,
    totalMassLossPercent,
    residualAshPercent,
  };
}

/**
 * Fits multi-heating-rate Kissinger non-isothermal activation energy (`E_a`) and
 * pre-exponential factor (`A`) via OLS regression of `ln(beta / T_p^2)` vs `1 / T_p`.
 *
 * Kissinger equation (Anal. Chem. 1957, 29, 1702):
 *   `ln(beta / T_p^2) = ln(A * R / E_a) - (E_a / R) * (1 / T_p)`
 */
export function fitKissingerActivationEnergy(
  inputs: readonly KissingerDataPointInput[],
): KissingerFitResult {
  if (inputs.length < 2) {
    throw new Error(
      `Kissinger analysis requires at least 2 heating-rate data points (received ${inputs.length}).`,
    );
  }

  const sorted = [...inputs].sort((a, b) => a.heatingRateKPerMin - b.heatingRateKPerMin);
  const xs: number[] = [];
  const ys: number[] = [];
  const tpKelvins: number[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i]!;
    if (!Number.isFinite(item.heatingRateKPerMin) || item.heatingRateKPerMin <= 0) {
      throw new Error(
        `Heating rate beta must be positive (received ${String(item.heatingRateKPerMin)} K/min).`,
      );
    }
    const unit = item.temperatureUnit ?? 'K';
    const tpK = toKelvin(item.peakTemperature, unit);
    if (!Number.isFinite(tpK) || tpK <= 0) {
      throw new Error(`Kissinger peak temperature must exceed 0 K (received ${String(tpK)} K).`);
    }

    tpKelvins.push(tpK);
    xs.push(1 / tpK);
    ys.push(Math.log(item.heatingRateKPerMin / (tpK * tpK)));
  }

  const ols = fitOrdinaryLeastSquares(xs, ys);
  const activationEnergyJPerMol = -ols.slope * R_GAS_J_MOL_K;
  if (activationEnergyJPerMol <= 0) {
    throw new Error(
      `Non-physical negative apparent Kissinger activation energy (${(activationEnergyJPerMol / 1000).toFixed(2)} kJ/mol): DTG peak temperature must increase with heating rate.`,
    );
  }

  const activationEnergyKjPerMol = activationEnergyJPerMol / 1000;
  const activationEnergyStdErrKjPerMol = (ols.slopeStdErr * R_GAS_J_MOL_K) / 1000;

  const eaOverR = -ols.slope;
  const lnPreExponentialPerMin = Math.log(eaOverR) + ols.intercept;
  const lnPreExponentialPerSecond = lnPreExponentialPerMin - Math.log(60);
  const preExponentialPerMin = Math.exp(lnPreExponentialPerMin);
  const preExponentialPerSecond = Math.exp(lnPreExponentialPerSecond);

  const points: KissingerFittedPoint[] = sorted.map((item, i) => ({
    heatingRateKPerMin: item.heatingRateKPerMin,
    peakTemperatureK: tpKelvins[i]!,
    invPeakTemperatureK: xs[i]!,
    lnBetaOverTpSquared: ys[i]!,
    fittedLnBetaOverTpSquared: ols.fittedY[i]!,
    residual: ys[i]! - ols.fittedY[i]!,
  }));

  return {
    activationEnergyKjPerMol,
    activationEnergyJPerMol,
    activationEnergyStdErrKjPerMol,
    preExponentialPerSecond,
    preExponentialPerMin,
    lnPreExponentialPerSecond,
    slopeK: ols.slope,
    intercept: ols.intercept,
    rSquared: ols.rSquared,
    points,
  };
}

/**
 * End-to-end multi-heating-rate TGA/DTG segmentation + Kissinger activation energy fitter.
 */
export function fitKissingerFromTgaCurves(
  runs: readonly MultiRateTgaRunInput[],
  options?: MultiRateKissingerOptions,
): KissingerFromCurvesResult {
  if (runs.length < 2) {
    throw new Error(
      `Multi-curve Kissinger fitting requires at least 2 TGA runs at different heating rates (received ${runs.length}).`,
    );
  }
  const targetStepNumber = options?.stepNumber ?? 1;
  if (!Number.isInteger(targetStepNumber) || targetStepNumber < 1) {
    throw new Error(`stepNumber must be a positive 1-based integer (received ${targetStepNumber}).`);
  }

  const sortedRuns = [...runs].sort((a, b) => a.heatingRateKPerMin - b.heatingRateKPerMin);
  const analyses: KissingerFromCurvesResult['analyses'] = [];
  const kissingerInputs: KissingerDataPointInput[] = [];

  for (const run of sortedRuns) {
    const analysis = analyzeTgaDtgCurve(run.curve, {
      ...options,
      temperatureUnit: run.temperatureUnit ?? options?.temperatureUnit ?? 'C',
    });
    const selectedStep = analysis.steps[targetStepNumber - 1];
    if (!selectedStep) {
      throw new Error(
        `TGA run at beta = ${run.heatingRateKPerMin} K/min segmented ${analysis.steps.length} step(s), so stepNumber ${targetStepNumber} does not exist.`,
      );
    }
    analyses.push({
      heatingRateKPerMin: run.heatingRateKPerMin,
      selectedStep,
      analysis,
    });
    kissingerInputs.push({
      heatingRateKPerMin: run.heatingRateKPerMin,
      peakTemperature: selectedStep.peakTemperatureK,
      temperatureUnit: 'K',
    });
  }

  return {
    kissinger: fitKissingerActivationEnergy(kissingerInputs),
    analyses,
  };
}

/**
 * Solves the exact first-order Kissinger peak temperature `T_p` (`K`) for given
 * `(E_a, A, beta)` via damped Newton-Raphson iteration on:
 *   `ln(beta / T_p^2) = ln(A_min * R / E_a) - E_a / (R * T_p)`
 */
export function solveKissingerPeakTemperatureK(params: {
  activationEnergyKjPerMol: number;
  preExponentialPerSecond: number;
  heatingRateKPerMin: number;
}): number {
  const { activationEnergyKjPerMol, preExponentialPerSecond, heatingRateKPerMin } = params;
  if (activationEnergyKjPerMol <= 0 || preExponentialPerSecond <= 0 || heatingRateKPerMin <= 0) {
    throw new Error('Activation energy, pre-exponential factor, and heating rate must all be > 0.');
  }

  const eaOverR = (activationEnergyKjPerMol * 1000) / R_GAS_J_MOL_K;
  const aPerMin = preExponentialPerSecond * 60;
  const cConst = Math.log((aPerMin * R_GAS_J_MOL_K) / (activationEnergyKjPerMol * 1000));

  // Initial asymptotic estimate assuming T_p ~ E_a / (R * ln(A_min / beta + e))
  let tp = Math.max(150, eaOverR / Math.max(4, Math.log(aPerMin / heatingRateKPerMin + Math.E)));

  for (let iter = 0; iter < 60; iter++) {
    // f(T_p) = ln(beta) - 2*ln(T_p) - cConst + (E_a / R) / T_p = 0
    const f = Math.log(heatingRateKPerMin) - 2 * Math.log(tp) - cConst + eaOverR / tp;
    if (Math.abs(f) < 1e-13) {
      break;
    }
    const df = -2 / tp - eaOverR / (tp * tp);
    const step = f / df;
    tp = Math.max(10, tp - step);
    if (Math.abs(step) < 1e-11 * tp) {
      break;
    }
  }

  return tp;
}

/**
 * Evaluates the ICTAC integral reaction model `g(alpha) = \int_0^\alpha d\alpha' / f(\alpha')`
 * for `alpha` in `(0, 1)`.
 */
export function evaluateCoatsRedfernG(
  alpha: number,
  mechanism: CoatsRedfernMechanism = 'F1',
  reactionOrder = 1,
): number {
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`Conversion degree alpha must lie strictly in (0, 1) (received ${String(alpha)}).`);
  }
  const oneMinus = 1 - alpha;

  switch (mechanism) {
    case 'F1':
      return -Math.log(oneMinus);
    case 'F2':
      return 1 / oneMinus - 1;
    case 'F3':
      return 0.5 * (1 / (oneMinus * oneMinus) - 1);
    case 'Fn': {
      if (!Number.isFinite(reactionOrder) || reactionOrder < 0) {
        throw new Error(`Reaction order n must be finite and >= 0 (received ${String(reactionOrder)}).`);
      }
      if (Math.abs(reactionOrder - 1) <= 1e-8) {
        return -Math.log(oneMinus);
      }
      return (1 - Math.pow(oneMinus, 1 - reactionOrder)) / (1 - reactionOrder);
    }
    case 'R2':
      return 1 - Math.sqrt(oneMinus);
    case 'R3':
      return 1 - Math.cbrt(oneMinus);
    case 'D1':
      return alpha * alpha;
    case 'D2':
      return oneMinus * Math.log(oneMinus) + alpha;
    case 'D3': {
      const term = 1 - Math.cbrt(oneMinus);
      return term * term;
    }
    case 'D4':
      return 1 - (2 / 3) * alpha - Math.pow(oneMinus, 2 / 3);
    case 'A2':
      return Math.sqrt(-Math.log(oneMinus));
    case 'A3':
      return Math.cbrt(-Math.log(oneMinus));
  }
}

/**
 * Fits single-curve Coats-Redfern apparent activation energy (`E_a`) and pre-exponential
 * factor (`A`) via OLS regression of `ln(g(alpha) / T^2)` vs `1 / T` (Nature 1964, 201, 68).
 */
export function fitCoatsRedfernActivationEnergy(
  input: CoatsRedfernCurveInput,
): CoatsRedfernFitResult {
  const temperatureUnit = input.temperatureUnit ?? 'C';
  const heatingRateKPerMin = input.heatingRateKPerMin ?? 10;
  if (!Number.isFinite(heatingRateKPerMin) || heatingRateKPerMin <= 0) {
    throw new Error(`Heating rate beta must be > 0 K/min (received ${String(heatingRateKPerMin)}).`);
  }

  const [alphaMin, alphaMax] = input.alphaRange ?? [0.1, 0.9];
  if (!(alphaMin > 0 && alphaMax < 1 && alphaMin < alphaMax)) {
    throw new Error(
      `alphaRange [${alphaMin}, ${alphaMax}] must satisfy 0 < alphaMin < alphaMax < 1.`,
    );
  }

  const effectiveOrder =
    input.mechanism === 'F2'
      ? 2
      : input.mechanism === 'F3'
        ? 3
        : (input.reactionOrder ?? 1);
  const mechanism: CoatsRedfernMechanism =
    input.mechanism ?? (Math.abs(effectiveOrder - 1) <= 1e-8 ? 'F1' : 'Fn');

  const rawAlphaPoints: Array<{ temperatureK: number; alpha: number }> = [];

  if (input.conversionPoints && input.conversionPoints.length > 0) {
    for (const pt of input.conversionPoints) {
      if (!Number.isFinite(pt.temperature) || !Number.isFinite(pt.alpha)) {
        continue;
      }
      if (
        input.temperatureWindow &&
        (pt.temperature < input.temperatureWindow[0] || pt.temperature > input.temperatureWindow[1])
      ) {
        continue;
      }
      if (pt.alpha >= alphaMin && pt.alpha <= alphaMax) {
        const temperatureK = toKelvin(pt.temperature, temperatureUnit);
        if (temperatureK > 0) {
          rawAlphaPoints.push({ temperatureK, alpha: pt.alpha });
        }
      }
    }
  } else if (input.curve && input.curve.length > 0) {
    let slice = [...input.curve].sort((a, b) => a.temperature - b.temperature);
    if (input.temperatureWindow) {
      const [tLow, tHigh] = input.temperatureWindow;
      slice = slice.filter((p) => p.temperature >= tLow && p.temperature <= tHigh);
    }
    if (slice.length < 3) {
      throw new Error(
        `Coats-Redfern curve window contains fewer than 3 data points (found ${slice.length}).`,
      );
    }

    const m0 = input.initialMass ?? slice[0]!.mass;
    const mf = input.finalMass ?? slice[slice.length - 1]!.mass;
    const totalLoss = m0 - mf;
    if (!Number.isFinite(totalLoss) || totalLoss <= 0) {
      throw new Error(
        `Coats-Redfern requires positive net mass loss m_0 > m_f (m_0=${m0}, m_f=${mf}).`,
      );
    }

    for (const pt of slice) {
      const alpha = (m0 - pt.mass) / totalLoss;
      if (alpha >= alphaMin && alpha <= alphaMax) {
        const temperatureK = toKelvin(pt.temperature, temperatureUnit);
        if (temperatureK > 0) {
          rawAlphaPoints.push({ temperatureK, alpha });
        }
      }
    }
  } else {
    throw new Error('Coats-Redfern requires either `curve` or `conversionPoints`.');
  }

  rawAlphaPoints.sort((a, b) => a.temperatureK - b.temperatureK);
  if (rawAlphaPoints.length < 3) {
    throw new Error(
      `Coats-Redfern requires at least 3 valid points within alpha in [${alphaMin}, ${alphaMax}] (found ${rawAlphaPoints.length}).`,
    );
  }

  const xs: number[] = [];
  const ys: number[] = [];
  const gValues: number[] = [];
  let sumTempK = 0;

  for (const pt of rawAlphaPoints) {
    const g = evaluateCoatsRedfernG(pt.alpha, mechanism, effectiveOrder);
    if (!Number.isFinite(g) || g <= 0) {
      throw new Error(`Invalid non-positive g(alpha) at alpha=${pt.alpha} for ${mechanism}.`);
    }
    gValues.push(g);
    xs.push(1 / pt.temperatureK);
    ys.push(Math.log(g / (pt.temperatureK * pt.temperatureK)));
    sumTempK += pt.temperatureK;
  }

  const meanTemperatureK = sumTempK / rawAlphaPoints.length;
  const ols = fitOrdinaryLeastSquares(xs, ys);
  const activationEnergyJPerMol = -ols.slope * R_GAS_J_MOL_K;
  if (activationEnergyJPerMol <= 0) {
    throw new Error(
      `Non-physical negative Coats-Redfern activation energy (${(activationEnergyJPerMol / 1000).toFixed(2)} kJ/mol).`,
    );
  }

  const activationEnergyKjPerMol = activationEnergyJPerMol / 1000;
  const activationEnergyStdErrKjPerMol = (ols.slopeStdErr * R_GAS_J_MOL_K) / 1000;

  const rawCorrection = 1 - (2 * R_GAS_J_MOL_K * meanTemperatureK) / activationEnergyJPerMol;
  const asymptoticCorrectionFactor = rawCorrection > 0.05 ? rawCorrection : 1;

  const preExponentialPerMin =
    ((heatingRateKPerMin * activationEnergyJPerMol) /
      (R_GAS_J_MOL_K * asymptoticCorrectionFactor)) *
    Math.exp(ols.intercept);
  const preExponentialPerSecond = preExponentialPerMin / 60;

  const points: CoatsRedfernFittedPoint[] = rawAlphaPoints.map((pt, i) => ({
    temperatureK: pt.temperatureK,
    alpha: pt.alpha,
    gAlpha: gValues[i]!,
    invTemperatureK: xs[i]!,
    lnGOverTSquared: ys[i]!,
    fittedLnGOverTSquared: ols.fittedY[i]!,
    residual: ys[i]! - ols.fittedY[i]!,
  }));

  return {
    mechanism,
    reactionOrder: effectiveOrder,
    activationEnergyKjPerMol,
    activationEnergyJPerMol,
    activationEnergyStdErrKjPerMol,
    preExponentialPerSecond,
    preExponentialPerMin,
    heatingRateKPerMin,
    meanTemperatureK,
    asymptoticCorrectionFactor,
    slopeK: ols.slope,
    intercept: ols.intercept,
    rSquared: ols.rSquared,
    points,
  };
}

/**
 * Screens multiple solid-state kinetic models (`g(alpha)`) on a single TGA conversion
 * step via Coats-Redfern regression and returns them ranked by descending `R^2`.
 */
export function screenCoatsRedfernMechanisms(
  input: Omit<CoatsRedfernCurveInput, 'mechanism' | 'reactionOrder'>,
  mechanisms: readonly CoatsRedfernMechanism[] = [
    'F1',
    'F2',
    'F3',
    'R2',
    'R3',
    'D1',
    'D2',
    'D3',
    'D4',
    'A2',
    'A3',
  ],
): CoatsRedfernFitResult[] {
  const results: CoatsRedfernFitResult[] = [];
  for (const mechanism of mechanisms) {
    results.push(fitCoatsRedfernActivationEnergy({ ...input, mechanism }));
  }
  results.sort((a, b) => b.rSquared - a.rSquared);
  return results;
}

/**
 * Simulates a deterministic non-isothermal multi-stage pyrolysis TGA curve by integrating
 * `d(alpha_k)/dT = (A_k / beta) * exp(-E_{a,k} / (R * T)) * (1 - alpha_k)^{n_k}`
 * via sub-stepped 4th-order Runge-Kutta (RK4).
 */
export function simulateNonIsothermalTgaCurve(params: PyrolysisSimulationParams): TgaDataPoint[] {
  const {
    startTemperature,
    endTemperature,
    temperatureStep,
    heatingRateKPerMin,
    stages,
  } = params;
  const temperatureUnit = params.temperatureUnit ?? 'C';
  const initialMassPercent = params.initialMassPercent ?? 100;

  if (endTemperature <= startTemperature || temperatureStep <= 0) {
    throw new Error('endTemperature must exceed startTemperature with temperatureStep > 0.');
  }
  if (heatingRateKPerMin <= 0) {
    throw new Error('heatingRateKPerMin must exceed 0.');
  }

  const numStages = stages.length;
  const alphas = new Array<number>(numStages).fill(0);
  const aPerMins = stages.map((s) => s.preExponentialPerSecond * 60);
  const eaOverRs = stages.map((s) => (s.activationEnergyKjPerMol * 1000) / R_GAS_J_MOL_K);
  const orders = stages.map((s) => s.reactionOrder ?? 1);

  const evalStageRate = (stageIdx: number, tempK: number, alphaVal: number): number => {
    const rem = Math.max(0, 1 - alphaVal);
    if (rem <= 0) {
      return 0;
    }
    const order = orders[stageIdx]!;
    const fAlpha = order === 1 ? rem : Math.pow(rem, order);
    return (aPerMins[stageIdx]! / heatingRateKPerMin) * Math.exp(-eaOverRs[stageIdx]! / tempK) * fAlpha;
  };

  const computeMass = (): number => {
    let lost = 0;
    for (let k = 0; k < numStages; k++) {
      lost += stages[k]!.massLossPercent * alphas[k]!;
    }
    return initialMassPercent - lost;
  };

  const out: TgaDataPoint[] = [];
  let currentTemp = startTemperature;
  out.push({
    temperature: currentTemp,
    mass: computeMass(),
    timeMin: 0,
  });

  const maxRkSubstepK = 0.25;
  const numGridSteps = Math.round((endTemperature - startTemperature) / temperatureStep);

  for (let step = 1; step <= numGridSteps; step++) {
    const nextTemp = Math.min(endTemperature, startTemperature + step * temperatureStep);
    const totalDt = nextTemp - currentTemp;
    const subSteps = Math.max(1, Math.ceil(totalDt / maxRkSubstepK));
    const h = totalDt / subSteps;

    let tSubK = toKelvin(currentTemp, temperatureUnit);
    for (let s = 0; s < subSteps; s++) {
      for (let k = 0; k < numStages; k++) {
        const a0 = alphas[k]!;
        if (a0 >= 1) {
          continue;
        }
        const k1 = evalStageRate(k, tSubK, a0);
        const k2 = evalStageRate(k, tSubK + 0.5 * h, Math.min(1, a0 + 0.5 * h * k1));
        const k3 = evalStageRate(k, tSubK + 0.5 * h, Math.min(1, a0 + 0.5 * h * k2));
        const k4 = evalStageRate(k, tSubK + h, Math.min(1, a0 + h * k3));
        alphas[k] = Math.min(1, Math.max(a0, a0 + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4)));
      }
      tSubK += h;
    }

    currentTemp = nextTemp;
    out.push({
      temperature: currentTemp,
      mass: computeMass(),
      timeMin: (currentTemp - startTemperature) / heatingRateKPerMin,
    });
  }

  return out;
}
