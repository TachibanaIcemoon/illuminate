/**
 * Enzyme & Saturation Kinetics Engine
 *
 * Pure deterministic physical-chemistry & enzymology numerical solvers:
 * - Damped Gauss-Newton (Levenberg-Marquardt) nonlinear Michaelis-Menten regression
 * - Log-ratio stabilized Damped Gauss-Newton nonlinear Hill cooperativity regression
 * - Global nonlinear reversible inhibition mechanism discriminator
 *   (Competitive, Uncompetitive, Pure Noncompetitive, Mixed) ranked by AICc / BIC / AIC
 */

export interface KineticRatePoint {
  /** Substrate concentration [S] >= 0 (e.g., uM, mM, M) */
  substrateConcentration: number;
  /** Initial steady-state reaction velocity v0 >= 0 */
  velocity: number;
}

export interface KineticFitOptions {
  /** Total active enzyme concentration [E]_t (> 0, same concentration unit scale if kcat/Km is desired) */
  enzymeConcentration?: number;
  /** Maximum damped Gauss-Newton iterations (default: 250) */
  maxIterations?: number;
  /** Relative step and objective convergence tolerance (default: 1e-11) */
  tolerance?: number;
  /** Initial Marquardt multiplicative damping parameter lambda (default: 1e-3) */
  initialLambda?: number;
}

export interface HillFitOptions extends KineticFitOptions {
  /** Threshold |nHill - 1| below which cooperativity is classified as "non-cooperative" (default: 0.05) */
  cooperativityTolerance?: number;
}

export interface MichaelisMentenFitResult {
  /** Limiting maximum velocity Vmax */
  vmax: number;
  /** Michaelis constant Km ([S] at v0 = Vmax / 2) */
  km: number;
  /** Asymptotic standard error of Vmax */
  vmaxStdErr: number;
  /** Asymptotic standard error of Km */
  kmStdErr: number;
  /** Pseudo-first-order specificity ratio Vmax / Km */
  vmaxOverKm: number;
  /** Catalytic turnover number kcat = Vmax / [E]_t (null if enzymeConcentration is omitted) */
  kcat: number | null;
  /** Catalytic efficiency kcat / Km (null if enzymeConcentration is omitted) */
  kcatOverKm: number | null;
  /** Coefficient of determination R^2 */
  rSquared: number;
  /** Adjusted R^2 */
  adjustedRSquared: number;
  /** Residual sum of squares */
  rss: number;
  /** Root-mean-square error */
  rmse: number;
  /** Akaike Information Criterion */
  aic: number;
  /** Bayesian Information Criterion */
  bic: number;
  /** Number of solver iterations executed */
  iterations: number;
  /** True if step or gradient convergence criterion was met */
  converged: boolean;
  /** Fitted velocities corresponding to input points */
  predicted: number[];
  /** Residuals (observed - predicted) */
  residuals: number[];
}

export type CooperativityRegime = "positive" | "negative" | "non-cooperative";

export interface HillFitResult {
  /** Limiting maximum velocity Vmax */
  vmax: number;
  /** Half-saturation substrate concentration K_0.5 ([S] at v0 = Vmax / 2) */
  kHalf: number;
  /** Apparent macroscopic dissociation constant K' = (K_0.5)^(nHill) */
  kdApparent: number;
  /** Hill cooperativity coefficient n_H */
  nHill: number;
  /** Biochemical cooperativity classification */
  cooperativity: CooperativityRegime;
  /** Asymptotic standard error of Vmax */
  vmaxStdErr: number;
  /** Asymptotic standard error of K_0.5 */
  kHalfStdErr: number;
  /** Asymptotic standard error of nHill */
  nHillStdErr: number;
  /** Catalytic turnover number kcat = Vmax / [E]_t (null if enzymeConcentration is omitted) */
  kcat: number | null;
  /** Coefficient of determination R^2 */
  rSquared: number;
  /** Adjusted R^2 */
  adjustedRSquared: number;
  /** Residual sum of squares */
  rss: number;
  /** Root-mean-square error */
  rmse: number;
  /** Akaike Information Criterion */
  aic: number;
  /** Bayesian Information Criterion */
  bic: number;
  /** Number of solver iterations executed */
  iterations: number;
  /** True if step or gradient convergence criterion was met */
  converged: boolean;
  /** Fitted velocities corresponding to input points */
  predicted: number[];
  /** Residuals (observed - predicted) */
  residuals: number[];
}

export type InhibitionMode =
  | "competitive"
  | "uncompetitive"
  | "noncompetitive"
  | "mixed";

export interface InhibitionCurve {
  /** Fixed inhibitor concentration [I] >= 0 ([I] = 0 represents uninhibited control) */
  inhibitorConcentration: number;
  /** Measured ([S], v0) rate points at this inhibitor concentration */
  points: readonly KineticRatePoint[];
}

export interface InhibitionDataset {
  /** Uninhibited control curve ([I] = 0) */
  control: readonly KineticRatePoint[];
  /** One or more inhibited curves ([I] > 0) */
  inhibited: readonly InhibitionCurve[];
}

export interface ApparentCurveParameters {
  inhibitorConcentration: number;
  vmaxApparent: number;
  kmApparent: number;
  vmaxOverKmApparent: number;
  rSquared: number;
}

export interface InhibitionModelFit {
  mode: InhibitionMode;
  parameterCount: 3 | 4;
  vmax: number;
  km: number;
  /** Competitive dissociation constant Ki for E + I <-> EI (null for pure uncompetitive) */
  ki: number | null;
  /** Uncompetitive dissociation constant Ki' = alpha * Ki for ES + I <-> ESI (null for pure competitive) */
  kiPrime: number | null;
  /** Ratio alpha = Ki' / Ki (1 for pure noncompetitive, null for pure competitive or uncompetitive) */
  alpha: number | null;
  rss: number;
  rSquared: number;
  aic: number;
  aicc: number;
  bic: number;
  /** Normalized Akaike weight across the 4 candidate mechanisms */
  akaikeWeight: number;
  converged: boolean;
}

