/**
 * Integral/Differential Reaction Order & Multivariate Power-Law Kinetics Engine
 *
 * Self-contained physical-chemistry & reaction-engineering numerical module providing:
 * 1. Exact integrated rate-law evaluation & fractional-life / half-life formulas for
 *    0th, 1st, 2nd, and arbitrary continuous n-th order irreversible decay (-dC/dt = k * C^n),
 *    with singularity-free q-exponential Taylor continuation across n = 1.
 * 2. Integrated rate-law model comparison (0th, 1st, 2nd, custom fixed orders, and profile-initialized
 *    Levenberg-Marquardt continuous n-th order) ranked on untransformed concentration space by
 *    RSS, RMSE, R^2, AIC, AICc, and BIC alongside canonical linearized plot diagnostics.
 * 3. Van 't Hoff differential method ln(-dC/dt) = ln(k) + n * ln(C) using 2nd-order unequal-grid
 *    3-point Lagrange polynomial differentiation and chord-midpoint stencils.
 * 4. Fractional-life / half-life order solver ln(t_f) vs ln(C0) across multiple initial concentrations.
 * 5. Multi-experiment initial-rate power-law r0 = k * prod_i([C_i]^alpha_i) multivariate OLS log-log
 *    partial order solver via Householder QR decomposition, exact Student-t 95% confidence intervals,
 *    spectral design-matrix condition-number diagnostics, and optional joint Arrhenius regression.
 */

const MOLAR_GAS_CONSTANT_J_PER_MOL_K = 8.31446261815324;

export interface ConcentrationTimePoint {
  /** Elapsed reaction time t (>= 0) */
  time: number;
  /** Reactant concentration C(t) (>= 0) */
  concentration: number;
}

export interface LinearizedOrderDiagnostics {
  /** Canonical linear plot description (e.g. "C vs t", "ln(C) vs t", "1/C vs t") */
  transformLabel: string;
  /** Linear regression slope */
  slope: number;
  /** Linear regression y-intercept */
  intercept: number;
  /** Coefficient of determination R^2 in the linearized coordinate system */
  rSquared: number;
  /** Number of valid points usable in the linearized transform (e.g. C > 0 for log/inverse) */
  pointsUsed: number;
}

export interface IntegratedOrderModelFit {
  /** Model identifier: "0th", "1st", "2nd", "general-nth", or "fixed-<n>" */
  modelId: string;
  /** Reaction order n in -dC/dt = k * C^n */
  order: number;
  /** True when reaction order n is held fixed; false when continuously optimized */
  isFixedOrder: boolean;
  /** Apparent decay rate constant k in -dC/dt = k * C^n */
  rateConstant: number;
  /** Intrinsic rate constant k / stoichiometricCoefficient */
  intrinsicRateConstant: number;
  /** Fitted (or fixed) initial concentration C0 at t = 0 */
  initialConcentration: number;
  /** Standard error of k from concentration-space Jacobian covariance */
  rateConstantStandardError: number;
  /** Standard error of C0 (0 when fixedC0 is supplied) */
  initialConcentrationStandardError: number;
  /** Standard error of n (0 when isFixedOrder is true) */
  orderStandardError: number;
  /** First half-life t_1/2 evaluated at fitted (k, C0, n) */
  halfLife: number;
  /** Finite complete-depletion time C0^(1-n)/((1-n)*k) when n < 1, or null when n >= 1 */
  extinctionTime: number | null;
  /** Formatted physical units of apparent rate constant k */
  rateConstantUnits: string;
  /** Canonical linearized regression diagnostics */
  linearized: LinearizedOrderDiagnostics;
  /** Concentration-space coefficient of determination R^2 */
  rSquared: number;
  /** Concentration-space adjusted R^2 */
  adjustedRSquared: number;
  /** Concentration-space residual sum of squares sum((C_i - C_hat_i)^2) */
  rss: number;
  /** Concentration-space root-mean-square error sqrt(RSS / N) */
  rmse: number;
  /** Akaike Information Criterion N * ln(RSS / N) + 2 * p */
  aic: number;
  /** Small-sample corrected Akaike Information Criterion */
  aicc: number;
  /** Bayesian Information Criterion N * ln(RSS / N) + p * ln(N) */
  bic: number;
  /** Number of estimated kinetic parameters p (1, 2, or 3) */
  parameterCount: number;
  /** Predicted concentrations C_hat(t_i) corresponding to sorted points */
  predictedConcentrations: number[];
  /** Concentration residuals C_i - C_hat(t_i) */
  residuals: number[];
}

export interface IntegratedRateLawFitOptions {
  /** Optional known initial concentration C0 at t = 0 (if omitted, C0 is co-fitted) */
  fixedC0?: number;
  /** Reactant stoichiometric coefficient nu_A (> 0, default 1) so k_intrinsic = k_app / nu_A */
  stoichiometricCoefficient?: number;
  /** Optional extra fixed reaction orders to evaluate alongside [0, 1, 2] (e.g. [0.5, 1.5]) */
  additionalFixedOrders?: number[];
  /** Continuous search interval [minOrder, maxOrder] for general n-th order fit (default [-0.5, 4.0]) */
  generalOrderBounds?: [number, number];
  /** Refine linearized parameter estimates in concentration space via Levenberg-Marquardt (default true) */
  refineNonlinear?: boolean;
  /** Concentration unit symbol for unit formatting (default "M") */
  concentrationUnit?: string;
  /** Time unit symbol for unit formatting (default "s") */
  timeUnit?: string;
}

export interface IntegratedRateLawComparisonResult {
  /** Zeroth-order integrated fit: C(t) = max(0, C0 - k*t) */
  zerothOrder: IntegratedOrderModelFit;
  /** First-order integrated fit: C(t) = C0 * exp(-k*t) */
  firstOrder: IntegratedOrderModelFit;
  /** Second-order integrated fit: C(t) = C0 / (1 + C0*k*t) */
  secondOrder: IntegratedOrderModelFit;
  /** Continuous general n-th order integrated fit */
  generalNthOrder: IntegratedOrderModelFit;
  /** Fixed-order candidates sorted best-first by AICc */
  rankedFixedOrderModels: IntegratedOrderModelFit[];
  /** All evaluated models (fixed + general-nth) sorted best-first by AICc */
  rankedAllModels: IntegratedOrderModelFit[];
  /** Best fixed-order model by minimum AICc */
  bestFixedOrderModel: IntegratedOrderModelFit;
  /** Recommended overall kinetic model by minimum AICc */
  recommendedModel: IntegratedOrderModelFit;
  /** Chronologically sorted input data points */
  points: ConcentrationTimePoint[];
  /** Diagnostic warnings generated during fitting */
  warnings: string[];
}

export interface DifferentialRatePoint {
  time: number;
  concentration: number;
  /** Instantaneous decay rate r = -dC/dt (> 0) */
  rate: number;
  lnConcentration: number;
  lnRate: number;
}

export interface DifferentialOrderFitOptions {
  /** Numerical differentiation stencil (default "three-point-lagrange") */
  stencil?: "three-point-lagrange" | "chord-midpoint";
  /** If true with "three-point-lagrange", omit first and last boundary points (default false) */
  interiorOnly?: boolean;
  /** Reactant stoichiometric coefficient nu_A (> 0, default 1) */
  stoichiometricCoefficient?: number;
}

export interface DifferentialOrderFitResult {
  /** Reaction order n from van 't Hoff differential plot ln(-dC/dt) = ln(k) + n * ln(C) */
  order: number;
  orderStandardError: number;
  orderCi95: [number, number];
  /** Apparent rate constant k = exp(intercept) */
  rateConstant: number;
  /** Intrinsic rate constant k / stoichiometricCoefficient */
  intrinsicRateConstant: number;
  lnRateConstant: number;
  lnRateConstantStandardError: number;
  rateConstantCi95: [number, number];
  /** Estimated initial decay rate r0 = -dC/dt at earliest timestamp */
  estimatedInitialRate: number;
  /** Log-log regression R^2 */
  rSquared: number;
  /** Root-mean-square residual in ln(rate) */
  rmseLogRate: number;
  degreesOfFreedom: number;
  evaluatedPoints: DifferentialRatePoint[];
  warnings: string[];
}

export interface FractionalLifeExperiment {
  /** Initial reactant concentration C0 (> 0) */
  initialConcentration: number;
  /** Time t_f (> 0) required to deplete fraction f of C0 (for half-life, f = 0.5) */
  fractionalLifeTime: number;
}

export interface FractionalLifeOrderResult {
  /** Fitted reaction order n = 1 - slope from ln(t_f) vs ln(C0) */
  order: number;
  orderStandardError: number;
  orderCi95: [number, number];
  /** Apparent rate constant k recovered from ln(t_f) intercept */
  rateConstant: number;
  /** Depleted fraction f in (0, 1) (0.5 for half-life) */
  fractionDepleted: number;
  /** Slope (1 - n) of ln(t_f) vs ln(C0) */
  slope: number;
  /** Intercept of ln(t_f) vs ln(C0) */
  intercept: number;
  rSquared: number;
  degreesOfFreedom: number;
}

export interface InitialRateExperiment {
  /** Optional run label (e.g. "Exp-1") */
  experimentId?: string;
  /** Initial species concentrations [C_i] (> 0) keyed by species name */
  concentrations: Record<string, number>;
  /** Measured initial rate r0 (> 0) */
  initialRate: number;
  /** Optional temperature in Kelvin for joint Arrhenius + power-law regression */
  temperatureK?: number;
}

