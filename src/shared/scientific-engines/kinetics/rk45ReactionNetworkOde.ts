/**
 * Adaptive Dormand-Prince RK45(4) Multi-Reaction Batch ODE Integrator
 * (`rk45ReactionNetworkOde.ts`)
 *
 * Integrates arbitrary isothermal elementary and empirical power-law
 * series-parallel reversible/irreversible chemical reaction networks in a
 * constant-volume batch reactor:
 *
 *   dC_i / dt = sum_{j=1..R} nu_{i,j} * (r_{f,j}(C) - r_{r,j}(C))
 *
 * Features:
 * - Authentic 7-stage, 5th-order Dormand-Prince RK45(4) embedded pair with FSAL
 *   (First Same As Last) and Hairer-Norsett-Wanner automatic initial step sizing.
 * - Continuous 4th-order C^1 Dormand-Prince dense output (`CONTD5`) for
 *   arbitrary sample-time evaluation without perturbing adaptive time steps.
 * - Cancellation-free cumulative concentration displacement tracking
 *   `deltaC(t) = C(t) - C(t0)` for exact low-conversion selectivity limits.
 * - Exact continuous optimal reaction time locator (`tOpt`) via per-step
 *   single-step RK45 + Brent parabolic/golden-section maximization for target
 *   intermediate yield, integral selectivity, and yield-selectivity product.
 */

export const UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K = 8.31446261815324;

export interface ArrheniusParameters {
  /** Pre-exponential frequency factor A (same concentration/time units as k). */
  readonly preExponential: number;
  /** Activation energy E_a in J/mol. */
  readonly activationEnergyJPerMol: number;
}

/** Map from species identifier to numeric value (allows optional/inferred union object literals). */
export type SpeciesValueMap = Readonly<Record<string, number | undefined>>;

export interface ReactionStep {
  /** Optional reaction step identifier (e.g., "HMF_to_DFF"). */
  readonly id?: string;
  /** Reactant stoichiometric coefficients (nu'_i > 0), e.g. { HMF: 1 } or { A: 2 }. */
  readonly reactants: SpeciesValueMap;
  /** Product stoichiometric coefficients (nu''_i > 0), e.g. { DFF: 1 }. */
  readonly products: SpeciesValueMap;
  /**
   * Isothermal forward rate constant k_f >= 0.
   * Optional when `arrheniusForward` and network `temperatureK` are provided.
   */
  readonly kForward?: number;
  /**
   * Optional isothermal reverse rate constant k_r >= 0 (defaults to 0, irreversible).
   * May also be determined via `arrheniusReverse` + `temperatureK`, or `kForward / equilibriumConstant`.
   */
  readonly kReverse?: number;
  /**
   * Optional concentration equilibrium constant K_c = k_f / k_r (> 0).
   * Used to derive k_r when `kReverse` and `arrheniusReverse` are omitted.
   */
  readonly equilibriumConstant?: number;
  /**
   * Optional empirical power-law forward reaction orders alpha_i.
   * Species omitted default to their elementary reactant stoichiometric coefficients.
   */
  readonly forwardOrders?: SpeciesValueMap;
  /**
   * Optional empirical power-law reverse reaction orders beta_i (when reversible).
   * Species omitted default to their elementary product stoichiometric coefficients.
   */
  readonly reverseOrders?: SpeciesValueMap;
  /** Optional Arrhenius temperature parameters for k_f(T). */
  readonly arrheniusForward?: ArrheniusParameters;
  /** Optional Arrhenius temperature parameters for k_r(T). */
  readonly arrheniusReverse?: ArrheniusParameters;
}

export interface Rk45SolverOptions {
  /** Relative error tolerance (default 1e-9). */
  readonly rtol?: number;
  /** Absolute error tolerance (default 1e-12). */
  readonly atol?: number;
  /** Optional initial step size h_0 > 0 (auto-estimated if omitted). */
  readonly initialStep?: number;
  /** Optional upper bound on step size h_max > 0. */
  readonly maxStep?: number;
  /** Optional minimum step size h_min >= 0 before step underflow error. */
  readonly minStep?: number;
  /** Maximum number of attempted steps (default 100_000). */
  readonly maxSteps?: number;
  /**
   * Optional ascending output timestamps within [tStart, tEnd].
   * Evaluated via 4th-order Dormand-Prince dense output without forcing micro-steps.
   */
  readonly sampleTimes?: readonly number[];
}

export type ReactionOptimizationObjective =
  | "yield"
  | "selectivity"
  | "yield_selectivity_product";

export interface TargetOptimizationOptions {
  /** Target intermediate or product species name (e.g., "DFF" or "FFCA"). */
  readonly targetSpecies: string;
  /**
   * Limiting reactant species used as conversion/selectivity/yield basis (e.g., "HMF").
   * Inferred automatically if omitted.
   */
  readonly reactantSpecies?: string;
  /**
   * Moles of `reactantSpecies` stoichiometrically equivalent to 1 mole of `targetSpecies`
   * (|nu_reactant / nu_target|, default 1).
   */
  readonly stoichiometricFactor?: number;
  /**
   * Minimum reactant conversion X_A in [0, 1] required when optimizing selectivity
   * (default 0, using the exact L'Hopital differential limit at X_A -> 0+).
   */
  readonly minConversionForSelectivity?: number;
  /** Primary objective reported at top-level `tOpt` and `primaryOptimum` (default "yield"). */
  readonly primaryObjective?: ReactionOptimizationObjective;
  /** Optional absolute tolerance on located optimal time t_opt. */
  readonly timeTolerance?: number;
}

export interface ReactionNetworkConfig {
  /**
   * Ordered species list. If omitted, deterministically inferred from
   * `initialConcentrations` and `reactions`.
   */
  readonly species?: readonly string[];
  /** Initial molar concentrations C_i(tStart) >= 0 (unlisted species default to 0). */
  readonly initialConcentrations: SpeciesValueMap;
  /** Elementary or power-law reversible/irreversible reaction steps. */
  readonly reactions: readonly ReactionStep[];
  /** Integration start time t_0 (default 0). */
  readonly tStart?: number;
  /** Integration end time t_end (>= tStart). */
  readonly tEnd: number;
  /** Optional batch temperature in Kelvin (required when Arrhenius parameters are used). */
  readonly temperatureK?: number;
  /** Optional Dormand-Prince RK45 solver parameters. */
  readonly solver?: Rk45SolverOptions;
  /** Optional target intermediate/product optimal reaction time finder settings. */
  readonly optimization?: TargetOptimizationOptions;
}

export interface TimePointProfile {
  /** Reaction time t. */
  readonly t: number;
  /** Species molar concentrations C_i(t). */
  readonly concentrations: Readonly<Record<string, number>>;
  /** Instantaneous net species formation rates dC_i/dt = R_i(C(t)). */
  readonly rates: Readonly<Record<string, number>>;
  /** Reactant conversion X_A(t) when optimization target/reactant are configured. */
  readonly conversion?: number;
  /** Target integral yield Y_P(t) when optimization target/reactant are configured. */
  readonly yield?: number;
  /** Target integral selectivity S_P(t) when optimization target/reactant are configured. */
  readonly selectivity?: number;
  /** Target instantaneous differential selectivity s_P(t) when configured. */
  readonly instantaneousSelectivity?: number;
}

export interface OptimalPointSummary {
  /** Exact optimal reaction time t_opt. */
  readonly tOpt: number;
  /** Target species concentration C_target(t_opt). */
  readonly targetConcentration: number;
  /** Limiting reactant conversion X_A(t_opt). */
  readonly conversion: number;
  /** Target integral yield Y_P(t_opt) = sigma * (C_P(t_opt) - C_P0) / C_A0. */
  readonly yield: number;
  /** Target integral selectivity S_P(t_opt) = sigma * (C_P(t_opt) - C_P0) / (C_A0 - C_A(t_opt)). */
  readonly selectivity: number;
  /** Instantaneous differential selectivity s_P(t_opt) = sigma * R_P / (-R_A). */
  readonly instantaneousSelectivity: number;
  /** Combined yield-selectivity index Y_P(t_opt) * S_P(t_opt). */
  readonly yieldSelectivityProduct: number;
  /** Net rate of target species formation dC_target/dt at t_opt. */
  readonly targetNetRate: number;
  /** Full species concentration distribution C_i(t_opt). */
  readonly concentrations: Readonly<Record<string, number>>;
}

