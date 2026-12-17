/**
 * Deterministic electrochemical & electrocatalysis numerical engine:
 *  1. Polarization curve analysis (iR-compensation, overpotentials η10/η50/η100,
 *     and automated highest-R² contiguous Tafel window finder).
 *  2. Faradaic efficiency (direct Coulombs or trapezoidal chronoamperometry integration).
 *  3. Double-layer capacitance (C_dl) & electrochemically active surface area (ECSA).
 *  4. Randles circuit EIS Nyquist complex impedance fitter (algebraic circle initialization
 *     refined via damped nonlinear Gauss-Newton on ω_max = 1 / (R_ct * C_dl)).
 */

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** Standard aqueous benchmark specific capacitance C_s = 0.040 mF cm^-2 (40 µF cm^-2). */
export const DEFAULT_SPECIFIC_CAPACITANCE_MF_PER_CM2 = 0.040;

/** Standard OER thermodynamic equilibrium potential at 298.15 K (V vs RHE). */
export const OER_EQUILIBRIUM_POTENTIAL_V_VS_RHE = 1.229;

/** Standard HER thermodynamic equilibrium potential (V vs RHE). */
export const HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE = 0.0;

// ============================================================================
// 1. Polarization Curve & Automated Tafel Slope Finder
// ============================================================================

export interface PolarizationPoint {
  readonly potentialVvsRHE: number;
  readonly currentDensityMaPerCm2: number;
}

export interface CorrectedPolarizationPoint {
  readonly potentialVvsRHE: number;
  readonly irCorrectedPotentialVvsRHE: number;
  readonly currentDensityMaPerCm2: number;
  readonly absCurrentDensityMaPerCm2: number;
  readonly overpotentialMv: number;
}

export interface AnalyzePolarizationInput {
  readonly points: ReadonlyArray<PolarizationPoint>;
  readonly equilibriumPotentialVvsRHE: number;
  readonly solutionResistanceOhmCm2?: number;
  /** Fraction of uncompensated resistance corrected (0..1, defaults to 1.0 = 100% iR correction). */
  readonly irCompensationFraction?: number;
  /** Low-mass-transport kinetic current density bounds |j| in mA cm^-2 (defaults to [0.5, 30]). */
  readonly kineticCurrentRangeMaPerCm2?: readonly [number, number];
  /** Minimum contiguous points required for a Tafel window (defaults to 5). */
  readonly minWindowPoints?: number;
}

export interface PolarizationAnalysisResult {
  readonly reactionPolarity: "anodic" | "cathodic";
  readonly equilibriumPotentialVvsRHE: number;
  readonly solutionResistanceOhmCm2: number;
  readonly eta10Mv: number | null;
  readonly eta50Mv: number | null;
  readonly eta100Mv: number | null;
  readonly tafelSlopeMvPerDec: number;
  readonly tafelInterceptMv: number;
  readonly exchangeCurrentDensityMaPerCm2: number;
  readonly tafelRSquared: number;
  readonly linearWindowStartJ: number;
  readonly linearWindowEndJ: number;
  readonly linearWindowJ: readonly [number, number];
  readonly linearWindowPointCount: number;
  readonly usedKineticRangeFallback: boolean;
  readonly correctedPoints: ReadonlyArray<CorrectedPolarizationPoint>;
}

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
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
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
    const residual = ys[i] - (intercept + slope * xs[i]);
    ssRes += residual * residual;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;

  return { slope, intercept, rSquared };
}

function detectPolarizationPolarity(
  rawPoints: ReadonlyArray<{ irCorrectedV: number; jMaPerCm2: number }>,
  equilibriumV: number,
): "anodic" | "cathodic" {
  let maxPosJ = 0;
  let maxNegAbsJ = 0;
  for (const pt of rawPoints) {
    if (pt.jMaPerCm2 > maxPosJ) maxPosJ = pt.jMaPerCm2;
    if (pt.jMaPerCm2 < 0 && -pt.jMaPerCm2 > maxNegAbsJ) maxNegAbsJ = -pt.jMaPerCm2;
  }

  if (maxNegAbsJ > maxPosJ) {
    return "cathodic";
  }

  // Handle datasets where HER/ORR |j| > 0 was recorded unsigned alongside negative/cathodic potentials.
  const sortedByAbsJ = [...rawPoints].sort(
    (a, b) => Math.abs(a.jMaPerCm2) - Math.abs(b.jMaPerCm2),
  );
  const lowPoint = sortedByAbsJ[0];
  const highPoint = sortedByAbsJ[sortedByAbsJ.length - 1];
  if (
    highPoint.irCorrectedV < equilibriumV &&
    highPoint.irCorrectedV < lowPoint.irCorrectedV - 1e-6
  ) {
    return "cathodic";
  }

  return "anodic";
}

/**
 * Interpolates overpotential η (mV) at a target |j| (mA cm^-2) along monotonic sorted |j| data.
 * Uses log-linear interpolation in (log10|j|, η) when |j_low| > 0 so exponential Butler-Volmer /
 * Tafel curves are interpolated without chord-concavity bias.
 */
