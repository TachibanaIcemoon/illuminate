/**
 * Deterministic Burés Variable Time Normalization Analysis (VTNA) & Blackmond
 * Reaction Progress Kinetic Analysis (RPKA) Physical-Chemistry Engine.
 *
 * Implements:
 * 1. Burés Trapezoidal Variable-Time Normalization (`computeVtnaNormalizedTimeAxis`,
 *    `computeGeneralizedVtnaTimeScale`) — *Angew. Chem. Int. Ed.* 2016, 55, 2028–2031
 *    & *Angew. Chem. Int. Ed.* 2016, 55, 16084–16087:
 *      τ_n = Σ_{i=1..n} (( [A]_i + [A]_{i-1} ) / 2)^α
 *                     · (( [B]_i + [B]_{i-1} ) / 2)^β
 *                     · (( [cat]_i + [cat]_{i-1} ) / 2)^γ · (t_i - t_{i-1})
 * 2. Derivative-Free Multi-Profile Collapse Overlap Evaluator (`evaluateVtnaCollapseOverlap`)
 *    using Fritsch–Carlson monotone piecewise cubic Hermite interpolation (PCHIP)
 *    across pairwise overlapping normalized-time windows, extracting intrinsic
 *    observed rate constant k_obs, standard error, and master-curve collapse R²
 *    without amplifying experimental noise via numerical differentiation.
 * 3. Global + Local Reaction Order Optimizer (`optimizeVtnaReactionOrders`)
 *    combining deterministic multi-resolution lattice search, multi-start bounded
 *    Nelder–Mead simplex refinement, and 1D coordinate parabolic/golden-section
 *    polishing for (α, β, γ) plus canonical half-integer mechanism ranking.
 * 4. Blackmond RPKA "Same-Excess" Diagnostic Engine (`analyzeRpkaSameExcess`)
 *    & Savitzky–Golay Graphical Rate Profile (`computeRpkaGraphicalRateProfile`) —
 *    *Angew. Chem. Int. Ed.* 2005, 44, 4302–4320 — diagnosing catalyst robustness,
 *    catalyst deactivation, product inhibition (with optional product-spiked run
 *    disambiguation), and catalyst activation / autocatalysis.
 */

/** Minimum safe concentration floor (in M) used only when raising near-zero depleted species to negative reaction orders. */
export const DEFAULT_CONCENTRATION_FLOOR_M = 1e-9;

/** Canonical physical-organic reaction orders tested for mechanistic hypothesis ranking. */
export const CANONICAL_REACTION_ORDERS: readonly number[] = [
  -1, -0.5, 0, 0.5, 1, 1.5, 2,
] as const;

/** Stoichiometric coefficients for ν_A A + ν_B B —(cat)→ ν_P P. */
export interface ReactionStoichiometry {
  /** Stoichiometric coefficient ν_A of limiting/reference substrate A (default: 1). */
  readonly nuA?: number;
  /** Stoichiometric coefficient ν_B of co-substrate B (default: 1). */
  readonly nuB?: number;
  /** Stoichiometric coefficient ν_P of monitored product P (default: 1). */
  readonly nuP?: number;
}

/** Partial reaction orders (α, β, γ) for r = k_obs · [A]^α · [B]^β · [cat]^γ. */
export interface VtnaReactionOrders {
  /** Reaction order α in substrate A. */
  readonly alpha: number;
  /** Reaction order β in co-substrate B (0 when single-substrate or zero-order). */
  readonly beta: number;
  /** Reaction order γ in catalyst (e.g., 1 for monomer, 0.5 for off-cycle dimer resting state). */
  readonly gamma: number;
}

/** Single kinetic concentration-time experiment for VTNA or RPKA analysis. */
export interface VtnaKineticRunInput {
  /** Human-readable experiment identifier (e.g., "Run 1 (std)", "Run 2 (0.5x [cat])"). */
  readonly runId?: string;
  /** Strictly increasing reaction sampling times t_0 < t_1 < ... < t_{N-1} (in s, min, or h). */
  readonly time: readonly number[];
  /** Measured substrate [A](t_i) in M. Either `substrateAM` or `productPM` must be provided. */
  readonly substrateAM?: readonly number[];
  /** Measured co-substrate [B](t_i) in M. If omitted and `initialBM` is set, reconstructed by mass balance. */
  readonly substrateBM?: readonly number[];
  /** Measured product [P](t_i) in M. If omitted, reconstructed from [A]_0 - [A](t_i) via stoichiometry. */
  readonly productPM?: readonly number[];
  /** Time-resolved active catalyst profile [cat](t_i) in M (Burés 2016 time-dependent catalyst VTNA). */
  readonly catProfileM?: readonly number[];
  /** Initial substrate concentration [A]_0 in M (required when reconstructing [A](t) from `productPM`). */
  readonly initialAM?: number;
  /** Initial co-substrate concentration [B]_0 in M (optional; omit for single-substrate reactions). */
  readonly initialBM?: number;
  /** Constant total catalyst loading [cat]_0 in M (used when `catProfileM` is not provided). */
  readonly initialCatM?: number;
  /** Initial product concentration [P]_0 in M (default: 0, or `productPM[0]` when `productPM` is supplied). */
  readonly initialPM?: number;
  /** Reaction stoichiometry ν_A A + ν_B B -> ν_P P (defaults to 1 : 1 : 1). */
  readonly stoichiometry?: ReactionStoichiometry;
}

/** Input for single-profile Burés variable-time normalization. */
export interface VtnaSingleProfileInput extends VtnaKineticRunInput {
  /** Trial reaction orders (α, β, γ). */
  readonly orders: Partial<VtnaReactionOrders>;
  /** Positive floor in M applied when raising depleted zero concentrations to negative exponents. */
  readonly concentrationFloorM?: number;
}

/** Single normalized data point on a VTNA trajectory. */
export interface VtnaNormalizedPoint {
  /** Raw experimental clock time t_i. */
  readonly time: number;
  /** Burés normalized time coordinate τ_i = Σ ([A]_mid)^α ([B]_mid)^β ([cat]_mid)^γ Δt. */
  readonly normalizedTimeTau: number;
  /** Substrate A concentration [A](t_i) in M. */
  readonly substrateAM: number;
  /** Co-substrate B concentration [B](t_i) in M (`undefined` when single-substrate). */
  readonly substrateBM: number | undefined;
  /** Active catalyst concentration [cat](t_i) in M (`undefined` when uncatalyzed / omitted). */
  readonly catM: number | undefined;
  /** Product concentration [P](t_i) in M. */
  readonly productPM: number;
  /** Product formed Δ[P](t_i) = [P](t_i) - [P](t_0) in M. */
  readonly deltaProductPM: number;
  /** Molar extent of reaction per unit volume ξ(t_i) = ([A](t_0) - [A](t_i)) / ν_A in M. */
  readonly extentM: number;
  /** Fractional conversion of substrate A: X_A(t_i) = ([A](t_0) - [A](t_i)) / [A](t_0). */
  readonly conversionA: number;
}

/** Normalized kinetic trajectory produced by `computeVtnaNormalizedTimeAxis`. */
export interface VtnaNormalizedProfileResult {
  readonly runId: string;
  readonly orders: VtnaReactionOrders;
  readonly stoichiometry: Required<ReactionStoichiometry>;
  readonly initialAM: number;
  readonly initialBM: number | undefined;
  readonly initialCatM: number | undefined;
  readonly initialPM: number;
  /** RPKA excess parameter e = [B]_0 - (ν_B / ν_A) [A]_0 in M (`undefined` if [B] absent). */
  readonly excessM: number | undefined;
  readonly points: readonly VtnaNormalizedPoint[];
}

/** Arbitrary multi-species series for generalized N-component VTNA normalization. */
export interface GeneralizedVtnaSpeciesTerm {
  readonly name: string;
  /** Either a scalar constant concentration (M) or a time-resolved array matching `time.length`. */
  readonly concentrationM: number | readonly number[];
  readonly order: number;
}

/** Which vertical reaction-progress coordinate to evaluate for multi-profile collapse. */
export type VtnaOverlayAxis = "deltaProduct" | "extent" | "product" | "substrateA" | "conversion";

/** Options controlling VTNA multi-profile collapse overlap evaluation. */
export interface VtnaEvaluationOptions {
  /**
   * Vertical response axis compared across runs on the normalized time axis τ:
   * - `"extent"` (default): molar reaction extent ξ(t) = Δ[P]/ν_P = Δ[A]/ν_A, which starts at 0
   *   for every run and collapses all runs with different [A]_0, [B]_0, [cat]_0, and [P]_0.
   * - `"deltaProduct"`: Δ[P](t) = [P](t) - [P](t_0) = ν_P · ξ(t).
   * - `"product"`: raw [P](t).
   * - `"substrateA"`: raw [A](t) (appropriate only when all compared runs share identical [A]_0).
   * - `"conversion"`: fractional conversion X_A(t).
   */
  readonly overlayAxis?: VtnaOverlayAxis;
  /** Number of quadrature nodes per pairwise overlap window [0, min(τ_a,max, τ_b,max)] (default: 65). */
  readonly quadraturePoints?: number;
  /** Positive concentration floor (M) for negative reaction orders near 100% conversion (default: 1e-9). */
  readonly concentrationFloorM?: number;
  /** Optional shared reaction stoichiometry override applied when individual runs omit `stoichiometry`. */
  readonly stoichiometry?: ReactionStoichiometry;
}

/** Pairwise collapse metric between two normalized kinetic profiles on their shared τ interval. */
export interface VtnaPairwiseOverlap {
  readonly runIdA: string;
  readonly runIdB: string;
  readonly overlapTauMax: number;
  readonly rSquared: number;
  readonly rmse: number;
  readonly meanSignedDiff: number;
}

/** Full multi-profile VTNA collapse evaluation for a specific (α, β, γ) tuple. */
export interface VtnaCollapseEvaluation {
  readonly orders: VtnaReactionOrders;
  readonly overlayAxis: VtnaOverlayAxis;
  /** Mean pairwise multi-profile collapse R² across all C(M, 2) run pairs (1.0 = exact overlay). */
  readonly collapseRSquared: number;
  /** Variance-pooled multi-profile collapse R² across all C(M, 2) run pairs. */
  readonly pooledCollapseRSquared: number;
  /** Root-mean-square pairwise overlay discrepancy across all pairs (in units of `overlayAxis`). */
  readonly collapseRmse: number;
  /** Intrinsic observed rate constant k_obs estimated from ξ(τ) = k_obs · τ via through-origin OLS. */
  readonly observedRateConstant: number;
  /** Standard error of k_obs across all pooled post-t_0 points. */
  readonly observedRateConstantStdErr: number;
  /** Global centered R² of the pooled linear master relation ξ = k_obs · τ. */
  readonly masterLinearRSquared: number;
  /** Per-run individual rate constants k_{obs,m} and relative standard deviation (%). */
  readonly perRunRateConstants: readonly { readonly runId: string; readonly rateConstant: number }[];
  readonly rateConstantRsdPercent: number;
  readonly pairwiseOverlaps: readonly VtnaPairwiseOverlap[];
  readonly normalizedRuns: readonly VtnaNormalizedProfileResult[];
}

