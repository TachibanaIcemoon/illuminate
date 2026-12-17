/**
 * Dose-Response 4-Parameter Logistic Hill (4PL) IC50/EC50 Fitter,
 * Cheng-Prusoff Ki Converter & Chou-Talalay Combination Index (CI) Engine.
 *
 * Pure deterministic TypeScript scientific engine with damped Gauss-Newton
 * (Levenberg-Marquardt) non-linear least-squares optimization and publication-ready
 * semi-log <svg> curve rendering.
 */

export interface DoseResponsePoint {
  /** Drug / ligand concentration (>= 0; 0 represents vehicle / blank control). */
  concentration: number;
  /** Measured biological response (e.g. % viability, % inhibition, RFU, OD). */
  response: number;
}

export interface FourParameterLogisticParams {
  /** Lower asymptote (minimum plateau of the sigmoid). */
  bottom: number;
  /** Upper asymptote (maximum plateau of the sigmoid). */
  top: number;
  /** Inflection midpoint concentration (relative IC50 or EC50, > 0). */
  ic50: number;
  /**
   * Signed Hill slope (steepness & direction):
   * - `< 0` for decreasing curves (e.g., % activity or % cell viability inhibition)
   * - `> 0` for increasing curves (e.g., agonist activation or % inhibition)
   */
  hillSlope: number;
}

export interface Fit4PlOptions {
  /** Maximum damped Gauss-Newton iterations per seed (default: 200). */
  maxIterations?: number;
  /** Parameter step convergence tolerance (default: 1e-10). */
  tolerance?: number;
  /** Initial Marquardt damping factor lambda (default: 1e-2). */
  initialDamping?: number;
  /** Maximum allowed |hillSlope| to prevent degenerate step singularities (default: 20). */
  maxAbsHillSlope?: number;
  /** Target response value for absolute IC50/EC50 calculation (default: 50). */
  absoluteTargetResponse?: number;
}

export interface ParameterStandardErrors {
  bottom: number;
  top: number;
  log10Ic50: number;
  hillSlope: number;
}

export interface DoseResponse4PlFitResult extends FourParameterLogisticParams {
  /** Alias for `ic50` (half-maximal effective concentration). */
  ec50: number;
  /** Base-10 logarithm of `ic50`. */
  log10Ic50: number;
  /** Unsigned Hill cooperativity coefficient `|hillSlope|` (> 0). */
  hillCoefficient: number;
  /** Monotonic direction of response with increasing concentration. */
  direction: 'decreasing' | 'increasing' | 'flat';
  /** Concentration at `absoluteTargetResponse` (default 50), or `null` if outside `(bottom, top)`. */
  absoluteIc50: number | null;
  /** Coefficient of determination R^2 in (-inf, 1]. */
  rSquared: number;
  /** Sum of squared errors. */
  sse: number;
  /** Root-mean-square error. */
  rmse: number;
  /** Degrees-of-freedom adjusted residual standard error (n > 4). */
  residualStdError: number;
  /** Approximate asymptotic standard errors from (J^T J)^(-1), or `null` if singular / n <= 4. */
  standardErrors: ParameterStandardErrors | null;
  /** Iterations executed on the winning optimization trajectory. */
  iterations: number;
  /** Whether the solver met convergence criteria within `maxIterations`. */
  converged: boolean;
  /** Model predictions corresponding to each input point. */
  fittedValues: number[];
  /** Residuals `y_i - yHat_i` corresponding to each input point. */
  residuals: number[];
}

export type InhibitionMechanism =
  | 'competitive'
  | 'uncompetitive'
  | 'noncompetitive'
  | 'mixed';

export interface ChengPrusoffInput {
  /** Measured half-maximal inhibitory concentration IC50 (> 0). */
  ic50: number;
  /** Substrate (or radioligand) concentration [S] (>= 0; must be > 0 for uncompetitive). */
  substrateConcentration: number;
  /** Michaelis constant Km (or radioligand dissociation constant Kd, > 0). */
  km: number;
  /** Enzyme inhibition mechanism (default: `'competitive'`). */
  mechanism?: InhibitionMechanism;
  /** Mixed-inhibition cooperativity factor alpha = Ki' / Ki (> 0, required when mechanism is `'mixed'`). */
  alpha?: number;
}

export interface ChengPrusoffResult {
  /** Intrinsic inhibitor dissociation constant Ki (in same concentration units as `ic50`). */
  ki: number;
  /** Enzyme-substrate complex dissociation constant Ki' (null for pure competitive). */
  kiPrime: number | null;
  /** Inhibition mechanism applied. */
  mechanism: InhibitionMechanism;
  /** Ratio `ic50 / ki` (Cheng-Prusoff shift factor). */
  ic50ToKiRatio: number;
  /** Fractional substrate occupancy `[S] / (Km + [S])`. */
  substrateOccupancyFraction: number;
}

export interface MedianEffectPoint {
  /** Drug dose D (> 0). */
  dose: number;
  /** Fraction affected fa strictly in (0, 1), e.g., 0.50 for 50% inhibition. */
  fractionAffected: number;
}

export interface SingleDrugMedianEffectParams {
  /** Median-effect dose Dm (potency, e.g., IC50 or ED50, > 0). */
  dm: number;
  /** Median-effect kinetic order / sigmoidicity slope m (> 0). */
  m: number;
}

export interface MedianEffectFitResult extends SingleDrugMedianEffectParams {
  /** Linear correlation coefficient r of the median-effect plot log10(fa/fu) vs log10(D). */
  r: number;
  /** Coefficient of determination r^2 of the median-effect plot. */
  rSquared: number;
  /** Linear slope (= m). */
  slope: number;
  /** y-intercept (= -m * log10(Dm)). */
  intercept: number;
}

export type SynergyInteraction = 'synergy' | 'additive' | 'antagonism';

export type ChouExclusivity = 'mutually-exclusive' | 'mutually-non-exclusive';

export interface ChouTalalayCiInput {
  /** Median-effect parameters (Dm1, m1) of drug 1 alone. */
  drug1: SingleDrugMedianEffectParams;
  /** Median-effect parameters (Dm2, m2) of drug 2 alone. */
  drug2: SingleDrugMedianEffectParams;
  /** Dose D1 of drug 1 in the combination (>= 0, D1 + D2 > 0). */
  dose1: number;
  /** Dose D2 of drug 2 in the combination (>= 0, D1 + D2 > 0). */
  dose2: number;
  /** Observed fraction affected fa of the combination strictly in (0, 1). */
  fractionAffected: number;
  /** Mechanistic exclusivity assumption (default: `'mutually-exclusive'`). */
  exclusivity?: ChouExclusivity;
  /** Symmetric tolerance around CI = 1.0 for `'additive'` classification (default: 1e-6). */
  additiveTolerance?: number;
}

