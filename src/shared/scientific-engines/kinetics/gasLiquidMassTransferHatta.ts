/**
 * Deterministic Gas-Liquid O2 / H2 / CO2 Solubility & Hatta Mass-Transfer Regime Engine
 *
 * Implements:
 * 1. Temperature- & Electrolyte-Corrected Henry's Law Gas Solubility (`computeGasSolubility`)
 *    - Curated NIST / Sander (2023) aqueous Henry constants & diffusivities for O2, H2, CO2, CO, N2, CH4
 *    - Van 't Hoff temperature extrapolation: H^cp(T) = H^cp(T_ref) * exp((-ΔH_sol° / R) * (1/T - 1/T_ref))
 *    - Optional Sechenov electrolyte salting-out: H_eff^cp = H^cp(T) * 10^(-K_S * C_salt)
 *    - Optional wet-gas water vapor pressure headspace subtraction & Wilke-Chang diffusivity scaling
 * 2. Volumetric Gas-Liquid Mass Transfer (`computeVolumetricMassTransferRate`)
 *    - Physical transfer rate R_phys = k_L a * (C_A* - C_A,bulk), film thickness δ_L = D_A,L / k_L,
 *      hinterland ratio Al = ε_L / (a * δ_L), and 95% saturation response time
 * 3. Hatta Number & Implicit Van Krevelen–Hoftijzer / Danckwerts Enhancement Factor (`computeHattaAndEnhancement`)
 *    - Hikita-Asai generalized (m, n)-th order Hatta number:
 *        Ha = sqrt((2 / (m + 1)) * k_{m,n} * (C_A,i)^(m - 1) * (C_B,bulk)^n * D_A,L) / k_L
 *    - Instantaneous enhancement factor E_i and safeguarded Newton-bisection solver for the implicit
 *      Van Krevelen–Hoftijzer equation:
 *        E = (Ha * sqrt((E_i - E) / (E_i - 1))) / tanh(Ha * sqrt((E_i - E) / (E_i - 1)))
 * 4. Coupled Two-Film + Hinterland Bulk Steady-State & Regime Classifier (`analyzeGasLiquidMassTransferRegime`)
 *    - Self-consistent gas-film (k_G a) + enhanced liquid-film (E * k_L a) + bulk core reaction balance
 *    - Distinguishes Hatta film regimes ("slow" | "moderate" | "fast" | "instantaneous") AND overall
 *      rate-controlling regimes ("kinetic_controlled" | "mixed_kinetic_mass_transfer" |
 *      "mass_transfer_starved" | "fast_film_reaction" | "instantaneous_diffusion_controlled").
 */

/** Molar gas constant R in J·mol⁻¹·K⁻¹ (SI 2019 exact definition). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.314462618;

/** Ice point offset 0 °C in Kelvin. */
export const ZERO_CELSIUS_IN_KELVIN = 273.15;

/** Standard thermodynamic reference temperature 298.15 K (25.00 °C). */
export const STANDARD_REF_TEMPERATURE_K = 298.15;

/** Exact pressure conversion: 1 standard atmosphere in bar (101,325 Pa = 1.01325 bar). */
export const ATM_TO_BAR = 1.01325;

/** Exact pressure conversion: 1 bar in Pascals (100,000 Pa). */
export const BAR_TO_PA = 100_000;

/** Canonical textbook upper Hatta threshold for the slow reaction regime (Ha < 0.3 => E ≈ 1). */
export const HATTA_SLOW_UPPER_THRESHOLD = 0.3;

/** Canonical textbook lower Hatta threshold for the fast film-reaction regime (Ha >= 3.0). */
export const HATTA_FAST_LOWER_THRESHOLD = 3.0;

/** Canonical ratio Ha / E_i >= 5.0 (with Ha >= 3.0) marking instantaneous reaction-plane control (E -> E_i). */
export const INSTANTANEOUS_HA_OVER_EI_THRESHOLD = 5.0;

export type BuiltInGasSpecies = "O2" | "H2" | "CO2" | "CO" | "N2" | "CH4";

export interface BuiltInAqueousGasPreset {
  readonly species: BuiltInGasSpecies;
  /** Henry solubility constant H^cp at 298.15 K in mol·L⁻¹·bar⁻¹ (NIST / Sander 2023 compilation). */
  readonly henryRefMolPerLBar: number;
  /** Van 't Hoff temperature slope d(ln H^cp)/d(1/T) = -ΔH_sol° / R in Kelvin. */
  readonly vanTHoffSlopeK: number;
  /** Standard molar enthalpy of dissolution ΔH_sol° in kJ·mol⁻¹ at 298.15 K. */
  readonly deltaHSolutionKJPerMol: number;
  /** Infinite-dilution molecular diffusivity in liquid water at 298.15 K in m²·s⁻¹ (Cussler). */
  readonly diffusivity298M2PerS: number;
  /** Standard molar mass in g·mol⁻¹. */
  readonly molarMassGPerMol: number;
}

/**
 * Curated aqueous Henry's law constants (298.15 K) from Sander (2015/2023) / NIST Chemistry WebBook
 * and aqueous molecular diffusivities at 298.15 K from Cussler, Diffusion: Mass Transfer in Fluid Systems.
 */
export const BUILT_IN_AQUEOUS_GASES: Readonly<Record<BuiltInGasSpecies, BuiltInAqueousGasPreset>> = {
  O2: {
    species: "O2",
    henryRefMolPerLBar: 1.3e-3,
    vanTHoffSlopeK: 1500,
    deltaHSolutionKJPerMol: (-1500 * GAS_CONSTANT_R_J_PER_MOL_K) / 1000,
    diffusivity298M2PerS: 2.1e-9,
    molarMassGPerMol: 31.9988,
  },
  H2: {
    species: "H2",
    henryRefMolPerLBar: 7.8e-4,
    vanTHoffSlopeK: 500,
    deltaHSolutionKJPerMol: (-500 * GAS_CONSTANT_R_J_PER_MOL_K) / 1000,
    diffusivity298M2PerS: 4.5e-9,
    molarMassGPerMol: 2.01588,
  },
  CO2: {
    species: "CO2",
    henryRefMolPerLBar: 3.4e-2,
    vanTHoffSlopeK: 2400,
    deltaHSolutionKJPerMol: (-2400 * GAS_CONSTANT_R_J_PER_MOL_K) / 1000,
    diffusivity298M2PerS: 1.92e-9,
    molarMassGPerMol: 44.0095,
  },
  CO: {
    species: "CO",
    henryRefMolPerLBar: 9.5e-4,
    vanTHoffSlopeK: 1300,
    deltaHSolutionKJPerMol: (-1300 * GAS_CONSTANT_R_J_PER_MOL_K) / 1000,
    diffusivity298M2PerS: 2.03e-9,
    molarMassGPerMol: 28.0101,
  },
  N2: {
    species: "N2",
    henryRefMolPerLBar: 6.5e-4,
    vanTHoffSlopeK: 1300,
    deltaHSolutionKJPerMol: (-1300 * GAS_CONSTANT_R_J_PER_MOL_K) / 1000,
    diffusivity298M2PerS: 1.88e-9,
    molarMassGPerMol: 28.0134,
  },
  CH4: {
    species: "CH4",
    henryRefMolPerLBar: 1.4e-3,
    vanTHoffSlopeK: 1600,
    deltaHSolutionKJPerMol: (-1600 * GAS_CONSTANT_R_J_PER_MOL_K) / 1000,
    diffusivity298M2PerS: 1.49e-9,
    molarMassGPerMol: 16.0425,
  },
};

export type FilmTheoryModel = "two_film" | "danckwerts";

export type HattaRegime = "slow" | "moderate" | "fast" | "instantaneous";

export type ControllingRegime =
  | "kinetic_controlled"
  | "mixed_kinetic_mass_transfer"
  | "mass_transfer_starved"
  | "fast_film_reaction"
  | "instantaneous_diffusion_controlled";

export interface GasSolubilityInput {
  /** Built-in aqueous gas species ("O2" | "H2" | "CO2" | "CO" | "N2" | "CH4"). */
  readonly gas?: BuiltInGasSpecies;
  /** Temperature in Kelvin (default: 298.15 K if `temperatureC` is also omitted). */
  readonly temperatureK?: number;
  /** Convenience temperature in Celsius when `temperatureK` is omitted. */
  readonly temperatureC?: number;
  /** Gas partial pressure p_A in bar (>= 0). */
  readonly partialPressureBar?: number;
  /** Gas partial pressure p_A in standard atmospheres (>= 0). */
  readonly partialPressureAtm?: number;
  /** Gas partial pressure p_A in Pascals (>= 0). */
  readonly partialPressurePa?: number;
  /** Total gas pressure P_tot in bar (used together with `gasMoleFraction`, default y_A = 1). */
  readonly totalPressureBar?: number;
  /** Total gas pressure P_tot in standard atmospheres (used together with `gasMoleFraction`, default y_A = 1). */
  readonly totalPressureAtm?: number;
  /** Dry-gas mole fraction y_A in [0, 1] when `totalPressureBar` or `totalPressureAtm` is given (default: 1). */
  readonly gasMoleFraction?: number;
  /** Explicit solvent vapor pressure in bar subtracted from total pressure before multiplying by `gasMoleFraction`. */
  readonly solventVaporPressureBar?: number;
  /** If true (and total pressure is used), subtracts liquid water saturation vapor pressure P_sat,H2O(T). */
  readonly subtractWaterVaporPressure?: boolean;
  /** Custom reference Henry solubility H^cp(T_ref) in mol·L⁻¹·bar⁻¹ (> 0; overrides built-in gas preset). */
  readonly henryRefMolPerLBar?: number;
  /** Reference temperature T_ref in Kelvin for `henryRefMolPerLBar` (default: 298.15 K). */
  readonly refTemperatureK?: number;
  /** Van 't Hoff temperature slope d(ln H^cp)/d(1/T) = -ΔH_sol° / R in Kelvin. */
  readonly vanTHoffSlopeK?: number;
  /** Standard molar enthalpy of dissolution ΔH_sol° in kJ·mol⁻¹ (alternative to `vanTHoffSlopeK`). */
  readonly deltaHSolutionKJPerMol?: number;
  /** Sechenov electrolyte salting-out constant K_S in L·mol⁻¹ (H_eff = H * 10^(-K_S * C_salt)). */
  readonly sechenovKsLPerMol?: number;
  /** Dissolved electrolyte concentration C_salt in mol·L⁻¹ (>= 0, default: 0). */
  readonly saltConcentrationMolPerL?: number;
  /** Custom reference liquid diffusivity D_{A,L}(T_ref) in m²·s⁻¹ (> 0). */
  readonly refDiffusivityM2PerS?: number;
  /** Custom gas molar mass in g·mol⁻¹ (> 0) for mg·L⁻¹ concentration conversion. */
  readonly molarMassGPerMol?: number;
}