export interface InhibitionDiagnostics {
  /** Ratio Vmax,app([I]_max) / Vmax,control */
  vmaxRatioAtMaxInhibitor: number;
  /** Ratio Km,app([I]_max) / Km,control */
  kmRatioAtMaxInhibitor: number;
  /** Extra-sum-of-squares F statistic comparing 4-parameter mixed vs best 3-parameter mechanism */
  extraSumOfSquaresF: number;
  /** Concise physical-chemistry mechanistic rationale */
  summary: string;
}

export interface InhibitionClassificationResult {
  /** Selected reversible inhibition mechanism (by minimum AICc) */
  mode: InhibitionMode;
  /** Global intrinsic uninhibited Vmax */
  vmax: number;
  /** Global intrinsic uninhibited Km */
  km: number;
  /** Competitive inhibition constant Ki (null for uncompetitive) */
  ki: number | null;
  /** Uncompetitive inhibition constant Ki' (null for competitive; equals Ki for noncompetitive) */
  kiPrime: number | null;
  /** Affinity selectivity factor alpha = Ki' / Ki */
  alpha: number | null;
  /** Global R^2 of the winning mechanism */
  rSquared: number;
  /** AIC of the winning mechanism */
  aic: number;
  /** Small-sample corrected AICc of the winning mechanism */
  aicc: number;
  /** BIC of the winning mechanism */
  bic: number;
  /** Individual Michaelis-Menten fits at each [I] level */
  apparentCurves: ApparentCurveParameters[];
  /** All 4 candidate models ordered from best (lowest AICc) to worst */
  modelRankings: InhibitionModelFit[];
  /** Mechanistic shift ratios and F-test diagnostic summary */
  diagnostics: InhibitionDiagnostics;
}

/**
 * Evaluates exact Michaelis-Menten initial velocity v0 = (Vmax * [S]) / (Km + [S]).
 */
export function evaluateMichaelisMenten(
  substrateConcentration: number,
  vmax: number,
  km: number,
): number {
  if (substrateConcentration <= 0) {
    return 0;
  }
  return (vmax * substrateConcentration) / (km + substrateConcentration);
}

/**
 * Evaluates exact Hill velocity v0 = (Vmax * [S]^n) / (K_0.5^n + [S]^n)
 * via overflow-safe log-ratio logistic form.
 */
export function evaluateHillEquation(
  substrateConcentration: number,
  vmax: number,
  kHalf: number,
  nHill: number,
): number {
  if (substrateConcentration <= 0) {
    return 0;
  }
  const z = nHill * Math.log(substrateConcentration / kHalf);
  return vmax * stableSigmoid(z);
}

/**
 * Evaluates steady-state reversible inhibited velocity:
 * v0 = (Vmax * [S]) / (Km * (1 + [I]/Ki) + [S] * (1 + [I]/Ki'))
 */
export function evaluateInhibitedVelocity(
  substrateConcentration: number,
  inhibitorConcentration: number,
  params: {
    vmax: number;
    km: number;
    ki?: number | null;
    kiPrime?: number | null;
  },
): number {
  if (substrateConcentration <= 0) {
    return 0;
  }
  const betaC =
    params.ki !== undefined && params.ki !== null && params.ki > 0
      ? 1 / params.ki
      : 0;
  const betaU =
    params.kiPrime !== undefined && params.kiPrime !== null && params.kiPrime > 0
      ? 1 / params.kiPrime
      : 0;
  const denom =
    params.km * (1 + betaC * inhibitorConcentration) +
    substrateConcentration * (1 + betaU * inhibitorConcentration);
  return (params.vmax * substrateConcentration) / denom;
}

function stableSigmoid(z: number): number {
  if (z >= 0) {
    const expNeg = Math.exp(-z);
    return 1 / (1 + expNeg);
  }
  const expPos = Math.exp(z);
  return expPos / (1 + expPos);
}

function validateRatePoints(
  points: readonly KineticRatePoint[],
  minPoints: number,
  minDistinctPositiveS: number,
  caller: string,
): void {
  if (!Array.isArray(points) || points.length < minPoints) {
    throw new RangeError(
      `${caller} requires at least ${minPoints} substrate-velocity data points.`,
    );
  }
  const distinctPositiveS = new Set<number>();
  let hasPositiveVelocity = false;
  for (let i = 0; i < points.length; i++) {
    const { substrateConcentration, velocity } = points[i];
    if (
      !Number.isFinite(substrateConcentration) ||
      substrateConcentration < 0
    ) {
      throw new RangeError(
        `${caller}: point[${i}].substrateConcentration must be a finite number >= 0.`,
      );
    }
    if (!Number.isFinite(velocity) || velocity < 0) {
      throw new RangeError(
        `${caller}: point[${i}].velocity must be a finite number >= 0.`,
      );
    }
    if (substrateConcentration > 0) {
      distinctPositiveS.add(substrateConcentration);
    }
    if (velocity > 0) {
      hasPositiveVelocity = true;
    }
  }
  if (distinctPositiveS.size < minDistinctPositiveS) {
    throw new RangeError(
      `${caller} requires at least ${minDistinctPositiveS} distinct positive substrate concentrations for parameter identifiability.`,
    );
  }
  if (!hasPositiveVelocity) {
    throw new RangeError(
      `${caller} requires at least one strictly positive velocity measurement.`,
    );
  }
}

function validateEnzymeConcentration(
  enzymeConcentration: number | undefined,
  caller: string,
): void {
  if (
    enzymeConcentration !== undefined &&
    (!Number.isFinite(enzymeConcentration) || enzymeConcentration <= 0)
  ) {
    throw new RangeError(
      `${caller}: enzymeConcentration must be a finite positive number.`,
    );
  }
}

/**
 * Solves an m x m linear system A * x = b via Gaussian elimination with partial pivoting.
 * Returns null if the matrix is numerically singular.
 */
