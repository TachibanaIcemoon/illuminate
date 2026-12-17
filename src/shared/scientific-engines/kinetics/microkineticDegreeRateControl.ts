/**
 * Mean-Field Catalytic Cycle Steady-State Coverage & Campbell's Degree of Rate Control (X_RC)
 *
 * Solves steady-state site balances for multi-step heterogeneous/homogeneous catalytic cycles
 * (e.g. `A + * <-> A* -> B* <-> B + *`, dual-site Langmuir-Hinshelwood, spectator poisoning,
 * and branched parallel networks) via damped Newton-Raphson with implicit-Euler pseudo-transient
 * continuation safeguards, and computes:
 * - Steady-state surface coverages (theta_*, theta_i), site fractions, and MARI identification
 * - Elementary step forward/reverse/net rates, microscopic reversibility z_i = r_i^- / r_i^+,
 *   and dimensionless De Donder affinities A_i / (R T) = ln(r_i^+ / r_i^-)
 * - Campbell's kinetic Degree of Rate Control:
 *     X_RC,i = (k_i^+ / TOF) * (d TOF / d k_i^+)_{k_{j != i}^+, K_i}
 *   via central finite differences holding step equilibrium constant K_i = k_i^+ / k_i^- fixed
 *   (perturbing transition-state barrier G_i^dagger alone), verifying sum_i X_RC,i = 1
 * - Individual forward/reverse rate-constant elasticities (X_fwd,i + X_rev,i = X_RC,i)
 * - Stegelmann-Andreasen-Campbell Degree of Thermodynamic Rate Control (X_TRC,m) for adsorbates
 * - Apparent macroscopic reaction orders alpha_g = d ln(TOF) / d ln(a_g)
 * - Mao-Campbell / Temkin apparent activation energy E_app (kJ/mol)
 *
 * References:
 * - C. T. Campbell, Top. Catal. 1994, 1, 353-360; J. Catal. 2001, 204, 520-524.
 * - C. Stegelmann, A. Andreasen, C. T. Campbell, J. Am. Chem. Soc. 2009, 131, 8077-8082.
 * - C. T. Campbell, ACS Catal. 2017, 7, 2770-2779.
 * - Z. Mao, C. T. Campbell, ACS Catal. 2019, 9, 9465-9473.
 */

export const GAS_CONSTANT_KJ_PER_MOL_K = 8.314462618e-3;

export interface AdsorbedSpeciesSpec {
  /** Unique identifier of the adsorbed surface intermediate (e.g. "A*", "B*", "O*"). */
  id: string;
  /** Number of active sites occupied per molecule of this intermediate (default: 1). */
  siteOccupancy?: number;
}

export interface ElementaryCatalyticStep {
  /** Unique step identifier (e.g. "step1_ads_A"). */
  id: string;
  /** Optional human-readable reaction equation (e.g. "A + * <-> A*"). */
  label?: string;
  /**
   * Reactant stoichiometry map `{ speciesId: stoichiometricCount }`.
   * May include free sites (`"*"`), adsorbed intermediates (`"A*"`), and gas/fluid species (`"A"`).
   */
  reactants: Readonly<Record<string, number>>;
  /**
   * Product stoichiometry map `{ speciesId: stoichiometricCount }`.
   * May include free sites (`"*"`), adsorbed intermediates (`"B*"`), and gas/fluid species (`"B"`).
   */
  products: Readonly<Record<string, number>>;
  /** Forward intrinsic rate constant k_i^+ (> 0). */
  kForward: number;
  /** Reverse intrinsic rate constant k_i^- (>= 0; 0 for irreversible steps). Default: 0. */
  kReverse?: number;
  /** Optional forward activation barrier E_{a,i}^+ (kJ/mol) for E_app evaluation. */
  eaForwardKjPerMol?: number;
  /** Optional reverse activation barrier E_{a,i}^- (kJ/mol) for reversible-step E_app evaluation. */
  eaReverseKjPerMol?: number;
}

export interface NewtonSolverOptions {
  /** Maximum outer Damped Newton-Raphson iterations (default: 200). */
  maxIterations?: number;
  /** Dimensionless convergence tolerance on site balance, scaled fluxes, and step norm (default: 1e-12). */
  tolerance?: number;
  /** Optional warm-start or custom initial surface coverages `{ speciesId: coverage }`. */
  initialCoverages?: Readonly<Record<string, number>>;
  /** Armijo sufficient-decrease parameter c_1 in (0, 0.5) (default: 1e-4). */
  armijoC1?: number;
  /** Maximum backtracking halvings per Newton line search (default: 30). */
  maxLineSearchSteps?: number;
}

export interface SteadyStateCoverageInput {
  /** Elementary steps constituting the catalytic reaction network. */
  steps: readonly ElementaryCatalyticStep[];
  /** List of adsorbed surface intermediate IDs or specs with custom site occupancies. */
  adsorbedSpecies: readonly (string | AdsorbedSpeciesSpec)[];
  /** Identifier for vacant catalytic sites (default: "*"). */
  freeSiteId?: string;
  /** Partial pressures (bar/atm) or concentrations (mol/L) of fluid/gas species `{ A: 1.0, B: 0.0 }`. */
  fluidActivities?: Readonly<Record<string, number>>;
  /** Numerical options for the damped Newton-Raphson steady-state solver. */
  solverOptions?: NewtonSolverOptions;
}

export interface DegreeOfRateControlInput extends SteadyStateCoverageInput {
  /** Fluid product species ID whose net formation rate defines overall Turnover Frequency (TOF). */
  targetProductId?: string;
  /** Elementary step ID whose net rate defines overall Turnover Frequency (TOF). */
  tofStepId?: string;
  /** Explicit linear combination of step net rates `{ stepId: weight }` defining TOF. */
  tofStepWeights?: Readonly<Record<string, number>>;
  /** Relative step size delta for central finite-difference derivatives (default: 1e-6). */
  finiteDifferenceRelStep?: number;
  /** Allowed tolerance for Campbell's sum rule |sum(X_RC) - 1| <= tol (default: 1e-4). */
  sumRuleTolerance?: number;
  /** Whether to compute Campbell's thermodynamic DRC X_TRC,m for adsorbed intermediates (default: true). */
  computeThermodynamicDrc?: boolean;
  /** Whether to compute apparent reaction orders alpha_g for fluid species with a_g > 0 (default: true). */
  computeReactionOrders?: boolean;
}

export interface StepSteadyStateMetrics {
  id: string;
  label: string;
  kForward: number;
  kReverse: number;
  /** Step equilibrium constant K_i = k_i^+ / k_i^- (Infinity if irreversible). */
  equilibriumConstant: number;
  /** Forward rate r_i^+ (s^-1 per site). */
  forwardRate: number;
  /** Reverse rate r_i^- (s^-1 per site). */
  reverseRate: number;
  /** Net rate r_i = r_i^+ - r_i^- (s^-1 per site). */
  netRate: number;
  /** Microscopic reversibility z_i = r_i^- / r_i^+ (0 if irreversible or r_i^+ = 0; 1 at quasi-equilibrium). */
  reversibility: number;
  /** Dimensionless De Donder affinity A_i / (R T) = ln(r_i^+ / r_i^-). */
  affinityOverRt: number;
}

