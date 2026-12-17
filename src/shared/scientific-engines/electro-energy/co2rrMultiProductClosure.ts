/**
 * Multi-Product CO2RR / NO3RR Gas + Liquid Faradaic Efficiency & Energy Efficiency Closure Engine
 *
 * Pure deterministic electrocatalysis calculator for:
 * 1. Online gas chromatography (GC) Faradaic efficiency (FE_i%) from molar or volumetric
 *    outlet gas flow rate (sccm / mL min^-1 at configurable STP/ambient T, P) and peak
 *    concentrations (ppm, vol/mol%, mole fraction, or raw peak area + linear calibration)
 *    across H2, CO, CH4, C2H4, C2H6, N2, N2O, and custom gas products.
 * 2. Accumulative liquid-phase Faradaic efficiency (FE_i%) from NMR / HPLC / IC / UV-Vis
 *    quantification (M, mM, uM, mg/L, or direct moles) across formate, ethanol (EtOH),
 *    acetate, methanol, n-propanol, ammonia (NH3), nitrite (NO2-), hydroxylamine, urea,
 *    and custom liquid products — including optional anolyte AEM-crossover recovery and
 *    background blank subtraction.
 * 3. Partial current densities j_i (mA cm^-2), molar/areal/mass production rates,
 *    C1 vs C2+ selectivity split, total sum(FE) charge-balance closure audit, carbon
 *    single-pass conversion efficiency (SPCE%) & carbonate-loss mass balance, and
 *    NO3RR nitrate-to-ammonia conversion & N-mass-balance closure.
 * 4. Half-cell cathodic energy efficiency (EE_half%, raw and iR-compensated) and
 *    2-electrode full-cell energy efficiency (EE_full%, terminal and iR-free) plus
 *    specific electrical energy consumption (kWh kg^-1).
 */

export const FARADAY_CONSTANT = 96485.33212; // C mol^-1 (SI exact definition truncated to 10 sig figs)
export const GAS_CONSTANT_R = 8.314462618; // J mol^-1 K^-1
export const STANDARD_ATM_PA = 101325; // Pa
export const STANDARD_BAR_PA = 100000; // Pa
export const STANDARD_TEMP_298K = 298.15; // K (25 degC)
export const STANDARD_TEMP_273K = 273.15; // K (0 degC)
export const DEFAULT_OER_EQUILIBRIUM_V_RHE = 1.229; // V vs RHE at 298.15 K (2 H2O -> O2 + 4 H+ + 4 e-)

export type ProductPhase = 'gas' | 'liquid';

export type ProductCategory =
  | 'HER'
  | 'CO2RR_C1'
  | 'CO2RR_C2_PLUS'
  | 'NO3RR'
  | 'CN_COUPLING'
  | 'CUSTOM';

export type GasFlowReferenceStandard =
  | 'AMBIENT_298K_1ATM'
  | 'TRADITIONAL_STP_273K_1ATM'
  | 'IUPAC_STP_273K_1BAR'
  | 'SATP_298K_1BAR';

export type FaradaicClosureStatus = 'closed' | 'under_closed' | 'over_closed';

export interface ElectrocatalyticProductSpec {
  readonly canonicalId: string;
  readonly name: string;
  readonly formula: string;
  readonly defaultPhase: ProductPhase;
  readonly electronsTransferred: number;
  readonly carbonAtoms: number;
  readonly nitrogenAtoms: number;
  readonly molarMassGPerMol: number;
  /** Standard equilibrium reduction potential E^0 (V vs RHE at 298.15 K). */
  readonly equilibriumPotentialV_RHE: number;
  readonly category: ProductCategory;
  readonly aliases: readonly string[];
}

/**
 * Curated thermodynamic & stoichiometric catalog for CO2RR, HER, NO3RR, and C-N coupling products.
 * Standard potentials E^0 (V vs RHE at 298.15 K) follow NIST deltaG_f^0 / Nitopi et al. (Chem. Rev. 2019)
 * and standard NO3RR electrocatalysis conventions.
 */
export const ELECTROCATALYTIC_PRODUCT_CATALOG: Readonly<Record<string, ElectrocatalyticProductSpec>> = {
  H2: {
    canonicalId: 'H2',
    name: 'Hydrogen',
    formula: 'H2',
    defaultPhase: 'gas',
    electronsTransferred: 2,
    carbonAtoms: 0,
    nitrogenAtoms: 0,
    molarMassGPerMol: 2.01588,
    equilibriumPotentialV_RHE: 0.0,
    category: 'HER',
    aliases: ['h2', 'hydrogen', 'dihydrogen'],
  },
  CO: {
    canonicalId: 'CO',
    name: 'Carbon monoxide',
    formula: 'CO',
    defaultPhase: 'gas',
    electronsTransferred: 2,
    carbonAtoms: 1,
    nitrogenAtoms: 0,
    molarMassGPerMol: 28.0101,
    equilibriumPotentialV_RHE: -0.106,
    category: 'CO2RR_C1',
    aliases: ['co', 'carbon monoxide', 'carbon_monoxide'],
  },
  CH4: {
    canonicalId: 'CH4',
    name: 'Methane',
    formula: 'CH4',
    defaultPhase: 'gas',
    electronsTransferred: 8,
    carbonAtoms: 1,
    nitrogenAtoms: 0,
    molarMassGPerMol: 16.0425,
    equilibriumPotentialV_RHE: 0.169,
    category: 'CO2RR_C1',
    aliases: ['ch4', 'methane'],
  },
  C2H4: {
    canonicalId: 'C2H4',
    name: 'Ethylene',
    formula: 'C2H4',
    defaultPhase: 'gas',
    electronsTransferred: 12,
    carbonAtoms: 2,
    nitrogenAtoms: 0,
    molarMassGPerMol: 28.0532,
    equilibriumPotentialV_RHE: 0.079,
    category: 'CO2RR_C2_PLUS',
    aliases: ['c2h4', 'ethylene', 'ethene'],
  },
  C2H6: {
    canonicalId: 'C2H6',
    name: 'Ethane',
    formula: 'C2H6',
    defaultPhase: 'gas',
    electronsTransferred: 14,
    carbonAtoms: 2,
    nitrogenAtoms: 0,
    molarMassGPerMol: 30.069,
    equilibriumPotentialV_RHE: 0.143,
    category: 'CO2RR_C2_PLUS',
    aliases: ['c2h6', 'ethane'],
  },
  formate: {
    canonicalId: 'formate',
    name: 'Formate / Formic acid',
    formula: 'HCOOH',
    defaultPhase: 'liquid',
    electronsTransferred: 2,
    carbonAtoms: 1,
    nitrogenAtoms: 0,
    molarMassGPerMol: 46.0254,
    equilibriumPotentialV_RHE: -0.171,
    category: 'CO2RR_C1',
    aliases: ['formate', 'hcoo-', 'hcooh', 'formic acid', 'formic_acid'],
  },
  MeOH: {
    canonicalId: 'MeOH',
    name: 'Methanol',
    formula: 'CH3OH',
    defaultPhase: 'liquid',
    electronsTransferred: 6,
    carbonAtoms: 1,
    nitrogenAtoms: 0,
    molarMassGPerMol: 32.0419,
    equilibriumPotentialV_RHE: 0.016,
    category: 'CO2RR_C1',
    aliases: ['meoh', 'methanol', 'ch3oh'],
  },
  EtOH: {
    canonicalId: 'EtOH',
    name: 'Ethanol',
    formula: 'C2H5OH',
    defaultPhase: 'liquid',
    electronsTransferred: 12,
    carbonAtoms: 2,
    nitrogenAtoms: 0,
    molarMassGPerMol: 46.0684,
    equilibriumPotentialV_RHE: 0.084,
    category: 'CO2RR_C2_PLUS',
    aliases: ['etoh', 'ethanol', 'c2h5oh', 'ch3ch2oh'],
  },
  acetate: {
    canonicalId: 'acetate',
    name: 'Acetate / Acetic acid',
    formula: 'CH3COOH',
    defaultPhase: 'liquid',
    electronsTransferred: 8,
    carbonAtoms: 2,
    nitrogenAtoms: 0,
    molarMassGPerMol: 60.052,
    equilibriumPotentialV_RHE: 0.098,
    category: 'CO2RR_C2_PLUS',
    aliases: ['acetate', 'ch3coo-', 'ch3cooh', 'acetic acid', 'acetic_acid', 'oac-'],
  },
  'n-PrOH': {
    canonicalId: 'n-PrOH',
    name: '1-Propanol',
    formula: 'C3H7OH',
    defaultPhase: 'liquid',
    electronsTransferred: 18,
    carbonAtoms: 3,
    nitrogenAtoms: 0,
    molarMassGPerMol: 60.095,
    equilibriumPotentialV_RHE: 0.1,
    category: 'CO2RR_C2_PLUS',
    aliases: ['n-proh', 'proh', '1-propanol', 'n-propanol', 'propanol', 'c3h7oh'],
  },
  acetaldehyde: {
    canonicalId: 'acetaldehyde',
    name: 'Acetaldehyde',
    formula: 'CH3CHO',
    defaultPhase: 'liquid',
    electronsTransferred: 10,
    carbonAtoms: 2,
    nitrogenAtoms: 0,
    molarMassGPerMol: 44.0526,
    equilibriumPotentialV_RHE: 0.052,
    category: 'CO2RR_C2_PLUS',
    aliases: ['acetaldehyde', 'ch3cho', 'ethanal'],
  },
  NH3: {
    canonicalId: 'NH3',
    name: 'Ammonia (from NO3-)',
    formula: 'NH3',
    defaultPhase: 'liquid',
    electronsTransferred: 8,
    carbonAtoms: 0,
    nitrogenAtoms: 1,
    molarMassGPerMol: 17.0305,
    equilibriumPotentialV_RHE: 0.69,
    category: 'NO3RR',
    aliases: ['nh3', 'ammonia', 'nh4+', 'ammonium'],
  },
  'NO2-': {
    canonicalId: 'NO2-',
    name: 'Nitrite (from NO3-)',
    formula: 'NO2-',
    defaultPhase: 'liquid',
    electronsTransferred: 2,
    carbonAtoms: 0,
    nitrogenAtoms: 1,
    molarMassGPerMol: 46.0055,
    equilibriumPotentialV_RHE: 0.835,
    category: 'NO3RR',
    aliases: ['no2-', 'nitrite', 'hno2'],
  },
  NH2OH: {
    canonicalId: 'NH2OH',
    name: 'Hydroxylamine (from NO3-)',
    formula: 'NH2OH',
    defaultPhase: 'liquid',
    electronsTransferred: 6,
    carbonAtoms: 0,
    nitrogenAtoms: 1,
    molarMassGPerMol: 33.0299,
    equilibriumPotentialV_RHE: 0.73,
    category: 'NO3RR',
    aliases: ['nh2oh', 'hydroxylamine'],
  },
  N2: {
    canonicalId: 'N2',
    name: 'Dinitrogen (from NO3-)',
    formula: 'N2',
    defaultPhase: 'gas',
    electronsTransferred: 10,
    carbonAtoms: 0,
    nitrogenAtoms: 2,
    molarMassGPerMol: 28.0134,
    equilibriumPotentialV_RHE: 1.246,
    category: 'NO3RR',
    aliases: ['n2', 'nitrogen', 'dinitrogen'],
  },
  N2O: {
    canonicalId: 'N2O',
    name: 'Nitrous oxide (from NO3-)',
    formula: 'N2O',
    defaultPhase: 'gas',
    electronsTransferred: 8,
    carbonAtoms: 0,
    nitrogenAtoms: 2,
    molarMassGPerMol: 44.0128,
    equilibriumPotentialV_RHE: 1.116,
    category: 'NO3RR',
    aliases: ['n2o', 'nitrous oxide', 'nitrous_oxide'],
  },
  urea: {
    canonicalId: 'urea',
    name: 'Urea (CO2 + 2 NO3- coupling)',
    formula: 'CO(NH2)2',
    defaultPhase: 'liquid',
    electronsTransferred: 16,
    carbonAtoms: 1,
    nitrogenAtoms: 2,
    molarMassGPerMol: 60.0553,
    equilibriumPotentialV_RHE: 0.48,
    category: 'CN_COUPLING',
    aliases: ['urea', 'co(nh2)2', 'ch4n2o'],
  },
};