function interpolateOverpotentialAtCurrentDensity(
  sortedActivePoints: ReadonlyArray<{ absJ: number; etaMv: number }>,
  targetAbsJ: number,
): number | null {
  if (sortedActivePoints.length < 2) {
    return null;
  }

  const minJ = sortedActivePoints[0].absJ;
  const maxJ = sortedActivePoints[sortedActivePoints.length - 1].absJ;
  if (targetAbsJ < minJ - 1e-12 || targetAbsJ > maxJ + 1e-12) {
    return null;
  }

  for (let i = 0; i < sortedActivePoints.length; i += 1) {
    if (Math.abs(sortedActivePoints[i].absJ - targetAbsJ) <= 1e-12) {
      return sortedActivePoints[i].etaMv;
    }
  }

  for (let i = 0; i < sortedActivePoints.length - 1; i += 1) {
    const left = sortedActivePoints[i];
    const right = sortedActivePoints[i + 1];
    if (left.absJ <= targetAbsJ && targetAbsJ <= right.absJ) {
      const span = right.absJ - left.absJ;
      if (span <= 1e-15) {
        return 0.5 * (left.etaMv + right.etaMv);
      }
      if (left.absJ > 1e-9) {
        const logLeft = Math.log10(left.absJ);
        const logRight = Math.log10(right.absJ);
        const logTarget = Math.log10(targetAbsJ);
        const t = (logTarget - logLeft) / (logRight - logLeft);
        return left.etaMv + t * (right.etaMv - left.etaMv);
      }
      const t = (targetAbsJ - left.absJ) / span;
      return left.etaMv + t * (right.etaMv - left.etaMv);
    }
  }

  return null;
}

