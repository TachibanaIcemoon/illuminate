/**
 * Full Nonlinear Anodic + Cathodic Butler-Volmer & Micropolarization Fitter
 *
 * Fits the complete two-branch electrochemical Butler-Volmer kinetic equation:
 *   j(eta) = j0 * [ exp(alpha_a * F * eta / (R * T)) - exp(-alpha_c * F * eta / (R * T)) ]
 * across micropolarization, intermediate (Allen-Hickling), and high-overpotential regimes
 * via log-j0 equilibrated Damped Gauss-Newton nonlinear least squares (without relying on
 * high-overpotential single-branch Tafel approximation), and cross-checks linear
 * micropolarization resistance:
 *   R_p,stoich = R * T / (n * F * j0)
 *   R_p,BV     = R * T / ((alpha_a + alpha_c) * F * j0)
 */

/** CODATA 2018/2022 exact Faraday constant F = N_A * e (C / mol). */
export const FARADAY_CONSTANT = 96485.33212331002;

/** CODATA 2018/2022 exact molar gas constant R (J / (mol * K)). */
export const MOLAR_GAS_CONSTANT = 8.31446261815324;

/** Standard ambient electrochemical reference temperature (25 degC in K). */
export const STANDARD_TEMPERATURE_K = 298.15;

const LN10 = Math.LN10;
const MAX_SAFE_EXP_ARG = 500;
const MIN_ALPHA_BOUND = 1e-6;
const MAX_ALPHA_BOUND = 20;
const MIN_LN_J0_BOUND = -90;
const MAX_LN_J0_BOUND = 40;

export type CurrentDensityUnit = 'A/cm2' | 'mA/cm2';

export type ButlerVolmerFitMode = 'unconstrained' | 'constrained-sum' | 'symmetric';

export type ButlerVolmerWeighting = 'uniform' | 'relative';

export interface ButlerVolmerParameters {
  /** Exchange current density j0 (> 0), in A/cm^2 (or matching user current unit for forward evaluation). */
  j0: number;
  /** Anodic apparent charge-transfer coefficient alpha_a (> 0). */
  alphaA: number;
  /** Cathodic apparent charge-transfer coefficient alpha_c (> 0). */
  alphaC: number;
  /** Absolute temperature T in Kelvin (> 0, defaults to 298.15 K). */
  temperatureK?: number;
}

export interface ButlerVolmerBranchBreakdown {
  /** Overpotential eta = E - E_eq (V). */
  etaV: number;
  /** Net current density j = j_a + j_c. */
  totalCurrentDensity: number;
  /** Partial anodic current density j_a = +j0 * exp(alpha_a * F * eta / (R * T)) (> 0). */
  anodicCurrentDensity: number;
  /** Partial cathodic current density j_c = -j0 * exp(-alpha_c * F * eta / (R * T)) (< 0). */
  cathodicCurrentDensity: number;
  /**
   * Magnitude ratio of minor (reverse) branch to major (forward) branch:
   * exp(-(alpha_a + alpha_c) * F * |eta| / (R * T)) in [0, 1].
   * High-overpotential Tafel error exceeds 1% whenever reverseBranchFraction > 0.01.
   */
  reverseBranchFraction: number;
}

export interface ButlerVolmerDataPoint {
  /** Direct surface/applied overpotential eta = E - E_eq in Volts (supply either etaV or potentialV). */
  etaV?: number;
  /** Measured working-electrode potential E in Volts (requires equilibriumPotentialV in options). */
  potentialV?: number;
  /** Measured Faradaic current density j (anodic > 0, cathodic < 0) in options.currentDensityUnit. */
  currentDensity: number;
  /** Optional non-negative statistical weight w_i for weighted nonlinear least squares. */
  weight?: number;
}

export interface TheoreticalPolarizationResistanceInput {
  /** Exchange current density j0 (> 0) in currentDensityUnit. */
  j0: number;
  /** Absolute temperature T in Kelvin (default: 298.15 K). */
  temperatureK?: number;
  /** Stoichiometric electron-transfer number n (> 0, default: 1). */
  electronsTransferred?: number;
  /** Optional anodic apparent transfer coefficient alpha_a (> 0). */
  alphaA?: number;
  /** Optional cathodic apparent transfer coefficient alpha_c (> 0). */
  alphaC?: number;
  /** Unit of j0 (default: 'A/cm2'). */
  currentDensityUnit?: CurrentDensityUnit;
}

export interface TheoreticalPolarizationResistance {
  /** Stoichiometric linear polarization resistance R_p = R*T / (n * F * j0) in Ohm*cm^2. */
  rpStoichiometricOhmCm2: number;
  /** General Butler-Volmer / Stern-Geary R_p = R*T / ((alpha_a + alpha_c) * F * j0) in Ohm*cm^2 (if alphaA & alphaC provided). */
  rpGeneralOhmCm2: number | null;
  /** Stern-Geary proportionality constant B = R*T / ((alpha_a + alpha_c) * F) in V (if alphaA & alphaC provided). */
  sternGearyConstantV: number | null;
  /** Anodic Tafel slope b_a = ln(10)*R*T / (alpha_a * F) in V/dec (if alphaA provided). */
  anodicTafelSlopeVPerDec: number | null;
  /** Cathodic Tafel slope magnitude b_c = ln(10)*R*T / (alpha_c * F) in V/dec (if alphaC provided). */
  cathodicTafelSlopeVPerDec: number | null;
}

export interface MicropolarizationOptions {
  /** Absolute temperature T in Kelvin (default: 298.15 K). */
  temperatureK?: number;
  /** Stoichiometric number of electrons n in R_p = R*T / (n * F * j0) (default: 1). */
  electronsTransferred?: number;
  /** Equilibrium potential E_eq in V (used when points supply potentialV instead of etaV). */
  equilibriumPotentialV?: number;
  /** Optional uncompensated ohmic resistance R_u in Ohm*cm^2 for iR correction eta_corr = eta - j_A_cm2 * R_u. */
  uncompensatedResistanceOhmCm2?: number;
  /** Current density unit of input points (default: 'A/cm2'). */
  currentDensityUnit?: CurrentDensityUnit;
  /** Half-width |eta| <= windowV (in Volts) defining the linear micropolarization regime (default: 0.015 V = 15 mV). */
  windowV?: number;
  /** Optional alpha_a + alpha_c sum for computing general Stern-Geary j0 alongside stoichiometric n-based j0. */
  alphaSum?: number;
}

export interface MicropolarizationResult {
  /** Number of data points falling within |eta| <= windowV. */
  pointCount: number;
  /** Half-width window |eta| <= windowV used (V). */
  windowV: number;
  /** Linear regression slope dj/d(eta) in (currentDensityUnit / V). */
  slopePerV: number;
  /** Linear regression current intercept at eta = 0 in currentDensityUnit. */
  interceptCurrentDensity: number;
  /** Interpolated zero-current overpotential offset eta_(j=0) = -intercept / slope in V. */
  zeroCurrentOffsetV: number;
  /** Empirical linear polarization resistance R_p = 1 / (dj_A_cm2 / d_eta) in Ohm*cm^2. */
  rpEmpiricalOhmCm2: number;
  /** Exchange current density j0 = R*T / (n * F * R_p) in currentDensityUnit. */
  j0Stoichiometric: number;
  /** Exchange current density j0 in A/cm^2 from stoichiometric R_p = R*T / (n * F * j0). */
  j0StoichiometricACm2: number;
  /** Exchange current density j0 = R*T / ((alpha_a + alpha_c) * F * R_p) in currentDensityUnit (when alphaSum provided). */
  j0General: number | null;
  /** Coefficient of determination R^2 of the linear micropolarization fit. */
  rSquared: number;
}

