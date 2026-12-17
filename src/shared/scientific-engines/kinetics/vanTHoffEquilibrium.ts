/**
 * Van 't Hoff Chemical Equilibrium & Kirchhoff Heat-Capacity Extrapolator
 *
 * Pure deterministic physical-chemistry and chemical-reaction-engineering engine:
 * - Weighted regression of `ln K_eq` vs `1 / T` (2-parameter linear Van 't Hoff,
 *   2-parameter fixed-deltaCp Kirchhoff, and 3-parameter fitted-deltaCp Kirchhoff
 *   via centered Householder QR decomposition)
 * - Exact covariance propagation to standard reaction enthalpy `deltaH0KJPerMol`,
 *   standard entropy `deltaS0JPerMolK`, heat-capacity change `deltaCpJPerMolK`,
 *   and temperature-extrapolated Gibbs free energy `deltaG0(T)` & `K_eq(T)`
 * - Crossover / inversion temperature solver `deltaG0(T_cross) = 0` (`K_eq = 1`)
 * - Safeguarded Newton-bisection equilibrium conversion solver `X_eq(T, P)` for
 *   arbitrary gas-phase, gas-solid heterogeneous, and liquid-phase reactions
 */

/** CODATA 2018 / SI exact molar gas constant R in J/(mol·K). */
export const GAS_CONSTANT_J_PER_MOL_K = 8.31446261815324;

/** IUPAC standard thermodynamic reference temperature T_ref in Kelvin. */
export const STANDARD_REFERENCE_TEMPERATURE_K = 298.15;

/** IUPAC standard-state reference pressure P° in bar. */
export const STANDARD_PRESSURE_BAR = 1.0;

export type KirchhoffMode = 'none' | 'fixed' | 'fitted';

export type ThermodynamicRegime =
  | 'exothermic-exoentropic'
  | 'endothermic-endoentropic'
  | 'exothermic-endoentropic'
  | 'endothermic-exoentropic'
  | 'athermal-or-isoentropic';

export type Matrix3x3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

export interface VanTHoffDataPoint {
  /** Absolute temperature T in Kelvin (must be finite and > 0). */
  temperatureK: number;
  /** Dimensionless equilibrium constant K_eq (> 0). Provide either `keq` or `lnKeq`. */
  keq?: number;
  /** Natural logarithm ln(K_eq). Provide either `keq` or `lnKeq`. */
  lnKeq?: number;
  /** Optional explicit regression weight w_i (> 0). Takes precedence over sigmaLnK / sigmaK. */
  weight?: number;
  /** Optional 1-sigma uncertainty in ln(K_eq), yielding weight w_i = 1 / sigmaLnK^2. */
  sigmaLnK?: number;
  /** Optional 1-sigma uncertainty in K_eq, yielding propagated weight w_i = (K_eq / sigmaK)^2. */
  sigmaK?: number;
}

export interface VanTHoffFitOptions {
  /** Reference temperature T_ref in Kelvin for standard enthalpy/entropy (default: 298.15 K). */
  referenceTemperatureK?: number;
  /** Simultaneously fit constant Kirchhoff heat-capacity change deltaCp (requires >= 3 distinct T). */
  fitDeltaCp?: boolean;
  /** Known constant Kirchhoff heat-capacity change deltaCp in J/(mol·K) when fitDeltaCp is false. */
  fixedDeltaCpJPerMolK?: number;
  /** If true, treats weights w_i = 1/sigma_i^2 as absolute inverse variances without reduced-chi2 scaling. */
  useAbsoluteSigma?: boolean;
}

export interface ThermodynamicParameters {
  /** Standard reaction enthalpy deltaH°(T_ref) in kJ/mol. */
  deltaH0KJPerMol: number;
  /** Standard reaction entropy deltaS°(T_ref) in J/(mol·K). */
  deltaS0JPerMolK: number;
  /** Optional constant Kirchhoff heat-capacity change deltaCp° in J/(mol·K) (default: 0). */
  deltaCpJPerMolK?: number;
  /** Reference temperature T_ref in Kelvin (default: 298.15 K). */
  referenceTemperatureK?: number;
  /** Optional 3x3 covariance matrix of [deltaH0 (J/mol), deltaS0 (J/mol/K), deltaCp (J/mol/K)] at T_ref. */
  covarianceMatrix?: Matrix3x3;
}

export interface VanTHoffFittedPoint {
  temperatureK: number;
  invTemperatureK: number;
  observedLnKeq: number;
  predictedLnKeq: number;
  residualLnKeq: number;
  weight: number;
  predictedKeq: number;
  deltaHKJPerMol: number;
  deltaSJPerMolK: number;
  deltaG0KJPerMol: number;
}

export interface VanTHoffFitResult extends ThermodynamicParameters {
  deltaH0KJPerMol: number;
  deltaH0JPerMol: number;
  deltaS0JPerMolK: number;
  deltaG0AtRefKJPerMol: number;
  deltaCpJPerMolK: number;
  kirchhoffMode: KirchhoffMode;
  referenceTemperatureK: number;
  /** Apparent Van 't Hoff tangent slope d(ln K_eq)/d(1/T) = -deltaH°(T_ref) / R in Kelvin. */
  slopeLnKVsInvTK: number;
  /** Reference entropy intercept deltaS°(T_ref) / R (dimensionless). */
  interceptLnK: number;
  deltaH0StdErrKJPerMol: number;
  deltaS0StdErrJPerMolK: number;
  deltaCpStdErrJPerMolK: number;
  covarianceMatrix: Matrix3x3;
  rSquared: number;
  adjustedRSquared: number;
  weightedRss: number;
  reducedChiSquared: number;
  rmseLnK: number;
  aic: number;
  bic: number;
  degreesOfFreedom: number;
  thermodynamicRegime: ThermodynamicRegime;
  crossoverTemperatureK: number | null;
  fittedPoints: VanTHoffFittedPoint[];
}

export interface TemperatureExtrapolationResult {
  temperatureK: number;
  invTemperatureK: number;
  deltaHKJPerMol: number;
  deltaSJPerMolK: number;
  deltaG0KJPerMol: number;
  deltaG0JPerMol: number;
  lnKeq: number;
  keq: number;
  deltaG0StdErrKJPerMol: number;
  lnKeqStdErr: number;
}

export type SpeciesPhase = 'gas' | 'liquid' | 'solid';

export interface ReactionSpeciesSpec {
  /** Optional chemical identifier (e.g. 'N2', 'H2', 'NH3'). */
  symbol?: string;
  /** Signed stoichiometric coefficient (negative for reactants, positive for products). */
  nu: number;
  /** Initial molar amount n_{i,0} (>= 0; must be > 0 for the reference reactant). */
  initialMoles: number;
  /** Species phase ('gas' | 'liquid' | 'solid'; pure solids have unit activity a = 1). */
  phase?: SpeciesPhase;
  /** Optional fugacity coefficient (gas) or activity coefficient (liquid), default 1.0. */
  activityCoeff?: number;
}

