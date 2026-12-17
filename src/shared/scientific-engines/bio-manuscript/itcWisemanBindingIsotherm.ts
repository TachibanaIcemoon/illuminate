/**
 * Isothermal Titration Calorimetry (ITC) Wiseman Single-Site Binding Solver.
 *
 * Implements the exact quadratic Wiseman binding isotherm (Wiseman et al.,
 * Anal. Biochem. 1989, 179, 131-137) for integrated heat per mole of injectant
 * (dQ/dX_t) with constant dilution-heat offset, separable Variable-Projection
 * global initialization + analytical-Jacobian Levenberg-Marquardt nonlinear
 * least-squares fitting, complete Gibbs-Helmholtz thermodynamic decomposition,
 * raw injection-train normalization, Wiseman c-parameter window (5 <= c <= 500)
 * experimental design auditing, and SVG isotherm rendering.
 */

/** CODATA 2018 exact molar gas constant R in J/(mol*K). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.31446261815324;

/** CODATA 2018 exact molar gas constant R in kJ/(mol*K). */
export const GAS_CONSTANT_R_KJ_PER_MOL_K = 0.00831446261815324;

/** Standard biophysical reference temperature (25 degC) in Kelvin. */
export const STANDARD_TEMPERATURE_K = 298.15;

/** Lower bound of the canonical Wiseman experimental c-window (5 <= c <= 500). */
export const WISEMAN_C_MIN = 5;

/** Upper bound of the canonical Wiseman experimental c-window (5 <= c <= 500). */
export const WISEMAN_C_MAX = 500;

export interface ItcIsothermDataPoint {
  /** Total ligand-to-macromolecule molar ratio X_r = [X]_t / [M]_0 (>= 0). */
  molarRatio?: number;
  /** Bulk total ligand concentration [X]_t in mol/L (M) (>= 0). */
  totalLigandConc_M?: number;
  /** Integrated heat per mole of injectant dQ/dX_t in kJ/mol. */
  dQdXt_kJ: number;
}

export interface ItcWisemanParameters {
  /** Microscopic association equilibrium constant K_a in M^-1 (> 0). */
  Ka: number;
  /** Binding stoichiometry n (independent sites per macromolecule, > 0). */
  n: number;
  /** Molar binding enthalpy DeltaH in kJ/mol of sites. */
  deltaH_kJ: number;
  /** Constant dilution / mixing heat offset Q_dil in kJ/mol of injectant (default 0). */
  dilutionHeat_kJ?: number;
  /** Initial macromolecule concentration [M]_0 in the calorimeter cell in M (> 0). */
  macromoleculeConc_M: number;
}

export interface WisemanPointEvaluation {
  /** Molar ratio X_r = [X]_t / [M]_0. */
  molarRatio: number;
  /** Total ligand concentration [X]_t in M. */
  totalLigandConc_M: number;
  /** Fractional binding-site occupancy Theta in [0, 1]. */
  siteOccupancyTheta: number;
  /** Equilibrium free ligand concentration [X]_free in M. */
  freeLigandConc_M: number;
  /** Equilibrium bound ligand (occupied site) concentration n * [M]_0 * Theta in M. */
  boundSiteConc_M: number;
  /** Differential Wiseman heat per mole of injectant dQ/dX_t in kJ/mol. */
  dQdXt_kJ: number;
  /** Cumulative binding heat density Q / V_0 = n * [M]_0 * DeltaH * Theta in kJ/L. */
  cumulativeBindingHeatPerLiter_kJ: number;
}

export type WisemanCWindowRegime = "too_low" | "optimal" | "too_high";

export interface WisemanCWindowAudit {
  /** Dimensionless Wiseman parameter c = n * K_a * [M]_0. */
  c: number;
  /** True iff 5 <= c <= 500. */
  inOptimalWindow: boolean;
  /** Canonical lower limit (5). */
  windowMin: number;
  /** Canonical upper limit (500). */
  windowMax: number;
  /** Classification relative to [5, 500]. */
  regime: WisemanCWindowRegime;
  /** Target [M]_0 range (in M) that places c inside [5, 500] with geometric ideal c ~ 50. */
  recommendedMacromoleculeConcRange_M: {
    min_M: number;
    ideal_M: number;
    max_M: number;
  };
  /** True when observed molar ratio reaches sufficient post-equivalence saturation (>= 1.8 * n). */
  saturationCoverageAdequate: boolean;
  /** Actionable experimental audit warnings. */
  warnings: string[];
  /** Concise experimental design recommendation. */
  recommendation: string;
}

export type ThermodynamicDrivingForce =
  | "enthalpy-driven"
  | "entropy-driven"
  | "enthalpy-entropy-synergistic"
  | "unfavorable";

export interface ItcThermodynamicProfile {
  /** Association constant K_a in M^-1. */
  Ka: number;
  /** Dissociation constant K_d = 1 / K_a in M. */
  Kd: number;
  /** Dissociation constant K_d in micromolar (uM). */
  Kd_uM: number;
  /** Dissociation constant K_d in nanomolar (nM). */
  Kd_nM: number;
  /** Absolute temperature T in Kelvin. */
  temperature_K: number;
  /** Standard molar enthalpy DeltaH in kJ/mol. */
  deltaH_kJ: number;
  /** Standard Gibbs free energy DeltaG = -R * T * ln(K_a) in kJ/mol (1 M standard state). */
  deltaG_kJ: number;
  /** Entropic free-energy term -T * DeltaS = DeltaG - DeltaH in kJ/mol. */
  minusTDeltaS_kJ: number;
  /** Standard molar entropy DeltaS = (DeltaH - DeltaG) / T in J/(mol*K). */
  deltaS_JPerMolK: number;
  /** Mechanistic thermodynamic signature of complex formation. */
  drivingForce: ThermodynamicDrivingForce;
}

export interface ItcWisemanFitInput {
  /** Initial macromolecule concentration [M]_0 in the active cell in mol/L (M). */
  macromoleculeConc_M: number;
  /** Measured isotherm points (molarRatio or totalLigandConc_M, and dQdXt_kJ). */
  points: readonly ItcIsothermDataPoint[];
  /** Absolute temperature in Kelvin (defaults to 298.15 K if temperature_C is not set). */
  temperature_K?: number;
  /** Optional Celsius temperature (converted via T_K = T_C + 273.15 if temperature_K omitted). */
  temperature_C?: number;
  /** Optional fixed stoichiometry n (> 0), recommended when c < 5 (Turnbull-Daranas protocol). */
  fixedN?: number;
  /** Optional fixed dilution-heat offset Q_dil in kJ/mol from buffer blank titration. */
  fixedDilutionHeat_kJ?: number;
  /** Optional user-supplied initial parameter guess to include alongside global grid search. */
  initialGuess?: Partial<{
    Ka: number;
    n: number;
    deltaH_kJ: number;
    dilutionHeat_kJ: number;
  }>;
  /** Maximum Levenberg-Marquardt refinement iterations per candidate (default 250). */
  maxIterations?: number;
  /** Relative step and gradient convergence threshold (default 1e-12). */
  tolerance?: number;
}