export interface MicropolarizationCrossCheck {
  /** Theoretical R_p = R*T / (n * F * j0) from nonlinear fitted j0 and stoichiometric n (Ohm*cm^2). */
  rpTheoreticalStoichiometricOhmCm2: number;
  /** Theoretical R_p = R*T / ((alpha_a + alpha_c) * F * j0) from nonlinear fitted (j0, alpha_a, alpha_c) (Ohm*cm^2). */
  rpTheoreticalGeneralOhmCm2: number;
  /** Empirical linear regression result on low-overpotential points (null if < 2 points in window with distinct eta). */
  empirical: MicropolarizationResult | null;
  /** Relative discrepancy |R_p,emp - R_p,stoich| / R_p,stoich (null if empirical unavailable). */
  relativeDiscrepancyStoichiometric: number | null;
  /** Relative discrepancy |R_p,emp - R_p,BV| / R_p,BV (null if empirical unavailable). */
  relativeDiscrepancyGeneral: number | null;
  /** Exchange current density j0 implied by empirical R_p via R*T / (n * F * R_p,emp) in currentDensityUnit. */
  j0FromMicropolarizationStoichiometric: number | null;
  /** Exchange current density j0 implied by empirical R_p via R*T / ((alpha_a + alpha_c) * F * R_p,emp) in currentDensityUnit. */
  j0FromMicropolarizationGeneral: number | null;
  /** Whether empirical R_p agrees with stoichiometric R*T / (n * F * j0) within consistencyTolerance. */
  isConsistentStoichiometric: boolean | null;
  /** Whether empirical R_p agrees with general Butler-Volmer R*T / ((alpha_a + alpha_c) * F * j0) within consistencyTolerance. */
  isConsistentGeneral: boolean | null;
}

export interface ButlerVolmerInitialGuess {
  /** Initial guess for j0 (> 0) in options.currentDensityUnit. */
  j0: number;
  /** Initial guess for anodic transfer coefficient alpha_a (> 0). */
  alphaA: number;
  /** Initial guess for cathodic transfer coefficient alpha_c (> 0). */
  alphaC?: number;
}

export interface ButlerVolmerFitOptions {
  /** Absolute temperature T in Kelvin (default: 298.15 K). */
  temperatureK?: number;
  /** Stoichiometric electron-transfer number n (> 0, default: 1) used in R_p = R*T / (n * F * j0). */
  electronsTransferred?: number;
  /** Equilibrium potential E_eq in Volts (required if data points provide potentialV without etaV). */
  equilibriumPotentialV?: number;
  /** Optional uncompensated ohmic resistance R_u in Ohm*cm^2 for iR correction eta_true = eta_raw - j_A_cm2 * R_u. */
  uncompensatedResistanceOhmCm2?: number;
  /** Unit of currentDensity in input points and returned j0 (default: 'A/cm2'). */
  currentDensityUnit?: CurrentDensityUnit;
  /**
   * Parameterization mode:
   * - 'unconstrained' (default): fits (j0, alpha_a, alpha_c) independently.
   * - 'constrained-sum': enforces alpha_a + alpha_c = alphaSumTarget (defaults to electronsTransferred).
   * - 'symmetric': enforces alpha_a = alpha_c.
   */
  mode?: ButlerVolmerFitMode;
  /** Target sum alpha_a + alpha_c when mode === 'constrained-sum' (defaults to electronsTransferred). */
  alphaSumTarget?: number;
  /** Least-squares weighting scheme (default: 'uniform'). */
  weighting?: ButlerVolmerWeighting;
  /** Current density floor for 'relative' weighting w_i = 1 / max(|j_i|, floor)^2 (auto-estimated if omitted). */
  relativeWeightFloor?: number;
  /** Optional user initial guess (evaluated alongside deterministic Allen-Hickling & micropolarization seeds). */
  initialGuess?: ButlerVolmerInitialGuess;
  /** Maximum Damped Gauss-Newton iterations (default: 150). */
  maxIterations?: number;
  /** Relative step convergence tolerance (default: 1e-10). */
  tolerance?: number;
  /** Micropolarization half-window |eta| <= micropolarizationWindowV in Volts (default: 0.015 V = 15 mV). */
  micropolarizationWindowV?: number;
  /** Relative tolerance for flagging micropolarization R_p cross-check consistency (default: 0.10 = 10%). */
  micropolarizationConsistencyTolerance?: number;
}

export interface ButlerVolmerStandardErrors {
  /** Standard error of exchange current density j0 (delta method: j0 * SE(ln j0)) in currentDensityUnit. */
  j0: number;
  /** Standard error of ln(j0) (dimensionless). */
  lnJ0: number;
  /** Standard error of anodic transfer coefficient alpha_a. */
  alphaA: number;
  /** Standard error of cathodic transfer coefficient alpha_c. */
  alphaC: number;
}

export interface ButlerVolmerFitResult {
  /** Fitted exchange current density j0 in currentDensityUnit. */
  j0: number;
  /** Fitted exchange current density converted to A/cm^2. */
  j0ACm2: number;
  /** Fitted anodic apparent charge-transfer coefficient alpha_a. */
  alphaA: number;
  /** Fitted cathodic apparent charge-transfer coefficient alpha_c. */
  alphaC: number;
  /** Sum of apparent transfer coefficients alpha_a + alpha_c. */
  alphaSum: number;
  /** Apparent Horiuti stoichiometric number nu = n / (alpha_a + alpha_c). */
  stoichiometricNumberNu: number;
  /** Temperature T in Kelvin used for fitting. */
  temperatureK: number;
  /** Thermal voltage V_T = R*T / F in Volts. */
  thermalVoltageV: number;
  /** Stoichiometric electron number n used for R_p = R*T / (n * F * j0). */
  electronsTransferred: number;
  /** Current density unit of j0, fittedCurrentDensities, residuals, and rmse. */
  currentDensityUnit: CurrentDensityUnit;
  /** Fitting mode used. */
  mode: ButlerVolmerFitMode;
  /** Anodic Tafel slope b_a = ln(10)*R*T / (alpha_a * F) in V/dec. */
  anodicTafelSlopeVPerDec: number;
  /** Cathodic Tafel slope magnitude b_c = ln(10)*R*T / (alpha_c * F) in V/dec. */
  cathodicTafelSlopeVPerDec: number;
  /** Anodic Tafel slope in mV/dec. */
  anodicTafelSlopeMvPerDec: number;
  /** Cathodic Tafel slope magnitude in mV/dec. */
  cathodicTafelSlopeMvPerDec: number;
  /** Stern-Geary proportionality constant B = R*T / ((alpha_a + alpha_c) * F) in V. */
  sternGearyConstantV: number;
  /** Asymptotic standard errors from (J^T W J)^(-1) * s^2. */
  standardErrors: ButlerVolmerStandardErrors;
  /** Unweighted coefficient of determination R^2 on current density. */
  rSquared: number;
  /** Root-mean-square error of current density in currentDensityUnit. */
  rmse: number;
  /** Mean absolute error of current density in currentDensityUnit. */
  mae: number;
  /** Weighted sum of squared residuals sum(w_i * (j_i - j_hat_i)^2). */
  weightedSsr: number;
  /** Unweighted sum of squared residuals sum((j_i - j_hat_i)^2). */
  ssr: number;
  /** Akaike Information Criterion (Gaussian least squares). */
  aic: number;
  /** Small-sample corrected Akaike Information Criterion AICc. */
  aicc: number;
  /** Statistical degrees of freedom N - k. */
  degreesOfFreedom: number;
  /** Effective iR-corrected overpotentials eta_i in V corresponding to each input point. */
  correctedOverpotentialsV: number[];
  /** Model-predicted current densities j_hat(eta_i) in currentDensityUnit. */
  fittedCurrentDensities: number[];
  /** Pointwise residuals r_i = j_measured,i - j_hat,i in currentDensityUnit. */
  residuals: number[];
  /** Whether Damped Gauss-Newton satisfied convergence criteria within maxIterations. */
  converged: boolean;
  /** Number of Damped Gauss-Newton iterations executed. */
  iterations: number;
  /** Euclidean norm of final parameter update ||Delta theta||_2. */
  finalStepNorm: number;
  /** Infinity norm of final normal-equation gradient ||J^T W r||_inf. */
  finalGradientNorm: number;
  /** Number of iterations where Armijo backtracking damped step length gamma < 1 or ridge safeguard engaged. */
  dampingStepsUsed: number;
  /** Name of the seed initializer that achieved the lowest starting objective. */
  initializationMethod: string;
  /** Micropolarization linear polarization resistance (R_p = R*T / (n * F * j0)) cross-check summary. */
  micropolarization: MicropolarizationCrossCheck;
  /** Diagnostic and physical consistency warnings. */
  warnings: string[];
}