export interface GasSolubilityResult {
  readonly gas: BuiltInGasSpecies | undefined;
  readonly temperatureK: number;
  readonly refTemperatureK: number;
  readonly partialPressureBar: number;
  readonly partialPressurePa: number;
  /** Pure-solvent temperature-corrected Henry constant H^cp(T) in mol·L⁻¹·bar⁻¹. */
  readonly henryPureSolventMolPerLBar: number;
  /** Effective Henry constant H_eff^cp(T) in mol·L⁻¹·bar⁻¹ (incorporating Sechenov electrolyte factor). */
  readonly henryMolPerLBar: number;
  /** Effective SI volumetric Henry constant H_s^cp(T) in mol·m⁻³·Pa⁻¹ (= henryMolPerLBar / 100). */
  readonly henryMolPerM3Pa: number;
  /** Inverse volatility Henry constant H^pc(T) = 1 / H_eff^cp(T) in bar·L·mol⁻¹. */
  readonly volatilityHenryBarLPerMol: number;
  /** Dimensionless Ostwald gas-liquid partition coefficient H^cc(T) = C_A,L* / C_A,G = H_s^cp * R * T. */
  readonly dimensionlessHenryCC: number;
  /** Van 't Hoff slope -ΔH_sol° / R in Kelvin. */
  readonly vanTHoffSlopeK: number;
  /** Standard molar enthalpy of dissolution ΔH_sol° in kJ·mol⁻¹. */
  readonly deltaHSolutionKJPerMol: number;
  /** Sechenov activity multiplier 10^(-K_S * C_salt) (1.0 in pure solvent). */
  readonly sechenovFactor: number;
  /** Equilibrium dissolved gas concentration C_A* in mol·L⁻¹ (M). */
  readonly equilibriumConcentrationMolPerL: number;
  /** Equilibrium dissolved gas concentration C_A* in mmol·L⁻¹ (mM). */
  readonly equilibriumConcentrationMmolPerL: number;
  /** Equilibrium dissolved gas concentration C_A* in mol·m⁻³. */
  readonly equilibriumConcentrationMolPerM3: number;
  /** Equilibrium dissolved gas concentration C_A* in mg·L⁻¹ (ppm w/v), when molar mass is known. */
  readonly equilibriumConcentrationMgPerL: number | undefined;
  /** Temperature-scaled molecular diffusivity D_{A,L}(T) in m²·s⁻¹, when reference diffusivity is known. */
  readonly liquidDiffusivityM2PerS: number | undefined;
}

export interface VolumetricMassTransferInput {
  /** Equilibrium interfacial dissolved gas concentration C_A* in mol·L⁻¹ (>= 0). */
  readonly equilibriumConcentrationMolPerL: number;
  /** Bulk liquid dissolved gas concentration C_{A,bulk} in mol·L⁻¹ (default: 0). */
  readonly bulkConcentrationMolPerL?: number;
  /** Volumetric liquid-side mass-transfer coefficient k_L a in s⁻¹ (> 0). */
  readonly kLaPerS?: number;
  /** Liquid-side film mass-transfer coefficient k_L in m·s⁻¹ (> 0). */
  readonly kLMPerS?: number;
  /** Specific gas-liquid interfacial area a in m²·m⁻³ (m⁻¹, > 0). */
  readonly interfacialAreaPerM?: number;
  /** Optional liquid-phase diffusivity D_{A,L} in m²·s⁻¹ (> 0) for film thickness & hinterland ratio. */
  readonly diffusivityAM2PerS?: number;
  /** Liquid volume fraction (holdup) ε_L in (0, 1] (default: 1.0). */
  readonly liquidHoldup?: number;
  /** Allow C_{A,bulk} > C_A* for gas stripping / desorption calculations (default: false). */
  readonly allowDesorption?: boolean;
}

export interface VolumetricMassTransferResult {
  /** Volumetric mass-transfer coefficient k_L a in s⁻¹. */
  readonly kLaPerS: number;
  /** Liquid-side mass-transfer coefficient k_L in m·s⁻¹ (`undefined` if only k_L a was supplied). */
  readonly kLMPerS: number | undefined;
  /** Specific interfacial area a in m⁻¹ (`undefined` if only k_L a was supplied). */
  readonly interfacialAreaPerM: number | undefined;
  /** Stagnant two-film thickness δ_L = D_{A,L} / k_L in meters (`undefined` without D_{A,L} and k_L). */
  readonly filmThicknessM: number | undefined;
  /** Hinterland ratio Al = ε_L / (a * δ_L) (`undefined` without D_{A,L}, k_L, and a). */
  readonly hinterlandRatioAl: number | undefined;
  /** Concentration driving force (C_A* - C_{A,bulk}) in mol·L⁻¹. */
  readonly drivingForceMolPerL: number;
  /** Unenhanced physical volumetric transfer rate R_phys = k_L a * (C_A* - C_{A,bulk}) in mol·L⁻¹·s⁻¹. */
  readonly transferRateMolPerLS: number;
  /** Unenhanced physical volumetric transfer rate in mol·m⁻³·s⁻¹. */
  readonly transferRateMolPerM3S: number;
  /** Maximum physical gas-liquid supply ceiling R_mt,max = k_L a * C_A* in mol·L⁻¹·s⁻¹. */
  readonly maxTransferRateMolPerLS: number;
  /** Characteristic mass-transfer time constant τ_mt = 1 / (k_L a) in seconds. */
  readonly characteristicTransferTimeS: number;
  /** Time to reach 95% gas saturation in an unreactive batch liquid: ln(20) / (k_L a) in seconds. */
  readonly saturationTime95S: number;
}

export interface HattaEnhancementInput {
  /** Liquid-side mass-transfer coefficient k_L in m·s⁻¹ (> 0). */
  readonly kLMPerS: number;
  /** Molecular diffusivity of dissolved gas A in liquid D_{A,L} in m²·s⁻¹ (> 0). */
  readonly diffusivityAM2PerS: number;
  /** Interfacial dissolved gas concentration C_{A,i} in mol·L⁻¹ (> 0; required when m != 1 or B is finite). */
  readonly interfacialConcentrationAMolPerL?: number;
  /** Pseudo-first-order rate constant k_1 in s⁻¹ (>= 0). */
  readonly k1PerS?: number;
  /** Second-order bimolecular rate constant k_2 in L·mol⁻¹·s⁻¹ (>= 0, paired with `bulkConcentrationBMolPerL`). */
  readonly k2LPerMolS?: number;
  /** Generalized (m, n)-th order rate constant k_{m,n} in (mol·L⁻¹)^(1 - m - n)·s⁻¹ (>= 0). */
  readonly rateConstant?: number;
  /** Reaction order m with respect to dissolved gas A (default: 1; must satisfy m > -1). */
  readonly orderA?: number;
  /** Reaction order n with respect to liquid coreactant B (default: 1 when k2 is used, 0 when k1 is used). */
  readonly orderB?: number;
  /** Bulk liquid concentration of coreactant B, C_{B,bulk}, in mol·L⁻¹ (>= 0). */
  readonly bulkConcentrationBMolPerL?: number;
  /** Molecular diffusivity of coreactant B in liquid D_{B,L} in m²·s⁻¹ (> 0; defaults to D_{A,L} when B is provided). */
  readonly diffusivityBM2PerS?: number;
  /** Stoichiometric coefficient ν_B > 0 in A + ν_B B -> Products (default: 1). */
  readonly stoichiometricCoeffB?: number;
  /** Film transport theory ("two_film" Van Krevelen–Hoftijzer default, or "danckwerts" surface renewal). */
  readonly filmModel?: FilmTheoryModel;
}

export interface HattaEnhancementResult {
  /** Dimensionless Hatta number Ha >= 0. */
  readonly hattaNumber: number;
  /** Squared Hatta modulus Ha² = k_eff,1 * D_{A,L} / k_L². */
  readonly hattaSquared: number;
  /** Effective Hikita-Asai linearized pseudo-first-order rate constant k_eff,1 in s⁻¹. */
  readonly effectiveFirstOrderK1PerS: number;
  /** Instantaneous diffusion-limited enhancement factor E_i (`Infinity` when coreactant B is unlimiting). */
  readonly instantaneousEnhancementEi: number;
  /** Chemical enhancement factor E in [1, E_i]. */
  readonly enhancementFactorE: number;
  /** Un-depleted pseudo-first-order enhancement factor E_pfo (Ha / tanh(Ha) or sqrt(1 + Ha²)). */
  readonly pseudoFirstOrderEnhancementE: number;
  /** Dimensionless interfacial B concentration ratio C_{B,i} / C_{B,bulk} = (E_i - E) / (E_i - 1) in [0, 1]. */
  readonly interfacialFractionB: number;
  /** Fractional depletion of coreactant B across the liquid film (E - 1) / (E_i - 1) in [0, 1]. */
  readonly filmDepletionFractionB: number;
  /** Stagnant liquid film thickness δ_L = D_{A,L} / k_L in meters. */
  readonly filmThicknessM: number;
  /** Effective reaction-enhanced penetration depth δ_rxn = δ_L / E in meters. */
  readonly reactionPenetrationDepthM: number;
  /** Textbook Hatta film-reaction regime ("slow" | "moderate" | "fast" | "instantaneous"). */
  readonly hattaRegime: HattaRegime;
  readonly filmModel: FilmTheoryModel;
}