export interface ItcFittedPointDiagnostic {
  /** Zero-based index in the input points array. */
  index: number;
  /** Molar ratio X_r = [X]_t / [M]_0. */
  molarRatio: number;
  /** Total ligand concentration [X]_t in M. */
  totalLigandConc_M: number;
  /** Measured dQ/dX_t in kJ/mol. */
  observedDQdXt_kJ: number;
  /** Fitted Wiseman dQ/dX_t in kJ/mol. */
  predictedDQdXt_kJ: number;
  /** Residual (observed - predicted) in kJ/mol. */
  residual_kJ: number;
  /** Fitted fractional site occupancy Theta in [0, 1]. */
  siteOccupancyTheta: number;
}

export interface ItcParameterStandardErrors {
  /** Asymptotic 1-sigma standard error of K_a (M^-1), or null if fixed / zero DoF. */
  Ka_se: number | null;
  /** Asymptotic 1-sigma standard error of stoichiometry n, or null if fixed / zero DoF. */
  n_se: number | null;
  /** Asymptotic 1-sigma standard error of DeltaH (kJ/mol), or null if zero DoF. */
  deltaH_kJ_se: number | null;
  /** Asymptotic 1-sigma standard error of dilution offset (kJ/mol), or null if fixed / zero DoF. */
  dilutionHeat_kJ_se: number | null;
}

export interface ItcWisemanFitResult {
  /** Fitted association equilibrium constant K_a in M^-1. */
  Ka: number;
  /** Fitted dissociation equilibrium constant K_d = 1 / K_a in M. */
  Kd: number;
  /** Dissociation constant K_d in uM. */
  Kd_uM: number;
  /** Dissociation constant K_d in nM. */
  Kd_nM: number;
  /** Fitted (or fixed) binding stoichiometry n. */
  n: number;
  /** Fitted molar enthalpy of binding DeltaH in kJ/mol. */
  deltaH_kJ: number;
  /** Fitted (or fixed) constant dilution-heat offset Q_dil in kJ/mol. */
  dilutionHeat_kJ: number;
  /** Standard Gibbs free energy DeltaG = -R * T * ln(K_a) in kJ/mol. */
  deltaG_kJ: number;
  /** Entropic contribution -T * DeltaS = DeltaG - DeltaH in kJ/mol. */
  minusTDeltaS_kJ: number;
  /** Standard molar entropy DeltaS in J/(mol*K). */
  deltaS_JPerMolK: number;
  /** Experimental temperature in Kelvin. */
  temperature_K: number;
  /** Cell macromolecule concentration [M]_0 in M. */
  macromoleculeConc_M: number;
  /** Dimensionless Wiseman parameter c = n * K_a * [M]_0. */
  wisemanC: number;
  /** Detailed Wiseman c-window (5 <= c <= 500) audit report. */
  wisemanAudit: WisemanCWindowAudit;
  /** Full thermodynamic profile summary. */
  thermodynamics: ItcThermodynamicProfile;
  /** Coefficient of determination R^2. */
  rSquared: number;
  /** Degrees-of-freedom adjusted R^2. */
  adjustedRSquared: number;
  /** Root-mean-square residual error in kJ/mol. */
  rmse_kJ: number;
  /** Sum of squared errors SSE in (kJ/mol)^2. */
  sse_kJ2: number;
  /** Residual degrees of freedom (N - p). */
  degreesOfFreedom: number;
  /** Linearized covariance 1-sigma parameter standard errors. */
  standardErrors: ItcParameterStandardErrors;
  /** Whether Levenberg-Marquardt converged within tolerance. */
  converged: boolean;
  /** Number of Levenberg-Marquardt iterations performed on the winning trajectory. */
  iterations: number;
  /** Pointwise observed vs fitted values, residuals, and site occupancies. */
  fittedPoints: ItcFittedPointDiagnostic[];
}

export interface SimulateWisemanIsothermOptions extends ItcWisemanParameters {
  /** Explicit molar ratios X_r to evaluate; overrides numInjections / maxMolarRatio if provided. */
  molarRatios?: readonly number[];
  /** Number of evenly spaced titration points if molarRatios is omitted (default 20). */
  numInjections?: number;
  /** Final molar ratio X_r if molarRatios is omitted (default 2.5 * n). */
  maxMolarRatio?: number;
}

export interface RawItcInjectionProtocol {
  /** Active calorimeter sensing cell volume V_0 in uL (> 0). */
  cellVolume_uL: number;
  /** Initial macromolecule concentration [M]_0 in the cell in M (> 0). */
  macromoleculeConc_M: number;
  /** Syringe ligand concentration [X]_syr in M (> 0). */
  syringeLigandConc_M: number;
  /** Stepwise injection volumes v_k in uL (each > 0). */
  injectionVolumes_uL: readonly number[];
  /** Raw integrated peak heats q_k in microjoules (uJ; negative = exothermic). */
  injectionHeats_uJ: readonly number[];
  /** Optional buffer-into-buffer control peak heats in uJ to subtract pairwise. */
  blankHeats_uJ?: readonly number[];
  /** Exclude first purge injection from output points while retaining its volume dilution (default false). */
  discardFirstInjection?: boolean;
}

export interface ConvertedItcInjectionPoint extends ItcIsothermDataPoint {
  /** Zero-based index in the original injection train. */
  injectionIndex: number;
  /** Midpoint molar ratio X_r used for differential Wiseman regression. */
  molarRatio: number;
  /** Molar ratio at the start of the injection step. */
  molarRatioStart: number;
  /** Molar ratio at the end of the injection step. */
  molarRatioEnd: number;
  /** Midpoint total ligand concentration in the active cell in M. */
  totalLigandConc_M: number;
  /** Midpoint diluted macromolecule concentration in the active cell in M. */
  activeMacromoleculeConc_M: number;
  /** Moles of titrant delivered during this injection step. */
  molesInjected_mol: number;
  /** Blank-corrected integrated heat of this injection in uJ. */
  netHeat_uJ: number;
}

export interface WisemanSvgOptions {
  /** SVG width in px (default 640). */
  width?: number;
  /** SVG height in px (default 400). */
  height?: number;
  /** Optional plot title. */
  title?: string;
}

/**
 * Evaluates the dimensionless Wiseman differential shape factor
 * f(X_r; K_a, n, [M]_0) = (1 / DeltaH) * (dQ/dX_t - Q_dil) in [0, 1],
 * plus site occupancy Theta in [0, 1] and stabilized discriminant D.
 */
function evaluateWisemanBasis(
  molarRatio: number,
  Ka: number,
  n: number,
  macromoleculeConc_M: number
): { basisF: number; theta: number; u: number; r: number; discriminant: number } {
  const u = molarRatio / n;
  const c = n * Ka * macromoleculeConc_M;
  const r = 1 / c;
  const oneMinusU = 1 - u;
  // Strictly positive cancellation-free form of (1 + u + r)^2 - 4u:
  const discriminant = oneMinusU * oneMinusU + 2 * r * (1 + u) + r * r;
  const sqrtD = Math.sqrt(discriminant);
  const bTerm = 1 + u + r;
  // Rationalized quadratic root avoids catastrophic cancellation for small u or large c:
  const theta = u <= 0 ? 0 : Math.min(1, Math.max(0, (2 * u) / (bTerm + sqrtD)));
  const basisF = 0.5 * (1 + (1 - u - r) / sqrtD);
  return { basisF, theta, u, r, discriminant };
}

/**
 * Evaluates exact single-site binding equilibrium and differential Wiseman heat
 * dQ/dX_t at a single molar ratio X_r = [X]_t / [M]_0.
 */
