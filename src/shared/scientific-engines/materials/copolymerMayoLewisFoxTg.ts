/**
 * Polymer Fox / Gordon-Taylor Glass Transition (T_g) & Mayo-Lewis Copolymerization
 * Reactivity Ratio (r1, r2) Engine
 *
 * Deterministic polymer-physics and copolymerization-kinetics engine implementing:
 * 1. Multi-component Fox glass transition equation:
 *      1 / T_g = sum_i (w_i / T_{g,i})   [all T_g strictly in Kelvin]
 *    and inverse binary Fox weight-fraction formulation solver.
 * 2. Binary & multi-component Gordon-Taylor / Couchman-Karasz / Simha-Boyer T_g:
 *      T_g = (w_1 * T_{g,1} + k * w_2 * T_{g,2}) / (w_1 + k * w_2)
 *    plus nonlinear least-squares fitting of Gordon-Taylor constant k.
 * 3. Flory-Fox molar-mass dependence of glass transition temperature:
 *      T_g(M_n) = T_{g,inf} - K / M_n
 *    and linear 1/M_n least-squares regression for (T_{g,inf}, K).
 * 4. Mayo-Lewis terminal copolymerization composition & sequence microstructure:
 *      F_1 = (r_1 * f_1^2 + f_1 * f_2) / (r_1 * f_1^2 + 2 * f_1 * f_2 + r_2 * f_2^2)
 *    with propagation probabilities (p11, p12, p21, p22), number-average sequence
 *    lengths (nBar1, nBar2), Harwood run number R, and dyad fractions.
 * 5. Reactivity ratio (r_1, r_2) estimation via:
 *      - Fineman-Ross (1950) linear regression: G = r_1 * H - r_2
 *      - Kelen-Tudos (1975) symmetric linear regression: eta = (r_1 + r_2/alpha)*xi - r_2/alpha
 *      - Projected Levenberg-Marquardt nonlinear refinement directly in F_1 mole-fraction space.
 * 6. Copolymerization sequence tendency classification from r_1 * r_2
 *    ("alternating" | "random" | "blocky" + detailed quadrant regime) and exact
 *    interior azeotropic feed solution f_1 = (1 - r_2) / (2 - r_1 - r_2).
 */

/** Ice-point offset (0 degC in Kelvin). */
export const ZERO_CELSIUS_IN_KELVIN = 273.15;

/** Default tolerance around r1 * r2 = 1 for ideal Bernoullian random tendency classification. */
export const DEFAULT_IDEAL_RANDOM_PRODUCT_TOLERANCE = 0.1;

/**
 * Converts Celsius temperature (degC) to absolute Kelvin temperature (K).
 * Throws a RangeError if non-finite or at/below absolute zero (-273.15 degC).
 */
export function celsiusToKelvin(temperatureC: number): number {
  if (!Number.isFinite(temperatureC)) {
    throw new RangeError("Temperature in Celsius must be a finite number.");
  }
  const temperatureK = temperatureC + ZERO_CELSIUS_IN_KELVIN;
  if (!(temperatureK > 0)) {
    throw new RangeError(
      `Temperature ${temperatureC} degC (${temperatureK} K) must be strictly above absolute zero (-273.15 degC).`,
    );
  }
  return temperatureK;
}

/**
 * Converts absolute Kelvin temperature (K) to Celsius (degC).
 * Throws a RangeError if non-finite or <= 0 K.
 */
export function kelvinToCelsius(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(
      `Temperature in Kelvin (${temperatureK}) must be a finite positive number (> 0 K).`,
    );
  }
  return temperatureK - ZERO_CELSIUS_IN_KELVIN;
}

function resolveTgKelvin(
  input: { readonly tgK?: number; readonly tgC?: number },
  label: string,
): number {
  if (typeof input.tgK === "number") {
    if (!Number.isFinite(input.tgK) || !(input.tgK > 0)) {
      throw new RangeError(`${label}: tgK (${input.tgK}) must be finite and > 0 K.`);
    }
    return input.tgK;
  }
  if (typeof input.tgC === "number") {
    return celsiusToKelvin(input.tgC);
  }
  throw new RangeError(`${label}: either tgK (> 0 K) or tgC (> -273.15 degC) must be provided.`);
}

// ============================================================================
// 1. Multi-Component Fox Glass Transition Equation
// ============================================================================

export interface FoxComponentInput {
  /** Optional monomer, polymer, or plasticizer identifier. */
  readonly name?: string;
  /** Mass/weight fraction (or wt% / raw mass when auto-normalized; must be >= 0). */
  readonly weightFraction: number;
  /** Component homopolymer glass transition temperature in Kelvin (> 0 K). */
  readonly tgK?: number;
  /** Convenience component glass transition temperature in Celsius (> -273.15 degC) when tgK is omitted. */
  readonly tgC?: number;
}

export interface FoxTgOptions {
  /**
   * When true, requires sum(weightFraction) to equal 1 within `unitSumTolerance`
   * rather than auto-normalizing arbitrary positive weights / wt% (default: false).
   */
  readonly strictUnitSum?: boolean;
  /** Tolerance for checking whether sum(weightFraction) == 1 (default: 1e-6). */
  readonly unitSumTolerance?: number;
}

export interface NormalizedFoxComponent {
  readonly name: string;
  readonly rawWeight: number;
  readonly weightFraction: number;
  readonly tgK: number;
  readonly tgC: number;
  /** Contribution w_i / T_{g,i} to 1 / T_g in K^-1. */
  readonly invTgContributionPerK: number;
}

export interface FoxTgResult {
  /** Fox blend/copolymer glass transition temperature in Kelvin. */
  readonly tgK: number;
  /** Fox blend/copolymer glass transition temperature in Celsius. */
  readonly tgC: number;
  /** Reciprocal glass transition sum(w_i / T_{g,i}) in K^-1. */
  readonly invTgPerK: number;
  /** Linear rule-of-mixtures weight-average T_g = sum(w_i * T_{g,i}) in Kelvin for comparison. */
  readonly linearRuleOfMixturesTgK: number;
  /** Sum of raw input weights prior to normalization. */
  readonly rawWeightSum: number;
  /** True if rawWeightSum differed from 1 by more than unitSumTolerance and weights were normalized. */
  readonly wasNormalized: boolean;
  /** Normalized per-component Fox breakdown. */
  readonly components: readonly NormalizedFoxComponent[];
}

/**
 * Evaluates the multi-component Fox glass transition equation:
 *   1 / T_g = sum_{i=1}^N (w_i / T_{g,i})
 * with all temperatures strictly evaluated in absolute Kelvin.
 */
export function computeFoxTg(
  components: ReadonlyArray<FoxComponentInput>,
  options?: FoxTgOptions,
): FoxTgResult {
  if (!Array.isArray(components) || components.length === 0) {
    throw new RangeError("computeFoxTg requires at least 1 polymer/plasticizer component.");
  }

  const unitSumTolerance = options?.unitSumTolerance ?? 1e-6;
  if (!Number.isFinite(unitSumTolerance) || unitSumTolerance < 0) {
    throw new RangeError("unitSumTolerance must be a finite non-negative number.");
  }

  const resolvedTgsK: number[] = [];
  let rawWeightSum = 0;

  for (let i = 0; i < components.length; i += 1) {
    const comp = components[i];
    if (!comp || typeof comp !== "object") {
      throw new TypeError(`Component at index ${i} must be an object.`);
    }
    if (!Number.isFinite(comp.weightFraction) || comp.weightFraction < 0) {
      throw new RangeError(
        `Component at index ${i} has invalid weightFraction (${comp.weightFraction}); must be finite and >= 0.`,
      );
    }
    const tgK = resolveTgKelvin(comp, `Component[${i}]`);
    resolvedTgsK.push(tgK);
    rawWeightSum += comp.weightFraction;
  }

  if (!(rawWeightSum > 0) || !Number.isFinite(rawWeightSum)) {
    throw new RangeError("Total component weight sum must be finite and strictly positive (> 0).");
  }

  const deviationFromUnity = Math.abs(rawWeightSum - 1);
  if (options?.strictUnitSum && deviationFromUnity > unitSumTolerance) {
    throw new RangeError(
      `Weight fractions sum to ${rawWeightSum}, violating strictUnitSum tolerance (${unitSumTolerance}).`,
    );
  }

  const wasNormalized = deviationFromUnity > unitSumTolerance;
  let invTgPerK = 0;
  let linearRuleOfMixturesTgK = 0;
  const normalizedComponents: NormalizedFoxComponent[] = [];

  for (let i = 0; i < components.length; i += 1) {
    const comp = components[i]!;
    const tgK = resolvedTgsK[i]!;
    const weightFraction = comp.weightFraction / rawWeightSum;
    const invTgContributionPerK = weightFraction / tgK;
    invTgPerK += invTgContributionPerK;
    linearRuleOfMixturesTgK += weightFraction * tgK;

    normalizedComponents.push({
      name: comp.name ?? `Component ${i + 1}`,
      rawWeight: comp.weightFraction,
      weightFraction,
      tgK,
      tgC: kelvinToCelsius(tgK),
      invTgContributionPerK,
    });
  }

  const tgK = 1 / invTgPerK;
  return {
    tgK,
    tgC: kelvinToCelsius(tgK),
    invTgPerK,
    linearRuleOfMixturesTgK,
    rawWeightSum,
    wasNormalized,
    components: normalizedComponents,
  };
}

