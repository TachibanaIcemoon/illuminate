/**
 * Internal & External Mass/Heat Transport Criteria Engine
 * (`transportWeiszPraterMears.ts`)
 *
 * Implements deterministic heterogeneous-catalysis reaction-engineering transport
 * diagnostics and porous-pellet reaction-diffusion solutions:
 *
 * 1. Effective Pore Diffusivity (`computeEffectiveDiffusivity`)
 *    Knudsen diffusivity D_K, Bosanquet combined diffusivity D_pore, and
 *    porous-pellet effective diffusivity D_e = D_pore * epsilon_p * sigma_c / tau.
 *
 * 2. Thiele Modulus & Catalyst Effectiveness Factor (`computeEffectivenessFactor`,
 *    `computeThieleAndEffectiveness`)
 *    - Sphere (radius R):   eta = (3 / phi^2) * (phi * coth(phi) - 1)
 *    - Flat Slab (half-L):  eta = tanh(phi) / phi
 *    - Infinite Cylinder:   eta = 2 * I_1(phi) / (phi * I_0(phi))
 *    Plus Bischoff generalized reaction-order modulus, Aris V_p/S_x modulus,
 *    and falsified apparent activation energy / apparent reaction order.
 *
 * 3. Weisz-Prater Internal Pore Diffusion Criterion (`computeWeiszPraterCriterion`)
 *    C_WP = (-r_A')_obs * rho_p * R^2 / (D_e * C_As) = eta * phi^2
 *    (C_WP <= 1 indicates absence of severe internal pore diffusion limitation),
 *    with exact Newton-Raphson inversion for implied 1st-order phi and eta.
 *
 * 4. Mears External Mass-Transfer Criterion (`computeMearsExternalMassCriterion`)
 *    C_M = (-r_A')_obs * rho_b * R * |n| / (k_c * C_Ab) < 0.15
 *    plus Carberry external Damkohler fraction and estimated film drop Delta C_A.
 *
 * 5. Mears External Thermal Gradient & Anderson/Prater Intraparticle Criteria
 *    (`computeMearsThermalCriterion`)
 *    C_M,thermal = |Delta H_rxn| * (-r_A')_obs * rho_b * R * E_a / (h * T_b^2 * R_g) < 0.15
 *    plus optional Anderson intraparticle criterion (< 0.75), Mears combined
 *    interphase-intraparticle criterion via thermal Biot number Bi_h = h*R/lambda_e,
 *    and Prater maximum intraparticle temperature excursion Delta T_max.
 *
 * 6. Ranz-Marshall / Wakao-Kaguei Film Transport Correlations (`computeExternalFilmCoefficients`)
 *    & Unified Multi-Criterion Audit (`evaluateCatalystTransportCriteria`).
 *
 * References:
 * - Weisz, P. B.; Prater, C. D. Adv. Catal. 1954, 6, 143-196.
 * - Mears, D. E. Ind. Eng. Chem. Process Des. Dev. 1971, 10 (4), 541-547.
 * - Anderson, J. B. Chem. Eng. Sci. 1963, 18, 147-148.
 * - Prater, C. D. Chem. Eng. Sci. 1958, 8, 284-286.
 * - Fogler, H. S. Elements of Chemical Reaction Engineering, 6th ed.; Pearson, 2020.
 */

/** Molar gas constant R_g in J·mol⁻¹·K⁻¹ (SI 2019 exact definition). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.314462618;

/** Canonical Weisz-Prater criterion upper bound (C_WP <= 1 for absence of pore diffusion limit). */
export const WEISZ_PRATER_DEFAULT_THRESHOLD = 1.0;

/** Canonical Mears criterion upper bound for <5% external mass-transfer rate deviation. */
export const MEARS_EXTERNAL_MASS_THRESHOLD = 0.15;

/** Canonical Mears criterion upper bound for <5% external interphase thermal rate deviation. */
export const MEARS_THERMAL_GRADIENT_THRESHOLD = 0.15;

/** Canonical Anderson criterion upper bound for <5% internal intraparticle thermal rate deviation. */
export const ANDERSON_INTERNAL_THERMAL_THRESHOLD = 0.75;

export type PelletGeometry = "sphere" | "slab" | "cylinder";

export interface EffectiveDiffusivityInput {
  /** Bulk molecular binary diffusivity D_AB in m²·s⁻¹ (> 0). */
  readonly bulkDiffusivityM2PerS: number;
  /** Catalyst pellet internal porosity epsilon_p in (0, 1]. */
  readonly porosity: number;
  /** Catalyst pore tortuosity factor tau (> 0, typically 2..8). */
  readonly tortuosity: number;
  /** Pore constriction factor sigma_c in (0, 1] (default: 1.0 when lumped into tortuosity). */
  readonly constrictionFactor?: number;
  /** Optional explicit Knudsen diffusivity D_K in m²·s⁻¹ (> 0). */
  readonly knudsenDiffusivityM2PerS?: number;
  /** Mean pore radius r_pore in meters (> 0) for computing Knudsen diffusivity when D_K is not supplied directly. */
  readonly poreRadiusM?: number;
  /** Absolute temperature T in Kelvin (> 0) for Knudsen diffusivity calculation. */
  readonly temperatureK?: number;
  /** Reactant molar mass M_A in kg·mol⁻¹ (> 0, e.g. 0.032 for O2) for Knudsen diffusivity calculation. */
  readonly molarMassKgPerMol?: number;
}

export interface EffectiveDiffusivityResult {
  /** Effective porous-pellet diffusivity D_e in m²·s⁻¹. */
  readonly effectiveDiffusivityM2PerS: number;
  /** Combined single-pore diffusivity D_pore in m²·s⁻¹ (Bosanquet equation if Knudsen included, else D_AB). */
  readonly poreDiffusivityM2PerS: number;
  /** Knudsen diffusivity D_K in m²·s⁻¹ if evaluated or supplied, otherwise `undefined`. */
  readonly knudsenDiffusivityM2PerS: number | undefined;
  /** Fraction of pore diffusion resistance contributed by Knudsen wall collisions: D_pore / D_K in [0, 1]. */
  readonly knudsenResistanceFraction: number | undefined;
}

export interface ThieleEffectivenessInput {
  /**
   * Characteristic pellet dimension L_char in meters (> 0):
   * - `"sphere"`: pellet radius R
   * - `"cylinder"`: cylinder radius R
   * - `"slab"`: flat-slab half-thickness L (exposed on both faces, or full thickness if sealed on one face)
   */
  readonly characteristicLengthM?: number;
  /** Alias for `characteristicLengthM` (spherical/cylindrical pellet radius R in meters, > 0). */
  readonly pelletRadiusM?: number;
  /**
   * Intrinsic volumetric reaction rate constant k_n per unit pellet volume
   * in (mol·m⁻³)^(1-n)·s⁻¹ (>= 0; for n = 1, units are s⁻¹).
   */
  readonly rateConstantPerPelletVol: number;
  /** Effective diffusivity D_e in the porous pellet in m²·s⁻¹ (> 0). */
  readonly effectiveDiffusivityM2PerS: number;
  /** Catalyst pellet geometry (default: `"sphere"`). */
  readonly geometry?: PelletGeometry;
  /** Intrinsic reaction order n > -1 (default: 1). */
  readonly reactionOrder?: number;
  /** External pellet surface reactant concentration C_As in mol·m⁻³ (> 0; required when reactionOrder !== 1). */
  readonly surfaceConcentrationMolPerM3?: number;
  /** If true, evaluates effectiveness factor at Bischoff generalized modulus phi * sqrt((n+1)/2) for n != 1 (default: false). */
  readonly useGeneralizedModulusForEta?: boolean;
  /** Optional true intrinsic activation energy E_a,true in kJ·mol⁻¹ to compute diffusion-falsified apparent E_a. */
  readonly trueActivationEnergyKJPerMol?: number;
  /** Optional effective diffusivity activation energy E_a,diff in kJ·mol⁻¹ (default: 0 when trueActivationEnergyKJPerMol is provided). */
  readonly diffusionActivationEnergyKJPerMol?: number;
}