export interface GasLiquidRegimeAnalysisInput {
  /** Optional gas-solubility parameters to compute C_A* and D_{A,L}(T) directly from Henry's law. */
  readonly solubility?: GasSolubilityInput;
  /** Direct equilibrium dissolved gas concentration C_A* in mol·L⁻¹ (> 0; alternative to `solubility`). */
  readonly equilibriumConcentrationAMolPerL?: number;
  /** Molecular diffusivity of dissolved gas A in liquid D_{A,L} in m²·s⁻¹ (> 0; overrides solubility preset). */
  readonly diffusivityAM2PerS?: number;
  /** Volumetric liquid-side mass-transfer coefficient k_L a in s⁻¹ (> 0). */
  readonly kLaPerS?: number;
  /** Liquid-side film mass-transfer coefficient k_L in m·s⁻¹ (> 0). */
  readonly kLMPerS?: number;
  /** Specific gas-liquid interfacial area a in m⁻¹ (> 0). */
  readonly interfacialAreaPerM?: number;
  /** Liquid holdup fraction ε_L in (0, 1] (default: 1.0). */
  readonly liquidHoldup?: number;
  /** Optional volumetric gas-side mass-transfer coefficient k_G a in mol·L⁻¹·s⁻¹·bar⁻¹ (> 0). */
  readonly kGaMolPerLSBar?: number;
  /** Optional gas-side film mass-transfer coefficient k_G in mol·m⁻²·s⁻¹·bar⁻¹ (> 0; requires `a`). */
  readonly kGMolPerM2SBar?: number;
  /** Effective Henry constant H^cp in mol·L⁻¹·bar⁻¹ (required only when gas-film resistance is used without `solubility`). */
  readonly henryMolPerLBar?: number;
  /** Pseudo-first-order rate constant k_1 in s⁻¹ (>= 0). */
  readonly k1PerS?: number;
  /** Second-order bimolecular rate constant k_2 in L·mol⁻¹·s⁻¹ (>= 0). */
  readonly k2LPerMolS?: number;
  /** Generalized (m, n)-th order rate constant k_{m,n} in (mol·L⁻¹)^(1 - m - n)·s⁻¹ (>= 0). */
  readonly rateConstant?: number;
  /** Reaction order m in dissolved gas A (default: 1, must satisfy m >= 0). */
  readonly orderA?: number;
  /** Reaction order n in liquid coreactant B (default: 1 when k2 is given, 0 when k1 is given). */
  readonly orderB?: number;
  /** Bulk liquid concentration of coreactant B, C_{B,bulk}, in mol·L⁻¹ (>= 0). */
  readonly bulkConcentrationBMolPerL?: number;
  /** Molecular diffusivity of coreactant B in liquid D_{B,L} in m²·s⁻¹ (> 0). */
  readonly diffusivityBM2PerS?: number;
  /** Stoichiometric coefficient ν_B > 0 in A + ν_B B -> Products (default: 1). */
  readonly stoichiometricCoeffB?: number;
  /** Film transport theory ("two_film" default or "danckwerts"). */
  readonly filmModel?: FilmTheoryModel;
}

export interface GasLiquidRegimeAnalysisResult {
  /** Resolved Henry solubility output when `solubility` was supplied (`undefined` otherwise). */
  readonly solubilityResult: GasSolubilityResult | undefined;
  /** Equilibrium dissolved gas concentration at bulk gas partial pressure C_A* in mol·L⁻¹. */
  readonly equilibriumConcentrationAMolPerL: number;
  /** Self-consistent interfacial liquid concentration C_{A,i} in mol·L⁻¹ (equals C_A* when gas-film resistance is absent). */
  readonly interfacialConcentrationAMolPerL: number;
  /** Steady-state bulk liquid dissolved gas concentration C_{A,bulk} in mol·L⁻¹. */
  readonly bulkConcentrationAMolPerL: number;
  /** Steady-state bulk saturation ratio C_{A,bulk} / C_A* in [0, 1]. */
  readonly bulkSaturationFraction: number;
  /** Resolved volumetric liquid mass-transfer coefficient k_L a in s⁻¹. */
  readonly kLaPerS: number;
  /** Resolved liquid film mass-transfer coefficient k_L in m·s⁻¹. */
  readonly kLMPerS: number;
  /** Resolved specific gas-liquid interfacial area a in m⁻¹. */
  readonly interfacialAreaPerM: number;
  /** Liquid holdup fraction ε_L in (0, 1]. */
  readonly liquidHoldup: number;
  /** Stagnant liquid film thickness δ_L = D_{A,L} / k_L in meters. */
  readonly filmThicknessM: number;
  /** Hinterland bulk-to-film volume ratio Al = ε_L / (a * δ_L). */
  readonly hinterlandRatioAl: number;
  /** Dimensionless Hatta number Ha evaluated at C_{A,i}. */
  readonly hattaNumber: number;
  /** Instantaneous enhancement factor E_i evaluated at C_{A,i}. */
  readonly instantaneousEnhancementEi: number;
  /** Chemical enhancement factor E evaluated at C_{A,i}. */
  readonly enhancementFactorE: number;
  /** Unenhanced maximum physical liquid-film transfer rate R_mt,max = k_L a * C_A* in mol·L⁻¹·s⁻¹. */
  readonly maxPhysicalTransferRateMolPerLS: number;
  /** Hypothetical intrinsic chemical rate at full gas saturation R_kin,sat = ε_L * r_A(C_A*, C_{B,bulk}) in mol·L⁻¹·s⁻¹. */
  readonly intrinsicSaturationRateMolPerLS: number;
  /** Gas-liquid Damköhler / supply-demand modulus Da_GL = R_kin,sat / R_mt,max. */
  readonly gasLiquidDamkohlerNumber: number;
  /** Steady-state actual volumetric gas absorption-reaction rate R_actual in mol·L⁻¹·s⁻¹. */
  readonly actualAbsorptionReactionRateMolPerLS: number;
  /** Steady-state actual volumetric gas absorption-reaction rate in mol·m⁻³·s⁻¹. */
  readonly actualAbsorptionReactionRateMolPerM3S: number;
  /** Overall gas-liquid effectiveness η_GL = R_actual / R_kin,sat (`1` when R_kin,sat = 0). */
  readonly overallEffectivenessFactor: number;
  /** Fraction of total mass-transfer resistance residing in the liquid phase in [0, 1]. */
  readonly liquidFilmResistanceFraction: number;
  /** Fraction of total mass-transfer resistance residing in the gas phase in [0, 1]. */
  readonly gasFilmResistanceFraction: number;
  /** Hatta film-reaction regime ("slow" | "moderate" | "fast" | "instantaneous"). */
  readonly hattaRegime: HattaRegime;
  /** Overall kinetic vs mass-transfer-starved rate-controlling regime. */
  readonly controllingRegime: ControllingRegime;
  /** True whenever bulk liquid is depleted of dissolved gas (C_{A,bulk} / C_A* < 0.5 or Ha >= 3) or gas-film limited. */
  readonly isMassTransferStarved: boolean;
  /** Concise reaction-engineering diagnostic and experimental recommendation. */
  readonly diagnosticSummary: string;
}

/**
 * Converts Celsius temperature (°C) to absolute Kelvin temperature (K).
 */
export function celsiusToKelvin(temperatureC: number): number {
  if (!Number.isFinite(temperatureC)) {
    throw new RangeError("Temperature in Celsius must be a finite number.");
  }
  const temperatureK = temperatureC + ZERO_CELSIUS_IN_KELVIN;
  if (!(temperatureK > 0)) {
    throw new RangeError(
      `Temperature ${temperatureC} °C (${temperatureK} K) must be strictly above absolute zero (-273.15 °C).`,
    );
  }
  return temperatureK;
}

/**
 * Converts absolute Kelvin temperature (K) to Celsius (°C).
 */
export function kelvinToCelsius(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(
      `Temperature in Kelvin (${temperatureK}) must be a finite positive number (> 0 K).`,
    );
  }
  return temperatureK - ZERO_CELSIUS_IN_KELVIN;
}

/**
 * Evaluates liquid water dynamic viscosity μ(T) in Pa·s via the Vogel–Fulcher–Tammann correlation:
 *   μ(T) = 2.414e-5 * 10^(247.8 / (T - 140))
 * Valid across liquid water temperatures (273.15 K .. 473.15 K; T > 140 K required).
 */
export function waterDynamicViscosityPaS(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 145)) {
    throw new RangeError(
      `waterDynamicViscosityPaS requires temperatureK (${temperatureK}) > 145 K in the liquid regime.`,
    );
  }
  return 2.414e-5 * Math.pow(10, 247.8 / (temperatureK - 140));
}

/**
 * Evaluates liquid water saturation vapor pressure P_sat,H2O(T) in bar via the Arden Buck equation.
 * Accurate within <0.05% across 273.15 K .. 373.15 K and <0.5% up to 423 K.
 */
export function waterSaturationVaporPressureBar(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(`temperatureK (${temperatureK}) must be finite and > 0 K.`);
  }
  const tC = temperatureK - ZERO_CELSIUS_IN_KELVIN;
  if (tC < -40) {
    return 0;
  }
  // Arden Buck (1981/1996) saturation vapor pressure over liquid water in kPa -> bar (1 bar = 100 kPa)
  const pSatKPa = 0.61121 * Math.exp((18.678 - tC / 234.5) * (tC / (257.14 + tC)));
  return pSatKPa / 100;
}

/**
 * Scales liquid molecular diffusivity D_L(T) using Stokes–Einstein / Wilke–Chang viscosity scaling:
 *   D_L(T) = D_L(T_ref) * (T / T_ref) * (μ_H2O(T_ref) / μ_H2O(T))
 */
export function scaleLiquidDiffusivityWilkeChang(
  refDiffusivityM2PerS: number,
  temperatureK: number,
  refTemperatureK: number = STANDARD_REF_TEMPERATURE_K,
): number {
  if (!Number.isFinite(refDiffusivityM2PerS) || !(refDiffusivityM2PerS > 0)) {
    throw new RangeError(
      `refDiffusivityM2PerS (${refDiffusivityM2PerS}) must be a finite positive number (> 0).`,
    );
  }
  if (!Number.isFinite(temperatureK) || !(temperatureK > 145)) {
    throw new RangeError(
      `temperatureK (${temperatureK}) must be > 145 K for liquid Wilke-Chang viscosity scaling.`,
    );
  }
  if (!Number.isFinite(refTemperatureK) || !(refTemperatureK > 145)) {
    throw new RangeError(
      `refTemperatureK (${refTemperatureK}) must be > 145 K for liquid Wilke-Chang viscosity scaling.`,
    );
  }
  const muRef = waterDynamicViscosityPaS(refTemperatureK);
  const muT = waterDynamicViscosityPaS(temperatureK);
  return refDiffusivityM2PerS * (temperatureK / refTemperatureK) * (muRef / muT);
}

function resolveTemperatureK(temperatureK?: number, temperatureC?: number): number {
  if (temperatureK !== undefined && temperatureC !== undefined) {
    throw new RangeError("Specify either temperatureK or temperatureC, not both.");
  }
  if (temperatureK !== undefined) {
    if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
      throw new RangeError(`temperatureK (${temperatureK}) must be finite and > 0 K.`);
    }
    return temperatureK;
  }
  if (temperatureC !== undefined) {
    return celsiusToKelvin(temperatureC);
  }
  return STANDARD_REF_TEMPERATURE_K;
}

