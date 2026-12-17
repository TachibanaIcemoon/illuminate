/**
 * UV-Vis Diffuse Reflectance Spectroscopy (DRS) Kubelka-Munk & Tauc Optical Band-Gap Fitter
 *
 * Implements deterministic analytical spectroscopy workflows for powder/thin-film DRS:
 * 1. Exact CODATA 2018 photon energy conversion: hv (eV) = hc / lambda (nm).
 * 2. Kubelka-Munk remission transformation: F(R_inf) = (1 - R)^2 / (2R) = K / S,
 *    plus exact cancellation-free inverse reflectance recovery.
 * 3. Tauc / Davis-Mott coordinate transformation: Y(hv) = (F(R) * hv)^(1 / gamma)
 *    for direct allowed (gamma = 0.5 -> exponent 2), indirect allowed (gamma = 2 -> exponent 0.5),
 *    direct forbidden (gamma = 1.5 -> exponent 2/3), indirect forbidden (gamma = 3 -> exponent 1/3),
 *    or arbitrary custom gamma > 0.
 * 4. Automated steepest linear inflection tangent detection via centered sliding-window OLS
 *    with active-absorption d(ln F)/d(ln hv) gating (eliminating high-energy flat-%R saturation artifacts).
 * 5. Baseline offset correction via:
 *    - Makula et al. (J. Phys. Chem. Lett. 2018, 9, 6814-6817) sub-bandgap linear baseline intersection
 *      on the Tauc plot (with automatic Urbach-tail outlier trimming), or
 *    - Pre-edge Kubelka-Munk remission offset subtraction F_corr(R) = max(0, F(R) - F_base).
 * 6. Deterministic standalone publication-grade <svg> Tauc plot rendering.
 */

/** Exact SI / CODATA 2018 Planck constant h in J*s. */
export const PLANCK_CONSTANT_J_S = 6.62607015e-34;

/** Exact SI speed of light in vacuum c in m/s. */
export const SPEED_OF_LIGHT_M_S = 299792458;

/** Exact SI elementary charge e in C. */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Photon energy-wavelength product hc/e in eV*nm (~1239.8419843320026 eV*nm). */
export const HC_EV_NM: number =
  (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_S * 1e9) / ELEMENTARY_CHARGE_C;

export type ReflectanceUnit = 'percent' | 'fraction';

export type TaucTransitionType =
  | 'direct'
  | 'indirect'
  | 'direct-forbidden'
  | 'indirect-forbidden'
  | 'custom';

export type TaucBaselineMode = 'makula' | 'kubelka-munk-offset' | 'none';

export interface UvVisDrsPoint {
  /** Wavelength lambda in nanometers (nm, > 0). */
  wavelengthNm: number;
  /** Diffuse reflectance (%R in (0, 100] by default, or fractional R in (0, 1] when unit='fraction'). */
  reflectancePercent: number;
}

export interface KubelkaMunkOptions {
  /** Whether input reflectance is percentage (0..100, default) or fraction (0..1). */
  unit?: ReflectanceUnit;
  /**
   * When true, baseline calibration overshoot above 100% R (or > 1.0 fractional)
   * is clamped to 100% R (giving F(R) = 0) instead of throwing a RangeError.
   * Defaults to false.
   */
  clampOvershoot?: boolean;
}

export interface TaucProcessedPoint {
  wavelengthNm: number;
  photonEnergyEv: number;
  reflectancePercent: number;
  reflectanceFraction: number;
  kubelkaMunkFr: number;
  effectiveKubelkaMunkFr: number;
  taucY: number;
}

export interface LinearRegressionSummary {
  slope: number;
  intercept: number;
  rSquared: number;
  rmse: number;
  startIndex: number;
  endIndex: number;
  pointCount: number;
  windowStartEv: number;
  windowEndEv: number;
}

export interface TaucBaselineFitSummary {
  applied: boolean;
  mode: TaucBaselineMode;
  slope: number;
  intercept: number;
  rSquared: number;
  pointCount: number;
  startIndex: number;
  endIndex: number;
  frOffset: number;
  intersectionEv: number;
  intersectionY: number;
}

export interface TaucSvgOptions {
  width?: number;
  height?: number;
  title?: string;
  accentColor?: string;
}

export interface TaucFitOptions {
  /**
   * Electronic optical transition type:
   * - 'direct' -> gamma = 0.5 -> (F(R)*hv)^2 vs hv
   * - 'indirect' -> gamma = 2 -> (F(R)*hv)^(1/2) vs hv
   * - 'direct-forbidden' -> gamma = 1.5 -> (F(R)*hv)^(2/3) vs hv
   * - 'indirect-forbidden' -> gamma = 3 -> (F(R)*hv)^(1/3) vs hv
   * Defaults to 'indirect' unless `gamma` is explicitly supplied.
   */
  transition?: Exclude<TaucTransitionType, 'custom'>;
  /**
   * Explicit Tauc exponent denominator gamma in (F(R)*hv)^(1/gamma) = B*(hv - Eg).
   * Direct allowed = 0.5, indirect allowed = 2. Overrides `transition` if both are given.
   */
  gamma?: number;
  /** Unit of `reflectancePercent` field in input spectrum ('percent' default, or 'fraction'). */
  reflectanceUnit?: ReflectanceUnit;
  /** Clamp >100% R experimental white-standard overshoot to 100% R (F(R)=0). Defaults to false. */
  clampReflectanceOvershoot?: boolean;
  /**
   * Sub-bandgap baseline offset correction strategy:
   * - 'makula' (default): Makula et al. (JPCL 2018) intersection of steepest Tauc tangent
   *   with fitted sub-bandgap linear baseline on (F(R)*hv)^(1/gamma) vs hv.
   * - 'kubelka-munk-offset': subtracts sub-bandgap F(R) plateau prior to Tauc transformation.
   * - 'none': extrapolates steepest tangent directly to horizontal y = 0 axis.
   */
  baselineMode?: TaucBaselineMode;
  /** Optional photon-energy search bounds [minEv, maxEv] to restrict edge fitting. */
  energyRangeEv?: readonly [number, number];
  /** Minimum number of data points in candidate linear tangent window. */
  minWindowPoints?: number;
  /** Maximum number of data points in candidate linear tangent window. */
  maxWindowPoints?: number;
  /** Minimum photon-energy span (eV) for candidate linear tangent window. */
  minWindowSpanEv?: number;
  /** Preferred minimum R^2 linearity threshold for steepest tangent search (default 0.99, auto-relaxes if needed). */
  minRSquared?: number;
  /** Optional SVG rendering configuration. */
  svgOptions?: TaucSvgOptions;
}

