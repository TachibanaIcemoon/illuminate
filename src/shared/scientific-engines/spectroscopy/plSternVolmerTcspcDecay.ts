/**
 * Photoluminescence Stern-Volmer Quenching & Bi-Exponential TCSPC Lifetime Engine.
 *
 * Implements:
 * 1. Linear Stern-Volmer regression (`I0 / I = 1 + K_SV * [Q] = 1 + k_q * tau0 * [Q]`)
 *    distinguishing dynamic collisional quenching (`tau0 / tau` tracks `I0 / I`)
 *    from static ground-state complexation (`tau0 / tau ~ 1`) and combined
 *    sphere-of-action / upward-curving `(1 + K_D [Q])(1 + K_S [Q])` quenching.
 * 2. Bi-exponential TCSPC fluorescence decay analysis (`I(t) = A1*exp(-t/tau1) + A2*exp(-t/tau2) + B`)
 *    computing amplitude-weighted (`tau_amp`) and intensity-weighted (`tau_int`)
 *    average lifetimes plus radiative (`k_r = Phi_PL / tau_avg`) and non-radiative
 *    (`k_nr = (1 - Phi_PL) / tau_avg`) decay rate constants.
 */

export interface SternVolmerPoint {
  /** Quencher concentration [Q] in mol/L (M). */
  quencherM: number;
  /** Steady-state emission intensity I (arbitrary units, > 0). */
  intensity: number;
  /** Optional time-resolved lifetime tau in nanoseconds at this [Q]. */
  lifetimeNs?: number;
}

export interface SternVolmerInput {
  points: SternVolmerPoint[];
  /** Unquenched lifetime tau0 in ns (optional; derived from [Q]=0 point if omitted). */
  tau0Ns?: number;
  /** Diffusion-controlled bimolecular rate limit in M^-1 s^-1 (default 1.0e10). */
  diffusionLimitPerMPerSec?: number;
}

export interface SternVolmerResult {
  i0: number;
  tau0Ns: number | null;
  kSvPerM: number;
  intercept: number;
  rSquared: number;
  kqPerMPerSec: number | null;
  lifetimeSlopeKDPerM: number | null;
  staticKSPerM: number | null;
  mechanism:
    | "dynamic_collisional"
    | "static_ground_state"
    | "combined_upward_curvature"
    | "apparent_super_diffusional_static";
  ratios: Array<{ quencherM: number; i0OverI: number; tau0OverTau: number | null }>;
  warnings: string[];
}

export interface BiExponentialLifetimeInput {
  /** Amplitude pre-factor A1 (> 0). */
  a1: number;
  /** Lifetime component tau1 in nanoseconds (> 0). */
  tau1Ns: number;
  /** Amplitude pre-factor A2 (>= 0). */
  a2: number;
  /** Lifetime component tau2 in nanoseconds (> 0). */
  tau2Ns: number;
  /** Photoluminescence quantum yield Phi_PL in [0, 1] (optional). */
  quantumYield?: number;
}

export interface BiExponentialLifetimeResult {
  fractionalAmplitude1: number;
  fractionalAmplitude2: number;
  fractionalIntensity1: number;
  fractionalIntensity2: number;
  amplitudeAverageTauNs: number;
  intensityAverageTauNs: number;
  radiativeRatePerSec: number | null;
  nonRadiativeRatePerSec: number | null;
}

export interface TcspcTracePoint {
  timeNs: number;
  counts: number;
}

