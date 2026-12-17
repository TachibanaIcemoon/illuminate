/**
 * Aqueous Nernst & 2D Pourbaix Potential-pH Phase Stability Calculator
 *
 * Evaluates general proton-coupled electrochemical half-reactions and chemical
 * equilibria (`a Ox + m H+ + n e- <-> b Red + c H2O`) across pH and temperature T,
 * computes thermodynamic & kinetic water (`HER`/`OER`) stability windows, and solves
 * 2D `(pH, E)` Pourbaix phase predominance diagrams + exact analytical phase boundaries
 * from either species standard formation Gibbs free energies (ΔG°_f) or connected
 * half-reaction networks.
 */

export const ELECTROCHEMICAL_CONSTANTS = {
  /** Molar gas constant R in J/(mol·K) (CODATA 2018 exact) */
  R_J_PER_MOL_K: 8.31446261815324,
  /** Faraday constant F in C/mol (CODATA 2018 exact) */
  F_C_PER_MOL: 96485.33212331002,
  /** Standard reference temperature T_ref in K (25 °C) */
  STANDARD_TEMPERATURE_K: 298.15,
  /** Standard O2/H2O reduction potential E°(O2/H2O) vs SHE at 298.15 K (V) */
  STANDARD_OER_POTENTIAL_298_V: 1.229,
  /** Standard H+/H2 reduction potential E°(H+/H2) vs SHE (V) */
  STANDARD_HER_POTENTIAL_V: 0.0,
  /** Standard entropy temperature coefficient dE°(O2/H2O)/dT in V/K (~ -0.846 mV/K) */
  DEFAULT_OER_TEMP_COEFF_V_PER_K: -0.000846,
  /** Standard Gibbs free energy of formation of liquid H2O at 298.15 K (J/mol) */
  WATER_LIQUID_DG0F_298_J_PER_MOL: -237140,
} as const;

const LN10 = Math.LN10;
const EPSILON = 1e-12;
const CLIP_TOLERANCE = 1e-9;

export type PourbaixPhaseState = "solid" | "aqueous" | "gas" | "liquid";

export type WaterRegionClassification =
  | "water_stable"
  | "hydrogen_evolution"
  | "oxygen_evolution";

export type CorrosionDomainType =
  | "immunity"
  | "passivation"
  | "corrosion"
  | "unknown";

/**
 * General aqueous reduction half-reaction or acid-base/hydrolysis equilibrium:
 *   `a Ox + m H+ + n e- <-> b Red + c H2O`
 */
export interface HalfReactionDefinition {
  /** Optional unique identifier or reaction label */
  id?: string;
  /** Formula/identifier of the oxidized (left-hand) species, e.g. "Fe2O3(s)" or "Cr2O7^2-" */
  oxidizedSpecies: string;
  /** Formula/identifier of the reduced (right-hand) species, e.g. "Fe2+" or "Cr3+" */
  reducedSpecies: string;
  /** Stoichiometric coefficient `a` of Ox (default 1; >= 0) */
  a?: number;
  /** Stoichiometric coefficient `b` of Red (default 1; >= 0) */
  b?: number;
  /** Stoichiometric coefficient `m` of H+ on the Ox (left-hand) side (positive, zero, or negative) */
  m: number;
  /** Number of electrons `n` transferred (`n > 0` for redox Nernst, `n = 0` for pure pH equilibrium) */
  n: number;
  /** Stoichiometric coefficient `c` of H2O on the Red (right-hand) side (default 0) */
  c?: number;
  /** Standard reduction potential E° (V vs SHE) at 298.15 K (used when `n > 0`) */
  standardPotentialV?: number;
  /** Optional linear temperature derivative dE°/dT in V/K relative to 298.15 K (default 0) */
  temperatureCoefficientVPerK?: number;
  /** Optional standard reaction Gibbs free energy ΔG°_rxn in J/mol (ΔG° = -n*F*E° for n > 0, or -R*T*ln(10)*log10K for n = 0) */
  deltaG0ReactionJPerMol?: number;
  /** Optional base-10 log equilibrium constant log10(K) for `n = 0` chemical equilibria */
  log10K?: number;
  /** Activity of Ox (mol/L for aqueous, bar for gas, 1 for pure solid/liquid; default 1) */
  oxidizedActivity?: number;
  /** Activity of Red (mol/L for aqueous, bar for gas, 1 for pure solid/liquid; default 1) */
  reducedActivity?: number;
  /** Activity of H2O (default 1) */
  waterActivity?: number;
  /** Optional phase state of Ox */
  oxidizedPhase?: PourbaixPhaseState;
  /** Optional phase state of Red */
  reducedPhase?: PourbaixPhaseState;
}

export interface HalfReactionPointResult {
  pH: number;
  temperatureK: number;
  isElectrochemical: boolean;
  /** Equilibrium potential E(pH, T) in V vs SHE (`null` for pure chemical `n = 0` reactions) */
  potentialVsSheV: number | null;
  /** Equilibrium potential E(pH, T) in V vs RHE (`null` for pure chemical `n = 0` reactions) */
  potentialVsRheV: number | null;
  /** Nernst slope dE/dpH in V/pH (`-(m/n) * (R*T*ln(10)/F)`, or `null` when `n = 0`) */
  slopeVPerPh: number | null;
  /** Potential at pH = 0 in V vs SHE (`null` when `n = 0`) */
  interceptPh0VsSheV: number | null;
  /** Effective standard potential E°(T) in V vs SHE (`null` when `n = 0`) */
  effectiveStandardPotentialV: number | null;
  /** Exact vertical equilibrium pH when `n = 0` (or pH where E_SHE = 0 when `n > 0` and `m != 0`) */
  equilibriumPh: number | null;
  /** Base-10 logarithm of reaction quotient log10(Q) at `(pH)` */
  log10ReactionQuotient: number;
}

export interface PhSweepOptions {
  /** Temperature in K (default 298.15) */
  temperatureK?: number;
  /** Minimum pH (default 0) */
  pHMin?: number;
  /** Maximum pH (default 14) */
  pHMax?: number;
  /** Uniform pH step size (default 0.5; ignored if `pHValues` is given) */
  pHStep?: number;
  /** Explicit pH points to evaluate */
  pHValues?: readonly number[];
}

export interface HalfReactionSweepResult {
  equation: string;
  temperatureK: number;
  isElectrochemical: boolean;
  slopeVPerPh: number | null;
  interceptPh0VsSheV: number | null;
  equilibriumPh: number | null;
  points: HalfReactionPointResult[];
}

export interface WaterStabilityOptions {
  /** Temperature in K (default 298.15) */
  temperatureK?: number;
  /** Minimum pH (default 0) */
  pHMin?: number;
  /** Maximum pH (default 14) */
  pHMax?: number;
  /** pH step size (default 1.0; ignored if `pHValues` is given) */
  pHStep?: number;
  /** Explicit pH values to evaluate */
  pHValues?: readonly number[];
  /** Partial pressure of H2(g) in bar (default 1.0) */
  hydrogenPressureBar?: number;
  /** Partial pressure of O2(g) in bar (default 1.0) */
  oxygenPressureBar?: number;
  /** Water activity a_H2O (default 1.0; < 1 for concentrated/water-in-salt electrolytes) */
  waterActivity?: number;
  /** Standard OER potential E°(O2/H2O) at 298.15 K in V vs SHE (default 1.229) */
  standardOerPotential298V?: number;
  /** Temperature derivative dE°(OER)/dT in V/K (default -0.000846; set 0 for constant E°) */
  oerTemperatureCoefficientVPerK?: number;
  /** Optional cathodic kinetic overpotential magnitude |η_HER| >= 0 in V (default 0) */
  herOverpotentialV?: number;
  /** Optional anodic kinetic overpotential magnitude η_OER >= 0 in V (default 0) */
  oerOverpotentialV?: number;
}

export interface WaterStabilityPoint {
  pH: number;
  temperatureK: number;
  herPotentialVsSheV: number;
  oerPotentialVsSheV: number;
  thermodynamicWindowV: number;
  practicalCathodicLimitVsSheV: number;
  practicalAnodicLimitVsSheV: number;
  practicalWindowV: number;
  slopeVPerPh: number;
}

export interface WaterStabilityWindowResult {
  temperatureK: number;
  slopeVPerPh: number;
  herInterceptPh0VsSheV: number;
  oerInterceptPh0VsSheV: number;
  thermodynamicWindowV: number;
  practicalWindowV: number;
  points: WaterStabilityPoint[];
}

/**
 * Species definition for Gibbs free energy of formation (ΔG°_f) Pourbaix modeling.
 * Represents a formula unit `M_{metalCount} O_{oxygenCount} H_{hydrogenCount}^{charge}`.
 */
