/**
 * Deterministic Batch Adsorption Kinetics & Intraparticle Diffusion Engine
 *
 * Implements:
 * 1. Batch Mass-Balance Uptake Conversion (`computeBatchAdsorptionUptake`, `convertConcentrationSeriesToKineticPoints`)
 *    q_t = (C_0 - C_t) * V / m
 * 2. Nonlinear Lagergren Pseudo-First-Order (PFO) Kinetics (`fitLagergrenPfoKinetics`, `predictLagergrenPfo`)
 *    dq_t / dt = k_1 * (q_e - q_t)  =>  q_t(t) = q_e * (1 - exp(-k_1 * t))
 *    Solved globally via Golub-Pereyra 1D separable Variable Projection + 2D Levenberg-Marquardt polishing.
 * 3. Nonlinear Ho-McKay Pseudo-Second-Order (PSO) Kinetics & Spurious Correlation Bias Auditor
 *    (`fitHoMcKayPsoKinetics`, `predictHoMcKayPso`, `auditLinearizedPsoSpuriousBias`)
 *    dq_t / dt = k_2 * (q_e - q_t)^2  =>  q_t(t) = (q_e^2 * k_2 * t) / (1 + q_e * k_2 * t)
 *    Avoids Type-1 linearized `t / q_t vs t` self-correlation bias (Simonin 2016; Tran et al. 2017)
 *    while explicitly quantifying `t / q_t` R² inflation and parameter distortion.
 * 4. Roginsky-Zeldovich / Elovich Chemisorption Kinetics (`fitElovichKinetics`, `predictElovich`)
 *    dq_t / dt = alpha * exp(-beta * q_t)  =>  q_t(t) = (1 / beta) * ln(1 + alpha * beta * t)
 *    Includes Chien-Clayton asymptotic ln(t) linearized diagnostic and regime check (alpha * beta * t >= 5).
 * 5. Piecewise Multi-Linear Weber-Morris Intraparticle Diffusion (`fitWeberMorrisIntraparticle`, `predictWeberMorris`)
 *    q_t = k_{id,s} * t^0.5 + C_s across K = 1..3 transport stages, identifying sole rate-limiting
 *    intraparticle diffusion (C = 0) vs boundary-layer film resistance (C > 0), Wu-Tseng-Juang initial
 *    adsorption factor R_i, transition breakpoints, and Crank short-time effective pore diffusivity D_eff.
 * 6. Unified Multi-Model Comparison & Akaike Ranking (`analyzeBatchAdsorptionKinetics`)
 */

const NORMAL_Z_0975 = 1.959963984540054;

export interface BatchUptakeInput {
  /** Initial adsorbate concentration C_0 in solution (e.g. mg·L⁻¹ or mmol·L⁻¹, >= 0). */
  readonly initialConcentration: number;
  /** Adsorbate concentration C_t at contact time t (0 <= C_t <= C_0 or slightly above within noise). */
  readonly concentrationAtTime: number;
  /** Batch solution volume V in liters (> 0). */
  readonly solutionVolumeL: number;
  /** Dry adsorbent mass m in grams (> 0). */
  readonly adsorbentMassG: number;
}

export interface BatchUptakeResult {
  /** Adsorbed amount per unit mass of sorbent q_t = (C_0 - C_t) * V / m (e.g. mg·g⁻¹). */
  readonly qt: number;
  /** Percentage adsorbate removal %R = 100 * (C_0 - C_t) / C_0 (0 when C_0 = 0). */
  readonly removalEfficiencyPercent: number;
  /** Solid-liquid distribution coefficient K_d = q_t / C_t in L·g⁻¹ (`undefined` when C_t <= 0). */
  readonly distributionRatioKdLPerG: number | undefined;
}

export interface AdsorptionKineticPoint {
  /** Contact time t >= 0 (typically in min). */
  readonly time: number;
  /** Adsorbed uptake q_t >= 0 (typically in mg·g⁻¹ or mmol·g⁻¹). */
  readonly qt: number;
  /** Optional 1-sigma measurement uncertainty in q_t (> 0 for inverse-variance weighting). */
  readonly sigmaQt?: number;
}

export interface KineticGoodnessOfFit {
  readonly sampleCount: number;
  readonly parameterCount: number;
  readonly degreesOfFreedom: number;
  /** Unweighted sum of squared errors in original q_t units: sum((q_i - qHat_i)^2). */
  readonly sse: number;
  /** Weighted residual sum of squares: sum(w_i * (q_i - qHat_i)^2). */
  readonly weightedRss: number;
  /** Coefficient of determination R² evaluated strictly in original q_t space. */
  readonly rSquared: number;
  /** Adjusted R² (`undefined` when degreesOfFreedom < 1). */
  readonly adjustedRSquared: number | undefined;
  /** Root-mean-square error sqrt(SSE / N) in q_t units. */
  readonly rmse: number;
  /** Residual standard error sqrt(SSE / (N - p)) (`undefined` when degreesOfFreedom < 1). */
  readonly residualStdError: number | undefined;
  /** Reduced chi-squared RSS_w / (N - p) when positive sigmaQt weights are supplied on all points. */
  readonly reducedChiSquared: number | undefined;
  /** Average Relative Error (%) across observations with q_t > 0. */
  readonly averageRelativeErrorPercent: number;
  /** Akaike Information Criterion N * ln(SSE / N) + 2 * p. */
  readonly aic: number;
  /** Small-sample corrected AICc (`undefined` when N <= p + 1). */
  readonly aicc: number | undefined;
  /** Bayesian Information Criterion N * ln(SSE / N) + p * ln(N). */
  readonly bic: number;
  readonly isWeighted: boolean;
}

export interface AdsorptionPredictedPoint {
  readonly time: number;
  readonly sqrtTime: number;
  readonly observedQt: number;
  readonly predictedQt: number;
  readonly residualQt: number;
  readonly weight: number;
}

export interface LagergrenPfoParams {
  /** Equilibrium adsorption capacity q_e (> 0, e.g. mg·g⁻¹). */
  readonly qe: number;
  /** Lagergren pseudo-first-order rate constant k_1 (> 0, e.g. min⁻¹). */
  readonly k1: number;
}

export interface LagergrenPfoFitResult {
  readonly model: "lagergren_pfo";
  readonly qe: number;
  readonly qeStdErr: number | undefined;
  readonly qeCi95: [number, number] | undefined;
  readonly k1: number;
  readonly k1StdErr: number | undefined;
  readonly k1Ci95: [number, number] | undefined;
  /** Initial adsorption rate h_0 = k_1 * q_e at t -> 0⁺. */
  readonly initialSorptionRateH0: number;
  /** Sorption half-life t_{1/2} = ln(2) / k_1. */
  readonly halfLifeTime: number;
  /** Time to reach 95% of equilibrium capacity t_{0.95} = ln(20) / k_1. */
  readonly t95EquilibriumTime: number;
  readonly metrics: KineticGoodnessOfFit;
  readonly predictedPoints: readonly AdsorptionPredictedPoint[];
}

export interface HoMcKayPsoParams {
  /** Equilibrium adsorption capacity q_e (> 0, e.g. mg·g⁻¹). */
  readonly qe: number;
  /** Ho-McKay pseudo-second-order rate constant k_2 (> 0, e.g. g·mg⁻¹·min⁻¹). */
  readonly k2: number;
}

export interface PsoSpuriousLinearizationAudit {
  /** Number of positive (t > 0, q_t > 0) points usable in t / q_t vs t regression. */
  readonly linearizedPointCount: number;
  /** Apparent q_e = 1 / slope from Type-1 linearized t / q_t = 1 / (k_2 * q_e^2) + (1 / q_e) * t. */
  readonly linearizedQe: number | undefined;
  /** Apparent k_2 = slope^2 / intercept from Type-1 linearized t / q_t vs t. */
  readonly linearizedK2: number | undefined;
  /** Apparent initial sorption rate h_0 = 1 / intercept from Type-1 linearized plot. */
  readonly linearizedH0: number | undefined;
  /** Apparent R² in transformed (t vs t / q_t) coordinates — prone to self-correlation of t with t! */
  readonly tOverQtLinearRSquared: number | undefined;
  /** True R² when the linearized (q_e, k_2) parameters are evaluated back in physical q_t space. */
  readonly backTransformedQtRSquared: number | undefined;
  /** True RMSE in physical q_t space produced by the linearized (q_e, k_2) estimates. */
  readonly backTransformedQtRmse: number | undefined;
  /** Spurious R² inflation: R²(t/q_t vs t) - R²_real(q_t). */
  readonly rSquaredSpuriousInflation: number | undefined;
  /** Relative bias (%) of linearized q_e relative to nonlinear q_e. */
  readonly qeRelativeBiasPercent: number | undefined;
  /** Relative bias (%) of linearized k_2 relative to nonlinear k_2. */
  readonly k2RelativeBiasPercent: number | undefined;
  /** Flags significant t/q_t self-correlation distortion (R² inflation >= 0.02 or |k_2 bias| >= 15%). */
  readonly spuriousCorrelationDetected: boolean;
  readonly diagnosticNote: string;
}

export interface HoMcKayPsoFitResult {
  readonly model: "ho_mckay_pso";
  readonly qe: number;
  readonly qeStdErr: number | undefined;
  readonly qeCi95: [number, number] | undefined;
  readonly k2: number;
  readonly k2StdErr: number | undefined;
  readonly k2Ci95: [number, number] | undefined;
  /** Initial adsorption rate h_0 = k_2 * q_e^2 at t -> 0⁺. */
  readonly initialSorptionRateH0: number;
  /** Sorption half-life t_{1/2} = 1 / (k_2 * q_e). */
  readonly halfLifeTime: number;
  /** Time to reach 95% of equilibrium capacity t_{0.95} = 19 / (k_2 * q_e). */
  readonly t95EquilibriumTime: number;
  readonly metrics: KineticGoodnessOfFit;
  readonly spuriousLinearizationAudit: PsoSpuriousLinearizationAudit;
  readonly predictedPoints: readonly AdsorptionPredictedPoint[];
}

export interface ElovichParams {
  /** Initial chemisorption rate alpha (> 0, e.g. mg·g⁻¹·min⁻¹). */
  readonly alpha: number;
  /** Desorption / surface-coverage activation constant beta (> 0, e.g. g·mg⁻¹). */
  readonly beta: number;
}

export interface ChienClaytonLinearSummary {
  readonly alpha: number | undefined;
  readonly beta: number | undefined;
  readonly intercept: number;
  readonly slope: number;
  readonly lnTimeRSquared: number;
  readonly minAlphaBetaT: number | undefined;
  /** True when min_{t>0}(alpha * beta * t) >= 5 so ln(1 + alpha*beta*t) ~= ln(alpha*beta*t). */
  readonly asymptoticRegimeValid: boolean;
}

export interface ElovichFitOptions {
  /**
   * - `"exact_nonlinear"` (default): fits exact integrated q_t = (1 / beta) * ln(1 + alpha * beta * t),
   *   valid across all t >= 0 including t = 0 and early times where alpha * beta * t ~ O(1).
   * - `"chien_clayton_linear"`: fits Chien-Clayton high-coverage asymptotic form
   *   q_t = (1 / beta) * ln(alpha * beta) + (1 / beta) * ln(t) over t > 0 points.
   */
  readonly form?: "exact_nonlinear" | "chien_clayton_linear";
}