export function evaluateWisemanPoint(
  molarRatio: number,
  params: ItcWisemanParameters
): WisemanPointEvaluation {
  if (!Number.isFinite(molarRatio) || molarRatio < 0) {
    throw new RangeError(`molarRatio must be finite and >= 0, received ${String(molarRatio)}`);
  }
  validateWisemanParameters(params);

  const dilutionHeat_kJ = params.dilutionHeat_kJ ?? 0;
  const { basisF, theta } = evaluateWisemanBasis(
    molarRatio,
    params.Ka,
    params.n,
    params.macromoleculeConc_M
  );

  const totalLigandConc_M = molarRatio * params.macromoleculeConc_M;
  const boundSiteConc_M = params.n * params.macromoleculeConc_M * theta;
  const freeLigandConc_M = Math.max(0, totalLigandConc_M - boundSiteConc_M);
  const dQdXt_kJ = params.deltaH_kJ * basisF + dilutionHeat_kJ;
  const cumulativeBindingHeatPerLiter_kJ =
    params.n * params.macromoleculeConc_M * params.deltaH_kJ * theta;

  return {
    molarRatio,
    totalLigandConc_M,
    siteOccupancyTheta: theta,
    freeLigandConc_M,
    boundSiteConc_M,
    dQdXt_kJ,
    cumulativeBindingHeatPerLiter_kJ,
  };
}

/**
 * Generates a synthetic or forward-predicted Wiseman binding isotherm across a
 * sequence of ligand-to-macromolecule molar ratios.
 */
export function simulateWisemanIsotherm(
  options: SimulateWisemanIsothermOptions
): WisemanPointEvaluation[] {
  validateWisemanParameters(options);

  let ratios: number[];
  if (options.molarRatios !== undefined) {
    if (options.molarRatios.length === 0) {
      throw new RangeError("molarRatios must not be empty when provided");
    }
    ratios = [...options.molarRatios];
  } else {
    const count = options.numInjections ?? 20;
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError(`numInjections must be a positive integer, received ${String(count)}`);
    }
    const maxRatio = options.maxMolarRatio ?? 2.5 * options.n;
    if (!Number.isFinite(maxRatio) || maxRatio <= 0) {
      throw new RangeError(`maxMolarRatio must be finite and > 0, received ${String(maxRatio)}`);
    }
    ratios = [];
    for (let i = 1; i <= count; i++) {
      ratios.push((maxRatio * i) / count);
    }
  }

  return ratios.map((xr) => evaluateWisemanPoint(xr, options));
}

/**
 * Converts a raw overfilled-cell ITC injection train (injection volumes in uL and
 * integrated peak heats in uJ) into molar-ratio normalized dQ/dX_t (kJ/mol) points.
 */
export function convertRawItcInjectionsToIsotherm(
  protocol: RawItcInjectionProtocol
): ConvertedItcInjectionPoint[] {
  const {
    cellVolume_uL,
    macromoleculeConc_M,
    syringeLigandConc_M,
    injectionVolumes_uL,
    injectionHeats_uJ,
    blankHeats_uJ,
    discardFirstInjection = false,
  } = protocol;

  if (!Number.isFinite(cellVolume_uL) || cellVolume_uL <= 0) {
    throw new RangeError("cellVolume_uL must be finite and > 0");
  }
  if (!Number.isFinite(macromoleculeConc_M) || macromoleculeConc_M <= 0) {
    throw new RangeError("macromoleculeConc_M must be finite and > 0");
  }
  if (!Number.isFinite(syringeLigandConc_M) || syringeLigandConc_M <= 0) {
    throw new RangeError("syringeLigandConc_M must be finite and > 0");
  }
  if (injectionVolumes_uL.length === 0) {
    throw new RangeError("injectionVolumes_uL must contain at least one injection");
  }
  if (injectionVolumes_uL.length !== injectionHeats_uJ.length) {
    throw new RangeError(
      `injectionVolumes_uL length (${injectionVolumes_uL.length}) must match injectionHeats_uJ length (${injectionHeats_uJ.length})`
    );
  }
  if (blankHeats_uJ !== undefined && blankHeats_uJ.length !== injectionHeats_uJ.length) {
    throw new RangeError(
      `blankHeats_uJ length (${blankHeats_uJ.length}) must match injectionHeats_uJ length (${injectionHeats_uJ.length})`
    );
  }

  const converted: ConvertedItcInjectionPoint[] = [];
  let cumulativeVolume_uL = 0;

  for (let i = 0; i < injectionVolumes_uL.length; i++) {
    const v_uL = injectionVolumes_uL[i];
    const q_uJ = injectionHeats_uJ[i];
    const blank_uJ = blankHeats_uJ !== undefined ? blankHeats_uJ[i] : 0;

    if (!Number.isFinite(v_uL) || v_uL <= 0) {
      throw new RangeError(`injectionVolumes_uL[${i}] must be finite and > 0`);
    }
    if (!Number.isFinite(q_uJ) || !Number.isFinite(blank_uJ)) {
      throw new RangeError(`injectionHeats_uJ[${i}] and blankHeats_uJ[${i}] must be finite`);
    }

    const vPrev = cumulativeVolume_uL;
    const vAfter = cumulativeVolume_uL + v_uL;
    cumulativeVolume_uL = vAfter;

    // Exact stirred overfill-cell mass balance:
    // [M](V) = [M]_0 * exp(-V / V_0), [X](V) = [X]_syr * (1 - exp(-V / V_0))
    // => X_r(V) = ([X]_syr / [M]_0) * (exp(V / V_0) - 1)
    const ratioScale = syringeLigandConc_M / macromoleculeConc_M;
    const molarRatioStart = ratioScale * (Math.exp(vPrev / cellVolume_uL) - 1);
    const molarRatioEnd = ratioScale * (Math.exp(vAfter / cellVolume_uL) - 1);
    const molarRatioMid = 0.5 * (molarRatioStart + molarRatioEnd);

    const vMid = 0.5 * (vPrev + vAfter);
    const expNegMid = Math.exp(-vMid / cellVolume_uL);
    const activeMacromoleculeConc_M = macromoleculeConc_M * expNegMid;
    const totalLigandConc_M = syringeLigandConc_M * (1 - expNegMid);

    const molesInjected_mol = v_uL * 1e-6 * syringeLigandConc_M;
    const netHeat_uJ = q_uJ - blank_uJ;
    // 1 uJ = 1e-9 kJ
    const dQdXt_kJ = (netHeat_uJ * 1e-9) / molesInjected_mol;

    if (discardFirstInjection && i === 0) {
      continue;
    }

    converted.push({
      injectionIndex: i,
      molarRatio: molarRatioMid,
      molarRatioStart,
      molarRatioEnd,
      totalLigandConc_M,
      activeMacromoleculeConc_M,
      molesInjected_mol,
      netHeat_uJ,
      dQdXt_kJ,
    });
  }

  return converted;
}

/**
 * Computes exact standard-state (1 M) ITC binding thermodynamics:
 * K_d = 1 / K_a, DeltaG = -R T ln(K_a), -T*DeltaS = DeltaG - DeltaH, and DeltaS.
 */