export interface SteadyStateCoverageResult {
  converged: boolean;
  iterations: number;
  pseudoTransientStepsUsed: number;
  /** Maximum unscaled absolute residual max(|f_0|, max_m |d theta_m / dt|). */
  maxResidual: number;
  /** Absolute error in site conservation |theta_* + sum(sigma_m * theta_m) - 1|. */
  siteBalanceError: number;
  freeSiteId: string;
  /** Vacant site coverage theta_*. */
  freeSiteCoverage: number;
  /** Converged coverages of adsorbed surface intermediates `{ "A*": theta_A, ... }`. */
  adsorbateCoverages: Record<string, number>;
  /** All surface coverages including freeSiteId and all adsorbates. */
  allCoverages: Record<string, number>;
  /** Active-site fraction occupied by each surface species `sigma_s * theta_s` (sums to 1). */
  siteFractions: Record<string, number>;
  /** Total site sum theta_* + sum_m sigma_m * theta_m. */
  totalSiteSum: number;
  /** Surface species (including vacant site `*`) occupying the largest fraction of active sites. */
  mariSpeciesId: string;
  /** Adsorbed intermediate (excluding vacant site `*`) occupying the largest fraction of active sites. */
  mostAbundantAdsorbateId: string | null;
  /** Per-step steady-state kinetic and thermodynamic metrics. */
  stepMetrics: StepSteadyStateMetrics[];
}

export type StepRateControlRole =
  | 'sole-rds'
  | 'co-controlling'
  | 'rate-inhibiting'
  | 'quasi-equilibrated'
  | 'kinetically-irrelevant';

export interface StepDegreeOfRateControlResult extends StepSteadyStateMetrics {
  /** Campbell's Degree of Rate Control X_RC,i = (k_i^+ / TOF) * (d TOF / d k_i^+)_{K_i, k_{j != i}^+}. */
  xRc: number;
  /** Partial derivative (d TOF / d k_i^+)_{K_i, k_{j != i}^+}. */
  dTofDkForward: number;
  /** Forward rate-constant elasticity (d ln TOF / d ln k_i^+)_{k_i^-, k_{j != i}}. */
  forwardRateConstantElasticity: number;
  /** Reverse rate-constant elasticity (d ln TOF / d ln k_i^-)_{k_i^+, k_{j != i}} (0 if irreversible). */
  reverseRateConstantElasticity: number;
  /** Mechanistic classification of the elementary step. */
  role: StepRateControlRole;
}

export interface MicrokineticDegreeOfRateControlResult {
  steadyState: SteadyStateCoverageResult;
  /** Overall steady-state Turnover Frequency (s^-1 per active site). */
  tof: number;
  /** Description of how overall TOF was evaluated from elementary step rates. */
  tofDefinition: string;
  /** Detailed per-step kinetics and Campbell DRC analysis. */
  steps: StepDegreeOfRateControlResult[];
  /** Lookup dictionary `{ stepId: X_RC,i }`. */
  xRcByStep: Record<string, number>;
  /** Sum of Campbell Degrees of Rate Control across all elementary steps (sum_i X_RC,i). */
  sumXRc: number;
  /** Absolute deviation from unity |sum_i X_RC,i - 1|. */
  sumRuleDeviation: number;
  /** True when |sum_i X_RC,i - 1| <= sumRuleTolerance and |TOF| > 0. */
  sumRuleSatisfied: boolean;
  /** Step ID with the largest positive Campbell Degree of Rate Control X_RC,i. */
  rateDeterminingStepId: string;
  /** Maximum X_RC,i across all steps. */
  maxXRc: number;
  /** True if a single step dominates with X_RC >= 0.95 and all other steps have |X_RC| < 0.05. */
  hasSingleRds: boolean;
  /** Stegelmann-Andreasen-Campbell Degree of Thermodynamic Rate Control X_TRC,m per adsorbate. */
  thermodynamicRateControl: Record<string, number>;
  /** Apparent macroscopic reaction order alpha_g = d ln(TOF) / d ln(a_g) for each active fluid species. */
  apparentReactionOrders: Record<string, number>;
  /** Mao-Campbell / Temkin apparent activation energy E_app (kJ/mol) when activation energies are supplied. */
  apparentActivationEnergyKjPerMol: number | null;
  /** Diagnostic warnings (if any). */
  warnings: string[];
}

export interface ThreeStepAbCycleParams {
  /** Forward adsorption rate constant k_1^+ for `A + * -> A*`. */
  k1Forward: number;
  /** Reverse desorption rate constant k_{-1} for `A* -> A + *`. */
  k1Reverse: number;
  /** Forward surface reaction rate constant k_2^+ for `A* -> B*`. */
  k2Forward: number;
  /** Optional reverse surface reaction rate constant k_{-2} for `B* -> A*` (default: 0). */
  k2Reverse?: number;
  /** Forward desorption rate constant k_3^+ for `B* -> B + *`. */
  k3Forward: number;
  /** Optional reverse adsorption rate constant k_{-3} for `B + * -> B*` (default: 0). */
  k3Reverse?: number;
  /** Partial pressure or activity of reactant A (> 0). */
  pressureA: number;
  /** Partial pressure or activity of product B (>= 0, default: 0). */
  pressureB?: number;
  ea1ForwardKjPerMol?: number;
  ea1ReverseKjPerMol?: number;
  ea2ForwardKjPerMol?: number;
  ea2ReverseKjPerMol?: number;
  ea3ForwardKjPerMol?: number;
  ea3ReverseKjPerMol?: number;
  finiteDifferenceRelStep?: number;
  sumRuleTolerance?: number;
  solverOptions?: NewtonSolverOptions;
}

interface SurfaceTerm {
  speciesIndex: number;
  nu: number;
}

interface FluidTerm {
  speciesId: string;
  nu: number;
}

interface CompiledStep {
  id: string;
  label: string;
  kForward: number;
  kReverse: number;
  eaForwardKjPerMol?: number;
  eaReverseKjPerMol?: number;
  surfaceReactants: SurfaceTerm[];
  surfaceProducts: SurfaceTerm[];
  fluidReactants: FluidTerm[];
  fluidProducts: FluidTerm[];
  /** Net surface stoichiometric change (nu'' - nu') for adsorbed species indices 1..N. */
  adsorbateNetDelta: Array<{ speciesIndex: number; delta: number }>;
  /** Reactant stoichiometric map for adsorbed species 1..N (used for X_TRC). */
  adsorbateReactantNu: Map<number, number>;
  /** Product stoichiometric map for adsorbed species 1..N (used for X_TRC). */
  adsorbateProductNu: Map<number, number>;
}

interface CompiledNetwork {
  freeSiteId: string;
  /** Index 0 is freeSiteId; indices 1..N are adsorbed intermediates. */
  surfaceIds: string[];
  siteOccupancies: number[];
  steps: CompiledStep[];
  fluidActivities: Record<string, number>;
}