export interface ChouTalalayCiResult {
  /** Chou-Talalay Combination Index: `< 1` synergy, `= 1` additive, `> 1` antagonism. */
  ci: number;
  /** Primary qualitative classification (`synergy` | `additive` | `antagonism`). */
  interaction: SynergyInteraction;
  /** Semi-quantitative 11-tier Chou (2006) pharmacological grade description. */
  chouGrade: string;
  /** Isoeffective dose (Dx)1 of drug 1 alone required to produce `fractionAffected`. */
  dx1: number;
  /** Isoeffective dose (Dx)2 of drug 2 alone required to produce `fractionAffected`. */
  dx2: number;
  /** Dose-Reduction Index DRI1 = (Dx)1 / D1 (`Infinity` when D1 === 0). */
  dri1: number;
  /** Dose-Reduction Index DRI2 = (Dx)2 / D2 (`Infinity` when D2 === 0). */
  dri2: number;
  /** Echoed fraction affected fa. */
  fractionAffected: number;
  /** Echoed exclusivity mode. */
  exclusivity: ChouExclusivity;
}

export interface DoseResponseSvgSeries {
  /** Legend label for this curve. */
  label: string;
  /** Fitted 4PL parameters (or full fit result). */
  fit: FourParameterLogisticParams & { rSquared?: number };
  /** Optional raw experimental points to scatter-plot alongside the curve. */
  points?: readonly DoseResponsePoint[];
  /** Optional CSS/SVG stroke & marker color. */
  color?: string;
}

export interface DoseResponseSvgOptions {
  /** SVG viewport width in px (default: 680). */
  width?: number;
  /** SVG viewport height in px (default: 440). */
  height?: number;
  /** Plot title (default: `'4PL Dose-Response Curve'`). */
  title?: string;
  /** Horizontal axis label (default: `'Concentration'`). */
  xAxisLabel?: string;
  /** Concentration unit suffix such as `'nM'` or `'uM'` (default: `''`). */
  concentrationUnit?: string;
  /** Vertical axis label (default: `'Response'`). */
  yAxisLabel?: string;
  /** Whether to draw dashed IC50/EC50 drop lines (default: `true`). */
  showIc50DropLine?: boolean;
  /** Number of sampled curve points per series (default: 140). */
  curveSamples?: number;
}

const DEFAULT_PALETTE = [
  '#2563eb',
  '#dc2626',
  '#059669',
  '#7c3aed',
  '#d97706',
  '#0891b2',
] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sigmoidFromLogExponent(u: number): number {
  if (u > 500) return 0;
  if (u < -500) return 1;
  return 1 / (1 + Math.exp(u));
}

/**
 * Evaluates the 4-Parameter Logistic Hill (4PL) equation:
 *   `Y(x) = bottom + (top - bottom) / (1 + (ic50 / x)^hillSlope)`
 *         `= bottom + (top - bottom) / (1 + (x / ic50)^(-hillSlope))`
 */
export function evaluate4Pl(
  concentration: number,
  params: FourParameterLogisticParams
): number {
  const { bottom, top, ic50, hillSlope } = params;
  if (!Number.isFinite(concentration) || concentration < 0) {
    throw new Error(`Concentration must be a finite number >= 0 (received ${concentration}).`);
  }
  if (!Number.isFinite(ic50) || ic50 <= 0) {
    throw new Error(`ic50 must be a finite number > 0 (received ${ic50}).`);
  }
  if (!Number.isFinite(bottom) || !Number.isFinite(top) || !Number.isFinite(hillSlope)) {
    throw new Error('4PL parameters (bottom, top, hillSlope) must be finite numbers.');
  }

  if (concentration === 0) {
    if (hillSlope < 0) return top;
    if (hillSlope > 0) return bottom;
    return 0.5 * (bottom + top);
  }

  if (hillSlope === 0) {
    return 0.5 * (bottom + top);
  }

  const u = hillSlope * Math.log(ic50 / concentration);
  const s = sigmoidFromLogExponent(u);
  return bottom + (top - bottom) * s;
}

/**
 * Analytically inverts the 4PL curve to find the concentration `x` producing `targetResponse`.
 * Returns `null` if `targetResponse` does not lie strictly between `bottom` and `top`, or if `hillSlope === 0`.
 */
export function invertDoseResponse4Pl(
  targetResponse: number,
  params: FourParameterLogisticParams
): number | null {
  const { bottom, top, ic50, hillSlope } = params;
  if (!Number.isFinite(targetResponse) || !Number.isFinite(ic50) || ic50 <= 0) {
    return null;
  }
  const span = top - bottom;
  if (!Number.isFinite(span) || Math.abs(span) < 1e-15 || Math.abs(hillSlope) < 1e-15) {
    return null;
  }
  const p = (targetResponse - bottom) / span;
  if (p <= 0 || p >= 1) {
    return null;
  }
  const logRatio = Math.log(p / (1 - p)) / hillSlope;
  if (Math.abs(logRatio) > 650) {
    return null;
  }
  const x = ic50 * Math.exp(logRatio);
  return Number.isFinite(x) && x > 0 ? x : null;
}

/**
 * Solves a 4x4 linear system `A * x = b` via Gaussian elimination with partial pivoting.
 * Returns `null` if the matrix is numerically singular.
 */
function solveLinear4x4(
  matrix: readonly [
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number],
  ],
  rhs: readonly [number, number, number, number]
): [number, number, number, number] | null {
  const aug: number[][] = [
    [matrix[0][0], matrix[0][1], matrix[0][2], matrix[0][3], rhs[0]],
    [matrix[1][0], matrix[1][1], matrix[1][2], matrix[1][3], rhs[1]],
    [matrix[2][0], matrix[2][1], matrix[2][2], matrix[2][3], rhs[2]],
    [matrix[3][0], matrix[3][1], matrix[3][2], matrix[3][3], rhs[3]],
  ];

  for (let col = 0; col < 4; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let row = col + 1; row < 4; row++) {
      const candidate = Math.abs(aug[row][col]);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(maxAbs) || maxAbs < 1e-18) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let row = col + 1; row < 4; row++) {
      const factor = aug[row][col] / pivot;
      aug[row][col] = 0;
      for (let k = col + 1; k <= 4; k++) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  const sol: [number, number, number, number] = [0, 0, 0, 0];
  for (let row = 3; row >= 0; row--) {
    let sum = aug[row][4];
    for (let col = row + 1; col < 4; col++) {
      sum -= aug[row][col] * sol[col];
    }
    const val = sum / aug[row][row];
    if (!Number.isFinite(val)) {
      return null;
    }
    sol[row] = val;
  }
  return sol;
}

/**
 * Inverts a symmetric 4x4 matrix by solving `A * X = I` column-by-column.
 */