export interface PourbaixSpeciesDefinition {
  /** Unique species identifier/formula, e.g. "Fe(s)", "Fe2+", "Fe3O4(s)" */
  id: string;
  /** Standard molar Gibbs free energy of formation ΔG°_f in J/mol */
  deltaG0fJPerMol: number;
  /** Optional standard molar entropy of formation ΔS°_f in J/(mol·K) for T != 298.15 K */
  deltaS0fJPerMolK?: number;
  /** Number of principal element (M) atoms per formula unit (default 1; must be > 0) */
  metalCount?: number;
  /** Number of O atoms per formula unit (default 0; >= 0) */
  oxygenCount?: number;
  /** Number of H atoms per formula unit (default 0; >= 0) */
  hydrogenCount?: number;
  /** Net ionic charge z of the formula unit (default 0) */
  charge?: number;
  /** Phase state (inferred from id suffix/charge if omitted) */
  phase?: PourbaixPhaseState;
  /** Activity (mol/L for aqueous, bar for gas, 1 for pure solid/liquid) */
  activity?: number;
  /** Optional explicit corrosion domain classification override */
  corrosionDomain?: CorrosionDomainType;
}

export interface PourbaixSpeciesMetadata {
  phase?: PourbaixPhaseState;
  corrosionDomain?: CorrosionDomainType;
  metalCount?: number;
  activity?: number;
}

export interface PourbaixSystemConfig {
  /** Thermodynamic formation free-energy species list (mutually exclusive with `reactions`) */
  species?: readonly PourbaixSpeciesDefinition[];
  /** Connected half-reaction / acid-base reaction network (mutually exclusive with `species`) */
  reactions?: readonly HalfReactionDefinition[];
  /** Optional per-species metadata (phase, activity, corrosion domain, metalCount) */
  speciesMetadata?: Readonly<Record<string, PourbaixSpeciesMetadata>>;
  /** Optional per-species activities map (mol/L or bar) */
  speciesActivities?: Readonly<Record<string, number>>;
  /** Default activity for aqueous species when not explicitly specified (default 1.0) */
  defaultAqueousActivity?: number;
  /** Temperature in K (default 298.15) */
  temperatureK?: number;
  /** Water activity a_H2O (default 1.0) */
  waterActivity?: number;
  /** Standard ΔG°_f of liquid H2O in J/mol (default -237140, used in `species` mode) */
  waterDeltaG0fJPerMol?: number;
  /** Water stability window configuration */
  waterOptions?: Omit<
    WaterStabilityOptions,
    "temperatureK" | "waterActivity" | "pHMin" | "pHMax" | "pHStep" | "pHValues"
  >;
}

export interface PourbaixDiagramConfig extends PourbaixSystemConfig {
  /** Minimum pH on horizontal axis (default 0) */
  pHMin?: number;
  /** Maximum pH on horizontal axis (default 14) */
  pHMax?: number;
  /** Number of pH grid points (default 29, i.e. 0.5 pH increments across 0..14) */
  pHPoints?: number;
  /** Optional explicit pH grid axis (overrides pHMin/pHMax/pHPoints) */
  pHValues?: readonly number[];
  /** Minimum potential E on vertical axis in V vs SHE (default -1.5) */
  potentialMinV?: number;
  /** Maximum potential E on vertical axis in V vs SHE (default 2.0) */
  potentialMaxV?: number;
  /** Number of potential grid points (default 36, i.e. 0.1 V increments across -1.5..2.0) */
  potentialPoints?: number;
  /** Optional explicit potential grid axis in V vs SHE */
  potentialValuesV?: readonly number[];
  /** Include full ranked `speciesPotentials` array inside every 2D grid cell (default false) */
  includeSpeciesPotentialsInGrid?: boolean;
}

export interface SpeciesPotentialEntry {
  species: string;
  phase: PourbaixPhaseState;
  corrosionDomain: CorrosionDomainType;
  metalCount: number;
  /** Normalized Pourbaix grand potential Φ_i(pH, E) in J per mol of principal element M */
  pourbaixPotentialJPerMolMetal: number;
}

export interface PourbaixGridCell {
  pH: number;
  potentialVsSheV: number;
  potentialVsRheV: number;
  predominantSpecies: string;
  predominantPhase: PourbaixPhaseState;
  corrosionDomain: CorrosionDomainType;
  /** Minimum Pourbaix grand potential Φ_min in J/(mol M) */
  minPourbaixPotentialJPerMolMetal: number;
  /** Free-energy margin Φ_second - Φ_min in J/(mol M) (>= 0; 0 on phase boundaries) */
  stabilityMarginJPerMolMetal: number;
  runnerUpSpecies: string | null;
  withinWaterStabilityWindow: boolean;
  waterRegion: WaterRegionClassification;
  speciesPotentials?: SpeciesPotentialEntry[];
}

export type PourbaixBoundaryKind =
  | "pure_redox"
  | "proton_coupled_redox"
  | "acid_base";

export interface PourbaixBoundarySegment {
  speciesA: string;
  speciesB: string;
  kind: PourbaixBoundaryKind;
  /** Slope dE/dpH in V/pH (`null` for vertical `acid_base` lines) */
  slopeVPerPh: number | null;
  /** Potential at pH = 0 in V vs SHE (`null` for vertical `acid_base` lines) */
  interceptPh0VsSheV: number | null;
  /** Equilibrium pH for vertical `acid_base` lines (`null` otherwise) */
  equilibriumPh: number | null;
  start: { pH: number; potentialVsSheV: number };
  end: { pH: number; potentialVsSheV: number };
}

export interface PourbaixTriplePoint {
  pH: number;
  potentialVsSheV: number;
  species: [string, string, string];
}

export interface PourbaixSpeciesSummary {
  species: string;
  phase: PourbaixPhaseState;
  corrosionDomain: CorrosionDomainType;
  metalCount: number;
  activity: number;
  gridCellCount: number;
  gridAreaFraction: number;
  waterStableCellCount: number;
  waterStableAreaFraction: number;
}

export interface CompiledPourbaixSpecies {
  id: string;
  phase: PourbaixPhaseState;
  corrosionDomain: CorrosionDomainType;
  metalCount: number;
  activity: number;
  /** Constant term α_i in Φ_i(pH, E) = α_i + β_i * pH + γ_i * E [J/(mol M)] */
  alphaJPerMolMetal: number;
  /** pH coefficient β_i in Φ_i(pH, E) [J/(mol M)] */
  betaPerPhJPerMolMetal: number;
  /** Potential coefficient γ_i in Φ_i(pH, E) [C/(mol M) = J/(V·mol M)] */
  gammaPerVoltJPerMolMetal: number;
}

export interface CompiledPourbaixSystem {
  mode: "species_gibbs" | "reaction_network";
  temperatureK: number;
  waterActivity: number;
  nernstSlopeV: number;
  compiledSpecies: CompiledPourbaixSpecies[];
  /** Maximum cycle discrepancy detected in reaction-network mode [J/(mol M)] (0 for trees / species mode) */
  maxCycleDiscrepancyJPerMolMetal: number;
  waterOptions?: PourbaixSystemConfig["waterOptions"];
}

export interface PourbaixDiagramResult {
  mode: "species_gibbs" | "reaction_network";
  temperatureK: number;
  nernstSlopeV: number;
  pHAxis: number[];
  potentialAxisV: number[];
  /** 2D matrix indexed as `grid[pHIndex][potentialIndex]` */
  grid: PourbaixGridCell[][];
  waterWindow: WaterStabilityWindowResult;
  speciesSummary: PourbaixSpeciesSummary[];
  /** Species that appear as predominant in at least one water-stable `(pH, E)` grid cell */
  waterStableSpecies: string[];
  /** Exact clipped straight-line equilibrium phase boundary segments inside `[pHMin..pHMax] x [EMin..EMax]` */
  activeBoundaries: PourbaixBoundarySegment[];
  /** Exact 3-phase coexistence triple points inside `[pHMin..pHMax] x [EMin..EMax]` */
  triplePoints: PourbaixTriplePoint[];
  maxCycleDiscrepancyJPerMolMetal: number;
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive finite number (got ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative finite number (got ${String(value)}).`);
  }
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number (got ${String(value)}).`);
  }
}

/**
 * Computes the base-10 Nernst thermal slope `(R * T * ln(10)) / F` in V per decade.
 * Equals `0.0591593489 V` at `298.15 K`.
 */
export function nernstThermalSlopeV(
  temperatureK: number = ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K,
): number {
  assertPositiveFinite(temperatureK, "temperatureK");
  return (
    (ELECTROCHEMICAL_CONSTANTS.R_J_PER_MOL_K * temperatureK * LN10) /
    ELECTROCHEMICAL_CONSTANTS.F_C_PER_MOL
  );
}