/** Bounds and fixed-parameter constraints for VTNA order optimization. */
export interface VtnaOptimizationOptions extends VtnaEvaluationOptions {
  /** Lock any subset of reaction orders (e.g., `{ beta: 0 }` or `{ alpha: 0, beta: 0 }` for 1D catalyst VTNA). */
  readonly fixedOrders?: Partial<VtnaReactionOrders>;
  /** Search interval [min, max] for free reaction orders (default: `[-1.5, 3.0]`). */
  readonly orderBounds?: {
    readonly min?: number;
    readonly max?: number;
  };
  /** Custom candidate canonical orders for mechanistic ranking (defaults to `CANONICAL_REACTION_ORDERS`). */
  readonly canonicalCandidates?: readonly number[];
  /** Maximum number of top ranked canonical order tuples returned (default: 8). */
  readonly maxRankedCandidates?: number;
}

/** Ranked canonical reaction-order hypothesis (e.g., monomer γ=1 vs dimer resting state γ=0.5). */
export interface VtnaRankedCandidate {
  readonly orders: VtnaReactionOrders;
  readonly collapseRSquared: number;
  readonly collapseRmse: number;
  readonly masterLinearRSquared: number;
  readonly observedRateConstant: number;
}

/** Experimental design identifiability report for (α, β, γ). */
export interface VtnaIdentifiabilityReport {
  readonly hasSubstrateB: boolean;
  readonly hasCatalyst: boolean;
  readonly alphaFree: boolean;
  readonly betaFree: boolean;
  readonly gammaFree: boolean;
  readonly initialAVariedAcrossRuns: boolean;
  readonly initialBVariedAcrossRuns: boolean;
  readonly catalystVariedAcrossRunsOrTime: boolean;
  readonly warnings: readonly string[];
}

/** Result of `optimizeVtnaReactionOrders`. */
export interface VtnaOptimizationResult {
  /** Continuous globally + locally optimized reaction orders (α̂, β̂, γ̂). */
  readonly optimalOrders: VtnaReactionOrders;
  /** Best canonical half-integer chemical reaction orders from the candidate lattice. */
  readonly canonicalOrders: VtnaReactionOrders;
  /** Multi-profile collapse R² achieved at `optimalOrders`. */
  readonly collapseRSquared: number;
  /** Multi-profile collapse R² achieved at `canonicalOrders`. */
  readonly canonicalCollapseRSquared: number;
  /** Intrinsic observed rate constant k_obs at `optimalOrders`. */
  readonly observedRateConstant: number;
  /** Standard error of k_obs at `optimalOrders`. */
  readonly observedRateConstantStdErr: number;
  readonly optimalEvaluation: VtnaCollapseEvaluation;
  readonly canonicalEvaluation: VtnaCollapseEvaluation;
  readonly candidateRanking: readonly VtnaRankedCandidate[];
  readonly identifiability: VtnaIdentifiabilityReport;
  readonly objectiveEvaluations: number;
}

/** Mechanistic diagnosis produced by Blackmond's RPKA "Same-Excess" protocol. */
export type RpkaSameExcessDiagnosis =
  | "catalyst_robust_no_product_effect"
  | "catalyst_deactivation_or_product_inhibition"
  | "catalyst_deactivation"
  | "product_inhibition"
  | "catalyst_activation_or_autocatalysis";

/** Input for Blackmond's RPKA "Same-Excess" protocol (`e = [B]_0 - (ν_B / ν_A)[A]_0`). */
export interface RpkaSameExcessInput {
  /** Experiment 1 (typically higher initial [A]_0 and [B]_0 with excess e). */
  readonly run1: VtnaKineticRunInput;
  /** Experiment 2 (different initial [A]_0 and [B]_0 sharing the SAME excess e). */
  readonly run2: VtnaKineticRunInput;
  /**
   * Optional 3rd product-spiked disambiguation experiment run at the lower [A]_0, [B]_0
   * with initial added product [P]_0 ≈ (ν_P / ν_A)([A]_{0,high} - [A]_{0,low}).
   */
  readonly productSpikedRun?: VtnaKineticRunInput;
  /** Known or VTNA-determined catalyst order γ used if [cat]_0 differs slightly between runs (default: 1). */
  readonly catalystOrderGamma?: number;
  /** Maximum permitted discrepancy |e_1 - e_2| in M to qualify as a valid same-excess pair (default: 0.015 M). */
  readonly excessToleranceM?: number;
  /** Minimum overlay R² required to classify profiles as overlaid / kinetically invariant (default: 0.985). */
  readonly overlayRSquaredThreshold?: number;
  readonly stoichiometry?: ReactionStoichiometry;
}

/** Quantitative and mechanistic result of Blackmond's RPKA "Same-Excess" analysis. */
export interface RpkaSameExcessResult {
  readonly highInitialARunId: string;
  readonly lowInitialARunId: string;
  /** Excess e_high = [B]_{0,high} - (ν_B / ν_A)[A]_{0,high} in M. */
  readonly excessHighRunM: number;
  /** Excess e_low = [B]_{0,low} - (ν_B / ν_A)[A]_{0,low} in M. */
  readonly excessLowRunM: number;
  /** Catalyst turnovers already completed by `highInitialARun` when its [A](t) reaches `[A]_{0,low}`. */
  readonly preMatchTurnovers: number | undefined;
  /** Product concentration [P] accumulated in `highInitialARun` at the concentration-match point (in M). */
  readonly productAccumulatedAtMatchM: number;
  /** Interpolated time shift t_shift on the (catalyst-normalized) time axis of `highInitialARun` where [A] = [A]_{0,low}. */
  readonly timeShiftAtMatch: number;
  /** Time-shifted substrate [A] profile overlay R² between aged `highInitialARun` and fresh `lowInitialARun`. */
  readonly overlayRSquared: number;
  /** Root-mean-square [A] difference (M) across the time-shifted overlap window. */
  readonly overlayRmseM: number;
  /**
   * Mean signed difference mean([A]_aged(t_shift + Δt) - [A]_fresh(Δt)) in M:
   * - `> 0`: aged run retains higher unreacted [A] -> slower rate (catalyst deactivation or product inhibition)
   * - `< 0`: aged run consumes [A] faster -> rate acceleration (catalyst activation or autocatalysis)
   * - `≈ 0`: identical intrinsic rate throughout turnovers
   */
  readonly meanSignedSubstrateDiffM: number;
  /** Overlay R² between product-spiked run and time-shifted aged run (`undefined` if `productSpikedRun` omitted). */
  readonly spikedVsAgedOverlayRSquared: number | undefined;
  /** Overlay R² between product-spiked run and fresh low-[A]_0 run (`undefined` if `productSpikedRun` omitted). */
  readonly spikedVsFreshOverlayRSquared: number | undefined;
  readonly diagnosis: RpkaSameExcessDiagnosis;
  readonly summary: string;
}

/** Options for RPKA differential graphical rate profile calculation. */
export interface RpkaGraphicalRateOptions {
  /** Odd window width (number of points >= 3) for local quadratic Savitzky–Golay fit (default: 5). */
  readonly windowSize?: number;
  /** Catalyst order γ for normalizing `rate / [cat]^γ` (default: 1, yielding turnover frequency TOF when γ = 1). */
  readonly catalystOrderGamma?: number;
  readonly stoichiometry?: ReactionStoichiometry;
}

/** Single point on an RPKA graphical rate curve (rate & TOF vs [A] or [B]). */
export interface RpkaGraphicalRatePoint {
  readonly time: number;
  readonly substrateAM: number;
  readonly substrateBM: number | undefined;
  readonly productPM: number;
  readonly conversionA: number;
  /** Instantaneous reaction rate r(t) = -(1/ν_A) d[A]/dt in M / time-unit. */
  readonly rateMPerTime: number;
  /** Catalyst-normalized rate r(t) / [cat](t)^γ (equals TOF in time-unit⁻¹ when γ = 1). */
  readonly normalizedRateOverCat: number | undefined;
}

/** Result of `computeRpkaGraphicalRateProfile`. */
export interface RpkaGraphicalRateResult {
  readonly runId: string;
  readonly excessM: number | undefined;
  readonly windowSize: number;
  readonly points: readonly RpkaGraphicalRatePoint[];
}

interface NormalizedRunData {
  readonly runId: string;
  readonly time: readonly number[];
  readonly substrateAM: readonly number[];
  readonly substrateBM: readonly number[] | undefined;
  readonly catM: readonly number[] | undefined;
  readonly productPM: readonly number[];
  readonly initialAM: number;
  readonly initialBM: number | undefined;
  readonly initialCatM: number | undefined;
  readonly initialPM: number;
  readonly stoichiometry: Required<ReactionStoichiometry>;
  readonly excessM: number | undefined;
}

interface PchipSpline {
  readonly x: readonly number[];
  readonly y: readonly number[];
  readonly d: readonly number[];
  readonly xMin: number;
  readonly xMax: number;
}

function assertFiniteNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number (received ${String(value)}).`);
  }
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${label} must be a finite positive number > 0 (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${label} must be a finite non-negative number >= 0 (received ${String(value)}).`,
    );
  }
}

function resolveStoichiometry(
  runStoich?: ReactionStoichiometry,
  fallbackStoich?: ReactionStoichiometry,
): Required<ReactionStoichiometry> {
  const nuA = runStoich?.nuA ?? fallbackStoich?.nuA ?? 1;
  const nuB = runStoich?.nuB ?? fallbackStoich?.nuB ?? 1;
  const nuP = runStoich?.nuP ?? fallbackStoich?.nuP ?? 1;
  assertPositiveFinite(nuA, "stoichiometry.nuA");
  assertPositiveFinite(nuB, "stoichiometry.nuB");
  assertPositiveFinite(nuP, "stoichiometry.nuP");
  return { nuA, nuB, nuP };
}