export interface BinaryFoxTargetInput {
  readonly tg1K?: number;
  readonly tg1C?: number;
  readonly tg2K?: number;
  readonly tg2C?: number;
  readonly targetTgK?: number;
  readonly targetTgC?: number;
}

export interface BinaryFoxTargetResult {
  readonly w1: number;
  readonly w2: number;
  readonly tg1K: number;
  readonly tg2K: number;
  readonly targetTgK: number;
  readonly targetTgC: number;
}

/**
 * Solves the inverse binary Fox equation for the exact weight fraction w_1 required
 * to achieve `targetTg` given component homopolymer glass transitions `tg1` and `tg2`:
 *   w_1 = (1/T_{g,target} - 1/T_{g,2}) / (1/T_{g,1} - 1/T_{g,2})
 */
export function solveBinaryFoxWeightFraction(input: BinaryFoxTargetInput): BinaryFoxTargetResult {
  const tg1K = resolveTgKelvin({ tgK: input.tg1K, tgC: input.tg1C }, "Component 1");
  const tg2K = resolveTgKelvin({ tgK: input.tg2K, tgC: input.tg2C }, "Component 2");
  const targetTgK = resolveTgKelvin(
    { tgK: input.targetTgK, tgC: input.targetTgC },
    "Target copolymer/blend",
  );

  if (Math.abs(tg1K - tg2K) <= 1e-12) {
    throw new RangeError(
      `Component glass transitions tg1 (${tg1K} K) and tg2 (${tg2K} K) must be distinct to solve for binary composition.`,
    );
  }

  const minTg = Math.min(tg1K, tg2K);
  const maxTg = Math.max(tg1K, tg2K);
  if (targetTgK < minTg - 1e-9 || targetTgK > maxTg + 1e-9) {
    throw new RangeError(
      `targetTg (${targetTgK} K) must lie within [min(tg1, tg2), max(tg1, tg2)] = [${minTg} K, ${maxTg} K].`,
    );
  }

  const rawW1 = (1 / targetTgK - 1 / tg2K) / (1 / tg1K - 1 / tg2K);
  const w1 = Math.min(1, Math.max(0, rawW1));
  const w2 = 1 - w1;

  return {
    w1,
    w2,
    tg1K,
    tg2K,
    targetTgK,
    targetTgC: kelvinToCelsius(targetTgK),
  };
}

// ============================================================================
// 2. Gordon-Taylor / Couchman-Karasz / Simha-Boyer Glass Transition Equation
// ============================================================================

export type GordonTaylorKSource = "explicit" | "couchman_karasz_delta_cp" | "simha_boyer_density";

export interface GordonTaylorInput {
  /** Weight fraction of component 1 (w1 >= 0; must be in [0, 1] when w2 is omitted). */
  readonly w1: number;
  /** Optional weight fraction of component 2 (default: 1 - w1; if provided, w1 and w2 are normalized). */
  readonly w2?: number;
  readonly tg1K?: number;
  readonly tg1C?: number;
  readonly tg2K?: number;
  readonly tg2C?: number;
  /** Explicit Gordon-Taylor parameter k > 0. */
  readonly k?: number;
  /** Couchman-Karasz heat-capacity jump DeltaCp_1 > 0 at T_{g,1} (same units as deltaCp2). */
  readonly deltaCp1?: number;
  /** Couchman-Karasz heat-capacity jump DeltaCp_2 > 0 at T_{g,2} (yields k = deltaCp2 / deltaCp1). */
  readonly deltaCp2?: number;
  /** Density rho_1 > 0 of component 1 for Simha-Boyer rule k = (rho_1 * T_{g,1}) / (rho_2 * T_{g,2}). */
  readonly density1?: number;
  /** Density rho_2 > 0 of component 2 for Simha-Boyer rule. */
  readonly density2?: number;
}

export interface GordonTaylorResult {
  readonly tgK: number;
  readonly tgC: number;
  readonly w1: number;
  readonly w2: number;
  readonly tg1K: number;
  readonly tg2K: number;
  /** Effective Gordon-Taylor asymmetry parameter k > 0 used in the calculation. */
  readonly k: number;
  /** How parameter k was determined. */
  readonly kSource: GordonTaylorKSource;
  /** Reference Fox T_g in Kelvin (corresponding to Simha-Boyer equal-density k = T_{g,1} / T_{g,2}). */
  readonly foxTgK: number;
  /** Difference tgK - foxTgK in Kelvin. */
  readonly deviationFromFoxK: number;
}

/**
 * Evaluates the binary Gordon-Taylor glass transition equation:
 *   T_g = (w_1 * T_{g,1} + k * w_2 * T_{g,2}) / (w_1 + k * w_2)
 * Supports explicit `k`, Couchman-Karasz `deltaCp2 / deltaCp1`, or Simha-Boyer `(rho1 * Tg1) / (rho2 * Tg2)`.
 * Note: When `k = Tg1 / Tg2` (equal-density Simha-Boyer limit), Gordon-Taylor reduces identically to Fox.
 */
export function computeGordonTaylorTg(input: GordonTaylorInput): GordonTaylorResult {
  const tg1K = resolveTgKelvin({ tgK: input.tg1K, tgC: input.tg1C }, "Component 1");
  const tg2K = resolveTgKelvin({ tgK: input.tg2K, tgC: input.tg2C }, "Component 2");

  if (!Number.isFinite(input.w1) || input.w1 < 0) {
    throw new RangeError(`w1 (${input.w1}) must be finite and >= 0.`);
  }

  let w1: number;
  let w2: number;
  if (input.w2 === undefined) {
    if (input.w1 > 1) {
      throw new RangeError(`w1 (${input.w1}) must lie in [0, 1] when w2 is omitted.`);
    }
    w1 = input.w1;
    w2 = 1 - input.w1;
  } else {
    if (!Number.isFinite(input.w2) || input.w2 < 0) {
      throw new RangeError(`w2 (${input.w2}) must be finite and >= 0.`);
    }
    const sum = input.w1 + input.w2;
    if (!(sum > 0)) {
      throw new RangeError("w1 + w2 must be strictly positive (> 0).");
    }
    w1 = input.w1 / sum;
    w2 = input.w2 / sum;
  }

  let k: number;
  let kSource: GordonTaylorKSource;
  if (input.k !== undefined) {
    if (!Number.isFinite(input.k) || !(input.k > 0)) {
      throw new RangeError(`Gordon-Taylor parameter k (${input.k}) must be finite and > 0.`);
    }
    k = input.k;
    kSource = "explicit";
  } else if (input.deltaCp1 !== undefined || input.deltaCp2 !== undefined) {
    if (
      input.deltaCp1 === undefined ||
      input.deltaCp2 === undefined ||
      !Number.isFinite(input.deltaCp1) ||
      !Number.isFinite(input.deltaCp2) ||
      !(input.deltaCp1 > 0) ||
      !(input.deltaCp2 > 0)
    ) {
      throw new RangeError("Both deltaCp1 (> 0) and deltaCp2 (> 0) are required for Couchman-Karasz k.");
    }
    k = input.deltaCp2 / input.deltaCp1;
    kSource = "couchman_karasz_delta_cp";
  } else if (input.density1 !== undefined || input.density2 !== undefined) {
    if (
      input.density1 === undefined ||
      input.density2 === undefined ||
      !Number.isFinite(input.density1) ||
      !Number.isFinite(input.density2) ||
      !(input.density1 > 0) ||
      !(input.density2 > 0)
    ) {
      throw new RangeError("Both density1 (> 0) and density2 (> 0) are required for Simha-Boyer k.");
    }
    k = (input.density1 * tg1K) / (input.density2 * tg2K);
    kSource = "simha_boyer_density";
  } else {
    throw new RangeError(
      "Provide explicit Gordon-Taylor k (> 0), Couchman-Karasz (deltaCp1, deltaCp2), or Simha-Boyer (density1, density2).",
    );
  }

  const denominator = w1 + k * w2;
  const tgK = (w1 * tg1K + k * w2 * tg2K) / denominator;
  const foxTgK = 1 / (w1 / tg1K + w2 / tg2K);

  return {
    tgK,
    tgC: kelvinToCelsius(tgK),
    w1,
    w2,
    tg1K,
    tg2K,
    k,
    kSource,
    foxTgK,
    deviationFromFoxK: tgK - foxTgK,
  };
}

export interface MultiComponentGordonTaylorItem {
  readonly name?: string;
  readonly weightFraction: number;
  readonly tgK?: number;
  readonly tgC?: number;
  /** Relative Couchman-Karasz / Gordon-Taylor weight k_i > 0 (e.g., DeltaCp_i or k_i relative to component 1). */
  readonly kFactor: number;
}

export interface MultiComponentGordonTaylorResult {
  readonly tgK: number;
  readonly tgC: number;
  readonly foxTgK: number;
}

/**
 * Evaluates the generalized multi-component Gordon-Taylor / Couchman-Karasz equation:
 *   T_g = sum_i (k_i * w_i * T_{g,i}) / sum_i (k_i * w_i)
 */