export interface SpeciesPartialOrderEstimate {
  /** Species symbol or identifier */
  species: string;
  /** Partial reaction order alpha_i in r0 = k * prod_i([C_i]^alpha_i) */
  order: number;
  /** OLS standard error of alpha_i */
  standardError: number;
  /** Exact Student-t 95% confidence interval for alpha_i */
  ci95: [number, number];
  /** Two-sided t-statistic alpha_i / SE(alpha_i) */
  tStatistic: number;
  /** Two-sided Student-t p-value testing H0: alpha_i = 0 */
  pValue: number;
  /** Nearest half-integer canonical order (e.g. -1, -0.5, 0, 0.5, 1, 1.5, 2) if within snap tolerance */
  nearestCanonicalOrder: number | null;
}

export interface PowerLawFitOptions {
  /** Explicit ordering of species columns (defaults to species discovery order) */
  speciesOrder?: string[];
  /** Tolerance for snapping suggested canonical half-integer order (default 0.08) */
  canonicalSnapTolerance?: number;
  /** Jointly fit r0 = A * exp(-Ea / (R * T)) * prod_i([C_i]^alpha_i) when varying temperatureK is present */
  includeArrheniusTemperature?: boolean;
  /** Concentration unit symbol for formatted output (default "M") */
  concentrationUnit?: string;
  /** Time unit symbol for formatted output (default "s") */
  timeUnit?: string;
}

export interface PowerLawExperimentPrediction {
  experimentId: string;
  observedRate: number;
  predictedRate: number;
  residualRate: number;
  relativeErrorPercent: number;
  lnObservedRate: number;
  lnPredictedRate: number;
  lnResidual: number;
}

export interface PowerLawInitialRateFitResult {
  /** Apparent rate constant k = exp(beta_0) (or pre-exponential factor A when Arrhenius is included) */
  rateConstant: number;
  lnRateConstant: number;
  lnRateConstantStandardError: number;
  rateConstantCi95: [number, number];
  /** Duan smearing back-transformation bias-corrected rate constant k * mean(exp(e_j)) */
  smearingAdjustedRateConstant: number;
  /** Partial orders alpha_i keyed by active species */
  partialOrders: Record<string, number>;
  /** Detailed statistical estimates per active species */
  speciesEstimates: SpeciesPartialOrderEstimate[];
  /** Species held invariant across all runs (folded into apparent rate constant k) */
  heldConstantSpecies: string[];
  /** Overall reaction order sum_i(alpha_i) across active species */
  overallOrder: number;
  /** Exact standard error of sum_i(alpha_i) including off-diagonal parameter covariances */
  overallOrderStandardError: number;
  overallOrderCi95: [number, number];
  /** Populated when includeArrheniusTemperature=true and multiple temperatures are provided */
  arrhenius?: {
    preExponentialFactor: number;
    activationEnergyJPerMol: number;
    activationEnergyKJPerMol: number;
    activationEnergyStandardErrorJPerMol: number;
    activationEnergyCi95KJPerMol: [number, number];
  };
  /** Coefficient of determination R^2 in log-rate space */
  logSpaceRSquared: number;
  logSpaceAdjustedRSquared: number;
  logSpaceRss: number;
  logSpaceRmse: number;
  /** Coefficient of determination R^2 in untransformed initial-rate space */
  rateSpaceRSquared: number;
  rateSpaceRmse: number;
  /** Mean absolute percentage error across experiments in rate space */
  meanAbsolutePercentageError: number;
  degreesOfFreedom: number;
  /** Spectral 2-norm condition number of column-equilibrated design matrix X */
  designConditionNumber: number;
  /** Formatted empirical power-law equation */
  formattedRateLaw: string;
  /** Formatted units of apparent rate constant k */
  rateConstantUnits: string;
  /** Per-experiment fitted values and residuals */
  predictions: PowerLawExperimentPrediction[];
  warnings: string[];
}

// ============================================================================
// Statistical & Special-Function Primitives (Lanczos Gamma, Incomplete Beta, t)
// ============================================================================

const LANCZOS_COEFFICIENTS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const x = z - 1;
  let sum = LANCZOS_COEFFICIENTS[0];
  for (let i = 1; i < LANCZOS_COEFFICIENTS.length; i++) {
    sum += LANCZOS_COEFFICIENTS[i] / (x + i);
  }
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(sum);
}

function betacf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-15;
  const fpMin = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= eps) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lnBeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lnBeta);
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betacf(a, b, x)) / a;
  }
  return 1 - (front * betacf(b, a, 1 - x)) / b;
}

function twoSidedStudentTPValue(tStat: number, df: number): number {
  if (df <= 0 || !Number.isFinite(tStat)) return Number.NaN;
  if (tStat === 0) return 1;
  const x = df / (df + tStat * tStat);
  return Math.min(1, Math.max(0, regularizedIncompleteBeta(x, 0.5 * df, 0.5)));
}

function studentTCriticalTwoSided(df: number, alpha = 0.05): number {
  if (df <= 0) return Number.NaN;
  let lo = 0;
  let hi = 2;
  while (twoSidedStudentTPValue(hi, df) > alpha && hi < 1e8) {
    lo = hi;
    hi *= 2;
  }
  for (let iter = 0; iter < 64; iter++) {
    const mid = 0.5 * (lo + hi);
    const p = twoSidedStudentTPValue(mid, df);
    if (p > alpha) {
      lo = mid;
    } else {
      hi = mid;
    }
    if (hi - lo <= 1e-13 * (1 + mid)) break;
  }
  return 0.5 * (lo + hi);
}

// ============================================================================
// Linear Algebra Primitives (Householder QR, Small Symmetric Eigen, 3x3 Solve)
// ============================================================================

interface QrLeastSquaresSolution {
  coefficients: number[];
  covarianceUnscaled: number[][];
  rss: number;
  fitted: number[];
  residuals: number[];
}

function solveHouseholderQrLeastSquares(X: number[][], y: number[]): QrLeastSquaresSolution {
  const m = X.length;
  const p = X[0]?.length ?? 0;
  if (m < p || p === 0) {
    throw new Error(`Underdetermined least-squares system: ${m} rows for ${p} parameters.`);
  }

  const A = X.map((row) => row.slice());
  const rhs = y.slice();

  let frobSq = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < p; j++) {
      frobSq += A[i][j] * A[i][j];
    }
  }
  const frobNorm = Math.sqrt(frobSq);
  const rankTol = Math.max(1e-12, 1e-11 * frobNorm);

  for (let k = 0; k < p; k++) {
    let colNormSq = 0;
    for (let i = k; i < m; i++) {
      colNormSq += A[i][k] * A[i][k];
    }
    const colNorm = Math.sqrt(colNormSq);
    if (colNorm <= rankTol) {
      throw new Error(
        `Rank-deficient experimental design matrix at column ${k} (pivot=${colNorm.toExponential(3)}). Ensure species concentrations vary independently.`,
      );
    }

    const alpha = A[k][k] >= 0 ? -colNorm : colNorm;
    const v0 = A[k][k] - alpha;
    const vNormSq = v0 * v0 + (colNormSq - A[k][k] * A[k][k]);
    if (vNormSq <= 1e-300) continue;

    const v = new Array<number>(m - k);
    v[0] = v0;
    for (let i = k + 1; i < m; i++) {
      v[i - k] = A[i][k];
    }

    A[k][k] = alpha;
    for (let i = k + 1; i < m; i++) {
      A[i][k] = 0;
    }

    for (let j = k + 1; j < p; j++) {
      let dot = 0;
      for (let i = k; i < m; i++) {
        dot += v[i - k] * A[i][j];
      }
      const factor = (2 * dot) / vNormSq;
      for (let i = k; i < m; i++) {
        A[i][j] -= factor * v[i - k];
      }
    }

    let rhsDot = 0;
    for (let i = k; i < m; i++) {
      rhsDot += v[i - k] * rhs[i];
    }
    const rhsFactor = (2 * rhsDot) / vNormSq;
    for (let i = k; i < m; i++) {
      rhs[i] -= rhsFactor * v[i - k];
    }
  }

  for (let k = 0; k < p; k++) {
    if (Math.abs(A[k][k]) <= rankTol) {
      throw new Error(
        `Singular or nearly collinear experimental design matrix (|R[${k},${k}]|=${Math.abs(A[k][k]).toExponential(3)}).`,
      );
    }
  }

  const beta = new Array<number>(p).fill(0);
  for (let i = p - 1; i >= 0; i--) {
    let sum = rhs[i];
    for (let j = i + 1; j < p; j++) {
      sum -= A[i][j] * beta[j];
    }
    beta[i] = sum / A[i][i];
  }

  // R^-1 (upper triangular) -> (X^T X)^-1 = R^-1 * (R^-1)^T
  const rInv: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let col = 0; col < p; col++) {
    for (let i = col; i >= 0; i--) {
      let sum = i === col ? 1 : 0;
      for (let j = i + 1; j <= col; j++) {
        sum -= A[i][j] * rInv[j][col];
      }
      rInv[i][col] = sum / A[i][i];
    }
  }

  const covUnscaled: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = 0; i < p; i++) {
    for (let j = i; j < p; j++) {
      let sum = 0;
      const start = Math.max(i, j);
      for (let k = start; k < p; k++) {
        sum += rInv[i][k] * rInv[j][k];
      }
      covUnscaled[i][j] = sum;
      covUnscaled[j][i] = sum;
    }
  }

  const fitted = new Array<number>(m).fill(0);
  const residuals = new Array<number>(m).fill(0);
  let rss = 0;
  for (let i = 0; i < m; i++) {
    let pred = 0;
    for (let j = 0; j < p; j++) {
      pred += X[i][j] * beta[j];
    }
    fitted[i] = pred;
    const res = y[i] - pred;
    residuals[i] = res;
    rss += res * res;
  }

  return {
    coefficients: beta,
    covarianceUnscaled: covUnscaled,
    rss,
    fitted,
    residuals,
  };
}