export interface TaucBandGapResult {
  /** Baseline-corrected optical band-gap energy Eg in eV. */
  bandGapEv: number;
  /** Optical absorption edge wavelength lambda_edge = hc / Eg in nm. */
  absorptionEdgeNm: number;
  /** Uncorrected x-axis intercept (-intercept / slope at Y = 0) in eV. */
  uncorrectedBandGapEv: number;
  /** Uncorrected absorption edge wavelength hc / Eg_uncorrected in nm. */
  uncorrectedAbsorptionEdgeNm: number;
  /** Transition exponent parameter gamma in (F(R)*hv)^(1/gamma) vs hv (0.5 direct, 2 indirect). */
  gamma: number;
  /** Ordinate power 1 / gamma (2 for direct gamma=0.5, 0.5 for indirect gamma=2). */
  taucExponent: number;
  /** Resolved transition classification. */
  transitionType: TaucTransitionType;
  /** OLS summary of the steepest linear inflection tangent on the absorption edge. */
  tangentFit: LinearRegressionSummary;
  /** Sub-bandgap baseline offset correction summary. */
  baselineFit: TaucBaselineFitSummary;
  /** R^2 linearity across the broad 15%..85% central F(R) absorption rise. */
  broadEdgeRSquared: number;
  /** Energy-sorted Kubelka-Munk and Tauc coordinate array. */
  taucPoints: TaucProcessedPoint[];
  /** Publication-grade standalone <svg> Tauc plot with tangent, baseline, and Eg readout. */
  svg: string;
}

export interface DualTaucComparisonResult {
  direct: TaucBandGapResult;
  indirect: TaucBandGapResult;
  /** Transition showing superior global + inflection linearity across the fundamental absorption rise. */
  preferredTransition: 'direct' | 'indirect';
  directLinearityScore: number;
  indirectLinearityScore: number;
}

/**
 * Converts wavelength in nanometers (nm) to photon energy hv in electron-volts (eV).
 */
export function wavelengthNmToEv(wavelengthNm: number): number {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0) {
    throw new RangeError(`Wavelength must be a finite positive number in nm; received ${wavelengthNm}.`);
  }
  return HC_EV_NM / wavelengthNm;
}

/**
 * Converts photon energy hv in electron-volts (eV) to wavelength in nanometers (nm).
 */
export function photonEvToWavelengthNm(photonEnergyEv: number): number {
  if (!Number.isFinite(photonEnergyEv) || photonEnergyEv <= 0) {
    throw new RangeError(
      `Photon energy must be a finite positive number in eV; received ${photonEnergyEv}.`
    );
  }
  return HC_EV_NM / photonEnergyEv;
}

/**
 * Computes the Kubelka-Munk remission function F(R_inf) = (1 - R)^2 / (2R) = K / S
 * from percent diffuse reflectance (%R in (0, 100]) or fractional reflectance (R in (0, 1]).
 */
export function kubelkaMunkFromReflectance(
  reflectance: number,
  options: KubelkaMunkOptions = {}
): number {
  if (!Number.isFinite(reflectance)) {
    throw new RangeError(`Reflectance must be a finite number; received ${reflectance}.`);
  }
  const unit = options.unit ?? 'percent';
  const clampOvershoot = options.clampOvershoot ?? false;
  let rFraction = unit === 'percent' ? reflectance / 100 : reflectance;

  if (rFraction <= 0) {
    throw new RangeError(
      `Diffuse reflectance must be strictly positive (> 0); received ${reflectance} (${unit}).`
    );
  }
  if (rFraction > 1) {
    if (clampOvershoot) {
      rFraction = 1;
    } else {
      const limitLabel = unit === 'percent' ? '100%' : '1.0';
      throw new RangeError(
        `Diffuse reflectance cannot exceed ${limitLabel} without clampOvershoot=true; received ${reflectance}.`
      );
    }
  }

  const oneMinusR = 1 - rFraction;
  return (oneMinusR * oneMinusR) / (2 * rFraction);
}

/**
 * Inverse Kubelka-Munk transformation: recovers diffuse reflectance (%R or fractional R)
 * from F(R) >= 0 via exact cancellation-free root R = 1 / ((1 + F) + sqrt(F^2 + 2F)).
 */
export function reflectanceFromKubelkaMunk(
  kubelkaMunkFr: number,
  unit: ReflectanceUnit = 'percent'
): number {
  if (!Number.isFinite(kubelkaMunkFr) || kubelkaMunkFr < 0) {
    throw new RangeError(
      `Kubelka-Munk F(R) must be a finite non-negative number; received ${kubelkaMunkFr}.`
    );
  }
  const rFraction =
    1 / (1 + kubelkaMunkFr + Math.sqrt(kubelkaMunkFr * kubelkaMunkFr + 2 * kubelkaMunkFr));
  return unit === 'percent' ? rFraction * 100 : rFraction;
}

function resolveTransitionAndGamma(options: TaucFitOptions): {
  gamma: number;
  transitionType: TaucTransitionType;
} {
  if (options.gamma !== undefined) {
    const g = options.gamma;
    if (!Number.isFinite(g) || g <= 0) {
      throw new RangeError(`Tauc gamma must be a finite positive number; received ${g}.`);
    }
    if (Math.abs(g - 0.5) < 1e-12) {
      return { gamma: 0.5, transitionType: 'direct' };
    }
    if (Math.abs(g - 2) < 1e-12) {
      return { gamma: 2, transitionType: 'indirect' };
    }
    if (Math.abs(g - 1.5) < 1e-12) {
      return { gamma: 1.5, transitionType: 'direct-forbidden' };
    }
    if (Math.abs(g - 3) < 1e-12) {
      return { gamma: 3, transitionType: 'indirect-forbidden' };
    }
    return { gamma: g, transitionType: 'custom' };
  }

  const transition = options.transition ?? 'indirect';
  switch (transition) {
    case 'direct':
      return { gamma: 0.5, transitionType: 'direct' };
    case 'indirect':
      return { gamma: 2, transitionType: 'indirect' };
    case 'direct-forbidden':
      return { gamma: 1.5, transitionType: 'direct-forbidden' };
    case 'indirect-forbidden':
      return { gamma: 3, transitionType: 'indirect-forbidden' };
  }
}

