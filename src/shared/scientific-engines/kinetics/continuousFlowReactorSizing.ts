/**
 * Continuous Flow PFR / CSTR / N-Tanks-in-Series Reaction Engineering & Sizing Engine.
 *
 * Implements:
 * - Damköhler number (`Da`) calculation and exact bidirectional conversion (`X <-> Da`)
 *   for Plug Flow Reactors (PFR), Continuous Stirred-Tank Reactors (CSTR), and
 *   N-equal-CSTRs-in-series (`N_CSTR`), supporting arbitrary reaction orders `n >= 0`
 *   and variable-volume gas-phase molar expansion/contraction (`epsilon > -1`).
 * - Residence time (`tau` space time and `meanResidenceTime` accounting for gas expansion),
 *   reactor volume `V`, Weight Hourly Space Velocity (`WHSV`), Gas Hourly Space Velocity (`GHSV`
 *   with optional ideal-gas STP normalization), and Space-Time Yield (`STY` in `g L^-1 h^-1`).
 * - Levenspiel `F_A0 / (-r_A(X))` numerical integration for both continuous rate functions
 *   (adaptive composite 5-point Gauss-Legendre quadrature + optimal CSTR-then-PFR locus)
 *   and discrete experimental `(X, -r_A)` tables (Composite Simpson 1/3 + 3/8, non-uniform
 *   quadratic Simpson, monotone cubic Hermite PCHIP, and trapezoidal rules).
 */

export type FlowReactorType = "PFR" | "CSTR" | "N_CSTR";

export type FlowTimeUnit = "s" | "min" | "h";

export type LevenspielTableMethod = "simpson" | "pchip" | "trapezoidal";

export interface DamkohlerInput {
  /** Intrinsic n-th order rate constant `k` (in `(mol/L)^(1-n) * time^-1`, matching `spaceTime` unit). */
  rateConstant?: number;
  /** Reaction order `n >= 0` (used with `rateConstant`; defaults to `1`). */
  reactionOrder?: number;
  /** Inlet reactant A molar concentration `C_A0` (`mol L^-1`, `> 0`). */
  inletConcentrationMolPerL: number;
  /** Space time `tau = V / v_0` (same time unit as `rateConstant` or `inletRate`; alternative to `reactorVolumeL + volumetricFlow`). */
  spaceTime?: number;
  /** Reactor volume `V` (`L`, `> 0`), used with `volumetricFlow` if `spaceTime` is omitted. */
  reactorVolumeL?: number;
  /** Inlet volumetric flow rate `v_0` (`L / time`, `> 0`), used with `reactorVolumeL` if `spaceTime` is omitted. */
  volumetricFlow?: number;
  /** Optional direct inlet reaction rate `-r_A0 = -r_A(X=0)` (`mol L^-1 time^-1`), overriding `k * C_A0^n`. */
  inletRateMolPerLPerTime?: number;
}

export interface ConversionFromDamkohlerInput {
  reactorType: FlowReactorType;
  /** First-kind reaction Damköhler number `Da = (-r_A0) * tau / C_A0 >= 0`. */
  da: number;
  /** Power-law reaction order `n >= 0` (defaults to `1`). */
  reactionOrder?: number;
  /** Number of equal-volume CSTRs in cascade for `"N_CSTR"` (integer `>= 1`, defaults to `1` for `"CSTR"`). */
  numTanks?: number;
  /** Fractional volume change parameter `epsilon = (v(X=1) - v_0) / v_0` (`> -1`, defaults to `0`). */
  expansionFactor?: number;
}

export interface ConversionFromDamkohlerResult {
  reactorType: FlowReactorType;
  numTanks: number;
  da: number;
  reactionOrder: number;
  expansionFactor: number;
  /** Achieved fractional conversion `X` in `[0, 1]`. */
  conversion: number;
  /** Dimensionless exit concentration `C_A / C_A0 = (1 - X) / (1 + epsilon * X)`. */
  exitDimensionlessConcentration: number;
  /** Ratio of true mean residence time to space time `t_bar / tau` (`1` when `epsilon = 0`). */
  dimensionlessResidenceTimeRatio: number;
  /** Cumulative exit conversion `[X_1, X_2, ..., X_N]` after each tank (present for `"CSTR"` and `"N_CSTR"`). */
  stageConversions?: number[];
}

export interface DamkohlerFromConversionInput {
  reactorType: FlowReactorType;
  /** Target fractional conversion `X` in `[0, 1]` (`X = 1` finite only when physically reachable). */
  conversion: number;
  /** Power-law reaction order `n >= 0` (defaults to `1`). */
  reactionOrder?: number;
  /** Number of equal-volume CSTRs in cascade for `"N_CSTR"` (integer `>= 1`). */
  numTanks?: number;
  /** Fractional volume change parameter `epsilon > -1` (defaults to `0`). */
  expansionFactor?: number;
}

export interface LevenspielPoint {
  conversion: number;
  /** Reaction rate `-r_A(X)` (`> 0`). */
  rate: number;
  /** Levenspiel ordinate `F_A0 / (-r_A(X))` (`L` or catalyst mass unit). */
  levenspielValue: number;
  /** Cumulative PFR volume from `inletConversion` to `conversion`: `integral_{X_in}^{X} (F_A0 / -r_A) dX'`. */
  cumulativePfrVolume: number;
  /** Single-stage CSTR volume from `inletConversion` to `conversion`: `(X - X_in) * F_A0 / (-r_A(X))`. */
  cstrVolumeAtConversion: number;
}

export interface LevenspielContinuousInput {
  /** Inlet molar flow rate of limiting reactant A, `F_A0 > 0` (e.g. `mol s^-1` or `mol h^-1`). */
  molarFlowA0: number;
  /** Rate function returning `-r_A(X) > 0` in units consistent with `molarFlowA0 / volume` (e.g. `mol L^-1 s^-1`). */
  rateAtConversion: (conversion: number) => number;
  /** Target exit conversion `X_out` in `(0, 1]`. */
  targetConversion: number;
  /** Inlet conversion `X_in` in `[0, targetConversion)` (defaults to `0`). */
  inletConversion?: number;
  /** Number of subintervals for composite 5-point Gauss-Legendre quadrature & profile generation (defaults to `64`). */
  numIntervals?: number;
  /** Optional number of equal-conversion-step CSTR stages `N >= 1` for cascade rectangle sum evaluation. */
  numCstrStages?: number;
}

export interface LevenspielIntegrationResult {
  inletConversion: number;
  targetConversion: number;
  /** Exact PFR volume `integral_{X_in}^{X_out} (F_A0 / -r_A(X)) dX`. */
  pfrVolume: number;
  /** Single CSTR volume `(X_out - X_in) * F_A0 / (-r_A(X_out))`. */
  cstrVolume: number;
  /** Ratio `cstrVolume / pfrVolume` (`< 1` indicates autocatalytic / negative-order CSTR advantage). */
  volumeRatioCstrToPfr: number;
  /** Total volume of `numCstrStages` CSTRs with uniform conversion increments (if `numCstrStages` specified). */
  stagedCstrVolume?: number;
  /** Point in `[X_in, X_out]` minimizing `F_A0 / (-r_A(X))` (maximum reaction rate locus). */
  minimumLevenspielPoint: {
    conversion: number;
    rate: number;
    levenspielValue: number;
  };
  /**
   * Minimum achievable two-reactor volume using a CSTR from `X_in` to `X_min` (when `X_min > X_in`)
   * followed by a PFR from `X_min` to `X_out`. Equals `pfrVolume` for monotonically decreasing rates.
   */
  optimalCstrThenPfrVolume: number;
  /** Estimated numerical quadrature error bound on `pfrVolume`. */
  quadratureErrorEstimate: number;
  /** Sampled Levenspiel curve from `inletConversion` to `targetConversion`. */
  profile: LevenspielPoint[];
}

export interface LevenspielTableDatum {
  conversion: number;
  /** Measured disappearance rate `-r_A` (`> 0`). */
  rate: number;
}

export interface LevenspielTableInput {
  /** Inlet molar flow rate `F_A0 > 0`. */
  molarFlowA0: number;
  /** Discrete experimental `(conversion, rate)` data (`>= 2` distinct conversion points). */
  points: ReadonlyArray<LevenspielTableDatum>;
  /** Numerical integration rule (defaults to `"simpson"`). */
  method?: LevenspielTableMethod;
}

export interface LevenspielTableResult {
  inletConversion: number;
  targetConversion: number;
  methodUsed: LevenspielTableMethod;
  isUniformGrid: boolean;
  /** Integrated PFR volume across the table range using `methodUsed`. */
  pfrVolume: number;
  /** Reference trapezoidal PFR volume across the same points. */
  trapezoidalPfrVolume: number;
  /** Reference monotone cubic Hermite (PCHIP) PFR volume across the same points. */
  pchipPfrVolume: number;
  /** Single CSTR volume `(X_last - X_first) * F_A0 / (-r_A(X_last))`. */
  cstrVolume: number;
  volumeRatioCstrToPfr: number;
  profile: LevenspielPoint[];
}

export interface SpaceTimeYieldInput {
  /** Reactor fluid or bed volume `V` (`L`, `> 0`). */
  reactorVolumeL: number;
  /** Inlet molar flow rate of limiting reactant A, `F_A0` (`mol h^-1`, `> 0`). */
  molarFlowA0MolPerH: number;
  /** Achieved fractional conversion `X` in `[0, 1]`. */
  conversion: number;
  /** Product molar mass `M_P` (`g mol^-1`, `> 0`). */
  productMolarMassGPerMol: number;
  /** Molar selectivity to target product `S_P` in `(0, 1]` (defaults to `1`). */
  selectivity?: number;
  /** Stoichiometric moles of product formed per mole of A consumed, `nu_P / |nu_A|` (`> 0`, defaults to `1`). */
  stoichiometricRatioProductToA?: number;
  /** Optional catalyst mass `W_cat` (`g`, `> 0`) to also compute specific catalyst productivity (`g g_cat^-1 h^-1`). */
  catalystMassG?: number;
}