export interface EquilibriumConversionInput {
  /** Absolute reaction temperature T in Kelvin (> 0). */
  temperatureK: number;
  /** Total system pressure P in bar (> 0; default 1.0 bar). */
  pressureBar?: number;
  /** Standard reference pressure P° in bar (> 0; default 1.0 bar). */
  standardPressureBar?: number;
  /** Thermodynamic parameters (e.g. VanTHoffFitResult) used to compute K_eq(T). */
  thermo?: ThermodynamicParameters;
  /** Direct equilibrium constant K_eq(T) (> 0) if `thermo` is not supplied. */
  keq?: number;
  /** Direct natural logarithm ln K_eq(T) if `thermo` is not supplied. */
  lnKeq?: number;
  /**
   * Reaction stoichiometry and initial feed composition.
   * Defaults to unimolecular gas-phase isomerization A(g) <-> B(g) with pure A feed.
   */
  species?: readonly ReactionSpeciesSpec[];
  /** Index of the reference reactant (must have nu < 0); defaults to the first reactant. */
  referenceReactantIndex?: number;
  /** Non-reactive inert gas moles present in the feed (default: 0). */
  inertGasMoles?: number;
  /** Phase activity convention: 'gas' (partial pressure y_i P / P°) or 'liquid' (C_i / C°). */
  phaseMode?: 'gas' | 'liquid';
  /** Solution volume in liters when `phaseMode === 'liquid'` (default: 1.0 L, C° = 1 mol/L). */
  volumeL?: number;
  /** Optional liquid-phase reaction molar volume change deltaV° in cm^3/mol for Poynting pressure shift. */
  deltaVmCm3PerMol?: number;
  /** If false, clamps equilibrium conversion to >= 0 when initial products exceed equilibrium (default: true). */
  allowReverseConversion?: boolean;
}

export interface SpeciesEquilibriumState {
  symbol: string;
  nu: number;
  phase: SpeciesPhase;
  initialMoles: number;
  equilibriumMoles: number;
  moleFraction: number;
  partialPressureBar: number;
  activity: number;
}

export interface EquilibriumConversionResult {
  temperatureK: number;
  pressureBar: number;
  standardPressureBar: number;
  keq: number;
  lnKeq: number;
  deltaG0KJPerMol: number;
  deltaHKJPerMol: number;
  deltaSJPerMolK: number;
  /** Equilibrium conversion X_eq of the reference reactant. */
  conversion: number;
  minStoichiometricConversion: number;
  maxStoichiometricConversion: number;
  deltaNuGas: number;
  equilibriumExtentMol: number;
  totalEquilibriumGasMoles: number;
  speciesEquilibrium: SpeciesEquilibriumState[];
  reactionQuotientCheck: number;
  lnReactionQuotientCheck: number;
  converged: boolean;
  iterations: number;
}

const ZERO_COV_3X3: Matrix3x3 = [
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
];

function assertPositiveTemperature(temperatureK: number, label = 'temperatureK'): void {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error(`${label} must be a finite positive temperature in Kelvin (got ${temperatureK}).`);
  }
}

function safeExp(x: number): number {
  if (x > 709.782712893384) return Number.POSITIVE_INFINITY;
  if (x < -745.1332191019412) return 0;
  return Math.exp(x);
}

/**
 * Computes the dimensionless Kirchhoff curvature basis function:
 *   phi(T; T_ref) = ln(T / T_ref) + (T_ref / T) - 1
 *
 * Uses a 12-term alternating power series in `z = T_ref / T - 1` when `|z| < 1e-2`
 * to prevent catastrophic floating-point cancellation near `T = T_ref`.
 */
export function kirchhoffCurvatureTerm(
  temperatureK: number,
  referenceTemperatureK: number = STANDARD_REFERENCE_TEMPERATURE_K,
): number {
  assertPositiveTemperature(temperatureK, 'temperatureK');
  assertPositiveTemperature(referenceTemperatureK, 'referenceTemperatureK');

  const z = referenceTemperatureK / temperatureK - 1;
  if (Math.abs(z) < 1e-2) {
    let power = z * z;
    let sum = 0;
    for (let k = 2; k <= 13; k++) {
      sum += (k % 2 === 0 ? 1 : -1) * (power / k);
      power *= z;
    }
    return sum;
  }
  return z - Math.log1p(z);
}

function classifyThermodynamicRegime(
  deltaH0JPerMol: number,
  deltaS0JPerMolK: number,
): ThermodynamicRegime {
  const eps = 1e-9;
  if (Math.abs(deltaH0JPerMol) <= eps || Math.abs(deltaS0JPerMolK) <= eps) {
    return 'athermal-or-isoentropic';
  }
  if (deltaH0JPerMol < 0 && deltaS0JPerMolK > 0) return 'exothermic-exoentropic';
  if (deltaH0JPerMol > 0 && deltaS0JPerMolK < 0) return 'endothermic-endoentropic';
  if (deltaH0JPerMol < 0 && deltaS0JPerMolK < 0) return 'exothermic-endoentropic';
  return 'endothermic-exoentropic';
}

interface NormalizedObs {
  temperatureK: number;
  invT: number;
  lnKeq: number;
  weight: number;
}

function normalizeDataPoints(points: readonly VanTHoffDataPoint[]): NormalizedObs[] {
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error('At least 2 temperature-equilibrium data points are required for Van \'t Hoff regression.');
  }

  return points.map((pt, idx) => {
    assertPositiveTemperature(pt.temperatureK, `points[${idx}].temperatureK`);

    let lnKeq: number;
    let keqVal: number | undefined;

    if (pt.lnKeq !== undefined) {
      if (!Number.isFinite(pt.lnKeq)) {
        throw new Error(`points[${idx}].lnKeq must be finite.`);
      }
      lnKeq = pt.lnKeq;
      if (pt.keq !== undefined) {
        if (!Number.isFinite(pt.keq) || pt.keq <= 0) {
          throw new Error(`points[${idx}].keq must be finite and > 0.`);
        }
        if (Math.abs(Math.log(pt.keq) - pt.lnKeq) > 1e-4) {
          throw new Error(`points[${idx}] specifies inconsistent keq (${pt.keq}) and lnKeq (${pt.lnKeq}).`);
        }
        keqVal = pt.keq;
      }
    } else if (pt.keq !== undefined) {
      if (!Number.isFinite(pt.keq) || pt.keq <= 0) {
        throw new Error(`points[${idx}].keq must be finite and > 0.`);
      }
      keqVal = pt.keq;
      lnKeq = Math.log(pt.keq);
    } else {
      throw new Error(`points[${idx}] must provide either keq or lnKeq.`);
    }

    let weight = 1;
    if (pt.weight !== undefined) {
      if (!Number.isFinite(pt.weight) || pt.weight <= 0) {
        throw new Error(`points[${idx}].weight must be finite and > 0.`);
      }
      weight = pt.weight;
    } else if (pt.sigmaLnK !== undefined) {
      if (!Number.isFinite(pt.sigmaLnK) || pt.sigmaLnK <= 0) {
        throw new Error(`points[${idx}].sigmaLnK must be finite and > 0.`);
      }
      weight = 1 / (pt.sigmaLnK * pt.sigmaLnK);
    } else if (pt.sigmaK !== undefined) {
      if (!Number.isFinite(pt.sigmaK) || pt.sigmaK <= 0) {
        throw new Error(`points[${idx}].sigmaK must be finite and > 0.`);
      }
      const kRef = keqVal ?? safeExp(lnKeq);
      if (!Number.isFinite(kRef) || kRef <= 0) {
        throw new Error(`points[${idx}].sigmaK cannot be propagated when K_eq underflows/overflows; use sigmaLnK.`);
      }
      const rel = kRef / pt.sigmaK;
      weight = rel * rel;
    }

    return {
      temperatureK: pt.temperatureK,
      invT: 1 / pt.temperatureK,
      lnKeq,
      weight,
    };
  });
}