/**
 * Infers phase state from a chemical formula string when not explicitly specified.
 */
export function inferPhaseFromFormula(formula: string): PourbaixPhaseState {
  const trimmed = formula.trim();
  if (trimmed.endsWith("(s)")) return "solid";
  if (trimmed.endsWith("(g)")) return "gas";
  if (trimmed.endsWith("(l)")) return "liquid";
  if (trimmed.endsWith("(aq)")) return "aqueous";
  if (/(\^?\d*[+-]|[+-]\d*)$/.test(trimmed)) return "aqueous";
  return "solid";
}

/**
 * Infers corrosion engineering domain classification (`immunity`, `passivation`, `corrosion`)
 * from phase state and species composition/formula.
 */
export function inferCorrosionDomain(
  formula: string,
  phase: PourbaixPhaseState,
  composition?: { oxygenCount: number; hydrogenCount: number; charge: number },
): CorrosionDomainType {
  if (phase === "aqueous" || phase === "gas") {
    return "corrosion";
  }
  if (phase === "solid") {
    if (composition) {
      return composition.oxygenCount === 0 &&
        composition.hydrogenCount === 0 &&
        composition.charge === 0
        ? "immunity"
        : "passivation";
    }
    const core = formula.trim().replace(/\((s|l|g|aq)\)$/i, "").trim();
    // Single chemical element symbol (1 uppercase letter + 0-2 lowercase letters + optional atom count)
    if (/^[A-Z][a-z]{0,2}\d*$/.test(core)) {
      return "immunity";
    }
    return "passivation";
  }
  return "unknown";
}

interface NormalizedHalfReaction {
  oxidizedSpecies: string;
  reducedSpecies: string;
  a: number;
  b: number;
  m: number;
  n: number;
  c: number;
  oxActivity: number;
  redActivity: number;
  waterActivity: number;
  effectiveE0V: number | null;
  deltaG0JPerMol: number;
}

function normalizeHalfReaction(
  reaction: HalfReactionDefinition,
  temperatureK: number,
  overrides?: {
    oxActivity?: number;
    redActivity?: number;
    waterActivity?: number;
  },
): NormalizedHalfReaction {
  assertPositiveFinite(temperatureK, "temperatureK");
  const oxidizedSpecies = reaction.oxidizedSpecies.trim();
  const reducedSpecies = reaction.reducedSpecies.trim();
  if (!oxidizedSpecies || !reducedSpecies) {
    throw new Error("oxidizedSpecies and reducedSpecies must be non-empty strings.");
  }

  const a = reaction.a ?? 1;
  const b = reaction.b ?? 1;
  const m = reaction.m;
  const n = reaction.n;
  const c = reaction.c ?? 0;

  assertNonNegativeFinite(a, "stoichiometric coefficient a");
  assertNonNegativeFinite(b, "stoichiometric coefficient b");
  assertFinite(m, "proton coefficient m");
  assertNonNegativeFinite(n, "electron count n");
  assertFinite(c, "water coefficient c");

  if (a === 0 && b === 0 && m === 0) {
    throw new Error("Half-reaction cannot have a = 0, b = 0, and m = 0 simultaneously.");
  }

  const oxActivity = overrides?.oxActivity ?? reaction.oxidizedActivity ?? 1.0;
  const redActivity = overrides?.redActivity ?? reaction.reducedActivity ?? 1.0;
  const waterActivity = overrides?.waterActivity ?? reaction.waterActivity ?? 1.0;

  if (a > 0) assertPositiveFinite(oxActivity, `oxidizedActivity for ${oxidizedSpecies}`);
  if (b > 0) assertPositiveFinite(redActivity, `reducedActivity for ${reducedSpecies}`);
  if (c !== 0) assertPositiveFinite(waterActivity, "waterActivity");

  const { R_J_PER_MOL_K: R, F_C_PER_MOL: F, STANDARD_TEMPERATURE_K: T_REF } =
    ELECTROCHEMICAL_CONSTANTS;

  if (n > 0) {
    let baseE0: number;
    if (reaction.standardPotentialV !== undefined) {
      assertFinite(reaction.standardPotentialV, "standardPotentialV");
      baseE0 = reaction.standardPotentialV;
    } else if (reaction.deltaG0ReactionJPerMol !== undefined) {
      assertFinite(reaction.deltaG0ReactionJPerMol, "deltaG0ReactionJPerMol");
      baseE0 = -reaction.deltaG0ReactionJPerMol / (n * F);
    } else {
      throw new Error(
        `Electrochemical half-reaction (${oxidizedSpecies} / ${reducedSpecies}, n=${n}) requires standardPotentialV or deltaG0ReactionJPerMol.`,
      );
    }
    const dE0dT = reaction.temperatureCoefficientVPerK ?? 0;
    assertFinite(dE0dT, "temperatureCoefficientVPerK");
    const effectiveE0V = baseE0 + dE0dT * (temperatureK - T_REF);
    const deltaG0JPerMol = -n * F * effectiveE0V;
    return {
      oxidizedSpecies,
      reducedSpecies,
      a,
      b,
      m,
      n,
      c,
      oxActivity,
      redActivity,
      waterActivity,
      effectiveE0V,
      deltaG0JPerMol,
    };
  }

  // Pure chemical equilibrium (n === 0): requires m !== 0 and either log10K or deltaG0ReactionJPerMol
  if (Math.abs(m) <= EPSILON) {
    throw new Error(
      `Chemical reaction (${oxidizedSpecies} <-> ${reducedSpecies}) with n = 0 must have non-zero proton coefficient m.`,
    );
  }

  let deltaG0JPerMol: number;
  if (reaction.deltaG0ReactionJPerMol !== undefined) {
    assertFinite(reaction.deltaG0ReactionJPerMol, "deltaG0ReactionJPerMol");
    deltaG0JPerMol = reaction.deltaG0ReactionJPerMol;
  } else if (reaction.log10K !== undefined) {
    assertFinite(reaction.log10K, "log10K");
    deltaG0JPerMol = -R * temperatureK * LN10 * reaction.log10K;
  } else {
    throw new Error(
      `Chemical equilibrium (${oxidizedSpecies} <-> ${reducedSpecies}, n=0) requires log10K or deltaG0ReactionJPerMol.`,
    );
  }

  return {
    oxidizedSpecies,
    reducedSpecies,
    a,
    b,
    m,
    n: 0,
    c,
    oxActivity,
    redActivity,
    waterActivity,
    effectiveE0V: null,
    deltaG0JPerMol,
  };
}

/**
 * Evaluates a general half-reaction or acid-base equilibrium
 * `a Ox + m H+ + n e- <-> b Red + c H2O` at a specific `pH` and `temperatureK`.
 */
export function evaluateHalfReactionAtPh(
  reaction: HalfReactionDefinition,
  pH: number,
  temperatureK: number = ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K,
): HalfReactionPointResult {
  assertFinite(pH, "pH");
  const norm = normalizeHalfReaction(reaction, temperatureK);
  const thermalSlope = nernstThermalSlopeV(temperatureK);

  const oxTerm = norm.a === 0 ? 0 : norm.a * Math.log10(norm.oxActivity);
  const redTerm = norm.b === 0 ? 0 : norm.b * Math.log10(norm.redActivity);
  const waterTerm = norm.c === 0 ? 0 : norm.c * Math.log10(norm.waterActivity);
  const log10QPh0 = redTerm + waterTerm - oxTerm;
  const log10ReactionQuotient = log10QPh0 + norm.m * pH;

  if (norm.n > 0 && norm.effectiveE0V !== null) {
    const interceptPh0VsSheV = norm.effectiveE0V - (thermalSlope / norm.n) * log10QPh0;
    const slopeVPerPh = -(norm.m / norm.n) * thermalSlope;
    const potentialVsSheV = interceptPh0VsSheV + slopeVPerPh * pH;
    const potentialVsRheV = potentialVsSheV + thermalSlope * pH;
    const equilibriumPh =
      Math.abs(slopeVPerPh) > EPSILON ? -interceptPh0VsSheV / slopeVPerPh : null;

    return {
      pH,
      temperatureK,
      isElectrochemical: true,
      potentialVsSheV,
      potentialVsRheV,
      slopeVPerPh,
      interceptPh0VsSheV,
      effectiveStandardPotentialV: norm.effectiveE0V,
      equilibriumPh,
      log10ReactionQuotient,
    };
  }

  // Pure chemical equilibrium (n === 0): ΔG_rxn = ΔG° + R*T*ln(10)*(log10QPh0 + m*pH) = 0
  const log10K =
    -norm.deltaG0JPerMol / (ELECTROCHEMICAL_CONSTANTS.R_J_PER_MOL_K * temperatureK * LN10);
  const equilibriumPh = (log10K - log10QPh0) / norm.m;

  return {
    pH,
    temperatureK,
    isElectrochemical: false,
    potentialVsSheV: null,
    potentialVsRheV: null,
    slopeVPerPh: null,
    interceptPh0VsSheV: null,
    effectiveStandardPotentialV: null,
    equilibriumPh,
    log10ReactionQuotient,
  };
}

