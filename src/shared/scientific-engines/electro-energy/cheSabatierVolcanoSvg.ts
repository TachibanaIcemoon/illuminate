/**
 * Nørskov Computational Hydrogen Electrode (CHE) Free-Energy Step & Sabatier Volcano Engine
 *
 * Implements deterministic first-principles electrocatalytic thermodynamics based on:
 * - Nørskov et al., J. Phys. Chem. B 2004, 108, 17886–17892 (CHE ORR free-energy framework)
 * - Nørskov et al., J. Electrochem. Soc. 2005, 152, J23–J26 (HER Sabatier ΔG_H* volcano)
 * - Man et al., ChemCatChem 2011, 3, 1159–1165 (Universal OER OH*, O*, OOH* scaling wall, η_min ≈ 0.37 V)
 * - Peterson & Nørskov, J. Phys. Chem. Lett. 2012, 3, 251–258; Hansen et al., J. Phys. Chem. Lett. 2013, 4, 388–392 (2e⁻ CO2RR volcano)
 *
 * Fundamental CHE elementary step free-energy relation:
 *   ΔG(U, pH) = ΔE_DFT + ΔZPE − T·ΔS − ν_(H⁺+e⁻)·(e·U_SHE + k_B·T·ln(10)·pH)
 * where ν_(H⁺+e⁻) = +1 for oxidative 1-PCET steps (releasing H⁺ + e⁻, e.g. OER)
 * and ν_(H⁺+e⁻) = −1 for reductive 1-PCET steps (consuming H⁺ + e⁻, e.g. HER, ORR, CO2RR).
 */

/** 2019 SI exact elementary charge e (C). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** 2019 SI exact Boltzmann constant k_B (J K⁻¹). */
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;

/** Exact Boltzmann constant in eV K⁻¹ (k_B / e = 8.617333262145179e-5 eV K⁻¹). */
export const BOLTZMANN_CONSTANT_EV_PER_K =
  BOLTZMANN_CONSTANT_J_PER_K / ELEMENTARY_CHARGE_C;

/** Standard ambient reference temperature (K). */
export const STANDARD_TEMPERATURE_K = 298.15;

/** Standard HER equilibrium potential (V vs RHE). */
export const HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE = 0.0;

/** Canonical CHE 4e⁻ OER/ORR equilibrium potential (4.92 eV / 4e = 1.23 V vs RHE). */
export const OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE = 1.23;

/** Standard 2e⁻ CO2RR -> CO + H2O equilibrium potential at 298.15 K (V vs RHE). */
export const CO2RR_CO_EQUILIBRIUM_POTENTIAL_V_VS_RHE = -0.106;

/** Standard 2e⁻ CO2RR -> HCOOH(aq/l) equilibrium potential at 298.15 K (V vs RHE). */
export const CO2RR_HCOOH_EQUILIBRIUM_POTENTIAL_V_VS_RHE = -0.199;

export interface LinearScalingRelation {
  readonly slope: number;
  readonly interceptEv: number;
}

/**
 * Universal Man–Rossmeisl–Nørskov OOH* vs OH* scaling relation on metal & oxide surfaces:
 * ΔG_OOH* = 1.0 · ΔG_OH* + 3.20 eV.
 */
export const DEFAULT_OOH_OH_SCALING: LinearScalingRelation = {
  slope: 1.0,
  interceptEv: 3.2,
};

/**
 * Universal O* vs OH* linear scaling relation on transition metals & metal oxides
 * (Man et al., ChemCatChem 2011; Hansen et al., JPCL 2014):
 * ΔG_O* = 2.0 · ΔG_OH* + 0.28 eV.
 */
export const DEFAULT_O_OH_SCALING: LinearScalingRelation = {
  slope: 2.0,
  interceptEv: 0.28,
};

/**
 * Stepped transition-metal COOH* vs CO* linear scaling relation (Hansen et al., JPCL 2013):
 * ΔG_COOH* = 0.67 · ΔG_CO* + 0.85 eV.
 */
export const DEFAULT_COOH_CO_SCALING: LinearScalingRelation = {
  slope: 0.67,
  interceptEv: 0.85,
};

export type ChePotentialScale = "SHE" | "RHE";
export type CheReactionKind = "HER" | "OER" | "ORR" | "CO2RR";
export type CheReactionPolarity = "anodic" | "cathodic";
export type Co2rrTwoElectronProduct = "CO" | "HCOOH";
export type Co2rrPathwayMode = "2step_pcet" | "3step_co";

export interface DftThermodynamicComponents {
  /** Electronic DFT adsorption / reaction energy ΔE_DFT (eV). */
  readonly deltaEDftEv: number;
  /** Zero-point vibrational energy difference ΔZPE (eV, defaults to 0). */
  readonly deltaZpeEv?: number;
  /** Entropy change ΔS (eV K⁻¹); ignored if `tDeltaSEv` is explicitly supplied. */
  readonly deltaSEvPerK?: number;
  /** Direct entropic term T·ΔS (eV) at operating temperature; overrides `T * deltaSEvPerK` when given. */
  readonly tDeltaSEv?: number;
}

/**
 * Adsorbate free-energy input at standard CHE reference (U = 0 V, pH = 0):
 * either a pre-evaluated ΔG° number (eV) or raw `{ deltaEDftEv, deltaZpeEv, deltaSEvPerK / tDeltaSEv }`.
 */
export type AdsorbateEnergyInput = number | DftThermodynamicComponents;

// ============================================================================
// 1. Fundamental CHE Step Free-Energy Equations
// ============================================================================

export interface CheStandardFreeEnergyInput extends DftThermodynamicComponents {
  readonly temperatureK?: number;
}

export interface ChePotentialPhShiftResult {
  readonly temperatureK: number;
  readonly pH: number;
  readonly potentialScale: ChePotentialScale;
  readonly potentialVvsShe: number;
  readonly potentialVvsRhe: number;
  /** Thermal voltage k_B·T / e (V) and Nernst pH slope k_B·T·ln(10) (eV / pH). */
  readonly kBTln10EvPerPh: number;
  /** Direct potential energy term e·U_SHE (eV). */
  readonly electronPotentialTermEv: number;
  /** Proton chemical potential shift k_B·T·ln(10)·pH (eV). */
  readonly phTermEv: number;
  /** Combined proton-electron chemical potential shift e·U_SHE + k_B·T·ln(10)·pH = e·U_RHE (eV). */
  readonly totalCheShiftEv: number;
}

export interface CheStepFreeEnergyInput extends DftThermodynamicComponents {
  readonly temperatureK?: number;
  /** Applied electrode potential U (V, defaults to 0). */
  readonly potentialV?: number;
  /** Electrolyte pH (defaults to 0). */
  readonly pH?: number;
  /** Reference scale of `potentialV` (defaults to `"SHE"`, where `-e*U - k_B*T*ln(10)*pH` applies directly). */
  readonly potentialScale?: ChePotentialScale;
  /**
   * Net stoichiometric (H⁺ + e⁻) count released by the step:
   * - `+1` (default): anodic oxidation releasing H⁺ + e⁻ -> ΔG(U, pH) = ΔG° − e·U_SHE − k_B·T·ln(10)·pH
   * - `-1`: cathodic reduction consuming H⁺ + e⁻ -> ΔG(U, pH) = ΔG° + e·U_SHE + k_B·T·ln(10)·pH
   * - `0`: thermal non-electrochemical step -> ΔG(U, pH) = ΔG°
   */
  readonly protonElectronTransfer?: number;
}

export interface CheStepFreeEnergyResult extends ChePotentialPhShiftResult {
  readonly deltaEDftEv: number;
  readonly deltaZpeEv: number;
  readonly tDeltaSEv: number;
  /** Standard CHE free energy ΔG° = ΔE_DFT + ΔZPE − T·ΔS at U = 0 V, pH = 0 (eV). */
  readonly deltaGZeroEv: number;
  readonly protonElectronTransfer: number;
  /** Bias & pH corrected free energy ΔG(U, pH) (eV). */
  readonly deltaGEv: number;
}

function assertFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return value;
}

function validateTemperatureK(temperatureK = STANDARD_TEMPERATURE_K): number {
  if (typeof temperatureK !== "number" || !Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError("temperatureK must be a finite positive temperature in Kelvin.");
  }
  return temperatureK;
}

/**
 * Evaluates standard zero-bias CHE free energy:
 *   ΔG° = ΔE_DFT + ΔZPE − T·ΔS
 */
export function computeCheStandardFreeEnergyEv(
  input: CheStandardFreeEnergyInput,
): number {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const deltaEDftEv = assertFiniteNumber(input.deltaEDftEv, "deltaEDftEv");
  const deltaZpeEv =
    input.deltaZpeEv !== undefined ? assertFiniteNumber(input.deltaZpeEv, "deltaZpeEv") : 0;
  const tDeltaSEv =
    input.tDeltaSEv !== undefined
      ? assertFiniteNumber(input.tDeltaSEv, "tDeltaSEv")
      : input.deltaSEvPerK !== undefined
        ? temperatureK * assertFiniteNumber(input.deltaSEvPerK, "deltaSEvPerK")
        : 0;

  return deltaEDftEv + deltaZpeEv - tDeltaSEv;
}

function resolveAdsorbateEnergyEv(
  adsorbate: AdsorbateEnergyInput,
  temperatureK: number,
  fieldName: string,
): number {
  if (typeof adsorbate === "number") {
    return assertFiniteNumber(adsorbate, fieldName);
  }
  if (!adsorbate || typeof adsorbate !== "object") {
    throw new RangeError(`${fieldName} must be a finite number or DFT thermodynamic object.`);
  }
  return computeCheStandardFreeEnergyEv({
    ...adsorbate,
    temperatureK,
  });
}

/**
 * Computes the CHE proton-electron chemical potential shift terms at `(potentialV, pH, temperatureK)`.
 */