function countDistinctTemperatures(obs: readonly NormalizedObs[]): number {
  const sorted = obs.map((o) => o.temperatureK).sort((a, b) => a - b);
  let count = 1;
  for (let i = 1; i < sorted.length; i++) {
    const scale = Math.max(1, sorted[i]);
    if (Math.abs(sorted[i] - sorted[i - 1]) > 1e-9 * scale) {
      count++;
    }
  }
  return count;
}

/**
 * Solves an overdetermined N x 3 least-squares problem `min ||A x - b||_2` via
 * Householder QR decomposition and returns `{ x, invAtA }`.
 */
function solveHouseholderQr3(
  A: readonly [number, number, number][],
  b: readonly number[],
): { x: [number, number, number]; invAtA: number[][] } {
  const n = A.length;
  const R: number[][] = A.map((row) => [row[0], row[1], row[2]]);
  const rhs: number[] = [...b];

  for (let k = 0; k < 3; k++) {
    let normSq = 0;
    for (let i = k; i < n; i++) {
      normSq += R[i][k] * R[i][k];
    }
    const norm = Math.sqrt(normSq);
    if (norm === 0) {
      throw new Error('Rank-deficient Van \'t Hoff–Kirchhoff design matrix; ensure >= 3 distinct temperatures.');
    }

    const alpha = R[k][k] >= 0 ? -norm : norm;
    const v0 = R[k][k] - alpha;
    let vNormSq = v0 * v0;
    const v = new Array<number>(n - k);
    v[0] = v0;
    for (let i = k + 1; i < n; i++) {
      v[i - k] = R[i][k];
      vNormSq += R[i][k] * R[i][k];
    }

    if (vNormSq > 0) {
      const beta = 2 / vNormSq;
      R[k][k] = alpha;
      for (let i = k + 1; i < n; i++) {
        R[i][k] = 0;
      }

      for (let j = k + 1; j < 3; j++) {
        let dot = 0;
        for (let i = k; i < n; i++) {
          dot += v[i - k] * R[i][j];
        }
        const factor = beta * dot;
        for (let i = k; i < n; i++) {
          R[i][j] -= factor * v[i - k];
        }
      }

      let dotB = 0;
      for (let i = k; i < n; i++) {
        dotB += v[i - k] * rhs[i];
      }
      const factorB = beta * dotB;
      for (let i = k; i < n; i++) {
        rhs[i] -= factorB * v[i - k];
      }
    }
  }

  const maxDiag = Math.max(Math.abs(R[0][0]), Math.abs(R[1][1]), Math.abs(R[2][2]));
  if (
    maxDiag === 0 ||
    Math.abs(R[0][0]) < 1e-13 * maxDiag ||
    Math.abs(R[1][1]) < 1e-13 * maxDiag ||
    Math.abs(R[2][2]) < 1e-13 * maxDiag
  ) {
    throw new Error('Near-singular Kirchhoff curvature matrix; temperatures are too closely spaced to identify deltaCp.');
  }

  const x: [number, number, number] = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let sum = rhs[i];
    for (let j = i + 1; j < 3; j++) {
      sum -= R[i][j] * x[j];
    }
    x[i] = sum / R[i][i];
  }

  // Invert 3x3 upper-triangular R to obtain (A^T A)^{-1} = R^{-1} R^{-T}
  const Rinv: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    Rinv[i][i] = 1 / R[i][i];
  }
  Rinv[0][1] = (-R[0][1] * Rinv[1][1]) / R[0][0];
  Rinv[1][2] = (-R[1][2] * Rinv[2][2]) / R[1][1];
  Rinv[0][2] = (-R[0][1] * Rinv[1][2] - R[0][2] * Rinv[2][2]) / R[0][0];

  const invAtA: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let sum = 0;
      for (let k = Math.max(i, j); k < 3; k++) {
        sum += Rinv[i][k] * Rinv[j][k];
      }
      invAtA[i][j] = sum;
    }
  }

  return { x, invAtA };
}

function multiplyMat3Cov(M: number[][], C: number[][], scale: number): Matrix3x3 {
  const MC: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) {
        s += M[i][k] * C[k][j];
      }
      MC[i][j] = s;
    }
  }
  const out: [number, number, number][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) {
        s += MC[i][k] * M[j][k];
      }
      out[i][j] = scale * s;
    }
  }
  return [out[0], out[1], out[2]];
}

/**
 * Finds all crossover / inversion temperatures `T_cross > 0` within `searchBoundsK`
 * where `deltaG°(T_cross) = 0` (`K_eq = 1`), sorted in ascending order.
 *
 * When `deltaCp != 0` (e.g., hydrophobic solvation or protein unfolding), up to two
 * positive roots (cold and thermal crossover temperatures) can exist because
 * `d(deltaG°/T)/dT = -deltaH°(T)/T^2` changes sign at `T* = T_ref - deltaH°(T_ref)/deltaCp`.
 */
