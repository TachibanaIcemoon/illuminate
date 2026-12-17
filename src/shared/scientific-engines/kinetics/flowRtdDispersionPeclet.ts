/**
 * Flow Reactor Residence Time Distribution (RTD), Axial Dispersion & Hydraulic Diagnostic Engine
 *
 * Implements deterministic chemical-reaction-engineering RTD analysis (Fogler Ch. 16-18; Levenspiel Ch. 11-14):
 * 1. Composite trapezoidal pulse, positive-step, and washout tracer normalization:
 *    exit-age distribution E(t), cumulative distribution F(t), washout survival W(t) = 1 - F(t),
 *    and dimensionless E(theta) vs theta = t / tMean.
 * 2. Moment integration: mean residence time tMean, central variance sigma2, dimensionless variance
 *    sigmaTheta2 = sigma2 / tMean^2, third central moment mu3, and standardized skewness mu3 / sigma^3.
 * 3. Axial dispersion Peclet number Pe = u * L / D_a under both Danckwerts closed-closed vessel
 *    boundary conditions (sigmaTheta2 = 2/Pe - (2/Pe^2)*(1 - exp(-Pe))) and Levenspiel open-open
 *    boundary conditions (sigmaTheta2 = 2/Pe + 8/Pe^2), plus vessel dispersion number D/(u*L) = 1/Pe.
 * 4. Equivalent N-CSTR Tanks-in-Series (N = 1 / sigmaTheta2) and exact analytical RTD evaluators.
 * 5. Hydraulic maldistribution diagnostics: inaccessible dead-volume fraction (1 - tMean / tau),
 *    early bimodal or excess-macromixing bypass fraction, stagnant tailing, and tracer adsorption holdup.
 */

export type TracerExperimentMode = "pulse" | "step" | "washout";

export type DispersionBoundaryCondition = "closed-closed" | "open-open";

export type FlowRtdRegime =
  | "near_plug_flow"
  | "axial_dispersed_flow"
  | "intermediate_mixed_flow"
  | "near_ideal_cstr"
  | "maldistributed_bypass_or_dead_zone";

export type RtdAnomalyCode =
  | "dead_volume_detected"
  | "bypass_short_circuit_detected"
  | "severe_stagnant_tailing"
  | "tracer_holdup_exceeds_nominal_tau";

export interface TracerDataPoint {
  /** Sampling time t >= 0 (in consistent units, e.g. s or min). */
  readonly t: number;
  /** Measured tracer concentration or detector response C(t). */
  readonly concentration: number;
}

export type TracerPointInput =
  | TracerDataPoint
  | {
      readonly time: number;
      readonly concentration: number;
      readonly t?: undefined;
    }
  | {
      readonly t: number;
      readonly c: number;
      readonly concentration?: undefined;
    };

export interface FlowRtdAnalysisOptions {
  /** Tracer injection mode: `"pulse"` (default), `"step"` (0 -> C0), or `"washout"` (C0 -> 0). */
  readonly mode?: TracerExperimentMode;
  /** Boundary condition for primary `pecletNumber` / `Pe`: `"closed-closed"` (Danckwerts, default) or `"open-open"`. */
  readonly boundaryCondition?: DispersionBoundaryCondition;
  /** Optional detector baseline offset subtracted from raw readings prior to normalization (default: 0). */
  readonly baselineConcentration?: number;
  /** Optional known feed step concentration C0 (> 0) for `"step"` or `"washout"` experiments. */
  readonly stepConcentrationC0?: number;
  /** Optional nominal hydraulic space time tau = V / Q (> 0) for dead-volume and holdup diagnostics. */
  readonly nominalSpaceTimeTau?: number;
  /** Optional geometric reactor volume V (> 0); combined with `volumetricFlowRate` Q to compute tau = V / Q if `nominalSpaceTimeTau` is omitted. */
  readonly reactorVolume?: number;
  /** Optional volumetric flow rate Q (> 0); used for tau = V / Q and pulse tracer mass-recovery audit. */
  readonly volumetricFlowRate?: number;
  /** Optional total injected tracer mass or moles (> 0) in a `"pulse"` experiment to compute recovery = (Q * integral C dt) / M_injected. */
  readonly injectedTracerAmount?: number;
  /** Dimensionless early-time probe theta_c = t_c / tMean in (0, 0.5] for unimodal short-circuit excess above ideal CSTR (default: 0.10). */
  readonly earlyBypassTheta?: number;
  /** Diagnostic threshold for flagging significant dead volume fraction (default: 0.05 = 5%). */
  readonly deadVolumeThreshold?: number;
  /** Diagnostic threshold for flagging significant bypass fraction (default: 0.05 = 5%). */
  readonly bypassThreshold?: number;
  /** Diagnostic threshold for flagging tracer holdup tMean / tau - 1 > threshold (default: 0.05 = 5%). */
  readonly holdUpThreshold?: number;
}

export interface NormalizedRtdPoint {
  /** Sampling time t. */
  readonly t: number;
  /** Baseline-corrected tracer signal/concentration >= 0. */
  readonly netConcentration: number;
  /** Exit-age residence time distribution E(t) (units: time⁻¹), normalized so trapezoidal integral = 1. */
  readonly e: number;
  /** Cumulative residence time distribution F(t) = integral_0^t E(t') dt' in [0, 1]. */
  readonly f: number;
  /** Complementary washout / survival function W(t) = 1 - F(t) in [0, 1]. */
  readonly washout: number;
  /** Dimensionless residence time theta = t / tMean. */
  readonly theta: number;
  /** Dimensionless exit-age distribution E(theta) = tMean * E(t). */
  readonly eTheta: number;
}