function compileCatalyticNetwork(input: SteadyStateCoverageInput): CompiledNetwork {
  const freeSiteId = (input.freeSiteId ?? '*').trim();
  if (!freeSiteId) {
    throw new Error('freeSiteId must be a non-empty string.');
  }
  if (!Array.isArray(input.adsorbedSpecies) || input.adsorbedSpecies.length === 0) {
    throw new Error('adsorbedSpecies must contain at least one surface intermediate.');
  }
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new Error('steps must contain at least one elementary catalytic step.');
  }

  const surfaceIds: string[] = [freeSiteId];
  const siteOccupancies: number[] = [1];
  const surfaceIndexById = new Map<string, number>([[freeSiteId, 0]]);

  for (const rawSpec of input.adsorbedSpecies) {
    const spec: AdsorbedSpeciesSpec =
      typeof rawSpec === 'string' ? { id: rawSpec } : rawSpec;
    const id = spec.id.trim();
    if (!id) {
      throw new Error('Adsorbed species id must be a non-empty string.');
    }
    if (id === freeSiteId) {
      throw new Error(`Adsorbed species "${id}" must not collide with freeSiteId "${freeSiteId}".`);
    }
    if (surfaceIndexById.has(id)) {
      throw new Error(`Duplicate adsorbed species "${id}" in adsorbedSpecies.`);
    }
    const occupancy = spec.siteOccupancy ?? 1;
    if (!Number.isFinite(occupancy) || occupancy <= 0) {
      throw new Error(`siteOccupancy for "${id}" must be a positive finite number.`);
    }
    surfaceIndexById.set(id, surfaceIds.length);
    surfaceIds.push(id);
    siteOccupancies.push(occupancy);
  }

  const fluidActivities: Record<string, number> = {};
  if (input.fluidActivities) {
    for (const [fluidId, value] of Object.entries(input.fluidActivities)) {
      if (surfaceIndexById.has(fluidId)) {
        throw new Error(
          `Fluid species "${fluidId}" in fluidActivities collides with a surface species.`
        );
      }
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(
          `Fluid activity for "${fluidId}" must be a non-negative finite number (got ${value}).`
        );
      }
      fluidActivities[fluidId] = value;
    }
  }

  const seenStepIds = new Set<string>();
  const compiledSteps: CompiledStep[] = [];

  for (const step of input.steps) {
    const stepId = step.id.trim();
    if (!stepId) {
      throw new Error('Elementary step id must be a non-empty string.');
    }
    if (seenStepIds.has(stepId)) {
      throw new Error(`Duplicate elementary step id "${stepId}".`);
    }
    seenStepIds.add(stepId);

    if (!Number.isFinite(step.kForward) || step.kForward <= 0) {
      throw new Error(
        `Step "${stepId}" kForward must be a positive finite number (got ${step.kForward}).`
      );
    }
    const kReverse = step.kReverse ?? 0;
    if (!Number.isFinite(kReverse) || kReverse < 0) {
      throw new Error(
        `Step "${stepId}" kReverse must be a non-negative finite number (got ${kReverse}).`
      );
    }

    const surfaceReactants: SurfaceTerm[] = [];
    const surfaceProducts: SurfaceTerm[] = [];
    const fluidReactants: FluidTerm[] = [];
    const fluidProducts: FluidTerm[] = [];
    const adsorbateReactantNu = new Map<number, number>();
    const adsorbateProductNu = new Map<number, number>();

    let reactantSites = 0;
    let productSites = 0;

    for (const [spId, nu] of Object.entries(step.reactants) as Array<[string, number]>) {
      if (!Number.isFinite(nu) || nu < 0) {
        throw new Error(
          `Step "${stepId}" reactant "${spId}" has invalid stoichiometric count ${nu}.`
        );
      }
      if (nu === 0) continue;
      const surfIdx = surfaceIndexById.get(spId);
      if (surfIdx !== undefined) {
        surfaceReactants.push({ speciesIndex: surfIdx, nu });
        reactantSites += siteOccupancies[surfIdx] * nu;
        if (surfIdx > 0) {
          adsorbateReactantNu.set(surfIdx, nu);
        }
      } else {
        if (!(spId in fluidActivities)) {
          throw new Error(
            `Step "${stepId}" requires fluid reactant "${spId}" in fluidActivities.`
          );
        }
        fluidReactants.push({ speciesId: spId, nu });
      }
    }

    for (const [spId, nu] of Object.entries(step.products) as Array<[string, number]>) {
      if (!Number.isFinite(nu) || nu < 0) {
        throw new Error(
          `Step "${stepId}" product "${spId}" has invalid stoichiometric count ${nu}.`
        );
      }
      if (nu === 0) continue;
      const surfIdx = surfaceIndexById.get(spId);
      if (surfIdx !== undefined) {
        surfaceProducts.push({ speciesIndex: surfIdx, nu });
        productSites += siteOccupancies[surfIdx] * nu;
        if (surfIdx > 0) {
          adsorbateProductNu.set(surfIdx, nu);
        }
      } else {
        if (kReverse > 0 && !(spId in fluidActivities)) {
          throw new Error(
            `Reversible step "${stepId}" requires fluid product "${spId}" in fluidActivities.`
          );
        }
        fluidProducts.push({ speciesId: spId, nu });
      }
    }

    if (Math.abs(reactantSites - productSites) > 1e-12) {
      throw new Error(
        `Step "${stepId}" violates active-site conservation: reactant sites (${reactantSites}) != product sites (${productSites}).`
      );
    }
    if (reactantSites <= 0) {
      throw new Error(
        `Step "${stepId}" must involve at least one surface site or adsorbed intermediate.`
      );
    }

    const touchedIndices = new Set<number>([
      ...adsorbateReactantNu.keys(),
      ...adsorbateProductNu.keys(),
    ]);
    const adsorbateNetDelta: Array<{ speciesIndex: number; delta: number }> = [];
    for (const idx of touchedIndices) {
      const delta = (adsorbateProductNu.get(idx) ?? 0) - (adsorbateReactantNu.get(idx) ?? 0);
      if (Math.abs(delta) > 0) {
        adsorbateNetDelta.push({ speciesIndex: idx, delta });
      }
    }

    compiledSteps.push({
      id: stepId,
      label: step.label ?? formatStepEquation(step.reactants, step.products, kReverse > 0),
      kForward: step.kForward,
      kReverse,
      eaForwardKjPerMol: step.eaForwardKjPerMol,
      eaReverseKjPerMol: step.eaReverseKjPerMol,
      surfaceReactants,
      surfaceProducts,
      fluidReactants,
      fluidProducts,
      adsorbateNetDelta,
      adsorbateReactantNu,
      adsorbateProductNu,
    });
  }

  return {
    freeSiteId,
    surfaceIds,
    siteOccupancies,
    steps: compiledSteps,
    fluidActivities,
  };
}

function formatStoichSide(side: Readonly<Record<string, number>>): string {
  const parts: string[] = [];
  for (const [sp, nu] of Object.entries(side)) {
    if (nu <= 0) continue;
    parts.push(nu === 1 ? sp : `${nu} ${sp}`);
  }
  return parts.join(' + ');
}

function formatStepEquation(
  reactants: Readonly<Record<string, number>>,
  products: Readonly<Record<string, number>>,
  reversible: boolean
): string {
  const arrow = reversible ? '<->' : '->';
  return `${formatStoichSide(reactants)} ${arrow} ${formatStoichSide(products)}`;
}

function powClean(base: number, exp: number): number {
  if (exp === 1) return base;
  if (exp === 2) return base * base;
  if (exp === 0) return 1;
  return base <= 0 ? 0 : Math.pow(base, exp);
}

function dPowClean(base: number, exp: number): number {
  if (exp === 1) return 1;
  if (exp === 2) return 2 * base;
  if (exp === 0) return 0;
  return base <= 0 ? 0 : exp * Math.pow(base, exp - 1);
}

interface EffectiveStepConstants {
  kfEff: number[];
  krEff: number[];
}

function computeEffectiveStepConstants(
  network: CompiledNetwork,
  kForwardArr: readonly number[],
  kReverseArr: readonly number[],
  fluidActivities: Readonly<Record<string, number>>
): EffectiveStepConstants {
  const m = network.steps.length;
  const kfEff = new Array<number>(m);
  const krEff = new Array<number>(m);

  for (let i = 0; i < m; i++) {
    const step = network.steps[i];
    let kf = kForwardArr[i];
    for (const term of step.fluidReactants) {
      const act = fluidActivities[term.speciesId] ?? 0;
      kf *= powClean(act, term.nu);
    }
    kfEff[i] = kf;

    let kr = kReverseArr[i];
    if (kr > 0) {
      for (const term of step.fluidProducts) {
        const act = fluidActivities[term.speciesId] ?? 0;
        kr *= powClean(act, term.nu);
      }
    }
    krEff[i] = kr;
  }

  return { kfEff, krEff };
}

interface ResidualEvaluation {
  /** F[0] = siteSum - 1; F[1..N] = d theta_m / dt. */
  F: number[];
  /** Flux scale per row 1..N (index 0 is 1). */
  rowScales: number[];
  maxUnscaledResidual: number;
  maxScaledResidual: number;
  siteBalanceError: number;
  forwardRates: number[];
  reverseRates: number[];
  netRates: number[];
}