export function findAllCrossoverTemperatures(
  thermo: ThermodynamicParameters,
  searchBoundsK: readonly [number, number] = [1, 20000],
): number[] {
  const tRef = thermo.referenceTemperatureK ?? STANDARD_REFERENCE_TEMPERATURE_K;
  assertPositiveTemperature(tRef, 'referenceTemperatureK');
  const deltaH0J = thermo.deltaH0KJPerMol * 1000;
  const deltaS0 = thermo.deltaS0JPerMolK;
  const deltaCp = thermo.deltaCpJPerMolK ?? 0;

  if (Math.abs(deltaCp) <= 1e-12) {
    if (Math.abs(deltaH0J) <= 1e-12 || Math.abs(deltaS0) <= 1e-12) {
      return [];
    }
    const tCross = deltaH0J / deltaS0;
    return tCross > 0 && Number.isFinite(tCross) ? [tCross] : [];
  }

  const [tMin, tMax] = searchBoundsK;
  if (!(tMin > 0 && tMax > tMin && Number.isFinite(tMin) && Number.isFinite(tMax))) {
    throw new Error('searchBoundsK must specify valid positive temperatures [tMin, tMax] with tMax > tMin.');
  }

  const gOfT = (T: number): number =>
    (deltaH0J - deltaCp * tRef) / T - deltaS0 + deltaCp * (1 - Math.log(T / tRef));

  const solveBracket = (loIn: number, hiIn: number): number | null => {
    let a = loIn;
    let b = hiIn;
    let fa = gOfT(a);
    const fb = gOfT(b);
    if (Math.abs(fa) <= 1e-13) return a;
    if (Math.abs(fb) <= 1e-13) return b;
    if ((fa > 0 && fb > 0) || (fa < 0 && fb < 0)) return null;

    let x = 0.5 * (a + b);
    for (let iter = 0; iter < 100; iter++) {
      const fx = gOfT(x);
      if (Math.abs(fx) <= 1e-14 || Math.abs(b - a) <= 1e-13 * Math.max(1, x)) {
        return x;
      }
      if ((fa < 0 && fx < 0) || (fa > 0 && fx > 0)) {
        a = x;
        fa = fx;
      } else {
        b = x;
      }
      const deltaHT = deltaH0J + deltaCp * (x - tRef);
      const dfx = -deltaHT / (x * x);
      const newton = dfx !== 0 ? x - fx / dfx : 0.5 * (a + b);
      x = newton > a && newton < b ? newton : 0.5 * (a + b);
    }
    return 0.5 * (a + b);
  };

  const tStar = tRef - deltaH0J / deltaCp;
  if (tStar > tMin && tStar < tMax) {
    const roots: number[] = [];
    const r1 = solveBracket(tMin, tStar);
    const r2 = solveBracket(tStar, tMax);
    if (r1 !== null) roots.push(r1);
    if (r2 !== null && (r1 === null || Math.abs(r2 - r1) > 1e-9 * Math.max(1, r1))) {
      roots.push(r2);
    }
    return roots;
  }

  const single = solveBracket(tMin, tMax);
  return single !== null ? [single] : [];
}

/**
 * Solves for the primary crossover / inversion temperature `T_cross > 0` (closest to `T_ref`)
 * where `deltaG°(T_cross) = 0` (`K_eq = 1`), returning `null` if no positive root exists.
 */
export function findCrossoverTemperature(
  thermo: ThermodynamicParameters,
  searchBoundsK: readonly [number, number] = [1, 20000],
): number | null {
  const tRef = thermo.referenceTemperatureK ?? STANDARD_REFERENCE_TEMPERATURE_K;
  const roots = findAllCrossoverTemperatures(thermo, searchBoundsK);
  if (roots.length === 0) return null;
  if (roots.length === 1) return roots[0];
  return Math.abs(roots[0] - tRef) <= Math.abs(roots[1] - tRef) ? roots[0] : roots[1];
}

/**
 * Evaluates temperature-extrapolated standard enthalpy `deltaH°(T)`, entropy `deltaS°(T)`,
 * Gibbs free energy `deltaG°(T)`, equilibrium constant `K_eq(T)`, and covariance-propagated
 * standard errors at absolute temperature `temperatureK`.
 */
export function evaluateThermodynamicsAtTemperature(
  thermo: ThermodynamicParameters,
  temperatureK: number,
): TemperatureExtrapolationResult {
  assertPositiveTemperature(temperatureK, 'temperatureK');
  const tRef = thermo.referenceTemperatureK ?? STANDARD_REFERENCE_TEMPERATURE_K;
  assertPositiveTemperature(tRef, 'referenceTemperatureK');

  const deltaH0J = thermo.deltaH0KJPerMol * 1000;
  const deltaS0 = thermo.deltaS0JPerMolK;
  const deltaCp = thermo.deltaCpJPerMolK ?? 0;

  const deltaHJ = deltaH0J + deltaCp * (temperatureK - tRef);
  const deltaS = deltaS0 + (deltaCp === 0 ? 0 : deltaCp * Math.log(temperatureK / tRef));

  // Use phi(T; T_ref) directly in lnKeq & deltaG0 to avoid cancellation near T = T_ref
  const phi = deltaCp === 0 ? 0 : kirchhoffCurvatureTerm(temperatureK, tRef);
  const lnKeq =
    -deltaH0J / (GAS_CONSTANT_J_PER_MOL_K * temperatureK) +
    deltaS0 / GAS_CONSTANT_J_PER_MOL_K +
    (deltaCp / GAS_CONSTANT_J_PER_MOL_K) * phi;
  const deltaG0J = -GAS_CONSTANT_J_PER_MOL_K * temperatureK * lnKeq;

  let deltaG0StdErrJ = 0;
  let lnKeqStdErr = 0;
  if (thermo.covarianceMatrix !== undefined) {
    // deltaG0(T) = 1 * deltaH0 - T * deltaS0 - T * phi(T; T_ref) * deltaCp
    const g0 = 1;
    const g1 = -temperatureK;
    const g2 = -temperatureK * phi;
    const g = [g0, g1, g2];
    const cov = thermo.covarianceMatrix;
    let varDeltaG = 0;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        varDeltaG += g[i] * cov[i][j] * g[j];
      }
    }
    deltaG0StdErrJ = Math.sqrt(Math.max(0, varDeltaG));
    lnKeqStdErr = deltaG0StdErrJ / (GAS_CONSTANT_J_PER_MOL_K * temperatureK);
  }

  return {
    temperatureK,
    invTemperatureK: 1 / temperatureK,
    deltaHKJPerMol: deltaHJ / 1000,
    deltaSJPerMolK: deltaS,
    deltaG0KJPerMol: deltaG0J / 1000,
    deltaG0JPerMol: deltaG0J,
    lnKeq,
    keq: safeExp(lnKeq),
    deltaG0StdErrKJPerMol: deltaG0StdErrJ / 1000,
    lnKeqStdErr,
  };
}

/**
 * Convenience calculator returning standard Gibbs free energy `deltaG°(T)` in kJ/mol.
 */
export function computeDeltaG0KJPerMol(
  thermo: ThermodynamicParameters,
  temperatureK: number,
): number {
  return evaluateThermodynamicsAtTemperature(thermo, temperatureK).deltaG0KJPerMol;
}

/**
 * Evaluates thermodynamic state across an array of temperatures in Kelvin.
 */