function invertMatrix4x4(
  matrix: readonly [
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number],
  ]
): number[][] | null {
  const unitVectors: Array<[number, number, number, number]> = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  const cols: Array<[number, number, number, number]> = [];
  for (const e of unitVectors) {
    const col = solveLinear4x4(matrix, e);
    if (!col) return null;
    cols.push(col);
  }
  return [
    [cols[0][0], cols[1][0], cols[2][0], cols[3][0]],
    [cols[0][1], cols[1][1], cols[2][1], cols[3][1]],
    [cols[0][2], cols[1][2], cols[2][2], cols[3][2]],
    [cols[0][3], cols[1][3], cols[2][3], cols[3][3]],
  ];
}

interface InternalTheta {
  bottom: number;
  top: number;
  /** Natural log of IC50: `gamma = ln(ic50)`. */
  gamma: number;
  hillSlope: number;
}

function evaluateThetaAndSse(
  points: readonly DoseResponsePoint[],
  lnX: readonly number[],
  theta: InternalTheta
): { sse: number; predictions: number[] } {
  const predictions = new Array<number>(points.length);
  let sse = 0;
  const span = theta.top - theta.bottom;

  for (let i = 0; i < points.length; i++) {
    let pred: number;
    if (points[i].concentration === 0) {
      pred =
        theta.hillSlope < 0
          ? theta.top
          : theta.hillSlope > 0
            ? theta.bottom
            : 0.5 * (theta.bottom + theta.top);
    } else {
      const u = theta.hillSlope * (theta.gamma - lnX[i]);
      const s = sigmoidFromLogExponent(u);
      pred = theta.bottom + span * s;
    }
    predictions[i] = pred;
    const r = points[i].response - pred;
    sse += r * r;
  }

  return { sse, predictions };
}

function buildInitialSeeds(
  points: readonly DoseResponsePoint[],
  minLnX: number,
  maxLnX: number,
  maxAbsHillSlope: number
): InternalTheta[] {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const pt of points) {
    if (pt.response < yMin) yMin = pt.response;
    if (pt.response > yMax) yMax = pt.response;
  }
  const ySpan = Math.max(yMax - yMin, 1e-6);

  // Group by distinct concentrations to estimate direction and 50%-crossing midpoint
  const grouped = new Map<number, { sum: number; count: number }>();
  for (const pt of points) {
    const prev = grouped.get(pt.concentration);
    if (prev) {
      prev.sum += pt.response;
      prev.count += 1;
    } else {
      grouped.set(pt.concentration, { sum: pt.response, count: 1 });
    }
  }
  const sortedDoseMeans = Array.from(grouped.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([conc, acc]) => ({ conc, meanY: acc.sum / acc.count }));

  const lowCount = Math.max(1, Math.floor(sortedDoseMeans.length / 3));
  let lowMean = 0;
  let highMean = 0;
  for (let i = 0; i < lowCount; i++) {
    lowMean += sortedDoseMeans[i].meanY;
    highMean += sortedDoseMeans[sortedDoseMeans.length - 1 - i].meanY;
  }
  lowMean /= lowCount;
  highMean /= lowCount;
  const dirSign = highMean >= lowMean ? 1 : -1;

  // Estimate midpoint gamma from positive doses crossing yMid
  const yMid = 0.5 * (yMin + yMax);
  const posDoseMeans = sortedDoseMeans.filter((d) => d.conc > 0);
  let crossingGamma = 0.5 * (minLnX + maxLnX);
  for (let i = 0; i < posDoseMeans.length - 1; i++) {
    const y1 = posDoseMeans[i].meanY - yMid;
    const y2 = posDoseMeans[i + 1].meanY - yMid;
    if (y1 === 0) {
      crossingGamma = Math.log(posDoseMeans[i].conc);
      break;
    }
    if ((y1 < 0 && y2 >= 0) || (y1 > 0 && y2 <= 0)) {
      const frac = Math.abs(y1) / (Math.abs(y1) + Math.abs(y2));
      const ln1 = Math.log(posDoseMeans[i].conc);
      const ln2 = Math.log(posDoseMeans[i + 1].conc);
      crossingGamma = ln1 + frac * (ln2 - ln1);
      break;
    }
  }

  const seeds: InternalTheta[] = [];

  // Seed 1: Logit OLS regression ln((1 - p) / p) = h * gamma - h * ln(x)
  const paddedBottom = yMin - 0.02 * ySpan;
  const paddedTop = yMax + 0.02 * ySpan;
  const paddedSpan = paddedTop - paddedBottom;
  let sumT = 0;
  let sumZ = 0;
  let sumTT = 0;
  let sumTZ = 0;
  let nLogit = 0;
  for (const pt of points) {
    if (pt.concentration <= 0) continue;
    const p = clamp((pt.response - paddedBottom) / paddedSpan, 0.02, 0.98);
    const t = Math.log(pt.concentration);
    const z = Math.log((1 - p) / p);
    sumT += t;
    sumZ += z;
    sumTT += t * t;
    sumTZ += t * z;
    nLogit += 1;
  }
  if (nLogit >= 2) {
    const denom = nLogit * sumTT - sumT * sumT;
    if (Math.abs(denom) > 1e-12) {
      const slopeB = (nLogit * sumTZ - sumT * sumZ) / denom;
      const interceptA = (sumZ - slopeB * sumT) / nLogit;
      if (Math.abs(slopeB) > 0.05) {
        const h0 = clamp(-slopeB, -maxAbsHillSlope, maxAbsHillSlope);
        const gammaSpan = Math.max(maxLnX - minLnX, 1);
        const g0 = clamp(
          -interceptA / slopeB,
          minLnX - 2 * gammaSpan,
          maxLnX + 2 * gammaSpan
        );
        seeds.push({
          bottom: yMin,
          top: yMax,
          gamma: g0,
          hillSlope: h0,
        });
      }
    }
  }

  // Deterministic multi-slope & bidirectional seeds
  seeds.push(
    { bottom: yMin, top: yMax, gamma: crossingGamma, hillSlope: dirSign * 1.0 },
    { bottom: yMin, top: yMax, gamma: crossingGamma, hillSlope: dirSign * 2.2 },
    { bottom: yMin, top: yMax, gamma: crossingGamma, hillSlope: dirSign * 0.5 },
    {
      bottom: yMin,
      top: yMax,
      gamma: 0.5 * (minLnX + maxLnX),
      hillSlope: -dirSign * 1.0,
    }
  );

  return seeds;
}

interface TrajectoryOutcome {
  theta: InternalTheta;
  sse: number;
  iterations: number;
  converged: boolean;
  jtj: [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
  ];
}