export function computeItcThermodynamics(
  Ka: number,
  deltaH_kJ: number,
  temperature_K: number = STANDARD_TEMPERATURE_K
): ItcThermodynamicProfile {
  if (!Number.isFinite(Ka) || Ka <= 0) {
    throw new RangeError(`Ka must be finite and > 0, received ${String(Ka)}`);
  }
  if (!Number.isFinite(deltaH_kJ)) {
    throw new RangeError(`deltaH_kJ must be finite, received ${String(deltaH_kJ)}`);
  }
  if (!Number.isFinite(temperature_K) || temperature_K <= 0) {
    throw new RangeError(`temperature_K must be finite and > 0, received ${String(temperature_K)}`);
  }

  const Kd = 1 / Ka;
  const deltaG_kJ = -GAS_CONSTANT_R_KJ_PER_MOL_K * temperature_K * Math.log(Ka);
  const minusTDeltaS_kJ = deltaG_kJ - deltaH_kJ;
  const deltaS_JPerMolK = ((deltaH_kJ - deltaG_kJ) * 1000) / temperature_K;

  let drivingForce: ThermodynamicDrivingForce;
  if (deltaG_kJ >= 0) {
    drivingForce = "unfavorable";
  } else if (deltaH_kJ < 0 && minusTDeltaS_kJ < 0) {
    drivingForce = "enthalpy-entropy-synergistic";
  } else if (deltaH_kJ < 0) {
    drivingForce = "enthalpy-driven";
  } else {
    drivingForce = "entropy-driven";
  }

  return {
    Ka,
    Kd,
    Kd_uM: Kd * 1e6,
    Kd_nM: Kd * 1e9,
    temperature_K,
    deltaH_kJ,
    deltaG_kJ,
    minusTDeltaS_kJ,
    deltaS_JPerMolK,
    drivingForce,
  };
}

/**
 * Audits the Wiseman c-parameter c = n * K_a * [M]_0 against the canonical
 * experimental window 5 <= c <= 500 and evaluates titration saturation coverage.
 */
export function auditWisemanCWindow(
  Ka: number,
  n: number,
  macromoleculeConc_M: number,
  maxObservedMolarRatio?: number
): WisemanCWindowAudit {
  if (!Number.isFinite(Ka) || Ka <= 0) {
    throw new RangeError(`Ka must be finite and > 0, received ${String(Ka)}`);
  }
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`n must be finite and > 0, received ${String(n)}`);
  }
  if (!Number.isFinite(macromoleculeConc_M) || macromoleculeConc_M <= 0) {
    throw new RangeError(
      `macromoleculeConc_M must be finite and > 0, received ${String(macromoleculeConc_M)}`
    );
  }

  const c = n * Ka * macromoleculeConc_M;
  const nKa = n * Ka;
  const min_M = WISEMAN_C_MIN / nKa;
  const ideal_M = 50 / nKa; // Geometric center sqrt(5 * 500) = 50
  const max_M = WISEMAN_C_MAX / nKa;

  const warnings: string[] = [];
  let regime: WisemanCWindowRegime;
  let inOptimalWindow: boolean;
  let recommendation: string;

  if (c < WISEMAN_C_MIN) {
    regime = "too_low";
    inOptimalWindow = false;
    warnings.push(
      `Wiseman c = ${c.toFixed(3)} is below the lower limit (${WISEMAN_C_MIN}); isotherm lacks a sharp inflection and stoichiometry n correlates strongly with DeltaH.`
    );
    recommendation =
      `Increase cell macromolecule concentration [M]_0 into [${formatConc(min_M)}, ${formatConc(max_M)}] (ideal ~${formatConc(ideal_M)}), or fix stoichiometry n independently and titrate to high molar ratio (X_r >= 10).`;
  } else if (c > WISEMAN_C_MAX) {
    regime = "too_high";
    inOptimalWindow = false;
    warnings.push(
      `Wiseman c = ${c.toFixed(1)} exceeds the upper limit (${WISEMAN_C_MAX}); step-like rectangular transition limits K_a precision while preserving n and DeltaH.`
    );
    recommendation =
      `Decrease cell macromolecule concentration [M]_0 into [${formatConc(min_M)}, ${formatConc(max_M)}] (ideal ~${formatConc(ideal_M)}) if signal-to-noise permits, or use competitive displacement ITC to resolve tight K_a.`;
  } else {
    regime = "optimal";
    inOptimalWindow = true;
    if (c < 10 || c > 250) {
      warnings.push(
        `Wiseman c = ${c.toFixed(2)} lies near the boundary of the [5, 500] window; central precision is highest around 10 <= c <= 100.`
      );
    }
    recommendation =
      `Wiseman c = ${c.toFixed(2)} lies within the canonical [5, 500] experimental window for simultaneous K_a, DeltaH, and stoichiometry n determination.`;
  }

  let saturationCoverageAdequate = true;
  if (maxObservedMolarRatio !== undefined && Number.isFinite(maxObservedMolarRatio)) {
    if (maxObservedMolarRatio < 1.8 * n) {
      saturationCoverageAdequate = false;
      warnings.push(
        `Maximum molar ratio (${maxObservedMolarRatio.toFixed(2)}) is less than 1.8 * n (${(1.8 * n).toFixed(2)}); post-equivalence dilution baseline may be under-constrained.`
      );
    }
  }

  return {
    c,
    inOptimalWindow,
    windowMin: WISEMAN_C_MIN,
    windowMax: WISEMAN_C_MAX,
    regime,
    recommendedMacromoleculeConcRange_M: { min_M, ideal_M, max_M },
    saturationCoverageAdequate,
    warnings,
    recommendation,
  };
}

/**
 * Fits integrated heat per mole of injectant (dQ/dX_t) to the single-site
 * quadratic Wiseman binding equation with dilution-heat offset via separable
 * Variable-Projection global search + analytical-Jacobian Levenberg-Marquardt.
 */