export function computeMultiComponentGordonTaylorTg(
  components: ReadonlyArray<MultiComponentGordonTaylorItem>,
): MultiComponentGordonTaylorResult {
  if (!Array.isArray(components) || components.length === 0) {
    throw new RangeError("At least 1 component is required for multi-component Gordon-Taylor T_g.");
  }

  let weightSum = 0;
  const tgsK: number[] = [];
  for (let i = 0; i < components.length; i += 1) {
    const item = components[i];
    if (!item || typeof item !== "object") {
      throw new TypeError(`Component at index ${i} must be an object.`);
    }
    if (!Number.isFinite(item.weightFraction) || item.weightFraction < 0) {
      throw new RangeError(`Component[${i}]: weightFraction must be finite and >= 0.`);
    }
    if (!Number.isFinite(item.kFactor) || !(item.kFactor > 0)) {
      throw new RangeError(`Component[${i}]: kFactor (${item.kFactor}) must be finite and > 0.`);
    }
    tgsK.push(resolveTgKelvin(item, `Component[${i}]`));
    weightSum += item.weightFraction;
  }

  if (!(weightSum > 0)) {
    throw new RangeError("Total component weight sum must be > 0.");
  }

  let numerator = 0;
  let denominator = 0;
  let invFox = 0;
  for (let i = 0; i < components.length; i += 1) {
    const item = components[i]!;
    const tgK = tgsK[i]!;
    const w = item.weightFraction / weightSum;
    numerator += item.kFactor * w * tgK;
    denominator += item.kFactor * w;
    invFox += w / tgK;
  }

  const tgK = numerator / denominator;
  return {
    tgK,
    tgC: kelvinToCelsius(tgK),
    foxTgK: 1 / invFox,
  };
}

export interface GordonTaylorDataPoint {
  readonly w1: number;
  readonly tgK?: number;
  readonly tgC?: number;
}

export interface GordonTaylorFitResult {
  readonly k: number;
  readonly tg1K: number;
  readonly tg2K: number;
  readonly rSquared: number;
  readonly rmseK: number;
  readonly predictedTgK: readonly number[];
}

/**
 * Fits the binary Gordon-Taylor parameter `k > 0` by nonlinear least squares
 * (linearized initial estimate + damped Gauss-Newton refinement in T_g space)
 * against experimental `(w1, Tg)` blend/copolymer data given pure endpoints `(tg1, tg2)`.
 */
export function fitGordonTaylorK(
  points: ReadonlyArray<GordonTaylorDataPoint>,
  component1: { readonly tgK?: number; readonly tgC?: number },
  component2: { readonly tgK?: number; readonly tgC?: number },
): GordonTaylorFitResult {
  if (!Array.isArray(points) || points.length === 0) {
    throw new RangeError("At least 1 experimental blend/copolymer point is required to fit Gordon-Taylor k.");
  }
  const tg1K = resolveTgKelvin(component1, "Component 1");
  const tg2K = resolveTgKelvin(component2, "Component 2");
  if (Math.abs(tg1K - tg2K) <= 1e-12) {
    throw new RangeError("tg1 and tg2 must be distinct to identify Gordon-Taylor parameter k.");
  }

  const ws: number[] = [];
  const obsTgsK: number[] = [];
  let hasInteriorPoint = false;

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    if (!Number.isFinite(pt.w1) || pt.w1 < 0 || pt.w1 > 1) {
      throw new RangeError(`Point[${i}]: w1 (${pt.w1}) must lie in [0, 1].`);
    }
    if (pt.w1 > 0 && pt.w1 < 1) {
      hasInteriorPoint = true;
    }
    ws.push(pt.w1);
    obsTgsK.push(resolveTgKelvin(pt, `Point[${i}]`));
  }

  if (!hasInteriorPoint) {
    throw new RangeError("At least 1 interior composition point (0 < w1 < 1) is required to fit Gordon-Taylor k.");
  }

  // Linearized Gordon-Taylor relation: w1 * (Tg - Tg1) = k * (1 - w1) * (Tg2 - Tg)
  let xy = 0;
  let xx = 0;
  for (let i = 0; i < ws.length; i += 1) {
    const w1 = ws[i]!;
    const w2 = 1 - w1;
    const tg = obsTgsK[i]!;
    const x = w2 * (tg2K - tg);
    const y = w1 * (tg - tg1K);
    xy += x * y;
    xx += x * x;
  }
  let k = xx > 1e-24 && xy / xx > 1e-4 ? xy / xx : tg1K / tg2K;

  const evalSse = (kVal: number): number => {
    let sse = 0;
    for (let i = 0; i < ws.length; i += 1) {
      const w1 = ws[i]!;
      const w2 = 1 - w1;
      const pred = (w1 * tg1K + kVal * w2 * tg2K) / (w1 + kVal * w2);
      const err = obsTgsK[i]! - pred;
      sse += err * err;
    }
    return sse;
  };

  let sse = evalSse(k);
  let lambda = 1e-4;
  for (let iter = 0; iter < 100; iter += 1) {
    let jtj = 0;
    let jtr = 0;
    for (let i = 0; i < ws.length; i += 1) {
      const w1 = ws[i]!;
      const w2 = 1 - w1;
      const denom = w1 + k * w2;
      const pred = (w1 * tg1K + k * w2 * tg2K) / denom;
      // d(pred)/dk = w1 * w2 * (Tg2 - Tg1) / (w1 + k * w2)^2
      const dPredDk = (w1 * w2 * (tg2K - tg1K)) / (denom * denom);
      const res = obsTgsK[i]! - pred;
      jtj += dPredDk * dPredDk;
      jtr += dPredDk * res;
    }
    if (jtj <= 1e-30) {
      break;
    }
    const step = jtr / (jtj + lambda * Math.max(jtj, 1e-8));
    const trialK = Math.max(1e-6, k + step);
    const trialSse = evalSse(trialK);
    if (trialSse < sse) {
      const deltaK = Math.abs(trialK - k);
      k = trialK;
      sse = trialSse;
      lambda = Math.max(1e-12, lambda / 5);
      if (deltaK < 1e-12) {
        break;
      }
    } else {
      lambda *= 5;
      if (lambda > 1e12) {
        break;
      }
    }
  }

  const meanTg = obsTgsK.reduce((acc, v) => acc + v, 0) / obsTgsK.length;
  const tss = obsTgsK.reduce((acc, v) => acc + (v - meanTg) ** 2, 0);
  const rSquared = tss <= 0 ? (sse <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - sse / tss));
  const rmseK = Math.sqrt(sse / obsTgsK.length);
  const predictedTgK = ws.map((w1) => {
    const w2 = 1 - w1;
    return (w1 * tg1K + k * w2 * tg2K) / (w1 + k * w2);
  });

  return {
    k,
    tg1K,
    tg2K,
    rSquared,
    rmseK,
    predictedTgK,
  };
}

// ============================================================================
// 3. Flory-Fox Molar-Mass Dependence T_g(M_n) = T_{g,inf} - K / M_n
// ============================================================================

export interface FloryFoxInput {
  /** Asymptotic infinite-molecular-weight glass transition T_{g,inf} in Kelvin (> 0 K). */
  readonly tgInfinityK?: number;
  /** Convenience T_{g,inf} in Celsius (> -273.15 degC) when tgInfinityK is omitted. */
  readonly tgInfinityC?: number;
  /** Flory-Fox chain-end free-volume constant K in K * g * mol^-1 (>= 0 unless allowNegativeK is true). */
  readonly floryFoxK: number;
  /** Number-average molar mass M_n in g * mol^-1 (> 0). */
  readonly mn: number;
  /** Set true to allow negative K for hydrogen-bonded/attractive chain-end oligomers (default: false). */
  readonly allowNegativeK?: boolean;
}

export interface FloryFoxResult {
  readonly tgK: number;
  readonly tgC: number;
  readonly tgInfinityK: number;
  readonly tgInfinityC: number;
  readonly floryFoxK: number;
  readonly mn: number;
  /** Glass transition depression T_{g,inf} - T_g(M_n) = K / M_n in Kelvin. */
  readonly depressionK: number;
}

/**
 * Evaluates the Flory-Fox equation for molecular-weight dependence of glass transition temperature:
 *   T_g(M_n) = T_{g,inf} - K / M_n
 */
export function computeFloryFoxTg(input: FloryFoxInput): FloryFoxResult {
  const tgInfinityK = resolveTgKelvin(
    { tgK: input.tgInfinityK, tgC: input.tgInfinityC },
    "T_{g,inf}",
  );
  if (!Number.isFinite(input.mn) || !(input.mn > 0)) {
    throw new RangeError(`Number-average molar mass mn (${input.mn}) must be finite and > 0 g/mol.`);
  }
  if (!Number.isFinite(input.floryFoxK)) {
    throw new RangeError("Flory-Fox constant floryFoxK must be a finite number.");
  }
  if (!input.allowNegativeK && input.floryFoxK < 0) {
    throw new RangeError(
      `Flory-Fox constant floryFoxK (${input.floryFoxK}) must be >= 0 (pass allowNegativeK: true for attractive chain ends).`,
    );
  }

  const depressionK = input.floryFoxK / input.mn;
  const tgK = tgInfinityK - depressionK;
  if (!(tgK > 0)) {
    throw new RangeError(
      `Flory-Fox asymptotic breakdown: predicted T_g (${tgK} K) <= 0 K at M_n = ${input.mn} g/mol (critical M_n > ${input.floryFoxK / tgInfinityK} g/mol required).`,
    );
  }

  return {
    tgK,
    tgC: kelvinToCelsius(tgK),
    tgInfinityK,
    tgInfinityC: kelvinToCelsius(tgInfinityK),
    floryFoxK: input.floryFoxK,
    mn: input.mn,
    depressionK,
  };
}