function computeNormalEquations(
  points: readonly DoseResponsePoint[],
  lnX: readonly number[],
  theta: InternalTheta
): {
  jtj: [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
  ];
  jtr: [number, number, number, number];
} {
  const jtj: [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
  ] = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  const jtr: [number, number, number, number] = [0, 0, 0, 0];
  const span = theta.top - theta.bottom;

  for (let i = 0; i < points.length; i++) {
    let j0: number;
    let j1: number;
    let j2: number;
    let j3: number;
    let pred: number;

    if (points[i].concentration === 0) {
      if (theta.hillSlope < 0) {
        pred = theta.top;
        j0 = 0;
        j1 = 1;
      } else if (theta.hillSlope > 0) {
        pred = theta.bottom;
        j0 = 1;
        j1 = 0;
      } else {
        pred = 0.5 * (theta.bottom + theta.top);
        j0 = 0.5;
        j1 = 0.5;
      }
      j2 = 0;
      j3 = 0;
    } else {
      const diffLn = theta.gamma - lnX[i];
      const u = theta.hillSlope * diffLn;
      const s = sigmoidFromLogExponent(u);
      const oneMinusS = 1 - s;
      const dsDu = -s * oneMinusS;
      pred = theta.bottom + span * s;
      j0 = oneMinusS;
      j1 = s;
      j2 = span * dsDu * theta.hillSlope;
      j3 = span * dsDu * diffLn;
    }

    const r = points[i].response - pred;
    const row = [j0, j1, j2, j3];
    for (let a = 0; a < 4; a++) {
      jtr[a] += row[a] * r;
      for (let b = a; b < 4; b++) {
        jtj[a][b] += row[a] * row[b];
      }
    }
  }

  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < a; b++) {
      jtj[a][b] = jtj[b][a];
    }
  }

  return { jtj, jtr };
}

function runDampedGaussNewton(
  points: readonly DoseResponsePoint[],
  lnX: readonly number[],
  initialSeed: InternalTheta,
  minGamma: number,
  maxGamma: number,
  maxAbsHillSlope: number,
  maxIterations: number,
  tolerance: number,
  initialDamping: number
): TrajectoryOutcome {
  let theta: InternalTheta = { ...initialSeed };
  let { sse } = evaluateThetaAndSse(points, lnX, theta);
  let lambda = initialDamping;
  let converged = false;
  let iter = 0;

  while (iter < maxIterations) {
    iter += 1;
    const { jtj, jtr } = computeNormalEquations(points, lnX, theta);

    const gradInf = Math.max(
      Math.abs(jtr[0]),
      Math.abs(jtr[1]),
      Math.abs(jtr[2]),
      Math.abs(jtr[3])
    );
    if (gradInf < tolerance * 1e-2) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    while (lambda <= 1e12) {
      const damped: [
        [number, number, number, number],
        [number, number, number, number],
        [number, number, number, number],
        [number, number, number, number],
      ] = [
        [...jtj[0]],
        [...jtj[1]],
        [...jtj[2]],
        [...jtj[3]],
      ];
      for (let d = 0; d < 4; d++) {
        damped[d][d] += lambda * (Math.max(jtj[d][d], 1e-6) + 1);
      }

      const delta = solveLinear4x4(damped, jtr);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      // Limit maximum single-iteration jump in nonlinear log-IC50 and Hill slope
      const dGamma = clamp(delta[2], -3.0, 3.0);
      const dHill = clamp(delta[3], -3.0, 3.0);

      let candBottom = theta.bottom + delta[0];
      let candTop = theta.top + delta[1];
      const candGamma = clamp(theta.gamma + dGamma, minGamma, maxGamma);
      let candHill = clamp(
        theta.hillSlope + dHill,
        -maxAbsHillSlope,
        maxAbsHillSlope
      );
      if (Math.abs(candHill) < 0.02) {
        candHill = (candHill >= 0 ? 1 : -1) * 0.02;
      }

      // Canonical symmetry invariance: ensure bottom <= top without changing curve
      if (candBottom > candTop) {
        const tmp = candBottom;
        candBottom = candTop;
        candTop = tmp;
        candHill = -candHill;
      }

      const candidate: InternalTheta = {
        bottom: candBottom,
        top: candTop,
        gamma: candGamma,
        hillSlope: candHill,
      };

      const candEval = evaluateThetaAndSse(points, lnX, candidate);
      if (candEval.sse < sse) {
        const actualStepInf = Math.max(
          Math.abs(candidate.bottom - theta.bottom),
          Math.abs(candidate.top - theta.top),
          Math.abs(candidate.gamma - theta.gamma),
          Math.abs(candidate.hillSlope - theta.hillSlope)
        );
        const relImprovement = (sse - candEval.sse) / Math.max(sse, 1e-15);
        theta = candidate;
        sse = candEval.sse;
        lambda = Math.max(lambda / 3, 1e-12);
        stepAccepted = true;

        if (actualStepInf < tolerance || relImprovement < 1e-14) {
          converged = true;
        }
        break;
      }

      lambda *= 5;
    }

    if (converged || !stepAccepted) {
      if (!stepAccepted && gradInf < 1e-5) {
        converged = true;
      }
      break;
    }
  }

  // Canonicalize final parameter order so bottom <= top
  if (theta.bottom > theta.top) {
    theta = {
      bottom: theta.top,
      top: theta.bottom,
      gamma: theta.gamma,
      hillSlope: -theta.hillSlope,
    };
  }

  const finalNormal = computeNormalEquations(points, lnX, theta);
  return {
    theta,
    sse,
    iterations: iter,
    converged,
    jtj: finalNormal.jtj,
  };
}

/**
 * Fits a 4-Parameter Logistic Hill (4PL) dose-response curve using multi-start
 * damped Gauss-Newton (Levenberg-Marquardt) non-linear least squares.
 */
