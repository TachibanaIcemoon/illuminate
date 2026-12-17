/**
 * Chromatographic Resolution, Tailing & Van Deemter Plate Optimizer Engine
 *
 * Implements IUPAC, USP <621>, and European Pharmacopoeia (EP 2.2.46) liquid/gas
 * chromatography system-suitability equations and Van Deemter plate-height
 * kinetic optimization:
 *   - Retention factor: k' = (t_R - t_0) / t_0
 *   - Selectivity (separation factor): alpha = k'_2 / k'_1
 *   - Theoretical plates:
 *       * USP tangent method: N = 16 * (t_R / w_b)^2
 *       * EP / harmonized half-height method: N = 5.54 * (t_R / w_0.5)^2
 *       * Exact Gaussian half-height method: N = 8 * ln(2) * (t_R / w_0.5)^2
 *   - Effective theoretical plates: N_eff = N * (k' / (1 + k'))^2
 *   - Resolution:
 *       * USP tangent method: R_s = 2 * (t_R2 - t_R1) / (w_b1 + w_b2)
 *       * EP / harmonized half-height method: R_s = 1.18 * (t_R2 - t_R1) / (w_0.5,1 + w_0.5,2)
 *       * Purnell fundamental equation: R_s = (sqrt(N) / 4) * ((alpha - 1) / alpha) * (k'_2 / (1 + k'_2))
 *   - USP Tailing Factor (EP Symmetry Factor) at 5% peak height:
 *       * T_f = w_0.05 / (2 * f) = (a_0.05 + b_0.05) / (2 * a_0.05)
 *   - Van Deemter plate-height regression via Householder QR least squares:
 *       * H(u) = A + B / u + C * u
 *       * Exact optimal velocity: u_opt = sqrt(B / C)
 *       * Exact minimum plate height: H_min = A + 2 * sqrt(B * C)
 */

export type PlateCountMethod = 'usp-tangent' | 'ep-half-height' | 'gaussian-exact';

export type ResolutionMethod = 'usp-tangent' | 'ep-half-height' | 'gaussian-exact';

export type PeakSymmetryClassification =
  | 'fronting'
  | 'symmetric'
  | 'moderate-tailing'
  | 'severe-tailing';

export interface UspTailingInput {
  /**
   * Total peak width measured at 5% of peak height above baseline (w_0.05).
   * Optional if both frontHalfWidthAt5Percent and backHalfWidthAt5Percent are provided.
   */
  widthAt5PercentHeight?: number;
  /**
   * Distance from the leading edge at 5% peak height to the peak-maximum perpendicular (f or a_0.05).
   */
  frontHalfWidthAt5Percent: number;
  /**
   * Distance from the peak-maximum perpendicular to the trailing edge at 5% peak height (b_0.05).
   * Optional if widthAt5PercentHeight is provided.
   */
  backHalfWidthAt5Percent?: number;
}

export interface UspTailingResult {
  /** USP tailing factor (harmonized with EP symmetry factor): T_f = w_0.05 / (2 * f). */
  tailingFactor: number;
  /** Total peak width at 5% peak height (w_0.05 = a_0.05 + b_0.05). */
  widthAt5PercentHeight: number;
  /** Leading half-width at 5% peak height (f = a_0.05). */
  frontHalfWidthAt5Percent: number;
  /** Trailing half-width at 5% peak height (b_0.05 = w_0.05 - f). */
  backHalfWidthAt5Percent: number;
  /** Back-to-front half-width ratio at 5% height: b_0.05 / a_0.05 = 2 * T_f - 1. */
  asymmetryRatioAt5Percent: number;
  /** Qualitative peak-shape symmetry regime. */
  classification: PeakSymmetryClassification;
  /** True when T_f <= 2.0 and T_f >= 0.8 (general USP system-suitability acceptance window). */
  meetsUspSuitability: boolean;
  /** True when 0.8 <= T_f <= 1.8 (EP 2.2.46 default symmetry factor window). */
  meetsEpSymmetryRange: boolean;
}

export interface ChromatographicPeakInput {
  /** Optional analyte identifier. */
  name?: string;
  /** Retention time t_R (min or s; consistent with deadTime and peak widths). */
  retentionTime: number;
  /** Baseline tangent peak width w_b (for USP tangent plates & resolution). */
  widthAtBaseline?: number;
  /** Half-height (FWHM) peak width w_0.5 (for EP / harmonized half-height plates & resolution). */
  widthAtHalfHeight?: number;
  /** Total peak width at 5% height w_0.05 (for USP tailing factor T_f). */
  widthAt5PercentHeight?: number;
  /** Leading half-width at 5% height f (or a_0.05) (for USP tailing factor T_f). */
  frontHalfWidthAt5Percent?: number;
  /** Trailing half-width at 5% height b_0.05 (alternative to widthAt5PercentHeight). */
  backHalfWidthAt5Percent?: number;
}