function resolvePartialPressureBar(input: GasSolubilityInput, temperatureK: number): number {
  const directSpecs = [
    input.partialPressureBar !== undefined ? "partialPressureBar" : null,
    input.partialPressureAtm !== undefined ? "partialPressureAtm" : null,
    input.partialPressurePa !== undefined ? "partialPressurePa" : null,
    input.totalPressureBar !== undefined ? "totalPressureBar" : null,
    input.totalPressureAtm !== undefined ? "totalPressureAtm" : null,
  ].filter((x): x is string => x !== null);

  if (directSpecs.length > 1) {
    throw new RangeError(
      `Conflicting pressure fields supplied (${directSpecs.join(", ")}); specify exactly one pressure source.`,
    );
  }

  if (input.partialPressureBar !== undefined) {
    if (!Number.isFinite(input.partialPressureBar) || input.partialPressureBar < 0) {
      throw new RangeError(
        `partialPressureBar (${input.partialPressureBar}) must be finite and >= 0.`,
      );
    }
    return input.partialPressureBar;
  }

  if (input.partialPressureAtm !== undefined) {
    if (!Number.isFinite(input.partialPressureAtm) || input.partialPressureAtm < 0) {
      throw new RangeError(
        `partialPressureAtm (${input.partialPressureAtm}) must be finite and >= 0.`,
      );
    }
    return input.partialPressureAtm * ATM_TO_BAR;
  }

  if (input.partialPressurePa !== undefined) {
    if (!Number.isFinite(input.partialPressurePa) || input.partialPressurePa < 0) {
      throw new RangeError(
        `partialPressurePa (${input.partialPressurePa}) must be finite and >= 0.`,
      );
    }
    return input.partialPressurePa / BAR_TO_PA;
  }

  if (input.totalPressureBar !== undefined || input.totalPressureAtm !== undefined) {
    const pTotalBar =
      input.totalPressureBar !== undefined
        ? input.totalPressureBar
        : input.totalPressureAtm! * ATM_TO_BAR;
    if (!Number.isFinite(pTotalBar) || pTotalBar < 0) {
      throw new RangeError(`Total pressure (${pTotalBar} bar) must be finite and >= 0.`);
    }
    const yGas = input.gasMoleFraction ?? 1;
    if (!Number.isFinite(yGas) || yGas < 0 || yGas > 1) {
      throw new RangeError(`gasMoleFraction (${yGas}) must be a finite number in [0, 1].`);
    }

    let pVaporBar = 0;
    if (input.solventVaporPressureBar !== undefined) {
      if (!Number.isFinite(input.solventVaporPressureBar) || input.solventVaporPressureBar < 0) {
        throw new RangeError(
          `solventVaporPressureBar (${input.solventVaporPressureBar}) must be finite and >= 0.`,
        );
      }
      pVaporBar = input.solventVaporPressureBar;
    } else if (input.subtractWaterVaporPressure) {
      pVaporBar = waterSaturationVaporPressureBar(temperatureK);
    }

    if (pVaporBar > pTotalBar) {
      throw new RangeError(
        `Solvent vapor pressure (${pVaporBar.toFixed(4)} bar) exceeds total pressure (${pTotalBar.toFixed(4)} bar).`,
      );
    }
    return (pTotalBar - pVaporBar) * yGas;
  }

  // Default to 1.0 bar standard state if omitted
  return 1.0;
}

/**
 * Computes temperature- and electrolyte-corrected Henry's law gas solubility constants,
 * equilibrium dissolved gas concentration C_A*, and temperature-scaled liquid diffusivity D_{A,L}(T).
 */
export function computeGasSolubility(input: GasSolubilityInput): GasSolubilityResult {
  const temperatureK = resolveTemperatureK(input.temperatureK, input.temperatureC);
  const preset = input.gas !== undefined ? BUILT_IN_AQUEOUS_GASES[input.gas] : undefined;
  if (input.gas !== undefined && preset === undefined) {
    throw new RangeError(`Unsupported built-in gas species "${String(input.gas)}".`);
  }

  const refTemperatureK = input.refTemperatureK ?? STANDARD_REF_TEMPERATURE_K;
  if (!Number.isFinite(refTemperatureK) || !(refTemperatureK > 0)) {
    throw new RangeError(`refTemperatureK (${refTemperatureK}) must be finite and > 0 K.`);
  }

  const henryRefMolPerLBar = input.henryRefMolPerLBar ?? preset?.henryRefMolPerLBar;
  if (
    henryRefMolPerLBar === undefined ||
    !Number.isFinite(henryRefMolPerLBar) ||
    !(henryRefMolPerLBar > 0)
  ) {
    throw new RangeError(
      "A positive henryRefMolPerLBar (> 0) or valid built-in gas species must be provided.",
    );
  }

  if (input.vanTHoffSlopeK !== undefined && input.deltaHSolutionKJPerMol !== undefined) {
    throw new RangeError(
      "Specify either vanTHoffSlopeK or deltaHSolutionKJPerMol for Henry temperature correction, not both.",
    );
  }

  let vanTHoffSlopeK: number;
  if (input.vanTHoffSlopeK !== undefined) {
    if (!Number.isFinite(input.vanTHoffSlopeK)) {
      throw new RangeError("vanTHoffSlopeK must be a finite number.");
    }
    vanTHoffSlopeK = input.vanTHoffSlopeK;
  } else if (input.deltaHSolutionKJPerMol !== undefined) {
    if (!Number.isFinite(input.deltaHSolutionKJPerMol)) {
      throw new RangeError("deltaHSolutionKJPerMol must be a finite number.");
    }
    vanTHoffSlopeK = (-input.deltaHSolutionKJPerMol * 1000) / GAS_CONSTANT_R_J_PER_MOL_K;
  } else {
    vanTHoffSlopeK = preset?.vanTHoffSlopeK ?? 0;
  }

  const deltaHSolutionKJPerMol = (-vanTHoffSlopeK * GAS_CONSTANT_R_J_PER_MOL_K) / 1000;
  const partialPressureBar = resolvePartialPressureBar(input, temperatureK);
  const partialPressurePa = partialPressureBar * BAR_TO_PA;

  const henryPureSolventMolPerLBar =
    henryRefMolPerLBar * Math.exp(vanTHoffSlopeK * (1 / temperatureK - 1 / refTemperatureK));

  const sechenovKs = input.sechenovKsLPerMol ?? 0;
  const saltConc = input.saltConcentrationMolPerL ?? 0;
  if (!Number.isFinite(sechenovKs)) {
    throw new RangeError("sechenovKsLPerMol must be a finite number.");
  }
  if (!Number.isFinite(saltConc) || saltConc < 0) {
    throw new RangeError(`saltConcentrationMolPerL (${saltConc}) must be finite and >= 0.`);
  }

  const sechenovFactor = saltConc === 0 || sechenovKs === 0 ? 1 : Math.pow(10, -sechenovKs * saltConc);
  const henryMolPerLBar = henryPureSolventMolPerLBar * sechenovFactor;
  // 1 mol·L⁻¹·bar⁻¹ = 1000 mol·m⁻³ / 10⁵ Pa = 0.01 mol·m⁻³·Pa⁻¹
  const henryMolPerM3Pa = henryMolPerLBar / 100;
  const volatilityHenryBarLPerMol = 1 / henryMolPerLBar;
  const dimensionlessHenryCC = henryMolPerM3Pa * GAS_CONSTANT_R_J_PER_MOL_K * temperatureK;

  const equilibriumConcentrationMolPerL = henryMolPerLBar * partialPressureBar;
  const equilibriumConcentrationMmolPerL = equilibriumConcentrationMolPerL * 1000;
  const equilibriumConcentrationMolPerM3 = equilibriumConcentrationMolPerL * 1000;

  const molarMass = input.molarMassGPerMol ?? preset?.molarMassGPerMol;
  if (molarMass !== undefined && (!Number.isFinite(molarMass) || !(molarMass > 0))) {
    throw new RangeError(`molarMassGPerMol (${molarMass}) must be finite and > 0.`);
  }
  const equilibriumConcentrationMgPerL =
    molarMass !== undefined ? equilibriumConcentrationMolPerL * molarMass * 1000 : undefined;

  const refDiffusivity = input.refDiffusivityM2PerS ?? preset?.diffusivity298M2PerS;
  let liquidDiffusivityM2PerS: number | undefined;
  if (refDiffusivity !== undefined) {
    if (!Number.isFinite(refDiffusivity) || !(refDiffusivity > 0)) {
      throw new RangeError(`refDiffusivityM2PerS (${refDiffusivity}) must be finite and > 0.`);
    }
    liquidDiffusivityM2PerS =
      temperatureK > 145 && refTemperatureK > 145
        ? scaleLiquidDiffusivityWilkeChang(refDiffusivity, temperatureK, refTemperatureK)
        : refDiffusivity;
  }

  return {
    gas: input.gas,
    temperatureK,
    refTemperatureK,
    partialPressureBar,
    partialPressurePa,
    henryPureSolventMolPerLBar,
    henryMolPerLBar,
    henryMolPerM3Pa,
    volatilityHenryBarLPerMol,
    dimensionlessHenryCC,
    vanTHoffSlopeK,
    deltaHSolutionKJPerMol,
    sechenovFactor,
    equilibriumConcentrationMolPerL,
    equilibriumConcentrationMmolPerL,
    equilibriumConcentrationMolPerM3,
    equilibriumConcentrationMgPerL,
    liquidDiffusivityM2PerS,
  };
}

interface ResolvedMassTransferCoefficients {
  readonly kLaPerS: number;
  readonly kLMPerS: number | undefined;
  readonly interfacialAreaPerM: number | undefined;
}