export function fitDoseResponse4Pl(
  points: readonly DoseResponsePoint[],
  options: Fit4PlOptions = {}
): DoseResponse4PlFitResult {
  if (!Array.isArray(points) || points.length < 4) {
    throw new Error(
      `fitDoseResponse4Pl requires at least 4 data points (received ${points?.length ?? 0}).`
    );
  }

  const distinctPositive = new Set<number>();
  const lnX = new Array<number>(points.length);
  let minLnX = Infinity;
  let maxLnX = -Infinity;
  let sumY = 0;

  for (let i = 0; i < points.length; i++) {
    const { concentration, response } = points[i];
    if (!Number.isFinite(concentration) || concentration < 0) {
      throw new Error(
        `Invalid concentration at index ${i}: must be finite and >= 0 (received ${concentration}).`
      );
    }
    if (!Number.isFinite(response)) {
      throw new Error(
        `Invalid response at index ${i}: must be a finite number (received ${response}).`
      );
    }
    sumY += response;
    if (concentration > 0) {
      distinctPositive.add(concentration);
      const lx = Math.log(concentration);
      lnX[i] = lx;
      if (lx < minLnX) minLnX = lx;
      if (lx > maxLnX) maxLnX = lx;
    } else {
      lnX[i] = Number.NEGATIVE_INFINITY;
    }
  }

  if (distinctPositive.size < 3) {
    throw new Error(
      `fitDoseResponse4Pl requires at least 3 distinct positive concentrations (found ${distinctPositive.size}).`
    );
  }

  const maxIterations = options.maxIterations ?? 200;
  const tolerance = options.tolerance ?? 1e-10;
  const initialDamping = options.initialDamping ?? 1e-2;
  const maxAbsHillSlope = options.maxAbsHillSlope ?? 20;
  const absoluteTargetResponse = options.absoluteTargetResponse ?? 50;

  const meanY = sumY / points.length;
  let sst = 0;
  for (const pt of points) {
    const dy = pt.response - meanY;
    sst += dy * dy;
  }

  // Degenerate flat response case
  if (sst < 1e-24) {
    const midIc50 = Math.exp(0.5 * (minLnX + maxLnX));
    return {
      bottom: meanY,
      top: meanY,
      ic50: midIc50,
      ec50: midIc50,
      log10Ic50: Math.log10(midIc50),
      hillSlope: 0,
      hillCoefficient: 0,
      direction: 'flat',
      absoluteIc50: null,
      rSquared: 1,
      sse: 0,
      rmse: 0,
      residualStdError: 0,
      standardErrors: null,
      iterations: 0,
      converged: true,
      fittedValues: points.map(() => meanY),
      residuals: points.map(() => 0),
    };
  }

  const lnSpan = Math.max(maxLnX - minLnX, 1);
  const minGamma = minLnX - 2.5 * lnSpan - 5;
  const maxGamma = maxLnX + 2.5 * lnSpan + 5;

  const seeds = buildInitialSeeds(points, minLnX, maxLnX, maxAbsHillSlope);
  let best: TrajectoryOutcome | null = null;
  for (const seed of seeds) {
    const outcome = runDampedGaussNewton(
      points,
      lnX,
      seed,
      minGamma,
      maxGamma,
      maxAbsHillSlope,
      maxIterations,
      tolerance,
      initialDamping
    );
    if (!best || outcome.sse < best.sse) {
      best = outcome;
    }
  }

  if (!best) {
    throw new Error('Failed to initialize 4PL damped Gauss-Newton solver.');
  }

  const { theta, sse, iterations, converged, jtj } = best;
  const ic50 = Math.exp(theta.gamma);
  const log10Ic50 = theta.gamma / Math.LN10;
  const params: FourParameterLogisticParams = {
    bottom: theta.bottom,
    top: theta.top,
    ic50,
    hillSlope: theta.hillSlope,
  };

  const fittedValues = points.map((pt) => evaluate4Pl(pt.concentration, params));
  const residuals = points.map((pt, idx) => pt.response - fittedValues[idx]);
  const rSquared = 1 - sse / sst;
  const rmse = Math.sqrt(sse / points.length);
  const dof = points.length - 4;
  const residualStdError = dof > 0 ? Math.sqrt(sse / dof) : rmse;

  let standardErrors: ParameterStandardErrors | null = null;
  if (dof > 0) {
    const invJtj = invertMatrix4x4(jtj);
    if (invJtj) {
      const s2 = sse / dof;
      if (
        invJtj[0][0] >= 0 &&
        invJtj[1][1] >= 0 &&
        invJtj[2][2] >= 0 &&
        invJtj[3][3] >= 0
      ) {
        standardErrors = {
          bottom: Math.sqrt(s2 * invJtj[0][0]),
          top: Math.sqrt(s2 * invJtj[1][1]),
          // gamma = ln(ic50) = ln(10) * log10(ic50) => SE(log10Ic50) = SE(gamma) / ln(10)
          log10Ic50: Math.sqrt(s2 * invJtj[2][2]) / Math.LN10,
          hillSlope: Math.sqrt(s2 * invJtj[3][3]),
        };
      }
    }
  }

  const direction: 'decreasing' | 'increasing' | 'flat' =
    Math.abs(theta.top - theta.bottom) < 1e-12 || Math.abs(theta.hillSlope) < 1e-12
      ? 'flat'
      : theta.hillSlope < 0
        ? 'decreasing'
        : 'increasing';

  return {
    bottom: theta.bottom,
    top: theta.top,
    ic50,
    ec50: ic50,
    log10Ic50,
    hillSlope: theta.hillSlope,
    hillCoefficient: Math.abs(theta.hillSlope),
    direction,
    absoluteIc50: invertDoseResponse4Pl(absoluteTargetResponse, params),
    rSquared,
    sse,
    rmse,
    residualStdError,
    standardErrors,
    iterations,
    converged,
    fittedValues,
    residuals,
  };
}

/**
 * Computes the intrinsic enzyme inhibition constant `Ki` from measured `IC50`,
 * substrate concentration `[S]`, and Michaelis constant `Km` using the
 * Cheng-Prusoff (1973) equations:
 *
 * - Competitive:    `Ki = IC50 / (1 + [S] / Km)`
 * - Uncompetitive:  `Ki = IC50 / (1 + Km / [S])`
 * - Noncompetitive: `Ki = IC50` (when `Ki === Ki'`)
 * - Mixed:          `Ki = IC50 * (1 + [S] / Km) / (1 + [S] / (alpha * Km))`
 *                   Wait: let's verify mixed algebra:
 *                   `Km * IC50 / Ki + [S] * IC50 / (alpha * Ki) = Km + [S]`
 *                   `=> IC50 / Ki * (Km + [S] / alpha) = Km + [S]`
 *                   `=> Ki = IC50 * (Km + [S] / alpha) / (Km + [S])`!
 */
export function computeChengPrusoffKi(input: ChengPrusoffInput): ChengPrusoffResult {
  const { ic50, substrateConcentration, km, mechanism = 'competitive', alpha } = input;

  if (!Number.isFinite(ic50) || ic50 <= 0) {
    throw new Error(`ic50 must be a finite number > 0 (received ${ic50}).`);
  }
  if (!Number.isFinite(km) || km <= 0) {
    throw new Error(`km must be a finite number > 0 (received ${km}).`);
  }
  if (!Number.isFinite(substrateConcentration) || substrateConcentration < 0) {
    throw new Error(
      `substrateConcentration must be a finite number >= 0 (received ${substrateConcentration}).`
    );
  }

  const substrateOccupancyFraction = substrateConcentration / (km + substrateConcentration);

  switch (mechanism) {
    case 'competitive': {
      const factor = 1 + substrateConcentration / km;
      const ki = ic50 / factor;
      return {
        ki,
        kiPrime: null,
        mechanism,
        ic50ToKiRatio: factor,
        substrateOccupancyFraction,
      };
    }
    case 'uncompetitive': {
      if (substrateConcentration <= 0) {
        throw new Error(
          'Uncompetitive Cheng-Prusoff Ki requires substrateConcentration > 0.'
        );
      }
      const factor = 1 + km / substrateConcentration;
      const ki = ic50 / factor;
      return {
        ki,
        kiPrime: ki,
        mechanism,
        ic50ToKiRatio: factor,
        substrateOccupancyFraction,
      };
    }
    case 'noncompetitive': {
      return {
        ki: ic50,
        kiPrime: ic50,
        mechanism,
        ic50ToKiRatio: 1,
        substrateOccupancyFraction,
      };
    }
    case 'mixed': {
      if (alpha === undefined || !Number.isFinite(alpha) || alpha <= 0) {
        throw new Error(
          `Mixed inhibition Cheng-Prusoff Ki requires alpha > 0 (received ${alpha}).`
        );
      }
      // v(IC50) = 0.5 * v(0) => Km*(IC50/Ki) + [S]*(IC50/(alpha*Ki)) = Km + [S]
      // => Ki = IC50 * (Km + [S]/alpha) / (Km + [S])
      const ki = (ic50 * (km + substrateConcentration / alpha)) / (km + substrateConcentration);
      return {
        ki,
        kiPrime: alpha * ki,
        mechanism,
        ic50ToKiRatio: ic50 / ki,
        substrateOccupancyFraction,
      };
    }
  }
}