export interface RtdVolumeBypassDiagnostics {
  /** Nominal hydraulic space time tau = V / Q when provided, otherwise `undefined`. */
  readonly nominalSpaceTimeTau: number | undefined;
  /** Effective volume utilization ratio tMean / tau when `nominalSpaceTimeTau` is known. */
  readonly effectiveVolumeRatio: number | undefined;
  /** Apparent inaccessible dead-volume fraction max(0, 1 - tMean / tau) in [0, 1], or `undefined` when tau is unknown. */
  readonly deadVolumeFraction: number | undefined;
  /** Active accessible reactor volume V * (1 - deadVolumeFraction) when `reactorVolume` and `tau` are known. */
  readonly activeVolume: number | undefined;
  /** Stagnant/inaccessible dead reactor volume V * deadVolumeFraction when `reactorVolume` and `tau` are known. */
  readonly deadVolume: number | undefined;
  /** Estimated early short-circuit / bypass flow fraction in [0, 1). */
  readonly bypassFraction: number;
  /** Mechanism that detected `bypassFraction`. */
  readonly bypassDetectionMethod: "bimodal_early_peak" | "cstr_excess_early_exit" | "none";
  /** Fraction of tracer exiting in the late tail t > 2 * tMean: 1 - F(2 * tMean). */
  readonly tailFractionBeyond2Mean: number;
  /** Excess tracer holdup ratio max(0, tMean / tau - 1) when tau is known (e.g. porous adsorption). */
  readonly holdUpExcessRatio: number | undefined;
  /** Pulse tracer mass-balance recovery (Q * integral C dt) / injectedTracerAmount when Q and injectedTracerAmount are supplied. */
  readonly tracerMassRecovery: number | undefined;
  /** True when `deadVolumeFraction` exceeds `deadVolumeThreshold` (default 5%). */
  readonly hasDeadVolume: boolean;
  /** True when `bypassFraction` exceeds `bypassThreshold` (default 5%). */
  readonly hasBypass: boolean;
  /** True when heavy stagnant tailing is detected (skewness > 2.5 or tailFractionBeyond2Mean > 0.18). */
  readonly hasSevereTailing: boolean;
  /** True when `holdUpExcessRatio` exceeds `holdUpThreshold` (default 5%). */
  readonly hasExcessHoldUp: boolean;
  /** Classified hydraulic flow regime. */
  readonly flowRegime: FlowRtdRegime;
  /** Structured anomaly flags detected on the RTD profile. */
  readonly anomalies: readonly RtdAnomalyCode[];
  /** Grounded reaction-engineering diagnostic summary. */
  readonly summary: string;
}

export interface FlowRtdAnalysisResult {
  readonly mode: TracerExperimentMode;
  readonly boundaryCondition: DispersionBoundaryCondition;
  /** Trapezoidal normalization integral used to normalize raw response into E(t). */
  readonly normalizationIntegral: number;
  /** Chronological sampling times t_i. */
  readonly times: readonly number[];
  /** Exit-age residence time distribution values E(t_i) (time⁻¹). */
  readonly eValues: readonly number[];
  /** Cumulative residence time distribution values F(t_i) in [0, 1]. */
  readonly fValues: readonly number[];
  /** Full point-by-point RTD table (t, E(t), F(t), W(t), theta, E(theta)). */
  readonly points: readonly NormalizedRtdPoint[];
  /** Mean residence time tMean = integral_0^inf t * E(t) dt. */
  readonly tMean: number;
  /** Central variance sigma2 = integral_0^inf (t - tMean)^2 * E(t) dt. */
  readonly sigma2: number;
  /** Standard deviation sigma = sqrt(sigma2). */
  readonly sigma: number;
  /** Dimensionless variance sigmaTheta2 = sigma2 / tMean^2. */
  readonly sigmaTheta2: number;
  /** Third central moment mu3 = integral_0^inf (t - tMean)^3 * E(t) dt (time³). */
  readonly thirdCentralMoment: number;
  /** Standardized dimensionless skewness mu3 / sigma^3 (2.0 for ideal CSTR, 2/sqrt(N) for N-CSTRs, 0 for Gaussian). */
  readonly skewness: number;
  /** Axial dispersion Peclet number Pe = u * L / D_a under `boundaryCondition`. */
  readonly pecletNumber: number;
  /** Shorthand alias `Pe` for `pecletNumber`. */
  readonly Pe: number;
  /** Danckwerts closed-closed vessel Peclet number. */
  readonly pecletClosed: number;
  /** Levenspiel open-open vessel Peclet number. */
  readonly pecletOpen: number;
  /** Vessel dispersion number D_a / (u * L) = 1 / pecletNumber. */
  readonly dispersionNumber: number;
  /** Continuous equivalent number of equal CSTRs in series N = 1 / sigmaTheta2 = tMean^2 / sigma2. */
  readonly equivalentTanksN: number;
  /** Nearest integer equivalent CSTRs in series (>= 1, or Infinity if sigma2 = 0). */
  readonly integerTanksN: number;
  /** Dead-volume, bypass, tailing, holdup, and flow-regime diagnostics. */
  readonly diagnostics: RtdVolumeBypassDiagnostics;
}

/**
 * Lanczos approximation for ln(Gamma(z)) accurate to ~15 significant digits for z > 0.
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

/**
 * Evaluates the exact Danckwerts closed-closed vessel dimensionless variance:
 *   sigma_theta^2(Pe) = 2 / Pe - (2 / Pe^2) * (1 - exp(-Pe))
 * Uses a 7-term Maclaurin expansion for Pe < 0.01 to avoid catastrophic 0/0 cancellation.
 */