function resolveMassTransferTriplet(
  kLaInput: number | undefined,
  kLInput: number | undefined,
  aInput: number | undefined,
  requireIndividualKlAndA: boolean,
): ResolvedMassTransferCoefficients {
  if (kLaInput !== undefined && (!Number.isFinite(kLaInput) || !(kLaInput > 0))) {
    throw new RangeError(`kLaPerS (${kLaInput}) must be a finite positive number (> 0).`);
  }
  if (kLInput !== undefined && (!Number.isFinite(kLInput) || !(kLInput > 0))) {
    throw new RangeError(`kLMPerS (${kLInput}) must be a finite positive number (> 0).`);
  }
  if (aInput !== undefined && (!Number.isFinite(aInput) || !(aInput > 0))) {
    throw new RangeError(
      `interfacialAreaPerM (${aInput}) must be a finite positive number (> 0).`,
    );
  }

  if (kLaInput !== undefined && kLInput !== undefined && aInput !== undefined) {
    const product = kLInput * aInput;
    const relDiff = Math.abs(product - kLaInput) / kLaInput;
    if (relDiff > 1e-4) {
      throw new RangeError(
        `Inconsistent mass-transfer coefficients: kLMPerS * interfacialAreaPerM = ${product} s⁻¹ differs from kLaPerS = ${kLaInput} s⁻¹.`,
      );
    }
    return { kLaPerS: kLaInput, kLMPerS: kLInput, interfacialAreaPerM: aInput };
  }

  if (kLInput !== undefined && aInput !== undefined) {
    return { kLaPerS: kLInput * aInput, kLMPerS: kLInput, interfacialAreaPerM: aInput };
  }

  if (kLaInput !== undefined && aInput !== undefined) {
    return { kLaPerS: kLaInput, kLMPerS: kLaInput / aInput, interfacialAreaPerM: aInput };
  }

  if (kLaInput !== undefined && kLInput !== undefined) {
    return { kLaPerS: kLaInput, kLMPerS: kLInput, interfacialAreaPerM: kLaInput / kLInput };
  }

  if (kLaInput !== undefined && !requireIndividualKlAndA) {
    return { kLaPerS: kLaInput, kLMPerS: undefined, interfacialAreaPerM: undefined };
  }

  throw new RangeError(
    requireIndividualKlAndA
      ? "At least two of (kLMPerS, interfacialAreaPerM, kLaPerS) are required to resolve both k_L and k_L a for Hatta analysis."
      : "Provide kLaPerS or both kLMPerS and interfacialAreaPerM.",
  );
}

/**
 * Computes physical volumetric gas-liquid mass transfer rate R_phys = k_L a * (C_A* - C_{A,bulk}),
 * liquid film thickness δ_L, hinterland ratio Al, and characteristic gas saturation time constants.
 */
export function computeVolumetricMassTransferRate(
  input: VolumetricMassTransferInput,
): VolumetricMassTransferResult {
  const cStar = input.equilibriumConcentrationMolPerL;
  if (!Number.isFinite(cStar) || cStar < 0) {
    throw new RangeError(
      `equilibriumConcentrationMolPerL (${cStar}) must be a finite non-negative number (>= 0).`,
    );
  }

  const cBulk = input.bulkConcentrationMolPerL ?? 0;
  if (!Number.isFinite(cBulk) || cBulk < 0) {
    throw new RangeError(
      `bulkConcentrationMolPerL (${cBulk}) must be a finite non-negative number (>= 0).`,
    );
  }

  if (!input.allowDesorption && cBulk > cStar * (1 + 1e-12) && cBulk > 0) {
    throw new RangeError(
      `bulkConcentrationMolPerL (${cBulk} M) exceeds equilibriumConcentrationMolPerL (${cStar} M); set allowDesorption=true for gas stripping.`,
    );
  }

  const liquidHoldup = input.liquidHoldup ?? 1.0;
  if (!Number.isFinite(liquidHoldup) || !(liquidHoldup > 0) || liquidHoldup > 1) {
    throw new RangeError(`liquidHoldup (${liquidHoldup}) must lie in (0, 1].`);
  }

  const { kLaPerS, kLMPerS, interfacialAreaPerM } = resolveMassTransferTriplet(
    input.kLaPerS,
    input.kLMPerS,
    input.interfacialAreaPerM,
    false,
  );

  let filmThicknessM: number | undefined;
  let hinterlandRatioAl: number | undefined;
  if (input.diffusivityAM2PerS !== undefined) {
    if (!Number.isFinite(input.diffusivityAM2PerS) || !(input.diffusivityAM2PerS > 0)) {
      throw new RangeError(
        `diffusivityAM2PerS (${input.diffusivityAM2PerS}) must be finite and > 0.`,
      );
    }
    if (kLMPerS !== undefined) {
      filmThicknessM = input.diffusivityAM2PerS / kLMPerS;
      if (interfacialAreaPerM !== undefined) {
        hinterlandRatioAl = liquidHoldup / (interfacialAreaPerM * filmThicknessM);
      }
    }
  }

  const drivingForceMolPerL = !input.allowDesorption ? Math.max(0, cStar - cBulk) : cStar - cBulk;
  const transferRateMolPerLS = kLaPerS * drivingForceMolPerL;
  const transferRateMolPerM3S = transferRateMolPerLS * 1000;
  const maxTransferRateMolPerLS = kLaPerS * cStar;
  const characteristicTransferTimeS = 1 / kLaPerS;
  const saturationTime95S = Math.log(20) / kLaPerS;

  return {
    kLaPerS,
    kLMPerS,
    interfacialAreaPerM,
    filmThicknessM,
    hinterlandRatioAl,
    drivingForceMolPerL,
    transferRateMolPerLS,
    transferRateMolPerM3S,
    maxTransferRateMolPerLS,
    characteristicTransferTimeS,
    saturationTime95S,
  };
}

/**
 * Evaluates the pseudo-first-order enhancement factor E_pfo(gamma) without floating-point cancellation:
 * - Two-film theory: gamma / tanh(gamma)
 * - Danckwerts surface-renewal theory: sqrt(1 + gamma^2)
 */
function evaluatePseudoFirstOrderEnhancement(gamma: number, filmModel: FilmTheoryModel): number {
  if (gamma <= 0) {
    return 1;
  }
  if (filmModel === "danckwerts") {
    return Math.hypot(1, gamma);
  }
  if (gamma < 1e-4) {
    const g2 = gamma * gamma;
    return 1 + g2 / 3 - (g2 * g2) / 45;
  }
  return gamma / Math.tanh(gamma);
}

/**
 * Evaluates d/d(gamma) [E_pfo(gamma)] for safeguarded Newton–Raphson root finding.
 */
function evaluatePseudoFirstOrderEnhancementDerivative(
  gamma: number,
  filmModel: FilmTheoryModel,
): number {
  if (gamma <= 0) {
    return 0;
  }
  if (filmModel === "danckwerts") {
    return gamma / Math.hypot(1, gamma);
  }
  if (gamma < 1e-4) {
    return (2 * gamma) / 3 - (4 * gamma * gamma * gamma) / 45;
  }
  if (gamma > 40) {
    return 1;
  }
  const t = Math.tanh(gamma);
  const sinhG = Math.sinh(gamma);
  // d/dy (y / tanh y) = (sinh(y)cosh(y) - y) / sinh^2(y) = 1/tanh(y) - y / sinh^2(y)
  return 1 / t - gamma / (sinhG * sinhG);
}

/**
 * Solves the implicit Van Krevelen–Hoftijzer (or Danckwerts) enhancement factor equation:
 *   E = E_pfo( Ha * sqrt((E_i - E) / (E_i - 1)) )
 * using safeguarded Newton–Raphson + bisection to 1e-14 relative accuracy.
 */
export function solveVanKrevelenHoftijzerEnhancement(
  hattaNumber: number,
  instantaneousEnhancementEi: number = Number.POSITIVE_INFINITY,
  filmModel: FilmTheoryModel = "two_film",
): number {
  if (!Number.isFinite(hattaNumber) || hattaNumber < 0) {
    throw new RangeError(`hattaNumber (${hattaNumber}) must be finite and >= 0.`);
  }
  if (Number.isNaN(instantaneousEnhancementEi) || !(instantaneousEnhancementEi >= 1)) {
    throw new RangeError(
      `instantaneousEnhancementEi (${instantaneousEnhancementEi}) must be >= 1 (or Infinity).`,
    );
  }

  if (hattaNumber === 0 || instantaneousEnhancementEi === 1) {
    return 1;
  }

  if (!Number.isFinite(instantaneousEnhancementEi)) {
    return evaluatePseudoFirstOrderEnhancement(hattaNumber, filmModel);
  }

  const eiMinus1 = instantaneousEnhancementEi - 1;
  if (eiMinus1 <= 1e-15) {
    return 1;
  }

  // Residual f(E) = E - E_pfo(Ha * sqrt((E_i - E) / (E_i - 1))) is strictly increasing on [1, E_i]
  // with f(1) = 1 - E_pfo(Ha) < 0 and f(E_i) = E_i - 1 > 0.
  let low = 1;
  let high = instantaneousEnhancementEi;
  const ePfoHa = evaluatePseudoFirstOrderEnhancement(hattaNumber, filmModel);
  let e = Math.min(0.5 * (1 + instantaneousEnhancementEi), Math.min(ePfoHa, instantaneousEnhancementEi));
  if (e <= low || e >= high) {
    e = 0.5 * (low + high);
  }

  for (let iter = 0; iter < 80; iter += 1) {
    const ratio = Math.max(0, (instantaneousEnhancementEi - e) / eiMinus1);
    const sqrtRatio = Math.sqrt(ratio);
    const gamma = hattaNumber * sqrtRatio;
    const gVal = evaluatePseudoFirstOrderEnhancement(gamma, filmModel);
    const f = e - gVal;

    if (Math.abs(f) <= 1e-14 * e || high - low <= 1e-14 * e) {
      return e;
    }

    if (f < 0) {
      low = e;
    } else {
      high = e;
    }

    let nextE: number;
    if (sqrtRatio > 1e-12) {
      const dgDgamma = evaluatePseudoFirstOrderEnhancementDerivative(gamma, filmModel);
      const dgammaDe = -hattaNumber / (2 * eiMinus1 * sqrtRatio);
      // Since dgamma/dE < 0 and dg/dgamma >= 0, df/dE = 1 - dg/dgamma * dgamma/dE >= 1
      const dfDe = 1 - dgDgamma * dgammaDe;
      const candidate = e - f / dfDe;
      nextE = candidate > low && candidate < high ? candidate : 0.5 * (low + high);
    } else {
      nextE = 0.5 * (low + high);
    }

    e = nextE;
  }

  return 0.5 * (low + high);
}

interface ResolvedReactionKinetics {
  readonly orderA: number;
  readonly orderB: number;
  readonly rateConstant: number;
  readonly bulkConcentrationBMolPerL: number | undefined;
  readonly hasExplicitCoreactantB: boolean;
}