/**
 * Convenience helper for competitive Cheng-Prusoff `Ki = IC50 / (1 + [S] / Km)`.
 */
export function computeCompetitiveKi(
  ic50: number,
  substrateConcentration: number,
  km: number
): number {
  return computeChengPrusoffKi({
    ic50,
    substrateConcentration,
    km,
    mechanism: 'competitive',
  }).ki;
}

/**
 * Convenience helper for uncompetitive Cheng-Prusoff `Ki = IC50 / (1 + Km / [S])`.
 */
export function computeUncompetitiveKi(
  ic50: number,
  substrateConcentration: number,
  km: number
): number {
  return computeChengPrusoffKi({
    ic50,
    substrateConcentration,
    km,
    mechanism: 'uncompetitive',
  }).ki;
}

/**
 * Extracts Chou-Talalay single-drug median-effect parameters `{ dm, m }`
 * from a fitted 4PL curve (`dm = ic50`, `m = |hillSlope|`).
 */
export function medianEffectParamsFrom4Pl(
  fit: Pick<FourParameterLogisticParams, 'ic50' | 'hillSlope'>
): SingleDrugMedianEffectParams {
  if (!Number.isFinite(fit.ic50) || fit.ic50 <= 0) {
    throw new Error(`4PL ic50 must be > 0 (received ${fit.ic50}).`);
  }
  const m = Math.abs(fit.hillSlope);
  if (!Number.isFinite(m) || m <= 0) {
    throw new Error(`4PL |hillSlope| must be > 0 (received ${fit.hillSlope}).`);
  }
  return { dm: fit.ic50, m };
}

/**
 * Fits Chou's median-effect equation `fa / (1 - fa) = (D / Dm)^m` via linear
 * regression of `log10(fa / (1 - fa))` on `log10(D)`.
 */
export function fitMedianEffect(
  points: readonly MedianEffectPoint[]
): MedianEffectFitResult {
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error(
      `fitMedianEffect requires at least 2 data points (received ${points?.length ?? 0}).`
    );
  }

  let sumX = 0;
  let sumY = 0;
  const xs = new Array<number>(points.length);
  const ys = new Array<number>(points.length);

  for (let i = 0; i < points.length; i++) {
    const { dose, fractionAffected } = points[i];
    if (!Number.isFinite(dose) || dose <= 0) {
      throw new Error(`Dose at index ${i} must be > 0 (received ${dose}).`);
    }
    if (
      !Number.isFinite(fractionAffected) ||
      fractionAffected <= 0 ||
      fractionAffected >= 1
    ) {
      throw new Error(
        `fractionAffected at index ${i} must lie strictly in (0, 1) (received ${fractionAffected}).`
      );
    }
    const x = Math.log10(dose);
    const y = Math.log10(fractionAffected / (1 - fractionAffected));
    xs[i] = x;
    ys[i] = y;
    sumX += x;
    sumY += y;
  }

  const n = points.length;
  const meanX = sumX / n;
  const meanY = sumY / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx < 1e-18) {
    throw new Error('fitMedianEffect requires at least 2 distinct dose values.');
  }

  const slope = sxy / sxx;
  if (slope <= 0) {
    throw new Error(
      `Median-effect slope m must be > 0 (fitted slope ${slope.toFixed(6)}; verify fractionAffected increases with dose).`
    );
  }

  const intercept = meanY - slope * meanX;
  const log10Dm = -intercept / slope;
  const dm = Math.pow(10, log10Dm);
  const r = syy > 0 ? clamp(sxy / Math.sqrt(sxx * syy), -1, 1) : 1;

  return {
    dm,
    m: slope,
    r,
    rSquared: r * r,
    slope,
    intercept,
  };
}

/**
 * Computes the single-drug isoeffective dose `Dx = Dm * (fa / (1 - fa))^(1 / m)`
 * required to achieve `fractionAffected`.
 */
export function computeIsoeffectiveDose(
  params: SingleDrugMedianEffectParams,
  fractionAffected: number
): number {
  const { dm, m } = params;
  if (!Number.isFinite(dm) || dm <= 0) {
    throw new Error(`Median-effect dm must be > 0 (received ${dm}).`);
  }
  if (!Number.isFinite(m) || m <= 0) {
    throw new Error(`Median-effect slope m must be > 0 (received ${m}).`);
  }
  if (
    !Number.isFinite(fractionAffected) ||
    fractionAffected <= 0 ||
    fractionAffected >= 1
  ) {
    throw new Error(
      `fractionAffected must lie strictly in (0, 1) (received ${fractionAffected}).`
    );
  }
  return dm * Math.pow(fractionAffected / (1 - fractionAffected), 1 / m);
}

/**
 * Classifies a Chou-Talalay Combination Index (`CI`) into primary interaction
 * (`< 1` synergy, `= 1` additive within `additiveTolerance`, `> 1` antagonism)
 * and Chou (2006) 11-tier pharmacological grade.
 */
export function classifyCombinationIndex(
  ci: number,
  additiveTolerance = 1e-6
): { interaction: SynergyInteraction; chouGrade: string } {
  if (!Number.isFinite(ci) || ci < 0) {
    throw new Error(`Combination Index must be a finite number >= 0 (received ${ci}).`);
  }
  const tol = Math.max(0, additiveTolerance);
  const interaction: SynergyInteraction =
    Math.abs(ci - 1) <= tol ? 'additive' : ci < 1 ? 'synergy' : 'antagonism';

  let chouGrade: string;
  if (ci < 0.1) chouGrade = 'Very strong synergism';
  else if (ci < 0.3) chouGrade = 'Strong synergism';
  else if (ci < 0.7) chouGrade = 'Synergism';
  else if (ci < 0.85) chouGrade = 'Moderate synergism';
  else if (ci < 0.9) chouGrade = 'Slight synergism';
  else if (ci <= 1.1) chouGrade = 'Nearly additive';
  else if (ci <= 1.2) chouGrade = 'Slight antagonism';
  else if (ci <= 1.45) chouGrade = 'Moderate antagonism';
  else if (ci <= 3.3) chouGrade = 'Antagonism';
  else if (ci <= 10) chouGrade = 'Strong antagonism';
  else chouGrade = 'Very strong antagonism';

  return { interaction, chouGrade };
}