function safeConcentrationPower(
  concentrationMidM: number,
  exponent: number,
  floorM: number,
): number {
  if (exponent === 0) {
    return 1;
  }
  if (concentrationMidM <= 0) {
    if (exponent > 0) {
      return 0;
    }
    return Math.pow(floorM, exponent);
  }
  if (exponent < 0 && concentrationMidM < floorM) {
    return Math.pow(floorM, exponent);
  }
  if (exponent === 1) {
    return concentrationMidM;
  }
  if (exponent === 2) {
    return concentrationMidM * concentrationMidM;
  }
  if (exponent === 0.5) {
    return Math.sqrt(concentrationMidM);
  }
  return Math.pow(concentrationMidM, exponent);
}

/**
 * Validates and stoichiometrically completes all concentration traces of a kinetic run.
 */
function prepareRunData(
  run: VtnaKineticRunInput,
  index: number,
  fallbackStoich?: ReactionStoichiometry,
): NormalizedRunData {
  const runId = run.runId?.trim() ? run.runId.trim() : `Run-${index + 1}`;
  const n = run.time.length;
  if (n < 3) {
    throw new RangeError(`${runId}: kinetic profile requires at least 3 time points (received ${n}).`);
  }

  for (let i = 0; i < n; i++) {
    const t = run.time[i]!;
    assertFiniteNumber(t, `${runId}.time[${i}]`);
    if (i > 0 && !(t > run.time[i - 1]!)) {
      throw new RangeError(
        `${runId}.time must be strictly increasing (time[${i - 1}]=${run.time[i - 1]}, time[${i}]=${t}).`,
      );
    }
  }

  const stoich = resolveStoichiometry(run.stoichiometry, fallbackStoich);

  if (run.substrateAM === undefined && run.productPM === undefined) {
    throw new RangeError(`${runId}: either substrateAM or productPM concentration array must be provided.`);
  }
  if (run.substrateAM !== undefined && run.substrateAM.length !== n) {
    throw new RangeError(
      `${runId}: substrateAM length (${run.substrateAM.length}) must equal time length (${n}).`,
    );
  }
  if (run.productPM !== undefined && run.productPM.length !== n) {
    throw new RangeError(
      `${runId}: productPM length (${run.productPM.length}) must equal time length (${n}).`,
    );
  }
  if (run.substrateBM !== undefined && run.substrateBM.length !== n) {
    throw new RangeError(
      `${runId}: substrateBM length (${run.substrateBM.length}) must equal time length (${n}).`,
    );
  }
  if (run.catProfileM !== undefined && run.catProfileM.length !== n) {
    throw new RangeError(
      `${runId}: catProfileM length (${run.catProfileM.length}) must equal time length (${n}).`,
    );
  }

  let initialPM: number;
  if (run.initialPM !== undefined) {
    assertNonNegativeFinite(run.initialPM, `${runId}.initialPM`);
    initialPM = run.initialPM;
  } else if (run.productPM !== undefined) {
    assertNonNegativeFinite(run.productPM[0]!, `${runId}.productPM[0]`);
    initialPM = run.productPM[0]!;
  } else {
    initialPM = 0;
  }

  let initialAM: number;
  if (run.initialAM !== undefined) {
    assertPositiveFinite(run.initialAM, `${runId}.initialAM`);
    initialAM = run.initialAM;
  } else if (run.substrateAM !== undefined) {
    assertPositiveFinite(run.substrateAM[0]!, `${runId}.substrateAM[0]`);
    initialAM = run.substrateAM[0]!;
  } else {
    throw new RangeError(
      `${runId}: initialAM (> 0 M) is required when reconstructing [A](t) from productPM.`,
    );
  }

  const substrateAM = new Array<number>(n);
  const productPM = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    if (run.substrateAM !== undefined) {
      const aVal = run.substrateAM[i]!;
      assertNonNegativeFinite(aVal, `${runId}.substrateAM[${i}]`);
      substrateAM[i] = aVal;
    } else {
      const pVal = run.productPM![i]!;
      assertNonNegativeFinite(pVal, `${runId}.productPM[${i}]`);
      const deltaP = pVal - initialPM;
      const reconstructedA = initialAM - (stoich.nuA / stoich.nuP) * deltaP;
      if (reconstructedA < -1e-6 * initialAM) {
        throw new RangeError(
          `${runId}: productPM[${i}] (${pVal} M) exceeds stoichiometric limit from initialAM (${initialAM} M).`,
        );
      }
      substrateAM[i] = Math.max(0, reconstructedA);
    }

    if (run.productPM !== undefined) {
      const pVal = run.productPM[i]!;
      assertNonNegativeFinite(pVal, `${runId}.productPM[${i}]`);
      productPM[i] = pVal;
    } else {
      const consumedA = initialAM - substrateAM[i]!;
      productPM[i] = Math.max(0, initialPM + (stoich.nuP / stoich.nuA) * consumedA);
    }
  }

  const aStart = substrateAM[0]!;
  let initialBM: number | undefined;
  let substrateBM: number[] | undefined;

  if (run.substrateBM !== undefined) {
    substrateBM = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const bVal = run.substrateBM[i]!;
      assertNonNegativeFinite(bVal, `${runId}.substrateBM[${i}]`);
      substrateBM[i] = bVal;
    }
    initialBM = run.initialBM ?? substrateBM[0]!;
    assertNonNegativeFinite(initialBM, `${runId}.initialBM`);
  } else if (run.initialBM !== undefined) {
    assertNonNegativeFinite(run.initialBM, `${runId}.initialBM`);
    initialBM = run.initialBM;
    substrateBM = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const consumedA = aStart - substrateAM[i]!;
      const bVal = initialBM - (stoich.nuB / stoich.nuA) * consumedA;
      if (bVal < -1e-6 * Math.max(initialBM, aStart)) {
        throw new RangeError(
          `${runId}: stoichiometric [B](t_${i}) became negative (${bVal} M); check initialBM and stoichiometry.`,
        );
      }
      substrateBM[i] = Math.max(0, bVal);
    }
  }

  let initialCatM: number | undefined;
  let catM: number[] | undefined;
  if (run.catProfileM !== undefined) {
    catM = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const cVal = run.catProfileM[i]!;
      assertNonNegativeFinite(cVal, `${runId}.catProfileM[${i}]`);
      catM[i] = cVal;
    }
    initialCatM = run.initialCatM ?? catM[0]!;
    assertNonNegativeFinite(initialCatM, `${runId}.initialCatM`);
  } else if (run.initialCatM !== undefined) {
    assertPositiveFinite(run.initialCatM, `${runId}.initialCatM`);
    initialCatM = run.initialCatM;
    catM = new Array<number>(n).fill(initialCatM);
  }

  const excessM =
    initialBM !== undefined ? initialBM - (stoich.nuB / stoich.nuA) * aStart : undefined;

  return {
    runId,
    time: run.time,
    substrateAM,
    substrateBM,
    catM,
    productPM,
    initialAM: aStart,
    initialBM,
    initialCatM,
    initialPM: productPM[0]!,
    stoichiometry: stoich,
    excessM,
  };
}

function buildNormalizedProfileFromPrepared(
  prepared: NormalizedRunData,
  orders: VtnaReactionOrders,
  floorM: number,
): VtnaNormalizedProfileResult {
  const n = prepared.time.length;
  const points = new Array<VtnaNormalizedPoint>(n);
  let tau = 0;
  const a0 = prepared.substrateAM[0]!;
  const p0 = prepared.productPM[0]!;
  const invNuA = 1 / prepared.stoichiometry.nuA;

  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const dt = prepared.time[i]! - prepared.time[i - 1]!;
      const aMid = 0.5 * (prepared.substrateAM[i]! + prepared.substrateAM[i - 1]!);
      let integrand = safeConcentrationPower(aMid, orders.alpha, floorM);

      if (prepared.substrateBM !== undefined && orders.beta !== 0) {
        const bMid = 0.5 * (prepared.substrateBM[i]! + prepared.substrateBM[i - 1]!);
        integrand *= safeConcentrationPower(bMid, orders.beta, floorM);
      }

      if (prepared.catM !== undefined && orders.gamma !== 0) {
        const catMid = 0.5 * (prepared.catM[i]! + prepared.catM[i - 1]!);
        integrand *= safeConcentrationPower(catMid, orders.gamma, floorM);
      }

      tau += integrand * dt;
    }

    const aCur = prepared.substrateAM[i]!;
    const pCur = prepared.productPM[i]!;
    const deltaP = pCur - p0;
    const extentM =
      prepared.substrateAM !== undefined
        ? (a0 - aCur) * invNuA
        : deltaP / prepared.stoichiometry.nuP;
    const conversionA = a0 > 0 ? (a0 - aCur) / a0 : 0;

    points[i] = {
      time: prepared.time[i]!,
      normalizedTimeTau: tau,
      substrateAM: aCur,
      substrateBM: prepared.substrateBM?.[i],
      catM: prepared.catM?.[i],
      productPM: pCur,
      deltaProductPM: deltaP,
      extentM,
      conversionA,
    };
  }

  return {
    runId: prepared.runId,
    orders,
    stoichiometry: prepared.stoichiometry,
    initialAM: prepared.initialAM,
    initialBM: prepared.initialBM,
    initialCatM: prepared.initialCatM,
    initialPM: prepared.initialPM,
    excessM: prepared.excessM,
    points,
  };
}

/**
 * Computes Jordi Burés's trapezoidal Variable Time Normalization Analysis (VTNA)
 * normalized time axis τ_n = Σ_{i=1..n} ([A]_mid)^α ([B]_mid)^β ([cat]_mid)^γ Δt_i
 * for a single kinetic run.
 */
export function computeVtnaNormalizedTimeAxis(
  input: VtnaSingleProfileInput,
): VtnaNormalizedProfileResult {
  const alpha = input.orders.alpha ?? 1;
  const beta = input.orders.beta ?? 0;
  const gamma = input.orders.gamma ?? 0;
  assertFiniteNumber(alpha, "orders.alpha");
  assertFiniteNumber(beta, "orders.beta");
  assertFiniteNumber(gamma, "orders.gamma");

  const floorM = input.concentrationFloorM ?? DEFAULT_CONCENTRATION_FLOOR_M;
  assertPositiveFinite(floorM, "concentrationFloorM");

  const prepared = prepareRunData(input, 0);
  return buildNormalizedProfileFromPrepared(prepared, { alpha, beta, gamma }, floorM);
}

