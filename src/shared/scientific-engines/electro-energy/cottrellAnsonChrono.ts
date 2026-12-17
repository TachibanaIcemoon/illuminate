/**
 * Deterministic Cottrell Chronoamperometry & Anson Chronocoulometry numerical engine:
 *  1. Cottrell Chronoamperometry (`|i(t)| = n*F*A*D^(1/2)*C0* / (pi^(1/2)*t^(1/2)) + i_bg`):
 *     - Linear regression of `i` vs `t^(-1/2)` and point-by-point `|i| * t^(1/2)` Cottrell product analysis.
 *     - Solves for diffusion coefficient `D (cm^2/s)` (given electrode area `A`) or electroactive
 *       surface area `A (cm^2)` + roughness factor (given benchmark diffusivity `D`).
 *     - Optional automated Cottrell plateau window finder rejecting early `R_u * C_dl` charging
 *       transients and late convective drift.
 *  2. Single-Step Anson Chronocoulometry (`|Q(t)| = 2*n*F*A*D^(1/2)*C0* * t^(1/2) / pi^(1/2) + Q_dl + n_ads*F*A*Gamma`):
 *     - Linear regression of `|Q|` vs `t^(1/2)` resolving double-layer charge `Q_dl` (via direct `Q_dl`,
 *       blank-electrolyte chronocoulometry intercept, or `C_dl * A * |DeltaE|`) and extracting
 *       surface-adsorbed monolayer coverage `Gamma (mol/cm^2)`, molecular density, and molecular footprint (`A^2`).
 *  3. Double-Potential-Step Anson Chronocoulometry (DPSCC):
 *     - Joint forward (`0 < t <= tau`, `Q_f` vs `t^(1/2)`) and reverse (`t > tau`, `Q_r` vs
 *       `theta = tau^(1/2) + (t - tau)^(1/2) - t^(1/2)`) analysis supporting both standard linear
 *       Anson intercept subtraction and exact Christie-Lauer-Osteryoung `(2/pi)*arctan(sqrt((t - tau)/tau))`
 *       desorption-diffusion deconvolution.
 */

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** 2019 SI exact Avogadro constant N_A (mol^-1). */
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

const SQRT_PI = Math.sqrt(Math.PI);

// ============================================================================
// Shared Types & Internal Numerical Regression Helpers
// ============================================================================

export interface BulkConcentrationSpec {
  /** Bulk electroactive species concentration C0* in mol cm^-3 (native CGS electrochemical unit). */
  readonly bulkConcentrationMolPerCm3?: number;
  /** Bulk electroactive species concentration C0* in mol L^-1 (M); 1 M = 1e-3 mol cm^-3. */
  readonly bulkConcentrationMolPerL?: number;
  /** Bulk electroactive species concentration C0* in mmol L^-1 (mM); 1 mM = 1e-6 mol cm^-3. */
  readonly bulkConcentrationMm?: number;
}

interface LinearRegressionSummary {
  readonly slope: number;
  readonly intercept: number;
  readonly slopeStdErr: number;
  readonly interceptStdErr: number;
  readonly rSquared: number;
  readonly rmse: number;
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
    throw new Error("Linear regression requires distinct time coordinates.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = ys[i] - (intercept + slope * xs[i]);
    ssRes += residual * residual;
  }

  const rmse = Math.sqrt(ssRes / n);
  const residualVariance = n > 2 ? ssRes / (n - 2) : 0;
  const slopeStdErr = Math.sqrt(residualVariance / sxx);
  const interceptStdErr = Math.sqrt(
    residualVariance * (1 / n + (meanX * meanX) / sxx),
  );

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;

  return {
    slope,
    intercept,
    slopeStdErr,
    interceptStdErr,
    rSquared,
    rmse,
  };
}

function fitOriginLeastSquares(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): LinearRegressionSummary {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new Error("Origin linear regression requires at least 2 paired data points.");
  }

  let sumXX = 0;
  let sumXY = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumXX += xs[i] * xs[i];
    sumXY += xs[i] * ys[i];
    sumY += ys[i];
  }

  if (sumXX <= 0) {
    throw new Error("Origin linear regression requires positive independent variable values.");
  }

  const slope = sumXY / sumXX;
  const meanY = sumY / n;

  let ssRes = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = ys[i] - slope * xs[i];
    ssRes += residual * residual;
    const dy = ys[i] - meanY;
    syy += dy * dy;
  }

  const rmse = Math.sqrt(ssRes / n);
  const residualVariance = n > 1 ? ssRes / (n - 1) : 0;
  const slopeStdErr = Math.sqrt(residualVariance / sumXX);
  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;

  return {
    slope,
    intercept: 0,
    slopeStdErr,
    interceptStdErr: 0,
    rSquared,
    rmse,
  };
}