function jacobiSymmetricEigenvalues(matrix: number[][]): number[] {
  const n = matrix.length;
  if (n === 0) return [];
  if (n === 1) return [matrix[0][0]];

  const a = matrix.map((row) => row.slice());
  const maxSweeps = 60;

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOff = 0;
    let p = 0;
    let q = 1;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(a[i][j]);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff <= 1e-15) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    a[p][p] = app - t * apq;
    a[q][q] = aqq + t * apq;
    a[p][q] = 0;
    a[q][p] = 0;

    for (let r = 0; r < n; r++) {
      if (r === p || r === q) continue;
      const arp = a[r][p];
      const arq = a[r][q];
      a[r][p] = c * arp - s * arq;
      a[p][r] = a[r][p];
      a[r][q] = s * arp + c * arq;
      a[q][r] = a[r][q];
    }
  }

  return a.map((row, idx) => row[idx]);
}

function computeEquilibratedConditionNumber(X: number[][]): number {
  const m = X.length;
  const p = X[0]?.length ?? 0;
  if (p <= 1) return 1;

  const colNorms = new Array<number>(p).fill(0);
  for (let j = 0; j < p; j++) {
    let sq = 0;
    for (let i = 0; i < m; i++) sq += X[i][j] * X[i][j];
    colNorms[j] = Math.sqrt(sq) || 1;
  }

  const gram: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let j1 = 0; j1 < p; j1++) {
    for (let j2 = j1; j2 < p; j2++) {
      let sum = 0;
      for (let i = 0; i < m; i++) {
        sum += (X[i][j1] / colNorms[j1]) * (X[i][j2] / colNorms[j2]);
      }
      gram[j1][j2] = sum;
      gram[j2][j1] = sum;
    }
  }

  const eigs = jacobiSymmetricEigenvalues(gram);
  let minEig = Number.POSITIVE_INFINITY;
  let maxEig = 0;
  for (const ev of eigs) {
    if (ev > maxEig) maxEig = ev;
    if (ev < minEig) minEig = ev;
  }
  if (minEig <= 1e-30) return 1e15;
  return Math.sqrt(maxEig / minEig);
}

function solveSmallLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = A.length;
  const aug = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(aug[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }
    if (maxVal <= 1e-18 || !Number.isFinite(maxVal)) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = aug[row][col] / pivot;
      for (let j = col; j <= n; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = aug[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= aug[i][j] * x[j];
    }
    x[i] = sum / aug[i][i];
    if (!Number.isFinite(x[i])) return null;
  }
  return x;
}

function invertSmallSymmetricMatrix(A: number[][]): number[][] | null {
  const n = A.length;
  const invCols: number[][] = [];
  for (let col = 0; col < n; col++) {
    const e = new Array<number>(n).fill(0);
    e[col] = 1;
    const solved = solveSmallLinearSystem(A, e);
    if (!solved) return null;
    invCols.push(solved);
  }
  const inv: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      inv[i][j] = 0.5 * (invCols[j][i] + invCols[i][j]);
    }
  }
  return inv;
}

// ============================================================================
// Physical-Chemistry Integrated Rate Law Equations & Analytical Derivatives
// ============================================================================

/**
 * Evaluates the exact integrated decay concentration C(t) for -dC/dt = k * C^n
 * with singularity-free q-exponential Taylor continuation across n = 1.
 */
export function evaluateIntegratedConcentration(
  time: number,
  order: number,
  rateConstant: number,
  initialConcentration: number,
): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new Error(`Reaction time must be finite and >= 0 (received ${time}).`);
  }
  if (!Number.isFinite(order)) {
    throw new Error(`Reaction order must be finite (received ${order}).`);
  }
  if (!Number.isFinite(rateConstant) || rateConstant < 0) {
    throw new Error(`Rate constant must be finite and >= 0 (received ${rateConstant}).`);
  }
  if (!Number.isFinite(initialConcentration) || initialConcentration < 0) {
    throw new Error(`Initial concentration must be finite and >= 0 (received ${initialConcentration}).`);
  }

  if (initialConcentration === 0 || time === 0 || rateConstant === 0) {
    return initialConcentration;
  }

  const m = 1 - order;
  const z = Math.pow(initialConcentration, order - 1) * rateConstant * time;
  const w = m * z;

  if (Math.abs(m) < 1e-5 && Math.abs(w) < 1e-3) {
    const lnRatio = -z * (1 + w * (0.5 + w * (1 / 3 + w * (0.25 + w * (0.2 + w / 6)))));
    return initialConcentration * Math.exp(lnRatio);
  }

  const u = 1 - w;
  if (u <= 0) {
    return 0;
  }
  return initialConcentration * Math.exp(Math.log(u) / m);
}

interface ConcentrationWithJacobian {
  c: number;
  dCdn: number;
  dCdk: number;
  dCdC0: number;
}

function evaluateIntegratedWithDerivatives(
  time: number,
  order: number,
  rateConstant: number,
  initialConcentration: number,
): ConcentrationWithJacobian {
  const c = evaluateIntegratedConcentration(time, order, rateConstant, initialConcentration);
  if (initialConcentration <= 0 || c <= 0) {
    return { c: 0, dCdn: 0, dCdk: 0, dCdC0: 0 };
  }
  if (time === 0) {
    return { c: initialConcentration, dCdn: 0, dCdk: 0, dCdC0: 1 };
  }

  const dCdk = -time * Math.pow(c, order);
  const dCdC0 = Math.pow(c / initialConcentration, order);

  const m = 1 - order;
  const z = Math.pow(initialConcentration, order - 1) * rateConstant * time;
  const w = m * z;
  const u = 1 - w;
  if (u <= 0) {
    return { c: 0, dCdn: 0, dCdk: 0, dCdC0: 0 };
  }

  let hSeries: number;
  if (Math.abs(w) < 1e-3) {
    hSeries = 0.5 + w * (2 / 3 + w * (0.75 + w * (0.8 + w * (5 / 6 + (6 / 7) * w))));
  } else {
    hSeries = (w / u + Math.log(u)) / (w * w);
  }
  const dCdn = c * (z * z * hSeries - (z * Math.log(initialConcentration)) / u);

  return { c, dCdn, dCdk, dCdC0 };
}

/**
 * Computes the exact time t_f required for reactant concentration to drop from C0 to (1 - f) * C0
 * under -dC/dt = k * C^n, smoothly continuous across n = 1.
 */