export interface ElovichFitResult {
  readonly model: "elovich";
  readonly form: "exact_nonlinear" | "chien_clayton_linear";
  readonly alpha: number;
  readonly alphaStdErr: number | undefined;
  readonly alphaCi95: [number, number] | undefined;
  readonly beta: number;
  readonly betaStdErr: number | undefined;
  readonly betaCi95: [number, number] | undefined;
  /** Characteristic chemisorption site-density scale 1 / beta (same units as q_t). */
  readonly siteDensityFactorInvBeta: number;
  /** Characteristic Elovich induction time t_0 = 1 / (alpha * beta). */
  readonly characteristicTimeT0: number;
  readonly metrics: KineticGoodnessOfFit;
  readonly chienClaytonLinear: ChienClaytonLinearSummary | undefined;
  readonly predictedPoints: readonly AdsorptionPredictedPoint[];
}

export type WeberMorrisStageRole =
  | "sole_intraparticle_diffusion"
  | "coupled_film_and_intraparticle_diffusion"
  | "external_boundary_layer_or_macropore_diffusion"
  | "intraparticle_pore_diffusion"
  | "equilibrium_saturation_plateau";

export type WeberMorrisRegimeClassification =
  | "sole_intraparticle_diffusion"
  | "boundary_layer_assisted_single_stage"
  | "two_stage_boundary_layer_to_pore_diffusion"
  | "two_stage_diffusion_to_equilibrium_plateau"
  | "three_stage_film_pore_equilibrium";

export type WuInitialAdsorptionZone =
  | "zone_0_no_initial_boundary_effect"
  | "zone_1_weak_initial_adsorption"
  | "zone_2_intermediate_initial_adsorption"
  | "zone_3_strong_initial_adsorption"
  | "zone_4_approaching_complete_initial_adsorption";

export interface WeberMorrisStageFit {
  readonly stageIndex: number;
  readonly role: WeberMorrisStageRole;
  readonly pointCount: number;
  readonly startTime: number;
  readonly endTime: number;
  readonly startSqrtTime: number;
  readonly endSqrtTime: number;
  /** Intraparticle diffusion rate constant k_{id,s} (e.g. mg·g⁻¹·min⁻⁰·⁵). */
  readonly kid: number;
  readonly kidStdErr: number | undefined;
  readonly kidCi95: [number, number] | undefined;
  /** Boundary-layer thickness intercept C_s (same units as q_t). */
  readonly interceptC: number;
  readonly interceptCStdErr: number | undefined;
  readonly interceptCCi95: [number, number] | undefined;
  /** True if 0 lies within the 95% Student-t CI of C_s (or |C_s| <= origin tolerance). */
  readonly passesThroughOrigin: boolean;
  readonly rSquared: number;
  readonly rmse: number;
}

export interface WeberMorrisBreakpoint {
  readonly fromStage: number;
  readonly toStage: number;
  /** Analytical / bounded transition coordinate t^0.5 where adjacent diffusion lines intersect. */
  readonly transitionSqrtTime: number;
  /** Transition contact time t = (transitionSqrtTime)^2. */
  readonly transitionTime: number;
}

export interface WeberMorrisFitOptions {
  /** Maximum number of piecewise linear stages K in {1, 2, 3} to consider (default: 3). */
  readonly maxSegments?: 1 | 2 | 3;
  /** Force an exact number of piecewise stages K in {1, 2, 3} instead of automatic BIC+F selection. */
  readonly fixedSegments?: 1 | 2 | 3;
  /** Minimum points required in every linear stage (default: 3; must be >= 2). */
  readonly minPointsPerSegment?: number;
  /**
   * Whether to include (t = 0, q_t = 0) in Weber-Morris regression (default: `false`,
   * avoiding artificial downward bias on the boundary-layer intercept C per Tran et al. 2017).
   */
  readonly includeZeroTime?: boolean;
  /** Optional relative tolerance |C| / q_ref below which C is treated as passing through the origin. */
  readonly originToleranceFraction?: number;
  /** Optional spherical adsorbent particle radius r_p in cm (> 0) for Crank D_eff estimation. */
  readonly particleRadiusCm?: number;
  /** Optional reference equilibrium capacity q_e (> 0) for Crank D_eff (defaults to max observed q_t). */
  readonly equilibriumQe?: number;
}

export interface WeberMorrisPredictedPoint extends AdsorptionPredictedPoint {
  readonly stageIndex: number;
}

export interface WeberMorrisFitResult {
  readonly model: "weber_morris_intraparticle";
  readonly segmentCount: 1 | 2 | 3;
  readonly regime: WeberMorrisRegimeClassification;
  /** True only when a single Weber-Morris line fits the entire profile AND passes through the origin (C = 0). */
  readonly isIntraparticleSoleRateLimiting: boolean;
  /** Effective boundary-layer intercept C governing the intraparticle pore-diffusion regime. */
  readonly boundaryLayerThicknessC: number;
  /** Dimensionless ratio C / q_ref quantifying fractional uptake governed by rapid boundary-layer transfer. */
  readonly boundaryLayerRatioCtoQref: number;
  /** Wu-Tseng-Juang (2009) initial adsorption factor R_i = 1 - C / q_ref. */
  readonly initialAdsorptionFactorRi: number;
  readonly initialAdsorptionZone: WuInitialAdsorptionZone;
  /** Intraparticle pore-diffusion rate constant k_{id} (Stage 2 when multi-stage pore regime exists, else Stage 1). */
  readonly poreDiffusionKid: number;
  /** Crank short-time spherical effective pore diffusivity D_eff = (pi / 36) * (k_id * r_p / q_e)^2 in cm²·min⁻¹. */
  readonly effectivePoreDiffusivityCm2PerMin: number | undefined;
  /** Crank short-time spherical effective pore diffusivity D_eff in cm²·s⁻¹ ( assuming time is in min ). */
  readonly effectivePoreDiffusivityCm2PerSec: number | undefined;
  readonly stages: readonly WeberMorrisStageFit[];
  readonly breakpoints: readonly WeberMorrisBreakpoint[];
  /** Reference single-line Weber-Morris fit across all evaluated points for direct curvature comparison. */
  readonly singleLineReference: WeberMorrisStageFit;
  readonly overallRSquared: number;
  readonly overallRmse: number;
  readonly mechanisticSummary: string;
  readonly predictedPoints: readonly WeberMorrisPredictedPoint[];
}

export type ReactionKineticModelId = "lagergren_pfo" | "ho_mckay_pso" | "elovich";

export interface KineticModelRankingEntry {
  readonly model: ReactionKineticModelId;
  readonly rank: number;
  readonly rSquared: number;
  readonly rmse: number;
  readonly aic: number;
  readonly aicc: number | undefined;
  readonly bic: number;
  /** Difference from the best model's AICc (or AIC if N <= 3). */
  readonly deltaCriterion: number;
  /** Normalized Akaike model weight exp(-0.5 * delta) / sum_j exp(-0.5 * delta_j) in [0, 1]. */
  readonly akaikeWeight: number;
}

export interface BatchAdsorptionKineticsAnalysis {
  readonly pfo: LagergrenPfoFitResult;
  readonly pso: HoMcKayPsoFitResult;
  readonly elovich: ElovichFitResult;
  readonly weberMorris: WeberMorrisFitResult;
  readonly bestReactionModel: ReactionKineticModelId;
  readonly ranking: readonly KineticModelRankingEntry[];
  /**
   * True when naive linearized `t / q_t vs t` achieves R² >= 0.98 yet nonlinear q_t-space comparison
   * identifies PFO or Elovich (not PSO!) as the superior kinetic mechanism.
   */
  readonly linearizedPsoMisleadingWarning: boolean;
  readonly mechanisticInterpretation: string;
}

/**
 * Lanczos approximation for ln(Γ(z)) accurate to ~15 significant digits for z > 0.
 */
function logGamma(z: number): number {
  const coefficients = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ] as const;

  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }

  const zm1 = z - 1;
  let series = coefficients[0];
  for (let i = 1; i < coefficients.length; i += 1) {
    series += coefficients[i]! / (zm1 + i);
  }
  const t = zm1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(series);
}

function incompleteBetaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 200;
  const epsilon = 3e-16;
  const fpMin = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) {
    d = fpMin;
  }
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) < epsilon) {
      break;
    }
  }

  return h;
}