/**
 * Computes the median-effect Chou-Talalay Combination Index (`CI`) and
 * Dose-Reduction Indices (`DRI1`, `DRI2`) for a two-drug combination:
 *
 * - Mutually exclusive (standard): `CI = D1 / (Dx)1 + D2 / (Dx)2`
 * - Mutually non-exclusive:        `CI = D1 / (Dx)1 + D2 / (Dx)2 + (D1 * D2) / ((Dx)1 * (Dx)2)`
 */
export function computeChouTalalayCi(input: ChouTalalayCiInput): ChouTalalayCiResult {
  const {
    drug1,
    drug2,
    dose1,
    dose2,
    fractionAffected,
    exclusivity = 'mutually-exclusive',
    additiveTolerance = 1e-6,
  } = input;

  if (!Number.isFinite(dose1) || dose1 < 0 || !Number.isFinite(dose2) || dose2 < 0) {
    throw new Error(
      `Combination doses must be finite numbers >= 0 (received dose1=${dose1}, dose2=${dose2}).`
    );
  }
  if (dose1 + dose2 <= 0) {
    throw new Error('At least one combination dose (dose1 or dose2) must be > 0.');
  }

  const dx1 = computeIsoeffectiveDose(drug1, fractionAffected);
  const dx2 = computeIsoeffectiveDose(drug2, fractionAffected);

  const term1 = dose1 / dx1;
  const term2 = dose2 / dx2;
  const ci =
    exclusivity === 'mutually-non-exclusive'
      ? term1 + term2 + term1 * term2
      : term1 + term2;

  const dri1 = dose1 > 0 ? dx1 / dose1 : Number.POSITIVE_INFINITY;
  const dri2 = dose2 > 0 ? dx2 / dose2 : Number.POSITIVE_INFINITY;
  const { interaction, chouGrade } = classifyCombinationIndex(ci, additiveTolerance);

  return {
    ci,
    interaction,
    chouGrade,
    dx1,
    dx2,
    dri1,
    dri2,
    fractionAffected,
    exclusivity,
  };
}

function formatCompactNumber(value: number): string {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 0.01 && abs < 10000) {
    return Number(value.toPrecision(3)).toString();
  }
  return value.toExponential(2);
}

/**
 * Renders a standalone, publication-ready semi-logarithmic `<svg>` 4PL dose-response
 * curve plot (supporting either a single fit + raw points or multiple overlaid series).
 */