export function computeChePotentialPhShiftEv(
  potentialV = 0,
  pH = 0,
  temperatureK = STANDARD_TEMPERATURE_K,
  potentialScale: ChePotentialScale = "SHE",
): ChePotentialPhShiftResult {
  const validT = validateTemperatureK(temperatureK);
  const validU = assertFiniteNumber(potentialV, "potentialV");
  const validPh = assertFiniteNumber(pH, "pH");

  const kBTln10EvPerPh = BOLTZMANN_CONSTANT_EV_PER_K * validT * Math.LN10;
  const phTermEv = kBTln10EvPerPh * validPh;

  const potentialVvsShe = potentialScale === "SHE" ? validU : validU - phTermEv;
  const potentialVvsRhe = potentialScale === "SHE" ? validU + phTermEv : validU;
  const electronPotentialTermEv = potentialVvsShe;
  const totalCheShiftEv = electronPotentialTermEv + phTermEv;

  return {
    temperatureK: validT,
    pH: validPh,
    potentialScale,
    potentialVvsShe,
    potentialVvsRhe,
    kBTln10EvPerPh,
    electronPotentialTermEv,
    phTermEv,
    totalCheShiftEv,
  };
}

/**
 * Evaluates Nørskov's CHE free-energy equation:
 *   ΔG(U, pH) = ΔE_DFT + ΔZPE − T·ΔS − ν_(H⁺+e⁻)·(e·U_SHE + k_B·T·ln(10)·pH)
 * With default `protonElectronTransfer = 1` and `potentialScale = "SHE"`, this evaluates
 * literally `ΔE_DFT + ΔZPE − T·ΔS − e·U − k_B·T·ln(10)·pH`.
 */
export function computeCheStepFreeEnergy(
  input: CheStepFreeEnergyInput,
): CheStepFreeEnergyResult {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const deltaEDftEv = assertFiniteNumber(input.deltaEDftEv, "deltaEDftEv");
  const deltaZpeEv =
    input.deltaZpeEv !== undefined ? assertFiniteNumber(input.deltaZpeEv, "deltaZpeEv") : 0;
  const tDeltaSEv =
    input.tDeltaSEv !== undefined
      ? assertFiniteNumber(input.tDeltaSEv, "tDeltaSEv")
      : input.deltaSEvPerK !== undefined
        ? temperatureK * assertFiniteNumber(input.deltaSEvPerK, "deltaSEvPerK")
        : 0;
  const protonElectronTransfer =
    input.protonElectronTransfer !== undefined
      ? assertFiniteNumber(input.protonElectronTransfer, "protonElectronTransfer")
      : 1;

  const shift = computeChePotentialPhShiftEv(
    input.potentialV ?? 0,
    input.pH ?? 0,
    temperatureK,
    input.potentialScale ?? "SHE",
  );

  const deltaGZeroEv = deltaEDftEv + deltaZpeEv - tDeltaSEv;
  const deltaGEv = deltaGZeroEv - protonElectronTransfer * shift.totalCheShiftEv;

  return {
    ...shift,
    deltaEDftEv,
    deltaZpeEv,
    tDeltaSEv,
    deltaGZeroEv,
    protonElectronTransfer,
    deltaGEv,
  };
}

// ============================================================================
// 2. Multi-Step CHE Pathway Analyzers (HER, 4e⁻ OER, 4e⁻ ORR, 2e⁻ CO2RR)
// ============================================================================

export interface CheOperatingConditions {
  readonly temperatureK?: number;
  readonly pH?: number;
  readonly potentialV?: number;
  readonly potentialScale?: ChePotentialScale;
}

export interface HerCheInput extends CheOperatingConditions {
  readonly reaction?: "HER";
  /** Hydrogen adsorption free energy ΔG_H* (eV) or DFT/ZPE/TS components. */
  readonly deltaGH: AdsorbateEnergyInput;
  readonly equilibriumPotentialVvsRhe?: number;
}

export interface OxygenScalingOptions {
  /** Linear scaling ΔG_O* = slope · ΔG_OH* + interceptEv (defaults to 2.0 · ΔG_OH* + 0.28). */
  readonly oVsOhScaling?: LinearScalingRelation;
  /** Linear scaling ΔG_OOH* = slope · ΔG_OH* + interceptEv (defaults to 1.0 · ΔG_OH* + 3.20). */
  readonly oohVsOhScaling?: LinearScalingRelation;
}

export interface OerOrrCheBaseInput extends CheOperatingConditions, OxygenScalingOptions {
  /** OH* adsorption free energy ΔG_OH* (eV) or DFT/ZPE/TS components (referenced to H2O(l) - 1/2 H2(g)). */
  readonly deltaGOh: AdsorbateEnergyInput;
  /** Optional explicit O* adsorption free energy ΔG_O* (eV); derived via scaling if omitted. */
  readonly deltaGO?: AdsorbateEnergyInput;
  /** Optional Man et al. descriptor ΔG_O* − ΔG_OH* (eV) used when `deltaGO` is omitted. */
  readonly deltaGOminusOhEv?: number;
  /** Optional explicit OOH* adsorption free energy ΔG_OOH* (eV); derived via scaling if omitted. */
  readonly deltaGOoh?: AdsorbateEnergyInput;
  /** Equilibrium O2/H2O potential (defaults to 1.23 V vs RHE -> 4.92 eV total 4e⁻ free energy). */
  readonly equilibriumPotentialVvsRhe?: number;
}

export interface OerCheInput extends OerOrrCheBaseInput {
  readonly reaction?: "OER";
}

export interface OrrCheInput extends OerOrrCheBaseInput {
  readonly reaction?: "ORR";
}

export interface Co2rrCheInput extends CheOperatingConditions {
  readonly reaction?: "CO2RR";
  /** Target 2e⁻ reduction product (`"CO"` defaults U_eq = -0.106 V; `"HCOOH"` defaults U_eq = -0.199 V). */
  readonly product?: Co2rrTwoElectronProduct;
  /**
   * Pathway representation:
   * - `"2step_pcet"`: 2 concerted PCET steps (`CO2 -> COOH* or HCOO* -> CO or HCOOH`).
   * - `"3step_co"`: 2 PCET steps + explicit thermal `CO* -> * + CO(g)` desorption with `COOH* vs CO*` scaling.
   * Auto-detected as `"3step_co"` when `deltaGCo` is supplied without forcing `"2step_pcet"`.
   */
  readonly pathwayMode?: Co2rrPathwayMode;
  /** Key 1e⁻ intermediate free energy ΔG_COOH* (or ΔG_HCOO*) in eV; scaled from `deltaGCo` if omitted in 3-step mode. */
  readonly deltaGCooh?: AdsorbateEnergyInput;
  /** Alias for `deltaGCooh` when modeling formate intermediate HCOO*. */
  readonly deltaGHcoo?: AdsorbateEnergyInput;
  /** Adsorbed CO* free energy ΔG_CO* relative to CO(g) + * (negative = exothermic binding). */
  readonly deltaGCo?: AdsorbateEnergyInput;
  /** Linear scaling ΔG_COOH* = slope · ΔG_CO* + interceptEv (defaults to 0.67 · ΔG_CO* + 0.85 eV). */
  readonly coohVsCoScaling?: LinearScalingRelation;
  /** Override 2e⁻ equilibrium potential (V vs RHE). */
  readonly equilibriumPotentialVvsRhe?: number;
}

export type AnalyzeCheReactionInput =
  | ({ readonly reaction: "HER" } & HerCheInput)
  | ({ readonly reaction: "OER" } & OerCheInput)
  | ({ readonly reaction: "ORR" } & OrrCheInput)
  | ({ readonly reaction: "CO2RR" } & Co2rrCheInput);

export interface CheElementaryStepResult {
  /** 1-based elementary step index. */
  readonly stepIndex: number;
  readonly id: string;
  readonly equation: string;
  /** +1 for oxidative H⁺+e⁻ release, -1 for reductive H⁺+e⁻ consumption, 0 for thermal chemical step. */
  readonly protonElectronTransfer: number;
  /** Step free energy ΔG° at U = 0 V, pH = 0 (eV). */
  readonly deltaGZeroEv: number;
  /** Step free energy ΔG(U_eq) at thermodynamic equilibrium potential U_eq (eV). */
  readonly deltaGAtEquilibriumEv: number;
  /** Step free energy ΔG(U, pH) at user-specified operating potential & pH (eV). */
  readonly deltaGAtAppliedEv: number;
  /** Step-specific limiting potential U_L,i (V vs RHE), or null for 0-electron thermal steps. */
  readonly stepLimitingPotentialVvsRhe: number | null;
  /** True for the Potential-Determining Step (PDS). */
  readonly isPotentialDetermining: boolean;
}

export interface CheLadderState {
  readonly stateIndex: number;
  readonly label: string;
  readonly cumulativeElectrons: number;
  readonly freeEnergyZeroEv: number;
  readonly freeEnergyEquilibriumEv: number;
  readonly freeEnergyAppliedEv: number;
}

export interface CheReactionAnalysisResult {
  readonly reaction: CheReactionKind;
  readonly polarity: CheReactionPolarity;
  readonly electronsTransferred: number;
  readonly temperatureK: number;
  readonly pH: number;
  readonly potentialScale: ChePotentialScale;
  readonly potentialVvsShe: number;
  readonly potentialVvsRhe: number;
  readonly equilibriumPotentialVvsRhe: number;
  readonly equilibriumPotentialVvsShe: number;
  readonly overallReactionFreeEnergyZeroEv: number;
  readonly overallReactionFreeEnergyAppliedEv: number;
  readonly adsorbateFreeEnergiesZeroEv: Readonly<Record<string, number>>;
  readonly usedScalingRelations: boolean;
  readonly steps: ReadonlyArray<CheElementaryStepResult>;
  readonly states: ReadonlyArray<CheLadderState>;
  /** Potential-Determining Step (rate/thermodynamic bottleneck step). */
  readonly pds: CheElementaryStepResult;
  /** Limiting potential U_L (V vs RHE) where all elementary steps become downhill (or effective Sabatier U_L). */
  readonly limitingPotentialVvsRhe: number;
  /** Limiting potential U_L (V vs SHE) at operating pH and temperature T. */
  readonly limitingPotentialVvsShe: number;
  /** Pure PCET electrochemical limiting potential U_L,PCET (V vs RHE), ignoring 0e⁻ thermal desorption steps. */
  readonly electrochemicalLimitingPotentialVvsRhe: number;
  /** Theoretical overpotential η_THEO = |U_eq − U_L| >= 0 (V). */
  readonly theoreticalOverpotentialV: number;
  /** Theoretical overpotential η_THEO in mV. */
  readonly theoreticalOverpotentialMv: number;
  /** Maximum elementary step ΔG(U, pH) at operating potential (<= 0 means all steps exergonic/downhill). */
  readonly maxStepFreeEnergyAppliedEv: number;
  readonly allStepsDownhillAtAppliedPotential: boolean;
}