export function closedVesselSigmaTheta2FromPeclet(peclet: number): number {
  if (Number.isNaN(peclet) || peclet < 0) {
    throw new RangeError(`Peclet number (${peclet}) must be non-negative.`);
  }
  if (!Number.isFinite(peclet)) {
    return 0;
  }
  if (peclet === 0) {
    return 1;
  }
  if (peclet < 1e-2) {
    const x = peclet;
    const x2 = x * x;
    const x3 = x2 * x;
    const x4 = x2 * x2;
    const x5 = x4 * x;
    const x6 = x3 * x3;
    return 1 - x / 3 + x2 / 12 - x3 / 60 + x4 / 360 - x5 / 2520 + x6 / 20160;
  }
  return 2 / peclet + (2 * Math.expm1(-peclet)) / (peclet * peclet);
}

/**
 * Derivative d(sigma_theta^2)/dPe for the closed-closed Danckwerts relation.
 */
function closedVesselSigmaTheta2Derivative(peclet: number): number {
  if (peclet < 1e-2) {
    const x = peclet;
    const x2 = x * x;
    const x3 = x2 * x;
    const x4 = x2 * x2;
    const x5 = x4 * x;
    return -1 / 3 + x / 6 - x2 / 20 + x3 / 90 - x4 / 504 + x5 / 3360;
  }
  const expNeg = Math.exp(-peclet);
  const expm1Neg = Math.expm1(-peclet);
  return (-2 * peclet * (1 + expNeg) - 4 * expm1Neg) / (peclet * peclet * peclet);
}

/**
 * Evaluates Levenspiel's open-open vessel dimensionless variance:
 *   sigma_theta^2(Pe) = 2 / Pe + 8 / Pe^2
 */
export function openVesselSigmaTheta2FromPeclet(peclet: number): number {
  if (Number.isNaN(peclet) || peclet < 0) {
    throw new RangeError(`Peclet number (${peclet}) must be non-negative.`);
  }
  if (!Number.isFinite(peclet)) {
    return 0;
  }
  if (peclet === 0) {
    return Number.POSITIVE_INFINITY;
  }
  return 2 / peclet + 8 / (peclet * peclet);
}

/**
 * Solves Danckwerts' closed-closed axial dispersion equation:
 *   sigmaTheta2 = 2 / Pe - (2 / Pe^2) * (1 - exp(-Pe))
 * for Pe in [0, Infinity] via bracketed safeguarded Newton-Raphson.
 * For sigmaTheta2 >= 1 (at or beyond the single-CSTR closed-vessel ceiling), returns 0.
 */