export function analyzeElectrocatalysisPolarization(
  input: AnalyzePolarizationInput,
): PolarizationAnalysisResult;
export function analyzeElectrocatalysisPolarization(
  points: ReadonlyArray<PolarizationPoint>,
  equilibriumPotentialVvsRHE: number,
  solutionResistanceOhmCm2?: number,
): PolarizationAnalysisResult;
export function analyzeElectrocatalysisPolarization(
  inputOrPoints: AnalyzePolarizationInput | ReadonlyArray<PolarizationPoint>,
  equilibriumPotentialArg?: number,
  solutionResistanceArg?: number,
): PolarizationAnalysisResult {
  const normalizedInput: AnalyzePolarizationInput = Array.isArray(inputOrPoints)
    ? {
        points: inputOrPoints,
        equilibriumPotentialVvsRHE: equilibriumPotentialArg as number,
        solutionResistanceOhmCm2: solutionResistanceArg,
      }
    : (inputOrPoints as AnalyzePolarizationInput);

  const {
    points,
    equilibriumPotentialVvsRHE,
    solutionResistanceOhmCm2 = 0,
    irCompensationFraction = 1,
    kineticCurrentRangeMaPerCm2 = [0.5, 30],
    minWindowPoints = 5,
  } = normalizedInput;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("Polarization analysis requires at least 2 data points.");
  }
  if (!Number.isFinite(equilibriumPotentialVvsRHE)) {
    throw new Error("equilibriumPotentialVvsRHE must be a finite number.");
  }
  if (!Number.isFinite(solutionResistanceOhmCm2) || solutionResistanceOhmCm2 < 0) {
    throw new Error("solutionResistanceOhmCm2 must be a finite non-negative number.");
  }
  if (
    !Number.isFinite(irCompensationFraction) ||
    irCompensationFraction < 0 ||
    irCompensationFraction > 1
  ) {
    throw new Error("irCompensationFraction must lie within [0, 1].");
  }
  const [minKineticJ, maxKineticJ] = kineticCurrentRangeMaPerCm2;
  if (
    !Number.isFinite(minKineticJ) ||
    !Number.isFinite(maxKineticJ) ||
    minKineticJ <= 0 ||
    maxKineticJ <= minKineticJ
  ) {
    throw new Error("kineticCurrentRangeMaPerCm2 must specify positive [minJ, maxJ] with maxJ > minJ.");
  }
  if (!Number.isInteger(minWindowPoints) || minWindowPoints < 2) {
    throw new Error("minWindowPoints must be an integer >= 2.");
  }

  const effectiveRs = solutionResistanceOhmCm2 * irCompensationFraction;

  const preliminary = points.map((pt, index) => {
    if (
      !pt ||
      !Number.isFinite(pt.potentialVvsRHE) ||
      !Number.isFinite(pt.currentDensityMaPerCm2)
    ) {
      throw new Error(`Invalid non-finite polarization point at index ${index}.`);
    }
    // E_corr = E - j * 10^-3 * R_s (E in V, j in mA cm^-2, R_s in Ohm cm^2)
    const irCorrectedV = pt.potentialVvsRHE - pt.currentDensityMaPerCm2 * 1e-3 * effectiveRs;
    return {
      potentialVvsRHE: pt.potentialVvsRHE,
      irCorrectedV,
      jMaPerCm2: pt.currentDensityMaPerCm2,
    };
  });

  const reactionPolarity = detectPolarizationPolarity(
    preliminary,
    equilibriumPotentialVvsRHE,
  );

  const correctedPoints: CorrectedPolarizationPoint[] = preliminary.map((pt) => {
    const overpotentialMv =
      reactionPolarity === "anodic"
        ? (pt.irCorrectedV - equilibriumPotentialVvsRHE) * 1000
        : (equilibriumPotentialVvsRHE - pt.irCorrectedV) * 1000;
    return {
      potentialVvsRHE: pt.potentialVvsRHE,
      irCorrectedPotentialVvsRHE: pt.irCorrectedV,
      currentDensityMaPerCm2: pt.jMaPerCm2,
      absCurrentDensityMaPerCm2: Math.abs(pt.jMaPerCm2),
      overpotentialMv,
    };
  });

  // Active branch points sorted by |j| ascending, merging duplicate |j| observations cleanly.
  const activeBranchRaw = correctedPoints
    .filter((pt) => {
      if (reactionPolarity === "cathodic") {
        // Accept negative j (standard cathodic) or unsigned positive |j| when all currents >= 0.
        const hasNegativeCurrents = correctedPoints.some((p) => p.currentDensityMaPerCm2 < 0);
        return hasNegativeCurrents
          ? pt.currentDensityMaPerCm2 < 0
          : pt.absCurrentDensityMaPerCm2 > 0;
      }
      return pt.currentDensityMaPerCm2 > 0;
    })
    .map((pt) => ({
      absJ: pt.absCurrentDensityMaPerCm2,
      etaMv: pt.overpotentialMv,
    }))
    .sort((a, b) => a.absJ - b.absJ);

  const mergedSortedActive: Array<{ absJ: number; etaMv: number }> = [];
  for (const pt of activeBranchRaw) {
    const prev = mergedSortedActive[mergedSortedActive.length - 1];
    if (prev && Math.abs(prev.absJ - pt.absJ) <= 1e-12) {
      mergedSortedActive[mergedSortedActive.length - 1] = {
        absJ: prev.absJ,
        etaMv: 0.5 * (prev.etaMv + pt.etaMv),
      };
    } else {
      mergedSortedActive.push(pt);
    }
  }

  const eta10Mv = interpolateOverpotentialAtCurrentDensity(mergedSortedActive, 10);
  const eta50Mv = interpolateOverpotentialAtCurrentDensity(mergedSortedActive, 50);
  const eta100Mv = interpolateOverpotentialAtCurrentDensity(mergedSortedActive, 100);

  // Candidate points for Tafel fit: η = a + b log10|j|
  const positiveOverpotentialActive = mergedSortedActive.filter(
    (pt) => pt.absJ > 0 && pt.etaMv > 0,
  );
  if (positiveOverpotentialActive.length < 2) {
    throw new Error(
      "Insufficient active polarization points with |j| > 0 and positive overpotential for Tafel regression.",
    );
  }

  const kineticSubset = positiveOverpotentialActive.filter(
    (pt) => pt.absJ >= minKineticJ - 1e-12 && pt.absJ <= maxKineticJ + 1e-12,
  );

  const usedKineticRangeFallback = kineticSubset.length < minWindowPoints;
  const searchPool = usedKineticRangeFallback ? positiveOverpotentialActive : kineticSubset;
  const effectiveMinWindow = Math.min(minWindowPoints, searchPool.length);

  let bestFit: {
    slope: number;
    intercept: number;
    rSquared: number;
    startJ: number;
    endJ: number;
    pointCount: number;
    decadeSpan: number;
  } | null = null;

  const logJs = searchPool.map((pt) => Math.log10(pt.absJ));
  const etas = searchPool.map((pt) => pt.etaMv);

  for (let start = 0; start <= searchPool.length - effectiveMinWindow; start += 1) {
    for (let end = start + effectiveMinWindow - 1; end < searchPool.length; end += 1) {
      const decadeSpan = logJs[end] - logJs[start];
      if (decadeSpan <= 1e-6) {
        continue;
      }
      const windowLogJ = logJs.slice(start, end + 1);
      const windowEta = etas.slice(start, end + 1);
      const ols = fitOrdinaryLeastSquares(windowLogJ, windowEta);
      // Driving overpotential must increase with log10|j| in a physically valid Tafel region.
      if (ols.slope <= 0) {
        continue;
      }

      const pointCount = end - start + 1;
      const isBetter =
        bestFit === null ||
        ols.rSquared > bestFit.rSquared + 1e-9 ||
        (Math.abs(ols.rSquared - bestFit.rSquared) <= 1e-9 &&
          (decadeSpan > bestFit.decadeSpan + 1e-9 ||
            (Math.abs(decadeSpan - bestFit.decadeSpan) <= 1e-9 &&
              pointCount > bestFit.pointCount)));

      if (isBetter) {
        bestFit = {
          slope: ols.slope,
          intercept: ols.intercept,
          rSquared: ols.rSquared,
          startJ: searchPool[start].absJ,
          endJ: searchPool[end].absJ,
          pointCount,
          decadeSpan,
        };
      }
    }
  }

  if (!bestFit) {
    throw new Error("Unable to locate a valid positive-slope Tafel linear window.");
  }

  const tafelSlopeMvPerDec = Math.abs(bestFit.slope);
  // At equilibrium (η = 0): 0 = a + b log10(j0) => j0 = 10^(-a / b)
  const exchangeCurrentDensityMaPerCm2 = Math.pow(
    10,
    -bestFit.intercept / bestFit.slope,
  );

  return {
    reactionPolarity,
    equilibriumPotentialVvsRHE,
    solutionResistanceOhmCm2,
    eta10Mv,
    eta50Mv,
    eta100Mv,
    tafelSlopeMvPerDec,
    tafelInterceptMv: bestFit.intercept,
    exchangeCurrentDensityMaPerCm2,
    tafelRSquared: bestFit.rSquared,
    linearWindowStartJ: bestFit.startJ,
    linearWindowEndJ: bestFit.endJ,
    linearWindowJ: [bestFit.startJ, bestFit.endJ],
    linearWindowPointCount: bestFit.pointCount,
    usedKineticRangeFallback,
    correctedPoints,
  };
}