function buildAxisFromStep(min: number, max: number, step: number, label: string): number[] {
  assertFinite(min, `${label}Min`);
  assertFinite(max, `${label}Max`);
  assertPositiveFinite(step, `${label}Step`);
  if (min > max) {
    throw new Error(`${label}Min (${min}) must be <= ${label}Max (${max}).`);
  }
  const values: number[] = [];
  const count = Math.floor((max - min) / step + 1e-9);
  for (let i = 0; i <= count; i++) {
    const v = Number((min + i * step).toFixed(12));
    values.push(v);
  }
  if (values.length === 0 || Math.abs(values[values.length - 1]! - max) > 1e-7) {
    values.push(max);
  }
  return values;
}

function buildAxisFromCount(min: number, max: number, points: number, label: string): number[] {
  assertFinite(min, `${label}Min`);
  assertFinite(max, `${label}Max`);
  if (!Number.isInteger(points) || points < 1) {
    throw new Error(`${label}Points must be an integer >= 1 (got ${String(points)}).`);
  }
  if (min > max) {
    throw new Error(`${label}Min (${min}) must be <= ${label}Max (${max}).`);
  }
  if (points === 1) {
    return [0.5 * (min + max)];
  }
  const step = (max - min) / (points - 1);
  const axis: number[] = [];
  for (let i = 0; i < points; i++) {
    axis.push(i === points - 1 ? max : Number((min + i * step).toFixed(12)));
  }
  return axis;
}

export function formatHalfReactionEquation(reaction: HalfReactionDefinition): string {
  const a = reaction.a ?? 1;
  const b = reaction.b ?? 1;
  const m = reaction.m;
  const n = reaction.n;
  const c = reaction.c ?? 0;

  const lhs: string[] = [];
  const rhs: string[] = [];

  if (a > 0) lhs.push(`${a === 1 ? "" : `${a} `}${reaction.oxidizedSpecies.trim()}`);
  if (m > 0) lhs.push(`${m === 1 ? "" : `${m} `}H+`);
  if (c < 0) lhs.push(`${Math.abs(c) === 1 ? "" : `${Math.abs(c)} `}H2O`);
  if (n > 0) lhs.push(`${n === 1 ? "" : `${n} `}e-`);

  if (b > 0) rhs.push(`${b === 1 ? "" : `${b} `}${reaction.reducedSpecies.trim()}`);
  if (m < 0) rhs.push(`${Math.abs(m) === 1 ? "" : `${Math.abs(m)} `}H+`);
  if (c > 0) rhs.push(`${c === 1 ? "" : `${c} `}H2O`);

  return `${lhs.join(" + ")} <-> ${rhs.join(" + ")}`;
}

/**
 * Evaluates a general half-reaction across a pH sweep (`0..14` by default) at temperature `T`.
 */
export function evaluateHalfReactionAcrossPh(
  reaction: HalfReactionDefinition,
  options: PhSweepOptions = {},
): HalfReactionSweepResult {
  const temperatureK =
    options.temperatureK ?? ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K;
  const pHList = options.pHValues
    ? [...options.pHValues]
    : buildAxisFromStep(
        options.pHMin ?? 0,
        options.pHMax ?? 14,
        options.pHStep ?? 0.5,
        "pH",
      );

  if (pHList.length === 0) {
    throw new Error("pHValues must contain at least one pH value.");
  }

  const points = pHList.map((pH) => evaluateHalfReactionAtPh(reaction, pH, temperatureK));
  const first = points[0]!;

  return {
    equation: formatHalfReactionEquation(reaction),
    temperatureK,
    isElectrochemical: first.isElectrochemical,
    slopeVPerPh: first.slopeVPerPh,
    interceptPh0VsSheV: first.interceptPh0VsSheV,
    equilibriumPh: first.equilibriumPh,
    points,
  };
}

/**
 * Computes water `HER` (`2 H+ + 2 e- <-> H2`) and `OER` (`O2 + 4 H+ + 4 e- <-> 2 H2O`)
 * thermodynamic and practical stability potentials at a single `pH`.
 */
export function computeWaterStabilityAtPh(
  pH: number,
  options: WaterStabilityOptions = {},
): WaterStabilityPoint {
  assertFinite(pH, "pH");
  const temperatureK =
    options.temperatureK ?? ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K;
  const pH2 = options.hydrogenPressureBar ?? 1.0;
  const pO2 = options.oxygenPressureBar ?? 1.0;
  const aH2O = options.waterActivity ?? 1.0;
  const e0Oer298 =
    options.standardOerPotential298V ??
    ELECTROCHEMICAL_CONSTANTS.STANDARD_OER_POTENTIAL_298_V;
  const oerTempCoeff =
    options.oerTemperatureCoefficientVPerK ??
    ELECTROCHEMICAL_CONSTANTS.DEFAULT_OER_TEMP_COEFF_V_PER_K;
  const etaHer = options.herOverpotentialV ?? 0;
  const etaOer = options.oerOverpotentialV ?? 0;

  assertPositiveFinite(temperatureK, "temperatureK");
  assertPositiveFinite(pH2, "hydrogenPressureBar");
  assertPositiveFinite(pO2, "oxygenPressureBar");
  assertPositiveFinite(aH2O, "waterActivity");
  assertFinite(e0Oer298, "standardOerPotential298V");
  assertFinite(oerTempCoeff, "oerTemperatureCoefficientVPerK");
  assertNonNegativeFinite(etaHer, "herOverpotentialV");
  assertNonNegativeFinite(etaOer, "oerOverpotentialV");

  const thermalSlope = nernstThermalSlopeV(temperatureK);
  const slopeVPerPh = -thermalSlope;

  const herInterceptPh0 = -(thermalSlope / 2) * Math.log10(pH2);
  const e0OerT =
    e0Oer298 + oerTempCoeff * (temperatureK - ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K);
  const oerInterceptPh0 =
    e0OerT + (thermalSlope / 4) * (Math.log10(pO2) - 2 * Math.log10(aH2O));

  const herPotentialVsSheV = herInterceptPh0 + slopeVPerPh * pH;
  const oerPotentialVsSheV = oerInterceptPh0 + slopeVPerPh * pH;
  const thermodynamicWindowV = oerPotentialVsSheV - herPotentialVsSheV;

  const practicalCathodicLimitVsSheV = herPotentialVsSheV - etaHer;
  const practicalAnodicLimitVsSheV = oerPotentialVsSheV + etaOer;
  const practicalWindowV = practicalAnodicLimitVsSheV - practicalCathodicLimitVsSheV;

  return {
    pH,
    temperatureK,
    herPotentialVsSheV,
    oerPotentialVsSheV,
    thermodynamicWindowV,
    practicalCathodicLimitVsSheV,
    practicalAnodicLimitVsSheV,
    practicalWindowV,
    slopeVPerPh,
  };
}

/**
 * Computes water `HER` and `OER` stability lines across `pH 0..14` (or custom pH range) and `T`.
 */
export function computeWaterStabilityWindow(
  options: WaterStabilityOptions = {},
): WaterStabilityWindowResult {
  const temperatureK =
    options.temperatureK ?? ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K;
  const pHList = options.pHValues
    ? [...options.pHValues]
    : buildAxisFromStep(
        options.pHMin ?? 0,
        options.pHMax ?? 14,
        options.pHStep ?? 1.0,
        "pH",
      );

  if (pHList.length === 0) {
    throw new Error("pHValues must contain at least one pH value.");
  }

  const points = pHList.map((pH) => computeWaterStabilityAtPh(pH, options));
  const atZero = computeWaterStabilityAtPh(0, options);

  return {
    temperatureK,
    slopeVPerPh: atZero.slopeVPerPh,
    herInterceptPh0VsSheV: atZero.herPotentialVsSheV,
    oerInterceptPh0VsSheV: atZero.oerPotentialVsSheV,
    thermodynamicWindowV: atZero.thermodynamicWindowV,
    practicalWindowV: atZero.practicalWindowV,
    points,
  };
}

/**
 * Classifies whether `(pH, potentialVsSheV)` lies inside the water stability window,
 * below the HER line (`hydrogen_evolution`), or above the OER line (`oxygen_evolution`).
 */