function resolveReactionKinetics(input: {
  readonly k1PerS?: number;
  readonly k2LPerMolS?: number;
  readonly rateConstant?: number;
  readonly orderA?: number;
  readonly orderB?: number;
  readonly bulkConcentrationBMolPerL?: number;
}): ResolvedReactionKinetics {
  const rateSpecs = [
    input.k1PerS !== undefined ? "k1PerS" : null,
    input.k2LPerMolS !== undefined ? "k2LPerMolS" : null,
    input.rateConstant !== undefined ? "rateConstant" : null,
  ].filter((x): x is string => x !== null);

  if (rateSpecs.length !== 1) {
    throw new RangeError(
      `Specify exactly one kinetic rate constant among k1PerS, k2LPerMolS, or rateConstant (received ${rateSpecs.length === 0 ? "none" : rateSpecs.join(", ")}).`,
    );
  }

  if (input.bulkConcentrationBMolPerL !== undefined) {
    if (!Number.isFinite(input.bulkConcentrationBMolPerL) || input.bulkConcentrationBMolPerL < 0) {
      throw new RangeError(
        `bulkConcentrationBMolPerL (${input.bulkConcentrationBMolPerL}) must be finite and >= 0.`,
      );
    }
  }

  if (input.k1PerS !== undefined) {
    if (!Number.isFinite(input.k1PerS) || input.k1PerS < 0) {
      throw new RangeError(`k1PerS (${input.k1PerS}) must be finite and >= 0.`);
    }
    return {
      orderA: 1,
      orderB: 0,
      rateConstant: input.k1PerS,
      bulkConcentrationBMolPerL: input.bulkConcentrationBMolPerL,
      hasExplicitCoreactantB: input.bulkConcentrationBMolPerL !== undefined,
    };
  }

  if (input.k2LPerMolS !== undefined) {
    if (!Number.isFinite(input.k2LPerMolS) || input.k2LPerMolS < 0) {
      throw new RangeError(`k2LPerMolS (${input.k2LPerMolS}) must be finite and >= 0.`);
    }
    if (input.bulkConcentrationBMolPerL === undefined) {
      throw new RangeError(
        "bulkConcentrationBMolPerL must be provided when second-order k2LPerMolS is used.",
      );
    }
    return {
      orderA: 1,
      orderB: 1,
      rateConstant: input.k2LPerMolS,
      bulkConcentrationBMolPerL: input.bulkConcentrationBMolPerL,
      hasExplicitCoreactantB: true,
    };
  }

  const kGen = input.rateConstant!;
  if (!Number.isFinite(kGen) || kGen < 0) {
    throw new RangeError(`rateConstant (${kGen}) must be finite and >= 0.`);
  }
  const orderA = input.orderA ?? 1;
  if (!Number.isFinite(orderA) || !(orderA > -1)) {
    throw new RangeError(
      `orderA (${orderA}) must be finite and > -1 for Hikita-Asai Hatta evaluation.`,
    );
  }
  const orderB = input.orderB ?? (input.bulkConcentrationBMolPerL !== undefined ? 1 : 0);
  if (!Number.isFinite(orderB) || orderB < 0) {
    throw new RangeError(`orderB (${orderB}) must be finite and >= 0.`);
  }
  if (orderB > 0 && input.bulkConcentrationBMolPerL === undefined) {
    throw new RangeError(
      `bulkConcentrationBMolPerL must be provided when orderB (${orderB}) > 0.`,
    );
  }

  return {
    orderA,
    orderB,
    rateConstant: kGen,
    bulkConcentrationBMolPerL: input.bulkConcentrationBMolPerL,
    hasExplicitCoreactantB: input.bulkConcentrationBMolPerL !== undefined,
  };
}

function classifyHattaRegime(hattaNumber: number, instantaneousEnhancementEi: number): HattaRegime {
  if (hattaNumber < HATTA_SLOW_UPPER_THRESHOLD) {
    return "slow";
  }
  if (hattaNumber < HATTA_FAST_LOWER_THRESHOLD) {
    return "moderate";
  }
  if (
    Number.isFinite(instantaneousEnhancementEi) &&
    hattaNumber >= INSTANTANEOUS_HA_OVER_EI_THRESHOLD * instantaneousEnhancementEi
  ) {
    return "instantaneous";
  }
  return "fast";
}

/**
 * Computes the dimensionless Hatta number Ha, instantaneous enhancement factor E_i,
 * Van Krevelen–Hoftijzer / Danckwerts enhancement factor E, coreactant film depletion,
 * and Hatta film-reaction regime.
 */
export function computeHattaAndEnhancement(input: HattaEnhancementInput): HattaEnhancementResult {
  if (!Number.isFinite(input.kLMPerS) || !(input.kLMPerS > 0)) {
    throw new RangeError(`kLMPerS (${input.kLMPerS}) must be finite and > 0.`);
  }
  if (!Number.isFinite(input.diffusivityAM2PerS) || !(input.diffusivityAM2PerS > 0)) {
    throw new RangeError(
      `diffusivityAM2PerS (${input.diffusivityAM2PerS}) must be finite and > 0.`,
    );
  }

  const filmModel: FilmTheoryModel = input.filmModel ?? "two_film";
  const kin = resolveReactionKinetics(input);

  const nuB = input.stoichiometricCoeffB ?? 1;
  if (!Number.isFinite(nuB) || !(nuB > 0)) {
    throw new RangeError(`stoichiometricCoeffB (${nuB}) must be finite and > 0.`);
  }

  const diffB = input.diffusivityBM2PerS ?? input.diffusivityAM2PerS;
  if (!Number.isFinite(diffB) || !(diffB > 0)) {
    throw new RangeError(`diffusivityBM2PerS (${diffB}) must be finite and > 0.`);
  }

  const needsInterfacialCA = kin.orderA !== 1 || kin.hasExplicitCoreactantB;
  const cAi = input.interfacialConcentrationAMolPerL;
  if (cAi !== undefined && (!Number.isFinite(cAi) || !(cAi > 0))) {
    throw new RangeError(
      `interfacialConcentrationAMolPerL (${cAi}) must be finite and > 0.`,
    );
  }
  if (needsInterfacialCA && cAi === undefined) {
    throw new RangeError(
      "interfacialConcentrationAMolPerL (> 0) is required when orderA != 1 or bulkConcentrationBMolPerL is specified.",
    );
  }

  const factorA = kin.orderA === 1 ? 1 : Math.pow(cAi!, kin.orderA - 1);
  const factorB =
    kin.orderB === 0
      ? 1
      : kin.bulkConcentrationBMolPerL! === 0
        ? 0
        : Math.pow(kin.bulkConcentrationBMolPerL!, kin.orderB);

  const effectiveFirstOrderK1PerS = (2 / (kin.orderA + 1)) * kin.rateConstant * factorA * factorB;
  const hattaSquared = (effectiveFirstOrderK1PerS * input.diffusivityAM2PerS) / (input.kLMPerS * input.kLMPerS);
  const hattaNumber = Math.sqrt(Math.max(0, hattaSquared));

  let instantaneousEnhancementEi = Number.POSITIVE_INFINITY;
  if (kin.hasExplicitCoreactantB && cAi !== undefined) {
    const cB = kin.bulkConcentrationBMolPerL!;
    if (cB === 0) {
      instantaneousEnhancementEi = 1;
    } else if (filmModel === "danckwerts") {
      // Danckwerts surface-renewal instantaneous limit (reduces to 1 + cB / (nuB * cAi) when D_B = D_A)
      const sqrtRatio = Math.sqrt(diffB / input.diffusivityAM2PerS);
      instantaneousEnhancementEi = Math.max(
        1,
        1 / sqrtRatio + (sqrtRatio * cB) / (nuB * cAi),
      );
    } else {
      instantaneousEnhancementEi = 1 + (diffB * cB) / (nuB * input.diffusivityAM2PerS * cAi);
    }
  }

  const pseudoFirstOrderEnhancementE = evaluatePseudoFirstOrderEnhancement(hattaNumber, filmModel);
  const enhancementFactorE = solveVanKrevelenHoftijzerEnhancement(
    hattaNumber,
    instantaneousEnhancementEi,
    filmModel,
  );

  let interfacialFractionB = 1;
  let filmDepletionFractionB = 0;
  if (Number.isFinite(instantaneousEnhancementEi)) {
    if (instantaneousEnhancementEi <= 1) {
      interfacialFractionB = 0;
      filmDepletionFractionB = 0;
    } else {
      filmDepletionFractionB = Math.min(
        1,
        Math.max(0, (enhancementFactorE - 1) / (instantaneousEnhancementEi - 1)),
      );
      interfacialFractionB = 1 - filmDepletionFractionB;
    }
  }

  const filmThicknessM = input.diffusivityAM2PerS / input.kLMPerS;
  const reactionPenetrationDepthM = filmThicknessM / enhancementFactorE;
  const hattaRegime = classifyHattaRegime(hattaNumber, instantaneousEnhancementEi);

  return {
    hattaNumber,
    hattaSquared,
    effectiveFirstOrderK1PerS,
    instantaneousEnhancementEi,
    enhancementFactorE,
    pseudoFirstOrderEnhancementE,
    interfacialFractionB,
    filmDepletionFractionB,
    filmThicknessM,
    reactionPenetrationDepthM,
    hattaRegime,
    filmModel,
  };
}

interface LiquidSideFluxState {
  readonly hatta: HattaEnhancementResult;
  readonly bulkConcentrationAMolPerL: number;
  readonly liquidAbsorptionRateMolPerLS: number;
}

/**
 * Evaluates steady-state liquid-side absorption-reaction rate R_liquid(C_{A,i}) and bulk concentration C_{A,bulk}
 * by coupling the stagnant reaction-diffusion film (modulus γ) to the well-mixed hinterland bulk liquid core.
 */
