/**
 * Autocatalytic & Solid-State Topochemical Kinetics Engine
 *
 * Pure deterministic physical-chemistry and chemical-reaction-engineering algorithms for:
 * 1. Prout-Tompkins / logistic autocatalysis:
 *      d(alpha)/dt = k * alpha * (1 - alpha)
 *      alpha(t) = 1 / (1 + exp(-k * (t - t_max)))
 *    with inflection-tangent induction period t_ind = max(0, t_max - 2 / k),
 *    time of maximum rate t_max, maximum rate k / 4, and effective seed fraction alpha_0.
 * 2. Avrami-Erofeev (JMAK) nucleation-and-growth kinetics:
 *      alpha(t) = 1 - exp(-(k * t)^n)
 *    with Sharp-Hancock double-logarithmic initialization, damped Levenberg-Marquardt
 *    nonlinear refinement in alpha-space, half-life t_1/2, maximum-rate locus, and
 *    topochemical dimensionality / nucleation regime interpretation.
 * 3. 3D Spherical Shrinking-Core Models (Levenspiel / Ginstling-Brounshtein / Jander):
 *    - Surface chemical reaction control (R3):        1 - (1 - alpha)^(1/3) = k_rxn * t
 *    - Spherical ash-layer diffusion control (D4/SCM): 1 - 3*(1 - alpha)^(2/3) + 2*(1 - alpha) = k_ash * t
 *    - Jander 3D diffusion approximation (D3):        (1 - (1 - alpha)^(1/3))^2 = k_jander * t
 *    - External fluid-film diffusion control:         alpha = k_film * t
 *    - Combined additive reaction + ash-diffusion 3D shrinking-core resistance solver.
 * 4. Information-theoretic multi-model topochemical mechanism discrimination (RSS, AIC, AICc, BIC).
 */

export interface ConversionTimePoint {
  /** Elapsed reaction time t >= 0 (consistent time units, e.g. s, min, h). */
  readonly time: number;
  /** Fractional conversion alpha in [0, 1]. */
  readonly alpha: number;
}

export interface KineticFitStatistics {
  /** Number of experimental data points N. */
  readonly sampleCount: number;
  /** Number of fitted kinetic parameters p. */
  readonly parameterCount: number;
  /** Residual sum of squares sum((alpha_i - alpha_hat_i)^2). */
  readonly rss: number;
  /** Root-mean-square error in fractional conversion alpha. */
  readonly rmse: number;
  /** Coefficient of determination R^2 in fractional conversion alpha-space. */
  readonly rSquared: number;
  /** Akaike Information Criterion: N * ln(RSS / N) + 2 * p. */
  readonly aic: number;
  /** Small-sample corrected Akaike Information Criterion. */
  readonly aicc: number;
  /** Bayesian Information Criterion: N * ln(RSS / N) + p * ln(N). */
  readonly bic: number;
}

export interface ResidualPoint {
  readonly time: number;
  readonly observedAlpha: number;
  readonly predictedAlpha: number;
  readonly residual: number;
}

export interface ProutTompkinsFitResult extends KineticFitStatistics {
  readonly model: 'prout_tompkins';
  /** Autocatalytic rate constant k (time^-1) in d(alpha)/dt = k * alpha * (1 - alpha). */
  readonly k: number;
  /** Time of maximum conversion rate t_max where alpha(t_max) = 0.5 and d^2(alpha)/dt^2 = 0. */
  readonly tMax: number;
  /** Induction period t_ind = max(0, t_max - 2 / k) from inflection-tangent intercept at alpha = 0. */
  readonly tInd: number;
  /** Unclamped algebraic inflection-tangent intercept t_max - 2 / k (negative if initial seed > 1 / (1 + e^2)). */
  readonly tIndUnclamped: number;
  /** Maximum conversion rate (d(alpha)/dt)_max = k / 4 at t = t_max (time^-1). */
  readonly maxRate: number;
  /** Effective initial autocatalytic seed conversion alpha(0) = 1 / (1 + exp(k * t_max)). */
  readonly alpha0: number;
  /** Prout-Tompkins integration constant c = k * t_max in ln(alpha / (1 - alpha)) = k * t - c. */
  readonly integrationConstantC: number;
  /** R^2 of the linearized logit transform ln(alpha / (1 - alpha)) vs t on interior points. */
  readonly linearizedRSquared: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly predictions: readonly ResidualPoint[];
}

export type AvramiNucleationGrowthRegime =
  | 'sublinear_diffusion_or_restricted'
  | 'first_order_or_low_dim_growth'
  | 'three_dim_diffusion_instantaneous_nucleation'
  | 'two_dim_interface_or_constant_nucleation_diffusion'
  | 'three_dim_interface_instantaneous_or_two_dim_sporadic'
  | 'three_dim_interface_sporadic_or_accelerating_nucleation';

export interface AvramiMechanismInterpretation {
  readonly exponentN: number;
  readonly regime: AvramiNucleationGrowthRegime;
  readonly kineticCurveShape: 'deceleratory' | 'first_order_exponential' | 'sigmoidal';
  readonly summary: string;
}

export interface AvramiErofeevFitResult extends KineticFitStatistics {
  readonly model: 'avrami_erofeev';
  /** Rate constant k (time^-1) in alpha(t) = 1 - exp(-(k * t)^n). */
  readonly k: number;
  /** Avrami-Erofeev nucleation-and-growth dimension exponent n (dimensionless). */
  readonly n: number;
  /** Composite Avrami rate parameter K = k^n (time^-n) in alpha(t) = 1 - exp(-K * t^n). */
  readonly kComposite: number;
  /** Half-conversion time t_{1/2} = (ln 2)^(1/n) / k where alpha(t_{1/2}) = 0.5. */
  readonly tHalf: number;
  /** Time of maximum conversion rate: ((n - 1) / n)^(1/n) / k for n > 1, else 0. */
  readonly tMax: number;
  /** Fractional conversion at maximum reaction rate: 1 - exp(-(n - 1) / n) for n > 1, else 0. */
  readonly alphaAtMaxRate: number;
  /** Peak conversion rate (d(alpha)/dt)_max (finite for n >= 1, Infinity at t -> 0+ for n < 1). */
  readonly maxRate: number;
  /** R^2 of Sharp-Hancock double-log plot ln(-ln(1 - alpha)) vs ln(t) on interior points. */
  readonly sharpHancockRSquared: number;
  /** Topochemical JMAK mechanistic interpretation of exponent n. */
  readonly interpretation: AvramiMechanismInterpretation;
  readonly iterations: number;
  readonly converged: boolean;
  readonly predictions: readonly ResidualPoint[];
}

export type ShrinkingCore3DMode =
  | 'reaction_3d'
  | 'ash_diffusion_3d'
  | 'jander_diffusion_3d'
  | 'film_diffusion_3d';

export interface ShrinkingCoreSpherePhysicalInputs {
  /** Initial spherical particle outer radius R_0 (m, > 0). */
  readonly particleRadiusM: number;
  /** Molar density of reactive solid rho_B (mol m^-3, > 0). */
  readonly solidMolarDensityMolPerM3: number;
  /** Bulk fluid reactant concentration C_{Ab} (mol m^-3, > 0). */
  readonly bulkFluidConcentrationMolPerM3: number;
  /** Stoichiometric coefficient b in A(fluid) + b B(solid) -> products (default: 1). */
  readonly stoichiometricCoeffB?: number;
}