function solveLinearSystem(
  matrix: readonly (readonly number[])[],
  rhs: readonly number[],
): number[] | null {
  const m = rhs.length;
  const a: number[][] = matrix.map((row) => [...row]);
  const b: number[] = [...rhs];

  for (let col = 0; col < m; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let row = col + 1; row < m; row++) {
      const candidate = Math.abs(a[row][col]);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-18 || !Number.isFinite(maxAbs)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmpRow = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
    }

    const pivotVal = a[col][col];
    for (let row = col + 1; row < m; row++) {
      const factor = a[row][col] / pivotVal;
      a[row][col] = 0;
      for (let k = col + 1; k < m; k++) {
        a[row][k] -= factor * a[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const x = new Array<number>(m).fill(0);
  for (let row = m - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < m; k++) {
      sum -= a[row][k] * x[k];
    }
    x[row] = sum / a[row][row];
    if (!Number.isFinite(x[row])) {
      return null;
    }
  }
  return x;
}

/**
 * Computes diagonal entries of (J^T J)^(-1) with tiny ridge stabilization if nearly singular.
 */
function inverseDiagonal(jtj: readonly (readonly number[])[]): number[] {
  const m = jtj.length;
  let maxDiag = 0;
  for (let i = 0; i < m; i++) {
    if (jtj[i][i] > maxDiag) {
      maxDiag = jtj[i][i];
    }
  }
  const ridge = Math.max(maxDiag * 1e-15, 1e-24);
  const stabilized = jtj.map((row, i) =>
    row.map((val, j) => (i === j ? val + ridge : val)),
  );

  const diag = new Array<number>(m).fill(0);
  for (let col = 0; col < m; col++) {
    const e = new Array<number>(m).fill(0);
    e[col] = 1;
    const sol = solveLinearSystem(stabilized, e) ?? solveLinearSystem(
      jtj.map((row, i) =>
        row.map((val, j) => (i === j ? val + Math.max(maxDiag * 1e-9, 1e-15) : val)),
      ),
      e,
    );
    diag[col] = sol ? Math.max(0, sol[col]) : 0;
  }
  return diag;
}

function computeTotalSumOfSquares(velocities: readonly number[]): number {
  const n = velocities.length;
  if (n === 0) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) {
    mean += velocities[i];
  }
  mean /= n;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const diff = velocities[i] - mean;
    ssTot += diff * diff;
  }
  return ssTot;
}

function computeInformationCriteria(
  rss: number,
  ssTot: number,
  n: number,
  parameterCount: number,
): { aic: number; aicc: number; bic: number } {
  const varianceFloor = 1e-18 * Math.max(ssTot / Math.max(n, 1), 1e-30);
  const safeMse = Math.max(rss / Math.max(n, 1), varianceFloor);
  const logLikelihoodTerm = n * Math.log(safeMse);
  const aic = logLikelihoodTerm + 2 * parameterCount;
  const k = parameterCount + 1;
  const denom = n - k - 1;
  const aiccCorrection =
    denom > 0
      ? (2 * k * (k + 1)) / denom
      : 2 * k * (k + 1);
  const aicc = aic + aiccCorrection;
  const bic = logLikelihoodTerm + parameterCount * Math.log(Math.max(n, 1));
  return { aic, aicc, bic };
}

interface NonlinearSolverSpec {
  initialParams: readonly number[];
  /** Minimum permissible value for each parameter */
  lowerBounds: readonly number[];
  /** Strictly positive flag: true means param > lowerBounds[j], false means param >= lowerBounds[j] */
  strictLower: readonly boolean[];
  maxIterations: number;
  tolerance: number;
  initialLambda: number;
  evaluate: (params: readonly number[]) => {
    predicted: number[];
    jacobian: number[][];
  };
  observed: readonly number[];
}

interface NonlinearSolverResult {
  params: number[];
  predicted: number[];
  residuals: number[];
  rss: number;
  jtj: number[][];
  iterations: number;
  converged: boolean;
}

/**
 * Scale-invariant Marquardt Damped Gauss-Newton solver with active-set bound projection.
 */
function dampedGaussNewton(spec: NonlinearSolverSpec): NonlinearSolverResult {
  const n = spec.observed.length;
  const p = spec.initialParams.length;
  let params = spec.initialParams.map((val, j) =>
    spec.strictLower[j]
      ? Math.max(val, spec.lowerBounds[j] + 1e-12)
      : Math.max(val, spec.lowerBounds[j]),
  );

  let lambda = spec.initialLambda;
  let currentEval = spec.evaluate(params);
  let residuals = new Array<number>(n);
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const r = spec.observed[i] - currentEval.predicted[i];
    residuals[i] = r;
    rss += r * r;
  }

  let converged = false;
  let iterations = 0;

  const buildNormalEquations = (
    jac: readonly (readonly number[])[],
    res: readonly number[],
  ): { jtj: number[][]; jtr: number[] } => {
    const jtj = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const jtr = new Array<number>(p).fill(0);
    for (let i = 0; i < n; i++) {
      const row = jac[i];
      const r = res[i];
      for (let j = 0; j < p; j++) {
        jtr[j] += row[j] * r;
        for (let k = j; k < p; k++) {
          jtj[j][k] += row[j] * row[k];
        }
      }
    }
    for (let j = 0; j < p; j++) {
      for (let k = 0; k < j; k++) {
        jtj[j][k] = jtj[k][j];
      }
    }
    return { jtj, jtr };
  };

  let { jtj, jtr } = buildNormalEquations(currentEval.jacobian, residuals);

  for (let iter = 0; iter < spec.maxIterations; iter++) {
    iterations = iter + 1;

    // Active-set KKT check on non-strict lower bounds (e.g. beta >= 0)
    const activeBound = new Array<boolean>(p).fill(false);
    let maxProjectedGrad = 0;
    for (let j = 0; j < p; j++) {
      if (
        !spec.strictLower[j] &&
        params[j] <= spec.lowerBounds[j] + 1e-15 &&
        jtr[j] <= 0
      ) {
        activeBound[j] = true;
      } else {
        const gAbs = Math.abs(jtr[j]);
        if (gAbs > maxProjectedGrad) {
          maxProjectedGrad = gAbs;
        }
      }
    }

    if (maxProjectedGrad < 1e-15 || rss < 1e-30) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let subTry = 0; subTry < 16; subTry++) {
      const dampedMatrix = Array.from({ length: p }, (_, j) =>
        Array.from({ length: p }, (__, k) => {
          if (activeBound[j] || activeBound[k]) {
            return j === k ? 1 : 0;
          }
          if (j === k) {
            const scale = Math.max(jtj[j][j], 1e-8);
            return jtj[j][j] + lambda * scale + lambda * 1e-10;
          }
          return jtj[j][k];
        }),
      );
      const rhs = jtr.map((val, j) => (activeBound[j] ? 0 : val));
      const delta = solveLinearSystem(dampedMatrix, rhs);
      if (!delta) {
        lambda = Math.min(lambda * 10, 1e16);
        continue;
      }

      const candidate = new Array<number>(p);
      let strictlyValid = true;
      for (let j = 0; j < p; j++) {
        const raw = params[j] + delta[j];
        if (spec.strictLower[j]) {
          if (!(raw > spec.lowerBounds[j])) {
            strictlyValid = false;
            break;
          }
          candidate[j] = raw;
        } else {
          candidate[j] = Math.max(spec.lowerBounds[j], raw);
        }
      }

      if (!strictlyValid) {
        lambda = Math.min(lambda * 10, 1e16);
        continue;
      }

      const candEval = spec.evaluate(candidate);
      const candResiduals = new Array<number>(n);
      let candRss = 0;
      for (let i = 0; i < n; i++) {
        const r = spec.observed[i] - candEval.predicted[i];
        candResiduals[i] = r;
        candRss += r * r;
      }

      if (Number.isFinite(candRss) && candRss <= rss) {
        let stepNormSq = 0;
        let paramNormSq = 0;
        for (let j = 0; j < p; j++) {
          const diff = candidate[j] - params[j];
          stepNormSq += diff * diff;
          paramNormSq += params[j] * params[j];
        }
        const relStep = Math.sqrt(stepNormSq) / (Math.sqrt(paramNormSq) + 1e-15);
        const relRssDrop = Math.abs(rss - candRss) / (rss + 1e-30);

        params = candidate;
        currentEval = candEval;
        residuals = candResiduals;
        rss = candRss;
        ({ jtj, jtr } = buildNormalEquations(currentEval.jacobian, residuals));
        lambda = Math.max(lambda / 3, 1e-15);
        stepAccepted = true;

        if (
          relStep < spec.tolerance ||
          (relRssDrop < spec.tolerance * spec.tolerance && relStep < Math.sqrt(spec.tolerance))
        ) {
          converged = true;
        }
        break;
      }

      lambda = Math.min(lambda * 10, 1e16);
    }

    if (converged) {
      break;
    }
    if (!stepAccepted && lambda >= 1e15) {
      break;
    }
  }

  return {
    params,
    predicted: currentEval.predicted,
    residuals,
    rss,
    jtj,
    iterations,
    converged,
  };
}