export function extrapolateTemperatureProfile(
  thermo: ThermodynamicParameters,
  temperaturesK: readonly number[],
): TemperatureExtrapolationResult[] {
  return temperaturesK.map((t) => evaluateThermodynamicsAtTemperature(thermo, t));
}

/**
 * Performs weighted Van 't Hoff regression of `ln K_eq` vs `1 / T` with optional
 * fixed or simultaneously fitted Kirchhoff heat-capacity curvature `deltaCp`.
 */
export function fitVanTHoff(
  points: readonly VanTHoffDataPoint[],
  options: VanTHoffFitOptions = {},
): VanTHoffFitResult {
  const tRef = options.referenceTemperatureK ?? STANDARD_REFERENCE_TEMPERATURE_K;
  assertPositiveTemperature(tRef, 'referenceTemperatureK');

  const obs = normalizeDataPoints(points);
  const n = obs.length;
  const distinctT = countDistinctTemperatures(obs);

  const fitDeltaCp = options.fitDeltaCp === true;
  if (fitDeltaCp && options.fixedDeltaCpJPerMolK !== undefined) {
    throw new Error('Cannot specify both fitDeltaCp: true and fixedDeltaCpJPerMolK.');
  }

  const kirchhoffMode: KirchhoffMode = fitDeltaCp
    ? 'fitted'
    : options.fixedDeltaCpJPerMolK !== undefined
      ? 'fixed'
      : 'none';

  const nParams = fitDeltaCp ? 3 : 2;
  if (n < nParams || distinctT < nParams) {
    throw new Error(
      `Van 't Hoff (${kirchhoffMode}) regression requires at least ${nParams} data points at ${nParams} distinct temperatures (got ${n} points, ${distinctT} distinct temperatures).`,
    );
  }

  let sumW = 0;
  let sumWInvT = 0;
  let sumWY = 0;
  for (const o of obs) {
    sumW += o.weight;
    sumWInvT += o.weight * o.invT;
    sumWY += o.weight * o.lnKeq;
  }
  const meanInvT = sumWInvT / sumW;
  const meanY = sumWY / sumW;
  const tPivot = 1 / meanInvT;

  let deltaH0JPerMol = 0;
  let deltaS0JPerMolK = 0;
  let deltaCpJPerMolK = 0;
  let unscaledCovJ: Matrix3x3 = ZERO_COV_3X3;

  // Transformation matrix M from centered parameters beta = [lnK(T0), -deltaH(T0)/R, deltaCp/R]
  // to reference parameters theta_ref = [deltaH0(T_ref) (J/mol), deltaS0(T_ref) (J/mol/K), deltaCp (J/mol/K)]
  const R = GAS_CONSTANT_J_PER_MOL_K;
  const M: number[][] = [
    [0, -R, R * (tRef - tPivot)],
    [R, -R / tPivot, R * Math.log(tRef / tPivot)],
    [0, 0, R],
  ];

  if (fitDeltaCp) {
    const uArr = obs.map((o) => o.invT - meanInvT);
    const psiArr = obs.map((o) => kirchhoffCurvatureTerm(o.temperatureK, tPivot));
    const s1 = Math.max(...uArr.map(Math.abs));
    const s2 = Math.max(...psiArr.map(Math.abs));
    if (s1 === 0 || s2 === 0) {
      throw new Error('Insufficient temperature spread to fit Kirchhoff deltaCp curvature.');
    }

    const design: [number, number, number][] = new Array(n);
    const rhs: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const sw = Math.sqrt(obs[i].weight);
      design[i] = [sw, sw * (uArr[i] / s1), sw * (psiArr[i] / s2)];
      rhs[i] = sw * obs[i].lnKeq;
    }

    const { x: betaScaled, invAtA: invScaled } = solveHouseholderQr3(design, rhs);
    const scales = [1, s1, s2];
    const beta = [betaScaled[0], betaScaled[1] / s1, betaScaled[2] / s2];

    const invUnscaled: number[][] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        invUnscaled[i][j] = invScaled[i][j] / (scales[i] * scales[j]);
      }
    }

    deltaH0JPerMol = M[0][0] * beta[0] + M[0][1] * beta[1] + M[0][2] * beta[2];
    deltaS0JPerMolK = M[1][0] * beta[0] + M[1][1] * beta[1] + M[1][2] * beta[2];
    deltaCpJPerMolK = M[2][2] * beta[2];
    unscaledCovJ = multiplyMat3Cov(M, invUnscaled, 1);
  } else {
    const fixedCp = options.fixedDeltaCpJPerMolK ?? 0;
    if (!Number.isFinite(fixedCp)) {
      throw new Error('fixedDeltaCpJPerMolK must be a finite number.');
    }
    deltaCpJPerMolK = fixedCp;

    // Subtract known Kirchhoff contribution relative to tPivot so 2-parameter WLS is orthogonal at tPivot
    let sumWYStar = 0;
    let sumWU2 = 0;
    let sumWUYStar = 0;
    for (const o of obs) {
      const u = o.invT - meanInvT;
      const cpShift =
        fixedCp === 0 ? 0 : (fixedCp / R) * kirchhoffCurvatureTerm(o.temperatureK, tPivot);
      const yStar = o.lnKeq - cpShift;
      sumWYStar += o.weight * yStar;
      sumWU2 += o.weight * u * u;
      sumWUYStar += o.weight * u * yStar;
    }
    if (sumWU2 === 0) {
      throw new Error('Insufficient temperature spread to fit Van \'t Hoff enthalpy slope.');
    }

    const beta0 = sumWYStar / sumW;
    const beta1 = sumWUYStar / sumWU2;
    const beta2 = fixedCp / R;

    deltaH0JPerMol = M[0][1] * beta1 + M[0][2] * beta2;
    deltaS0JPerMolK = M[1][0] * beta0 + M[1][1] * beta1 + M[1][2] * beta2;

    const invBeta2x2: number[][] = [
      [1 / sumW, 0, 0],
      [0, 1 / sumWU2, 0],
      [0, 0, 0],
    ];
    unscaledCovJ = multiplyMat3Cov(M, invBeta2x2, 1);
  }

  const dof = n - nParams;
  const prelimParams: ThermodynamicParameters = {
    deltaH0KJPerMol: deltaH0JPerMol / 1000,
    deltaS0JPerMolK,
    deltaCpJPerMolK,
    referenceTemperatureK: tRef,
  };

  let weightedRss = 0;
  let unweightedSse = 0;
  let weightedTss = 0;
  const fittedPoints: VanTHoffFittedPoint[] = obs.map((o) => {
    const evalPt = evaluateThermodynamicsAtTemperature(prelimParams, o.temperatureK);
    const residual = o.lnKeq - evalPt.lnKeq;
    weightedRss += o.weight * residual * residual;
    unweightedSse += residual * residual;
    const dy = o.lnKeq - meanY;
    weightedTss += o.weight * dy * dy;
    return {
      temperatureK: o.temperatureK,
      invTemperatureK: o.invT,
      observedLnKeq: o.lnKeq,
      predictedLnKeq: evalPt.lnKeq,
      residualLnKeq: residual,
      weight: o.weight,
      predictedKeq: evalPt.keq,
      deltaHKJPerMol: evalPt.deltaHKJPerMol,
      deltaSJPerMolK: evalPt.deltaSJPerMolK,
      deltaG0KJPerMol: evalPt.deltaG0KJPerMol,
    };
  });

  const reducedChiSquared = dof > 0 ? weightedRss / dof : 0;
  const sigmaScale = options.useAbsoluteSigma ? 1 : reducedChiSquared;
  const covarianceMatrix: Matrix3x3 = [
    [
      unscaledCovJ[0][0] * sigmaScale,
      unscaledCovJ[0][1] * sigmaScale,
      unscaledCovJ[0][2] * sigmaScale,
    ],
    [
      unscaledCovJ[1][0] * sigmaScale,
      unscaledCovJ[1][1] * sigmaScale,
      unscaledCovJ[1][2] * sigmaScale,
    ],
    [
      unscaledCovJ[2][0] * sigmaScale,
      unscaledCovJ[2][1] * sigmaScale,
      unscaledCovJ[2][2] * sigmaScale,
    ],
  ];

  const deltaH0StdErrKJPerMol = Math.sqrt(Math.max(0, covarianceMatrix[0][0])) / 1000;
  const deltaS0StdErrJPerMolK = Math.sqrt(Math.max(0, covarianceMatrix[1][1]));
  const deltaCpStdErrJPerMolK = fitDeltaCp ? Math.sqrt(Math.max(0, covarianceMatrix[2][2])) : 0;

  const rSquared =
    weightedTss > 0 ? 1 - weightedRss / weightedTss : weightedRss <= 1e-24 ? 1 : 0;
  const adjustedRSquared = dof > 0 && n > 1 ? 1 - ((1 - rSquared) * (n - 1)) / dof : rSquared;
  const rmseLnK = Math.sqrt(unweightedSse / n);

  const mseFloor = Math.max(weightedRss / n, 1e-300);
  const aic = n * Math.log(mseFloor) + 2 * nParams;
  const bic = n * Math.log(mseFloor) + nParams * Math.log(n);

  const deltaH0KJPerMol = deltaH0JPerMol / 1000;
  const deltaG0AtRefKJPerMol = (deltaH0JPerMol - tRef * deltaS0JPerMolK) / 1000;
  const finalParams: ThermodynamicParameters = {
    deltaH0KJPerMol,
    deltaS0JPerMolK,
    deltaCpJPerMolK,
    referenceTemperatureK: tRef,
    covarianceMatrix,
  };

  return {
    deltaH0KJPerMol,
    deltaH0JPerMol,
    deltaS0JPerMolK,
    deltaG0AtRefKJPerMol,
    deltaCpJPerMolK,
    kirchhoffMode,
    referenceTemperatureK: tRef,
    slopeLnKVsInvTK: -deltaH0JPerMol / R,
    interceptLnK: deltaS0JPerMolK / R,
    deltaH0StdErrKJPerMol,
    deltaS0StdErrJPerMolK,
    deltaCpStdErrJPerMolK,
    covarianceMatrix,
    rSquared,
    adjustedRSquared,
    weightedRss,
    reducedChiSquared,
    rmseLnK,
    aic,
    bic,
    degreesOfFreedom: dof,
    thermodynamicRegime: classifyThermodynamicRegime(deltaH0JPerMol, deltaS0JPerMolK),
    crossoverTemperatureK: findCrossoverTemperature(finalParams),
    fittedPoints,
  };
}