interface RawStepSpec {
  readonly id: string;
  readonly equation: string;
  readonly protonElectronTransfer: number;
  readonly deltaGZeroEv: number;
  readonly targetStateLabel: string;
}

function finalizeChePathway(params: {
  reaction: CheReactionKind;
  polarity: CheReactionPolarity;
  electronsTransferred: number;
  equilibriumPotentialVvsRhe: number;
  initialStateLabel: string;
  rawSteps: ReadonlyArray<RawStepSpec>;
  adsorbateFreeEnergiesZeroEv: Readonly<Record<string, number>>;
  usedScalingRelations: boolean;
  conditions: CheOperatingConditions;
}): CheReactionAnalysisResult {
  const {
    reaction,
    polarity,
    electronsTransferred,
    equilibriumPotentialVvsRhe,
    initialStateLabel,
    rawSteps,
    adsorbateFreeEnergiesZeroEv,
    usedScalingRelations,
    conditions,
  } = params;

  assertFiniteNumber(equilibriumPotentialVvsRhe, "equilibriumPotentialVvsRhe");

  const shift = computeChePotentialPhShiftEv(
    conditions.potentialV ?? 0,
    conditions.pH ?? 0,
    conditions.temperatureK ?? STANDARD_TEMPERATURE_K,
    conditions.potentialScale ?? "SHE",
  );

  const equilibriumPotentialVvsShe = equilibriumPotentialVvsRhe - shift.phTermEv;

  // Evaluate each elementary step at (U=0, pH=0), at equilibrium U_RHE = U_eq, and at applied (U, pH)
  const prelimSteps = rawSteps.map((spec, idx) => {
    const nu = spec.protonElectronTransfer;
    const deltaGZeroEv = spec.deltaGZeroEv;
    const deltaGAtEquilibriumEv = deltaGZeroEv - nu * equilibriumPotentialVvsRhe;
    const deltaGAtAppliedEv = deltaGZeroEv - nu * shift.totalCheShiftEv;
    const stepLimitingPotentialVvsRhe = nu !== 0 ? deltaGZeroEv / nu : null;

    return {
      stepIndex: idx + 1,
      id: spec.id,
      equation: spec.equation,
      protonElectronTransfer: nu,
      deltaGZeroEv,
      deltaGAtEquilibriumEv,
      deltaGAtAppliedEv,
      stepLimitingPotentialVvsRhe,
      targetStateLabel: spec.targetStateLabel,
    };
  });

  // Identify Potential-Determining Step (PDS):
  // At equilibrium U = U_eq, sum_i ΔG_i(U_eq) = 0, so the thermodynamic bottleneck is the step
  // with maximum ΔG_i(U_eq) >= 0. For all pure 1-PCET pathways (HER, OER, ORR, 2-step CO2RR),
  // every step shares identical ν (±1), so maximizing ΔG_i(U_eq) is 100% identical to maximizing ΔG_i°!
  let pdsIndex = 0;
  for (let i = 1; i < prelimSteps.length; i += 1) {
    if (prelimSteps[i]!.deltaGAtEquilibriumEv > prelimSteps[pdsIndex]!.deltaGAtEquilibriumEv + 1e-12) {
      pdsIndex = i;
    }
  }

  const steps: CheElementaryStepResult[] = prelimSteps.map((st, idx) => ({
    stepIndex: st.stepIndex,
    id: st.id,
    equation: st.equation,
    protonElectronTransfer: st.protonElectronTransfer,
    deltaGZeroEv: st.deltaGZeroEv,
    deltaGAtEquilibriumEv: st.deltaGAtEquilibriumEv,
    deltaGAtAppliedEv: st.deltaGAtAppliedEv,
    stepLimitingPotentialVvsRhe: st.stepLimitingPotentialVvsRhe,
    isPotentialDetermining: idx === pdsIndex,
  }));

  const pds = steps[pdsIndex]!;

  // Pure electrochemical PCET limiting potential U_L,PCET:
  // - For anodic oxidation (ν > 0, e.g. OER): ΔG_i(U_RHE) = ΔG_i° - ν U_RHE <= 0 => U_RHE >= max(ΔG_i° / ν)
  // - For cathodic reduction (ν < 0, e.g. HER/ORR/CO2RR): ΔG_i(U_RHE) = ΔG_i° + |ν| U_RHE <= 0 => U_RHE <= min(-ΔG_i° / |ν|)
  const pcetSteps = steps.filter((s) => s.stepLimitingPotentialVvsRhe !== null);
  const electrochemicalLimitingPotentialVvsRhe =
    polarity === "anodic"
      ? Math.max(...pcetSteps.map((s) => s.stepLimitingPotentialVvsRhe!))
      : Math.min(...pcetSteps.map((s) => s.stepLimitingPotentialVvsRhe!));

  // Theoretical overpotential η_THEO = max_i ΔG_i(U_eq) / e >= 0:
  // Identical to |U_eq - U_L,PCET| for all PCET-controlled regimes, and smoothly incorporates
  // thermal CO* desorption barrier when 3-step CO2RR is poisoned on strong-binding surfaces.
  const theoreticalOverpotentialV = Math.max(0, pds.deltaGAtEquilibriumEv);
  const limitingPotentialVvsRhe =
    polarity === "anodic"
      ? equilibriumPotentialVvsRhe + theoreticalOverpotentialV
      : equilibriumPotentialVvsRhe - theoreticalOverpotentialV;
  const limitingPotentialVvsShe = limitingPotentialVvsRhe - shift.phTermEv;

  // Build cumulative CHE reaction coordinate state ladder
  const states: CheLadderState[] = [
    {
      stateIndex: 0,
      label: initialStateLabel,
      cumulativeElectrons: 0,
      freeEnergyZeroEv: 0,
      freeEnergyEquilibriumEv: 0,
      freeEnergyAppliedEv: 0,
    },
  ];

  let cumE = 0;
  let cumG0 = 0;
  let cumGEq = 0;
  let cumGApp = 0;
  for (let i = 0; i < prelimSteps.length; i += 1) {
    const st = prelimSteps[i]!;
    cumE += Math.abs(st.protonElectronTransfer);
    cumG0 += st.deltaGZeroEv;
    cumGEq += st.deltaGAtEquilibriumEv;
    cumGApp += st.deltaGAtAppliedEv;
    states.push({
      stateIndex: i + 1,
      label: st.targetStateLabel,
      cumulativeElectrons: cumE,
      freeEnergyZeroEv: cumG0,
      freeEnergyEquilibriumEv: cumGEq,
      freeEnergyAppliedEv: cumGApp,
    });
  }

  const maxStepFreeEnergyAppliedEv = Math.max(...steps.map((s) => s.deltaGAtAppliedEv));

  return {
    reaction,
    polarity,
    electronsTransferred,
    temperatureK: shift.temperatureK,
    pH: shift.pH,
    potentialScale: shift.potentialScale,
    potentialVvsShe: shift.potentialVvsShe,
    potentialVvsRhe: shift.potentialVvsRhe,
    equilibriumPotentialVvsRhe,
    equilibriumPotentialVvsShe,
    overallReactionFreeEnergyZeroEv: cumG0,
    overallReactionFreeEnergyAppliedEv: cumGApp,
    adsorbateFreeEnergiesZeroEv,
    usedScalingRelations,
    steps,
    states,
    pds,
    limitingPotentialVvsRhe,
    limitingPotentialVvsShe,
    electrochemicalLimitingPotentialVvsRhe,
    theoreticalOverpotentialV,
    theoreticalOverpotentialMv: theoreticalOverpotentialV * 1000,
    maxStepFreeEnergyAppliedEv,
    allStepsDownhillAtAppliedPotential: maxStepFreeEnergyAppliedEv <= 1e-12,
  };
}

/**
 * Evaluates 2e⁻ HER (`2H⁺ + 2e⁻ -> H2(g)`) via Volmer (`* + H⁺ + e⁻ -> H*`) and
 * Heyrovsky/desorption (`H* + H⁺ + e⁻ -> * + H2(g)`) CHE steps.
 */
export function analyzeHerChe(input: HerCheInput): CheReactionAnalysisResult {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const deltaGHEv = resolveAdsorbateEnergyEv(input.deltaGH, temperatureK, "deltaGH");
  const uEq = input.equilibriumPotentialVvsRhe ?? HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE;
  const totalDeltaG0 = -2 * uEq;

  const rawSteps: RawStepSpec[] = [
    {
      id: "her-volmer",
      equation: "* + H+ + e- -> H*",
      protonElectronTransfer: -1,
      deltaGZeroEv: deltaGHEv,
      targetStateLabel: "H* + H+ + e-",
    },
    {
      id: "her-heyrovsky",
      equation: "H* + H+ + e- -> * + H2(g)",
      protonElectronTransfer: -1,
      deltaGZeroEv: totalDeltaG0 - deltaGHEv,
      targetStateLabel: "* + H2(g)",
    },
  ];

  return finalizeChePathway({
    reaction: "HER",
    polarity: "cathodic",
    electronsTransferred: 2,
    equilibriumPotentialVvsRhe: uEq,
    initialStateLabel: "* + 2(H+ + e-)",
    rawSteps,
    adsorbateFreeEnergiesZeroEv: { "H*": deltaGHEv },
    usedScalingRelations: false,
    conditions: input,
  });
}