interface ExactOlsResult {
  slope: number;
  intercept: number;
  rSquared: number;
  rmse: number;
}

/**
 * Numerically stable two-pass centered Ordinary Least Squares regression over slice [start..end].
 */
function computeExactSliceOls(
  xs: readonly number[],
  ys: readonly number[],
  start: number,
  end: number
): ExactOlsResult {
  const count = end - start + 1;
  if (count < 2) {
    return { slope: 0, intercept: ys[start] ?? 0, rSquared: 0, rmse: 0 };
  }

  let sumX = 0;
  let sumY = 0;
  for (let k = start; k <= end; k++) {
    sumX += xs[k]!;
    sumY += ys[k]!;
  }
  const meanX = sumX / count;
  const meanY = sumY / count;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let k = start; k <= end; k++) {
    const dx = xs[k]! - meanX;
    const dy = ys[k]! - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0) {
    return { slope: 0, intercept: meanY, rSquared: 0, rmse: 0 };
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let k = start; k <= end; k++) {
    const residual = ys[k]! - (slope * xs[k]! + intercept);
    ssRes += residual * residual;
  }

  const rSquared = syy <= 1e-30 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / syy));
  const rmse = Math.sqrt(ssRes / count);
  return { slope, intercept, rSquared, rmse };
}

interface RawSpectrumNode {
  wavelengthNm: number;
  photonEnergyEv: number;
  reflectancePercent: number;
  reflectanceFraction: number;
  kubelkaMunkFr: number;
}

function preprocessAndSortSpectrum(
  points: readonly UvVisDrsPoint[],
  unit: ReflectanceUnit,
  clampOvershoot: boolean,
  energyRangeEv?: readonly [number, number]
): RawSpectrumNode[] {
  if (!Array.isArray(points) || points.length < 4) {
    throw new RangeError(
      `At least 4 UV-Vis DRS points are required for Tauc band-gap fitting; received ${
        Array.isArray(points) ? points.length : 0
      }.`
    );
  }

  let minEv = -Infinity;
  let maxEv = Infinity;
  if (energyRangeEv !== undefined) {
    const [e0, e1] = energyRangeEv;
    if (!Number.isFinite(e0) || !Number.isFinite(e1) || e0 >= e1) {
      throw new RangeError(`Invalid energyRangeEv [${e0}, ${e1}]; expected finite minEv < maxEv.`);
    }
    minEv = e0;
    maxEv = e1;
  }

  const converted: RawSpectrumNode[] = [];
  for (const pt of points) {
    const photonEnergyEv = wavelengthNmToEv(pt.wavelengthNm);
    if (photonEnergyEv < minEv || photonEnergyEv > maxEv) {
      continue;
    }
    const kubelkaMunkFr = kubelkaMunkFromReflectance(pt.reflectancePercent, {
      unit,
      clampOvershoot,
    });
    let rFrac = unit === 'percent' ? pt.reflectancePercent / 100 : pt.reflectancePercent;
    if (clampOvershoot && rFrac > 1) {
      rFrac = 1;
    }
    converted.push({
      wavelengthNm: pt.wavelengthNm,
      photonEnergyEv,
      reflectancePercent: rFrac * 100,
      reflectanceFraction: rFrac,
      kubelkaMunkFr,
    });
  }

  if (converted.length < 4) {
    throw new RangeError(
      `Fewer than 4 UV-Vis DRS points remain within requested photon-energy range (${converted.length}).`
    );
  }

  // Sort strictly ascending in photon energy hv (descending in wavelength)
  converted.sort((a, b) => a.photonEnergyEv - b.photonEnergyEv);

  // Deduplicate virtually identical energies (within 1e-9 eV) by averaging reflectance & F(R)
  const merged: RawSpectrumNode[] = [];
  let idx = 0;
  while (idx < converted.length) {
    let end = idx;
    while (
      end + 1 < converted.length &&
      Math.abs(converted[end + 1]!.photonEnergyEv - converted[idx]!.photonEnergyEv) <= 1e-9
    ) {
      end++;
    }
    if (end === idx) {
      merged.push(converted[idx]!);
    } else {
      const count = end - idx + 1;
      let sumWavelength = 0;
      let sumEv = 0;
      let sumRFrac = 0;
      for (let k = idx; k <= end; k++) {
        sumWavelength += converted[k]!.wavelengthNm;
        sumEv += converted[k]!.photonEnergyEv;
        sumRFrac += converted[k]!.reflectanceFraction;
      }
      const meanRFrac = sumRFrac / count;
      merged.push({
        wavelengthNm: sumWavelength / count,
        photonEnergyEv: sumEv / count,
        reflectancePercent: meanRFrac * 100,
        reflectanceFraction: meanRFrac,
        kubelkaMunkFr: ((1 - meanRFrac) * (1 - meanRFrac)) / (2 * meanRFrac),
      });
    }
    idx = end + 1;
  }

  if (merged.length < 4) {
    throw new RangeError(
      `At least 4 distinct wavelength/energy points are required; found ${merged.length}.`
    );
  }

  return merged;
}

/**
 * Estimates low-energy Kubelka-Munk F(R) background offset from the sub-bandgap plateau.
 */