export interface ShrinkingCorePhysicalParameters {
  /** Intrinsic first-order surface reaction rate constant k_s (m s^-1), populated for reaction_3d. */
  readonly surfaceRateConstantMPerTime?: number;
  /** Effective porous ash-layer diffusivity D_e (m^2 time^-1), populated for ash_diffusion_3d. */
  readonly effectiveAshDiffusivityM2PerTime?: number;
  /** External fluid-film mass-transfer coefficient k_g (m time^-1), populated for film_diffusion_3d. */
  readonly filmMassTransferCoeffMPerTime?: number;
  /** Theoretical scaling exponent m in complete-conversion time tau ~ R_0^m. */
  readonly radiusScalingExponent: number;
}

export interface ShrinkingCore3DFitResult extends KineticFitStatistics {
  readonly model: ShrinkingCore3DMode;
  /** Apparent shrinking-core rate constant k = 1 / tau (time^-1) in g(alpha) = k * t. */
  readonly k: number;
  /** Time required for complete conversion (alpha = 1): tau = 1 / k. */
  readonly tauComplete: number;
  /**
   * Solid-state Ginstling-Brounshtein rate constant k_GB = k / 3 for ash_diffusion_3d
   * in 1 - (2/3)*alpha - (1 - alpha)^(2/3) = k_GB * t (undefined for other modes).
   */
  readonly kGinstlingBrounshtein?: number;
  /** R^2 of the linearized integral equation g(alpha) = k * t on pre-completion points. */
  readonly integralLinearRSquared: number;
  /** Extracted transport/kinetic coefficients when spherical particle properties are supplied. */
  readonly physicalParameters?: ShrinkingCorePhysicalParameters;
  readonly predictions: readonly ResidualPoint[];
}

export type CombinedShrinkingCoreRegime =
  | 'reaction_controlled'
  | 'ash_diffusion_controlled'
  | 'mixed_control';

export interface CombinedShrinkingCore3DFitResult extends KineticFitStatistics {
  readonly model: 'combined_reaction_ash_3d';
  /** Characteristic complete-conversion time contribution from surface reaction tau_rxn (>= 0). */
  readonly tauReaction: number;
  /** Characteristic complete-conversion time contribution from ash-layer diffusion tau_ash (>= 0). */
  readonly tauAshDiffusion: number;
  /** Total time for complete conversion tau_total = tau_rxn + tau_ash (> 0). */
  readonly tauTotal: number;
  /** Effective reaction rate constant 1 / tau_rxn (Infinity if tau_rxn === 0). */
  readonly kReaction: number;
  /** Effective ash-diffusion rate constant 1 / tau_ash (Infinity if tau_ash === 0). */
  readonly kAshDiffusion: number;
  /** Fractional resistance attributable to chemical surface reaction: tau_rxn / tau_total. */
  readonly reactionResistanceFraction: number;
  /** Fractional resistance attributable to spherical ash-layer diffusion: tau_ash / tau_total. */
  readonly ashDiffusionResistanceFraction: number;
  /** Dominant controlling resistance classification. */
  readonly controllingRegime: CombinedShrinkingCoreRegime;
  /** Extracted k_s and D_e simultaneously when spherical particle properties are supplied. */
  readonly physicalParameters?: {
    readonly surfaceRateConstantMPerTime: number;
    readonly effectiveAshDiffusivityM2PerTime: number;
    /** Shrinking-core Biot/Damkohler ratio tau_ash / tau_rxn = (k_s * R_0) / (6 * D_e). */
    readonly damkohlerAshToReactionRatio: number;
  };
  readonly iterations: number;
  readonly converged: boolean;
  readonly predictions: readonly ResidualPoint[];
}

export type SolidStateModelId =
  | 'prout_tompkins'
  | 'avrami_erofeev'
  | 'reaction_3d'
  | 'ash_diffusion_3d'
  | 'jander_diffusion_3d'
  | 'combined_reaction_ash_3d';

export interface SolidStateModelRankingEntry {
  readonly model: SolidStateModelId;
  readonly parameterCount: number;
  readonly rss: number;
  readonly rmse: number;
  readonly rSquared: number;
  readonly aic: number;
  readonly aicc: number;
  readonly bic: number;
  readonly deltaAicc: number;
  readonly akaikeWeight: number;
}

export interface SolidStateModelComparisonResult {
  readonly bestModel: SolidStateModelId;
  readonly rankings: readonly SolidStateModelRankingEntry[];
  readonly proutTompkins: ProutTompkinsFitResult;
  readonly avramiErofeev: AvramiErofeevFitResult;
  readonly reaction3D: ShrinkingCore3DFitResult;
  readonly ashDiffusion3D: ShrinkingCore3DFitResult;
  readonly janderDiffusion3D: ShrinkingCore3DFitResult;
  readonly combinedReactionAsh3D: CombinedShrinkingCore3DFitResult;
}

/**
 * Converts raw experimental observable measurements (e.g. TGA mass, reactant concentration,
 * spectroscopic absorbance, or calorimetric heat integral) into normalized fractional
 * conversion points (time, alpha) using alpha = (y0 - y(t)) / (y0 - yInf).
 */
export function normalizeObservableToConversion(
  samples: readonly { readonly time: number; readonly value: number }[],
  initialValue: number,
  finalValue: number,
  clampTolerance = 1e-6,
): ConversionTimePoint[] {
  if (!Number.isFinite(initialValue) || !Number.isFinite(finalValue)) {
    throw new Error('Initial and final observable values must be finite numbers.');
  }
  const span = finalValue - initialValue;
  if (Math.abs(span) <= Number.EPSILON) {
    throw new Error('Initial and final observable values must differ to define fractional conversion.');
  }
  if (!Number.isFinite(clampTolerance) || clampTolerance < 0) {
    throw new Error('clampTolerance must be a non-negative finite number.');
  }

  return samples.map((sample, idx) => {
    if (!Number.isFinite(sample.time) || sample.time < 0) {
      throw new Error(`Invalid time at index ${idx}: time must be finite and >= 0.`);
    }
    if (!Number.isFinite(sample.value)) {
      throw new Error(`Invalid observable value at index ${idx}: value must be finite.`);
    }
    const rawAlpha = (sample.value - initialValue) / span;
    if (rawAlpha < -clampTolerance || rawAlpha > 1 + clampTolerance) {
      throw new RangeError(
        `Computed conversion alpha=${rawAlpha.toFixed(6)} at index ${idx} lies outside [0, 1] beyond tolerance ${clampTolerance}.`,
      );
    }
    return {
      time: sample.time,
      alpha: Math.min(1, Math.max(0, rawAlpha)),
    };
  });
}

function validateAndSortPoints(
  points: readonly ConversionTimePoint[],
  minPoints: number,
): ConversionTimePoint[] {
  if (!Array.isArray(points) || points.length < minPoints) {
    throw new RangeError(`At least ${minPoints} (time, alpha) data points are required; received ${points?.length ?? 0}.`);
  }

  const copied: ConversionTimePoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!Number.isFinite(pt.time) || pt.time < 0) {
      throw new RangeError(`Invalid time at point ${i}: expected finite time >= 0, got ${pt.time}.`);
    }
    if (!Number.isFinite(pt.alpha) || pt.alpha < 0 || pt.alpha > 1) {
      throw new RangeError(`Invalid conversion alpha at point ${i}: expected alpha in [0, 1], got ${pt.alpha}.`);
    }
    copied.push({ time: pt.time, alpha: pt.alpha });
  }

  copied.sort((a, b) => a.time - b.time);

  const timeSpan = copied[copied.length - 1].time - copied[0].time;
  if (timeSpan <= 0 || copied[copied.length - 1].time <= 0) {
    throw new RangeError('Conversion-time points must contain at least two distinct times with max(time) > 0.');
  }

  return copied;
}