export type InternalDiffusionRegime =
  | "kinetic_controlled"
  | "transitional_diffusion"
  | "strong_pore_diffusion";

export interface ThieleEffectivenessResult {
  readonly geometry: PelletGeometry;
  /** Nominal Thiele modulus phi = L_char * sqrt(k_n * C_As^(n-1) / D_e). */
  readonly thieleModulus: number;
  /** Bischoff generalized Thiele modulus phi_gen = phi * sqrt((n + 1) / 2). */
  readonly generalizedThieleModulus: number;
  /** Aris volume-to-external-surface modulus Phi_Aris = (V_p / S_x) * sqrt(k_n * C_As^(n-1) / D_e). */
  readonly arisModulus: number;
  /** Catalyst effectiveness factor eta in (0, 1]. */
  readonly effectivenessFactor: number;
  /** Equivalent Weisz-Prater group C_WP = eta * phi_eval^2. */
  readonly weiszPraterEquivalent: number;
  /** Logarithmic sensitivity S_phi = -d(ln eta)/d(ln phi) in [0, 1]. */
  readonly logSensitivity: number;
  /** Apparent observed reaction order n_app = n - ((n - 1) / 2) * S_phi (approaches (n+1)/2 at strong diffusion). */
  readonly apparentReactionOrder: number;
  /** Diffusion-falsified apparent activation energy E_a,app in kJ·mol⁻¹ (when trueActivationEnergyKJPerMol supplied). */
  readonly apparentActivationEnergyKJPerMol: number | undefined;
  /** Qualitative internal mass-transport regime classification. */
  readonly regime: InternalDiffusionRegime;
}

export interface WeiszPraterInput {
  /** Observed reaction rate per unit catalyst mass (-r_A')_obs in mol·kg_cat⁻¹·s⁻¹ (>= 0). */
  readonly observedRateMolPerKgCatS?: number;
  /** Single catalyst pellet density rho_p in kg_cat·m_pellet⁻³ (> 0; required with observedRateMolPerKgCatS). */
  readonly pelletDensityKgPerM3?: number;
  /** Observed reaction rate per unit pellet volume (-r_A,pellet)_obs in mol·m_pellet⁻³·s⁻¹ (>= 0; alternative to mass rate * rho_p). */
  readonly observedPelletRateMolPerM3S?: number;
  /** Catalyst pellet radius R (or slab half-thickness L) in meters (> 0). */
  readonly pelletRadiusM?: number;
  /** Alias for `pelletRadiusM` (characteristic length in meters, > 0). */
  readonly characteristicLengthM?: number;
  /** Effective intraparticle diffusivity D_e in m²·s⁻¹ (> 0). */
  readonly effectiveDiffusivityM2PerS: number;
  /** Reactant concentration at the external pellet surface C_As in mol·m⁻³ (> 0). */
  readonly surfaceConcentrationMolPerM3: number;
  /** Pellet geometry used to invert C_WP = eta(phi) * phi^2 for implied 1st-order phi and eta (default: `"sphere"`). */
  readonly geometry?: PelletGeometry;
  /** Upper bound threshold for absence of pore diffusion limitation (default: 1.0, i.e., C_WP <= 1). */
  readonly threshold?: number;
}

export interface WeiszPraterResult {
  /** Dimensionless Weisz-Prater criterion C_WP = (-r_A,pellet)_obs * R^2 / (D_e * C_As). */
  readonly cWp: number;
  /** Applied threshold (default: 1.0). */
  readonly threshold: number;
  /** True when C_WP <= threshold (absence of internal pore-diffusion limitation). */
  readonly isPoreDiffusionAbsent: boolean;
  /** Alias for `isPoreDiffusionAbsent`. */
  readonly passesCriterion: boolean;
  /** Observed volumetric reaction rate per unit pellet volume in mol·m_pellet⁻³·s⁻¹. */
  readonly observedPelletRateMolPerM3S: number;
  /** Unique 1st-order Thiele modulus phi >= 0 satisfying eta(phi) * phi^2 = C_WP for `geometry`. */
  readonly impliedFirstOrderThieleModulus: number;
  /** Implied 1st-order effectiveness factor eta(phi) in (0, 1]. */
  readonly impliedFirstOrderEffectivenessFactor: number;
  /** Regime classification based on C_WP. */
  readonly regime: "negligible_pore_diffusion" | "moderate_pore_diffusion" | "severe_pore_diffusion";
}

export interface MearsExternalMassInput {
  /** Observed reaction rate per unit catalyst mass (-r_A')_obs in mol·kg_cat⁻¹·s⁻¹ (>= 0). */
  readonly observedRateMolPerKgCatS?: number;
  /** Catalyst bed bulk density rho_b in kg_cat·m_bed⁻³ (> 0). */
  readonly bulkDensityKgPerM3?: number;
  /** Catalyst pellet density rho_p in kg_cat·m_pellet⁻³ (> 0; converted via rho_b = rho_p * (1 - bedPorosity) if bulkDensityKgPerM3 omitted). */
  readonly pelletDensityKgPerM3?: number;
  /** Observed reaction rate per unit reactor bed volume (-r_A,bed)_obs = (-r_A')_obs * rho_b in mol·m_bed⁻³·s⁻¹ (>= 0). */
  readonly observedBedRateMolPerM3S?: number;
  /** Spherical catalyst pellet radius R in meters (> 0). */
  readonly pelletRadiusM: number;
  /** Apparent or intrinsic reaction order n (|n| is used in Mears number; 0 is allowed). */
  readonly reactionOrder: number;
  /** External fluid-to-particle mass-transfer coefficient k_c in m·s⁻¹ (> 0). */
  readonly massTransferCoeffMPerS: number;
  /** Bulk fluid reactant concentration C_Ab in mol·m⁻³ (> 0). */
  readonly bulkConcentrationMolPerM3: number;
  /** Packed-bed void fraction epsilon_b in [0, 1) used to estimate physical film concentration drop (default: 0.4). */
  readonly bedPorosity?: number;
  /** Mears criterion upper threshold (default: 0.15, i.e., C_M < 0.15). */
  readonly threshold?: number;
}

export interface MearsExternalMassResult {
  /** Mears external mass-transfer number C_M = (-r_A')_obs * rho_b * R * |n| / (k_c * C_Ab). */
  readonly mearsMassNumber: number;
  /** Applied threshold (default: 0.15). */
  readonly threshold: number;
  /** True when C_M < threshold (and external film is not concentration-starved for n = 0). */
  readonly isExternalMassTransferAbsent: boolean;
  /** Alias for `isExternalMassTransferAbsent`. */
  readonly passesCriterion: boolean;
  /** Observed bed volumetric reaction rate (-r_A')_obs * rho_b in mol·m_bed⁻³·s⁻¹. */
  readonly observedBedRateMolPerM3S: number;
  /** Dimensionless Carberry number Ca = (C_Ab - C_As) / C_Ab = (-r_A,bed)_obs / (k_c * a_c * C_Ab). */
  readonly carberryNumber: number;
  /** Estimated concentration drop across external boundary layer C_Ab - C_As in mol·m⁻³. */
  readonly estimatedFilmDeltaCMolPerM3: number;
  /** Estimated external pellet surface concentration C_As in mol·m⁻³ (clamped >= 0). */
  readonly estimatedSurfaceConcentrationMolPerM3: number;
}