function evaluateResidualAndJacobian(
  network: CompiledNetwork,
  eff: EffectiveStepConstants,
  theta: readonly number[],
  computeJacobian: boolean
): { evalResult: ResidualEvaluation; J: number[][] | null } {
  const dim = network.surfaceIds.length;
  const F = new Array<number>(dim).fill(0);
  const rawFlux = new Array<number>(dim).fill(0);
  const J: number[][] | null = computeJacobian
    ? Array.from({ length: dim }, () => new Array<number>(dim).fill(0))
    : null;

  let siteSum = 0;
  for (let s = 0; s < dim; s++) {
    siteSum += network.siteOccupancies[s] * theta[s];
    if (J !== null) {
      J[0][s] = network.siteOccupancies[s];
    }
  }
  F[0] = siteSum - 1;

  const mSteps = network.steps.length;
  const forwardRates = new Array<number>(mSteps);
  const reverseRates = new Array<number>(mSteps);
  const netRates = new Array<number>(mSteps);

  for (let i = 0; i < mSteps; i++) {
    const step = network.steps[i];
    const kf = eff.kfEff[i];
    const kr = eff.krEff[i];

    let rFwd = kf;
    for (const term of step.surfaceReactants) {
      rFwd *= powClean(theta[term.speciesIndex], term.nu);
    }

    let rRev = kr;
    if (kr > 0) {
      for (const term of step.surfaceProducts) {
        rRev *= powClean(theta[term.speciesIndex], term.nu);
      }
    }

    const rNet = rFwd - rRev;
    forwardRates[i] = rFwd;
    reverseRates[i] = rRev;
    netRates[i] = rNet;

    const totalStepMag = rFwd + rRev;
    for (const { speciesIndex, delta } of step.adsorbateNetDelta) {
      F[speciesIndex] += delta * rNet;
      rawFlux[speciesIndex] += Math.abs(delta) * totalStepMag;
    }

    if (J !== null && step.adsorbateNetDelta.length > 0) {
      if (kf > 0) {
        const nTerms = step.surfaceReactants.length;
        for (let q = 0; q < nTerms; q++) {
          const targetTerm = step.surfaceReactants[q];
          let dRFwd = kf * dPowClean(theta[targetTerm.speciesIndex], targetTerm.nu);
          for (let p = 0; p < nTerms; p++) {
            if (p === q) continue;
            const other = step.surfaceReactants[p];
            dRFwd *= powClean(theta[other.speciesIndex], other.nu);
          }
          for (const { speciesIndex, delta } of step.adsorbateNetDelta) {
            J[speciesIndex][targetTerm.speciesIndex] += delta * dRFwd;
          }
        }
      }

      if (kr > 0) {
        const nTerms = step.surfaceProducts.length;
        for (let q = 0; q < nTerms; q++) {
          const targetTerm = step.surfaceProducts[q];
          let dRRev = kr * dPowClean(theta[targetTerm.speciesIndex], targetTerm.nu);
          for (let p = 0; p < nTerms; p++) {
            if (p === q) continue;
            const other = step.surfaceProducts[p];
            dRRev *= powClean(theta[other.speciesIndex], other.nu);
          }
          for (const { speciesIndex, delta } of step.adsorbateNetDelta) {
            J[speciesIndex][targetTerm.speciesIndex] -= delta * dRRev;
          }
        }
      }
    }
  }

  let maxFlux = 0;
  for (let s = 1; s < dim; s++) {
    if (rawFlux[s] > maxFlux) maxFlux = rawFlux[s];
  }

  const rowScales = new Array<number>(dim);
  rowScales[0] = 1;
  const siteBalanceError = Math.abs(F[0]);
  let maxUnscaledResidual = siteBalanceError;
  let maxScaledResidual = siteBalanceError;

  for (let s = 1; s < dim; s++) {
    const scale = Math.max(rawFlux[s], maxFlux * 1e-6, 1e-30);
    rowScales[s] = scale;
    const absF = Math.abs(F[s]);
    if (absF > maxUnscaledResidual) maxUnscaledResidual = absF;
    const scaled = absF / scale;
    if (scaled > maxScaledResidual) maxScaledResidual = scaled;
  }

  return {
    evalResult: {
      F,
      rowScales,
      maxUnscaledResidual,
      maxScaledResidual,
      siteBalanceError,
      forwardRates,
      reverseRates,
      netRates,
    },
    J,
  };
}

/**
 * Solves A * x = b via row-equilibrated Gaussian elimination with partial pivoting.
 * Returns null if A is singular or numerically rank-deficient.
 */
function solveLinearSystemScaled(A: readonly (readonly number[])[], b: readonly number[]): number[] | null {
  const n = b.length;
  const M: number[][] = new Array(n);
  const rhs = new Array<number>(n);

  for (let r = 0; r < n; r++) {
    let rowMax = 0;
    for (let c = 0; c < n; c++) {
      const v = Math.abs(A[r][c]);
      if (v > rowMax) rowMax = v;
    }
    if (rowMax === 0 || !Number.isFinite(rowMax)) {
      return null;
    }
    const inv = 1 / rowMax;
    const row = new Array<number>(n);
    for (let c = 0; c < n; c++) {
      row[c] = A[r][c] * inv;
    }
    M[r] = row;
    rhs[r] = b[r] * inv;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }

    if (pivotAbs < 1e-15 || !Number.isFinite(pivotAbs)) {
      return null;
    }

    if (pivotRow !== col) {
      const tmpRow = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmpRow;
      const tmpRhs = rhs[col];
      rhs[col] = rhs[pivotRow];
      rhs[pivotRow] = tmpRhs;
    }

    const pivotVal = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / pivotVal;
      if (factor === 0) continue;
      M[r][col] = 0;
      for (let c = col + 1; c < n; c++) {
        M[r][c] -= factor * M[col][c];
      }
      rhs[r] -= factor * rhs[col];
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = rhs[r];
    for (let c = r + 1; c < n; c++) {
      sum -= M[r][c] * x[c];
    }
    const val = sum / M[r][r];
    if (!Number.isFinite(val)) {
      return null;
    }
    x[r] = val;
  }
  return x;
}

function buildInitialSimplexCoverages(
  network: CompiledNetwork,
  initialCoverages?: Readonly<Record<string, number>>
): number[] {
  const dim = network.surfaceIds.length;
  const theta = new Array<number>(dim);

  if (initialCoverages) {
    let adsorbateSites = 0;
    for (let s = 1; s < dim; s++) {
      const raw = initialCoverages[network.surfaceIds[s]];
      const val = raw !== undefined && Number.isFinite(raw) ? Math.max(1e-15, raw) : 1 / (network.siteOccupancies[s] * dim);
      theta[s] = val;
      adsorbateSites += network.siteOccupancies[s] * val;
    }
    const rawFree = initialCoverages[network.freeSiteId];
    theta[0] =
      rawFree !== undefined && Number.isFinite(rawFree)
        ? Math.max(1e-15, rawFree)
        : Math.max(1e-15, 1 - adsorbateSites);
  } else {
    for (let s = 0; s < dim; s++) {
      theta[s] = 1 / (network.siteOccupancies[s] * dim);
    }
  }

  normalizeOntoSimplex(theta, network.siteOccupancies);
  return theta;
}

function normalizeOntoSimplex(theta: number[], siteOccupancies: readonly number[]): void {
  let siteSum = 0;
  for (let s = 0; s < theta.length; s++) {
    if (theta[s] < 0) theta[s] = 0;
    siteSum += siteOccupancies[s] * theta[s];
  }
  if (siteSum > 0) {
    const inv = 1 / siteSum;
    for (let s = 0; s < theta.length; s++) {
      theta[s] *= inv;
    }
  } else {
    const dim = theta.length;
    for (let s = 0; s < dim; s++) {
      theta[s] = 1 / (siteOccupancies[s] * dim);
    }
  }
}

function weightedMeritNorm(F: readonly number[], scales: readonly number[]): number {
  let sumSq = 0;
  for (let r = 0; r < F.length; r++) {
    const ratio = F[r] / scales[r];
    sumSq += ratio * ratio;
  }
  return Math.sqrt(sumSq);
}