interface NormalizedPoint {
  etaV: number;
  j: number;
  baseWeight: number;
}

/**
 * Computes thermal voltage V_T = R * T / F in Volts.
 */
export function thermalVoltage(temperatureK: number = STANDARD_TEMPERATURE_K): number {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error(`temperatureK must be a finite positive number (got ${String(temperatureK)}).`);
  }
  return (MOLAR_GAS_CONSTANT * temperatureK) / FARADAY_CONSTANT;
}

function unitToACm2Factor(unit: CurrentDensityUnit): number {
  return unit === 'mA/cm2' ? 1e-3 : 1;
}

/**
 * Evaluates full anodic + cathodic Butler-Volmer current density and partial branches,
 * using expm1(u_a) - expm1(-u_c) to prevent catastrophic floating-point cancellation near eta = 0.
 */
export function evaluateButlerVolmerBranches(
  etaV: number,
  params: ButlerVolmerParameters,
): ButlerVolmerBranchBreakdown {
  if (!Number.isFinite(etaV)) {
    throw new Error(`etaV must be a finite number (got ${String(etaV)}).`);
  }
  const { j0, alphaA, alphaC, temperatureK = STANDARD_TEMPERATURE_K } = params;
  if (!Number.isFinite(j0) || j0 <= 0) {
    throw new Error(`j0 must be a finite positive number (got ${String(j0)}).`);
  }
  if (!Number.isFinite(alphaA) || alphaA <= 0) {
    throw new Error(`alphaA must be a finite positive number (got ${String(alphaA)}).`);
  }
  if (!Number.isFinite(alphaC) || alphaC <= 0) {
    throw new Error(`alphaC must be a finite positive number (got ${String(alphaC)}).`);
  }
  const vt = thermalVoltage(temperatureK);
  const f = 1 / vt;
  const uA = alphaA * f * etaV;
  const uC = alphaC * f * etaV;
  if (Math.abs(uA) > 700 || Math.abs(uC) > 700) {
    throw new Error(
      `Butler-Volmer exponential argument out of IEEE-754 range (uA=${uA.toFixed(2)}, uC=${uC.toFixed(2)}).`,
    );
  }

  const anodicCurrentDensity = j0 * Math.exp(uA);
  const cathodicCurrentDensity = -j0 * Math.exp(-uC);
  const totalCurrentDensity = j0 * (Math.expm1(uA) - Math.expm1(-uC));
  const reverseBranchFraction = Math.exp(-(alphaA + alphaC) * f * Math.abs(etaV));

  return {
    etaV,
    totalCurrentDensity,
    anodicCurrentDensity,
    cathodicCurrentDensity,
    reverseBranchFraction,
  };
}

/**
 * Evaluates net Butler-Volmer current density:
 *   j(eta) = j0 * [ exp(alpha_a * F * eta / (R * T)) - exp(-alpha_c * F * eta / (R * T)) ]
 */
export function evaluateButlerVolmerCurrent(
  etaV: number,
  params: ButlerVolmerParameters,
): number {
  return evaluateButlerVolmerBranches(etaV, params).totalCurrentDensity;
}

/**
 * Computes theoretical linear polarization resistance R_p = R*T / (n * F * j0)
 * alongside general Stern-Geary R_p = R*T / ((alpha_a + alpha_c) * F * j0) and Tafel slopes.
 */
export function computePolarizationResistance(
  input: TheoreticalPolarizationResistanceInput,
): TheoreticalPolarizationResistance {
  const {
    j0,
    temperatureK = STANDARD_TEMPERATURE_K,
    electronsTransferred = 1,
    alphaA,
    alphaC,
    currentDensityUnit = 'A/cm2',
  } = input;

  if (!Number.isFinite(j0) || j0 <= 0) {
    throw new Error(`j0 must be a finite positive number (got ${String(j0)}).`);
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error(
      `electronsTransferred must be a finite positive number (got ${String(electronsTransferred)}).`,
    );
  }
  const vt = thermalVoltage(temperatureK);
  const j0ACm2 = j0 * unitToACm2Factor(currentDensityUnit);
  const rpStoichiometricOhmCm2 = vt / (electronsTransferred * j0ACm2);

  let anodicTafelSlopeVPerDec: number | null = null;
  let cathodicTafelSlopeVPerDec: number | null = null;
  let sternGearyConstantV: number | null = null;
  let rpGeneralOhmCm2: number | null = null;

  if (alphaA !== undefined) {
    if (!Number.isFinite(alphaA) || alphaA <= 0) {
      throw new Error(`alphaA must be a finite positive number (got ${String(alphaA)}).`);
    }
    anodicTafelSlopeVPerDec = (LN10 * vt) / alphaA;
  }
  if (alphaC !== undefined) {
    if (!Number.isFinite(alphaC) || alphaC <= 0) {
      throw new Error(`alphaC must be a finite positive number (got ${String(alphaC)}).`);
    }
    cathodicTafelSlopeVPerDec = (LN10 * vt) / alphaC;
  }
  if (alphaA !== undefined && alphaC !== undefined) {
    sternGearyConstantV = vt / (alphaA + alphaC);
    rpGeneralOhmCm2 = sternGearyConstantV / j0ACm2;
  }

  return {
    rpStoichiometricOhmCm2,
    rpGeneralOhmCm2,
    sternGearyConstantV,
    anodicTafelSlopeVPerDec,
    cathodicTafelSlopeVPerDec,
  };
}