function computeFitStatistics(
  points: readonly ConversionTimePoint[],
  predictedAlphas: readonly number[],
  parameterCount: number,
): { stats: KineticFitStatistics; predictions: ResidualPoint[] } {
  const n = points.length;
  let meanAlpha = 0;
  for (let i = 0; i < n; i++) {
    meanAlpha += points[i].alpha;
  }
  meanAlpha /= n;

  let rss = 0;
  let tss = 0;
  const predictions: ResidualPoint[] = [];
  for (let i = 0; i < n; i++) {
    const obs = points[i].alpha;
    const pred = predictedAlphas[i];
    const residual = obs - pred;
    rss += residual * residual;
    const diffMean = obs - meanAlpha;
    tss += diffMean * diffMean;
    predictions.push({
      time: points[i].time,
      observedAlpha: obs,
      predictedAlpha: pred,
      residual,
    });
  }

  const rmse = Math.sqrt(rss / n);
  const rSquared = tss > 0 ? 1 - rss / tss : rss <= 1e-24 ? 1 : 0;
  const sigma2Mle = Math.max(rss / n, 1e-30);
  const logLikelihoodTerm = n * Math.log(sigma2Mle);
  const aic = logLikelihoodTerm + 2 * parameterCount;
  const aicc =
    n > parameterCount + 1
      ? aic + (2 * parameterCount * (parameterCount + 1)) / (n - parameterCount - 1)
      : aic + 2 * parameterCount * (parameterCount + 1);
  const bic = logLikelihoodTerm + parameterCount * Math.log(n);

  return {
    stats: {
      sampleCount: n,
      parameterCount,
      rss,
      rmse,
      rSquared,
      aic,
      aicc,
      bic,
    },
    predictions,
  };
}

function solveLinearOls(
  xs: readonly number[],
  ys: readonly number[],
): { slope: number; intercept: number; rSquared: number } {
  const n = xs.length;
  if (n < 2) {
    return { slope: NaN, intercept: NaN, rSquared: NaN };
  }
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanX += xs[i];
    meanY += ys[i];
  }
  meanX /= n;
  meanY /= n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 1e-30) {
    return { slope: 0, intercept: meanY, rSquared: 0 };
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const err = ys[i] - (slope * xs[i] + intercept);
    rss += err * err;
  }
  const rSquared = syy > 0 ? 1 - rss / syy : rss <= 1e-24 ? 1 : 0;
  return { slope, intercept, rSquared };
}

function solve2x2(
  a11: number,
  a12: number,
  a22: number,
  b1: number,
  b2: number,
): [number, number] | null {
  const det = a11 * a22 - a12 * a12;
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-30) {
    return null;
  }
  const x1 = (a22 * b1 - a12 * b2) / det;
  const x2 = (a11 * b2 - a12 * b1) / det;
  if (!Number.isFinite(x1) || !Number.isFinite(x2)) {
    return null;
  }
  return [x1, x2];
}

function stableLogistic(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

/**
 * Evaluates Prout-Tompkins autocatalytic fractional conversion:
 *   alpha(t) = 1 / (1 + exp(-k * (t - t_max)))
 */
export function evaluateProutTompkins(time: number, k: number, tMax: number): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`time must be finite and >= 0; received ${time}.`);
  }
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError(`Prout-Tompkins rate constant k must be finite and > 0; received ${k}.`);
  }
  if (!Number.isFinite(tMax)) {
    throw new RangeError(`tMax must be a finite number; received ${tMax}.`);
  }
  return stableLogistic(k * (time - tMax));
}

/**
 * Evaluates instantaneous Prout-Tompkins autocatalytic conversion rate:
 *   d(alpha)/dt = k * alpha(t) * (1 - alpha(t))
 */
export function evaluateProutTompkinsRate(time: number, k: number, tMax: number): number {
  const alpha = evaluateProutTompkins(time, k, tMax);
  return k * alpha * (1 - alpha);
}

/**
 * Fits the Prout-Tompkins autocatalytic rate equation
 *   alpha(t) = 1 / (1 + exp(-k * (t - t_max)))
 * using logit OLS initialization followed by damped Levenberg-Marquardt nonlinear
 * least squares in alpha-space, returning k, t_max, induction period t_ind, and fit diagnostics.
 */
export function fitProutTompkins(points: readonly ConversionTimePoint[]): ProutTompkinsFitResult {
  const sorted = validateAndSortPoints(points, 3);

  const allInteriorT: number[] = [];
  const allInteriorLogit: number[] = [];
  const coreInteriorT: number[] = [];
  const coreInteriorLogit: number[] = [];

  for (const pt of sorted) {
    if (pt.alpha > 0 && pt.alpha < 1) {
      const logit = Math.log(pt.alpha / (1 - pt.alpha));
      allInteriorT.push(pt.time);
      allInteriorLogit.push(logit);
      if (pt.alpha >= 1e-3 && pt.alpha <= 1 - 1e-3) {
        coreInteriorT.push(pt.time);
        coreInteriorLogit.push(logit);
      }
    }
  }

  const allOls = solveLinearOls(allInteriorT, allInteriorLogit);
  const initOls = coreInteriorT.length >= 2 ? solveLinearOls(coreInteriorT, coreInteriorLogit) : allOls;

  const tMin = sorted[0].time;
  const tEnd = sorted[sorted.length - 1].time;
  const tSpan = Math.max(tEnd - tMin, 1e-6);

  let kInit: number;
  let tMaxInit: number;
  if (Number.isFinite(initOls.slope) && initOls.slope > 1e-9) {
    kInit = initOls.slope;
    tMaxInit = -initOls.intercept / initOls.slope;
  } else {
    kInit = 4 / tSpan;
    let midTime = 0.5 * (tMin + tEnd);
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].alpha >= 0.5) {
        midTime = i > 0 ? 0.5 * (sorted[i - 1].time + sorted[i].time) : sorted[i].time;
        break;
      }
    }
    tMaxInit = midTime;
  }

  let logK = Math.min(35, Math.max(-35, Math.log(kInit)));
  let tMax = Math.min(tEnd + 10 * tSpan, Math.max(tMin - 10 * tSpan, tMaxInit));

  const evalRss = (uLogK: number, uTMax: number): number => {
    const kVal = Math.exp(uLogK);
    let sum = 0;
    for (let i = 0; i < sorted.length; i++) {
      const pred = stableLogistic(kVal * (sorted[i].time - uTMax));
      const r = sorted[i].alpha - pred;
      sum += r * r;
    }
    return sum;
  };

  let currentRss = evalRss(logK, tMax);
  let lambda = 1e-3;
  let converged = false;
  let iter = 0;
  const maxIter = 200;

  for (iter = 1; iter <= maxIter; iter++) {
    const kVal = Math.exp(logK);
    let j11 = 0;
    let j12 = 0;
    let j22 = 0;
    let g1 = 0;
    let g2 = 0;

    for (let i = 0; i < sorted.length; i++) {
      const dt = sorted[i].time - tMax;
      const pred = stableLogistic(kVal * dt);
      const r = sorted[i].alpha - pred;
      const w = pred * (1 - pred);
      const dAlphaDLogK = kVal * w * dt;
      const dAlphaDTMax = -kVal * w;

      j11 += dAlphaDLogK * dAlphaDLogK;
      j12 += dAlphaDLogK * dAlphaDTMax;
      j22 += dAlphaDTMax * dAlphaDTMax;
      g1 += dAlphaDLogK * r;
      g2 += dAlphaDTMax * r;
    }

    if (Math.max(Math.abs(g1), Math.abs(g2)) <= 1e-13) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let sub = 0; sub < 25; sub++) {
      const a11 = j11 + lambda * (1 + j11);
      const a22 = j22 + lambda * (1 + j22);
      const delta = solve2x2(a11, j12, a22, g1, g2);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const candLogK = Math.min(35, Math.max(-35, logK + delta[0]));
      const candTMax = Math.min(tEnd + 20 * tSpan, Math.max(tMin - 20 * tSpan, tMax + delta[1]));
      const candRss = evalRss(candLogK, candTMax);

      if (candRss <= currentRss) {
        const dLogK = Math.abs(candLogK - logK);
        const dTMax = Math.abs(candTMax - tMax);
        const rssDrop = currentRss - candRss;
        logK = candLogK;
        tMax = candTMax;
        currentRss = candRss;
        lambda = Math.max(1e-12, lambda * 0.3);
        stepAccepted = true;
        if (
          (dLogK <= 1e-11 && dTMax <= 1e-11 * (1 + Math.abs(tMax))) ||
          rssDrop <= 1e-15 * (1 + currentRss)
        ) {
          converged = true;
        }
        break;
      }
      lambda *= 4;
      if (lambda > 1e16) {
        break;
      }
    }

    if (converged || !stepAccepted) {
      converged = true;
      break;
    }
  }

  const kFinal = Math.exp(logK);
  const predicted = sorted.map((pt) => stableLogistic(kFinal * (pt.time - tMax)));
  const { stats, predictions } = computeFitStatistics(sorted, predicted, 2);

  const tIndUnclamped = tMax - 2 / kFinal;
  const tInd = Math.max(0, tIndUnclamped);
  const maxRate = kFinal / 4;
  const alpha0 = stableLogistic(-kFinal * tMax);
  const integrationConstantC = kFinal * tMax;

  return {
    model: 'prout_tompkins',
    ...stats,
    k: kFinal,
    tMax,
    tInd,
    tIndUnclamped,
    maxRate,
    alpha0,
    integrationConstantC,
    linearizedRSquared: allOls.rSquared,
    iterations: iter,
    converged,
    predictions,
  };
}