export function classifyWaterRegion(
  pH: number,
  potentialVsSheV: number,
  options: WaterStabilityOptions = {},
  usePracticalLimits: boolean = false,
): WaterRegionClassification {
  const wp = computeWaterStabilityAtPh(pH, options);
  const lower = usePracticalLimits
    ? wp.practicalCathodicLimitVsSheV
    : wp.herPotentialVsSheV;
  const upper = usePracticalLimits
    ? wp.practicalAnodicLimitVsSheV
    : wp.oerPotentialVsSheV;

  if (potentialVsSheV < lower) return "hydrogen_evolution";
  if (potentialVsSheV > upper) return "oxygen_evolution";
  return "water_stable";
}

function gcdInt(x: number, y: number): number {
  let a = Math.abs(Math.round(x));
  let b = Math.abs(Math.round(y));
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
}

function lcmInt(x: number, y: number): number {
  if (x === 0 || y === 0) return 1;
  return Math.abs(Math.round((x / gcdInt(x, y)) * y));
}

function resolveSpeciesActivity(
  speciesId: string,
  phase: PourbaixPhaseState,
  explicitActivity: number | undefined,
  config: PourbaixSystemConfig,
): number {
  if (explicitActivity !== undefined) {
    assertPositiveFinite(explicitActivity, `activity for ${speciesId}`);
    return explicitActivity;
  }
  const fromMap = config.speciesActivities?.[speciesId];
  if (fromMap !== undefined) {
    assertPositiveFinite(fromMap, `speciesActivities[${speciesId}]`);
    return fromMap;
  }
  const fromMeta = config.speciesMetadata?.[speciesId]?.activity;
  if (fromMeta !== undefined) {
    assertPositiveFinite(fromMeta, `speciesMetadata[${speciesId}].activity`);
    return fromMeta;
  }
  if (phase === "aqueous") {
    const defAq = config.defaultAqueousActivity ?? 1.0;
    assertPositiveFinite(defAq, "defaultAqueousActivity");
    return defAq;
  }
  return 1.0;
}

/**
 * Compiles either a list of thermodynamic species (`PourbaixSpeciesDefinition[]`) or a
 * connected half-reaction network (`HalfReactionDefinition[]`) into exact affine
 * Pourbaix grand potentials `Φ_i(pH, E) = α_i + β_i * pH + γ_i * E` [J / (mol M)].
 */