function detectKubelkaMunkPreEdgeOffset(nodes: readonly RawSpectrumNode[]): {
  frOffset: number;
  startIndex: number;
  endIndex: number;
} {
  const n = nodes.length;
  let minFr = Infinity;
  let maxFr = -Infinity;
  for (const node of nodes) {
    if (node.kubelkaMunkFr < minFr) minFr = node.kubelkaMunkFr;
    if (node.kubelkaMunkFr > maxFr) maxFr = node.kubelkaMunkFr;
  }
  const frSpan = maxFr - minFr;
  if (frSpan <= 1e-15) {
    return { frOffset: 0, startIndex: 0, endIndex: 0 };
  }

  // Collect contiguous low-energy points staying within 2% of total F(R) rise above minimum
  const plateauThreshold = minFr + 0.02 * frSpan;
  let endIndex = 0;
  while (endIndex + 1 < n && nodes[endIndex + 1]!.kubelkaMunkFr <= plateauThreshold) {
    endIndex++;
  }

  if (endIndex < 1) {
    // Fallback to minimum observed at low-energy third of spectrum
    const lowCount = Math.max(1, Math.floor(n * 0.25));
    let lowMin = Infinity;
    let lowIdx = 0;
    for (let i = 0; i < lowCount; i++) {
      if (nodes[i]!.kubelkaMunkFr < lowMin) {
        lowMin = nodes[i]!.kubelkaMunkFr;
        lowIdx = i;
      }
    }
    return { frOffset: lowMin, startIndex: lowIdx, endIndex: lowIdx };
  }

  let sumFr = 0;
  for (let i = 0; i <= endIndex; i++) {
    sumFr += nodes[i]!.kubelkaMunkFr;
  }
  return {
    frOffset: sumFr / (endIndex + 1),
    startIndex: 0,
    endIndex,
  };
}

interface CandidateTangentWindow {
  startIndex: number;
  endIndex: number;
  slope: number;
  intercept: number;
  rSquared: number;
}

/**
 * Automatically finds the steepest linear inflection tangent window on (F(R)*hv)^(1/gamma) vs hv.
 * Uses centered prefix-sum OLS across all valid multi-point spans with active F(R) log-derivative
 * gating to reject post-edge flat-%R saturation artifacts.
 */
function findSteepestLinearTangentWindow(
  xs: readonly number[],
  ys: readonly number[],
  frs: readonly number[],
  options: TaucFitOptions
): LinearRegressionSummary {
  const n = xs.length;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    if (ys[i]! < minY) minY = ys[i]!;
    if (ys[i]! > maxY) maxY = ys[i]!;
  }
  const deltaY = maxY - minY;
  if (deltaY <= 1e-15) {
    throw new Error(
      'Unable to fit Tauc optical band gap: reflectance spectrum is flat with no absorption edge.'
    );
  }

  const totalEnergySpan = xs[n - 1]! - xs[0]!;
  const defaultMinPts = n < 6 ? Math.max(3, n - 1) : Math.max(4, Math.min(7, Math.floor(n * 0.08)));
  const minPts = Math.max(2, Math.min(n, options.minWindowPoints ?? defaultMinPts));
  const maxPts = Math.max(
    minPts,
    Math.min(n, options.maxWindowPoints ?? Math.max(minPts + 3, Math.floor(n * 0.78)))
  );
  const minSpanEv =
    options.minWindowSpanEv ??
    (n <= 6 ? 0 : Math.min(0.1, 0.07 * totalEnergySpan));

  // Centered prefix sums prevent catastrophic cancellation in variance/covariance
  let meanXGlobal = 0;
  let meanYGlobal = 0;
  for (let i = 0; i < n; i++) {
    meanXGlobal += xs[i]!;
    meanYGlobal += ys[i]!;
  }
  meanXGlobal /= n;
  meanYGlobal /= n;

  const prefX = new Float64Array(n + 1);
  const prefY = new Float64Array(n + 1);
  const prefXX = new Float64Array(n + 1);
  const prefYY = new Float64Array(n + 1);
  const prefXY = new Float64Array(n + 1);

  for (let i = 0; i < n; i++) {
    const cx = xs[i]! - meanXGlobal;
    const cy = ys[i]! - meanYGlobal;
    prefX[i + 1] = prefX[i]! + cx;
    prefY[i + 1] = prefY[i]! + cy;
    prefXX[i + 1] = prefXX[i]! + cx * cx;
    prefYY[i + 1] = prefYY[i]! + cy * cy;
    prefXY[i + 1] = prefXY[i]! + cx * cy;
  }

  const collectCandidates = (requireActiveFrRise: boolean): CandidateTangentWindow[] => {
    const list: CandidateTangentWindow[] = [];
    for (let i = 0; i < n; i++) {
      const jMin = i + minPts - 1;
      const jMax = Math.min(n - 1, i + maxPts - 1);
      for (let j = jMin; j <= jMax; j++) {
        const spanEv = xs[j]! - xs[i]!;
        if (spanEv < minSpanEv) continue;

        const riseY = ys[j]! - ys[i]!;
        if (riseY < 0.05 * deltaY) continue;

        if (requireActiveFrRise) {
          if (frs[j]! <= frs[i]!) continue;
          const fStart = Math.max(frs[i]!, 1e-12);
          const fEnd = Math.max(frs[j]!, 1e-12);
          const logDeriv = Math.log(fEnd / fStart) / Math.log(xs[j]! / xs[i]!);
          if (logDeriv <= 0.15) continue;
        }

        const count = j - i + 1;
        const sx = prefX[j + 1]! - prefX[i]!;
        const sy = prefY[j + 1]! - prefY[i]!;
        const sxx = prefXX[j + 1]! - prefXX[i]! - (sx * sx) / count;
        const syy = prefYY[j + 1]! - prefYY[i]! - (sy * sy) / count;
        if (sxx <= 1e-24 || syy <= 1e-24) continue;

        const sxy = prefXY[j + 1]! - prefXY[i]! - (sx * sy) / count;
        if (sxy <= 0) continue;

        const slope = sxy / sxx;
        const meanWinX = meanXGlobal + sx / count;
        const meanWinY = meanYGlobal + sy / count;
        const intercept = meanWinY - slope * meanWinX;
        const xIntercept = -intercept / slope;

        // Physical band-gap intercept must be positive and below upper window energy
        if (xIntercept <= 0.02 || xIntercept >= xs[j]!) continue;

        const rSquared = Math.max(0, Math.min(1, (sxy * sxy) / (sxx * syy)));
        list.push({
          startIndex: i,
          endIndex: j,
          slope,
          intercept,
          rSquared,
        });
      }
    }
    return list;
  };

  let candidates = collectCandidates(true);
  if (candidates.length === 0) {
    candidates = collectCandidates(false);
  }
  if (candidates.length === 0) {
    throw new Error(
      'Unable to locate a valid positive-slope optical absorption edge in the UV-Vis DRS spectrum.'
    );
  }

  const targetR2 = options.minRSquared ?? 0.99;
  const r2Tiers = [targetR2, 0.975, 0.95, 0.9, 0.8, 0.0];
  let pool: CandidateTangentWindow[] = [];
  for (const tier of r2Tiers) {
    pool = candidates.filter((c) => c.rSquared >= tier);
    if (pool.length > 0) break;
  }

  let bestWindow = pool[0]!;
  let bestScore = -Infinity;
  const spanRef = Math.max(0.15, Math.min(0.4, 0.25 * totalEnergySpan));

  for (const cand of pool) {
    const spanEv = xs[cand.endIndex]! - xs[cand.startIndex]!;
    const r2Weight = cand.rSquared * cand.rSquared * cand.rSquared * cand.rSquared;
    const spanBonus = 1 + 0.04 * Math.min(1, spanEv / spanRef);
    const score = cand.slope * r2Weight * spanBonus;
    if (score > bestScore) {
      bestScore = score;
      bestWindow = cand;
    }
  }

  const exact = computeExactSliceOls(xs, ys, bestWindow.startIndex, bestWindow.endIndex);
  return {
    slope: exact.slope,
    intercept: exact.intercept,
    rSquared: exact.rSquared,
    rmse: exact.rmse,
    startIndex: bestWindow.startIndex,
    endIndex: bestWindow.endIndex,
    pointCount: bestWindow.endIndex - bestWindow.startIndex + 1,
    windowStartEv: xs[bestWindow.startIndex]!,
    windowEndEv: xs[bestWindow.endIndex]!,
  };
}