function normalizePoints(
  points: ButlerVolmerDataPoint[],
  options: {
    equilibriumPotentialV?: number;
    uncompensatedResistanceOhmCm2?: number;
    currentDensityUnit: CurrentDensityUnit;
  },
): NormalizedPoint[] {
  if (!Array.isArray(points) || points.length === 0) {
    throw new Error('At least one polarization data point is required.');
  }
  const ru = options.uncompensatedResistanceOhmCm2 ?? 0;
  if (!Number.isFinite(ru) || ru < 0) {
    throw new Error(
      `uncompensatedResistanceOhmCm2 must be a finite non-negative number (got ${String(ru)}).`,
    );
  }
  const scaleToACm2 = unitToACm2Factor(options.currentDensityUnit);

  return points.map((pt, idx) => {
    if (!Number.isFinite(pt.currentDensity)) {
      throw new Error(`Point [${idx}] has non-finite currentDensity (${String(pt.currentDensity)}).`);
    }
    let rawEtaV: number;
    if (pt.etaV !== undefined) {
      if (!Number.isFinite(pt.etaV)) {
        throw new Error(`Point [${idx}] has non-finite etaV (${String(pt.etaV)}).`);
      }
      rawEtaV = pt.etaV;
    } else if (pt.potentialV !== undefined) {
      if (!Number.isFinite(pt.potentialV)) {
        throw new Error(`Point [${idx}] has non-finite potentialV (${String(pt.potentialV)}).`);
      }
      if (
        options.equilibriumPotentialV === undefined ||
        !Number.isFinite(options.equilibriumPotentialV)
      ) {
        throw new Error(
          `equilibriumPotentialV must be a finite number when point [${idx}] provides potentialV without etaV.`,
        );
      }
      rawEtaV = pt.potentialV - options.equilibriumPotentialV;
    } else {
      throw new Error(`Point [${idx}] must specify either etaV or potentialV.`);
    }

    const baseWeight = pt.weight ?? 1;
    if (!Number.isFinite(baseWeight) || baseWeight < 0) {
      throw new Error(`Point [${idx}] has invalid weight (${String(pt.weight)}).`);
    }

    const jACm2 = pt.currentDensity * scaleToACm2;
    const etaCorr = rawEtaV - jACm2 * ru;

    return {
      etaV: etaCorr,
      j: pt.currentDensity,
      baseWeight,
    };
  });
}

function fitMicropolarizationNormalized(
  normalized: NormalizedPoint[],
  options: {
    temperatureK: number;
    electronsTransferred: number;
    currentDensityUnit: CurrentDensityUnit;
    windowV: number;
    alphaSum?: number;
  },
): MicropolarizationResult | null {
  const subset = normalized.filter((p) => Math.abs(p.etaV) <= options.windowV + 1e-12);
  if (subset.length < 2) {
    return null;
  }

  const nPts = subset.length;
  let sumX = 0;
  let sumY = 0;
  for (const p of subset) {
    sumX += p.etaV;
    sumY += p.j;
  }
  const meanX = sumX / nPts;
  const meanY = sumY / nPts;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of subset) {
    const dx = p.etaV - meanX;
    const dy = p.j - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 1e-24) {
    return null;
  }

  const slopePerV = sxy / sxx;
  if (!Number.isFinite(slopePerV) || slopePerV <= 0) {
    return null;
  }

  const interceptCurrentDensity = meanY - slopePerV * meanX;
  const zeroCurrentOffsetV = -interceptCurrentDensity / slopePerV;

  let ssr = 0;
  for (const p of subset) {
    const pred = slopePerV * p.etaV + interceptCurrentDensity;
    const err = p.j - pred;
    ssr += err * err;
  }
  const rSquared = syy > 0 ? Math.max(0, 1 - ssr / syy) : 1;

  const scaleToACm2 = unitToACm2Factor(options.currentDensityUnit);
  const conductanceSPerCm2 = slopePerV * scaleToACm2;
  const rpEmpiricalOhmCm2 = 1 / conductanceSPerCm2;

  const vt = thermalVoltage(options.temperatureK);
  const j0StoichiometricACm2 = vt / (options.electronsTransferred * rpEmpiricalOhmCm2);
  const j0Stoichiometric = j0StoichiometricACm2 / scaleToACm2;

  let j0General: number | null = null;
  if (options.alphaSum !== undefined && Number.isFinite(options.alphaSum) && options.alphaSum > 0) {
    const j0GenACm2 = vt / (options.alphaSum * rpEmpiricalOhmCm2);
    j0General = j0GenACm2 / scaleToACm2;
  }

  return {
    pointCount: nPts,
    windowV: options.windowV,
    slopePerV,
    interceptCurrentDensity,
    zeroCurrentOffsetV,
    rpEmpiricalOhmCm2,
    j0Stoichiometric,
    j0StoichiometricACm2,
    j0General,
    rSquared,
  };
}

/**
 * Fits linear micropolarization data (|eta| <= windowV) to extract polarization resistance R_p
 * and exchange current density j0 = R*T / (n * F * R_p).
 */
export function fitMicropolarization(
  points: ButlerVolmerDataPoint[],
  options: MicropolarizationOptions = {},
): MicropolarizationResult {
  const temperatureK = options.temperatureK ?? STANDARD_TEMPERATURE_K;
  const electronsTransferred = options.electronsTransferred ?? 1;
  const currentDensityUnit = options.currentDensityUnit ?? 'A/cm2';
  const windowV = options.windowV ?? 0.015;

  thermalVoltage(temperatureK);
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error(
      `electronsTransferred must be a finite positive number (got ${String(electronsTransferred)}).`,
    );
  }
  if (!Number.isFinite(windowV) || windowV <= 0) {
    throw new Error(`windowV must be a finite positive number in Volts (got ${String(windowV)}).`);
  }

  const normalized = normalizePoints(points, {
    equilibriumPotentialV: options.equilibriumPotentialV,
    uncompensatedResistanceOhmCm2: options.uncompensatedResistanceOhmCm2,
    currentDensityUnit,
  });

  const res = fitMicropolarizationNormalized(normalized, {
    temperatureK,
    electronsTransferred,
    currentDensityUnit,
    windowV,
    alphaSum: options.alphaSum,
  });

  if (!res) {
    throw new Error(
      `Insufficient valid micropolarization points with positive dj/d(eta) slope inside |eta| <= ${windowV} V.`,
    );
  }
  return res;
}

/**
 * Solves an m x m dense linear system A * x = b via Gaussian elimination with partial pivoting.
 * Returns null if A is numerically singular.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const m = b.length;
  const aug: number[][] = Array.from({ length: m }, (_, i) => [...A[i], b[i]]);

  for (let col = 0; col < m; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let row = col + 1; row < m; row++) {
      const candidate = Math.abs(aug[row][col]);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(maxAbs) || maxAbs <= 1e-30) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivotVal = aug[col][col];
    for (let row = col + 1; row < m; row++) {
      const factor = aug[row][col] / pivotVal;
      aug[row][col] = 0;
      for (let k = col + 1; k <= m; k++) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  const x = new Array<number>(m).fill(0);
  for (let i = m - 1; i >= 0; i--) {
    let sum = aug[i][m];
    for (let k = i + 1; k < m; k++) {
      sum -= aug[i][k] * x[k];
    }
    const val = sum / aug[i][i];
    if (!Number.isFinite(val)) {
      return null;
    }
    x[i] = val;
  }
  return x;
}

/**
 * Computes inverse of an m x m matrix via Gauss-Jordan / column solves with partial pivoting.
 */
function invertMatrix(A: number[][]): number[][] | null {
  const m = A.length;
  const cols: number[][] = [];
  for (let j = 0; j < m; j++) {
    const ej = new Array<number>(m).fill(0);
    ej[j] = 1;
    const col = solveLinearSystem(A, ej);
    if (!col) {
      return null;
    }
    cols.push(col);
  }
  return Array.from({ length: m }, (_, i) => Array.from({ length: m }, (__, j) => cols[j][i]));
}

interface CandidateSeed {
  label: string;
  lnJ0: number;
  alphaA: number;
  alphaC: number;
}