/**
 * Generalized N-species Burés time-scale integrator:
 *   τ_n = Σ_{i=1..n} ( Π_{k=1..K} ((C_{k,i} + C_{k,i-1}) / 2)^{order_k} ) · (t_i - t_{i-1})
 * Supports reactions with arbitrary ligands, additives, bases, or inhibitors.
 */
export function computeGeneralizedVtnaTimeScale(
  time: readonly number[],
  speciesTerms: readonly GeneralizedVtnaSpeciesTerm[],
  concentrationFloorM = DEFAULT_CONCENTRATION_FLOOR_M,
): readonly number[] {
  const n = time.length;
  if (n < 2) {
    throw new RangeError(`time array must contain at least 2 points (received ${n}).`);
  }
  assertPositiveFinite(concentrationFloorM, "concentrationFloorM");

  for (let i = 0; i < n; i++) {
    assertFiniteNumber(time[i]!, `time[${i}]`);
    if (i > 0 && !(time[i]! > time[i - 1]!)) {
      throw new RangeError(`time must be strictly increasing at index ${i}.`);
    }
  }

  for (const term of speciesTerms) {
    assertFiniteNumber(term.order, `species(${term.name}).order`);
    if (typeof term.concentrationM === "number") {
      assertNonNegativeFinite(term.concentrationM, `species(${term.name}).concentrationM`);
    } else {
      if (term.concentrationM.length !== n) {
        throw new RangeError(
          `species(${term.name}).concentrationM length (${term.concentrationM.length}) must equal time length (${n}).`,
        );
      }
      for (let i = 0; i < n; i++) {
        assertNonNegativeFinite(
          term.concentrationM[i]!,
          `species(${term.name}).concentrationM[${i}]`,
        );
      }
    }
  }

  const tau = new Array<number>(n);
  tau[0] = 0;
  let acc = 0;

  for (let i = 1; i < n; i++) {
    const dt = time[i]! - time[i - 1]!;
    let prod = 1;
    for (const term of speciesTerms) {
      if (term.order === 0) {
        continue;
      }
      const mid =
        typeof term.concentrationM === "number"
          ? term.concentrationM
          : 0.5 * (term.concentrationM[i]! + term.concentrationM[i - 1]!);
      prod *= safeConcentrationPower(mid, term.order, concentrationFloorM);
    }
    acc += prod * dt;
    tau[i] = acc;
  }

  return tau;
}

/**
 * Builds a Fritsch–Carlson monotone piecewise cubic Hermite interpolating spline (PCHIP).
 * Collapses duplicate x knots (e.g. post-completion plateaus where Δτ = 0) before fitting.
 */
function buildMonotonePchipSpline(
  rawX: readonly number[],
  rawY: readonly number[],
): PchipSpline {
  const x: number[] = [];
  const y: number[] = [];

  let idx = 0;
  while (idx < rawX.length) {
    const xCur = rawX[idx]!;
    let ySum = rawY[idx]!;
    let count = 1;
    while (idx + 1 < rawX.length && Math.abs(rawX[idx + 1]! - xCur) <= 1e-15) {
      idx++;
      ySum += rawY[idx]!;
      count++;
    }
    x.push(xCur);
    y.push(ySum / count);
    idx++;
  }

  const kLen = x.length;
  if (kLen === 1) {
    return { x, y, d: [0], xMin: x[0]!, xMax: x[0]! };
  }
  if (kLen === 2) {
    const slope = (y[1]! - y[0]!) / (x[1]! - x[0]!);
    return { x, y, d: [slope, slope], xMin: x[0]!, xMax: x[1]! };
  }

  const m = kLen - 1;
  const h = new Array<number>(m);
  const delta = new Array<number>(m);
  for (let k = 0; k < m; k++) {
    const hk = x[k + 1]! - x[k]!;
    h[k] = hk;
    delta[k] = (y[k + 1]! - y[k]!) / hk;
  }

  const d = new Array<number>(kLen);

  for (let k = 1; k < m; k++) {
    const dPrev = delta[k - 1]!;
    const dNext = delta[k]!;
    if (dPrev === 0 || dNext === 0 || Math.sign(dPrev) !== Math.sign(dNext)) {
      d[k] = 0;
    } else {
      const w1 = 2 * h[k]! + h[k - 1]!;
      const w2 = h[k]! + 2 * h[k - 1]!;
      d[k] = (w1 + w2) / (w1 / dPrev + w2 / dNext);
    }
  }

  const h0 = h[0]!;
  const h1 = h[1]!;
  let d0 = ((2 * h0 + h1) * delta[0]! - h0 * delta[1]!) / (h0 + h1);
  if (Math.sign(d0) !== Math.sign(delta[0]!)) {
    d0 = 0;
  } else if (Math.sign(delta[0]!) !== Math.sign(delta[1]!) && Math.abs(d0) > Math.abs(3 * delta[0]!)) {
    d0 = 3 * delta[0]!;
  }
  d[0] = d0;

  const hm1 = h[m - 1]!;
  const hm2 = h[m - 2]!;
  let dEnd = ((2 * hm1 + hm2) * delta[m - 1]! - hm1 * delta[m - 2]!) / (hm1 + hm2);
  if (Math.sign(dEnd) !== Math.sign(delta[m - 1]!)) {
    dEnd = 0;
  } else if (
    Math.sign(delta[m - 1]!) !== Math.sign(delta[m - 2]!) &&
    Math.abs(dEnd) > Math.abs(3 * delta[m - 1]!)
  ) {
    dEnd = 3 * delta[m - 1]!;
  }
  d[m] = dEnd;

  return { x, y, d, xMin: x[0]!, xMax: x[m]! };
}

function evaluatePchipOnAscendingGrid(
  spline: PchipSpline,
  grid: readonly number[],
): number[] {
  const out = new Array<number>(grid.length);
  const { x, y, d } = spline;
  if (x.length === 1) {
    out.fill(y[0]!);
    return out;
  }

  let seg = 0;
  const maxSeg = x.length - 2;

  for (let q = 0; q < grid.length; q++) {
    const uRaw = grid[q]!;
    const u = Math.min(Math.max(uRaw, spline.xMin), spline.xMax);
    while (seg < maxSeg && u > x[seg + 1]!) {
      seg++;
    }
    const xk = x[seg]!;
    const hk = x[seg + 1]! - xk;
    if (hk <= 0) {
      out[q] = y[seg]!;
      continue;
    }
    const s = (u - xk) / hk;
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    out[q] = h00 * y[seg]! + h10 * hk * d[seg]! + h01 * y[seg + 1]! + h11 * hk * d[seg + 1]!;
  }

  return out;
}

function extractOverlayValue(point: VtnaNormalizedPoint, axis: VtnaOverlayAxis): number {
  switch (axis) {
    case "extent":
      return point.extentM;
    case "deltaProduct":
      return point.deltaProductPM;
    case "product":
      return point.productPM;
    case "substrateA":
      return point.substrateAM;
    case "conversion":
      return point.conversionA;
  }
}

function evaluatePreparedVtnaCollapse(
  preparedRuns: readonly NormalizedRunData[],
  orders: VtnaReactionOrders,
  overlayAxis: VtnaOverlayAxis,
  quadraturePoints: number,
  floorM: number,
): VtnaCollapseEvaluation {
  const mCount = preparedRuns.length;
  const normalizedRuns = preparedRuns.map((pr) =>
    buildNormalizedProfileFromPrepared(pr, orders, floorM),
  );

  const splines = normalizedRuns.map((nr) => {
    const tauArr = nr.points.map((p) => p.normalizedTimeTau);
    const yArr = nr.points.map((p) => extractOverlayValue(p, overlayAxis));
    return buildMonotonePchipSpline(tauArr, yArr);
  });

  const pairwiseOverlaps: VtnaPairwiseOverlap[] = [];
  let sumPairRSquared = 0;
  let sumPairMse = 0;
  let sumPairVar = 0;
  let pairCount = 0;

  const grid = new Array<number>(quadraturePoints);

  for (let a = 0; a < mCount; a++) {
    const splineA = splines[a]!;
    for (let b = a + 1; b < mCount; b++) {
      const splineB = splines[b]!;
      const overlapTauMax = Math.min(splineA.xMax, splineB.xMax);
      pairCount++;

      if (!(overlapTauMax > 0)) {
        pairwiseOverlaps.push({
          runIdA: normalizedRuns[a]!.runId,
          runIdB: normalizedRuns[b]!.runId,
          overlapTauMax: 0,
          rSquared: -1,
          rmse: Number.POSITIVE_INFINITY,
          meanSignedDiff: 0,
        });
        sumPairRSquared += -1;
        continue;
      }

      const step = overlapTauMax / (quadraturePoints - 1);
      for (let q = 0; q < quadraturePoints; q++) {
        grid[q] = q === quadraturePoints - 1 ? overlapTauMax : q * step;
      }

      const yA = evaluatePchipOnAscendingGrid(splineA, grid);
      const yB = evaluatePchipOnAscendingGrid(splineB, grid);

      let sumAll = 0;
      let sumSqDiff = 0;
      let sumSignedDiff = 0;

      for (let q = 0; q < quadraturePoints; q++) {
        const va = yA[q]!;
        const vb = yB[q]!;
        const diff = va - vb;
        sumAll += va + vb;
        sumSqDiff += diff * diff;
        sumSignedDiff += diff;
      }

      const meanAll = sumAll / (2 * quadraturePoints);
      let ssTot = 0;
      for (let q = 0; q < quadraturePoints; q++) {
        const da = yA[q]! - meanAll;
        const db = yB[q]! - meanAll;
        ssTot += da * da + db * db;
      }

      const mse = sumSqDiff / quadraturePoints;
      const variance = ssTot / (2 * quadraturePoints);
      const pairRSquared = variance > 1e-24 ? 1 - mse / variance : mse <= 1e-24 ? 1 : -1;

      pairwiseOverlaps.push({
        runIdA: normalizedRuns[a]!.runId,
        runIdB: normalizedRuns[b]!.runId,
        overlapTauMax,
        rSquared: pairRSquared,
        rmse: Math.sqrt(mse),
        meanSignedDiff: sumSignedDiff / quadraturePoints,
      });

      sumPairRSquared += pairRSquared;
      sumPairMse += mse;
      sumPairVar += variance;
    }
  }

  const collapseRSquared = pairCount > 0 ? sumPairRSquared / pairCount : 1;
  const pooledCollapseRSquared =
    sumPairVar > 1e-24 ? 1 - sumPairMse / sumPairVar : sumPairMse <= 1e-24 ? 1 : -1;
  const collapseRmse = pairCount > 0 ? Math.sqrt(sumPairMse / pairCount) : 0;

  let sumTauSq = 0;
  let sumTauXi = 0;
  const allXi: number[] = [];
  const allTau: number[] = [];
  const perRunRateConstants: { readonly runId: string; readonly rateConstant: number }[] = [];

  for (const nr of normalizedRuns) {
    let runTauSq = 0;
    let runTauXi = 0;
    for (let i = 0; i < nr.points.length; i++) {
      const pt = nr.points[i]!;
      allTau.push(pt.normalizedTimeTau);
      allXi.push(pt.extentM);
      if (i > 0) {
        sumTauSq += pt.normalizedTimeTau * pt.normalizedTimeTau;
        sumTauXi += pt.normalizedTimeTau * pt.extentM;
        runTauSq += pt.normalizedTimeTau * pt.normalizedTimeTau;
        runTauXi += pt.normalizedTimeTau * pt.extentM;
      }
    }
    const kRun = runTauSq > 0 ? runTauXi / runTauSq : 0;
    perRunRateConstants.push({ runId: nr.runId, rateConstant: kRun });
  }

  const observedRateConstant = sumTauSq > 0 ? sumTauXi / sumTauSq : 0;

  let rssLinear = 0;
  let postZeroCount = 0;
  for (const nr of normalizedRuns) {
    for (let i = 1; i < nr.points.length; i++) {
      const pt = nr.points[i]!;
      const res = pt.extentM - observedRateConstant * pt.normalizedTimeTau;
      rssLinear += res * res;
      postZeroCount++;
    }
  }

  const observedRateConstantStdErr =
    postZeroCount > 1 && sumTauSq > 0
      ? Math.sqrt(rssLinear / ((postZeroCount - 1) * sumTauSq))
      : 0;

  const meanXi = allXi.reduce((acc, v) => acc + v, 0) / allXi.length;
  let ssTotXi = 0;
  let ssResXiAll = 0;
  for (let j = 0; j < allXi.length; j++) {
    const dMean = allXi[j]! - meanXi;
    const dFit = allXi[j]! - observedRateConstant * allTau[j]!;
    ssTotXi += dMean * dMean;
    ssResXiAll += dFit * dFit;
  }
  const masterLinearRSquared = ssTotXi > 1e-24 ? 1 - ssResXiAll / ssTotXi : 1;

  const meanRunK =
    perRunRateConstants.reduce((acc, item) => acc + item.rateConstant, 0) /
    perRunRateConstants.length;
  let varRunK = 0;
  if (perRunRateConstants.length > 1) {
    for (const item of perRunRateConstants) {
      const dk = item.rateConstant - meanRunK;
      varRunK += dk * dk;
    }
    varRunK /= perRunRateConstants.length - 1;
  }
  const rateConstantRsdPercent =
    Math.abs(meanRunK) > 1e-18 ? (Math.sqrt(varRunK) / Math.abs(meanRunK)) * 100 : 0;

  return {
    orders,
    overlayAxis,
    collapseRSquared,
    pooledCollapseRSquared,
    collapseRmse,
    observedRateConstant,
    observedRateConstantStdErr,
    masterLinearRSquared,
    perRunRateConstants,
    rateConstantRsdPercent,
    pairwiseOverlaps,
    normalizedRuns,
  };
}