// ============================================================================
// 2. Faradaic Efficiency (Direct Charge or Trapezoidal Chronoamperometry)
// ============================================================================

export interface ChronoamperometryPoint {
  readonly timeSec: number;
  readonly currentMa: number;
}

export interface ComputeFaradaicEfficiencyInput {
  /** Number of electrons transferred per product molecule (n > 0). */
  readonly electronsTransferred: number;
  /** Quantified product amount in moles (N_product in mol). */
  readonly productMol?: number;
  /** Optional convenience product amount in millimoles (mmol); used if productMol is omitted. */
  readonly productMmol?: number;
  /** Direct passed charge Q_total in Coulombs (C). */
  readonly totalChargeCoulombs?: number;
  /** Current-time trace for trapezoidal integration when totalChargeCoulombs is not provided. */
  readonly chronoamperometryPoints?: ReadonlyArray<ChronoamperometryPoint>;
}

export interface FaradaicEfficiencyResult {
  readonly faradaicEfficiencyPercent: number;
  readonly faradaicEfficiencyFraction: number;
  readonly theoreticalProductChargeCoulombs: number;
  readonly totalChargeCoulombs: number;
  readonly netSignedChargeCoulombs: number | null;
  readonly chargeSource: "direct" | "trapezoidal_chronoamperometry";
  readonly productMol: number;
  readonly electronsTransferred: number;
  readonly durationSec: number | null;
  readonly averageCurrentMa: number | null;
  readonly exceedsTheoreticalLimit: boolean;
}

export function integrateChronoamperometryCharge(
  chronoamperometryPoints: ReadonlyArray<ChronoamperometryPoint>,
): {
  readonly totalChargeCoulombs: number;
  readonly netSignedChargeCoulombs: number;
  readonly durationSec: number;
  readonly averageCurrentMa: number;
} {
  if (!Array.isArray(chronoamperometryPoints) || chronoamperometryPoints.length < 2) {
    throw new Error(
      "Trapezoidal chronoamperometry integration requires at least 2 (timeSec, currentMa) points.",
    );
  }

  const sorted = chronoamperometryPoints
    .map((pt, idx) => {
      if (!pt || !Number.isFinite(pt.timeSec) || !Number.isFinite(pt.currentMa)) {
        throw new Error(`Invalid non-finite chronoamperometry point at index ${idx}.`);
      }
      return { timeSec: pt.timeSec, currentMa: pt.currentMa };
    })
    .sort((a, b) => a.timeSec - b.timeSec);

  const durationSec = sorted[sorted.length - 1].timeSec - sorted[0].timeSec;
  if (durationSec <= 0) {
    throw new Error("Chronoamperometry points must span a positive time duration.");
  }

  let absChargeCoulombs = 0;
  let netSignedChargeCoulombs = 0;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const dt = sorted[i + 1].timeSec - sorted[i].timeSec;
    const i0Amp = sorted[i].currentMa * 1e-3;
    const i1Amp = sorted[i + 1].currentMa * 1e-3;
    netSignedChargeCoulombs += 0.5 * (i0Amp + i1Amp) * dt;

    if (i0Amp * i1Amp >= 0) {
      absChargeCoulombs += 0.5 * (Math.abs(i0Amp) + Math.abs(i1Amp)) * dt;
    } else {
      // Exact piecewise-linear zero-crossing area split when current switches polarity.
      const abs0 = Math.abs(i0Amp);
      const abs1 = Math.abs(i1Amp);
      const tCross = dt * (abs0 / (abs0 + abs1));
      absChargeCoulombs += 0.5 * abs0 * tCross + 0.5 * abs1 * (dt - tCross);
    }
  }

  if (absChargeCoulombs <= 0) {
    throw new Error("Integrated chronoamperometry total charge must be strictly positive.");
  }

  const averageCurrentMa = (absChargeCoulombs * 1000) / durationSec;
  return {
    totalChargeCoulombs: absChargeCoulombs,
    netSignedChargeCoulombs,
    durationSec,
    averageCurrentMa,
  };
}

export function computeFaradaicEfficiency(
  input: ComputeFaradaicEfficiencyInput,
): FaradaicEfficiencyResult {
  const {
    electronsTransferred,
    productMol: rawProductMol,
    productMmol,
    totalChargeCoulombs: directChargeCoulombs,
    chronoamperometryPoints,
  } = input;

  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred must be a finite positive number.");
  }

  const resolvedProductMol =
    rawProductMol !== undefined
      ? rawProductMol
      : productMmol !== undefined
        ? productMmol * 1e-3
        : NaN;

  if (!Number.isFinite(resolvedProductMol) || resolvedProductMol < 0) {
    throw new Error("productMol (or productMmol) must be a finite non-negative number.");
  }

  let totalChargeCoulombs: number;
  let netSignedChargeCoulombs: number | null = null;
  let durationSec: number | null = null;
  let averageCurrentMa: number | null = null;
  let chargeSource: "direct" | "trapezoidal_chronoamperometry";

  if (directChargeCoulombs !== undefined) {
    if (!Number.isFinite(directChargeCoulombs) || directChargeCoulombs <= 0) {
      throw new Error("totalChargeCoulombs must be a finite positive number.");
    }
    totalChargeCoulombs = directChargeCoulombs;
    chargeSource = "direct";
  } else if (chronoamperometryPoints !== undefined) {
    const integrated = integrateChronoamperometryCharge(chronoamperometryPoints);
    totalChargeCoulombs = integrated.totalChargeCoulombs;
    netSignedChargeCoulombs = integrated.netSignedChargeCoulombs;
    durationSec = integrated.durationSec;
    averageCurrentMa = integrated.averageCurrentMa;
    chargeSource = "trapezoidal_chronoamperometry";
  } else {
    throw new Error(
      "Either totalChargeCoulombs or chronoamperometryPoints must be provided.",
    );
  }

  const theoreticalProductChargeCoulombs =
    electronsTransferred * FARADAY_CONSTANT_C_PER_MOL * resolvedProductMol;
  const faradaicEfficiencyFraction =
    theoreticalProductChargeCoulombs / totalChargeCoulombs;
  const faradaicEfficiencyPercent = faradaicEfficiencyFraction * 100;

  return {
    faradaicEfficiencyPercent,
    faradaicEfficiencyFraction,
    theoreticalProductChargeCoulombs,
    totalChargeCoulombs,
    netSignedChargeCoulombs,
    chargeSource,
    productMol: resolvedProductMol,
    electronsTransferred,
    durationSec,
    averageCurrentMa,
    exceedsTheoreticalLimit: faradaicEfficiencyPercent > 100 + 1e-6,
  };
}