export interface SpaceTimeYieldResult {
  productMolarFlowMolPerH: number;
  productMassFlowGPerH: number;
  molarSpaceTimeYieldMolPerLPerH: number;
  /** Space-time yield `STY` in `g L^-1 h^-1`. */
  spaceTimeYieldGPerLPerH: number;
  /** Specific catalyst productivity in `g_product g_cat^-1 h^-1` (`null` if `catalystMassG` omitted). */
  catalystProductivityGPerGPerH: number | null;
}

export interface SpaceVelocityInput {
  /** Reactor or catalyst bed volume `V` (`L`, `> 0`). */
  reactorVolumeL: number;
  /** Inlet volumetric flow rate `v_0` (`L h^-1`, `> 0`). */
  volumetricFlowLPerH: number;
  /** Optional catalyst mass `W_cat` (`g`, `> 0`); alternatively computed from `catalystBulkDensityGPerL * reactorVolumeL`. */
  catalystMassG?: number;
  /** Optional catalyst bulk density `rho_b` (`g L^-1`, `> 0`). */
  catalystBulkDensityGPerL?: number;
  /** Optional mass flow rate of feed `m_dot_feed` (`g h^-1`, `> 0`) for `WHSV`. */
  feedMassFlowGPerH?: number;
  /** Optional feed density (`g L^-1`, `> 0`) to compute `feedMassFlowGPerH = volumetricFlowLPerH * feedDensityGPerL`. */
  feedDensityGPerL?: number;
  /** Optional operating gas temperature `T` (`K`, `> 0`) for ideal-gas STP `GHSV` normalization. */
  gasOperatingTempK?: number;
  /** Optional operating gas pressure `P` (`bar`, `> 0`) for ideal-gas STP `GHSV` normalization. */
  gasOperatingPressureBar?: number;
  /** Reference STP temperature (`K`, defaults to `273.15`). */
  gasStandardTempK?: number;
  /** Reference STP pressure (`bar`, defaults to `1.0`). */
  gasStandardPressureBar?: number;
}

export interface SpaceVelocityResult {
  spaceTimeS: number;
  spaceTimeMin: number;
  spaceTimeH: number;
  /** Operating volumetric space velocity `SV = v_0 / V = 1 / tau_h` (`h^-1`). */
  spaceVelocityOperatingPerH: number;
  /** Gas Hourly Space Velocity `GHSV = v_{0,STP} / V` (`h^-1`; equals operating `SV` when gas `T, P` omitted). */
  ghsvPerH: number;
  /** STP-referenced volumetric gas flow `v_{0,STP}` (`L h^-1`). */
  stpVolumetricFlowLPerH: number;
  /** Weight Hourly Space Velocity `WHSV = m_dot_feed / W_cat` (`h^-1`, or `null` if mass/catalyst basis omitted). */
  whsvPerH: number | null;
  /** Resolved catalyst mass `W_cat` (`g`, or `null`). */
  catalystMassG: number | null;
}

export interface ContinuousFlowReactorSizingInput {
  reactorType: FlowReactorType;
  /** Number of equal-volume CSTRs in cascade when `reactorType === "N_CSTR"` (integer `>= 1`). */
  numTanks?: number;
  /** Inlet reactant A concentration `C_A0` (`mol L^-1`, `> 0`). */
  inletConcentrationMolPerL: number;

  /** Inlet volumetric flow rate `v_0` in `L h^-1` (provide one of `volumetricFlowLPerH`, `volumetricFlowLPerMin`, `volumetricFlowLPerS`, or `molarFlowA0MolPerH`). */
  volumetricFlowLPerH?: number;
  volumetricFlowLPerMin?: number;
  volumetricFlowLPerS?: number;
  /** Alternative feed flow specification `F_A0` (`mol h^-1`, `> 0`), giving `v_0 = F_A0 / C_A0`. */
  molarFlowA0MolPerH?: number;

  /** Gas-phase volume expansion factor `epsilon > -1` (defaults to `0`). */
  expansionFactor?: number;

  /** Power-law rate constant `k > 0` (provide either `rateConstant` or custom `rateFn`). */
  rateConstant?: number;
  /** Power-law reaction order `n >= 0` (defaults to `1`). */
  reactionOrder?: number;
  /** Custom disappearance rate `-r_A(X) > 0` (`mol L^-1 [rateTimeUnit]^-1`) as a function of conversion `X`. */
  rateFn?: (conversion: number) => number;
  /** Time unit of `rateConstant` or `rateFn` (defaults to `"s"`). */
  rateTimeUnit?: FlowTimeUnit;

  /** Target fractional conversion `X` in `(0, 1)` for design/volume-sizing mode (mutually exclusive with `reactorVolumeL`). */
  targetConversion?: number;
  /** Fixed reactor volume `V` (`L`, `> 0`) for rating/performance mode (mutually exclusive with `targetConversion`). */
  reactorVolumeL?: number;

  /** Product molar mass `M_P` (`g mol^-1`, `> 0`) to compute `STY (g L^-1 h^-1)`. */
  productMolarMassGPerMol?: number;
  /** Molar selectivity to product `S_P` in `(0, 1]` (defaults to `1`). */
  selectivity?: number;
  /** Stoichiometric ratio `nu_P / |nu_A|` (`> 0`, defaults to `1`). */
  stoichiometricRatioProductToA?: number;

  /** Catalyst mass `W_cat` (`g`, `> 0`) for `WHSV` and specific catalyst productivity. */
  catalystMassG?: number;
  /** Catalyst bulk density `rho_b` (`g L^-1`, `> 0`) to derive `W_cat = rho_b * V` when `catalystMassG` is omitted. */
  catalystBulkDensityGPerL?: number;
  /** Total feed mass flow `m_dot_feed` (`g h^-1`, `> 0`) for `WHSV`. */
  feedMassFlowGPerH?: number;
  /** Feed density (`g L^-1`, `> 0`) to derive `m_dot_feed = v_0 * rho_feed`. */
  feedDensityGPerL?: number;
  /** Reactant A molar mass (`g mol^-1`, `> 0`) to derive reactant-basis `m_dot_A0 = F_A0 * M_A` when total feed mass flow/density is omitted. */
  reactantMolarMassGPerMol?: number;

  /** Operating gas temperature `T` (`K`, `> 0`) for STP `GHSV` normalization. */
  gasOperatingTempK?: number;
  /** Operating gas pressure `P` (`bar`, `> 0`) for STP `GHSV` normalization. */
  gasOperatingPressureBar?: number;
  /** Reference STP temperature (`K`, defaults to `273.15`). */
  gasStandardTempK?: number;
  /** Reference STP pressure (`bar`, defaults to `1.0`). */
  gasStandardPressureBar?: number;
}

export interface ContinuousFlowReactorSizingResult {
  reactorType: FlowReactorType;
  numTanks: number;
  conversion: number;
  damkohlerNumber: number;
  reactorVolumeL: number;
  spaceTimeS: number;
  spaceTimeMin: number;
  spaceTimeH: number;
  meanResidenceTimeS: number;
  inletVolumetricFlowLPerH: number;
  exitVolumetricFlowLPerH: number;
  molarFlowA0MolPerH: number;
  exitConcentrationAMolPerL: number;
  productMolarFlowMolPerH: number;
  molarSpaceTimeYieldMolPerLPerH: number;
  spaceTimeYieldGPerLPerH: number | null;
  spaceVelocityOperatingPerH: number;
  ghsvPerH: number;
  whsvPerH: number | null;
  catalystMassG: number | null;
  catalystProductivityGPerGPerH: number | null;
  stageConversions?: number[];
  levenspielSummary: {
    pfrVolumeAtConversionL: number;
    singleCstrVolumeAtConversionL: number;
    volumeRatioActualToPfr: number;
  };
}

export interface CompareFlowReactorsInput {
  targetConversion: number;
  inletConcentrationMolPerL: number;
  volumetricFlowLPerH: number;
  rateConstant?: number;
  reactionOrder?: number;
  rateFn?: (conversion: number) => number;
  rateTimeUnit?: FlowTimeUnit;
  expansionFactor?: number;
  /** Cascade tank counts `N` to compare alongside PFR and single CSTR (defaults to `[1, 2, 4, 8]`). */
  cstrSeriesCounts?: ReadonlyArray<number>;
  productMolarMassGPerMol?: number;
  selectivity?: number;
  stoichiometricRatioProductToA?: number;
}

export interface ReactorComparisonEntry {
  label: string;
  reactorType: FlowReactorType;
  numTanks: number;
  damkohlerNumber: number;
  reactorVolumeL: number;
  spaceTimeS: number;
  volumeRatioToPfr: number;
  spaceTimeYieldGPerLPerH: number | null;
}

export interface CompareFlowReactorsResult {
  targetConversion: number;
  pfr: ReactorComparisonEntry;
  singleCstr: ReactorComparisonEntry;
  cstrSeries: ReactorComparisonEntry[];
}

// 5-point Gauss-Legendre nodes and weights on [-1, 1]
const GL5_SHIFT_1 = (1 / 3) * Math.sqrt(5 - 2 * Math.sqrt(10 / 7));
const GL5_SHIFT_2 = (1 / 3) * Math.sqrt(5 + 2 * Math.sqrt(10 / 7));
const GL5_WEIGHT_0 = 128 / 225;
const GL5_WEIGHT_1 = (322 + 13 * Math.sqrt(70)) / 900;
const GL5_WEIGHT_2 = (322 - 13 * Math.sqrt(70)) / 900;