function resolveOxygenAdsorbates(
  input: OerOrrCheBaseInput,
  temperatureK: number,
): {
  deltaGOhEv: number;
  deltaGOEv: number;
  deltaGOohEv: number;
  usedScalingRelations: boolean;
} {
  const deltaGOhEv = resolveAdsorbateEnergyEv(input.deltaGOh, temperatureK, "deltaGOh");
  const oScaling = input.oVsOhScaling ?? DEFAULT_O_OH_SCALING;
  const oohScaling = input.oohVsOhScaling ?? DEFAULT_OOH_OH_SCALING;

  let usedScalingRelations = false;
  let deltaGOEv: number;
  if (input.deltaGO !== undefined) {
    deltaGOEv = resolveAdsorbateEnergyEv(input.deltaGO, temperatureK, "deltaGO");
  } else if (input.deltaGOminusOhEv !== undefined) {
    deltaGOEv =
      deltaGOhEv + assertFiniteNumber(input.deltaGOminusOhEv, "deltaGOminusOhEv");
  } else {
    deltaGOEv = oScaling.slope * deltaGOhEv + oScaling.interceptEv;
    usedScalingRelations = true;
  }

  let deltaGOohEv: number;
  if (input.deltaGOoh !== undefined) {
    deltaGOohEv = resolveAdsorbateEnergyEv(input.deltaGOoh, temperatureK, "deltaGOoh");
  } else {
    deltaGOohEv = oohScaling.slope * deltaGOhEv + oohScaling.interceptEv;
    usedScalingRelations = true;
  }

  return { deltaGOhEv, deltaGOEv, deltaGOohEv, usedScalingRelations };
}

/**
 * Evaluates 4e⁻ OER (`2H2O(l) -> O2(g) + 4H⁺ + 4e⁻`) across `OH*, O*, OOH*` intermediates
 * (supporting explicit DFT free energies or Man–Nørskov linear scaling relations).
 */
export function analyzeOerChe(input: OerCheInput): CheReactionAnalysisResult {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const { deltaGOhEv, deltaGOEv, deltaGOohEv, usedScalingRelations } =
    resolveOxygenAdsorbates(input, temperatureK);
  const uEq = input.equilibriumPotentialVvsRhe ?? OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE;
  const totalO2Ev = 4 * uEq;

  const rawSteps: RawStepSpec[] = [
    {
      id: "oer-1-oh",
      equation: "H2O(l) + * -> OH* + H+ + e-",
      protonElectronTransfer: 1,
      deltaGZeroEv: deltaGOhEv,
      targetStateLabel: "OH* + H2O + (H+ + e-)",
    },
    {
      id: "oer-2-o",
      equation: "OH* -> O* + H+ + e-",
      protonElectronTransfer: 1,
      deltaGZeroEv: deltaGOEv - deltaGOhEv,
      targetStateLabel: "O* + H2O + 2(H+ + e-)",
    },
    {
      id: "oer-3-ooh",
      equation: "O* + H2O(l) -> OOH* + H+ + e-",
      protonElectronTransfer: 1,
      deltaGZeroEv: deltaGOohEv - deltaGOEv,
      targetStateLabel: "OOH* + 3(H+ + e-)",
    },
    {
      id: "oer-4-o2",
      equation: "OOH* -> * + O2(g) + H+ + e-",
      protonElectronTransfer: 1,
      deltaGZeroEv: totalO2Ev - deltaGOohEv,
      targetStateLabel: "* + O2(g) + 4(H+ + e-)",
    },
  ];

  return finalizeChePathway({
    reaction: "OER",
    polarity: "anodic",
    electronsTransferred: 4,
    equilibriumPotentialVvsRhe: uEq,
    initialStateLabel: "* + 2H2O(l)",
    rawSteps,
    adsorbateFreeEnergiesZeroEv: {
      "OH*": deltaGOhEv,
      "O*": deltaGOEv,
      "OOH*": deltaGOohEv,
      "O*-OH*": deltaGOEv - deltaGOhEv,
    },
    usedScalingRelations,
    conditions: input,
  });
}

/**
 * Evaluates 4e⁻ associative ORR (`O2(g) + 4H⁺ + 4e⁻ -> 2H2O(l)`) across `OOH*, O*, OH*` intermediates
 * (supporting explicit DFT free energies or Nørskov linear scaling relations).
 */
export function analyzeOrrChe(input: OrrCheInput): CheReactionAnalysisResult {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const { deltaGOhEv, deltaGOEv, deltaGOohEv, usedScalingRelations } =
    resolveOxygenAdsorbates(input, temperatureK);
  const uEq = input.equilibriumPotentialVvsRhe ?? OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE;
  const totalO2Ev = 4 * uEq;

  const rawSteps: RawStepSpec[] = [
    {
      id: "orr-1-ooh",
      equation: "O2(g) + * + H+ + e- -> OOH*",
      protonElectronTransfer: -1,
      deltaGZeroEv: deltaGOohEv - totalO2Ev,
      targetStateLabel: "OOH* + 3(H+ + e-)",
    },
    {
      id: "orr-2-o",
      equation: "OOH* + H+ + e- -> O* + H2O(l)",
      protonElectronTransfer: -1,
      deltaGZeroEv: deltaGOEv - deltaGOohEv,
      targetStateLabel: "O* + H2O + 2(H+ + e-)",
    },
    {
      id: "orr-3-oh",
      equation: "O* + H+ + e- -> OH*",
      protonElectronTransfer: -1,
      deltaGZeroEv: deltaGOhEv - deltaGOEv,
      targetStateLabel: "OH* + H2O + (H+ + e-)",
    },
    {
      id: "orr-4-h2o",
      equation: "OH* + H+ + e- -> * + H2O(l)",
      protonElectronTransfer: -1,
      deltaGZeroEv: -deltaGOhEv,
      targetStateLabel: "* + 2H2O(l)",
    },
  ];

  return finalizeChePathway({
    reaction: "ORR",
    polarity: "cathodic",
    electronsTransferred: 4,
    equilibriumPotentialVvsRhe: uEq,
    initialStateLabel: "* + O2(g) + 4(H+ + e-)",
    rawSteps,
    adsorbateFreeEnergiesZeroEv: {
      "OH*": deltaGOhEv,
      "O*": deltaGOEv,
      "OOH*": deltaGOohEv,
      "O*-OH*": deltaGOEv - deltaGOhEv,
    },
    usedScalingRelations,
    conditions: input,
  });
}

/**
 * Evaluates 2e⁻ CO2RR (`CO2 + 2H⁺ + 2e⁻ -> CO + H2O` or `HCOOH`) in either:
 * - `"2step_pcet"` mode (`CO2 -> COOH* or HCOO* -> Product`), or
 * - `"3step_co"` mode (`CO2 -> COOH* -> CO* -> CO(g)` with `COOH* vs CO*` linear scaling).
 */
export function analyzeCo2rrChe(input: Co2rrCheInput): CheReactionAnalysisResult {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const product: Co2rrTwoElectronProduct =
    input.product ?? (input.deltaGHcoo !== undefined ? "HCOOH" : "CO");
  const defaultUEq =
    product === "HCOOH"
      ? CO2RR_HCOOH_EQUILIBRIUM_POTENTIAL_V_VS_RHE
      : CO2RR_CO_EQUILIBRIUM_POTENTIAL_V_VS_RHE;
  const uEq = input.equilibriumPotentialVvsRhe ?? defaultUEq;
  const deltaGRxnZeroEv = -2 * uEq;

  const mode: Co2rrPathwayMode =
    input.pathwayMode ??
    (product === "CO" && input.deltaGCo !== undefined ? "3step_co" : "2step_pcet");

  if (mode === "3step_co") {
    if (input.deltaGCo === undefined) {
      throw new RangeError("3step_co CO2RR pathway requires `deltaGCo`.");
    }
    const deltaGCoEv = resolveAdsorbateEnergyEv(input.deltaGCo, temperatureK, "deltaGCo");
    const scaling = input.coohVsCoScaling ?? DEFAULT_COOH_CO_SCALING;
    const usedScalingRelations = input.deltaGCooh === undefined;
    const deltaGCoohEv =
      input.deltaGCooh !== undefined
        ? resolveAdsorbateEnergyEv(input.deltaGCooh, temperatureK, "deltaGCooh")
        : scaling.slope * deltaGCoEv + scaling.interceptEv;

    const rawSteps: RawStepSpec[] = [
      {
        id: "co2rr-1-cooh",
        equation: "CO2(g) + * + H+ + e- -> COOH*",
        protonElectronTransfer: -1,
        deltaGZeroEv: deltaGCoohEv,
        targetStateLabel: "COOH* + (H+ + e-)",
      },
      {
        id: "co2rr-2-co-ads",
        equation: "COOH* + H+ + e- -> CO* + H2O(l)",
        protonElectronTransfer: -1,
        deltaGZeroEv: deltaGRxnZeroEv + deltaGCoEv - deltaGCoohEv,
        targetStateLabel: "CO* + H2O(l)",
      },
      {
        id: "co2rr-3-co-desorp",
        equation: "CO* -> * + CO(g)",
        protonElectronTransfer: 0,
        deltaGZeroEv: -deltaGCoEv,
        targetStateLabel: "* + CO(g) + H2O(l)",
      },
    ];

    return finalizeChePathway({
      reaction: "CO2RR",
      polarity: "cathodic",
      electronsTransferred: 2,
      equilibriumPotentialVvsRhe: uEq,
      initialStateLabel: "* + CO2(g) + 2(H+ + e-)",
      rawSteps,
      adsorbateFreeEnergiesZeroEv: {
        "COOH*": deltaGCoohEv,
        "CO*": deltaGCoEv,
      },
      usedScalingRelations,
      conditions: input,
    });
  }

  const rawIntermediate = input.deltaGCooh ?? input.deltaGHcoo;
  if (rawIntermediate === undefined) {
    throw new RangeError(
      "2step_pcet CO2RR pathway requires `deltaGCooh` (or `deltaGHcoo` / `deltaGCo`).",
    );
  }
  const intLabel = product === "HCOOH" ? "HCOO*" : "COOH*";
  const prodLabel = product === "HCOOH" ? "HCOOH(l)" : "CO(g) + H2O(l)";
  const deltaGIntEv = resolveAdsorbateEnergyEv(rawIntermediate, temperatureK, intLabel);

  const rawSteps: RawStepSpec[] = [
    {
      id: "co2rr-1-int",
      equation: `CO2(g) + * + H+ + e- -> ${intLabel}`,
      protonElectronTransfer: -1,
      deltaGZeroEv: deltaGIntEv,
      targetStateLabel: `${intLabel} + (H+ + e-)`,
    },
    {
      id: "co2rr-2-prod",
      equation: `${intLabel} + H+ + e- -> * + ${prodLabel}`,
      protonElectronTransfer: -1,
      deltaGZeroEv: deltaGRxnZeroEv - deltaGIntEv,
      targetStateLabel: `* + ${prodLabel}`,
    },
  ];

  return finalizeChePathway({
    reaction: "CO2RR",
    polarity: "cathodic",
    electronsTransferred: 2,
    equilibriumPotentialVvsRhe: uEq,
    initialStateLabel: "* + CO2(g) + 2(H+ + e-)",
    rawSteps,
    adsorbateFreeEnergiesZeroEv: { [intLabel]: deltaGIntEv },
    usedScalingRelations: false,
    conditions: input,
  });
}