export function fitItcWisemanIsotherm(input: ItcWisemanFitInput): ItcWisemanFitResult {
  const {
    macromoleculeConc_M,
    points,
    fixedN,
    fixedDilutionHeat_kJ,
    initialGuess,
    maxIterations = 250,
    tolerance = 1e-12,
  } = input;

  if (!Number.isFinite(macromoleculeConc_M) || macromoleculeConc_M <= 0) {
    throw new RangeError(
      `macromoleculeConc_M must be finite and > 0, received ${String(macromoleculeConc_M)}`
    );
  }

  const temperature_K =
    input.temperature_K ??
    (input.temperature_C !== undefined ? input.temperature_C + 273.15 : STANDARD_TEMPERATURE_K);
  if (!Number.isFinite(temperature_K) || temperature_K <= 0) {
    throw new RangeError(`Resolved temperature_K must be finite and > 0, received ${String(temperature_K)}`);
  }

  if (fixedN !== undefined && (!Number.isFinite(fixedN) || fixedN <= 0)) {
    throw new RangeError(`fixedN must be finite and > 0 when specified, received ${String(fixedN)}`);
  }
  if (fixedDilutionHeat_kJ !== undefined && !Number.isFinite(fixedDilutionHeat_kJ)) {
    throw new RangeError(
      `fixedDilutionHeat_kJ must be finite when specified, received ${String(fixedDilutionHeat_kJ)}`
    );
  }

  const freeParamCount =
    2 + (fixedN === undefined ? 1 : 0) + (fixedDilutionHeat_kJ === undefined ? 1 : 0);

  if (points.length < freeParamCount) {
    throw new RangeError(
      `At least ${freeParamCount} data points are required to fit ${freeParamCount} free Wiseman parameters; received ${points.length}`
    );
  }

  const normalizedPoints = points.map((pt, idx) => {
    let molarRatio: number;
    let totalLigandConc_M: number;
    if (pt.molarRatio !== undefined) {
      if (!Number.isFinite(pt.molarRatio) || pt.molarRatio < 0) {
        throw new RangeError(`points[${idx}].molarRatio must be finite and >= 0`);
      }
      molarRatio = pt.molarRatio;
      totalLigandConc_M =
        pt.totalLigandConc_M !== undefined ? pt.totalLigandConc_M : molarRatio * macromoleculeConc_M;
    } else if (pt.totalLigandConc_M !== undefined) {
      if (!Number.isFinite(pt.totalLigandConc_M) || pt.totalLigandConc_M < 0) {
        throw new RangeError(`points[${idx}].totalLigandConc_M must be finite and >= 0`);
      }
      totalLigandConc_M = pt.totalLigandConc_M;
      molarRatio = totalLigandConc_M / macromoleculeConc_M;
    } else {
      throw new RangeError(
        `points[${idx}] must specify either molarRatio or totalLigandConc_M`
      );
    }
    if (!Number.isFinite(pt.dQdXt_kJ)) {
      throw new RangeError(`points[${idx}].dQdXt_kJ must be finite`);
    }
    return {
      index: idx,
      molarRatio,
      totalLigandConc_M,
      y: pt.dQdXt_kJ,
    };
  });

  const xRatios = normalizedPoints.map((p) => p.molarRatio);
  const yObs = normalizedPoints.map((p) => p.y);
  const maxXr = Math.max(...xRatios);
  const positiveXr = xRatios.filter((x) => x > 0);
  const minPositiveXr = positiveXr.length > 0 ? Math.min(...positiveXr) : 0.05;

  // Stage 1: Global Variable-Projection (Golub-Pereyra) grid over (ln c, n).
  // For any (Ka, n), optimal (deltaH_kJ, dilutionHeat_kJ) is exact closed-form OLS!
  const cGridCount = 52;
  const lnCMin = Math.log(0.02);
  const lnCMax = Math.log(20000);

  const nCandidates: number[] = [];
  if (fixedN !== undefined) {
    nCandidates.push(fixedN);
  } else {
    const nLow = Math.max(0.05, 0.4 * minPositiveXr);
    const nHigh = Math.max(2.5, 1.45 * maxXr);
    const nGridCount = 44;
    for (let j = 0; j < nGridCount; j++) {
      const frac = j / (nGridCount - 1);
      // Mix log-spaced and linear-spaced stoichiometry coverage plus canonical values
      const nVal =
        j < 20
          ? nLow * Math.pow(nHigh / nLow, j / 19)
          : nLow + ((nHigh - nLow) * (j - 20)) / (nGridCount - 21);
      nCandidates.push(nVal);
    }
    for (const canonicalN of [0.5, 1.0, 1.5, 2.0, 3.0, 4.0]) {
      if (canonicalN >= nLow * 0.5 && canonicalN <= nHigh * 1.5) {
        nCandidates.push(canonicalN);
      }
    }
  }

  interface CandidateSeed {
    Ka: number;
    n: number;
    deltaH_kJ: number;
    dilutionHeat_kJ: number;
    sse: number;
  }

  const seeds: CandidateSeed[] = [];

  for (const nVal of nCandidates) {
    for (let ic = 0; ic < cGridCount; ic++) {
      const lnC = lnCMin + ((lnCMax - lnCMin) * ic) / (cGridCount - 1);
      const cVal = Math.exp(lnC);
      const KaVal = cVal / (nVal * macromoleculeConc_M);
      const proj = solveLinearEnthalpyAndDilution(
        xRatios,
        yObs,
        KaVal,
        nVal,
        macromoleculeConc_M,
        fixedDilutionHeat_kJ
      );
      seeds.push({
        Ka: KaVal,
        n: nVal,
        deltaH_kJ: proj.deltaH_kJ,
        dilutionHeat_kJ: proj.dilutionHeat_kJ,
        sse: proj.sse,
      });
    }
  }

  if (initialGuess !== undefined) {
    const gN = fixedN ?? (initialGuess.n && initialGuess.n > 0 ? initialGuess.n : 1.0);
    const gKa =
      initialGuess.Ka && initialGuess.Ka > 0 ? initialGuess.Ka : 50 / (gN * macromoleculeConc_M);
    const proj = solveLinearEnthalpyAndDilution(
      xRatios,
      yObs,
      gKa,
      gN,
      macromoleculeConc_M,
      fixedDilutionHeat_kJ
    );
    const gDeltaH = initialGuess.deltaH_kJ ?? proj.deltaH_kJ;
    const gQdil = fixedDilutionHeat_kJ ?? initialGuess.dilutionHeat_kJ ?? proj.dilutionHeat_kJ;
    seeds.push({
      Ka: gKa,
      n: gN,
      deltaH_kJ: gDeltaH,
      dilutionHeat_kJ: gQdil,
      sse: computeSse(xRatios, yObs, gKa, gN, gDeltaH, gQdil, macromoleculeConc_M),
    });
  }

  seeds.sort((a, b) => a.sse - b.sse);

  // Pick up to 4 well-separated top seeds for multi-start Levenberg-Marquardt refinement
  const topSeeds: CandidateSeed[] = [];
  for (const cand of seeds) {
    if (topSeeds.length >= 4) break;
    const isDuplicate = topSeeds.some(
      (s) =>
        Math.abs(Math.log(cand.Ka / s.Ka)) < 0.35 && Math.abs(Math.log(cand.n / s.n)) < 0.15
    );
    if (!isDuplicate) {
      topSeeds.push(cand);
    }
  }
  if (topSeeds.length === 0 && seeds.length > 0) {
    topSeeds.push(seeds[0]);
  }

  // Stage 2: Analytical-Jacobian Levenberg-Marquardt refinement in (ln Ka, [ln n], deltaH, [qDil])
  let bestFit = {
    Ka: topSeeds[0].Ka,
    n: topSeeds[0].n,
    deltaH_kJ: topSeeds[0].deltaH_kJ,
    dilutionHeat_kJ: topSeeds[0].dilutionHeat_kJ,
    sse: topSeeds[0].sse,
    converged: false,
    iterations: 0,
  };

  for (const seed of topSeeds) {
    const refined = refineLevenbergMarquardt({
      xRatios,
      yObs,
      macromoleculeConc_M,
      seed,
      fixedN,
      fixedDilutionHeat_kJ,
      maxIterations,
      tolerance,
    });
    if (refined.sse < bestFit.sse || (!bestFit.converged && refined.converged && refined.sse <= bestFit.sse * 1.000001)) {
      bestFit = refined;
    }
  }

  const { Ka, n, deltaH_kJ, dilutionHeat_kJ, sse, converged, iterations } = bestFit;

  const thermodynamics = computeItcThermodynamics(Ka, deltaH_kJ, temperature_K);
  const wisemanAudit = auditWisemanCWindow(Ka, n, macromoleculeConc_M, maxXr);

  const N = normalizedPoints.length;
  const yMean = yObs.reduce((acc, v) => acc + v, 0) / N;
  let sst = 0;
  for (let i = 0; i < N; i++) {
    const diff = yObs[i] - yMean;
    sst += diff * diff;
  }

  const rSquared = sst > 0 ? Math.max(0, 1 - sse / sst) : sse <= 1e-24 ? 1 : 0;
  const degreesOfFreedom = Math.max(0, N - freeParamCount);
  const adjustedRSquared =
    degreesOfFreedom > 0 && N > 1
      ? 1 - ((1 - rSquared) * (N - 1)) / degreesOfFreedom
      : rSquared;
  const rmse_kJ = Math.sqrt(sse / N);

  const standardErrors = estimateParameterStandardErrors({
    xRatios,
    Ka,
    n,
    deltaH_kJ,
    macromoleculeConc_M,
    sse,
    degreesOfFreedom,
    fixedN: fixedN !== undefined,
    fixedDilution: fixedDilutionHeat_kJ !== undefined,
  });

  const fittedPoints: ItcFittedPointDiagnostic[] = normalizedPoints.map((pt) => {
    const { basisF, theta } = evaluateWisemanBasis(pt.molarRatio, Ka, n, macromoleculeConc_M);
    const predicted = deltaH_kJ * basisF + dilutionHeat_kJ;
    return {
      index: pt.index,
      molarRatio: pt.molarRatio,
      totalLigandConc_M: pt.totalLigandConc_M,
      observedDQdXt_kJ: pt.y,
      predictedDQdXt_kJ: predicted,
      residual_kJ: pt.y - predicted,
      siteOccupancyTheta: theta,
    };
  });

  return {
    Ka,
    Kd: thermodynamics.Kd,
    Kd_uM: thermodynamics.Kd_uM,
    Kd_nM: thermodynamics.Kd_nM,
    n,
    deltaH_kJ,
    dilutionHeat_kJ,
    deltaG_kJ: thermodynamics.deltaG_kJ,
    minusTDeltaS_kJ: thermodynamics.minusTDeltaS_kJ,
    deltaS_JPerMolK: thermodynamics.deltaS_JPerMolK,
    temperature_K,
    macromoleculeConc_M,
    wisemanC: wisemanAudit.c,
    wisemanAudit,
    thermodynamics,
    rSquared,
    adjustedRSquared,
    rmse_kJ,
    sse_kJ2: sse,
    degreesOfFreedom,
    standardErrors,
    converged,
    iterations,
    fittedPoints,
  };
}