const GL5_NODES: readonly number[] = [-GL5_SHIFT_2, -GL5_SHIFT_1, 0, GL5_SHIFT_1, GL5_SHIFT_2];
const GL5_WEIGHTS: readonly number[] = [GL5_WEIGHT_2, GL5_WEIGHT_1, GL5_WEIGHT_0, GL5_WEIGHT_1, GL5_WEIGHT_2];

function assertFinitePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite positive number (got ${value}).`);
  }
}

function assertFiniteNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number (got ${value}).`);
  }
}

function resolveNumTanks(reactorType: FlowReactorType, numTanks?: number): number {
  if (reactorType === "PFR") {
    return 1;
  }
  if (reactorType === "CSTR") {
    if (numTanks !== undefined && numTanks !== 1) {
      throw new RangeError(`numTanks must be 1 (or omitted) when reactorType is "CSTR" (got ${numTanks}).`);
    }
    return 1;
  }
  const n = numTanks ?? 1;
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`numTanks must be an integer >= 1 for "N_CSTR" (got ${n}).`);
  }
  return n;
}

function timeUnitToSecondsFactor(unit: FlowTimeUnit): number {
  switch (unit) {
    case "s":
      return 1;
    case "min":
      return 60;
    case "h":
      return 3600;
  }
}

/**
 * Composite 5-point Gauss-Legendre integration of `fn` over `[a, b]` using `m` subintervals.
 */
function gaussLegendre5Composite(fn: (x: number) => number, a: number, b: number, m: number): number {
  if (b === a) return 0;
  const h = (b - a) / m;
  const halfH = 0.5 * h;
  let total = 0;
  for (let i = 0; i < m; i++) {
    const mid = a + (i + 0.5) * h;
    let sub = 0;
    for (let j = 0; j < 5; j++) {
      sub += GL5_WEIGHTS[j] * fn(mid + halfH * GL5_NODES[j]);
    }
    total += halfH * sub;
  }
  return total;
}

/**
 * Adaptive composite 5-point Gauss-Legendre quadrature with automatic refinement.
 */
function adaptiveGaussLegendre(
  fn: (x: number) => number,
  a: number,
  b: number,
  initialIntervals = 32,
  relTol = 1e-12
): { value: number; errorEstimate: number } {
  if (b === a) {
    return { value: 0, errorEstimate: 0 };
  }
  let m = Math.max(4, Math.floor(initialIntervals));
  let prev = gaussLegendre5Composite(fn, a, b, m);
  let errorEstimate = Number.POSITIVE_INFINITY;
  for (let level = 0; level < 6; level++) {
    m *= 2;
    const curr = gaussLegendre5Composite(fn, a, b, m);
    errorEstimate = Math.abs(curr - prev);
    prev = curr;
    if (errorEstimate <= relTol * Math.max(1e-15, Math.abs(curr))) {
      break;
    }
  }
  return { value: prev, errorEstimate };
}

/**
 * Computes the first-kind reaction Damköhler number `Da = (-r_A0) * tau / C_A0 = k * C_A0^(n - 1) * tau`.
 */
export function computeDamkohlerNumber(input: DamkohlerInput): number {
  assertFinitePositive(input.inletConcentrationMolPerL, "inletConcentrationMolPerL");

  let tau: number;
  if (input.spaceTime !== undefined) {
    assertFiniteNonNegative(input.spaceTime, "spaceTime");
    tau = input.spaceTime;
  } else if (input.reactorVolumeL !== undefined && input.volumetricFlow !== undefined) {
    assertFiniteNonNegative(input.reactorVolumeL, "reactorVolumeL");
    assertFinitePositive(input.volumetricFlow, "volumetricFlow");
    tau = input.reactorVolumeL / input.volumetricFlow;
  } else {
    throw new RangeError("Provide either spaceTime or both reactorVolumeL and volumetricFlow.");
  }

  if (input.inletRateMolPerLPerTime !== undefined) {
    assertFinitePositive(input.inletRateMolPerLPerTime, "inletRateMolPerLPerTime");
    return (input.inletRateMolPerLPerTime * tau) / input.inletConcentrationMolPerL;
  }

  if (input.rateConstant === undefined) {
    throw new RangeError("Provide either rateConstant or inletRateMolPerLPerTime.");
  }
  assertFinitePositive(input.rateConstant, "rateConstant");
  const n = input.reactionOrder ?? 1;
  assertFiniteNonNegative(n, "reactionOrder");

  return input.rateConstant * Math.pow(input.inletConcentrationMolPerL, n - 1) * tau;
}

/**
 * Exact PFR Damköhler number `Da = integral_0^X ((1 + epsilon * x) / (1 - x))^n dx`.
 */
function pfrDamkohlerAtConversion(x: number, n: number, epsilon: number): number {
  if (x === 0) return 0;
  if (Math.abs(n) < 1e-14) {
    return x;
  }
  if (Math.abs(epsilon) < 1e-14) {
    if (Math.abs(n - 1) < 1e-14) {
      return -Math.log(1 - x);
    }
    return (Math.pow(1 - x, 1 - n) - 1) / (n - 1);
  }
  // Exact Fogler analytical gas-phase integrals for n = 1 and n = 2
  if (Math.abs(n - 1) < 1e-14) {
    return -(1 + epsilon) * Math.log(1 - x) - epsilon * x;
  }
  if (Math.abs(n - 2) < 1e-14) {
    const onePlusEps = 1 + epsilon;
    return (
      onePlusEps * onePlusEps * (x / (1 - x)) +
      2 * epsilon * onePlusEps * Math.log(1 - x) +
      epsilon * epsilon * x
    );
  }
  // General power-law with non-zero gas expansion
  if (x === 1) {
    // Finite iff n < 1: singularity (1 - x)^(-n) integrable; use substitution u = (1 - x)^(1 - n)
    const q = 1 - n;
    const transformed = (u: number): number => {
      if (u === 0) return Math.pow(1 + epsilon, n) / q;
      const oneMinusX = Math.pow(u, 1 / q);
      const conv = 1 - oneMinusX;
      return Math.pow(1 + epsilon * conv, n) / q;
    };
    return adaptiveGaussLegendre(transformed, 0, 1, 32).value;
  }
  return adaptiveGaussLegendre((conv) => Math.pow((1 + epsilon * conv) / (1 - conv), n), 0, x, 32).value;
}

/**
 * Solves single CSTR tank stage balance: `X_out - X_in - daStage * ((1 - X_out) / (1 + epsilon * X_out))^n = 0`.
 */