/**
 * Unified CHE reaction dispatcher across `"HER"`, `"OER"`, `"ORR"`, and `"CO2RR"`.
 */
export function analyzeCheReaction(
  input: AnalyzeCheReactionInput,
): CheReactionAnalysisResult {
  switch (input.reaction) {
    case "HER":
      return analyzeHerChe(input);
    case "OER":
      return analyzeOerChe(input);
    case "ORR":
      return analyzeOrrChe(input);
    case "CO2RR":
      return analyzeCo2rrChe(input);
    default: {
      const exhaustive: never = input;
      throw new Error(`Unsupported CHE reaction: ${JSON.stringify(exhaustive)}`);
    }
  }
}

// ============================================================================
// 3. Sabatier Volcano Engine & Literature Benchmark Catalysts
// ============================================================================

export type VolcanoDescriptorKind =
  | "H*"
  | "O*-OH*"
  | "OH*"
  | "CO*"
  | "COOH*"
  | "HCOO*";

export interface VolcanoCatalystCandidate {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
  /** Descriptor value (eV) used directly when reaction-specific adsorbates are not explicitly overridden. */
  readonly descriptorEv?: number;
  readonly deltaGH?: AdsorbateEnergyInput;
  readonly deltaGOh?: AdsorbateEnergyInput;
  readonly deltaGO?: AdsorbateEnergyInput;
  readonly deltaGOoh?: AdsorbateEnergyInput;
  readonly deltaGCo?: AdsorbateEnergyInput;
  readonly deltaGCooh?: AdsorbateEnergyInput;
  readonly deltaGHcoo?: AdsorbateEnergyInput;
}

export interface EvaluatedVolcanoCatalyst {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly descriptorEv: number;
  readonly limitingPotentialVvsRhe: number;
  readonly limitingPotentialVvsShe: number;
  readonly theoreticalOverpotentialV: number;
  readonly negTheoreticalOverpotentialV: number;
  readonly pdsId: string;
  readonly pdsEquation: string;
  readonly rank: number;
  readonly analysis: CheReactionAnalysisResult;
}

export interface SabatierVolcanoCurvePoint {
  readonly descriptorEv: number;
  readonly limitingPotentialVvsRhe: number;
  readonly limitingPotentialVvsShe: number;
  readonly theoreticalOverpotentialV: number;
  readonly negTheoreticalOverpotentialV: number;
  readonly pdsId: string;
  readonly pdsEquation: string;
}

export interface SabatierVolcanoApex {
  readonly descriptorEv: number;
  readonly limitingPotentialVvsRhe: number;
  readonly limitingPotentialVvsShe: number;
  readonly theoreticalOverpotentialV: number;
  readonly negTheoreticalOverpotentialV: number;
  /** Minimum overpotential imposed by scaling relations (>= 0 V; e.g. ~0.37 V for OER/ORR). */
  readonly scalingWallOverpotentialV: number;
  readonly strongBindingLegEquation: string;
  readonly weakBindingLegEquation: string;
}

export interface BuildSabatierVolcanoInput extends CheOperatingConditions, OxygenScalingOptions {
  readonly reaction: CheReactionKind;
  /** Descriptor axis choice (auto-selected per reaction if omitted). */
  readonly descriptor?: VolcanoDescriptorKind;
  readonly descriptorRangeEv?: readonly [number, number];
  readonly numPoints?: number;
  readonly equilibriumPotentialVvsRhe?: number;
  /** For CO2RR: `"CO"` (default) or `"HCOOH"`. */
  readonly co2rrProduct?: Co2rrTwoElectronProduct;
  readonly coohVsCoScaling?: LinearScalingRelation;
  /** Candidate catalysts to evaluate, rank, and plot onto the Sabatier volcano. */
  readonly catalysts?: ReadonlyArray<VolcanoCatalystCandidate>;
  /** Include canonical DFT benchmark catalysts when `catalysts` is omitted (defaults to false). */
  readonly includeBenchmarkCatalysts?: boolean;
}

export interface SabatierVolcanoResult {
  readonly reaction: CheReactionKind;
  readonly polarity: CheReactionPolarity;
  readonly descriptor: VolcanoDescriptorKind;
  readonly descriptorAxisLabel: string;
  readonly descriptorRangeEv: readonly [number, number];
  readonly temperatureK: number;
  readonly pH: number;
  readonly equilibriumPotentialVvsRhe: number;
  readonly equilibriumPotentialVvsShe: number;
  readonly curvePoints: ReadonlyArray<SabatierVolcanoCurvePoint>;
  readonly apex: SabatierVolcanoApex;
  readonly catalysts: ReadonlyArray<EvaluatedVolcanoCatalyst>;
  readonly bestCatalystId: string | null;
}

/** Literature DFT benchmark HER surfaces (Nørskov et al., JES 2005; Jaramillo et al., Science 2007). */
export const BENCHMARK_HER_CATALYSTS: ReadonlyArray<VolcanoCatalystCandidate> = [
  { id: "pt-111", name: "Pt(111)", deltaGH: -0.09, color: "#2563eb" },
  { id: "mos2-edge", name: "MoS2(edge)", deltaGH: 0.08, color: "#059669" },
  { id: "pd-111", name: "Pd(111)", deltaGH: -0.14, color: "#7c3aed" },
  { id: "ni-111", name: "Ni(111)", deltaGH: -0.27, color: "#d97706" },
  { id: "mo-110", name: "Mo(110)", deltaGH: -0.41, color: "#475569" },
  { id: "au-111", name: "Au(111)", deltaGH: 0.42, color: "#ca8a04" },
  { id: "ag-111", name: "Ag(111)", deltaGH: 0.51, color: "#64748b" },
];

/** Literature DFT benchmark rutile/perovskite OER oxides (Man et al., ChemCatChem 2011). */
export const BENCHMARK_OER_CATALYSTS: ReadonlyArray<VolcanoCatalystCandidate> = [
  { id: "ruo2-110", name: "RuO2(110)", deltaGOh: 1.21, deltaGO: 2.79, deltaGOoh: 4.39, color: "#2563eb" },
  { id: "co3o4", name: "Co3O4", deltaGOh: 1.18, deltaGO: 2.74, deltaGOoh: 4.41, color: "#059669" },
  { id: "iro2-110", name: "IrO2(110)", deltaGOh: 0.96, deltaGO: 2.27, deltaGOoh: 4.14, color: "#7c3aed" },
  { id: "mno2-110", name: "MnO2(110)", deltaGOh: 1.38, deltaGO: 3.22, deltaGOoh: 4.58, color: "#d97706" },
  { id: "tio2-110", name: "TiO2(110)", deltaGOh: 1.76, deltaGO: 3.98, deltaGOoh: 4.96, color: "#dc2626" },
];

/** Literature DFT benchmark fcc(111) ORR surfaces (Nørskov 2004; Stamenkovic Science 2007). */
export const BENCHMARK_ORR_CATALYSTS: ReadonlyArray<VolcanoCatalystCandidate> = [
  { id: "pt3ni-111", name: "Pt3Ni(111)", deltaGOh: 0.85, color: "#059669" },
  { id: "pt-111", name: "Pt(111)", deltaGOh: 0.79, color: "#2563eb" },
  { id: "pd-111", name: "Pd(111)", deltaGOh: 0.72, color: "#7c3aed" },
  { id: "ag-111", name: "Ag(111)", deltaGOh: 1.08, color: "#64748b" },
  { id: "ir-111", name: "Ir(111)", deltaGOh: 0.52, color: "#d97706" },
  { id: "au-111", name: "Au(111)", deltaGOh: 1.34, color: "#ca8a04" },
];

/** Literature DFT benchmark stepped(211) 2e⁻ CO2RR -> CO surfaces (Hansen et al., JPCL 2013). */
export const BENCHMARK_CO2RR_CATALYSTS: ReadonlyArray<VolcanoCatalystCandidate> = [
  { id: "cu-211", name: "Cu(211)", deltaGCo: -0.43, color: "#ea580c" },
  { id: "au-211", name: "Au(211)", deltaGCo: -0.12, color: "#ca8a04" },
  { id: "ag-211", name: "Ag(211)", deltaGCo: 0.06, color: "#64748b" },
  { id: "pd-211", name: "Pd(211)", deltaGCo: -0.88, color: "#7c3aed" },
  { id: "pt-211", name: "Pt(211)", deltaGCo: -1.12, color: "#2563eb" },
];

function resolveDefaultDescriptor(
  reaction: CheReactionKind,
  co2rrProduct: Co2rrTwoElectronProduct = "CO",
): VolcanoDescriptorKind {
  switch (reaction) {
    case "HER":
      return "H*";
    case "OER":
      return "O*-OH*";
    case "ORR":
      return "OH*";
    case "CO2RR":
      return co2rrProduct === "HCOOH" ? "HCOO*" : "CO*";
  }
}

function resolveDefaultDescriptorRange(
  reaction: CheReactionKind,
  descriptor: VolcanoDescriptorKind,
): readonly [number, number] {
  if (reaction === "HER") return [-0.8, 0.8];
  if (reaction === "OER") return [0.8, 2.4];
  if (reaction === "ORR") return [0.2, 1.5];
  if (descriptor === "CO*") return [-1.2, 0.4];
  return [-0.5, 0.9];
}