export interface TargetOptimizationResult {
  readonly targetSpecies: string;
  readonly reactantSpecies: string;
  readonly stoichiometricFactor: number;
  readonly primaryObjective: ReactionOptimizationObjective;
  /** Optimal reaction time corresponding to `primaryObjective` (default "yield"). */
  readonly tOpt: number;
  /** Summary at `primaryObjective` optimum. */
  readonly primaryOptimum: OptimalPointSummary;
  /** Exact optimum maximizing target concentration and yield Y_P(t). */
  readonly yieldOptimum: OptimalPointSummary;
  /** Exact optimum maximizing target integral selectivity S_P(t) (subject to minConversionForSelectivity). */
  readonly selectivityOptimum: OptimalPointSummary;
  /** Exact optimum maximizing combined product Y_P(t) * S_P(t). */
  readonly yieldSelectivityProductOptimum: OptimalPointSummary;
}

export interface Rk45SolverDiagnostics {
  readonly acceptedSteps: number;
  readonly rejectedSteps: number;
  readonly functionEvaluations: number;
  readonly minAcceptedStepSize: number;
  readonly maxAcceptedStepSize: number;
  readonly rtol: number;
  readonly atol: number;
}

export interface ResolvedReactionConstants {
  readonly id: string;
  readonly kForward: number;
  readonly kReverse: number;
}

export interface ReactionNetworkSolution {
  /** Ordered species names in the network. */
  readonly species: readonly string[];
  /** Resolved isothermal rate constants for each step. */
  readonly resolvedRateConstants: readonly ResolvedReactionConstants[];
  /** Net stoichiometric matrix nu[speciesIdx][reactionIdx] = nu''_{i,j} - nu'_{i,j}. */
  readonly stoichiometricMatrix: readonly (readonly number[])[];
  /** Concentration and rate trajectory across time. */
  readonly profile: readonly TimePointProfile[];
  /** Sample timestamps matching `profile`. */
  readonly times: readonly number[];
  /** Per-species concentration arrays aligned with `times`. */
  readonly concentrationSeries: Readonly<Record<string, readonly number[]>>;
  /** Final species concentrations at `tEnd`. */
  readonly finalConcentrations: Readonly<Record<string, number>>;
  /** Adaptive Dormand-Prince RK45 solver diagnostics. */
  readonly diagnostics: Rk45SolverDiagnostics;
  /** Continuous 4th-order Dormand-Prince dense-output evaluator for any t in [tStart, tEnd]. */
  readonly evaluateAt: (t: number) => TimePointProfile;
  /** Present when `config.optimization` was provided. */
  readonly optimization?: TargetOptimizationResult;
}

// ============================================================================
// Dormand-Prince 5(4) Butcher Tableau & Dense Output Constants (DOPRI5)
// Dormand & Prince (1980), J. Comput. Appl. Math. 6(1), 19-26;
// Hairer, Norsett & Wanner (1993), Solving ODEs I, Table 5.2 & Section II.6.
// ============================================================================

const A21 = 1 / 5;

const A31 = 3 / 40;
const A32 = 9 / 40;

const A41 = 44 / 45;
const A42 = -56 / 15;
const A43 = 32 / 9;

const A51 = 19372 / 6561;
const A52 = -25360 / 2187;
const A53 = 64448 / 6561;
const A54 = -212 / 729;

const A61 = 9017 / 3168;
const A62 = -355 / 33;
const A63 = 46732 / 5247;
const A64 = 49 / 176;
const A65 = -5103 / 18656;

// 5th-order propagation weights b_i = a_{7,i} (FSAL property, b_2 = b_7 = 0)
const B1 = 35 / 384;
const B3 = 500 / 1113;
const B4 = 125 / 192;
const B5 = -2187 / 6784;
const B6 = 11 / 84;

// Error weights e_i = b_i - bHat_i (sum e_i = 0)
const E1 = 71 / 57600;
const E3 = -71 / 16695;
const E4 = 71 / 1920;
const E5 = -17253 / 339200;
const E6 = 22 / 525;
const E7 = -1 / 40;

// 4th-order C^1 dense output coefficients d_i (`CONTD5`, d_2 = 0)
const D1 = -12715105075 / 11282082432;
const D3 = 87487479700 / 32700410799;
const D4 = -10690763975 / 1880347072;
const D5 = 701980252875 / 199316789632;
const D6 = -1453857185 / 822651844;
const D7 = 69997945 / 29380423;

// ============================================================================
// Internal Compiled Representation & Trajectory Segment Storage
// ============================================================================

interface PowerTerm {
  readonly speciesIndex: number;
  readonly order: number;
}

interface StoichEntry {
  readonly speciesIndex: number;
  readonly coeff: number;
}

interface CompiledReaction {
  readonly id: string;
  readonly kForward: number;
  readonly kReverse: number;
  readonly forwardTerms: readonly PowerTerm[];
  readonly reverseTerms: readonly PowerTerm[];
  readonly netStoich: readonly StoichEntry[];
}

interface CompiledNetwork {
  readonly species: readonly string[];
  readonly speciesIndexMap: ReadonlyMap<string, number>;
  readonly y0: Float64Array;
  readonly reactions: readonly CompiledReaction[];
  readonly rawReactions: readonly ReactionStep[];
  readonly stoichiometricMatrix: number[][];
}

interface AcceptedSegment {
  readonly tStart: number;
  readonly h: number;
  readonly yStart: Float64Array;
  readonly deltaStart: Float64Array;
  readonly k1: Float64Array;
  /** Dense polynomial coefficients for displacement delta(theta) - deltaStart: c1..c4 per species. */
  readonly denseC1: Float64Array;
  readonly denseC2: Float64Array;
  readonly denseC3: Float64Array;
  readonly denseC4: Float64Array;
}

interface InternalTrajectoryContext {
  readonly network: CompiledNetwork;
  readonly tStart: number;
  readonly tEnd: number;
  readonly atol: number;
  readonly rtol: number;
  readonly segments: readonly AcceptedSegment[];
  readonly finalY: Float64Array;
  readonly finalDelta: Float64Array;
  readonly finalK: Float64Array;
}

const TRAJECTORY_CONTEXT_REGISTRY = new WeakMap<
  ReactionNetworkSolution,
  InternalTrajectoryContext
>();

// ============================================================================
// Validation & Compilation Helpers
// ============================================================================

function evaluateArrheniusRateConstant(
  params: ArrheniusParameters,
  temperatureK: number | undefined,
  stepLabel: string,
  direction: "forward" | "reverse"
): number {
  if (temperatureK === undefined || !Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError(
      `Reaction "${stepLabel}" (${direction}): positive finite temperatureK is required when Arrhenius parameters are specified.`
    );
  }
  if (!Number.isFinite(params.preExponential) || params.preExponential < 0) {
    throw new RangeError(
      `Reaction "${stepLabel}" (${direction}): Arrhenius preExponential must be a non-negative finite number.`
    );
  }
  if (!Number.isFinite(params.activationEnergyJPerMol)) {
    throw new RangeError(
      `Reaction "${stepLabel}" (${direction}): Arrhenius activationEnergyJPerMol must be finite.`
    );
  }
  return (
    params.preExponential *
    Math.exp(
      -params.activationEnergyJPerMol /
        (UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K * temperatureK)
    )
  );
}

function resolveStepRateConstants(
  step: ReactionStep,
  index: number,
  temperatureK: number | undefined
): ResolvedReactionConstants {
  const id = step.id ?? `R${index + 1}`;

  let kForward: number;
  if (step.kForward !== undefined) {
    if (!Number.isFinite(step.kForward) || step.kForward < 0) {
      throw new RangeError(
        `Reaction "${id}": kForward must be a non-negative finite number.`
      );
    }
    kForward = step.kForward;
  } else if (step.arrheniusForward !== undefined) {
    kForward = evaluateArrheniusRateConstant(
      step.arrheniusForward,
      temperatureK,
      id,
      "forward"
    );
  } else {
    throw new Error(
      `Reaction "${id}": either kForward or arrheniusForward (with temperatureK) must be provided.`
    );
  }

  let kReverse = 0;
  if (step.kReverse !== undefined) {
    if (!Number.isFinite(step.kReverse) || step.kReverse < 0) {
      throw new RangeError(
        `Reaction "${id}": kReverse must be a non-negative finite number.`
      );
    }
    kReverse = step.kReverse;
  } else if (step.arrheniusReverse !== undefined) {
    kReverse = evaluateArrheniusRateConstant(
      step.arrheniusReverse,
      temperatureK,
      id,
      "reverse"
    );
  } else if (step.equilibriumConstant !== undefined) {
    if (!Number.isFinite(step.equilibriumConstant) || step.equilibriumConstant <= 0) {
      throw new RangeError(
        `Reaction "${id}": equilibriumConstant must be a positive finite number.`
      );
    }
    kReverse = kForward / step.equilibriumConstant;
  }

  return { id, kForward, kReverse };
}