function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  const logPrefactor =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const prefactor = Math.exp(logPrefactor);

  if (x < (a + 1) / (a + b + 2)) {
    return (prefactor * incompleteBetaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (prefactor * incompleteBetaContinuedFraction(b, a, 1 - x)) / b;
}

function studentTCdfPositive(t: number, df: number): number {
  const x = df / (df + t * t);
  return 1 - 0.5 * regularizedIncompleteBeta(0.5 * df, 0.5, x);
}

function cornishFisherT975(df: number): number {
  const z = NORMAL_Z_0975;
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  const z9 = z7 * z2;

  const g1 = (z3 + z) / 4;
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  const g4 = (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / 92160;

  return z + g1 / df + g2 / (df * df) + g3 / (df * df * df) + g4 / (df * df * df * df);
}

/**
 * Exact two-tailed 95% Student-t quantile t_{0.975, df} for df >= 1 (`undefined` when df < 1).
 */
export function studentTCritical95TwoTailed(df: number): number | undefined {
  if (!Number.isFinite(df) || df < 1) {
    return undefined;
  }
  if (df === 1) {
    return Math.tan(0.475 * Math.PI);
  }
  if (df === 2) {
    return Math.sqrt(722 / 39);
  }
  if (df >= 10_000) {
    return cornishFisherT975(df);
  }

  let low = NORMAL_Z_0975;
  let high = 13.0;
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = 0.5 * (low + high);
    if (studentTCdfPositive(mid, df) < 0.975) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return 0.5 * (low + high);
}

/**
 * Computes batch adsorption uptake q_t = (C_0 - C_t) * V / m, removal efficiency %R, and distribution ratio K_d.
 */
export function computeBatchAdsorptionUptake(input: BatchUptakeInput): BatchUptakeResult {
  const { initialConcentration, concentrationAtTime, solutionVolumeL, adsorbentMassG } = input;
  if (!Number.isFinite(initialConcentration) || initialConcentration < 0) {
    throw new RangeError(
      `initialConcentration (${initialConcentration}) must be finite and >= 0.`,
    );
  }
  if (!Number.isFinite(concentrationAtTime) || concentrationAtTime < 0) {
    throw new RangeError(`concentrationAtTime (${concentrationAtTime}) must be finite and >= 0.`);
  }
  if (concentrationAtTime > initialConcentration) {
    throw new RangeError(
      `concentrationAtTime (${concentrationAtTime}) cannot exceed initialConcentration (${initialConcentration}) in positive adsorption mass balance.`,
    );
  }
  if (!Number.isFinite(solutionVolumeL) || !(solutionVolumeL > 0)) {
    throw new RangeError(`solutionVolumeL (${solutionVolumeL}) must be finite and > 0 L.`);
  }
  if (!Number.isFinite(adsorbentMassG) || !(adsorbentMassG > 0)) {
    throw new RangeError(`adsorbentMassG (${adsorbentMassG}) must be finite and > 0 g.`);
  }

  const deltaC = initialConcentration - concentrationAtTime;
  const qt = (deltaC * solutionVolumeL) / adsorbentMassG;
  const removalEfficiencyPercent =
    initialConcentration > 0 ? (100 * deltaC) / initialConcentration : 0;
  const distributionRatioKdLPerG =
    concentrationAtTime > 0 ? qt / concentrationAtTime : undefined;

  return {
    qt,
    removalEfficiencyPercent,
    distributionRatioKdLPerG,
  };
}

/**
 * Converts a batch solution concentration decay curve (t, C_t) into adsorption kinetic uptake points (t, q_t).
 */
export function convertConcentrationSeriesToKineticPoints(
  series: ReadonlyArray<{
    readonly time: number;
    readonly concentration: number;
    readonly sigmaConcentration?: number;
  }>,
  batch: {
    readonly initialConcentration: number;
    readonly solutionVolumeL: number;
    readonly adsorbentMassG: number;
  },
): AdsorptionKineticPoint[] {
  if (!Array.isArray(series) || series.length === 0) {
    throw new RangeError("Concentration series must contain at least one time point.");
  }
  const scale = batch.solutionVolumeL / batch.adsorbentMassG;
  return series.map((item, idx) => {
    if (!Number.isFinite(item.time) || item.time < 0) {
      throw new RangeError(`Series point at index ${idx} has invalid time (${item.time}); must be >= 0.`);
    }
    const { qt } = computeBatchAdsorptionUptake({
      initialConcentration: batch.initialConcentration,
      concentrationAtTime: item.concentration,
      solutionVolumeL: batch.solutionVolumeL,
      adsorbentMassG: batch.adsorbentMassG,
    });
    if (item.sigmaConcentration !== undefined) {
      if (!Number.isFinite(item.sigmaConcentration) || item.sigmaConcentration < 0) {
        throw new RangeError(
          `Series point at index ${idx} has invalid sigmaConcentration (${item.sigmaConcentration}); must be >= 0.`,
        );
      }
      return {
        time: item.time,
        qt,
        sigmaQt: item.sigmaConcentration * scale,
      };
    }
    return { time: item.time, qt };
  });
}

interface NormalizedAdsorptionPoint {
  readonly time: number;
  readonly sqrtTime: number;
  readonly qt: number;
  readonly sigmaQt: number | undefined;
  readonly weight: number;
}

interface NormalizedDataset {
  readonly points: readonly NormalizedAdsorptionPoint[];
  readonly isWeighted: boolean;
  readonly minPositiveTime: number;
  readonly maxTime: number;
  readonly maxQt: number;
}

function normalizeAdsorptionPoints(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
  minRequiredPoints = 3,
): NormalizedDataset {
  if (!Array.isArray(rawPoints) || rawPoints.length < minRequiredPoints) {
    throw new RangeError(
      `At least ${minRequiredPoints} adsorption kinetic data points are required (received ${Array.isArray(rawPoints) ? rawPoints.length : 0}).`,
    );
  }

  for (let i = 0; i < rawPoints.length; i += 1) {
    const pt = rawPoints[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.time) || pt.time < 0) {
      throw new RangeError(`Point at index ${i} has invalid time (${pt.time}); must be finite and >= 0.`);
    }
    if (!Number.isFinite(pt.qt) || pt.qt < 0) {
      throw new RangeError(`Point at index ${i} has invalid qt (${pt.qt}); must be finite and >= 0.`);
    }
    if (pt.sigmaQt !== undefined && (!Number.isFinite(pt.sigmaQt) || pt.sigmaQt < 0)) {
      throw new RangeError(
        `Point at index ${i} has invalid sigmaQt (${pt.sigmaQt}); uncertainty must be finite and >= 0.`,
      );
    }
  }

  const sorted = [...rawPoints].sort((a, b) => a.time - b.time || a.qt - b.qt);
  const isWeighted = sorted.every((pt) => pt.sigmaQt !== undefined && pt.sigmaQt > 0);

  const distinctPositiveTimes = new Set<number>();
  let minPositiveTime = Number.POSITIVE_INFINITY;
  let maxTime = 0;
  let maxQt = 0;

  const points: NormalizedAdsorptionPoint[] = sorted.map((pt) => {
    if (pt.time > 0) {
      distinctPositiveTimes.add(pt.time);
      if (pt.time < minPositiveTime) {
        minPositiveTime = pt.time;
      }
    }
    if (pt.time > maxTime) {
      maxTime = pt.time;
    }
    if (pt.qt > maxQt) {
      maxQt = pt.qt;
    }
    const weight = isWeighted ? 1 / (pt.sigmaQt! * pt.sigmaQt!) : 1;
    return {
      time: pt.time,
      sqrtTime: Math.sqrt(pt.time),
      qt: pt.qt,
      sigmaQt: pt.sigmaQt,
      weight,
    };
  });

  if (distinctPositiveTimes.size < 2) {
    throw new RangeError(
      "At least 2 distinct positive contact times (t > 0) are required to fit adsorption kinetics.",
    );
  }
  if (!(maxQt > 0)) {
    throw new RangeError(
      "Adsorption uptake qt must be strictly positive (> 0) for at least one contact time.",
    );
  }

  return {
    points,
    isWeighted,
    minPositiveTime,
    maxTime,
    maxQt,
  };
}

function buildGoodnessOfFit(
  points: readonly NormalizedAdsorptionPoint[],
  predictedQt: readonly number[],
  parameterCount: number,
  isWeighted: boolean,
): KineticGoodnessOfFit {
  const n = points.length;
  let weightSum = 0;
  let weightedMeanQ = 0;
  for (let i = 0; i < n; i += 1) {
    const pt = points[i]!;
    weightSum += pt.weight;
    weightedMeanQ += pt.weight * pt.qt;
  }
  weightedMeanQ /= weightSum;

  let sse = 0;
  let weightedRss = 0;
  let weightedTss = 0;
  let unweightedTss = 0;
  let meanUnweighted = 0;
  for (let i = 0; i < n; i += 1) {
    meanUnweighted += points[i]!.qt;
  }
  meanUnweighted /= n;

  let relErrorSum = 0;
  let positiveQCount = 0;

  for (let i = 0; i < n; i += 1) {
    const pt = points[i]!;
    const qHat = predictedQt[i]!;
    const resid = pt.qt - qHat;
    sse += resid * resid;
    weightedRss += pt.weight * resid * resid;
    const dqW = pt.qt - weightedMeanQ;
    weightedTss += pt.weight * dqW * dqW;
    const dqU = pt.qt - meanUnweighted;
    unweightedTss += dqU * dqU;

    if (pt.qt > 0) {
      relErrorSum += Math.abs(resid) / pt.qt;
      positiveQCount += 1;
    }
  }

  const rSquared =
    weightedTss <= 0
      ? weightedRss <= 1e-24
        ? 1
        : 0
      : Math.min(1, 1 - weightedRss / weightedTss);

  const degreesOfFreedom = n - parameterCount;
  const adjustedRSquared =
    degreesOfFreedom >= 1 && n > 1
      ? Math.min(1, 1 - ((1 - rSquared) * (n - 1)) / degreesOfFreedom)
      : undefined;

  const rmse = Math.sqrt(sse / n);
  const residualStdError = degreesOfFreedom >= 1 ? Math.sqrt(sse / degreesOfFreedom) : undefined;
  const reducedChiSquared =
    isWeighted && degreesOfFreedom >= 1 ? weightedRss / degreesOfFreedom : undefined;
  const averageRelativeErrorPercent =
    positiveQCount > 0 ? (100 * relErrorSum) / positiveQCount : 0;

  // Guard log(0) on exact noiseless test curves while preserving ordering and ΔAIC differences
  const sseFloor = 1e-30 * Math.max(1, unweightedTss);
  const safeMse = Math.max(sse, sseFloor) / n;
  const aic = n * Math.log(safeMse) + 2 * parameterCount;
  const aicc =
    n > parameterCount + 1
      ? aic + (2 * parameterCount * (parameterCount + 1)) / (n - parameterCount - 1)
      : undefined;
  const bic = n * Math.log(safeMse) + parameterCount * Math.log(n);

  return {
    sampleCount: n,
    parameterCount,
    degreesOfFreedom,
    sse,
    weightedRss,
    rSquared,
    adjustedRSquared,
    rmse,
    residualStdError,
    reducedChiSquared,
    averageRelativeErrorPercent,
    aic,
    aicc,
    bic,
    isWeighted,
  };
}

/**
 * Golden-section 1D minimizer on [a, b].
 */
function goldenSectionMinimize(
  fn: (x: number) => number,
  left: number,
  right: number,
  iterations = 80,
): { readonly x: number; readonly fx: number } {
  const invPhi = (Math.sqrt(5) - 1) / 2;
  const invPhi2 = (3 - Math.sqrt(5)) / 2;

  let a = left;
  let b = right;
  let h = b - a;
  if (!(h > 0)) {
    const val = fn(a);
    return { x: a, fx: val };
  }

  let c = a + invPhi2 * h;
  let d = a + invPhi * h;
  let fc = fn(c);
  let fd = fn(d);

  for (let iter = 0; iter < iterations; iter += 1) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      h = invPhi * h;
      c = a + invPhi2 * h;
      fc = fn(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      h = invPhi * h;
      d = a + invPhi * h;
      fd = fn(d);
    }
  }

  return fc < fd ? { x: c, fx: fc } : { x: d, fx: fd };
}

/**
 * Multi-basin 1D grid + golden-section global minimizer for Golub-Pereyra variable projection.
 */
function globalMinimize1D(
  fn: (u: number) => number,
  uMin: number,
  uMax: number,
  gridSteps = 400,
): number {
  const step = (uMax - uMin) / gridSteps;
  const us = new Array<number>(gridSteps + 1);
  const fs = new Array<number>(gridSteps + 1);

  for (let i = 0; i <= gridSteps; i += 1) {
    const u = uMin + i * step;
    us[i] = u;
    fs[i] = fn(u);
  }

  const candidateIndices: number[] = [];
  for (let i = 1; i < gridSteps; i += 1) {
    if (fs[i]! <= fs[i - 1]! && fs[i]! <= fs[i + 1]!) {
      candidateIndices.push(i);
    }
  }
  candidateIndices.push(0, gridSteps);
  candidateIndices.sort((i, j) => fs[i]! - fs[j]!);

  const topCount = Math.min(4, candidateIndices.length);
  let bestU = us[candidateIndices[0]!]!;
  let bestF = fs[candidateIndices[0]!]!;

  for (let k = 0; k < topCount; k += 1) {
    const idx = candidateIndices[k]!;
    const left = us[Math.max(0, idx - 1)]!;
    const right = us[Math.min(gridSteps, idx + 1)]!;
    const refined = goldenSectionMinimize(fn, left, right, 85);
    if (refined.fx < bestF) {
      bestF = refined.fx;
      bestU = refined.x;
    }
  }

  return bestU;
}

interface TwoParamLmModel {
  readonly evaluate: (
    p1: number,
    p2: number,
    t: number,
  ) => { readonly qHat: number; readonly j1: number; readonly j2: number };
  readonly p1Bounds: readonly [number, number];
  readonly p2Bounds: readonly [number, number];
}

interface TwoParamLmSolution {
  readonly p1: number;
  readonly p2: number;
  readonly p1StdErr: number | undefined;
  readonly p2StdErr: number | undefined;
  readonly p1Ci95: [number, number] | undefined;
  readonly p2Ci95: [number, number] | undefined;
  readonly predictedQt: readonly number[];
}