interface InternalSolveResult {
  converged: boolean;
  iterations: number;
  pseudoTransientStepsUsed: number;
  theta: number[];
  finalEval: ResidualEvaluation;
}

function solveCompiledSteadyState(
  network: CompiledNetwork,
  kForwardArr: readonly number[],
  kReverseArr: readonly number[],
  fluidActivities: Readonly<Record<string, number>>,
  options?: NewtonSolverOptions
): InternalSolveResult {
  const maxIterations = options?.maxIterations ?? 200;
  const tolerance = options?.tolerance ?? 1e-12;
  const armijoC1 = options?.armijoC1 ?? 1e-4;
  const maxLineSearchSteps = options?.maxLineSearchSteps ?? 30;

  const eff = computeEffectiveStepConstants(network, kForwardArr, kReverseArr, fluidActivities);
  const dim = network.surfaceIds.length;
  let theta = buildInitialSimplexCoverages(network, options?.initialCoverages);

  let converged = false;
  let iterations = 0;
  let pseudoTransientStepsUsed = 0;
  let dtPtc: number | null = null;

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    const { evalResult, J } = evaluateResidualAndJacobian(network, eff, theta, true);
    if (J === null) break;

    const negF = evalResult.F.map((v) => -v);
    const delta = solveLinearSystemScaled(J, negF);

    let maxDelta = Infinity;
    let maxRelDelta = Infinity;
    if (delta !== null) {
      maxDelta = 0;
      maxRelDelta = 0;
      for (let s = 0; s < dim; s++) {
        const d = Math.abs(delta[s]);
        if (d > maxDelta) maxDelta = d;
        const rel = d / Math.max(theta[s], 1e-30);
        if (rel > maxRelDelta) maxRelDelta = rel;
      }
    }

    const stepTol = Math.max(tolerance * 10, 1e-13);
    if (
      evalResult.maxScaledResidual <= tolerance &&
      evalResult.siteBalanceError <= tolerance &&
      maxDelta <= stepTol &&
      maxRelDelta <= stepTol
    ) {
      if (delta !== null && maxDelta > 0) {
        const polished = theta.map((v, idx) => Math.max(0, v + delta[idx]));
        const polishedEval = evaluateResidualAndJacobian(network, eff, polished, false).evalResult;
        if (
          polishedEval.maxScaledResidual <= evalResult.maxScaledResidual &&
          polishedEval.siteBalanceError <= Math.max(evalResult.siteBalanceError, 1e-14)
        ) {
          theta = polished;
        }
      }
      converged = true;
      break;
    }

    let newtonAccepted = false;
    if (delta !== null) {
      const tau = Math.max(0.995, 1 - Math.min(0.005, evalResult.maxScaledResidual));
      let alphaMax = 1;
      for (let s = 0; s < dim; s++) {
        const ds = delta[s];
        if (ds < 0) {
          if (theta[s] > 0) {
            const bound = (-tau * theta[s]) / ds;
            if (bound < alphaMax) alphaMax = bound;
          } else if (ds < -1e-15) {
            alphaMax = 0;
          }
        }
      }

      if (alphaMax > 1e-15) {
        const scales = evalResult.rowScales;
        const merit0 = weightedMeritNorm(evalResult.F, scales);
        let alpha = alphaMax;

        for (let ls = 0; ls < maxLineSearchSteps; ls++) {
          const cand = new Array<number>(dim);
          for (let s = 0; s < dim; s++) {
            const v = theta[s] + alpha * delta[s];
            cand[s] = v < 0 ? 0 : v;
          }
          const candEval = evaluateResidualAndJacobian(network, eff, cand, false).evalResult;
          const meritCand = weightedMeritNorm(candEval.F, scales);

          if (
            meritCand <= (1 - armijoC1 * alpha) * merit0 ||
            (candEval.maxScaledResidual <= tolerance && candEval.siteBalanceError <= tolerance)
          ) {
            theta = cand;
            newtonAccepted = true;
            if (
              alpha === 1 &&
              alphaMax === 1 &&
              maxDelta <= tolerance &&
              maxRelDelta <= Math.max(tolerance * 10, 1e-13) &&
              candEval.maxScaledResidual <= tolerance &&
              candEval.siteBalanceError <= tolerance
            ) {
              converged = true;
            }
            break;
          }
          alpha *= 0.5;
        }
      }
    }

    if (converged) {
      break;
    }

    if (!newtonAccepted) {
      // Implicit-Euler Pseudo-Transient Continuation (PTC) step along physical d(theta)/dt
      let maxCharacteristicRate = 1;
      for (let s = 1; s < dim; s++) {
        if (evalResult.rowScales[s] > maxCharacteristicRate) {
          maxCharacteristicRate = evalResult.rowScales[s];
        }
      }
      if (dtPtc === null) {
        dtPtc = 1 / maxCharacteristicRate;
      }

      let ptcAccepted = false;
      let dt: number = dtPtc;
      for (let attempt = 0; attempt < 50; attempt++) {
        const invDt = 1 / dt;
        const jPtc = J.map((row, r) => {
          const copy = row.slice();
          if (r >= 1) {
            copy[r] -= invDt;
          }
          return copy;
        });

        const dPtc = solveLinearSystemScaled(jPtc, negF);
        if (dPtc !== null) {
          let minVal = Infinity;
          const cand = new Array<number>(dim);
          for (let s = 0; s < dim; s++) {
            const v = theta[s] + dPtc[s];
            if (v < minVal) minVal = v;
            cand[s] = v < 0 ? 0 : v;
          }
          if (minVal >= -1e-11) {
            normalizeOntoSimplex(cand, network.siteOccupancies);
            theta = cand;
            dtPtc = dt * 2.5;
            pseudoTransientStepsUsed += 1;
            ptcAccepted = true;
            break;
          }
        }
        dt *= 0.5;
      }

      if (!ptcAccepted) {
        break;
      }
    }
  }

  let checkSiteSum = 0;
  for (let s = 0; s < dim; s++) {
    if (theta[s] < 0) theta[s] = 0;
    checkSiteSum += network.siteOccupancies[s] * theta[s];
  }
  if (Math.abs(checkSiteSum - 1) > 1e-14) {
    normalizeOntoSimplex(theta, network.siteOccupancies);
  }
  const finalEval = evaluateResidualAndJacobian(network, eff, theta, false).evalResult;
  if (!converged && finalEval.maxScaledResidual <= tolerance * 10 && finalEval.siteBalanceError <= tolerance * 10) {
    converged = true;
  }

  return {
    converged,
    iterations,
    pseudoTransientStepsUsed,
    theta,
    finalEval,
  };
}