export interface FloryFoxDataPoint {
  readonly mn: number;
  readonly tgK?: number;
  readonly tgC?: number;
}

export interface FloryFoxPredictedPoint {
  readonly mn: number;
  readonly invMnMolPerG: number;
  readonly observedTgK: number;
  readonly predictedTgK: number;
  readonly residualK: number;
}

export interface FloryFoxFitResult {
  readonly tgInfinityK: number;
  readonly tgInfinityC: number;
  readonly floryFoxK: number;
  readonly tgInfinityStdErrK: number | undefined;
  readonly floryFoxKStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmseK: number;
  readonly degreesOfFreedom: number;
  readonly predictedPoints: readonly FloryFoxPredictedPoint[];
}

/**
 * Fits T_g(M_n) = T_{g,inf} - K * (1 / M_n) via ordinary least squares on (x_i = 1 / M_{n,i}, y_i = T_{g,i}).
 */
export function fitFloryFoxEquation(points: ReadonlyArray<FloryFoxDataPoint>): FloryFoxFitResult {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError("At least 2 (M_n, T_g) points are required to fit the Flory-Fox equation.");
  }

  const mns: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    if (!Number.isFinite(pt.mn) || !(pt.mn > 0)) {
      throw new RangeError(`Point[${i}]: mn (${pt.mn}) must be finite and > 0 g/mol.`);
    }
    const tgK = resolveTgKelvin(pt, `Point[${i}]`);
    mns.push(pt.mn);
    xs.push(1 / pt.mn);
    ys.push(tgK);
  }

  const reg = solveOrdinaryLinearRegression(xs, ys, "distinct M_n values");
  const tgInfinityK = reg.intercept;
  if (!(tgInfinityK > 0)) {
    throw new RangeError(`Fitted T_{g,inf} (${tgInfinityK} K) is non-positive; check input data.`);
  }
  const floryFoxK = -reg.slope;

  const predictedPoints: FloryFoxPredictedPoint[] = mns.map((mn, idx) => ({
    mn,
    invMnMolPerG: xs[idx]!,
    observedTgK: ys[idx]!,
    predictedTgK: reg.predictedY[idx]!,
    residualK: reg.residualsY[idx]!,
  }));

  return {
    tgInfinityK,
    tgInfinityC: kelvinToCelsius(tgInfinityK),
    floryFoxK,
    tgInfinityStdErrK: reg.interceptStdErr,
    floryFoxKStdErr: reg.slopeStdErr,
    rSquared: reg.rSquared,
    rmseK: reg.rmseY,
    degreesOfFreedom: reg.degreesOfFreedom,
    predictedPoints,
  };
}

// ============================================================================
// 4. Mayo-Lewis Copolymerization Tendency, Azeotropic Feed & Forward Model
// ============================================================================

export type CopolymerTendency = "alternating" | "random" | "blocky";

export type DetailedCopolymerRegime =
  | "strictly_alternating"
  | "alternating_with_azeotrope"
  | "alternating_product_asymmetric_drift"
  | "ideal_symmetric_random"
  | "ideal_gradient_random"
  | "blocky_crossover_azeotrope"
  | "blocky_gradient";

export interface CopolymerTendencyOptions {
  /**
   * Half-width around r1 * r2 = 1 classified as `"random"` (ideal Bernoullian sequence statistics).
   * Default: 0.10 (i.e. 0.90 <= r1 * r2 <= 1.10 -> "random").
   */
  readonly idealRandomTolerance?: number;
  /** Threshold below which both r1 and r2 are considered effectively zero ("strictly_alternating", default: 0.01). */
  readonly strictAlternatingThreshold?: number;
}

export interface CopolymerTendencyClassification {
  readonly r1: number;
  readonly r2: number;
  /** Reactivity ratio product r_1 * r_2 = (k_11 * k_22) / (k_12 * k_21). */
  readonly productR1R2: number;
  /** Primary microstructure tendency governed by r_1 * r_2 (< 1 alternating, ~ 1 random, > 1 blocky). */
  readonly tendency: CopolymerTendency;
  /** Two-parameter (r_1, r_2) quadrant physical regime. */
  readonly detailedRegime: DetailedCopolymerRegime;
  /** Concise physical-polymer-chemistry interpretation. */
  readonly summary: string;
}

function validateReactivityRatios(r1: number, r2: number): void {
  if (!Number.isFinite(r1) || r1 < 0) {
    throw new RangeError(`Reactivity ratio r1 (${r1}) must be a finite non-negative number (>= 0).`);
  }
  if (!Number.isFinite(r2) || r2 < 0) {
    throw new RangeError(`Reactivity ratio r2 (${r2}) must be a finite non-negative number (>= 0).`);
  }
}

/**
 * Classifies copolymerization microstructure tendency ("alternating" | "random" | "blocky")
 * from the reactivity-ratio product `r1 * r2` and identifies the two-parameter `(r1, r2)` quadrant regime.
 */
export function classifyCopolymerizationTendency(
  r1: number,
  r2: number,
  options?: CopolymerTendencyOptions,
): CopolymerTendencyClassification {
  validateReactivityRatios(r1, r2);

  const tol = options?.idealRandomTolerance ?? DEFAULT_IDEAL_RANDOM_PRODUCT_TOLERANCE;
  const strictAltThresh = options?.strictAlternatingThreshold ?? 0.01;
  if (!Number.isFinite(tol) || tol < 0) {
    throw new RangeError("idealRandomTolerance must be a finite non-negative number.");
  }
  if (!Number.isFinite(strictAltThresh) || strictAltThresh < 0) {
    throw new RangeError("strictAlternatingThreshold must be a finite non-negative number.");
  }

  const productR1R2 = r1 * r2;

  let tendency: CopolymerTendency;
  let detailedRegime: DetailedCopolymerRegime;
  let summary: string;

  if (Math.abs(productR1R2 - 1) <= tol) {
    tendency = "random";
    if (Math.abs(r1 - 1) <= tol && Math.abs(r2 - 1) <= tol) {
      detailedRegime = "ideal_symmetric_random";
      summary = `Ideal symmetric Bernoullian random copolymerization (r1*r2 = ${productR1R2.toFixed(4)} ~ 1, r1 ~ r2 ~ 1; F1 ~ f1 across all feeds).`;
    } else {
      detailedRegime = "ideal_gradient_random";
      summary = `Ideal Bernoullian random sequence microstructure with compositional drift (r1*r2 = ${productR1R2.toFixed(4)} ~ 1, r1 != r2).`;
    }
  } else if (productR1R2 < 1 - tol) {
    tendency = "alternating";
    if (r1 <= strictAltThresh && r2 <= strictAltThresh) {
      detailedRegime = "strictly_alternating";
      summary = `Strictly alternating copolymerization (r1 = ${r1.toFixed(4)}, r2 = ${r2.toFixed(4)}, r1*r2 = ${productR1R2.toFixed(5)} ~ 0; F1 -> 0.5).`;
    } else if (r1 < 1 && r2 < 1) {
      detailedRegime = "alternating_with_azeotrope";
      summary = `Alternating tendency with sub-unity crossover azeotrope (r1 < 1, r2 < 1, r1*r2 = ${productR1R2.toFixed(4)} < 1).`;
    } else {
      detailedRegime = "alternating_product_asymmetric_drift";
      summary = `r1*r2 = ${productR1R2.toFixed(4)} < 1 with strong monomer preference asymmetry (one r > 1, one r << 1; strong compositional drift).`;
    }
  } else {
    tendency = "blocky";
    if (r1 > 1 && r2 > 1) {
      detailedRegime = "blocky_crossover_azeotrope";
      summary = `Blocky micro-sequence / homopropagation preference (r1 > 1, r2 > 1, r1*r2 = ${productR1R2.toFixed(4)} > 1).`;
    } else {
      detailedRegime = "blocky_gradient";
      summary = `Blocky sequence tendency with asymmetric compositional drift (r1*r2 = ${productR1R2.toFixed(4)} > 1).`;
    }
  }

  return {
    r1,
    r2,
    productR1R2,
    tendency,
    detailedRegime,
    summary,
  };
}

export type AzeotropeRegime =
  | "sub_unity_crossover"
  | "super_unity_crossover"
  | "all_feeds_ideal_unity"
  | "none";