export interface MearsThermalInput {
  /** Observed reaction rate per unit catalyst mass (-r_A')_obs in mol·kg_cat⁻¹·s⁻¹ (>= 0). */
  readonly observedRateMolPerKgCatS?: number;
  /** Catalyst bed bulk density rho_b in kg_cat·m_bed⁻³ (> 0). */
  readonly bulkDensityKgPerM3?: number;
  /** Catalyst pellet density rho_p in kg_cat·m_pellet⁻³ (> 0). */
  readonly pelletDensityKgPerM3?: number;
  /** Observed reaction rate per unit bed volume (-r_A,bed)_obs in mol·m_bed⁻³·s⁻¹ (>= 0). */
  readonly observedBedRateMolPerM3S?: number;
  /** Molar enthalpy of reaction Delta H_rxn in J·mol⁻¹ (negative for exothermic, positive for endothermic). */
  readonly deltaHRxnJPerMol?: number;
  /** Molar enthalpy of reaction Delta H_rxn in kJ·mol⁻¹ (alternative to deltaHRxnJPerMol). */
  readonly deltaHRxnKJPerMol?: number;
  /** Activation energy E_a in J·mol⁻¹ (> 0). */
  readonly activationEnergyJPerMol?: number;
  /** Activation energy E_a in kJ·mol⁻¹ (> 0; alternative to activationEnergyJPerMol). */
  readonly activationEnergyKJPerMol?: number;
  /** Spherical catalyst pellet radius R in meters (> 0). */
  readonly pelletRadiusM: number;
  /** External fluid-to-particle heat-transfer coefficient h in W·m⁻²·K⁻¹ (> 0). */
  readonly heatTransferCoeffWPerM2K: number;
  /** Bulk fluid absolute temperature T_b in Kelvin (> 0). */
  readonly bulkTemperatureK: number;
  /** Packed-bed void fraction epsilon_b in [0, 1) (default: 0.4). */
  readonly bedPorosity?: number;
  /** Mears external thermal criterion upper threshold (default: 0.15, i.e., C_M,thermal < 0.15). */
  readonly threshold?: number;
  /** Optional porous pellet effective thermal conductivity lambda_e in W·m⁻¹·K⁻¹ (> 0) to evaluate Anderson internal & combined thermal criteria. */
  readonly effectiveThermalConductivityWPerMK?: number;
  /** Optional effective diffusivity D_e in m²·s⁻¹ (> 0) for Prater maximum intraparticle Delta T_max. */
  readonly effectiveDiffusivityM2PerS?: number;
  /** Optional surface reactant concentration C_As in mol·m⁻³ (>= 0) for Prater maximum intraparticle Delta T_max. */
  readonly surfaceConcentrationMolPerM3?: number;
}

export interface MearsThermalResult {
  /**
   * Mears external interphase thermal gradient number:
   * C_M,thermal = |Delta H_rxn| * (-r_A')_obs * rho_b * R * E_a / (h * T_b^2 * R_g).
   */
  readonly mearsThermalNumber: number;
  /** Applied external Mears thermal threshold (default: 0.15). */
  readonly threshold: number;
  /** True when mearsThermalNumber < threshold (< 5% external film thermal rate distortion). */
  readonly isExternalThermalGradientAbsent: boolean;
  /** Alias for `isExternalThermalGradientAbsent`. */
  readonly passesCriterion: boolean;
  /** Estimated signed external film temperature rise T_s - T_b in Kelvin (> 0 exothermic, < 0 endothermic). */
  readonly estimatedFilmDeltaTK: number;
  /** Anderson intraparticle thermal criterion (< 0.75) when effectiveThermalConductivityWPerMK is provided. */
  readonly andersonInternalThermalNumber: number | undefined;
  /** True when andersonInternalThermalNumber < 0.75. */
  readonly isInternalThermalGradientAbsent: boolean | undefined;
  /** Pellet radius-based thermal Biot number Bi_h,R = h * R / lambda_e when lambda_e is provided. */
  readonly thermalBiotNumber: number | undefined;
  /** Mears combined interphase + intraparticle thermal criterion C_Anderson * (1 + 5 / Bi_h,R) (< 0.75). */
  readonly combinedThermalNumber: number | undefined;
  /** True when combinedThermalNumber < 0.75. */
  readonly isCombinedIsothermalValid: boolean | undefined;
  /** Signed Prater maximum intraparticle temperature excursion T_max - T_s = (-Delta H_rxn) * D_e * C_As / lambda_e in Kelvin. */
  readonly praterMaxDeltaTK: number | undefined;
}

export interface ExternalFilmCorrelationInput {
  /** Superficial fluid velocity u in m·s⁻¹ (>= 0). */
  readonly superficialVelocityMPerS: number;
  /** Spherical catalyst pellet diameter d_p = 2 * R in meters (> 0). */
  readonly particleDiameterM: number;
  /** Fluid kinematic viscosity nu = mu / rho_f in m²·s⁻¹ (> 0). */
  readonly kinematicViscosityM2PerS: number;
  /** Bulk molecular diffusivity D_AB in m²·s⁻¹ (> 0). */
  readonly bulkDiffusivityM2PerS: number;
  /** Optional fluid thermal conductivity k_f in W·m⁻¹·K⁻¹ (> 0) for computing h. */
  readonly fluidThermalConductivityWPerMK?: number;
  /** Optional fluid thermal diffusivity alpha_f = k_f / (rho_f * Cp_f) in m²·s⁻¹ (> 0) for Pr = nu / alpha_f. */
  readonly fluidThermalDiffusivityM2PerS?: number;
  /** Correlation model: `"ranz-marshall"` (single sphere, Sh = 2 + 0.6 Re^0.5 Sc^(1/3)) or `"wakao-kaguei"` (packed bed, Sh = 2 + 1.1 Re^0.6 Sc^(1/3)). Default: `"wakao-kaguei"`. */
  readonly correlation?: "ranz-marshall" | "wakao-kaguei";
}

export interface ExternalFilmCorrelationResult {
  readonly reynoldsNumber: number;
  readonly schmidtNumber: number;
  readonly sherwoodNumber: number;
  readonly massTransferCoeffMPerS: number;
  readonly prandtlNumber: number | undefined;
  readonly nusseltNumber: number | undefined;
  readonly heatTransferCoeffWPerM2K: number | undefined;
}

export interface FullTransportAuditInput {
  /** Observed reaction rate per unit catalyst mass (-r_A')_obs in mol·kg_cat⁻¹·s⁻¹ (>= 0). */
  readonly observedRateMolPerKgCatS: number;
  /** Single pellet density rho_p in kg_cat·m_pellet⁻³ (> 0). */
  readonly pelletDensityKgPerM3: number;
  /** Bed bulk density rho_b in kg_cat·m_bed⁻³ (> 0; defaults to rho_p * (1 - bedPorosity) when omitted). */
  readonly bulkDensityKgPerM3?: number;
  /** Packed-bed void fraction epsilon_b in [0, 1) (default: 0.4). */
  readonly bedPorosity?: number;
  /** Spherical catalyst pellet radius R in meters (> 0). */
  readonly pelletRadiusM: number;
  /** Pellet geometry for Weisz-Prater implied effectiveness inversion (default: `"sphere"`). */
  readonly geometry?: PelletGeometry;
  /** Effective intraparticle diffusivity D_e in m²·s⁻¹ (> 0). */
  readonly effectiveDiffusivityM2PerS: number;
  /** External mass-transfer coefficient k_c in m·s⁻¹ (> 0). */
  readonly massTransferCoeffMPerS: number;
  /** Bulk fluid reactant concentration C_Ab in mol·m⁻³ (> 0). */
  readonly bulkConcentrationMolPerM3: number;
  /** Optional surface concentration C_As in mol·m⁻³ (> 0; defaults to bulkConcentrationMolPerM3). */
  readonly surfaceConcentrationMolPerM3?: number;
  /** Reaction order n (default: 1). */
  readonly reactionOrder?: number;
  /** External heat-transfer coefficient h in W·m⁻²·K⁻¹ (> 0). */
  readonly heatTransferCoeffWPerM2K: number;
  /** Bulk fluid temperature T_b in Kelvin (> 0). */
  readonly bulkTemperatureK: number;
  /** Molar enthalpy of reaction Delta H_rxn in kJ·mol⁻¹ (negative exothermic, positive endothermic). */
  readonly deltaHRxnKJPerMol?: number;
  /** Molar enthalpy of reaction Delta H_rxn in J·mol⁻¹ (alternative to deltaHRxnKJPerMol). */
  readonly deltaHRxnJPerMol?: number;
  /** Activation energy E_a in kJ·mol⁻¹ (> 0). */
  readonly activationEnergyKJPerMol?: number;
  /** Activation energy E_a in J·mol⁻¹ (> 0; alternative to activationEnergyKJPerMol). */
  readonly activationEnergyJPerMol?: number;
  /** Optional pellet effective thermal conductivity lambda_e in W·m⁻¹·K⁻¹ (> 0). */
  readonly effectiveThermalConductivityWPerMK?: number;
}