export function solveClosedVesselPeclet(sigmaTheta2: number): number {
  if (!Number.isFinite(sigmaTheta2) || sigmaTheta2 < 0) {
    throw new RangeError(
      `Dimensionless variance sigmaTheta2 (${sigmaTheta2}) must be finite and >= 0.`,
    );
  }
  if (sigmaTheta2 === 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (sigmaTheta2 >= 1) {
    return 0;
  }

  let low = sigmaTheta2 < 0.5 ? (1 + Math.sqrt(1 - 2 * sigmaTheta2)) / sigmaTheta2 : 0;
  let high = 2 / sigmaTheta2;

  let pe =
    sigmaTheta2 > 0.85
      ? Math.min(high, Math.max(low, 3 * (1 - sigmaTheta2)))
      : 0.5 * (low + high);

  for (let iter = 0; iter < 60; iter += 1) {
    const f = closedVesselSigmaTheta2FromPeclet(pe) - sigmaTheta2;
    if (Math.abs(f) <= 1e-15 * sigmaTheta2) {
      return pe;
    }
    // Since g(Pe) is strictly decreasing, f > 0 means pe < root, f < 0 means pe > root.
    if (f > 0) {
      low = pe;
    } else {
      high = pe;
    }

    const df = closedVesselSigmaTheta2Derivative(pe);
    const candidate = df !== 0 ? pe - f / df : 0.5 * (low + high);
    if (candidate > low && candidate < high && Number.isFinite(candidate)) {
      if (Math.abs(candidate - pe) <= 1e-15 * Math.max(1e-12, pe)) {
        return candidate;
      }
      pe = candidate;
    } else {
      const mid = 0.5 * (low + high);
      if (Math.abs(mid - pe) <= 1e-15 * Math.max(1e-12, pe)) {
        return mid;
      }
      pe = mid;
    }
  }

  return pe;
}

/**
 * Solves Levenspiel's open-open axial dispersion quadratic equation:
 *   sigmaTheta2 = 2 / Pe + 8 / Pe^2  =>  Pe = (1 + sqrt(1 + 8 * sigmaTheta2)) / sigmaTheta2
 * Rationalized to avoid subtractive cancellation at arbitrarily small sigmaTheta2.
 */
export function solveOpenVesselPeclet(sigmaTheta2: number): number {
  if (!Number.isFinite(sigmaTheta2) || sigmaTheta2 < 0) {
    throw new RangeError(
      `Dimensionless variance sigmaTheta2 (${sigmaTheta2}) must be finite and >= 0.`,
    );
  }
  if (sigmaTheta2 === 0) {
    return Number.POSITIVE_INFINITY;
  }
  return (1 + Math.sqrt(1 + 8 * sigmaTheta2)) / sigmaTheta2;
}

/**
 * Exact Gamma exit-age RTD E(t) for N (> 0, continuous or integer) equal-sized ideal CSTRs in series
 * with total mean residence time `tMean`:
 *   E(t) = (N^N * t^(N - 1)) / (tMean^N * Gamma(N)) * exp(-N * t / tMean)
 */
export function evaluateTanksInSeriesE(t: number, tMean: number, nTanks: number): number {
  if (!Number.isFinite(t) || t < 0) {
    throw new RangeError(`Time t (${t}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(tMean) || !(tMean > 0)) {
    throw new RangeError(`Mean residence time tMean (${tMean}) must be finite and > 0.`);
  }
  if (!Number.isFinite(nTanks) || !(nTanks > 0)) {
    throw new RangeError(`Number of tanks nTanks (${nTanks}) must be finite and > 0.`);
  }

  if (t === 0) {
    if (nTanks < 1) {
      return Number.POSITIVE_INFINITY;
    }
    if (nTanks === 1) {
      return 1 / tMean;
    }
    return 0;
  }

  const theta = t / tMean;
  const logETheta =
    nTanks * Math.log(nTanks) + (nTanks - 1) * Math.log(theta) - nTanks * theta - logGamma(nTanks);
  return Math.exp(logETheta) / tMean;
}

/**
 * Exact Levenspiel open-open axial dispersion response E_open(t) parameterized by hydraulic space time `spaceTimeTau`:
 *   E(t) = (1 / tau) * sqrt(Pe / (4 * pi * theta_tau)) * exp(-Pe * (1 - theta_tau)^2 / (4 * theta_tau))
 * where theta_tau = t / spaceTimeTau. Exact integral = 1, mean = tau * (1 + 2/Pe), variance = tau^2 * (2/Pe + 8/Pe^2).
 */
export function evaluateOpenAxialDispersionE(
  t: number,
  spaceTimeTau: number,
  peclet: number,
): number {
  if (!Number.isFinite(t) || t < 0) {
    throw new RangeError(`Time t (${t}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(spaceTimeTau) || !(spaceTimeTau > 0)) {
    throw new RangeError(`Space time spaceTimeTau (${spaceTimeTau}) must be finite and > 0.`);
  }
  if (!Number.isFinite(peclet) || !(peclet > 0)) {
    throw new RangeError(`Peclet number (${peclet}) must be finite and > 0.`);
  }
  if (t === 0) {
    return 0;
  }

  const theta = t / spaceTimeTau;
  const exponent = (-peclet * (1 - theta) * (1 - theta)) / (4 * theta);
  return (Math.sqrt(peclet / (4 * Math.PI * theta)) * Math.exp(exponent)) / spaceTimeTau;
}

/**
 * Exact first-passage Inverse-Gaussian axial dispersion flux RTD E_IG(t) with exact mean `tMean`
 * and exact dimensionless variance sigmaTheta2 = 2 / Pe:
 *   E(t) = (1 / tMean) * sqrt(Pe / (4 * pi * theta^3)) * exp(-Pe * (1 - theta)^2 / (4 * theta))
 */
export function evaluateInverseGaussianRtdE(t: number, tMean: number, peclet: number): number {
  if (!Number.isFinite(t) || t < 0) {
    throw new RangeError(`Time t (${t}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(tMean) || !(tMean > 0)) {
    throw new RangeError(`Mean residence time tMean (${tMean}) must be finite and > 0.`);
  }
  if (!Number.isFinite(peclet) || !(peclet > 0)) {
    throw new RangeError(`Peclet number (${peclet}) must be finite and > 0.`);
  }
  if (t === 0) {
    return 0;
  }

  const theta = t / tMean;
  const exponent = (-peclet * (1 - theta) * (1 - theta)) / (4 * theta);
  return (
    (Math.sqrt(peclet / (4 * Math.PI * theta * theta * theta)) * Math.exp(exponent)) / tMean
  );
}

interface ValidatedTracerSample {
  readonly t: number;
  readonly netConcentration: number;
}

function parseAndValidateTracerSamples(
  rawPoints: ReadonlyArray<TracerPointInput>,
  baselineConcentration: number,
  hasExplicitBaseline: boolean,
): ValidatedTracerSample[] {
  if (!Array.isArray(rawPoints) || rawPoints.length < 3) {
    throw new RangeError(
      `At least 3 time-concentration points are required for RTD analysis (received ${Array.isArray(rawPoints) ? rawPoints.length : 0}).`,
    );
  }

  const parsed: ValidatedTracerSample[] = [];
  for (let i = 0; i < rawPoints.length; i += 1) {
    const pt = rawPoints[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Tracer point at index ${i} must be an object.`);
    }

    const tValue = "time" in pt && typeof pt.time === "number" ? pt.time : pt.t;
    if (typeof tValue !== "number" || !Number.isFinite(tValue) || tValue < 0) {
      throw new RangeError(
        `Tracer point at index ${i} has invalid time (${String(tValue)}); must be finite and >= 0.`,
      );
    }

    const cRaw = "c" in pt && typeof pt.c === "number" ? pt.c : pt.concentration;
    if (typeof cRaw !== "number" || !Number.isFinite(cRaw)) {
      throw new RangeError(
        `Tracer point at index ${i} has non-finite concentration (${String(cRaw)}).`,
      );
    }

    if (!hasExplicitBaseline && cRaw < 0) {
      throw new RangeError(
        `Tracer point at index ${i} has negative concentration (${cRaw}) without baselineConcentration.`,
      );
    }

    const netConcentration = Math.max(0, cRaw - baselineConcentration);
    parsed.push({ t: tValue, netConcentration });
  }

  const sorted = [...parsed].sort((a, b) => a.t - b.t);
  for (let i = 1; i < sorted.length; i += 1) {
    if (!(sorted[i]!.t > sorted[i - 1]!.t)) {
      throw new RangeError(
        `Duplicate timestamp t = ${sorted[i]!.t} detected; RTD sampling times must be strictly distinct.`,
      );
    }
  }

  return sorted;
}

/**
 * Composite trapezoidal integral of y(t) over strictly increasing grid t[0..M-1].
 */
function trapezoidalIntegrate(times: readonly number[], values: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < times.length - 1; i += 1) {
    const dt = times[i + 1]! - times[i]!;
    sum += 0.5 * (values[i]! + values[i + 1]!) * dt;
  }
  return sum;
}

/**
 * Computes nodal derivative dS/dt on an arbitrary non-uniform grid such that:
 * 1. Monotonic step data produces strictly non-negative slopes with zero quadratic endpoint overshoot.
 * 2. Composite trapezoidal integration telescopes identically to S[M-1] - S[0] (+ S[0] Dirac impulse at t=0 when S[0] > 0).
 * 3. Interior nodes achieve second-order O(h^2) central accuracy.
 */
function differentiateStepResponseForTrapezoidalRtd(
  times: readonly number[],
  stepSignal: readonly number[],
): number[] {
  const m = times.length;
  const rawE = new Array<number>(m);
  const h0 = times[1]! - times[0]!;
  const s0 = (stepSignal[1]! - stepSignal[0]!) / h0;

  // If t_0 === 0 and S(0) > 0, include the discrete Dirac boundary impulse 2 * S(0) / h_0
  // whose trapezoidal node-0 weight (h_0 / 2) integrates exactly to the instantaneous jump S(0^+).
  const initialJumpImpulse = times[0] === 0 && stepSignal[0]! > 0 ? (2 * stepSignal[0]!) / h0 : 0;
  rawE[0] = Math.max(0, s0 + initialJumpImpulse);

  for (let i = 1; i < m - 1; i += 1) {
    const span = times[i + 1]! - times[i - 1]!;
    rawE[i] = Math.max(0, (stepSignal[i + 1]! - stepSignal[i - 1]!) / span);
  }

  const hLast = times[m - 1]! - times[m - 2]!;
  rawE[m - 1] = Math.max(0, (stepSignal[m - 1]! - stepSignal[m - 2]!) / hLast);

  return rawE;
}

/**
 * Piecewise trapezoidal interpolation of F(tQuery) using exact quadratic segment antiderivative
 * of linearly interpolated E(t) between grid nodes.
 */
function interpolateCumulativeF(
  times: readonly number[],
  eValues: readonly number[],
  fValues: readonly number[],
  tQuery: number,
): number {
  const m = times.length;
  if (tQuery <= times[0]!) {
    return 0;
  }
  if (tQuery >= times[m - 1]!) {
    return 1;
  }

  let lo = 0;
  let hi = m - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= tQuery) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const t0 = times[lo]!;
  const t1 = times[hi]!;
  const dt = t1 - t0;
  const tauFrac = (tQuery - t0) / dt;
  const e0 = eValues[lo]!;
  const eAtQuery = e0 + tauFrac * (eValues[hi]! - e0);
  const deltaF = 0.5 * (e0 + eAtQuery) * (tQuery - t0);
  return Math.min(1, Math.max(0, fValues[lo]! + deltaF));
}