export function analyzeSternVolmerQuenching(input: SternVolmerInput): SternVolmerResult {
  if (!Array.isArray(input.points) || input.points.length < 3) {
    throw new Error("Stern-Volmer analysis requires at least 3 data points.");
  }
  const sorted = [...input.points].sort((a, b) => a.quencherM - b.quencherM);
  for (const pt of sorted) {
    if (!Number.isFinite(pt.quencherM) || pt.quencherM < 0) {
      throw new Error("Quencher concentration [Q] must be finite and >= 0.");
    }
    if (!Number.isFinite(pt.intensity) || pt.intensity <= 0) {
      throw new Error("Emission intensity must be finite and > 0.");
    }
  }

  const zeroPoint = sorted.find((p) => p.quencherM === 0) ?? sorted[0]!;
  const i0 = zeroPoint.intensity;
  const tau0Ns =
    input.tau0Ns !== undefined
      ? input.tau0Ns
      : zeroPoint.lifetimeNs !== undefined && zeroPoint.lifetimeNs > 0
        ? zeroPoint.lifetimeNs
        : null;

  if (tau0Ns !== null && (!Number.isFinite(tau0Ns) || tau0Ns <= 0)) {
    throw new Error("Unquenched lifetime tau0Ns must be positive.");
  }

  const ratios = sorted.map((p) => ({
    quencherM: p.quencherM,
    i0OverI: i0 / p.intensity,
    tau0OverTau:
      tau0Ns !== null && p.lifetimeNs !== undefined && p.lifetimeNs > 0
        ? tau0Ns / p.lifetimeNs
        : null,
  }));

  // Constrained-origin & unconstrained OLS on y = I0/I vs x = [Q]
  const n = ratios.length;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (const r of ratios) {
    sumX += r.quencherM;
    sumY += r.i0OverI;
    sumXX += r.quencherM * r.quencherM;
    sumXY += r.quencherM * r.i0OverI;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-24) {
    throw new Error("Quencher concentrations must span at least two distinct values.");
  }
  const kSvPerM = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - kSvPerM * sumX) / n;
  const meanY = sumY / n;
  let ssTot = 0;
  let ssRes = 0;
  for (const r of ratios) {
    const pred = intercept + kSvPerM * r.quencherM;
    ssTot += (r.i0OverI - meanY) ** 2;
    ssRes += (r.i0OverI - pred) ** 2;
  }
  const rSquared = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 1;

  const tau0Sec = tau0Ns !== null ? tau0Ns * 1e-9 : null;
  const kqPerMPerSec = tau0Sec !== null ? kSvPerM / tau0Sec : null;

  // Optional lifetime Stern-Volmer slope K_D from tau0/tau = 1 + K_D [Q]
  const tauPairs = ratios.filter((r) => r.tau0OverTau !== null);
  let lifetimeSlopeKDPerM: number | null = null;
  if (tauPairs.length >= 2) {
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (const r of tauPairs) {
      const y = r.tau0OverTau!;
      sx += r.quencherM;
      sy += y;
      sxx += r.quencherM * r.quencherM;
      sxy += r.quencherM * y;
    }
    const dTau = tauPairs.length * sxx - sx * sx;
    if (Math.abs(dTau) > 1e-24) {
      lifetimeSlopeKDPerM = Math.max(0, (tauPairs.length * sxy - sx * sy) / dTau);
    }
  }

  // Quadratic upward curvature fit: (I0/I - 1)/[Q] = (K_D + K_S) + (K_D * K_S) * [Q]
  const nonZero = ratios.filter((r) => r.quencherM > 0);
  let quadB = 0;
  if (nonZero.length >= 3) {
    let qx = 0;
    let qy = 0;
    let qxx = 0;
    let qxy = 0;
    for (const r of nonZero) {
      const appK = (r.i0OverI - 1) / r.quencherM;
      qx += r.quencherM;
      qy += appK;
      qxx += r.quencherM ** 2;
      qxy += r.quencherM * appK;
    }
    const qDen = nonZero.length * qxx - qx * qx;
    if (Math.abs(qDen) > 1e-24) {
      quadB = (nonZero.length * qxy - qx * qy) / qDen;
    }
  }

  let staticKSPerM: number | null = null;
  if (lifetimeSlopeKDPerM !== null && nonZero.length >= 2) {
    // Estimate K_S from (I0/I) / (tau0/tau) = 1 + K_S [Q]
    let num = 0;
    let den = 0;
    for (const r of tauPairs) {
      if (r.quencherM > 0 && r.tau0OverTau !== null && r.tau0OverTau > 0) {
        num += r.quencherM * (r.i0OverI / r.tau0OverTau - 1);
        den += r.quencherM * r.quencherM;
      }
    }
    if (den > 0) {
      staticKSPerM = Math.max(0, num / den);
    }
  }

  const diffLimit = input.diffusionLimitPerMPerSec ?? 1.0e10;
  const warnings: string[] = [];
  let mechanism: SternVolmerResult["mechanism"] = "dynamic_collisional";

  if (lifetimeSlopeKDPerM !== null && kSvPerM > 0) {
    const ratioKdToKsv = lifetimeSlopeKDPerM / kSvPerM;
    if (ratioKdToKsv < 0.15) {
      mechanism = "static_ground_state";
    } else if (staticKSPerM !== null && staticKSPerM > 0.15 * lifetimeSlopeKDPerM) {
      mechanism = "combined_upward_curvature";
    } else {
      mechanism = "dynamic_collisional";
    }
  } else if (rSquared < 0.985 && quadB > 0) {
    mechanism = "combined_upward_curvature";
  } else if (kqPerMPerSec !== null && kqPerMPerSec > 2.0 * diffLimit) {
    mechanism = "apparent_super_diffusional_static";
    warnings.push(
      `Apparent k_q (${kqPerMPerSec.toExponential(2)} M^-1 s^-1) exceeds the diffusional limit (${diffLimit.toExponential(2)} M^-1 s^-1), indicating static complexation or sphere-of-action quenching.`
    );
  }

  return {
    i0,
    tau0Ns,
    kSvPerM,
    intercept,
    rSquared,
    kqPerMPerSec,
    lifetimeSlopeKDPerM,
    staticKSPerM,
    mechanism,
    ratios,
    warnings,
  };
}