function buildSteadyStateResult(
  network: CompiledNetwork,
  kForwardArr: readonly number[],
  kReverseArr: readonly number[],
  solved: InternalSolveResult
): SteadyStateCoverageResult {
  const { theta, finalEval } = solved;
  const dim = network.surfaceIds.length;

  const adsorbateCoverages: Record<string, number> = {};
  const allCoverages: Record<string, number> = {};
  const siteFractions: Record<string, number> = {};

  let totalSiteSum = 0;
  let mariSpeciesId = network.freeSiteId;
  let maxSiteFraction = -1;
  let mostAbundantAdsorbateId: string | null = null;
  let maxAdsorbateFraction = -1;

  for (let s = 0; s < dim; s++) {
    const id = network.surfaceIds[s];
    const cov = theta[s];
    const frac = network.siteOccupancies[s] * cov;
    allCoverages[id] = cov;
    siteFractions[id] = frac;
    totalSiteSum += frac;

    if (frac > maxSiteFraction) {
      maxSiteFraction = frac;
      mariSpeciesId = id;
    }
    if (s >= 1) {
      adsorbateCoverages[id] = cov;
      if (frac > maxAdsorbateFraction) {
        maxAdsorbateFraction = frac;
        mostAbundantAdsorbateId = id;
      }
    }
  }

  const stepMetrics: StepSteadyStateMetrics[] = network.steps.map((step, i) => {
    const kf = kForwardArr[i];
    const kr = kReverseArr[i];
    const rFwd = finalEval.forwardRates[i];
    const rRev = finalEval.reverseRates[i];
    const rNet = finalEval.netRates[i];
    const reversibility = rFwd > 0 ? rRev / rFwd : 0;
    let affinityOverRt = 0;
    if (rFwd > 0 && rRev === 0) {
      affinityOverRt = Number.POSITIVE_INFINITY;
    } else if (rFwd === 0 && rRev > 0) {
      affinityOverRt = Number.NEGATIVE_INFINITY;
    } else if (rFwd > 0 && rRev > 0) {
      affinityOverRt = Math.log(rFwd / rRev);
    }

    return {
      id: step.id,
      label: step.label,
      kForward: kf,
      kReverse: kr,
      equilibriumConstant: kr > 0 ? kf / kr : Number.POSITIVE_INFINITY,
      forwardRate: rFwd,
      reverseRate: rRev,
      netRate: rNet,
      reversibility,
      affinityOverRt,
    };
  });

  return {
    converged: solved.converged,
    iterations: solved.iterations,
    pseudoTransientStepsUsed: solved.pseudoTransientStepsUsed,
    maxResidual: finalEval.maxUnscaledResidual,
    siteBalanceError: finalEval.siteBalanceError,
    freeSiteId: network.freeSiteId,
    freeSiteCoverage: theta[0],
    adsorbateCoverages,
    allCoverages,
    siteFractions,
    totalSiteSum,
    mariSpeciesId,
    mostAbundantAdsorbateId,
    stepMetrics,
  };
}

/**
 * Solves the mean-field steady-state active-site balance for a multi-step catalytic cycle
 * via damped Newton-Raphson with implicit-Euler pseudo-transient safeguards.
 */
export function solveSteadyStateCoverages(input: SteadyStateCoverageInput): SteadyStateCoverageResult {
  const network = compileCatalyticNetwork(input);
  const kForwardArr = network.steps.map((s) => s.kForward);
  const kReverseArr = network.steps.map((s) => s.kReverse);
  const solved = solveCompiledSteadyState(
    network,
    kForwardArr,
    kReverseArr,
    network.fluidActivities,
    input.solverOptions
  );
  return buildSteadyStateResult(network, kForwardArr, kReverseArr, solved);
}

interface TofExtractor {
  weights: number[];
  definition: string;
}

function resolveTofExtractor(
  network: CompiledNetwork,
  input: DegreeOfRateControlInput,
  baselineNetRates: readonly number[]
): TofExtractor {
  const m = network.steps.length;
  const weights = new Array<number>(m).fill(0);

  if (input.tofStepWeights) {
    let anyNonZero = false;
    const terms: string[] = [];
    for (let i = 0; i < m; i++) {
      const stepId = network.steps[i].id;
      const w = input.tofStepWeights[stepId] ?? 0;
      if (!Number.isFinite(w)) {
        throw new Error(`Invalid weight for step "${stepId}" in tofStepWeights.`);
      }
      if (w !== 0) {
        weights[i] = w;
        anyNonZero = true;
        terms.push(w === 1 ? `r(${stepId})` : `${w}*r(${stepId})`);
      }
    }
    if (!anyNonZero) {
      throw new Error('tofStepWeights must specify at least one non-zero weight matching a step id.');
    }
    return { weights, definition: `TOF = ${terms.join(' + ')}` };
  }

  if (input.tofStepId !== undefined) {
    const idx = network.steps.findIndex((s) => s.id === input.tofStepId);
    if (idx === -1) {
      throw new Error(`tofStepId "${input.tofStepId}" does not match any elementary step.`);
    }
    weights[idx] = 1;
    return { weights, definition: `TOF = r(${network.steps[idx].id})` };
  }

  if (input.targetProductId !== undefined) {
    const prodId = input.targetProductId.trim();
    let matched = false;
    const terms: string[] = [];
    for (let i = 0; i < m; i++) {
      const step = network.steps[i];
      let nuProd = 0;
      for (const fp of step.fluidProducts) {
        if (fp.speciesId === prodId) nuProd += fp.nu;
      }
      for (const fr of step.fluidReactants) {
        if (fr.speciesId === prodId) nuProd -= fr.nu;
      }
      if (nuProd !== 0) {
        weights[i] = nuProd;
        matched = true;
        terms.push(nuProd === 1 ? `r(${step.id})` : `${nuProd}*r(${step.id})`);
      }
    }
    if (!matched) {
      throw new Error(
        `targetProductId "${prodId}" does not appear as a net fluid product/reactant in any step.`
      );
    }
    return { weights, definition: `TOF(${prodId}) = ${terms.join(' + ')}` };
  }

  // Default: choose the last non-spectator step (preferring the last step with non-zero steady-state rate
  // or producing a fluid product).
  let chosenIdx = m - 1;
  for (let i = m - 1; i >= 0; i--) {
    if (Math.abs(baselineNetRates[i]) > 1e-24) {
      chosenIdx = i;
      break;
    }
  }
  weights[chosenIdx] = 1;
  return { weights, definition: `TOF = r(${network.steps[chosenIdx].id})` };
}

/**
 * Projects a TOF weight vector `w` onto an algebraically equivalent minimum-cancellation
 * steady-state weight vector `w_tilde = w - S_ads^T * c`, minimizing `sum_j (g_j * w_tilde_j)^2`
 * where `g_j = r_j^+ + r_j^-` is the bidirectional gross rate of step `j`.
 * Since `S_ads * r = 0` at every steady state, `w_tilde^T * r === w^T * r` identically,
 * while eliminating catastrophic floating-point cancellation on fast quasi-equilibrated steps.
 */
function projectMinimumVarianceTofWeights(
  network: CompiledNetwork,
  rawWeights: readonly number[],
  forwardRates: readonly number[],
  reverseRates: readonly number[]
): number[] {
  const nAds = network.surfaceIds.length - 1;
  const mSteps = network.steps.length;
  if (nAds <= 0 || mSteps <= 1) {
    return rawWeights.slice();
  }

  // S[m][j] for m = 0..nAds-1 (surface species index m+1), j = 0..mSteps-1
  const S: number[][] = Array.from({ length: nAds }, () => new Array<number>(mSteps).fill(0));
  for (let j = 0; j < mSteps; j++) {
    for (const { speciesIndex, delta } of network.steps[j].adsorbateNetDelta) {
      S[speciesIndex - 1][j] = delta;
    }
  }

  const gSq = new Array<number>(mSteps);
  let maxGSq = 0;
  for (let j = 0; j < mSteps; j++) {
    const g = Math.max(forwardRates[j] + reverseRates[j], 1e-30);
    const val = g * g;
    gSq[j] = val;
    if (val > maxGSq) maxGSq = val;
  }
  if (maxGSq === 0 || !Number.isFinite(maxGSq)) {
    return rawWeights.slice();
  }

  // Normal equations: (S * diag(g^2) * S^T + reg * I) * c = S * diag(g^2) * w
  const reg = maxGSq * 1e-30 + 1e-60;
  const A: number[][] = Array.from({ length: nAds }, () => new Array<number>(nAds).fill(0));
  const rhs = new Array<number>(nAds).fill(0);

  for (let r = 0; r < nAds; r++) {
    A[r][r] = reg;
    let bSum = 0;
    for (let j = 0; j < mSteps; j++) {
      const srj = S[r][j];
      if (srj === 0) continue;
      const weighted = srj * gSq[j];
      bSum += weighted * rawWeights[j];
      for (let c = r; c < nAds; c++) {
        const scj = S[c][j];
        if (scj !== 0) {
          A[r][c] += weighted * scj;
        }
      }
    }
    rhs[r] = bSum;
  }
  for (let r = 0; r < nAds; r++) {
    for (let c = 0; c < r; c++) {
      A[r][c] = A[c][r];
    }
  }

  const cVec = solveLinearSystemScaled(A, rhs);
  if (cVec === null) {
    return rawWeights.slice();
  }

  const projected = new Array<number>(mSteps);
  for (let j = 0; j < mSteps; j++) {
    let shift = 0;
    for (let r = 0; r < nAds; r++) {
      shift += S[r][j] * cVec[r];
    }
    projected[j] = rawWeights[j] - shift;
  }
  return projected;
}