function inferOrderedSpecies(
  explicitSpecies: readonly string[] | undefined,
  initialConcentrations: SpeciesValueMap,
  reactions: readonly ReactionStep[]
): string[] {
  if (explicitSpecies !== undefined) {
    if (explicitSpecies.length === 0) {
      throw new Error("species list must not be empty when explicitly provided.");
    }
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of explicitSpecies) {
      const trimmed = s.trim();
      if (trimmed.length === 0) {
        throw new Error("species names must be non-empty strings.");
      }
      if (seen.has(trimmed)) {
        throw new Error(`Duplicate species "${trimmed}" in species array.`);
      }
      seen.add(trimmed);
      list.push(trimmed);
    }
    // Verify no unknown species appear in initialConcentrations or reactions
    for (const [key, val] of Object.entries(initialConcentrations)) {
      if (val === undefined) continue;
      if (!seen.has(key)) {
        throw new Error(
          `Species "${key}" in initialConcentrations is not listed in explicit species array.`
        );
      }
    }
    for (let j = 0; j < reactions.length; j += 1) {
      const r = reactions[j]!;
      const maps: (SpeciesValueMap | undefined)[] = [
        r.reactants,
        r.products,
        r.forwardOrders,
        r.reverseOrders,
      ];
      for (const m of maps) {
        if (!m) continue;
        for (const [key, val] of Object.entries(m)) {
          if (val === undefined) continue;
          if (!seen.has(key)) {
            throw new Error(
              `Species "${key}" in reaction "${r.id ?? `R${j + 1}`}" is not listed in explicit species array.`
            );
          }
        }
      }
    }
    return list;
  }

  const seen = new Set<string>();
  const ordered: string[] = [];
  const addMapKeys = (m: SpeciesValueMap | undefined): void => {
    if (!m) return;
    for (const [key, val] of Object.entries(m)) {
      if (val === undefined) continue;
      if (key.trim().length === 0) {
        throw new Error("Species names must be non-empty strings.");
      }
      if (!seen.has(key)) {
        seen.add(key);
        ordered.push(key);
      }
    }
  };

  addMapKeys(initialConcentrations);
  for (const r of reactions) {
    addMapKeys(r.reactants);
    addMapKeys(r.products);
    addMapKeys(r.forwardOrders);
    addMapKeys(r.reverseOrders);
  }

  if (ordered.length === 0) {
    throw new Error("Reaction network must contain at least one chemical species.");
  }
  return ordered;
}

/**
 * Builds the net stoichiometric matrix `nu[speciesIdx][reactionIdx] = nu''_{i,j} - nu'_{i,j}`.
 */
export function buildStoichiometricMatrix(
  species: readonly string[],
  reactions: readonly ReactionStep[]
): number[][] {
  const indexMap = new Map<string, number>();
  for (let i = 0; i < species.length; i += 1) {
    indexMap.set(species[i]!, i);
  }
  const matrix: number[][] = Array.from({ length: species.length }, () =>
    new Array<number>(reactions.length).fill(0)
  );

  for (let j = 0; j < reactions.length; j += 1) {
    const step = reactions[j]!;
    const id = step.id ?? `R${j + 1}`;
    for (const [sp, coeff] of Object.entries(step.reactants)) {
      if (coeff === undefined) continue;
      if (!Number.isFinite(coeff) || coeff < 0) {
        throw new RangeError(
          `Reaction "${id}": reactant stoichiometric coefficient for "${sp}" must be >= 0.`
        );
      }
      const idx = indexMap.get(sp);
      if (idx === undefined) {
        throw new Error(`Unknown reactant species "${sp}" in reaction "${id}".`);
      }
      matrix[idx]![j]! -= coeff;
    }
    for (const [sp, coeff] of Object.entries(step.products)) {
      if (coeff === undefined) continue;
      if (!Number.isFinite(coeff) || coeff < 0) {
        throw new RangeError(
          `Reaction "${id}": product stoichiometric coefficient for "${sp}" must be >= 0.`
        );
      }
      const idx = indexMap.get(sp);
      if (idx === undefined) {
        throw new Error(`Unknown product species "${sp}" in reaction "${id}".`);
      }
      matrix[idx]![j]! += coeff;
    }
  }

  return matrix;
}

function buildPowerTerms(
  defaultStoich: SpeciesValueMap,
  overrideOrders: SpeciesValueMap | undefined,
  indexMap: ReadonlyMap<string, number>,
  reactionId: string,
  direction: "forward" | "reverse"
): PowerTerm[] {
  const combined = new Map<string, number>();
  for (const [sp, coeff] of Object.entries(defaultStoich)) {
    if (coeff !== undefined && coeff !== 0) {
      combined.set(sp, coeff);
    }
  }
  if (overrideOrders !== undefined) {
    for (const [sp, order] of Object.entries(overrideOrders)) {
      if (order === undefined) continue;
      if (!Number.isFinite(order)) {
        throw new RangeError(
          `Reaction "${reactionId}" (${direction}): reaction order for "${sp}" must be finite.`
        );
      }
      combined.set(sp, order);
    }
  }

  const terms: PowerTerm[] = [];
  for (const [sp, order] of combined.entries()) {
    if (order === 0) continue;
    const speciesIndex = indexMap.get(sp);
    if (speciesIndex === undefined) {
      throw new Error(`Unknown species "${sp}" in reaction "${reactionId}".`);
    }
    terms.push({ speciesIndex, order });
  }
  return terms;
}

function compileNetwork(
  speciesInput: readonly string[] | undefined,
  initialConcentrations: SpeciesValueMap,
  reactions: readonly ReactionStep[],
  temperatureK: number | undefined
): CompiledNetwork {
  const species = inferOrderedSpecies(speciesInput, initialConcentrations, reactions);
  const speciesIndexMap = new Map<string, number>();
  for (let i = 0; i < species.length; i += 1) {
    speciesIndexMap.set(species[i]!, i);
  }

  const y0 = new Float64Array(species.length);
  for (let i = 0; i < species.length; i += 1) {
    const sp = species[i]!;
    const c0 = initialConcentrations[sp] ?? 0;
    if (!Number.isFinite(c0) || c0 < 0) {
      throw new RangeError(
        `Initial concentration for species "${sp}" must be a non-negative finite number (received ${String(c0)}).`
      );
    }
    y0[i] = c0;
  }

  const stoichiometricMatrix = buildStoichiometricMatrix(species, reactions);
  const compiledReactions: CompiledReaction[] = [];

  for (let j = 0; j < reactions.length; j += 1) {
    const step = reactions[j]!;
    const resolved = resolveStepRateConstants(step, j, temperatureK);
    const forwardTerms = buildPowerTerms(
      step.reactants,
      step.forwardOrders,
      speciesIndexMap,
      resolved.id,
      "forward"
    );
    const reverseTerms =
      resolved.kReverse > 0
        ? buildPowerTerms(
            step.products,
            step.reverseOrders,
            speciesIndexMap,
            resolved.id,
            "reverse"
          )
        : [];

    const netStoich: StoichEntry[] = [];
    for (let i = 0; i < species.length; i += 1) {
      const nu = stoichiometricMatrix[i]![j]!;
      if (nu !== 0) {
        netStoich.push({ speciesIndex: i, coeff: nu });
      }
    }

    compiledReactions.push({
      id: resolved.id,
      kForward: resolved.kForward,
      kReverse: resolved.kReverse,
      forwardTerms,
      reverseTerms,
      netStoich,
    });
  }

  return {
    species,
    speciesIndexMap,
    y0,
    reactions: compiledReactions,
    rawReactions: reactions,
    stoichiometricMatrix,
  };
}

// ============================================================================
// Fast Physical-Chemistry Rate Law Evaluation
// ============================================================================

function evalPowerProduct(y: Float64Array, terms: readonly PowerTerm[]): number {
  let prod = 1;
  for (let t = 0; t < terms.length; t += 1) {
    const term = terms[t]!;
    const cRaw = y[term.speciesIndex]!;
    const c = cRaw > 0 ? cRaw : 0;
    const order = term.order;
    if (order === 1) {
      prod *= c;
    } else if (order === 2) {
      prod *= c * c;
    } else if (c === 0) {
      if (order > 0) {
        return 0;
      }
      // Negative inhibitory order at zero concentration: regularize at machine floor
      prod *= Math.pow(1e-30, order);
    } else {
      prod *= Math.pow(c, order);
    }
    if (prod === 0) return 0;
  }
  return prod;
}