export interface AzeotropicFeedResult {
  readonly r1: number;
  readonly r2: number;
  /** True when a unique interior copolymer azeotrope 0 < f_1 < 1 exists where F_1(f_1) = f_1. */
  readonly hasInteriorAzeotrope: boolean;
  /** True in the degenerate r_1 = 1, r_2 = 1 limit where F_1 = f_1 holds identically for every feed. */
  readonly isAllFeedsAzeotropic: boolean;
  /** Interior azeotropic feed mole fraction f_1 = (1 - r_2) / (2 - r_1 - r_2), or undefined when none exists. */
  readonly f1Azeotropic: number | undefined;
  /** Complementary azeotropic feed mole fraction f_2 = 1 - f_1 = (1 - r_1) / (2 - r_1 - r_2). */
  readonly f2Azeotropic: number | undefined;
  /** Azeotropic feed molar ratio [M_1]/[M_2] = (1 - r_2) / (1 - r_1) when an interior azeotrope exists. */
  readonly molarRatioM1ToM2: number | undefined;
  /** Instantaneous curve derivative dF_1 / df_1 evaluated at the interior azeotrope (< 1 for r1,r2 < 1; > 1 for r1,r2 > 1). */
  readonly slopeDF1Df1AtAzeotrope: number | undefined;
  /** Physical classification of the azeotropic condition. */
  readonly azeotropeRegime: AzeotropeRegime;
}

/**
 * Solves the Mayo-Lewis azeotropic feed condition F_1(f_1) = f_1:
 *   f_{1,azeo} = (1 - r_2) / (2 - r_1 - r_2)
 * An interior copolymer azeotrope 0 < f_1 < 1 exists if and only if
 * either (r_1 < 1 and r_2 < 1) or (r_1 > 1 and r_2 > 1).
 */
export function solveAzeotropicFeed(r1: number, r2: number): AzeotropicFeedResult {
  validateReactivityRatios(r1, r2);

  const unityEps = 1e-12;
  if (Math.abs(r1 - 1) <= unityEps && Math.abs(r2 - 1) <= unityEps) {
    return {
      r1,
      r2,
      hasInteriorAzeotrope: false,
      isAllFeedsAzeotropic: true,
      f1Azeotropic: undefined,
      f2Azeotropic: undefined,
      molarRatioM1ToM2: undefined,
      slopeDF1Df1AtAzeotrope: 1,
      azeotropeRegime: "all_feeds_ideal_unity",
    };
  }

  const bothSubUnity = r1 < 1 - unityEps && r2 < 1 - unityEps;
  const bothSuperUnity = r1 > 1 + unityEps && r2 > 1 + unityEps;

  if (!bothSubUnity && !bothSuperUnity) {
    return {
      r1,
      r2,
      hasInteriorAzeotrope: false,
      isAllFeedsAzeotropic: false,
      f1Azeotropic: undefined,
      f2Azeotropic: undefined,
      molarRatioM1ToM2: undefined,
      slopeDF1Df1AtAzeotrope: undefined,
      azeotropeRegime: "none",
    };
  }

  const denom = 2 - r1 - r2;
  const f1Azeotropic = (1 - r2) / denom;
  const f2Azeotropic = (1 - r1) / denom;
  const molarRatioM1ToM2 = (1 - r2) / (1 - r1);

  // Evaluate exact derivative dF1/df1 at f1Azeotropic
  const d = r1 * f1Azeotropic * f1Azeotropic + 2 * f1Azeotropic * f2Azeotropic + r2 * f2Azeotropic * f2Azeotropic;
  const n = r1 * f1Azeotropic * f1Azeotropic + f1Azeotropic * f2Azeotropic;
  const nPrime = 2 * r1 * f1Azeotropic + f2Azeotropic - f1Azeotropic;
  const dPrime = 2 * r1 * f1Azeotropic + 2 * (f2Azeotropic - f1Azeotropic) - 2 * r2 * f2Azeotropic;
  const slopeDF1Df1AtAzeotrope = (nPrime * d - n * dPrime) / (d * d);

  return {
    r1,
    r2,
    hasInteriorAzeotrope: true,
    isAllFeedsAzeotropic: false,
    f1Azeotropic,
    f2Azeotropic,
    molarRatioM1ToM2,
    slopeDF1Df1AtAzeotrope,
    azeotropeRegime: bothSubUnity ? "sub_unity_crossover" : "super_unity_crossover",
  };
}

export interface MayoLewisForwardInput {
  /** Monomer 1 mole fraction in the feed f_1 in [0, 1]. */
  readonly f1: number;
  /** Reactivity ratio r_1 = k_11 / k_12 (>= 0). */
  readonly r1: number;
  /** Reactivity ratio r_2 = k_22 / k_21 (>= 0). */
  readonly r2: number;
}

export interface MayoLewisCompositionResult {
  readonly f1: number;
  readonly f2: number;
  readonly r1: number;
  readonly r2: number;
  /** Instantaneous mole fraction F_1 of monomer 1 incorporated into the copolymer. */
  readonly F1: number;
  /** Instantaneous mole fraction F_2 = 1 - F_1 of monomer 2 in the copolymer. */
  readonly F2: number;
  /** Terminal conditional propagation probability P(M1* + M1) (defined for 0 < f1 < 1). */
  readonly p11: number | undefined;
  /** Terminal cross-propagation probability P(M1* + M2) = 1 - p11 (defined for 0 < f1 < 1). */
  readonly p12: number | undefined;
  /** Terminal conditional propagation probability P(M2* + M2) (defined for 0 < f1 < 1). */
  readonly p22: number | undefined;
  /** Terminal cross-propagation probability P(M2* + M1) = 1 - p22 (defined for 0 < f1 < 1). */
  readonly p21: number | undefined;
  /** Number-average M1 sequence run length nBar_1 = 1 + r_1 * (f_1 / f_2) (defined for 0 < f1 < 1). */
  readonly meanSequenceLength1: number | undefined;
  /** Number-average M2 sequence run length nBar_2 = 1 + r_2 * (f_2 / f_1) (defined for 0 < f1 < 1). */
  readonly meanSequenceLength2: number | undefined;
  /** Harwood-Ritchey run number R = 200 / (nBar_1 + nBar_2) per 100 repeat units (0 at pure endpoints). */
  readonly harwoodRunNumber: number;
  /** Homo-dyad fraction F_11, hetero-dyad fraction F_12 + F_21, and homo-dyad fraction F_22. */
  readonly dyadFractions: {
    readonly f11: number;
    readonly f12PlusF21: number;
    readonly f22: number;
  };
}

function computeMayoLewisF1Core(f1: number, r1: number, r2: number): number {
  if (f1 <= 0) {
    return 0;
  }
  if (f1 >= 1) {
    return 1;
  }
  const f2 = 1 - f1;
  const num = r1 * f1 * f1 + f1 * f2;
  const den = r1 * f1 * f1 + 2 * f1 * f2 + r2 * f2 * f2;
  // For 0 < f1 < 1 and r1 >= 0, r2 >= 0, 2 * f1 * f2 > 0 ensures den > 0 strictly.
  return num / den;
}

/**
 * Evaluates the instantaneous Mayo-Lewis copolymer composition F_1(f_1; r_1, r_2)
 * together with terminal Markov chain sequence run lengths, propagation probabilities,
 * Harwood run number R, and dyad fractions.
 */
export function evaluateMayoLewisComposition(
  input: MayoLewisForwardInput,
): MayoLewisCompositionResult {
  validateReactivityRatios(input.r1, input.r2);
  if (!Number.isFinite(input.f1) || input.f1 < 0 || input.f1 > 1) {
    throw new RangeError(`Feed mole fraction f1 (${input.f1}) must lie in [0, 1].`);
  }

  const { f1, r1, r2 } = input;
  const f2 = 1 - f1;

  if (f1 === 0) {
    return {
      f1: 0,
      f2: 1,
      r1,
      r2,
      F1: 0,
      F2: 1,
      p11: undefined,
      p12: undefined,
      p22: 1,
      p21: 0,
      meanSequenceLength1: undefined,
      meanSequenceLength2: Number.POSITIVE_INFINITY,
      harwoodRunNumber: 0,
      dyadFractions: { f11: 0, f12PlusF21: 0, f22: 1 },
    };
  }

  if (f1 === 1) {
    return {
      f1: 1,
      f2: 0,
      r1,
      r2,
      F1: 1,
      F2: 0,
      p11: 1,
      p12: 0,
      p22: undefined,
      p21: undefined,
      meanSequenceLength1: Number.POSITIVE_INFINITY,
      meanSequenceLength2: undefined,
      harwoodRunNumber: 0,
      dyadFractions: { f11: 1, f12PlusF21: 0, f22: 0 },
    };
  }

  const F1 = computeMayoLewisF1Core(f1, r1, r2);
  const F2 = 1 - F1;

  const p11 = (r1 * f1) / (r1 * f1 + f2);
  const p12 = f2 / (r1 * f1 + f2);
  const p22 = (r2 * f2) / (r2 * f2 + f1);
  const p21 = f1 / (r2 * f2 + f1);

  const meanSequenceLength1 = 1 + (r1 * f1) / f2;
  const meanSequenceLength2 = 1 + (r2 * f2) / f1;
  const harwoodRunNumber = 200 / (meanSequenceLength1 + meanSequenceLength2);

  const den = r1 * f1 * f1 + 2 * f1 * f2 + r2 * f2 * f2;
  const f11 = (r1 * f1 * f1) / den;
  const f12PlusF21 = (2 * f1 * f2) / den;
  const f22 = (r2 * f2 * f2) / den;

  return {
    f1,
    f2,
    r1,
    r2,
    F1,
    F2,
    p11,
    p12,
    p22,
    p21,
    meanSequenceLength1,
    meanSequenceLength2,
    harwoodRunNumber,
    dyadFractions: { f11, f12PlusF21, f22 },
  };
}