function evaluateObjectiveOnly(
  pts: NormalizedPoint[],
  weights: number[],
  f: number,
  lnJ0: number,
  alphaA: number,
  alphaC: number,
): number {
  if (
    lnJ0 < MIN_LN_J0_BOUND ||
    lnJ0 > MAX_LN_J0_BOUND ||
    alphaA < MIN_ALPHA_BOUND ||
    alphaA > MAX_ALPHA_BOUND ||
    alphaC < MIN_ALPHA_BOUND ||
    alphaC > MAX_ALPHA_BOUND
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const j0 = Math.exp(lnJ0);
  if (!Number.isFinite(j0) || j0 <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  let halfWeightedSsr = 0;
  for (let i = 0; i < pts.length; i++) {
    const eta = pts[i].etaV;
    const uA = alphaA * f * eta;
    const uC = alphaC * f * eta;
    if (Math.abs(uA) > MAX_SAFE_EXP_ARG || Math.abs(uC) > MAX_SAFE_EXP_ARG) {
      return Number.POSITIVE_INFINITY;
    }
    const pred = j0 * (Math.expm1(uA) - Math.expm1(-uC));
    const r = pts[i].j - pred;
    halfWeightedSsr += 0.5 * weights[i] * r * r;
  }
  return Number.isFinite(halfWeightedSsr) ? halfWeightedSsr : Number.POSITIVE_INFINITY;
}

/**
 * Generates deterministic multi-regime candidate seeds using:
 * 1. Exact Allen-Hickling linearized transformation ln(j / (exp(alpha_sum * f * eta) - 1)) = ln(j0) - alpha_c * f * eta
 *    across a deterministic grid of alpha_sum.
 * 2. Micropolarization low-overpotential slope seed.
 * 3. Separate anodic & cathodic branch log-linear seeds.
 * 4. Optional user-provided initialGuess.
 */
function buildInitialSeed(
  pts: NormalizedPoint[],
  weights: number[],
  f: number,
  mode: ButlerVolmerFitMode,
  alphaSumTarget: number,
  electronsTransferred: number,
  userGuess?: ButlerVolmerInitialGuess,
): CandidateSeed {
  const candidates: CandidateSeed[] = [];

  const pushCandidate = (label: string, lnJ0: number, rawAlphaA: number, rawAlphaC: number) => {
    if (!Number.isFinite(lnJ0) || !Number.isFinite(rawAlphaA) || !Number.isFinite(rawAlphaC)) {
      return;
    }
    const clampedLnJ0 = Math.min(MAX_LN_J0_BOUND - 1, Math.max(MIN_LN_J0_BOUND + 1, lnJ0));
    if (mode === 'constrained-sum') {
      const aA = Math.min(
        alphaSumTarget - 1e-4,
        Math.max(1e-4, rawAlphaA),
      );
      const aC = alphaSumTarget - aA;
      if (aA > MIN_ALPHA_BOUND && aC > MIN_ALPHA_BOUND) {
        candidates.push({ label, lnJ0: clampedLnJ0, alphaA: aA, alphaC: aC });
      }
    } else if (mode === 'symmetric') {
      const aSym = Math.min(
        MAX_ALPHA_BOUND - 1,
        Math.max(1e-4, 0.5 * (rawAlphaA + rawAlphaC)),
      );
      candidates.push({ label, lnJ0: clampedLnJ0, alphaA: aSym, alphaC: aSym });
    } else {
      const aA = Math.min(MAX_ALPHA_BOUND - 1, Math.max(1e-4, rawAlphaA));
      const aC = Math.min(MAX_ALPHA_BOUND - 1, Math.max(1e-4, rawAlphaC));
      candidates.push({ label, lnJ0: clampedLnJ0, alphaA: aA, alphaC: aC });
    }
  };

  if (userGuess) {
    if (Number.isFinite(userGuess.j0) && userGuess.j0 > 0) {
      const aA = userGuess.alphaA;
      const aC =
        userGuess.alphaC ??
        (mode === 'constrained-sum' ? alphaSumTarget - aA : aA);
      pushCandidate('user-initial-guess', Math.log(userGuess.j0), aA, aC);
    }
  }

  // Filter points with concordant sign (j * eta > 0) and |f * eta| >= 0.02 for Allen-Hickling transform
  const ahPoints = pts
    .map((p, idx) => ({ p, w: weights[idx] }))
    .filter(({ p }) => Math.abs(f * p.etaV) >= 0.02 && p.j * p.etaV > 0);

  const alphaSumsToScan: number[] = [];
  if (mode === 'constrained-sum') {
    alphaSumsToScan.push(alphaSumTarget);
  } else {
    for (let s = 0.15; s <= 4.2; s += 0.075) {
      alphaSumsToScan.push(s);
    }
    if (!alphaSumsToScan.includes(electronsTransferred)) {
      alphaSumsToScan.push(electronsTransferred);
    }
  }

  if (ahPoints.length >= 2) {
    for (const aSum of alphaSumsToScan) {
      let sw = 0;
      let sx = 0;
      let sy = 0;
      let valid = true;
      const xs: number[] = [];
      const ys: number[] = [];
      const ws: number[] = [];

      for (const { p, w } of ahPoints) {
        const arg = aSum * f * p.etaV;
        if (Math.abs(arg) > MAX_SAFE_EXP_ARG) {
          valid = false;
          break;
        }
        const denom = Math.expm1(arg);
        const ratio = p.j / denom;
        if (!Number.isFinite(ratio) || ratio <= 0) {
          continue;
        }
        const y = Math.log(ratio);
        const effW = w > 0 ? w : 1;
        xs.push(p.etaV);
        ys.push(y);
        ws.push(effW);
        sw += effW;
        sx += effW * p.etaV;
        sy += effW * y;
      }

      if (!valid || xs.length < 2 || sw <= 0) {
        continue;
      }
      const mx = sx / sw;
      const my = sy / sw;
      let sxx = 0;
      let sxy = 0;
      for (let k = 0; k < xs.length; k++) {
        const dx = xs[k] - mx;
        const dy = ys[k] - my;
        sxx += ws[k] * dx * dx;
        sxy += ws[k] * dx * dy;
      }
      if (sxx > 1e-24) {
        const slope = sxy / sxx; // slope = -alpha_c * f
        const intercept = my - slope * mx; // intercept = ln(j0)
        const estAlphaC = -slope / f;
        const estAlphaA = aSum - estAlphaC;
        if (estAlphaA > 1e-3 && estAlphaC > 1e-3) {
          pushCandidate('allen-hickling-grid', intercept, estAlphaA, estAlphaC);
        }
        // Symmetric fallback at this alphaSum
        pushCandidate('allen-hickling-symmetric', my, 0.5 * aSum, 0.5 * aSum);
      }
    }
  }

  // Separate high-overpotential anodic / cathodic log-linear seeds
  const anodicPts = pts.filter((p) => f * p.etaV > 1.2 && p.j > 0);
  const cathodicPts = pts.filter((p) => f * p.etaV < -1.2 && p.j < 0);
  const fitBranchLog = (branch: NormalizedPoint[], sign: 1 | -1) => {
    if (branch.length < 2) return null;
    let sx = 0;
    let sy = 0;
    for (const p of branch) {
      sx += p.etaV;
      sy += Math.log(Math.abs(p.j));
    }
    const mx = sx / branch.length;
    const my = sy / branch.length;
    let sxx = 0;
    let sxy = 0;
    for (const p of branch) {
      const dx = p.etaV - mx;
      sxx += dx * dx;
      sxy += dx * (Math.log(Math.abs(p.j)) - my);
    }
    if (sxx <= 1e-24) return null;
    const slope = sxy / sxx;
    const lnJ0 = my - slope * mx;
    const alpha = (sign * slope) / f;
    return alpha > 1e-3 ? { lnJ0, alpha } : null;
  };

  const anSeed = fitBranchLog(anodicPts, 1);
  const catSeed = fitBranchLog(cathodicPts, -1);
  if (anSeed && catSeed) {
    pushCandidate(
      'dual-branch-asymptotic',
      0.5 * (anSeed.lnJ0 + catSeed.lnJ0),
      anSeed.alpha,
      catSeed.alpha,
    );
  } else if (anSeed) {
    const compC =
      mode === 'constrained-sum'
        ? Math.max(0.05, alphaSumTarget - anSeed.alpha)
        : 0.5;
    pushCandidate('anodic-branch-asymptotic', anSeed.lnJ0, anSeed.alpha, compC);
  } else if (catSeed) {
    const compA =
      mode === 'constrained-sum'
        ? Math.max(0.05, alphaSumTarget - catSeed.alpha)
        : 0.5;
    pushCandidate('cathodic-branch-asymptotic', catSeed.lnJ0, compA, catSeed.alpha);
  }

  // Micropolarization / near-zero secant seed
  let sEta2 = 0;
  let sEtaJ = 0;
  for (const p of pts) {
    if (Math.abs(f * p.etaV) <= 1.5) {
      sEta2 += p.etaV * p.etaV;
      sEtaJ += p.etaV * p.j;
    }
  }
  if (sEta2 > 1e-24 && sEtaJ > 0) {
    const slope0 = sEtaJ / sEta2; // slope0 ~ j0 * (alpha_a + alpha_c) * f
    const defaultSum = mode === 'constrained-sum' ? alphaSumTarget : electronsTransferred;
    const estJ0 = slope0 / (defaultSum * f);
    if (estJ0 > 0) {
      for (const frac of [0.3, 0.5, 0.7]) {
        pushCandidate(
          'micropolarization-slope',
          Math.log(estJ0),
          frac * defaultSum,
          (1 - frac) * defaultSum,
        );
      }
    }
  }

  // Scale-adaptive fallback seed if all points were narrow or noisy
  let maxAbsJ = 0;
  let maxAbsEta = 0;
  for (const p of pts) {
    maxAbsJ = Math.max(maxAbsJ, Math.abs(p.j));
    maxAbsEta = Math.max(maxAbsEta, Math.abs(p.etaV));
  }
  const defaultSum = mode === 'constrained-sum' ? alphaSumTarget : electronsTransferred;
  const denomGuess = Math.max(1e-6, 2 * Math.sinh(Math.min(20, 0.5 * defaultSum * f * Math.max(1e-3, maxAbsEta))));
  const fallbackJ0 = Math.max(1e-15, maxAbsJ / denomGuess);
  pushCandidate(
    'scale-adaptive-fallback',
    Math.log(fallbackJ0),
    0.5 * defaultSum,
    0.5 * defaultSum,
  );

  let best = candidates[0];
  let bestCost = Number.POSITIVE_INFINITY;
  for (const cand of candidates) {
    const cost = evaluateObjectiveOnly(
      pts,
      weights,
      f,
      cand.lnJ0,
      cand.alphaA,
      cand.alphaC,
    );
    if (cost < bestCost) {
      bestCost = cost;
      best = cand;
    }
  }
  return best;
}

/**
 * Fits the full nonlinear anodic + cathodic Butler-Volmer kinetic model:
 *   j = j0 * [ exp(alpha_a * F * eta / (R * T)) - exp(-alpha_c * F * eta / (R * T)) ]
 * via Damped Gauss-Newton nonlinear least squares, and cross-checks linear micropolarization
 * polarization resistance R_p = R * T / (n * F * j0).
 */
export function fitButlerVolmer(
  points: ButlerVolmerDataPoint[],
  options: ButlerVolmerFitOptions = {},
): ButlerVolmerFitResult {
  const temperatureK = options.temperatureK ?? STANDARD_TEMPERATURE_K;
  const electronsTransferred = options.electronsTransferred ?? 1;
  const currentDensityUnit = options.currentDensityUnit ?? 'A/cm2';
  const mode = options.mode ?? 'unconstrained';
  const weighting = options.weighting ?? 'uniform';
  const maxIterations = options.maxIterations ?? 150;
  const tolerance = options.tolerance ?? 1e-10;
  const micropolarizationWindowV = options.micropolarizationWindowV ?? 0.015;
  const micropolarizationConsistencyTolerance =
    options.micropolarizationConsistencyTolerance ?? 0.10;

  const vt = thermalVoltage(temperatureK);
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error(
      `electronsTransferred must be a finite positive number (got ${String(electronsTransferred)}).`,
    );
  }
  const alphaSumTarget = options.alphaSumTarget ?? electronsTransferred;
  if (mode === 'constrained-sum' && (!Number.isFinite(alphaSumTarget) || alphaSumTarget <= 2 * MIN_ALPHA_BOUND)) {
    throw new Error(
      `alphaSumTarget must be a finite positive number > ${2 * MIN_ALPHA_BOUND} (got ${String(alphaSumTarget)}).`,
    );
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new Error(`maxIterations must be a positive integer (got ${String(maxIterations)}).`);
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error(`tolerance must be a finite positive number (got ${String(tolerance)}).`);
  }
  if (!Number.isFinite(micropolarizationWindowV) || micropolarizationWindowV <= 0) {
    throw new Error(
      `micropolarizationWindowV must be a finite positive number (got ${String(micropolarizationWindowV)}).`,
    );
  }

  const numParams = mode === 'unconstrained' ? 3 : 2;
  const normalized = normalizePoints(points, {
    equilibriumPotentialV: options.equilibriumPotentialV,
    uncompensatedResistanceOhmCm2: options.uncompensatedResistanceOhmCm2,
    currentDensityUnit,
  });

  if (normalized.length < numParams) {
    throw new Error(
      `At least ${numParams} data points are required for '${mode}' Butler-Volmer fit (received ${normalized.length}).`,
    );
  }

  const distinctEtas = new Set(normalized.map((p) => p.etaV.toPrecision(12)));
  if (distinctEtas.size < numParams) {
    throw new Error(
      `At least ${numParams} distinct overpotential values are required (found ${distinctEtas.size}).`,
    );
  }

  // Construct statistical weights w_i
  const nonZeroAbsJ = normalized.map((p) => Math.abs(p.j)).filter((v) => v > 0);
  nonZeroAbsJ.sort((a, b) => a - b);
  const autoFloor =
    nonZeroAbsJ.length > 0
      ? Math.max(1e-15, nonZeroAbsJ[Math.floor(0.1 * nonZeroAbsJ.length)])
      : 1e-9;
  const relFloor = options.relativeWeightFloor ?? autoFloor;
  if (!Number.isFinite(relFloor) || relFloor <= 0) {
    throw new Error(
      `relativeWeightFloor must be a finite positive number (got ${String(relFloor)}).`,
    );
  }

  const weights = normalized.map((p) => {
    if (weighting === 'relative') {
      const denom = Math.max(Math.abs(p.j), relFloor);
      return p.baseWeight / (denom * denom);
    }
    return p.baseWeight;
  });

  const positiveWeightCount = weights.filter((w) => w > 0).length;
  if (positiveWeightCount < numParams) {
    throw new Error(
      `At least ${numParams} points must have positive weights (found ${positiveWeightCount}).`,
    );
  }

  const warnings: string[] = [];
  const f = 1 / vt;

  // Regime coverage audit
  const hasAnodicBranch = normalized.some((p) => p.etaV > 0.25 * vt);
  const hasCathodicBranch = normalized.some((p) => p.etaV < -0.25 * vt);
  const maxAbsDimensionlessEta = Math.max(...normalized.map((p) => Math.abs(f * p.etaV)));

  if (mode === 'unconstrained' && (!hasAnodicBranch || !hasCathodicBranch)) {
    warnings.push(
      'Single-branch polarization dataset detected in unconstrained 3-parameter mode: minor-branch transfer coefficient has weak sensitivity; consider bipolar data or constrained-sum mode.',
    );
  }
  if (maxAbsDimensionlessEta < 0.6) {
    warnings.push(
      'All overpotentials lie deep inside the linear micropolarization regime (|F*eta/(R*T)| < 0.6): individual (j0, alpha_a, alpha_c) are weakly separable from their product j0*(alpha_a + alpha_c).',
    );
  }

  // Deterministic multi-regime initialization
  const seed = buildInitialSeed(
    normalized,
    weights,
    f,
    mode,
    alphaSumTarget,
    electronsTransferred,
    options.initialGuess,
  );

  let lnJ0 = seed.lnJ0;
  let alphaA = seed.alphaA;
  let alphaC = seed.alphaC;

  const syncAlphaC = (aA: number, aC: number): number => {
    if (mode === 'constrained-sum') return alphaSumTarget - aA;
    if (mode === 'symmetric') return aA;
    return aC;
  };
  alphaC = syncAlphaC(alphaA, alphaC);

  let currentCost = evaluateObjectiveOnly(normalized, weights, f, lnJ0, alphaA, alphaC);
  let converged = false;
  let iterations = 0;
  let finalStepNorm = 0;
  let finalGradientNorm = 0;
  let dampingStepsUsed = 0;

  const ridgeLambdas = [0, 1e-10, 1e-8, 1e-6, 1e-4, 1e-2, 1, 1e2, 1e4];

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    const j0Cur = Math.exp(lnJ0);

    // Build normal equations J^T W J * delta = J^T W r in log-j0 equilibrated space
    const jtwj: number[][] = Array.from({ length: numParams }, () =>
      new Array<number>(numParams).fill(0),
    );
    const jtwr = new Array<number>(numParams).fill(0);

    for (let i = 0; i < normalized.length; i++) {
      const w = weights[i];
      if (w === 0) continue;
      const eta = normalized[i].etaV;
      const uA = alphaA * f * eta;
      const uC = alphaC * f * eta;
      const expUA = Math.exp(uA);
      const expMinusUC = Math.exp(-uC);
      const jHat = j0Cur * (Math.expm1(uA) - Math.expm1(-uC));
      const r = normalized[i].j - jHat;

      let jac: number[];
      if (mode === 'unconstrained') {
        jac = [jHat, j0Cur * f * eta * expUA, j0Cur * f * eta * expMinusUC];
      } else if (mode === 'constrained-sum') {
        // jHat = j0 * exp(alpha_a * f * eta) * (1 - exp(-S * f * eta)) => djHat/d(alpha_a) = f * eta * jHat
        jac = [jHat, f * eta * jHat];
      } else {
        // symmetric: alpha_a = alpha_c = alpha => djHat/d(alpha) = j0 * f * eta * (exp(u) + exp(-u))
        jac = [jHat, j0Cur * f * eta * (expUA + expMinusUC)];
      }

      for (let p = 0; p < numParams; p++) {
        const wJp = w * jac[p];
        jtwr[p] += wJp * r;
        for (let q = p; q < numParams; q++) {
          jtwj[p][q] += wJp * jac[q];
        }
      }
    }

    for (let p = 0; p < numParams; p++) {
      for (let q = 0; q < p; q++) {
        jtwj[p][q] = jtwj[q][p];
      }
    }

    finalGradientNorm = Math.max(...jtwr.map((v) => Math.abs(v)));
    if (finalGradientNorm <= 1e-13 * Math.max(1, currentCost) || currentCost <= 1e-32) {
      converged = true;
      finalStepNorm = 0;
      break;
    }

    let stepAccepted = false;
    let acceptedDelta: number[] | null = null;
    let usedDampingThisIter = false;

    for (const lambda of ridgeLambdas) {
      const mat = jtwj.map((row, p) =>
        row.map((val, q) =>
          p === q && lambda > 0 ? val + lambda * Math.max(val, 1e-12) : val,
        ),
      );
      const dir = solveLinearSystem(mat, jtwr);
      if (!dir) {
        usedDampingThisIter = true;
        continue;
      }

      let directionalSlope = 0;
      for (let p = 0; p < numParams; p++) {
        directionalSlope += jtwr[p] * dir[p];
      }
      if (!Number.isFinite(directionalSlope) || directionalSlope <= 0) {
        usedDampingThisIter = true;
        continue;
      }

      if (lambda > 0) {
        usedDampingThisIter = true;
      }

      // Armijo backtracking line search (damped Gauss-Newton step gamma in (0, 1])
      let gamma = 1.0;
      const armijoC1 = 1e-4;
      while (gamma >= 2 ** -26) {
        const trialLnJ0 = lnJ0 + gamma * dir[0];
        const trialAlphaA = alphaA + gamma * dir[1];
        const trialAlphaC =
          mode === 'unconstrained'
            ? alphaC + gamma * dir[2]
            : syncAlphaC(trialAlphaA, alphaC);

        const withinBox =
          trialLnJ0 >= MIN_LN_J0_BOUND &&
          trialLnJ0 <= MAX_LN_J0_BOUND &&
          trialAlphaA >= MIN_ALPHA_BOUND &&
          trialAlphaA <= MAX_ALPHA_BOUND &&
          trialAlphaC >= MIN_ALPHA_BOUND &&
          trialAlphaC <= MAX_ALPHA_BOUND;

        if (withinBox) {
          const trialCost = evaluateObjectiveOnly(
            normalized,
            weights,
            f,
            trialLnJ0,
            trialAlphaA,
            trialAlphaC,
          );
          if (trialCost <= currentCost - armijoC1 * gamma * directionalSlope) {
            if (gamma < 1.0) {
              usedDampingThisIter = true;
            }
            lnJ0 = trialLnJ0;
            alphaA = trialAlphaA;
            alphaC = trialAlphaC;
            currentCost = trialCost;
            acceptedDelta = dir.map((d) => gamma * d);
            stepAccepted = true;
            break;
          }
        }
        gamma *= 0.5;
      }

      if (stepAccepted) {
        break;
      }
    }

    if (usedDampingThisIter) {
      dampingStepsUsed += 1;
    }

    if (!stepAccepted || !acceptedDelta) {
      // Check if gradient is already tiny at stationary boundary
      if (finalGradientNorm <= 1e-8 * Math.max(1, currentCost)) {
        converged = true;
      }
      break;
    }

    finalStepNorm = Math.hypot(...acceptedDelta);
    const paramNorm =
      mode === 'unconstrained'
        ? Math.hypot(lnJ0, alphaA, alphaC)
        : Math.hypot(lnJ0, alphaA);

    if (finalStepNorm <= tolerance * (1 + paramNorm)) {
      converged = true;
      break;
    }
  }

  if (!converged) {
    warnings.push(
      `Damped Gauss-Newton reached ${iterations} iterations without meeting strict step tolerance (${tolerance}).`,
    );
  }

  const j0 = Math.exp(lnJ0);
  const scaleToACm2 = unitToACm2Factor(currentDensityUnit);
  const j0ACm2 = j0 * scaleToACm2;
  const alphaSum = alphaA + alphaC;
  const stoichiometricNumberNu = electronsTransferred / alphaSum;

  if (Math.abs(alphaSum - electronsTransferred) / electronsTransferred > 0.15) {
    warnings.push(
      `Apparent transfer coefficient sum (alpha_a + alpha_c = ${alphaSum.toFixed(4)}) differs from stoichiometric n = ${electronsTransferred} (nu = ${stoichiometricNumberNu.toFixed(3)}), indicating multistep mechanism or stoichiometry != n.`,
    );
  }

  // Predictions, residuals, goodness of fit, and final Jacobian covariance
  const nPts = normalized.length;
  const correctedOverpotentialsV = new Array<number>(nPts);
  const fittedCurrentDensities = new Array<number>(nPts);
  const residuals = new Array<number>(nPts);

  let ssr = 0;
  let weightedSsr = 0;
  let sumAbsErr = 0;
  let meanJ = 0;
  for (const p of normalized) {
    meanJ += p.j;
  }
  meanJ /= nPts;

  let sst = 0;
  const finalJtwj: number[][] = Array.from({ length: numParams }, () =>
    new Array<number>(numParams).fill(0),
  );

  for (let i = 0; i < nPts; i++) {
    const eta = normalized[i].etaV;
    const w = weights[i];
    const uA = alphaA * f * eta;
    const uC = alphaC * f * eta;
    const expUA = Math.exp(uA);
    const expMinusUC = Math.exp(-uC);
    const jHat = j0 * (Math.expm1(uA) - Math.expm1(-uC));
    const res = normalized[i].j - jHat;

    correctedOverpotentialsV[i] = eta;
    fittedCurrentDensities[i] = jHat;
    residuals[i] = res;

    ssr += res * res;
    weightedSsr += w * res * res;
    sumAbsErr += Math.abs(res);
    const dj = normalized[i].j - meanJ;
    sst += dj * dj;

    let jac: number[];
    if (mode === 'unconstrained') {
      jac = [jHat, j0 * f * eta * expUA, j0 * f * eta * expMinusUC];
    } else if (mode === 'constrained-sum') {
      jac = [jHat, f * eta * jHat];
    } else {
      jac = [jHat, j0 * f * eta * (expUA + expMinusUC)];
    }

    for (let p = 0; p < numParams; p++) {
      for (let q = 0; q < numParams; q++) {
        finalJtwj[p][q] += w * jac[p] * jac[q];
      }
    }
  }

  const degreesOfFreedom = Math.max(0, nPts - numParams);
  const rmse = Math.sqrt(ssr / nPts);
  const mae = sumAbsErr / nPts;
  const rSquared = sst > 0 ? 1 - ssr / sst : ssr === 0 ? 1 : 0;

  const sigmaSqFloor = Math.max(ssr / nPts, 1e-60);
  const aic = nPts * Math.log(sigmaSqFloor) + 2 * numParams;
  const aicc =
    nPts - numParams - 1 > 0
      ? aic + (2 * numParams * (numParams + 1)) / (nPts - numParams - 1)
      : Number.POSITIVE_INFINITY;

  // Standard errors via covariance = s^2 * (J^T W J)^(-1)
  let standardErrors: ButlerVolmerStandardErrors = {
    j0: 0,
    lnJ0: 0,
    alphaA: 0,
    alphaC: 0,
  };
  if (degreesOfFreedom > 0) {
    const s2 = weightedSsr / degreesOfFreedom;
    const inv = invertMatrix(finalJtwj);
    if (inv) {
      const seLnJ0 = Math.sqrt(Math.max(0, s2 * inv[0][0]));
      const seAlphaA = Math.sqrt(Math.max(0, s2 * inv[1][1]));
      const seAlphaC =
        mode === 'unconstrained'
          ? Math.sqrt(Math.max(0, s2 * inv[2][2]))
          : seAlphaA;
      standardErrors = {
        j0: j0 * seLnJ0,
        lnJ0: seLnJ0,
        alphaA: seAlphaA,
        alphaC: seAlphaC,
      };
    } else {
      warnings.push(
        'Normal matrix J^T W J is near-singular at solution; asymptotic standard errors could not be inverted.',
      );
      standardErrors = {
        j0: Number.NaN,
        lnJ0: Number.NaN,
        alphaA: Number.NaN,
        alphaC: Number.NaN,
      };
    }
  }

  // Theoretical kinetic parameters & micropolarization R_p cross-check
  const theoRp = computePolarizationResistance({
    j0,
    temperatureK,
    electronsTransferred,
    alphaA,
    alphaC,
    currentDensityUnit,
  });

  const anodicTafelSlopeVPerDec = theoRp.anodicTafelSlopeVPerDec!;
  const cathodicTafelSlopeVPerDec = theoRp.cathodicTafelSlopeVPerDec!;
  const sternGearyConstantV = theoRp.sternGearyConstantV!;
  const rpTheoreticalStoichiometricOhmCm2 = theoRp.rpStoichiometricOhmCm2;
  const rpTheoreticalGeneralOhmCm2 = theoRp.rpGeneralOhmCm2!;

  const empiricalMicro = fitMicropolarizationNormalized(normalized, {
    temperatureK,
    electronsTransferred,
    currentDensityUnit,
    windowV: micropolarizationWindowV,
    alphaSum,
  });

  let relativeDiscrepancyStoichiometric: number | null = null;
  let relativeDiscrepancyGeneral: number | null = null;
  let isConsistentStoichiometric: boolean | null = null;
  let isConsistentGeneral: boolean | null = null;

  if (empiricalMicro) {
    relativeDiscrepancyStoichiometric =
      Math.abs(empiricalMicro.rpEmpiricalOhmCm2 - rpTheoreticalStoichiometricOhmCm2) /
      rpTheoreticalStoichiometricOhmCm2;
    relativeDiscrepancyGeneral =
      Math.abs(empiricalMicro.rpEmpiricalOhmCm2 - rpTheoreticalGeneralOhmCm2) /
      rpTheoreticalGeneralOhmCm2;

    isConsistentStoichiometric =
      relativeDiscrepancyStoichiometric <= micropolarizationConsistencyTolerance;
    isConsistentGeneral =
      relativeDiscrepancyGeneral <= micropolarizationConsistencyTolerance;

    if (!isConsistentGeneral) {
      warnings.push(
        `Empirical micropolarization R_p (${empiricalMicro.rpEmpiricalOhmCm2.toPrecision(5)} Ohm*cm^2) deviates by ${(100 * relativeDiscrepancyGeneral).toFixed(2)}% from Butler-Volmer linear limit R_p,BV (${rpTheoreticalGeneralOhmCm2.toPrecision(5)} Ohm*cm^2); check micropolarization window width or zero-current offset.`,
      );
    }
  }

  const micropolarization: MicropolarizationCrossCheck = {
    rpTheoreticalStoichiometricOhmCm2,
    rpTheoreticalGeneralOhmCm2,
    empirical: empiricalMicro,
    relativeDiscrepancyStoichiometric,
    relativeDiscrepancyGeneral,
    j0FromMicropolarizationStoichiometric: empiricalMicro ? empiricalMicro.j0Stoichiometric : null,
    j0FromMicropolarizationGeneral: empiricalMicro ? empiricalMicro.j0General : null,
    isConsistentStoichiometric,
    isConsistentGeneral,
  };

  return {
    j0,
    j0ACm2,
    alphaA,
    alphaC,
    alphaSum,
    stoichiometricNumberNu,
    temperatureK,
    thermalVoltageV: vt,
    electronsTransferred,
    currentDensityUnit,
    mode,
    anodicTafelSlopeVPerDec,
    cathodicTafelSlopeVPerDec,
    anodicTafelSlopeMvPerDec: anodicTafelSlopeVPerDec * 1000,
    cathodicTafelSlopeMvPerDec: cathodicTafelSlopeVPerDec * 1000,
    sternGearyConstantV,
    standardErrors,
    rSquared,
    rmse,
    mae,
    weightedSsr,
    ssr,
    aic,
    aicc,
    degreesOfFreedom,
    correctedOverpotentialsV,
    fittedCurrentDensities,
    residuals,
    converged,
    iterations,
    finalStepNorm,
    finalGradientNorm,
    dampingStepsUsed,
    initializationMethod: seed.label,
    micropolarization,
    warnings,
  };
}