/** Solves a 3x3 linear system A * x = b via Gaussian elimination with partial pivoting. */
function solveLinear3x3(
  matrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
  rhs: readonly [number, number, number],
): [number, number, number] {
  const aug: number[][] = [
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

    if (maxAbs <= 1e-18) {
      throw new Error("Singular normal-equation matrix in 3-parameter chronocoulometry fit.");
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

  const sol: [number, number, number] = [0, 0, 0];
  for (let row = 2; row >= 0; row -= 1) {
    let acc = aug[row][3];
    for (let k = row + 1; k < 3; k += 1) {
      acc -= aug[row][k] * sol[k];
    }
    sol[row] = acc / aug[row][row];
  }
  return sol;
}

function resolveBulkConcentrationMolPerCm3(
  spec: BulkConcentrationSpec,
  options: { readonly required: boolean; readonly allowZero: boolean },
): number | null {
  const providedCount =
    (spec.bulkConcentrationMolPerCm3 !== undefined ? 1 : 0) +
    (spec.bulkConcentrationMolPerL !== undefined ? 1 : 0) +
    (spec.bulkConcentrationMm !== undefined ? 1 : 0);

  if (providedCount > 1) {
    throw new Error(
      "Specify only one bulk concentration field (bulkConcentrationMolPerCm3, bulkConcentrationMolPerL, or bulkConcentrationMm).",
    );
  }

  if (providedCount === 0) {
    if (options.required) {
      throw new Error(
        "A bulk concentration (bulkConcentrationMolPerCm3, bulkConcentrationMolPerL, or bulkConcentrationMm) is required.",
      );
    }
    return null;
  }

  const cMolPerCm3 =
    spec.bulkConcentrationMolPerCm3 !== undefined
      ? spec.bulkConcentrationMolPerCm3
      : spec.bulkConcentrationMolPerL !== undefined
        ? spec.bulkConcentrationMolPerL * 1e-3
        : (spec.bulkConcentrationMm as number) * 1e-6;

  if (!Number.isFinite(cMolPerCm3)) {
    throw new Error("Bulk concentration must be a finite number.");
  }
  if (options.allowZero ? cMolPerCm3 < 0 : cMolPerCm3 <= 0) {
    throw new Error(
      options.allowZero
        ? "Bulk concentration must be non-negative."
        : "Bulk concentration must be strictly positive.",
    );
  }

  return cMolPerCm3;
}

function detectDominantPolarity(
  signedValues: ReadonlyArray<number>,
): "anodic" | "cathodic" {
  let sumSigned = 0;
  let maxPos = 0;
  let maxNegAbs = 0;
  for (const val of signedValues) {
    sumSigned += val;
    if (val > maxPos) maxPos = val;
    if (val < 0 && -val > maxNegAbs) maxNegAbs = -val;
  }
  if (sumSigned < 0 || (sumSigned === 0 && maxNegAbs > maxPos)) {
    return "cathodic";
  }
  return "anodic";
}

function validateTimeWindowBounds(
  minTimeSec?: number,
  maxTimeSec?: number,
): void {
  if (minTimeSec !== undefined && (!Number.isFinite(minTimeSec) || minTimeSec <= 0)) {
    throw new Error("minTimeSec must be a finite positive number (t > 0).");
  }
  if (maxTimeSec !== undefined && (!Number.isFinite(maxTimeSec) || maxTimeSec <= 0)) {
    throw new Error("maxTimeSec must be a finite positive number (t > 0).");
  }
  if (
    minTimeSec !== undefined &&
    maxTimeSec !== undefined &&
    maxTimeSec <= minTimeSec
  ) {
    throw new Error("maxTimeSec must be strictly greater than minTimeSec.");
  }
}

// ============================================================================
// 1. Cottrell Chronoamperometry (`i vs t^-1/2` & `|i| * t^(1/2)`)
// ============================================================================

export type CottrellChronoPoint =
  | {
      readonly timeSec: number;
      /** Measured step current in Amperes (A). */
      readonly currentAmp: number;
    }
  | {
      readonly timeSec: number;
      /** Measured step current in milliamperes (mA). */
      readonly currentMa: number;
    }
  | {
      readonly timeSec: number;
      /** Measured step current in microamperes (uA). */
      readonly currentUa: number;
    };

export type CottrellTargetParameter =
  | "diffusion_coefficient"
  | "electroactive_area";

export interface EvaluateTheoreticalCottrellInput extends BulkConcentrationSpec {
  readonly timeSec: number;
  readonly electronsTransferred: number;
  readonly areaCm2: number;
  readonly diffusionCoefficientCm2PerSec: number;
  readonly backgroundCurrentAmp?: number;
}

export interface TheoreticalCottrellEvaluation {
  readonly cottrellSlopeAmpSqrtSec: number;
  readonly faradaicCurrentAmp: number;
  readonly totalCurrentAmp: number;
  readonly cottrellProductAmpSqrtSec: number;
}

export function evaluateCottrellCurrentAmp(
  input: EvaluateTheoreticalCottrellInput,
): TheoreticalCottrellEvaluation {
  const {
    timeSec,
    electronsTransferred,
    areaCm2,
    diffusionCoefficientCm2PerSec,
    backgroundCurrentAmp = 0,
  } = input;

  if (!Number.isFinite(timeSec) || timeSec <= 0) {
    throw new Error("timeSec must be a finite positive number (t > 0).");
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred must be a finite positive number.");
  }
  if (!Number.isFinite(areaCm2) || areaCm2 <= 0) {
    throw new Error("areaCm2 must be a finite positive number.");
  }
  if (
    !Number.isFinite(diffusionCoefficientCm2PerSec) ||
    diffusionCoefficientCm2PerSec <= 0
  ) {
    throw new Error("diffusionCoefficientCm2PerSec must be a finite positive number.");
  }
  if (!Number.isFinite(backgroundCurrentAmp)) {
    throw new Error("backgroundCurrentAmp must be a finite number.");
  }

  const c0MolPerCm3 = resolveBulkConcentrationMolPerCm3(input, {
    required: true,
    allowZero: false,
  }) as number;

  const cottrellSlopeAmpSqrtSec =
    (electronsTransferred *
      FARADAY_CONSTANT_C_PER_MOL *
      areaCm2 *
      Math.sqrt(diffusionCoefficientCm2PerSec) *
      c0MolPerCm3) /
    SQRT_PI;
  const faradaicCurrentAmp = cottrellSlopeAmpSqrtSec / Math.sqrt(timeSec);
  const totalCurrentAmp = faradaicCurrentAmp + backgroundCurrentAmp;

  return {
    cottrellSlopeAmpSqrtSec,
    faradaicCurrentAmp,
    totalCurrentAmp,
    cottrellProductAmpSqrtSec: Math.abs(totalCurrentAmp) * Math.sqrt(timeSec),
  };
}

export interface AnalyzeCottrellInput extends BulkConcentrationSpec {
  /** Chronoamperometry current-time points (all fitted points require t > 0). */
  readonly points: ReadonlyArray<CottrellChronoPoint>;
  /** Stoichiometric electrons transferred per redox molecule n (n > 0). */
  readonly electronsTransferred: number;
  /** Electroactive electrode area A in cm^2 (required when solving for diffusion coefficient D). */
  readonly areaCm2?: number;
  /** Optional geometric area A_geo in cm^2 used to compute roughness factor R_f = A / A_geo. */
  readonly geometricAreaCm2?: number;
  /** Known diffusion coefficient D in cm^2 s^-1 (required when solving for electroactive area A). */
  readonly diffusionCoefficientCm2PerSec?: number;
  /**
   * Target parameter to solve for ("diffusion_coefficient" | "electroactive_area").
   * Automatically inferred when omitted from whichever of `areaCm2` or `diffusionCoefficientCm2PerSec` is omitted.
   */
  readonly solveFor?: CottrellTargetParameter;
  /** Optional lower time cutoff t_min (s) to exclude early R_u * C_dl charging transients. */
  readonly minTimeSec?: number;
  /** Optional upper time cutoff t_max (s) to exclude late natural-convection drift. */
  readonly maxTimeSec?: number;
  /** If true, regresses i = K * t^(-1/2) through the origin (i_bg = 0). Defaults to false. */
  readonly forceZeroIntercept?: boolean;
  /**
   * If true, automatically locates the flattest contiguous `|i| * t^(1/2)` Cottrell plateau window
   * of at least `minWindowPoints` points, rejecting early charging spikes and late convection.
   */
  readonly autoSelectPlateauWindow?: boolean;
  /** Minimum contiguous points required when `autoSelectPlateauWindow` is true (defaults to 5). */
  readonly minWindowPoints?: number;
}

export interface CottrellEvaluatedPoint {
  readonly timeSec: number;
  readonly invSqrtTimePerSqrtSec: number;
  readonly currentAmp: number;
  readonly absCurrentAmp: number;
  readonly cottrellProductAmpSqrtSec: number;
  readonly fittedCurrentAmp: number;
  readonly residualAmp: number;
}

export interface CottrellAnalysisResult {
  readonly solvedParameter: CottrellTargetParameter;
  readonly polarity: "anodic" | "cathodic";
  /** Positive Cottrell slope magnitude K = |di / d(t^-1/2)| = n*F*A*D^(1/2)*C0* / pi^(1/2) (A s^(1/2)). */
  readonly cottrellSlopeAmpSqrtSec: number;
  /** Signed OLS slope di / d(t^-1/2) (A s^(1/2)). */
  readonly signedSlopeAmpSqrtSec: number;
  /** Standard error of the Cottrell slope (A s^(1/2)). */
  readonly slopeStdErrAmpSqrtSec: number;
  /** Signed extrapolated t -> infinity (t^-1/2 -> 0) background/steady-state current intercept (A). */
  readonly interceptCurrentAmp: number;
  /** Standard error of the current intercept (A). */
  readonly interceptStdErrAmp: number;
  /** Coefficient of determination R^2 for i vs t^(-1/2). */
  readonly rSquared: number;
  /** Root-mean-square current residual (A). */
  readonly rmseAmp: number;
  /** Mean of |i(t)| * t^(1/2) across the fitted window (A s^(1/2)). */
  readonly meanCottrellProductAmpSqrtSec: number;
  /** Sample standard deviation of |i(t)| * t^(1/2) across the fitted window (A s^(1/2)). */
  readonly cottrellProductStdDevAmpSqrtSec: number;
  /** Relative standard deviation (CV%) of |i(t)| * t^(1/2) across the fitted window (%). */
  readonly cottrellProductRsdPercent: number;
  /** Diffusion coefficient D in cm^2 s^-1 (solved or input). */
  readonly diffusionCoefficientCm2PerSec: number;
  /** Diffusion coefficient D estimated directly from mean(|i| * t^(1/2)) assuming zero steady-state offset (cm^2 s^-1). */
  readonly zeroOffsetProductDiffusionCm2PerSec: number;
  /** Electroactive surface area A in cm^2 (solved or input). */
  readonly electroactiveAreaCm2: number;
  /** Electroactive surface area A estimated directly from mean(|i| * t^(1/2)) assuming zero steady-state offset (cm^2). */
  readonly zeroOffsetProductAreaCm2: number;
  /** Roughness factor R_f = electroactiveAreaCm2 / geometricAreaCm2 when geometricAreaCm2 is provided, else null. */
  readonly roughnessFactor: number | null;
  readonly electronsTransferred: number;
  readonly bulkConcentrationMolPerCm3: number;
  readonly bulkConcentrationMm: number;
  readonly windowTimeRangeSec: readonly [number, number];
  readonly fittedPointCount: number;
  readonly evaluatedPoints: ReadonlyArray<CottrellEvaluatedPoint>;
}

function extractCurrentAmp(pt: CottrellChronoPoint, index: number): number {
  const hasAmp = "currentAmp" in pt && pt.currentAmp !== undefined;
  const hasMa = "currentMa" in pt && pt.currentMa !== undefined;
  const hasUa = "currentUa" in pt && pt.currentUa !== undefined;
  const count = (hasAmp ? 1 : 0) + (hasMa ? 1 : 0) + (hasUa ? 1 : 0);

  if (count !== 1) {
    throw new Error(
      `Chronoamperometry point at index ${index} must specify exactly one of currentAmp, currentMa, or currentUa.`,
    );
  }
  if (hasAmp && Number.isFinite(pt.currentAmp)) {
    return pt.currentAmp;
  }
  if (hasMa && Number.isFinite(pt.currentMa)) {
    return pt.currentMa * 1e-3;
  }
  if (hasUa && Number.isFinite(pt.currentUa)) {
    return pt.currentUa * 1e-6;
  }
  throw new Error(`Invalid non-finite current at chronoamperometry point index ${index}.`);
}

function computeProductStats(products: ReadonlyArray<number>): {
  readonly mean: number;
  readonly stdDev: number;
  readonly rsdPercent: number;
} {
  const m = products.length;
  let sum = 0;
  for (let i = 0; i < m; i += 1) {
    sum += products[i];
  }
  const mean = sum / m;
  let sumSq = 0;
  for (let i = 0; i < m; i += 1) {
    const d = products[i] - mean;
    sumSq += d * d;
  }
  const stdDev = m > 1 ? Math.sqrt(sumSq / (m - 1)) : 0;
  const rsdPercent = mean > 0 ? (stdDev / mean) * 100 : 0;
  return { mean, stdDev, rsdPercent };
}

export function analyzeCottrellChronoamperometry(
  input: AnalyzeCottrellInput,
): CottrellAnalysisResult {
  const {
    points,
    electronsTransferred,
    areaCm2,
    geometricAreaCm2,
    diffusionCoefficientCm2PerSec: inputDiffusionCm2PerSec,
    solveFor: explicitSolveFor,
    minTimeSec,
    maxTimeSec,
    forceZeroIntercept = false,
    autoSelectPlateauWindow = false,
    minWindowPoints = 5,
  } = input;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("Cottrell chronoamperometry requires at least 2 data points.");
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred must be a finite positive number.");
  }
  validateTimeWindowBounds(minTimeSec, maxTimeSec);

  if (!Number.isInteger(minWindowPoints) || minWindowPoints < 2) {
    throw new Error("minWindowPoints must be an integer >= 2.");
  }
  if (
    geometricAreaCm2 !== undefined &&
    (!Number.isFinite(geometricAreaCm2) || geometricAreaCm2 <= 0)
  ) {
    throw new Error("geometricAreaCm2 must be a finite positive number.");
  }

  let solvedParameter: CottrellTargetParameter;
  if (explicitSolveFor !== undefined) {
    if (
      explicitSolveFor !== "diffusion_coefficient" &&
      explicitSolveFor !== "electroactive_area"
    ) {
      throw new Error(
        "solveFor must be either 'diffusion_coefficient' or 'electroactive_area'.",
      );
    }
    solvedParameter = explicitSolveFor;
  } else if (areaCm2 !== undefined && inputDiffusionCm2PerSec === undefined) {
    solvedParameter = "diffusion_coefficient";
  } else if (inputDiffusionCm2PerSec !== undefined && areaCm2 === undefined) {
    solvedParameter = "electroactive_area";
  } else if (areaCm2 === undefined && inputDiffusionCm2PerSec === undefined) {
    throw new Error(
      "Provide either areaCm2 (to solve for diffusion coefficient D) or diffusionCoefficientCm2PerSec (to solve for electroactive area A).",
    );
  } else {
    throw new Error(
      "Both areaCm2 and diffusionCoefficientCm2PerSec were provided; specify solveFor ('diffusion_coefficient' | 'electroactive_area') explicitly.",
    );
  }

  if (solvedParameter === "diffusion_coefficient") {
    if (areaCm2 === undefined || !Number.isFinite(areaCm2) || areaCm2 <= 0) {
      throw new Error(
        "areaCm2 must be a finite positive number when solving for diffusion coefficient D.",
      );
    }
  } else {
    if (
      inputDiffusionCm2PerSec === undefined ||
      !Number.isFinite(inputDiffusionCm2PerSec) ||
      inputDiffusionCm2PerSec <= 0
    ) {
      throw new Error(
        "diffusionCoefficientCm2PerSec must be a finite positive number when solving for electroactive area A.",
      );
    }
  }

  const bulkConcentrationMolPerCm3 = resolveBulkConcentrationMolPerCm3(input, {
    required: true,
    allowZero: false,
  }) as number;

  const parsedAll = points.map((pt, idx) => {
    if (!pt || !Number.isFinite(pt.timeSec) || pt.timeSec <= 0) {
      throw new Error(
        `Cottrell chronoamperometry requires finite strictly positive timeSec > 0 at index ${idx}.`,
      );
    }
    const currentAmp = extractCurrentAmp(pt, idx);
    return {
      timeSec: pt.timeSec,
      currentAmp,
    };
  });

  const filtered = parsedAll
    .filter((pt) => {
      if (minTimeSec !== undefined && pt.timeSec < minTimeSec - 1e-15) {
        return false;
      }
      if (maxTimeSec !== undefined && pt.timeSec > maxTimeSec + 1e-15) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.timeSec - b.timeSec);

  if (filtered.length < 2) {
    throw new Error(
      "At least 2 chronoamperometry points must lie within the selected time window.",
    );
  }

  let selectedSlice = filtered;

  if (autoSelectPlateauWindow) {
    const effectiveMinWin = Math.min(minWindowPoints, filtered.length);
    const overallPolarity = detectDominantPolarity(
      filtered.map((pt) => pt.currentAmp),
    );

    interface CandidateWindow {
      readonly start: number;
      readonly end: number;
      readonly loss: number;
      readonly logTimeSpan: number;
      readonly count: number;
    }

    const candidates: CandidateWindow[] = [];
    for (let s = 0; s <= filtered.length - effectiveMinWin; s += 1) {
      for (let e = s + effectiveMinWin - 1; e < filtered.length; e += 1) {
        const sub = filtered.slice(s, e + 1);
        const logSpan = Math.log(sub[sub.length - 1].timeSec / sub[0].timeSec);
        if (logSpan <= 1e-9) {
          continue;
        }
        const xs = sub.map((p) => 1 / Math.sqrt(p.timeSec));
        const ys = sub.map((p) => p.currentAmp);
        const fit = forceZeroIntercept
          ? fitOriginLeastSquares(xs, ys)
          : fitOrdinaryLeastSquares(xs, ys);
        const validDecay =
          overallPolarity === "anodic" ? fit.slope > 0 : fit.slope < 0;
        if (!validDecay) {
          continue;
        }
        const prods = sub.map(
          (p) => Math.abs(p.currentAmp) * Math.sqrt(p.timeSec),
        );
        const stats = computeProductStats(prods);
        const rsdFrac = stats.rsdPercent * 1e-2;
        const loss = (1 - fit.rSquared) + rsdFrac * rsdFrac;
        candidates.push({
          start: s,
          end: e,
          loss,
          logTimeSpan: logSpan,
          count: sub.length,
        });
      }
    }

    if (candidates.length === 0) {
      throw new Error(
        "Unable to locate a valid decaying Cottrell plateau window in the chronoamperometry trace.",
      );
    }

    let minLoss = Infinity;
    for (const c of candidates) {
      if (c.loss < minLoss) {
        minLoss = c.loss;
      }
    }
    const lossThreshold = Math.max(1e-6, 2.5 * minLoss);

    let best: CandidateWindow | null = null;
    for (const c of candidates) {
      if (c.loss > lossThreshold) {
        continue;
      }
      const isBetter =
        best === null ||
        c.logTimeSpan > best.logTimeSpan + 1e-9 ||
        (Math.abs(c.logTimeSpan - best.logTimeSpan) <= 1e-9 &&
          (c.count > best.count ||
            (c.count === best.count && c.loss < best.loss)));
      if (isBetter) {
        best = c;
      }
    }

    if (best !== null) {
      selectedSlice = filtered.slice(best.start, best.end + 1);
    }
  }

  const polarity = detectDominantPolarity(
    selectedSlice.map((pt) => pt.currentAmp),
  );
  const invSqrtTimes = selectedSlice.map((pt) => 1 / Math.sqrt(pt.timeSec));
  const currentsAmp = selectedSlice.map((pt) => pt.currentAmp);

  const fit = forceZeroIntercept
    ? fitOriginLeastSquares(invSqrtTimes, currentsAmp)
    : fitOrdinaryLeastSquares(invSqrtTimes, currentsAmp);

  if (
    (polarity === "anodic" && fit.slope <= 0) ||
    (polarity === "cathodic" && fit.slope >= 0)
  ) {
    throw new Error(
      "Chronoamperometry current magnitude must decay with time (positive Cottrell slope against t^-1/2).",
    );
  }

  const cottrellSlopeAmpSqrtSec = Math.abs(fit.slope);
  const products = selectedSlice.map(
    (pt) => Math.abs(pt.currentAmp) * Math.sqrt(pt.timeSec),
  );
  const productStats = computeProductStats(products);

  let diffusionCoefficientCm2PerSec: number;
  let zeroOffsetProductDiffusionCm2PerSec: number;
  let electroactiveAreaCm2: number;
  let zeroOffsetProductAreaCm2: number;

  if (solvedParameter === "diffusion_coefficient") {
    const fixedArea = areaCm2 as number;
    const denom =
      electronsTransferred *
      FARADAY_CONSTANT_C_PER_MOL *
      fixedArea *
      bulkConcentrationMolPerCm3;
    diffusionCoefficientCm2PerSec =
      Math.PI * Math.pow(cottrellSlopeAmpSqrtSec / denom, 2);
    zeroOffsetProductDiffusionCm2PerSec =
      Math.PI * Math.pow(productStats.mean / denom, 2);
    electroactiveAreaCm2 = fixedArea;
    zeroOffsetProductAreaCm2 = fixedArea;
  } else {
    const fixedD = inputDiffusionCm2PerSec as number;
    const denom =
      electronsTransferred *
      FARADAY_CONSTANT_C_PER_MOL *
      Math.sqrt(fixedD) *
      bulkConcentrationMolPerCm3;
    electroactiveAreaCm2 = (cottrellSlopeAmpSqrtSec * SQRT_PI) / denom;
    zeroOffsetProductAreaCm2 = (productStats.mean * SQRT_PI) / denom;
    diffusionCoefficientCm2PerSec = fixedD;
    zeroOffsetProductDiffusionCm2PerSec = fixedD;
  }

  const roughnessFactor =
    geometricAreaCm2 !== undefined
      ? electroactiveAreaCm2 / geometricAreaCm2
      : null;

  const evaluatedPoints: CottrellEvaluatedPoint[] = selectedSlice.map(
    (pt, idx) => {
      const invSqrt = invSqrtTimes[idx];
      const fittedCurrentAmp = fit.intercept + fit.slope * invSqrt;
      const absCurrentAmp = Math.abs(pt.currentAmp);
      return {
        timeSec: pt.timeSec,
        invSqrtTimePerSqrtSec: invSqrt,
        currentAmp: pt.currentAmp,
        absCurrentAmp,
        cottrellProductAmpSqrtSec: products[idx],
        fittedCurrentAmp,
        residualAmp: pt.currentAmp - fittedCurrentAmp,
      };
    },
  );

  return {
    solvedParameter,
    polarity,
    cottrellSlopeAmpSqrtSec,
    signedSlopeAmpSqrtSec: fit.slope,
    slopeStdErrAmpSqrtSec: fit.slopeStdErr,
    interceptCurrentAmp: fit.intercept,
    interceptStdErrAmp: fit.interceptStdErr,
    rSquared: fit.rSquared,
    rmseAmp: fit.rmse,
    meanCottrellProductAmpSqrtSec: productStats.mean,
    cottrellProductStdDevAmpSqrtSec: productStats.stdDev,
    cottrellProductRsdPercent: productStats.rsdPercent,
    diffusionCoefficientCm2PerSec,
    zeroOffsetProductDiffusionCm2PerSec,
    electroactiveAreaCm2,
    zeroOffsetProductAreaCm2,
    roughnessFactor,
    electronsTransferred,
    bulkConcentrationMolPerCm3,
    bulkConcentrationMm: bulkConcentrationMolPerCm3 * 1e6,
    windowTimeRangeSec: [
      selectedSlice[0].timeSec,
      selectedSlice[selectedSlice.length - 1].timeSec,
    ],
    fittedPointCount: selectedSlice.length,
    evaluatedPoints,
  };
}

// ============================================================================
// 2. Single-Step Anson Chronocoulometry (`Q vs t^(1/2)` & Surface Coverage `Gamma`)
// ============================================================================

export type AnsonChronoPoint =
  | {
      readonly timeSec: number;
      /** Cumulative passed charge Q(t) in Coulombs (C). */
      readonly chargeCoulombs: number;
    }
  | {
      readonly timeSec: number;
      /** Cumulative passed charge Q(t) in millicoulombs (mC). */
      readonly chargeMc: number;
    }
  | {
      readonly timeSec: number;
      /** Cumulative passed charge Q(t) in microcoulombs (uC). */
      readonly chargeUc: number;
    };

export type AnsonQdlSource =
  | "direct"
  | "direct_uc"
  | "blank_intercept"
  | "capacitance_step"
  | "assumed_zero";

export interface EvaluateTheoreticalAnsonInput extends BulkConcentrationSpec {
  readonly timeSec: number;
  readonly electronsTransferred: number;
  readonly adsorbedElectronsTransferred?: number;
  readonly areaCm2: number;
  readonly diffusionCoefficientCm2PerSec?: number;
  readonly doubleLayerChargeCoulombs?: number;
  readonly surfaceCoverageMolPerCm2?: number;
}

export interface TheoreticalAnsonEvaluation {
  readonly ansonSlopeCoulombsPerSqrtSec: number;
  readonly diffusiveChargeCoulombs: number;
  readonly doubleLayerChargeCoulombs: number;
  readonly adsorbedChargeCoulombs: number;
  readonly totalInterceptChargeCoulombs: number;
  readonly totalChargeCoulombs: number;
}

export function evaluateAnsonChargeCoulombs(
  input: EvaluateTheoreticalAnsonInput,
): TheoreticalAnsonEvaluation {
  const {
    timeSec,
    electronsTransferred,
    adsorbedElectronsTransferred = electronsTransferred,
    areaCm2,
    diffusionCoefficientCm2PerSec = 0,
    doubleLayerChargeCoulombs = 0,
    surfaceCoverageMolPerCm2 = 0,
  } = input;

  if (!Number.isFinite(timeSec) || timeSec < 0) {
    throw new Error("timeSec must be a finite non-negative number.");
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred must be a finite positive number.");
  }
  if (
    !Number.isFinite(adsorbedElectronsTransferred) ||
    adsorbedElectronsTransferred <= 0
  ) {
    throw new Error("adsorbedElectronsTransferred must be a finite positive number.");
  }
  if (!Number.isFinite(areaCm2) || areaCm2 <= 0) {
    throw new Error("areaCm2 must be a finite positive number.");
  }
  if (
    !Number.isFinite(diffusionCoefficientCm2PerSec) ||
    diffusionCoefficientCm2PerSec < 0
  ) {
    throw new Error("diffusionCoefficientCm2PerSec must be a finite non-negative number.");
  }
  if (!Number.isFinite(doubleLayerChargeCoulombs) || doubleLayerChargeCoulombs < 0) {
    throw new Error("doubleLayerChargeCoulombs must be a finite non-negative number.");
  }
  if (!Number.isFinite(surfaceCoverageMolPerCm2) || surfaceCoverageMolPerCm2 < 0) {
    throw new Error("surfaceCoverageMolPerCm2 must be a finite non-negative number.");
  }

  const c0MolPerCm3 =
    resolveBulkConcentrationMolPerCm3(input, {
      required: false,
      allowZero: true,
    }) ?? 0;

  const ansonSlopeCoulombsPerSqrtSec =
    (2 *
      electronsTransferred *
      FARADAY_CONSTANT_C_PER_MOL *
      areaCm2 *
      Math.sqrt(diffusionCoefficientCm2PerSec) *
      c0MolPerCm3) /
    SQRT_PI;

  const diffusiveChargeCoulombs = ansonSlopeCoulombsPerSqrtSec * Math.sqrt(timeSec);
  const adsorbedChargeCoulombs =
    adsorbedElectronsTransferred *
    FARADAY_CONSTANT_C_PER_MOL *
    areaCm2 *
    surfaceCoverageMolPerCm2;
  const totalInterceptChargeCoulombs =
    doubleLayerChargeCoulombs + adsorbedChargeCoulombs;

  return {
    ansonSlopeCoulombsPerSqrtSec,
    diffusiveChargeCoulombs,
    doubleLayerChargeCoulombs,
    adsorbedChargeCoulombs,
    totalInterceptChargeCoulombs,
    totalChargeCoulombs: totalInterceptChargeCoulombs + diffusiveChargeCoulombs,
  };
}

export interface AnalyzeAnsonInput extends BulkConcentrationSpec {
  /** Chronocoulometry Q(t) points recorded during the forward step (t > 0). */
  readonly points: ReadonlyArray<AnsonChronoPoint>;
  /** Number of electrons transferred per redox molecule n (n > 0). */
  readonly electronsTransferred: number;
  /** Optional electron number n_ads for adsorbed species (defaults to `electronsTransferred`). */
  readonly adsorbedElectronsTransferred?: number;
  /** Electroactive electrode area A in cm^2 (A > 0). */
  readonly areaCm2: number;
  /** Double-layer charge Q_dl in Coulombs (C). */
  readonly doubleLayerChargeCoulombs?: number;
  /** Convenience double-layer charge Q_dl in microcoulombs (uC); 1 uC = 1e-6 C. */
  readonly doubleLayerChargeUc?: number;
  /**
   * Blank supporting-electrolyte chronocoulometry trace (C0* = 0, Gamma = 0);
   * its `|Q_blank| vs t^(1/2)` t = 0 intercept determines Q_dl experimentally.
   */
  readonly blankPoints?: ReadonlyArray<AnsonChronoPoint>;
  /** Areal interfacial double-layer capacitance C_dl in uF cm^-2 (used with `potentialStepVolts` to compute Q_dl). */
  readonly arealCapacitanceUfPerCm2?: number;
  /** Potential step amplitude DeltaE = E_f - E_i in Volts (used with `arealCapacitanceUfPerCm2` to compute Q_dl). */
  readonly potentialStepVolts?: number;
  /** Optional reference theoretical full-monolayer coverage Gamma_max (mol cm^-2) to compute theta = Gamma / Gamma_max. */
  readonly referenceMonolayerMolPerCm2?: number;
  /** Optional lower time bound t_min (s) for the Anson linear regression window. */
  readonly minTimeSec?: number;
  /** Optional upper time bound t_max (s) for the Anson linear regression window. */
  readonly maxTimeSec?: number;
}

export interface AnsonEvaluatedPoint {
  readonly timeSec: number;
  readonly sqrtTimeSqrtSec: number;
  readonly chargeCoulombs: number;
  readonly absChargeCoulombs: number;
  readonly fittedAbsChargeCoulombs: number;
  readonly residualCoulombs: number;
}

export interface AnsonAnalysisResult {
  readonly polarity: "anodic" | "cathodic";
  /** Anson diffusive slope d|Q| / d(t^(1/2)) = 2*n*F*A*D^(1/2)*C0* / pi^(1/2) (C s^(-1/2)). */
  readonly ansonSlopeCoulombsPerSqrtSec: number;
  /** Standard error of the Anson slope (C s^(-1/2)). */
  readonly slopeStdErrCoulombsPerSqrtSec: number;
  /** Equivalent Cottrell slope K = S_Anson / 2 (A s^(1/2)). */
  readonly equivalentCottrellSlopeAmpSqrtSec: number;
  /** Extrapolated t = 0 Anson intercept Q_intercept = Q_dl + n_ads*F*A*Gamma (C). */
  readonly totalInterceptChargeCoulombs: number;
  /** Standard error of the t = 0 charge intercept (C). */
  readonly interceptStdErrCoulombs: number;
  /** Resolved double-layer charge Q_dl (C). */
  readonly doubleLayerChargeCoulombs: number;
  readonly qdlSource: AnsonQdlSource;
  /** Unclamped Faradaic adsorption charge Q_ads,raw = Q_intercept - Q_dl (C). */
  readonly rawAdsorbedChargeCoulombs: number;
  /** Physical non-negative Faradaic adsorption charge Q_ads = max(0, Q_intercept - Q_dl) (C). */
  readonly adsorbedChargeCoulombs: number;
  /** Unclamped surface coverage Gamma_raw = Q_ads,raw / (n_ads * F * A) (mol cm^-2). */
  readonly rawSurfaceCoverageMolPerCm2: number;
  /** Extracted surface-adsorbed monolayer coverage Gamma (mol cm^-2). */
  readonly surfaceCoverageMolPerCm2: number;
  /** Surface coverage Gamma in nmol cm^-2 (1e9 * mol cm^-2). */
  readonly surfaceCoverageNmolPerCm2: number;
  /** Surface coverage Gamma in pmol cm^-2 (1e12 * mol cm^-2). */
  readonly surfaceCoveragePmolPerCm2: number;
  /** Adsorbed molecular surface density Gamma * N_A (molecules cm^-2). */
  readonly moleculesPerCm2: number;
  /** Mean footprint area per adsorbed molecule in Angstrom^2 (null when Gamma <= 0). */
  readonly areaPerMoleculeAngstrom2: number | null;
  /** Fractional monolayer coverage theta = Gamma / Gamma_max when referenceMonolayerMolPerCm2 is supplied, else null. */
  readonly fractionalMonolayerCoverage: number | null;
  /** True when Q_intercept < Q_dl beyond numerical precision (-1e-12 C), e.g., adsorbate-induced C_dl depression. */
  readonly hasNegativeAdsorptionArtifact: boolean;
  /** Diffusion coefficient D in cm^2 s^-1 extracted from the Anson slope when C0* > 0 is provided, else null. */
  readonly diffusionCoefficientCm2PerSec: number | null;
  /** Coefficient of determination R^2 for |Q| vs t^(1/2). */
  readonly rSquared: number;
  /** Root-mean-square charge residual (C). */
  readonly rmseCoulombs: number;
  readonly areaCm2: number;
  readonly electronsTransferred: number;
  readonly adsorbedElectronsTransferred: number;
  readonly bulkConcentrationMolPerCm3: number | null;
  readonly evaluatedPoints: ReadonlyArray<AnsonEvaluatedPoint>;
}

function extractChargeCoulombs(
  pt: AnsonChronoPoint,
  index: number,
  label = "Chronocoulometry",
): number {
  const hasC = "chargeCoulombs" in pt && pt.chargeCoulombs !== undefined;
  const hasMc = "chargeMc" in pt && pt.chargeMc !== undefined;
  const hasUc = "chargeUc" in pt && pt.chargeUc !== undefined;
  const count = (hasC ? 1 : 0) + (hasMc ? 1 : 0) + (hasUc ? 1 : 0);

  if (count !== 1) {
    throw new Error(
      `${label} point at index ${index} must specify exactly one of chargeCoulombs, chargeMc, or chargeUc.`,
    );
  }
  if (hasC && Number.isFinite(pt.chargeCoulombs)) {
    return pt.chargeCoulombs;
  }
  if (hasMc && Number.isFinite(pt.chargeMc)) {
    return pt.chargeMc * 1e-3;
  }
  if (hasUc && Number.isFinite(pt.chargeUc)) {
    return pt.chargeUc * 1e-6;
  }
  throw new Error(`Invalid non-finite charge at ${label} point index ${index}.`);
}

function resolveDoubleLayerCharge(
  input: AnalyzeAnsonInput,
): { readonly qdlCoulombs: number; readonly qdlSource: AnsonQdlSource } {
  const hasDirectC = input.doubleLayerChargeCoulombs !== undefined;
  const hasDirectUc = input.doubleLayerChargeUc !== undefined;
  const hasBlank = input.blankPoints !== undefined;
  const hasCapPair =
    input.arealCapacitanceUfPerCm2 !== undefined ||
    input.potentialStepVolts !== undefined;

  const sourceCount =
    (hasDirectC ? 1 : 0) +
    (hasDirectUc ? 1 : 0) +
    (hasBlank ? 1 : 0) +
    (hasCapPair ? 1 : 0);

  if (sourceCount > 1) {
    throw new Error(
      "Specify at most one double-layer charge (Q_dl) source (doubleLayerChargeCoulombs, doubleLayerChargeUc, blankPoints, or arealCapacitanceUfPerCm2 + potentialStepVolts).",
    );
  }

  if (hasDirectC) {
    const q = input.doubleLayerChargeCoulombs as number;
    if (!Number.isFinite(q) || q < 0) {
      throw new Error("doubleLayerChargeCoulombs must be a finite non-negative number.");
    }
    return { qdlCoulombs: q, qdlSource: "direct" };
  }

  if (hasDirectUc) {
    const qUc = input.doubleLayerChargeUc as number;
    if (!Number.isFinite(qUc) || qUc < 0) {
      throw new Error("doubleLayerChargeUc must be a finite non-negative number.");
    }
    return { qdlCoulombs: qUc * 1e-6, qdlSource: "direct_uc" };
  }

  if (hasCapPair) {
    const cdlUfPerCm2 = input.arealCapacitanceUfPerCm2;
    const stepVolts = input.potentialStepVolts;
    if (
      cdlUfPerCm2 === undefined ||
      stepVolts === undefined ||
      !Number.isFinite(cdlUfPerCm2) ||
      cdlUfPerCm2 < 0 ||
      !Number.isFinite(stepVolts)
    ) {
      throw new Error(
        "Both finite non-negative arealCapacitanceUfPerCm2 and finite potentialStepVolts are required for capacitive Q_dl calculation.",
      );
    }
    const qdlCoulombs = cdlUfPerCm2 * 1e-6 * input.areaCm2 * Math.abs(stepVolts);
    return { qdlCoulombs, qdlSource: "capacitance_step" };
  }

  if (hasBlank) {
    const rawBlank = input.blankPoints as ReadonlyArray<AnsonChronoPoint>;
    if (!Array.isArray(rawBlank) || rawBlank.length < 2) {
      throw new Error("blankPoints must contain at least 2 chronocoulometry points.");
    }
    const parsedBlank = rawBlank
      .map((pt, idx) => {
        if (!pt || !Number.isFinite(pt.timeSec) || pt.timeSec <= 0) {
          throw new Error(`Invalid blankPoints timeSec at index ${idx} (must be > 0).`);
        }
        return {
          timeSec: pt.timeSec,
          chargeCoulombs: extractChargeCoulombs(pt, idx, "Blank chronocoulometry"),
        };
      })
      .filter((pt) => {
        if (input.minTimeSec !== undefined && pt.timeSec < input.minTimeSec - 1e-15) {
          return false;
        }
        if (input.maxTimeSec !== undefined && pt.timeSec > input.maxTimeSec + 1e-15) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.timeSec - b.timeSec);

    if (parsedBlank.length < 2) {
      throw new Error(
        "At least 2 blankPoints must lie within the selected time window.",
      );
    }

    const blankPolarity = detectDominantPolarity(
      parsedBlank.map((p) => p.chargeCoulombs),
    );
    const sign = blankPolarity === "anodic" ? 1 : -1;
    const xs = parsedBlank.map((p) => Math.sqrt(p.timeSec));
    const ys = parsedBlank.map((p) => sign * p.chargeCoulombs);
    const blankOls = fitOrdinaryLeastSquares(xs, ys);
    if (blankOls.intercept < -1e-12) {
      throw new Error("Blank electrolyte Anson intercept Q_dl cannot be negative.");
    }
    return {
      qdlCoulombs: Math.max(0, blankOls.intercept),
      qdlSource: "blank_intercept",
    };
  }

  return { qdlCoulombs: 0, qdlSource: "assumed_zero" };
}

export function analyzeAnsonChronocoulometry(
  input: AnalyzeAnsonInput,
): AnsonAnalysisResult {
  const {
    points,
    electronsTransferred,
    adsorbedElectronsTransferred = electronsTransferred,
    areaCm2,
    referenceMonolayerMolPerCm2,
    minTimeSec,
    maxTimeSec,
  } = input;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("Anson chronocoulometry requires at least 2 data points.");
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred must be a finite positive number.");
  }
  if (
    !Number.isFinite(adsorbedElectronsTransferred) ||
    adsorbedElectronsTransferred <= 0
  ) {
    throw new Error("adsorbedElectronsTransferred must be a finite positive number.");
  }
  if (!Number.isFinite(areaCm2) || areaCm2 <= 0) {
    throw new Error("areaCm2 must be a finite positive number.");
  }
  if (
    referenceMonolayerMolPerCm2 !== undefined &&
    (!Number.isFinite(referenceMonolayerMolPerCm2) ||
      referenceMonolayerMolPerCm2 <= 0)
  ) {
    throw new Error("referenceMonolayerMolPerCm2 must be a finite positive number.");
  }
  validateTimeWindowBounds(minTimeSec, maxTimeSec);

  const bulkConcentrationMolPerCm3 = resolveBulkConcentrationMolPerCm3(input, {
    required: false,
    allowZero: true,
  });

  const { qdlCoulombs: doubleLayerChargeCoulombs, qdlSource } =
    resolveDoubleLayerCharge(input);

  const parsed = points
    .map((pt, idx) => {
      if (!pt || !Number.isFinite(pt.timeSec) || pt.timeSec <= 0) {
        throw new Error(
          `Anson chronocoulometry requires finite strictly positive timeSec > 0 at index ${idx}.`,
        );
      }
      return {
        timeSec: pt.timeSec,
        chargeCoulombs: extractChargeCoulombs(pt, idx),
      };
    })
    .filter((pt) => {
      if (minTimeSec !== undefined && pt.timeSec < minTimeSec - 1e-15) {
        return false;
      }
      if (maxTimeSec !== undefined && pt.timeSec > maxTimeSec + 1e-15) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.timeSec - b.timeSec);

  if (parsed.length < 2) {
    throw new Error(
      "At least 2 Anson chronocoulometry points must lie within the selected time window.",
    );
  }

  const polarity = detectDominantPolarity(parsed.map((pt) => pt.chargeCoulombs));
  const sign = polarity === "anodic" ? 1 : -1;

  const sqrtTimes = parsed.map((pt) => Math.sqrt(pt.timeSec));
  const alignedCharges = parsed.map((pt) => sign * pt.chargeCoulombs);
  const ols = fitOrdinaryLeastSquares(sqrtTimes, alignedCharges);

  const hasPositiveBulkSpecies =
    bulkConcentrationMolPerCm3 !== null && bulkConcentrationMolPerCm3 > 0;

  if (hasPositiveBulkSpecies && ols.slope <= 0) {
    throw new Error(
      "Anson diffusive slope d|Q|/d(t^1/2) must be strictly positive when bulk concentration C0* > 0.",
    );
  }
  if (!hasPositiveBulkSpecies && ols.slope < -1e-9 * Math.max(1, Math.abs(ols.intercept))) {
    throw new Error(
      "Cumulative forward-step chronocoulometry charge magnitude cannot decrease systematically with time.",
    );
  }
  if (ols.intercept < -1e-12) {
    throw new Error(
      "Extrapolated t = 0 Anson charge intercept Q_intercept cannot be negative.",
    );
  }

  const ansonSlopeCoulombsPerSqrtSec = Math.max(0, ols.slope);
  const totalInterceptChargeCoulombs = Math.max(0, ols.intercept);
  const rawAdsorbedChargeCoulombs =
    ols.intercept - doubleLayerChargeCoulombs;
  const hasNegativeAdsorptionArtifact = rawAdsorbedChargeCoulombs < -1e-12;
  const adsorbedChargeCoulombs =
    rawAdsorbedChargeCoulombs > 0 ? rawAdsorbedChargeCoulombs : 0;

  const adsorptionDenom =
    adsorbedElectronsTransferred * FARADAY_CONSTANT_C_PER_MOL * areaCm2;
  const rawSurfaceCoverageMolPerCm2 =
    rawAdsorbedChargeCoulombs / adsorptionDenom;
  const surfaceCoverageMolPerCm2 = adsorbedChargeCoulombs / adsorptionDenom;
  const surfaceCoverageNmolPerCm2 = surfaceCoverageMolPerCm2 * 1e9;
  const surfaceCoveragePmolPerCm2 = surfaceCoverageMolPerCm2 * 1e12;
  const moleculesPerCm2 = surfaceCoverageMolPerCm2 * AVOGADRO_CONSTANT_PER_MOL;
  const areaPerMoleculeAngstrom2 =
    moleculesPerCm2 > 0 ? 1e16 / moleculesPerCm2 : null;
  const fractionalMonolayerCoverage =
    referenceMonolayerMolPerCm2 !== undefined
      ? surfaceCoverageMolPerCm2 / referenceMonolayerMolPerCm2
      : null;

  let diffusionCoefficientCm2PerSec: number | null = null;
  if (hasPositiveBulkSpecies) {
    const c0 = bulkConcentrationMolPerCm3 as number;
    const diffDenom =
      electronsTransferred * FARADAY_CONSTANT_C_PER_MOL * areaCm2 * c0;
    diffusionCoefficientCm2PerSec =
      0.25 * Math.PI * Math.pow(ansonSlopeCoulombsPerSqrtSec / diffDenom, 2);
  }

  const evaluatedPoints: AnsonEvaluatedPoint[] = parsed.map((pt, idx) => {
    const sqrtT = sqrtTimes[idx];
    const absChargeCoulombs = alignedCharges[idx];
    const fittedAbsChargeCoulombs = ols.intercept + ols.slope * sqrtT;
    return {
      timeSec: pt.timeSec,
      sqrtTimeSqrtSec: sqrtT,
      chargeCoulombs: pt.chargeCoulombs,
      absChargeCoulombs,
      fittedAbsChargeCoulombs,
      residualCoulombs: absChargeCoulombs - fittedAbsChargeCoulombs,
    };
  });

  return {
    polarity,
    ansonSlopeCoulombsPerSqrtSec,
    slopeStdErrCoulombsPerSqrtSec: ols.slopeStdErr,
    equivalentCottrellSlopeAmpSqrtSec: 0.5 * ansonSlopeCoulombsPerSqrtSec,
    totalInterceptChargeCoulombs,
    interceptStdErrCoulombs: ols.interceptStdErr,
    doubleLayerChargeCoulombs,
    qdlSource,
    rawAdsorbedChargeCoulombs,
    adsorbedChargeCoulombs,
    rawSurfaceCoverageMolPerCm2,
    surfaceCoverageMolPerCm2,
    surfaceCoverageNmolPerCm2,
    surfaceCoveragePmolPerCm2,
    moleculesPerCm2,
    areaPerMoleculeAngstrom2,
    fractionalMonolayerCoverage,
    hasNegativeAdsorptionArtifact,
    diffusionCoefficientCm2PerSec,
    rSquared: ols.rSquared,
    rmseCoulombs: ols.rmse,
    areaCm2,
    electronsTransferred,
    adsorbedElectronsTransferred,
    bulkConcentrationMolPerCm3,
    evaluatedPoints,
  };
}

// ============================================================================
// 3. Double-Potential-Step Anson Chronocoulometry (DPSCC)
// ============================================================================

export type DoubleStepReverseModel = "linear_anson" | "christie_osteryoung";

export interface AnalyzeDoubleStepAnsonInput extends BulkConcentrationSpec {
  /** Continuous cumulative chronocoulometry points spanning forward (0 < t <= tau) and reverse (t > tau) steps. */
  readonly points: ReadonlyArray<AnsonChronoPoint>;
  /** Switching time tau in seconds (tau > 0) at which the potential steps back to E_initial. */
  readonly stepDurationTauSec: number;
  /** Stoichiometric electrons transferred per redox molecule n (n > 0). */
  readonly electronsTransferred: number;
  /** Optional electron count n_ads for adsorbed species (defaults to `electronsTransferred`). */
  readonly adsorbedElectronsTransferred?: number;
  /** Electroactive electrode area A in cm^2 (A > 0). */
  readonly areaCm2: number;
  /**
   * Optional explicit pre-reversal signed cumulative charge Q(tau^-) in Coulombs.
   * When omitted, Q(tau^-) is evaluated from the forward Anson linear fit at t = tau.
   */
  readonly chargeAtTauCoulombs?: number;
  /**
   * Reverse-step adsorption deconvolution model:
   * - `"linear_anson"` (default): Standard linear `Q_r vs theta` intercept `Q_dl = Q_r(0)` and `Q_ads = Q_f(0) - Q_r(0)`.
   * - `"christie_osteryoung"`: Exact analytical Christie-Lauer-Osteryoung `(2/pi)*arctan(sqrt((t - tau)/tau))`
   *   basis regression accounting for partial re-electrolysis of desorbed product during `t > tau`.
   */
  readonly reverseModel?: DoubleStepReverseModel;
  /** Optional reference full-monolayer coverage Gamma_max (mol cm^-2) to compute theta = Gamma / Gamma_max. */
  readonly referenceMonolayerMolPerCm2?: number;
}

export interface DoubleStepForwardEvaluatedPoint {
  readonly timeSec: number;
  readonly sqrtTimeSqrtSec: number;
  readonly chargeCoulombs: number;
  readonly forwardChargeCoulombs: number;
  readonly fittedForwardChargeCoulombs: number;
}

export interface DoubleStepReverseEvaluatedPoint {
  readonly timeSec: number;
  /** Anson reverse abscissa theta(t) = tau^(1/2) + (t - tau)^(1/2) - t^(1/2) (s^(1/2)). */
  readonly ansonThetaSqrtSec: number;
  readonly chargeCoulombs: number;
  /** Reverse charge magnitude Q_r(t) = |Q(tau^-) - Q(t)| (C). */
  readonly reverseChargeCoulombs: number;
  readonly fittedReverseChargeCoulombs: number;
}

export interface DoubleStepAnsonResult {
  readonly forwardPolarity: "anodic" | "cathodic";
  readonly reverseModel: DoubleStepReverseModel;
  readonly stepDurationTauSec: number;
  /** Pre-reversal cumulative charge magnitude |Q(tau^-)| (C). */
  readonly forwardChargeAtTauCoulombs: number;
  readonly forwardSlopeCoulombsPerSqrtSec: number;
  readonly forwardInterceptCoulombs: number;
  readonly forwardRSquared: number;
  readonly reverseSlopeCoulombsPerSqrtSec: number;
  readonly reverseInterceptCoulombs: number;
  readonly reverseRSquared: number;
  /** Effective diffusive Anson slope S_Anson (C s^(-1/2)). */
  readonly effectiveAnsonSlopeCoulombsPerSqrtSec: number;
  /** Extracted double-layer charge Q_dl (C) without requiring a separate blank experiment. */
  readonly doubleLayerChargeCoulombs: number;
  /** Unclamped Faradaic adsorption charge Q_ads,raw (C). */
  readonly rawAdsorbedChargeCoulombs: number;
  /** Non-negative Faradaic adsorption charge Q_ads (C). */
  readonly adsorbedChargeCoulombs: number;
  /** Extracted surface-adsorbed monolayer coverage Gamma (mol cm^-2). */
  readonly surfaceCoverageMolPerCm2: number;
  readonly surfaceCoverageNmolPerCm2: number;
  readonly surfaceCoveragePmolPerCm2: number;
  readonly moleculesPerCm2: number;
  readonly areaPerMoleculeAngstrom2: number | null;
  readonly fractionalMonolayerCoverage: number | null;
  readonly diffusionCoefficientCm2PerSec: number | null;
  readonly forwardPoints: ReadonlyArray<DoubleStepForwardEvaluatedPoint>;
  readonly reversePoints: ReadonlyArray<DoubleStepReverseEvaluatedPoint>;
}

export function analyzeDoubleStepAnsonChronocoulometry(
  input: AnalyzeDoubleStepAnsonInput,
): DoubleStepAnsonResult {
  const {
    points,
    stepDurationTauSec,
    electronsTransferred,
    adsorbedElectronsTransferred = electronsTransferred,
    areaCm2,
    chargeAtTauCoulombs,
    reverseModel = "linear_anson",
    referenceMonolayerMolPerCm2,
  } = input;

  if (!Array.isArray(points) || points.length < 4) {
    throw new Error(
      "Double-potential-step chronocoulometry requires at least 4 points (>= 2 forward and >= 2 reverse).",
    );
  }
  if (!Number.isFinite(stepDurationTauSec) || stepDurationTauSec <= 0) {
    throw new Error("stepDurationTauSec (tau) must be a finite positive number.");
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred must be a finite positive number.");
  }
  if (
    !Number.isFinite(adsorbedElectronsTransferred) ||
    adsorbedElectronsTransferred <= 0
  ) {
    throw new Error("adsorbedElectronsTransferred must be a finite positive number.");
  }
  if (!Number.isFinite(areaCm2) || areaCm2 <= 0) {
    throw new Error("areaCm2 must be a finite positive number.");
  }
  if (
    chargeAtTauCoulombs !== undefined &&
    !Number.isFinite(chargeAtTauCoulombs)
  ) {
    throw new Error("chargeAtTauCoulombs must be a finite number when specified.");
  }
  if (
    reverseModel !== "linear_anson" &&
    reverseModel !== "christie_osteryoung"
  ) {
    throw new Error(
      "reverseModel must be 'linear_anson' or 'christie_osteryoung'.",
    );
  }
  if (
    referenceMonolayerMolPerCm2 !== undefined &&
    (!Number.isFinite(referenceMonolayerMolPerCm2) ||
      referenceMonolayerMolPerCm2 <= 0)
  ) {
    throw new Error("referenceMonolayerMolPerCm2 must be a finite positive number.");
  }

  const bulkConcentrationMolPerCm3 = resolveBulkConcentrationMolPerCm3(input, {
    required: false,
    allowZero: true,
  });

  const parsed = points
    .map((pt, idx) => {
      if (!pt || !Number.isFinite(pt.timeSec) || pt.timeSec <= 0) {
        throw new Error(
          `DPSCC requires finite strictly positive timeSec > 0 at index ${idx}.`,
        );
      }
      return {
        timeSec: pt.timeSec,
        chargeCoulombs: extractChargeCoulombs(pt, idx, "DPSCC"),
      };
    })
    .sort((a, b) => a.timeSec - b.timeSec);

  const forwardRaw = parsed.filter((pt) => pt.timeSec <= stepDurationTauSec + 1e-15);
  const reverseRaw = parsed.filter((pt) => pt.timeSec > stepDurationTauSec + 1e-15);

  if (forwardRaw.length < 2 || reverseRaw.length < 2) {
    throw new Error(
      "Double-potential-step chronocoulometry requires at least 2 forward points (0 < t <= tau) and 2 reverse points (t > tau).",
    );
  }

  const forwardPolarity = detectDominantPolarity(
    forwardRaw.map((pt) => pt.chargeCoulombs),
  );
  const sign = forwardPolarity === "anodic" ? 1 : -1;

  const forwardSqrtT = forwardRaw.map((pt) => Math.sqrt(pt.timeSec));
  const forwardQf = forwardRaw.map((pt) => sign * pt.chargeCoulombs);
  const forwardOls = fitOrdinaryLeastSquares(forwardSqrtT, forwardQf);

  const sqrtTau = Math.sqrt(stepDurationTauSec);
  const forwardChargeAtTauCoulombs =
    chargeAtTauCoulombs !== undefined
      ? sign * chargeAtTauCoulombs
      : forwardOls.intercept + forwardOls.slope * sqrtTau;

  if (forwardChargeAtTauCoulombs <= 0) {
    throw new Error(
      "Pre-reversal forward step charge magnitude |Q(tau^-)| must be strictly positive.",
    );
  }

  const reverseThetas = reverseRaw.map(
    (pt) =>
      sqrtTau +
      Math.sqrt(pt.timeSec - stepDurationTauSec) -
      Math.sqrt(pt.timeSec),
  );
  const reverseQr = reverseRaw.map(
    (pt) => forwardChargeAtTauCoulombs - sign * pt.chargeCoulombs,
  );
  const reverseOls = fitOrdinaryLeastSquares(reverseThetas, reverseQr);

  let doubleLayerChargeCoulombs: number;
  let rawAdsorbedChargeCoulombs: number;
  let effectiveAnsonSlopeCoulombsPerSqrtSec: number;

  if (reverseModel === "linear_anson") {
    doubleLayerChargeCoulombs = Math.max(0, reverseOls.intercept);
    rawAdsorbedChargeCoulombs = forwardOls.intercept - reverseOls.intercept;
    effectiveAnsonSlopeCoulombsPerSqrtSec = Math.max(0, forwardOls.slope);
  } else {
    // Exact Christie-Lauer-Osteryoung normal equations over [Q_dl, Q_ads, S_Anson]:
    // Forward (t <= tau): Q_f(t) = 1 * Q_dl + 1 * Q_ads + sqrt(t) * S
    // Reverse (t > tau):  Q_r(t) = 1 * Q_dl + ((2/pi) * arctan(sqrt((t - tau)/tau))) * Q_ads + theta(t) * S
    const xtx: [
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const xty: [number, number, number] = [0, 0, 0];

    const accumulateRow = (
      r0: number,
      r1: number,
      r2: number,
      yVal: number,
    ): void => {
      const row = [r0, r1, r2];
      for (let i = 0; i < 3; i += 1) {
        xty[i] += row[i] * yVal;
        for (let j = 0; j < 3; j += 1) {
          xtx[i][j] += row[i] * row[j];
        }
      }
    };

    for (let i = 0; i < forwardRaw.length; i += 1) {
      accumulateRow(1, 1, forwardSqrtT[i], forwardQf[i]);
    }
    for (let j = 0; j < reverseRaw.length; j += 1) {
      const u = (reverseRaw[j].timeSec - stepDurationTauSec) / stepDurationTauSec;
      const desorptionBasis = (2 / Math.PI) * Math.atan(Math.sqrt(u));
      accumulateRow(1, desorptionBasis, reverseThetas[j], reverseQr[j]);
    }

    const [fittedQdl, fittedQads, fittedSlope] = solveLinear3x3(xtx, xty);
    doubleLayerChargeCoulombs = Math.max(0, fittedQdl);
    rawAdsorbedChargeCoulombs = fittedQads;
    effectiveAnsonSlopeCoulombsPerSqrtSec = Math.max(0, fittedSlope);
  }

  const adsorbedChargeCoulombs =
    rawAdsorbedChargeCoulombs > 0 ? rawAdsorbedChargeCoulombs : 0;
  const adsorptionDenom =
    adsorbedElectronsTransferred * FARADAY_CONSTANT_C_PER_MOL * areaCm2;
  const surfaceCoverageMolPerCm2 = adsorbedChargeCoulombs / adsorptionDenom;
  const surfaceCoverageNmolPerCm2 = surfaceCoverageMolPerCm2 * 1e9;
  const surfaceCoveragePmolPerCm2 = surfaceCoverageMolPerCm2 * 1e12;
  const moleculesPerCm2 = surfaceCoverageMolPerCm2 * AVOGADRO_CONSTANT_PER_MOL;
  const areaPerMoleculeAngstrom2 =
    moleculesPerCm2 > 0 ? 1e16 / moleculesPerCm2 : null;
  const fractionalMonolayerCoverage =
    referenceMonolayerMolPerCm2 !== undefined
      ? surfaceCoverageMolPerCm2 / referenceMonolayerMolPerCm2
      : null;

  let diffusionCoefficientCm2PerSec: number | null = null;
  if (
    bulkConcentrationMolPerCm3 !== null &&
    bulkConcentrationMolPerCm3 > 0 &&
    effectiveAnsonSlopeCoulombsPerSqrtSec > 0
  ) {
    const diffDenom =
      electronsTransferred *
      FARADAY_CONSTANT_C_PER_MOL *
      areaCm2 *
      bulkConcentrationMolPerCm3;
    diffusionCoefficientCm2PerSec =
      0.25 *
      Math.PI *
      Math.pow(effectiveAnsonSlopeCoulombsPerSqrtSec / diffDenom, 2);
  }

  const forwardPoints: DoubleStepForwardEvaluatedPoint[] = forwardRaw.map(
    (pt, idx) => {
      const sqrtT = forwardSqrtT[idx];
      const fitted =
        reverseModel === "christie_osteryoung"
          ? doubleLayerChargeCoulombs +
            rawAdsorbedChargeCoulombs +
            effectiveAnsonSlopeCoulombsPerSqrtSec * sqrtT
          : forwardOls.intercept + forwardOls.slope * sqrtT;
      return {
        timeSec: pt.timeSec,
        sqrtTimeSqrtSec: sqrtT,
        chargeCoulombs: pt.chargeCoulombs,
        forwardChargeCoulombs: forwardQf[idx],
        fittedForwardChargeCoulombs: fitted,
      };
    },
  );

  const reversePoints: DoubleStepReverseEvaluatedPoint[] = reverseRaw.map(
    (pt, idx) => {
      const theta = reverseThetas[idx];
      let fitted: number;
      if (reverseModel === "christie_osteryoung") {
        const u = (pt.timeSec - stepDurationTauSec) / stepDurationTauSec;
        const desorptionBasis = (2 / Math.PI) * Math.atan(Math.sqrt(u));
        fitted =
          doubleLayerChargeCoulombs +
          rawAdsorbedChargeCoulombs * desorptionBasis +
          effectiveAnsonSlopeCoulombsPerSqrtSec * theta;
      } else {
        fitted = reverseOls.intercept + reverseOls.slope * theta;
      }
      return {
        timeSec: pt.timeSec,
        ansonThetaSqrtSec: theta,
        chargeCoulombs: pt.chargeCoulombs,
        reverseChargeCoulombs: reverseQr[idx],
        fittedReverseChargeCoulombs: fitted,
      };
    },
  );

  return {
    forwardPolarity,
    reverseModel,
    stepDurationTauSec,
    forwardChargeAtTauCoulombs,
    forwardSlopeCoulombsPerSqrtSec: forwardOls.slope,
    forwardInterceptCoulombs: forwardOls.intercept,
    forwardRSquared: forwardOls.rSquared,
    reverseSlopeCoulombsPerSqrtSec: reverseOls.slope,
    reverseInterceptCoulombs: reverseOls.intercept,
    reverseRSquared: reverseOls.rSquared,
    effectiveAnsonSlopeCoulombsPerSqrtSec,
    doubleLayerChargeCoulombs,
    rawAdsorbedChargeCoulombs,
    adsorbedChargeCoulombs,
    surfaceCoverageMolPerCm2,
    surfaceCoverageNmolPerCm2,
    surfaceCoveragePmolPerCm2,
    moleculesPerCm2,
    areaPerMoleculeAngstrom2,
    fractionalMonolayerCoverage,
    diffusionCoefficientCm2PerSec,
    forwardPoints,
    reversePoints,
  };
}