function solveSingleCstrStage(xIn: number, daStage: number, n: number, epsilon: number): number {
  if (daStage === 0 || xIn >= 1) return xIn;
  if (Math.abs(n) < 1e-14) {
    return Math.min(1, xIn + daStage);
  }
  // Fast closed-form solutions for constant-density single tank starting at X_in = 0
  if (xIn === 0 && Math.abs(epsilon) < 1e-14) {
    if (Math.abs(n - 1) < 1e-14) {
      return daStage / (1 + daStage);
    }
    if (Math.abs(n - 2) < 1e-14) {
      return (2 * daStage) / (2 * daStage + 1 + Math.sqrt(4 * daStage + 1));
    }
  }
  // Closed-form sequential recurrence for n = 1, epsilon = 0: 1 - X_i = (1 - X_{i-1}) / (1 + daStage)
  if (Math.abs(epsilon) < 1e-14 && Math.abs(n - 1) < 1e-14) {
    const psiOut = (1 - xIn) / (1 + daStage);
    return 1 - psiOut;
  }
  // Closed-form sequential recurrence for n = 2, epsilon = 0: daStage * psi^2 + psi - psiIn = 0
  if (Math.abs(epsilon) < 1e-14 && Math.abs(n - 2) < 1e-14) {
    const psiIn = 1 - xIn;
    const psiOut = (2 * psiIn) / (1 + Math.sqrt(1 + 4 * daStage * psiIn));
    return 1 - psiOut;
  }

  // Safeguarded Newton-Raphson + bisection on strictly monotonic g(x) in [xIn, 1]
  let lo = xIn;
  let hi = 1;
  let x = xIn + (1 - xIn) * (daStage / (1 + daStage));

  for (let iter = 0; iter < 80; iter++) {
    const denom = 1 + epsilon * x;
    const ratio = (1 - x) / denom;
    const rateTerm = ratio <= 0 ? 0 : Math.pow(ratio, n);
    const g = x - xIn - daStage * rateTerm;
    if (Math.abs(g) <= 1e-14 || hi - lo <= 1e-15) {
      return Math.min(1, Math.max(xIn, x));
    }
    if (g < 0) {
      lo = x;
    } else {
      hi = x;
    }
    // dg/dx = 1 + daStage * n * ratio^(n - 1) * (1 + epsilon) / (1 + epsilon * x)^2 > 0
    const dRatioDx = -(1 + epsilon) / (denom * denom);
    const dg = ratio > 1e-15 ? 1 - daStage * n * Math.pow(ratio, n - 1) * dRatioDx : 1;
    const candidate = x - g / dg;
    if (candidate > lo && candidate < hi) {
      x = candidate;
    } else {
      x = 0.5 * (lo + hi);
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Computes exact reactor conversion `X` (and per-stage cascade conversions) from Damköhler number `Da`.
 */
export function conversionFromDamkohler(
  input: ConversionFromDamkohlerInput
): ConversionFromDamkohlerResult {
  assertFiniteNonNegative(input.da, "da");
  const n = input.reactionOrder ?? 1;
  assertFiniteNonNegative(n, "reactionOrder");
  const epsilon = input.expansionFactor ?? 0;
  if (!Number.isFinite(epsilon) || epsilon <= -1) {
    throw new RangeError(`expansionFactor must be > -1 (got ${epsilon}).`);
  }
  const numTanks = resolveNumTanks(input.reactorType, input.numTanks);

  if (input.da === 0) {
    const stageConversions =
      input.reactorType === "PFR" ? undefined : Array.from({ length: numTanks }, () => 0);
    return {
      reactorType: input.reactorType,
      numTanks,
      da: 0,
      reactionOrder: n,
      expansionFactor: epsilon,
      conversion: 0,
      exitDimensionlessConcentration: 1,
      dimensionlessResidenceTimeRatio: 1,
      stageConversions,
    };
  }

  if (input.reactorType === "PFR") {
    let conversion: number;
    if (Math.abs(n) < 1e-14) {
      conversion = Math.min(1, input.da);
    } else if (Math.abs(epsilon) < 1e-14) {
      if (Math.abs(n - 1) < 1e-14) {
        conversion = 1 - Math.exp(-input.da);
      } else if (n < 1) {
        const base = 1 - (1 - n) * input.da;
        conversion = base <= 0 ? 1 : 1 - Math.pow(base, 1 / (1 - n));
      } else {
        conversion = 1 - Math.pow(1 + (n - 1) * input.da, -1 / (n - 1));
      }
    } else {
      // Gas-phase PFR (epsilon != 0): check finite extinction for 0 <= n < 1
      if (n < 1) {
        const daComplete = pfrDamkohlerAtConversion(1, n, epsilon);
        if (input.da >= daComplete) {
          conversion = 1;
        } else {
          conversion = invertMonotonicPfrDamkohler(input.da, n, epsilon);
        }
      } else {
        conversion = invertMonotonicPfrDamkohler(input.da, n, epsilon);
      }
    }

    const exitDimConc = conversion >= 1 ? 0 : (1 - conversion) / (1 + epsilon * conversion);
    let resTimeRatio = 1;
    if (Math.abs(epsilon) >= 1e-14 && conversion > 0) {
      // t_bar / tau = (1 / Da) * integral_0^X ((1 + eps*x)^(n-1) / (1 - x)^n) dx
      if (conversion < 1) {
        const tBarIntegral = adaptiveGaussLegendre(
          (conv) => Math.pow(1 + epsilon * conv, n - 1) / Math.pow(1 - conv, n),
          0,
          conversion,
          32
        ).value;
        // If Da exceeded daComplete for n=0, unreacted portion runs at X < 1 and remainder at v(1) = v0*(1+eps)
        const daReaction = Math.min(input.da, pfrDamkohlerAtConversion(conversion, n, epsilon));
        const postExtinctionRatio = (input.da - daReaction) / (1 + epsilon);
        resTimeRatio = (tBarIntegral + postExtinctionRatio) / input.da;
      } else {
        const q = 1 - n;
        const daComplete = pfrDamkohlerAtConversion(1, n, epsilon);
        const tBarReaction =
          Math.abs(n) < 1e-14
            ? Math.log(1 + epsilon) / epsilon
            : adaptiveGaussLegendre(
                (u) => {
                  const oneMinusX = u === 0 ? 0 : Math.pow(u, 1 / q);
                  return Math.pow(1 + epsilon * (1 - oneMinusX), n - 1) / q;
                },
                0,
                1,
                32
              ).value;
        const postExtinctionRatio = Math.max(0, input.da - daComplete) / (1 + epsilon);
        resTimeRatio = (tBarReaction + postExtinctionRatio) / input.da;
      }
    }

    return {
      reactorType: "PFR",
      numTanks: 1,
      da: input.da,
      reactionOrder: n,
      expansionFactor: epsilon,
      conversion,
      exitDimensionlessConcentration: exitDimConc,
      dimensionlessResidenceTimeRatio: resTimeRatio,
    };
  }

  // Single CSTR or N-CSTR cascade
  const daPerTank = input.da / numTanks;
  const stageConversions: number[] = [];
  let xPrev = 0;
  let invExpansionSum = 0;
  for (let i = 0; i < numTanks; i++) {
    const xNext = solveSingleCstrStage(xPrev, daPerTank, n, epsilon);
    stageConversions.push(xNext);
    invExpansionSum += 1 / (1 + epsilon * xNext);
    xPrev = xNext;
  }
  const conversion = stageConversions[numTanks - 1];
  const exitDimConc = conversion >= 1 ? 0 : (1 - conversion) / (1 + epsilon * conversion);
  const resTimeRatio = invExpansionSum / numTanks;

  return {
    reactorType: input.reactorType,
    numTanks,
    da: input.da,
    reactionOrder: n,
    expansionFactor: epsilon,
    conversion,
    exitDimensionlessConcentration: exitDimConc,
    dimensionlessResidenceTimeRatio: resTimeRatio,
    stageConversions,
  };
}

function invertMonotonicPfrDamkohler(targetDa: number, n: number, epsilon: number): number {
  let lo = 0;
  let hi = 1 - 1e-15;
  // Bracket upper bound safely when targetDa is large
  while (pfrDamkohlerAtConversion(hi, n, epsilon) < targetDa && 1 - hi > Number.EPSILON) {
    lo = hi;
    hi = 1 - 0.1 * (1 - hi);
    if (hi === lo) break;
  }
  let x = 0.5 * (lo + hi);
  // Good initial guess from epsilon=0 analytical solution scaled by (1 + epsilon)
  const effDa = targetDa / Math.max(0.1, 1 + 0.5 * epsilon);
  const guess =
    Math.abs(n - 1) < 1e-14
      ? 1 - Math.exp(-effDa)
      : n > 1
        ? 1 - Math.pow(1 + (n - 1) * effDa, -1 / (n - 1))
        : 0.5 * (lo + hi);
  if (guess > lo && guess < hi) {
    x = guess;
  }

  for (let iter = 0; iter < 80; iter++) {
    const f = pfrDamkohlerAtConversion(x, n, epsilon) - targetDa;
    if (Math.abs(f) <= 1e-13 * Math.max(1, targetDa) || hi - lo <= 1e-15) {
      return x;
    }
    if (f < 0) {
      lo = x;
    } else {
      hi = x;
    }
    const df = Math.pow((1 + epsilon * x) / (1 - x), n);
    const next = x - f / df;
    x = next > lo && next < hi ? next : 0.5 * (lo + hi);
  }
  return 0.5 * (lo + hi);
}

/**
 * Computes exact total Damköhler number `Da` required to reach target fractional `conversion`.
 */
export function damkohlerFromConversion(input: DamkohlerFromConversionInput): number {
  if (!Number.isFinite(input.conversion) || input.conversion < 0 || input.conversion > 1) {
    throw new RangeError(`conversion must lie in [0, 1] (got ${input.conversion}).`);
  }
  const n = input.reactionOrder ?? 1;
  assertFiniteNonNegative(n, "reactionOrder");
  const epsilon = input.expansionFactor ?? 0;
  if (!Number.isFinite(epsilon) || epsilon <= -1) {
    throw new RangeError(`expansionFactor must be > -1 (got ${epsilon}).`);
  }
  const numTanks = resolveNumTanks(input.reactorType, input.numTanks);
  const x = input.conversion;

  if (x === 0) return 0;

  if (x === 1) {
    if (Math.abs(n) < 1e-14) {
      return 1;
    }
    if (input.reactorType === "PFR" && n < 1) {
      return pfrDamkohlerAtConversion(1, n, epsilon);
    }
    throw new RangeError(
      `Complete conversion (X = 1) requires infinite Damkohler number for ${input.reactorType} with reactionOrder = ${n}.`
    );
  }

  if (input.reactorType === "PFR") {
    return pfrDamkohlerAtConversion(x, n, epsilon);
  }

  if (numTanks === 1) {
    // Exact single CSTR solution for all orders n >= 0 and all expansion factors epsilon > -1
    return x * Math.pow((1 + epsilon * x) / (1 - x), n);
  }

  // Exact closed-form N-CSTR solutions
  if (Math.abs(n) < 1e-14) {
    return x;
  }
  if (Math.abs(epsilon) < 1e-14 && Math.abs(n - 1) < 1e-14) {
    return numTanks * (Math.pow(1 - x, -1 / numTanks) - 1);
  }

  // General N-CSTR (n != 1 or epsilon != 0): total conversion is strictly bracketed by
  // Da_PFR(X) <= Da_NCSTR(X) <= Da_1CSTR(X) (or reversed when 0 < n < 1? Wait: for any n >= 0, epsilon > -1,
  // d/dx [(1 + eps*x)/(1 - x)]^n >= 0, so L(x) is non-decreasing and PFR <= N_CSTR <= 1_CSTR ALWAYS!)
  const daPfr = pfrDamkohlerAtConversion(x, n, epsilon);
  const daSingle = x * Math.pow((1 + epsilon * x) / (1 - x), n);
  let lo = Math.min(daPfr, daSingle);
  let hi = Math.max(daPfr, daSingle);

  const evalResidual = (da: number): number =>
    conversionFromDamkohler({
      reactorType: "N_CSTR",
      numTanks,
      da,
      reactionOrder: n,
      expansionFactor: epsilon,
    }).conversion - x;

  // Safeguarded secant + bisection on [lo, hi]
  let a = lo;
  let b = hi;
  let fa = evalResidual(a);
  let fb = evalResidual(b);
  if (Math.abs(fa) <= 1e-14) return a;
  if (Math.abs(fb) <= 1e-14) return b;

  // Widen bracket defensively if numerical rounding placed root slightly outside
  while (fa > 0 && a > 0) {
    a *= 0.5;
    fa = evalResidual(a);
  }
  while (fb < 0) {
    b *= 2;
    fb = evalResidual(b);
  }

  let prevX = a;
  let prevF = fa;
  let currX = 0.5 * (a + b);

  for (let iter = 0; iter < 80; iter++) {
    const fc = evalResidual(currX);
    if (Math.abs(fc) <= 1e-13 || b - a <= 1e-14 * Math.max(1, currX)) {
      return currX;
    }
    if (fc < 0) {
      a = currX;
      fa = fc;
    } else {
      b = currX;
      fb = fc;
    }
    let next = 0.5 * (a + b);
    if (Math.abs(fc - prevF) > 1e-16) {
      const secant = currX - (fc * (currX - prevX)) / (fc - prevF);
      if (secant > a + 0.05 * (b - a) && secant < b - 0.05 * (b - a)) {
        next = secant;
      }
    }
    prevX = currX;
    prevF = fc;
    currX = next;
  }
  void fa;
  void fb;
  return 0.5 * (a + b);
}

/**
 * Integrates the continuous Levenspiel equation `V_PFR = integral_{X_in}^{X_out} (F_A0 / -r_A(X)) dX`,
 * computes CSTR volume, locates minimum `F_A0 / (-r_A)` locus, and evaluates optimal CSTR-then-PFR volume.
 */
export function integrateLevenspiel(input: LevenspielContinuousInput): LevenspielIntegrationResult {
  assertFinitePositive(input.molarFlowA0, "molarFlowA0");
  const xIn = input.inletConversion ?? 0;
  const xOut = input.targetConversion;
  if (!Number.isFinite(xIn) || xIn < 0 || xIn >= 1) {
    throw new RangeError(`inletConversion must lie in [0, 1) (got ${xIn}).`);
  }
  if (!Number.isFinite(xOut) || xOut <= xIn || xOut > 1) {
    throw new RangeError(
      `targetConversion must satisfy inletConversion < targetConversion <= 1 (got ${xOut}, inlet ${xIn}).`
    );
  }
  const m = input.numIntervals ?? 64;
  if (!Number.isInteger(m) || m < 4) {
    throw new RangeError(`numIntervals must be an integer >= 4 (got ${m}).`);
  }
  if (input.numCstrStages !== undefined && (!Number.isInteger(input.numCstrStages) || input.numCstrStages < 1)) {
    throw new RangeError(`numCstrStages must be an integer >= 1 (got ${input.numCstrStages}).`);
  }

  const evalRate = (conv: number): number => {
    const r = input.rateAtConversion(conv);
    if (!Number.isFinite(r) || r <= 0) {
      throw new RangeError(`rateAtConversion(${conv}) must return a finite positive rate (got ${r}).`);
    }
    return r;
  };

  const levenspielFn = (conv: number): number => input.molarFlowA0 / evalRate(conv);

  const profile: LevenspielPoint[] = [];
  const dx = (xOut - xIn) / m;
  let cumulativePfr = 0;
  let minIdx = 0;

  const rStart = evalRate(xIn);
  const lStart = input.molarFlowA0 / rStart;
  profile.push({
    conversion: xIn,
    rate: rStart,
    levenspielValue: lStart,
    cumulativePfrVolume: 0,
    cstrVolumeAtConversion: 0,
  });

  for (let i = 1; i <= m; i++) {
    const xPrev = xIn + (i - 1) * dx;
    const xCurr = i === m ? xOut : xIn + i * dx;
    const seg = gaussLegendre5Composite(levenspielFn, xPrev, xCurr, 2);
    cumulativePfr += seg;
    const rCurr = evalRate(xCurr);
    const lCurr = input.molarFlowA0 / rCurr;
    profile.push({
      conversion: xCurr,
      rate: rCurr,
      levenspielValue: lCurr,
      cumulativePfrVolume: cumulativePfr,
      cstrVolumeAtConversion: (xCurr - xIn) * lCurr,
    });
    if (lCurr < profile[minIdx].levenspielValue) {
      minIdx = i;
    }
  }

  // High-accuracy global adaptive Gauss-Legendre verification
  const refined = adaptiveGaussLegendre(levenspielFn, xIn, xOut, m);
  const pfrVolume = refined.value;
  // Rescale final endpoint gently if adaptive refinement added digits
  profile[profile.length - 1] = {
    ...profile[profile.length - 1],
    cumulativePfrVolume: pfrVolume,
  };

  const endPoint = profile[profile.length - 1];
  const cstrVolume = (xOut - xIn) * endPoint.levenspielValue;

  // Golden-section search refinement around minimum Levenspiel point if interior minimum exists
  let minPoint = {
    conversion: profile[minIdx].conversion,
    rate: profile[minIdx].rate,
    levenspielValue: profile[minIdx].levenspielValue,
  };

  const leftBound = profile[Math.max(0, minIdx - 1)].conversion;
  const rightBound = profile[Math.min(m, minIdx + 1)].conversion;
  if (rightBound > leftBound) {
    const phi = 0.5 * (Math.sqrt(5) - 1);
    let a = leftBound;
    let b = rightBound;
    let c = b - phi * (b - a);
    let d = a + phi * (b - a);
    let fc = levenspielFn(c);
    let fd = levenspielFn(d);
    for (let iter = 0; iter < 50; iter++) {
      if (fc < fd) {
        b = d;
        d = c;
        fd = fc;
        c = b - phi * (b - a);
        fc = levenspielFn(c);
      } else {
        a = c;
        c = d;
        fc = fd;
        d = a + phi * (b - a);
        fd = levenspielFn(d);
      }
    }
    const xCand = 0.5 * (a + b);
    const rCand = evalRate(xCand);
    const lCand = input.molarFlowA0 / rCand;
    if (lCand < minPoint.levenspielValue) {
      minPoint = { conversion: xCand, rate: rCand, levenspielValue: lCand };
    }
  }

  let optimalCstrThenPfrVolume = pfrVolume;
  if (minPoint.conversion > xIn + 1e-12) {
    const cstrPart = (minPoint.conversion - xIn) * minPoint.levenspielValue;
    const pfrPart =
      minPoint.conversion < xOut - 1e-12
        ? adaptiveGaussLegendre(levenspielFn, minPoint.conversion, xOut, 32).value
        : 0;
    optimalCstrThenPfrVolume = Math.min(pfrVolume, cstrPart + pfrPart);
  }

  let stagedCstrVolume: number | undefined;
  if (input.numCstrStages !== undefined) {
    const nStages = input.numCstrStages;
    const step = (xOut - xIn) / nStages;
    let sum = 0;
    for (let s = 1; s <= nStages; s++) {
      const xStage = s === nStages ? xOut : xIn + s * step;
      sum += step * levenspielFn(xStage);
    }
    stagedCstrVolume = sum;
  }

  return {
    inletConversion: xIn,
    targetConversion: xOut,
    pfrVolume,
    cstrVolume,
    volumeRatioCstrToPfr: cstrVolume / pfrVolume,
    stagedCstrVolume,
    minimumLevenspielPoint: minPoint,
    optimalCstrThenPfrVolume,
    quadratureErrorEstimate: refined.errorEstimate,
    profile,
  };
}

/**
 * Computes Fritsch-Carlson monotone piecewise cubic Hermite slopes `d_k` for `(x_k, y_k)`.
 */
function computePchipSlopes(xs: readonly number[], ys: readonly number[]): number[] {
  const n = xs.length;
  const m = n - 1;
  const h: number[] = new Array<number>(m);
  const delta: number[] = new Array<number>(m);
  for (let k = 0; k < m; k++) {
    h[k] = xs[k + 1] - xs[k];
    delta[k] = (ys[k + 1] - ys[k]) / h[k];
  }
  if (m === 1) {
    return [delta[0], delta[0]];
  }
  const d: number[] = new Array<number>(n);

  // Interior points: harmonic weighted mean when secants share sign, else 0
  for (let k = 1; k < m; k++) {
    if (delta[k - 1] * delta[k] <= 0) {
      d[k] = 0;
    } else {
      const w1 = 2 * h[k] + h[k - 1];
      const w2 = h[k] + 2 * h[k - 1];
      d[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k]);
    }
  }

  // Endpoint one-sided shape-preserving three-point formulas
  const endpointSlope = (h0: number, h1: number, del0: number, del1: number): number => {
    let slope = ((2 * h0 + h1) * del0 - h0 * del1) / (h0 + h1);
    if (slope * del0 <= 0) {
      slope = 0;
    } else if (del0 * del1 <= 0 && Math.abs(slope) > Math.abs(3 * del0)) {
      slope = 3 * del0;
    }
    return slope;
  };

  d[0] = endpointSlope(h[0], h[1], delta[0], delta[1]);
  d[m] = endpointSlope(h[m - 1], h[m - 2], delta[m - 1], delta[m - 2]);
  return d;
}

/**
 * Integrates discrete experimental Levenspiel tabular data `(conversion, -r_A)` using
 * Composite Simpson's rule (1/3 + 3/8 on uniform grids, exact quadratic non-uniform Simpson
 * on unequal intervals), Fritsch-Carlson PCHIP cubic Hermite integration, and trapezoidal rule.
 */
export function integrateLevenspielTable(input: LevenspielTableInput): LevenspielTableResult {
  assertFinitePositive(input.molarFlowA0, "molarFlowA0");
  if (input.points.length < 2) {
    throw new RangeError(`points must contain at least 2 data points (got ${input.points.length}).`);
  }

  const sorted = [...input.points].sort((a, b) => a.conversion - b.conversion);
  const xs: number[] = [];
  const rates: number[] = [];
  const ls: number[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const pt = sorted[i];
    if (!Number.isFinite(pt.conversion) || pt.conversion < 0 || pt.conversion > 1) {
      throw new RangeError(`point conversion must lie in [0, 1] (got ${pt.conversion}).`);
    }
    assertFinitePositive(pt.rate, `points[${i}].rate`);
    if (i > 0 && pt.conversion - sorted[i - 1].conversion <= 1e-14) {
      throw new RangeError(`points must have strictly distinct conversions (duplicate near ${pt.conversion}).`);
    }
    xs.push(pt.conversion);
    rates.push(pt.rate);
    ls.push(input.molarFlowA0 / pt.rate);
  }

  const m = xs.length - 1;
  const hMean = (xs[m] - xs[0]) / m;
  let isUniformGrid = true;
  for (let k = 0; k < m; k++) {
    if (Math.abs(xs[k + 1] - xs[k] - hMean) > 1e-9 * Math.max(1, hMean)) {
      isUniformGrid = false;
      break;
    }
  }

  // Trapezoidal cumulative segments
  const trapSegments: number[] = new Array<number>(m);
  for (let k = 0; k < m; k++) {
    trapSegments[k] = 0.5 * (ls[k] + ls[k + 1]) * (xs[k + 1] - xs[k]);
  }
  const trapezoidalPfrVolume = trapSegments.reduce((acc, v) => acc + v, 0);

  // Monotone Cubic Hermite (PCHIP) segments
  const slopes = computePchipSlopes(xs, ls);
  const pchipSegments: number[] = new Array<number>(m);
  for (let k = 0; k < m; k++) {
    const hk = xs[k + 1] - xs[k];
    pchipSegments[k] = 0.5 * hk * (ls[k] + ls[k + 1]) + (hk * hk * (slopes[k] - slopes[k + 1])) / 12;
  }
  const pchipPfrVolume = pchipSegments.reduce((acc, v) => acc + v, 0);

  // Composite Simpson (uniform 1/3 + 3/8, or exact non-uniform quadratic Simpson)
  let simpsonPfrVolume: number;
  if (m === 1) {
    simpsonPfrVolume = trapezoidalPfrVolume;
  } else if (isUniformGrid) {
    const h = hMean;
    let sum = 0;
    let twoThirdsEnd = m;
    if (m % 2 === 1 && m >= 3) {
      // Final 3 intervals integrated via Simpson's 3/8 rule (O(h^4))
      sum += ((3 * h) / 8) * (ls[m - 3] + 3 * ls[m - 2] + 3 * ls[m - 1] + ls[m]);
      twoThirdsEnd = m - 3;
    }
    if (twoThirdsEnd >= 2) {
      let s13 = ls[0] + ls[twoThirdsEnd];
      for (let k = 1; k < twoThirdsEnd; k++) {
        s13 += (k % 2 === 1 ? 4 : 2) * ls[k];
      }
      sum += (h / 3) * s13;
    }
    simpsonPfrVolume = sum;
  } else {
    // Shklov / Cartwright exact quadratic Simpson rule on pairs of unequal intervals
    let sum = 0;
    const pairsEnd = m % 2 === 0 ? m : m - 1;
    for (let k = 0; k < pairsEnd; k += 2) {
      const h0 = xs[k + 1] - xs[k];
      const h1 = xs[k + 2] - xs[k + 1];
      sum +=
        ((h0 + h1) / 6) *
        ((2 - h1 / h0) * ls[k] +
          ((h0 + h1) * (h0 + h1)) / (h0 * h1) * ls[k + 1] +
          (2 - h0 / h1) * ls[k + 2]);
    }
    if (m % 2 === 1) {
      // Exact quadratic tail over [X_{m-1}, X_m] using nodes (X_{m-2}, X_{m-1}, X_m)
      const h0 = xs[m - 1] - xs[m - 2];
      const h1 = xs[m] - xs[m - 1];
      const sec1 = (ls[m] - ls[m - 1]) / h1;
      const sec0 = (ls[m - 1] - ls[m - 2]) / h0;
      sum += 0.5 * h1 * (ls[m - 1] + ls[m]) - (h1 * h1 * h1 * (sec1 - sec0)) / (6 * (h0 + h1));
    }
    simpsonPfrVolume = sum;
  }

  const methodUsed: LevenspielTableMethod = input.method ?? "simpson";
  const pfrVolume =
    methodUsed === "simpson"
      ? simpsonPfrVolume
      : methodUsed === "pchip"
        ? pchipPfrVolume
        : trapezoidalPfrVolume;

  const segsForProfile = methodUsed === "trapezoidal" ? trapSegments : pchipSegments;
  const profile: LevenspielPoint[] = [];
  let cum = 0;
  for (let i = 0; i <= m; i++) {
    if (i > 0) {
      cum += segsForProfile[i - 1];
    }
    profile.push({
      conversion: xs[i],
      rate: rates[i],
      levenspielValue: ls[i],
      cumulativePfrVolume: i === m ? pfrVolume : cum,
      cstrVolumeAtConversion: (xs[i] - xs[0]) * ls[i],
    });
  }

  const cstrVolume = (xs[m] - xs[0]) * ls[m];
  return {
    inletConversion: xs[0],
    targetConversion: xs[m],
    methodUsed,
    isUniformGrid,
    pfrVolume,
    trapezoidalPfrVolume,
    pchipPfrVolume,
    cstrVolume,
    volumeRatioCstrToPfr: cstrVolume / pfrVolume,
    profile,
  };
}

/**
 * Computes Space-Time Yield `STY` (`g L^-1 h^-1`), molar STY (`mol L^-1 h^-1`), and catalyst productivity.
 */
export function computeSpaceTimeYield(input: SpaceTimeYieldInput): SpaceTimeYieldResult {
  assertFinitePositive(input.reactorVolumeL, "reactorVolumeL");
  assertFinitePositive(input.molarFlowA0MolPerH, "molarFlowA0MolPerH");
  if (!Number.isFinite(input.conversion) || input.conversion < 0 || input.conversion > 1) {
    throw new RangeError(`conversion must lie in [0, 1] (got ${input.conversion}).`);
  }
  assertFinitePositive(input.productMolarMassGPerMol, "productMolarMassGPerMol");
  const selectivity = input.selectivity ?? 1;
  if (!Number.isFinite(selectivity) || selectivity <= 0 || selectivity > 1) {
    throw new RangeError(`selectivity must lie in (0, 1] (got ${selectivity}).`);
  }
  const stoich = input.stoichiometricRatioProductToA ?? 1;
  assertFinitePositive(stoich, "stoichiometricRatioProductToA");
  if (input.catalystMassG !== undefined) {
    assertFinitePositive(input.catalystMassG, "catalystMassG");
  }

  const productMolarFlowMolPerH = input.molarFlowA0MolPerH * input.conversion * selectivity * stoich;
  const productMassFlowGPerH = productMolarFlowMolPerH * input.productMolarMassGPerMol;
  const molarSpaceTimeYieldMolPerLPerH = productMolarFlowMolPerH / input.reactorVolumeL;
  const spaceTimeYieldGPerLPerH = productMassFlowGPerH / input.reactorVolumeL;
  const catalystProductivityGPerGPerH =
    input.catalystMassG !== undefined ? productMassFlowGPerH / input.catalystMassG : null;

  return {
    productMolarFlowMolPerH,
    productMassFlowGPerH,
    molarSpaceTimeYieldMolPerLPerH,
    spaceTimeYieldGPerLPerH,
    catalystProductivityGPerGPerH,
  };
}

/**
 * Computes residence space time `tau` (`s`, `min`, `h`), operating space velocity (`h^-1`),
 * `GHSV` (`h^-1`, with optional ideal-gas STP scaling), and `WHSV` (`h^-1`).
 */
export function computeSpaceVelocities(input: SpaceVelocityInput): SpaceVelocityResult {
  assertFinitePositive(input.reactorVolumeL, "reactorVolumeL");
  assertFinitePositive(input.volumetricFlowLPerH, "volumetricFlowLPerH");

  const spaceTimeH = input.reactorVolumeL / input.volumetricFlowLPerH;
  const spaceTimeMin = spaceTimeH * 60;
  const spaceTimeS = spaceTimeH * 3600;
  const spaceVelocityOperatingPerH = input.volumetricFlowLPerH / input.reactorVolumeL;

  let stpVolumetricFlowLPerH = input.volumetricFlowLPerH;
  if (input.gasOperatingTempK !== undefined || input.gasOperatingPressureBar !== undefined) {
    if (input.gasOperatingTempK === undefined || input.gasOperatingPressureBar === undefined) {
      throw new RangeError("Provide both gasOperatingTempK and gasOperatingPressureBar for STP GHSV conversion.");
    }
    assertFinitePositive(input.gasOperatingTempK, "gasOperatingTempK");
    assertFinitePositive(input.gasOperatingPressureBar, "gasOperatingPressureBar");
    const tStd = input.gasStandardTempK ?? 273.15;
    const pStd = input.gasStandardPressureBar ?? 1.0;
    assertFinitePositive(tStd, "gasStandardTempK");
    assertFinitePositive(pStd, "gasStandardPressureBar");
    stpVolumetricFlowLPerH =
      input.volumetricFlowLPerH * (input.gasOperatingPressureBar / pStd) * (tStd / input.gasOperatingTempK);
  }
  const ghsvPerH = stpVolumetricFlowLPerH / input.reactorVolumeL;

  let catalystMassG: number | null = null;
  if (input.catalystMassG !== undefined) {
    assertFinitePositive(input.catalystMassG, "catalystMassG");
    catalystMassG = input.catalystMassG;
  } else if (input.catalystBulkDensityGPerL !== undefined) {
    assertFinitePositive(input.catalystBulkDensityGPerL, "catalystBulkDensityGPerL");
    catalystMassG = input.catalystBulkDensityGPerL * input.reactorVolumeL;
  }

  let feedMassFlowGPerH: number | null = null;
  if (input.feedMassFlowGPerH !== undefined) {
    assertFinitePositive(input.feedMassFlowGPerH, "feedMassFlowGPerH");
    feedMassFlowGPerH = input.feedMassFlowGPerH;
  } else if (input.feedDensityGPerL !== undefined) {
    assertFinitePositive(input.feedDensityGPerL, "feedDensityGPerL");
    feedMassFlowGPerH = input.volumetricFlowLPerH * input.feedDensityGPerL;
  }

  const whsvPerH =
    catalystMassG !== null && feedMassFlowGPerH !== null ? feedMassFlowGPerH / catalystMassG : null;

  return {
    spaceTimeS,
    spaceTimeMin,
    spaceTimeH,
    spaceVelocityOperatingPerH,
    ghsvPerH,
    stpVolumetricFlowLPerH,
    whsvPerH,
    catalystMassG,
  };
}

function resolveInletVolumetricFlowLPerH(input: ContinuousFlowReactorSizingInput): number {
  const providedCount =
    (input.volumetricFlowLPerH !== undefined ? 1 : 0) +
    (input.volumetricFlowLPerMin !== undefined ? 1 : 0) +
    (input.volumetricFlowLPerS !== undefined ? 1 : 0) +
    (input.molarFlowA0MolPerH !== undefined ? 1 : 0);

  if (providedCount !== 1) {
    throw new RangeError(
      "Specify exactly one inlet flow parameter: volumetricFlowLPerH, volumetricFlowLPerMin, volumetricFlowLPerS, or molarFlowA0MolPerH."
    );
  }
  if (input.volumetricFlowLPerH !== undefined) {
    assertFinitePositive(input.volumetricFlowLPerH, "volumetricFlowLPerH");
    return input.volumetricFlowLPerH;
  }
  if (input.volumetricFlowLPerMin !== undefined) {
    assertFinitePositive(input.volumetricFlowLPerMin, "volumetricFlowLPerMin");
    return input.volumetricFlowLPerMin * 60;
  }
  if (input.volumetricFlowLPerS !== undefined) {
    assertFinitePositive(input.volumetricFlowLPerS, "volumetricFlowLPerS");
    return input.volumetricFlowLPerS * 3600;
  }
  assertFinitePositive(input.molarFlowA0MolPerH!, "molarFlowA0MolPerH");
  return input.molarFlowA0MolPerH! / input.inletConcentrationMolPerL;
}

/**
 * Unified Continuous Flow Reactor Sizing & Rating Engine (PFR, CSTR, N-CSTRs-in-series).
 *
 * Solves either:
 * - Design mode (`targetConversion` given -> required `reactorVolumeL`, `spaceTime`, `Da`, `WHSV`/`GHSV`, `STY`), or
 * - Rating mode (`reactorVolumeL` given -> achieved `conversion`, `spaceTime`, `Da`, `WHSV`/`GHSV`, `STY`),
 * for power-law kinetics (with optional gas-phase expansion `epsilon`) or arbitrary `rateFn(X)`.
 */
export function sizeContinuousFlowReactor(
  input: ContinuousFlowReactorSizingInput
): ContinuousFlowReactorSizingResult {
  assertFinitePositive(input.inletConcentrationMolPerL, "inletConcentrationMolPerL");
  const numTanks = resolveNumTanks(input.reactorType, input.numTanks);
  const epsilon = input.expansionFactor ?? 0;
  if (!Number.isFinite(epsilon) || epsilon <= -1) {
    throw new RangeError(`expansionFactor must be > -1 (got ${epsilon}).`);
  }

  const hasTargetX = input.targetConversion !== undefined;
  const hasVolume = input.reactorVolumeL !== undefined;
  if (hasTargetX === hasVolume) {
    throw new RangeError("Specify exactly one of targetConversion (sizing mode) or reactorVolumeL (rating mode).");
  }
  const hasRateConst = input.rateConstant !== undefined;
  const hasRateFn = input.rateFn !== undefined;
  if (hasRateConst === hasRateFn) {
    throw new RangeError("Specify exactly one of rateConstant (power-law) or rateFn (custom rate law).");
  }

  const cA0 = input.inletConcentrationMolPerL;
  const v0LPerH = resolveInletVolumetricFlowLPerH(input);
  const v0LPerS = v0LPerH / 3600;
  const fA0MolPerH = cA0 * v0LPerH;
  const fA0MolPerS = cA0 * v0LPerS;

  const rateUnit: FlowTimeUnit = input.rateTimeUnit ?? "s";
  const unitSeconds = timeUnitToSecondsFactor(rateUnit);
  const nOrder = input.reactionOrder ?? 1;
  assertFiniteNonNegative(nOrder, "reactionOrder");

  // Standardized disappearance rate `-r_A(X)` in `mol L^-1 s^-1`
  let rateMolPerLPerS: (conv: number) => number;
  if (hasRateConst) {
    assertFinitePositive(input.rateConstant!, "rateConstant");
    const kPerS = input.rateConstant! / unitSeconds;
    rateMolPerLPerS = (conv: number): number => {
      if (conv >= 1) return Math.abs(nOrder) < 1e-14 ? kPerS : 0;
      const cA = (cA0 * (1 - conv)) / (1 + epsilon * conv);
      return kPerS * Math.pow(cA, nOrder);
    };
  } else {
    rateMolPerLPerS = (conv: number): number => {
      const r = input.rateFn!(conv);
      assertFinitePositive(r, `rateFn(${conv})`);
      return r / unitSeconds;
    };
  }

  const rA0MolPerLPerS = rateMolPerLPerS(0);

  let conversion: number;
  let reactorVolumeL: number;
  let damkohlerNumber: number;
  let meanResidenceTimeS: number;
  let stageConversions: number[] | undefined;

  if (hasRateConst) {
    const kPerS = input.rateConstant! / unitSeconds;
    if (hasTargetX) {
      conversion = input.targetConversion!;
      if (!Number.isFinite(conversion) || conversion <= 0 || conversion > 1) {
        throw new RangeError(`targetConversion must lie in (0, 1] (got ${conversion}).`);
      }
      damkohlerNumber = damkohlerFromConversion({
        reactorType: input.reactorType,
        numTanks,
        conversion,
        reactionOrder: nOrder,
        expansionFactor: epsilon,
      });
      const tauS = damkohlerNumber / (kPerS * Math.pow(cA0, nOrder - 1));
      reactorVolumeL = tauS * v0LPerS;
      const forwardCheck = conversionFromDamkohler({
        reactorType: input.reactorType,
        numTanks,
        da: damkohlerNumber,
        reactionOrder: nOrder,
        expansionFactor: epsilon,
      });
      meanResidenceTimeS = tauS * forwardCheck.dimensionlessResidenceTimeRatio;
      stageConversions = forwardCheck.stageConversions;
    } else {
      reactorVolumeL = input.reactorVolumeL!;
      assertFinitePositive(reactorVolumeL, "reactorVolumeL");
      const tauS = reactorVolumeL / v0LPerS;
      damkohlerNumber = kPerS * Math.pow(cA0, nOrder - 1) * tauS;
      const solved = conversionFromDamkohler({
        reactorType: input.reactorType,
        numTanks,
        da: damkohlerNumber,
        reactionOrder: nOrder,
        expansionFactor: epsilon,
      });
      conversion = solved.conversion;
      meanResidenceTimeS = tauS * solved.dimensionlessResidenceTimeRatio;
      stageConversions = solved.stageConversions;
    }
  } else {
    // Arbitrary custom rate function `rateFn(X)`
    const solveCustomCascade = (volumeTotalL: number): { x: number; stages: number[]; tBarS: number } => {
      const vStageL = volumeTotalL / numTanks;
      const stages: number[] = [];
      let xPrev = 0;
      let tBarSum = 0;
      for (let i = 0; i < numTanks; i++) {
        // Solve F_A0 * (X_i - X_{i-1}) - (-r_A(X_i)) * V_stage = 0 on (X_{i-1}, 1)
        let lo = xPrev;
        let hi = 1 - 1e-12;
        const gFn = (xCand: number): number => fA0MolPerS * (xCand - xPrev) - rateMolPerLPerS(xCand) * vStageL;
        while (gFn(hi) < 0 && 1 - hi > 1e-15) {
          lo = hi;
          hi = 1 - 0.1 * (1 - hi);
          if (hi === lo) break;
        }
        for (let iter = 0; iter < 80; iter++) {
          const mid = 0.5 * (lo + hi);
          if (hi - lo <= 1e-14) break;
          if (gFn(mid) < 0) lo = mid;
          else hi = mid;
        }
        const xStage = 0.5 * (lo + hi);
        stages.push(xStage);
        tBarSum += vStageL / (v0LPerS * (1 + epsilon * xStage));
        xPrev = xStage;
      }
      return { x: stages[numTanks - 1], stages, tBarS: tBarSum };
    };

    if (hasTargetX) {
      conversion = input.targetConversion!;
      if (!Number.isFinite(conversion) || conversion <= 0 || conversion >= 1) {
        throw new RangeError(`targetConversion must lie in (0, 1) for custom rateFn (got ${conversion}).`);
      }
      if (input.reactorType === "PFR") {
        const lev = integrateLevenspiel({
          molarFlowA0: fA0MolPerS,
          rateAtConversion: rateMolPerLPerS,
          targetConversion: conversion,
        });
        reactorVolumeL = lev.pfrVolume;
        meanResidenceTimeS = adaptiveGaussLegendre(
          (conv) => fA0MolPerS / (rateMolPerLPerS(conv) * v0LPerS * (1 + epsilon * conv)),
          0,
          conversion,
          32
        ).value;
      } else if (numTanks === 1) {
        reactorVolumeL = (fA0MolPerS * conversion) / rateMolPerLPerS(conversion);
        stageConversions = [conversion];
        meanResidenceTimeS = reactorVolumeL / (v0LPerS * (1 + epsilon * conversion));
      } else {
        const vPfr = integrateLevenspiel({
          molarFlowA0: fA0MolPerS,
          rateAtConversion: rateMolPerLPerS,
          targetConversion: conversion,
        }).pfrVolume;
        const v1 = (fA0MolPerS * conversion) / rateMolPerLPerS(conversion);
        let lo = 0.1 * Math.min(vPfr, v1);
        let hi = 2.0 * Math.max(vPfr, v1);
        while (solveCustomCascade(hi).x < conversion) {
          hi *= 2;
        }
        for (let iter = 0; iter < 80; iter++) {
          const mid = 0.5 * (lo + hi);
          if (hi - lo <= 1e-13 * Math.max(1, mid)) break;
          if (solveCustomCascade(mid).x < conversion) lo = mid;
          else hi = mid;
        }
        reactorVolumeL = 0.5 * (lo + hi);
        const solved = solveCustomCascade(reactorVolumeL);
        stageConversions = solved.stages;
        meanResidenceTimeS = solved.tBarS;
      }
    } else {
      reactorVolumeL = input.reactorVolumeL!;
      assertFinitePositive(reactorVolumeL, "reactorVolumeL");
      if (input.reactorType === "PFR") {
        let lo = 0;
        let hi = 1 - 1e-12;
        const volAt = (xCand: number): number =>
          xCand === 0
            ? 0
            : adaptiveGaussLegendre((conv) => fA0MolPerS / rateMolPerLPerS(conv), 0, xCand, 32).value;
        while (volAt(hi) < reactorVolumeL && 1 - hi > 1e-15) {
          lo = hi;
          hi = 1 - 0.1 * (1 - hi);
          if (hi === lo) break;
        }
        for (let iter = 0; iter < 70; iter++) {
          const mid = 0.5 * (lo + hi);
          if (hi - lo <= 1e-13) break;
          if (volAt(mid) < reactorVolumeL) lo = mid;
          else hi = mid;
        }
        conversion = 0.5 * (lo + hi);
        meanResidenceTimeS = adaptiveGaussLegendre(
          (conv) => fA0MolPerS / (rateMolPerLPerS(conv) * v0LPerS * (1 + epsilon * conv)),
          0,
          conversion,
          32
        ).value;
      } else {
        const solved = solveCustomCascade(reactorVolumeL);
        conversion = solved.x;
        stageConversions = solved.stages;
        meanResidenceTimeS = solved.tBarS;
      }
    }
    const tauS = reactorVolumeL / v0LPerS;
    damkohlerNumber = (rA0MolPerLPerS * tauS) / cA0;
  }

  // Space velocity & residence time metrics
  const effectiveFeedMassFlowGPerH =
    input.feedMassFlowGPerH ??
    (input.feedDensityGPerL !== undefined
      ? v0LPerH * input.feedDensityGPerL
      : input.reactantMolarMassGPerMol !== undefined
        ? fA0MolPerH * input.reactantMolarMassGPerMol
        : undefined);

  const spaceMetrics = computeSpaceVelocities({
    reactorVolumeL,
    volumetricFlowLPerH: v0LPerH,
    catalystMassG: input.catalystMassG,
    catalystBulkDensityGPerL: input.catalystBulkDensityGPerL,
    feedMassFlowGPerH: effectiveFeedMassFlowGPerH,
    gasOperatingTempK: input.gasOperatingTempK,
    gasOperatingPressureBar: input.gasOperatingPressureBar,
    gasStandardTempK: input.gasStandardTempK,
    gasStandardPressureBar: input.gasStandardPressureBar,
  });

  // Selectivity & Space-Time Yield
  const selectivity = input.selectivity ?? 1;
  if (!Number.isFinite(selectivity) || selectivity <= 0 || selectivity > 1) {
    throw new RangeError(`selectivity must lie in (0, 1] (got ${selectivity}).`);
  }
  const stoich = input.stoichiometricRatioProductToA ?? 1;
  assertFinitePositive(stoich, "stoichiometricRatioProductToA");

  const productMolarFlowMolPerH = fA0MolPerH * conversion * selectivity * stoich;
  const molarSpaceTimeYieldMolPerLPerH = productMolarFlowMolPerH / reactorVolumeL;

  let spaceTimeYieldGPerLPerH: number | null = null;
  let catalystProductivityGPerGPerH: number | null = null;
  if (input.productMolarMassGPerMol !== undefined) {
    const styRes = computeSpaceTimeYield({
      reactorVolumeL,
      molarFlowA0MolPerH: fA0MolPerH,
      conversion,
      productMolarMassGPerMol: input.productMolarMassGPerMol,
      selectivity,
      stoichiometricRatioProductToA: stoich,
      catalystMassG: spaceMetrics.catalystMassG ?? undefined,
    });
    spaceTimeYieldGPerLPerH = styRes.spaceTimeYieldGPerLPerH;
    catalystProductivityGPerGPerH = styRes.catalystProductivityGPerGPerH;
  }

  // Reference Levenspiel PFR & single-CSTR volumes at achieved conversion
  let pfrVolumeAtConversionL: number;
  let singleCstrVolumeAtConversionL: number;
  if (conversion === 0) {
    pfrVolumeAtConversionL = 0;
    singleCstrVolumeAtConversionL = 0;
  } else if (hasRateConst) {
    const kPerS = input.rateConstant! / unitSeconds;
    const daPfr = pfrDamkohlerAtConversion(conversion, nOrder, epsilon);
    pfrVolumeAtConversionL = (daPfr / (kPerS * Math.pow(cA0, nOrder - 1))) * v0LPerS;
    singleCstrVolumeAtConversionL =
      conversion >= 1 && nOrder > 0
        ? Number.POSITIVE_INFINITY
        : (fA0MolPerS * conversion) / rateMolPerLPerS(conversion);
  } else {
    const lev = integrateLevenspiel({
      molarFlowA0: fA0MolPerS,
      rateAtConversion: rateMolPerLPerS,
      targetConversion: conversion,
    });
    pfrVolumeAtConversionL = lev.pfrVolume;
    singleCstrVolumeAtConversionL = lev.cstrVolume;
  }

  const exitVolumetricFlowLPerH = v0LPerH * (1 + epsilon * conversion);
  const exitConcentrationAMolPerL =
    conversion >= 1 ? 0 : (cA0 * (1 - conversion)) / (1 + epsilon * conversion);

  return {
    reactorType: input.reactorType,
    numTanks,
    conversion,
    damkohlerNumber,
    reactorVolumeL,
    spaceTimeS: spaceMetrics.spaceTimeS,
    spaceTimeMin: spaceMetrics.spaceTimeMin,
    spaceTimeH: spaceMetrics.spaceTimeH,
    meanResidenceTimeS,
    inletVolumetricFlowLPerH: v0LPerH,
    exitVolumetricFlowLPerH,
    molarFlowA0MolPerH: fA0MolPerH,
    exitConcentrationAMolPerL,
    productMolarFlowMolPerH,
    molarSpaceTimeYieldMolPerLPerH,
    spaceTimeYieldGPerLPerH,
    spaceVelocityOperatingPerH: spaceMetrics.spaceVelocityOperatingPerH,
    ghsvPerH: spaceMetrics.ghsvPerH,
    whsvPerH: spaceMetrics.whsvPerH,
    catalystMassG: spaceMetrics.catalystMassG,
    catalystProductivityGPerGPerH,
    stageConversions,
    levenspielSummary: {
      pfrVolumeAtConversionL,
      singleCstrVolumeAtConversionL,
      volumeRatioActualToPfr: pfrVolumeAtConversionL > 0 ? reactorVolumeL / pfrVolumeAtConversionL : 1,
    },
  };
}

/**
 * Compares PFR, single CSTR, and multiple N-CSTR cascades side-by-side at a fixed target conversion.
 */
export function compareFlowReactorsForConversion(
  input: CompareFlowReactorsInput
): CompareFlowReactorsResult {
  const counts = input.cstrSeriesCounts ?? [1, 2, 4, 8];

  const buildEntry = (reactorType: FlowReactorType, numTanks: number, label: string): ReactorComparisonEntry => {
    const sized = sizeContinuousFlowReactor({
      reactorType,
      numTanks: reactorType === "N_CSTR" ? numTanks : undefined,
      targetConversion: input.targetConversion,
      inletConcentrationMolPerL: input.inletConcentrationMolPerL,
      volumetricFlowLPerH: input.volumetricFlowLPerH,
      rateConstant: input.rateConstant,
      reactionOrder: input.reactionOrder,
      rateFn: input.rateFn,
      rateTimeUnit: input.rateTimeUnit,
      expansionFactor: input.expansionFactor,
      productMolarMassGPerMol: input.productMolarMassGPerMol,
      selectivity: input.selectivity,
      stoichiometricRatioProductToA: input.stoichiometricRatioProductToA,
    });
    return {
      label,
      reactorType,
      numTanks: sized.numTanks,
      damkohlerNumber: sized.damkohlerNumber,
      reactorVolumeL: sized.reactorVolumeL,
      spaceTimeS: sized.spaceTimeS,
      volumeRatioToPfr: sized.levenspielSummary.volumeRatioActualToPfr,
      spaceTimeYieldGPerLPerH: sized.spaceTimeYieldGPerLPerH,
    };
  };

  const pfr = buildEntry("PFR", 1, "PFR");
  const singleCstr = buildEntry("CSTR", 1, "1-CSTR");
  const cstrSeries = counts.map((n) => buildEntry("N_CSTR", n, `${n}-CSTR`));

  return {
    targetConversion: input.targetConversion,
    pfr,
    singleCstr,
    cstrSeries,
  };
}