/**
 * Interprets the Avrami-Erofeev (JMAK) nucleation-and-growth exponent n = a + b * d
 * in terms of reaction profile geometry, nucleation kinetics, and growth dimensionality.
 */
export function interpretAvramiExponent(n: number): AvramiMechanismInterpretation {
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`Avrami exponent n must be finite and > 0; received ${n}.`);
  }

  const kineticCurveShape: 'deceleratory' | 'first_order_exponential' | 'sigmoidal' =
    n < 0.98 ? 'deceleratory' : n <= 1.02 ? 'first_order_exponential' : 'sigmoidal';

  if (n < 0.85) {
    return {
      exponentN: n,
      regime: 'sublinear_diffusion_or_restricted',
      kineticCurveShape,
      summary:
        'Sublinear Avrami exponent (n < 0.85): deceleratory 1D diffusion-controlled growth with instantaneous nucleation (n ~ 0.5) or restricted pore/defect-limited reactivity.',
    };
  }
  if (n < 1.25) {
    return {
      exponentN: n,
      regime: 'first_order_or_low_dim_growth',
      kineticCurveShape,
      summary:
        'Avrami exponent n ~ 1 (F1/A1): random unimolecular nucleation (Mampel first-order decay), 1D interface-controlled growth from predetermined nuclei, or 2D diffusion-controlled growth from instantaneous nuclei.',
    };
  }
  if (n < 1.75) {
    return {
      exponentN: n,
      regime: 'three_dim_diffusion_instantaneous_nucleation',
      kineticCurveShape,
      summary:
        'Avrami exponent n ~ 1.5: 3D spherical diffusion-controlled growth from instantaneous (site-saturated) nuclei, or 1D diffusion-controlled growth with constant sporadic nucleation.',
    };
  }
  if (n < 2.5) {
    return {
      exponentN: n,
      regime: 'two_dim_interface_or_constant_nucleation_diffusion',
      kineticCurveShape,
      summary:
        'Avrami exponent n ~ 2 (A2): 2D plate/disc interface-controlled growth from instantaneous nuclei, 1D rod interface-controlled growth with constant nucleation, or 3D diffusion-controlled growth with constant nucleation (n = 2.5).',
    };
  }
  if (n < 3.5) {
    return {
      exponentN: n,
      regime: 'three_dim_interface_instantaneous_or_two_dim_sporadic',
      kineticCurveShape,
      summary:
        'Avrami exponent n ~ 3 (A3): 3D spherical/polyhedral phase-boundary-controlled growth from instantaneous (predetermined) nuclei, or 2D interface-controlled growth with constant sporadic nucleation.',
    };
  }
  return {
    exponentN: n,
    regime: 'three_dim_interface_sporadic_or_accelerating_nucleation',
    kineticCurveShape,
    summary:
      'Avrami exponent n >= 3.5 (A4+): 3D phase-boundary-controlled spherical growth with constant sporadic nucleation (n = 4) or auto-accelerating nucleation rate (n > 4).',
  };
}

function stableAvramiAlpha(time: number, k: number, n: number): number {
  if (time <= 0) {
    return 0;
  }
  const logU = n * Math.log(k * time);
  if (logU > 40) {
    return 1;
  }
  if (logU < -700) {
    return 0;
  }
  const u = Math.exp(logU);
  return -Math.expm1(-u);
}

/**
 * Evaluates Avrami-Erofeev (JMAK) fractional conversion:
 *   alpha(t) = 1 - exp(-(k * t)^n)
 */
export function evaluateAvramiErofeev(time: number, k: number, n: number): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`time must be finite and >= 0; received ${time}.`);
  }
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError(`Avrami-Erofeev rate constant k must be finite and > 0; received ${k}.`);
  }
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`Avrami exponent n must be finite and > 0; received ${n}.`);
  }
  return stableAvramiAlpha(time, k, n);
}

/**
 * Evaluates instantaneous Avrami-Erofeev conversion rate:
 *   d(alpha)/dt = n * k * (k * t)^(n - 1) * exp(-(k * t)^n)
 */
export function evaluateAvramiErofeevRate(time: number, k: number, n: number): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`time must be finite and >= 0; received ${time}.`);
  }
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError(`Avrami-Erofeev rate constant k must be finite and > 0; received ${k}.`);
  }
  if (!Number.isFinite(n) || n <= 0) {
    throw new RangeError(`Avrami exponent n must be finite and > 0; received ${n}.`);
  }
  if (time === 0) {
    if (n < 1) {
      return Number.POSITIVE_INFINITY;
    }
    return n === 1 ? k : 0;
  }
  const kt = k * time;
  const logU = n * Math.log(kt);
  if (logU > 40) {
    return 0;
  }
  const u = logU < -700 ? 0 : Math.exp(logU);
  return n * k * Math.pow(kt, n - 1) * Math.exp(-u);
}

/**
 * Fits the Avrami-Erofeev nucleation-and-growth equation
 *   alpha(t) = 1 - exp(-(k * t)^n)
 * via Sharp-Hancock double-logarithmic OLS initialization followed by damped
 * Levenberg-Marquardt nonlinear least squares in alpha-space over (ln k, ln n).
 */