function evaluateLiquidSideSteadyStateAtInterfacialC(params: {
  readonly cAi: number;
  readonly kLaPerS: number;
  readonly kLMPerS: number;
  readonly diffusivityAM2PerS: number;
  readonly hinterlandRatioAl: number;
  readonly liquidHoldup: number;
  readonly filmThicknessM: number;
  readonly interfacialAreaPerM: number;
  readonly kin: ResolvedReactionKinetics;
  readonly diffusivityBM2PerS: number | undefined;
  readonly stoichiometricCoeffB: number | undefined;
  readonly filmModel: FilmTheoryModel;
}): LiquidSideFluxState {
  const { cAi, kLaPerS, kLMPerS, diffusivityAM2PerS, kin } = params;

  const hatta = computeHattaAndEnhancement({
    kLMPerS,
    diffusivityAM2PerS,
    interfacialConcentrationAMolPerL: cAi,
    rateConstant: kin.rateConstant,
    orderA: kin.orderA,
    orderB: kin.orderB,
    ...(kin.bulkConcentrationBMolPerL !== undefined
      ? { bulkConcentrationBMolPerL: kin.bulkConcentrationBMolPerL }
      : {}),
    ...(params.diffusivityBM2PerS !== undefined
      ? { diffusivityBM2PerS: params.diffusivityBM2PerS }
      : {}),
    ...(params.stoichiometricCoeffB !== undefined
      ? { stoichiometricCoeffB: params.stoichiometricCoeffB }
      : {}),
    filmModel: params.filmModel,
  });

  if (hatta.hattaNumber === 0 || kin.rateConstant === 0) {
    return {
      hatta,
      bulkConcentrationAMolPerL: cAi,
      liquidAbsorptionRateMolPerLS: 0,
    };
  }

  const gamma = hatta.hattaNumber * Math.sqrt(hatta.interfacialFractionB);
  const alEff = Math.max(1, params.hinterlandRatioAl);
  const factorB =
    kin.orderB === 0
      ? 1
      : kin.bulkConcentrationBMolPerL! === 0
        ? 0
        : Math.pow(kin.bulkConcentrationBMolPerL!, kin.orderB);

  // Zero-order in dissolved gas A (m = 0): exact piecewise saturation vs depletion balance
  if (kin.orderA === 0) {
    const r0PerLiquid = kin.rateConstant * factorB;
    const totalSaturationDemand = params.liquidHoldup * r0PerLiquid;
    const da0 = totalSaturationDemand / (kLaPerS * cAi);
    // Film + bulk depletion onset: C_A(δ_L) = C_{A,i} * (1 - Da_0 + 0.5 * Ha_raw^2) where Ha_raw^2 = 2 * r0 * δ_L / (k_L * C_Ai)
    const halfHa2 = 0.25 * hatta.hattaSquared;
    if (hatta.hattaNumber < Math.SQRT2 && da0 - halfHa2 < 1) {
      const cBulk = cAi * Math.max(0, 1 - da0 + halfHa2);
      return {
        hatta,
        bulkConcentrationAMolPerL: cBulk,
        liquidAbsorptionRateMolPerLS: totalSaturationDemand,
      };
    }
    return {
      hatta,
      bulkConcentrationAMolPerL: 0,
      liquidAbsorptionRateMolPerLS: hatta.enhancementFactorE * kLaPerS * cAi,
    };
  }

  // Exact overflow-free & cancellation-free solution for linear kinetics in dissolved gas A (m = 1)
  if (kin.orderA === 1) {
    const kTerm = (alEff - 1) * hatta.hattaSquared;
    const tanhG = Math.tanh(gamma);
    const sincH = gamma < 1e-5 ? 1 - (gamma * gamma) / 3 : tanhG / gamma;
    const denomFactor = 1 + kTerm * sincH;

    let cBulk = 0;
    if (gamma < 700) {
      cBulk = cAi / (Math.cosh(gamma) * denomFactor);
    }

    const apparentEnhancement =
      params.filmModel === "danckwerts" && gamma >= 3
        ? hatta.enhancementFactorE
        : (gamma * tanhG + kTerm) / denomFactor;

    const rate =
      params.filmModel === "danckwerts" && gamma >= 1
        ? kLaPerS * hatta.enhancementFactorE * (cAi - cBulk / Math.cosh(Math.min(gamma, 700)))
        : kLaPerS * cAi * apparentEnhancement;

    return {
      hatta,
      bulkConcentrationAMolPerL: cBulk,
      liquidAbsorptionRateMolPerLS: rate,
    };
  }

  // General nonlinear order m > 0 in dissolved gas A
  if (gamma > 50) {
    return {
      hatta,
      bulkConcentrationAMolPerL: 0,
      liquidAbsorptionRateMolPerLS: hatta.enhancementFactorE * kLaPerS * cAi,
    };
  }

  const epsBulk = Math.max(0, params.liquidHoldup - params.interfacialAreaPerM * params.filmThicknessM);
  const coshG = Math.cosh(gamma);
  const sinhG = Math.sinh(gamma);
  const filmCoeff = gamma < 1e-5 ? kLaPerS * (1 - (gamma * gamma) / 6) : kLaPerS * (gamma / sinhG);

  // Solve filmCoeff * deltaW = epsBulk * k * ((cAi - deltaW) / coshG)^m * C_B^n for deltaW in [0, cAi]
  let lowDW = 0;
  let highDW = cAi;
  for (let iter = 0; iter < 64; iter += 1) {
    const midDW = 0.5 * (lowDW + highDW);
    const cBulkCandidate = Math.max(0, (cAi - midDW) / coshG);
    const lhs = filmCoeff * midDW;
    const rhs = epsBulk * kin.rateConstant * Math.pow(cBulkCandidate, kin.orderA) * factorB;
    if (lhs < rhs) {
      lowDW = midDW;
    } else {
      highDW = midDW;
    }
  }

  const deltaW = 0.5 * (lowDW + highDW);
  const cBulk = Math.max(0, (cAi - deltaW) / coshG);
  const tanhG = Math.tanh(gamma);
  const effectiveDrivingForce = cAi * tanhG * tanhG + deltaW / (coshG * coshG);
  const eFilm = evaluatePseudoFirstOrderEnhancement(gamma, params.filmModel);
  const rate = kLaPerS * eFilm * effectiveDrivingForce;

  return {
    hatta,
    bulkConcentrationAMolPerL: cBulk,
    liquidAbsorptionRateMolPerLS: rate,
  };
}

/**
 * Full end-to-end Gas-Liquid Mass Transfer & Hatta Regime Analyzer:
 * resolves gas solubility C_A*, coupled gas-film + enhanced liquid-film + hinterland bulk
 * steady-state concentrations, Hatta number Ha, enhancement factor E, and classifies
 * slow / moderate / fast / instantaneous vs kinetic-controlled / mass-transfer-starved regimes.
 */