// ============================================================================
// 3. Double-Layer Capacitance (C_dl) & ECSA
// ============================================================================

export type CdlScanRatePoint =
  | {
      readonly scanRateMvPerSec: number;
      readonly jAnodicMaPerCm2: number;
      readonly jCathodicMaPerCm2: number;
    }
  | {
      readonly scanRateMvPerSec: number;
      readonly anodicCurrentDensityMaPerCm2: number;
      readonly cathodicCurrentDensityMaPerCm2: number;
    }
  | {
      readonly scanRateMvPerSec: number;
      readonly halfDeltaJMaPerCm2: number;
    };

export interface CdlAndEcsaOptions {
  /** Geometric electrode area in cm^2 (defaults to 1.0 cm^2). */
  readonly geometricAreaCm2?: number;
  /** Specific capacitance C_s in mF cm^-2 (defaults to 0.040 mF cm^-2). */
  readonly specificCsMfPerCm2?: number;
}

export interface ComputeCdlAndEcsaInput extends CdlAndEcsaOptions {
  readonly points: ReadonlyArray<CdlScanRatePoint>;
}

export interface CdlRegressionPoint {
  readonly scanRateMvPerSec: number;
  readonly halfDeltaJMaPerCm2: number;
  readonly fittedHalfDeltaJMaPerCm2: number;
}

export interface CdlAndEcsaResult {
  readonly cdlMfPerCm2: number;
  readonly cdlTotalMf: number;
  readonly interceptMaPerCm2: number;
  readonly rSquared: number;
  readonly ecsaCm2: number;
  readonly roughnessFactor: number;
  readonly specificCsMfPerCm2: number;
  readonly geometricAreaCm2: number;
  readonly regressionPoints: ReadonlyArray<CdlRegressionPoint>;
}

function extractHalfDeltaJMaPerCm2(pt: CdlScanRatePoint, index: number): number {
  if ("halfDeltaJMaPerCm2" in pt && Number.isFinite(pt.halfDeltaJMaPerCm2)) {
    return pt.halfDeltaJMaPerCm2;
  }
  if (
    "jAnodicMaPerCm2" in pt &&
    Number.isFinite(pt.jAnodicMaPerCm2) &&
    Number.isFinite(pt.jCathodicMaPerCm2)
  ) {
    return 0.5 * (pt.jAnodicMaPerCm2 - pt.jCathodicMaPerCm2);
  }
  if (
    "anodicCurrentDensityMaPerCm2" in pt &&
    Number.isFinite(pt.anodicCurrentDensityMaPerCm2) &&
    Number.isFinite(pt.cathodicCurrentDensityMaPerCm2)
  ) {
    return (
      0.5 *
      (pt.anodicCurrentDensityMaPerCm2 - pt.cathodicCurrentDensityMaPerCm2)
    );
  }
  throw new Error(`Invalid non-finite capacitive CV current density point at index ${index}.`);
}