function estimateInitialMichaelisMenten(
  points: readonly KineticRatePoint[],
): [number, number] {
  const positivePoints = points.filter(
    (pt) => pt.substrateConcentration > 0 && pt.velocity > 0,
  );
  let maxV = 0;
  let maxS = 0;
  for (const pt of points) {
    if (pt.velocity > maxV) maxV = pt.velocity;
    if (pt.substrateConcentration > maxS) maxS = pt.substrateConcentration;
  }

  const empiricalVmax = maxV * 1.15;
  let empiricalKm = maxS * 0.25 || 1;
  let bestHalfDist = Infinity;
  for (const pt of positivePoints) {
    const dist = Math.abs(pt.velocity - 0.5 * empiricalVmax);
    if (dist < bestHalfDist) {
      bestHalfDist = dist;
      empiricalKm = pt.substrateConcentration;
    }
  }

  const candidates: Array<[number, number]> = [
    [Math.max(empiricalVmax, 1e-12), Math.max(empiricalKm, 1e-12)],
    [Math.max(maxV * 1.5, 1e-12), Math.max(maxS * 0.5, 1e-12)],
  ];

  // Hanes-Woolf OLS regression: [S]/v = (1/Vmax)*[S] + Km/Vmax
  if (positivePoints.length >= 2) {
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    const m = positivePoints.length;
    for (const pt of positivePoints) {
      const x = pt.substrateConcentration;
      const y = x / pt.velocity;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
    }
    const denom = m * sumXX - sumX * sumX;
    if (Math.abs(denom) > 1e-18) {
      const slope = (m * sumXY - sumX * sumY) / denom;
      const intercept = (sumY - slope * sumX) / m;
      if (slope > 0 && intercept > 0) {
        const hwVmax = 1 / slope;
        const hwKm = intercept / slope;
        if (Number.isFinite(hwVmax) && Number.isFinite(hwKm)) {
          candidates.push([hwVmax, hwKm]);
        }
      }
    }
  }

  let bestPair = candidates[0];
  let bestRss = Infinity;
  for (const [v0, k0] of candidates) {
    let rss = 0;
    for (const pt of points) {
      const diff =
        pt.velocity - evaluateMichaelisMenten(pt.substrateConcentration, v0, k0);
      rss += diff * diff;
    }
    if (rss < bestRss) {
      bestRss = rss;
      bestPair = [v0, k0];
    }
  }
  return bestPair;
}

/**
 * Fits the Michaelis-Menten saturation equation v0 = (Vmax * [S]) / (Km + [S])
 * via scale-invariant Marquardt Damped Gauss-Newton nonlinear regression.
 */