// ============================================================================
// 5. Fineman-Ross, Kelen-Tudos & Nonlinear Mayo-Lewis (r1, r2) Estimation
// ============================================================================

export interface CopolymerCompositionDataPoint {
  /** Monomer 1 mole fraction in the feed f_1. */
  readonly f1: number;
  /** Instantaneous monomer 1 mole fraction incorporated into the copolymer F_1. */
  readonly F1: number;
  /** Optional positive statistical weight w_i > 0 for nonlinear F_1 least squares (default: 1). */
  readonly weight?: number;
}

interface OrdinaryLinearFit {
  readonly slope: number;
  readonly intercept: number;
  readonly slopeStdErr: number | undefined;
  readonly interceptStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmseY: number;
  readonly degreesOfFreedom: number;
  readonly predictedY: readonly number[];
  readonly residualsY: readonly number[];
}

function solveOrdinaryLinearRegression(
  xs: readonly number[],
  ys: readonly number[],
  distinctLabel: string,
): OrdinaryLinearFit {
  const n = xs.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i]!;
    sumY += ys[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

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
    throw new RangeError(`At least two ${distinctLabel} are required for linear regression.`);
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  const predictedY: number[] = new Array<number>(n);
  const residualsY: number[] = new Array<number>(n);
  let rss = 0;
  for (let i = 0; i < n; i += 1) {
    const yHat = intercept + slope * xs[i]!;
    const res = ys[i]! - yHat;
    predictedY[i] = yHat;
    residualsY[i] = res;
    rss += res * res;
  }

  const rSquared =
    syy <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / syy));
  const rmseY = Math.sqrt(rss / n);
  const degreesOfFreedom = n - 2;

  let slopeStdErr: number | undefined;
  let interceptStdErr: number | undefined;
  if (degreesOfFreedom >= 1) {
    const s2 = rss / degreesOfFreedom;
    slopeStdErr = Math.sqrt(s2 / sxx);
    interceptStdErr = Math.sqrt(s2 * (1 / n + (meanX * meanX) / sxx));
  }

  return {
    slope,
    intercept,
    slopeStdErr,
    interceptStdErr,
    rSquared,
    rmseY,
    degreesOfFreedom,
    predictedY,
    residualsY,
  };
}