export interface ProductSpecOverrides {
  name?: string;
  formula?: string;
  electronsTransferred?: number;
  carbonAtoms?: number;
  nitrogenAtoms?: number;
  molarMassGPerMol?: number;
  equilibriumPotentialV_RHE?: number;
  category?: ProductCategory;
}

const ALIAS_LOOKUP: ReadonlyMap<string, ElectrocatalyticProductSpec> = (() => {
  const map = new Map<string, ElectrocatalyticProductSpec>();
  for (const spec of Object.values(ELECTROCATALYTIC_PRODUCT_CATALOG)) {
    map.set(spec.canonicalId.toLowerCase(), spec);
    for (const alias of spec.aliases) {
      map.set(alias.trim().toLowerCase(), spec);
    }
  }
  return map;
})();

function assertFiniteNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number (received ${String(value)}).`);
  }
}

function assertPositiveNumber(value: number, label: string): void {
  assertFiniteNumber(value, label);
  if (value <= 0) {
    throw new Error(`${label} must be > 0 (received ${value}).`);
  }
}

function assertNonNegativeNumber(value: number, label: string): void {
  assertFiniteNumber(value, label);
  if (value < 0) {
    throw new Error(`${label} must be >= 0 (received ${value}).`);
  }
}

/**
 * Resolves a built-in product name/alias or constructs a custom product specification when
 * `electronsTransferred` is explicitly provided in `overrides`.
 */
export function resolveProductSpec(
  productIdentifier: string,
  phase: ProductPhase,
  overrides?: ProductSpecOverrides,
): ElectrocatalyticProductSpec {
  const trimmed = productIdentifier.trim();
  if (!trimmed) {
    throw new Error('Product identifier must be a non-empty string.');
  }
  const base = ALIAS_LOOKUP.get(trimmed.toLowerCase());
  if (!base && (!overrides || overrides.electronsTransferred === undefined)) {
    throw new Error(
      `Unknown product "${trimmed}". Provide a built-in CO2RR/NO3RR species (e.g., H2, CO, CH4, C2H4, formate, EtOH, acetate, NH3) or specify overrides.electronsTransferred.`,
    );
  }

  const electronsTransferred = overrides?.electronsTransferred ?? base!.electronsTransferred;
  assertPositiveNumber(electronsTransferred, `electronsTransferred for ${trimmed}`);

  const carbonAtoms = overrides?.carbonAtoms ?? base?.carbonAtoms ?? 0;
  const nitrogenAtoms = overrides?.nitrogenAtoms ?? base?.nitrogenAtoms ?? 0;
  assertNonNegativeNumber(carbonAtoms, `carbonAtoms for ${trimmed}`);
  assertNonNegativeNumber(nitrogenAtoms, `nitrogenAtoms for ${trimmed}`);

  const molarMassGPerMol = overrides?.molarMassGPerMol ?? base?.molarMassGPerMol ?? 0;
  assertNonNegativeNumber(molarMassGPerMol, `molarMassGPerMol for ${trimmed}`);

  const equilibriumPotentialV_RHE =
    overrides?.equilibriumPotentialV_RHE ?? base?.equilibriumPotentialV_RHE ?? 0;
  assertFiniteNumber(equilibriumPotentialV_RHE, `equilibriumPotentialV_RHE for ${trimmed}`);

  let inferredCategory: ProductCategory = overrides?.category ?? base?.category ?? 'CUSTOM';
  if (!base && !overrides?.category) {
    if (carbonAtoms > 0 && nitrogenAtoms > 0) {
      inferredCategory = 'CN_COUPLING';
    } else if (carbonAtoms >= 2) {
      inferredCategory = 'CO2RR_C2_PLUS';
    } else if (carbonAtoms === 1) {
      inferredCategory = 'CO2RR_C1';
    } else if (nitrogenAtoms >= 1) {
      inferredCategory = 'NO3RR';
    }
  }

  return {
    canonicalId: base?.canonicalId ?? trimmed,
    name: overrides?.name ?? base?.name ?? trimmed,
    formula: overrides?.formula ?? base?.formula ?? trimmed,
    defaultPhase: base?.defaultPhase ?? phase,
    electronsTransferred,
    carbonAtoms,
    nitrogenAtoms,
    molarMassGPerMol,
    equilibriumPotentialV_RHE,
    category: inferredCategory,
    aliases: base?.aliases ?? [trimmed.toLowerCase()],
  };
}

export interface GasFlowSpecification {
  /** Direct molar outlet gas flow rate (mol s^-1). Overrides volumetric conversion if provided. */
  molarFlowRateMolPerS?: number;
  /** Outlet volumetric gas flow rate in mL min^-1 (or sccm when paired with a reference standard). */
  volumetricFlowMlPerMin?: number;
  /** Alias for `volumetricFlowMlPerMin` (standard cubic centimeters per minute). */
  sccm?: number;
  /** Reference T & P standard for volumetric/sccm conversion. Defaults to AMBIENT_298K_1ATM unless temperatureK/pressurePa are set. */
  referenceStandard?: GasFlowReferenceStandard;
  /** Gas temperature (K) at the flowmeter/MFC reference state. Overrides referenceStandard temperature. */
  temperatureK?: number;
  /** Gas absolute pressure (Pa) at the flowmeter/MFC reference state. Overrides referenceStandard pressure. */
  pressurePa?: number;
  /** Optional inlet CO2 molar flow rate (mol s^-1) for single-pass conversion (SPCE%) & carbon mass balance. */
  inletCo2MolarFlowMolPerS?: number;
  /** Optional inlet CO2 volumetric flow rate (mL min^-1 / sccm, converted using the same reference T & P). */
  inletCo2FlowMlPerMin?: number;
  /** Optional mole fraction of CO2 in the inlet gas feed (0..1, default 1.0 for pure CO2). */
  inletCo2MoleFraction?: number;
  /** Optional unreacted CO2 concentration at outlet in vol/mol% (0..100) for full carbon mass-balance closure. */
  outletCo2ConcentrationPercent?: number;
  /** Optional unreacted CO2 concentration at outlet in ppm (0..1e6) for full carbon mass-balance closure. */
  outletCo2ConcentrationPpm?: number;
}

function getReferenceTempAndPressure(spec: GasFlowSpecification): {
  temperatureK: number;
  pressurePa: number;
} {
  let defaultTempK = STANDARD_TEMP_298K;
  let defaultPressPa = STANDARD_ATM_PA;

  switch (spec.referenceStandard) {
    case 'TRADITIONAL_STP_273K_1ATM':
      defaultTempK = STANDARD_TEMP_273K;
      defaultPressPa = STANDARD_ATM_PA;
      break;
    case 'IUPAC_STP_273K_1BAR':
      defaultTempK = STANDARD_TEMP_273K;
      defaultPressPa = STANDARD_BAR_PA;
      break;
    case 'SATP_298K_1BAR':
      defaultTempK = STANDARD_TEMP_298K;
      defaultPressPa = STANDARD_BAR_PA;
      break;
    case 'AMBIENT_298K_1ATM':
    case undefined:
      defaultTempK = STANDARD_TEMP_298K;
      defaultPressPa = STANDARD_ATM_PA;
      break;
  }

  const temperatureK = spec.temperatureK ?? defaultTempK;
  const pressurePa = spec.pressurePa ?? defaultPressPa;
  assertPositiveNumber(temperatureK, 'gasFlow.temperatureK');
  assertPositiveNumber(pressurePa, 'gasFlow.pressurePa');
  return { temperatureK, pressurePa };
}

/**
 * Converts volumetric gas flow rate (mL min^-1 or sccm) into molar gas flow rate (mol s^-1)
 * via the ideal gas law n_dot = P * V_dot / (R * T).
 */
export function convertGasFlowToMolarRate(spec: GasFlowSpecification): number {
  if (spec.molarFlowRateMolPerS !== undefined) {
    assertPositiveNumber(spec.molarFlowRateMolPerS, 'gasFlow.molarFlowRateMolPerS');
    return spec.molarFlowRateMolPerS;
  }

  const flowMlPerMin = spec.volumetricFlowMlPerMin ?? spec.sccm;
  if (flowMlPerMin === undefined) {
    throw new Error(
      'Gas flow must specify either molarFlowRateMolPerS or volumetricFlowMlPerMin (or sccm).',
    );
  }
  assertPositiveNumber(flowMlPerMin, 'gasFlow.volumetricFlowMlPerMin');

  const { temperatureK, pressurePa } = getReferenceTempAndPressure(spec);
  const volumetricFlowM3PerS = (flowMlPerMin * 1e-6) / 60;
  return (pressurePa * volumetricFlowM3PerS) / (GAS_CONSTANT_R * temperatureK);
}

export interface GasProductMeasurementInput extends ProductSpecOverrides {
  /** Built-in product identifier/alias ('H2', 'CO', 'CH4', 'C2H4', ...) or custom product name. */
  product: string;
  /** Online GC peak concentration in ppm (umol mol^-1). */
  concentrationPpm?: number;
  /** Online GC peak concentration in mol% / vol% (0..100). */
  concentrationPercent?: number;
  /** Direct gas mole fraction y_i (0..1). */
  moleFraction?: number;
  /** Raw integrated GC peak area, used when calibrationSlopeAreaPerPpm is supplied. */
  peakArea?: number;
  /** Linear GC calibration slope (Area / ppm) such that ppm = (peakArea - intercept) / slope. */
  calibrationSlopeAreaPerPpm?: number;
  /** Linear GC calibration intercept in peak-area units (default 0). */
  calibrationInterceptArea?: number;
}

export interface LiquidProductMeasurementInput extends ProductSpecOverrides {
  /** Built-in product identifier/alias ('formate', 'EtOH', 'acetate', 'NH3', ...) or custom product name. */
  product: string;
  /** Direct net accumulated product amount in moles (mol). */
  molesMol?: number;
  /** Direct net accumulated product amount in micromoles (umol). */
  micromoles?: number;
  /** Catholyte concentration in mol L^-1 (M). */
  concentrationM?: number;
  /** Catholyte concentration in mmol L^-1 (mM). */
  concentrationMm?: number;
  /** Catholyte concentration in umol L^-1 (uM). */
  concentrationUm?: number;
  /** Catholyte mass concentration in mg L^-1 (requires molarMassGPerMol > 0). */
  concentrationMgPerL?: number;
  /** Catholyte volume in mL (overrides shared catholyteVolumeMl if set). */
  electrolyteVolumeMl?: number;
  /** Optional anolyte crossover concentration in mmol L^-1 (mM), e.g., formate/acetate AEM crossover. */
  anolyteConcentrationMm?: number;
  /** Optional anolyte volume in mL (overrides shared anolyteVolumeMl if set). */
  anolyteVolumeMl?: number;
  /** Optional direct anolyte crossover amount in moles (mol). */
  anolyteMolesMol?: number;
  /** Optional pre-electrolysis / open-circuit blank concentration in mM (subtracted from catholyte). */
  blankConcentrationMm?: number;
  /** Optional pre-electrolysis / open-circuit blank concentration in uM (subtracted from catholyte). */
  blankConcentrationUm?: number;
  /** Optional pre-electrolysis / open-circuit blank moles (mol, subtracted from total). */
  blankMolesMol?: number;
}

export interface StandaloneGasFeInput extends GasProductMeasurementInput {
  gasFlow: GasFlowSpecification;
  /** Total electrolysis current in A (positive magnitude or negative cathodic signed value). */
  totalCurrentA?: number;
  /** Total electrolysis current in mA (if totalCurrentA is omitted). */
  totalCurrentMa?: number;
  /** Geometric active electrode area in cm^2 (default 1.0). */
  electrodeAreaCm2?: number;
}

export interface StandaloneGasFeResult {
  productId: string;
  electronsTransferred: number;
  moleFraction: number;
  concentrationPpm: number;
  outletGasMolarFlowMolPerS: number;
  molarProductionRateMolPerS: number;
  arealProductionRateUmolPerCm2PerH: number;
  partialCurrentA: number;
  partialCurrentDensityMaPerCm2: number;
  faradaicEfficiencyPercent: number;
}

function resolveGasMoleFraction(item: GasProductMeasurementInput): number {
  let moleFraction: number | undefined;

  if (item.moleFraction !== undefined) {
    assertNonNegativeNumber(item.moleFraction, `moleFraction for ${item.product}`);
    moleFraction = item.moleFraction;
  } else if (item.concentrationPercent !== undefined) {
    assertNonNegativeNumber(item.concentrationPercent, `concentrationPercent for ${item.product}`);
    moleFraction = item.concentrationPercent * 1e-2;
  } else if (item.concentrationPpm !== undefined) {
    assertNonNegativeNumber(item.concentrationPpm, `concentrationPpm for ${item.product}`);
    moleFraction = item.concentrationPpm * 1e-6;
  } else if (item.peakArea !== undefined) {
    assertNonNegativeNumber(item.peakArea, `peakArea for ${item.product}`);
    if (item.calibrationSlopeAreaPerPpm === undefined) {
      throw new Error(
        `Gas product "${item.product}" provided peakArea without calibrationSlopeAreaPerPpm.`,
      );
    }
    assertPositiveNumber(
      item.calibrationSlopeAreaPerPpm,
      `calibrationSlopeAreaPerPpm for ${item.product}`,
    );
    const intercept = item.calibrationInterceptArea ?? 0;
    assertFiniteNumber(intercept, `calibrationInterceptArea for ${item.product}`);
    const ppm = Math.max(0, (item.peakArea - intercept) / item.calibrationSlopeAreaPerPpm);
    moleFraction = ppm * 1e-6;
  }

  if (moleFraction === undefined) {
    throw new Error(
      `Gas product "${item.product}" must specify concentrationPpm, concentrationPercent, moleFraction, or peakArea + calibrationSlopeAreaPerPpm.`,
    );
  }
  if (moleFraction > 1.0 + 1e-9) {
    throw new Error(
      `Gas product "${item.product}" mole fraction exceeds 1.0 (computed ${moleFraction}).`,
    );
  }
  return Math.min(1.0, moleFraction);
}

function resolveTotalCurrentMagnitudeA(
  totalCurrentA?: number,
  totalCurrentMa?: number,
  fallbackAverageCurrentA?: number,
): number {
  if (totalCurrentA !== undefined) {
    assertFiniteNumber(totalCurrentA, 'totalCurrentA');
    const mag = Math.abs(totalCurrentA);
    assertPositiveNumber(mag, '|totalCurrentA|');
    return mag;
  }
  if (totalCurrentMa !== undefined) {
    assertFiniteNumber(totalCurrentMa, 'totalCurrentMa');
    const mag = Math.abs(totalCurrentMa) * 1e-3;
    assertPositiveNumber(mag, '|totalCurrentMa|');
    return mag;
  }
  if (fallbackAverageCurrentA !== undefined) {
    assertPositiveNumber(fallbackAverageCurrentA, 'averageCurrentA');
    return fallbackAverageCurrentA;
  }
  throw new Error('Must specify totalCurrentA or totalCurrentMa (non-zero).');
}

/**
 * Computes online GC Faradaic efficiency, molar production rate, and partial current density
 * for a single gas-phase product.
 */
export function computeGasProductFaradaicEfficiency(
  input: StandaloneGasFeInput,
): StandaloneGasFeResult {
  const spec = resolveProductSpec(input.product, 'gas', input);
  const absCurrentA = resolveTotalCurrentMagnitudeA(input.totalCurrentA, input.totalCurrentMa);
  const areaCm2 = input.electrodeAreaCm2 ?? 1.0;
  assertPositiveNumber(areaCm2, 'electrodeAreaCm2');

  const outletGasMolarFlowMolPerS = convertGasFlowToMolarRate(input.gasFlow);
  const moleFraction = resolveGasMoleFraction(input);
  const molarProductionRateMolPerS = moleFraction * outletGasMolarFlowMolPerS;
  const partialCurrentA = spec.electronsTransferred * FARADAY_CONSTANT * molarProductionRateMolPerS;
  const partialCurrentDensityMaPerCm2 = (partialCurrentA * 1000) / areaCm2;
  const faradaicEfficiencyPercent = (partialCurrentA / absCurrentA) * 100;
  const arealProductionRateUmolPerCm2PerH = (molarProductionRateMolPerS * 1e6 * 3600) / areaCm2;

  return {
    productId: spec.canonicalId,
    electronsTransferred: spec.electronsTransferred,
    moleFraction,
    concentrationPpm: moleFraction * 1e6,
    outletGasMolarFlowMolPerS,
    molarProductionRateMolPerS,
    arealProductionRateUmolPerCm2PerH,
    partialCurrentA,
    partialCurrentDensityMaPerCm2,
    faradaicEfficiencyPercent,
  };
}

export interface StandaloneLiquidFeInput extends LiquidProductMeasurementInput {
  /** Total integrated charge passed Q (Coulombs). If omitted, computed as |I| * electrolysisDurationS. */
  totalChargeC?: number;
  /** Total electrolysis current in A (used when totalChargeC is omitted, or for partial current density). */
  totalCurrentA?: number;
  /** Total electrolysis current in mA (if totalCurrentA is omitted). */
  totalCurrentMa?: number;
  /** Electrolysis duration in seconds (s). */
  electrolysisDurationS?: number;
  /** Geometric active electrode area in cm^2 (default 1.0). */
  electrodeAreaCm2?: number;
}

export interface StandaloneLiquidFeResult {
  productId: string;
  electronsTransferred: number;
  accumulatedMolesMol: number;
  chargeConsumedC: number;
  totalChargeC: number;
  faradaicEfficiencyPercent: number;
  molarProductionRateMolPerS?: number;
  arealProductionRateUmolPerCm2PerH?: number;
  partialCurrentA?: number;
  partialCurrentDensityMaPerCm2?: number;
}

function resolveLiquidAccumulatedMoles(
  item: LiquidProductMeasurementInput,
  spec: ElectrocatalyticProductSpec,
  sharedCatholyteVolumeMl?: number,
  sharedAnolyteVolumeMl?: number,
): number {
  let catholyteMoles: number | undefined;
  const catholyteVolumeMl = item.electrolyteVolumeMl ?? sharedCatholyteVolumeMl;

  if (item.molesMol !== undefined) {
    assertNonNegativeNumber(item.molesMol, `molesMol for ${item.product}`);
    catholyteMoles = item.molesMol;
  } else if (item.micromoles !== undefined) {
    assertNonNegativeNumber(item.micromoles, `micromoles for ${item.product}`);
    catholyteMoles = item.micromoles * 1e-6;
  } else {
    let molarityMolPerL: number | undefined;
    if (item.concentrationM !== undefined) {
      assertNonNegativeNumber(item.concentrationM, `concentrationM for ${item.product}`);
      molarityMolPerL = item.concentrationM;
    } else if (item.concentrationMm !== undefined) {
      assertNonNegativeNumber(item.concentrationMm, `concentrationMm for ${item.product}`);
      molarityMolPerL = item.concentrationMm * 1e-3;
    } else if (item.concentrationUm !== undefined) {
      assertNonNegativeNumber(item.concentrationUm, `concentrationUm for ${item.product}`);
      molarityMolPerL = item.concentrationUm * 1e-6;
    } else if (item.concentrationMgPerL !== undefined) {
      assertNonNegativeNumber(item.concentrationMgPerL, `concentrationMgPerL for ${item.product}`);
      if (spec.molarMassGPerMol <= 0) {
        throw new Error(
          `Liquid product "${item.product}" uses concentrationMgPerL but molarMassGPerMol is not positive.`,
        );
      }
      molarityMolPerL = (item.concentrationMgPerL * 1e-3) / spec.molarMassGPerMol;
    }

    if (molarityMolPerL !== undefined) {
      if (catholyteVolumeMl === undefined) {
        throw new Error(
          `Liquid product "${item.product}" specified concentration without electrolyteVolumeMl (or catholyteVolumeMl).`,
        );
      }
      assertPositiveNumber(catholyteVolumeMl, `electrolyteVolumeMl for ${item.product}`);
      catholyteMoles = molarityMolPerL * (catholyteVolumeMl * 1e-3);
    }
  }

  if (catholyteMoles === undefined) {
    throw new Error(
      `Liquid product "${item.product}" must specify molesMol, micromoles, or a concentration (concentrationM/Mm/Um/MgPerL) with electrolyteVolumeMl.`,
    );
  }

  // Optional anolyte crossover moles (e.g. formate/acetate crossing AEM)
  let anolyteMoles = 0;
  if (item.anolyteMolesMol !== undefined) {
    assertNonNegativeNumber(item.anolyteMolesMol, `anolyteMolesMol for ${item.product}`);
    anolyteMoles += item.anolyteMolesMol;
  } else if (item.anolyteConcentrationMm !== undefined) {
    assertNonNegativeNumber(
      item.anolyteConcentrationMm,
      `anolyteConcentrationMm for ${item.product}`,
    );
    const anolyteVolMl = item.anolyteVolumeMl ?? sharedAnolyteVolumeMl;
    if (anolyteVolMl === undefined) {
      throw new Error(
        `Liquid product "${item.product}" specified anolyteConcentrationMm without anolyteVolumeMl.`,
      );
    }
    assertPositiveNumber(anolyteVolMl, `anolyteVolumeMl for ${item.product}`);
    anolyteMoles += item.anolyteConcentrationMm * 1e-3 * (anolyteVolMl * 1e-3);
  }

  // Optional blank subtraction
  let blankMoles = 0;
  if (item.blankMolesMol !== undefined) {
    assertNonNegativeNumber(item.blankMolesMol, `blankMolesMol for ${item.product}`);
    blankMoles += item.blankMolesMol;
  } else if (item.blankConcentrationMm !== undefined || item.blankConcentrationUm !== undefined) {
    if (catholyteVolumeMl === undefined) {
      throw new Error(
        `Liquid product "${item.product}" specified blank concentration without electrolyteVolumeMl.`,
      );
    }
    assertPositiveNumber(catholyteVolumeMl, `electrolyteVolumeMl for ${item.product}`);
    const blankMolarity =
      (item.blankConcentrationMm ?? 0) * 1e-3 + (item.blankConcentrationUm ?? 0) * 1e-6;
    assertNonNegativeNumber(blankMolarity, `blankConcentration for ${item.product}`);
    blankMoles += blankMolarity * (catholyteVolumeMl * 1e-3);
  }

  return Math.max(0, catholyteMoles + anolyteMoles - blankMoles);
}

/**
 * Computes accumulative liquid-phase Faradaic efficiency, charge consumed, and time-averaged
 * partial current density for a single liquid product.
 */
export function computeLiquidProductFaradaicEfficiency(
  input: StandaloneLiquidFeInput,
): StandaloneLiquidFeResult {
  const spec = resolveProductSpec(input.product, 'liquid', input);
  const areaCm2 = input.electrodeAreaCm2 ?? 1.0;
  assertPositiveNumber(areaCm2, 'electrodeAreaCm2');

  let durationS = input.electrolysisDurationS;
  if (durationS !== undefined) {
    assertPositiveNumber(durationS, 'electrolysisDurationS');
  }

  const hasExplicitCurrent =
    input.totalCurrentA !== undefined || input.totalCurrentMa !== undefined;
  const explicitCurrentA = hasExplicitCurrent
    ? resolveTotalCurrentMagnitudeA(input.totalCurrentA, input.totalCurrentMa)
    : undefined;

  let totalChargeC = input.totalChargeC;
  if (totalChargeC !== undefined) {
    assertPositiveNumber(totalChargeC, 'totalChargeC');
    if (durationS === undefined && explicitCurrentA !== undefined) {
      durationS = totalChargeC / explicitCurrentA;
    }
  } else {
    if (explicitCurrentA === undefined || durationS === undefined) {
      throw new Error(
        `Liquid product "${input.product}" requires either totalChargeC or (totalCurrentA/Ma + electrolysisDurationS).`,
      );
    }
    totalChargeC = explicitCurrentA * durationS;
  }

  const accumulatedMolesMol = resolveLiquidAccumulatedMoles(input, spec);
  const chargeConsumedC = spec.electronsTransferred * FARADAY_CONSTANT * accumulatedMolesMol;
  const faradaicEfficiencyPercent = (chargeConsumedC / totalChargeC) * 100;

  let molarProductionRateMolPerS: number | undefined;
  let arealProductionRateUmolPerCm2PerH: number | undefined;
  let partialCurrentA: number | undefined;
  let partialCurrentDensityMaPerCm2: number | undefined;

  if (durationS !== undefined) {
    molarProductionRateMolPerS = accumulatedMolesMol / durationS;
    arealProductionRateUmolPerCm2PerH = (molarProductionRateMolPerS * 1e6 * 3600) / areaCm2;
    partialCurrentA = chargeConsumedC / durationS;
    partialCurrentDensityMaPerCm2 = (partialCurrentA * 1000) / areaCm2;
  }

  return {
    productId: spec.canonicalId,
    electronsTransferred: spec.electronsTransferred,
    accumulatedMolesMol,
    chargeConsumedC,
    totalChargeC,
    faradaicEfficiencyPercent,
    molarProductionRateMolPerS,
    arealProductionRateUmolPerCm2PerH,
    partialCurrentA,
    partialCurrentDensityMaPerCm2,
  };
}

export interface NitrateMassBalanceInput {
  /** Initial NO3- inventory in the catholyte before electrolysis (mol). */
  initialNitrateMolesMol: number;
  /** Remaining NO3- inventory in the catholyte after electrolysis (mol). */
  finalNitrateMolesMol?: number;
}

export interface Co2rrMultiProductClosureInput {
  /** Total electrolysis current in A (positive magnitude or negative cathodic signed value). */
  totalCurrentA?: number;
  /** Total electrolysis current in mA (if totalCurrentA is omitted). */
  totalCurrentMa?: number;
  /** Geometric active electrode area in cm^2 (default 1.0). */
  electrodeAreaCm2?: number;
  /** Total electrolysis duration in seconds (required for liquid-phase rate / charge conversion when totalChargeC is omitted). */
  electrolysisDurationS?: number;
  /** Optional integrated total passed charge Q in Coulombs (C). */
  totalChargeC?: number;
  /** Shared catholyte volume in mL (used by liquid products unless overridden per product). */
  catholyteVolumeMl?: number;
  /** Shared anolyte volume in mL (used for AEM liquid crossover unless overridden per product). */
  anolyteVolumeMl?: number;
  /** Outlet (and optional inlet) gas stream specification for online GC products. */
  gasFlow?: GasFlowSpecification;
  /** Online GC gas-phase product measurements (e.g., H2, CO, CH4, C2H4). */
  gasProducts?: readonly GasProductMeasurementInput[];
  /** Liquid-phase product measurements (e.g., formate, EtOH, acetate, NH3). */
  liquidProducts?: readonly LiquidProductMeasurementInput[];
  /** Working-electrode (cathode) potential in V vs RHE (e.g., -0.68) for half-cell cathodic EE% & overpotential. */
  cathodePotentialV_RHE?: number;
  /** Optional uncompensated half-cell solution resistance R_u (Ohm) for iR-corrected cathode potential. */
  uncompensatedResistanceOhm?: number;
  /** Fraction of iR drop to compensate (0..1, default 1.0 when uncompensatedResistanceOhm is set). */
  irCompensationFraction?: number;
  /** Optional 2-electrode full-cell operating voltage V_cell in V (magnitude used, e.g., 2.65 or -2.65). */
  fullCellVoltageV?: number;
  /** Optional 2-electrode cell high-frequency ohmic resistance R_cell (Ohm) for iR-free full-cell EE%. */
  fullCellResistanceOhm?: number;
  /** Anode thermodynamic equilibrium potential E^0_anode in V vs RHE (default 1.229 V for OER). */
  anodeEquilibriumPotentialV_RHE?: number;
  /** Acceptable closure tolerance band around 100% FE (default 5.0 -> [95%, 105%]). */
  closureTolerancePercent?: number;
  /** Optional target product names/aliases (e.g., ['C2H4', 'EtOH']) to compute dedicated target FE% & EE%. */
  targetProducts?: readonly string[];
  /** Optional NO3RR nitrate consumption data for N-conversion, NH3 molar selectivity, and N-balance closure. */
  nitrateBalance?: NitrateMassBalanceInput;
}

export interface ProductClosureEntry {
  productId: string;
  name: string;
  formula: string;
  phase: ProductPhase;
  category: ProductCategory;
  electronsTransferred: number;
  carbonAtoms: number;
  nitrogenAtoms: number;
  molarMassGPerMol: number;
  equilibriumPotentialV_RHE: number;
  /** E^0_anode - E^0_cathode,i (V). Positive values correspond to endergonic fuel/chemical electrosynthesis. */
  thermodynamicCellVoltageV: number;
  moleFractionInGas?: number;
  concentrationPpmInGas?: number;
  accumulatedMolesMol?: number;
  molarProductionRateMolPerS: number;
  arealProductionRateUmolPerCm2PerH: number;
  massProductionRateMgPerH: number;
  partialCurrentA: number;
  partialCurrentDensityMaPerCm2: number;
  faradaicEfficiencyPercent: number;
  /** Reductive overpotential E^0_cathode,i - E_cathode,iR (V), positive under reductive driving force. */
  cathodicOverpotentialV?: number;
  /** Half-cell cathodic EE% evaluated at iR-compensated cathode potential (equals uncompensated when R_u = 0). */
  halfCellCathodicEePercent?: number;
  /** Half-cell cathodic EE% evaluated at raw uncompensated cathode potential. */
  halfCellCathodicEeUncompensatedPercent?: number;
  /** Terminal 2-electrode full-cell EE%. */
  fullCellEePercent?: number;
  /** Ohmic-free 2-electrode full-cell EE% (when fullCellResistanceOhm is supplied, otherwise equals terminal). */
  fullCellEeIrFreePercent?: number;
  /** Electrical energy consumption in kWh per kg of this product (when fullCellVoltageV is supplied & FE > 0). */
  specificEnergyKwhPerKg?: number;
}

export interface OperatingSummary {
  totalCurrentA: number;
  totalCurrentDensityMaPerCm2: number;
  electrodeAreaCm2: number;
  electrolysisDurationS?: number;
  totalChargeC?: number;
  outletGasMolarFlowMolPerS?: number;
  anodeEquilibriumPotentialV_RHE: number;
  cathodePotentialRawV_RHE?: number;
  cathodePotentialIrCorrectedV_RHE?: number;
  halfCellDrivingVoltageRawV?: number;
  halfCellDrivingVoltageIrCorrectedV?: number;
  fullCellVoltageV?: number;
  fullCellVoltageIrFreeV?: number;
}

export interface FaradaicClosureAudit {
  gasFaradaicEfficiencyPercent: number;
  liquidFaradaicEfficiencyPercent: number;
  totalFaradaicEfficiencyPercent: number;
  unaccountedFaradaicEfficiencyPercent: number;
  unaccountedCurrentDensityMaPerCm2: number;
  herFaradaicEfficiencyPercent: number;
  co2rrFaradaicEfficiencyPercent: number;
  c1FaradaicEfficiencyPercent: number;
  c2PlusFaradaicEfficiencyPercent: number;
  c2PlusToC1FaradaicRatio?: number;
  no3rrFaradaicEfficiencyPercent: number;
  cnCouplingFaradaicEfficiencyPercent: number;
  targetFaradaicEfficiencyPercent?: number;
  closureTolerancePercent: number;
  status: FaradaicClosureStatus;
  isBalanced: boolean;
  warnings: string[];
}

export interface EnergyEfficiencySummary {
  halfCellTotalEePercent?: number;
  halfCellTotalEeUncompensatedPercent?: number;
  halfCellCo2rrEePercent?: number;
  halfCellC2PlusEePercent?: number;
  halfCellNo3rrEePercent?: number;
  halfCellTargetEePercent?: number;
  fullCellTotalEePercent?: number;
  fullCellTotalEeIrFreePercent?: number;
  fullCellCo2rrEePercent?: number;
  fullCellC2PlusEePercent?: number;
  fullCellNo3rrEePercent?: number;
  fullCellTargetEePercent?: number;
}

export interface ReactantMassBalanceSummary {
  totalCarbonConversionRateMolPerS: number;
  singlePassCarbonConversionPercent?: number;
  carbonMassBalanceClosurePercent?: number;
  estimatedCarbonateLossRateMolPerS?: number;
  totalNitrogenConversionRateMolPerS: number;
  nitrateConversionPercent?: number;
  ammoniaMolarSelectivityFromNitratePercent?: number;
  nitrogenMassBalanceClosurePercent?: number;
}

export interface Co2rrMultiProductClosureResult {
  operatingSummary: OperatingSummary;
  products: ProductClosureEntry[];
  faradaicClosure: FaradaicClosureAudit;
  energyEfficiency: EnergyEfficiencySummary;
  massBalance: ReactantMassBalanceSummary;
}

/**
 * Evaluates full multi-product CO2RR / NO3RR gas + liquid Faradaic efficiency closure,
 * partial current densities, C1/C2+/HER/NO3RR selectivity breakdown, carbon/nitrogen mass balance,
 * and half-cell cathodic + full-cell energy efficiencies.
 */
export function evaluateCo2rrMultiProductClosure(
  input: Co2rrMultiProductClosureInput,
): Co2rrMultiProductClosureResult {
  const areaCm2 = input.electrodeAreaCm2 ?? 1.0;
  assertPositiveNumber(areaCm2, 'electrodeAreaCm2');

  const anodeEquilibriumPotentialV_RHE =
    input.anodeEquilibriumPotentialV_RHE ?? DEFAULT_OER_EQUILIBRIUM_V_RHE;
  assertFiniteNumber(anodeEquilibriumPotentialV_RHE, 'anodeEquilibriumPotentialV_RHE');

  const closureTolerancePercent = input.closureTolerancePercent ?? 5.0;
  assertPositiveNumber(closureTolerancePercent, 'closureTolerancePercent');

  let durationS = input.electrolysisDurationS;
  if (durationS !== undefined) {
    assertPositiveNumber(durationS, 'electrolysisDurationS');
  }

  let totalChargeC = input.totalChargeC;
  if (totalChargeC !== undefined) {
    assertPositiveNumber(totalChargeC, 'totalChargeC');
  }

  const fallbackAvgCurrentA =
    totalChargeC !== undefined && durationS !== undefined ? totalChargeC / durationS : undefined;
  const totalCurrentA = resolveTotalCurrentMagnitudeA(
    input.totalCurrentA,
    input.totalCurrentMa,
    fallbackAvgCurrentA,
  );
  const totalCurrentDensityMaPerCm2 = (totalCurrentA * 1000) / areaCm2;

  if (totalChargeC === undefined && durationS !== undefined) {
    totalChargeC = totalCurrentA * durationS;
  } else if (durationS === undefined && totalChargeC !== undefined) {
    durationS = totalChargeC / totalCurrentA;
  }

  const gasProductsInput = input.gasProducts ?? [];
  const liquidProductsInput = input.liquidProducts ?? [];

  if (gasProductsInput.length > 0 && !input.gasFlow) {
    throw new Error('gasFlow must be provided when gasProducts is non-empty.');
  }
  if (liquidProductsInput.length > 0 && (totalChargeC === undefined || durationS === undefined)) {
    throw new Error(
      'electrolysisDurationS (or totalChargeC) must be provided when liquidProducts is non-empty.',
    );
  }

  const outletGasMolarFlowMolPerS = input.gasFlow
    ? convertGasFlowToMolarRate(input.gasFlow)
    : undefined;

  // Half-cell cathode potential & optional iR compensation
  let cathodePotentialRawV_RHE: number | undefined;
  let cathodePotentialIrCorrectedV_RHE: number | undefined;
  let halfCellDrivingVoltageRawV: number | undefined;
  let halfCellDrivingVoltageIrCorrectedV: number | undefined;

  if (input.cathodePotentialV_RHE !== undefined) {
    assertFiniteNumber(input.cathodePotentialV_RHE, 'cathodePotentialV_RHE');
    cathodePotentialRawV_RHE = input.cathodePotentialV_RHE;
    const ruOhm = input.uncompensatedResistanceOhm ?? 0;
    assertNonNegativeNumber(ruOhm, 'uncompensatedResistanceOhm');
    const irFraction = input.irCompensationFraction ?? 1.0;
    assertFiniteNumber(irFraction, 'irCompensationFraction');
    if (irFraction < 0 || irFraction > 1) {
      throw new Error(`irCompensationFraction must lie in [0, 1] (received ${irFraction}).`);
    }
    // Cathodic reduction current I < 0 shifts raw measured potential more negative by -|I|*R_u;
    // true interfacial cathode potential is less negative: E_corr = E_raw + |I| * R_u * f_comp.
    cathodePotentialIrCorrectedV_RHE = cathodePotentialRawV_RHE + totalCurrentA * ruOhm * irFraction;
    halfCellDrivingVoltageRawV = anodeEquilibriumPotentialV_RHE - cathodePotentialRawV_RHE;
    halfCellDrivingVoltageIrCorrectedV =
      anodeEquilibriumPotentialV_RHE - cathodePotentialIrCorrectedV_RHE;

    if (halfCellDrivingVoltageRawV <= 0 || halfCellDrivingVoltageIrCorrectedV <= 0) {
      throw new Error(
        `Half-cell driving voltage (E^0_anode - E_cathode) must be > 0 (raw=${halfCellDrivingVoltageRawV.toFixed(4)} V, iR-corrected=${halfCellDrivingVoltageIrCorrectedV.toFixed(4)} V).`,
      );
    }
  }

  // Full-cell voltage & optional ohmic-free voltage
  let fullCellVoltageV: number | undefined;
  let fullCellVoltageIrFreeV: number | undefined;
  if (input.fullCellVoltageV !== undefined) {
    assertFiniteNumber(input.fullCellVoltageV, 'fullCellVoltageV');
    fullCellVoltageV = Math.abs(input.fullCellVoltageV);
    assertPositiveNumber(fullCellVoltageV, '|fullCellVoltageV|');
    const rCellOhm = input.fullCellResistanceOhm ?? 0;
    assertNonNegativeNumber(rCellOhm, 'fullCellResistanceOhm');
    fullCellVoltageIrFreeV = fullCellVoltageV - totalCurrentA * rCellOhm;
    if (fullCellVoltageIrFreeV <= 0) {
      throw new Error(
        `iR-free full-cell voltage (|V_cell| - |I|*R_cell) must be > 0 (computed ${fullCellVoltageIrFreeV.toFixed(4)} V).`,
      );
    }
  }

  const targetCanonicalSet: Set<string> | undefined = input.targetProducts
    ? new Set(
        input.targetProducts.map((t) => {
          const trimmed = t.trim();
          const known = ALIAS_LOOKUP.get(trimmed.toLowerCase());
          return known ? known.canonicalId : trimmed;
        }),
      )
    : undefined;

  const entries: ProductClosureEntry[] = [];

  const decorateEnergyMetrics = (
    spec: ElectrocatalyticProductSpec,
    fePercent: number,
  ): Pick<
    ProductClosureEntry,
    | 'thermodynamicCellVoltageV'
    | 'cathodicOverpotentialV'
    | 'halfCellCathodicEePercent'
    | 'halfCellCathodicEeUncompensatedPercent'
    | 'fullCellEePercent'
    | 'fullCellEeIrFreePercent'
    | 'specificEnergyKwhPerKg'
  > => {
    const thermodynamicCellVoltageV =
      anodeEquilibriumPotentialV_RHE - spec.equilibriumPotentialV_RHE;
    const positiveThermoSpanV = Math.max(0, thermodynamicCellVoltageV);

    const cathodicOverpotentialV =
      cathodePotentialIrCorrectedV_RHE !== undefined
        ? spec.equilibriumPotentialV_RHE - cathodePotentialIrCorrectedV_RHE
        : undefined;

    const halfCellCathodicEeUncompensatedPercent =
      halfCellDrivingVoltageRawV !== undefined
        ? (positiveThermoSpanV / halfCellDrivingVoltageRawV) * fePercent
        : undefined;

    const halfCellCathodicEePercent =
      halfCellDrivingVoltageIrCorrectedV !== undefined
        ? (positiveThermoSpanV / halfCellDrivingVoltageIrCorrectedV) * fePercent
        : undefined;

    const fullCellEePercent =
      fullCellVoltageV !== undefined
        ? (positiveThermoSpanV / fullCellVoltageV) * fePercent
        : undefined;

    const fullCellEeIrFreePercent =
      fullCellVoltageIrFreeV !== undefined
        ? (positiveThermoSpanV / fullCellVoltageIrFreeV) * fePercent
        : undefined;

    const specificEnergyKwhPerKg =
      fullCellVoltageV !== undefined && fePercent > 0 && spec.molarMassGPerMol > 0
        ? (fullCellVoltageV * spec.electronsTransferred * FARADAY_CONSTANT) /
          (3600 * spec.molarMassGPerMol * (fePercent / 100))
        : undefined;

    return {
      thermodynamicCellVoltageV,
      cathodicOverpotentialV,
      halfCellCathodicEePercent,
      halfCellCathodicEeUncompensatedPercent,
      fullCellEePercent,
      fullCellEeIrFreePercent,
      specificEnergyKwhPerKg,
    };
  };

  // 1. Evaluate Gas-Phase Online GC Products
  let sumGasMoleFraction = 0;
  for (const gasItem of gasProductsInput) {
    const spec = resolveProductSpec(gasItem.product, 'gas', gasItem);
    const moleFraction = resolveGasMoleFraction(gasItem);
    sumGasMoleFraction += moleFraction;

    const molarProductionRateMolPerS = moleFraction * outletGasMolarFlowMolPerS!;
    const partialCurrentA =
      spec.electronsTransferred * FARADAY_CONSTANT * molarProductionRateMolPerS;
    const partialCurrentDensityMaPerCm2 = (partialCurrentA * 1000) / areaCm2;
    const faradaicEfficiencyPercent = (partialCurrentA / totalCurrentA) * 100;
    const arealProductionRateUmolPerCm2PerH =
      (molarProductionRateMolPerS * 1e6 * 3600) / areaCm2;
    const massProductionRateMgPerH =
      molarProductionRateMolPerS * spec.molarMassGPerMol * 1000 * 3600;

    entries.push({
      productId: spec.canonicalId,
      name: spec.name,
      formula: spec.formula,
      phase: 'gas',
      category: spec.category,
      electronsTransferred: spec.electronsTransferred,
      carbonAtoms: spec.carbonAtoms,
      nitrogenAtoms: spec.nitrogenAtoms,
      molarMassGPerMol: spec.molarMassGPerMol,
      equilibriumPotentialV_RHE: spec.equilibriumPotentialV_RHE,
      moleFractionInGas: moleFraction,
      concentrationPpmInGas: moleFraction * 1e6,
      molarProductionRateMolPerS,
      arealProductionRateUmolPerCm2PerH,
      massProductionRateMgPerH,
      partialCurrentA,
      partialCurrentDensityMaPerCm2,
      faradaicEfficiencyPercent,
      ...decorateEnergyMetrics(spec, faradaicEfficiencyPercent),
    });
  }

  // 2. Evaluate Liquid-Phase Accumulative Products
  for (const liqItem of liquidProductsInput) {
    const spec = resolveProductSpec(liqItem.product, 'liquid', liqItem);
    const accumulatedMolesMol = resolveLiquidAccumulatedMoles(
      liqItem,
      spec,
      input.catholyteVolumeMl,
      input.anolyteVolumeMl,
    );
    const chargeConsumedC = spec.electronsTransferred * FARADAY_CONSTANT * accumulatedMolesMol;
    const faradaicEfficiencyPercent = (chargeConsumedC / totalChargeC!) * 100;
    const molarProductionRateMolPerS = accumulatedMolesMol / durationS!;
    const partialCurrentA = totalCurrentA * (faradaicEfficiencyPercent / 100);
    const partialCurrentDensityMaPerCm2 = (partialCurrentA * 1000) / areaCm2;
    const arealProductionRateUmolPerCm2PerH =
      (molarProductionRateMolPerS * 1e6 * 3600) / areaCm2;
    const massProductionRateMgPerH =
      molarProductionRateMolPerS * spec.molarMassGPerMol * 1000 * 3600;

    entries.push({
      productId: spec.canonicalId,
      name: spec.name,
      formula: spec.formula,
      phase: 'liquid',
      category: spec.category,
      electronsTransferred: spec.electronsTransferred,
      carbonAtoms: spec.carbonAtoms,
      nitrogenAtoms: spec.nitrogenAtoms,
      molarMassGPerMol: spec.molarMassGPerMol,
      equilibriumPotentialV_RHE: spec.equilibriumPotentialV_RHE,
      accumulatedMolesMol,
      molarProductionRateMolPerS,
      arealProductionRateUmolPerCm2PerH,
      massProductionRateMgPerH,
      partialCurrentA,
      partialCurrentDensityMaPerCm2,
      faradaicEfficiencyPercent,
      ...decorateEnergyMetrics(spec, faradaicEfficiencyPercent),
    });
  }

  // 3. Aggregate Faradaic Closure, Category Selectivities & Energy Efficiency
  let gasFe = 0;
  let liquidFe = 0;
  let sumPartialCurrentDensity = 0;
  let herFe = 0;
  let co2rrFe = 0;
  let c1Fe = 0;
  let c2PlusFe = 0;
  let no3rrFe = 0;
  let cnCouplingFe = 0;
  let targetFe = 0;

  let halfTotalEe = 0;
  let halfTotalEeRaw = 0;
  let halfCo2rrEe = 0;
  let halfC2PlusEe = 0;
  let halfNo3rrEe = 0;
  let halfTargetEe = 0;

  let fullTotalEe = 0;
  let fullTotalEeIrFree = 0;
  let fullCo2rrEe = 0;
  let fullC2PlusEe = 0;
  let fullNo3rrEe = 0;
  let fullTargetEe = 0;

  let totalCarbonConversionRateMolPerS = 0;
  let totalNitrogenConversionRateMolPerS = 0;

  for (const entry of entries) {
    const fe = entry.faradaicEfficiencyPercent;
    if (entry.phase === 'gas') {
      gasFe += fe;
    } else {
      liquidFe += fe;
    }
    sumPartialCurrentDensity += entry.partialCurrentDensityMaPerCm2;

    totalCarbonConversionRateMolPerS += entry.carbonAtoms * entry.molarProductionRateMolPerS;
    totalNitrogenConversionRateMolPerS += entry.nitrogenAtoms * entry.molarProductionRateMolPerS;

    const halfEe = entry.halfCellCathodicEePercent ?? 0;
    const halfEeRaw = entry.halfCellCathodicEeUncompensatedPercent ?? 0;
    const fullEe = entry.fullCellEePercent ?? 0;
    const fullEeIrFree = entry.fullCellEeIrFreePercent ?? 0;

    halfTotalEe += halfEe;
    halfTotalEeRaw += halfEeRaw;
    fullTotalEe += fullEe;
    fullTotalEeIrFree += fullEeIrFree;

    if (entry.category === 'HER') {
      herFe += fe;
    } else if (entry.category === 'CO2RR_C1') {
      co2rrFe += fe;
      c1Fe += fe;
      halfCo2rrEe += halfEe;
      fullCo2rrEe += fullEe;
    } else if (entry.category === 'CO2RR_C2_PLUS') {
      co2rrFe += fe;
      c2PlusFe += fe;
      halfCo2rrEe += halfEe;
      halfC2PlusEe += halfEe;
      fullCo2rrEe += fullEe;
      fullC2PlusEe += fullEe;
    } else if (entry.category === 'NO3RR') {
      no3rrFe += fe;
      halfNo3rrEe += halfEe;
      fullNo3rrEe += fullEe;
    } else if (entry.category === 'CN_COUPLING') {
      cnCouplingFe += fe;
    }

    if (targetCanonicalSet?.has(entry.productId)) {
      targetFe += fe;
      halfTargetEe += halfEe;
      fullTargetEe += fullEe;
    }
  }

  const totalFe = gasFe + liquidFe;
  const unaccountedFe = 100 - totalFe;
  const unaccountedCurrentDensity = totalCurrentDensityMaPerCm2 - sumPartialCurrentDensity;

  const warnings: string[] = [];
  if (sumGasMoleFraction > 1.0 + 1e-6) {
    warnings.push(
      `Sum of gas product mole fractions (${sumGasMoleFraction.toFixed(4)}) exceeds 1.0; verify GC calibration slopes.`,
    );
  }

  let status: FaradaicClosureStatus = 'closed';
  if (totalFe < 100 - closureTolerancePercent) {
    status = 'under_closed';
    warnings.push(
      `Total Faradaic efficiency (${totalFe.toFixed(2)}%) is below ${(100 - closureTolerancePercent).toFixed(1)}% closure floor: check unquantified minor products, AEM anolyte crossover (formate/acetate), volatile alcohol stripping, or gas leakage.`,
    );
  } else if (totalFe > 100 + closureTolerancePercent) {
    status = 'over_closed';
    warnings.push(
      `Total Faradaic efficiency (${totalFe.toFixed(2)}%) exceeds ${(100 + closureTolerancePercent).toFixed(1)}% closure ceiling: check whether inlet rather than outlet gas flow rate was used, verify STP vs 298.15 K flowmeter reference, or inspect background blank contamination.`,
    );
  }

  // 4. Optional Carbon & Nitrogen Reactant Mass-Balance Closure
  let singlePassCarbonConversionPercent: number | undefined;
  let carbonMassBalanceClosurePercent: number | undefined;
  let estimatedCarbonateLossRateMolPerS: number | undefined;

  if (input.gasFlow) {
    const gf = input.gasFlow;
    const feedFraction = gf.inletCo2MoleFraction ?? 1.0;
    assertPositiveNumber(feedFraction, 'gasFlow.inletCo2MoleFraction');
    if (feedFraction > 1.0) {
      throw new Error(`gasFlow.inletCo2MoleFraction must be <= 1.0 (received ${feedFraction}).`);
    }

    let inletCo2MolPerS: number | undefined = gf.inletCo2MolarFlowMolPerS;
    if (inletCo2MolPerS !== undefined) {
      assertPositiveNumber(inletCo2MolPerS, 'gasFlow.inletCo2MolarFlowMolPerS');
    } else if (gf.inletCo2FlowMlPerMin !== undefined) {
      assertPositiveNumber(gf.inletCo2FlowMlPerMin, 'gasFlow.inletCo2FlowMlPerMin');
      const { temperatureK, pressurePa } = getReferenceTempAndPressure(gf);
      const totalInletMolPerS =
        (pressurePa * ((gf.inletCo2FlowMlPerMin * 1e-6) / 60)) / (GAS_CONSTANT_R * temperatureK);
      inletCo2MolPerS = totalInletMolPerS * feedFraction;
    }

    if (inletCo2MolPerS !== undefined) {
      singlePassCarbonConversionPercent =
        (totalCarbonConversionRateMolPerS / inletCo2MolPerS) * 100;

      const outletCo2MoleFrac =
        gf.outletCo2ConcentrationPercent !== undefined
          ? gf.outletCo2ConcentrationPercent * 1e-2
          : gf.outletCo2ConcentrationPpm !== undefined
            ? gf.outletCo2ConcentrationPpm * 1e-6
            : undefined;

      if (outletCo2MoleFrac !== undefined) {
        assertNonNegativeNumber(outletCo2MoleFrac, 'outletCo2MoleFraction');
        const outletCo2MolPerS = outletCo2MoleFrac * outletGasMolarFlowMolPerS!;
        carbonMassBalanceClosurePercent =
          ((outletCo2MolPerS + totalCarbonConversionRateMolPerS) / inletCo2MolPerS) * 100;
        estimatedCarbonateLossRateMolPerS =
          inletCo2MolPerS - outletCo2MolPerS - totalCarbonConversionRateMolPerS;
      }
    }
  }

  let nitrateConversionPercent: number | undefined;
  let ammoniaMolarSelectivityFromNitratePercent: number | undefined;
  let nitrogenMassBalanceClosurePercent: number | undefined;

  if (input.nitrateBalance) {
    const { initialNitrateMolesMol, finalNitrateMolesMol } = input.nitrateBalance;
    assertPositiveNumber(initialNitrateMolesMol, 'nitrateBalance.initialNitrateMolesMol');

    if (finalNitrateMolesMol !== undefined) {
      assertNonNegativeNumber(finalNitrateMolesMol, 'nitrateBalance.finalNitrateMolesMol');
      const consumedNitrateMol = initialNitrateMolesMol - finalNitrateMolesMol;
      nitrateConversionPercent = (consumedNitrateMol / initialNitrateMolesMol) * 100;

      let totalProductNitrogenMol = 0;
      let ammoniaNitrogenMol = 0;
      for (const entry of entries) {
        const entryMoles =
          entry.accumulatedMolesMol ??
          (durationS !== undefined ? entry.molarProductionRateMolPerS * durationS : 0);
        totalProductNitrogenMol += entry.nitrogenAtoms * entryMoles;
        if (entry.productId === 'NH3') {
          ammoniaNitrogenMol += entryMoles;
        }
      }

      if (consumedNitrateMol > 0) {
        ammoniaMolarSelectivityFromNitratePercent =
          (ammoniaNitrogenMol / consumedNitrateMol) * 100;
      }
      nitrogenMassBalanceClosurePercent =
        ((finalNitrateMolesMol + totalProductNitrogenMol) / initialNitrateMolesMol) * 100;
    }
  }

  const hasHalfCell = halfCellDrivingVoltageIrCorrectedV !== undefined;
  const hasFullCell = fullCellVoltageV !== undefined;

  return {
    operatingSummary: {
      totalCurrentA,
      totalCurrentDensityMaPerCm2,
      electrodeAreaCm2: areaCm2,
      electrolysisDurationS: durationS,
      totalChargeC,
      outletGasMolarFlowMolPerS,
      anodeEquilibriumPotentialV_RHE,
      cathodePotentialRawV_RHE,
      cathodePotentialIrCorrectedV_RHE,
      halfCellDrivingVoltageRawV,
      halfCellDrivingVoltageIrCorrectedV,
      fullCellVoltageV,
      fullCellVoltageIrFreeV,
    },
    products: entries,
    faradaicClosure: {
      gasFaradaicEfficiencyPercent: gasFe,
      liquidFaradaicEfficiencyPercent: liquidFe,
      totalFaradaicEfficiencyPercent: totalFe,
      unaccountedFaradaicEfficiencyPercent: unaccountedFe,
      unaccountedCurrentDensityMaPerCm2: unaccountedCurrentDensity,
      herFaradaicEfficiencyPercent: herFe,
      co2rrFaradaicEfficiencyPercent: co2rrFe,
      c1FaradaicEfficiencyPercent: c1Fe,
      c2PlusFaradaicEfficiencyPercent: c2PlusFe,
      c2PlusToC1FaradaicRatio: c1Fe > 0 ? c2PlusFe / c1Fe : undefined,
      no3rrFaradaicEfficiencyPercent: no3rrFe,
      cnCouplingFaradaicEfficiencyPercent: cnCouplingFe,
      targetFaradaicEfficiencyPercent: targetCanonicalSet ? targetFe : undefined,
      closureTolerancePercent,
      status,
      isBalanced: status === 'closed',
      warnings,
    },
    energyEfficiency: {
      halfCellTotalEePercent: hasHalfCell ? halfTotalEe : undefined,
      halfCellTotalEeUncompensatedPercent: hasHalfCell ? halfTotalEeRaw : undefined,
      halfCellCo2rrEePercent: hasHalfCell ? halfCo2rrEe : undefined,
      halfCellC2PlusEePercent: hasHalfCell ? halfC2PlusEe : undefined,
      halfCellNo3rrEePercent: hasHalfCell ? halfNo3rrEe : undefined,
      halfCellTargetEePercent: hasHalfCell && targetCanonicalSet ? halfTargetEe : undefined,
      fullCellTotalEePercent: hasFullCell ? fullTotalEe : undefined,
      fullCellTotalEeIrFreePercent: hasFullCell ? fullTotalEeIrFree : undefined,
      fullCellCo2rrEePercent: hasFullCell ? fullCo2rrEe : undefined,
      fullCellC2PlusEePercent: hasFullCell ? fullC2PlusEe : undefined,
      fullCellNo3rrEePercent: hasFullCell ? fullNo3rrEe : undefined,
      fullCellTargetEePercent: hasFullCell && targetCanonicalSet ? fullTargetEe : undefined,
    },
    massBalance: {
      totalCarbonConversionRateMolPerS,
      singlePassCarbonConversionPercent,
      carbonMassBalanceClosurePercent,
      estimatedCarbonateLossRateMolPerS,
      totalNitrogenConversionRateMolPerS,
      nitrateConversionPercent,
      ammoniaMolarSelectivityFromNitratePercent,
      nitrogenMassBalanceClosurePercent,
    },
  };
}