export interface SinglePeakMetrics {
  name?: string;
  retentionTime: number;
  adjustedRetentionTime: number;
  retentionFactor: number;
  theoreticalPlatesUsp?: number;
  theoreticalPlatesEp?: number;
  theoreticalPlatesPrimary: number;
  plateMethodUsed: PlateCountMethod;
  effectivePlates: number;
  hetpMm?: number;
  hetpUm?: number;
  reducedPlateHeight?: number;
  uspTailingFactor?: number;
  symmetryClassification?: PeakSymmetryClassification;
  meetsUspTailingSuitability?: boolean;
}

export interface AdjacentPeakPairMetrics {
  earlyPeakName?: string;
  latePeakName?: string;
  earlyRetentionTime: number;
  lateRetentionTime: number;
  earlyRetentionFactor: number;
  lateRetentionFactor: number;
  /** Selectivity alpha = k'_2 / k'_1, or null if the earlier peak elutes at t_0 (k'_1 = 0). */
  selectivityAlpha: number | null;
  resolutionUsp?: number;
  resolutionEp?: number;
  resolutionPrimary: number;
  resolutionMethodUsed: ResolutionMethod;
  /** True when primary resolution R_s >= 1.5 (baseline separation). */
  baselineResolved: boolean;
  /** True when primary resolution R_s >= 2.0 (typical quantitative USP suitability threshold). */
  meetsUspSuitabilityResolution: boolean;
  /** Purnell fundamental resolution predicted from late-peak N, alpha, and k'_2. */
  purnellTheoreticalResolution?: number;
}

export interface ChromatogramSystemSuitabilityOptions {
  /** Hold-up / void dead time t_0 (> 0, same time units as retentionTime). */
  deadTime: number;
  /** Optional column length L in millimeters (for HETP in mm and um). */
  columnLengthMm?: number;
  /** Optional stationary-phase particle diameter d_p in micrometers (for reduced plate height h = H / d_p). */
  particleDiameterUm?: number;
  /** Preferred plate/resolution convention when both baseline and half-height widths exist. Defaults to 'usp-tangent'. */
  preferredMethod?: 'usp-tangent' | 'ep-half-height';
}

export interface ChromatogramSystemSuitabilityReport {
  deadTime: number;
  peaks: SinglePeakMetrics[];
  adjacentPairs: AdjacentPeakPairMetrics[];
  minimumResolution: number | null;
  allBaselineResolved: boolean;
}

export interface VanDeemterPoint {
  /** Mobile-phase linear velocity u > 0 (e.g., mm/s). */
  linearVelocity: number;
  /** Height equivalent to a theoretical plate H > 0 (e.g., um or mm). */
  plateHeight: number;
}

export interface VanDeemterParameters {
  /** Eddy diffusion / multipath dispersion term A (same length units as H). */
  A: number;
  /** Longitudinal diffusion term B (units of [H] * [u]). */
  B: number;
  /** Resistance to mass transfer term C (units of [H] / [u]). */
  C: number;
}

export interface VanDeemterOptimum {
  /** Optimal linear velocity u_opt = sqrt(B / C). */
  uOpt: number;
  /** Minimum plate height H_min = A + 2 * sqrt(B * C). */
  hMin: number;
}

export interface VanDeemterFitOptions {
  /**
   * Optional column length expressed in the same length unit as plateHeight
   * (e.g., 150000 um for a 150 mm column when plateHeight is in um).
   * Enables calculation of maxTheoreticalPlates = L / H_min.
   */
  columnLengthInPlateHeightUnits?: number;
  /**
   * When true, projects slightly negative fitted eddy-diffusion A onto A = 0
   * (Golay open-tubular limit H = B/u + C*u). Defaults to false (unconstrained exact OLS).
   */
  clampNonNegativeEddyTerm?: boolean;
}

export interface VanDeemterFitResult extends VanDeemterParameters, VanDeemterOptimum {
  /** Fraction of H_min contributed by eddy dispersion: A / H_min. */
  eddyFractionAtOptimum: number;
  /** Fraction of H_min contributed by B/u_opt + C*u_opt: (2 * sqrt(B * C)) / H_min. */
  kineticFractionAtOptimum: number;
  /** Coefficient of determination R^2 of the least-squares fit. */
  rSquared: number;
  /** Root-mean-square error of plate height predictions. */
  rmse: number;
  /** Predicted plate heights H_hat(u_i) at each input velocity. */
  predictedPlateHeights: number[];
  /** Pointwise residuals H_i - H_hat(u_i). */
  residuals: number[];
  /** Maximum achievable theoretical plates N_max = L / H_min when columnLengthInPlateHeightUnits is supplied. */
  maxTheoreticalPlates?: number;
}