function formatDescriptorAxisLabel(descriptor: VolcanoDescriptorKind): string {
  switch (descriptor) {
    case "H*":
      return "Hydrogen Adsorption Free Energy ΔG_H* (eV)";
    case "O*-OH*":
      return "Oxygen Reactivity Descriptor ΔG_O* − ΔG_OH* (eV)";
    case "OH*":
      return "Hydroxyl Adsorption Free Energy ΔG_OH* (eV)";
    case "CO*":
      return "CO Adsorption Free Energy ΔG_CO* (eV)";
    case "COOH*":
      return "Carboxyl Adsorption Free Energy ΔG_COOH* (eV)";
    case "HCOO*":
      return "Formate Adsorption Free Energy ΔG_HCOO* (eV)";
  }
}

function evaluateVolcanoAtDescriptor(
  xEv: number,
  input: BuildSabatierVolcanoInput,
  descriptor: VolcanoDescriptorKind,
): CheReactionAnalysisResult {
  const baseCond: CheOperatingConditions = {
    temperatureK: input.temperatureK,
    pH: input.pH,
    potentialV: input.potentialV,
    potentialScale: input.potentialScale,
  };

  if (input.reaction === "HER") {
    return analyzeHerChe({
      ...baseCond,
      deltaGH: xEv,
      equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
    });
  }

  if (input.reaction === "OER") {
    const oScaling = input.oVsOhScaling ?? DEFAULT_O_OH_SCALING;
    // If descriptor is ΔG_O* - ΔG_OH* = (slope - 1)*ΔG_OH* + intercept, invert when slope != 1;
    // when slope == 2 and intercept == 0, ΔG_OH* = xEv and ΔG_O* = 2*xEv identically.
    const deltaGOhEv =
      descriptor === "O*-OH*"
        ? Math.abs(oScaling.slope - 1) > 1e-9
          ? (xEv - oScaling.interceptEv) / (oScaling.slope - 1)
          : xEv
        : xEv;
    return analyzeOerChe({
      ...baseCond,
      deltaGOh: deltaGOhEv,
      deltaGOminusOhEv: descriptor === "O*-OH*" ? xEv : undefined,
      oVsOhScaling: input.oVsOhScaling,
      oohVsOhScaling: input.oohVsOhScaling,
      equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
    });
  }

  if (input.reaction === "ORR") {
    const oScaling = input.oVsOhScaling ?? DEFAULT_O_OH_SCALING;
    const deltaGOhEv =
      descriptor === "O*-OH*"
        ? Math.abs(oScaling.slope - 1) > 1e-9
          ? (xEv - oScaling.interceptEv) / (oScaling.slope - 1)
          : xEv
        : xEv;
    return analyzeOrrChe({
      ...baseCond,
      deltaGOh: deltaGOhEv,
      deltaGOminusOhEv: descriptor === "O*-OH*" ? xEv : undefined,
      oVsOhScaling: input.oVsOhScaling,
      oohVsOhScaling: input.oohVsOhScaling,
      equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
    });
  }

  // CO2RR
  const product = input.co2rrProduct ?? (descriptor === "HCOO*" ? "HCOOH" : "CO");
  if (descriptor === "CO*") {
    return analyzeCo2rrChe({
      ...baseCond,
      product: "CO",
      pathwayMode: "3step_co",
      deltaGCo: xEv,
      coohVsCoScaling: input.coohVsCoScaling,
      equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
    });
  }

  return analyzeCo2rrChe({
    ...baseCond,
    product,
    pathwayMode: "2step_pcet",
    deltaGCooh: descriptor === "COOH*" ? xEv : undefined,
    deltaGHcoo: descriptor === "HCOO*" ? xEv : undefined,
    equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
  });
}

function toCurvePoint(
  descriptorEv: number,
  res: CheReactionAnalysisResult,
): SabatierVolcanoCurvePoint {
  return {
    descriptorEv,
    limitingPotentialVvsRhe: res.limitingPotentialVvsRhe,
    limitingPotentialVvsShe: res.limitingPotentialVvsShe,
    theoreticalOverpotentialV: res.theoreticalOverpotentialV,
    negTheoreticalOverpotentialV: -res.theoreticalOverpotentialV,
    pdsId: res.pds.id,
    pdsEquation: res.pds.equation,
  };
}

/**
 * Evaluates a continuous Sabatier Volcano curve, locates the exact concave Sabatier apex
 * via golden-section refinement to < 1e-12 eV precision, and ranks candidate catalysts.
 */
export function buildSabatierVolcano(
  input: BuildSabatierVolcanoInput,
): SabatierVolcanoResult {
  const temperatureK = validateTemperatureK(input.temperatureK);
  const descriptor =
    input.descriptor ?? resolveDefaultDescriptor(input.reaction, input.co2rrProduct);
  const [minX, maxX] =
    input.descriptorRangeEv ?? resolveDefaultDescriptorRange(input.reaction, descriptor);

  assertFiniteNumber(minX, "descriptorRangeEv[0]");
  assertFiniteNumber(maxX, "descriptorRangeEv[1]");
  if (maxX <= minX) {
    throw new RangeError("descriptorRangeEv must satisfy max > min.");
  }

  const numPoints = input.numPoints ?? 161;
  if (!Number.isInteger(numPoints) || numPoints < 5) {
    throw new RangeError("numPoints must be an integer >= 5.");
  }

  const stepX = (maxX - minX) / (numPoints - 1);
  const rawGrid: SabatierVolcanoCurvePoint[] = [];
  let bestIdx = 0;

  for (let i = 0; i < numPoints; i += 1) {
    const x = i === numPoints - 1 ? maxX : minX + i * stepX;
    const res = evaluateVolcanoAtDescriptor(x, input, descriptor);
    const pt = toCurvePoint(x, res);
    rawGrid.push(pt);
    if (pt.negTheoreticalOverpotentialV > rawGrid[bestIdx]!.negTheoreticalOverpotentialV) {
      bestIdx = i;
    }
  }

  // Golden-section search on unimodal concave -η_THEO(x) around bestIdx to pinpoint exact apex
  let left = rawGrid[Math.max(0, bestIdx - 1)]!.descriptorEv;
  let right = rawGrid[Math.min(numPoints - 1, bestIdx + 1)]!.descriptorEv;
  const invPhi = (Math.sqrt(5) - 1) / 2;
  const invPhi2 = (3 - Math.sqrt(5)) / 2;

  let c = left + invPhi2 * (right - left);
  let d = left + invPhi * (right - left);
  let fc = -evaluateVolcanoAtDescriptor(c, input, descriptor).theoreticalOverpotentialV;
  let fd = -evaluateVolcanoAtDescriptor(d, input, descriptor).theoreticalOverpotentialV;

  for (let iter = 0; iter < 60; iter += 1) {
    if (fc >= fd) {
      right = d;
      d = c;
      fd = fc;
      c = left + invPhi2 * (right - left);
      fc = -evaluateVolcanoAtDescriptor(c, input, descriptor).theoreticalOverpotentialV;
    } else {
      left = c;
      c = d;
      fc = fd;
      d = left + invPhi * (right - left);
      fd = -evaluateVolcanoAtDescriptor(d, input, descriptor).theoreticalOverpotentialV;
    }
  }

  const apexX = 0.5 * (left + right);
  const apexAnalysis = evaluateVolcanoAtDescriptor(apexX, input, descriptor);
  const apexPt = toCurvePoint(apexX, apexAnalysis);

  // Merge exact apex point into sorted curve points without duplicate x
  const mergedPoints = [...rawGrid];
  const existingCloseIdx = mergedPoints.findIndex(
    (p) => Math.abs(p.descriptorEv - apexX) <= 1e-8,
  );
  if (existingCloseIdx >= 0) {
    mergedPoints[existingCloseIdx] = apexPt;
  } else {
    mergedPoints.push(apexPt);
    mergedPoints.sort((a, b) => a.descriptorEv - b.descriptorEv);
  }

  const leftSample = evaluateVolcanoAtDescriptor(minX, input, descriptor);
  const rightSample = evaluateVolcanoAtDescriptor(maxX, input, descriptor);

  const apex: SabatierVolcanoApex = {
    descriptorEv: apexPt.descriptorEv,
    limitingPotentialVvsRhe: apexPt.limitingPotentialVvsRhe,
    limitingPotentialVvsShe: apexPt.limitingPotentialVvsShe,
    theoreticalOverpotentialV: apexPt.theoreticalOverpotentialV,
    negTheoreticalOverpotentialV: apexPt.negTheoreticalOverpotentialV,
    scalingWallOverpotentialV: apexPt.theoreticalOverpotentialV,
    strongBindingLegEquation: leftSample.pds.equation,
    weakBindingLegEquation: rightSample.pds.equation,
  };

  // Evaluate candidate catalysts
  const defaultPalette = [
    "#2563eb",
    "#059669",
    "#dc2626",
    "#7c3aed",
    "#d97706",
    "#0891b2",
    "#db2777",
  ];
  const candidatePool: ReadonlyArray<VolcanoCatalystCandidate> =
    input.catalysts ??
    (input.includeBenchmarkCatalysts
      ? input.reaction === "HER"
        ? BENCHMARK_HER_CATALYSTS
        : input.reaction === "OER"
          ? BENCHMARK_OER_CATALYSTS
          : input.reaction === "ORR"
            ? BENCHMARK_ORR_CATALYSTS
            : BENCHMARK_CO2RR_CATALYSTS
      : []);

  const prelimCatalysts = candidatePool.map((cat, idx) => {
    const color = cat.color ?? defaultPalette[idx % defaultPalette.length]!;
    let analysis: CheReactionAnalysisResult;
    let descriptorEv: number;

    if (input.reaction === "HER") {
      const gh = cat.deltaGH ?? cat.descriptorEv;
      if (gh === undefined) {
        throw new RangeError(`HER catalyst "${cat.name}" requires deltaGH or descriptorEv.`);
      }
      analysis = analyzeHerChe({
        temperatureK,
        pH: input.pH,
        potentialV: input.potentialV,
        potentialScale: input.potentialScale,
        deltaGH: gh,
        equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
      });
      descriptorEv = analysis.adsorbateFreeEnergiesZeroEv["H*"]!;
    } else if (input.reaction === "OER" || input.reaction === "ORR") {
      if (cat.deltaGOh !== undefined) {
        const fn = input.reaction === "OER" ? analyzeOerChe : analyzeOrrChe;
        analysis = fn({
          temperatureK,
          pH: input.pH,
          potentialV: input.potentialV,
          potentialScale: input.potentialScale,
          deltaGOh: cat.deltaGOh,
          deltaGO: cat.deltaGO,
          deltaGOoh: cat.deltaGOoh,
          oVsOhScaling: input.oVsOhScaling,
          oohVsOhScaling: input.oohVsOhScaling,
          equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
        });
      } else if (cat.descriptorEv !== undefined) {
        analysis = evaluateVolcanoAtDescriptor(cat.descriptorEv, input, descriptor);
      } else {
        throw new RangeError(
          `${input.reaction} catalyst "${cat.name}" requires deltaGOh or descriptorEv.`,
        );
      }
      descriptorEv =
        descriptor === "O*-OH*"
          ? analysis.adsorbateFreeEnergiesZeroEv["O*-OH*"]!
          : analysis.adsorbateFreeEnergiesZeroEv["OH*"]!;
    } else {
      // CO2RR
      if (
        cat.deltaGCo !== undefined ||
        cat.deltaGCooh !== undefined ||
        cat.deltaGHcoo !== undefined
      ) {
        analysis = analyzeCo2rrChe({
          temperatureK,
          pH: input.pH,
          potentialV: input.potentialV,
          potentialScale: input.potentialScale,
          product: input.co2rrProduct,
          pathwayMode: descriptor === "CO*" && cat.deltaGCo !== undefined ? "3step_co" : undefined,
          deltaGCo: cat.deltaGCo,
          deltaGCooh: cat.deltaGCooh,
          deltaGHcoo: cat.deltaGHcoo,
          coohVsCoScaling: input.coohVsCoScaling,
          equilibriumPotentialVvsRhe: input.equilibriumPotentialVvsRhe,
        });
      } else if (cat.descriptorEv !== undefined) {
        analysis = evaluateVolcanoAtDescriptor(cat.descriptorEv, input, descriptor);
      } else {
        throw new RangeError(
          `CO2RR catalyst "${cat.name}" requires deltaGCo, deltaGCooh, deltaGHcoo, or descriptorEv.`,
        );
      }
      descriptorEv =
        cat.descriptorEv ??
        analysis.adsorbateFreeEnergiesZeroEv[descriptor] ??
        Object.values(analysis.adsorbateFreeEnergiesZeroEv)[0]!;
    }

    return {
      id: cat.id,
      name: cat.name,
      color,
      descriptorEv,
      limitingPotentialVvsRhe: analysis.limitingPotentialVvsRhe,
      limitingPotentialVvsShe: analysis.limitingPotentialVvsShe,
      theoreticalOverpotentialV: analysis.theoreticalOverpotentialV,
      negTheoreticalOverpotentialV: -analysis.theoreticalOverpotentialV,
      pdsId: analysis.pds.id,
      pdsEquation: analysis.pds.equation,
      analysis,
    };
  });

  const sortedByActivity = [...prelimCatalysts].sort(
    (a, b) => a.theoreticalOverpotentialV - b.theoreticalOverpotentialV,
  );
  const rankMap = new Map(sortedByActivity.map((c, idx) => [c.id, idx + 1]));

  const catalysts: EvaluatedVolcanoCatalyst[] = prelimCatalysts.map((c) => ({
    ...c,
    rank: rankMap.get(c.id) ?? 1,
  }));

  return {
    reaction: input.reaction,
    polarity: apexAnalysis.polarity,
    descriptor,
    descriptorAxisLabel: formatDescriptorAxisLabel(descriptor),
    descriptorRangeEv: [minX, maxX],
    temperatureK,
    pH: apexAnalysis.pH,
    equilibriumPotentialVvsRhe: apexAnalysis.equilibriumPotentialVvsRhe,
    equilibriumPotentialVvsShe: apexAnalysis.equilibriumPotentialVvsShe,
    curvePoints: mergedPoints,
    apex,
    catalysts,
    bestCatalystId: sortedByActivity[0]?.id ?? null,
  };
}