export function fitMichaelisMenten(
  points: readonly KineticRatePoint[],
  options: KineticFitOptions = {},
): MichaelisMentenFitResult {
  validateRatePoints(points, 2, 2, "fitMichaelisMenten");
  validateEnzymeConcentration(options.enzymeConcentration, "fitMichaelisMenten");

  const maxIterations = options.maxIterations ?? 250;
  const tolerance = options.tolerance ?? 1e-11;
  const initialLambda = options.initialLambda ?? 1e-3;

  const observed = points.map((pt) => pt.velocity);
  const [vmaxInit, kmInit] = estimateInitialMichaelisMenten(points);

  const solved = dampedGaussNewton({
    initialParams: [vmaxInit, kmInit],
    lowerBounds: [0, 0],
    strictLower: [true, true],
    maxIterations,
    tolerance,
    initialLambda,
    observed,
    evaluate: ([vmax, km]) => {
      const predicted = new Array<number>(points.length);
      const jacobian = new Array<number[]>(points.length);
      for (let i = 0; i < points.length; i++) {
        const s = points[i].substrateConcentration;
        if (s <= 0) {
          predicted[i] = 0;
          jacobian[i] = [0, 0];
        } else {
          const denom = km + s;
          predicted[i] = (vmax * s) / denom;
          jacobian[i] = [s / denom, -(vmax * s) / (denom * denom)];
        }
      }
      return { predicted, jacobian };
    },
  });

  const [vmax, km] = solved.params;
  const n = points.length;
  const ssTot = computeTotalSumOfSquares(observed);
  const rSquared =
    ssTot === 0 ? (solved.rss === 0 ? 1 : 0) : 1 - solved.rss / ssTot;
  const adjustedRSquared =
    n > 2 ? 1 - ((1 - rSquared) * (n - 1)) / (n - 2) : rSquared;

  const dof = Math.max(n - 2, 1);
  const s2 = n > 2 ? solved.rss / dof : 0;
  const invDiag = inverseDiagonal(solved.jtj);
  const vmaxStdErr = Math.sqrt(s2 * invDiag[0]);
  const kmStdErr = Math.sqrt(s2 * invDiag[1]);

  const vmaxOverKm = vmax / km;
  const kcat =
    options.enzymeConcentration !== undefined
      ? vmax / options.enzymeConcentration
      : null;
  const kcatOverKm = kcat !== null ? kcat / km : null;
  const { aic, bic } = computeInformationCriteria(solved.rss, ssTot, n, 2);

  return {
    vmax,
    km,
    vmaxStdErr,
    kmStdErr,
    vmaxOverKm,
    kcat,
    kcatOverKm,
    rSquared,
    adjustedRSquared,
    rss: solved.rss,
    rmse: Math.sqrt(solved.rss / n),
    aic,
    bic,
    iterations: solved.iterations,
    converged: solved.converged,
    predicted: solved.predicted,
    residuals: solved.residuals,
  };
}

function estimateInitialHill(
  points: readonly KineticRatePoint[],
  mmFit: MichaelisMentenFitResult,
): [number, number, number] {
  let maxV = 0;
  for (const pt of points) {
    if (pt.velocity > maxV) maxV = pt.velocity;
  }

  const candidates: Array<[number, number, number]> = [
    [mmFit.vmax, mmFit.km, 1.0],
  ];

  // Hill-plot log-logit regression across candidate Vmax ceilings
  const vCeilings = [maxV * 1.03, maxV * 1.12, maxV * 1.25, mmFit.vmax];
  for (const vEst of vCeilings) {
    if (!(vEst > maxV * 1.001)) continue;
    const midPoints = points.filter(
      (pt) =>
        pt.substrateConcentration > 0 &&
        pt.velocity > 0.03 * vEst &&
        pt.velocity < 0.97 * vEst,
    );
    if (midPoints.length >= 2) {
      let sumX = 0;
      let sumY = 0;
      let sumXX = 0;
      let sumXY = 0;
      const m = midPoints.length;
      for (const pt of midPoints) {
        const x = Math.log(pt.substrateConcentration);
        const y = Math.log(pt.velocity / (vEst - pt.velocity));
        sumX += x;
        sumY += y;
        sumXX += x * x;
        sumXY += x * y;
      }
      const denom = m * sumXX - sumX * sumX;
      if (Math.abs(denom) > 1e-16) {
        const slope = (m * sumXY - sumX * sumY) / denom;
        const intercept = (sumY - slope * sumX) / m;
        if (slope > 0.1 && slope < 12) {
          const kHalfEst = Math.exp(-intercept / slope);
          if (Number.isFinite(kHalfEst) && kHalfEst > 0) {
            candidates.push([vEst, kHalfEst, slope]);
          }
        }
      }
    }
  }

  // Empirical half-max grid over Hill exponents covering negative & positive cooperativity
  let halfS = mmFit.km;
  let minHalfDiff = Infinity;
  for (const pt of points) {
    if (pt.substrateConcentration > 0) {
      const diff = Math.abs(pt.velocity - 0.5 * maxV);
      if (diff < minHalfDiff) {
        minHalfDiff = diff;
        halfS = pt.substrateConcentration;
      }
    }
  }
  for (const nGuess of [0.5, 1.0, 2.0, 3.5]) {
    candidates.push([Math.max(maxV * 1.08, 1e-12), Math.max(halfS, 1e-12), nGuess]);
  }

  let best = candidates[0];
  let bestRss = Infinity;
  for (const [v0, k0, n0] of candidates) {
    let rss = 0;
    for (const pt of points) {
      const diff =
        pt.velocity - evaluateHillEquation(pt.substrateConcentration, v0, k0, n0);
      rss += diff * diff;
    }
    if (Number.isFinite(rss) && rss < bestRss) {
      bestRss = rss;
      best = [v0, k0, n0];
    }
  }
  return best;
}

/**
 * Fits the cooperative Hill equation v0 = (Vmax * [S]^nHill) / (K_0.5^nHill + [S]^nHill)
 * via overflow-safe log-ratio Damped Gauss-Newton nonlinear regression.
 */