export function fitAvramiErofeev(points: readonly ConversionTimePoint[]): AvramiErofeevFitResult {
  const sorted = validateAndSortPoints(points, 3);

  const allShX: number[] = [];
  const allShY: number[] = [];
  const coreShX: number[] = [];
  const coreShY: number[] = [];

  for (const pt of sorted) {
    if (pt.time > 0 && pt.alpha > 0 && pt.alpha < 1) {
      const x = Math.log(pt.time);
      const y = Math.log(-Math.log1p(-pt.alpha));
      allShX.push(x);
      allShY.push(y);
      if (pt.alpha >= 5e-3 && pt.alpha <= 0.995) {
        coreShX.push(x);
        coreShY.push(y);
      }
    }
  }

  const allShOls = solveLinearOls(allShX, allShY);
  const initShOls = coreShX.length >= 2 ? solveLinearOls(coreShX, coreShY) : allShOls;

  const tPositiveMin = sorted.find((p) => p.time > 0)?.time ?? 1e-6;
  const tMaxObs = sorted[sorted.length - 1].time;

  let nInit: number;
  let kInit: number;
  if (Number.isFinite(initShOls.slope) && initShOls.slope > 0.05) {
    nInit = Math.min(20, Math.max(0.05, initShOls.slope));
    kInit = Math.exp(initShOls.intercept / nInit);
    if (!Number.isFinite(kInit) || kInit <= 0) {
      kInit = 1 / Math.max(0.5 * (tPositiveMin + tMaxObs), 1e-6);
    }
  } else {
    nInit = 1.5;
    kInit = 1 / Math.max(0.5 * (tPositiveMin + tMaxObs), 1e-6);
  }

  const minLogN = Math.log(0.05);
  const maxLogN = Math.log(25);
  let logK = Math.min(35, Math.max(-35, Math.log(kInit)));
  let logN = Math.min(maxLogN, Math.max(minLogN, Math.log(nInit)));

  const evalRss = (uLogK: number, uLogN: number): number => {
    const kVal = Math.exp(uLogK);
    const nVal = Math.exp(uLogN);
    let sum = 0;
    for (let i = 0; i < sorted.length; i++) {
      const pred = stableAvramiAlpha(sorted[i].time, kVal, nVal);
      const r = sorted[i].alpha - pred;
      sum += r * r;
    }
    return sum;
  };

  let currentRss = evalRss(logK, logN);
  let lambda = 1e-3;
  let converged = false;
  let iter = 0;
  const maxIter = 200;

  for (iter = 1; iter <= maxIter; iter++) {
    const nVal = Math.exp(logN);
    let j11 = 0;
    let j12 = 0;
    let j22 = 0;
    let g1 = 0;
    let g2 = 0;

    for (let i = 0; i < sorted.length; i++) {
      const t = sorted[i].time;
      if (t <= 0) {
        continue;
      }
      const logKt = logK + Math.log(t);
      const logU = nVal * logKt;
      if (logU > 40 || logU < -700) {
        continue;
      }
      const u = Math.exp(logU);
      const pred = -Math.expm1(-u);
      const r = sorted[i].alpha - pred;
      const nue = nVal * u * Math.exp(-u);
      const dAlphaDLogK = nue;
      const dAlphaDLogN = nue * logKt;

      j11 += dAlphaDLogK * dAlphaDLogK;
      j12 += dAlphaDLogK * dAlphaDLogN;
      j22 += dAlphaDLogN * dAlphaDLogN;
      g1 += dAlphaDLogK * r;
      g2 += dAlphaDLogN * r;
    }

    if (Math.max(Math.abs(g1), Math.abs(g2)) <= 1e-13) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let sub = 0; sub < 25; sub++) {
      const a11 = j11 + lambda * (1 + j11);
      const a22 = j22 + lambda * (1 + j22);
      const delta = solve2x2(a11, j12, a22, g1, g2);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const candLogK = Math.min(35, Math.max(-35, logK + delta[0]));
      const candLogN = Math.min(maxLogN, Math.max(minLogN, logN + delta[1]));
      const candRss = evalRss(candLogK, candLogN);

      if (candRss <= currentRss) {
        const dLogK = Math.abs(candLogK - logK);
        const dLogN = Math.abs(candLogN - logN);
        const rssDrop = currentRss - candRss;
        logK = candLogK;
        logN = candLogN;
        currentRss = candRss;
        lambda = Math.max(1e-12, lambda * 0.3);
        stepAccepted = true;
        if ((dLogK <= 1e-11 && dLogN <= 1e-11) || rssDrop <= 1e-15 * (1 + currentRss)) {
          converged = true;
        }
        break;
      }
      lambda *= 4;
      if (lambda > 1e16) {
        break;
      }
    }

    if (converged || !stepAccepted) {
      converged = true;
      break;
    }
  }

  const kFinal = Math.exp(logK);
  const nFinal = Math.exp(logN);
  const predicted = sorted.map((pt) => stableAvramiAlpha(pt.time, kFinal, nFinal));
  const { stats, predictions } = computeFitStatistics(sorted, predicted, 2);

  const kComposite = Math.pow(kFinal, nFinal);
  const tHalf = Math.pow(Math.LN2, 1 / nFinal) / kFinal;
  let tMaxRate = 0;
  let alphaAtMaxRate = 0;
  let maxRate: number;

  if (nFinal > 1) {
    const uMax = (nFinal - 1) / nFinal;
    tMaxRate = Math.pow(uMax, 1 / nFinal) / kFinal;
    alphaAtMaxRate = -Math.expm1(-uMax);
    maxRate = nFinal * kFinal * Math.pow(uMax, 1 - 1 / nFinal) * Math.exp(-uMax);
  } else if (Math.abs(nFinal - 1) <= 1e-12) {
    tMaxRate = 0;
    alphaAtMaxRate = 0;
    maxRate = kFinal;
  } else {
    tMaxRate = 0;
    alphaAtMaxRate = 0;
    maxRate = Number.POSITIVE_INFINITY;
  }

  return {
    model: 'avrami_erofeev',
    ...stats,
    k: kFinal,
    n: nFinal,
    kComposite,
    tHalf,
    tMax: tMaxRate,
    alphaAtMaxRate,
    maxRate,
    sharpHancockRSquared: allShOls.rSquared,
    interpretation: interpretAvramiExponent(nFinal),
    iterations: iter,
    converged,
    predictions,
  };
}

/**
 * Evaluates the normalized integral function g(alpha) in [0, 1] for 3D spherical
 * shrinking-core models such that g(alpha) = k * t = t / tau_complete.
 */
export function evaluateShrinkingCore3DIntegral(alpha: number, mode: ShrinkingCore3DMode): number {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
    throw new RangeError(`alpha must be in [0, 1]; received ${alpha}.`);
  }
  const rem = 1 - alpha;
  switch (mode) {
    case 'reaction_3d':
      return 1 - Math.cbrt(rem);
    case 'ash_diffusion_3d': {
      const x = Math.cbrt(rem);
      return 1 - 3 * x * x + 2 * rem;
    }
    case 'jander_diffusion_3d': {
      const d = 1 - Math.cbrt(rem);
      return d * d;
    }
    case 'film_diffusion_3d':
      return alpha;
  }
}

function invertAshDiffusion3DNormalizedTime(u: number): number {
  if (u <= 0) {
    return 0;
  }
  if (u >= 1) {
    return 1;
  }
  const cosArg = Math.max(-1, Math.min(1, 2 * u - 1));
  const theta = (2 * Math.PI - Math.acos(cosArg)) / 3;
  let x = 0.5 + Math.cos(theta);

  if (x > 0 && x < 1) {
    const f = 2 * x * x * x - 3 * x * x + 1 - u;
    const df = 6 * x * (x - 1);
    if (Math.abs(df) > 1e-18) {
      x = Math.min(1, Math.max(0, x - f / df));
    }
  }

  const eps = 1 - x;
  return Math.min(1, Math.max(0, eps * (1 + x + x * x)));
}

/**
 * Evaluates forward fractional conversion alpha(t) in [0, 1] for a 3D spherical
 * shrinking-core model with apparent rate constant k = 1 / tau_complete.
 */
export function evaluateShrinkingCore3D(
  time: number,
  k: number,
  mode: ShrinkingCore3DMode,
): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`time must be finite and >= 0; received ${time}.`);
  }
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError(`Shrinking-core rate constant k must be finite and > 0; received ${k}.`);
  }
  const u = Math.min(1, Math.max(0, k * time));
  if (u <= 0) {
    return 0;
  }
  if (u >= 1) {
    return 1;
  }

  switch (mode) {
    case 'reaction_3d': {
      const x = 1 - u;
      return 1 - x * x * x;
    }
    case 'ash_diffusion_3d':
      return invertAshDiffusion3DNormalizedTime(u);
    case 'jander_diffusion_3d': {
      const x = 1 - Math.sqrt(u);
      return 1 - x * x * x;
    }
    case 'film_diffusion_3d':
      return u;
  }
}