// ============================================================================
// 4. Standalone Sabatier Volcano <svg> Renderer
// ============================================================================

export type VolcanoYAxisMetric = "neg_overpotential" | "limiting_potential";

export interface VolcanoSvgRenderOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly subtitle?: string;
  /**
   * Vertical axis quantity:
   * - `"neg_overpotential"` (default): plots `−η_THEO (V)`, yielding an upward-pointing volcano `^`
   *   peaking toward `0.00 V` for every reaction (`HER`, `OER`, `ORR`, `CO2RR`).
   * - `"limiting_potential"`: plots `U_L (V vs RHE)` directly (inverted Y-axis for anodic `OER` so apex stays upward).
   */
  readonly yAxisMetric?: VolcanoYAxisMetric;
  readonly showScalingWallLine?: boolean;
  readonly showIdealThermodynamicLine?: boolean;
  readonly showRegimeLabels?: boolean;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSvgColor(raw: string | undefined, fallback = "#2563eb"): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (
    /^(#[0-9a-fA-F]{3,8}|rgba?\([^()<>"']+\)|hsla?\([^()<>"']+\)|[a-zA-Z]{3,24})$/.test(
      trimmed,
    )
  ) {
    return trimmed;
  }
  return fallback;
}

function chooseNiceTickStep(rawRange: number, targetTicks = 6): number {
  const safeRange = Math.max(rawRange, 0.05);
  const rough = safeRange / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm <= 1.2) return 1 * mag;
  if (norm <= 2.2) return 2 * mag;
  if (norm <= 2.8) return 2.5 * mag;
  if (norm <= 6.0) return 5 * mag;
  return 10 * mag;
}

function formatTickNumber(val: number): string {
  const clean = Math.abs(val) < 1e-9 ? 0 : val;
  return Number(clean.toFixed(3)).toString();
}

function isSabatierVolcanoResult(
  arg: SabatierVolcanoResult | BuildSabatierVolcanoInput,
): arg is SabatierVolcanoResult {
  return "curvePoints" in arg && "apex" in arg;
}

/**
 * Renders a publication-grade standalone `<svg>` Sabatier Volcano diagram with
 * shaded volcano tent, strong/weak-binding limiting-step legs, Sabatier apex marker,
 * ideal thermodynamic & scaling-wall dashed reference lines, and collision-aware catalyst labels.
 */