/**
 * Detects early short-circuiting / bypass fraction from the dimensionless RTD curve:
 * 1. Bimodal early peak: searches for a distinct early peak (theta_p1 < 0.65) separated from a later
 *    main residence peak by an interior valley (theta_v < 0.85) with E_v <= 0.5 * min(E_p1, E_p2),
 *    returning F(t_valley).
 * 2. Unimodal short-circuit excess above ideal single-CSTR macromixing ceiling: if F(theta_c) exceeds
 *    F_CSTR(theta_c) = 1 - exp(-theta_c), solves Fogler's bypass-CSTR relation
 *    F(theta_c) = 1 - (1 - beta) * exp(-(1 - beta) * theta_c) for beta in (0, 1).
 */
function detectBypassFraction(
  times: readonly number[],
  eValues: readonly number[],
  fValues: readonly number[],
  tMean: number,
  earlyBypassTheta: number,
): {
  readonly bypassFraction: number;
  readonly method: "bimodal_early_peak" | "cstr_excess_early_exit" | "none";
} {
  const m = times.length;
  let globalMaxE = 0;
  for (let i = 0; i < m; i += 1) {
    if (eValues[i]! > globalMaxE) {
      globalMaxE = eValues[i]!;
    }
  }

  // Precompute prefix max and suffix max to locate deepest genuine bimodal valley in O(M) time.
  const prefixMaxE = new Array<number>(m);
  const prefixMaxIdx = new Array<number>(m);
  prefixMaxE[0] = eValues[0]!;
  prefixMaxIdx[0] = 0;
  for (let i = 1; i < m; i += 1) {
    if (eValues[i]! > prefixMaxE[i - 1]!) {
      prefixMaxE[i] = eValues[i]!;
      prefixMaxIdx[i] = i;
    } else {
      prefixMaxE[i] = prefixMaxE[i - 1]!;
      prefixMaxIdx[i] = prefixMaxIdx[i - 1]!;
    }
  }

  const suffixMaxE = new Array<number>(m);
  const suffixMaxIdx = new Array<number>(m);
  suffixMaxE[m - 1] = eValues[m - 1]!;
  suffixMaxIdx[m - 1] = m - 1;
  for (let i = m - 2; i >= 0; i -= 1) {
    if (eValues[i]! >= suffixMaxE[i + 1]!) {
      suffixMaxE[i] = eValues[i]!;
      suffixMaxIdx[i] = i;
    } else {
      suffixMaxE[i] = suffixMaxE[i + 1]!;
      suffixMaxIdx[i] = suffixMaxIdx[i + 1]!;
    }
  }

  let bestValleyIdx = -1;
  let bestValleyRatio = 1;
  for (let v = 1; v < m - 1; v += 1) {
    const thetaV = times[v]! / tMean;
    if (thetaV <= 0 || thetaV >= 0.85) {
      continue;
    }
    const p1 = prefixMaxIdx[v - 1]!;
    const p2 = suffixMaxIdx[v + 1]!;
    const thetaP1 = times[p1]! / tMean;
    const thetaP2 = times[p2]! / tMean;
    if (thetaP1 >= 0.65 || thetaP2 <= thetaV) {
      continue;
    }
    const eP1 = prefixMaxE[v - 1]!;
    const eP2 = suffixMaxE[v + 1]!;
    if (eP1 < 0.03 * globalMaxE || eP2 < 0.05 * globalMaxE) {
      continue;
    }
    const minPeak = Math.min(eP1, eP2);
    const ratio = eValues[v]! / minPeak;
    if (ratio <= 0.5 && ratio < bestValleyRatio) {
      bestValleyRatio = ratio;
      bestValleyIdx = v;
    }
  }

  if (bestValleyIdx !== -1) {
    const bypassF = Math.min(0.999999, Math.max(0, fValues[bestValleyIdx]!));
    if (bypassF > 1e-4) {
      return { bypassFraction: bypassF, method: "bimodal_early_peak" };
    }
  }

  // Fallback: Unimodal short-circuit excess above ideal single-CSTR macromixing ceiling at theta_c
  const tProbe = earlyBypassTheta * tMean;
  const observedEarlyF = interpolateCumulativeF(times, eValues, fValues, tProbe);
  const idealCstrEarlyF = 1 - Math.exp(-earlyBypassTheta);

  if (observedEarlyF > idealCstrEarlyF + 1e-4) {
    if (observedEarlyF >= 1 - 1e-9) {
      return { bypassFraction: 1 - 1e-9, method: "cstr_excess_early_exit" };
    }
    // Solve 1 - (1 - beta) * exp(-(1 - beta) * theta_c) = observedEarlyF by bisection on [0, 1]
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 60; iter += 1) {
      const mid = 0.5 * (lo + hi);
      const oneMinusBeta = 1 - mid;
      const modelF = 1 - oneMinusBeta * Math.exp(-oneMinusBeta * earlyBypassTheta);
      if (modelF < observedEarlyF) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const beta = 0.5 * (lo + hi);
    return { bypassFraction: beta, method: "cstr_excess_early_exit" };
  }

  return { bypassFraction: 0, method: "none" };
}