export function computeFractionalLife(
  order: number,
  rateConstant: number,
  initialConcentration: number,
  fractionDepleted = 0.5,
): number {
  if (!Number.isFinite(fractionDepleted) || fractionDepleted <= 0 || fractionDepleted >= 1) {
    throw new Error(`fractionDepleted must lie strictly inside (0, 1) (received ${fractionDepleted}).`);
  }
  if (!Number.isFinite(rateConstant) || rateConstant <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (!Number.isFinite(initialConcentration) || initialConcentration <= 0) {
    throw new Error(`initialConcentration must be > 0 (received ${initialConcentration}).`);
  }

  const d = order - 1;
  const lnInv = -Math.log(1 - fractionDepleted);
  let numOverD: number;
  if (Math.abs(d) < 1e-6) {
    const u = d * lnInv;
    numOverD = lnInv * (1 + u * (0.5 + u * (1 / 6 + u * (1 / 24 + u / 120))));
  } else {
    numOverD = (Math.exp(d * lnInv) - 1) / d;
  }

  return numOverD / (rateConstant * Math.pow(initialConcentration, d));
}

/**
 * Computes the first reaction half-life t_1/2 for -dC/dt = k * C^n.
 */
export function computeHalfLife(
  order: number,
  rateConstant: number,
  initialConcentration: number,
): number {
  return computeFractionalLife(order, rateConstant, initialConcentration, 0.5);
}

function formatExponentNumber(val: number): string {
  const roundedInt = Math.round(val);
  if (Math.abs(val - roundedInt) < 1e-6) return `${roundedInt}`;
  const roundedHalf = Math.round(val * 2) / 2;
  if (Math.abs(val - roundedHalf) < 1e-6) return `${roundedHalf}`;
  return Number(val.toFixed(3)).toString();
}

export function formatRateConstantUnits(
  order: number,
  concentrationUnit = "M",
  timeUnit = "s",
): string {
  const concPower = 1 - order;
  if (Math.abs(concPower) < 1e-6) {
    return `${timeUnit}^-1`;
  }
  if (Math.abs(concPower - 1) < 1e-6) {
    return `${concentrationUnit} ${timeUnit}^-1`;
  }
  return `${concentrationUnit}^${formatExponentNumber(concPower)} ${timeUnit}^-1`;
}

// ============================================================================
// Integrated Rate Law Fitting (Linearized + Concentration-Space LM Refinement)
// ============================================================================

function validateAndSortTimeSeries(
  rawPoints: ConcentrationTimePoint[],
  minPoints: number,
): ConcentrationTimePoint[] {
  if (!Array.isArray(rawPoints) || rawPoints.length < minPoints) {
    throw new Error(`At least ${minPoints} (time, concentration) points are required.`);
  }
  const cleaned = rawPoints.map((pt, idx) => {
    if (!Number.isFinite(pt.time) || pt.time < 0) {
      throw new Error(`Invalid time at index ${idx}: ${pt.time} (must be finite and >= 0).`);
    }
    if (!Number.isFinite(pt.concentration) || pt.concentration < 0) {
      throw new Error(`Invalid concentration at index ${idx}: ${pt.concentration} (must be finite and >= 0).`);
    }
    return { time: pt.time, concentration: pt.concentration };
  });

  cleaned.sort((a, b) => a.time - b.time);

  const distinctTimes = new Set(cleaned.map((p) => p.time));
  if (distinctTimes.size < 2) {
    throw new Error("Time series must contain at least 2 distinct timestamps.");
  }
  if (!cleaned.some((p) => p.concentration > 0)) {
    throw new Error("Time series must contain at least one positive concentration > 0.");
  }
  return cleaned;
}

function simpleLinearRegression(
  xs: number[],
  ys: number[],
  fixedIntercept?: number,
): { slope: number; intercept: number; rSquared: number } {
  const n = xs.length;
  if (n === 0) return { slope: 0, intercept: fixedIntercept ?? 0, rSquared: 0 };
  if (n === 1) {
    const intercept = fixedIntercept ?? ys[0];
    const slope = xs[0] !== 0 ? (ys[0] - intercept) / xs[0] : 0;
    return { slope, intercept, rSquared: 1 };
  }

  let meanY = 0;
  for (let i = 0; i < n; i++) meanY += ys[i];
  meanY /= n;

  let tss = 0;
  for (let i = 0; i < n; i++) {
    const dy = ys[i] - meanY;
    tss += dy * dy;
  }

  let slope: number;
  let intercept: number;
  if (fixedIntercept !== undefined) {
    intercept = fixedIntercept;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += xs[i] * (ys[i] - intercept);
      den += xs[i] * xs[i];
    }
    slope = den > 0 ? num / den : 0;
  } else {
    let meanX = 0;
    for (let i = 0; i < n; i++) meanX += xs[i];
    meanX /= n;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - meanX;
      sxx += dx * dx;
      sxy += dx * (ys[i] - meanY);
    }
    slope = sxx > 0 ? sxy / sxx : 0;
    intercept = meanY - slope * meanX;
  }

  let rss = 0;
  for (let i = 0; i < n; i++) {
    const res = ys[i] - (intercept + slope * xs[i]);
    rss += res * res;
  }
  const rSquared = tss > 1e-30 ? Math.max(0, 1 - rss / tss) : rss <= 1e-24 ? 1 : 0;
  return { slope, intercept, rSquared };
}

function transformCoord(concentration: number, order: number): number {
  if (Math.abs(order) < 1e-9) return concentration;
  if (Math.abs(order - 1) < 1e-6) return Math.log(concentration);
  if (order < 1) {
    const m = 1 - order;
    return Math.pow(concentration, m) / m;
  }
  const d = order - 1;
  return Math.pow(concentration, -d) / d;
}

function transformLabelForOrder(order: number): string {
  if (Math.abs(order) < 1e-9) return "C vs t";
  if (Math.abs(order - 1) < 1e-6) return "ln(C) vs t";
  if (Math.abs(order - 2) < 1e-9) return "1/C vs t";
  if (order < 1) {
    return `C^${formatExponentNumber(1 - order)}/${formatExponentNumber(1 - order)} vs t`;
  }
  return `1/(${formatExponentNumber(order - 1)}*C^${formatExponentNumber(order - 1)}) vs t`;
}

interface LinearizedInitialGuess {
  diagnostics: LinearizedOrderDiagnostics;
  kInit: number;
  c0Init: number;
  excludedZeroCount: number;
}

function computeLinearizedInitialEstimate(
  points: ConcentrationTimePoint[],
  order: number,
  fixedC0?: number,
): LinearizedInitialGuess {
  const isZeroth = Math.abs(order) < 1e-9;
  const xs: number[] = [];
  const ys: number[] = [];
  let excludedZeroCount = 0;

  if (isZeroth) {
    // Include active decay points up to and including the first depleted C === 0 point
    let seenZero = false;
    for (const pt of points) {
      if (pt.concentration === 0) {
        if (!seenZero) {
          xs.push(pt.time);
          ys.push(0);
          seenZero = true;
        } else {
          excludedZeroCount++;
        }
      } else {
        xs.push(pt.time);
        ys.push(pt.concentration);
      }
    }
  } else {
    for (const pt of points) {
      if (pt.concentration > 0) {
        xs.push(pt.time);
        ys.push(transformCoord(pt.concentration, order));
      } else {
        excludedZeroCount++;
      }
    }
  }

  const fixedTransformedIntercept = fixedC0 !== undefined ? transformCoord(fixedC0, order) : undefined;
  const reg = simpleLinearRegression(xs, ys, fixedTransformedIntercept);

  const firstPositiveC = points.find((p) => p.concentration > 0)?.concentration ?? 1;
  const lastPositive = [...points].reverse().find((p) => p.concentration > 0) ?? points[points.length - 1];
  const dtSpan = Math.max(1e-9, points[points.length - 1].time - points[0].time);

  let kInit: number;
  let c0Init: number;

  if (Math.abs(order - 1) < 1e-6) {
    kInit = -reg.slope;
    c0Init = fixedC0 ?? Math.exp(reg.intercept);
  } else if (order < 1) {
    const m = 1 - order;
    kInit = -reg.slope;
    c0Init = fixedC0 ?? (reg.intercept > 0 ? Math.pow(m * reg.intercept, 1 / m) : firstPositiveC);
  } else {
    const d = order - 1;
    kInit = reg.slope;
    c0Init = fixedC0 ?? (reg.intercept > 0 ? Math.pow(d * reg.intercept, -1 / d) : firstPositiveC);
  }

  if (!Number.isFinite(c0Init) || c0Init <= 0) {
    c0Init = fixedC0 ?? firstPositiveC;
  }
  if (!Number.isFinite(kInit) || kInit <= 0) {
    const avgC = Math.max(1e-9, 0.5 * (c0Init + lastPositive.concentration));
    const secantRate = Math.max(1e-12, (c0Init - lastPositive.concentration) / dtSpan);
    kInit = Math.max(1e-12, secantRate / Math.pow(avgC, order));
  }

  return {
    diagnostics: {
      transformLabel: transformLabelForOrder(order),
      slope: reg.slope,
      intercept: reg.intercept,
      rSquared: reg.rSquared,
      pointsUsed: xs.length,
    },
    kInit,
    c0Init,
    excludedZeroCount,
  };
}

function refineFixedOrderLM(
  points: ConcentrationTimePoint[],
  order: number,
  kStart: number,
  c0Start: number,
  fixedC0: number | undefined,
  maxIter = 80,
): { k: number; c0: number; seK: number; seC0: number; rss: number } {
  let k = Math.max(1e-15, kStart);
  let c0 = fixedC0 ?? Math.max(1e-15, c0Start);
  const fitC0 = fixedC0 === undefined;
  const p = fitC0 ? 2 : 1;

  const evalRss = (kTry: number, c0Try: number): number => {
    let sum = 0;
    for (const pt of points) {
      const pred = evaluateIntegratedConcentration(pt.time, order, kTry, c0Try);
      const res = pt.concentration - pred;
      sum += res * res;
    }
    return sum;
  };

  let rss = evalRss(k, c0);
  let lambda = 1e-3;

  for (let iter = 0; iter < maxIter; iter++) {
    if (rss <= 1e-30) break;
    const jtj: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const jtr = new Array<number>(p).fill(0);

    for (const pt of points) {
      const { c, dCdk, dCdC0 } = evaluateIntegratedWithDerivatives(pt.time, order, k, c0);
      const res = pt.concentration - c;
      const jRow = fitC0 ? [dCdk, dCdC0] : [dCdk];
      for (let a = 0; a < p; a++) {
        jtr[a] += jRow[a] * res;
        for (let b = a; b < p; b++) {
          jtj[a][b] += jRow[a] * jRow[b];
        }
      }
    }
    for (let a = 0; a < p; a++) {
      for (let b = 0; b < a; b++) jtj[a][b] = jtj[b][a];
    }

    let accepted = false;
    for (let sub = 0; sub < 10; sub++) {
      const damped = jtj.map((row, idx) => {
        const copy = row.slice();
        copy[idx] += lambda * Math.max(row[idx], 1e-8);
        return copy;
      });
      const step = solveSmallLinearSystem(damped, jtr);
      if (!step) {
        lambda *= 10;
        continue;
      }

      const kNext = Math.max(0, k + step[0]);
      const c0Next = fitC0 ? Math.max(1e-15, c0 + step[1]) : c0;
      const rssNext = evalRss(kNext, c0Next);

      if (rssNext <= rss + 1e-15 * rss) {
        const relRss = Math.abs(rss - rssNext) / (1 + rss);
        const relStep =
          (Math.abs(kNext - k) / (1 + k)) + (fitC0 ? Math.abs(c0Next - c0) / (1 + c0) : 0);
        k = kNext;
        c0 = c0Next;
        rss = rssNext;
        lambda = Math.max(1e-12, lambda / 3);
        accepted = true;
        if (relRss < 1e-14 && relStep < 1e-12) {
          iter = maxIter;
        }
        break;
      }
      lambda *= 5;
    }
    if (!accepted) break;
  }

  // Parameter standard errors from concentration-space Jacobian covariance
  const jtjFinal: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (const pt of points) {
    const { dCdk, dCdC0 } = evaluateIntegratedWithDerivatives(pt.time, order, k, c0);
    const jRow = fitC0 ? [dCdk, dCdC0] : [dCdk];
    for (let a = 0; a < p; a++) {
      for (let b = 0; b < p; b++) {
        jtjFinal[a][b] += jRow[a] * jRow[b];
      }
    }
  }

  const df = points.length - p;
  const s2 = df > 0 ? rss / df : 0;
  const inv = s2 > 0 ? invertSmallSymmetricMatrix(jtjFinal) : null;
  const seK = inv && inv[0][0] > 0 ? Math.sqrt(s2 * inv[0][0]) : 0;
  const seC0 = fitC0 && inv && inv[1][1] > 0 ? Math.sqrt(s2 * inv[1][1]) : 0;

  return { k, c0, seK, seC0, rss };
}