function evaluateNetworkRhs(
  network: CompiledNetwork,
  y: Float64Array,
  dydtOut: Float64Array
): void {
  dydtOut.fill(0);
  const rxns = network.reactions;
  for (let j = 0; j < rxns.length; j += 1) {
    const rxn = rxns[j]!;
    let netRate = 0;
    if (rxn.kForward > 0) {
      netRate += rxn.kForward * evalPowerProduct(y, rxn.forwardTerms);
    }
    if (rxn.kReverse > 0) {
      netRate -= rxn.kReverse * evalPowerProduct(y, rxn.reverseTerms);
    }
    if (netRate !== 0) {
      const stoich = rxn.netStoich;
      for (let s = 0; s < stoich.length; s += 1) {
        const entry = stoich[s]!;
        dydtOut[entry.speciesIndex]! += entry.coeff * netRate;
      }
    }
  }
}

/**
 * Evaluates instantaneous net step rates `r_j(C)` and species molar production
 * rates `dC_i/dt = R_i(C)` for a reaction network at a given concentration state.
 */
export function computeReactionRates(
  species: readonly string[],
  concentrations: SpeciesValueMap,
  reactions: readonly ReactionStep[],
  temperatureK?: number
): {
  readonly stepRates: readonly number[];
  readonly speciesRates: Record<string, number>;
} {
  const compiled = compileNetwork(species, concentrations, reactions, temperatureK);
  const stepRates: number[] = new Array<number>(compiled.reactions.length).fill(0);
  const dydt = new Float64Array(compiled.species.length);

  for (let j = 0; j < compiled.reactions.length; j += 1) {
    const rxn = compiled.reactions[j]!;
    const rF = rxn.kForward > 0 ? rxn.kForward * evalPowerProduct(compiled.y0, rxn.forwardTerms) : 0;
    const rR = rxn.kReverse > 0 ? rxn.kReverse * evalPowerProduct(compiled.y0, rxn.reverseTerms) : 0;
    const net = rF - rR;
    stepRates[j] = net;
    for (const entry of rxn.netStoich) {
      dydt[entry.speciesIndex]! += entry.coeff * net;
    }
  }

  const speciesRates: Record<string, number> = {};
  for (let i = 0; i < compiled.species.length; i += 1) {
    speciesRates[compiled.species[i]!] = dydt[i]!;
  }
  return { stepRates, speciesRates };
}

// ============================================================================
// Dormand-Prince RK45 Stepper & Dense Output Helpers
// ============================================================================

/**
 * Estimates optimal initial step size h_0 via Hairer, Norsett & Wanner
 * (Solving ODEs I, Section II.4, p. 169) scaled to [tStart, tEnd].
 */
function estimateInitialStepSize(
  network: CompiledNetwork,
  y0: Float64Array,
  f0: Float64Array,
  span: number,
  rtol: number,
  atol: number,
  maxStep: number
): { readonly h0: number; readonly extraEvals: number } {
  const n = y0.length;
  let sum0 = 0;
  let sum1 = 0;
  for (let i = 0; i < n; i += 1) {
    const sc = atol + rtol * Math.abs(y0[i]!);
    const r0 = y0[i]! / sc;
    const r1 = f0[i]! / sc;
    sum0 += r0 * r0;
    sum1 += r1 * r1;
  }
  const d0 = Math.sqrt(sum0 / n);
  const d1 = Math.sqrt(sum1 / n);

  let h0: number;
  if (d0 < 1e-5 || d1 < 1e-5) {
    h0 = Math.max(1e-6 * span, Number.EPSILON * 100);
  } else {
    h0 = Math.min(0.01 * (d0 / d1), span);
  }
  h0 = Math.min(h0, maxStep, span);

  const y1 = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    y1[i] = y0[i]! + h0 * f0[i]!;
  }
  const f1 = new Float64Array(n);
  evaluateNetworkRhs(network, y1, f1);

  let sum2 = 0;
  for (let i = 0; i < n; i += 1) {
    const sc = atol + rtol * Math.abs(y0[i]!);
    const diff = (f1[i]! - f0[i]!) / sc;
    sum2 += diff * diff;
  }
  const d2 = Math.sqrt(sum2 / n) / h0;
  const dMax = Math.max(d1, d2);

  let h1: number;
  if (dMax <= 1e-15) {
    h1 = Math.max(1e-6 * span, h0 * 1e-3);
  } else {
    h1 = Math.pow(0.01 / dMax, 0.2);
  }

  const hInit = Math.min(100 * h0, h1, maxStep, span);
  return {
    h0: Math.max(hInit, Number.EPSILON * 100),
    extraEvals: 1,
  };
}

/**
 * Performs a single Dormand-Prince 5th-order propagation of step `dt` from `(yStart, deltaStart, k1)`
 * without mutating input arrays, returning `delta(tStart + dt) = C(tStart + dt) - C(t0)`
 * and `y(tStart + dt) = y0 + delta(tStart + dt)`.
 */
function propagateSingleDopri5Step(
  network: CompiledNetwork,
  y0: Float64Array,
  yStart: Float64Array,
  deltaStart: Float64Array,
  k1: Float64Array,
  dt: number
): { readonly y: Float64Array; readonly delta: Float64Array; readonly dydt: Float64Array } {
  const n = y0.length;
  if (dt === 0) {
    return {
      y: yStart.slice(),
      delta: deltaStart.slice(),
      dydt: k1.slice(),
    };
  }

  const stageY = new Float64Array(n);
  const k2 = new Float64Array(n);
  const k3 = new Float64Array(n);
  const k4 = new Float64Array(n);
  const k5 = new Float64Array(n);
  const k6 = new Float64Array(n);
  const k7 = new Float64Array(n);

  for (let i = 0; i < n; i += 1) {
    stageY[i] = yStart[i]! + dt * (A21 * k1[i]!);
  }
  evaluateNetworkRhs(network, stageY, k2);

  for (let i = 0; i < n; i += 1) {
    stageY[i] = yStart[i]! + dt * (A31 * k1[i]! + A32 * k2[i]!);
  }
  evaluateNetworkRhs(network, stageY, k3);

  for (let i = 0; i < n; i += 1) {
    stageY[i] = yStart[i]! + dt * (A41 * k1[i]! + A42 * k2[i]! + A43 * k3[i]!);
  }
  evaluateNetworkRhs(network, stageY, k4);

  for (let i = 0; i < n; i += 1) {
    stageY[i] =
      yStart[i]! + dt * (A51 * k1[i]! + A52 * k2[i]! + A53 * k3[i]! + A54 * k4[i]!);
  }
  evaluateNetworkRhs(network, stageY, k5);

  for (let i = 0; i < n; i += 1) {
    stageY[i] =
      yStart[i]! +
      dt * (A61 * k1[i]! + A62 * k2[i]! + A63 * k3[i]! + A64 * k4[i]! + A65 * k5[i]!);
  }
  evaluateNetworkRhs(network, stageY, k6);

  const delta = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const stepInc =
      dt * (B1 * k1[i]! + B3 * k3[i]! + B4 * k4[i]! + B5 * k5[i]! + B6 * k6[i]!);
    const d = deltaStart[i]! + stepInc;
    delta[i] = d;
    y[i] = y0[i]! + d;
  }
  evaluateNetworkRhs(network, y, k7);

  return { y, delta, dydt: k7 };
}

/**
 * Binary search locating the accepted segment containing `t` in `[tStart, tEnd]`.
 */