export function renderDoseResponse4PlSvg(
  input:
    | (FourParameterLogisticParams & { rSquared?: number })
    | readonly DoseResponseSvgSeries[],
  rawPointsOrOptions?: readonly DoseResponsePoint[] | DoseResponseSvgOptions,
  maybeOptions?: DoseResponseSvgOptions
): string {
  let seriesList: DoseResponseSvgSeries[];
  let options: DoseResponseSvgOptions;

  if (Array.isArray(input)) {
    seriesList = input as DoseResponseSvgSeries[];
    options = (rawPointsOrOptions as DoseResponseSvgOptions | undefined) ?? {};
  } else {
    const singleFit = input as FourParameterLogisticParams & { rSquared?: number };
    const pts = Array.isArray(rawPointsOrOptions)
      ? (rawPointsOrOptions as readonly DoseResponsePoint[])
      : undefined;
    options = Array.isArray(rawPointsOrOptions)
      ? (maybeOptions ?? {})
      : ((rawPointsOrOptions as DoseResponseSvgOptions | undefined) ?? {});
    seriesList = [
      {
        label: '4PL Fit',
        fit: singleFit,
        points: pts,
        color: DEFAULT_PALETTE[0],
      },
    ];
  }

  if (seriesList.length === 0) {
    throw new Error('renderDoseResponse4PlSvg requires at least one series.');
  }

  const width = options.width ?? 680;
  const height = options.height ?? 440;
  const title = options.title ?? '4PL Dose-Response Curve';
  const unitSuffix = options.concentrationUnit ? ` (${options.concentrationUnit})` : '';
  const xAxisLabel = (options.xAxisLabel ?? 'Concentration') + unitSuffix;
  const yAxisLabel = options.yAxisLabel ?? 'Response';
  const showIc50DropLine = options.showIc50DropLine ?? true;
  const curveSamples = Math.max(30, options.curveSamples ?? 140);

  const padLeft = 74;
  const padRight = 32;
  const padTop = 52;
  const padBottom = 64;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(100, height - padTop - padBottom);

  // Determine log10 concentration bounds and response bounds
  let minLog10X = Infinity;
  let maxLog10X = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let hasVehicleZero = false;

  for (const s of seriesList) {
    const logIc50 = Math.log10(s.fit.ic50);
    if (logIc50 - 2.5 < minLog10X) minLog10X = logIc50 - 2.5;
    if (logIc50 + 2.5 > maxLog10X) maxLog10X = logIc50 + 2.5;
    minY = Math.min(minY, s.fit.bottom, s.fit.top);
    maxY = Math.max(maxY, s.fit.bottom, s.fit.top);

    if (s.points) {
      for (const pt of s.points) {
        minY = Math.min(minY, pt.response);
        maxY = Math.max(maxY, pt.response);
        if (pt.concentration === 0) {
          hasVehicleZero = true;
        } else if (pt.concentration > 0) {
          const lx = Math.log10(pt.concentration);
          if (lx < minLog10X) minLog10X = lx;
          if (lx > maxLog10X) maxLog10X = lx;
        }
      }
    }
  }

  // Snap log10 bounds nicely to decade ticks
  const logMinTick = Math.floor(minLog10X);
  const logMaxTick = Math.ceil(maxLog10X > logMinTick ? maxLog10X : logMinTick + 2);
  const ySpanRaw = Math.max(maxY - minY, 1);
  const yDomainMin = minY - 0.08 * ySpanRaw;
  const yDomainMax = maxY + 0.1 * ySpanRaw;
  const yDomainSpan = yDomainMax - yDomainMin;

  const vehicleGutter = hasVehicleZero ? 36 : 0;
  const logPlotLeft = padLeft + vehicleGutter;
  const logPlotW = plotW - vehicleGutter;

  const mapLogX = (log10Conc: number): number =>
    logPlotLeft + ((log10Conc - logMinTick) / (logMaxTick - logMinTick)) * logPlotW;

  const mapConcX = (conc: number): number =>
    conc === 0 ? padLeft + 10 : mapLogX(Math.log10(conc));

  const mapY = (resp: number): number =>
    padTop + plotH - ((resp - yDomainMin) / yDomainSpan) * plotH;

  const elements: string[] = [];

  // Background card & plot frame
  elements.push(
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="8" />`,
    `<rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />`
  );

  // Horizontal Y gridlines & ticks (5 intervals)
  const yTickCount = 5;
  for (let i = 0; i <= yTickCount; i++) {
    const val = yDomainMin + (i / yTickCount) * yDomainSpan;
    const py = mapY(val);
    elements.push(
      `<line x1="${padLeft}" y1="${py.toFixed(2)}" x2="${padLeft + plotW}" y2="${py.toFixed(2)}" stroke="#e2e8f0" stroke-width="1" />`,
      `<text x="${padLeft - 8}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${escapeXml(formatCompactNumber(val))}</text>`
    );
  }

  // Vertical decade log10 X gridlines & ticks
  const decadeStep = Math.max(1, Math.ceil((logMaxTick - logMinTick) / 8));
  for (let exp = logMinTick; exp <= logMaxTick; exp += decadeStep) {
    const px = mapLogX(exp);
    const tickLabel =
      exp >= -2 && exp <= 3 ? Number(Math.pow(10, exp).toPrecision(3)).toString() : `1e${exp}`;
    elements.push(
      `<line x1="${px.toFixed(2)}" y1="${padTop}" x2="${px.toFixed(2)}" y2="${padTop + plotH}" stroke="#e2e8f0" stroke-width="1" />`,
      `<line x1="${px.toFixed(2)}" y1="${padTop + plotH}" x2="${px.toFixed(2)}" y2="${padTop + plotH + 5}" stroke="#64748b" stroke-width="1" />`,
      `<text x="${px.toFixed(2)}" y="${padTop + plotH + 19}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${escapeXml(tickLabel)}</text>`
    );
  }

  // Vehicle (x = 0) tick & axis break slash if present
  if (hasVehicleZero) {
    const vx = padLeft + 10;
    const bx = padLeft + 24;
    const axisY = padTop + plotH;
    elements.push(
      `<line x1="${vx}" y1="${axisY}" x2="${vx}" y2="${axisY + 5}" stroke="#64748b" stroke-width="1" />`,
      `<text x="${vx}" y="${axisY + 19}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#475569">0</text>`,
      `<line x1="${bx - 3}" y1="${axisY + 4}" x2="${bx + 1}" y2="${axisY - 4}" stroke="#64748b" stroke-width="1.2" />`,
      `<line x1="${bx + 1}" y1="${axisY + 4}" x2="${bx + 5}" y2="${axisY - 4}" stroke="#64748b" stroke-width="1.2" />`
    );
  }

  // Render each 4PL curve, IC50 drop lines, and raw data points
  seriesList.forEach((series, idx) => {
    const color = series.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
    const { fit } = series;

    if (showIc50DropLine && fit.ic50 > 0) {
      const logIc50 = Math.log10(fit.ic50);
      if (logIc50 >= logMinTick && logIc50 <= logMaxTick) {
        const ix = mapLogX(logIc50);
        const midResp = 0.5 * (fit.bottom + fit.top);
        const iy = mapY(midResp);
        elements.push(
          `<line x1="${logPlotLeft.toFixed(2)}" y1="${iy.toFixed(2)}" x2="${ix.toFixed(2)}" y2="${iy.toFixed(2)}" stroke="${escapeXml(color)}" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75" />`,
          `<line x1="${ix.toFixed(2)}" y1="${iy.toFixed(2)}" x2="${ix.toFixed(2)}" y2="${(padTop + plotH).toFixed(2)}" stroke="${escapeXml(color)}" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75" />`,
          `<circle cx="${ix.toFixed(2)}" cy="${iy.toFixed(2)}" r="4" fill="#ffffff" stroke="${escapeXml(color)}" stroke-width="2" />`
        );
      }
    }

    // Sample smooth 4PL curve across [logMinTick, logMaxTick]
    const pathCommands: string[] = [];
    for (let k = 0; k < curveSamples; k++) {
      const logC = logMinTick + (k / (curveSamples - 1)) * (logMaxTick - logMinTick);
      const conc = Math.pow(10, logC);
      const resp = evaluate4Pl(conc, fit);
      const px = mapLogX(logC);
      const py = clamp(mapY(resp), padTop, padTop + plotH);
      pathCommands.push(`${k === 0 ? 'M' : 'L'} ${px.toFixed(2)} ${py.toFixed(2)}`);
    }
    elements.push(
      `<path d="${pathCommands.join(' ')}" fill="none" stroke="${escapeXml(color)}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />`
    );

    if (series.points) {
      for (const pt of series.points) {
        const px = mapConcX(pt.concentration);
        const py = clamp(mapY(pt.response), padTop, padTop + plotH);
        elements.push(
          `<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="3.6" fill="${escapeXml(color)}" fill-opacity="0.82" stroke="#ffffff" stroke-width="1" />`
        );
      }
    }
  });

  // Legend box in top-right of plot
  const legendItemH = 18;
  const legendW = 225;
  const legendH = seriesList.length * legendItemH + 12;
  const legendX = padLeft + plotW - legendW - 10;
  const legendY = padTop + 10;
  elements.push(
    `<rect x="${legendX}" y="${legendY}" width="${legendW}" height="${legendH}" rx="5" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1" stroke-width="1" />`
  );
  seriesList.forEach((series, idx) => {
    const color = series.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];
    const rowY = legendY + 15 + idx * legendItemH;
    const metricLabel = series.fit.hillSlope < 0 ? 'IC50' : 'EC50';
    const r2Part =
      series.fit.rSquared !== undefined ? `, R²=${series.fit.rSquared.toFixed(3)}` : '';
    const summary = `${series.label}: ${metricLabel}=${formatCompactNumber(series.fit.ic50)}${options.concentrationUnit ? ' ' + options.concentrationUnit : ''}${r2Part}`;
    elements.push(
      `<line x1="${legendX + 8}" y1="${rowY - 4}" x2="${legendX + 22}" y2="${rowY - 4}" stroke="${escapeXml(color)}" stroke-width="2.4" />`,
      `<text x="${legendX + 27}" y="${rowY}" font-family="system-ui, sans-serif" font-size="10.5" fill="#1e293b">${escapeXml(summary)}</text>`
    );
  });

  // Title & Axis Labels
  elements.push(
    `<text x="${(width / 2).toFixed(2)}" y="28" text-anchor="middle" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#0f172a">${escapeXml(title)}</text>`,
    `<text x="${(padLeft + plotW / 2).toFixed(2)}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12.5" font-weight="500" fill="#334155">${escapeXml(xAxisLabel)}</text>`,
    `<text x="20" y="${(padTop + plotH / 2).toFixed(2)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12.5" font-weight="500" fill="#334155" transform="rotate(-90 20 ${(padTop + plotH / 2).toFixed(2)})">${escapeXml(yAxisLabel)}</text>`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">\n  ${elements.join('\n  ')}\n</svg>`;
}