/**
 * Fits the sub-bandgap linear baseline on the Tauc plot below the fundamental absorption onset
 * (Makula et al., J. Phys. Chem. Lett. 2018, 9, 6814-6817) with Urbach-knee outlier trimming.
 */
function fitMakulaSubBandgapBaseline(
  xs: readonly number[],
  ys: readonly number[],
  tangentFit: LinearRegressionSummary
): TaucBaselineFitSummary {
  const rawEg = -tangentFit.intercept / tangentFit.slope;
  const edgeStartIdx = tangentFit.startIndex;

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < ys.length; i++) {
    if (ys[i]! < minY) minY = ys[i]!;
    if (ys[i]! > maxY) maxY = ys[i]!;
  }

  if (edgeStartIdx < 2) {
    // Insufficient pre-edge points: check if single lowest-energy point shows flat offset
    const y0 = ys[0]!;
    if (edgeStartIdx === 1 && y0 > 0.02 * maxY && y0 < ys[edgeStartIdx]!) {
      const intersectionEv = (y0 - tangentFit.intercept) / tangentFit.slope;
      return {
        applied: true,
        mode: 'makula',
        slope: 0,
        intercept: y0,
        rSquared: 1,
        pointCount: 1,
        startIndex: 0,
        endIndex: 0,
        frOffset: 0,
        intersectionEv,
        intersectionY: y0,
      };
    }
    return {
      applied: false,
      mode: 'makula',
      slope: 0,
      intercept: 0,
      rSquared: 1,
      pointCount: 0,
      startIndex: 0,
      endIndex: 0,
      frOffset: 0,
      intersectionEv: rawEg,
      intersectionY: 0,
    };
  }

  const deltaY = maxY - minY;
  const maxBaselineLocalSlope = 0.16 * tangentFit.slope;

  // Step 1: Walk forward from lowest energy hv_0 while local slope stays well below edge slope
  let preOnsetEnd = 0;
  for (let k = 0; k < edgeStartIdx; k++) {
    const localSlope = (ys[k + 1]! - ys[k]!) / (xs[k + 1]! - xs[k]!);
    if (localSlope > maxBaselineLocalSlope) {
      break;
    }
    preOnsetEnd = k + 1;
  }
  preOnsetEnd = Math.min(preOnsetEnd, edgeStartIdx - 1);

  if (preOnsetEnd < 1) {
    return {
      applied: false,
      mode: 'makula',
      slope: 0,
      intercept: 0,
      rSquared: 1,
      pointCount: 0,
      startIndex: 0,
      endIndex: 0,
      frOffset: 0,
      intersectionEv: rawEg,
      intersectionY: 0,
    };
  }

  // Step 2: Trim upward-curving Urbach-tail points at the upper end of [0..preOnsetEnd]
  let finalBaselineEnd = preOnsetEnd;
  if (preOnsetEnd >= 4) {
    const anchorEnd = Math.max(2, Math.floor(preOnsetEnd * 0.6));
    const anchorOls = computeExactSliceOls(xs, ys, 0, anchorEnd);
    const residualTol = Math.max(3.5 * anchorOls.rmse, 0.0025 * deltaY, 1e-10);
    let trimmedEnd = anchorEnd;
    for (let k = anchorEnd + 1; k <= preOnsetEnd; k++) {
      const predicted = anchorOls.slope * xs[k]! + anchorOls.intercept;
      if (ys[k]! - predicted > residualTol) {
        break;
      }
      trimmedEnd = k;
    }
    finalBaselineEnd = trimmedEnd;
  }

  const baseOls = computeExactSliceOls(xs, ys, 0, finalBaselineEnd);

  // Guard against unphysical baseline slope >= tangent slope or negative intersection ordinate
  if (baseOls.slope >= 0.65 * tangentFit.slope) {
    return {
      applied: false,
      mode: 'makula',
      slope: 0,
      intercept: 0,
      rSquared: 1,
      pointCount: 0,
      startIndex: 0,
      endIndex: 0,
      frOffset: 0,
      intersectionEv: rawEg,
      intersectionY: 0,
    };
  }

  let baseSlope = baseOls.slope;
  let baseIntercept = baseOls.intercept;
  let intersectionEv = (baseIntercept - tangentFit.intercept) / (tangentFit.slope - baseSlope);
  let intersectionY = tangentFit.slope * intersectionEv + tangentFit.intercept;

  // Since (F(R)*hv)^(1/gamma) >= 0 physically, clamp slightly negative noisy baseline extrapolation
  if (intersectionY < 0) {
    let sumY = 0;
    for (let k = 0; k <= finalBaselineEnd; k++) {
      sumY += ys[k]!;
    }
    const meanBaseY = Math.max(0, sumY / (finalBaselineEnd + 1));
    baseSlope = 0;
    baseIntercept = meanBaseY;
    intersectionEv = (baseIntercept - tangentFit.intercept) / tangentFit.slope;
    intersectionY = meanBaseY;
  }

  return {
    applied: true,
    mode: 'makula',
    slope: baseSlope,
    intercept: baseIntercept,
    rSquared: baseOls.rSquared,
    pointCount: finalBaselineEnd + 1,
    startIndex: 0,
    endIndex: finalBaselineEnd,
    frOffset: 0,
    intersectionEv,
    intersectionY,
  };
}