/**
 * Evaluates multi-profile Burés VTNA collapse overlap R², RMSE, and intrinsic
 * observed rate constant k_obs across M >= 2 kinetic runs at trial orders (α, β, γ).
 */
export function evaluateVtnaCollapseOverlap(
  runs: readonly VtnaKineticRunInput[],
  orders: VtnaReactionOrders,
  options?: VtnaEvaluationOptions,
): VtnaCollapseEvaluation {
  if (runs.length < 2) {
    throw new RangeError(
      `VTNA profile overlay requires at least 2 kinetic runs (received ${runs.length}).`,
    );
  }
  assertFiniteNumber(orders.alpha, "orders.alpha");
  assertFiniteNumber(orders.beta, "orders.beta");
  assertFiniteNumber(orders.gamma, "orders.gamma");

  const overlayAxis = options?.overlayAxis ?? "extent";
  const quadraturePoints = options?.quadraturePoints ?? 65;
  if (!Number.isInteger(quadraturePoints) || quadraturePoints < 9) {
    throw new RangeError(
      `quadraturePoints must be an integer >= 9 (received ${String(quadraturePoints)}).`,
    );
  }
  const floorM = options?.concentrationFloorM ?? DEFAULT_CONCENTRATION_FLOOR_M;
  assertPositiveFinite(floorM, "concentrationFloorM");

  const preparedRuns = runs.map((r, i) => prepareRunData(r, i, options?.stoichiometry));
  return evaluatePreparedVtnaCollapse(preparedRuns, orders, overlayAxis, quadraturePoints, floorM);
}

/**
 * Deterministic bounded Nelder–Mead simplex maximizer for 1D–3D VTNA objective.
 */
function runBoundedNelderMeadMaximize(
  objective: (vec: readonly number[]) => number,
  seed: readonly number[],
  minBound: number,
  maxBound: number,
  initialStep: number,
  maxIterations = 240,
): { readonly point: number[]; readonly value: number } {
  const dim = seed.length;
  const clamp = (v: number): number => Math.min(maxBound, Math.max(minBound, v));

  const simplex: { p: number[]; f: number }[] = [];
  const p0 = seed.map(clamp);
  simplex.push({ p: p0, f: objective(p0) });

  for (let j = 0; j < dim; j++) {
    const pj = [...p0];
    const stepped = pj[j]! + initialStep <= maxBound ? pj[j]! + initialStep : pj[j]! - initialStep;
    pj[j] = clamp(stepped);
    simplex.push({ p: pj, f: objective(pj) });
  }

  const alphaReflect = 1.0;
  const gammaExpand = 2.0;
  const rhoContract = 0.5;
  const sigmaShrink = 0.5;

  for (let iter = 0; iter < maxIterations; iter++) {
    simplex.sort((a, b) => b.f - a.f);
    const best = simplex[0]!;
    const secondWorst = simplex[dim - 1]!;
    const worst = simplex[dim]!;

    let maxCoordSpan = 0;
    for (let k = 1; k <= dim; k++) {
      for (let j = 0; j < dim; j++) {
        maxCoordSpan = Math.max(maxCoordSpan, Math.abs(simplex[k]!.p[j]! - best.p[j]!));
      }
    }
    if (maxCoordSpan < 1e-7 && Math.abs(best.f - worst.f) < 1e-13) {
      break;
    }

    const centroid = new Array<number>(dim).fill(0);
    for (let k = 0; k < dim; k++) {
      for (let j = 0; j < dim; j++) {
        centroid[j]! += simplex[k]!.p[j]!;
      }
    }
    for (let j = 0; j < dim; j++) {
      centroid[j]! /= dim;
    }

    const reflected = centroid.map((c, j) => clamp(c + alphaReflect * (c - worst.p[j]!)));
    const fReflected = objective(reflected);

    if (fReflected > best.f) {
      const expanded = centroid.map((c, j) => clamp(c + gammaExpand * (reflected[j]! - c)));
      const fExpanded = objective(expanded);
      simplex[dim] = fExpanded > fReflected ? { p: expanded, f: fExpanded } : { p: reflected, f: fReflected };
      continue;
    }

    if (fReflected > secondWorst.f) {
      simplex[dim] = { p: reflected, f: fReflected };
      continue;
    }

    const contractBase = fReflected > worst.f ? reflected : worst.p;
    const contracted = centroid.map((c, j) => clamp(c + rhoContract * (contractBase[j]! - c)));
    const fContracted = objective(contracted);

    if (fContracted > Math.max(worst.f, fReflected)) {
      simplex[dim] = { p: contracted, f: fContracted };
      continue;
    }

    for (let k = 1; k <= dim; k++) {
      const shrunk = best.p.map((bp, j) => clamp(bp + sigmaShrink * (simplex[k]!.p[j]! - bp)));
      simplex[k] = { p: shrunk, f: objective(shrunk) };
    }
  }

  simplex.sort((a, b) => b.f - a.f);
  return { point: simplex[0]!.p, value: simplex[0]!.f };
}

/**
 * 1D Golden-Section coordinate maximizer for high-precision local coordinate polish.
 */