/**
 * 2-Parameter Levenberg-Marquardt nonlinear least-squares polisher & Gauss-Newton covariance estimator.
 */
function solveTwoParamLevenbergMarquardt(
  points: readonly NormalizedAdsorptionPoint[],
  isWeighted: boolean,
  initialP1: number,
  initialP2: number,
  model: TwoParamLmModel,
): TwoParamLmSolution {
  const n = points.length;
  const [p1Min, p1Max] = model.p1Bounds;
  const [p2Min, p2Max] = model.p2Bounds;

  let p1 = Math.min(p1Max, Math.max(p1Min, initialP1));
  let p2 = Math.min(p2Max, Math.max(p2Min, initialP2));

  const evalRss = (cand1: number, cand2: number): number => {
    let rss = 0;
    for (let i = 0; i < n; i += 1) {
      const pt = points[i]!;
      const { qHat } = model.evaluate(cand1, cand2, pt.time);
      if (!Number.isFinite(qHat)) {
        return Number.POSITIVE_INFINITY;
      }
      const r = pt.qt - qHat;
      rss += pt.weight * r * r;
    }
    return rss;
  };

  let currentRss = evalRss(p1, p2);
  let lambda = 1e-6;

  for (let iter = 0; iter < 80; iter += 1) {
    let jtwj11 = 0;
    let jtwj12 = 0;
    let jtwj22 = 0;
    let jtwr1 = 0;
    let jtwr2 = 0;

    for (let i = 0; i < n; i += 1) {
      const pt = points[i]!;
      const { qHat, j1, j2 } = model.evaluate(p1, p2, pt.time);
      const r = pt.qt - qHat;
      const w = pt.weight;
      jtwj11 += w * j1 * j1;
      jtwj12 += w * j1 * j2;
      jtwj22 += w * j2 * j2;
      jtwr1 += w * j1 * r;
      jtwr2 += w * j2 * r;
    }

    if (currentRss === 0) {
      break;
    }

    const d11 = jtwj11 + lambda * Math.max(jtwj11, 1e-30);
    const d22 = jtwj22 + lambda * Math.max(jtwj22, 1e-30);
    const det = d11 * d22 - jtwj12 * jtwj12;
    if (!(det > 1e-300) || !Number.isFinite(det)) {
      lambda *= 10;
      if (lambda > 1e12) {
        break;
      }
      continue;
    }

    const dp1 = (d22 * jtwr1 - jtwj12 * jtwr2) / det;
    const dp2 = (d11 * jtwr2 - jtwj12 * jtwr1) / det;

    if (
      Math.abs(dp1) <= 1e-15 * Math.max(Math.abs(p1), p1Min) &&
      Math.abs(dp2) <= 1e-15 * Math.max(Math.abs(p2), p2Min)
    ) {
      break;
    }

    const cand1 = Math.min(p1Max, Math.max(p1Min, p1 + dp1));
    const cand2 = Math.min(p2Max, Math.max(p2Min, p2 + dp2));
    const candRss = evalRss(cand1, cand2);

    if (candRss < currentRss) {
      const relStep =
        Math.abs(cand1 - p1) / Math.max(Math.abs(p1), p1Min) +
        Math.abs(cand2 - p2) / Math.max(Math.abs(p2), p2Min);
      p1 = cand1;
      p2 = cand2;
      currentRss = candRss;
      lambda = Math.max(1e-12, lambda * 0.25);
      if (relStep < 1e-14) {
        break;
      }
    } else {
      lambda *= 8;
      if (lambda > 1e12) {
        break;
      }
    }
  }

  const predictedQt = new Array<number>(n);
  let jtwj11 = 0;
  let jtwj12 = 0;
  let jtwj22 = 0;
  let finalRssW = 0;

  for (let i = 0; i < n; i += 1) {
    const pt = points[i]!;
    const { qHat, j1, j2 } = model.evaluate(p1, p2, pt.time);
    predictedQt[i] = qHat;
    const r = pt.qt - qHat;
    const w = pt.weight;
    finalRssW += w * r * r;
    jtwj11 += w * j1 * j1;
    jtwj12 += w * j1 * j2;
    jtwj22 += w * j2 * j2;
  }

  const df = n - 2;
  const tCrit = studentTCritical95TwoTailed(df);
  let p1StdErr: number | undefined;
  let p2StdErr: number | undefined;
  let p1Ci95: [number, number] | undefined;
  let p2Ci95: [number, number] | undefined;

  const det = jtwj11 * jtwj22 - jtwj12 * jtwj12;
  const condCheck = det > 1e-24 * jtwj11 * jtwj22 && jtwj11 > 0 && jtwj22 > 0;
  if (df >= 1 && condCheck) {
    const residualMeanSquare = finalRssW / df;
    const varianceScale = isWeighted ? Math.max(1, residualMeanSquare) : residualMeanSquare;
    const varP1 = (varianceScale * jtwj22) / det;
    const varP2 = (varianceScale * jtwj11) / det;
    if (varP1 >= 0 && varP2 >= 0 && Number.isFinite(varP1) && Number.isFinite(varP2)) {
      p1StdErr = Math.sqrt(varP1);
      p2StdErr = Math.sqrt(varP2);
      if (tCrit !== undefined) {
        p1Ci95 = [p1 - tCrit * p1StdErr, p1 + tCrit * p1StdErr];
        p2Ci95 = [p2 - tCrit * p2StdErr, p2 + tCrit * p2StdErr];
      }
    }
  }

  return {
    p1,
    p2,
    p1StdErr,
    p2StdErr,
    p1Ci95,
    p2Ci95,
    predictedQt,
  };
}

/**
 * Evaluates the exact integrated Lagergren Pseudo-First-Order uptake q_t(t) = q_e * (1 - exp(-k_1 * t)).
 */
export function predictLagergrenPfo(params: LagergrenPfoParams, time: number): number {
  if (!Number.isFinite(params.qe) || !(params.qe > 0)) {
    throw new RangeError(`Lagergren PFO qe (${params.qe}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.k1) || !(params.k1 > 0)) {
    throw new RangeError(`Lagergren PFO k1 (${params.k1}) must be finite and > 0.`);
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`Contact time (${time}) must be finite and >= 0.`);
  }
  return params.qe * -Math.expm1(-params.k1 * time);
}

/**
 * Fits the nonlinear Lagergren Pseudo-First-Order (PFO) adsorption kinetic equation:
 *   q_t(t) = q_e * (1 - exp(-k_1 * t))
 * directly in q_t space using global 1D Variable Projection over k_1 + 2D Levenberg-Marquardt refinement.
 */
export function fitLagergrenPfoKinetics(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
): LagergrenPfoFitResult {
  const { points, isWeighted, minPositiveTime, maxTime, maxQt } = normalizeAdsorptionPoints(rawPoints);

  const k1Min = 1e-7 / maxTime;
  const k1Max = 100 / minPositiveTime;

  const evalVarProj = (lnK1: number): { readonly rss: number; readonly qe: number } => {
    const k1 = Math.exp(lnK1);
    let sff = 0;
    let sqf = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const f = -Math.expm1(-k1 * pt.time);
      sff += pt.weight * f * f;
      sqf += pt.weight * pt.qt * f;
    }
    if (!(sff > 0) || !(sqf > 0)) {
      return { rss: Number.POSITIVE_INFINITY, qe: maxQt };
    }
    const qe = Math.min(1e6 * maxQt, Math.max(1e-9 * maxQt, sqf / sff));
    let rss = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const f = -Math.expm1(-k1 * pt.time);
      const r = pt.qt - qe * f;
      rss += pt.weight * r * r;
    }
    return { rss, qe };
  };

  const bestLnK1 = globalMinimize1D(
    (u) => evalVarProj(u).rss,
    Math.log(k1Min),
    Math.log(k1Max),
    400,
  );
  const initK1 = Math.exp(bestLnK1);
  const initQe = evalVarProj(bestLnK1).qe;

  const lm = solveTwoParamLevenbergMarquardt(points, isWeighted, initQe, initK1, {
    p1Bounds: [1e-9 * maxQt, 1e6 * maxQt],
    p2Bounds: [1e-9 / maxTime, 1e4 / minPositiveTime],
    evaluate: (qe, k1, t) => {
      const expTerm = Math.exp(-k1 * t);
      const f = -Math.expm1(-k1 * t);
      return {
        qHat: qe * f,
        j1: f,
        j2: qe * t * expTerm,
      };
    },
  });

  const qe = lm.p1;
  const k1 = lm.p2;
  const metrics = buildGoodnessOfFit(points, lm.predictedQt, 2, isWeighted);

  const predictedPoints: AdsorptionPredictedPoint[] = points.map((pt, i) => ({
    time: pt.time,
    sqrtTime: pt.sqrtTime,
    observedQt: pt.qt,
    predictedQt: lm.predictedQt[i]!,
    residualQt: pt.qt - lm.predictedQt[i]!,
    weight: pt.weight,
  }));

  return {
    model: "lagergren_pfo",
    qe,
    qeStdErr: lm.p1StdErr,
    qeCi95: lm.p1Ci95,
    k1,
    k1StdErr: lm.p2StdErr,
    k1Ci95: lm.p2Ci95,
    initialSorptionRateH0: k1 * qe,
    halfLifeTime: Math.LN2 / k1,
    t95EquilibriumTime: Math.log(20) / k1,
    metrics,
    predictedPoints,
  };
}

/**
 * Evaluates the exact integrated Ho-McKay Pseudo-Second-Order uptake q_t(t) = (q_e^2 * k_2 * t) / (1 + q_e * k_2 * t).
 */
export function predictHoMcKayPso(params: HoMcKayPsoParams, time: number): number {
  if (!Number.isFinite(params.qe) || !(params.qe > 0)) {
    throw new RangeError(`Ho-McKay PSO qe (${params.qe}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.k2) || !(params.k2 > 0)) {
    throw new RangeError(`Ho-McKay PSO k2 (${params.k2}) must be finite and > 0.`);
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`Contact time (${time}) must be finite and >= 0.`);
  }
  const gammaT = params.qe * params.k2 * time;
  return (params.qe * gammaT) / (1 + gammaT);
}

interface SimpleOlsResult {
  readonly intercept: number;
  readonly slope: number;
  readonly interceptStdErr: number | undefined;
  readonly slopeStdErr: number | undefined;
  readonly interceptCi95: [number, number] | undefined;
  readonly slopeCi95: [number, number] | undefined;
  readonly rSquared: number;
  readonly sse: number;
  readonly rmse: number;
  readonly degreesOfFreedom: number;
}