export function compilePourbaixSystem(config: PourbaixSystemConfig): CompiledPourbaixSystem {
  const hasSpecies = config.species !== undefined && config.species.length > 0;
  const hasReactions = config.reactions !== undefined && config.reactions.length > 0;
  if (hasSpecies === hasReactions) {
    throw new Error(
      "compilePourbaixSystem requires either a non-empty `species` array or a non-empty `reactions` array (not both or neither).",
    );
  }

  const temperatureK =
    config.temperatureK ?? ELECTROCHEMICAL_CONSTANTS.STANDARD_TEMPERATURE_K;
  const waterActivity = config.waterActivity ?? 1.0;
  assertPositiveFinite(temperatureK, "temperatureK");
  assertPositiveFinite(waterActivity, "waterActivity");

  const { R_J_PER_MOL_K: R, F_C_PER_MOL: F, STANDARD_TEMPERATURE_K: T_REF } =
    ELECTROCHEMICAL_CONSTANTS;
  const nernstSlope = nernstThermalSlopeV(temperatureK);
  const rtLn10 = R * temperatureK * LN10;

  if (hasSpecies && config.species) {
    const waterDg0 =
      config.waterDeltaG0fJPerMol ?? ELECTROCHEMICAL_CONSTANTS.WATER_LIQUID_DG0F_298_J_PER_MOL;
    assertFinite(waterDg0, "waterDeltaG0fJPerMol");
    const muWater = waterDg0 + R * temperatureK * Math.log(waterActivity);

    const seen = new Set<string>();
    const compiledSpecies: CompiledPourbaixSpecies[] = [];

    for (const sp of config.species) {
      const id = sp.id.trim();
      if (!id) {
        throw new Error("Species id must be a non-empty string.");
      }
      if (seen.has(id)) {
        throw new Error(`Duplicate species id "${id}" in Pourbaix system.`);
      }
      seen.add(id);

      assertFinite(sp.deltaG0fJPerMol, `deltaG0fJPerMol for ${id}`);
      const dS0 = sp.deltaS0fJPerMolK ?? 0;
      assertFinite(dS0, `deltaS0fJPerMolK for ${id}`);

      const metalCount = sp.metalCount ?? config.speciesMetadata?.[id]?.metalCount ?? 1;
      const oxygenCount = sp.oxygenCount ?? 0;
      const hydrogenCount = sp.hydrogenCount ?? 0;
      const charge = sp.charge ?? 0;

      assertPositiveFinite(metalCount, `metalCount for ${id}`);
      assertNonNegativeFinite(oxygenCount, `oxygenCount for ${id}`);
      assertNonNegativeFinite(hydrogenCount, `hydrogenCount for ${id}`);
      assertFinite(charge, `charge for ${id}`);

      const phase =
        sp.phase ?? config.speciesMetadata?.[id]?.phase ?? inferPhaseFromFormula(id);
      const activity = resolveSpeciesActivity(id, phase, sp.activity, config);
      const corrosionDomain =
        sp.corrosionDomain ??
        config.speciesMetadata?.[id]?.corrosionDomain ??
        inferCorrosionDomain(id, phase, { oxygenCount, hydrogenCount, charge });

      const dg0AtT = sp.deltaG0fJPerMol - dS0 * (temperatureK - T_REF);
      const muSpecies = dg0AtT + R * temperatureK * Math.log(activity);

      // Formation from reference M, H2O, H+, e-:
      //   n_H = 2*v_O - v_H
      //   n_e = z + 2*v_O - v_H
      const nH = 2 * oxygenCount - hydrogenCount;
      const nE = charge + 2 * oxygenCount - hydrogenCount;

      const alphaJPerMolMetal = (muSpecies - oxygenCount * muWater) / metalCount;
      const betaPerPhJPerMolMetal = (-nH * rtLn10) / metalCount;
      const gammaPerVoltJPerMolMetal = (-nE * F) / metalCount;

      compiledSpecies.push({
        id,
        phase,
        corrosionDomain,
        metalCount,
        activity,
        alphaJPerMolMetal,
        betaPerPhJPerMolMetal,
        gammaPerVoltJPerMolMetal,
      });
    }

    return {
      mode: "species_gibbs",
      temperatureK,
      waterActivity,
      nernstSlopeV: nernstSlope,
      compiledSpecies,
      maxCycleDiscrepancyJPerMolMetal: 0,
      waterOptions: config.waterOptions,
    };
  }

  // Reaction-network compilation via BFS spanning tree + rational stoichiometry normalization
  const reactions = config.reactions!;
  interface NetworkEdge {
    from: string;
    to: string;
    /** Stoichiometry ratio v_M(to) / v_M(from) = coeffFrom / coeffTo */
    numRatio: number;
    denRatio: number;
    coeffFrom: number;
    /** Unnormalized ΔG_rxn(pH, E) = dAlpha + dBeta * pH + dGamma * E (for `from -> to`) */
    dAlphaRaw: number;
    dBetaRaw: number;
    dGammaRaw: number;
  }

  const speciesOrder: string[] = [];
  const speciesPhaseHint = new Map<string, PourbaixPhaseState>();
  const speciesActivityRecord = new Map<string, number>();
  const adjacency = new Map<string, NetworkEdge[]>();

  const registerSpecies = (name: string, phaseHint?: PourbaixPhaseState): void => {
    if (!adjacency.has(name)) {
      adjacency.set(name, []);
      speciesOrder.push(name);
    }
    if (phaseHint && !speciesPhaseHint.has(name)) {
      speciesPhaseHint.set(name, phaseHint);
    }
  };

  // Pre-pass: collect & validate consistent per-species explicit activities across reactions
  const explicitReactionActivities = new Map<string, number>();
  for (const rxn of reactions) {
    const oxId = rxn.oxidizedSpecies.trim();
    const redId = rxn.reducedSpecies.trim();
    if (rxn.oxidizedActivity !== undefined) {
      assertPositiveFinite(rxn.oxidizedActivity, `oxidizedActivity for ${oxId}`);
      const prev = explicitReactionActivities.get(oxId);
      if (prev !== undefined && Math.abs(prev - rxn.oxidizedActivity) > EPSILON * prev) {
        throw new Error(
          `Conflicting explicit activities for species "${oxId}" across reactions (${prev} vs ${rxn.oxidizedActivity}).`,
        );
      }
      explicitReactionActivities.set(oxId, rxn.oxidizedActivity);
    }
    if (rxn.reducedActivity !== undefined) {
      assertPositiveFinite(rxn.reducedActivity, `reducedActivity for ${redId}`);
      const prev = explicitReactionActivities.get(redId);
      if (prev !== undefined && Math.abs(prev - rxn.reducedActivity) > EPSILON * prev) {
        throw new Error(
          `Conflicting explicit activities for species "${redId}" across reactions (${prev} vs ${rxn.reducedActivity}).`,
        );
      }
      explicitReactionActivities.set(redId, rxn.reducedActivity);
    }
  }

  for (const rxn of reactions) {
    const oxId = rxn.oxidizedSpecies.trim();
    const redId = rxn.reducedSpecies.trim();
    const a = rxn.a ?? 1;
    const b = rxn.b ?? 1;
    if (a <= 0 || b <= 0) {
      throw new Error(
        `Reaction network predominance requires positive stoichiometric coefficients a > 0 and b > 0 (got a=${a}, b=${b} for ${oxId} / ${redId}).`,
      );
    }
    if (oxId === redId) {
      throw new Error(`Reaction cannot connect species "${oxId}" to itself.`);
    }

    registerSpecies(oxId, rxn.oxidizedPhase);
    registerSpecies(redId, rxn.reducedPhase);

    const oxPhase =
      rxn.oxidizedPhase ??
      config.speciesMetadata?.[oxId]?.phase ??
      inferPhaseFromFormula(oxId);
    const redPhase =
      rxn.reducedPhase ??
      config.speciesMetadata?.[redId]?.phase ??
      inferPhaseFromFormula(redId);

    const oxAct = resolveSpeciesActivity(
      oxId,
      oxPhase,
      rxn.oxidizedActivity ?? explicitReactionActivities.get(oxId),
      config,
    );
    const redAct = resolveSpeciesActivity(
      redId,
      redPhase,
      rxn.reducedActivity ?? explicitReactionActivities.get(redId),
      config,
    );
    const wAct = rxn.waterActivity ?? waterActivity;

    speciesActivityRecord.set(oxId, oxAct);
    speciesActivityRecord.set(redId, redAct);

    const norm = normalizeHalfReaction(rxn, temperatureK, {
      oxActivity: oxAct,
      redActivity: redAct,
      waterActivity: wAct,
    });

    const log10QPh0 =
      norm.b * Math.log10(norm.redActivity) +
      (norm.c === 0 ? 0 : norm.c * Math.log10(norm.waterActivity)) -
      norm.a * Math.log10(norm.oxActivity);

    // ΔG_rxn(pH, E) = N_M * (Φ_Red(pH, E) - Φ_Ox(pH, E))
    let dAlphaOxToRed: number;
    let dBetaOxToRed: number;
    let dGammaOxToRed: number;

    if (norm.n > 0 && norm.effectiveE0V !== null) {
      const ePh0 = norm.effectiveE0V - (nernstSlope / norm.n) * log10QPh0;
      dAlphaOxToRed = -norm.n * F * ePh0;
      dBetaOxToRed = norm.m * rtLn10;
      dGammaOxToRed = norm.n * F;
    } else {
      dAlphaOxToRed = norm.deltaG0JPerMol + rtLn10 * log10QPh0;
      dBetaOxToRed = norm.m * rtLn10;
      dGammaOxToRed = 0;
    }

    const isIntegerStoich =
      Math.abs(a - Math.round(a)) < 1e-9 && Math.abs(b - Math.round(b)) < 1e-9;
    const numA = isIntegerStoich ? Math.round(a) : Math.round(a * 1000);
    const numB = isIntegerStoich ? Math.round(b) : Math.round(b * 1000);
    const g = gcdInt(numA, numB);

    adjacency.get(oxId)!.push({
      from: oxId,
      to: redId,
      numRatio: numA / g,
      denRatio: numB / g,
      coeffFrom: a,
      dAlphaRaw: dAlphaOxToRed,
      dBetaRaw: dBetaOxToRed,
      dGammaRaw: dGammaOxToRed,
    });

    adjacency.get(redId)!.push({
      from: redId,
      to: oxId,
      numRatio: numB / g,
      denRatio: numA / g,
      coeffFrom: b,
      dAlphaRaw: -dAlphaOxToRed,
      dBetaRaw: -dBetaOxToRed,
      dGammaRaw: -dGammaOxToRed,
    });
  }

  const root = speciesOrder[0]!;
  const ratNum = new Map<string, number>([[root, 1]]);
  const ratDen = new Map<string, number>([[root, 1]]);
  const visitedOrder: string[] = [root];
  const parentEdges: NetworkEdge[] = [];

  for (let idx = 0; idx < visitedOrder.length; idx++) {
    const curr = visitedOrder[idx]!;
    const cNum = ratNum.get(curr)!;
    const cDen = ratDen.get(curr)!;
    for (const edge of adjacency.get(curr)!) {
      if (!ratNum.has(edge.to)) {
        const rawNum = cNum * edge.numRatio;
        const rawDen = cDen * edge.denRatio;
        const g = gcdInt(rawNum, rawDen);
        ratNum.set(edge.to, rawNum / g);
        ratDen.set(edge.to, rawDen / g);
        visitedOrder.push(edge.to);
        parentEdges.push(edge);
      }
    }
  }

  if (visitedOrder.length < speciesOrder.length) {
    const unreached = speciesOrder.filter((s) => !ratNum.has(s));
    throw new Error(
      `Reaction network is disconnected: cannot relate [${unreached.join(", ")}] to "${root}".`,
    );
  }

  // Scale rational metal counts to exact smallest positive integers (or match explicit speciesMetadata.metalCount)
  let commonDenLcm = 1;
  let commonNumGcd = 0;
  for (const s of speciesOrder) {
    commonDenLcm = lcmInt(commonDenLcm, ratDen.get(s)!);
  }
  const intCounts = new Map<string, number>();
  for (const s of speciesOrder) {
    const scaled = (ratNum.get(s)! * commonDenLcm) / ratDen.get(s)!;
    intCounts.set(s, scaled);
    commonNumGcd = commonNumGcd === 0 ? scaled : gcdInt(commonNumGcd, scaled);
  }

  let scaleMultiplier = 1 / (commonNumGcd || 1);
  for (const s of speciesOrder) {
    const explicitMetal = config.speciesMetadata?.[s]?.metalCount;
    if (explicitMetal !== undefined) {
      assertPositiveFinite(explicitMetal, `speciesMetadata[${s}].metalCount`);
      scaleMultiplier = explicitMetal / intCounts.get(s)!;
      break;
    }
  }

  const metalCounts = new Map<string, number>();
  for (const s of speciesOrder) {
    metalCounts.set(s, intCounts.get(s)! * scaleMultiplier);
  }

  const alphaMap = new Map<string, number>([[root, 0]]);
  const betaMap = new Map<string, number>([[root, 0]]);
  const gammaMap = new Map<string, number>([[root, 0]]);

  for (const edge of parentEdges) {
    const nMetal = edge.coeffFrom * metalCounts.get(edge.from)!;
    alphaMap.set(edge.to, alphaMap.get(edge.from)! + edge.dAlphaRaw / nMetal);
    betaMap.set(edge.to, betaMap.get(edge.from)! + edge.dBetaRaw / nMetal);
    gammaMap.set(edge.to, gammaMap.get(edge.from)! + edge.dGammaRaw / nMetal);
  }

  // Audit all edges (including cycles) for stoichiometry & Hess's-law consistency
  let maxCycleDiscrepancyJPerMolMetal = 0;
  for (const s of speciesOrder) {
    for (const edge of adjacency.get(s)!) {
      const nMetalFrom = edge.coeffFrom * metalCounts.get(edge.from)!;
      // Find reverse edge coeff to check stoichiometry conservation around cycles
      const expectedRatio = edge.numRatio / edge.denRatio;
      const actualRatio = metalCounts.get(edge.to)! / metalCounts.get(edge.from)!;
      if (Math.abs(actualRatio - expectedRatio) > 1e-6) {
        throw new Error(
          `Stoichiometric metal-atom inconsistency detected across cycle on reaction ${edge.from} -> ${edge.to}.`,
        );
      }

      const dAlphaPred = alphaMap.get(edge.to)! - alphaMap.get(edge.from)!;
      const dBetaPred = betaMap.get(edge.to)! - betaMap.get(edge.from)!;
      const dGammaPred = gammaMap.get(edge.to)! - gammaMap.get(edge.from)!;

      const err00 = Math.abs(dAlphaPred - edge.dAlphaRaw / nMetalFrom);
      const err71 = Math.abs(
        dAlphaPred +
          7 * dBetaPred +
          1.0 * dGammaPred -
          (edge.dAlphaRaw + 7 * edge.dBetaRaw + 1.0 * edge.dGammaRaw) / nMetalFrom,
      );
      maxCycleDiscrepancyJPerMolMetal = Math.max(
        maxCycleDiscrepancyJPerMolMetal,
        err00,
        err71,
      );
    }
  }

  const compiledSpecies: CompiledPourbaixSpecies[] = speciesOrder.map((id) => {
    const phase =
      config.speciesMetadata?.[id]?.phase ??
      speciesPhaseHint.get(id) ??
      inferPhaseFromFormula(id);
    const corrosionDomain =
      config.speciesMetadata?.[id]?.corrosionDomain ?? inferCorrosionDomain(id, phase);
    return {
      id,
      phase,
      corrosionDomain,
      metalCount: metalCounts.get(id)!,
      activity: speciesActivityRecord.get(id) ?? 1.0,
      alphaJPerMolMetal: alphaMap.get(id)!,
      betaPerPhJPerMolMetal: betaMap.get(id)!,
      gammaPerVoltJPerMolMetal: gammaMap.get(id)!,
    };
  });

  return {
    mode: "reaction_network",
    temperatureK,
    waterActivity,
    nernstSlopeV: nernstSlope,
    compiledSpecies,
    maxCycleDiscrepancyJPerMolMetal,
    waterOptions: config.waterOptions,
  };
}