export function renderCheSabatierVolcanoSvg(
  volcanoOrInput: SabatierVolcanoResult | BuildSabatierVolcanoInput,
  options: VolcanoSvgRenderOptions = {},
): string {
  const volcano = isSabatierVolcanoResult(volcanoOrInput)
    ? volcanoOrInput
    : buildSabatierVolcano(volcanoOrInput);

  const width = options.width && options.width >= 360 ? Math.round(options.width) : 760;
  const height = options.height && options.height >= 260 ? Math.round(options.height) : 440;
  const yMetric: VolcanoYAxisMetric = options.yAxisMetric ?? "neg_overpotential";
  const invertAnodicLimitingPotential =
    yMetric === "limiting_potential" && volcano.polarity === "anodic";

  const getRawY = (pt: {
    negTheoreticalOverpotentialV: number;
    limitingPotentialVvsRhe: number;
  }): number =>
    yMetric === "neg_overpotential"
      ? pt.negTheoreticalOverpotentialV
      : pt.limitingPotentialVvsRhe;

  const idealRawY =
    yMetric === "neg_overpotential" ? 0 : volcano.equilibriumPotentialVvsRhe;

  const title =
    options.title ?? `${volcano.reaction} CHE Sabatier Volcano (${volcano.descriptor})`;
  const subtitle =
    options.subtitle ??
    `T = ${volcano.temperatureK.toFixed(2)} K, pH = ${volcano.pH.toFixed(1)}, U_eq = ${volcano.equilibriumPotentialVvsRhe.toFixed(3)} V vs RHE | Apex: ${volcano.descriptor} = ${volcano.apex.descriptorEv.toFixed(2)} eV (U_L = ${volcano.apex.limitingPotentialVvsRhe.toFixed(2)} V, η_THEO = ${volcano.apex.theoreticalOverpotentialV.toFixed(2)} V)`;

  const yAxisLabel =
    yMetric === "neg_overpotential"
      ? "Theoretical Activity −η_THEO (V)"
      : "Limiting Potential U_L (V vs RHE)";

  const plotLeft = 82;
  const plotRight = width - 34;
  const plotTop = 74;
  const plotBottom = height - 68;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  const [xMinRaw, xMaxRaw] = volcano.descriptorRangeEv;
  const xTickStep = chooseNiceTickStep(xMaxRaw - xMinRaw, 7);
  const xMin = Math.min(xMinRaw, Math.floor((xMinRaw + 1e-9) / xTickStep) * xTickStep);
  const xMax = Math.max(xMaxRaw, Math.ceil((xMaxRaw - 1e-9) / xTickStep) * xTickStep);
  const safeXSpan = Math.max(1e-6, xMax - xMin);

  const allYValues = [
    ...volcano.curvePoints.map(getRawY),
    ...volcano.catalysts.map(getRawY),
  ];
  if (options.showIdealThermodynamicLine !== false) {
    allYValues.push(idealRawY);
  }

  const rawYMin = Math.min(...allYValues);
  const rawYMax = Math.max(...allYValues);
  const ySpanBase = Math.max(0.25, rawYMax - rawYMin);
  const yPad = ySpanBase * 0.14;
  const yTickStep = chooseNiceTickStep(ySpanBase + 2 * yPad, 6);
  const yMin = Math.floor((rawYMin - yPad) / yTickStep) * yTickStep;
  const yMax = Math.ceil((rawYMax + yPad) / yTickStep) * yTickStep;
  const safeYSpan = Math.max(yTickStep, yMax - yMin);

  const xToPx = (x: number): number =>
    Number((plotLeft + ((x - xMin) / safeXSpan) * plotWidth).toFixed(2));

  const yToPx = (y: number): number => {
    const frac = (y - yMin) / safeYSpan;
    const py = invertAnodicLimitingPotential
      ? plotTop + frac * plotHeight
      : plotBottom - frac * plotHeight;
    return Number(py.toFixed(2));
  };

  // Grid & Axis Ticks
  const gridSvg: string[] = [];
  for (let xv = xMin; xv <= xMax + xTickStep * 1e-6; xv += xTickStep) {
    if (xv < xMin - 1e-6 || xv > xMax + 1e-6) continue;
    const px = xToPx(xv);
    gridSvg.push(
      `    <line x1="${px}" y1="${plotTop}" x2="${px}" y2="${plotBottom}" stroke="#f1f5f9" stroke-width="1" />`,
      `    <line class="volcano-x-tick" x1="${px}" y1="${plotBottom}" x2="${px}" y2="${plotBottom + 5}" stroke="#475569" stroke-width="1.2" />`,
      `    <text x="${px}" y="${plotBottom + 18}" text-anchor="middle" font-size="10.5" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(formatTickNumber(xv))}</text>`,
    );
  }

  for (let yv = yMin; yv <= yMax + yTickStep * 1e-6; yv += yTickStep) {
    const py = yToPx(yv);
    gridSvg.push(
      `    <line x1="${plotLeft}" y1="${py}" x2="${plotRight}" y2="${py}" stroke="#e2e8f0" stroke-width="1" />`,
      `    <line class="volcano-y-tick" x1="${plotLeft - 5}" y1="${py}" x2="${plotLeft}" y2="${py}" stroke="#475569" stroke-width="1.2" />`,
      `    <text x="${plotLeft - 9}" y="${(py + 3.8).toFixed(2)}" text-anchor="end" font-size="10.5" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(formatTickNumber(yv))}</text>`,
    );
  }

  // Reference Lines: Ideal Thermodynamic Ceiling & Scaling Wall
  const referenceSvg: string[] = [];
  if (options.showIdealThermodynamicLine !== false) {
    const idealPy = yToPx(idealRawY);
    if (idealPy >= plotTop - 2 && idealPy <= plotBottom + 2) {
      referenceSvg.push(
        `    <line class="volcano-ideal-limit" data-role="thermodynamic-ideal-line" x1="${plotLeft}" y1="${idealPy}" x2="${plotRight}" y2="${idealPy}" stroke="#0f766e" stroke-width="1.4" stroke-dasharray="6 4" />`,
        `    <text x="${plotRight - 6}" y="${Math.max(plotTop + 12, idealPy - 5).toFixed(2)}" text-anchor="end" font-size="10" font-weight="600" fill="#0f766e" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Thermodynamic Ideal (η = 0.00 V)</text>`,
      );
    }
  }

  if (
    options.showScalingWallLine !== false &&
    volcano.apex.scalingWallOverpotentialV > 0.02
  ) {
    const wallRawY = getRawY(volcano.apex);
    const wallPy = yToPx(wallRawY);
    referenceSvg.push(
      `    <line class="volcano-scaling-wall" data-role="scaling-wall-line" x1="${plotLeft}" y1="${wallPy}" x2="${plotRight}" y2="${wallPy}" stroke="#d97706" stroke-width="1.25" stroke-dasharray="4 3" />`,
      `    <text x="${plotLeft + 8}" y="${Math.max(plotTop + 12, wallPy - 5).toFixed(2)}" text-anchor="start" font-size="10" font-weight="600" fill="#b45309" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Scaling Wall (η_min = ${volcano.apex.scalingWallOverpotentialV.toFixed(2)} V)</text>`,
    );
  }

  // Sabatier Volcano Polyline & Shaded Area
  const curveCoords = volcano.curvePoints.map((pt) => ({
    px: xToPx(pt.descriptorEv),
    py: yToPx(getRawY(pt)),
  }));

  const curvePathD = curveCoords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.px} ${c.py}`)
    .join(" ");

  const firstCoord = curveCoords[0]!;
  const lastCoord = curveCoords[curveCoords.length - 1]!;
  const areaPathD = `${curvePathD} L ${lastCoord.px} ${plotBottom} L ${firstCoord.px} ${plotBottom} Z`;

  const apexPx = xToPx(volcano.apex.descriptorEv);
  const apexPy = yToPx(getRawY(volcano.apex));

  // Strong-binding / Weak-binding regime annotations
  const regimeSvg: string[] = [];
  if (options.showRegimeLabels !== false) {
    regimeSvg.push(
      `    <text class="volcano-regime-label" x="${plotLeft + 10}" y="${plotBottom - 10}" text-anchor="start" font-size="10" fill="#64748b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Strong Binding: ${escapeXml(volcano.apex.strongBindingLegEquation)}</text>`,
      `    <text class="volcano-regime-label" x="${plotRight - 10}" y="${plotBottom - 10}" text-anchor="end" font-size="10" fill="#64748b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Weak Binding: ${escapeXml(volcano.apex.weakBindingLegEquation)}</text>`,
    );
  }

  // Catalyst scatter markers with collision-aware label placement
  const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const catalystSvg: string[] = [];

  for (const cat of volcano.catalysts) {
    const cx = xToPx(cat.descriptorEv);
    const cy = yToPx(getRawY(cat));
    const color = sanitizeSvgColor(cat.color, "#2563eb");
    const labelText = `${cat.name} (η=${cat.theoreticalOverpotentialV.toFixed(2)}V)`;
    const approxHalfW = Math.max(26, labelText.length * 3.1);
    const candidateOffsets: ReadonlyArray<{ dx: number; dy: number; anchor: string }> = [
      { dx: 0, dy: -11, anchor: "middle" },
      { dx: 9, dy: 4, anchor: "start" },
      { dx: -9, dy: 4, anchor: "end" },
      { dx: 0, dy: 16, anchor: "middle" },
      { dx: 9, dy: -10, anchor: "start" },
      { dx: -9, dy: -10, anchor: "end" },
    ];

    let chosen = candidateOffsets[0]!;
    for (const cand of candidateOffsets) {
      const lx = cx + cand.dx;
      const ly = cy + cand.dy;
      const boxX1 =
        cand.anchor === "start"
          ? lx
          : cand.anchor === "end"
            ? lx - 2 * approxHalfW
            : lx - approxHalfW;
      const boxX2 = boxX1 + 2 * approxHalfW;
      const boxY1 = ly - 10;
      const boxY2 = ly + 3;

      const outOfBounds =
        boxX1 < plotLeft + 2 ||
        boxX2 > plotRight - 2 ||
        boxY1 < plotTop + 2 ||
        boxY2 > plotBottom - 16;

      const collides = placedBoxes.some(
        (b) => !(boxX2 < b.x1 || boxX1 > b.x2 || boxY2 < b.y1 || boxY1 > b.y2),
      );

      if (!outOfBounds && !collides) {
        chosen = cand;
        placedBoxes.push({ x1: boxX1, y1: boxY1, x2: boxX2, y2: boxY2 });
        break;
      }
    }

    const labelX = Number((cx + chosen.dx).toFixed(2));
    const labelY = Number((cy + chosen.dy).toFixed(2));

    catalystSvg.push(
      `    <g class="volcano-catalyst-point" data-catalyst="${escapeXml(cat.id)}" data-rank="${cat.rank}">`,
      `      <circle cx="${cx}" cy="${cy}" r="4.8" fill="${color}" stroke="#ffffff" stroke-width="1.6" />`,
      `      <text class="volcano-catalyst-label" x="${labelX}" y="${labelY}" text-anchor="${chosen.anchor}" font-size="10.2" font-weight="600" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(labelText)}</text>`,
      `    </g>`,
    );
  }

  const axisCenterY = Number(((plotTop + plotBottom) / 2).toFixed(2));
  const axisCenterX = Number(((plotLeft + plotRight) / 2).toFixed(2));

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <defs>`,
    `    <linearGradient id="che-volcano-grad" x1="0" y1="0" x2="0" y2="1">`,
    `      <stop offset="0%" stop-color="#2563eb" stop-opacity="0.22" />`,
    `      <stop offset="100%" stop-color="#2563eb" stop-opacity="0.02" />`,
    `    </linearGradient>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="8" />`,
    `  <text x="${plotLeft}" y="28" font-size="15.5" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(title)}</text>`,
    `  <text x="${plotLeft}" y="47" font-size="11" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(subtitle)}</text>`,
    `  <g data-role="volcano-grid-ticks">`,
    ...gridSvg,
    `  </g>`,
    `  <rect x="${plotLeft}" y="${plotTop}" width="${plotWidth}" height="${plotHeight}" fill="none" stroke="#cbd5e1" stroke-width="1.2" />`,
    `  <g data-role="volcano-reference-lines">`,
    ...referenceSvg,
    `  </g>`,
    `  <path class="volcano-area" d="${areaPathD}" fill="url(#che-volcano-grad)" />`,
    `  <line class="volcano-apex-guideline" x1="${apexPx}" y1="${apexPy}" x2="${apexPx}" y2="${plotBottom}" stroke="#1d4ed8" stroke-width="1.1" stroke-dasharray="3 3" opacity="0.7" />`,
    `  <path class="volcano-curve" data-reaction="${escapeXml(volcano.reaction)}" d="${curvePathD}" fill="none" stroke="#1d4ed8" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />`,
    `  <g class="volcano-apex-marker" data-role="sabatier-apex">`,
    `    <polygon points="${apexPx},${(apexPy - 6).toFixed(2)} ${(apexPx + 5.5).toFixed(2)},${apexPy} ${apexPx},${(apexPy + 6).toFixed(2)} ${(apexPx - 5.5).toFixed(2)},${apexPy}" fill="#f59e0b" stroke="#78350f" stroke-width="1.4" />`,
    `  </g>`,
    `  <g data-role="volcano-regime-annotations">`,
    ...regimeSvg,
    `  </g>`,
    `  <g data-role="volcano-catalysts">`,
    ...catalystSvg,
    `  </g>`,
    `  <text x="${axisCenterX}" y="${height - 18}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(volcano.descriptorAxisLabel)}</text>`,
    `  <text transform="translate(22 ${axisCenterY}) rotate(-90)" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(yAxisLabel)}</text>`,
    `</svg>`,
  ].join("\n");
}