export function fitHillEquation(
  points: readonly KineticRatePoint[],
  options: HillFitOptions = {},
): HillFitResult {
  validateRatePoints(points, 3, 3, "fitHillEquation");
  validateEnzymeConcentration(options.enzymeConcentration, "fitHillEquation");

  const maxIterations = options.maxIterations ?? 300;
  const tolerance = options.tolerance ?? 1e-11;
  const initialLambda = options.initialLambda ?? 1e-3;
  const cooperativityTolerance = options.cooperativityTolerance ?? 0.05;

  const mmFit = fitMichaelisMenten(points, {
    maxIterations,
    tolerance,
    initialLambda,
  });
  const initial = estimateInitialHill(points, mmFit);
  const observed = points.map((pt) => pt.velocity);

  const solved = dampedGaussNewton({
    initialParams: initial,
    lowerBounds: [0, 0, 0],
    strictLower: [true, true, true],
    maxIterations,
    tolerance,
    initialLambda,
    observed,
    evaluate: ([vmax, kHalf, nHill]) => {
      const predicted = new Array<number>(points.length);
      const jacobian = new Array<number[]>(points.length);
      for (let i = 0; i < points.length; i++) {
        const s = points[i].substrateConcentration;
        if (s <= 0) {
          predicted[i] = 0;
          jacobian[i] = [0, 0, 0];
        } else {
          const logRatio = Math.log(s / kHalf);
          const z = nHill * logRatio;
          const sig = stableSigmoid(z);
          const dSig = sig * (1 - sig);
          predicted[i] = vmax * sig;
          jacobian[i] = [
            sig,
            -(vmax * nHill * dSig) / kHalf,
            vmax * dSig * logRatio,
          ];
        }
      }
      return { predicted, jacobian };
    },
  });

  const [vmax, kHalf, nHill] = solved.params;
  const n = points.length;
  const ssTot = computeTotalSumOfSquares(observed);
  const rSquared =
    ssTot === 0 ? (solved.rss === 0 ? 1 : 0) : 1 - solved.rss / ssTot;
  const adjustedRSquared =
    n > 3 ? 1 - ((1 - rSquared) * (n - 1)) / (n - 3) : rSquared;

  const dof = Math.max(n - 3, 1);
  const s2 = n > 3 ? solved.rss / dof : 0;
  const invDiag = inverseDiagonal(solved.jtj);
  const vmaxStdErr = Math.sqrt(s2 * invDiag[0]);
  const kHalfStdErr = Math.sqrt(s2 * invDiag[1]);
  const nHillStdErr = Math.sqrt(s2 * invDiag[2]);

  let cooperativity: CooperativityRegime = "non-cooperative";
  if (nHill > 1 + cooperativityTolerance) {
    cooperativity = "positive";
  } else if (nHill < 1 - cooperativityTolerance) {
    cooperativity = "negative";
  }

  const kcat =
    options.enzymeConcentration !== undefined
      ? vmax / options.enzymeConcentration
      : null;
  const { aic, bic } = computeInformationCriteria(solved.rss, ssTot, n, 3);

  return {
    vmax,
    kHalf,
    kdApparent: Math.pow(kHalf, nHill),
    nHill,
    cooperativity,
    vmaxStdErr,
    kHalfStdErr,
    nHillStdErr,
    kcat,
    rSquared,
    adjustedRSquared,
    rss: solved.rss,
    rmse: Math.sqrt(solved.rss / n),
    aic,
    bic,
    iterations: solved.iterations,
    converged: solved.converged,
    predicted: solved.predicted,
    residuals: solved.residuals,
  };
}

interface PooledInhibitionPoint {
  s: number;
  inh: number;
  v: number;
}

function isCurveArray(
  input: readonly InhibitionCurve[] | InhibitionDataset,
): input is readonly InhibitionCurve[] {
  return Array.isArray(input);
}

function normalizeInhibitionDataset(
  input: readonly InhibitionCurve[] | InhibitionDataset,
): Map<number, KineticRatePoint[]> {
  const grouped = new Map<number, KineticRatePoint[]>();

  const addCurve = (inh: number, pts: readonly KineticRatePoint[]) => {
    if (!Number.isFinite(inh) || inh < 0) {
      throw new RangeError(
        "classifyInhibitionMode: inhibitorConcentration must be a finite number >= 0.",
      );
    }
    const existing = grouped.get(inh) ?? [];
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (
        !Number.isFinite(pt.substrateConcentration) ||
        pt.substrateConcentration < 0 ||
        !Number.isFinite(pt.velocity) ||
        pt.velocity < 0
      ) {
        throw new RangeError(
          `classifyInhibitionMode: invalid substrateConcentration or velocity at [I]=${inh}.`,
        );
      }
      existing.push(pt);
    }
    grouped.set(inh, existing);
  };

  if (isCurveArray(input)) {
    for (const curve of input) {
      addCurve(curve.inhibitorConcentration, curve.points);
    }
  } else {
    if (!input || !Array.isArray(input.control) || !Array.isArray(input.inhibited)) {
      throw new RangeError(
        "classifyInhibitionMode: dataset must provide control points and inhibited curves.",
      );
    }
    addCurve(0, input.control);
    for (const curve of input.inhibited) {
      if (curve.inhibitorConcentration <= 0) {
        throw new RangeError(
          "classifyInhibitionMode: inhibited curves in dataset.inhibited must have inhibitorConcentration > 0.",
        );
      }
      addCurve(curve.inhibitorConcentration, curve.points);
    }
  }

  const controlPts = grouped.get(0);
  if (!controlPts || controlPts.length < 2) {
    throw new RangeError(
      "classifyInhibitionMode requires an uninhibited control curve ([I] = 0) with at least 2 points.",
    );
  }
  validateRatePoints(controlPts, 2, 2, "classifyInhibitionMode(control)");

  let inhibitedCurveCount = 0;
  let totalPoints = controlPts.length;
  for (const [inh, pts] of grouped.entries()) {
    if (inh > 0) {
      validateRatePoints(pts, 2, 2, `classifyInhibitionMode([I]=${inh})`);
      inhibitedCurveCount++;
      totalPoints += pts.length;
    }
  }
  if (inhibitedCurveCount === 0) {
    throw new RangeError(
      "classifyInhibitionMode requires at least one inhibited curve with [I] > 0.",
    );
  }
  if (totalPoints < 5) {
    throw new RangeError(
      "classifyInhibitionMode requires at least 5 total measurements across control and inhibited curves.",
    );
  }

  return grouped;
}

/**
 * Globally fits all four reversible steady-state enzyme inhibition mechanisms
 * (Competitive, Uncompetitive, Pure Noncompetitive, Mixed) across control + [I] curves
 * via Damped Gauss-Newton and classifies the mechanism by AICc.
 */