/**
 * Evaluates thermodynamic species predominance at a single `(pH, potentialVsSheV)` point.
 */
export function evaluatePourbaixPoint(
  systemOrConfig: CompiledPourbaixSystem | PourbaixSystemConfig,
  pH: number,
  potentialVsSheV: number,
  includeSpeciesPotentials: boolean = true,
): PourbaixGridCell {
  assertFinite(pH, "pH");
  assertFinite(potentialVsSheV, "potentialVsSheV");

  const system =
    "compiledSpecies" in systemOrConfig
      ? systemOrConfig
      : compilePourbaixSystem(systemOrConfig);

  if (system.compiledSpecies.length === 0) {
    throw new Error("Compiled Pourbaix system contains no species.");
  }

  let bestIdx = -1;
  let bestPhi = Infinity;
  let secondIdx = -1;
  let secondPhi = Infinity;

  const entries: SpeciesPotentialEntry[] | undefined = includeSpeciesPotentials
    ? []
    : undefined;

  for (let i = 0; i < system.compiledSpecies.length; i++) {
    const sp = system.compiledSpecies[i]!;
    const phi =
      sp.alphaJPerMolMetal +
      sp.betaPerPhJPerMolMetal * pH +
      sp.gammaPerVoltJPerMolMetal * potentialVsSheV;

    if (entries) {
      entries.push({
        species: sp.id,
        phase: sp.phase,
        corrosionDomain: sp.corrosionDomain,
        metalCount: sp.metalCount,
        pourbaixPotentialJPerMolMetal: phi,
      });
    }

    if (phi < bestPhi) {
      secondPhi = bestPhi;
      secondIdx = bestIdx;
      bestPhi = phi;
      bestIdx = i;
    } else if (phi < secondPhi) {
      secondPhi = phi;
      secondIdx = i;
    }
  }

  if (entries) {
    entries.sort(
      (a, b) => a.pourbaixPotentialJPerMolMetal - b.pourbaixPotentialJPerMolMetal,
    );
  }

  const bestSp = system.compiledSpecies[bestIdx]!;
  const runnerUpSpecies =
    system.compiledSpecies.length > 1 && secondIdx >= 0
      ? system.compiledSpecies[secondIdx]!.id
      : null;
  const stabilityMargin =
    system.compiledSpecies.length > 1 && Number.isFinite(secondPhi)
      ? Math.max(0, secondPhi - bestPhi)
      : 0;

  const waterRegion = classifyWaterRegion(pH, potentialVsSheV, {
    ...system.waterOptions,
    temperatureK: system.temperatureK,
    waterActivity: system.waterActivity,
  });

  const cell: PourbaixGridCell = {
    pH,
    potentialVsSheV,
    potentialVsRheV: potentialVsSheV + system.nernstSlopeV * pH,
    predominantSpecies: bestSp.id,
    predominantPhase: bestSp.phase,
    corrosionDomain: bestSp.corrosionDomain,
    minPourbaixPotentialJPerMolMetal: bestPhi,
    stabilityMarginJPerMolMetal: stabilityMargin,
    runnerUpSpecies,
    withinWaterStabilityWindow: waterRegion === "water_stable",
    waterRegion,
  };

  if (entries) {
    cell.speciesPotentials = entries;
  }

  return cell;
}

function clip1DLinearInequality(
  lo: number,
  hi: number,
  a: number,
  b: number,
): [number, number] | null {
  // Enforces a * x <= b on [lo, hi]
  if (Math.abs(a) <= EPSILON) {
    return b < -1e-6 ? null : [lo, hi];
  }
  const bound = b / a;
  const nextLo = a < 0 ? Math.max(lo, bound) : lo;
  const nextHi = a > 0 ? Math.min(hi, bound) : hi;
  if (nextHi - nextLo < -CLIP_TOLERANCE) {
    return null;
  }
  return [nextLo, nextHi];
}