function buildIntegratedModelFit(
  points: ConcentrationTimePoint[],
  modelId: string,
  order: number,
  isFixedOrder: boolean,
  k: number,
  c0: number,
  seK: number,
  seC0: number,
  seOrder: number,
  parameterCount: number,
  linearized: LinearizedOrderDiagnostics,
  options?: IntegratedRateLawFitOptions,
): IntegratedOrderModelFit {
  const stoich = options?.stoichiometricCoefficient ?? 1;
  const concUnit = options?.concentrationUnit ?? "M";
  const timeUnit = options?.timeUnit ?? "s";

  const n = points.length;
  let meanC = 0;
  for (const pt of points) meanC += pt.concentration;
  meanC /= n;

  let tss = 0;
  let rss = 0;
  const predictedConcentrations = new Array<number>(n);
  const residuals = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const pred = evaluateIntegratedConcentration(points[i].time, order, k, c0);
    predictedConcentrations[i] = pred;
    const res = points[i].concentration - pred;
    residuals[i] = res;
    rss += res * res;
    const dc = points[i].concentration - meanC;
    tss += dc * dc;
  }

  const rmse = Math.sqrt(rss / n);
  const rSquared = tss > 1e-30 ? Math.max(0, 1 - rss / tss) : rss <= 1e-24 ? 1 : 0;
  const dfAdj = n - parameterCount;
  const adjustedRSquared =
    dfAdj > 0 && n > 1 ? 1 - ((1 - rSquared) * (n - 1)) / dfAdj : rSquared;

  const sigma2Clamped = Math.max(1e-30, rss / n);
  const aic = n * Math.log(sigma2Clamped) + 2 * parameterCount;
  const aicc =
    n > parameterCount + 1
      ? aic + (2 * parameterCount * (parameterCount + 1)) / (n - parameterCount - 1)
      : aic;
  const bic = n * Math.log(sigma2Clamped) + parameterCount * Math.log(n);

  const halfLife = c0 > 0 && k > 0 ? computeHalfLife(order, k, c0) : Number.POSITIVE_INFINITY;
  const extinctionTime =
    order < 1 - 1e-9 && k > 0 && c0 > 0
      ? Math.pow(c0, 1 - order) / ((1 - order) * k)
      : null;

  return {
    modelId,
    order,
    isFixedOrder,
    rateConstant: k,
    intrinsicRateConstant: k / stoich,
    initialConcentration: c0,
    rateConstantStandardError: seK,
    initialConcentrationStandardError: seC0,
    orderStandardError: seOrder,
    halfLife,
    extinctionTime,
    rateConstantUnits: formatRateConstantUnits(order, concUnit, timeUnit),
    linearized,
    rSquared,
    adjustedRSquared,
    rss,
    rmse,
    aic,
    aicc,
    bic,
    parameterCount,
    predictedConcentrations,
    residuals,
  };
}

function modelIdForFixedOrder(order: number): string {
  if (Math.abs(order) < 1e-9) return "0th";
  if (Math.abs(order - 1) < 1e-9) return "1st";
  if (Math.abs(order - 2) < 1e-9) return "2nd";
  return `fixed-${formatExponentNumber(order)}`;
}

/**
 * Fits a single fixed reaction order n to a concentration-time decay curve (t, C).
 */
export function fitSingleIntegratedOrder(
  rawPoints: ConcentrationTimePoint[],
  order: number,
  options?: IntegratedRateLawFitOptions,
): IntegratedOrderModelFit {
  const stoich = options?.stoichiometricCoefficient ?? 1;
  if (!Number.isFinite(stoich) || stoich <= 0) {
    throw new Error(`stoichiometricCoefficient must be > 0 (received ${stoich}).`);
  }
  if (options?.fixedC0 !== undefined && (!Number.isFinite(options.fixedC0) || options.fixedC0 <= 0)) {
    throw new Error(`fixedC0 must be finite and > 0 (received ${options.fixedC0}).`);
  }

  const points = validateAndSortTimeSeries(rawPoints, 2);
  const init = computeLinearizedInitialEstimate(points, order, options?.fixedC0);
  const refineNonlinear = options?.refineNonlinear ?? true;
  const fitC0 = options?.fixedC0 === undefined;
  const paramCount = fitC0 ? 2 : 1;

  let k = init.kInit;
  let c0 = init.c0Init;
  let seK = 0;
  let seC0 = 0;

  if (refineNonlinear) {
    const refined = refineFixedOrderLM(points, order, k, c0, options?.fixedC0, 80);
    k = refined.k;
    c0 = refined.c0;
    seK = refined.seK;
    seC0 = refined.seC0;
  }

  return buildIntegratedModelFit(
    points,
    modelIdForFixedOrder(order),
    order,
    true,
    k,
    c0,
    seK,
    seC0,
    0,
    paramCount,
    init.diagnostics,
    options,
  );
}

/**
 * Fits a general continuous n-th order integrated rate law -dC/dt = k * C^n
 * via 1D profile-likelihood coarse scan + golden-section search + joint Levenberg-Marquardt polishing.
 */