function validateInteriorCopolymerPoints(
  points: ReadonlyArray<CopolymerCompositionDataPoint>,
  methodName: string,
): ReadonlyArray<{ readonly f1: number; readonly F1: number; readonly x: number; readonly y: number; readonly H: number; readonly G: number }> {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(`${methodName} requires at least 2 copolymer composition points.`);
  }

  return points.map((pt, idx) => {
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${idx} must be an object.`);
    }
    if (!Number.isFinite(pt.f1) || !(pt.f1 > 0 && pt.f1 < 1)) {
      throw new RangeError(
        `${methodName}: Point[${idx}] f1 (${pt.f1}) must lie strictly inside (0, 1).`,
      );
    }
    if (!Number.isFinite(pt.F1) || !(pt.F1 > 0 && pt.F1 < 1)) {
      throw new RangeError(
        `${methodName}: Point[${idx}] F1 (${pt.F1}) must lie strictly inside (0, 1).`,
      );
    }
    const x = pt.f1 / (1 - pt.f1);
    const y = pt.F1 / (1 - pt.F1);
    const H = (x * x) / y;
    const G = (x * (y - 1)) / y;
    return { f1: pt.f1, F1: pt.F1, x, y, H, G };
  });
}

export interface FinemanRossPoint {
  readonly f1: number;
  readonly F1: number;
  /** Feed molar ratio x = f_1 / (1 - f_1). */
  readonly feedRatioX: number;
  /** Copolymer molar ratio y = F_1 / (1 - F_1). */
  readonly copolymerRatioY: number;
  /** Fineman-Ross abscissa H = x^2 / y. */
  readonly H: number;
  /** Fineman-Ross ordinate G = x * (y - 1) / y. */
  readonly G: number;
  readonly predictedG: number;
}

export interface FinemanRossFitResult {
  /** Raw Fineman-Ross slope estimate for r_1 (may be slightly < 0 on noisy near-zero reactivity data). */
  readonly rawR1: number;
  /** Raw Fineman-Ross -intercept estimate for r_2. */
  readonly rawR2: number;
  /** Physically clamped non-negative r_1 = max(0, rawR1). */
  readonly r1: number;
  /** Physically clamped non-negative r_2 = max(0, rawR2). */
  readonly r2: number;
  readonly slope: number;
  readonly intercept: number;
  readonly rSquaredLinear: number;
  readonly points: readonly FinemanRossPoint[];
}

/**
 * Estimates Mayo-Lewis reactivity ratios (r_1, r_2) via Fineman-Ross (1950) linearization:
 *   G = r_1 * H - r_2
 * where x = f_1 / (1 - f_1), y = F_1 / (1 - F_1), H = x^2 / y, and G = x * (y - 1) / y.
 */
export function fitFinemanRoss(
  points: ReadonlyArray<CopolymerCompositionDataPoint>,
): FinemanRossFitResult {
  const transformed = validateInteriorCopolymerPoints(points, "fitFinemanRoss");
  const hs = transformed.map((p) => p.H);
  const gs = transformed.map((p) => p.G);

  const reg = solveOrdinaryLinearRegression(hs, gs, "distinct Fineman-Ross H coordinates");
  const rawR1 = reg.slope;
  const rawR2 = -reg.intercept;

  const frPoints: FinemanRossPoint[] = transformed.map((p, idx) => ({
    f1: p.f1,
    F1: p.F1,
    feedRatioX: p.x,
    copolymerRatioY: p.y,
    H: p.H,
    G: p.G,
    predictedG: reg.predictedY[idx]!,
  }));

  return {
    rawR1,
    rawR2,
    r1: Math.max(0, rawR1),
    r2: Math.max(0, rawR2),
    slope: reg.slope,
    intercept: reg.intercept,
    rSquaredLinear: reg.rSquared,
    points: frPoints,
  };
}

export interface KelenTudosPoint {
  readonly f1: number;
  readonly F1: number;
  readonly H: number;
  readonly G: number;
  /** Kelen-Tudos bounded abscissa xi = H / (alpha + H) in (0, 1). */
  readonly xi: number;
  /** Kelen-Tudos ordinate eta = G / (alpha + H). */
  readonly eta: number;
  readonly predictedEta: number;
}

export interface KelenTudosFitResult {
  readonly rawR1: number;
  readonly rawR2: number;
  /** Physically clamped non-negative r_1 = max(0, slope + intercept). */
  readonly r1: number;
  /** Physically clamped non-negative r_2 = max(0, -alpha * intercept). */
  readonly r2: number;
  /** Symmetric scaling constant alpha = sqrt(H_min * H_max) > 0. */
  readonly alpha: number;
  readonly slope: number;
  readonly intercept: number;
  readonly rSquaredLinear: number;
  readonly points: readonly KelenTudosPoint[];
}

/**
 * Estimates Mayo-Lewis reactivity ratios (r_1, r_2) via Kelen-Tudos (1975) symmetric linearization:
 *   eta = (r_1 + r_2 / alpha) * xi - r_2 / alpha
 * where alpha = sqrt(H_min * H_max), xi = H / (alpha + H) in (0, 1), and eta = G / (alpha + H),
 * yielding eta(0) = -r_2 / alpha and eta(1) = r_1.
 */
export function fitKelenTudos(
  points: ReadonlyArray<CopolymerCompositionDataPoint>,
): KelenTudosFitResult {
  const transformed = validateInteriorCopolymerPoints(points, "fitKelenTudos");
  let hMin = Number.POSITIVE_INFINITY;
  let hMax = 0;
  for (let i = 0; i < transformed.length; i += 1) {
    const h = transformed[i]!.H;
    if (h < hMin) hMin = h;
    if (h > hMax) hMax = h;
  }

  const alpha = Math.sqrt(hMin * hMax);
  if (!(alpha > 0) || !Number.isFinite(alpha)) {
    throw new RangeError("Kelen-Tudos scaling constant alpha must be finite and > 0.");
  }

  const xis = transformed.map((p) => p.H / (alpha + p.H));
  const etas = transformed.map((p) => p.G / (alpha + p.H));

  const reg = solveOrdinaryLinearRegression(xis, etas, "distinct Kelen-Tudos xi coordinates");
  const rawR2 = -alpha * reg.intercept;
  const rawR1 = reg.slope + reg.intercept;

  const ktPoints: KelenTudosPoint[] = transformed.map((p, idx) => ({
    f1: p.f1,
    F1: p.F1,
    H: p.H,
    G: p.G,
    xi: xis[idx]!,
    eta: etas[idx]!,
    predictedEta: reg.predictedY[idx]!,
  }));

  return {
    rawR1,
    rawR2,
    r1: Math.max(0, rawR1),
    r2: Math.max(0, rawR2),
    alpha,
    slope: reg.slope,
    intercept: reg.intercept,
    rSquaredLinear: reg.rSquared,
    points: ktPoints,
  };
}

export interface MayoLewisNonlinearFitSummary {
  readonly r1: number;
  readonly r2: number;
  readonly r1StdErr: number | undefined;
  readonly r2StdErr: number | undefined;
  readonly sseF1: number;
  readonly rmseF1: number;
  readonly rSquaredF1: number;
  readonly iterations: number;
  readonly converged: boolean;
}

export interface MayoLewisPredictedPoint {
  readonly f1: number;
  readonly f2: number;
  readonly observedF1: number;
  readonly predictedF1: number;
  readonly residualF1: number;
  readonly weight: number;
}

export type MayoLewisPrimaryMethod = "nonlinear" | "kelen-tudos" | "fineman-ross";

export interface MayoLewisFitOptions extends CopolymerTendencyOptions {
  /** Which estimator populates top-level `r1`, `r2`, and `predictedPoints` (default: `"nonlinear"`). */
  readonly primaryMethod?: MayoLewisPrimaryMethod;
  /** Maximum Levenberg-Marquardt iterations per seed (default: 150). */
  readonly maxIterations?: number;
}

export interface MayoLewisFitResult {
  readonly r1: number;
  readonly r2: number;
  readonly r1StdErr: number | undefined;
  readonly r2StdErr: number | undefined;
  readonly productR1R2: number;
  readonly primaryMethod: MayoLewisPrimaryMethod;
  readonly finemanRoss: FinemanRossFitResult;
  readonly kelenTudos: KelenTudosFitResult;
  readonly nonlinear: MayoLewisNonlinearFitSummary;
  readonly classification: CopolymerTendencyClassification;
  readonly azeotrope: AzeotropicFeedResult;
  readonly rSquared: number;
  readonly rmseF1: number;
  readonly sseF1: number;
  readonly degreesOfFreedom: number;
  readonly predictedPoints: readonly MayoLewisPredictedPoint[];
}

function runProjectedLevenbergMarquardtMayoLewis(
  points: ReadonlyArray<{ readonly f1: number; readonly F1: number; readonly weight: number }>,
  seedR1: number,
  seedR2: number,
  maxIterations: number,
): { readonly r1: number; readonly r2: number; readonly sse: number; readonly iterations: number; readonly converged: boolean } {
  let r1 = Math.max(0, seedR1);
  let r2 = Math.max(0, seedR2);

  const evalSse = (candR1: number, candR2: number): number => {
    let total = 0;
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const pred = computeMayoLewisF1Core(pt.f1, candR1, candR2);
      const err = pt.F1 - pred;
      total += pt.weight * err * err;
    }
    return total;
  };

  let sse = evalSse(r1, r2);
  let lambda = 1e-3;
  let converged = false;
  let iterations = 0;

  for (let iter = 1; iter <= maxIterations; iter += 1) {
    iterations = iter;
    let a11 = 0;
    let a12 = 0;
    let a22 = 0;
    let g1 = 0;
    let g2 = 0;

    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      const f1 = pt.f1;
      if (f1 <= 0 || f1 >= 1) {
        continue;
      }
      const f2 = 1 - f1;
      const f1Sq = f1 * f1;
      const f2Sq = f2 * f2;
      const den = r1 * f1Sq + 2 * f1 * f2 + r2 * f2Sq;
      const fHat = (r1 * f1Sq + f1 * f2) / den;
      const err = pt.F1 - fHat;

      // Exact analytical Jacobian of Mayo-Lewis F_1(f_1; r_1, r_2)
      const j1 = (f1Sq * (1 - fHat)) / den;
      const j2 = -(f2Sq * fHat) / den;

      const w = pt.weight;
      a11 += w * j1 * j1;
      a12 += w * j1 * j2;
      a22 += w * j2 * j2;
      g1 += w * j1 * err;
      g2 += w * j2 * err;
    }

    // Check KKT first-order optimality on r1 >= 0, r2 >= 0
    const projGrad1 = r1 === 0 && g1 < 0 ? 0 : g1;
    const projGrad2 = r2 === 0 && g2 < 0 ? 0 : g2;
    if (Math.hypot(projGrad1, projGrad2) < 1e-13) {
      converged = true;
      break;
    }

    const m11 = a11 + lambda * Math.max(a11, 1e-8) + 1e-16;
    const m22 = a22 + lambda * Math.max(a22, 1e-8) + 1e-16;
    const det = m11 * m22 - a12 * a12;

    let bestTrialR1 = r1;
    let bestTrialR2 = r2;
    let bestTrialSse = sse;

    if (det > 1e-30) {
      const delta1 = (m22 * g1 - a12 * g2) / det;
      const delta2 = (m11 * g2 - a12 * g1) / det;
      const cand1 = Math.max(0, r1 + delta1);
      const cand2 = Math.max(0, r2 + delta2);
      const candSse = evalSse(cand1, cand2);
      if (candSse < bestTrialSse) {
        bestTrialR1 = cand1;
        bestTrialR2 = cand2;
        bestTrialSse = candSse;
      }
    }

    // Active-set boundary 1D steps when one parameter sits on or projects onto r_k = 0
    if (r1 === 0 || bestTrialR1 === 0) {
      const cand2Only = Math.max(0, r2 + g2 / m22);
      const sse2Only = evalSse(0, cand2Only);
      if (sse2Only < bestTrialSse) {
        bestTrialR1 = 0;
        bestTrialR2 = cand2Only;
        bestTrialSse = sse2Only;
      }
    }
    if (r2 === 0 || bestTrialR2 === 0) {
      const cand1Only = Math.max(0, r1 + g1 / m11);
      const sse1Only = evalSse(cand1Only, 0);
      if (sse1Only < bestTrialSse) {
        bestTrialR1 = cand1Only;
        bestTrialR2 = 0;
        bestTrialSse = sse1Only;
      }
    }

    if (bestTrialSse < sse) {
      const stepNorm = Math.hypot(bestTrialR1 - r1, bestTrialR2 - r2);
      const sseDrop = sse - bestTrialSse;
      r1 = bestTrialR1;
      r2 = bestTrialR2;
      sse = bestTrialSse;
      lambda = Math.max(1e-14, lambda / 5);

      if (stepNorm < 1e-12 && sseDrop <= 1e-16 * Math.max(1, sse)) {
        converged = true;
        break;
      }
    } else {
      lambda *= 5;
      if (lambda > 1e14) {
        converged = true;
        break;
      }
    }
  }

  return { r1, r2, sse, iterations, converged };
}

function evaluateF1FitMetrics(
  points: ReadonlyArray<{ readonly f1: number; readonly F1: number; readonly weight: number }>,
  r1: number,
  r2: number,
): {
  readonly sseF1: number;
  readonly rmseF1: number;
  readonly rSquaredF1: number;
  readonly predictedPoints: readonly MayoLewisPredictedPoint[];
} {
  let weightSum = 0;
  let weightedYSum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    weightSum += pt.weight;
    weightedYSum += pt.weight * pt.F1;
  }
  const meanF1 = weightedYSum / weightSum;

  let sseF1 = 0;
  let tssF1 = 0;
  const predictedPoints: MayoLewisPredictedPoint[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    const predictedF1 = computeMayoLewisF1Core(pt.f1, r1, r2);
    const residualF1 = pt.F1 - predictedF1;
    sseF1 += pt.weight * residualF1 * residualF1;
    const dy = pt.F1 - meanF1;
    tssF1 += pt.weight * dy * dy;

    predictedPoints.push({
      f1: pt.f1,
      f2: 1 - pt.f1,
      observedF1: pt.F1,
      predictedF1,
      residualF1,
      weight: pt.weight,
    });
  }

  const rSquaredF1 =
    tssF1 <= 0 ? (sseF1 <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - sseF1 / tssF1));
  const rmseF1 = Math.sqrt(sseF1 / weightSum);

  return { sseF1, rmseF1, rSquaredF1, predictedPoints };
}

/**
 * Fits Mayo-Lewis copolymerization reactivity ratios (r_1, r_2) by computing:
 * 1. Fineman-Ross linear regression,
 * 2. Kelen-Tudos symmetric linear regression, and
 * 3. Multi-start projected Levenberg-Marquardt nonlinear least-squares refinement in F_1 space,
 * and returns sequence tendency classification (`r_1 * r_2`) plus the azeotropic feed solution.
 */
export function fitMayoLewisReactivityRatios(
  points: ReadonlyArray<CopolymerCompositionDataPoint>,
  options?: MayoLewisFitOptions,
): MayoLewisFitResult {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError("At least 2 copolymer composition points are required to fit (r1, r2).");
  }

  const maxIterations = options?.maxIterations ?? 150;
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError("maxIterations must be a positive integer.");
  }

  const normalizedPoints: Array<{ readonly f1: number; readonly F1: number; readonly weight: number }> = [];
  const interiorPoints: CopolymerCompositionDataPoint[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.f1) || pt.f1 < 0 || pt.f1 > 1) {
      throw new RangeError(`Point[${i}]: f1 (${pt.f1}) must lie in [0, 1].`);
    }
    if (!Number.isFinite(pt.F1) || pt.F1 < 0 || pt.F1 > 1) {
      throw new RangeError(`Point[${i}]: F1 (${pt.F1}) must lie in [0, 1].`);
    }
    const weight = pt.weight ?? 1;
    if (!Number.isFinite(weight) || !(weight > 0)) {
      throw new RangeError(`Point[${i}]: weight (${weight}) must be finite and > 0.`);
    }
    normalizedPoints.push({ f1: pt.f1, F1: pt.F1, weight });
    if (pt.f1 > 0 && pt.f1 < 1 && pt.F1 > 0 && pt.F1 < 1) {
      interiorPoints.push(pt);
    }
  }

  if (interiorPoints.length < 2) {
    throw new RangeError(
      "At least 2 interior composition points (0 < f1 < 1 and 0 < F1 < 1) are required for Fineman-Ross / Kelen-Tudos / Mayo-Lewis fitting.",
    );
  }

  const finemanRoss = fitFinemanRoss(interiorPoints);
  const kelenTudos = fitKelenTudos(interiorPoints);

  const seeds: ReadonlyArray<readonly [number, number]> = [
    [kelenTudos.r1, kelenTudos.r2],
    [finemanRoss.r1, finemanRoss.r2],
    [1.0, 1.0],
    [0.5, 0.5],
    [0.05, 0.05],
    [2.5, 0.4],
    [0.4, 2.5],
    [12.0, 0.05],
    [0.05, 12.0],
  ];

  let bestLm = runProjectedLevenbergMarquardtMayoLewis(
    normalizedPoints,
    seeds[0]![0],
    seeds[0]![1],
    maxIterations,
  );

  for (let s = 1; s < seeds.length; s += 1) {
    const candidate = runProjectedLevenbergMarquardtMayoLewis(
      normalizedPoints,
      seeds[s]![0],
      seeds[s]![1],
      maxIterations,
    );
    if (candidate.sse < bestLm.sse - 1e-18) {
      bestLm = candidate;
    }
  }

  const nlMetrics = evaluateF1FitMetrics(normalizedPoints, bestLm.r1, bestLm.r2);
  const degreesOfFreedom = normalizedPoints.length - 2;

  let nlR1StdErr: number | undefined;
  let nlR2StdErr: number | undefined;
  if (degreesOfFreedom >= 1) {
    let a11 = 0;
    let a12 = 0;
    let a22 = 0;
    for (let i = 0; i < normalizedPoints.length; i += 1) {
      const pt = normalizedPoints[i]!;
      if (pt.f1 <= 0 || pt.f1 >= 1) continue;
      const f1 = pt.f1;
      const f2 = 1 - f1;
      const f1Sq = f1 * f1;
      const f2Sq = f2 * f2;
      const den = bestLm.r1 * f1Sq + 2 * f1 * f2 + bestLm.r2 * f2Sq;
      const fHat = (bestLm.r1 * f1Sq + f1 * f2) / den;
      const j1 = (f1Sq * (1 - fHat)) / den;
      const j2 = -(f2Sq * fHat) / den;
      a11 += pt.weight * j1 * j1;
      a12 += pt.weight * j1 * j2;
      a22 += pt.weight * j2 * j2;
    }
    const det = a11 * a22 - a12 * a12;
    if (det > 1e-28) {
      const s2 = nlMetrics.sseF1 / degreesOfFreedom;
      nlR1StdErr = Math.sqrt((s2 * a22) / det);
      nlR2StdErr = Math.sqrt((s2 * a11) / det);
    }
  }

  const nonlinear: MayoLewisNonlinearFitSummary = {
    r1: bestLm.r1,
    r2: bestLm.r2,
    r1StdErr: nlR1StdErr,
    r2StdErr: nlR2StdErr,
    sseF1: nlMetrics.sseF1,
    rmseF1: nlMetrics.rmseF1,
    rSquaredF1: nlMetrics.rSquaredF1,
    iterations: bestLm.iterations,
    converged: bestLm.converged,
  };

  const primaryMethod: MayoLewisPrimaryMethod = options?.primaryMethod ?? "nonlinear";
  const r1 =
    primaryMethod === "nonlinear"
      ? nonlinear.r1
      : primaryMethod === "kelen-tudos"
        ? kelenTudos.r1
        : finemanRoss.r1;
  const r2 =
    primaryMethod === "nonlinear"
      ? nonlinear.r2
      : primaryMethod === "kelen-tudos"
        ? kelenTudos.r2
        : finemanRoss.r2;

  const primaryMetrics =
    primaryMethod === "nonlinear" ? nlMetrics : evaluateF1FitMetrics(normalizedPoints, r1, r2);

  const classification = classifyCopolymerizationTendency(r1, r2, options);
  const azeotrope = solveAzeotropicFeed(r1, r2);

  return {
    r1,
    r2,
    r1StdErr: primaryMethod === "nonlinear" ? nlR1StdErr : undefined,
    r2StdErr: primaryMethod === "nonlinear" ? nlR2StdErr : undefined,
    productR1R2: r1 * r2,
    primaryMethod,
    finemanRoss,
    kelenTudos,
    nonlinear,
    classification,
    azeotrope,
    rSquared: primaryMetrics.rSquaredF1,
    rmseF1: primaryMetrics.rmseF1,
    sseF1: primaryMetrics.sseF1,
    degreesOfFreedom,
    predictedPoints: primaryMetrics.predictedPoints,
  };
}

// ============================================================================
// 6. Coupled Mayo-Lewis Feed -> Copolymer Weight Fraction -> Fox / Gordon-Taylor T_g
// ============================================================================

export interface CopolymerFeedToTgInput {
  /** Monomer 1 mole fraction in the feed f_1 in [0, 1]. */
  readonly f1: number;
  readonly r1: number;
  readonly r2: number;
  /** Repeat-unit molar mass M_{0,1} of monomer 1 in g * mol^-1 (> 0). */
  readonly molarMass1: number;
  /** Repeat-unit molar mass M_{0,2} of monomer 2 in g * mol^-1 (> 0). */
  readonly molarMass2: number;
  readonly tg1K?: number;
  readonly tg1C?: number;
  readonly tg2K?: number;
  readonly tg2C?: number;
  /** Optional Gordon-Taylor parameter k > 0 (when omitted, Fox T_g is used as primary tgK). */
  readonly gordonTaylorK?: number;
}

export interface CopolymerFeedToTgResult {
  readonly f1: number;
  readonly f2: number;
  /** Instantaneous copolymer mole fraction F_1 from Mayo-Lewis. */
  readonly F1: number;
  readonly F2: number;
  /** Instantaneous copolymer mass/weight fraction w_1 = (F_1 * M_1) / (F_1 * M_1 + F_2 * M_2). */
  readonly w1: number;
  readonly w2: number;
  readonly foxTgK: number;
  readonly foxTgC: number;
  readonly gordonTaylorTgK: number | undefined;
  readonly gordonTaylorTgC: number | undefined;
  /** Selected primary copolymer T_g in Kelvin (Gordon-Taylor when gordonTaylorK is supplied, else Fox). */
  readonly tgK: number;
  readonly tgC: number;
}

/**
 * Bridges Mayo-Lewis copolymerization kinetics with Fox / Gordon-Taylor glass transition physics:
 * computes instantaneous copolymer mole fraction F_1 from feed f_1, converts F_1 to weight fraction w_1
 * via monomer molar masses (M_1, M_2), and predicts instantaneous copolymer T_g.
 */
export function predictCopolymerCompositionAndTg(
  input: CopolymerFeedToTgInput,
): CopolymerFeedToTgResult {
  if (!Number.isFinite(input.molarMass1) || !(input.molarMass1 > 0)) {
    throw new RangeError(`molarMass1 (${input.molarMass1}) must be finite and > 0 g/mol.`);
  }
  if (!Number.isFinite(input.molarMass2) || !(input.molarMass2 > 0)) {
    throw new RangeError(`molarMass2 (${input.molarMass2}) must be finite and > 0 g/mol.`);
  }

  const ml = evaluateMayoLewisComposition({ f1: input.f1, r1: input.r1, r2: input.r2 });
  const totalMolarMass = ml.F1 * input.molarMass1 + ml.F2 * input.molarMass2;
  const w1 = (ml.F1 * input.molarMass1) / totalMolarMass;
  const w2 = 1 - w1;

  const fox = computeFoxTg([
    { name: "M1", weightFraction: w1, tgK: input.tg1K, tgC: input.tg1C },
    { name: "M2", weightFraction: w2, tgK: input.tg2K, tgC: input.tg2C },
  ]);

  let gordonTaylorTgK: number | undefined;
  let gordonTaylorTgC: number | undefined;
  if (input.gordonTaylorK !== undefined) {
    const gt = computeGordonTaylorTg({
      w1,
      w2,
      tg1K: input.tg1K,
      tg1C: input.tg1C,
      tg2K: input.tg2K,
      tg2C: input.tg2C,
      k: input.gordonTaylorK,
    });
    gordonTaylorTgK = gt.tgK;
    gordonTaylorTgC = gt.tgC;
  }

  const tgK = gordonTaylorTgK ?? fox.tgK;
  return {
    f1: ml.f1,
    f2: ml.f2,
    F1: ml.F1,
    F2: ml.F2,
    w1,
    w2,
    foxTgK: fox.tgK,
    foxTgC: fox.tgC,
    gordonTaylorTgK,
    gordonTaylorTgC,
    tgK,
    tgC: kelvinToCelsius(tgK),
  };
}