/**
 * Performs comprehensive Flow Reactor Residence Time Distribution (RTD) analysis on pulse, step,
 * or washout tracer concentration-time series.
 */
export function analyzeFlowRtd(
  rawPoints: ReadonlyArray<TracerPointInput>,
  options?: FlowRtdAnalysisOptions,
): FlowRtdAnalysisResult {
  const mode: TracerExperimentMode = options?.mode ?? "pulse";
  if (mode !== "pulse" && mode !== "step" && mode !== "washout") {
    throw new RangeError(`Unsupported RTD experiment mode "${String(mode)}".`);
  }

  const boundaryCondition: DispersionBoundaryCondition =
    options?.boundaryCondition ?? "closed-closed";
  if (boundaryCondition !== "closed-closed" && boundaryCondition !== "open-open") {
    throw new RangeError(`Unsupported boundaryCondition "${String(boundaryCondition)}".`);
  }

  const hasExplicitBaseline = options?.baselineConcentration !== undefined;
  const baselineConcentration = options?.baselineConcentration ?? 0;
  if (!Number.isFinite(baselineConcentration) || baselineConcentration < 0) {
    throw new RangeError(
      `baselineConcentration (${baselineConcentration}) must be finite and >= 0.`,
    );
  }

  if (options?.stepConcentrationC0 !== undefined) {
    if (!Number.isFinite(options.stepConcentrationC0) || !(options.stepConcentrationC0 > 0)) {
      throw new RangeError(
        `stepConcentrationC0 (${options.stepConcentrationC0}) must be finite and > 0.`,
      );
    }
  }

  if (options?.reactorVolume !== undefined) {
    if (!Number.isFinite(options.reactorVolume) || !(options.reactorVolume > 0)) {
      throw new RangeError(`reactorVolume (${options.reactorVolume}) must be finite and > 0.`);
    }
  }

  if (options?.volumetricFlowRate !== undefined) {
    if (!Number.isFinite(options.volumetricFlowRate) || !(options.volumetricFlowRate > 0)) {
      throw new RangeError(
        `volumetricFlowRate (${options.volumetricFlowRate}) must be finite and > 0.`,
      );
    }
  }

  if (options?.injectedTracerAmount !== undefined) {
    if (!Number.isFinite(options.injectedTracerAmount) || !(options.injectedTracerAmount > 0)) {
      throw new RangeError(
        `injectedTracerAmount (${options.injectedTracerAmount}) must be finite and > 0.`,
      );
    }
  }

  let nominalSpaceTimeTau = options?.nominalSpaceTimeTau;
  if (nominalSpaceTimeTau !== undefined) {
    if (!Number.isFinite(nominalSpaceTimeTau) || !(nominalSpaceTimeTau > 0)) {
      throw new RangeError(
        `nominalSpaceTimeTau (${nominalSpaceTimeTau}) must be finite and > 0.`,
      );
    }
  } else if (options?.reactorVolume !== undefined && options?.volumetricFlowRate !== undefined) {
    nominalSpaceTimeTau = options.reactorVolume / options.volumetricFlowRate;
  }

  const earlyBypassTheta = options?.earlyBypassTheta ?? 0.1;
  if (!Number.isFinite(earlyBypassTheta) || !(earlyBypassTheta > 0) || earlyBypassTheta > 0.5) {
    throw new RangeError(`earlyBypassTheta (${earlyBypassTheta}) must lie in (0, 0.5].`);
  }

  const deadVolumeThreshold = options?.deadVolumeThreshold ?? 0.05;
  const bypassThreshold = options?.bypassThreshold ?? 0.05;
  const holdUpThreshold = options?.holdUpThreshold ?? 0.05;

  const samples = parseAndValidateTracerSamples(
    rawPoints,
    baselineConcentration,
    hasExplicitBaseline,
  );
  const m = samples.length;
  const times = samples.map((s) => s.t);
  const netConcentrations = samples.map((s) => s.netConcentration);

  let rawDensity: number[];
  if (mode === "pulse") {
    rawDensity = netConcentrations;
  } else if (mode === "step") {
    rawDensity = differentiateStepResponseForTrapezoidalRtd(times, netConcentrations);
  } else {
    // Washout (negative step C0 -> 0): convert to positive step complement S(t) = max(0, C_ref - C(t))
    const cRef = options?.stepConcentrationC0 ?? netConcentrations[0]!;
    if (!(cRef > 0)) {
      throw new RangeError(
        "Washout RTD experiment requires positive initial concentration or positive stepConcentrationC0.",
      );
    }
    const complementStep = netConcentrations.map((c) => Math.max(0, cRef - c));
    rawDensity = differentiateStepResponseForTrapezoidalRtd(times, complementStep);
  }

  const normalizationIntegral = trapezoidalIntegrate(times, rawDensity);
  if (!Number.isFinite(normalizationIntegral) || !(normalizationIntegral > 0)) {
    throw new RangeError(
      "Tracer response integral is zero; ensure non-trivial tracer signal variation across sampling window.",
    );
  }

  const eValues = rawDensity.map((val) => val / normalizationIntegral);

  const fValues = new Array<number>(m);
  fValues[0] = 0;
  for (let i = 0; i < m - 1; i += 1) {
    const dt = times[i + 1]! - times[i]!;
    const nextF = fValues[i]! + 0.5 * (eValues[i]! + eValues[i + 1]!) * dt;
    fValues[i + 1] = Math.min(1, Math.max(0, nextF));
  }
  fValues[m - 1] = 1;

  // First moment: mean residence time tMean = integral t * E(t) dt
  const tTimesE = times.map((t, i) => t * eValues[i]!);
  const tMean = trapezoidalIntegrate(times, tTimesE);
  if (!(tMean > 0) || !Number.isFinite(tMean)) {
    throw new RangeError(
      `Computed mean residence time tMean (${tMean}) must be positive; tracer signal cannot be concentrated solely at t = 0.`,
    );
  }

  // Second & third central moments integrated directly around tMean for maximal numerical stability
  const varIntegrand = times.map((t, i) => {
    const dt = t - tMean;
    return dt * dt * eValues[i]!;
  });
  const sigma2 = Math.max(0, trapezoidalIntegrate(times, varIntegrand));
  const sigma = Math.sqrt(sigma2);
  const sigmaTheta2 = sigma2 / (tMean * tMean);

  const skewIntegrand = times.map((t, i) => {
    const dt = t - tMean;
    return dt * dt * dt * eValues[i]!;
  });
  const thirdCentralMoment = trapezoidalIntegrate(times, skewIntegrand);
  const skewness = sigma > 0 ? thirdCentralMoment / (sigma * sigma2) : 0;

  // Axial dispersion Peclet numbers & equivalent N-CSTR tanks-in-series
  const pecletClosed = solveClosedVesselPeclet(sigmaTheta2);
  const pecletOpen = solveOpenVesselPeclet(sigmaTheta2);
  const pecletNumber = boundaryCondition === "closed-closed" ? pecletClosed : pecletOpen;
  const dispersionNumber =
    pecletNumber === 0
      ? Number.POSITIVE_INFINITY
      : !Number.isFinite(pecletNumber)
        ? 0
        : 1 / pecletNumber;

  const equivalentTanksN = sigmaTheta2 === 0 ? Number.POSITIVE_INFINITY : 1 / sigmaTheta2;
  const integerTanksN = !Number.isFinite(equivalentTanksN)
    ? Number.POSITIVE_INFINITY
    : Math.max(1, Math.round(equivalentTanksN));

  const points: NormalizedRtdPoint[] = times.map((t, i) => {
    const e = eValues[i]!;
    const f = fValues[i]!;
    return {
      t,
      netConcentration: netConcentrations[i]!,
      e,
      f,
      washout: Math.max(0, 1 - f),
      theta: t / tMean,
      eTheta: tMean * e,
    };
  });

  // Hydraulic dead-volume, bypass, tailing, and mass-balance diagnostics
  const effectiveVolumeRatio =
    nominalSpaceTimeTau !== undefined ? tMean / nominalSpaceTimeTau : undefined;
  const deadVolumeFraction =
    effectiveVolumeRatio !== undefined
      ? Math.min(1, Math.max(0, 1 - effectiveVolumeRatio))
      : undefined;
  const holdUpExcessRatio =
    effectiveVolumeRatio !== undefined ? Math.max(0, effectiveVolumeRatio - 1) : undefined;

  const deadVolume =
    deadVolumeFraction !== undefined && options?.reactorVolume !== undefined
      ? options.reactorVolume * deadVolumeFraction
      : undefined;
  const activeVolume =
    deadVolume !== undefined && options?.reactorVolume !== undefined
      ? options.reactorVolume - deadVolume
      : undefined;

  const tracerMassRecovery =
    mode === "pulse" &&
    options?.volumetricFlowRate !== undefined &&
    options?.injectedTracerAmount !== undefined
      ? (options.volumetricFlowRate * normalizationIntegral) / options.injectedTracerAmount
      : undefined;

  const bypassCheck = detectBypassFraction(times, eValues, fValues, tMean, earlyBypassTheta);
  const tailFractionBeyond2Mean = Math.max(
    0,
    1 - interpolateCumulativeF(times, eValues, fValues, 2 * tMean),
  );

  const hasDeadVolume =
    deadVolumeFraction !== undefined && deadVolumeFraction > deadVolumeThreshold;
  const hasBypass = bypassCheck.bypassFraction > bypassThreshold;
  const hasSevereTailing = skewness > 2.5 || tailFractionBeyond2Mean > 0.18;
  const hasExcessHoldUp =
    holdUpExcessRatio !== undefined && holdUpExcessRatio > holdUpThreshold;

  const anomalies: RtdAnomalyCode[] = [];
  if (hasDeadVolume) {
    anomalies.push("dead_volume_detected");
  }
  if (hasBypass) {
    anomalies.push("bypass_short_circuit_detected");
  }
  if (hasSevereTailing) {
    anomalies.push("severe_stagnant_tailing");
  }
  if (hasExcessHoldUp) {
    anomalies.push("tracer_holdup_exceeds_nominal_tau");
  }

  let flowRegime: FlowRtdRegime;
  if (hasDeadVolume || hasBypass) {
    flowRegime = "maldistributed_bypass_or_dead_zone";
  } else if (pecletClosed >= 50 || integerTanksN >= 25) {
    flowRegime = "near_plug_flow";
  } else if (pecletClosed >= 10 || integerTanksN >= 5) {
    flowRegime = "axial_dispersed_flow";
  } else if (sigmaTheta2 >= 0.85 && sigmaTheta2 <= 1.15) {
    flowRegime = "near_ideal_cstr";
  } else {
    flowRegime = "intermediate_mixed_flow";
  }

  const summaryParts: string[] = [
    `Mean residence time tMean = ${tMean.toPrecision(4)}, dimensionless variance sigma_theta^2 = ${sigmaTheta2.toPrecision(4)} (Pe_${boundaryCondition} = ${Number.isFinite(pecletNumber) ? pecletNumber.toPrecision(4) : "inf"}, N_CSTR = ${Number.isFinite(equivalentTanksN) ? equivalentTanksN.toPrecision(4) : "inf"}).`,
  ];
  if (hasDeadVolume && deadVolumeFraction !== undefined) {
    summaryParts.push(
      `Inaccessible dead volume detected (${(deadVolumeFraction * 100).toFixed(1)}% of nominal reactor volume).`,
    );
  }
  if (hasBypass) {
    summaryParts.push(
      `Early short-circuiting / bypass detected (${(bypassCheck.bypassFraction * 100).toFixed(1)}% flow via ${bypassCheck.method}).`,
    );
  }
  if (hasSevereTailing) {
    summaryParts.push(
      `Pronounced right-tail asymmetry (skewness = ${skewness.toFixed(2)}, tail > 2*tMean = ${(tailFractionBeyond2Mean * 100).toFixed(1)}%) indicates slow stagnant-zone mass exchange.`,
    );
  }
  if (hasExcessHoldUp && holdUpExcessRatio !== undefined) {
    summaryParts.push(
      `Mean residence time exceeds nominal hydraulic tau by ${(holdUpExcessRatio * 100).toFixed(1)}% (check reversible tracer adsorption or flow-rate calibration).`,
    );
  }
  if (anomalies.length === 0) {
    summaryParts.push(`Hydraulic regime classified as ${flowRegime} without maldistribution flags.`);
  }

  const diagnostics: RtdVolumeBypassDiagnostics = {
    nominalSpaceTimeTau,
    effectiveVolumeRatio,
    deadVolumeFraction,
    activeVolume,
    deadVolume,
    bypassFraction: bypassCheck.bypassFraction,
    bypassDetectionMethod: bypassCheck.method,
    tailFractionBeyond2Mean,
    holdUpExcessRatio,
    tracerMassRecovery,
    hasDeadVolume,
    hasBypass,
    hasSevereTailing,
    hasExcessHoldUp,
    flowRegime,
    anomalies,
    summary: summaryParts.join(" "),
  };

  return {
    mode,
    boundaryCondition,
    normalizationIntegral,
    times,
    eValues,
    fValues,
    points,
    tMean,
    sigma2,
    sigma,
    sigmaTheta2,
    thirdCentralMoment,
    skewness,
    pecletNumber,
    Pe: pecletNumber,
    pecletClosed,
    pecletOpen,
    dispersionNumber,
    equivalentTanksN,
    integerTanksN,
    diagnostics,
  };
}