/**
 * Renders a self-contained publication-style SVG plot of an ITC Wiseman binding
 * isotherm (observed integrated heats dQ/dX_t, smooth fitted Wiseman curve,
 * stoichiometry equivalence line X_r = n, and dilution-heat asymptote).
 */
export function renderWisemanIsothermSvg(
  result: ItcWisemanFitResult,
  options: WisemanSvgOptions = {}
): string {
  const width = options.width ?? 640;
  const height = options.height ?? 400;
  const padLeft = 74;
  const padRight = 28;
  const padTop = 42;
  const padBottom = 56;
  const plotW = Math.max(100, width - padLeft - padRight);
  const plotH = Math.max(100, height - padTop - padBottom);

  const xValues = result.fittedPoints.map((p) => p.molarRatio);
  const yValues = result.fittedPoints.flatMap((p) => [
    p.observedDQdXt_kJ,
    p.predictedDQdXt_kJ,
  ]);
  yValues.push(result.dilutionHeat_kJ);

  const xMin = 0;
  const xMaxRaw = Math.max(...xValues, result.n * 1.5, 0.5);
  const xMax = xMaxRaw * 1.05;

  let yMin = Math.min(...yValues);
  let yMax = Math.max(...yValues);
  const ySpan = yMax - yMin || 10;
  yMin -= 0.08 * ySpan;
  yMax += 0.08 * ySpan;

  const mapX = (x: number): number => padLeft + ((x - xMin) / (xMax - xMin)) * plotW;
  const mapY = (y: number): number => padTop + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  // Sample 120 smooth curve points along [0, xMax]
  const curveSamples = 120;
  const polylineCoords: string[] = [];
  for (let i = 0; i <= curveSamples; i++) {
    const xr = (xMax * i) / curveSamples;
    const pt = evaluateWisemanPoint(xr, {
      Ka: result.Ka,
      n: result.n,
      deltaH_kJ: result.deltaH_kJ,
      dilutionHeat_kJ: result.dilutionHeat_kJ,
      macromoleculeConc_M: result.macromoleculeConc_M,
    });
    polylineCoords.push(`${mapX(xr).toFixed(2)},${mapY(pt.dQdXt_kJ).toFixed(2)}`);
  }

  const eqX = mapX(result.n);
  const dilY = mapY(result.dilutionHeat_kJ);
  const titleText = escapeXml(
    options.title ??
      `ITC Wiseman Isotherm (Kd = ${formatAffinity(result.Kd)}, n = ${result.n.toFixed(2)}, c = ${result.wisemanC.toFixed(1)})`
  );

  const pointCircles = result.fittedPoints
    .map(
      (pt) =>
        `<circle cx="${mapX(pt.molarRatio).toFixed(2)}" cy="${mapY(pt.observedDQdXt_kJ).toFixed(2)}" r="3.8" fill="#1d4ed8" stroke="#ffffff" stroke-width="1" />`
    )
    .join("\n  ");

  const eqLine =
    result.n <= xMax
      ? `<line x1="${eqX.toFixed(2)}" y1="${padTop}" x2="${eqX.toFixed(2)}" y2="${padTop + plotH}" stroke="#dc2626" stroke-dasharray="5,4" stroke-width="1.2" />`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#ffffff" />
  <text x="${(width / 2).toFixed(1)}" y="24" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="#0f172a">${titleText}</text>
  <rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />
  <line x1="${padLeft}" y1="${dilY.toFixed(2)}" x2="${padLeft + plotW}" y2="${dilY.toFixed(2)}" stroke="#64748b" stroke-dasharray="3,3" stroke-width="1" />
  ${eqLine}
  <polyline fill="none" stroke="#0f766e" stroke-width="2.2" points="${polylineCoords.join(" ")}" />
  ${pointCircles}
  <text x="${(padLeft + plotW / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#334155">Molar Ratio [X]_t / [M]_0</text>
  <text x="18" y="${(padTop + plotH / 2).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#334155" transform="rotate(-90 18 ${(padTop + plotH / 2).toFixed(1)})">dQ/dX_t (kJ/mol)</text>
</svg>`;
}

// ---------------------------------------------------------------------------
// Internal Mathematical & Optimization Helpers
// ---------------------------------------------------------------------------

function validateWisemanParameters(params: ItcWisemanParameters): void {
  if (!Number.isFinite(params.Ka) || params.Ka <= 0) {
    throw new RangeError(`Ka must be finite and > 0, received ${String(params.Ka)}`);
  }
  if (!Number.isFinite(params.n) || params.n <= 0) {
    throw new RangeError(`n must be finite and > 0, received ${String(params.n)}`);
  }
  if (!Number.isFinite(params.deltaH_kJ)) {
    throw new RangeError(`deltaH_kJ must be finite, received ${String(params.deltaH_kJ)}`);
  }
  if (params.dilutionHeat_kJ !== undefined && !Number.isFinite(params.dilutionHeat_kJ)) {
    throw new RangeError(
      `dilutionHeat_kJ must be finite, received ${String(params.dilutionHeat_kJ)}`
    );
  }
  if (!Number.isFinite(params.macromoleculeConc_M) || params.macromoleculeConc_M <= 0) {
    throw new RangeError(
      `macromoleculeConc_M must be finite and > 0, received ${String(params.macromoleculeConc_M)}`
    );
  }
}

/**
 * Exact closed-form ordinary least squares projection for linear parameters
 * (deltaH_kJ, dilutionHeat_kJ) given nonlinear parameters (Ka, n).
 */
function solveLinearEnthalpyAndDilution(
  xRatios: readonly number[],
  yObs: readonly number[],
  Ka: number,
  n: number,
  macromoleculeConc_M: number,
  fixedDilutionHeat_kJ?: number
): { deltaH_kJ: number; dilutionHeat_kJ: number; sse: number } {
  const N = xRatios.length;
  const fVals = new Array<number>(N);
  for (let i = 0; i < N; i++) {
    fVals[i] = evaluateWisemanBasis(xRatios[i], Ka, n, macromoleculeConc_M).basisF;
  }

  let deltaH_kJ: number;
  let dilutionHeat_kJ: number;

  if (fixedDilutionHeat_kJ !== undefined) {
    dilutionHeat_kJ = fixedDilutionHeat_kJ;
    let num = 0;
    let den = 0;
    for (let i = 0; i < N; i++) {
      num += fVals[i] * (yObs[i] - dilutionHeat_kJ);
      den += fVals[i] * fVals[i];
    }
    deltaH_kJ = den > 1e-30 ? num / den : 0;
  } else {
    let fMean = 0;
    let yMean = 0;
    for (let i = 0; i < N; i++) {
      fMean += fVals[i];
      yMean += yObs[i];
    }
    fMean /= N;
    yMean /= N;

    let covFY = 0;
    let varF = 0;
    for (let i = 0; i < N; i++) {
      const df = fVals[i] - fMean;
      const dy = yObs[i] - yMean;
      covFY += df * dy;
      varF += df * df;
    }
    deltaH_kJ = varF > 1e-30 ? covFY / varF : 0;
    dilutionHeat_kJ = yMean - deltaH_kJ * fMean;
  }

  let sse = 0;
  for (let i = 0; i < N; i++) {
    const res = yObs[i] - (deltaH_kJ * fVals[i] + dilutionHeat_kJ);
    sse += res * res;
  }

  return { deltaH_kJ, dilutionHeat_kJ, sse };
}

function computeSse(
  xRatios: readonly number[],
  yObs: readonly number[],
  Ka: number,
  n: number,
  deltaH_kJ: number,
  dilutionHeat_kJ: number,
  macromoleculeConc_M: number
): number {
  let sse = 0;
  for (let i = 0; i < xRatios.length; i++) {
    const { basisF } = evaluateWisemanBasis(xRatios[i], Ka, n, macromoleculeConc_M);
    const res = yObs[i] - (deltaH_kJ * basisF + dilutionHeat_kJ);
    sse += res * res;
  }
  return sse;
}

interface LmRefinementOptions {
  xRatios: readonly number[];
  yObs: readonly number[];
  macromoleculeConc_M: number;
  seed: { Ka: number; n: number; deltaH_kJ: number; dilutionHeat_kJ: number; sse: number };
  fixedN?: number;
  fixedDilutionHeat_kJ?: number;
  maxIterations: number;
  tolerance: number;
}

function refineLevenbergMarquardt(opts: LmRefinementOptions): {
  Ka: number;
  n: number;
  deltaH_kJ: number;
  dilutionHeat_kJ: number;
  sse: number;
  converged: boolean;
  iterations: number;
} {
  const {
    xRatios,
    yObs,
    macromoleculeConc_M,
    seed,
    fixedN,
    fixedDilutionHeat_kJ,
    maxIterations,
    tolerance,
  } = opts;

  const LN_KA_MIN = Math.log(1e-3);
  const LN_KA_MAX = Math.log(1e15);
  const LN_N_MIN = Math.log(1e-3);
  const LN_N_MAX = Math.log(1e3);

  let lnKa = clamp(Math.log(seed.Ka), LN_KA_MIN, LN_KA_MAX);
  let lnN = clamp(Math.log(fixedN ?? seed.n), LN_N_MIN, LN_N_MAX);
  let deltaH = seed.deltaH_kJ;
  let qDil = fixedDilutionHeat_kJ ?? seed.dilutionHeat_kJ;

  const fitN = fixedN === undefined;
  const fitDil = fixedDilutionHeat_kJ === undefined;

  let currentSse = computeSse(
    xRatios,
    yObs,
    Math.exp(lnKa),
    Math.exp(lnN),
    deltaH,
    qDil,
    macromoleculeConc_M
  );

  let lambda = 1e-3;
  let converged = false;
  let iter = 0;

  const m = 1 + (fitN ? 1 : 0) + 1 + (fitDil ? 1 : 0);
  const N = xRatios.length;

  for (iter = 1; iter <= maxIterations; iter++) {
    const Ka = Math.exp(lnKa);
    const n = Math.exp(lnN);

    // Build J^T J (m x m) and J^T r (m), where r_i = yObs_i - yPred_i
    const jtj = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const jtr = new Array<number>(m).fill(0);

    for (let i = 0; i < N; i++) {
      const { basisF, u, r, discriminant } = evaluateWisemanBasis(
        xRatios[i],
        Ka,
        n,
        macromoleculeConc_M
      );
      const yPred = deltaH * basisF + qDil;
      const residual = yObs[i] - yPred;
      const d32 = discriminant * Math.sqrt(discriminant);

      // Exact analytical derivatives of yPred w.r.t. [lnKa, (lnN), deltaH, (qDil)]
      const row: number[] = [];
      row.push((deltaH * r * (1 - u + r)) / d32); // dy / d(ln Ka)
      if (fitN) {
        row.push((deltaH * r * (1 + u + r)) / d32); // dy / d(ln n)
      }
      row.push(basisF); // dy / d(deltaH)
      if (fitDil) {
        row.push(1); // dy / d(qDil)
      }

      for (let a = 0; a < m; a++) {
        jtr[a] += row[a] * residual;
        for (let b = a; b < m; b++) {
          jtj[a][b] += row[a] * row[b];
        }
      }
    }

    for (let a = 0; a < m; a++) {
      for (let b = 0; b < a; b++) {
        jtj[a][b] = jtj[b][a];
      }
    }

    const gradInfNorm = Math.max(...jtr.map((v) => Math.abs(v)));
    if (gradInfNorm <= tolerance * (1 + Math.sqrt(currentSse))) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let subTry = 0; subTry < 14; subTry++) {
      const damped = jtj.map((row, idx) => {
        const copy = [...row];
        copy[idx] += lambda * Math.max(row[idx], 1e-6);
        return copy;
      });

      const step = solveLinearSystem(damped, jtr);
      if (step === null) {
        lambda *= 10;
        continue;
      }

      let idx = 0;
      const dLnKa = clamp(step[idx++], -2.0, 2.0);
      const dLnN = fitN ? clamp(step[idx++], -1.2, 1.2) : 0;
      const dDeltaH = step[idx++];
      const dQDil = fitDil ? step[idx++] : 0;

      const candLnKa = clamp(lnKa + dLnKa, LN_KA_MIN, LN_KA_MAX);
      const candLnN = fitN ? clamp(lnN + dLnN, LN_N_MIN, LN_N_MAX) : lnN;
      let candDeltaH = deltaH + dDeltaH;
      let candQDil = fitDil ? qDil + dQDil : qDil;

      let candSse = computeSse(
        xRatios,
        yObs,
        Math.exp(candLnKa),
        Math.exp(candLnN),
        candDeltaH,
        candQDil,
        macromoleculeConc_M
      );

      // Check whether exact Variable-Projection update at (candLnKa, candLnN) improves even further
      const vp = solveLinearEnthalpyAndDilution(
        xRatios,
        yObs,
        Math.exp(candLnKa),
        Math.exp(candLnN),
        macromoleculeConc_M,
        fixedDilutionHeat_kJ
      );
      if (vp.sse < candSse) {
        candDeltaH = vp.deltaH_kJ;
        candQDil = vp.dilutionHeat_kJ;
        candSse = vp.sse;
      }

      if (candSse < currentSse) {
        const relStep = Math.max(
          Math.abs(candLnKa - lnKa),
          Math.abs(candLnN - lnN),
          Math.abs(candDeltaH - deltaH) / (1 + Math.abs(deltaH)),
          Math.abs(candQDil - qDil) / (1 + Math.abs(qDil))
        );
        const relSseImprovement = (currentSse - candSse) / (currentSse + 1e-30);

        lnKa = candLnKa;
        lnN = candLnN;
        deltaH = candDeltaH;
        qDil = candQDil;
        currentSse = candSse;
        lambda = Math.max(1e-11, lambda * 0.3);
        stepAccepted = true;

        if (relStep <= tolerance || (relSseImprovement <= tolerance * tolerance && relStep <= 1e-8)) {
          converged = true;
        }
        break;
      } else {
        lambda *= 4;
      }
    }

    if (converged) {
      break;
    }
    if (!stepAccepted) {
      // Cannot reduce SSE further even at huge damping -> stationary local minimum
      converged = gradInfNorm <= 1e-6 * (1 + Math.abs(deltaH));
      break;
    }
  }

  return {
    Ka: Math.exp(lnKa),
    n: Math.exp(lnN),
    deltaH_kJ: deltaH,
    dilutionHeat_kJ: qDil,
    sse: currentSse,
    converged,
    iterations: iter,
  };
}

function estimateParameterStandardErrors(opts: {
  xRatios: readonly number[];
  Ka: number;
  n: number;
  deltaH_kJ: number;
  macromoleculeConc_M: number;
  sse: number;
  degreesOfFreedom: number;
  fixedN: boolean;
  fixedDilution: boolean;
}): ItcParameterStandardErrors {
  const {
    xRatios,
    Ka,
    n,
    deltaH_kJ,
    macromoleculeConc_M,
    sse,
    degreesOfFreedom,
    fixedN,
    fixedDilution,
  } = opts;

  if (degreesOfFreedom <= 0) {
    return {
      Ka_se: null,
      n_se: null,
      deltaH_kJ_se: null,
      dilutionHeat_kJ_se: null,
    };
  }

  // Compute covariance in log-scaled space (ln Ka, [ln n], deltaH, [qDil]) for numerical conditioning,
  // then propagate sigma(Ka) = Ka * sigma(ln Ka) and sigma(n) = n * sigma(ln n).
  const m = 1 + (fixedN ? 0 : 1) + 1 + (fixedDilution ? 0 : 1);
  const jtj = Array.from({ length: m }, () => new Array<number>(m).fill(0));

  for (let i = 0; i < xRatios.length; i++) {
    const { basisF, u, r, discriminant } = evaluateWisemanBasis(
      xRatios[i],
      Ka,
      n,
      macromoleculeConc_M
    );
    const d32 = discriminant * Math.sqrt(discriminant);
    const row: number[] = [];
    row.push((deltaH_kJ * r * (1 - u + r)) / d32);
    if (!fixedN) {
      row.push((deltaH_kJ * r * (1 + u + r)) / d32);
    }
    row.push(basisF);
    if (!fixedDilution) {
      row.push(1);
    }

    for (let a = 0; a < m; a++) {
      for (let b = 0; b < m; b++) {
        jtj[a][b] += row[a] * row[b];
      }
    }
  }

  const s2 = sse / degreesOfFreedom;
  const invDiag = invertMatrixDiagonal(jtj);
  if (invDiag === null) {
    return {
      Ka_se: null,
      n_se: null,
      deltaH_kJ_se: null,
      dilutionHeat_kJ_se: null,
    };
  }

  let idx = 0;
  const lnKaVar = invDiag[idx++] * s2;
  const Ka_se = lnKaVar >= 0 ? Ka * Math.sqrt(lnKaVar) : null;

  let n_se: number | null = null;
  if (!fixedN) {
    const lnNVar = invDiag[idx++] * s2;
    n_se = lnNVar >= 0 ? n * Math.sqrt(lnNVar) : null;
  }

  const dHVar = invDiag[idx++] * s2;
  const deltaH_kJ_se = dHVar >= 0 ? Math.sqrt(dHVar) : null;

  let dilutionHeat_kJ_se: number | null = null;
  if (!fixedDilution) {
    const qDilVar = invDiag[idx++] * s2;
    dilutionHeat_kJ_se = qDilVar >= 0 ? Math.sqrt(qDilVar) : null;
  }

  return {
    Ka_se,
    n_se,
    deltaH_kJ_se,
    dilutionHeat_kJ_se,
  };
}

/** Gaussian elimination with partial pivoting for small dense systems A x = b. */
function solveLinearSystem(matrix: readonly (readonly number[])[], rhs: readonly number[]): number[] | null {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col][col]);
    for (let row = col + 1; row < n; row++) {
      const candidateAbs = Math.abs(aug[row][col]);
      if (candidateAbs > pivotAbs) {
        pivotAbs = candidateAbs;
        pivotRow = row;
      }
    }

    if (!Number.isFinite(pivotAbs) || pivotAbs < 1e-18) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivotVal = aug[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = aug[row][col] / pivotVal;
      for (let k = col; k <= n; k++) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = aug[row][n];
    for (let col = row + 1; col < n; col++) {
      sum -= aug[row][col] * x[col];
    }
    const val = sum / aug[row][row];
    if (!Number.isFinite(val)) {
      return null;
    }
    x[row] = val;
  }
  return x;
}

function invertMatrixDiagonal(matrix: readonly (readonly number[])[]): number[] | null {
  const n = matrix.length;
  const diag = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const unit = new Array<number>(n).fill(0);
    unit[i] = 1;
    const col = solveLinearSystem(matrix, unit);
    if (col === null) {
      return null;
    }
    diag[i] = col[i];
  }
  return diag;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function formatConc(conc_M: number): string {
  if (conc_M >= 1e-3) {
    return `${(conc_M * 1e3).toFixed(2)} mM`;
  }
  if (conc_M >= 1e-6) {
    return `${(conc_M * 1e6).toFixed(2)} uM`;
  }
  return `${(conc_M * 1e9).toFixed(2)} nM`;
}

function formatAffinity(Kd_M: number): string {
  if (Kd_M >= 1e-3) {
    return `${(Kd_M * 1e3).toFixed(2)} mM`;
  }
  if (Kd_M >= 1e-6) {
    return `${(Kd_M * 1e6).toFixed(2)} uM`;
  }
  return `${(Kd_M * 1e9).toFixed(2)} nM`;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