export type TransportLimitingMechanism =
  | "internal_pore_diffusion"
  | "external_film_mass_transfer"
  | "external_interphase_heat_transfer"
  | "internal_intraparticle_heat_transfer";

export interface FullTransportAuditResult {
  readonly weiszPrater: WeiszPraterResult;
  readonly mearsMass: MearsExternalMassResult;
  readonly mearsThermal: MearsThermalResult;
  /** True iff all evaluated internal/external mass & heat transport criteria pass. */
  readonly isIntrinsicKineticsValid: boolean;
  /** List of transport resistances that violate their criterion thresholds (empty when intrinsic kinetics hold). */
  readonly limitingMechanisms: readonly TransportLimitingMechanism[];
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${label} (${value}) must be a finite positive number (> 0).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} (${value}) must be a finite non-negative number (>= 0).`);
  }
}

/**
 * Computes (2 * I_1(x)) / (x * I_0(x)), I_1(x) / I_0(x), and 1 - I_1(x) / I_0(x)
 * for x >= 0 to ~1e-16 accuracy without cancellation near 0 or overflow at large x.
 */
function modifiedBesselCylinderFactors(x: number): {
  readonly eta: number;
  readonly ratio: number;
  readonly oneMinusRatio: number;
} {
  if (x <= 30) {
    // Factoring (x/2) out of I_1(x) eliminates 0/0 at x = 0 with strictly positive terms:
    // I_0(x)        = sum_{m=0}^M (x/2)^(2m) / (m!)^2
    // 2*I_1(x) / x  = sum_{m=0}^M (x/2)^(2m) / (m! (m+1)!)
    const halfX = 0.5 * x;
    const halfX2 = halfX * halfX;
    let term0 = 1.0;
    let sum0 = 1.0;
    let term1Scaled = 1.0;
    let sum1Scaled = 1.0;
    for (let m = 1; m <= 60; m += 1) {
      term0 *= halfX2 / (m * m);
      sum0 += term0;
      term1Scaled *= halfX2 / (m * (m + 1));
      sum1Scaled += term1Scaled;
      if (term0 <= sum0 * 1e-17 && term1Scaled <= sum1Scaled * 1e-17) {
        break;
      }
    }
    const eta = sum1Scaled / sum0;
    const ratio = halfX * eta;
    return { eta, ratio, oneMinusRatio: 1 - ratio };
  }

  // Hankel asymptotic expansion for x > 30 (Abramowitz & Stegun 9.7.1):
  // A_nu(x) = 1 + sum_{k>=1} prod_{j=1}^k [((2j-1)^2 - 4*nu^2) / (8 * j * x)]
  const inv8x = 1 / (8 * x);
  let term0 = 1.0;
  let term1 = 1.0;
  let a0 = 1.0;
  let a0MinusA1 = 0.0;
  for (let k = 1; k <= 14; k += 1) {
    const oddSq = (2 * k - 1) * (2 * k - 1);
    term0 *= (oddSq * inv8x) / k;
    term1 *= ((oddSq - 4) * inv8x) / k;
    a0 += term0;
    a0MinusA1 += term0 - term1;
  }
  const oneMinusRatio = a0MinusA1 / a0;
  const ratio = 1 - oneMinusRatio;
  return { eta: (2 * ratio) / x, ratio, oneMinusRatio };
}

/**
 * Evaluates eta(phi), g(phi) = eta(phi) * phi^2, g'(phi), and S_phi = -d(ln eta)/d(ln phi)
 * across all phi >= 0 with exact Maclaurin series near 0 and overflow-safe forms at large phi.
 */
function evaluatePelletDiffusionFunctions(
  phi: number,
  geometry: PelletGeometry,
): {
  readonly eta: number;
  readonly cWpEquiv: number;
  readonly dCWpDPhi: number;
  readonly logSensitivity: number;
} {
  assertNonNegativeFinite(phi, "Thiele modulus phi");
  const phi2 = phi * phi;

  if (geometry === "sphere") {
    if (phi < 0.08) {
      const phi4 = phi2 * phi2;
      const phi6 = phi4 * phi2;
      const phi8 = phi4 * phi4;
      const phi10 = phi8 * phi2;
      const eta =
        1 -
        phi2 / 15 +
        (2 * phi4) / 315 -
        phi6 / 1575 +
        (2 * phi8) / 31185 -
        (1382 * phi10) / 212837625;
      const cWpEquiv = eta * phi2;
      const dCWpDPhi =
        2 * phi -
        (4 * phi * phi2) / 15 +
        (4 * phi * phi4) / 105 -
        (8 * phi * phi6) / 1575 +
        (20 * phi * phi8) / 31185;
      const logSensitivity =
        (2 * phi2) / 15 - (4 * phi4) / 315 + (2 * phi6) / 525 - (8 * phi8) / 10395;
      return { eta, cWpEquiv, dCWpDPhi, logSensitivity };
    }
    const expNeg2Phi = Math.exp(-2 * phi);
    const oneMinusE = 1 - expNeg2Phi;
    const cothPhi = (1 + expNeg2Phi) / oneMinusE;
    const phiCsch2Phi = expNeg2Phi === 0 ? 0 : (4 * phi * expNeg2Phi) / (oneMinusE * oneMinusE);
    const cWpEquiv = 3 * (phi * cothPhi - 1);
    const eta = cWpEquiv / phi2;
    const dCWpDPhi = 3 * (cothPhi - phiCsch2Phi);
    const logSensitivity = Math.min(1, Math.max(0, 2 - (phi * dCWpDPhi) / cWpEquiv));
    return { eta, cWpEquiv, dCWpDPhi, logSensitivity };
  }

  if (geometry === "slab") {
    if (phi < 0.05) {
      const phi4 = phi2 * phi2;
      const phi6 = phi4 * phi2;
      const phi8 = phi4 * phi4;
      const phi10 = phi8 * phi2;
      const eta =
        1 -
        phi2 / 3 +
        (2 * phi4) / 15 -
        (17 * phi6) / 315 +
        (62 * phi8) / 2835 -
        (1382 * phi10) / 155925;
      const cWpEquiv = eta * phi2;
      const dCWpDPhi =
        2 * phi -
        (4 * phi * phi2) / 3 +
        (4 * phi * phi4) / 5 -
        (136 * phi * phi6) / 315 +
        (620 * phi * phi8) / 2835;
      const logSensitivity = (2 * phi2) / 3 - (14 * phi4) / 45 + (124 * phi6) / 945;
      return { eta, cWpEquiv, dCWpDPhi, logSensitivity };
    }
    const tanhPhi = Math.tanh(phi);
    const eta = tanhPhi / phi;
    const cWpEquiv = phi * tanhPhi;
    const sech2Phi = 1 - tanhPhi * tanhPhi;
    const dCWpDPhi = tanhPhi + phi * sech2Phi;
    const logSensitivity = Math.min(1, Math.max(0, 2 - (phi * dCWpDPhi) / cWpEquiv));
    return { eta, cWpEquiv, dCWpDPhi, logSensitivity };
  }

  if (geometry === "cylinder") {
    const { eta, ratio, oneMinusRatio } = modifiedBesselCylinderFactors(phi);
    const cWpEquiv = eta * phi2;
    const dCWpDPhi = 2 * phi * oneMinusRatio * (1 + ratio);
    const logSensitivity =
      phi < 0.02
        ? phi2 / 4 - (3 * phi2 * phi2) / 64
        : Math.min(1, Math.max(0, 2 - (phi * dCWpDPhi) / cWpEquiv));
    return { eta, cWpEquiv, dCWpDPhi, logSensitivity };
  }

  throw new RangeError(`Unsupported pellet geometry: ${String(geometry)}.`);
}

/**
 * Inverts eta_geom(phi) * phi^2 = cWp via safeguarded Newton-Raphson to recover
 * the unique 1st-order Thiele modulus phi >= 0 and effectiveness factor eta.
 */
function invertWeiszPraterForFirstOrderPhi(
  cWp: number,
  geometry: PelletGeometry,
): { readonly phi: number; readonly eta: number } {
  assertNonNegativeFinite(cWp, "Weisz-Prater parameter C_WP");
  if (cWp === 0) {
    return { phi: 0, eta: 1 };
  }

  let phi: number;
  if (geometry === "sphere") {
    phi = cWp < 1.5 ? Math.sqrt(cWp * (1 + cWp / 15)) : cWp / 3 + 1;
  } else if (geometry === "slab") {
    phi = cWp < 1.0 ? Math.sqrt(cWp * (1 + cWp / 3)) : cWp;
  } else {
    phi = cWp < 1.2 ? Math.sqrt(cWp * (1 + cWp / 8)) : 0.5 * (cWp + 1);
  }

  for (let iter = 0; iter < 40; iter += 1) {
    const { cWpEquiv, dCWpDPhi } = evaluatePelletDiffusionFunctions(phi, geometry);
    const residual = cWpEquiv - cWp;
    if (Math.abs(residual) <= 1e-14 * Math.max(1, cWp)) {
      break;
    }
    const step = residual / Math.max(dCWpDPhi, 1e-30);
    const candidate = phi - step;
    phi = candidate > 0 ? candidate : 0.5 * phi;
  }

  const { eta } = evaluatePelletDiffusionFunctions(phi, geometry);
  return { phi, eta };
}

/**
 * Computes porous-pellet effective diffusivity D_e (m²·s⁻¹) from bulk molecular diffusivity,
 * optional Knudsen pore diffusivity (Bosanquet combination), pellet porosity, constriction, and tortuosity.
 */
export function computeEffectiveDiffusivity(
  input: EffectiveDiffusivityInput,
): EffectiveDiffusivityResult {
  assertPositiveFinite(input.bulkDiffusivityM2PerS, "bulkDiffusivityM2PerS");
  if (!Number.isFinite(input.porosity) || !(input.porosity > 0) || input.porosity > 1) {
    throw new RangeError(`porosity (${input.porosity}) must be in (0, 1].`);
  }
  assertPositiveFinite(input.tortuosity, "tortuosity");
  const constriction = input.constrictionFactor ?? 1.0;
  if (!Number.isFinite(constriction) || !(constriction > 0) || constriction > 1) {
    throw new RangeError(`constrictionFactor (${constriction}) must be in (0, 1].`);
  }

  let knudsenD: number | undefined = input.knudsenDiffusivityM2PerS;
  if (knudsenD !== undefined) {
    assertPositiveFinite(knudsenD, "knudsenDiffusivityM2PerS");
  } else if (
    input.poreRadiusM !== undefined ||
    input.temperatureK !== undefined ||
    input.molarMassKgPerMol !== undefined
  ) {
    if (
      input.poreRadiusM === undefined ||
      input.temperatureK === undefined ||
      input.molarMassKgPerMol === undefined
    ) {
      throw new RangeError(
        "poreRadiusM, temperatureK, and molarMassKgPerMol must all be provided together to compute Knudsen diffusivity.",
      );
    }
    assertPositiveFinite(input.poreRadiusM, "poreRadiusM");
    assertPositiveFinite(input.temperatureK, "temperatureK");
    assertPositiveFinite(input.molarMassKgPerMol, "molarMassKgPerMol");
    const meanThermalSpeedMPerS = Math.sqrt(
      (8 * GAS_CONSTANT_R_J_PER_MOL_K * input.temperatureK) / (Math.PI * input.molarMassKgPerMol),
    );
    knudsenD = (2 / 3) * input.poreRadiusM * meanThermalSpeedMPerS;
  }

  const poreDiffusivityM2PerS =
    knudsenD !== undefined
      ? 1 / (1 / input.bulkDiffusivityM2PerS + 1 / knudsenD)
      : input.bulkDiffusivityM2PerS;

  const effectiveDiffusivityM2PerS =
    (poreDiffusivityM2PerS * input.porosity * constriction) / input.tortuosity;

  return {
    effectiveDiffusivityM2PerS,
    poreDiffusivityM2PerS,
    knudsenDiffusivityM2PerS: knudsenD,
    knudsenResistanceFraction: knudsenD !== undefined ? poreDiffusivityM2PerS / knudsenD : undefined,
  };
}

/**
 * Computes the isothermal 1st-order catalyst effectiveness factor eta in (0, 1]
 * from Thiele modulus phi >= 0:
 * - `"sphere"` (default, phi = R * sqrt(k / D_e)): eta = (3 / phi^2) * (phi * coth(phi) - 1)
 * - `"slab"` (phi = L * sqrt(k / D_e)):            eta = tanh(phi) / phi
 * - `"cylinder"` (phi = R * sqrt(k / D_e)):        eta = 2 * I_1(phi) / (phi * I_0(phi))
 */
export function computeEffectivenessFactor(
  phi: number,
  geometry: PelletGeometry = "sphere",
): number {
  return evaluatePelletDiffusionFunctions(phi, geometry).eta;
}

/**
 * Computes Thiele modulus phi, generalized/Aris moduli, catalyst effectiveness factor eta,
 * Weisz-Prater equivalent group eta * phi^2, and internal diffusion falsification of E_a and reaction order.
 */
export function computeThieleAndEffectiveness(
  input: ThieleEffectivenessInput,
): ThieleEffectivenessResult {
  const geometry: PelletGeometry = input.geometry ?? "sphere";
  const lengthM = input.characteristicLengthM ?? input.pelletRadiusM;
  if (lengthM === undefined) {
    throw new RangeError("Either characteristicLengthM or pelletRadiusM (> 0 m) must be provided.");
  }
  assertPositiveFinite(lengthM, "characteristicLengthM / pelletRadiusM");
  assertNonNegativeFinite(input.rateConstantPerPelletVol, "rateConstantPerPelletVol");
  assertPositiveFinite(input.effectiveDiffusivityM2PerS, "effectiveDiffusivityM2PerS");

  const n = input.reactionOrder ?? 1;
  if (!Number.isFinite(n) || !(n > -1)) {
    throw new RangeError(`reactionOrder (${n}) must be a finite number strictly greater than -1.`);
  }

  let cPower = 1.0;
  if (n !== 1) {
    if (input.surfaceConcentrationMolPerM3 === undefined) {
      throw new RangeError("surfaceConcentrationMolPerM3 (> 0) is required when reactionOrder !== 1.");
    }
    assertPositiveFinite(input.surfaceConcentrationMolPerM3, "surfaceConcentrationMolPerM3");
    cPower = Math.pow(input.surfaceConcentrationMolPerM3, n - 1);
  } else if (input.surfaceConcentrationMolPerM3 !== undefined) {
    assertPositiveFinite(input.surfaceConcentrationMolPerM3, "surfaceConcentrationMolPerM3");
  }

  const thieleModulus =
    lengthM * Math.sqrt((input.rateConstantPerPelletVol * cPower) / input.effectiveDiffusivityM2PerS);
  const generalizedThieleModulus = thieleModulus * Math.sqrt((n + 1) / 2);
  const arisShapeDivisor = geometry === "sphere" ? 3 : geometry === "cylinder" ? 2 : 1;
  const arisModulus = thieleModulus / arisShapeDivisor;

  const evalModulus = input.useGeneralizedModulusForEta ? generalizedThieleModulus : thieleModulus;
  const { eta, cWpEquiv, logSensitivity } = evaluatePelletDiffusionFunctions(evalModulus, geometry);

  const apparentReactionOrder = n - 0.5 * (n - 1) * logSensitivity;

  let apparentActivationEnergyKJPerMol: number | undefined;
  if (input.trueActivationEnergyKJPerMol !== undefined) {
    if (!Number.isFinite(input.trueActivationEnergyKJPerMol)) {
      throw new RangeError("trueActivationEnergyKJPerMol must be a finite number.");
    }
    const eaDiff = input.diffusionActivationEnergyKJPerMol ?? 0;
    if (!Number.isFinite(eaDiff)) {
      throw new RangeError("diffusionActivationEnergyKJPerMol must be a finite number.");
    }
    apparentActivationEnergyKJPerMol =
      input.trueActivationEnergyKJPerMol -
      0.5 * logSensitivity * (input.trueActivationEnergyKJPerMol - eaDiff);
  }

  const regime: InternalDiffusionRegime =
    eta >= 0.95
      ? "kinetic_controlled"
      : arisModulus >= 3.0
        ? "strong_pore_diffusion"
        : "transitional_diffusion";

  return {
    geometry,
    thieleModulus,
    generalizedThieleModulus,
    arisModulus,
    effectivenessFactor: eta,
    weiszPraterEquivalent: cWpEquiv,
    logSensitivity,
    apparentReactionOrder,
    apparentActivationEnergyKJPerMol,
    regime,
  };
}

function resolvePelletVolumetricRate(input: {
  readonly observedPelletRateMolPerM3S?: number;
  readonly observedRateMolPerKgCatS?: number;
  readonly pelletDensityKgPerM3?: number;
}): number {
  if (input.observedPelletRateMolPerM3S !== undefined) {
    assertNonNegativeFinite(input.observedPelletRateMolPerM3S, "observedPelletRateMolPerM3S");
    return input.observedPelletRateMolPerM3S;
  }
  if (input.observedRateMolPerKgCatS !== undefined && input.pelletDensityKgPerM3 !== undefined) {
    assertNonNegativeFinite(input.observedRateMolPerKgCatS, "observedRateMolPerKgCatS");
    assertPositiveFinite(input.pelletDensityKgPerM3, "pelletDensityKgPerM3");
    return input.observedRateMolPerKgCatS * input.pelletDensityKgPerM3;
  }
  throw new RangeError(
    "Provide either observedPelletRateMolPerM3S or (observedRateMolPerKgCatS + pelletDensityKgPerM3).",
  );
}

function resolveBedPorosity(bedPorosity: number | undefined): number {
  const eps = bedPorosity ?? 0.4;
  if (!Number.isFinite(eps) || eps < 0 || eps >= 1) {
    throw new RangeError(`bedPorosity (${eps}) must be in [0, 1).`);
  }
  return eps;
}

function resolveBedVolumetricRate(input: {
  readonly observedBedRateMolPerM3S?: number;
  readonly observedRateMolPerKgCatS?: number;
  readonly bulkDensityKgPerM3?: number;
  readonly pelletDensityKgPerM3?: number;
  readonly bedPorosity?: number;
}): { readonly bedRateMolPerM3S: number; readonly bedPorosity: number } {
  const bedPorosity = resolveBedPorosity(input.bedPorosity);
  if (input.observedBedRateMolPerM3S !== undefined) {
    assertNonNegativeFinite(input.observedBedRateMolPerM3S, "observedBedRateMolPerM3S");
    return { bedRateMolPerM3S: input.observedBedRateMolPerM3S, bedPorosity };
  }
  if (input.observedRateMolPerKgCatS !== undefined) {
    assertNonNegativeFinite(input.observedRateMolPerKgCatS, "observedRateMolPerKgCatS");
    if (input.bulkDensityKgPerM3 !== undefined) {
      assertPositiveFinite(input.bulkDensityKgPerM3, "bulkDensityKgPerM3");
      return {
        bedRateMolPerM3S: input.observedRateMolPerKgCatS * input.bulkDensityKgPerM3,
        bedPorosity,
      };
    }
    if (input.pelletDensityKgPerM3 !== undefined) {
      assertPositiveFinite(input.pelletDensityKgPerM3, "pelletDensityKgPerM3");
      const bulkDensity = input.pelletDensityKgPerM3 * (1 - bedPorosity);
      return {
        bedRateMolPerM3S: input.observedRateMolPerKgCatS * bulkDensity,
        bedPorosity,
      };
    }
  }
  throw new RangeError(
    "Provide observedBedRateMolPerM3S, or observedRateMolPerKgCatS with bulkDensityKgPerM3 (or pelletDensityKgPerM3).",
  );
}

/**
 * Evaluates the Weisz-Prater internal pore-diffusion criterion:
 * C_WP = (-r_A')_obs * rho_p * R^2 / (D_e * C_As)
 *
 * When C_WP <= threshold (default 1.0), severe internal pore diffusion limitations are absent.
 * Also inverts C_WP = eta(phi) * phi^2 to report implied 1st-order Thiele modulus & effectiveness factor.
 */
export function computeWeiszPraterCriterion(input: WeiszPraterInput): WeiszPraterResult {
  const geometry: PelletGeometry = input.geometry ?? "sphere";
  const lengthM = input.pelletRadiusM ?? input.characteristicLengthM;
  if (lengthM === undefined) {
    throw new RangeError("pelletRadiusM (or characteristicLengthM) > 0 m must be provided.");
  }
  assertPositiveFinite(lengthM, "pelletRadiusM");
  assertPositiveFinite(input.effectiveDiffusivityM2PerS, "effectiveDiffusivityM2PerS");
  assertPositiveFinite(input.surfaceConcentrationMolPerM3, "surfaceConcentrationMolPerM3");

  const threshold = input.threshold ?? WEISZ_PRATER_DEFAULT_THRESHOLD;
  assertPositiveFinite(threshold, "threshold");

  const observedPelletRateMolPerM3S = resolvePelletVolumetricRate(input);
  const cWp =
    (observedPelletRateMolPerM3S * lengthM * lengthM) /
    (input.effectiveDiffusivityM2PerS * input.surfaceConcentrationMolPerM3);

  const isPoreDiffusionAbsent = cWp <= threshold;
  const { phi, eta } = invertWeiszPraterForFirstOrderPhi(cWp, geometry);

  const regime =
    cWp <= 0.3
      ? "negligible_pore_diffusion"
      : cWp <= threshold
        ? "moderate_pore_diffusion"
        : "severe_pore_diffusion";

  return {
    cWp,
    threshold,
    isPoreDiffusionAbsent,
    passesCriterion: isPoreDiffusionAbsent,
    observedPelletRateMolPerM3S,
    impliedFirstOrderThieleModulus: phi,
    impliedFirstOrderEffectivenessFactor: eta,
    regime,
  };
}

/**
 * Evaluates the Mears external interphase mass-transfer criterion:
 * C_M = (-r_A')_obs * rho_b * R * |n| / (k_c * C_Ab) < 0.15
 */
export function computeMearsExternalMassCriterion(
  input: MearsExternalMassInput,
): MearsExternalMassResult {
  assertPositiveFinite(input.pelletRadiusM, "pelletRadiusM");
  if (!Number.isFinite(input.reactionOrder)) {
    throw new RangeError(`reactionOrder (${input.reactionOrder}) must be a finite number.`);
  }
  assertPositiveFinite(input.massTransferCoeffMPerS, "massTransferCoeffMPerS");
  assertPositiveFinite(input.bulkConcentrationMolPerM3, "bulkConcentrationMolPerM3");

  const threshold = input.threshold ?? MEARS_EXTERNAL_MASS_THRESHOLD;
  assertPositiveFinite(threshold, "threshold");

  const { bedRateMolPerM3S, bedPorosity } = resolveBedVolumetricRate(input);

  const mearsMassNumber =
    (bedRateMolPerM3S * input.pelletRadiusM * Math.abs(input.reactionOrder)) /
    (input.massTransferCoeffMPerS * input.bulkConcentrationMolPerM3);

  const specificExternalAreaPerBedVol = (3 * (1 - bedPorosity)) / input.pelletRadiusM;
  const estimatedFilmDeltaCMolPerM3 =
    bedRateMolPerM3S / (input.massTransferCoeffMPerS * specificExternalAreaPerBedVol);
  const carberryNumber = estimatedFilmDeltaCMolPerM3 / input.bulkConcentrationMolPerM3;
  const estimatedSurfaceConcentrationMolPerM3 = Math.max(
    0,
    input.bulkConcentrationMolPerM3 - estimatedFilmDeltaCMolPerM3,
  );

  // For n = 0, C_M = 0 so long as the external boundary layer does not completely starve C_As to 0.
  const isNotFilmStarved = carberryNumber < 0.95;
  const isExternalMassTransferAbsent =
    mearsMassNumber < threshold && (input.reactionOrder !== 0 || isNotFilmStarved);

  return {
    mearsMassNumber,
    threshold,
    isExternalMassTransferAbsent,
    passesCriterion: isExternalMassTransferAbsent,
    observedBedRateMolPerM3S: bedRateMolPerM3S,
    carberryNumber,
    estimatedFilmDeltaCMolPerM3,
    estimatedSurfaceConcentrationMolPerM3,
  };
}

function resolveDeltaHRxnJPerMol(input: {
  readonly deltaHRxnJPerMol?: number;
  readonly deltaHRxnKJPerMol?: number;
}): number {
  if (input.deltaHRxnJPerMol !== undefined) {
    if (!Number.isFinite(input.deltaHRxnJPerMol)) {
      throw new RangeError("deltaHRxnJPerMol must be a finite number.");
    }
    return input.deltaHRxnJPerMol;
  }
  if (input.deltaHRxnKJPerMol !== undefined) {
    if (!Number.isFinite(input.deltaHRxnKJPerMol)) {
      throw new RangeError("deltaHRxnKJPerMol must be a finite number.");
    }
    return input.deltaHRxnKJPerMol * 1000;
  }
  throw new RangeError("Either deltaHRxnJPerMol or deltaHRxnKJPerMol must be provided.");
}

function resolveActivationEnergyJPerMol(input: {
  readonly activationEnergyJPerMol?: number;
  readonly activationEnergyKJPerMol?: number;
}): number {
  if (input.activationEnergyJPerMol !== undefined) {
    assertPositiveFinite(input.activationEnergyJPerMol, "activationEnergyJPerMol");
    return input.activationEnergyJPerMol;
  }
  if (input.activationEnergyKJPerMol !== undefined) {
    assertPositiveFinite(input.activationEnergyKJPerMol, "activationEnergyKJPerMol");
    return input.activationEnergyKJPerMol * 1000;
  }
  throw new RangeError("Either activationEnergyJPerMol or activationEnergyKJPerMol (> 0) must be provided.");
}

/**
 * Evaluates the Mears external interphase thermal gradient criterion:
 * C_M,thermal = |Delta H_rxn| * (-r_A')_obs * rho_b * R * E_a / (h * T_b^2 * R_g) < 0.15
 *
 * When `effectiveThermalConductivityWPerMK` (lambda_e) is also provided, evaluates
 * Anderson's intraparticle thermal criterion (< 0.75), Mears' combined interphase +
 * intraparticle criterion via Bi_h,R = h * R / lambda_e (< 0.75), and Prater's Delta T_max.
 */
export function computeMearsThermalCriterion(input: MearsThermalInput): MearsThermalResult {
  assertPositiveFinite(input.pelletRadiusM, "pelletRadiusM");
  assertPositiveFinite(input.heatTransferCoeffWPerM2K, "heatTransferCoeffWPerM2K");
  assertPositiveFinite(input.bulkTemperatureK, "bulkTemperatureK");

  const threshold = input.threshold ?? MEARS_THERMAL_GRADIENT_THRESHOLD;
  assertPositiveFinite(threshold, "threshold");

  const deltaHRxnJPerMol = resolveDeltaHRxnJPerMol(input);
  const absDeltaHJPerMol = Math.abs(deltaHRxnJPerMol);
  const eaJPerMol = resolveActivationEnergyJPerMol(input);
  const { bedRateMolPerM3S, bedPorosity } = resolveBedVolumetricRate(input);

  const tb2 = input.bulkTemperatureK * input.bulkTemperatureK;
  const mearsThermalNumber =
    (absDeltaHJPerMol * bedRateMolPerM3S * input.pelletRadiusM * eaJPerMol) /
    (input.heatTransferCoeffWPerM2K * tb2 * GAS_CONSTANT_R_J_PER_MOL_K);

  const isExternalThermalGradientAbsent = mearsThermalNumber < threshold;

  const specificExternalAreaPerBedVol = (3 * (1 - bedPorosity)) / input.pelletRadiusM;
  // Exothermic reaction has deltaHRxnJPerMol < 0 => (-deltaHRxnJPerMol) > 0 => T_s > T_b.
  const estimatedFilmDeltaTK =
    (-deltaHRxnJPerMol * bedRateMolPerM3S) /
    (input.heatTransferCoeffWPerM2K * specificExternalAreaPerBedVol);

  let andersonInternalThermalNumber: number | undefined;
  let isInternalThermalGradientAbsent: boolean | undefined;
  let thermalBiotNumber: number | undefined;
  let combinedThermalNumber: number | undefined;
  let isCombinedIsothermalValid: boolean | undefined;
  let praterMaxDeltaTK: number | undefined;

  if (input.effectiveThermalConductivityWPerMK !== undefined) {
    assertPositiveFinite(
      input.effectiveThermalConductivityWPerMK,
      "effectiveThermalConductivityWPerMK",
    );
    const lambdaE = input.effectiveThermalConductivityWPerMK;

    const pelletRateMolPerM3S =
      input.observedRateMolPerKgCatS !== undefined && input.pelletDensityKgPerM3 !== undefined
        ? input.observedRateMolPerKgCatS * input.pelletDensityKgPerM3
        : bedRateMolPerM3S / (1 - bedPorosity);

    const tsEstimatedK = Math.max(1, input.bulkTemperatureK + estimatedFilmDeltaTK);
    andersonInternalThermalNumber =
      (absDeltaHJPerMol *
        pelletRateMolPerM3S *
        input.pelletRadiusM *
        input.pelletRadiusM *
        eaJPerMol) /
      (lambdaE * tsEstimatedK * tsEstimatedK * GAS_CONSTANT_R_J_PER_MOL_K);

    isInternalThermalGradientAbsent =
      andersonInternalThermalNumber < ANDERSON_INTERNAL_THERMAL_THRESHOLD;

    thermalBiotNumber = (input.heatTransferCoeffWPerM2K * input.pelletRadiusM) / lambdaE;

    const andersonAtBulkT =
      (absDeltaHJPerMol *
        pelletRateMolPerM3S *
        input.pelletRadiusM *
        input.pelletRadiusM *
        eaJPerMol) /
      (lambdaE * tb2 * GAS_CONSTANT_R_J_PER_MOL_K);
    combinedThermalNumber = andersonAtBulkT * (1 + 5 / thermalBiotNumber);
    isCombinedIsothermalValid = combinedThermalNumber < ANDERSON_INTERNAL_THERMAL_THRESHOLD;

    if (
      input.effectiveDiffusivityM2PerS !== undefined &&
      input.surfaceConcentrationMolPerM3 !== undefined
    ) {
      assertPositiveFinite(input.effectiveDiffusivityM2PerS, "effectiveDiffusivityM2PerS");
      assertNonNegativeFinite(input.surfaceConcentrationMolPerM3, "surfaceConcentrationMolPerM3");
      praterMaxDeltaTK =
        (-deltaHRxnJPerMol *
          input.effectiveDiffusivityM2PerS *
          input.surfaceConcentrationMolPerM3) /
        lambdaE;
    }
  }

  return {
    mearsThermalNumber,
    threshold,
    isExternalThermalGradientAbsent,
    passesCriterion: isExternalThermalGradientAbsent,
    estimatedFilmDeltaTK,
    andersonInternalThermalNumber,
    isInternalThermalGradientAbsent,
    thermalBiotNumber,
    combinedThermalNumber,
    isCombinedIsothermalValid,
    praterMaxDeltaTK,
  };
}

/**
 * Computes external fluid-to-particle mass-transfer (k_c) and heat-transfer (h) coefficients
 * via Ranz-Marshall (single sphere) or Wakao-Kaguei (packed bed) dimensionless correlations.
 */
export function computeExternalFilmCoefficients(
  input: ExternalFilmCorrelationInput,
): ExternalFilmCorrelationResult {
  assertNonNegativeFinite(input.superficialVelocityMPerS, "superficialVelocityMPerS");
  assertPositiveFinite(input.particleDiameterM, "particleDiameterM");
  assertPositiveFinite(input.kinematicViscosityM2PerS, "kinematicViscosityM2PerS");
  assertPositiveFinite(input.bulkDiffusivityM2PerS, "bulkDiffusivityM2PerS");

  const correlation = input.correlation ?? "wakao-kaguei";
  const reynoldsNumber =
    (input.superficialVelocityMPerS * input.particleDiameterM) / input.kinematicViscosityM2PerS;
  const schmidtNumber = input.kinematicViscosityM2PerS / input.bulkDiffusivityM2PerS;

  const coeff = correlation === "ranz-marshall" ? 0.6 : 1.1;
  const reExp = correlation === "ranz-marshall" ? 0.5 : 0.6;

  const sherwoodNumber = 2 + coeff * Math.pow(reynoldsNumber, reExp) * Math.cbrt(schmidtNumber);
  const massTransferCoeffMPerS = (sherwoodNumber * input.bulkDiffusivityM2PerS) / input.particleDiameterM;

  let prandtlNumber: number | undefined;
  let nusseltNumber: number | undefined;
  let heatTransferCoeffWPerM2K: number | undefined;

  if (
    input.fluidThermalConductivityWPerMK !== undefined ||
    input.fluidThermalDiffusivityM2PerS !== undefined
  ) {
    if (
      input.fluidThermalConductivityWPerMK === undefined ||
      input.fluidThermalDiffusivityM2PerS === undefined
    ) {
      throw new RangeError(
        "fluidThermalConductivityWPerMK and fluidThermalDiffusivityM2PerS must both be supplied to compute heat-transfer coefficient h.",
      );
    }
    assertPositiveFinite(input.fluidThermalConductivityWPerMK, "fluidThermalConductivityWPerMK");
    assertPositiveFinite(input.fluidThermalDiffusivityM2PerS, "fluidThermalDiffusivityM2PerS");
    prandtlNumber = input.kinematicViscosityM2PerS / input.fluidThermalDiffusivityM2PerS;
    nusseltNumber = 2 + coeff * Math.pow(reynoldsNumber, reExp) * Math.cbrt(prandtlNumber);
    heatTransferCoeffWPerM2K =
      (nusseltNumber * input.fluidThermalConductivityWPerMK) / input.particleDiameterM;
  }

  return {
    reynoldsNumber,
    schmidtNumber,
    sherwoodNumber,
    massTransferCoeffMPerS,
    prandtlNumber,
    nusseltNumber,
    heatTransferCoeffWPerM2K,
  };
}

/**
 * Runs a unified internal + external mass and heat transport diagnostic audit
 * on an experimental heterogeneous-catalysis rate measurement.
 */
export function evaluateCatalystTransportCriteria(
  input: FullTransportAuditInput,
): FullTransportAuditResult {
  const bedPorosity = resolveBedPorosity(input.bedPorosity);
  assertPositiveFinite(input.pelletDensityKgPerM3, "pelletDensityKgPerM3");
  const bulkDensityKgPerM3 =
    input.bulkDensityKgPerM3 ?? input.pelletDensityKgPerM3 * (1 - bedPorosity);
  assertPositiveFinite(bulkDensityKgPerM3, "bulkDensityKgPerM3");

  const reactionOrder = input.reactionOrder ?? 1;

  const mearsMass = computeMearsExternalMassCriterion({
    observedRateMolPerKgCatS: input.observedRateMolPerKgCatS,
    bulkDensityKgPerM3,
    pelletRadiusM: input.pelletRadiusM,
    reactionOrder,
    massTransferCoeffMPerS: input.massTransferCoeffMPerS,
    bulkConcentrationMolPerM3: input.bulkConcentrationMolPerM3,
    bedPorosity,
  });

  const surfaceConc = input.surfaceConcentrationMolPerM3 ?? input.bulkConcentrationMolPerM3;

  const weiszPrater = computeWeiszPraterCriterion({
    observedRateMolPerKgCatS: input.observedRateMolPerKgCatS,
    pelletDensityKgPerM3: input.pelletDensityKgPerM3,
    pelletRadiusM: input.pelletRadiusM,
    geometry: input.geometry,
    effectiveDiffusivityM2PerS: input.effectiveDiffusivityM2PerS,
    surfaceConcentrationMolPerM3: surfaceConc,
  });

  const mearsThermal = computeMearsThermalCriterion({
    observedRateMolPerKgCatS: input.observedRateMolPerKgCatS,
    bulkDensityKgPerM3,
    pelletDensityKgPerM3: input.pelletDensityKgPerM3,
    pelletRadiusM: input.pelletRadiusM,
    heatTransferCoeffWPerM2K: input.heatTransferCoeffWPerM2K,
    bulkTemperatureK: input.bulkTemperatureK,
    deltaHRxnJPerMol: input.deltaHRxnJPerMol,
    deltaHRxnKJPerMol: input.deltaHRxnKJPerMol,
    activationEnergyJPerMol: input.activationEnergyJPerMol,
    activationEnergyKJPerMol: input.activationEnergyKJPerMol,
    bedPorosity,
    effectiveThermalConductivityWPerMK: input.effectiveThermalConductivityWPerMK,
    effectiveDiffusivityM2PerS: input.effectiveDiffusivityM2PerS,
    surfaceConcentrationMolPerM3: surfaceConc,
  });

  const limitingMechanisms: TransportLimitingMechanism[] = [];
  if (!weiszPrater.isPoreDiffusionAbsent) {
    limitingMechanisms.push("internal_pore_diffusion");
  }
  if (!mearsMass.isExternalMassTransferAbsent) {
    limitingMechanisms.push("external_film_mass_transfer");
  }
  if (!mearsThermal.isExternalThermalGradientAbsent) {
    limitingMechanisms.push("external_interphase_heat_transfer");
  }
  if (mearsThermal.isInternalThermalGradientAbsent === false) {
    limitingMechanisms.push("internal_intraparticle_heat_transfer");
  }

  return {
    weiszPrater,
    mearsMass,
    mearsThermal,
    isIntrinsicKineticsValid: limitingMechanisms.length === 0,
    limitingMechanisms,
  };
}