/**
 * Evaluates R^2 linearity of Y(hv) across the central 15%..85% rise of effective F(R)
 * up to the initial absorption peak/saturation knee, enabling direct vs indirect discrimination.
 */
function computeBroadAbsorptionRiseRSquared(
  xs: readonly number[],
  ys: readonly number[],
  effectiveFrs: readonly number[],
  tangentFit: LinearRegressionSummary
): number {
  const n = xs.length;
  let baseFr = effectiveFrs[0]!;
  for (let i = 0; i <= tangentFit.startIndex; i++) {
    if (effectiveFrs[i]! < baseFr) baseFr = effectiveFrs[i]!;
  }

  // Locate first absorption-edge peak / saturation shoulder from tangentFit.startIndex onward
  let peakFr = effectiveFrs[tangentFit.endIndex]!;
  for (let i = tangentFit.startIndex; i < n; i++) {
    const cur = effectiveFrs[i]!;
    if (cur > peakFr) {
      peakFr = cur;
    } else if (i > tangentFit.endIndex && cur < 0.94 * peakFr) {
      break;
    }
  }

  const frRise = peakFr - baseFr;
  if (frRise <= 1e-15) {
    return tangentFit.rSquared;
  }

  const lowThresh = baseFr + 0.15 * frRise;
  const highThresh = baseFr + 0.85 * frRise;

  let startIdx = -1;
  let endIdx = -1;
  for (let i = 0; i < n; i++) {
    const f = effectiveFrs[i]!;
    if (startIdx === -1 && f >= lowThresh) {
      startIdx = i;
    }
    if (startIdx !== -1) {
      if (f <= highThresh) {
        endIdx = i;
      } else {
        break;
      }
    }
  }

  if (startIdx === -1 || endIdx - startIdx + 1 < 4) {
    return tangentFit.rSquared;
  }

  return computeExactSliceOls(xs, ys, startIdx, endIdx).rSquared;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatExponentLabel(gamma: number): string {
  if (Math.abs(gamma - 0.5) < 1e-9) return '2';
  if (Math.abs(gamma - 2) < 1e-9) return '1/2';
  if (Math.abs(gamma - 1.5) < 1e-9) return '2/3';
  if (Math.abs(gamma - 3) < 1e-9) return '1/3';
  return (1 / gamma).toFixed(3);
}

/**
 * Generates a deterministic, standalone `<svg>` Tauc plot showing the transformed `(F(R)*hv)^(1/gamma)`
 * curve, highlighted linear inflection window, extrapolated tangent, sub-bandgap baseline line,
 * and baseline-corrected optical band-gap intersection marker `(Eg, Y_intersect)`.
 */
export function renderTaucPlotSvg(
  result: Omit<TaucBandGapResult, 'svg'>,
  options: TaucSvgOptions = {}
): string {
  const width = Math.max(320, Math.round(options.width ?? 680));
  const height = Math.max(240, Math.round(options.height ?? 440));
  const accentColor = options.accentColor ?? '#2563eb';

  const padLeft = 76;
  const padRight = 28;
  const padTop = 44;
  const padBottom = 56;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const pts = result.taucPoints;
  let xMin = pts[0]!.photonEnergyEv;
  let xMax = pts[pts.length - 1]!.photonEnergyEv;
  if (result.bandGapEv < xMin) xMin = result.bandGapEv;
  if (result.bandGapEv > xMax) xMax = result.bandGapEv;
  const xPad = Math.max(0.05, 0.04 * (xMax - xMin));
  xMin = Math.max(0, xMin - xPad);
  xMax = xMax + xPad;

  let yMax = 0;
  for (const p of pts) {
    if (p.taucY > yMax) yMax = p.taucY;
  }
  yMax = yMax > 0 ? yMax * 1.08 : 1;
  const yMin = 0;

  const mapX = (ev: number): number => padLeft + ((ev - xMin) / (xMax - xMin)) * plotW;
  const mapY = (y: number): number => padTop + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  const expLabel = formatExponentLabel(result.gamma);
  const transitionLabel =
    result.transitionType === 'direct'
      ? 'Direct Allowed (gamma = 0.5)'
      : result.transitionType === 'indirect'
        ? 'Indirect Allowed (gamma = 2)'
        : `${result.transitionType} (gamma = ${result.gamma})`;
  const title =
    options.title ??
    `UV-Vis DRS Tauc Plot — ${transitionLabel} | Eg = ${result.bandGapEv.toFixed(3)} eV (${result.absorptionEdgeNm.toFixed(1)} nm)`;

  // Grid & axis ticks (5 intervals)
  const tickCount = 5;
  const gridElements: string[] = [];
  for (let t = 0; t <= tickCount; t++) {
    const frac = t / tickCount;
    const xv = xMin + frac * (xMax - xMin);
    const px = mapX(xv);
    gridElements.push(
      `<line x1="${px.toFixed(2)}" y1="${padTop}" x2="${px.toFixed(2)}" y2="${(padTop + plotH).toFixed(2)}" stroke="#e2e8f0" stroke-width="1"/>`,
      `<text x="${px.toFixed(2)}" y="${(padTop + plotH + 18).toFixed(2)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${xv.toFixed(2)}</text>`
    );

    const yv = yMin + frac * (yMax - yMin);
    const py = mapY(yv);
    const yLabel = yMax >= 10 ? yv.toFixed(1) : yMax >= 1 ? yv.toFixed(2) : yv.toExponential(1);
    gridElements.push(
      `<line x1="${padLeft}" y1="${py.toFixed(2)}" x2="${(padLeft + plotW).toFixed(2)}" y2="${py.toFixed(2)}" stroke="#e2e8f0" stroke-width="1"/>`,
      `<text x="${(padLeft - 8).toFixed(2)}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${yLabel}</text>`
    );
  }

  // Tauc spectrum polyline
  const curveCoords = pts
    .map((p) => `${mapX(p.photonEnergyEv).toFixed(2)},${mapY(p.taucY).toFixed(2)}`)
    .join(' ');

  // Selected steepest linear inflection window polyline
  const edgePts = pts.slice(result.tangentFit.startIndex, result.tangentFit.endIndex + 1);
  const edgeCoords = edgePts
    .map((p) => `${mapX(p.photonEnergyEv).toFixed(2)},${mapY(p.taucY).toFixed(2)}`)
    .join(' ');

  // Tangent line segment from intersection up through windowEndEv
  const tanStartX = Math.min(result.bandGapEv, result.tangentFit.windowStartEv);
  const tanEndX = Math.min(xMax, result.tangentFit.windowEndEv + 0.08 * (xMax - xMin));
  const clampTanX0 = Math.max(xMin, tanStartX);
  const tanY0 = Math.max(0, result.tangentFit.slope * clampTanX0 + result.tangentFit.intercept);
  const rawTanY1 = result.tangentFit.slope * tanEndX + result.tangentFit.intercept;
  const clampTanX1 =
    rawTanY1 > yMax
      ? (yMax - result.tangentFit.intercept) / result.tangentFit.slope
      : tanEndX;
  const tanY1 = Math.min(yMax, Math.max(0, result.tangentFit.slope * clampTanX1 + result.tangentFit.intercept));

  // Sub-bandgap baseline line (when Makula baseline correction is active)
  let baselineSvg = '';
  if (result.baselineFit.applied && result.baselineFit.mode === 'makula') {
    const bx0 = xMin;
    const bx1 = Math.min(
      xMax,
      Math.max(result.bandGapEv + 0.12 * (xMax - xMin), result.tangentFit.windowStartEv)
    );
    const by0 = Math.max(0, Math.min(yMax, result.baselineFit.slope * bx0 + result.baselineFit.intercept));
    const by1 = Math.max(0, Math.min(yMax, result.baselineFit.slope * bx1 + result.baselineFit.intercept));
    baselineSvg = `<line class="tauc-baseline" x1="${mapX(bx0).toFixed(2)}" y1="${mapY(by0).toFixed(2)}" x2="${mapX(bx1).toFixed(2)}" y2="${mapY(by1).toFixed(2)}" stroke="#059669" stroke-width="1.75" stroke-dasharray="5,4"/>`;
  }

  const egPx = mapX(result.bandGapEv);
  const egPy = mapY(Math.max(0, result.baselineFit.intersectionY));
  const zeroPy = mapY(0);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
    `  <text x="${(width / 2).toFixed(2)}" y="24" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0f172a">${escapeXml(title)}</text>`,
    `  <g class="tauc-grid">${gridElements.join('')}</g>`,
    `  <rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" fill="none" stroke="#334155" stroke-width="1.25"/>`,
    `  <polyline class="tauc-curve" fill="none" stroke="${escapeXml(accentColor)}" stroke-width="2" points="${curveCoords}"/>`,
    `  <polyline class="tauc-linear-window" fill="none" stroke="#dc2626" stroke-width="3.25" points="${edgeCoords}"/>`,
    baselineSvg ? `  ${baselineSvg}` : '',
    `  <line class="tauc-tangent" x1="${mapX(clampTanX0).toFixed(2)}" y1="${mapY(tanY0).toFixed(2)}" x2="${mapX(clampTanX1).toFixed(2)}" y2="${mapY(tanY1).toFixed(2)}" stroke="#dc2626" stroke-width="1.75" stroke-dasharray="6,4"/>`,
    `  <line class="tauc-eg-dropline" x1="${egPx.toFixed(2)}" y1="${egPy.toFixed(2)}" x2="${egPx.toFixed(2)}" y2="${zeroPy.toFixed(2)}" stroke="#7c3aed" stroke-width="1.4" stroke-dasharray="3,3"/>`,
    `  <circle class="tauc-eg-marker" cx="${egPx.toFixed(2)}" cy="${egPy.toFixed(2)}" r="4.5" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/>`,
    `  <text x="${(padLeft + 12).toFixed(2)}" y="${(padTop + 22).toFixed(2)}" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#1e293b">Eg = ${result.bandGapEv.toFixed(3)} eV (${result.absorptionEdgeNm.toFixed(1)} nm)</text>`,
    `  <text x="${(padLeft + 12).toFixed(2)}" y="${(padTop + 38).toFixed(2)}" font-family="system-ui, sans-serif" font-size="11" fill="#475569">R² = ${result.tangentFit.rSquared.toFixed(4)} | Baseline: ${escapeXml(result.baselineFit.mode)}${result.baselineFit.applied ? ' (active)' : ''}</text>`,
    `  <text x="${(padLeft + plotW / 2).toFixed(2)}" y="${(height - 14).toFixed(2)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="500" fill="#0f172a">Photon Energy hv (eV)</text>`,
    `  <text transform="translate(18, ${(padTop + plotH / 2).toFixed(2)}) rotate(-90)" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="500" fill="#0f172a">(F(R)·hv)^(${escapeXml(expLabel)})</text>`,
    `</svg>`,
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Converts a raw UV-Vis DRS `%R` spectrum into Kubelka-Munk `F(R)` and Tauc coordinates,
 * locates the steepest linear inflection tangent on `(F(R)*hv)^(1/gamma) vs hv`, applies
 * sub-bandgap baseline offset correction, and returns `bandGapEv`, `absorptionEdgeNm`,
 * regression diagnostics, and a standalone `<svg>` Tauc plot.
 */
export function fitTaucBandGap(
  points: readonly UvVisDrsPoint[],
  options: TaucFitOptions = {}
): TaucBandGapResult {
  const { gamma, transitionType } = resolveTransitionAndGamma(options);
  const taucExponent = 1 / gamma;
  const unit = options.reflectanceUnit ?? 'percent';
  const clampOvershoot = options.clampReflectanceOvershoot ?? false;
  const baselineMode: TaucBaselineMode = options.baselineMode ?? 'makula';

  const rawNodes = preprocessAndSortSpectrum(points, unit, clampOvershoot, options.energyRangeEv);

  let frOffsetInfo = { frOffset: 0, startIndex: 0, endIndex: 0 };
  if (baselineMode === 'kubelka-munk-offset') {
    frOffsetInfo = detectKubelkaMunkPreEdgeOffset(rawNodes);
  }

  const taucPoints: TaucProcessedPoint[] = rawNodes.map((node) => {
    const effectiveKubelkaMunkFr =
      baselineMode === 'kubelka-munk-offset'
        ? Math.max(0, node.kubelkaMunkFr - frOffsetInfo.frOffset)
        : node.kubelkaMunkFr;
    const product = effectiveKubelkaMunkFr * node.photonEnergyEv;
    const taucY = product <= 0 ? 0 : Math.pow(product, taucExponent);
    return {
      wavelengthNm: node.wavelengthNm,
      photonEnergyEv: node.photonEnergyEv,
      reflectancePercent: node.reflectancePercent,
      reflectanceFraction: node.reflectanceFraction,
      kubelkaMunkFr: node.kubelkaMunkFr,
      effectiveKubelkaMunkFr,
      taucY,
    };
  });

  const xs = taucPoints.map((p) => p.photonEnergyEv);
  const ys = taucPoints.map((p) => p.taucY);
  const effectiveFrs = taucPoints.map((p) => p.effectiveKubelkaMunkFr);

  const tangentFit = findSteepestLinearTangentWindow(xs, ys, effectiveFrs, options);
  const uncorrectedBandGapEv = -tangentFit.intercept / tangentFit.slope;
  const uncorrectedAbsorptionEdgeNm = photonEvToWavelengthNm(uncorrectedBandGapEv);

  let baselineFit: TaucBaselineFitSummary;
  if (baselineMode === 'makula') {
    baselineFit = fitMakulaSubBandgapBaseline(xs, ys, tangentFit);
  } else if (baselineMode === 'kubelka-munk-offset') {
    baselineFit = {
      applied: frOffsetInfo.frOffset > 0,
      mode: 'kubelka-munk-offset',
      slope: 0,
      intercept: 0,
      rSquared: 1,
      pointCount: frOffsetInfo.endIndex - frOffsetInfo.startIndex + 1,
      startIndex: frOffsetInfo.startIndex,
      endIndex: frOffsetInfo.endIndex,
      frOffset: frOffsetInfo.frOffset,
      intersectionEv: uncorrectedBandGapEv,
      intersectionY: 0,
    };
  } else {
    baselineFit = {
      applied: false,
      mode: 'none',
      slope: 0,
      intercept: 0,
      rSquared: 1,
      pointCount: 0,
      startIndex: 0,
      endIndex: 0,
      frOffset: 0,
      intersectionEv: uncorrectedBandGapEv,
      intersectionY: 0,
    };
  }

  const bandGapEv = baselineFit.intersectionEv;
  const absorptionEdgeNm = photonEvToWavelengthNm(bandGapEv);
  const broadEdgeRSquared = computeBroadAbsorptionRiseRSquared(xs, ys, effectiveFrs, tangentFit);

  const coreResult: Omit<TaucBandGapResult, 'svg'> = {
    bandGapEv,
    absorptionEdgeNm,
    uncorrectedBandGapEv,
    uncorrectedAbsorptionEdgeNm,
    gamma,
    taucExponent,
    transitionType,
    tangentFit,
    baselineFit,
    broadEdgeRSquared,
    taucPoints,
  };

  const svg = renderTaucPlotSvg(coreResult, options.svgOptions);
  return {
    ...coreResult,
    svg,
  };
}

/**
 * Evaluates both Direct Allowed (`gamma = 0.5`) and Indirect Allowed (`gamma = 2`) Tauc optical
 * band-gap fits on the same UV-Vis DRS `%R` spectrum and classifies the better-fitting transition.
 */
export function analyzeUvVisKubelkaMunkTauc(
  points: readonly UvVisDrsPoint[],
  options: Omit<TaucFitOptions, 'transition' | 'gamma'> = {}
): DualTaucComparisonResult {
  const direct = fitTaucBandGap(points, { ...options, gamma: 0.5 });
  const indirect = fitTaucBandGap(points, { ...options, gamma: 2 });

  const totalSpan =
    direct.taucPoints[direct.taucPoints.length - 1]!.photonEnergyEv -
    direct.taucPoints[0]!.photonEnergyEv;
  const safeSpan = Math.max(0.1, totalSpan);

  const directWindowSpan = direct.tangentFit.windowEndEv - direct.tangentFit.windowStartEv;
  const indirectWindowSpan = indirect.tangentFit.windowEndEv - indirect.tangentFit.windowStartEv;

  const directLinearityScore =
    0.45 * direct.tangentFit.rSquared +
    0.5 * direct.broadEdgeRSquared +
    0.05 * Math.min(1, directWindowSpan / (0.3 * safeSpan));
  const indirectLinearityScore =
    0.45 * indirect.tangentFit.rSquared +
    0.5 * indirect.broadEdgeRSquared +
    0.05 * Math.min(1, indirectWindowSpan / (0.3 * safeSpan));

  const preferredTransition: 'direct' | 'indirect' =
    directLinearityScore >= indirectLinearityScore ? 'direct' : 'indirect';

  return {
    direct,
    indirect,
    preferredTransition,
    directLinearityScore,
    indirectLinearityScore,
  };
}