function extractActiveBoundariesAndTriplePoints(
  system: CompiledPourbaixSystem,
  pHMin: number,
  pHMax: number,
  eMin: number,
  eMax: number,
): {
  activeBoundaries: PourbaixBoundarySegment[];
  triplePoints: PourbaixTriplePoint[];
} {
  const spList = system.compiledSpecies;
  const activeBoundaries: PourbaixBoundarySegment[] = [];

  for (let i = 0; i < spList.length; i++) {
    const spA = spList[i]!;
    for (let j = i + 1; j < spList.length; j++) {
      const spB = spList[j]!;

      const dAlpha = spA.alphaJPerMolMetal - spB.alphaJPerMolMetal;
      const dBeta = spA.betaPerPhJPerMolMetal - spB.betaPerPhJPerMolMetal;
      const dGamma = spA.gammaPerVoltJPerMolMetal - spB.gammaPerVoltJPerMolMetal;

      if (Math.abs(dGamma) > EPSILON) {
        // Non-vertical redox / proton-coupled redox boundary: E(pH) = e0 + slope * pH
        const e0 = -dAlpha / dGamma;
        const slope = -dBeta / dGamma;

        let interval: [number, number] | null = [pHMin, pHMax];
        // Box constraints: eMin <= e0 + slope * pH <= eMax
        interval = clip1DLinearInequality(interval[0], interval[1], -slope, e0 - eMin);
        if (!interval) continue;
        interval = clip1DLinearInequality(interval[0], interval[1], slope, eMax - e0);
        if (!interval) continue;

        for (let k = 0; k < spList.length; k++) {
          if (k === i || k === j) continue;
          const spK = spList[k]!;
          // Require Φ_K(pH, E(pH)) >= Φ_A(pH, E(pH)) => (-c1)*pH <= c0
          const c0 =
            spK.alphaJPerMolMetal -
            spA.alphaJPerMolMetal +
            (spK.gammaPerVoltJPerMolMetal - spA.gammaPerVoltJPerMolMetal) * e0;
          const c1 =
            spK.betaPerPhJPerMolMetal -
            spA.betaPerPhJPerMolMetal +
            (spK.gammaPerVoltJPerMolMetal - spA.gammaPerVoltJPerMolMetal) * slope;
          interval = clip1DLinearInequality(interval[0], interval[1], -c1, c0);
          if (!interval) break;
        }

        if (interval && interval[1] - interval[0] > CLIP_TOLERANCE) {
          const p0 = interval[0];
          const p1 = interval[1];
          const kind: PourbaixBoundaryKind =
            Math.abs(slope) <= 1e-9 ? "pure_redox" : "proton_coupled_redox";
          activeBoundaries.push({
            speciesA: spA.id,
            speciesB: spB.id,
            kind,
            slopeVPerPh: slope,
            interceptPh0VsSheV: e0,
            equilibriumPh: Math.abs(slope) > EPSILON ? -e0 / slope : null,
            start: { pH: p0, potentialVsSheV: e0 + slope * p0 },
            end: { pH: p1, potentialVsSheV: e0 + slope * p1 },
          });
        }
      } else if (Math.abs(dBeta) > EPSILON) {
        // Vertical acid-base / hydrolysis boundary: pH = pH0
        const pH0 = -dAlpha / dBeta;
        if (pH0 < pHMin - CLIP_TOLERANCE || pH0 > pHMax + CLIP_TOLERANCE) {
          continue;
        }
        const clampedPh = Math.min(pHMax, Math.max(pHMin, pH0));
        let interval: [number, number] | null = [eMin, eMax];

        for (let k = 0; k < spList.length; k++) {
          if (k === i || k === j) continue;
          const spK = spList[k]!;
          const c0 =
            spK.alphaJPerMolMetal -
            spA.alphaJPerMolMetal +
            (spK.betaPerPhJPerMolMetal - spA.betaPerPhJPerMolMetal) * clampedPh;
          const c1 = spK.gammaPerVoltJPerMolMetal - spA.gammaPerVoltJPerMolMetal;
          interval = clip1DLinearInequality(interval[0], interval[1], -c1, c0);
          if (!interval) break;
        }

        if (interval && interval[1] - interval[0] > CLIP_TOLERANCE) {
          activeBoundaries.push({
            speciesA: spA.id,
            speciesB: spB.id,
            kind: "acid_base",
            slopeVPerPh: null,
            interceptPh0VsSheV: null,
            equilibriumPh: clampedPh,
            start: { pH: clampedPh, potentialVsSheV: interval[0] },
            end: { pH: clampedPh, potentialVsSheV: interval[1] },
          });
        }
      }
    }
  }

  // Solve 3-phase coexistence triple points inside [pHMin..pHMax] x [eMin..eMax]
  const triplePoints: PourbaixTriplePoint[] = [];
  for (let i = 0; i < spList.length; i++) {
    const sA = spList[i]!;
    for (let j = i + 1; j < spList.length; j++) {
      const sB = spList[j]!;
      for (let k = j + 1; k < spList.length; k++) {
        const sC = spList[k]!;

        // Linear 2x2 system:
        // (β_A - β_B)*pH + (γ_A - γ_B)*E = -(α_A - α_B)
        // (β_A - β_C)*pH + (γ_A - γ_C)*E = -(α_A - α_C)
        const a11 = sA.betaPerPhJPerMolMetal - sB.betaPerPhJPerMolMetal;
        const a12 = sA.gammaPerVoltJPerMolMetal - sB.gammaPerVoltJPerMolMetal;
        const rhs1 = -(sA.alphaJPerMolMetal - sB.alphaJPerMolMetal);

        const a21 = sA.betaPerPhJPerMolMetal - sC.betaPerPhJPerMolMetal;
        const a22 = sA.gammaPerVoltJPerMolMetal - sC.gammaPerVoltJPerMolMetal;
        const rhs2 = -(sA.alphaJPerMolMetal - sC.alphaJPerMolMetal);

        const det = a11 * a22 - a12 * a21;
        if (Math.abs(det) <= 1e-6) continue;

        const pH = (rhs1 * a22 - a12 * rhs2) / det;
        const eV = (a11 * rhs2 - rhs1 * a21) / det;

        if (
          pH < pHMin - CLIP_TOLERANCE ||
          pH > pHMax + CLIP_TOLERANCE ||
          eV < eMin - CLIP_TOLERANCE ||
          eV > eMax + CLIP_TOLERANCE
        ) {
          continue;
        }

        const phiTriple =
          sA.alphaJPerMolMetal +
          sA.betaPerPhJPerMolMetal * pH +
          sA.gammaPerVoltJPerMolMetal * eV;

        let isGlobalMin = true;
        for (let m = 0; m < spList.length; m++) {
          if (m === i || m === j || m === k) continue;
          const sM = spList[m]!;
          const phiM =
            sM.alphaJPerMolMetal +
            sM.betaPerPhJPerMolMetal * pH +
            sM.gammaPerVoltJPerMolMetal * eV;
          if (phiM < phiTriple - 1e-4) {
            isGlobalMin = false;
            break;
          }
        }

        if (isGlobalMin) {
          const names = [sA.id, sB.id, sC.id].sort() as [string, string, string];
          triplePoints.push({
            pH: Math.min(pHMax, Math.max(pHMin, pH)),
            potentialVsSheV: Math.min(eMax, Math.max(eMin, eV)),
            species: names,
          });
        }
      }
    }
  }

  triplePoints.sort((a, b) => a.pH - b.pH || a.potentialVsSheV - b.potentialVsSheV);

  return { activeBoundaries, triplePoints };
}

/**
 * Computes a complete 2D `(pH, E)` Pourbaix phase stability diagram, including:
 * - Predominant thermodynamically stable species over the 2D `(pH, E)` grid
 * - Water `HER` / `OER` stability window and per-cell water-stability classification
 * - Corrosion / passivation / immunity domain labeling
 * - Area fractions (total grid and water-stable window) per species
 * - Exact analytical active phase boundary segments and triple points
 */
export function calculatePourbaixDiagram(
  config: PourbaixDiagramConfig,
): PourbaixDiagramResult {
  const system = compilePourbaixSystem(config);

  const pHAxis = config.pHValues
    ? [...config.pHValues]
    : buildAxisFromCount(
        config.pHMin ?? 0,
        config.pHMax ?? 14,
        config.pHPoints ?? 29,
        "pH",
      );

  const potentialAxisV = config.potentialValuesV
    ? [...config.potentialValuesV]
    : buildAxisFromCount(
        config.potentialMinV ?? -1.5,
        config.potentialMaxV ?? 2.0,
        config.potentialPoints ?? 36,
        "potential",
      );

  if (pHAxis.length === 0 || potentialAxisV.length === 0) {
    throw new Error("pHAxis and potentialAxisV must each contain at least one value.");
  }

  const includePotentials = config.includeSpeciesPotentialsInGrid ?? false;

  const cellCounts = new Map<string, number>();
  const waterStableCounts = new Map<string, number>();
  for (const sp of system.compiledSpecies) {
    cellCounts.set(sp.id, 0);
    waterStableCounts.set(sp.id, 0);
  }

  let totalCells = 0;
  let totalWaterStableCells = 0;

  const grid: PourbaixGridCell[][] = [];
  for (let pIdx = 0; pIdx < pHAxis.length; pIdx++) {
    const pH = pHAxis[pIdx]!;
    const col: PourbaixGridCell[] = [];
    for (let eIdx = 0; eIdx < potentialAxisV.length; eIdx++) {
      const eV = potentialAxisV[eIdx]!;
      const cell = evaluatePourbaixPoint(system, pH, eV, includePotentials);
      col.push(cell);

      totalCells++;
      cellCounts.set(
        cell.predominantSpecies,
        (cellCounts.get(cell.predominantSpecies) ?? 0) + 1,
      );
      if (cell.withinWaterStabilityWindow) {
        totalWaterStableCells++;
        waterStableCounts.set(
          cell.predominantSpecies,
          (waterStableCounts.get(cell.predominantSpecies) ?? 0) + 1,
        );
      }
    }
    grid.push(col);
  }

  const waterWindow = computeWaterStabilityWindow({
    ...config.waterOptions,
    temperatureK: system.temperatureK,
    waterActivity: system.waterActivity,
    pHValues: pHAxis,
  });

  const speciesSummary: PourbaixSpeciesSummary[] = system.compiledSpecies.map((sp) => {
    const count = cellCounts.get(sp.id) ?? 0;
    const wsCount = waterStableCounts.get(sp.id) ?? 0;
    return {
      species: sp.id,
      phase: sp.phase,
      corrosionDomain: sp.corrosionDomain,
      metalCount: sp.metalCount,
      activity: sp.activity,
      gridCellCount: count,
      gridAreaFraction: totalCells > 0 ? count / totalCells : 0,
      waterStableCellCount: wsCount,
      waterStableAreaFraction:
        totalWaterStableCells > 0 ? wsCount / totalWaterStableCells : 0,
    };
  });

  const waterStableSpecies = speciesSummary
    .filter((s) => s.waterStableCellCount > 0)
    .map((s) => s.species);

  const pHMinBox = Math.min(...pHAxis);
  const pHMaxBox = Math.max(...pHAxis);
  const eMinBox = Math.min(...potentialAxisV);
  const eMaxBox = Math.max(...potentialAxisV);

  const { activeBoundaries, triplePoints } = extractActiveBoundariesAndTriplePoints(
    system,
    pHMinBox,
    pHMaxBox,
    eMinBox,
    eMaxBox,
  );

  return {
    mode: system.mode,
    temperatureK: system.temperatureK,
    nernstSlopeV: system.nernstSlopeV,
    pHAxis,
    potentialAxisV,
    grid,
    waterWindow,
    speciesSummary,
    waterStableSpecies,
    activeBoundaries,
    triplePoints,
    maxCycleDiscrepancyJPerMolMetal: system.maxCycleDiscrepancyJPerMolMetal,
  };
}