function goldenSectionPolish1D(
  fn: (x: number) => number,
  left: number,
  right: number,
  tolerance = 1e-7,
): { readonly x: number; readonly f: number } {
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let a = left;
  let b = right;
  let c = b - invPhi * (b - a);
  let d = a + invPhi * (b - a);
  let fc = fn(c);
  let fd = fn(d);

  for (let iter = 0; iter < 60 && b - a > tolerance; iter++) {
    if (fc >= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - invPhi * (b - a);
      fc = fn(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + invPhi * (b - a);
      fd = fn(d);
    }
  }

  const mid = 0.5 * (a + b);
  const fMid = fn(mid);
  if (fc >= fMid && fc >= fd) {
    return { x: c, f: fc };
  }
  if (fd >= fMid) {
    return { x: d, f: fd };
  }
  return { x: mid, f: fMid };
}

function relativeSpread(values: readonly number[]): number {
  if (values.length < 2) {
    return 0;
  }
  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const scale = Math.max(Math.abs(maxV), Math.abs(minV), 1e-15);
  return (maxV - minV) / scale;
}

/**
 * Optimizes partial reaction orders (α, β, γ) on Jordi Burés's VTNA normalized time scale
 *   τ_n = Σ ((( [A]_i + [A]_{i-1} ) / 2)^α · (( [B]_i + [B]_{i-1} ) / 2)^β · ([cat]_mid)^γ · Δt_i)
 * to maximize multi-profile collapse overlap R² without noisy numerical derivatives.
 */
export function optimizeVtnaReactionOrders(
  runs: readonly VtnaKineticRunInput[],
  options?: VtnaOptimizationOptions,
): VtnaOptimizationResult {
  if (runs.length < 2) {
    throw new RangeError(
      `VTNA optimization requires at least 2 kinetic runs (received ${runs.length}).`,
    );
  }

  const minBound = options?.orderBounds?.min ?? -1.5;
  const maxBound = options?.orderBounds?.max ?? 3.0;
  assertFiniteNumber(minBound, "orderBounds.min");
  assertFiniteNumber(maxBound, "orderBounds.max");
  if (!(maxBound > minBound)) {
    throw new RangeError(
      `orderBounds.max (${maxBound}) must be strictly greater than orderBounds.min (${minBound}).`,
    );
  }

  const overlayAxis = options?.overlayAxis ?? "extent";
  const quadraturePoints = options?.quadraturePoints ?? 65;
  if (!Number.isInteger(quadraturePoints) || quadraturePoints < 9) {
    throw new RangeError(
      `quadraturePoints must be an integer >= 9 (received ${String(quadraturePoints)}).`,
    );
  }
  const floorM = options?.concentrationFloorM ?? DEFAULT_CONCENTRATION_FLOOR_M;
  assertPositiveFinite(floorM, "concentrationFloorM");

  const preparedRuns = runs.map((r, i) => prepareRunData(r, i, options?.stoichiometry));

  const hasSubstrateB = preparedRuns.every((r) => r.substrateBM !== undefined);
  const hasCatalyst = preparedRuns.every((r) => r.catM !== undefined);

  const initialAVariedAcrossRuns = relativeSpread(preparedRuns.map((r) => r.initialAM)) > 1e-6;
  const initialBVariedAcrossRuns =
    hasSubstrateB && relativeSpread(preparedRuns.map((r) => r.initialBM!)) > 1e-6;

  let bVariesAnywhere = false;
  if (hasSubstrateB) {
    const allBVals: number[] = [];
    for (const r of preparedRuns) {
      for (const b of r.substrateBM!) {
        allBVals.push(b);
      }
    }
    bVariesAnywhere = relativeSpread(allBVals) > 1e-9;
  }

  let catalystVariedAcrossRunsOrTime = false;
  if (hasCatalyst) {
    const allCatVals: number[] = [];
    for (const r of preparedRuns) {
      for (const c of r.catM!) {
        allCatVals.push(c);
      }
    }
    catalystVariedAcrossRunsOrTime = relativeSpread(allCatVals) > 1e-9;
  }

  const warnings: string[] = [];
  if (
    overlayAxis === "substrateA" &&
    initialAVariedAcrossRuns
  ) {
    warnings.push(
      "overlayAxis='substrateA' was selected while [A]_0 varies across runs; prefer 'extent' or 'deltaProduct' so trajectories share a common origin at τ = 0.",
    );
  }

  const fixedAlpha = options?.fixedOrders?.alpha;
  let fixedBeta = options?.fixedOrders?.beta;
  let fixedGamma = options?.fixedOrders?.gamma;

  if (fixedAlpha !== undefined) assertFiniteNumber(fixedAlpha, "fixedOrders.alpha");
  if (fixedBeta !== undefined) assertFiniteNumber(fixedBeta, "fixedOrders.beta");
  if (fixedGamma !== undefined) assertFiniteNumber(fixedGamma, "fixedOrders.gamma");

  if (!hasSubstrateB && fixedBeta === undefined) {
    fixedBeta = 0;
  } else if (hasSubstrateB && !bVariesAnywhere && fixedBeta === undefined) {
    fixedBeta = 0;
    warnings.push(
      "Co-substrate [B] is constant and unvaried across all runs; locking β = 0 because a constant factor scales all τ axes identically.",
    );
  }

  if (!hasCatalyst && fixedGamma === undefined) {
    fixedGamma = 0;
  } else if (hasCatalyst && !catalystVariedAcrossRunsOrTime && fixedGamma === undefined) {
    fixedGamma = 0;
    warnings.push(
      "Catalyst concentration [cat] is constant and unvaried across all runs; locking γ = 0 (vary [cat]_0 across runs or supply fixedOrders.gamma to include [cat]^γ in k_obs).",
    );
  }

  const alphaFree = fixedAlpha === undefined;
  const betaFree = fixedBeta === undefined;
  const gammaFree = fixedGamma === undefined;

  if (alphaFree && !initialAVariedAcrossRuns) {
    warnings.push(
      "Initial [A]_0 is identical across runs; varying [A]_0 in an additional run strengthens α identifiability independently of power-law linearity.",
    );
  }
  if (betaFree && !initialBVariedAcrossRuns) {
    warnings.push(
      "Initial [B]_0 is identical across runs; varying [B]_0 (different excess) strengthens β identifiability.",
    );
  }

  const identifiability: VtnaIdentifiabilityReport = {
    hasSubstrateB,
    hasCatalyst,
    alphaFree,
    betaFree,
    gammaFree,
    initialAVariedAcrossRuns,
    initialBVariedAcrossRuns,
    catalystVariedAcrossRunsOrTime,
    warnings,
  };

  let objectiveEvaluations = 0;
  const freeAxes: ("alpha" | "beta" | "gamma")[] = [];
  if (alphaFree) freeAxes.push("alpha");
  if (betaFree) freeAxes.push("beta");
  if (gammaFree) freeAxes.push("gamma");

  const vecToOrders = (vec: readonly number[]): VtnaReactionOrders => {
    let idx = 0;
    const alpha = alphaFree ? vec[idx++]! : fixedAlpha!;
    const beta = betaFree ? vec[idx++]! : fixedBeta!;
    const gamma = gammaFree ? vec[idx++]! : fixedGamma!;
    return { alpha, beta, gamma };
  };

  const evaluateScore = (orders: VtnaReactionOrders): {
    readonly score: number;
    readonly evaluation: VtnaCollapseEvaluation;
  } => {
    objectiveEvaluations++;
    const ev = evaluatePreparedVtnaCollapse(
      preparedRuns,
      orders,
      overlayAxis,
      quadraturePoints,
      floorM,
    );
    // Tiny tie-breaker (1e-7) from linear master R² resolves flat ridges when all active species are normalized
    // without perturbing genuine nonlinear master-curve collapse in partial VTNA.
    const allPresentNormalized =
      (alphaFree || fixedAlpha !== 0) &&
      (!hasSubstrateB || betaFree || fixedBeta !== 0) &&
      (!hasCatalyst || gammaFree || fixedGamma !== 0);
    const tieBreak = allPresentNormalized ? 1e-7 * ev.masterLinearRSquared : 0;
    return { score: ev.collapseRSquared + tieBreak, evaluation: ev };
  };

  const canonicalBase = (options?.canonicalCandidates ?? CANONICAL_REACTION_ORDERS).filter(
    (v) => v >= minBound && v <= maxBound,
  );
  const canonicalPool = canonicalBase.length > 0 ? canonicalBase : [0.5 * (minBound + maxBound)];

  // Evaluate full canonical lattice first (both for mechanistic ranking & warm starting)
  const alphaCandidates = alphaFree ? canonicalPool : [fixedAlpha!];
  const betaCandidates = betaFree ? canonicalPool : [fixedBeta!];
  const gammaCandidates = gammaFree ? canonicalPool : [fixedGamma!];

  const rankedAll: {
    readonly orders: VtnaReactionOrders;
    readonly score: number;
    readonly eval: VtnaCollapseEvaluation;
  }[] = [];

  for (const a of alphaCandidates) {
    for (const b of betaCandidates) {
      for (const g of gammaCandidates) {
        const orders = { alpha: a, beta: b, gamma: g };
        const res = evaluateScore(orders);
        rankedAll.push({ orders, score: res.score, eval: res.evaluation });
      }
    }
  }

  rankedAll.sort((x, y) => y.eval.collapseRSquared - x.eval.collapseRSquared || y.score - x.score);

  const bestCanonicalEntry = rankedAll[0]!;
  const maxRanked = options?.maxRankedCandidates ?? 8;
  const candidateRanking: VtnaRankedCandidate[] = rankedAll.slice(0, maxRanked).map((item) => ({
    orders: item.orders,
    collapseRSquared: item.eval.collapseRSquared,
    collapseRmse: item.eval.collapseRmse,
    masterLinearRSquared: item.eval.masterLinearRSquared,
    observedRateConstant: item.eval.observedRateConstant,
  }));

  if (freeAxes.length === 0) {
    return {
      optimalOrders: bestCanonicalEntry.orders,
      canonicalOrders: bestCanonicalEntry.orders,
      collapseRSquared: bestCanonicalEntry.eval.collapseRSquared,
      canonicalCollapseRSquared: bestCanonicalEntry.eval.collapseRSquared,
      observedRateConstant: bestCanonicalEntry.eval.observedRateConstant,
      observedRateConstantStdErr: bestCanonicalEntry.eval.observedRateConstantStdErr,
      optimalEvaluation: bestCanonicalEntry.eval,
      canonicalEvaluation: bestCanonicalEntry.eval,
      candidateRanking,
      identifiability,
      objectiveEvaluations,
    };
  }

  // Dense coarse search on free dimensions to capture non-half-integer local basins (e.g. order 0.33 or 1.25)
  const gridStepsPerDim = freeAxes.length === 1 ? 37 : freeAxes.length === 2 ? 15 : 9;
  const axisGrid = new Array<number>(gridStepsPerDim);
  for (let i = 0; i < gridStepsPerDim; i++) {
    axisGrid[i] = minBound + (i / (gridStepsPerDim - 1)) * (maxBound - minBound);
  }

  const seedCandidates: { vec: number[]; score: number }[] = rankedAll
    .slice(0, 4)
    .map((entry) => ({
      vec: freeAxes.map((ax) => entry.orders[ax]),
      score: entry.score,
    }));

  const evalVecScore = (vec: readonly number[]): number => evaluateScore(vecToOrders(vec)).score;

  if (freeAxes.length === 1) {
    for (const v0 of axisGrid) {
      seedCandidates.push({ vec: [v0], score: evalVecScore([v0]) });
    }
  } else if (freeAxes.length === 2) {
    for (const v0 of axisGrid) {
      for (const v1 of axisGrid) {
        seedCandidates.push({ vec: [v0, v1], score: evalVecScore([v0, v1]) });
      }
    }
  } else {
    for (const v0 of axisGrid) {
      for (const v1 of axisGrid) {
        for (const v2 of axisGrid) {
          seedCandidates.push({ vec: [v0, v1, v2], score: evalVecScore([v0, v1, v2]) });
        }
      }
    }
  }

  seedCandidates.sort((a, b) => b.score - a.score);

  // Pick up to 4 well-separated top seeds for multi-start Nelder–Mead refinement
  const distinctSeeds: number[][] = [];
  for (const cand of seedCandidates) {
    if (distinctSeeds.length >= 4) break;
    const isNearExisting = distinctSeeds.some((existing) => {
      let distSq = 0;
      for (let j = 0; j < existing.length; j++) {
        const d = existing[j]! - cand.vec[j]!;
        distSq += d * d;
      }
      return Math.sqrt(distSq) < 0.2;
    });
    if (!isNearExisting || distinctSeeds.length === 0) {
      distinctSeeds.push(cand.vec);
    }
  }

  let bestVec = distinctSeeds[0]!;
  let bestScore = seedCandidates[0]!.score;

  for (const seed of distinctSeeds) {
    const nm = runBoundedNelderMeadMaximize(evalVecScore, seed, minBound, maxBound, 0.25, 220);
    if (nm.value > bestScore) {
      bestScore = nm.value;
      bestVec = nm.point;
    }
  }

  // Two passes of coordinate-wise 1D golden-section polish around bestVec
  const polished = [...bestVec];
  for (let pass = 0; pass < 2; pass++) {
    const halfWindow = pass === 0 ? 0.35 : 0.05;
    for (let j = 0; j < polished.length; j++) {
      const center = polished[j]!;
      const left = Math.max(minBound, center - halfWindow);
      const right = Math.min(maxBound, center + halfWindow);
      const res1D = goldenSectionPolish1D(
        (val) => {
          const probe = [...polished];
          probe[j] = val;
          return evalVecScore(probe);
        },
        left,
        right,
        1e-7,
      );
      if (res1D.f >= bestScore) {
        bestScore = res1D.f;
        polished[j] = res1D.x;
      }
    }
  }

  const optimalOrders = vecToOrders(polished);
  const optimalEvaluation = evaluatePreparedVtnaCollapse(
    preparedRuns,
    optimalOrders,
    overlayAxis,
    quadraturePoints,
    floorM,
  );
  objectiveEvaluations++;

  // Ensure continuous optimum is at least as good as the best canonical lattice point
  if (bestCanonicalEntry.eval.collapseRSquared > optimalEvaluation.collapseRSquared + 1e-12) {
    return {
      optimalOrders: bestCanonicalEntry.orders,
      canonicalOrders: bestCanonicalEntry.orders,
      collapseRSquared: bestCanonicalEntry.eval.collapseRSquared,
      canonicalCollapseRSquared: bestCanonicalEntry.eval.collapseRSquared,
      observedRateConstant: bestCanonicalEntry.eval.observedRateConstant,
      observedRateConstantStdErr: bestCanonicalEntry.eval.observedRateConstantStdErr,
      optimalEvaluation: bestCanonicalEntry.eval,
      canonicalEvaluation: bestCanonicalEntry.eval,
      candidateRanking,
      identifiability,
      objectiveEvaluations,
    };
  }

  return {
    optimalOrders,
    canonicalOrders: bestCanonicalEntry.orders,
    collapseRSquared: optimalEvaluation.collapseRSquared,
    canonicalCollapseRSquared: bestCanonicalEntry.eval.collapseRSquared,
    observedRateConstant: optimalEvaluation.observedRateConstant,
    observedRateConstantStdErr: optimalEvaluation.observedRateConstantStdErr,
    optimalEvaluation,
    canonicalEvaluation: bestCanonicalEntry.eval,
    candidateRanking,
    identifiability,
    objectiveEvaluations,
  };
}

/**
 * Finds the interpolated normalized-time coordinate τ* on a monotonic decreasing
 * substrate [A](τ) profile where [A](τ*) === targetAM.
 */
function findInterpolatedTimeForSubstrateConcentration(
  tauArr: readonly number[],
  substrateArr: readonly number[],
  targetAM: number,
): number {
  const n = tauArr.length;
  if (Math.abs(substrateArr[0]! - targetAM) <= 1e-12) {
    return tauArr[0]!;
  }

  for (let i = 1; i < n; i++) {
    const aPrev = substrateArr[i - 1]!;
    const aCur = substrateArr[i]!;
    if ((aPrev >= targetAM && aCur <= targetAM) || (aPrev <= targetAM && aCur >= targetAM)) {
      const denom = aPrev - aCur;
      if (Math.abs(denom) <= 1e-15) {
        return 0.5 * (tauArr[i - 1]! + tauArr[i]!);
      }
      // Refine within bracket [tau_{i-1}, tau_i] via bisection on monotone PCHIP spline
      const spline = buildMonotonePchipSpline(tauArr, substrateArr);
      let lo = tauArr[i - 1]!;
      let hi = tauArr[i]!;
      const decreasing = aPrev >= aCur;
      for (let iter = 0; iter < 50; iter++) {
        const mid = 0.5 * (lo + hi);
        const val = evaluatePchipOnAscendingGrid(spline, [mid])[0]!;
        if (Math.abs(val - targetAM) <= 1e-13) {
          return mid;
        }
        if (decreasing ? val > targetAM : val < targetAM) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      return 0.5 * (lo + hi);
    }
  }

  throw new RangeError(
    `High-[A]_0 reference profile never reached low-[A]_0 match concentration (${targetAM} M); run range was [${substrateArr[n - 1]}, ${substrateArr[0]}] M.`,
  );
}

function compareAlignedSubstrateProfiles(
  tauA: readonly number[],
  subA: readonly number[],
  tauB: readonly number[],
  subB: readonly number[],
  quadraturePoints = 65,
): { readonly rSquared: number; readonly rmseM: number; readonly meanSignedDiffM: number } {
  const splineA = buildMonotonePchipSpline(tauA, subA);
  const splineB = buildMonotonePchipSpline(tauB, subB);
  const overlapMax = Math.min(splineA.xMax, splineB.xMax);
  if (!(overlapMax > 0)) {
    throw new RangeError("Same-excess profiles have zero post-match time overlap.");
  }

  const grid = new Array<number>(quadraturePoints);
  const step = overlapMax / (quadraturePoints - 1);
  for (let q = 0; q < quadraturePoints; q++) {
    grid[q] = q === quadraturePoints - 1 ? overlapMax : q * step;
  }

  const yA = evaluatePchipOnAscendingGrid(splineA, grid);
  const yB = evaluatePchipOnAscendingGrid(splineB, grid);

  let sumAll = 0;
  let sumSqDiff = 0;
  let sumSigned = 0;
  for (let q = 0; q < quadraturePoints; q++) {
    const diff = yA[q]! - yB[q]!;
    sumAll += yA[q]! + yB[q]!;
    sumSqDiff += diff * diff;
    sumSigned += diff;
  }

  const meanAll = sumAll / (2 * quadraturePoints);
  let ssTot = 0;
  for (let q = 0; q < quadraturePoints; q++) {
    const da = yA[q]! - meanAll;
    const db = yB[q]! - meanAll;
    ssTot += da * da + db * db;
  }

  const mse = sumSqDiff / quadraturePoints;
  const variance = ssTot / (2 * quadraturePoints);
  const rSquared = variance > 1e-24 ? 1 - mse / variance : mse <= 1e-24 ? 1 : -1;

  return {
    rSquared,
    rmseM: Math.sqrt(mse),
    meanSignedDiffM: sumSigned / quadraturePoints,
  };
}

/**
 * Performs Donna G. Blackmond's Reaction Progress Kinetic Analysis (RPKA)
 * derivative-free time-adjusted "Same-Excess" protocol (`e = [B]_0 - (ν_B / ν_A)[A]_0`).
 *
 * Aligns the higher-[A]_0 experiment at the exact time t_shift where [A]_high(t_shift) = [A]_{0,low}
 * (at which point [B]_high(t_shift) = [B]_{0,low} identically by conservation of excess e!)
 * and classifies catalyst stability, product inhibition, or autocatalytic activation.
 */
export function analyzeRpkaSameExcess(input: RpkaSameExcessInput): RpkaSameExcessResult {
  const gamma = input.catalystOrderGamma ?? 1;
  assertFiniteNumber(gamma, "catalystOrderGamma");

  const excessTol = input.excessToleranceM ?? 0.015;
  assertPositiveFinite(excessTol, "excessToleranceM");

  const r2Threshold = input.overlayRSquaredThreshold ?? 0.985;
  assertFiniteNumber(r2Threshold, "overlayRSquaredThreshold");

  const r1 = prepareRunData(input.run1, 0, input.stoichiometry);
  const r2 = prepareRunData(input.run2, 1, input.stoichiometry);

  if (r1.excessM === undefined || r2.excessM === undefined) {
    throw new RangeError(
      "RPKA 'same-excess' analysis requires initialBM (or substrateBM) on both runs so excess e = [B]_0 - (ν_B/ν_A)[A]_0 is defined.",
    );
  }

  if (Math.abs(r1.excessM - r2.excessM) > excessTol) {
    throw new RangeError(
      `Runs do not satisfy the RPKA same-excess condition: |e1 (${r1.excessM.toFixed(4)} M) - e2 (${r2.excessM.toFixed(4)} M)| > tolerance (${excessTol} M).`,
    );
  }

  if (Math.abs(r1.initialAM - r2.initialAM) <= 1e-9) {
    throw new RangeError(
      "RPKA same-excess protocol requires two runs with distinct initial substrate concentrations [A]_0.",
    );
  }

  const highRun = r1.initialAM > r2.initialAM ? r1 : r2;
  const lowRun = r1.initialAM > r2.initialAM ? r2 : r1;

  // Use catalyst-normalized clock time τ_cat = ∫ [cat]^γ dt only if both runs specify catalyst AND differ in [cat];
  // when [cat] is identical across runs, use raw clock time directly so t_shift is in physical time units.
  const catDiffers =
    highRun.catM !== undefined &&
    lowRun.catM !== undefined &&
    relativeSpread([...highRun.catM, ...lowRun.catM]) > 1e-9;

  const ordersForTime: VtnaReactionOrders = {
    alpha: 0,
    beta: 0,
    gamma: catDiffers ? gamma : 0,
  };

  const normHigh = buildNormalizedProfileFromPrepared(
    highRun,
    ordersForTime,
    DEFAULT_CONCENTRATION_FLOOR_M,
  );
  const normLow = buildNormalizedProfileFromPrepared(
    lowRun,
    ordersForTime,
    DEFAULT_CONCENTRATION_FLOOR_M,
  );

  const highTau = normHigh.points.map((p) => p.normalizedTimeTau);
  const highSubA = normHigh.points.map((p) => p.substrateAM);
  const timeShiftAtMatch = findInterpolatedTimeForSubstrateConcentration(
    highTau,
    highSubA,
    lowRun.initialAM,
  );

  // Build shifted post-match trajectory starting at (Δτ = 0, [A] = [A]_{0,low})
  const highSpline = buildMonotonePchipSpline(highTau, highSubA);
  const shiftedHighTau: number[] = [0];
  const shiftedHighA: number[] = [lowRun.initialAM];
  for (let i = 0; i < highTau.length; i++) {
    if (highTau[i]! > timeShiftAtMatch + 1e-12) {
      shiftedHighTau.push(highTau[i]! - timeShiftAtMatch);
      shiftedHighA.push(highSubA[i]!);
    }
  }
  if (shiftedHighTau.length < 3 && highSpline.xMax > timeShiftAtMatch) {
    const span = highSpline.xMax - timeShiftAtMatch;
    for (let k = 1; k <= 16; k++) {
      const dt = (k / 16) * span;
      shiftedHighTau.push(dt);
      shiftedHighA.push(evaluatePchipOnAscendingGrid(highSpline, [timeShiftAtMatch + dt])[0]!);
    }
  }

  const lowTau = normLow.points.map((p) => p.normalizedTimeTau);
  const lowSubA = normLow.points.map((p) => p.substrateAM);

  const primaryComparison = compareAlignedSubstrateProfiles(
    shiftedHighTau,
    shiftedHighA,
    lowTau,
    lowSubA,
  );

  const deltaAMatch = highRun.initialAM - lowRun.initialAM;
  const stoich = highRun.stoichiometry;
  const preMatchTurnovers =
    highRun.initialCatM !== undefined && highRun.initialCatM > 0
      ? deltaAMatch / (stoich.nuA * highRun.initialCatM)
      : undefined;
  const productAccumulatedAtMatchM =
    highRun.initialPM + (stoich.nuP / stoich.nuA) * deltaAMatch;

  let spikedVsAgedOverlayRSquared: number | undefined;
  let spikedVsFreshOverlayRSquared: number | undefined;

  if (input.productSpikedRun !== undefined) {
    const rSpiked = prepareRunData(input.productSpikedRun, 2, input.stoichiometry);
    const normSpiked = buildNormalizedProfileFromPrepared(
      rSpiked,
      ordersForTime,
      DEFAULT_CONCENTRATION_FLOOR_M,
    );
    const spikedTau = normSpiked.points.map((p) => p.normalizedTimeTau);
    const spikedA = normSpiked.points.map((p) => p.substrateAM);

    spikedVsAgedOverlayRSquared = compareAlignedSubstrateProfiles(
      spikedTau,
      spikedA,
      shiftedHighTau,
      shiftedHighA,
    ).rSquared;

    spikedVsFreshOverlayRSquared = compareAlignedSubstrateProfiles(
      spikedTau,
      spikedA,
      lowTau,
      lowSubA,
    ).rSquared;
  }

  let diagnosis: RpkaSameExcessDiagnosis;
  let summary: string;

  if (primaryComparison.rSquared >= r2Threshold) {
    diagnosis = "catalyst_robust_no_product_effect";
    summary = `Time-shifted same-excess profiles overlay (R² = ${primaryComparison.rSquared.toFixed(4)}): no significant catalyst deactivation or product inhibition/acceleration.`;
  } else if (primaryComparison.meanSignedDiffM > 0) {
    if (
      spikedVsAgedOverlayRSquared !== undefined &&
      spikedVsFreshOverlayRSquared !== undefined
    ) {
      if (
        spikedVsAgedOverlayRSquared >= r2Threshold &&
        spikedVsAgedOverlayRSquared > spikedVsFreshOverlayRSquared + 0.02
      ) {
        diagnosis = "product_inhibition";
        summary = `Product-spiked run overlays aged high-[A]_0 profile (R² = ${spikedVsAgedOverlayRSquared.toFixed(4)} vs fresh ${spikedVsFreshOverlayRSquared.toFixed(4)}): slowdown is caused by product inhibition.`;
      } else if (
        spikedVsFreshOverlayRSquared >= r2Threshold &&
        spikedVsFreshOverlayRSquared > spikedVsAgedOverlayRSquared + 0.02
      ) {
        diagnosis = "catalyst_deactivation";
        summary = `Product-spiked run overlays fresh low-[A]_0 profile (R² = ${spikedVsFreshOverlayRSquared.toFixed(4)} vs aged ${spikedVsAgedOverlayRSquared.toFixed(4)}): product is innocent; slowdown is intrinsic catalyst deactivation.`;
      } else {
        diagnosis = "catalyst_deactivation_or_product_inhibition";
        summary = `Aged profile decays slower than fresh same-excess profile (R² = ${primaryComparison.rSquared.toFixed(4)}); mixed catalyst deactivation and product inhibition indicated.`;
      }
    } else {
      diagnosis = "catalyst_deactivation_or_product_inhibition";
      summary = `Aged profile decays slower than fresh same-excess profile (R² = ${primaryComparison.rSquared.toFixed(4)}, Δ[A]_mean = +${primaryComparison.meanSignedDiffM.toExponential(2)} M): catalyst deactivation or product inhibition (disambiguate with a product-spiked run).`;
    }
  } else {
    diagnosis = "catalyst_activation_or_autocatalysis";
    summary = `Aged profile decays faster than fresh same-excess profile (R² = ${primaryComparison.rSquared.toFixed(4)}, Δ[A]_mean = ${primaryComparison.meanSignedDiffM.toExponential(2)} M): catalyst induction/activation or product-promoted autocatalysis.`;
  }

  return {
    highInitialARunId: highRun.runId,
    lowInitialARunId: lowRun.runId,
    excessHighRunM: highRun.excessM!,
    excessLowRunM: lowRun.excessM!,
    preMatchTurnovers,
    productAccumulatedAtMatchM,
    timeShiftAtMatch,
    overlayRSquared: primaryComparison.rSquared,
    overlayRmseM: primaryComparison.rmseM,
    meanSignedSubstrateDiffM: primaryComparison.meanSignedDiffM,
    spikedVsAgedOverlayRSquared,
    spikedVsFreshOverlayRSquared,
    diagnosis,
    summary,
  };
}

/**
 * Solves a 3×3 linear system A·c = b via Gaussian elimination with partial pivoting
 * for local quadratic Savitzky–Golay polynomial differentiation on non-uniform time grids.
 */
function solveLinear3x3(mat: number[][], rhs: number[]): [number, number, number] {
  const a = mat.map((row, r) => [...row, rhs[r]!]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) {
        pivot = row;
      }
    }
    if (pivot !== col) {
      const tmp = a[col]!;
      a[col] = a[pivot]!;
      a[pivot] = tmp;
    }
    const diag = a[col]![col]!;
    if (Math.abs(diag) <= 1e-24) {
      return [rhs[0]!, 0, 0];
    }
    for (let row = col + 1; row < 3; row++) {
      const factor = a[row]![col]! / diag;
      for (let k = col; k <= 3; k++) {
        a[row]![k]! -= factor * a[col]![k]!;
      }
    }
  }

  const x2 = a[2]![3]! / a[2]![2]!;
  const x1 = (a[1]![3]! - a[1]![2]! * x2) / a[1]![1]!;
  const x0 = (a[0]![3]! - a[0]![2]! * x2 - a[0]![1]! * x1) / a[0]![0]!;
  return [x0, x1, x2];
}