function validatePhysicalInputs(phys: ShrinkingCoreSpherePhysicalInputs): number {
  if (!Number.isFinite(phys.particleRadiusM) || phys.particleRadiusM <= 0) {
    throw new RangeError('particleRadiusM must be finite and > 0.');
  }
  if (!Number.isFinite(phys.solidMolarDensityMolPerM3) || phys.solidMolarDensityMolPerM3 <= 0) {
    throw new RangeError('solidMolarDensityMolPerM3 must be finite and > 0.');
  }
  if (
    !Number.isFinite(phys.bulkFluidConcentrationMolPerM3) ||
    phys.bulkFluidConcentrationMolPerM3 <= 0
  ) {
    throw new RangeError('bulkFluidConcentrationMolPerM3 must be finite and > 0.');
  }
  const b = phys.stoichiometricCoeffB ?? 1;
  if (!Number.isFinite(b) || b <= 0) {
    throw new RangeError('stoichiometricCoeffB must be finite and > 0.');
  }
  return b;
}

function extractShrinkingCorePhysicalParameters(
  mode: ShrinkingCore3DMode,
  tauComplete: number,
  phys: ShrinkingCoreSpherePhysicalInputs,
): ShrinkingCorePhysicalParameters {
  const b = validatePhysicalInputs(phys);
  const r0 = phys.particleRadiusM;
  const rhoB = phys.solidMolarDensityMolPerM3;
  const cAb = phys.bulkFluidConcentrationMolPerM3;

  switch (mode) {
    case 'reaction_3d':
      return {
        surfaceRateConstantMPerTime: (rhoB * r0) / (b * cAb * tauComplete),
        radiusScalingExponent: 1,
      };
    case 'ash_diffusion_3d':
      return {
        effectiveAshDiffusivityM2PerTime: (rhoB * r0 * r0) / (6 * b * cAb * tauComplete),
        radiusScalingExponent: 2,
      };
    case 'jander_diffusion_3d':
      return {
        effectiveAshDiffusivityM2PerTime: (rhoB * r0 * r0) / (2 * b * cAb * tauComplete),
        radiusScalingExponent: 2,
      };
    case 'film_diffusion_3d':
      return {
        filmMassTransferCoeffMPerTime: (rhoB * r0) / (3 * b * cAb * tauComplete),
        radiusScalingExponent: 1,
      };
  }
}

/**
 * Fits a 3D spherical shrinking-core rate law (`reaction_3d`, `ash_diffusion_3d`,
 * `jander_diffusion_3d`, or `film_diffusion_3d`) via integral-space zero-intercept OLS
 * initialization followed by 1D Brent/golden-section nonlinear least squares in alpha-space.
 */
export function fitShrinkingCore3D(
  points: readonly ConversionTimePoint[],
  mode: ShrinkingCore3DMode,
  physicalInputs?: ShrinkingCoreSpherePhysicalInputs,
): ShrinkingCore3DFitResult {
  const sorted = validateAndSortPoints(points, 2);

  let sumTG = 0;
  let sumTT = 0;
  const activeG: number[] = [];
  const activeT: number[] = [];

  for (const pt of sorted) {
    if (pt.time > 0 && pt.alpha < 1) {
      const g = evaluateShrinkingCore3DIntegral(pt.alpha, mode);
      sumTG += pt.time * g;
      sumTT += pt.time * pt.time;
      activeG.push(g);
      activeT.push(pt.time);
    }
  }

  if (sumTT <= 0) {
    for (const pt of sorted) {
      if (pt.time > 0) {
        const g = evaluateShrinkingCore3DIntegral(pt.alpha, mode);
        sumTG += pt.time * g;
        sumTT += pt.time * pt.time;
        activeG.push(g);
        activeT.push(pt.time);
      }
    }
  }

  const tMax = sorted[sorted.length - 1].time;
  const kLinear = sumTG > 0 && sumTT > 0 ? sumTG / sumTT : 1 / tMax;

  let integralLinearRSquared = 0;
  if (activeG.length >= 2) {
    let meanG = 0;
    for (const g of activeG) {
      meanG += g;
    }
    meanG /= activeG.length;
    let rssG = 0;
    let tssG = 0;
    for (let i = 0; i < activeG.length; i++) {
      const err = activeG[i] - kLinear * activeT[i];
      rssG += err * err;
      const dg = activeG[i] - meanG;
      tssG += dg * dg;
    }
    integralLinearRSquared = tssG > 0 ? 1 - rssG / tssG : rssG <= 1e-24 ? 1 : 0;
  } else if (activeG.length === 1) {
    integralLinearRSquared = 1;
  }

  const evalRssLogK = (uLogK: number): number => {
    const kVal = Math.exp(uLogK);
    let sum = 0;
    for (let i = 0; i < sorted.length; i++) {
      const pred = evaluateShrinkingCore3D(sorted[i].time, kVal, mode);
      const r = sorted[i].alpha - pred;
      sum += r * r;
    }
    return sum;
  };

  const centerLogK = Math.log(Math.max(kLinear, 1e-15));
  let left = centerLogK - Math.log(50);
  let right = centerLogK + Math.log(50);

  // Coarse grid scan around centerLogK to avoid flat post-completion plateau local traps
  let bestGridLogK = centerLogK;
  let bestGridRss = evalRssLogK(centerLogK);
  const gridSteps = 40;
  for (let s = 0; s <= gridSteps; s++) {
    const probe = left + ((right - left) * s) / gridSteps;
    const rss = evalRssLogK(probe);
    if (rss < bestGridRss) {
      bestGridRss = rss;
      bestGridLogK = probe;
    }
  }

  left = bestGridLogK - Math.log(3);
  right = bestGridLogK + Math.log(3);

  // Golden-section search to 1e-13 precision in log(k)
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let x1 = right - invPhi * (right - left);
  let x2 = left + invPhi * (right - left);
  let f1 = evalRssLogK(x1);
  let f2 = evalRssLogK(x2);

  for (let iter = 0; iter < 90; iter++) {
    if (right - left <= 1e-13) {
      break;
    }
    if (f1 <= f2) {
      right = x2;
      x2 = x1;
      f2 = f1;
      x1 = right - invPhi * (right - left);
      f1 = evalRssLogK(x1);
    } else {
      left = x1;
      x1 = x2;
      f1 = f2;
      x2 = left + invPhi * (right - left);
      f2 = evalRssLogK(x2);
    }
  }

  let optLogK = 0.5 * (left + right);
  if (bestGridRss < evalRssLogK(optLogK)) {
    optLogK = bestGridLogK;
  }

  const kFinal = Math.exp(optLogK);
  const tauComplete = 1 / kFinal;
  const predicted = sorted.map((pt) => evaluateShrinkingCore3D(pt.time, kFinal, mode));
  const { stats, predictions } = computeFitStatistics(sorted, predicted, 1);

  const physicalParameters = physicalInputs
    ? extractShrinkingCorePhysicalParameters(mode, tauComplete, physicalInputs)
    : undefined;

  return {
    model: mode,
    ...stats,
    k: kFinal,
    tauComplete,
    ...(mode === 'ash_diffusion_3d' ? { kGinstlingBrounshtein: kFinal / 3 } : {}),
    integralLinearRSquared,
    ...(physicalParameters ? { physicalParameters } : {}),
    predictions,
  };
}