export function fitGeneralNthOrder(
  rawPoints: ConcentrationTimePoint[],
  options?: IntegratedRateLawFitOptions,
): IntegratedOrderModelFit {
  const stoich = options?.stoichiometricCoefficient ?? 1;
  if (!Number.isFinite(stoich) || stoich <= 0) {
    throw new Error(`stoichiometricCoefficient must be > 0 (received ${stoich}).`);
  }
  if (options?.fixedC0 !== undefined && (!Number.isFinite(options.fixedC0) || options.fixedC0 <= 0)) {
    throw new Error(`fixedC0 must be finite and > 0 (received ${options.fixedC0}).`);
  }

  const points = validateAndSortTimeSeries(rawPoints, 3);
  const [minOrder, maxOrder] = options?.generalOrderBounds ?? [-0.5, 4.0];
  if (!Number.isFinite(minOrder) || !Number.isFinite(maxOrder) || minOrder >= maxOrder) {
    throw new Error(`Invalid generalOrderBounds: [${minOrder}, ${maxOrder}].`);
  }

  const profileObjective = (nTry: number): { rss: number; k: number; c0: number } => {
    const init = computeLinearizedInitialEstimate(points, nTry, options?.fixedC0);
    const refined = refineFixedOrderLM(points, nTry, init.kInit, init.c0Init, options?.fixedC0, 30);
    return { rss: refined.rss, k: refined.k, c0: refined.c0 };
  };

  // Step 1: Coarse profile scan across [minOrder, maxOrder]
  const gridSet = new Set<number>([0, 0.5, 1, 1.5, 2, 2.5, 3]);
  const numSteps = Math.max(25, Math.ceil((maxOrder - minOrder) / 0.1));
  for (let i = 0; i <= numSteps; i++) {
    gridSet.add(minOrder + ((maxOrder - minOrder) * i) / numSteps);
  }
  const grid = [...gridSet].filter((v) => v >= minOrder && v <= maxOrder).sort((a, b) => a - b);

  let bestOrder = grid[0];
  let bestProfile = profileObjective(bestOrder);
  for (let i = 1; i < grid.length; i++) {
    const cand = profileObjective(grid[i]);
    if (cand.rss < bestProfile.rss) {
      bestProfile = cand;
      bestOrder = grid[i];
    }
  }

  // Step 2: Golden-section search around bestOrder
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let a = Math.max(minOrder, bestOrder - 0.2);
  let b = Math.min(maxOrder, bestOrder + 0.2);
  let c = b - invPhi * (b - a);
  let d = a + invPhi * (b - a);
  let fc = profileObjective(c);
  let fd = profileObjective(d);

  for (let iter = 0; iter < 28; iter++) {
    if (fc.rss < fd.rss) {
      b = d;
      d = c;
      fd = fc;
      c = b - invPhi * (b - a);
      fc = profileObjective(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + invPhi * (b - a);
      fd = profileObjective(d);
    }
    if (b - a < 1e-6) break;
  }

  let order = fc.rss <= fd.rss ? c : d;
  let chosen = fc.rss <= fd.rss ? fc : fd;
  if (bestProfile.rss < chosen.rss) {
    order = bestOrder;
    chosen = bestProfile;
  }

  let k = chosen.k;
  let c0 = chosen.c0;
  let rss = chosen.rss;

  // Step 3: Joint Levenberg-Marquardt polish over (order, k, [c0])
  const fitC0 = options?.fixedC0 === undefined;
  const p = fitC0 ? 3 : 2;
  let lambda = 1e-3;

  const evalJointRss = (nTry: number, kTry: number, c0Try: number): number => {
    let sum = 0;
    for (const pt of points) {
      const pred = evaluateIntegratedConcentration(pt.time, nTry, kTry, c0Try);
      const res = pt.concentration - pred;
      sum += res * res;
    }
    return sum;
  };

  for (let iter = 0; iter < 80; iter++) {
    if (rss <= 1e-30) break;
    const jtj: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const jtr = new Array<number>(p).fill(0);

    for (const pt of points) {
      const deriv = evaluateIntegratedWithDerivatives(pt.time, order, k, c0);
      const res = pt.concentration - deriv.c;
      const jRow = fitC0 ? [deriv.dCdn, deriv.dCdk, deriv.dCdC0] : [deriv.dCdn, deriv.dCdk];
      for (let r = 0; r < p; r++) {
        jtr[r] += jRow[r] * res;
        for (let col = r; col < p; col++) {
          jtj[r][col] += jRow[r] * jRow[col];
        }
      }
    }
    for (let r = 0; r < p; r++) {
      for (let col = 0; col < r; col++) jtj[r][col] = jtj[col][r];
    }

    let accepted = false;
    for (let sub = 0; sub < 10; sub++) {
      const damped = jtj.map((row, idx) => {
        const copy = row.slice();
        copy[idx] += lambda * Math.max(row[idx], 1e-8);
        return copy;
      });
      const step = solveSmallLinearSystem(damped, jtr);
      if (!step) {
        lambda *= 10;
        continue;
      }

      const nNext = Math.min(maxOrder, Math.max(minOrder, order + step[0]));
      const kNext = Math.max(1e-15, k + step[1]);
      const c0Next = fitC0 ? Math.max(1e-15, c0 + step[2]) : c0;
      const rssNext = evalJointRss(nNext, kNext, c0Next);

      if (rssNext <= rss + 1e-15 * rss) {
        const relRss = Math.abs(rss - rssNext) / (1 + rss);
        const relStep =
          Math.abs(nNext - order) / (1 + Math.abs(order)) +
          Math.abs(kNext - k) / (1 + k) +
          (fitC0 ? Math.abs(c0Next - c0) / (1 + c0) : 0);
        order = nNext;
        k = kNext;
        c0 = c0Next;
        rss = rssNext;
        lambda = Math.max(1e-12, lambda / 3);
        accepted = true;
        if (relRss < 1e-14 && relStep < 1e-12) {
          iter = 80;
        }
        break;
      }
      lambda *= 5;
    }
    if (!accepted) break;
  }

  // Joint covariance standard errors
  const jtjFinal: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (const pt of points) {
    const deriv = evaluateIntegratedWithDerivatives(pt.time, order, k, c0);
    const jRow = fitC0 ? [deriv.dCdn, deriv.dCdk, deriv.dCdC0] : [deriv.dCdn, deriv.dCdk];
    for (let r = 0; r < p; r++) {
      for (let col = 0; col < p; col++) {
        jtjFinal[r][col] += jRow[r] * jRow[col];
      }
    }
  }

  const df = points.length - p;
  const s2 = df > 0 ? rss / df : 0;
  const inv = s2 > 0 ? invertSmallSymmetricMatrix(jtjFinal) : null;
  const seOrder = inv && inv[0][0] > 0 ? Math.sqrt(s2 * inv[0][0]) : 0;
  const seK = inv && inv[1][1] > 0 ? Math.sqrt(s2 * inv[1][1]) : 0;
  const seC0 = fitC0 && inv && inv[2][2] > 0 ? Math.sqrt(s2 * inv[2][2]) : 0;

  const lin = computeLinearizedInitialEstimate(points, order, options?.fixedC0);

  return buildIntegratedModelFit(
    points,
    "general-nth",
    order,
    false,
    k,
    c0,
    seK,
    seC0,
    seOrder,
    p,
    lin.diagnostics,
    options,
  );
}

/**
 * Evaluates 0th, 1st, 2nd, optional additional fixed orders, and continuous general n-th order
 * integrated rate laws on a concentration decay curve (t, C), ranking models by AICc.
 */
export function fitIntegratedRateLaws(
  rawPoints: ConcentrationTimePoint[],
  options?: IntegratedRateLawFitOptions,
): IntegratedRateLawComparisonResult {
  const points = validateAndSortTimeSeries(rawPoints, 3);
  const warnings: string[] = [];

  const zeroPointCount = points.filter((p) => p.concentration === 0).length;
  if (zeroPointCount > 0) {
    warnings.push(
      `${zeroPointCount} zero-concentration point(s) were omitted from log/inverse linearization transforms while retained in concentration-space fits.`,
    );
  }

  const zerothOrder = fitSingleIntegratedOrder(points, 0, options);
  const firstOrder = fitSingleIntegratedOrder(points, 1, options);
  const secondOrder = fitSingleIntegratedOrder(points, 2, options);

  const fixedModels: IntegratedOrderModelFit[] = [zerothOrder, firstOrder, secondOrder];
  const seenOrders = [0, 1, 2];

  if (options?.additionalFixedOrders) {
    for (const extraOrder of options.additionalFixedOrders) {
      if (!Number.isFinite(extraOrder)) continue;
      if (seenOrders.some((s) => Math.abs(s - extraOrder) < 1e-8)) continue;
      seenOrders.push(extraOrder);
      fixedModels.push(fitSingleIntegratedOrder(points, extraOrder, options));
    }
  }

  const generalNthOrder = fitGeneralNthOrder(points, options);

  const compareModels = (a: IntegratedOrderModelFit, b: IntegratedOrderModelFit): number => {
    const aiccDiff = a.aicc - b.aicc;
    if (Math.abs(aiccDiff) > 1e-9) return aiccDiff;
    const bicDiff = a.bic - b.bic;
    if (Math.abs(bicDiff) > 1e-9) return bicDiff;
    return a.rss - b.rss;
  };

  const rankedFixedOrderModels = [...fixedModels].sort(compareModels);
  const rankedAllModels = [...fixedModels, generalNthOrder].sort(compareModels);

  return {
    zerothOrder,
    firstOrder,
    secondOrder,
    generalNthOrder,
    rankedFixedOrderModels,
    rankedAllModels,
    bestFixedOrderModel: rankedFixedOrderModels[0],
    recommendedModel: rankedAllModels[0],
    points,
    warnings,
  };
}

// ============================================================================
// Van 't Hoff Differential Rate Method: ln(-dC/dt) = ln(k) + n * ln(C)
// ============================================================================

/**
 * Determines reaction order n and rate constant k from a (t, C) decay curve via the
 * van 't Hoff differential method ln(-dC/dt) = ln(k) + n * ln(C) using 2nd-order
 * unequal-spacing 3-point Lagrange polynomial stencils or chord midpoints.
 */
export function fitDifferentialRateOrder(
  rawPoints: ConcentrationTimePoint[],
  options?: DifferentialOrderFitOptions,
): DifferentialOrderFitResult {
  const stoich = options?.stoichiometricCoefficient ?? 1;
  if (!Number.isFinite(stoich) || stoich <= 0) {
    throw new Error(`stoichiometricCoefficient must be > 0 (received ${stoich}).`);
  }

  const sorted = validateAndSortTimeSeries(rawPoints, 3);
  const warnings: string[] = [];

  // Deduplicate identical timestamps by averaging concentrations so all time steps h > 0
  const merged: ConcentrationTimePoint[] = [];
  for (const pt of sorted) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(pt.time - last.time) <= 1e-15) {
      last.concentration = 0.5 * (last.concentration + pt.concentration);
    } else {
      merged.push({ time: pt.time, concentration: pt.concentration });
    }
  }
  if (merged.length < sorted.length) {
    warnings.push("Merged duplicate timestamps by averaging concentrations before numerical differentiation.");
  }
  if (merged.length < 3) {
    throw new Error("At least 3 distinct timestamps are required for differential order fitting.");
  }

  const stencil = options?.stencil ?? "three-point-lagrange";
  const interiorOnly = options?.interiorOnly ?? false;
  const m = merged.length;
  const rawDerivPairs: Array<{ time: number; concentration: number; rate: number }> = [];

  // Compute initial rate at t0 via 3-point forward Lagrange stencil
  const h01 = merged[1].time - merged[0].time;
  const h12 = merged[2].time - merged[1].time;
  const dCdt0 =
    (-(2 * h01 + h12) / (h01 * (h01 + h12))) * merged[0].concentration +
    ((h01 + h12) / (h01 * h12)) * merged[1].concentration -
    (h01 / (h12 * (h01 + h12))) * merged[2].concentration;
  const estimatedInitialRate = Math.max(0, -dCdt0);

  if (stencil === "chord-midpoint") {
    for (let i = 0; i < m - 1; i++) {
      const dt = merged[i + 1].time - merged[i].time;
      const rate = -(merged[i + 1].concentration - merged[i].concentration) / dt;
      const cMid = 0.5 * (merged[i].concentration + merged[i + 1].concentration);
      const tMid = 0.5 * (merged[i].time + merged[i + 1].time);
      rawDerivPairs.push({ time: tMid, concentration: cMid, rate });
    }
  } else {
    for (let i = 0; i < m; i++) {
      if (interiorOnly && (i === 0 || i === m - 1)) continue;
      let dCdt: number;
      if (i === 0) {
        dCdt = dCdt0;
      } else if (i === m - 1) {
        const h1 = merged[m - 2].time - merged[m - 3].time;
        const h2 = merged[m - 1].time - merged[m - 2].time;
        dCdt =
          (h2 / (h1 * (h1 + h2))) * merged[m - 3].concentration -
          ((h1 + h2) / (h1 * h2)) * merged[m - 2].concentration +
          ((h1 + 2 * h2) / (h2 * (h1 + h2))) * merged[m - 1].concentration;
      } else {
        const h1 = merged[i].time - merged[i - 1].time;
        const h2 = merged[i + 1].time - merged[i].time;
        dCdt =
          (-h2 / (h1 * (h1 + h2))) * merged[i - 1].concentration +
          ((h2 - h1) / (h1 * h2)) * merged[i].concentration +
          (h1 / (h2 * (h1 + h2))) * merged[i + 1].concentration;
      }
      rawDerivPairs.push({
        time: merged[i].time,
        concentration: merged[i].concentration,
        rate: -dCdt,
      });
    }
  }

  const evaluatedPoints: DifferentialRatePoint[] = [];
  for (const item of rawDerivPairs) {
    if (item.concentration > 0 && item.rate > 0) {
      evaluatedPoints.push({
        time: item.time,
        concentration: item.concentration,
        rate: item.rate,
        lnConcentration: Math.log(item.concentration),
        lnRate: Math.log(item.rate),
      });
    } else {
      warnings.push(
        `Excluded non-decaying or depleted point at t=${item.time} (C=${item.concentration}, -dC/dt=${item.rate}).`,
      );
    }
  }

  if (evaluatedPoints.length < 2) {
    throw new Error("Insufficient positive decay-rate points (need >= 2 with C > 0 and -dC/dt > 0).");
  }

  const X = evaluatedPoints.map((p) => [1, p.lnConcentration]);
  const y = evaluatedPoints.map((p) => p.lnRate);
  const ols = solveHouseholderQrLeastSquares(X, y);

  const lnK = ols.coefficients[0];
  const order = ols.coefficients[1];
  const rateConstant = Math.exp(lnK);

  const count = evaluatedPoints.length;
  const df = count - 2;
  const s2 = df > 0 ? ols.rss / df : 0;
  const seLnK = df > 0 ? Math.sqrt(Math.max(0, s2 * ols.covarianceUnscaled[0][0])) : 0;
  const seOrder = df > 0 ? Math.sqrt(Math.max(0, s2 * ols.covarianceUnscaled[1][1])) : 0;
  const tCrit = df > 0 ? studentTCriticalTwoSided(df, 0.05) : 0;

  let meanY = 0;
  for (const val of y) meanY += val;
  meanY /= count;
  let tss = 0;
  for (const val of y) {
    const dy = val - meanY;
    tss += dy * dy;
  }
  const rSquared = tss > 1e-30 ? Math.max(0, 1 - ols.rss / tss) : 1;

  return {
    order,
    orderStandardError: seOrder,
    orderCi95: [order - tCrit * seOrder, order + tCrit * seOrder],
    rateConstant,
    intrinsicRateConstant: rateConstant / stoich,
    lnRateConstant: lnK,
    lnRateConstantStandardError: seLnK,
    rateConstantCi95: [Math.exp(lnK - tCrit * seLnK), Math.exp(lnK + tCrit * seLnK)],
    estimatedInitialRate,
    rSquared,
    rmseLogRate: Math.sqrt(ols.rss / count),
    degreesOfFreedom: df,
    evaluatedPoints,
    warnings,
  };
}