export function analyzeGasLiquidMassTransferRegime(
  input: GasLiquidRegimeAnalysisInput,
): GasLiquidRegimeAnalysisResult {
  if (input.solubility !== undefined && input.equilibriumConcentrationAMolPerL !== undefined) {
    throw new RangeError(
      "Provide either solubility or equilibriumConcentrationAMolPerL, not both.",
    );
  }

  const solubilityResult =
    input.solubility !== undefined ? computeGasSolubility(input.solubility) : undefined;

  const cStar =
    solubilityResult !== undefined
      ? solubilityResult.equilibriumConcentrationMolPerL
      : input.equilibriumConcentrationAMolPerL;

  if (cStar === undefined || !Number.isFinite(cStar) || !(cStar > 0)) {
    throw new RangeError(
      "A strictly positive equilibrium dissolved gas concentration C_A* (> 0 mol/L) is required for Hatta regime analysis.",
    );
  }

  const diffusivityAM2PerS = input.diffusivityAM2PerS ?? solubilityResult?.liquidDiffusivityM2PerS;
  if (
    diffusivityAM2PerS === undefined ||
    !Number.isFinite(diffusivityAM2PerS) ||
    !(diffusivityAM2PerS > 0)
  ) {
    throw new RangeError(
      "A positive liquid diffusivity diffusivityAM2PerS (> 0 m²/s) or built-in gas solubility preset is required.",
    );
  }

  const liquidHoldup = input.liquidHoldup ?? 1.0;
  if (!Number.isFinite(liquidHoldup) || !(liquidHoldup > 0) || liquidHoldup > 1) {
    throw new RangeError(`liquidHoldup (${liquidHoldup}) must lie in (0, 1].`);
  }

  const resolvedMt = resolveMassTransferTriplet(
    input.kLaPerS,
    input.kLMPerS,
    input.interfacialAreaPerM,
    true,
  );
  const kLaPerS = resolvedMt.kLaPerS;
  const kLMPerS = resolvedMt.kLMPerS!;
  const interfacialAreaPerM = resolvedMt.interfacialAreaPerM!;

  const filmThicknessM = diffusivityAM2PerS / kLMPerS;
  const hinterlandRatioAl = liquidHoldup / (interfacialAreaPerM * filmThicknessM);

  const kin = resolveReactionKinetics(input);
  if (kin.orderA < 0) {
    throw new RangeError(
      `orderA (${kin.orderA}) must be >= 0 for steady-state bulk regime analysis.`,
    );
  }
  const filmModel: FilmTheoryModel = input.filmModel ?? "two_film";

  // Optional gas-side resistance resolution: k_G a in mol·L⁻¹·s⁻¹·bar⁻¹
  if (input.kGaMolPerLSBar !== undefined && input.kGMolPerM2SBar !== undefined) {
    throw new RangeError("Specify either kGaMolPerLSBar or kGMolPerM2SBar, not both.");
  }

  let kGaMolPerLSBar: number | undefined;
  if (input.kGaMolPerLSBar !== undefined) {
    if (!Number.isFinite(input.kGaMolPerLSBar) || !(input.kGaMolPerLSBar > 0)) {
      throw new RangeError(`kGaMolPerLSBar (${input.kGaMolPerLSBar}) must be finite and > 0.`);
    }
    kGaMolPerLSBar = input.kGaMolPerLSBar;
  } else if (input.kGMolPerM2SBar !== undefined) {
    if (!Number.isFinite(input.kGMolPerM2SBar) || !(input.kGMolPerM2SBar > 0)) {
      throw new RangeError(`kGMolPerM2SBar (${input.kGMolPerM2SBar}) must be finite and > 0.`);
    }
    // 1 mol·m⁻²·s⁻¹·bar⁻¹ * a (m⁻¹) = 1 mol·m⁻³·s⁻¹·bar⁻¹ = 1e-3 mol·L⁻¹·s⁻¹·bar⁻¹
    kGaMolPerLSBar = (input.kGMolPerM2SBar * interfacialAreaPerM) / 1000;
  }

  let henryMolPerLBar = input.henryMolPerLBar ?? solubilityResult?.henryMolPerLBar;
  if (kGaMolPerLSBar !== undefined) {
    if (
      henryMolPerLBar === undefined ||
      !Number.isFinite(henryMolPerLBar) ||
      !(henryMolPerLBar > 0)
    ) {
      throw new RangeError(
        "henryMolPerLBar (> 0) or solubility input is required when gas-side mass transfer (k_G a / k_G) is specified.",
      );
    }
  } else {
    henryMolPerLBar = undefined;
  }

  // Solve interfacial concentration C_{A,i}
  let cAi = cStar;
  let liquidState: LiquidSideFluxState;

  if (kGaMolPerLSBar === undefined) {
    liquidState = evaluateLiquidSideSteadyStateAtInterfacialC({
      cAi,
      kLaPerS,
      kLMPerS,
      diffusivityAM2PerS,
      hinterlandRatioAl,
      liquidHoldup,
      filmThicknessM,
      interfacialAreaPerM,
      kin,
      diffusivityBM2PerS: input.diffusivityBM2PerS,
      stoichiometricCoeffB: input.stoichiometricCoeffB,
      filmModel,
    });
  } else {
    // Gas-side rate expressed in liquid concentration units: R_gas(C_Ai) = (k_G a / H^cp) * (C_A* - C_Ai)
    const gasConductancePerS = kGaMolPerLSBar / henryMolPerLBar!;
    let lowC = Math.max(1e-30 * cStar, Number.MIN_VALUE);
    let highC = cStar;

    // Check if m = 0 demand exceeds maximum gas-film supply even near C_Ai -> 0
    const stateAtLow = evaluateLiquidSideSteadyStateAtInterfacialC({
      cAi: lowC,
      kLaPerS,
      kLMPerS,
      diffusivityAM2PerS,
      hinterlandRatioAl,
      liquidHoldup,
      filmThicknessM,
      interfacialAreaPerM,
      kin,
      diffusivityBM2PerS: input.diffusivityBM2PerS,
      stoichiometricCoeffB: input.stoichiometricCoeffB,
      filmModel,
    });

    if (gasConductancePerS * (cStar - lowC) <= stateAtLow.liquidAbsorptionRateMolPerLS) {
      cAi = lowC;
      liquidState = {
        ...stateAtLow,
        liquidAbsorptionRateMolPerLS: gasConductancePerS * (cStar - lowC),
      };
    } else {
      for (let iter = 0; iter < 70; iter += 1) {
        const midC = 0.5 * (lowC + highC);
        const midState = evaluateLiquidSideSteadyStateAtInterfacialC({
          cAi: midC,
          kLaPerS,
          kLMPerS,
          diffusivityAM2PerS,
          hinterlandRatioAl,
          liquidHoldup,
          filmThicknessM,
          interfacialAreaPerM,
          kin,
          diffusivityBM2PerS: input.diffusivityBM2PerS,
          stoichiometricCoeffB: input.stoichiometricCoeffB,
          filmModel,
        });
        const rGas = gasConductancePerS * (cStar - midC);
        if (rGas > midState.liquidAbsorptionRateMolPerLS) {
          lowC = midC;
        } else {
          highC = midC;
        }
      }
      cAi = 0.5 * (lowC + highC);
      liquidState = evaluateLiquidSideSteadyStateAtInterfacialC({
        cAi,
        kLaPerS,
        kLMPerS,
        diffusivityAM2PerS,
        hinterlandRatioAl,
        liquidHoldup,
        filmThicknessM,
        interfacialAreaPerM,
        kin,
        diffusivityBM2PerS: input.diffusivityBM2PerS,
        stoichiometricCoeffB: input.stoichiometricCoeffB,
        filmModel,
      });
    }
  }

  const { hatta, bulkConcentrationAMolPerL, liquidAbsorptionRateMolPerLS } = liquidState;

  const factorB =
    kin.orderB === 0
      ? 1
      : kin.bulkConcentrationBMolPerL! === 0
        ? 0
        : Math.pow(kin.bulkConcentrationBMolPerL!, kin.orderB);
  const intrinsicSaturationRateMolPerLS =
    liquidHoldup * kin.rateConstant * Math.pow(cStar, kin.orderA) * factorB;
  const maxPhysicalTransferRateMolPerLS = kLaPerS * cStar;
  const gasLiquidDamkohlerNumber =
     intrinsicSaturationRateMolPerLS / maxPhysicalTransferRateMolPerLS;

  const bulkSaturationFraction = Math.min(1, Math.max(0, bulkConcentrationAMolPerL / cStar));
  const overallEffectivenessFactor =
    intrinsicSaturationRateMolPerLS <= 0
      ? 1
      : Math.min(1, liquidAbsorptionRateMolPerLS / intrinsicSaturationRateMolPerLS);

  let gasFilmResistanceFraction = 0;
  let liquidFilmResistanceFraction = 1;
  if (kGaMolPerLSBar !== undefined && henryMolPerLBar !== undefined) {
    const rGasFilm = henryMolPerLBar / kGaMolPerLSBar;
    const rLiquidFilm = 1 / (hatta.enhancementFactorE * kLaPerS);
    const totalFilmR = rGasFilm + rLiquidFilm;
    gasFilmResistanceFraction = rGasFilm / totalFilmR;
    liquidFilmResistanceFraction = rLiquidFilm / totalFilmR;
  }

  // Classify overall rate-controlling regime
  let controllingRegime: ControllingRegime;
  let isMassTransferStarved: boolean;
  let diagnosticSummary: string;

  if (gasFilmResistanceFraction >= 0.9 && hatta.hattaRegime !== "slow") {
    controllingRegime = "instantaneous_diffusion_controlled";
    isMassTransferStarved = true;
    diagnosticSummary = `Gas-film mass-transfer controlled (${(gasFilmResistanceFraction * 100).toFixed(1)}% resistance in gas phase; Ha = ${hatta.hattaNumber.toFixed(2)}): reaction is insensitive to intrinsic catalyst kinetics; increase gas-phase velocity/turbulence or partial pressure.`;
  } else if (hatta.hattaRegime === "instantaneous") {
    controllingRegime = "instantaneous_diffusion_controlled";
    isMassTransferStarved = true;
    diagnosticSummary = `Instantaneous reaction-plane regime (Ha = ${hatta.hattaNumber.toFixed(2)} >= 5 * E_i, E = ${hatta.enhancementFactorE.toFixed(2)} ≈ E_i = ${hatta.instantaneousEnhancementEi.toFixed(2)}): dissolved gas and liquid reactant B meet at a diffusion plane inside the film; rate is 100% diffusion-controlled and independent of intrinsic rate constant.`;
  } else if (hatta.hattaRegime === "fast") {
    controllingRegime = "fast_film_reaction";
    isMassTransferStarved = true;
    diagnosticSummary = `Fast film-reaction regime (Ha = ${hatta.hattaNumber.toFixed(2)} >= 3, E = ${hatta.enhancementFactorE.toFixed(2)}): dissolved gas is completely consumed inside the liquid boundary film (C_A,bulk ≈ 0); observed rate scales with specific interfacial area a and sqrt(k * D_A), halving apparent activation energy.`;
  } else if (hatta.hattaRegime === "moderate") {
    controllingRegime = "mixed_kinetic_mass_transfer";
    isMassTransferStarved = bulkSaturationFraction < 0.5 || cAi / cStar < 0.5;
    diagnosticSummary = `Moderate Hatta transition regime (0.3 <= Ha = ${hatta.hattaNumber.toFixed(2)} < 3, E = ${hatta.enhancementFactorE.toFixed(2)}, C_A,bulk / C_A* = ${(bulkSaturationFraction * 100).toFixed(1)}%): reaction occurs across both the liquid film and bulk phase; coupled film-diffusion and kinetic modeling is required.`;
  } else {
    // Slow Hatta regime (Ha < 0.3, E ≈ 1): reaction occurs in bulk liquid; check k_L a supply vs bulk kinetic demand
    const effectiveBulkRatio = bulkSaturationFraction;
    if (gasLiquidDamkohlerNumber <= 0.1 && effectiveBulkRatio >= 0.88) {
      controllingRegime = "kinetic_controlled";
      isMassTransferStarved = false;
      diagnosticSummary = `True intrinsic kinetic regime (Ha = ${hatta.hattaNumber.toFixed(3)} < 0.3, Da_GL = ${gasLiquidDamkohlerNumber.toFixed(3)} <= 0.1, bulk ${(effectiveBulkRatio * 100).toFixed(1)}% gas-saturated): mass-transfer resistance is negligible; safe to extract intrinsic reaction orders and activation parameters.`;
    } else if (gasLiquidDamkohlerNumber >= 10 || effectiveBulkRatio <= 0.1) {
      controllingRegime = "mass_transfer_starved";
      isMassTransferStarved = true;
      diagnosticSummary = `Slow mass-transfer-starved regime (Ha = ${hatta.hattaNumber.toFixed(3)} < 0.3, E = ${hatta.enhancementFactorE.toFixed(3)} ≈ 1, Da_GL = ${gasLiquidDamkohlerNumber.toFixed(1)} >= 10): bulk liquid is starved of dissolved gas (${(effectiveBulkRatio * 100).toFixed(1)}% of C_A*) and rate plateaus at physical k_L a * C_A*; increase agitation/sparging (k_L a) or lower catalyst concentration.`;
    } else {
      controllingRegime = "mixed_kinetic_mass_transfer";
      isMassTransferStarved = effectiveBulkRatio < 0.5;
      diagnosticSummary = `Slow mixed kinetic / mass-transfer regime (Ha = ${hatta.hattaNumber.toFixed(3)} < 0.3, Da_GL = ${gasLiquidDamkohlerNumber.toFixed(2)}, bulk ${(effectiveBulkRatio * 100).toFixed(1)}% saturated): bulk reaction is partially starved by finite volumetric k_L a; increase k_L a to reach true kinetic control (Da_GL <= 0.1).`;
    }
  }

  return {
    solubilityResult,
    equilibriumConcentrationAMolPerL: cStar,
    interfacialConcentrationAMolPerL: cAi,
    bulkConcentrationAMolPerL,
    bulkSaturationFraction,
    kLaPerS,
    kLMPerS,
    interfacialAreaPerM,
    liquidHoldup,
    filmThicknessM,
    hinterlandRatioAl,
    hattaNumber: hatta.hattaNumber,
    instantaneousEnhancementEi: hatta.instantaneousEnhancementEi,
    enhancementFactorE: hatta.enhancementFactorE,
    maxPhysicalTransferRateMolPerLS,
    intrinsicSaturationRateMolPerLS,
    gasLiquidDamkohlerNumber,
    actualAbsorptionReactionRateMolPerLS: liquidAbsorptionRateMolPerLS,
    actualAbsorptionReactionRateMolPerM3S: liquidAbsorptionRateMolPerLS * 1000,
    overallEffectivenessFactor,
    liquidFilmResistanceFraction,
    gasFilmResistanceFraction,
    hattaRegime: hatta.hattaRegime,
    controllingRegime,
    isMassTransferStarved,
    diagnosticSummary,
  };
}