export function computeCdlAndEcsa(input: ComputeCdlAndEcsaInput): CdlAndEcsaResult;
export function computeCdlAndEcsa(
  points: ReadonlyArray<CdlScanRatePoint>,
  options?: CdlAndEcsaOptions,
): CdlAndEcsaResult;
export function computeCdlAndEcsa(
  inputOrPoints: ComputeCdlAndEcsaInput | ReadonlyArray<CdlScanRatePoint>,
  optionsArg?: CdlAndEcsaOptions,
): CdlAndEcsaResult {
  const normalized: ComputeCdlAndEcsaInput = Array.isArray(inputOrPoints)
    ? { points: inputOrPoints, ...optionsArg }
    : (inputOrPoints as ComputeCdlAndEcsaInput);

  const {
    points,
    geometricAreaCm2 = 1.0,
    specificCsMfPerCm2 = DEFAULT_SPECIFIC_CAPACITANCE_MF_PER_CM2,
  } = normalized;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("C_dl linear regression requires at least 2 scan-rate data points.");
  }
  if (!Number.isFinite(geometricAreaCm2) || geometricAreaCm2 <= 0) {
    throw new Error("geometricAreaCm2 must be a finite positive number.");
  }
  if (!Number.isFinite(specificCsMfPerCm2) || specificCsMfPerCm2 <= 0) {
    throw new Error("specificCsMfPerCm2 must be a finite positive number.");
  }

  const parsed = points.map((pt, idx) => {
    if (!pt || !Number.isFinite(pt.scanRateMvPerSec) || pt.scanRateMvPerSec <= 0) {
      throw new Error(`scanRateMvPerSec must be a finite positive number at index ${idx}.`);
    }
    const halfDeltaJMaPerCm2 = extractHalfDeltaJMaPerCm2(pt, idx);
    return {
      scanRateMvPerSec: pt.scanRateMvPerSec,
      halfDeltaJMaPerCm2,
    };
  });

  // Note: Δj/2 is in mA cm^-2 and ν is in mV s^-1.
  // Since (mA cm^-2) / (mV s^-1) = (10^-3 A cm^-2) / (10^-3 V s^-1) = F cm^-2 = 1000 mF cm^-2,
  // regressing Δj/2 (mA cm^-2) against ν (V s^-1 = scanRateMvPerSec * 1e-3) yields slope directly in mF cm^-2!
  const scanRatesVPerSec = parsed.map((pt) => pt.scanRateMvPerSec * 1e-3);
  const halfDeltaJs = parsed.map((pt) => pt.halfDeltaJMaPerCm2);

  const ols = fitOrdinaryLeastSquares(scanRatesVPerSec, halfDeltaJs);
  if (ols.slope <= 0) {
    throw new Error(
      "Computed double-layer capacitance C_dl must be strictly positive (Δj/2 must increase with scan rate).",
    );
  }

  const cdlMfPerCm2 = ols.slope;
  const cdlTotalMf = cdlMfPerCm2 * geometricAreaCm2;
  const ecsaCm2 = cdlTotalMf / specificCsMfPerCm2;
  const roughnessFactor = cdlMfPerCm2 / specificCsMfPerCm2;

  const regressionPoints: CdlRegressionPoint[] = parsed.map((pt) => ({
    scanRateMvPerSec: pt.scanRateMvPerSec,
    halfDeltaJMaPerCm2: pt.halfDeltaJMaPerCm2,
    fittedHalfDeltaJMaPerCm2: ols.intercept + cdlMfPerCm2 * (pt.scanRateMvPerSec * 1e-3),
  }));

  return {
    cdlMfPerCm2,
    cdlTotalMf,
    interceptMaPerCm2: ols.intercept,
    rSquared: ols.rSquared,
    ecsaCm2,
    roughnessFactor,
    specificCsMfPerCm2,
    geometricAreaCm2,
    regressionPoints,
  };
}

// ============================================================================
// 4. Randles Circuit EIS Nyquist Complex Impedance Fitter
// ============================================================================

export interface NyquistImpedancePoint {
  readonly frequencyHz: number;
  /** Real part of impedance Z' (Ohm). */
  readonly zRealOhm: number;
  /** Negated imaginary part -Z'' > 0 (Ohm, capacitive Nyquist convention). */
  readonly zImagNegOhm: number;
}

export interface FitRandlesNyquistInput {
  readonly points: ReadonlyArray<NyquistImpedancePoint>;
  readonly maxIterations?: number;
  readonly tolerance?: number;
}

export interface FittedNyquistPoint extends NyquistImpedancePoint {
  readonly fittedZRealOhm: number;
  readonly fittedZImagNegOhm: number;
  readonly residualOhm: number;
}

export interface RandlesNyquistFitResult {
  readonly rsOhm: number;
  readonly rctOhm: number;
  readonly cdlFarad: number;
  readonly omegaMaxRadPerSec: number;
  readonly characteristicFrequencyHz: number;
  readonly rmseOhm: number;
  readonly componentRmseOhm: number;
  readonly circleCenterRealOhm: number;
  readonly circleRadiusOhm: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly fittedPoints: ReadonlyArray<FittedNyquistPoint>;
}