function evaluateTof(netRates: readonly number[], weights: readonly number[]): number {
  let tof = 0;
  for (let i = 0; i < netRates.length; i++) {
    if (weights[i] !== 0) {
      tof += weights[i] * netRates[i];
    }
  }
  return tof;
}

function classifyStepRole(xRc: number, reversibility: number): StepRateControlRole {
  if (xRc >= 0.95) return 'sole-rds';
  if (xRc >= 0.01) return 'co-controlling';
  if (xRc <= -0.01) return 'rate-inhibiting';
  if (reversibility >= 0.95) return 'quasi-equilibrated';
  return 'kinetically-irrelevant';
}

/**
 * Solves steady-state surface coverages and evaluates Campbell's Degree of Rate Control (X_RC,i),
 * verifying Campbell's sum rule (sum_i X_RC,i approx 1), thermodynamic DRC (X_TRC,m),
 * apparent reaction orders (alpha_g), and optional Mao-Campbell apparent activation energy (E_app).
 */
export function analyzeMicrokineticDegreeOfRateControl(
  input: DegreeOfRateControlInput
): MicrokineticDegreeOfRateControlResult {
  const relStep = input.finiteDifferenceRelStep ?? 1e-6;
  if (!Number.isFinite(relStep) || relStep <= 0 || relStep >= 0.5) {
    throw new Error(
      `finiteDifferenceRelStep must lie in (0, 0.5) (got ${input.finiteDifferenceRelStep}).`
    );
  }
  const sumRuleTolerance = input.sumRuleTolerance ?? 1e-4;
  if (!Number.isFinite(sumRuleTolerance) || sumRuleTolerance <= 0) {
    throw new Error(`sumRuleTolerance must be a positive finite number.`);
  }

  const network = compileCatalyticNetwork(input);
  const mSteps = network.steps.length;
  const baseKf = network.steps.map((s) => s.kForward);
  const baseKr = network.steps.map((s) => s.kReverse);

  const baseSolverOpts: NewtonSolverOptions = {
    maxIterations: input.solverOptions?.maxIterations ?? 200,
    tolerance: Math.min(input.solverOptions?.tolerance ?? 1e-13, 1e-13),
    initialCoverages: input.solverOptions?.initialCoverages,
    armijoC1: input.solverOptions?.armijoC1,
    maxLineSearchSteps: input.solverOptions?.maxLineSearchSteps,
  };

  const baseSolved = solveCompiledSteadyState(
    network,
    baseKf,
    baseKr,
    network.fluidActivities,
    baseSolverOpts
  );
  const steadyState = buildSteadyStateResult(network, baseKf, baseKr, baseSolved);
  const warnings: string[] = [];

  if (!steadyState.converged) {
    warnings.push(
      `Baseline steady-state Newton solver reached ${steadyState.iterations} iterations with maxResidual=${steadyState.maxResidual.toExponential(3)}.`
    );
  }

  const extractor = resolveTofExtractor(network, input, baseSolved.finalEval.netRates);
  const evalWeights = projectMinimumVarianceTofWeights(
    network,
    extractor.weights,
    baseSolved.finalEval.forwardRates,
    baseSolved.finalEval.reverseRates
  );
  const tof = evaluateTof(baseSolved.finalEval.netRates, evalWeights);

  const warmStartCoverages: Record<string, number> = { ...steadyState.allCoverages };
  const perturbSolverOpts: NewtonSolverOptions = {
    ...baseSolverOpts,
    tolerance: 1e-14,
    initialCoverages: warmStartCoverages,
  };

  const evaluatePerturbedTof = (
    kfArr: readonly number[],
    krArr: readonly number[],
    activities: Readonly<Record<string, number>>
  ): number => {
    const solved = solveCompiledSteadyState(network, kfArr, krArr, activities, perturbSolverOpts);
    return evaluateTof(solved.finalEval.netRates, evalWeights);
  };

  const tofNegligible = Math.abs(tof) < 1e-30;
  if (tofNegligible) {
    warnings.push(
      'Net Turnover Frequency is effectively zero (system at thermodynamic equilibrium or zero reactant driving force); X_RC is undefined at exact equilibrium.'
    );
  }

  const stepResults: StepDegreeOfRateControlResult[] = [];
  const xRcByStep: Record<string, number> = {};
  let sumXRc = 0;

  for (let i = 0; i < mSteps; i++) {
    const baseMetric = steadyState.stepMetrics[i];
    let xRc = 0;
    let dTofDkForward = 0;
    let xFwd = 0;
    let xRev = 0;

    if (!tofNegligible) {
      // 1. Campbell X_RC,i: perturb k_i^+ by (1 +/- delta) at CONSTANT K_i = k_i^+ / k_i^-
      //    (so k_i^- scales identically by (1 +/- delta)).
      const kfPlus = baseKf.slice();
      const krPlus = baseKr.slice();
      kfPlus[i] = baseKf[i] * (1 + relStep);
      krPlus[i] = baseKr[i] * (1 + relStep);
      const tofPlus = evaluatePerturbedTof(kfPlus, krPlus, network.fluidActivities);

      const kfMinus = baseKf.slice();
      const krMinus = baseKr.slice();
      kfMinus[i] = baseKf[i] * (1 - relStep);
      krMinus[i] = baseKr[i] * (1 - relStep);
      const tofMinus = evaluatePerturbedTof(kfMinus, krMinus, network.fluidActivities);

      dTofDkForward = (tofPlus - tofMinus) / (2 * relStep * baseKf[i]);
      xRc = (tofPlus - tofMinus) / (2 * relStep * tof);

      // 2. Separate forward/reverse rate-constant elasticities (holding the opposite constant fixed).
      if (baseKr[i] === 0) {
        xFwd = xRc;
        xRev = 0;
      } else {
        const kfOnlyPlus = baseKf.slice();
        kfOnlyPlus[i] = baseKf[i] * (1 + relStep);
        const tofFwdPlus = evaluatePerturbedTof(kfOnlyPlus, baseKr, network.fluidActivities);

        const kfOnlyMinus = baseKf.slice();
        kfOnlyMinus[i] = baseKf[i] * (1 - relStep);
        const tofFwdMinus = evaluatePerturbedTof(kfOnlyMinus, baseKr, network.fluidActivities);
        xFwd = (tofFwdPlus - tofFwdMinus) / (2 * relStep * tof);

        const krOnlyPlus = baseKr.slice();
        krOnlyPlus[i] = baseKr[i] * (1 + relStep);
        const tofRevPlus = evaluatePerturbedTof(baseKf, krOnlyPlus, network.fluidActivities);

        const krOnlyMinus = baseKr.slice();
        krOnlyMinus[i] = baseKr[i] * (1 - relStep);
        const tofRevMinus = evaluatePerturbedTof(baseKf, krOnlyMinus, network.fluidActivities);
        xRev = (tofRevPlus - tofRevMinus) / (2 * relStep * tof);
      }
    }

    xRcByStep[baseMetric.id] = xRc;
    sumXRc += xRc;

    stepResults.push({
      ...baseMetric,
      xRc,
      dTofDkForward,
      forwardRateConstantElasticity: xFwd,
      reverseRateConstantElasticity: xRev,
      role: classifyStepRole(xRc, baseMetric.reversibility),
    });
  }

  const sumRuleDeviation = Math.abs(sumXRc - 1);
  const sumRuleSatisfied = !tofNegligible && sumRuleDeviation <= sumRuleTolerance;

  let rateDeterminingStepId = stepResults[0].id;
  let maxXRc = stepResults[0].xRc;
  for (let i = 1; i < stepResults.length; i++) {
    if (stepResults[i].xRc > maxXRc) {
      maxXRc = stepResults[i].xRc;
      rateDeterminingStepId = stepResults[i].id;
    }
  }

  const hasSingleRds =
    maxXRc >= 0.95 &&
    stepResults.every((s) => s.id === rateDeterminingStepId || Math.abs(s.xRc) < 0.05);

  // 3. Campbell Degree of Thermodynamic Rate Control X_TRC,m = d ln(TOF) / d(-G_m^0 / RT)
  const thermodynamicRateControl: Record<string, number> = {};
  if ((input.computeThermodynamicDrc ?? true) && !tofNegligible) {
    for (let sIdx = 1; sIdx < network.surfaceIds.length; sIdx++) {
      const spId = network.surfaceIds[sIdx];
      const xiPlus = 1 + relStep;
      const xiMinus = 1 - relStep;

      const kfXiPlus = baseKf.slice();
      const krXiPlus = baseKr.slice();
      const kfXiMinus = baseKf.slice();
      const krXiMinus = baseKr.slice();

      for (let i = 0; i < mSteps; i++) {
        const step = network.steps[i];
        const nuReact = step.adsorbateReactantNu.get(sIdx) ?? 0;
        if (nuReact > 0) {
          kfXiPlus[i] *= Math.pow(xiPlus, -nuReact);
          kfXiMinus[i] *= Math.pow(xiMinus, -nuReact);
        }
        const nuProd = step.adsorbateProductNu.get(sIdx) ?? 0;
        if (nuProd > 0 && baseKr[i] > 0) {
          krXiPlus[i] *= Math.pow(xiPlus, -nuProd);
          krXiMinus[i] *= Math.pow(xiMinus, -nuProd);
        }
      }

      const tofXiPlus = evaluatePerturbedTof(kfXiPlus, krXiPlus, network.fluidActivities);
      const tofXiMinus = evaluatePerturbedTof(kfXiMinus, krXiMinus, network.fluidActivities);
      // Since ln(xi_+) - ln(xi_-) = ln((1+delta)/(1-delta)) = 2*delta + O(delta^3):
      const dLnXi = Math.log(xiPlus / xiMinus);
      thermodynamicRateControl[spId] = (tofXiPlus - tofXiMinus) / (dLnXi * tof);
    }
  }

  // 4. Apparent Macroscopic Reaction Orders alpha_g = d ln(TOF) / d ln(a_g) for fluid species with a_g > 0
  const apparentReactionOrders: Record<string, number> = {};
  if ((input.computeReactionOrders ?? true) && !tofNegligible) {
    for (const [fluidId, baseAct] of Object.entries(network.fluidActivities)) {
      if (baseAct <= 0) continue;
      const actPlus = { ...network.fluidActivities, [fluidId]: baseAct * (1 + relStep) };
      const actMinus = { ...network.fluidActivities, [fluidId]: baseAct * (1 - relStep) };
      const tofActPlus = evaluatePerturbedTof(baseKf, baseKr, actPlus);
      const tofActMinus = evaluatePerturbedTof(baseKf, baseKr, actMinus);
      apparentReactionOrders[fluidId] = (tofActPlus - tofActMinus) / (2 * relStep * tof);
    }
  }

  // 5. Mao-Campbell / Temkin Apparent Activation Energy E_app (kJ/mol)
  let allBarriersProvided = !tofNegligible;
  for (let i = 0; i < mSteps; i++) {
    const step = network.steps[i];
    if (step.eaForwardKjPerMol === undefined || !Number.isFinite(step.eaForwardKjPerMol)) {
      allBarriersProvided = false;
      break;
    }
    if (
      step.kReverse > 0 &&
      (step.eaReverseKjPerMol === undefined || !Number.isFinite(step.eaReverseKjPerMol))
    ) {
      allBarriersProvided = false;
      break;
    }
  }

  let apparentActivationEnergyKjPerMol: number | null = null;
  if (allBarriersProvided) {
    let eApp = 0;
    for (let i = 0; i < mSteps; i++) {
      const step = network.steps[i];
      const sr = stepResults[i];
      eApp += sr.forwardRateConstantElasticity * (step.eaForwardKjPerMol as number);
      if (step.kReverse > 0) {
        eApp += sr.reverseRateConstantElasticity * (step.eaReverseKjPerMol as number);
      }
    }
    apparentActivationEnergyKjPerMol = eApp;
  }

  return {
    steadyState,
    tof,
    tofDefinition: extractor.definition,
    steps: stepResults,
    xRcByStep,
    sumXRc,
    sumRuleDeviation,
    sumRuleSatisfied,
    rateDeterminingStepId,
    maxXRc,
    hasSingleRds,
    thermodynamicRateControl,
    apparentReactionOrders,
    apparentActivationEnergyKjPerMol,
    warnings,
  };
}