/**
 * Evaluates forward fractional conversion alpha(t) for the combined two-resistance
 * 3D spherical shrinking-core model (additive surface reaction + spherical ash-layer diffusion):
 *   t(alpha) = tau_rxn * (1 - (1 - alpha)^(1/3)) + tau_ash * (1 - 3*(1 - alpha)^(2/3) + 2*(1 - alpha))
 */
export function evaluateCombinedShrinkingCore3D(
  time: number,
  tauReaction: number,
  tauAshDiffusion: number,
): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`time must be finite and >= 0; received ${time}.`);
  }
  if (!Number.isFinite(tauReaction) || tauReaction < 0) {
    throw new RangeError(`tauReaction must be finite and >= 0; received ${tauReaction}.`);
  }
  if (!Number.isFinite(tauAshDiffusion) || tauAshDiffusion < 0) {
    throw new RangeError(`tauAshDiffusion must be finite and >= 0; received ${tauAshDiffusion}.`);
  }
  const tauTotal = tauReaction + tauAshDiffusion;
  if (tauTotal <= 0) {
    throw new RangeError('tauReaction + tauAshDiffusion must be > 0.');
  }
  if (time <= 0) {
    return 0;
  }
  if (time >= tauTotal) {
    return 1;
  }
  if (tauAshDiffusion === 0) {
    return evaluateShrinkingCore3D(time, 1 / tauReaction, 'reaction_3d');
  }
  if (tauReaction === 0) {
    return evaluateShrinkingCore3D(time, 1 / tauAshDiffusion, 'ash_diffusion_3d');
  }

  // Solve F(x) = 2*tau_ash*x^3 - 3*tau_ash*x^2 - tau_rxn*x + (tau_total - t) = 0 on x in (0, 1)
  let low = 0;
  let high = 1;
  let x = 1 - time / tauTotal;

  for (let iter = 0; iter < 30; iter++) {
    const f =
      2 * tauAshDiffusion * x * x * x -
      3 * tauAshDiffusion * x * x -
      tauReaction * x +
      (tauTotal - time);
    if (Math.abs(f) <= 1e-15 * tauTotal) {
      break;
    }
    if (f > 0) {
      low = x;
    } else {
      high = x;
    }
    const df = 6 * tauAshDiffusion * x * (x - 1) - tauReaction;
    const cand = df !== 0 ? x - f / df : 0.5 * (low + high);
    x = cand > low && cand < high ? cand : 0.5 * (low + high);
  }

  const eps = 1 - x;
  return Math.min(1, Math.max(0, eps * (1 + x + x * x)));
}

/**
 * Fits the combined additive surface-reaction + ash-layer-diffusion 3D shrinking-core model
 *   t(alpha) = tau_rxn * g_rxn(alpha) + tau_ash * g_ash(alpha)   (tau_rxn >= 0, tau_ash >= 0)
 * via exact 2-variable non-negative least squares (NNLS) initialization in time-space
 * followed by projected Levenberg-Marquardt nonlinear least squares in alpha-space.
 */
export function fitCombinedShrinkingCore3D(
  points: readonly ConversionTimePoint[],
  physicalInputs?: ShrinkingCoreSpherePhysicalInputs,
): CombinedShrinkingCore3DFitResult {
  const sorted = validateAndSortPoints(points, 3);
  if (physicalInputs) {
    validatePhysicalInputs(physicalInputs);
  }

  // Exact 2-variable NNLS on pre-completion points for initial guess
  let s11 = 0;
  let s12 = 0;
  let s22 = 0;
  let st1 = 0;
  let st2 = 0;

  for (const pt of sorted) {
    if (pt.time > 0 && pt.alpha > 0 && pt.alpha < 1) {
      const g1 = evaluateShrinkingCore3DIntegral(pt.alpha, 'reaction_3d');
      const g2 = evaluateShrinkingCore3DIntegral(pt.alpha, 'ash_diffusion_3d');
      s11 += g1 * g1;
      s12 += g1 * g2;
      s22 += g2 * g2;
      st1 += g1 * pt.time;
      st2 += g2 * pt.time;
    }
  }

  const pureRxnFit = fitShrinkingCore3D(sorted, 'reaction_3d');
  const pureAshFit = fitShrinkingCore3D(sorted, 'ash_diffusion_3d');

  let tauRxn = 0.5 * pureRxnFit.tauComplete;
  let tauAsh = 0.5 * pureAshFit.tauComplete;

  const uncons = solve2x2(s11, s12, s22, st1, st2);
  if (uncons && uncons[0] >= 0 && uncons[1] >= 0 && uncons[0] + uncons[1] > 0) {
    tauRxn = uncons[0];
    tauAsh = uncons[1];
  } else if (pureRxnFit.rss <= pureAshFit.rss) {
    tauRxn = pureRxnFit.tauComplete;
    tauAsh = 0;
  } else {
    tauRxn = 0;
    tauAsh = pureAshFit.tauComplete;
  }

  const evalRss = (tR: number, tA: number): number => {
    if (tR < 0 || tA < 0 || tR + tA <= 0) {
      return Number.POSITIVE_INFINITY;
    }
    let sum = 0;
    for (let i = 0; i < sorted.length; i++) {
      const pred = evaluateCombinedShrinkingCore3D(sorted[i].time, tR, tA);
      const r = sorted[i].alpha - pred;
      sum += r * r;
    }
    return sum;
  };

  let bestTauRxn = tauRxn;
  let bestTauAsh = tauAsh;
  let bestRss = evalRss(bestTauRxn, bestTauAsh);

  if (pureRxnFit.rss < bestRss) {
    bestRss = pureRxnFit.rss;
    bestTauRxn = pureRxnFit.tauComplete;
    bestTauAsh = 0;
  }
  if (pureAshFit.rss < bestRss) {
    bestRss = pureAshFit.rss;
    bestTauRxn = 0;
    bestTauAsh = pureAshFit.tauComplete;
  }

  // Interior starting seed for LM so boundary guesses can still explore interior mixed regime
  const tauScale = Math.max(pureRxnFit.tauComplete, pureAshFit.tauComplete, 1e-12);
  let curRxn = bestTauRxn > 0 ? bestTauRxn : 1e-3 * tauScale;
  let curAsh = bestTauAsh > 0 ? bestTauAsh : 1e-3 * tauScale;
  let curRss = evalRss(curRxn, curAsh);

  let lambda = 1e-3;
  let converged = false;
  let iter = 0;
  const maxIter = 150;

  for (iter = 1; iter <= maxIter; iter++) {
    const tauTot = curRxn + curAsh;
    let j11 = 0;
    let j12 = 0;
    let j22 = 0;
    let g1 = 0;
    let g2 = 0;

    for (let i = 0; i < sorted.length; i++) {
      const t = sorted[i].time;
      if (t <= 0 || t >= tauTot) {
        continue;
      }
      const pred = evaluateCombinedShrinkingCore3D(t, curRxn, curAsh);
      const x = Math.cbrt(Math.max(0, 1 - pred));
      const dfDx = 6 * curAsh * x * (x - 1) - curRxn;
      if (Math.abs(dfDx) <= 1e-24) {
        continue;
      }
      const gRxn = 1 - x;
      const gAsh = 1 - 3 * x * x + 2 * x * x * x;
      const dAlphaDTauRxn = (3 * x * x * gRxn) / dfDx;
      const dAlphaDTauAsh = (3 * x * x * gAsh) / dfDx;
      const r = sorted[i].alpha - pred;

      j11 += dAlphaDTauRxn * dAlphaDTauRxn;
      j12 += dAlphaDTauRxn * dAlphaDTauAsh;
      j22 += dAlphaDTauAsh * dAlphaDTauAsh;
      g1 += dAlphaDTauRxn * r;
      g2 += dAlphaDTauAsh * r;
    }

    const pg1 = curRxn <= 0 && g1 < 0 ? 0 : g1;
    const pg2 = curAsh <= 0 && g2 < 0 ? 0 : g2;
    if (Math.max(Math.abs(pg1), Math.abs(pg2)) <= 1e-13) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let sub = 0; sub < 25; sub++) {
      const a11 = j11 + lambda * (1 + j11);
      const a22 = j22 + lambda * (1 + j22);
      const delta = solve2x2(a11, j12, a22, g1, g2);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const candRxn = Math.max(0, curRxn + delta[0]);
      const candAsh = Math.max(0, curAsh + delta[1]);
      if (candRxn + candAsh <= 1e-20) {
        lambda *= 4;
        continue;
      }
      const candRss = evalRss(candRxn, candAsh);
      if (candRss <= curRss) {
        const d1 = Math.abs(candRxn - curRxn);
        const d2 = Math.abs(candAsh - curAsh);
        const rssDrop = curRss - candRss;
        curRxn = candRxn;
        curAsh = candAsh;
        curRss = candRss;
        lambda = Math.max(1e-12, lambda * 0.3);
        stepAccepted = true;
        if (
          (d1 <= 1e-11 * (1 + curRxn) && d2 <= 1e-11 * (1 + curAsh)) ||
          rssDrop <= 1e-15 * (1 + curRss)
        ) {
          converged = true;
        }
        break;
      }
      lambda *= 4;
      if (lambda > 1e16) {
        break;
      }
    }

    if (converged || !stepAccepted) {
      converged = true;
      break;
    }
  }

  if (curRss < bestRss) {
    bestRss = curRss;
    bestTauRxn = curRxn;
    bestTauAsh = curAsh;
  }

  const tauTotal = bestTauRxn + bestTauAsh;
  // Clean tiny numerical boundary dust (< 1e-12 of total resistance) if pure boundary has <= RSS
  if (bestTauRxn < 1e-12 * tauTotal && pureAshFit.rss <= bestRss + 1e-24) {
    bestTauRxn = 0;
    bestTauAsh = pureAshFit.tauComplete;
  } else if (bestTauAsh < 1e-12 * tauTotal && pureRxnFit.rss <= bestRss + 1e-24) {
    bestTauRxn = pureRxnFit.tauComplete;
    bestTauAsh = 0;
  }

  const finalTauTotal = bestTauRxn + bestTauAsh;
  const rxnFrac = bestTauRxn / finalTauTotal;
  const ashFrac = bestTauAsh / finalTauTotal;

  const controllingRegime: CombinedShrinkingCoreRegime =
    rxnFrac > 0.8 ? 'reaction_controlled' : ashFrac > 0.8 ? 'ash_diffusion_controlled' : 'mixed_control';

  const predicted = sorted.map((pt) =>
    evaluateCombinedShrinkingCore3D(pt.time, bestTauRxn, bestTauAsh),
  );
  const { stats, predictions } = computeFitStatistics(sorted, predicted, 2);

  let physicalParameters: CombinedShrinkingCore3DFitResult['physicalParameters'];
  if (physicalInputs) {
    const b = validatePhysicalInputs(physicalInputs);
    const r0 = physicalInputs.particleRadiusM;
    const rhoB = physicalInputs.solidMolarDensityMolPerM3;
    const cAb = physicalInputs.bulkFluidConcentrationMolPerM3;
    const ks = bestTauRxn > 0 ? (rhoB * r0) / (b * cAb * bestTauRxn) : Number.POSITIVE_INFINITY;
    const de =
      bestTauAsh > 0 ? (rhoB * r0 * r0) / (6 * b * cAb * bestTauAsh) : Number.POSITIVE_INFINITY;
    const daRatio = bestTauRxn > 0 ? bestTauAsh / bestTauRxn : Number.POSITIVE_INFINITY;
    physicalParameters = {
      surfaceRateConstantMPerTime: ks,
      effectiveAshDiffusivityM2PerTime: de,
      damkohlerAshToReactionRatio: daRatio,
    };
  }

  return {
    model: 'combined_reaction_ash_3d',
    ...stats,
    tauReaction: bestTauRxn,
    tauAshDiffusion: bestTauAsh,
    tauTotal: finalTauTotal,
    kReaction: bestTauRxn > 0 ? 1 / bestTauRxn : Number.POSITIVE_INFINITY,
    kAshDiffusion: bestTauAsh > 0 ? 1 / bestTauAsh : Number.POSITIVE_INFINITY,
    reactionResistanceFraction: rxnFrac,
    ashDiffusionResistanceFraction: ashFrac,
    controllingRegime,
    ...(physicalParameters ? { physicalParameters } : {}),
    iterations: iter,
    converged,
    predictions,
  };
}