/** Solves a 3x3 linear system A * x = b using Gaussian elimination with partial pivoting. */
function solveLinear3x3(
  matrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
  rhs: readonly [number, number, number],
): [number, number, number] | null {
  const aug = [
    [matrix[0][0], matrix[0][1], matrix[0][2], rhs[0]],
    [matrix[1][0], matrix[1][1], matrix[1][2], rhs[1]],
    [matrix[2][0], matrix[2][1], matrix[2][2], rhs[2]],
  ];

  for (let col = 0; col < 3; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let row = col + 1; row < 3; row += 1) {
      const candidate = Math.abs(aug[row][col]);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (maxAbs <= 1e-18 || !Number.isFinite(maxAbs)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let row = col + 1; row < 3; row += 1) {
      const factor = aug[row][col] / pivot;
      for (let k = col; k < 4; k += 1) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  const x: [number, number, number] = [0, 0, 0];
  for (let row = 2; row >= 0; row -= 1) {
    let sum = aug[row][3];
    for (let col = row + 1; col < 3; col += 1) {
      sum -= aug[row][col] * x[col];
    }
    x[row] = sum / aug[row][row];
    if (!Number.isFinite(x[row])) {
      return null;
    }
  }
  return x;
}

function evaluateRandlesResiduals(
  omegas: ReadonlyArray<number>,
  zReals: ReadonlyArray<number>,
  zImagNegs: ReadonlyArray<number>,
  rs: number,
  rct: number,
  tau: number,
): {
  readonly ssr: number;
  readonly resRe: ReadonlyArray<number>;
  readonly resIm: ReadonlyArray<number>;
} {
  const n = omegas.length;
  const resRe = new Array<number>(n);
  const resIm = new Array<number>(n);
  let ssr = 0;

  for (let k = 0; k < n; k += 1) {
    const u = omegas[k] * tau;
    const denom = 1 + u * u;
    const modelRe = rs + rct / denom;
    const modelImNeg = (rct * u) / denom;
    const dr = modelRe - zReals[k];
    const di = modelImNeg - zImagNegs[k];
    resRe[k] = dr;
    resIm[k] = di;
    ssr += dr * dr + di * di;
  }

  return { ssr, resRe, resIm };
}

export function fitRandlesNyquistImpedance(
  points: ReadonlyArray<NyquistImpedancePoint>,
): RandlesNyquistFitResult;
export function fitRandlesNyquistImpedance(
  input: FitRandlesNyquistInput,
): RandlesNyquistFitResult;
export function fitRandlesNyquistImpedance(
  pointsOrInput: ReadonlyArray<NyquistImpedancePoint> | FitRandlesNyquistInput,
): RandlesNyquistFitResult {
  const normalized: FitRandlesNyquistInput = Array.isArray(pointsOrInput)
    ? { points: pointsOrInput }
    : (pointsOrInput as FitRandlesNyquistInput);

  const { points, maxIterations = 80, tolerance = 1e-12 } = normalized;

  if (!Array.isArray(points) || points.length < 3) {
    throw new Error(
      "Randles Nyquist impedance fit requires at least 3 frequency points.",
    );
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new Error("maxIterations must be a positive integer.");
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error("tolerance must be a finite positive number.");
  }

  const n = points.length;
  const omegas: number[] = [];
  const zReals: number[] = [];
  const zImagNegs: number[] = [];
  let hasPositiveCapacitiveArc = false;

  for (let i = 0; i < n; i += 1) {
    const pt = points[i];
    if (
      !pt ||
      !Number.isFinite(pt.frequencyHz) ||
      pt.frequencyHz <= 0 ||
      !Number.isFinite(pt.zRealOhm) ||
      !Number.isFinite(pt.zImagNegOhm)
    ) {
      throw new Error(`Invalid Nyquist impedance point at index ${i}.`);
    }
    if (pt.zImagNegOhm > 0) {
      hasPositiveCapacitiveArc = true;
    }
    omegas.push(2 * Math.PI * pt.frequencyHz);
    zReals.push(pt.zRealOhm);
    zImagNegs.push(pt.zImagNegOhm);
  }

  if (!hasPositiveCapacitiveArc) {
    throw new Error(
      "Randles capacitive semicircle fit requires at least one point with zImagNegOhm > 0.",
    );
  }

  // Stage 1: Algebraic circle fit on (Z' - x_c)^2 + (-Z'')^2 = r^2
  // Expanding: Z'^2 + (-Z'')^2 = 2*x_c*Z' + (r^2 - x_c^2) = beta1 * Z' + beta0
  const ws = zReals.map((zr, idx) => zr * zr + zImagNegs[idx] * zImagNegs[idx]);
  let rsInit: number;
  let rctInit: number;

  const minZReal = Math.min(...zReals);
  const maxZReal = Math.max(...zReals);
  const maxZImagNeg = Math.max(...zImagNegs);

  if (maxZReal - minZReal > 1e-12) {
    const circleOls = fitOrdinaryLeastSquares(zReals, ws);
    const xCenter = 0.5 * circleOls.slope;
    const radiusSq = circleOls.intercept + xCenter * xCenter;
    const radius =
      radiusSq > 1e-12
        ? Math.sqrt(radiusSq)
        : Math.max(maxZImagNeg, 0.5 * (maxZReal - minZReal), 1e-3);
    rctInit = Math.max(2 * radius, 1e-6);
    rsInit = Math.max(0, xCenter - radius);
  } else {
    rctInit = Math.max(2 * maxZImagNeg, 1e-3);
    rsInit = Math.max(0, minZReal);
  }

  // Initial relaxation time constant tau = R_ct * C_dl = 1 / omega_max
  // From Randles identity: (-Z'') / (Z' - R_s) = omega * tau
  const tauCandidates: number[] = [];
  let peakIdx = 0;
  for (let k = 0; k < n; k += 1) {
    if (zImagNegs[k] > zImagNegs[peakIdx]) {
      peakIdx = k;
    }
    const deltaReal = zReals[k] - rsInit;
    if (deltaReal > 1e-9 && zImagNegs[k] > 1e-9) {
      const tauEst = zImagNegs[k] / (omegas[k] * deltaReal);
      if (Number.isFinite(tauEst) && tauEst > 0) {
        tauCandidates.push(tauEst);
      }
    }
  }

  tauCandidates.sort((a, b) => a - b);
  let tauInit =
    tauCandidates.length > 0
      ? tauCandidates[Math.floor(tauCandidates.length / 2)]
      : 1 / omegas[peakIdx];
  if (!Number.isFinite(tauInit) || tauInit <= 0) {
    tauInit = 1 / omegas[peakIdx];
  }

  // Stage 2: Damped Nonlinear Gauss-Newton (Levenberg-Marquardt) in (R_s, R_ct, ln(tau))
  // Parameterizing ln(tau) = -ln(omega_max) keeps Jacobian columns O(1..R_ct) regardless of C_dl scale.
  let rs = rsInit;
  let rct = rctInit;
  let logTau = Math.log(tauInit);
  let evalCurr = evaluateRandlesResiduals(
    omegas,
    zReals,
    zImagNegs,
    rs,
    rct,
    Math.exp(logTau),
  );

  let lambda = 1e-6;
  let converged = false;
  let iterations = 0;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    iterations = iter + 1;
    const tau = Math.exp(logTau);

    let jtj00 = 0;
    let jtj01 = 0;
    let jtj02 = 0;
    let jtj11 = 0;
    let jtj12 = 0;
    let jtj22 = 0;

    let jtr0 = 0;
    let jtr1 = 0;
    let jtr2 = 0;

    for (let k = 0; k < n; k += 1) {
      const u = omegas[k] * tau;
      const u2 = u * u;
      const denom = 1 + u2;
      const denom2 = denom * denom;

      // Partial derivatives of Z'_model(omega_k) wrt [R_s, R_ct, ln(tau)]
      const jRe0 = 1;
      const jRe1 = 1 / denom;
      const jRe2 = (-2 * rct * u2) / denom2;

      // Partial derivatives of -Z''_model(omega_k) wrt [R_s, R_ct, ln(tau)]
      const jIm0 = 0;
      const jIm1 = u / denom;
      const jIm2 = (rct * u * (1 - u2)) / denom2;

      const rRe = evalCurr.resRe[k];
      const rIm = evalCurr.resIm[k];

      jtj00 += jRe0 * jRe0 + jIm0 * jIm0;
      jtj01 += jRe0 * jRe1 + jIm0 * jIm1;
      jtj02 += jRe0 * jRe2 + jIm0 * jIm2;
      jtj11 += jRe1 * jRe1 + jIm1 * jIm1;
      jtj12 += jRe1 * jRe2 + jIm1 * jIm2;
      jtj22 += jRe2 * jRe2 + jIm2 * jIm2;

      jtr0 += jRe0 * rRe + jIm0 * rIm;
      jtr1 += jRe1 * rRe + jIm1 * rIm;
      jtr2 += jRe2 * rRe + jIm2 * rIm;
    }

    const gradInfNorm = Math.max(Math.abs(jtr0), Math.abs(jtr1), Math.abs(jtr2));
    if (gradInfNorm <= tolerance * 1e-2 || evalCurr.ssr <= 1e-28) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let subTry = 0; subTry < 12; subTry += 1) {
      const dampedMatrix: [
        [number, number, number],
        [number, number, number],
        [number, number, number],
      ] = [
        [jtj00 + lambda * Math.max(1, jtj00), jtj01, jtj02],
        [jtj01, jtj11 + lambda * Math.max(1, jtj11), jtj12],
        [jtj02, jtj12, jtj22 + lambda * Math.max(1, jtj22)],
      ];
      const delta = solveLinear3x3(dampedMatrix, [-jtr0, -jtr1, -jtr2]);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const candidateRs = Math.max(0, rs + delta[0]);
      const candidateRct = Math.max(1e-9, rct + delta[1]);
      const clampedDeltaLogTau = Math.max(-3, Math.min(3, delta[2]));
      const candidateLogTau = Math.max(-45, Math.min(15, logTau + clampedDeltaLogTau));
      const candidateEval = evaluateRandlesResiduals(
        omegas,
        zReals,
        zImagNegs,
        candidateRs,
        candidateRct,
        Math.exp(candidateLogTau),
      );

      if (candidateEval.ssr <= evalCurr.ssr + 1e-24) {
        const relStep = Math.max(
          Math.abs(candidateRs - rs) / Math.max(1, rs),
          Math.abs(candidateRct - rct) / Math.max(1, rct),
          Math.abs(candidateLogTau - logTau),
        );
        rs = candidateRs;
        rct = candidateRct;
        logTau = candidateLogTau;
        evalCurr = candidateEval;
        lambda = Math.max(1e-12, lambda * 0.2);
        stepAccepted = true;
        if (relStep <= tolerance) {
          converged = true;
        }
        break;
      }

      lambda *= 10;
    }

    if (converged) {
      break;
    }
    if (!stepAccepted) {
      converged = gradInfNorm <= 1e-5;
      break;
    }
  }

  const finalTau = Math.exp(logTau);
  const omegaMaxRadPerSec = 1 / finalTau;
  const characteristicFrequencyHz = omegaMaxRadPerSec / (2 * Math.PI);
  const cdlFarad = finalTau / rct;
  const rmseOhm = Math.sqrt(evalCurr.ssr / n);
  const componentRmseOhm = Math.sqrt(evalCurr.ssr / (2 * n));

  const fittedPoints: FittedNyquistPoint[] = points.map((pt, k) => {
    const u = omegas[k] * finalTau;
    const denom = 1 + u * u;
    const fittedZRealOhm = rs + rct / denom;
    const fittedZImagNegOhm = (rct * u) / denom;
    const residualOhm = Math.hypot(
      fittedZRealOhm - pt.zRealOhm,
      fittedZImagNegOhm - pt.zImagNegOhm,
    );
    return {
      frequencyHz: pt.frequencyHz,
      zRealOhm: pt.zRealOhm,
      zImagNegOhm: pt.zImagNegOhm,
      fittedZRealOhm,
      fittedZImagNegOhm,
      residualOhm,
    };
  });

  return {
    rsOhm: rs,
    rctOhm: rct,
    cdlFarad,
    omegaMaxRadPerSec,
    characteristicFrequencyHz,
    rmseOhm,
    componentRmseOhm,
    circleCenterRealOhm: rs + 0.5 * rct,
    circleRadiusOhm: 0.5 * rct,
    iterations,
    converged,
    fittedPoints,
  };
}