export function computeBiExponentialLifetimeMetrics(
  input: BiExponentialLifetimeInput
): BiExponentialLifetimeResult {
  const { a1, tau1Ns, a2, tau2Ns, quantumYield } = input;
  if (!(a1 > 0) || !(tau1Ns > 0) || !(a2 >= 0) || !(tau2Ns > 0)) {
    throw new Error("Amplitudes (A1 > 0, A2 >= 0) and lifetimes (tau1, tau2 > 0) must be valid.");
  }
  const sumA = a1 + a2;
  const fractionalAmplitude1 = a1 / sumA;
  const fractionalAmplitude2 = a2 / sumA;

  const area1 = a1 * tau1Ns;
  const area2 = a2 * tau2Ns;
  const totalArea = area1 + area2;
  const fractionalIntensity1 = area1 / totalArea;
  const fractionalIntensity2 = area2 / totalArea;

  const amplitudeAverageTauNs = totalArea / sumA;
  const intensityAverageTauNs = (area1 * tau1Ns + area2 * tau2Ns) / totalArea;

  let radiativeRatePerSec: number | null = null;
  let nonRadiativeRatePerSec: number | null = null;
  if (quantumYield !== undefined) {
    if (quantumYield < 0 || quantumYield > 1 || !Number.isFinite(quantumYield)) {
      throw new Error("Quantum yield Phi_PL must lie in [0, 1].");
    }
    const tauSec = amplitudeAverageTauNs * 1e-9;
    radiativeRatePerSec = quantumYield / tauSec;
    nonRadiativeRatePerSec = (1 - quantumYield) / tauSec;
  }

  return {
    fractionalAmplitude1,
    fractionalAmplitude2,
    fractionalIntensity1,
    fractionalIntensity2,
    amplitudeAverageTauNs,
    intensityAverageTauNs,
    radiativeRatePerSec,
    nonRadiativeRatePerSec,
  };
}

/**
 * Fits a mono-exponential tail decay `I(t) = A * exp(-t / tau) + background`
 * from background-subtracted TCSPC photon-counting histogram data.
 */
export function fitMonoExponentialTcspcTail(
  trace: TcspcTracePoint[],
  backgroundCounts = 0
): { amplitude: number; tauNs: number; rSquared: number } {
  const valid = trace
    .map((p) => ({ timeNs: p.timeNs, net: p.counts - backgroundCounts }))
    .filter((p) => Number.isFinite(p.timeNs) && p.timeNs >= 0 && p.net > 0);

  if (valid.length < 3) {
    throw new Error("At least 3 positive background-subtracted TCSPC points are required.");
  }

  let sw = 0;
  let swx = 0;
  let swy = 0;
  let swxx = 0;
  let swxy = 0;
  for (const p of valid) {
    // Weight by net counts (~1/Var(ln y) under Poisson photon statistics)
    const w = p.net;
    const lnY = Math.log(p.net);
    sw += w;
    swx += w * p.timeNs;
    swy += w * lnY;
    swxx += w * p.timeNs * p.timeNs;
    swxy += w * p.timeNs * lnY;
  }
  const denom = sw * swxx - swx * swx;
  if (Math.abs(denom) < 1e-24) {
    throw new Error("TCSPC time points must span distinct values.");
  }
  const slope = (sw * swxy - swx * swy) / denom;
  if (slope >= 0) {
    throw new Error("TCSPC trace does not exhibit net decay (non-negative slope).");
  }
  const lnA = (swy - slope * swx) / sw;
  const tauNs = -1 / slope;
  const amplitude = Math.exp(lnA);

  const meanY = valid.reduce((acc, p) => acc + p.net, 0) / valid.length;
  let ssTot = 0;
  let ssRes = 0;
  for (const p of valid) {
    const pred = amplitude * Math.exp(-p.timeNs / tauNs);
    ssTot += (p.net - meanY) ** 2;
    ssRes += (p.net - pred) ** 2;
  }
  const rSquared = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 1;
  return { amplitude, tauNs, rSquared };
}