// ============================================================================
// Fractional-Life / Half-Life Order Method: ln(t_f) vs ln(C0)
// ============================================================================

/**
 * Determines reaction order n and rate constant k from multiple experiments measuring
 * fractional depletion times t_f (default half-life f = 0.5) at varying C0:
 * ln(t_f) = intercept + (1 - n) * ln(C0).
 */
export function fitFractionalLifeOrder(
  experiments: FractionalLifeExperiment[],
  fractionDepleted = 0.5,
): FractionalLifeOrderResult {
  if (!Array.isArray(experiments) || experiments.length < 2) {
    throw new Error("At least 2 fractional-life experiments at distinct C0 are required.");
  }
  if (!Number.isFinite(fractionDepleted) || fractionDepleted <= 0 || fractionDepleted >= 1) {
    throw new Error(`fractionDepleted must lie strictly inside (0, 1) (received ${fractionDepleted}).`);
  }

  const X: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < experiments.length; i++) {
    const exp = experiments[i];
    if (!Number.isFinite(exp.initialConcentration) || exp.initialConcentration <= 0) {
      throw new Error(`Invalid initialConcentration at experiment ${i}: ${exp.initialConcentration}.`);
    }
    if (!Number.isFinite(exp.fractionalLifeTime) || exp.fractionalLifeTime <= 0) {
      throw new Error(`Invalid fractionalLifeTime at experiment ${i}: ${exp.fractionalLifeTime}.`);
    }
    X.push([1, Math.log(exp.initialConcentration)]);
    y.push(Math.log(exp.fractionalLifeTime));
  }

  const ols = solveHouseholderQrLeastSquares(X, y);
  const intercept = ols.coefficients[0];
  const slope = ols.coefficients[1];
  const order = 1 - slope;

  const d = order - 1;
  const lnInv = -Math.log(1 - fractionDepleted);
  let numOverD: number;
  if (Math.abs(d) < 1e-6) {
    const u = d * lnInv;
    numOverD = lnInv * (1 + u * (0.5 + u * (1 / 6 + u / 24)));
  } else {
    numOverD = (Math.exp(d * lnInv) - 1) / d;
  }
  const rateConstant = numOverD / Math.exp(intercept);

  const n = experiments.length;
  const df = n - 2;
  const s2 = df > 0 ? ols.rss / df : 0;
  const seOrder = df > 0 ? Math.sqrt(Math.max(0, s2 * ols.covarianceUnscaled[1][1])) : 0;
  const tCrit = df > 0 ? studentTCriticalTwoSided(df, 0.05) : 0;

  let meanY = 0;
  for (const val of y) meanY += val;
  meanY /= n;
  let tss = 0;
  for (const val of y) {
    const dy = val - meanY;
    tss += dy * dy;
  }
  const rSquared = tss > 1e-30 ? Math.max(0, 1 - ols.rss / tss) : 1;

  return {
    order,
    orderStandardError: seOrder,
    orderCi95: [order - tCrit * seOrder, order + tCrit * seOrder],
    rateConstant,
    fractionDepleted,
    slope,
    intercept,
    rSquared,
    degreesOfFreedom: df,
  };
}

// ============================================================================
// Multivariate Initial-Rate Power-Law OLS Log-Log Partial Order Solver
// r0 = k * prod_i([C_i]^alpha_i)  [optional: * exp(-Ea / (R * T))]
// ============================================================================

/**
 * Solves multi-experiment initial-rate power-law kinetics r0 = k * prod_i([C_i]^alpha_i)
 * via multivariate OLS log-log regression using Householder QR decomposition, returning
 * exact partial reaction orders, standard errors, Student-t 95% confidence intervals,
 * overall reaction order covariance uncertainty, and design collinearity diagnostics.
 */