/**
 * Fits and discriminates Prout-Tompkins autocatalysis, Avrami-Erofeev nucleation-growth,
 * and 3D shrinking-core models (surface reaction, ash-layer diffusion, Jander diffusion,
 * and combined reaction + ash-diffusion) on a conversion-time curve, ranking candidates
 * by small-sample corrected Akaike Information Criterion (AICc) and Akaike weights.
 */
export function compareSolidStateKineticModels(
  points: readonly ConversionTimePoint[],
  physicalInputs?: ShrinkingCoreSpherePhysicalInputs,
): SolidStateModelComparisonResult {
  const sorted = validateAndSortPoints(points, 4);

  const proutTompkins = fitProutTompkins(sorted);
  const avramiErofeev = fitAvramiErofeev(sorted);
  const reaction3D = fitShrinkingCore3D(sorted, 'reaction_3d', physicalInputs);
  const ashDiffusion3D = fitShrinkingCore3D(sorted, 'ash_diffusion_3d', physicalInputs);
  const janderDiffusion3D = fitShrinkingCore3D(sorted, 'jander_diffusion_3d', physicalInputs);
  const combinedReactionAsh3D = fitCombinedShrinkingCore3D(sorted, physicalInputs);

  const rawEntries: {
    model: SolidStateModelId;
    stats: KineticFitStatistics;
  }[] = [
    { model: 'prout_tompkins', stats: proutTompkins },
    { model: 'avrami_erofeev', stats: avramiErofeev },
    { model: 'reaction_3d', stats: reaction3D },
    { model: 'ash_diffusion_3d', stats: ashDiffusion3D },
    { model: 'jander_diffusion_3d', stats: janderDiffusion3D },
    { model: 'combined_reaction_ash_3d', stats: combinedReactionAsh3D },
  ];

  rawEntries.sort((a, b) => a.stats.aicc - b.stats.aicc || a.stats.rss - b.stats.rss);
  const minAicc = rawEntries[0].stats.aicc;

  const relLikes = rawEntries.map((entry) => Math.exp(-0.5 * (entry.stats.aicc - minAicc)));
  const sumRelLikes = relLikes.reduce((acc, v) => acc + v, 0);

  const rankings: SolidStateModelRankingEntry[] = rawEntries.map((entry, idx) => ({
    model: entry.model,
    parameterCount: entry.stats.parameterCount,
    rss: entry.stats.rss,
    rmse: entry.stats.rmse,
    rSquared: entry.stats.rSquared,
    aic: entry.stats.aic,
    aicc: entry.stats.aicc,
    bic: entry.stats.bic,
    deltaAicc: entry.stats.aicc - minAicc,
    akaikeWeight: sumRelLikes > 0 ? relLikes[idx] / sumRelLikes : 1 / rawEntries.length,
  }));

  return {
    bestModel: rankings[0].model,
    rankings,
    proutTompkins,
    avramiErofeev,
    reaction3D,
    ashDiffusion3D,
    janderDiffusion3D,
    combinedReactionAsh3D,
  };
}