const DEFAULT_ISOMERIZATION_SPECIES: readonly ReactionSpeciesSpec[] = [
  { symbol: 'A', nu: -1, initialMoles: 1, phase: 'gas' },
  { symbol: 'B', nu: 1, initialMoles: 0, phase: 'gas' },
];

/**
 * Solves for the exact chemical equilibrium conversion `X_eq(T, P)` of a reference
 * reactant given thermodynamic parameters (or direct `K_eq`), operating temperature
 * and pressure, reaction stoichiometry, feed composition, and inert dilution.
 */
export function computeEquilibriumConversion(
  input: EquilibriumConversionInput,
): EquilibriumConversionResult {
  assertPositiveTemperature(input.temperatureK, 'temperatureK');

  const pressureBar = input.pressureBar ?? STANDARD_PRESSURE_BAR;
  const standardPressureBar = input.standardPressureBar ?? STANDARD_PRESSURE_BAR;
  if (!Number.isFinite(pressureBar) || pressureBar <= 0) {
    throw new Error(`pressureBar must be finite and > 0 (got ${pressureBar}).`);
  }
  if (!Number.isFinite(standardPressureBar) || standardPressureBar <= 0) {
    throw new Error(`standardPressureBar must be finite and > 0 (got ${standardPressureBar}).`);
  }

  const phaseMode = input.phaseMode ?? 'gas';
  const volumeL = input.volumeL ?? 1.0;
  if (phaseMode === 'liquid' && (!Number.isFinite(volumeL) || volumeL <= 0)) {
    throw new Error(`volumeL must be finite and > 0 in liquid phaseMode (got ${volumeL}).`);
  }

  const inertGasMoles = input.inertGasMoles ?? 0;
  if (!Number.isFinite(inertGasMoles) || inertGasMoles < 0) {
    throw new Error(`inertGasMoles must be finite and >= 0 (got ${inertGasMoles}).`);
  }

  // Resolve thermodynamic state at T
  let lnKeqBase: number;
  let deltaHKJPerMol = Number.NaN;
  let deltaSJPerMolK = Number.NaN;
  let deltaG0KJPerMol: number;

  if (input.thermo !== undefined) {
    const extrap = evaluateThermodynamicsAtTemperature(input.thermo, input.temperatureK);
    lnKeqBase = extrap.lnKeq;
    deltaHKJPerMol = extrap.deltaHKJPerMol;
    deltaSJPerMolK = extrap.deltaSJPerMolK;
    deltaG0KJPerMol = extrap.deltaG0KJPerMol;
  } else if (input.lnKeq !== undefined) {
    if (!Number.isFinite(input.lnKeq)) {
      throw new Error('lnKeq must be a finite number.');
    }
    lnKeqBase = input.lnKeq;
    deltaG0KJPerMol = (-GAS_CONSTANT_J_PER_MOL_K * input.temperatureK * lnKeqBase) / 1000;
  } else if (input.keq !== undefined) {
    if (!Number.isFinite(input.keq) || input.keq <= 0) {
      throw new Error(`keq must be finite and > 0 (got ${input.keq}).`);
    }
    lnKeqBase = Math.log(input.keq);
    deltaG0KJPerMol = (-GAS_CONSTANT_J_PER_MOL_K * input.temperatureK * lnKeqBase) / 1000;
  } else {
    throw new Error('computeEquilibriumConversion requires `thermo`, `keq`, or `lnKeq`.');
  }

  // Optional liquid-phase Poynting pressure correction: d(ln K)/dP = -deltaV° / (R T)
  // 1 cm^3 · bar = 0.1 J
  let poyntingShiftLnK = 0;
  if (phaseMode === 'liquid' && input.deltaVmCm3PerMol !== undefined) {
    if (!Number.isFinite(input.deltaVmCm3PerMol)) {
      throw new Error('deltaVmCm3PerMol must be finite.');
    }
    poyntingShiftLnK =
      (-0.1 * input.deltaVmCm3PerMol * (pressureBar - standardPressureBar)) /
      (GAS_CONSTANT_J_PER_MOL_K * input.temperatureK);
  }
  const lnKeqTarget = lnKeqBase + poyntingShiftLnK;
  const keqTarget = safeExp(lnKeqTarget);

  const rawSpecies = input.species ?? DEFAULT_ISOMERIZATION_SPECIES;
  if (rawSpecies.length < 1) {
    throw new Error('species list cannot be empty.');
  }

  const defaultPhase: SpeciesPhase = phaseMode === 'liquid' ? 'liquid' : 'gas';
  const normalizedSpecies = rawSpecies.map((sp, idx) => {
    if (!Number.isFinite(sp.nu) || sp.nu === 0) {
      throw new Error(`species[${idx}].nu must be finite and non-zero (use inertGasMoles for inerts).`);
    }
    if (!Number.isFinite(sp.initialMoles) || sp.initialMoles < 0) {
      throw new Error(`species[${idx}].initialMoles must be finite and >= 0.`);
    }
    const activityCoeff = sp.activityCoeff ?? 1.0;
    if (!Number.isFinite(activityCoeff) || activityCoeff <= 0) {
      throw new Error(`species[${idx}].activityCoeff must be finite and > 0.`);
    }
    return {
      symbol: sp.symbol ?? `S${idx + 1}`,
      nu: sp.nu,
      initialMoles: sp.initialMoles,
      phase: sp.phase ?? defaultPhase,
      activityCoeff,
    };
  });

  const hasReactant = normalizedSpecies.some((s) => s.nu < 0);
  const hasProduct = normalizedSpecies.some((s) => s.nu > 0);
  if (!hasReactant || !hasProduct) {
    throw new Error('Reaction stoichiometry must include at least one reactant (nu < 0) and one product (nu > 0).');
  }

  const refIdx =
    input.referenceReactantIndex ?? normalizedSpecies.findIndex((s) => s.nu < 0);
  if (refIdx < 0 || refIdx >= normalizedSpecies.length || normalizedSpecies[refIdx].nu >= 0) {
    throw new Error('referenceReactantIndex must point to a reactant species with nu < 0.');
  }
  const refSpecies = normalizedSpecies[refIdx];
  const nA0 = refSpecies.initialMoles;
  const absNuA = Math.abs(refSpecies.nu);
  if (nA0 <= 0) {
    throw new Error(`Reference reactant (${refSpecies.symbol}) must have initialMoles > 0.`);
  }

  const extentFactor = nA0 / absNuA;
  const activeIndices: number[] = [];
  let deltaNuGas = 0;
  let initialGasMoles = inertGasMoles;

  for (let i = 0; i < normalizedSpecies.length; i++) {
    const sp = normalizedSpecies[i];
    if (phaseMode === 'gas' && sp.phase === 'gas') {
      activeIndices.push(i);
      deltaNuGas += sp.nu;
      initialGasMoles += sp.initialMoles;
    } else if (phaseMode === 'liquid' && sp.phase === 'liquid') {
      activeIndices.push(i);
    }
  }

  if (activeIndices.length === 0) {
    throw new Error(`No active ${phaseMode}-phase species present in reaction stoichiometry.`);
  }

  // Stoichiometric feasibility interval [xMin, xMax]
  let xMax = 1.0;
  let xMin = Number.NEGATIVE_INFINITY;
  for (const sp of normalizedSpecies) {
    if (sp.nu < 0) {
      const limit = (sp.initialMoles * absNuA) / (nA0 * Math.abs(sp.nu));
      if (limit < xMax) xMax = limit;
    } else if (sp.nu > 0) {
      const revLimit = -(sp.initialMoles * absNuA) / (nA0 * sp.nu);
      if (revLimit > xMin) xMin = revLimit;
    }
  }
  if (input.allowReverseConversion === false && xMin < 0) {
    xMin = 0;
  }

  // Determine whether active species touch 0 at xMin / xMax (sending lnQ -> -inf / +inf)
  let activeVanishesAtMin = false;
  let activeVanishesAtMax = false;
  for (const idx of activeIndices) {
    const sp = normalizedSpecies[idx];
    const nAtMin = sp.initialMoles + sp.nu * extentFactor * xMin;
    const nAtMax = sp.initialMoles + sp.nu * extentFactor * xMax;
    if (sp.nu > 0 && nAtMin <= 1e-15 * Math.max(1, nA0)) activeVanishesAtMin = true;
    if (sp.nu < 0 && nAtMax <= 1e-15 * Math.max(1, nA0)) activeVanishesAtMax = true;
  }

  const lnActivityConst =
    (phaseMode === 'gas'
      ? deltaNuGas * Math.log(pressureBar / standardPressureBar)
      : -activeIndices.reduce((acc, idx) => acc + normalizedSpecies[idx].nu, 0) * Math.log(volumeL)) +
    activeIndices.reduce(
      (acc, idx) => acc + normalizedSpecies[idx].nu * Math.log(normalizedSpecies[idx].activityCoeff),
      0,
    );

  const evalLnQAndDeriv = (x: number): { lnQ: number; dLnQdX: number } => {
    let lnQ = lnActivityConst;
    let sumNuSqOverN = 0;

    if (phaseMode === 'gas') {
      const nGas = Math.max(Number.MIN_VALUE, initialGasMoles + deltaNuGas * extentFactor * x);
      for (const idx of activeIndices) {
        const sp = normalizedSpecies[idx];
        const nk = Math.max(Number.MIN_VALUE, sp.initialMoles + sp.nu * extentFactor * x);
        lnQ += sp.nu * Math.log(nk / nGas);
        sumNuSqOverN += (sp.nu * sp.nu) / nk;
      }
      const dLnQdX = extentFactor * (sumNuSqOverN - (deltaNuGas * deltaNuGas) / nGas);
      return { lnQ, dLnQdX };
    }

    for (const idx of activeIndices) {
      const sp = normalizedSpecies[idx];
      const nk = Math.max(Number.MIN_VALUE, sp.initialMoles + sp.nu * extentFactor * x);
      lnQ += sp.nu * Math.log(nk);
      sumNuSqOverN += (sp.nu * sp.nu) / nk;
    }
    return { lnQ, dLnQdX: extentFactor * sumNuSqOverN };
  };

  let xEq = xMin;
  let converged = true;
  let iterations = 0;
  const span = xMax - xMin;

  if (span <= 0) {
    xEq = xMax;
  } else {
    // Check finite boundaries first (e.g. pure solid reactant exhaustion or reverse clamp)
    let resolvedAtBoundary = false;
    if (!activeVanishesAtMin) {
      const { lnQ } = evalLnQAndDeriv(xMin);
      if (lnQ >= lnKeqTarget) {
        xEq = xMin;
        resolvedAtBoundary = true;
      }
    }
    if (!resolvedAtBoundary && !activeVanishesAtMax) {
      const { lnQ } = evalLnQAndDeriv(xMax);
      if (lnQ <= lnKeqTarget) {
        xEq = xMax;
        resolvedAtBoundary = true;
      }
    }

    if (!resolvedAtBoundary) {
      const xMid = 0.5 * (xMin + xMax);
      const midEval = evalLnQAndDeriv(xMid);

      // Heterogeneous pure-gas-phase decomposition without inert carrier (d(lnQ)/dX === 0)
      if (Math.abs(midEval.dLnQdX) <= 1e-15) {
        if (Math.abs(midEval.lnQ - lnKeqTarget) <= 1e-12) {
          xEq = xMid;
        } else {
          xEq = midEval.lnQ < lnKeqTarget ? xMax : xMin;
        }
      } else {
        const epsLo = activeVanishesAtMin
          ? Math.min(0.25 * span, Math.max(8 * Number.EPSILON * Math.abs(xMin), 1e-15 * span))
          : 0;
        const epsHi = activeVanishesAtMax
          ? Math.min(0.25 * span, Math.max(8 * Number.EPSILON * Math.abs(xMax), 1e-15 * span))
          : 0;

        let a = xMin + epsLo;
        let b = xMax - epsHi;
        const fa0 = evalLnQAndDeriv(a).lnQ - lnKeqTarget;
        const fb0 = evalLnQAndDeriv(b).lnQ - lnKeqTarget;

        if (fa0 >= 0) {
          xEq = Math.abs(fa0) <= 1e-12 ? a : xMin;
        } else if (fb0 <= 0) {
          xEq = Math.abs(fb0) <= 1e-12 ? b : xMax;
        } else {
          // Safeguarded Newton-Raphson (RTSAFE) on strictly increasing f(X) = lnQ(X) - lnKeq
          let x = 0.5 * (a + b);
          let prevStep = b - a;
          let step = prevStep;
          converged = false;

          for (let iter = 1; iter <= 100; iter++) {
            iterations = iter;
            const { lnQ, dLnQdX } = evalLnQAndDeriv(x);
            const fx = lnQ - lnKeqTarget;

            if (Math.abs(fx) <= 1e-13 || Math.abs(b - a) <= 1e-14 * Math.max(1, Math.abs(x))) {
              xEq = x;
              converged = true;
              break;
            }

            if (fx < 0) {
              a = x;
            } else {
              b = x;
            }

            const cand = dLnQdX > 0 ? x - fx / dLnQdX : Number.NaN;
            const margin = 0.005 * (b - a);
            if (
              Number.isFinite(cand) &&
              cand > a + margin &&
              cand < b - margin &&
              Math.abs(fx / dLnQdX) < 0.5 * prevStep
            ) {
              prevStep = step;
              step = Math.abs(cand - x);
              x = cand;
            } else {
              prevStep = step;
              step = 0.5 * (b - a);
              x = 0.5 * (a + b);
            }
          }

          if (!converged) {
            xEq = 0.5 * (a + b);
          }
        }
      }
    }
  }

  const equilibriumExtentMol = extentFactor * xEq;
  const totalEquilibriumGasMoles =
    phaseMode === 'gas' ? Math.max(0, initialGasMoles + deltaNuGas * equilibriumExtentMol) : 0;

  let totalLiquidMoles = 0;
  if (phaseMode === 'liquid') {
    for (const sp of normalizedSpecies) {
      if (sp.phase === 'liquid') {
        totalLiquidMoles += Math.max(0, sp.initialMoles + sp.nu * equilibriumExtentMol);
      }
    }
  }

  const speciesEquilibrium: SpeciesEquilibriumState[] = normalizedSpecies.map((sp) => {
    const eqMoles = Math.max(0, sp.initialMoles + sp.nu * equilibriumExtentMol);
    let moleFraction = 0;
    let partialPressureBar = 0;
    let activity = 1;

    if (sp.phase === 'solid') {
      moleFraction = eqMoles > 0 ? 1 : 0;
      partialPressureBar = 0;
      activity = 1;
    } else if (phaseMode === 'gas' && sp.phase === 'gas') {
      moleFraction = totalEquilibriumGasMoles > 0 ? eqMoles / totalEquilibriumGasMoles : 0;
      partialPressureBar = moleFraction * pressureBar;
      activity = (sp.activityCoeff * partialPressureBar) / standardPressureBar;
    } else if (phaseMode === 'liquid' && sp.phase === 'liquid') {
      moleFraction = totalLiquidMoles > 0 ? eqMoles / totalLiquidMoles : 0;
      partialPressureBar = 0;
      activity = (sp.activityCoeff * eqMoles) / volumeL;
    }

    return {
      symbol: sp.symbol,
      nu: sp.nu,
      phase: sp.phase,
      initialMoles: sp.initialMoles,
      equilibriumMoles: eqMoles,
      moleFraction,
      partialPressureBar,
      activity,
    };
  });

  const lnQFinal = activeIndices.reduce((acc, idx) => {
    const act = speciesEquilibrium[idx].activity;
    const nu = normalizedSpecies[idx].nu;
    if (act === 0) {
      return acc + (nu > 0 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY);
    }
    return acc + nu * Math.log(act);
  }, 0);

  return {
    temperatureK: input.temperatureK,
    pressureBar,
    standardPressureBar,
    keq: keqTarget,
    lnKeq: lnKeqTarget,
    deltaG0KJPerMol,
    deltaHKJPerMol,
    deltaSJPerMolK,
    conversion: xEq,
    minStoichiometricConversion: xMin,
    maxStoichiometricConversion: xMax,
    deltaNuGas,
    equilibriumExtentMol,
    totalEquilibriumGasMoles,
    speciesEquilibrium,
    reactionQuotientCheck: safeExp(lnQFinal),
    lnReactionQuotientCheck: lnQFinal,
    converged,
    iterations,
  };
}