function fitSimpleLinearOls(xs: readonly number[], ys: readonly number[]): SimpleOlsResult {
  const n = xs.length;
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i += 1) {
    meanX += xs[i]!;
    meanY += ys[i]!;
  }
  meanX /= n;
  meanY /= n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (!(sxx > 1e-30)) {
    throw new RangeError("At least 2 distinct x coordinates are required for linear regression.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let sse = 0;
  for (let i = 0; i < n; i += 1) {
    const resid = ys[i]! - (intercept + slope * xs[i]!);
    sse += resid * resid;
  }

  const rSquared =
    syy <= 0 ? (sse <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - sse / syy));
  const rmse = Math.sqrt(sse / n);
  const df = n - 2;
  const tCrit = studentTCritical95TwoTailed(df);

  let interceptStdErr: number | undefined;
  let slopeStdErr: number | undefined;
  let interceptCi95: [number, number] | undefined;
  let slopeCi95: [number, number] | undefined;

  if (df >= 1) {
    const mse = sse / df;
    slopeStdErr = Math.sqrt(mse / sxx);
    interceptStdErr = Math.sqrt(mse * (1 / n + (meanX * meanX) / sxx));
    if (tCrit !== undefined) {
      slopeCi95 = [slope - tCrit * slopeStdErr, slope + tCrit * slopeStdErr];
      interceptCi95 = [intercept - tCrit * interceptStdErr, intercept + tCrit * interceptStdErr];
    }
  }

  return {
    intercept,
    slope,
    interceptStdErr,
    slopeStdErr,
    interceptCi95,
    slopeCi95,
    rSquared,
    sse,
    rmse,
    degreesOfFreedom: df,
  };
}

/**
 * Audits the notorious Type-1 linearized Ho-McKay plot (`t / q_t = 1 / (k_2 * q_e^2) + (1 / q_e) * t`)
 * for spurious self-correlation bias (because time `t` appears on both axes!) and variance distortion.
 */
export function auditLinearizedPsoSpuriousBias(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
  nonlinearReference?: HoMcKayPsoParams,
): PsoSpuriousLinearizationAudit {
  const { points } = normalizeAdsorptionPoints(rawPoints);
  const valid = points.filter((pt) => pt.time > 0 && pt.qt > 0);
  const distinctValidTimes = new Set(valid.map((pt) => pt.time));

  if (valid.length < 2 || distinctValidTimes.size < 2) {
    return {
      linearizedPointCount: valid.length,
      linearizedQe: undefined,
      linearizedK2: undefined,
      linearizedH0: undefined,
      tOverQtLinearRSquared: undefined,
      backTransformedQtRSquared: undefined,
      backTransformedQtRmse: undefined,
      rSquaredSpuriousInflation: undefined,
      qeRelativeBiasPercent: undefined,
      k2RelativeBiasPercent: undefined,
      spuriousCorrelationDetected: false,
      diagnosticNote: "Insufficient positive (t > 0, q_t > 0) observations for t/q_t linearization audit.",
    };
  }

  const ts = valid.map((pt) => pt.time);
  const tOverQts = valid.map((pt) => pt.time / pt.qt);
  const ols = fitSimpleLinearOls(ts, tOverQts);

  if (!(ols.slope > 0) || !(ols.intercept > 0)) {
    return {
      linearizedPointCount: valid.length,
      linearizedQe: ols.slope > 0 ? 1 / ols.slope : undefined,
      linearizedK2: undefined,
      linearizedH0: ols.intercept > 0 ? 1 / ols.intercept : undefined,
      tOverQtLinearRSquared: ols.rSquared,
      backTransformedQtRSquared: undefined,
      backTransformedQtRmse: undefined,
      rSquaredSpuriousInflation: undefined,
      qeRelativeBiasPercent: undefined,
      k2RelativeBiasPercent: undefined,
      spuriousCorrelationDetected: true,
      diagnosticNote:
        "Type-1 linearized t/q_t vs t produced a non-positive intercept or slope (unphysical negative k_2 or q_e) despite apparent t/q_t correlation.",
    };
  }

  const linearizedQe = 1 / ols.slope;
  const linearizedH0 = 1 / ols.intercept;
  const linearizedK2 = (ols.slope * ols.slope) / ols.intercept;

  let meanQ = 0;
  for (let i = 0; i < points.length; i += 1) {
    meanQ += points[i]!.qt;
  }
  meanQ /= points.length;

  let sseReal = 0;
  let tssReal = 0;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    const qHat = predictHoMcKayPso({ qe: linearizedQe, k2: linearizedK2 }, pt.time);
    const r = pt.qt - qHat;
    const dq = pt.qt - meanQ;
    sseReal += r * r;
    tssReal += dq * dq;
  }

  const backTransformedQtRSquared = tssReal > 0 ? Math.min(1, 1 - sseReal / tssReal) : 1;
  const backTransformedQtRmse = Math.sqrt(sseReal / points.length);
  const rSquaredSpuriousInflation = ols.rSquared - backTransformedQtRSquared;

  const qeRelativeBiasPercent =
    nonlinearReference !== undefined
      ? (100 * (linearizedQe - nonlinearReference.qe)) / nonlinearReference.qe
      : undefined;
  const k2RelativeBiasPercent =
    nonlinearReference !== undefined
      ? (100 * (linearizedK2 - nonlinearReference.k2)) / nonlinearReference.k2
      : undefined;

  const spuriousCorrelationDetected =
    rSquaredSpuriousInflation >= 0.02 ||
    (k2RelativeBiasPercent !== undefined && Math.abs(k2RelativeBiasPercent) >= 15) ||
    (qeRelativeBiasPercent !== undefined && Math.abs(qeRelativeBiasPercent) >= 10);

  const diagnosticNote = spuriousCorrelationDetected
    ? `Spurious t/q_t self-correlation detected: linearized R²(t/q_t)=${ols.rSquared.toFixed(4)} inflates true q_t-space R²=${backTransformedQtRSquared.toFixed(4)} by +${rSquaredSpuriousInflation.toFixed(4)}` +
      (k2RelativeBiasPercent !== undefined
        ? ` and biases k_2 by ${k2RelativeBiasPercent.toFixed(1)}%.`
        : ".")
    : `Linearized t/q_t R²=${ols.rSquared.toFixed(4)} agrees closely with back-transformed q_t-space R²=${backTransformedQtRSquared.toFixed(4)}; nonlinear fit remains preferred for unbiased error weighting.`;

  return {
    linearizedPointCount: valid.length,
    linearizedQe,
    linearizedK2,
    linearizedH0,
    tOverQtLinearRSquared: ols.rSquared,
    backTransformedQtRSquared,
    backTransformedQtRmse,
    rSquaredSpuriousInflation,
    qeRelativeBiasPercent,
    k2RelativeBiasPercent,
    spuriousCorrelationDetected,
    diagnosticNote,
  };
}

/**
 * Fits the nonlinear Ho-McKay Pseudo-Second-Order (PSO) adsorption kinetic equation:
 *   q_t(t) = (q_e^2 * k_2 * t) / (1 + q_e * k_2 * t)
 * directly in q_t space (avoiding `t / q_t` spurious correlation bias!), and includes a full
 * Type-1 linearization bias audit for quantitative methodological comparison.
 */
export function fitHoMcKayPsoKinetics(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
): HoMcKayPsoFitResult {
  const { points, isWeighted, minPositiveTime, maxTime, maxQt } = normalizeAdsorptionPoints(rawPoints);

  // gamma = q_e * k_2 = 1 / t_{1/2}
  const gammaMin = 1e-7 / maxTime;
  const gammaMax = 1e3 / minPositiveTime;

  const evalVarProj = (lnGamma: number): { readonly rss: number; readonly qe: number } => {
    const gamma = Math.exp(lnGamma);
    let sgg = 0;
    let sqg = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const gt = gamma * pt.time;
      const g = gt / (1 + gt);
      sgg += pt.weight * g * g;
      sqg += pt.weight * pt.qt * g;
    }
    if (!(sgg > 0) || !(sqg > 0)) {
      return { rss: Number.POSITIVE_INFINITY, qe: maxQt };
    }
    const qe = Math.min(1e6 * maxQt, Math.max(1e-9 * maxQt, sqg / sgg));
    let rss = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const gt = gamma * pt.time;
      const g = gt / (1 + gt);
      const r = pt.qt - qe * g;
      rss += pt.weight * r * r;
    }
    return { rss, qe };
  };

  const bestLnGamma = globalMinimize1D(
    (u) => evalVarProj(u).rss,
    Math.log(gammaMin),
    Math.log(gammaMax),
    400,
  );
  const initGamma = Math.exp(bestLnGamma);
  const initQe = evalVarProj(bestLnGamma).qe;
  const initK2 = initGamma / initQe;

  const lm = solveTwoParamLevenbergMarquardt(points, isWeighted, initQe, initK2, {
    p1Bounds: [1e-9 * maxQt, 1e6 * maxQt],
    p2Bounds: [1e-12 / (maxQt * maxTime), 1e6 / (maxQt * minPositiveTime)],
    evaluate: (qe, k2, t) => {
      const gammaT = qe * k2 * t;
      const denom = 1 + gammaT;
      const denom2 = denom * denom;
      return {
        qHat: (qe * gammaT) / denom,
        j1: (gammaT * (2 + gammaT)) / denom2,
        j2: (qe * qe * t) / denom2,
      };
    },
  });

  const qe = lm.p1;
  const k2 = lm.p2;
  const metrics = buildGoodnessOfFit(points, lm.predictedQt, 2, isWeighted);
  const spuriousLinearizationAudit = auditLinearizedPsoSpuriousBias(rawPoints, { qe, k2 });

  const predictedPoints: AdsorptionPredictedPoint[] = points.map((pt, i) => ({
    time: pt.time,
    sqrtTime: pt.sqrtTime,
    observedQt: pt.qt,
    predictedQt: lm.predictedQt[i]!,
    residualQt: pt.qt - lm.predictedQt[i]!,
    weight: pt.weight,
  }));

  return {
    model: "ho_mckay_pso",
    qe,
    qeStdErr: lm.p1StdErr,
    qeCi95: lm.p1Ci95,
    k2,
    k2StdErr: lm.p2StdErr,
    k2Ci95: lm.p2Ci95,
    initialSorptionRateH0: k2 * qe * qe,
    halfLifeTime: 1 / (k2 * qe),
    t95EquilibriumTime: 19 / (k2 * qe),
    metrics,
    spuriousLinearizationAudit,
    predictedPoints,
  };
}

/**
 * Evaluates the exact integrated Elovich chemisorption equation:
 *   q_t(t) = (1 / beta) * ln(1 + alpha * beta * t)
 */