export function classifyInhibitionMode(
  input: readonly InhibitionCurve[] | InhibitionDataset,
  options: KineticFitOptions = {},
): InhibitionClassificationResult {
  const grouped = normalizeInhibitionDataset(input);
  const maxIterations = options.maxIterations ?? 300;
  const tolerance = options.tolerance ?? 1e-11;
  const initialLambda = options.initialLambda ?? 1e-3;

  const sortedConcentrations = [...grouped.keys()].sort((a, b) => a - b);
  const apparentCurves: ApparentCurveParameters[] = [];
  const pooled: PooledInhibitionPoint[] = [];

  for (const inh of sortedConcentrations) {
    const pts = grouped.get(inh)!;
    const fit = fitMichaelisMenten(pts, {
      maxIterations,
      tolerance,
      initialLambda,
    });
    apparentCurves.push({
      inhibitorConcentration: inh,
      vmaxApparent: fit.vmax,
      kmApparent: fit.km,
      vmaxOverKmApparent: fit.vmaxOverKm,
      rSquared: fit.rSquared,
    });
    for (const pt of pts) {
      pooled.push({
        s: pt.substrateConcentration,
        inh,
        v: pt.velocity,
      });
    }
  }

  const controlApp = apparentCurves[0];
  const inhibitedApps = apparentCurves.slice(1);
  const observed = pooled.map((pt) => pt.v);
  const n = pooled.length;
  const ssTot = computeTotalSumOfSquares(observed);

  // Estimate initial affinities betaC = 1/Ki and betaU = 1/Ki' from slope & intercept ratios
  let sumBetaC = 0;
  let sumBetaU = 0;
  for (const app of inhibitedApps) {
    const slopeRatio =
      app.kmApparent /
      app.vmaxApparent /
      (controlApp.kmApparent / controlApp.vmaxApparent);
    const interceptRatio = controlApp.vmaxApparent / app.vmaxApparent;
    sumBetaC += Math.max((slopeRatio - 1) / app.inhibitorConcentration, 1e-5 / app.inhibitorConcentration);
    sumBetaU += Math.max((interceptRatio - 1) / app.inhibitorConcentration, 1e-5 / app.inhibitorConcentration);
  }
  const betaCInit = sumBetaC / inhibitedApps.length;
  const betaUInit = sumBetaU / inhibitedApps.length;
  const betaAvgInit = 0.5 * (betaCInit + betaUInit);
  const vmax0 = controlApp.vmaxApparent;
  const km0 = controlApp.kmApparent;

  // 1. Competitive: v = Vmax * S / (Km * (1 + betaC * I) + S)
  const compSol = dampedGaussNewton({
    initialParams: [vmax0, km0, betaCInit],
    lowerBounds: [0, 0, 0],
    strictLower: [true, true, false],
    maxIterations,
    tolerance,
    initialLambda,
    observed,
    evaluate: ([vmax, km, betaC]) => {
      const predicted = new Array<number>(n);
      const jacobian = new Array<number[]>(n);
      for (let i = 0; i < n; i++) {
        const { s, inh } = pooled[i];
        if (s <= 0) {
          predicted[i] = 0;
          jacobian[i] = [0, 0, 0];
        } else {
          const factorC = 1 + betaC * inh;
          const denom = km * factorC + s;
          const denomSq = denom * denom;
          predicted[i] = (vmax * s) / denom;
          jacobian[i] = [
            s / denom,
            -(vmax * s * factorC) / denomSq,
            -(vmax * s * km * inh) / denomSq,
          ];
        }
      }
      return { predicted, jacobian };
    },
  });

  // 2. Uncompetitive: v = Vmax * S / (Km + S * (1 + betaU * I))
  const uncompSol = dampedGaussNewton({
    initialParams: [vmax0, km0, betaUInit],
    lowerBounds: [0, 0, 0],
    strictLower: [true, true, false],
    maxIterations,
    tolerance,
    initialLambda,
    observed,
    evaluate: ([vmax, km, betaU]) => {
      const predicted = new Array<number>(n);
      const jacobian = new Array<number[]>(n);
      for (let i = 0; i < n; i++) {
        const { s, inh } = pooled[i];
        if (s <= 0) {
          predicted[i] = 0;
          jacobian[i] = [0, 0, 0];
        } else {
          const factorU = 1 + betaU * inh;
          const denom = km + s * factorU;
          const denomSq = denom * denom;
          predicted[i] = (vmax * s) / denom;
          jacobian[i] = [
            s / denom,
            -(vmax * s) / denomSq,
            -(vmax * s * s * inh) / denomSq,
          ];
        }
      }
      return { predicted, jacobian };
    },
  });

  // 3. Pure Noncompetitive: v = Vmax * S / ((Km + S) * (1 + beta * I))
  const noncompSol = dampedGaussNewton({
    initialParams: [vmax0, km0, betaAvgInit],
    lowerBounds: [0, 0, 0],
    strictLower: [true, true, false],
    maxIterations,
    tolerance,
    initialLambda,
    observed,
    evaluate: ([vmax, km, beta]) => {
      const predicted = new Array<number>(n);
      const jacobian = new Array<number[]>(n);
      for (let i = 0; i < n; i++) {
        const { s, inh } = pooled[i];
        if (s <= 0) {
          predicted[i] = 0;
          jacobian[i] = [0, 0, 0];
        } else {
          const factor = 1 + beta * inh;
          const denom = (km + s) * factor;
          const denomSq = denom * denom;
          predicted[i] = (vmax * s) / denom;
          jacobian[i] = [
            s / denom,
            -(vmax * s * factor) / denomSq,
            -(vmax * s * (km + s) * inh) / denomSq,
          ];
        }
      }
      return { predicted, jacobian };
    },
  });

  // 4. Mixed: v = Vmax * S / (Km * (1 + betaC * I) + S * (1 + betaU * I))
  // Multi-start from direct replot estimate + converged 3-parameter submodels
  const mixedStarts: Array<[number, number, number, number]> = [
    [vmax0, km0, betaCInit, betaUInit],
    [
      compSol.params[0],
      compSol.params[1],
      compSol.params[2],
      Math.max(compSol.params[2] * 1e-3, 1e-10),
    ],
    [
      uncompSol.params[0],
      uncompSol.params[1],
      Math.max(uncompSol.params[2] * 1e-3, 1e-10),
      uncompSol.params[2],
    ],
    [
      noncompSol.params[0],
      noncompSol.params[1],
      noncompSol.params[2],
      noncompSol.params[2],
    ],
  ];

  const evaluateMixed = ([vmax, km, betaC, betaU]: readonly number[]) => {
    const predicted = new Array<number>(n);
    const jacobian = new Array<number[]>(n);
    for (let i = 0; i < n; i++) {
      const { s, inh } = pooled[i];
      if (s <= 0) {
        predicted[i] = 0;
        jacobian[i] = [0, 0, 0, 0];
      } else {
        const factorC = 1 + betaC * inh;
        const factorU = 1 + betaU * inh;
        const denom = km * factorC + s * factorU;
        const denomSq = denom * denom;
        predicted[i] = (vmax * s) / denom;
        jacobian[i] = [
          s / denom,
          -(vmax * s * factorC) / denomSq,
          -(vmax * s * km * inh) / denomSq,
          -(vmax * s * s * inh) / denomSq,
        ];
      }
    }
    return { predicted, jacobian };
  };

  let bestMixedSol: NonlinearSolverResult | null = null;
  for (const start of mixedStarts) {
    const sol = dampedGaussNewton({
      initialParams: start,
      lowerBounds: [0, 0, 0, 0],
      strictLower: [true, true, false, false],
      maxIterations,
      tolerance,
      initialLambda,
      observed,
      evaluate: evaluateMixed,
    });
    if (!bestMixedSol || sol.rss < bestMixedSol.rss) {
      bestMixedSol = sol;
    }
  }
  const mixedSol = bestMixedSol!;

  const buildModelFit = (
    mode: InhibitionMode,
    parameterCount: 3 | 4,
    sol: NonlinearSolverResult,
    ki: number | null,
    kiPrime: number | null,
    alpha: number | null,
  ): InhibitionModelFit => {
    const rSquared =
      ssTot === 0 ? (sol.rss === 0 ? 1 : 0) : 1 - sol.rss / ssTot;
    const { aic, aicc, bic } = computeInformationCriteria(
      sol.rss,
      ssTot,
      n,
      parameterCount,
    );
    return {
      mode,
      parameterCount,
      vmax: sol.params[0],
      km: sol.params[1],
      ki,
      kiPrime,
      alpha,
      rss: sol.rss,
      rSquared,
      aic,
      aicc,
      bic,
      akaikeWeight: 0,
      converged: sol.converged,
    };
  };

  const compKi = compSol.params[2] > 1e-15 ? 1 / compSol.params[2] : null;
  const uncompKiPrime =
    uncompSol.params[2] > 1e-15 ? 1 / uncompSol.params[2] : null;
  const noncompKi =
    noncompSol.params[2] > 1e-15 ? 1 / noncompSol.params[2] : null;

  const mixedBetaC = mixedSol.params[2];
  const mixedBetaU = mixedSol.params[3];
  const maxBeta = Math.max(mixedBetaC, mixedBetaU, 1e-15);
  const mixedKi = mixedBetaC > 1e-12 * maxBeta ? 1 / mixedBetaC : null;
  const mixedKiPrime = mixedBetaU > 1e-12 * maxBeta ? 1 / mixedBetaU : null;
  const mixedAlpha =
    mixedKi !== null && mixedKiPrime !== null ? mixedKiPrime / mixedKi : null;

  const models: InhibitionModelFit[] = [
    buildModelFit("competitive", 3, compSol, compKi, null, null),
    buildModelFit("uncompetitive", 3, uncompSol, null, uncompKiPrime, null),
    buildModelFit(
      "noncompetitive",
      3,
      noncompSol,
      noncompKi,
      noncompKi,
      noncompKi !== null ? 1 : null,
    ),
    buildModelFit("mixed", 4, mixedSol, mixedKi, mixedKiPrime, mixedAlpha),
  ];

  models.sort((a, b) => a.aicc - b.aicc);

  const minAicc = models[0].aicc;
  let weightSum = 0;
  const rawWeights = models.map((m) => {
    const w = Math.exp(-0.5 * (m.aicc - minAicc));
    weightSum += w;
    return w;
  });
  for (let i = 0; i < models.length; i++) {
    models[i].akaikeWeight = weightSum > 0 ? rawWeights[i] / weightSum : 0.25;
  }

  const bestThreeParam = models.find((m) => m.parameterCount === 3)!;
  const mixedFit = models.find((m) => m.mode === "mixed")!;
  const varianceFloor = 1e-18 * Math.max(ssTot / n, 1e-30);
  const rss3 = Math.max(bestThreeParam.rss, n * varianceFloor);
  const rss4 = Math.max(mixedFit.rss, n * varianceFloor);
  const dof4 = Math.max(n - 4, 1);
  const extraSumOfSquaresF =
    rss3 > rss4 ? ((rss3 - rss4) / 1) / (rss4 / dof4) : 0;

  const maxInhApp = inhibitedApps[inhibitedApps.length - 1];
  const vmaxRatioAtMaxInhibitor =
    maxInhApp.vmaxApparent / controlApp.vmaxApparent;
  const kmRatioAtMaxInhibitor = maxInhApp.kmApparent / controlApp.kmApparent;

  const winner = models[0];
  const modeSummaries: Record<InhibitionMode, string> = {
    competitive:
      "Competitive inhibition: inhibitor binds free enzyme E exclusively (Vmax invariant, Km_app increases linearly with [I]).",
    uncompetitive:
      "Uncompetitive inhibition: inhibitor binds ES complex exclusively (both Vmax_app and Km_app decrease proportionally, keeping Vmax/Km constant).",
    noncompetitive:
      "Pure noncompetitive inhibition: inhibitor binds E and ES with equal affinity Ki = Ki' (alpha = 1; Vmax_app decreases while Km remains invariant).",
    mixed:
      "Mixed inhibition: inhibitor binds both free enzyme E (Ki) and ES complex (Ki' = alpha * Ki) with distinct affinities (alpha != 1).",
  };

  return {
    mode: winner.mode,
    vmax: winner.vmax,
    km: winner.km,
    ki: winner.ki,
    kiPrime: winner.kiPrime,
    alpha: winner.alpha,
    rSquared: winner.rSquared,
    aic: winner.aic,
    aicc: winner.aicc,
    bic: winner.bic,
    apparentCurves,
    modelRankings: models,
    diagnostics: {
      vmaxRatioAtMaxInhibitor,
      kmRatioAtMaxInhibitor,
      extraSumOfSquaresF,
      summary: modeSummaries[winner.mode],
    },
  };
}