export interface ColumnFlowConversionInput {
  /** Column inner diameter d_c in millimeters (> 0). */
  columnInnerDiameterMm: number;
  /** Total column porosity epsilon_tot in (0, 1] (typically ~0.65-0.70 for porous silica, 1.0 for open tubular). */
  totalPorosity: number;
}

const GAUSSIAN_PLATES_HALF_HEIGHT_FACTOR = 8 * Math.LN2; // ~5.545177444479562
const EP_PLATES_HALF_HEIGHT_FACTOR = 5.54;
const USP_PLATES_TANGENT_FACTOR = 16;

const GAUSSIAN_RESOLUTION_HALF_HEIGHT_FACTOR = Math.sqrt(2 * Math.LN2); // ~1.1774100225154747
const EP_RESOLUTION_HALF_HEIGHT_FACTOR = 1.18;
const USP_RESOLUTION_TANGENT_FACTOR = 2;

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite positive number (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number (received ${String(value)}).`);
  }
}

/**
 * Computes chromatographic retention factor (capacity factor) k' = (t_R - t_0) / t_0.
 */
export function computeRetentionFactor(retentionTime: number, deadTime: number): number {
  assertPositiveFinite(deadTime, 'deadTime');
  if (!Number.isFinite(retentionTime) || retentionTime < deadTime) {
    throw new RangeError(
      `retentionTime (${String(retentionTime)}) must be finite and >= deadTime (${String(deadTime)}).`,
    );
  }
  return (retentionTime - deadTime) / deadTime;
}

/**
 * Computes selectivity (separation factor) alpha = k'_late / k'_early >= 1
 * from two positive retention factors. Automatically orders the pair so alpha >= 1.
 */
export function computeSelectivity(kPrime1: number, kPrime2: number): number {
  assertPositiveFinite(kPrime1, 'kPrime1');
  assertPositiveFinite(kPrime2, 'kPrime2');
  return kPrime1 >= kPrime2 ? kPrime1 / kPrime2 : kPrime2 / kPrime1;
}

/**
 * Computes selectivity alpha = (t_R,late - t_0) / (t_R,early - t_0) directly from retention times and dead time.
 */
export function computeSelectivityFromRetentionTimes(
  retentionTime1: number,
  retentionTime2: number,
  deadTime: number,
): number {
  const k1 = computeRetentionFactor(retentionTime1, deadTime);
  const k2 = computeRetentionFactor(retentionTime2, deadTime);
  return computeSelectivity(k1, k2);
}

/**
 * Computes theoretical plate count N according to USP <621> tangent width,
 * EP 2.2.46 / harmonized half-height width, or exact Gaussian FWHM theory.
 */
export function computeTheoreticalPlates(
  retentionTime: number,
  peakWidth: number,
  method: PlateCountMethod = 'usp-tangent',
): number {
  assertPositiveFinite(retentionTime, 'retentionTime');
  assertPositiveFinite(peakWidth, 'peakWidth');

  const ratio = retentionTime / peakWidth;
  switch (method) {
    case 'usp-tangent':
      return USP_PLATES_TANGENT_FACTOR * ratio * ratio;
    case 'ep-half-height':
      return EP_PLATES_HALF_HEIGHT_FACTOR * ratio * ratio;
    case 'gaussian-exact':
      return GAUSSIAN_PLATES_HALF_HEIGHT_FACTOR * ratio * ratio;
  }
}

/**
 * Computes effective theoretical plates N_eff = N * (k' / (1 + k'))^2,
 * accounting for dead-volume residence time where no separation occurs.
 */
export function computeEffectivePlates(theoreticalPlates: number, kPrime: number): number {
  assertPositiveFinite(theoreticalPlates, 'theoreticalPlates');
  assertNonNegativeFinite(kPrime, 'kPrime');
  const retentionFraction = kPrime / (1 + kPrime);
  return theoreticalPlates * retentionFraction * retentionFraction;
}

/**
 * Computes Height Equivalent to a Theoretical Plate (HETP): H = L / N.
 * Returns H in the same length units as columnLength.
 */
export function computePlateHeight(columnLength: number, theoreticalPlates: number): number {
  assertPositiveFinite(columnLength, 'columnLength');
  assertPositiveFinite(theoreticalPlates, 'theoreticalPlates');
  return columnLength / theoreticalPlates;
}

/**
 * Computes chromatographic resolution R_s between two peaks using USP baseline tangent widths,
 * EP / harmonized half-height widths, or exact Gaussian half-height widths.
 */
export function computeResolution(
  retentionTime1: number,
  retentionTime2: number,
  width1: number,
  width2: number,
  method: ResolutionMethod = 'usp-tangent',
): number {
  assertPositiveFinite(retentionTime1, 'retentionTime1');
  assertPositiveFinite(retentionTime2, 'retentionTime2');
  assertPositiveFinite(width1, 'width1');
  assertPositiveFinite(width2, 'width2');

  const deltaTr = Math.abs(retentionTime2 - retentionTime1);
  const widthSum = width1 + width2;

  switch (method) {
    case 'usp-tangent':
      return (USP_RESOLUTION_TANGENT_FACTOR * deltaTr) / widthSum;
    case 'ep-half-height':
      return (EP_RESOLUTION_HALF_HEIGHT_FACTOR * deltaTr) / widthSum;
    case 'gaussian-exact':
      return (GAUSSIAN_RESOLUTION_HALF_HEIGHT_FACTOR * deltaTr) / widthSum;
  }
}

/**
 * Computes Purnell fundamental resolution linking efficiency (N), selectivity (alpha >= 1),
 * and retention factor of the second peak (k'_2 > 0):
 *   R_s = (sqrt(N) / 4) * ((alpha - 1) / alpha) * (k'_2 / (1 + k'_2))
 */
export function computePurnellResolution(
  theoreticalPlates: number,
  alpha: number,
  kPrime2: number,
): number {
  assertPositiveFinite(theoreticalPlates, 'theoreticalPlates');
  if (!Number.isFinite(alpha) || alpha < 1) {
    throw new RangeError(`alpha must be finite and >= 1 (received ${String(alpha)}).`);
  }
  assertPositiveFinite(kPrime2, 'kPrime2');

  const efficiencyTerm = Math.sqrt(theoreticalPlates) / 4;
  const selectivityTerm = (alpha - 1) / alpha;
  const retentionTerm = kPrime2 / (1 + kPrime2);
  return efficiencyTerm * selectivityTerm * retentionTerm;
}

/**
 * Inverts the Purnell resolution equation to determine the theoretical plate count N_req
 * required to reach a target resolution R_s given selectivity alpha > 1 and retention factor k'_2 > 0.
 */
export function computeRequiredPlatesForResolution(
  targetResolution: number,
  alpha: number,
  kPrime2: number,
): number {
  assertPositiveFinite(targetResolution, 'targetResolution');
  if (!Number.isFinite(alpha) || alpha <= 1) {
    throw new RangeError(`alpha must be finite and strictly > 1 (received ${String(alpha)}).`);
  }
  assertPositiveFinite(kPrime2, 'kPrime2');

  const selectivityFactor = alpha / (alpha - 1);
  const retentionFactor = (1 + kPrime2) / kPrime2;
  const rootN = 4 * targetResolution * selectivityFactor * retentionFactor;
  return rootN * rootN;
}

/**
 * Computes the USP <621> tailing factor (harmonized with EP 2.2.46 symmetry factor) at 5% peak height:
 *   T_f = w_0.05 / (2 * f) = (a_0.05 + b_0.05) / (2 * a_0.05)
 */
export function computeUspTailingFactor(input: UspTailingInput): UspTailingResult {
  const f = input.frontHalfWidthAt5Percent;
  assertPositiveFinite(f, 'frontHalfWidthAt5Percent');

  let w05: number;
  let b05: number;

  if (input.widthAt5PercentHeight !== undefined && input.backHalfWidthAt5Percent !== undefined) {
    assertPositiveFinite(input.widthAt5PercentHeight, 'widthAt5PercentHeight');
    assertPositiveFinite(input.backHalfWidthAt5Percent, 'backHalfWidthAt5Percent');
    const expectedWidth = f + input.backHalfWidthAt5Percent;
    if (Math.abs(input.widthAt5PercentHeight - expectedWidth) > 1e-6 * expectedWidth) {
      throw new RangeError(
        `Inconsistent 5%-height peak widths: widthAt5PercentHeight (${input.widthAt5PercentHeight}) != frontHalfWidthAt5Percent + backHalfWidthAt5Percent (${expectedWidth}).`,
      );
    }
    w05 = input.widthAt5PercentHeight;
    b05 = input.backHalfWidthAt5Percent;
  } else if (input.widthAt5PercentHeight !== undefined) {
    assertPositiveFinite(input.widthAt5PercentHeight, 'widthAt5PercentHeight');
    if (input.widthAt5PercentHeight <= f) {
      throw new RangeError(
        `widthAt5PercentHeight (${input.widthAt5PercentHeight}) must exceed frontHalfWidthAt5Percent (${f}) so trailing half-width is positive.`,
      );
    }
    w05 = input.widthAt5PercentHeight;
    b05 = w05 - f;
  } else if (input.backHalfWidthAt5Percent !== undefined) {
    assertPositiveFinite(input.backHalfWidthAt5Percent, 'backHalfWidthAt5Percent');
    b05 = input.backHalfWidthAt5Percent;
    w05 = f + b05;
  } else {
    throw new RangeError(
      'Either widthAt5PercentHeight or backHalfWidthAt5Percent must be provided alongside frontHalfWidthAt5Percent.',
    );
  }

  const tailingFactor = w05 / (2 * f);
  const asymmetryRatioAt5Percent = b05 / f;

  let classification: PeakSymmetryClassification;
  if (tailingFactor < 0.9) {
    classification = 'fronting';
  } else if (tailingFactor <= 1.2) {
    classification = 'symmetric';
  } else if (tailingFactor <= 2.0) {
    classification = 'moderate-tailing';
  } else {
    classification = 'severe-tailing';
  }

  return {
    tailingFactor,
    widthAt5PercentHeight: w05,
    frontHalfWidthAt5Percent: f,
    backHalfWidthAt5Percent: b05,
    asymmetryRatioAt5Percent,
    classification,
    meetsUspSuitability: tailingFactor >= 0.8 && tailingFactor <= 2.0,
    meetsEpSymmetryRange: tailingFactor >= 0.8 && tailingFactor <= 1.8,
  };
}

/**
 * Evaluates a multi-peak chromatogram for retention factor k', selectivity alpha,
 * USP/EP plate count N, HETP H, adjacent-peak resolution R_s, Purnell resolution,
 * and USP tailing factor T_f.
 */
export function analyzeChromatogramSuitability(
  peaks: readonly ChromatographicPeakInput[],
  options: ChromatogramSystemSuitabilityOptions,
): ChromatogramSystemSuitabilityReport {
  const { deadTime, columnLengthMm, particleDiameterUm, preferredMethod = 'usp-tangent' } = options;
  assertPositiveFinite(deadTime, 'deadTime');
  if (columnLengthMm !== undefined) {
    assertPositiveFinite(columnLengthMm, 'columnLengthMm');
  }
  if (particleDiameterUm !== undefined) {
    assertPositiveFinite(particleDiameterUm, 'particleDiameterUm');
  }
  if (peaks.length === 0) {
    throw new RangeError('At least one chromatographic peak is required.');
  }

  const sortedInputs = [...peaks].sort((a, b) => a.retentionTime - b.retentionTime);

  const evaluatedPeaks: SinglePeakMetrics[] = sortedInputs.map((peak, index) => {
    const label = peak.name ?? `Peak ${index + 1}`;
    const kPrime = computeRetentionFactor(peak.retentionTime, deadTime);
    const adjustedRetentionTime = peak.retentionTime - deadTime;

    const platesUsp =
      peak.widthAtBaseline !== undefined
        ? computeTheoreticalPlates(peak.retentionTime, peak.widthAtBaseline, 'usp-tangent')
        : undefined;
    const platesEp =
      peak.widthAtHalfHeight !== undefined
        ? computeTheoreticalPlates(peak.retentionTime, peak.widthAtHalfHeight, 'ep-half-height')
        : undefined;

    let theoreticalPlatesPrimary: number;
    let plateMethodUsed: PlateCountMethod;

    if (preferredMethod === 'usp-tangent' && platesUsp !== undefined) {
      theoreticalPlatesPrimary = platesUsp;
      plateMethodUsed = 'usp-tangent';
    } else if (preferredMethod === 'ep-half-height' && platesEp !== undefined) {
      theoreticalPlatesPrimary = platesEp;
      plateMethodUsed = 'ep-half-height';
    } else if (platesUsp !== undefined) {
      theoreticalPlatesPrimary = platesUsp;
      plateMethodUsed = 'usp-tangent';
    } else if (platesEp !== undefined) {
      theoreticalPlatesPrimary = platesEp;
      plateMethodUsed = 'ep-half-height';
    } else {
      throw new RangeError(
        `Peak "${label}" must specify at least one of widthAtBaseline or widthAtHalfHeight.`,
      );
    }

    const effectivePlates = computeEffectivePlates(theoreticalPlatesPrimary, kPrime);
    const hetpMm =
      columnLengthMm !== undefined
        ? computePlateHeight(columnLengthMm, theoreticalPlatesPrimary)
        : undefined;
    const hetpUm = hetpMm !== undefined ? hetpMm * 1000 : undefined;
    const reducedPlateHeight =
      hetpUm !== undefined && particleDiameterUm !== undefined
        ? hetpUm / particleDiameterUm
        : undefined;

    let uspTailingFactor: number | undefined;
    let symmetryClassification: PeakSymmetryClassification | undefined;
    let meetsUspTailingSuitability: boolean | undefined;

    if (
      peak.frontHalfWidthAt5Percent !== undefined &&
      (peak.widthAt5PercentHeight !== undefined || peak.backHalfWidthAt5Percent !== undefined)
    ) {
      const tailing = computeUspTailingFactor({
        frontHalfWidthAt5Percent: peak.frontHalfWidthAt5Percent,
        widthAt5PercentHeight: peak.widthAt5PercentHeight,
        backHalfWidthAt5Percent: peak.backHalfWidthAt5Percent,
      });
      uspTailingFactor = tailing.tailingFactor;
      symmetryClassification = tailing.classification;
      meetsUspTailingSuitability = tailing.meetsUspSuitability;
    }

    return {
      name: peak.name,
      retentionTime: peak.retentionTime,
      adjustedRetentionTime,
      retentionFactor: kPrime,
      theoreticalPlatesUsp: platesUsp,
      theoreticalPlatesEp: platesEp,
      theoreticalPlatesPrimary,
      plateMethodUsed,
      effectivePlates,
      hetpMm,
      hetpUm,
      reducedPlateHeight,
      uspTailingFactor,
      symmetryClassification,
      meetsUspTailingSuitability,
    };
  });

  const adjacentPairs: AdjacentPeakPairMetrics[] = [];

  for (let i = 0; i < sortedInputs.length - 1; i++) {
    const p1 = sortedInputs[i]!;
    const p2 = sortedInputs[i + 1]!;
    const m1 = evaluatedPeaks[i]!;
    const m2 = evaluatedPeaks[i + 1]!;

    const selectivityAlpha =
      m1.retentionFactor > 0 && m2.retentionFactor > 0
        ? computeSelectivity(m1.retentionFactor, m2.retentionFactor)
        : null;

    const resolutionUsp =
      p1.widthAtBaseline !== undefined && p2.widthAtBaseline !== undefined
        ? computeResolution(
            p1.retentionTime,
            p2.retentionTime,
            p1.widthAtBaseline,
            p2.widthAtBaseline,
            'usp-tangent',
          )
        : undefined;

    const resolutionEp =
      p1.widthAtHalfHeight !== undefined && p2.widthAtHalfHeight !== undefined
        ? computeResolution(
            p1.retentionTime,
            p2.retentionTime,
            p1.widthAtHalfHeight,
            p2.widthAtHalfHeight,
            'ep-half-height',
          )
        : undefined;

    let resolutionPrimary: number;
    let resolutionMethodUsed: ResolutionMethod;

    if (preferredMethod === 'usp-tangent' && resolutionUsp !== undefined) {
      resolutionPrimary = resolutionUsp;
      resolutionMethodUsed = 'usp-tangent';
    } else if (preferredMethod === 'ep-half-height' && resolutionEp !== undefined) {
      resolutionPrimary = resolutionEp;
      resolutionMethodUsed = 'ep-half-height';
    } else if (resolutionUsp !== undefined) {
      resolutionPrimary = resolutionUsp;
      resolutionMethodUsed = 'usp-tangent';
    } else if (resolutionEp !== undefined) {
      resolutionPrimary = resolutionEp;
      resolutionMethodUsed = 'ep-half-height';
    } else {
      throw new RangeError(
        'Adjacent peaks must share either widthAtBaseline or widthAtHalfHeight to compute resolution.',
      );
    }

    const purnellTheoreticalResolution =
      selectivityAlpha !== null && m2.retentionFactor > 0
        ? computePurnellResolution(
            m2.theoreticalPlatesPrimary,
            selectivityAlpha,
            m2.retentionFactor,
          )
        : undefined;

    adjacentPairs.push({
      earlyPeakName: p1.name,
      latePeakName: p2.name,
      earlyRetentionTime: p1.retentionTime,
      lateRetentionTime: p2.retentionTime,
      earlyRetentionFactor: m1.retentionFactor,
      lateRetentionFactor: m2.retentionFactor,
      selectivityAlpha,
      resolutionUsp,
      resolutionEp,
      resolutionPrimary,
      resolutionMethodUsed,
      baselineResolved: resolutionPrimary >= 1.5,
      meetsUspSuitabilityResolution: resolutionPrimary >= 2.0,
      purnellTheoreticalResolution,
    });
  }

  const minimumResolution =
    adjacentPairs.length > 0
      ? Math.min(...adjacentPairs.map((pair) => pair.resolutionPrimary))
      : null;

  return {
    deadTime,
    peaks: evaluatedPeaks,
    adjacentPairs,
    minimumResolution,
    allBaselineResolved: adjacentPairs.every((pair) => pair.baselineResolved),
  };
}

/**
 * Evaluates Van Deemter plate height H(u) = A + B / u + C * u at linear velocity u > 0.
 */
export function evaluateVanDeemter(linearVelocity: number, params: VanDeemterParameters): number {
  assertPositiveFinite(linearVelocity, 'linearVelocity');
  const { A, B, C } = params;
  if (!Number.isFinite(A) || !Number.isFinite(B) || !Number.isFinite(C)) {
    throw new RangeError('Van Deemter parameters A, B, and C must be finite numbers.');
  }
  return A + B / linearVelocity + C * linearVelocity;
}

/**
 * Solves exact optimal linear velocity u_opt = sqrt(B / C) and minimum plate height
 * H_min = A + 2 * sqrt(B * C) for dH/du = -B / u^2 + C = 0.
 */
export function solveVanDeemterOptimum(params: VanDeemterParameters): VanDeemterOptimum {
  const { A, B, C } = params;
  if (!Number.isFinite(A)) {
    throw new RangeError(`Van Deemter eddy term A must be finite (received ${String(A)}).`);
  }
  assertPositiveFinite(B, 'Van Deemter longitudinal diffusion term B');
  assertPositiveFinite(C, 'Van Deemter mass-transfer term C');

  const uOpt = Math.sqrt(B / C);
  const hMin = A + 2 * Math.sqrt(B * C);
  if (hMin <= 0) {
    throw new RangeError(`Computed H_min (${hMin}) is non-positive; check physical parameter A.`);
  }
  return { uOpt, hMin };
}

/**
 * Solves the overdetermined linear least-squares problem min_x ||A * x - y||_2
 * using Householder QR factorization without forming normal equations A^T A.
 */
function solveHouseholderLeastSquares(designMatrix: number[][], rhs: number[]): number[] {
  const n = designMatrix.length;
  const m = designMatrix[0]?.length ?? 0;
  if (n < m || m === 0) {
    throw new RangeError(`Least-squares system requires n >= m > 0 (n=${n}, m=${m}).`);
  }

  const R = designMatrix.map((row) => [...row]);
  const b = [...rhs];

  for (let k = 0; k < m; k++) {
    let normSq = 0;
    for (let i = k; i < n; i++) {
      const val = R[i]![k]!;
      normSq += val * val;
    }
    const sigma = Math.sqrt(normSq);
    if (sigma < 1e-13) {
      throw new RangeError(
        'Van Deemter design matrix is rank-deficient; supply at least 3 distinct linear velocities.',
      );
    }

    const rkk = R[k]![k]!;
    const alpha = rkk >= 0 ? -sigma : sigma;
    const v = new Array<number>(n - k);
    v[0] = rkk - alpha;
    let vNormSq = v[0] * v[0];
    for (let i = k + 1; i < n; i++) {
      const vi = R[i]![k]!;
      v[i - k] = vi;
      vNormSq += vi * vi;
    }

    R[k]![k] = alpha;
    for (let i = k + 1; i < n; i++) {
      R[i]![k] = 0;
    }

    for (let j = k + 1; j < m; j++) {
      let dot = 0;
      for (let i = k; i < n; i++) {
        dot += v[i - k]! * R[i]![j]!;
      }
      const tau = (2 * dot) / vNormSq;
      for (let i = k; i < n; i++) {
        R[i]![j]! -= tau * v[i - k]!;
      }
    }

    let dotB = 0;
    for (let i = k; i < n; i++) {
      dotB += v[i - k]! * b[i]!;
    }
    const tauB = (2 * dotB) / vNormSq;
    for (let i = k; i < n; i++) {
      b[i]! -= tauB * v[i - k]!;
    }
  }

  const solution = new Array<number>(m).fill(0);
  for (let k = m - 1; k >= 0; k--) {
    let acc = b[k]!;
    for (let j = k + 1; j < m; j++) {
      acc -= R[k]![j]! * solution[j]!;
    }
    solution[k] = acc / R[k]![k]!;
  }
  return solution;
}

/**
 * Fits the Van Deemter plate-height equation H(u) = A + B / u + C * u to measured
 * (linearVelocity, plateHeight) pairs via exact Householder QR linear least squares,
 * and solves u_opt = sqrt(B / C) and H_min = A + 2 * sqrt(B * C).
 */
export function fitVanDeemter(
  points: readonly VanDeemterPoint[],
  options: VanDeemterFitOptions = {},
): VanDeemterFitResult {
  if (points.length < 3) {
    throw new RangeError(
      `At least 3 (linearVelocity, plateHeight) data points are required to fit Van Deemter (received ${points.length}).`,
    );
  }
  if (options.columnLengthInPlateHeightUnits !== undefined) {
    assertPositiveFinite(
      options.columnLengthInPlateHeightUnits,
      'columnLengthInPlateHeightUnits',
    );
  }

  const distinctVelocities = new Set<number>();
  const designMatrix: number[][] = [];
  const observations: number[] = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    assertPositiveFinite(pt.linearVelocity, `points[${i}].linearVelocity`);
    assertPositiveFinite(pt.plateHeight, `points[${i}].plateHeight`);
    distinctVelocities.add(pt.linearVelocity);
    designMatrix.push([1, 1 / pt.linearVelocity, pt.linearVelocity]);
    observations.push(pt.plateHeight);
  }

  if (distinctVelocities.size < 3) {
    throw new RangeError(
      `At least 3 distinct linearVelocity values are required to fit A, B, and C (found ${distinctVelocities.size}).`,
    );
  }

  let [A, B, C] = solveHouseholderLeastSquares(designMatrix, observations) as [
    number,
    number,
    number,
  ];

  if (options.clampNonNegativeEddyTerm && A < 0) {
    const golayDesign = points.map((pt) => [1 / pt.linearVelocity, pt.linearVelocity]);
    const [bClamped, cClamped] = solveHouseholderLeastSquares(golayDesign, observations) as [
      number,
      number,
    ];
    A = 0;
    B = bClamped;
    C = cClamped;
  }

  if (B <= 0 || C <= 0) {
    throw new RangeError(
      `Fitted Van Deemter parameters do not yield a convex interior minimum on u > 0 (A=${A}, B=${B}, C=${C}; requires B > 0 and C > 0).`,
    );
  }

  const { uOpt, hMin } = solveVanDeemterOptimum({ A, B, C });

  const predictedPlateHeights: number[] = [];
  const residuals: number[] = [];
  let ssRes = 0;
  let meanH = 0;

  for (const obs of observations) {
    meanH += obs;
  }
  meanH /= observations.length;

  let ssTot = 0;
  for (let i = 0; i < points.length; i++) {
    const u = points[i]!.linearVelocity;
    const hObs = observations[i]!;
    const hPred = A + B / u + C * u;
    const res = hObs - hPred;
    predictedPlateHeights.push(hPred);
    residuals.push(res);
    ssRes += res * res;
    const centered = hObs - meanH;
    ssTot += centered * centered;
  }

  const rSquared = ssTot === 0 ? (ssRes === 0 ? 1 : 0) : 1 - ssRes / ssTot;
  const rmse = Math.sqrt(ssRes / points.length);
  const kineticAtOpt = 2 * Math.sqrt(B * C);

  const maxTheoreticalPlates =
    options.columnLengthInPlateHeightUnits !== undefined
      ? options.columnLengthInPlateHeightUnits / hMin
      : undefined;

  return {
    A,
    B,
    C,
    uOpt,
    hMin,
    eddyFractionAtOptimum: A / hMin,
    kineticFractionAtOptimum: kineticAtOpt / hMin,
    rSquared,
    rmse,
    predictedPlateHeights,
    residuals,
    maxTheoreticalPlates,
  };
}

/**
 * Converts volumetric HPLC flow rate F (mL/min) into chromatographic linear velocity u (mm/s),
 * and vice versa, given column inner diameter d_c (mm) and total porosity epsilon_tot.
 */
export function convertFlowRateMlMinToLinearVelocityMmPerSec(
  flowRateMlPerMin: number,
  column: ColumnFlowConversionInput,
): number {
  assertPositiveFinite(flowRateMlPerMin, 'flowRateMlPerMin');
  assertPositiveFinite(column.columnInnerDiameterMm, 'columnInnerDiameterMm');
  if (!Number.isFinite(column.totalPorosity) || column.totalPorosity <= 0 || column.totalPorosity > 1) {
    throw new RangeError(
      `totalPorosity must lie in (0, 1] (received ${String(column.totalPorosity)}).`,
    );
  }
  const radiusMm = column.columnInnerDiameterMm / 2;
  const activeCrossSectionMm2 = Math.PI * radiusMm * radiusMm * column.totalPorosity;
  const flowRateMm3PerSec = (flowRateMlPerMin * 1000) / 60;
  return flowRateMm3PerSec / activeCrossSectionMm2;
}

/**
 * Converts optimal linear velocity u_opt (mm/s) into volumetric HPLC flow rate F_opt (mL/min).
 */
export function convertLinearVelocityMmPerSecToFlowRateMlMin(
  linearVelocityMmPerSec: number,
  column: ColumnFlowConversionInput,
): number {
  assertPositiveFinite(linearVelocityMmPerSec, 'linearVelocityMmPerSec');
  assertPositiveFinite(column.columnInnerDiameterMm, 'columnInnerDiameterMm');
  if (!Number.isFinite(column.totalPorosity) || column.totalPorosity <= 0 || column.totalPorosity > 1) {
    throw new RangeError(
      `totalPorosity must lie in (0, 1] (received ${String(column.totalPorosity)}).`,
    );
  }
  const radiusMm = column.columnInnerDiameterMm / 2;
  const activeCrossSectionMm2 = Math.PI * radiusMm * radiusMm * column.totalPorosity;
  const flowRateMm3PerSec = linearVelocityMmPerSec * activeCrossSectionMm2;
  return (flowRateMm3PerSec * 60) / 1000;
}