export function predictElovich(params: ElovichParams, time: number): number {
  if (!Number.isFinite(params.alpha) || !(params.alpha > 0)) {
    throw new RangeError(`Elovich alpha (${params.alpha}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.beta) || !(params.beta > 0)) {
    throw new RangeError(`Elovich beta (${params.beta}) must be finite and > 0.`);
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`Contact time (${time}) must be finite and >= 0.`);
  }
  return Math.log1p(params.alpha * params.beta * time) / params.beta;
}

/**
 * Fits the Roginsky-Zeldovich / Elovich chemisorption kinetic equation:
 *   dq_t / dt = alpha * exp(-beta * q_t)  =>  q_t(t) = (1 / beta) * ln(1 + alpha * beta * t)
 * via global 1D Variable Projection over tau = alpha * beta + 2D Levenberg-Marquardt polishing,
 * alongside the Chien-Clayton asymptotic `q_t vs ln(t)` diagnostic.
 */
export function fitElovichKinetics(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
  options?: ElovichFitOptions,
): ElovichFitResult {
  const form = options?.form ?? "exact_nonlinear";
  const { points, isWeighted, minPositiveTime, maxTime, maxQt } = normalizeAdsorptionPoints(rawPoints);

  const posPoints = points.filter((pt) => pt.time > 0);
  let chienClaytonLinear: ChienClaytonLinearSummary | undefined;
  let ccTauSeed: number | undefined;

  if (posPoints.length >= 2) {
    const lnTs = posPoints.map((pt) => Math.log(pt.time));
    const qPos = posPoints.map((pt) => pt.qt);
    const ccOls = fitSimpleLinearOls(lnTs, qPos);
    if (ccOls.slope > 1e-15) {
      const betaCC = 1 / ccOls.slope;
      const logTauCC = Math.min(200, Math.max(-60, ccOls.intercept / ccOls.slope));
      const tauCC = Math.exp(logTauCC);
      const alphaCC = tauCC / betaCC;
      const minAlphaBetaT = tauCC * minPositiveTime;
      ccTauSeed = tauCC;
      chienClaytonLinear = {
        alpha: alphaCC,
        beta: betaCC,
        intercept: ccOls.intercept,
        slope: ccOls.slope,
        lnTimeRSquared: ccOls.rSquared,
        minAlphaBetaT,
        asymptoticRegimeValid: minAlphaBetaT >= 5,
      };
    } else {
      chienClaytonLinear = {
        alpha: undefined,
        beta: undefined,
        intercept: ccOls.intercept,
        slope: ccOls.slope,
        lnTimeRSquared: ccOls.rSquared,
        minAlphaBetaT: undefined,
        asymptoticRegimeValid: false,
      };
    }
  }

  if (form === "chien_clayton_linear") {
    if (posPoints.length < 3) {
      throw new RangeError(
        "Chien-Clayton linearized Elovich fit requires at least 3 positive contact-time points (t > 0).",
      );
    }
    if (
      !chienClaytonLinear ||
      chienClaytonLinear.alpha === undefined ||
      chienClaytonLinear.beta === undefined
    ) {
      throw new RangeError(
        "Chien-Clayton linearized Elovich regression produced a non-positive ln(t) slope; data do not show positive chemisorption uptake.",
      );
    }

    const posDataset = normalizeAdsorptionPoints(posPoints, 3);
    const lnTs = posDataset.points.map((pt) => Math.log(pt.time));
    const qs = posDataset.points.map((pt) => pt.qt);
    const ols = fitSimpleLinearOls(lnTs, qs);
    const beta = 1 / ols.slope;
    const alpha = ols.slope * Math.exp(ols.intercept / ols.slope);
    const predictedQt = posDataset.points.map((pt) => ols.intercept + ols.slope * Math.log(pt.time));
    const metrics = buildGoodnessOfFit(posDataset.points, predictedQt, 2, false);

    const betaStdErr =
      ols.slopeStdErr !== undefined ? ols.slopeStdErr / (ols.slope * ols.slope) : undefined;
    const tCrit = studentTCritical95TwoTailed(ols.degreesOfFreedom);
    const betaCi95: [number, number] | undefined =
      betaStdErr !== undefined && tCrit !== undefined
        ? [beta - tCrit * betaStdErr, beta + tCrit * betaStdErr]
        : undefined;

    const predictedPoints: AdsorptionPredictedPoint[] = posDataset.points.map((pt, i) => ({
      time: pt.time,
      sqrtTime: pt.sqrtTime,
      observedQt: pt.qt,
      predictedQt: predictedQt[i]!,
      residualQt: pt.qt - predictedQt[i]!,
      weight: pt.weight,
    }));

    return {
      model: "elovich",
      form,
      alpha,
      alphaStdErr: undefined,
      alphaCi95: undefined,
      beta,
      betaStdErr,
      betaCi95,
      siteDensityFactorInvBeta: 1 / beta,
      characteristicTimeT0: 1 / (alpha * beta),
      metrics,
      chienClaytonLinear,
      predictedPoints,
    };
  }

  // Exact Nonlinear Elovich: q_t(t) = (1 / beta) * ln(1 + tau * t), where tau = alpha * beta
  const tauMin = 1e-8 / maxTime;
  const dynamicTauUpper =
    ccTauSeed !== undefined && Number.isFinite(ccTauSeed)
      ? Math.min(1e30, Math.max(1e6 / minPositiveTime, 100 * ccTauSeed))
      : 1e6 / minPositiveTime;

  const evalVarProj = (lnTau: number): { readonly rss: number; readonly invBeta: number } => {
    const tau = Math.exp(lnTau);
    let shh = 0;
    let sqh = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const h = Math.log1p(tau * pt.time);
      shh += pt.weight * h * h;
      sqh += pt.weight * pt.qt * h;
    }
    if (!(shh > 0) || !(sqh > 0)) {
      return { rss: Number.POSITIVE_INFINITY, invBeta: maxQt };
    }
    const invBeta = Math.min(1e6 * maxQt, Math.max(1e-9 * maxQt, sqh / shh));
    let rss = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const h = Math.log1p(tau * pt.time);
      const r = pt.qt - invBeta * h;
      rss += pt.weight * r * r;
    }
    return { rss, invBeta };
  };

  const bestLnTau = globalMinimize1D(
    (u) => evalVarProj(u).rss,
    Math.log(tauMin),
    Math.log(dynamicTauUpper),
    450,
  );
  const initTau = Math.exp(bestLnTau);
  const initInvBeta = evalVarProj(bestLnTau).invBeta;
  const initBeta = 1 / initInvBeta;
  const initAlpha = initTau * initInvBeta;

  const lm = solveTwoParamLevenbergMarquardt(points, isWeighted, initAlpha, initBeta, {
    p1Bounds: [1e-12 * (maxQt / maxTime), 1e35 * (maxQt / minPositiveTime)],
    p2Bounds: [1e-9 / maxQt, 1e9 / maxQt],
    evaluate: (alpha, beta, t) => {
      const u = alpha * beta * t;
      const qHat = Math.log1p(u) / beta;
      const j1 = t / (1 + u);
      // Avoid catastrophic cancellation at tiny u = alpha * beta * t via exact 3-term Taylor expansion
      const j2 =
        u < 1e-5
          ? -alpha * alpha * t * t * (0.5 - (2 * u) / 3 + 0.75 * u * u)
          : ((alpha * t) / (1 + u) - qHat) / beta;
      return { qHat, j1, j2 };
    },
  });

  const alpha = lm.p1;
  const beta = lm.p2;
  const metrics = buildGoodnessOfFit(points, lm.predictedQt, 2, isWeighted);

  const predictedPoints: AdsorptionPredictedPoint[] = points.map((pt, i) => ({
    time: pt.time,
    sqrtTime: pt.sqrtTime,
    observedQt: pt.qt,
    predictedQt: lm.predictedQt[i]!,
    residualQt: pt.qt - lm.predictedQt[i]!,
    weight: pt.weight,
  }));

  return {
    model: "elovich",
    form: "exact_nonlinear",
    alpha,
    alphaStdErr: lm.p1StdErr,
    alphaCi95: lm.p1Ci95,
    beta,
    betaStdErr: lm.p2StdErr,
    betaCi95: lm.p2Ci95,
    siteDensityFactorInvBeta: 1 / beta,
    characteristicTimeT0: 1 / (alpha * beta),
    metrics,
    chienClaytonLinear,
    predictedPoints,
  };
}

/**
 * Evaluates a single Weber-Morris intraparticle diffusion line q_t(t) = k_id * t^0.5 + C.
 */
export function predictWeberMorris(
  params: { readonly kid: number; readonly interceptC: number },
  time: number,
): number {
  if (!Number.isFinite(params.kid)) {
    throw new RangeError(`Weber-Morris kid (${params.kid}) must be a finite number.`);
  }
  if (!Number.isFinite(params.interceptC)) {
    throw new RangeError(`Weber-Morris interceptC (${params.interceptC}) must be a finite number.`);
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`Contact time (${time}) must be finite and >= 0.`);
  }
  return params.kid * Math.sqrt(time) + params.interceptC;
}

function classifyWuInitialAdsorptionZone(ri: number): WuInitialAdsorptionZone {
  if (ri >= 0.99) {
    return "zone_0_no_initial_boundary_effect";
  }
  if (ri > 0.9) {
    return "zone_1_weak_initial_adsorption";
  }
  if (ri > 0.5) {
    return "zone_2_intermediate_initial_adsorption";
  }
  if (ri > 0.1) {
    return "zone_3_strong_initial_adsorption";
  }
  return "zone_4_approaching_complete_initial_adsorption";
}

interface RawSegmentFit {
  readonly startIdx: number;
  readonly endIdx: number;
  readonly ols: SimpleOlsResult;
}

function fitSegmentSlice(
  points: readonly NormalizedAdsorptionPoint[],
  startIdx: number,
  endIdx: number,
): RawSegmentFit | undefined {
  const slice = points.slice(startIdx, endIdx + 1);
  if (slice.length < 2) {
    return undefined;
  }
  const firstX = slice[0]!.sqrtTime;
  const lastX = slice[slice.length - 1]!.sqrtTime;
  if (!(lastX - firstX > 1e-15)) {
    return undefined;
  }
  const xs = slice.map((p) => p.sqrtTime);
  const ys = slice.map((p) => p.qt);
  const ols = fitSimpleLinearOls(xs, ys);
  return { startIdx, endIdx, ols };
}

function isPhysicallyAdmissibleMultiStage(
  segments: readonly RawSegmentFit[],
  points: readonly NormalizedAdsorptionPoint[],
  enforcePhysicalGuards: boolean,
): boolean {
  if (!enforcePhysicalGuards || segments.length <= 1) {
    return true;
  }
  const xSpan = points[points.length - 1]!.sqrtTime - points[0]!.sqrtTime;
  const k1 = segments[0]!.ols.slope;
  if (!(k1 > 1e-12)) {
    return false;
  }

  for (let s = 0; s < segments.length - 1; s += 1) {
    const curr = segments[s]!;
    const next = segments[s + 1]!;
    const kCurr = curr.ols.slope;
    const kNext = next.ols.slope;

    // In batch adsorption diffusion, transport slows down across successive regimes (film -> pore -> plateau)
    if (!(kCurr > kNext)) {
      return false;
    }
    // Allow tiny negative slope only from measurement noise on a flat equilibrium plateau
    if (kNext < -0.05 * k1) {
      return false;
    }
    if ((kCurr - kNext) / k1 < 0.08) {
      return false;
    }

    // Geometric elbow continuity check: adjacent lines must intersect near their transition boundary
    const xInt = (next.ols.intercept - curr.ols.intercept) / (kCurr - kNext);
    const xLeft = points[curr.endIdx]!.sqrtTime;
    const xRight = points[next.startIdx]!.sqrtTime;
    const gap = xRight - xLeft;
    const pad = 1.5 * gap + 0.18 * xSpan;
    if (xInt < xLeft - pad || xInt > xRight + pad) {
      return false;
    }
  }

  return true;
}

function buildWeberMorrisStageFit(
  seg: RawSegmentFit,
  stageIndex: number,
  role: WeberMorrisStageRole,
  points: readonly NormalizedAdsorptionPoint[],
  maxQt: number,
  originToleranceFraction: number | undefined,
): WeberMorrisStageFit {
  const { ols } = seg;
  const c = ols.intercept;
  const cSe = ols.interceptStdErr;
  const ciIncludesZero =
    ols.interceptCi95 !== undefined &&
    cSe !== undefined &&
    cSe > 1e-12 * maxQt &&
    ols.interceptCi95[0] <= 0 &&
    ols.interceptCi95[1] >= 0;

  const absOriginTol = (originToleranceFraction ?? 1e-6) * maxQt;
  const passesThroughOrigin = ciIncludesZero || Math.abs(c) <= absOriginTol;

  return {
    stageIndex,
    role,
    pointCount: seg.endIdx - seg.startIdx + 1,
    startTime: points[seg.startIdx]!.time,
    endTime: points[seg.endIdx]!.time,
    startSqrtTime: points[seg.startIdx]!.sqrtTime,
    endSqrtTime: points[seg.endIdx]!.sqrtTime,
    kid: ols.slope,
    kidStdErr: ols.slopeStdErr,
    kidCi95: ols.slopeCi95,
    interceptC: c,
    interceptCStdErr: ols.interceptStdErr,
    interceptCCi95: ols.interceptCi95,
    passesThroughOrigin,
    rSquared: ols.rSquared,
    rmse: ols.rmse,
  };
}

/**
 * Fits the Weber-Morris Intraparticle Diffusion model (`q_t = k_{id,s} * t^0.5 + C_s`) across
 * `K = 1..3` piecewise linear transport regimes, distinguishing sole rate-limiting intraparticle
 * diffusion (`K = 1, C = 0`) from external boundary-layer film resistance (`C > 0`), gradual
 * mesopore/micropore diffusion, and final saturation plateau.
 */
export function fitWeberMorrisIntraparticle(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
  options?: WeberMorrisFitOptions,
): WeberMorrisFitResult {
  const includeZeroTime = options?.includeZeroTime ?? false;
  const minPointsPerSegment = options?.minPointsPerSegment ?? 3;
  if (!Number.isInteger(minPointsPerSegment) || minPointsPerSegment < 2) {
    throw new RangeError(
      `minPointsPerSegment (${minPointsPerSegment}) must be an integer >= 2.`,
    );
  }
  if (
    options?.particleRadiusCm !== undefined &&
    (!Number.isFinite(options.particleRadiusCm) || !(options.particleRadiusCm > 0))
  ) {
    throw new RangeError(
      `particleRadiusCm (${options.particleRadiusCm}) must be finite and > 0 cm when provided.`,
    );
  }
  if (
    options?.equilibriumQe !== undefined &&
    (!Number.isFinite(options.equilibriumQe) || !(options.equilibriumQe > 0))
  ) {
    throw new RangeError(
      `equilibriumQe (${options.equilibriumQe}) must be finite and > 0 when provided.`,
    );
  }

  const filteredRaw = includeZeroTime ? rawPoints : rawPoints.filter((pt) => pt.time > 0);
  if (filteredRaw.length < minPointsPerSegment) {
    throw new RangeError(
      `At least ${minPointsPerSegment} positive-time points (t > 0) are required for Weber-Morris intraparticle diffusion analysis (received ${filteredRaw.length}).`,
    );
  }

  const { points, maxQt } = normalizeAdsorptionPoints(filteredRaw, minPointsPerSegment);
  const m = points.length;

  const fixedSegments = options?.fixedSegments;
  const maxSegments: 1 | 2 | 3 = fixedSegments ?? options?.maxSegments ?? 3;
  if (fixedSegments !== undefined && m < fixedSegments * minPointsPerSegment) {
    throw new RangeError(
      `Cannot partition ${m} points into fixedSegments=${fixedSegments} with minPointsPerSegment=${minPointsPerSegment}.`,
    );
  }

  const seg1Raw = fitSegmentSlice(points, 0, m - 1);
  if (!seg1Raw) {
    throw new RangeError("At least 2 distinct contact times are required for Weber-Morris regression.");
  }

  let meanQ = 0;
  for (let i = 0; i < m; i += 1) {
    meanQ += points[i]!.qt;
  }
  meanQ /= m;
  let totalTss = 0;
  for (let i = 0; i < m; i += 1) {
    const dq = points[i]!.qt - meanQ;
    totalTss += dq * dq;
  }

  const enforcePhysicalGuards = fixedSegments === undefined;

  let best2: { readonly segments: readonly [RawSegmentFit, RawSegmentFit]; readonly sse: number } | undefined;
  if (maxSegments >= 2 && m >= 2 * minPointsPerSegment) {
    for (let b1 = minPointsPerSegment; b1 <= m - minPointsPerSegment; b1 += 1) {
      if (!(points[b1]!.sqrtTime > points[b1 - 1]!.sqrtTime)) {
        continue;
      }
      const s1 = fitSegmentSlice(points, 0, b1 - 1);
      const s2 = fitSegmentSlice(points, b1, m - 1);
      if (!s1 || !s2) {
        continue;
      }
      const pair = [s1, s2] as const;
      if (!isPhysicallyAdmissibleMultiStage(pair, points, enforcePhysicalGuards)) {
        continue;
      }
      const sse = s1.ols.sse + s2.ols.sse;
      if (!best2 || sse < best2.sse) {
        best2 = { segments: pair, sse };
      }
    }
  }

  let best3:
    | { readonly segments: readonly [RawSegmentFit, RawSegmentFit, RawSegmentFit]; readonly sse: number }
    | undefined;
  if (maxSegments >= 3 && m >= 3 * minPointsPerSegment) {
    for (let b1 = minPointsPerSegment; b1 <= m - 2 * minPointsPerSegment; b1 += 1) {
      if (!(points[b1]!.sqrtTime > points[b1 - 1]!.sqrtTime)) {
        continue;
      }
      const s1 = fitSegmentSlice(points, 0, b1 - 1);
      if (!s1) {
        continue;
      }
      for (let b2 = b1 + minPointsPerSegment; b2 <= m - minPointsPerSegment; b2 += 1) {
        if (!(points[b2]!.sqrtTime > points[b2 - 1]!.sqrtTime)) {
          continue;
        }
        const s2 = fitSegmentSlice(points, b1, b2 - 1);
        const s3 = fitSegmentSlice(points, b2, m - 1);
        if (!s2 || !s3) {
          continue;
        }
        const triple = [s1, s2, s3] as const;
        if (!isPhysicallyAdmissibleMultiStage(triple, points, enforcePhysicalGuards)) {
          continue;
        }
        const sse = s1.ols.sse + s2.ols.sse + s3.ols.sse;
        if (!best3 || sse < best3.sse) {
          best3 = { segments: triple, sse };
        }
      }
    }
  }

  const sseFloor = 1e-30 * Math.max(1, totalTss);
  const computeStructuralBic = (sse: number, kSeg: number): number => {
    const pEff = 3 * kSeg - 1;
    return m * Math.log(Math.max(sse, sseFloor) / m) + pEff * Math.log(m);
  };
  const passesStructuralBreakGate = (
    ssePrev: number,
    kPrev: number,
    sseNext: number,
    kNext: number,
  ): boolean => {
    if (ssePrev <= 1e-9 * Math.max(1, totalTss)) {
      return false;
    }
    const bicPrev = computeStructuralBic(ssePrev, kPrev);
    const bicNext = computeStructuralBic(sseNext, kNext);
    if (!(bicNext < bicPrev - 2.0)) {
      return false;
    }
    const pPrev = 3 * kPrev - 1;
    const pNext = 3 * kNext - 1;
    const dfResid = m - pNext;
    if (dfResid < 1) {
      return sseNext <= 0.15 * ssePrev;
    }
    if (sseNext <= sseFloor) {
      return true;
    }
    const fStat = ((ssePrev - sseNext) / (pNext - pPrev)) / (sseNext / dfResid);
    return fStat > 5.0;
  };

  let chosenSegments: readonly RawSegmentFit[] = [seg1Raw];
  let segmentCount: 1 | 2 | 3 = 1;

  if (fixedSegments === 1) {
    chosenSegments = [seg1Raw];
    segmentCount = 1;
  } else if (fixedSegments === 2) {
    if (!best2) {
      throw new RangeError("Unable to identify 2 valid Weber-Morris segments with distinct contact times.");
    }
    chosenSegments = best2.segments;
    segmentCount = 2;
  } else if (fixedSegments === 3) {
    if (!best3) {
      throw new RangeError("Unable to identify 3 valid Weber-Morris segments with distinct contact times.");
    }
    chosenSegments = best3.segments;
    segmentCount = 3;
  } else {
    let currSse = seg1Raw.ols.sse;
    if (best2 && passesStructuralBreakGate(currSse, 1, best2.sse, 2)) {
      chosenSegments = best2.segments;
      segmentCount = 2;
      currSse = best2.sse;
    }
    if (best3 && passesStructuralBreakGate(currSse, segmentCount, best3.sse, 3)) {
      chosenSegments = best3.segments;
      segmentCount = 3;
    }
  }

  // Assign physical stage roles and overall regime classification
  const singleStagePreliminary = buildWeberMorrisStageFit(
    seg1Raw,
    1,
    "sole_intraparticle_diffusion",
    points,
    maxQt,
    options?.originToleranceFraction,
  );
  const singleLineRole: WeberMorrisStageRole = singleStagePreliminary.passesThroughOrigin
    ? "sole_intraparticle_diffusion"
    : "coupled_film_and_intraparticle_diffusion";
  const singleLineReference = buildWeberMorrisStageFit(
    seg1Raw,
    1,
    singleLineRole,
    points,
    maxQt,
    options?.originToleranceFraction,
  );

  let regime: WeberMorrisRegimeClassification;
  let stageRoles: WeberMorrisStageRole[];

  if (segmentCount === 1) {
    const onlySeg = buildWeberMorrisStageFit(
      chosenSegments[0]!,
      1,
      "sole_intraparticle_diffusion",
      points,
      maxQt,
      options?.originToleranceFraction,
    );
    if (onlySeg.passesThroughOrigin) {
      regime = "sole_intraparticle_diffusion";
      stageRoles = ["sole_intraparticle_diffusion"];
    } else {
      regime = "boundary_layer_assisted_single_stage";
      stageRoles = ["coupled_film_and_intraparticle_diffusion"];
    }
  } else if (segmentCount === 2) {
    const k1 = chosenSegments[0]!.ols.slope;
    const k2 = chosenSegments[1]!.ols.slope;
    const c2 = chosenSegments[1]!.ols.intercept;
    const isStage2Plateau = k1 > 0 && Math.abs(k2) / k1 < 0.05 && c2 >= 0.92 * maxQt;
    if (isStage2Plateau) {
      regime = "two_stage_diffusion_to_equilibrium_plateau";
      stageRoles = ["intraparticle_pore_diffusion", "equilibrium_saturation_plateau"];
    } else {
      regime = "two_stage_boundary_layer_to_pore_diffusion";
      stageRoles = [
        "external_boundary_layer_or_macropore_diffusion",
        "intraparticle_pore_diffusion",
      ];
    }
  } else {
    regime = "three_stage_film_pore_equilibrium";
    stageRoles = [
      "external_boundary_layer_or_macropore_diffusion",
      "intraparticle_pore_diffusion",
      "equilibrium_saturation_plateau",
    ];
  }

  const stages: WeberMorrisStageFit[] = chosenSegments.map((seg, idx) =>
    buildWeberMorrisStageFit(
      seg,
      idx + 1,
      stageRoles[idx]!,
      points,
      maxQt,
      options?.originToleranceFraction,
    ),
  );

  const breakpoints: WeberMorrisBreakpoint[] = [];
  for (let s = 0; s < stages.length - 1; s += 1) {
    const stCurr = stages[s]!;
    const stNext = stages[s + 1]!;
    const denom = stCurr.kid - stNext.kid;
    const midpointSqrt = 0.5 * (stCurr.endSqrtTime + stNext.startSqrtTime);
    let transitionSqrtTime = midpointSqrt;
    if (Math.abs(denom) > 1e-12) {
      const rawInt = (stNext.interceptC - stCurr.interceptC) / denom;
      if (rawInt >= stCurr.startSqrtTime && rawInt <= stNext.endSqrtTime) {
        transitionSqrtTime = rawInt;
      }
    }
    breakpoints.push({
      fromStage: s + 1,
      toStage: s + 2,
      transitionSqrtTime,
      transitionTime: transitionSqrtTime * transitionSqrtTime,
    });
  }

  const predictedPoints: WeberMorrisPredictedPoint[] = [];
  let overallSse = 0;
  for (let s = 0; s < chosenSegments.length; s += 1) {
    const seg = chosenSegments[s]!;
    const stageFit = stages[s]!;
    for (let i = seg.startIdx; i <= seg.endIdx; i += 1) {
      const pt = points[i]!;
      const qHat = stageFit.kid * pt.sqrtTime + stageFit.interceptC;
      const resid = pt.qt - qHat;
      overallSse += resid * resid;
      predictedPoints.push({
        time: pt.time,
        sqrtTime: pt.sqrtTime,
        observedQt: pt.qt,
        predictedQt: qHat,
        residualQt: resid,
        weight: pt.weight,
        stageIndex: s + 1,
      });
    }
  }

  const overallRSquared = totalTss > 0 ? Math.min(1, 1 - overallSse / totalTss) : 1;
  const overallRmse = Math.sqrt(overallSse / m);

  // Identify the active intraparticle pore-diffusion stage for C, R_i, and Crank D_eff
  const poreStage =
    stages.find((st) => st.role === "intraparticle_pore_diffusion") ?? stages[0]!;
  const boundaryLayerThicknessC = Math.max(0, poreStage.interceptC);
  const qRef = Math.max(
    maxQt,
    predictedPoints[predictedPoints.length - 1]!.predictedQt,
    options?.equilibriumQe ?? 0,
  );
  const boundaryLayerRatioCtoQref = Math.min(1, Math.max(0, boundaryLayerThicknessC / qRef));
  const initialAdsorptionFactorRi = 1 - boundaryLayerRatioCtoQref;
  const initialAdsorptionZone = classifyWuInitialAdsorptionZone(initialAdsorptionFactorRi);
  const poreDiffusionKid = poreStage.kid;

  let effectivePoreDiffusivityCm2PerMin: number | undefined;
  let effectivePoreDiffusivityCm2PerSec: number | undefined;
  if (options?.particleRadiusCm !== undefined && poreDiffusionKid > 0) {
    const qeRef = options.equilibriumQe ?? maxQt;
    const ratio = (poreDiffusionKid * options.particleRadiusCm) / qeRef;
    effectivePoreDiffusivityCm2PerMin = (Math.PI / 36) * ratio * ratio;
    effectivePoreDiffusivityCm2PerSec = effectivePoreDiffusivityCm2PerMin / 60;
  }

  const isIntraparticleSoleRateLimiting = regime === "sole_intraparticle_diffusion";

  let mechanisticSummary: string;
  if (regime === "sole_intraparticle_diffusion") {
    mechanisticSummary =
      `Single linear Weber-Morris line passing through the origin (k_id=${stages[0]!.kid.toFixed(4)}, C=${stages[0]!.interceptC.toFixed(4)}, R²=${overallRSquared.toFixed(4)}): intraparticle diffusion is the sole rate-limiting step with negligible external film resistance.`;
  } else if (regime === "boundary_layer_assisted_single_stage") {
    mechanisticSummary =
      `Single Weber-Morris stage with non-zero boundary-layer intercept (k_id=${stages[0]!.kid.toFixed(4)}, C=${stages[0]!.interceptC.toFixed(4)}, R_i=${initialAdsorptionFactorRi.toFixed(3)}): external film mass transfer and intraparticle diffusion co-control uptake.`;
  } else if (regime === "two_stage_boundary_layer_to_pore_diffusion") {
    mechanisticSummary =
      `Two-stage multi-linear Weber-Morris transport: Stage 1 external film/macropore diffusion (k_id1=${stages[0]!.kid.toFixed(4)}) transitions at t≈${breakpoints[0]!.transitionTime.toFixed(2)} to Stage 2 intraparticle pore diffusion (k_id2=${stages[1]!.kid.toFixed(4)}, boundary-layer C2=${stages[1]!.interceptC.toFixed(4)}).`;
  } else if (regime === "two_stage_diffusion_to_equilibrium_plateau") {
    mechanisticSummary =
      `Two-stage Weber-Morris profile: active intraparticle diffusion (k_id1=${stages[0]!.kid.toFixed(4)}) reaches dynamic equilibrium plateau at t≈${breakpoints[0]!.transitionTime.toFixed(2)}.`;
  } else {
    mechanisticSummary =
      `Three-stage multi-linear Weber-Morris transport: Stage 1 external boundary-layer diffusion (k_id1=${stages[0]!.kid.toFixed(4)}) -> Stage 2 intraparticle mesopore/micropore diffusion at t≈${breakpoints[0]!.transitionTime.toFixed(2)} (k_id2=${stages[1]!.kid.toFixed(4)}, C2=${stages[1]!.interceptC.toFixed(4)}) -> Stage 3 equilibrium plateau at t≈${breakpoints[1]!.transitionTime.toFixed(2)} (k_id3=${stages[2]!.kid.toFixed(4)}).`;
  }

  return {
    model: "weber_morris_intraparticle",
    segmentCount,
    regime,
    isIntraparticleSoleRateLimiting,
    boundaryLayerThicknessC,
    boundaryLayerRatioCtoQref,
    initialAdsorptionFactorRi,
    initialAdsorptionZone,
    poreDiffusionKid,
    effectivePoreDiffusivityCm2PerMin,
    effectivePoreDiffusivityCm2PerSec,
    stages,
    breakpoints,
    singleLineReference,
    overallRSquared,
    overallRmse,
    mechanisticSummary,
    predictedPoints,
  };
}

/**
 * Runs the complete batch adsorption kinetic & intraparticle transport analysis:
 * fits nonlinear Lagergren PFO, nonlinear Ho-McKay PSO (with `t/q_t` spurious-correlation audit),
 * exact nonlinear Elovich chemisorption, and piecewise Weber-Morris intraparticle diffusion,
 * ranking reaction models by small-sample AICc / Akaike weights in physical q_t space.
 */
export function analyzeBatchAdsorptionKinetics(
  rawPoints: ReadonlyArray<AdsorptionKineticPoint>,
  options?: {
    readonly weberMorris?: WeberMorrisFitOptions;
    readonly elovich?: ElovichFitOptions;
  },
): BatchAdsorptionKineticsAnalysis {
  const pfo = fitLagergrenPfoKinetics(rawPoints);
  const pso = fitHoMcKayPsoKinetics(rawPoints);
  const elovich = fitElovichKinetics(rawPoints, { form: "exact_nonlinear", ...options?.elovich });
  const posCount = rawPoints.filter((pt) => pt.time > 0).length;
  const wmOptions: WeberMorrisFitOptions | undefined =
    posCount === 2 &&
    options?.weberMorris?.minPointsPerSegment === undefined &&
    !(options?.weberMorris?.includeZeroTime ?? false)
      ? { ...options?.weberMorris, minPointsPerSegment: 2 }
      : options?.weberMorris;
  const weberMorris = fitWeberMorrisIntraparticle(rawPoints, wmOptions);

  const candidates: Array<{
    readonly model: ReactionKineticModelId;
    readonly metrics: KineticGoodnessOfFit;
  }> = [
    { model: "lagergren_pfo", metrics: pfo.metrics },
    { model: "ho_mckay_pso", metrics: pso.metrics },
    { model: "elovich", metrics: elovich.metrics },
  ];

  const useAicc = candidates.every((c) => c.metrics.aicc !== undefined);
  const getCriterion = (m: KineticGoodnessOfFit): number => (useAicc ? m.aicc! : m.aic);

  const sorted = [...candidates].sort((a, b) => {
    const diff = getCriterion(a.metrics) - getCriterion(b.metrics);
    if (Math.abs(diff) > 1e-12) {
      return diff;
    }
    return a.metrics.sse - b.metrics.sse;
  });

  const minCriterion = getCriterion(sorted[0]!.metrics);
  const rawWeights = sorted.map((c) =>
    Math.exp(-0.5 * Math.min(700, getCriterion(c.metrics) - minCriterion)),
  );
  const weightSum = rawWeights.reduce((acc, w) => acc + w, 0);

  const ranking: KineticModelRankingEntry[] = sorted.map((c, idx) => ({
    model: c.model,
    rank: idx + 1,
    rSquared: c.metrics.rSquared,
    rmse: c.metrics.rmse,
    aic: c.metrics.aic,
    aicc: c.metrics.aicc,
    bic: c.metrics.bic,
    deltaCriterion: getCriterion(c.metrics) - minCriterion,
    akaikeWeight: weightSum > 0 ? rawWeights[idx]! / weightSum : 1 / sorted.length,
  }));

  const bestReactionModel = ranking[0]!.model;
  const tOverQtR2 = pso.spuriousLinearizationAudit.tOverQtLinearRSquared;
  const linearizedPsoMisleadingWarning =
    bestReactionModel !== "ho_mckay_pso" &&
    tOverQtR2 !== undefined &&
    tOverQtR2 >= 0.98 &&
    ranking[0]!.akaikeWeight >= 0.6;

  const modelLabel =
    bestReactionModel === "lagergren_pfo"
      ? `Lagergren PFO (q_e=${pfo.qe.toFixed(3)}, k_1=${pfo.k1.toFixed(4)}, R²=${pfo.metrics.rSquared.toFixed(4)})`
      : bestReactionModel === "ho_mckay_pso"
        ? `Ho-McKay PSO (q_e=${pso.qe.toFixed(3)}, k_2=${pso.k2.toFixed(5)}, R²=${pso.metrics.rSquared.toFixed(4)})`
        : `Elovich chemisorption (alpha=${elovich.alpha.toFixed(3)}, beta=${elovich.beta.toFixed(4)}, R²=${elovich.metrics.rSquared.toFixed(4)})`;

  const misleadingClause = linearizedPsoMisleadingWarning
    ? ` Warning: naive Type-1 linearized t/q_t vs t yielded R²=${tOverQtR2!.toFixed(4)} due to spurious self-correlation of t with t, which would have misclassified the mechanism as PSO!`
    : "";

  const mechanisticInterpretation =
    `Best q_t-space kinetic model by ${useAicc ? "AICc" : "AIC"}: ${modelLabel} (Akaike weight ${(100 * ranking[0]!.akaikeWeight).toFixed(1)}%).${misleadingClause} Transport diagnosis: ${weberMorris.mechanisticSummary}`;

  return {
    pfo,
    pso,
    elovich,
    weberMorris,
    bestReactionModel,
    ranking,
    linearizedPsoMisleadingWarning,
    mechanisticInterpretation,
  };
}