export function fitPowerLawInitialRates(
  experiments: InitialRateExperiment[],
  options?: PowerLawFitOptions,
): PowerLawInitialRateFitResult {
  if (!Array.isArray(experiments) || experiments.length < 2) {
    throw new Error("At least 2 initial-rate experiments are required.");
  }

  const snapTol = options?.canonicalSnapTolerance ?? 0.08;
  const concUnit = options?.concentrationUnit ?? "M";
  const timeUnit = options?.timeUnit ?? "s";
  const warnings: string[] = [];

  // Discover or validate species list
  const discoveredSpecies: string[] = [];
  if (options?.speciesOrder && options.speciesOrder.length > 0) {
    for (const sp of options.speciesOrder) {
      if (!discoveredSpecies.includes(sp)) discoveredSpecies.push(sp);
    }
  } else {
    for (const exp of experiments) {
      for (const sp of Object.keys(exp.concentrations)) {
        if (!discoveredSpecies.includes(sp)) discoveredSpecies.push(sp);
      }
    }
  }

  if (discoveredSpecies.length === 0) {
    throw new Error("At least 1 chemical species must be supplied in concentrations.");
  }

  // Validate positive finite concentrations and rates
  for (let j = 0; j < experiments.length; j++) {
    const exp = experiments[j];
    const label = exp.experimentId ?? `Experiment-${j + 1}`;
    if (!Number.isFinite(exp.initialRate) || exp.initialRate <= 0) {
      throw new Error(`Invalid initialRate in ${label}: ${exp.initialRate} (must be finite and > 0).`);
    }
    for (const sp of discoveredSpecies) {
      const val = exp.concentrations[sp];
      if (val === undefined || !Number.isFinite(val) || val <= 0) {
        throw new Error(
          `Missing or non-positive concentration for species "${sp}" in ${label}: ${val} (must be > 0).`,
        );
      }
    }
  }

  // Partition species into active (varying concentration) vs held-constant
  const activeSpecies: string[] = [];
  const heldConstantSpecies: string[] = [];
  for (const sp of discoveredSpecies) {
    let minLn = Number.POSITIVE_INFINITY;
    let maxLn = Number.NEGATIVE_INFINITY;
    for (const exp of experiments) {
      const lnC = Math.log(exp.concentrations[sp]);
      if (lnC < minLn) minLn = lnC;
      if (lnC > maxLn) maxLn = lnC;
    }
    if (maxLn - minLn <= 1e-12) {
      heldConstantSpecies.push(sp);
    } else {
      activeSpecies.push(sp);
    }
  }

  if (heldConstantSpecies.length > 0) {
    warnings.push(
      `Species [${heldConstantSpecies.join(", ")}] were held constant across all runs; their contributions are folded into apparent rate constant k.`,
    );
  }

  // Optional joint Arrhenius column -1 / (R * T)
  let fitArrhenius = false;
  if (options?.includeArrheniusTemperature) {
    const temps = experiments.map((e, idx) => {
      if (e.temperatureK === undefined || !Number.isFinite(e.temperatureK) || e.temperatureK <= 0) {
        throw new Error(`Valid positive temperatureK is required on experiment ${idx + 1} when includeArrheniusTemperature=true.`);
      }
      return e.temperatureK;
    });
    const minT = Math.min(...temps);
    const maxT = Math.max(...temps);
    if (maxT - minT > 1e-9) {
      fitArrhenius = true;
    } else {
      warnings.push("Temperature was invariant across runs; Arrhenius Ea column was omitted.");
    }
  }

  if (activeSpecies.length === 0 && !fitArrhenius) {
    throw new Error("No species concentrations vary across experiments; partial orders cannot be identified.");
  }

  const numParams = 1 + activeSpecies.length + (fitArrhenius ? 1 : 0);
  const m = experiments.length;
  if (m < numParams) {
    throw new Error(
      `Insufficient experiments: ${m} runs provided, but at least ${numParams} runs are required to solve ${activeSpecies.length} partial order(s)${fitArrhenius ? " + Arrhenius Ea" : ""} + rate constant k.`,
    );
  }

  // Assemble design matrix X and log-rate vector y
  const X: number[][] = [];
  const y: number[] = [];
  for (const exp of experiments) {
    const row = [1];
    for (const sp of activeSpecies) {
      row.push(Math.log(exp.concentrations[sp]));
    }
    if (fitArrhenius) {
      row.push(-1 / (MOLAR_GAS_CONSTANT_J_PER_MOL_K * (exp.temperatureK as number)));
    }
    X.push(row);
    y.push(Math.log(exp.initialRate));
  }

  const ols = solveHouseholderQrLeastSquares(X, y);
  const designConditionNumber = computeEquilibratedConditionNumber(X);
  if (designConditionNumber > 100) {
    warnings.push(
      `High design-matrix condition number (${designConditionNumber.toFixed(1)}); experimental concentrations exhibit near-collinearity, inflating partial-order uncertainties.`,
    );
  }

  const df = m - numParams;
  const s2 = df > 0 ? ols.rss / df : 0;
  const tCrit = df > 0 ? studentTCriticalTwoSided(df, 0.05) : 0;

  const lnK = ols.coefficients[0];
  const rateConstant = Math.exp(lnK);
  const seLnK = df > 0 ? Math.sqrt(Math.max(0, s2 * ols.covarianceUnscaled[0][0])) : 0;
  const rateConstantCi95: [number, number] = [
    Math.exp(lnK - tCrit * seLnK),
    Math.exp(lnK + tCrit * seLnK),
  ];

  // Duan smearing log-normal back-transform adjustment
  let smearingSum = 0;
  for (const e of ols.residuals) {
    smearingSum += Math.exp(e);
  }
  const smearingAdjustedRateConstant = rateConstant * (smearingSum / m);

  const partialOrders: Record<string, number> = {};
  const speciesEstimates: SpeciesPartialOrderEstimate[] = [];
  let overallOrder = 0;

  for (let idx = 0; idx < activeSpecies.length; idx++) {
    const sp = activeSpecies[idx];
    const colIdx = idx + 1;
    const alpha = ols.coefficients[colIdx];
    const se = df > 0 ? Math.sqrt(Math.max(0, s2 * ols.covarianceUnscaled[colIdx][colIdx])) : 0;
    const ci95: [number, number] = [alpha - tCrit * se, alpha + tCrit * se];
    const tStat = se > 0 ? alpha / se : alpha === 0 ? 0 : Number.POSITIVE_INFINITY * Math.sign(alpha);
    const pValue = df > 0 ? (se > 0 ? twoSidedStudentTPValue(tStat, df) : 0) : Number.NaN;

    const nearestHalf = Math.round(alpha * 2) / 2;
    const nearestCanonicalOrder = Math.abs(alpha - nearestHalf) <= snapTol ? nearestHalf : null;

    partialOrders[sp] = alpha;
    overallOrder += alpha;
    speciesEstimates.push({
      species: sp,
      order: alpha,
      standardError: se,
      ci95,
      tStatistic: tStat,
      pValue,
      nearestCanonicalOrder,
    });
  }

  // Exact variance of sum_i(alpha_i) = 1^T * Cov_alpha * 1
  let sumCov = 0;
  for (let i = 1; i <= activeSpecies.length; i++) {
    for (let l = 1; l <= activeSpecies.length; l++) {
      sumCov += ols.covarianceUnscaled[i][l];
    }
  }
  const overallOrderStandardError = df > 0 ? Math.sqrt(Math.max(0, s2 * sumCov)) : 0;
  const overallOrderCi95: [number, number] = [
    overallOrder - tCrit * overallOrderStandardError,
    overallOrder + tCrit * overallOrderStandardError,
  ];

  let arrhenius: PowerLawInitialRateFitResult["arrhenius"] | undefined;
  if (fitArrhenius) {
    const eaIdx = 1 + activeSpecies.length;
    const eaJ = ols.coefficients[eaIdx];
    const seEaJ = df > 0 ? Math.sqrt(Math.max(0, s2 * ols.covarianceUnscaled[eaIdx][eaIdx])) : 0;
    arrhenius = {
      preExponentialFactor: rateConstant,
      activationEnergyJPerMol: eaJ,
      activationEnergyKJPerMol: eaJ / 1000,
      activationEnergyStandardErrorJPerMol: seEaJ,
      activationEnergyCi95KJPerMol: [(eaJ - tCrit * seEaJ) / 1000, (eaJ + tCrit * seEaJ) / 1000],
    };
  }

  // Log-space and rate-space goodness of fit
  let meanLnY = 0;
  let meanRate = 0;
  for (let j = 0; j < m; j++) {
    meanLnY += y[j];
    meanRate += experiments[j].initialRate;
  }
  meanLnY /= m;
  meanRate /= m;

  let logTss = 0;
  let rateTss = 0;
  let rateRss = 0;
  let apeSum = 0;
  const predictions: PowerLawExperimentPrediction[] = [];

  for (let j = 0; j < m; j++) {
    const dLn = y[j] - meanLnY;
    logTss += dLn * dLn;

    const obsRate = experiments[j].initialRate;
    const dRate = obsRate - meanRate;
    rateTss += dRate * dRate;

    const lnPred = ols.fitted[j];
    const predRate = Math.exp(lnPred);
    const resRate = obsRate - predRate;
    rateRss += resRate * resRate;
    const relErrPct = (Math.abs(resRate) / obsRate) * 100;
    apeSum += relErrPct;

    predictions.push({
      experimentId: experiments[j].experimentId ?? `Exp-${j + 1}`,
      observedRate: obsRate,
      predictedRate: predRate,
      residualRate: resRate,
      relativeErrorPercent: relErrPct,
      lnObservedRate: y[j],
      lnPredictedRate: lnPred,
      lnResidual: ols.residuals[j],
    });
  }

  const logSpaceRSquared = logTss > 1e-30 ? Math.max(0, 1 - ols.rss / logTss) : ols.rss <= 1e-24 ? 1 : 0;
  const logSpaceAdjustedRSquared =
    df > 0 && m > 1 ? 1 - ((1 - logSpaceRSquared) * (m - 1)) / df : logSpaceRSquared;
  const rateSpaceRSquared =
    rateTss > 1e-30 ? Math.max(0, 1 - rateRss / rateTss) : rateRss <= 1e-24 ? 1 : 0;

  const terms = activeSpecies.map((sp) => `[${sp}]^${partialOrders[sp].toFixed(3)}`);
  const kStr = rateConstant.toExponential(3);
  const arrheniusTerm = arrhenius
    ? ` * exp(-${arrhenius.activationEnergyKJPerMol.toFixed(2)} kJ/mol / RT)`
    : "";
  const formattedRateLaw = `r0 = ${kStr}${arrheniusTerm}${terms.length > 0 ? " * " + terms.join(" * ") : ""}`;
  const rateConstantUnits = formatRateConstantUnits(overallOrder, concUnit, timeUnit);

  return {
    rateConstant,
    lnRateConstant: lnK,
    lnRateConstantStandardError: seLnK,
    rateConstantCi95,
    smearingAdjustedRateConstant,
    partialOrders,
    speciesEstimates,
    heldConstantSpecies,
    overallOrder,
    overallOrderStandardError,
    overallOrderCi95,
    arrhenius,
    logSpaceRSquared,
    logSpaceAdjustedRSquared,
    logSpaceRss: ols.rss,
    logSpaceRmse: Math.sqrt(ols.rss / m),
    rateSpaceRSquared,
    rateSpaceRmse: Math.sqrt(rateRss / m),
    meanAbsolutePercentageError: apeSum / m,
    degreesOfFreedom: df,
    designConditionNumber,
    formattedRateLaw,
    rateConstantUnits,
    predictions,
    warnings,
  };
}