/**
 * Computes Blackmond's classical differential RPKA Graphical Rate Equation curve
 * `TOF(t) = r(t) / [cat](t)^γ` vs `[A](t)` using local quadratic Savitzky–Golay
 * regression suitable for non-uniform experimental sampling times.
 */
export function computeRpkaGraphicalRateProfile(
  run: VtnaKineticRunInput,
  options?: RpkaGraphicalRateOptions,
): RpkaGraphicalRateResult {
  const windowSize = options?.windowSize ?? 5;
  if (!Number.isInteger(windowSize) || windowSize < 3 || windowSize % 2 === 0) {
    throw new RangeError(
      `windowSize must be an odd integer >= 3 (received ${String(windowSize)}).`,
    );
  }
  const gamma = options?.catalystOrderGamma ?? 1;
  assertFiniteNumber(gamma, "catalystOrderGamma");

  const prepared = prepareRunData(run, 0, options?.stoichiometry);
  const n = prepared.time.length;
  const effWin = Math.min(windowSize, n % 2 === 1 ? n : n - 1);
  const half = Math.floor(effWin / 2);
  const invNuA = 1 / prepared.stoichiometry.nuA;
  const a0 = prepared.initialAM;

  const points: RpkaGraphicalRatePoint[] = new Array<RpkaGraphicalRatePoint>(n);

  for (let i = 0; i < n; i++) {
    let start = Math.max(0, i - half);
    let end = start + effWin - 1;
    if (end >= n) {
      end = n - 1;
      start = Math.max(0, end - effWin + 1);
    }

    const tCenter = prepared.time[i]!;
    let dAdt: number;

    if (end - start + 1 < 3) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(n - 1, i + 1);
      dAdt =
        (prepared.substrateAM[i1]! - prepared.substrateAM[i0]!) /
        (prepared.time[i1]! - prepared.time[i0]!);
    } else {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      let s4 = 0;
      let sy0 = 0;
      let sy1 = 0;
      let sy2 = 0;

      for (let k = start; k <= end; k++) {
        const dt = prepared.time[k]! - tCenter;
        const dt2 = dt * dt;
        const y = prepared.substrateAM[k]!;
        s0 += 1;
        s1 += dt;
        s2 += dt2;
        s3 += dt2 * dt;
        s4 += dt2 * dt2;
        sy0 += y;
        sy1 += y * dt;
        sy2 += y * dt2;
      }

      const [, c1] = solveLinear3x3(
        [
          [s0, s1, s2],
          [s1, s2, s3],
          [s2, s3, s4],
        ],
        [sy0, sy1, sy2],
      );
      dAdt = c1;
    }

    const rateMPerTime = Math.max(0, -invNuA * dAdt);
    const catVal = prepared.catM?.[i];
    const normalizedRateOverCat =
      catVal !== undefined && catVal > 0
        ? rateMPerTime / safeConcentrationPower(catVal, gamma, DEFAULT_CONCENTRATION_FLOOR_M)
        : undefined;

    const aCur = prepared.substrateAM[i]!;
    points[i] = {
      time: tCenter,
      substrateAM: aCur,
      substrateBM: prepared.substrateBM?.[i],
      productPM: prepared.productPM[i]!,
      conversionA: a0 > 0 ? (a0 - aCur) / a0 : 0,
      rateMPerTime,
      normalizedRateOverCat,
    };
  }

  return {
    runId: prepared.runId,
    excessM: prepared.excessM,
    windowSize: effWin,
    points,
  };
}