function findSegmentIndex(segments: readonly AcceptedSegment[], t: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (segments[mid]!.tStart <= t) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/**
 * Evaluates 4th-order Dormand-Prince C^1 dense output (`CONTD5`) at any `t` in `[tStart, tEnd]`.
 */
function evaluateDenseAt(
  ctx: InternalTrajectoryContext,
  t: number
): { readonly y: Float64Array; readonly delta: Float64Array; readonly dydt: Float64Array } {
  const epsT = 16 * Number.EPSILON * Math.max(1, Math.abs(ctx.tStart), Math.abs(ctx.tEnd));
  if (t < ctx.tStart - epsT || t > ctx.tEnd + epsT) {
    throw new RangeError(
      `Requested evaluation time t=${String(t)} lies outside integrated interval [${String(ctx.tStart)}, ${String(ctx.tEnd)}].`
    );
  }

  const clampedT = Math.min(ctx.tEnd, Math.max(ctx.tStart, t));
  const n = ctx.network.species.length;

  if (ctx.segments.length === 0 || clampedT === ctx.tEnd) {
    if (ctx.segments.length === 0 || clampedT === ctx.tEnd) {
      return {
        y: ctx.finalY.slice(),
        delta: ctx.finalDelta.slice(),
        dydt: ctx.finalK.slice(),
      };
    }
  }
  if (clampedT === ctx.tStart) {
    const first = ctx.segments[0]!;
    return {
      y: first.yStart.slice(),
      delta: first.deltaStart.slice(),
      dydt: first.k1.slice(),
    };
  }

  const idx = findSegmentIndex(ctx.segments, clampedT);
  const seg = ctx.segments[idx]!;
  const theta = (clampedT - seg.tStart) / seg.h;
  const theta1 = 1 - theta;

  const delta = new Float64Array(n);
  const y = new Float64Array(n);
  const y0 = ctx.network.y0;
  for (let i = 0; i < n; i += 1) {
    const polyInc =
      theta *
      (seg.denseC1[i]! +
        theta1 *
          (seg.denseC2[i]! + theta * (seg.denseC3[i]! + theta1 * seg.denseC4[i]!)));
    const d = seg.deltaStart[i]! + polyInc;
    delta[i] = d;
    y[i] = y0[i]! + d;
  }

  const dydt = new Float64Array(n);
  evaluateNetworkRhs(ctx.network, y, dydt);
  return { y, delta, dydt };
}

function sanitizeConcentration(c: number, noiseFloor: number): number {
  if (c < 0 && c >= -noiseFloor) {
    return 0;
  }
  return c < 0 ? 0 : c;
}

// ============================================================================
// Reaction Engineering Metrics & Brent 1D Optimization
// ============================================================================

interface ResolvedOptBasis {
  readonly targetIndex: number;
  readonly targetSpecies: string;
  readonly reactantIndex: number;
  readonly reactantSpecies: string;
  readonly stoichiometricFactor: number;
  readonly cA0: number;
  readonly minConversion: number;
  readonly primaryObjective: ReactionOptimizationObjective;
  readonly timeTolerance: number;
}

function inferReactantSpecies(
  network: CompiledNetwork,
  targetSpecies: string
): string {
  // Prefer species with largest C_i(0) > 0 that is net-consumed in at least one reaction and != target
  let bestSpecies: string | undefined;
  let bestC0 = -1;

  for (let i = 0; i < network.species.length; i += 1) {
    const sp = network.species[i]!;
    if (sp === targetSpecies) continue;
    const c0 = network.y0[i]!;
    if (c0 <= 0) continue;
    const row = network.stoichiometricMatrix[i]!;
    const isConsumedSomewhere = row.some((nu) => nu < 0);
    if (isConsumedSomewhere && c0 > bestC0) {
      bestC0 = c0;
      bestSpecies = sp;
    }
  }

  if (bestSpecies !== undefined) {
    return bestSpecies;
  }

  // Fallback: any species != targetSpecies with highest C_i(0) > 0
  for (let i = 0; i < network.species.length; i += 1) {
    const sp = network.species[i]!;
    if (sp === targetSpecies) continue;
    const c0 = network.y0[i]!;
    if (c0 > 0 && c0 > bestC0) {
      bestC0 = c0;
      bestSpecies = sp;
    }
  }

  if (bestSpecies === undefined) {
    throw new Error(
      `Cannot infer limiting reactantSpecies for target "${targetSpecies}": specify reactantSpecies explicitly with positive initial concentration.`
    );
  }
  return bestSpecies;
}

function resolveOptimizationBasis(
  ctx: InternalTrajectoryContext,
  options: TargetOptimizationOptions
): ResolvedOptBasis {
  const targetIndex = ctx.network.speciesIndexMap.get(options.targetSpecies);
  if (targetIndex === undefined) {
    throw new Error(
      `Optimization targetSpecies "${options.targetSpecies}" does not exist in network species [${ctx.network.species.join(", ")}].`
    );
  }

  const reactantSpecies =
    options.reactantSpecies ?? inferReactantSpecies(ctx.network, options.targetSpecies);
  const reactantIndex = ctx.network.speciesIndexMap.get(reactantSpecies);
  if (reactantIndex === undefined) {
    throw new Error(
      `Optimization reactantSpecies "${reactantSpecies}" does not exist in network species [${ctx.network.species.join(", ")}].`
    );
  }

  const cA0 = ctx.network.y0[reactantIndex]!;
  if (cA0 <= 0) {
    throw new RangeError(
      `Limiting reactant "${reactantSpecies}" must have strictly positive initial concentration C_0 > 0 (received ${String(cA0)}).`
    );
  }

  const stoichiometricFactor = options.stoichiometricFactor ?? 1;
  if (!Number.isFinite(stoichiometricFactor) || stoichiometricFactor <= 0) {
    throw new RangeError("stoichiometricFactor must be a positive finite number.");
  }

  const minConversion = options.minConversionForSelectivity ?? 0;
  if (!Number.isFinite(minConversion) || minConversion < 0 || minConversion > 1) {
    throw new RangeError("minConversionForSelectivity must lie in [0, 1].");
  }

  const span = Math.max(0, ctx.tEnd - ctx.tStart);
  const defaultTol = 1e-11 * span + 1e-13;
  const timeTolerance = options.timeTolerance ?? defaultTol;
  if (!Number.isFinite(timeTolerance) || timeTolerance <= 0) {
    throw new RangeError("timeTolerance must be a positive finite number.");
  }

  return {
    targetIndex,
    targetSpecies: options.targetSpecies,
    reactantIndex,
    reactantSpecies,
    stoichiometricFactor,
    cA0,
    minConversion,
    primaryObjective: options.primaryObjective ?? "yield",
    timeTolerance,
  };
}

interface StateMetrics {
  readonly conversion: number;
  readonly yield: number;
  readonly selectivity: number;
  readonly instantaneousSelectivity: number;
  readonly yieldSelectivityProduct: number;
}

function computeMetricsFromDisplacement(
  basis: ResolvedOptBasis,
  delta: Float64Array,
  dydt: Float64Array
): StateMetrics {
  const consumedA = -delta[basis.reactantIndex]!;
  const formedP = delta[basis.targetIndex]!;
  const rA = dydt[basis.reactantIndex]!;
  const rP = dydt[basis.targetIndex]!;

  const conversion = consumedA / basis.cA0;
  const yld = (basis.stoichiometricFactor * formedP) / basis.cA0;

  let instSelectivity = 0;
  if (-rA > 1e-300) {
    instSelectivity = Math.max(0, (basis.stoichiometricFactor * rP) / -rA);
  }

  let selectivity: number;
  if (consumedA > 1e-300) {
    selectivity = Math.max(0, (basis.stoichiometricFactor * formedP) / consumedA);
  } else {
    // Exact L'Hopital differential limit as X_A -> 0+
    selectivity = instSelectivity;
  }

  return {
    conversion,
    yield: yld,
    selectivity,
    instantaneousSelectivity: instSelectivity,
    yieldSelectivityProduct: Math.max(0, yld) * selectivity,
  };
}

function buildTimePointProfile(
  ctx: InternalTrajectoryContext,
  t: number,
  y: Float64Array,
  delta: Float64Array,
  dydt: Float64Array,
  basis: ResolvedOptBasis | undefined
): TimePointProfile {
  const noiseFloor = 100 * ctx.atol;
  const concentrations: Record<string, number> = {};
  const rates: Record<string, number> = {};
  for (let i = 0; i < ctx.network.species.length; i += 1) {
    const sp = ctx.network.species[i]!;
    concentrations[sp] = sanitizeConcentration(y[i]!, noiseFloor);
    rates[sp] = dydt[i]!;
  }

  if (basis === undefined) {
    return { t, concentrations, rates };
  }

  const m = computeMetricsFromDisplacement(basis, delta, dydt);
  return {
    t,
    concentrations,
    rates,
    conversion: m.conversion,
    yield: m.yield,
    selectivity: m.selectivity,
    instantaneousSelectivity: m.instantaneousSelectivity,
  };
}

/**
 * Brent's 1D derivative-free maximization (parabolic interpolation + golden-section search)
 * on smooth sub-interval `[a, b]`, also checking exact endpoints `a` and `b`.
 */
function brentMaximizeOnInterval(
  fn: (t: number) => number,
  aInit: number,
  bInit: number,
  absTol: number
): { readonly tOpt: number; readonly fOpt: number } {
  if (bInit <= aInit) {
    return { tOpt: aInit, fOpt: fn(aInit) };
  }

  const CGOLD = 0.3819660112501051; // (3 - sqrt(5)) / 2
  const ZEPS = 1e-15;

  let a = aInit;
  let b = bInit;
  let x = a + CGOLD * (b - a);
  let w = x;
  let v = x;
  let fx = fn(x);
  let fw = fx;
  let fv = fx;
  let d = 0;
  let e = 0;

  for (let iter = 0; iter < 80; iter += 1) {
    const xm = 0.5 * (a + b);
    const tol1 = Number.EPSILON * Math.abs(x) + absTol;
    const tol2 = 2 * tol1;

    if (Math.abs(x - xm) <= tol2 - 0.5 * (b - a)) {
      break;
    }

    let useGolden = true;
    if (Math.abs(e) > tol1) {
      // Attempt inverse parabolic interpolation for maximum
      const r = (x - w) * (fx - fv);
      let q = (x - v) * (fx - fw);
      let p = (x - v) * q - (x - w) * r;
      q = 2 * (q - r);
      if (q > 0) {
        p = -p;
      }
      q = Math.abs(q);
      const etemp = e;
      e = d;

      if (
        Math.abs(p) < Math.abs(0.5 * q * etemp) &&
        p > q * (a - x) &&
        p < q * (b - x)
      ) {
        d = p / q;
        const uTrial = x + d;
        if (uTrial - a < tol2 || b - uTrial < tol2) {
          d = xm - x >= 0 ? tol1 : -tol1;
        }
        useGolden = false;
      }
    }

    if (useGolden) {
      e = x >= xm ? a - x : b - x;
      d = CGOLD * e;
    }

    const u = Math.abs(d) >= tol1 ? x + d : x + (d >= 0 ? tol1 : -tol1);
    const fu = fn(u);

    if (fu >= fx) {
      if (u >= x) {
        a = x;
      } else {
        b = x;
      }
      v = w;
      fv = fw;
      w = x;
      fw = fx;
      x = u;
      fx = fu;
    } else {
      if (u < x) {
        a = u;
      } else {
        b = u;
      }
      if (fu >= fw || w === x) {
        v = w;
        fv = fw;
        w = u;
        fw = fu;
      } else if (fu >= fv || v === x || v === w) {
        v = u;
        fv = fu;
      }
    }

    if (Math.abs(b - a) <= ZEPS) {
      break;
    }
  }

  let bestT = x;
  let bestF = fx;

  const fa = fn(aInit);
  if (fa > bestF || (fa === bestF && aInit < bestT)) {
    bestT = aInit;
    bestF = fa;
  }
  const fb = fn(bInit);
  if (fb > bestF) {
    bestT = bInit;
    bestF = fb;
  }

  return { tOpt: bestT, fOpt: bestF };
}

/**
 * Refines root `g(t) = target` on `[tLeft, tRight]` inside a single segment via bisection + secant.
 */
function findConversionCrossingInSegment(
  ctx: InternalTrajectoryContext,
  seg: AcceptedSegment,
  basis: ResolvedOptBasis,
  tLeftInit: number,
  tRightInit: number,
  tol: number
): number {
  const evalDiff = (t: number): number => {
    const state = propagateSingleDopri5Step(
      ctx.network,
      ctx.network.y0,
      seg.yStart,
      seg.deltaStart,
      seg.k1,
      t - seg.tStart
    );
    const conv = -state.delta[basis.reactantIndex]! / basis.cA0;
    return conv - basis.minConversion;
  };

  let a = tLeftInit;
  let b = tRightInit;
  let fa = evalDiff(a);
  let fb = evalDiff(b);
  if (Math.abs(fa) <= 1e-15) return a;
  if (Math.abs(fb) <= 1e-15) return b;

  for (let iter = 0; iter < 60; iter += 1) {
    if (Math.abs(b - a) <= tol) break;
    const mid = 0.5 * (a + b);
    const fm = evalDiff(mid);
    if (fm === 0) return mid;
    if ((fa < 0 && fm >= 0) || (fa >= 0 && fm < 0)) {
      b = mid;
      fb = fm;
    } else {
      a = mid;
      fa = fm;
    }
    void fb;
  }
  return 0.5 * (a + b);
}

function makeOptimalSummary(
  ctx: InternalTrajectoryContext,
  basis: ResolvedOptBasis,
  tOpt: number,
  y: Float64Array,
  delta: Float64Array,
  dydt: Float64Array
): OptimalPointSummary {
  const noiseFloor = 100 * ctx.atol;
  const concentrations: Record<string, number> = {};
  for (let i = 0; i < ctx.network.species.length; i += 1) {
    concentrations[ctx.network.species[i]!] = sanitizeConcentration(y[i]!, noiseFloor);
  }
  const metrics = computeMetricsFromDisplacement(basis, delta, dydt);
  return {
    tOpt,
    targetConcentration: concentrations[basis.targetSpecies]!,
    conversion: metrics.conversion,
    yield: metrics.yield,
    selectivity: metrics.selectivity,
    instantaneousSelectivity: metrics.instantaneousSelectivity,
    yieldSelectivityProduct: metrics.yieldSelectivityProduct,
    targetNetRate: dydt[basis.targetIndex]!,
    concentrations,
  };
}

function locateObjectiveOptimum(
  ctx: InternalTrajectoryContext,
  basis: ResolvedOptBasis,
  objective: ReactionOptimizationObjective,
  enforceMinConversion: boolean
): OptimalPointSummary {
  if (ctx.segments.length === 0) {
    return makeOptimalSummary(
      ctx,
      basis,
      ctx.tStart,
      ctx.finalY,
      ctx.finalDelta,
      ctx.finalK
    );
  }

  const minConv = enforceMinConversion ? basis.minConversion : 0;
  const SUBDIV = 8;

  const extractScore = (m: StateMetrics): number => {
    if (objective === "yield") return m.yield;
    if (objective === "selectivity") return m.selectivity;
    return m.yieldSelectivityProduct;
  };

  // Coarse dense-output scan across all segments (SUBDIV points per segment)
  interface SegmentCandidate {
    readonly segIndex: number;
    readonly tLo: number;
    readonly tHi: number;
    readonly coarseMax: number;
  }

  const candidates: SegmentCandidate[] = [];
  let globalCoarseMax = Number.NEGATIVE_INFINITY;

  for (let sIdx = 0; sIdx < ctx.segments.length; sIdx += 1) {
    const seg = ctx.segments[sIdx]!;
    const sampleT: number[] = [];
    const sampleConv: number[] = [];
    const sampleScore: number[] = [];

    for (let k = 0; k <= SUBDIV; k += 1) {
      const t = k === SUBDIV ? seg.tStart + seg.h : seg.tStart + (k / SUBDIV) * seg.h;
      const dense = evaluateDenseAt(ctx, t);
      const m = computeMetricsFromDisplacement(basis, dense.delta, dense.dydt);
      sampleT.push(t);
      sampleConv.push(m.conversion);
      sampleScore.push(extractScore(m));
    }

    // Determine feasible sub-intervals within this segment
    let segHasFeasible = false;
    let segBest = Number.NEGATIVE_INFINITY;
    let tFeasibleLo = seg.tStart + seg.h;
    let tFeasibleHi = seg.tStart;

    for (let k = 0; k < SUBDIV; k += 1) {
      const c0 = sampleConv[k]!;
      const c1 = sampleConv[k + 1]!;
      const t0 = sampleT[k]!;
      const t1 = sampleT[k + 1]!;

      if (minConv <= 0 || (c0 >= minConv && c1 >= minConv)) {
        segHasFeasible = true;
        tFeasibleLo = Math.min(tFeasibleLo, t0);
        tFeasibleHi = Math.max(tFeasibleHi, t1);
        segBest = Math.max(segBest, sampleScore[k]!, sampleScore[k + 1]!);
      } else if ((c0 < minConv && c1 >= minConv) || (c0 >= minConv && c1 < minConv)) {
        segHasFeasible = true;
        const tCross = findConversionCrossingInSegment(
          ctx,
          seg,
          basis,
          t0,
          t1,
          basis.timeTolerance * 0.1
        );
        if (c0 < minConv) {
          tFeasibleLo = Math.min(tFeasibleLo, tCross);
          tFeasibleHi = Math.max(tFeasibleHi, t1);
          segBest = Math.max(segBest, sampleScore[k + 1]!);
        } else {
          tFeasibleLo = Math.min(tFeasibleLo, t0);
          tFeasibleHi = Math.max(tFeasibleHi, tCross);
          segBest = Math.max(segBest, sampleScore[k]!);
        }
      }
    }

    if (segHasFeasible && tFeasibleHi >= tFeasibleLo) {
      // Check if segment contains an interior local peak or competitive value
      let hasLocalPeak = false;
      for (let k = 1; k < SUBDIV; k += 1) {
        if (
          (minConv <= 0 || sampleConv[k]! >= minConv) &&
          sampleScore[k]! >= sampleScore[k - 1]! &&
          sampleScore[k]! >= sampleScore[k + 1]!
        ) {
          hasLocalPeak = true;
          break;
        }
      }
      if (segBest > globalCoarseMax) {
        globalCoarseMax = segBest;
      }
      candidates.push({
        segIndex: sIdx,
        tLo: tFeasibleLo,
        tHi: tFeasibleHi,
        coarseMax: hasLocalPeak ? segBest + 1e-3 : segBest,
      });
    }
  }

  // Fallback if minConversion was never reached anywhere on [tStart, tEnd]:
  // evaluate at the point of highest conversion in the trajectory.
  if (candidates.length === 0) {
    return locateObjectiveOptimum(ctx, basis, objective, false);
  }

  // Refine top candidate segments via smooth single-step DOPRI5 + Brent maximization
  const threshold =
    globalCoarseMax > 0 ? globalCoarseMax * 0.95 - 1e-6 : globalCoarseMax - 1e-3;

  let bestT = ctx.tStart;
  let bestScore = Number.NEGATIVE_INFINITY;
  let bestState: { y: Float64Array; delta: Float64Array; dydt: Float64Array } | undefined;

  for (const cand of candidates) {
    if (cand.coarseMax < threshold) continue;
    const seg = ctx.segments[cand.segIndex]!;

    const evalExactInSeg = (t: number): number => {
      const st = propagateSingleDopri5Step(
        ctx.network,
        ctx.network.y0,
        seg.yStart,
        seg.deltaStart,
        seg.k1,
        t - seg.tStart
      );
      const m = computeMetricsFromDisplacement(basis, st.delta, st.dydt);
      if (minConv > 0 && m.conversion < minConv - 1e-12) {
        return Number.NEGATIVE_INFINITY;
      }
      return extractScore(m);
    };

    const refined = brentMaximizeOnInterval(
      evalExactInSeg,
      cand.tLo,
      cand.tHi,
      basis.timeTolerance
    );

    if (
      refined.fOpt > bestScore ||
      (refined.fOpt === bestScore && refined.tOpt < bestT)
    ) {
      bestScore = refined.fOpt;
      bestT = refined.tOpt;
      bestState = propagateSingleDopri5Step(
        ctx.network,
        ctx.network.y0,
        seg.yStart,
        seg.deltaStart,
        seg.k1,
        bestT - seg.tStart
      );
    }
  }

  const finalBestState =
    bestState ?? evaluateDenseAt(ctx, bestT);

  return makeOptimalSummary(
    ctx,
    basis,
    bestT,
    finalBestState.y,
    finalBestState.delta,
    finalBestState.dydt
  );
}

function runTargetOptimization(
  ctx: InternalTrajectoryContext,
  options: TargetOptimizationOptions
): TargetOptimizationResult {
  const basis = resolveOptimizationBasis(ctx, options);

  const yieldOptimum = locateObjectiveOptimum(ctx, basis, "yield", false);
  const selectivityOptimum = locateObjectiveOptimum(ctx, basis, "selectivity", true);
  const yieldSelectivityProductOptimum = locateObjectiveOptimum(
    ctx,
    basis,
    "yield_selectivity_product",
    basis.minConversion > 0
  );

  const primaryOptimum =
    basis.primaryObjective === "yield"
      ? yieldOptimum
      : basis.primaryObjective === "selectivity"
        ? selectivityOptimum
        : yieldSelectivityProductOptimum;

  return {
    targetSpecies: basis.targetSpecies,
    reactantSpecies: basis.reactantSpecies,
    stoichiometricFactor: basis.stoichiometricFactor,
    primaryObjective: basis.primaryObjective,
    tOpt: primaryOptimum.tOpt,
    primaryOptimum,
    yieldOptimum,
    selectivityOptimum,
    yieldSelectivityProductOptimum,
  };
}

// ============================================================================
// Public Main Integrator & Optimizer Entry Points
// ============================================================================

/**
 * Integrates a multi-reaction batch kinetic network using the adaptive
 * 7-stage Dormand-Prince RK45(4) method with continuous dense output and
 * optional exact optimal intermediate reaction time (`tOpt`) location.
 */
export function integrateReactionNetwork(
  config: ReactionNetworkConfig
): ReactionNetworkSolution {
  const tStart = config.tStart ?? 0;
  const tEnd = config.tEnd;
  if (!Number.isFinite(tStart) || !Number.isFinite(tEnd)) {
    throw new RangeError("tStart and tEnd must be finite numbers.");
  }
  if (tEnd < tStart) {
    throw new RangeError(
      `tEnd (${String(tEnd)}) must be greater than or equal to tStart (${String(tStart)}).`
    );
  }

  const solver = config.solver ?? {};
  const rtol = solver.rtol ?? 1e-9;
  const atol = solver.atol ?? 1e-12;
  const maxSteps = solver.maxSteps ?? 100_000;
  if (!Number.isFinite(rtol) || rtol <= 0) {
    throw new RangeError("solver.rtol must be a positive finite number.");
  }
  if (!Number.isFinite(atol) || atol <= 0) {
    throw new RangeError("solver.atol must be a positive finite number.");
  }
  if (!Number.isInteger(maxSteps) || maxSteps <= 0) {
    throw new RangeError("solver.maxSteps must be a positive integer.");
  }

  const span = tEnd - tStart;
  const maxStep = solver.maxStep ?? (span > 0 ? span : 1);
  if (!Number.isFinite(maxStep) || maxStep <= 0) {
    throw new RangeError("solver.maxStep must be a positive finite number.");
  }
  if (solver.initialStep !== undefined && (!Number.isFinite(solver.initialStep) || solver.initialStep <= 0)) {
    throw new RangeError("solver.initialStep must be a positive finite number.");
  }
  const minStep = solver.minStep ?? 0;
  if (!Number.isFinite(minStep) || minStep < 0) {
    throw new RangeError("solver.minStep must be a non-negative finite number.");
  }

  if (solver.sampleTimes !== undefined) {
    const epsT = 16 * Number.EPSILON * Math.max(1, Math.abs(tStart), Math.abs(tEnd));
    for (let k = 0; k < solver.sampleTimes.length; k += 1) {
      const ts = solver.sampleTimes[k]!;
      if (!Number.isFinite(ts) || ts < tStart - epsT || ts > tEnd + epsT) {
        throw new RangeError(
          `solver.sampleTimes[${String(k)}]=${String(ts)} must lie within [${String(tStart)}, ${String(tEnd)}].`
        );
      }
      if (k > 0 && ts < solver.sampleTimes[k - 1]!) {
        throw new RangeError("solver.sampleTimes must be sorted in non-decreasing order.");
      }
    }
  }

  const network = compileNetwork(
    config.species,
    config.initialConcentrations,
    config.reactions,
    config.temperatureK
  );
  const n = network.species.length;

  let t = tStart;
  let y = network.y0.slice();
  let delta = new Float64Array(n);
  let k1 = new Float64Array(n);
  evaluateNetworkRhs(network, y, k1);
  let functionEvaluations = 1;

  const segments: AcceptedSegment[] = [];
  const nativeTimes: number[] = [tStart];
  const nativeY: Float64Array[] = [y.slice()];
  const nativeDelta: Float64Array[] = [delta.slice()];
  const nativeK: Float64Array[] = [k1.slice()];

  let acceptedSteps = 0;
  let rejectedSteps = 0;
  let minAcceptedStepSize = span;
  let maxAcceptedStepSize = 0;

  if (span > 0) {
    let h: number;
    if (solver.initialStep !== undefined) {
      h = Math.min(solver.initialStep, maxStep, span);
    } else {
      const est = estimateInitialStepSize(network, y, k1, span, rtol, atol, maxStep);
      h = est.h0;
      functionEvaluations += est.extraEvals;
    }

    const stageY = new Float64Array(n);
    const k2 = new Float64Array(n);
    const k3 = new Float64Array(n);
    const k4 = new Float64Array(n);
    const k5 = new Float64Array(n);
    const k6 = new Float64Array(n);
    const k7 = new Float64Array(n);
    const stepInc = new Float64Array(n);
    const yNext = new Float64Array(n);
    const deltaNext = new Float64Array(n);

    const SAFETY = 0.9;
    const FAC_MIN = 0.2;
    const FAC_MAX = 5.0;

    let totalAttempts = 0;
    while (t < tEnd) {
      if (totalAttempts >= maxSteps) {
        throw new Error(
          `RK45 solver exceeded maxSteps (${String(maxSteps)}) at t=${String(t)} before reaching tEnd=${String(tEnd)}.`
        );
      }

      const remaining = tEnd - t;
      if (remaining <= 16 * Number.EPSILON * Math.max(1, Math.abs(t), Math.abs(tEnd))) {
        t = tEnd;
        break;
      }
      if (h > remaining) {
        h = remaining;
      }

      const minAllowable = Math.max(minStep, 16 * Number.EPSILON * Math.abs(t));
      if (h < minAllowable && remaining > minAllowable) {
        throw new Error(
          `RK45 step size underflow (h=${String(h)}) at t=${String(t)}; system may be severely stiff.`
        );
      }

      totalAttempts += 1;

      // Stages 2..6
      for (let i = 0; i < n; i += 1) {
        stageY[i] = y[i]! + h * (A21 * k1[i]!);
      }
      evaluateNetworkRhs(network, stageY, k2);

      for (let i = 0; i < n; i += 1) {
        stageY[i] = y[i]! + h * (A31 * k1[i]! + A32 * k2[i]!);
      }
      evaluateNetworkRhs(network, stageY, k3);

      for (let i = 0; i < n; i += 1) {
        stageY[i] = y[i]! + h * (A41 * k1[i]! + A42 * k2[i]! + A43 * k3[i]!);
      }
      evaluateNetworkRhs(network, stageY, k4);

      for (let i = 0; i < n; i += 1) {
        stageY[i] =
          y[i]! + h * (A51 * k1[i]! + A52 * k2[i]! + A53 * k3[i]! + A54 * k4[i]!);
      }
      evaluateNetworkRhs(network, stageY, k5);

      for (let i = 0; i < n; i += 1) {
        stageY[i] =
          y[i]! +
          h * (A61 * k1[i]! + A62 * k2[i]! + A63 * k3[i]! + A64 * k4[i]! + A65 * k5[i]!);
      }
      evaluateNetworkRhs(network, stageY, k6);

      // 5th-order propagation & Stage 7 (FSAL)
      for (let i = 0; i < n; i += 1) {
        const inc =
          h * (B1 * k1[i]! + B3 * k3[i]! + B4 * k4[i]! + B5 * k5[i]! + B6 * k6[i]!);
        stepInc[i] = inc;
        const dNext = delta[i]! + inc;
        deltaNext[i] = dNext;
        yNext[i] = network.y0[i]! + dNext;
      }
      evaluateNetworkRhs(network, yNext, k7);
      functionEvaluations += 6;

      // Scaled RMS local error norm
      let errSqSum = 0;
      let hasNonFinite = false;
      for (let i = 0; i < n; i += 1) {
        const yn = yNext[i]!;
        if (!Number.isFinite(yn)) {
          hasNonFinite = true;
          break;
        }
        const errI =
          h *
          (E1 * k1[i]! +
            E3 * k3[i]! +
            E4 * k4[i]! +
            E5 * k5[i]! +
            E6 * k6[i]! +
            E7 * k7[i]!);
        const sc = atol + rtol * Math.max(Math.abs(y[i]!), Math.abs(yn));
        const ratio = errI / sc;
        errSqSum += ratio * ratio;
      }

      if (hasNonFinite) {
        rejectedSteps += 1;
        h *= FAC_MIN;
        continue;
      }

      const errNorm = Math.sqrt(errSqSum / n);

      if (errNorm <= 1) {
        // Accept step & build 4th-order C^1 dense output coefficients (`CONTD5`)
        const denseC1 = new Float64Array(n);
        const denseC2 = new Float64Array(n);
        const denseC3 = new Float64Array(n);
        const denseC4 = new Float64Array(n);

        for (let i = 0; i < n; i += 1) {
          const ydiff = stepInc[i]!;
          const bspl = h * k1[i]! - ydiff;
          denseC1[i] = ydiff;
          denseC2[i] = bspl;
          denseC3[i] = ydiff - h * k7[i]! - bspl;
          denseC4[i] =
            h *
            (D1 * k1[i]! +
              D3 * k3[i]! +
              D4 * k4[i]! +
              D5 * k5[i]! +
              D6 * k6[i]! +
              D7 * k7[i]!);
        }

        segments.push({
          tStart: t,
          h,
          yStart: y,
          deltaStart: delta,
          k1,
          denseC1,
          denseC2,
          denseC3,
          denseC4,
        });

        acceptedSteps += 1;
        if (h < minAcceptedStepSize) minAcceptedStepSize = h;
        if (h > maxAcceptedStepSize) maxAcceptedStepSize = h;

        const nextT = h === remaining ? tEnd : t + h;
        t = nextT;
        y = yNext.slice();
        delta = deltaNext.slice();
        k1 = k7.slice(); // FSAL reuse!

        nativeTimes.push(t);
        nativeY.push(y);
        nativeDelta.push(delta);
        nativeK.push(k1);

        const factor =
          errNorm === 0
            ? FAC_MAX
            : Math.min(FAC_MAX, Math.max(FAC_MIN, SAFETY * Math.pow(errNorm, -0.2)));
        h = Math.min(maxStep, h * factor);
      } else {
        rejectedSteps += 1;
        const factor = Math.max(
          0.1,
          Math.min(1.0, SAFETY * Math.pow(errNorm, -0.2))
        );
        h *= factor;
      }
    }
  } else {
    minAcceptedStepSize = 0;
    maxAcceptedStepSize = 0;
  }

  const ctx: InternalTrajectoryContext = {
    network,
    tStart,
    tEnd,
    atol,
    rtol,
    segments,
    finalY: y,
    finalDelta: delta,
    finalK: k1,
  };

  const optBasis =
    config.optimization !== undefined
      ? resolveOptimizationBasis(ctx, config.optimization)
      : undefined;

  // Build requested profile (either native accepted grid or dense-interpolated sampleTimes)
  let profile: TimePointProfile[];
  let times: number[];
  if (solver.sampleTimes !== undefined) {
    times = [...solver.sampleTimes];
    profile = times.map((ts) => {
      const st = evaluateDenseAt(ctx, ts);
      return buildTimePointProfile(ctx, ts, st.y, st.delta, st.dydt, optBasis);
    });
  } else {
    times = nativeTimes;
    profile = nativeTimes.map((ts, idx) =>
      buildTimePointProfile(
        ctx,
        ts,
        nativeY[idx]!,
        nativeDelta[idx]!,
        nativeK[idx]!,
        optBasis
      )
    );
  }

  const concentrationSeries: Record<string, number[]> = {};
  for (const sp of network.species) {
    concentrationSeries[sp] = profile.map((pt) => pt.concentrations[sp]!);
  }

  const noiseFloor = 100 * atol;
  const finalConcentrations: Record<string, number> = {};
  for (let i = 0; i < n; i += 1) {
    finalConcentrations[network.species[i]!] = sanitizeConcentration(y[i]!, noiseFloor);
  }

  const optimization =
    config.optimization !== undefined
      ? runTargetOptimization(ctx, config.optimization)
      : undefined;

  const evaluateAt = (queryT: number): TimePointProfile => {
    const st = evaluateDenseAt(ctx, queryT);
    return buildTimePointProfile(
      ctx,
      Math.min(tEnd, Math.max(tStart, queryT)),
      st.y,
      st.delta,
      st.dydt,
      optBasis
    );
  };

  const resolvedRateConstants: ResolvedReactionConstants[] = network.reactions.map(
    (r) => ({
      id: r.id,
      kForward: r.kForward,
      kReverse: r.kReverse,
    })
  );

  const solution: ReactionNetworkSolution = {
    species: network.species,
    resolvedRateConstants,
    stoichiometricMatrix: network.stoichiometricMatrix,
    profile,
    times,
    concentrationSeries,
    finalConcentrations,
    diagnostics: {
      acceptedSteps,
      rejectedSteps,
      functionEvaluations,
      minAcceptedStepSize,
      maxAcceptedStepSize,
      rtol,
      atol,
    },
    evaluateAt,
    ...(optimization !== undefined ? { optimization } : {}),
  };

  TRAJECTORY_CONTEXT_REGISTRY.set(solution, ctx);
  return solution;
}

/**
 * Locates exact optimal reaction time `tOpt` maximizing target intermediate
 * yield, integral selectivity, and yield-selectivity product.
 *
 * Accepts either a `ReactionNetworkConfig` (integrating via Dormand-Prince RK45)
 * or an already-integrated `ReactionNetworkSolution` (reusing its adaptive
 * trajectory segments in sub-millisecond time so multiple intermediates can be
 * optimized without re-integrating).
 */
export function findOptimalReactionTime(
  configOrSolution: ReactionNetworkConfig | ReactionNetworkSolution,
  options: TargetOptimizationOptions
): TargetOptimizationResult {
  if ("evaluateAt" in configOrSolution) {
    const ctx = TRAJECTORY_CONTEXT_REGISTRY.get(configOrSolution);
    if (ctx === undefined) {
      throw new Error(
        "Provided ReactionNetworkSolution was not created by integrateReactionNetwork."
      );
    }
    return runTargetOptimization(ctx, options);
  }

  const sol = integrateReactionNetwork({
    ...configOrSolution,
    optimization: options,
  });
  return sol.optimization!;
}