/**
 * Convenience builder for the classic 3-step sequential catalytic cycle:
 *   Step 1: `A + * <-> A*`   (k1Forward, k1Reverse)
 *   Step 2: `A* <-> B*`      (k2Forward, k2Reverse = 0)
 *   Step 3: `B* <-> B + *`   (k3Forward, k3Reverse = 0)
 */
export function buildThreeStepAbCatalyticCycle(
  params: ThreeStepAbCycleParams
): DegreeOfRateControlInput {
  const k2Rev = params.k2Reverse ?? 0;
  const k3Rev = params.k3Reverse ?? 0;
  const pressureB = params.pressureB ?? 0;

  return {
    adsorbedSpecies: ['A*', 'B*'],
    freeSiteId: '*',
    fluidActivities: {
      A: params.pressureA,
      B: pressureB,
    },
    steps: [
      {
        id: 'step1_adsorption_A',
        label: 'A + * <-> A*',
        reactants: { A: 1, '*': 1 },
        products: { 'A*': 1 },
        kForward: params.k1Forward,
        kReverse: params.k1Reverse,
        eaForwardKjPerMol: params.ea1ForwardKjPerMol,
        eaReverseKjPerMol: params.ea1ReverseKjPerMol,
      },
      {
        id: 'step2_surface_reaction',
        label: k2Rev > 0 ? 'A* <-> B*' : 'A* -> B*',
        reactants: { 'A*': 1 },
        products: { 'B*': 1 },
        kForward: params.k2Forward,
        kReverse: k2Rev,
        eaForwardKjPerMol: params.ea2ForwardKjPerMol,
        eaReverseKjPerMol: params.ea2ReverseKjPerMol,
      },
      {
        id: 'step3_desorption_B',
        label: k3Rev > 0 ? 'B* <-> B + *' : 'B* -> B + *',
        reactants: { 'B*': 1 },
        products: { B: 1, '*': 1 },
        kForward: params.k3Forward,
        kReverse: k3Rev,
        eaForwardKjPerMol: params.ea3ForwardKjPerMol,
        eaReverseKjPerMol: params.ea3ReverseKjPerMol,
      },
    ],
    targetProductId: 'B',
    finiteDifferenceRelStep: params.finiteDifferenceRelStep,
    sumRuleTolerance: params.sumRuleTolerance,
    solverOptions: params.solverOptions,
  };
}

/**
 * Convenience analyzer for the 3-step catalytic cycle `A + * <-> A* -> B* <-> B + *`.
 */
export function analyzeThreeStepAbCatalyticCycle(
  params: ThreeStepAbCycleParams
): MicrokineticDegreeOfRateControlResult {
  return analyzeMicrokineticDegreeOfRateControl(buildThreeStepAbCatalyticCycle(params));
}
