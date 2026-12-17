/**
 * Asymmetric Catalysis Enantiomeric Excess (`%ee <-> e.r.`), Specific Rotation `[alpha]_D`,
 * and Kagan Kinetic Resolution `s`-Factor Scientific Engine.
 *
 * References:
 * - H. B. Kagan, J. C. Fiaud, "Kinetic Resolution", Top. Stereochem. 1988, 18, 249–330.
 * - J.-B. Biot, Bull. Soc. Philomath. Paris 1815, 190–192 (Specific Rotation Law).
 * - A. Horeau, Tetrahedron Lett. 1969, 10, 3121–3124 (Nonlinear %op vs %ee deviation).
 * - CODATA 2018 / SI 2019 Exact Physical Constants (R = 8.31446261815324 J/(mol·K)).
 */

/** Exact molar gas constant R in J/(mol·K) per SI 2019 redefinition. */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.31446261815324;

/** Exact thermochemical calorie definition in J/cal. */
export const JOULES_PER_THERMOCHEMICAL_CALORIE = 4.184;

/** Exact molar gas constant R in kcal/(mol·K). */
export const GAS_CONSTANT_R_KCAL_PER_MOL_K =
  GAS_CONSTANT_R_J_PER_MOL_K / JOULES_PER_THERMOCHEMICAL_CALORIE;

/** Ice-point offset in Kelvin (0 °C = 273.15 K). */
export const ZERO_CELSIUS_IN_KELVIN = 273.15;

/** Standard ambient thermodynamic reference temperature in Kelvin (25.00 °C). */
export const STANDARD_AMBIENT_TEMP_K = 298.15;

export type FreeEnergyUnit = 'J/mol' | 'kJ/mol' | 'kcal/mol';

export type KaganSelectivityTier =
  | 'non-selective'
  | 'low'
  | 'moderate'
  | 'good'
  | 'excellent'
  | 'practically-ideal';

export type KaganInputMode =
  | 'conversion-and-substrate-ee'
  | 'conversion-and-product-ee'
  | 'dual-substrate-product-ee'
  | 'overdetermined-mass-balance-audit';

export interface EnantiomericRatioResult {
  /** Magnitude enantiomeric excess in percent [0, 100]. */
  eePercent: number;
  /** Magnitude enantiomeric excess as a dimensionless fraction [0, 1]. */
  eeFraction: number;
  /** Signed enantiomeric excess in percent [-100, 100] (positive when first/major >= second/minor). */
  signedEePercent: number;
  /** Normalized major enantiomer percentage [50, 100]. */
  majorPercent: number;
  /** Normalized minor enantiomer percentage [0, 50]. */
  minorPercent: number;
  /** Enantiomeric ratio major / minor (>= 1, or Infinity when enantiopure). */
  ratioMajorToMinor: number;
  /** Standard journal-formatted normalized ratio string, e.g. "95.0:5.0". */
  formattedPercentRatio: string;
}

export interface ChiralPeakAnalysisResult extends EnantiomericRatioResult {
  /** Label of the dominant enantiomer, or 'racemic' when areas are equal. */
  majorEnantiomer: string | 'racemic';
  /** Normalized fraction of the first peak [0, 1]. */
  firstFraction: number;
  /** Normalized fraction of the second peak [0, 1]. */
  secondFraction: number;
}

export interface SpecificRotationInput {
  /** Observed optical rotation angle alpha_obs in degrees. */
  observedRotationDeg: number;
  /** Polarimeter cell path length l in decimeters (1 dm = 10 cm = 100 mm). Provide pathLengthDm or pathLengthCm. */
  pathLengthDm?: number;
  /** Polarimeter cell path length in centimeters (converted via l_dm = l_cm / 10). */
  pathLengthCm?: number;
  /** Mass concentration in g/mL. Provide one concentration specification. */
  concentrationGPerMl?: number;
  /** ACS experimental concentration c in g / 100 mL (e.g., c = 1.00 means 0.01 g/mL). */
  concentrationGPer100Ml?: number;
  /** Weighed solute mass in grams (used together with solutionVolumeMl). */
  sampleMassG?: number;
  /** Volumetric flask solution volume in mL (used together with sampleMassG). */
  solutionVolumeMl?: number;
  /** Measurement temperature in °C (defaults to 20 °C). */
  temperatureC?: number;
  /** Wavelength label or nm value (defaults to 'D' for sodium D-line at 589.3 nm). */
  wavelength?: string | number;
  /** Optional solvent name for ACS citation formatting (e.g. 'CHCl3'). */
  solvent?: string;
  /** Optional literature/reference specific rotation [alpha]_max of enantiopure compound for optical purity (%op). */
  referencePureSpecificRotation?: number;
  /** Optional independent %ee from chiral HPLC/SFC/GC/NMR to audit Horeau nonlinear polarimetric effects. */
  chiralChromatographyEePercent?: number;
}

export interface SpecificRotationResult {
  /** Specific rotation [alpha] in 10^-1 deg·cm^2·g^-1 (deg·mL·g^-1·dm^-1). */
  specificRotation: number;
  /** Cell path length in decimeters (dm). */
  pathLengthDm: number;
  /** Mass concentration in g/mL. */
  concentrationGPerMl: number;
  /** ACS concentration c in g / 100 mL. */
  concentrationGPer100Ml: number;
  /** Measurement temperature in °C. */
  temperatureC: number;
  /** Polarimeter wavelength identifier (e.g. 'D' or '589'). */
  wavelengthLabel: string;
  /** ACS journal experimental string, e.g. "[α]D^20 = +85.0 (c 1.00, CHCl3)". */
  acsFormattedCitation: string;
  /** Optical purity (%op = 100 * |[alpha]| / |[alpha]_max|) if referencePureSpecificRotation was supplied. */
  opticalPurityPercent?: number;
  /** Signed optical purity relative to reference enantiomer (+% if same sign, -% if opposite sign). */
  signedOpticalPurityPercent?: number;
  /** Horeau deviation (%op - %ee_chromatography) if chiralChromatographyEePercent was also supplied. */
  horeauDeviationPercent?: number;
  /** True when |%op - %ee| > 1.0%, indicating solution self-association / Horeau effect or chiral impurity. */
  hasSignificantHoreauEffect?: boolean;
}

export interface EyringBarrierResult {
  /** Kinetic selectivity ratio k_fast / k_slow (>= 1). */
  selectivityRatio: number;
  /** Absolute temperature in Kelvin. */
  temperatureK: number;
  /** Temperature in Celsius. */
  temperatureC: number;
  /** Differential activation free energy DeltaDeltaG‡ = R T ln(s) in J/mol. */
  deltaDeltaGJPerMol: number;
  /** Differential activation free energy DeltaDeltaG‡ = R T ln(s) in kJ/mol. */
  deltaDeltaGKjPerMol: number;
  /** Differential activation free energy DeltaDeltaG‡ = R T ln(s) in kcal/mol. */
  deltaDeltaGKcalPerMol: number;
  /** Equivalent %ee in direct irreversible prochiral asymmetric catalysis: 100 * (s - 1) / (s + 1). */
  equivalentDirectEePercent: number;
  /** Equivalent enantiomeric ratio in direct irreversible prochiral asymmetric catalysis. */
  equivalentDirectEr: EnantiomericRatioResult;
}

export interface KaganMassBalanceAudit {
  /** Independently supplied fractional conversion c in (0, 1). */
  measuredConversion: number;
  /** Enantiomeric mass-balance conversion c_Kagan = ee_S / (ee_S + ee_P). */
  inferredConversionFromDualEe: number;
  /** Absolute discrepancy |c_measured - c_Kagan|. */
  conversionDiscrepancy: number;
  /** Kagan s-factor from (c_measured, ee_S), or null if c_measured violates (1 - c)(1 + ee_S) <= 1. */
  sFromSubstrate: number | null;
  /** Kagan s-factor from (c_measured, ee_P), or null if c_measured violates c(1 + ee_P) <= 1. */
  sFromProduct: number | null;
  /** Kagan s-factor calculated from self-consistent (c_Kagan, ee_S, ee_P). */
  sFromDualEe: number;
  /** True when |c_measured - c_Kagan| <= tolerance and both single-ee pathways satisfy mass-balance bounds. */
  isMassBalanceConsistent: boolean;
}

export interface KaganSelectivityInput {
  /** Fractional conversion c in (0, 1). Mutually exclusive with conversionPercent. */
  conversion?: number;
  /** Percentage conversion in (0, 100). Mutually exclusive with conversion. */
  conversionPercent?: number;
  /** Fractional ee of recovered unreacted substrate ee_S in [0, 1]. Mutually exclusive with eeSubstratePercent. */
  eeSubstrate?: number;
  /** Percentage ee of recovered unreacted substrate in [0, 100]. Mutually exclusive with eeSubstrate. */
  eeSubstratePercent?: number;
  /** Fractional ee of formed product ee_P in [0, 1]. Mutually exclusive with eeProductPercent. */
  eeProduct?: number;
  /** Percentage ee of formed product in [0, 100]. Mutually exclusive with eeProduct. */
  eeProductPercent?: number;
  /** Reaction temperature in Kelvin (defaults to 298.15 K if temperatureC is also omitted). */
  temperatureK?: number;
  /** Reaction temperature in Celsius (converted via T_K = T_C + 273.15). */
  temperatureC?: number;
  /** Optional tolerance on |c_measured - ee_S/(ee_S+ee_P)| for overdetermined mass-balance audit (default 0.02). */
  massBalanceTolerance?: number;
}

export interface KaganSelectivityResult {
  /** Exact Kagan stereoselectivity factor s = k_fast / k_slow (>= 1, or Infinity for ideal selectivity). */
  sFactor: number;
  /** Fractional conversion c in (0, 1). */
  conversion: number;
  /** Percentage conversion in (0, 100). */
  conversionPercent: number;
  /** Fractional ee of recovered unreacted substrate ee_S in [0, 1]. */
  eeSubstrate: number;
  /** Percentage ee of recovered unreacted substrate in [0, 100]. */
  eeSubstratePercent: number;
  /** Enantiomeric ratio descriptor for recovered substrate. */
  erSubstrate: EnantiomericRatioResult;
  /** Fractional ee of formed product ee_P in [0, 1]. */
  eeProduct: number;
  /** Percentage ee of formed product in [0, 100]. */
  eeProductPercent: number;
  /** Enantiomeric ratio descriptor for formed product. */
  erProduct: EnantiomericRatioResult;
  /** Remaining fast-reacting substrate mole fraction relative to total initial racemate [0, 0.5]. */
  remainingFastSubstrateFraction: number;
  /** Remaining slow-reacting substrate mole fraction relative to total initial racemate [0, 0.5]. */
  remainingSlowSubstrateFraction: number;
  /** Absolute reaction temperature in Kelvin. */
  temperatureK: number;
  /** Reaction temperature in Celsius. */
  temperatureC: number;
  /** Differential activation free energy DeltaDeltaG‡ = R T ln(s) in J/mol. */
  deltaDeltaGJPerMol: number;
  /** Differential activation free energy DeltaDeltaG‡ = R T ln(s) in kJ/mol. */
  deltaDeltaGKjPerMol: number;
  /** Differential activation free energy DeltaDeltaG‡ = R T ln(s) in kcal/mol. */
  deltaDeltaGKcalPerMol: number;
  /** Qualitative synthetic utility classification of Kagan s-factor. */
  selectivityTier: KaganSelectivityTier;
  /** Calculation pathway used. */
  mode: KaganInputMode;
  /** Present when conversion, eeSubstrate, and eeProduct are all supplied independently. */
  massBalanceAudit?: KaganMassBalanceAudit;
}

export interface KaganForwardPredictionResult {
  /** Kagan selectivity factor s = k_fast / k_slow. */
  sFactor: number;
  /** Fractional conversion c in (0, 1). */
  conversion: number;
  /** Percentage conversion in (0, 100). */
  conversionPercent: number;
  /** Maximum theoretical isolated yield of recovered substrate 100 * (1 - c) in %. */
  recoveredSubstrateMaxYieldPercent: number;
  /** Maximum theoretical isolated yield of product 100 * c in %. */
  productMaxYieldPercent: number;
  /** Predicted substrate fractional ee in [0, 1]. */
  eeSubstrate: number;
  /** Predicted substrate %ee in [0, 100]. */
  eeSubstratePercent: number;
  /** Predicted substrate e.r. */
  erSubstrate: EnantiomericRatioResult;
  /** Predicted product fractional ee in [0, 1]. */
  eeProduct: number;
  /** Predicted product %ee in [0, 100]. */
  eeProductPercent: number;
  /** Predicted product e.r. */
  erProduct: EnantiomericRatioResult;
}

function assertFiniteNumber(value: number, name: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function resolveTemperatureK(options?: { temperatureK?: number; temperatureC?: number }): number {
  if (!options || (options.temperatureK === undefined && options.temperatureC === undefined)) {
    return STANDARD_AMBIENT_TEMP_K;
  }
  if (options.temperatureK !== undefined && options.temperatureC !== undefined) {
    throw new RangeError('Specify either temperatureK or temperatureC, not both.');
  }
  if (options.temperatureK !== undefined) {
    assertFiniteNumber(options.temperatureK, 'temperatureK');
    if (options.temperatureK <= 0) {
      throw new RangeError(`temperatureK must be strictly positive (received ${options.temperatureK} K).`);
    }
    return options.temperatureK;
  }
  const tempC = options.temperatureC!;
  assertFiniteNumber(tempC, 'temperatureC');
  const tempK = tempC + ZERO_CELSIUS_IN_KELVIN;
  if (tempK <= 0) {
    throw new RangeError(`temperatureC must be above absolute zero (-273.15 °C); received ${tempC} °C.`);
  }
  return tempK;
}

function formatRatioPercentPair(majorPercent: number, minorPercent: number): string {
  const roundedMajor1 = Number(majorPercent.toFixed(1));
  const roundedMinor1 = Number(minorPercent.toFixed(1));
  if (
    Math.abs(roundedMajor1 - majorPercent) < 1e-6 &&
    Math.abs(roundedMinor1 - minorPercent) < 1e-6
  ) {
    return `${majorPercent.toFixed(1)}:${minorPercent.toFixed(1)}`;
  }
  return `${majorPercent.toFixed(2)}:${minorPercent.toFixed(2)}`;
}

export function classifyKaganSelectivity(sFactor: number): KaganSelectivityTier {
  if (sFactor <= 1 + 1e-9) return 'non-selective';
  if (sFactor < 5) return 'low';
  if (sFactor < 15) return 'moderate';
  if (sFactor < 50) return 'good';
  if (sFactor < 200) return 'excellent';
  return 'practically-ideal';
}

/**
 * Converts percentage enantiomeric excess `%ee` in `[0, 100]` into normalized enantiomeric ratio (`e.r.`).
 */
export function eePercentToEnantiomericRatio(eePercent: number): EnantiomericRatioResult {
  assertFiniteNumber(eePercent, 'eePercent');
  if (eePercent < -1e-12 || eePercent > 100 + 1e-12) {
    throw new RangeError(`eePercent must lie within [0, 100] (received ${eePercent}).`);
  }
  const clampedEePercent = Math.min(100, Math.max(0, eePercent));
  const eeFraction = clampedEePercent / 100;
  const majorPercent = 50 * (1 + eeFraction);
  const minorPercent = 50 * (1 - eeFraction);
  const ratioMajorToMinor =
    minorPercent <= 1e-15 ? Number.POSITIVE_INFINITY : majorPercent / minorPercent;

  return {
    eePercent: clampedEePercent,
    eeFraction,
    signedEePercent: clampedEePercent,
    majorPercent,
    minorPercent,
    ratioMajorToMinor,
    formattedPercentRatio: formatRatioPercentPair(majorPercent, minorPercent),
  };
}

/**
 * Converts an enantiomeric ratio `first : second` (scale-invariant, e.g. `95 : 5`, `19 : 1`, or `0.95 : 0.05`)
 * into `%ee` and normalized `e.r.`.
 */
export function enantiomericRatioToEePercent(
  firstComponent: number,
  secondComponent: number,
): EnantiomericRatioResult {
  assertFiniteNumber(firstComponent, 'firstComponent');
  assertFiniteNumber(secondComponent, 'secondComponent');
  if (firstComponent < 0 || secondComponent < 0) {
    throw new RangeError(
      `Enantiomeric ratio components must be non-negative (received ${firstComponent}:${secondComponent}).`,
    );
  }
  const total = firstComponent + secondComponent;
  if (total <= 0) {
    throw new RangeError('Sum of enantiomeric ratio components must be strictly positive.');
  }

  const major = Math.max(firstComponent, secondComponent);
  const minor = Math.min(firstComponent, secondComponent);
  const eeFraction = (major - minor) / total;
  const eePercent = 100 * eeFraction;
  const signedEePercent = (100 * (firstComponent - secondComponent)) / total;
  const majorPercent = (100 * major) / total;
  const minorPercent = (100 * minor) / total;
  const ratioMajorToMinor = minor === 0 ? Number.POSITIVE_INFINITY : major / minor;

  return {
    eePercent,
    eeFraction,
    signedEePercent,
    majorPercent,
    minorPercent,
    ratioMajorToMinor,
    formattedPercentRatio: formatRatioPercentPair(majorPercent, minorPercent),
  };
}

/**
 * Computes enantiomeric excess (`%ee`), `e.r.`, and dominant configuration from two chiral chromatographic
 * or spectroscopic integration areas (`areaFirst`, `areaSecond`).
 */
export function analyzeChiralPeakAreas(
  areaFirst: number,
  areaSecond: number,
  labels: [string, string] = ['R', 'S'],
): ChiralPeakAnalysisResult {
  const er = enantiomericRatioToEePercent(areaFirst, areaSecond);
  const total = areaFirst + areaSecond;
  const firstFraction = areaFirst / total;
  const secondFraction = areaSecond / total;
  let majorEnantiomer: string | 'racemic' = 'racemic';
  if (Math.abs(areaFirst - areaSecond) > 1e-12 * total) {
    majorEnantiomer = areaFirst > areaSecond ? labels[0] : labels[1];
  }

  return {
    ...er,
    majorEnantiomer,
    firstFraction,
    secondFraction,
  };
}

/**
 * Computes Biot specific rotation `[alpha]_lambda^T = alpha_obs / (l_dm * c_g/mL)`, ACS journal citation,
 * optional optical purity (`%op`), and optional Horeau nonlinear polarimetric effect audit.
 */
export function computeSpecificRotation(input: SpecificRotationInput): SpecificRotationResult {
  assertFiniteNumber(input.observedRotationDeg, 'observedRotationDeg');

  // Resolve cell path length in dm
  if (input.pathLengthDm !== undefined && input.pathLengthCm !== undefined) {
    throw new RangeError('Specify either pathLengthDm or pathLengthCm, not both.');
  }
  let pathLengthDm: number;
  if (input.pathLengthDm !== undefined) {
    assertFiniteNumber(input.pathLengthDm, 'pathLengthDm');
    pathLengthDm = input.pathLengthDm;
  } else if (input.pathLengthCm !== undefined) {
    assertFiniteNumber(input.pathLengthCm, 'pathLengthCm');
    pathLengthDm = input.pathLengthCm / 10;
  } else {
    throw new RangeError('Path length is required (provide pathLengthDm or pathLengthCm).');
  }
  if (pathLengthDm <= 0) {
    throw new RangeError(`Polarimeter path length must be strictly positive (received ${pathLengthDm} dm).`);
  }

  // Resolve mass concentration in g/mL
  const hasGPerMl = input.concentrationGPerMl !== undefined;
  const hasGPer100Ml = input.concentrationGPer100Ml !== undefined;
  const hasMassAndVol = input.sampleMassG !== undefined || input.solutionVolumeMl !== undefined;
  const specCount = Number(hasGPerMl) + Number(hasGPer100Ml) + Number(hasMassAndVol);
  if (specCount !== 1) {
    throw new RangeError(
      'Specify exactly one concentration source: concentrationGPerMl, concentrationGPer100Ml, or (sampleMassG + solutionVolumeMl).',
    );
  }

  let concentrationGPerMl: number;
  if (hasGPerMl) {
    assertFiniteNumber(input.concentrationGPerMl!, 'concentrationGPerMl');
    concentrationGPerMl = input.concentrationGPerMl!;
  } else if (hasGPer100Ml) {
    assertFiniteNumber(input.concentrationGPer100Ml!, 'concentrationGPer100Ml');
    concentrationGPerMl = input.concentrationGPer100Ml! / 100;
  } else {
    if (input.sampleMassG === undefined || input.solutionVolumeMl === undefined) {
      throw new RangeError('Both sampleMassG and solutionVolumeMl must be provided together.');
    }
    assertFiniteNumber(input.sampleMassG, 'sampleMassG');
    assertFiniteNumber(input.solutionVolumeMl, 'solutionVolumeMl');
    if (input.solutionVolumeMl <= 0) {
      throw new RangeError(`solutionVolumeMl must be strictly positive (received ${input.solutionVolumeMl}).`);
    }
    concentrationGPerMl = input.sampleMassG / input.solutionVolumeMl;
  }

  if (concentrationGPerMl <= 0) {
    throw new RangeError(
      `Mass concentration must be strictly positive (received ${concentrationGPerMl} g/mL).`,
    );
  }

  const temperatureC = input.temperatureC ?? 20;
  assertFiniteNumber(temperatureC, 'temperatureC');
  if (temperatureC + ZERO_CELSIUS_IN_KELVIN <= 0) {
    throw new RangeError(`temperatureC must exceed -273.15 °C (received ${temperatureC} °C).`);
  }

  const wavelengthLabel =
    input.wavelength === undefined ? 'D' : String(input.wavelength).trim() || 'D';
  const concentrationGPer100Ml = concentrationGPerMl * 100;
  const specificRotation = input.observedRotationDeg / (pathLengthDm * concentrationGPerMl);

  const signPrefix = specificRotation > 0 ? '+' : '';
  const solventClause =
    input.solvent && input.solvent.trim().length > 0 ? `, ${input.solvent.trim()}` : '';
  const acsFormattedCitation = `[α]${wavelengthLabel}^${temperatureC} = ${signPrefix}${specificRotation.toFixed(1)} (c ${concentrationGPer100Ml.toFixed(2)}${solventClause})`;

  const result: SpecificRotationResult = {
    specificRotation,
    pathLengthDm,
    concentrationGPerMl,
    concentrationGPer100Ml,
    temperatureC,
    wavelengthLabel,
    acsFormattedCitation,
  };

  if (input.referencePureSpecificRotation !== undefined) {
    assertFiniteNumber(input.referencePureSpecificRotation, 'referencePureSpecificRotation');
    if (input.referencePureSpecificRotation === 0) {
      throw new RangeError('referencePureSpecificRotation cannot be zero.');
    }
    const signedOpticalPurityPercent =
      (100 * specificRotation) / input.referencePureSpecificRotation;
    const opticalPurityPercent = Math.abs(signedOpticalPurityPercent);
    result.opticalPurityPercent = opticalPurityPercent;
    result.signedOpticalPurityPercent = signedOpticalPurityPercent;

    if (input.chiralChromatographyEePercent !== undefined) {
      assertFiniteNumber(input.chiralChromatographyEePercent, 'chiralChromatographyEePercent');
      if (input.chiralChromatographyEePercent < 0 || input.chiralChromatographyEePercent > 100) {
        throw new RangeError('chiralChromatographyEePercent must lie within [0, 100].');
      }
      const horeauDeviationPercent = opticalPurityPercent - input.chiralChromatographyEePercent;
      result.horeauDeviationPercent = horeauDeviationPercent;
      result.hasSignificantHoreauEffect = Math.abs(horeauDeviationPercent) > 1.0;
    }
  }

  return result;
}

/**
 * Computes differential transition-state free energy barrier `DeltaDeltaG‡ = R T ln(s)`
 * from a selectivity ratio `s = k_fast / k_slow >= 1` (applicable to both kinetic resolution `s`
 * and direct asymmetric catalysis `k_major / k_minor = e.r.`).
 */
export function computeEyringSelectivityBarrier(
  selectivityRatio: number,
  options?: { temperatureK?: number; temperatureC?: number },
): EyringBarrierResult {
  if (typeof selectivityRatio !== 'number' || Number.isNaN(selectivityRatio)) {
    throw new RangeError('selectivityRatio must be a valid number >= 1.');
  }
  if (selectivityRatio < 1 - 1e-12) {
    throw new RangeError(
      `selectivityRatio (k_fast / k_slow) must be >= 1 (received ${selectivityRatio}).`,
    );
  }
  const normalizedS = Math.max(1, selectivityRatio);
  const temperatureK = resolveTemperatureK(options);
  const temperatureC = temperatureK - ZERO_CELSIUS_IN_KELVIN;

  const deltaDeltaGJPerMol =
    normalizedS === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : GAS_CONSTANT_R_J_PER_MOL_K * temperatureK * Math.log(normalizedS);
  const deltaDeltaGKjPerMol = deltaDeltaGJPerMol / 1000;
  const deltaDeltaGKcalPerMol = deltaDeltaGJPerMol / JOULES_PER_THERMOCHEMICAL_CALORIE;

  const equivalentDirectEePercent =
    normalizedS === Number.POSITIVE_INFINITY
      ? 100
      : (100 * (normalizedS - 1)) / (normalizedS + 1);
  const equivalentDirectEr = eePercentToEnantiomericRatio(equivalentDirectEePercent);

  return {
    selectivityRatio: normalizedS,
    temperatureK,
    temperatureC,
    deltaDeltaGJPerMol,
    deltaDeltaGKjPerMol,
    deltaDeltaGKcalPerMol,
    equivalentDirectEePercent,
    equivalentDirectEr,
  };
}

/**
 * Inverts `DeltaDeltaG‡ = R T ln(s)` to obtain selectivity factor `s = exp(DeltaDeltaG‡ / (R T))`.
 */
export function invertEyringBarrierToSelectivity(
  deltaDeltaGValue: number,
  unit: FreeEnergyUnit,
  options?: { temperatureK?: number; temperatureC?: number },
): EyringBarrierResult {
  assertFiniteNumber(deltaDeltaGValue, 'deltaDeltaGValue');
  if (deltaDeltaGValue < 0) {
    throw new RangeError(
      `deltaDeltaGValue must be >= 0 for s = k_fast / k_slow >= 1 (received ${deltaDeltaGValue} ${unit}).`,
    );
  }
  const temperatureK = resolveTemperatureK(options);
  let deltaDeltaGJPerMol: number;
  if (unit === 'J/mol') {
    deltaDeltaGJPerMol = deltaDeltaGValue;
  } else if (unit === 'kJ/mol') {
    deltaDeltaGJPerMol = deltaDeltaGValue * 1000;
  } else if (unit === 'kcal/mol') {
    deltaDeltaGJPerMol = deltaDeltaGValue * JOULES_PER_THERMOCHEMICAL_CALORIE;
  } else {
    throw new RangeError(`Unsupported free energy unit: ${String(unit)}.`);
  }

  const s = Math.exp(deltaDeltaGJPerMol / (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK));
  return computeEyringSelectivityBarrier(s, { temperatureK });
}

function kaganSFromConversionAndSubstrateEe(c: number, eeS: number): number {
  const xFast = (1 - c) * (1 - eeS);
  const xSlow = (1 - c) * (1 + eeS);
  if (xSlow > 1 + 1e-11) {
    const maxEeS = Math.min(1, c / (1 - c));
    throw new RangeError(
      `Mass-balance violation: at conversion c = ${c.toFixed(4)}, ee_substrate (${eeS.toFixed(4)}) exceeds the racemic mass-balance ceiling c/(1-c) = ${maxEeS.toFixed(4)}.`,
    );
  }
  if (eeS === 0) {
    return 1;
  }
  if (xSlow >= 1 - 1e-14 || xFast <= 1e-15) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.log(xFast) / Math.log(xSlow);
}

function kaganSFromConversionAndProductEe(c: number, eeP: number): number {
  const yFast = 1 - c * (1 + eeP);
  const ySlow = 1 - c * (1 - eeP);
  if (yFast < -1e-11) {
    const maxEeP = Math.min(1, (1 - c) / c);
    throw new RangeError(
      `Mass-balance violation: at conversion c = ${c.toFixed(4)}, ee_product (${eeP.toFixed(4)}) exceeds the racemic mass-balance ceiling (1-c)/c = ${maxEeP.toFixed(4)}.`,
    );
  }
  if (eeP === 0) {
    return 1;
  }
  if (yFast <= 1e-14 || ySlow >= 1 - 1e-14) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.log(yFast) / Math.log(ySlow);
}

function resolveOptionalFraction(
  fraction: number | undefined,
  percent: number | undefined,
  fieldBaseName: string,
  strictOpenInterval: boolean,
): number | undefined {
  if (fraction !== undefined && percent !== undefined) {
    throw new RangeError(
      `Specify either ${fieldBaseName} or ${fieldBaseName}Percent, not both.`,
    );
  }
  if (fraction !== undefined) {
    assertFiniteNumber(fraction, fieldBaseName);
    if (strictOpenInterval) {
      if (fraction <= 0 || fraction >= 1) {
        throw new RangeError(`${fieldBaseName} must lie strictly within (0, 1) (received ${fraction}).`);
      }
    } else if (fraction < 0 || fraction > 1) {
      throw new RangeError(`${fieldBaseName} must lie within [0, 1] (received ${fraction}).`);
    }
    return fraction;
  }
  if (percent !== undefined) {
    assertFiniteNumber(percent, `${fieldBaseName}Percent`);
    if (strictOpenInterval) {
      if (percent <= 0 || percent >= 100) {
        throw new RangeError(
          `${fieldBaseName}Percent must lie strictly within (0, 100) (received ${percent}).`,
        );
      }
    } else if (percent < 0 || percent > 100) {
      throw new RangeError(
        `${fieldBaseName}Percent must lie within [0, 100] (received ${percent}).`,
      );
    }
    return percent / 100;
  }
  return undefined;
}

/**
 * Exact Kagan kinetic resolution engine (`s = k_fast / k_slow` and `DeltaDeltaG‡ = R T ln(s)`):
 * - From `(conversion c, ee_substrate)`: `s = ln[(1 - c)(1 - ee_S)] / ln[(1 - c)(1 + ee_S)]`
 * - From `(conversion c, ee_product)`: `s = ln[1 - c(1 + ee_P)] / ln[1 - c(1 - ee_P)]`
 * - From `(ee_substrate, ee_product)`: solves exact enantiomeric mass-balance conversion `c = ee_S / (ee_S + ee_P)`
 *   and computes exact `s` without requiring external GC/NMR internal-standard conversion.
 * - From `(conversion c, ee_substrate, ee_product)`: computes dual-ee exact `s` and performs a full mass-balance audit.
 */
export function computeKaganSelectivity(input: KaganSelectivityInput): KaganSelectivityResult {
  const cInput = resolveOptionalFraction(
    input.conversion,
    input.conversionPercent,
    'conversion',
    true,
  );
  const eeSInput = resolveOptionalFraction(
    input.eeSubstrate,
    input.eeSubstratePercent,
    'eeSubstrate',
    false,
  );
  const eePInput = resolveOptionalFraction(
    input.eeProduct,
    input.eeProductPercent,
    'eeProduct',
    false,
  );

  const temperatureK = resolveTemperatureK({
    temperatureK: input.temperatureK,
    temperatureC: input.temperatureC,
  });

  const providedCount =
    Number(cInput !== undefined) +
    Number(eeSInput !== undefined) +
    Number(eePInput !== undefined);

  if (providedCount < 2) {
    throw new RangeError(
      'At least two of {conversion, eeSubstrate, eeProduct} are required to determine Kagan selectivity s.',
    );
  }

  let c: number;
  let eeS: number;
  let eeP: number;
  let sFactor: number;
  let mode: KaganInputMode;
  let massBalanceAudit: KaganMassBalanceAudit | undefined;

  if (cInput !== undefined && eeSInput !== undefined && eePInput === undefined) {
    mode = 'conversion-and-substrate-ee';
    c = cInput;
    eeS = eeSInput;
    sFactor = kaganSFromConversionAndSubstrateEe(c, eeS);
    eeP = Math.min(1, ((1 - c) / c) * eeS);
  } else if (cInput !== undefined && eePInput !== undefined && eeSInput === undefined) {
    mode = 'conversion-and-product-ee';
    c = cInput;
    eeP = eePInput;
    sFactor = kaganSFromConversionAndProductEe(c, eeP);
    eeS = Math.min(1, (c / (1 - c)) * eeP);
  } else if (cInput === undefined && eeSInput !== undefined && eePInput !== undefined) {
    mode = 'dual-substrate-product-ee';
    eeS = eeSInput;
    eeP = eePInput;
    if (eeS === 0 && eeP === 0) {
      throw new RangeError(
        'Conversion c = ee_S / (ee_S + ee_P) is indeterminate (0/0) when both eeSubstrate and eeProduct are 0; supply conversion explicitly.',
      );
    }
    if (eeS === 0 || eeP === 0) {
      throw new RangeError(
        'In a racemic kinetic resolution at c in (0, 1), eeSubstrate and eeProduct cannot have only one equal to zero ((1 - c)*ee_S = c*ee_P).',
      );
    }
    c = eeS / (eeS + eeP);
    sFactor = kaganSFromConversionAndSubstrateEe(c, eeS);
  } else {
    // All three (conversion, eeSubstrate, eeProduct) provided: overdetermined mass-balance audit
    mode = 'overdetermined-mass-balance-audit';
    const measuredC = cInput!;
    eeS = eeSInput!;
    eeP = eePInput!;

    const tolerance = input.massBalanceTolerance ?? 0.02;
    assertFiniteNumber(tolerance, 'massBalanceTolerance');
    if (tolerance < 0) {
      throw new RangeError('massBalanceTolerance must be non-negative.');
    }

    if (eeS === 0 && eeP === 0) {
      c = measuredC;
      sFactor = 1;
      massBalanceAudit = {
        measuredConversion: measuredC,
        inferredConversionFromDualEe: measuredC,
        conversionDiscrepancy: 0,
        sFromSubstrate: 1,
        sFromProduct: 1,
        sFromDualEe: 1,
        isMassBalanceConsistent: true,
      };
    } else if (eeS === 0 || eeP === 0) {
      throw new RangeError(
        'Inconsistent kinetic resolution measurement: one of {eeSubstrate, eeProduct} is 0 while the other is non-zero.',
      );
    } else {
      const sFromSubstrate =
        (1 - measuredC) * (1 + eeS) <= 1 + 1e-11
          ? kaganSFromConversionAndSubstrateEe(measuredC, eeS)
          : null;
      const sFromProduct =
        1 - measuredC * (1 + eeP) >= -1e-11
          ? kaganSFromConversionAndProductEe(measuredC, eeP)
          : null;
      const inferredC = eeS / (eeS + eeP);
      const sFromDualEe = kaganSFromConversionAndSubstrateEe(inferredC, eeS);
      const discrepancy = Math.abs(measuredC - inferredC);
      c = inferredC;
      sFactor = sFromDualEe;
      massBalanceAudit = {
        measuredConversion: measuredC,
        inferredConversionFromDualEe: inferredC,
        conversionDiscrepancy: discrepancy,
        sFromSubstrate,
        sFromProduct,
        sFromDualEe,
        isMassBalanceConsistent:
          discrepancy <= tolerance && sFromSubstrate !== null && sFromProduct !== null,
      };
    }
  }

  const barrier = computeEyringSelectivityBarrier(sFactor, { temperatureK });
  const eeSubstratePercent = 100 * eeS;
  const eeProductPercent = 100 * eeP;
  const erSubstrate = eePercentToEnantiomericRatio(eeSubstratePercent);
  const erProduct = eePercentToEnantiomericRatio(eeProductPercent);

  const remainingFastSubstrateFraction = Math.max(0, 0.5 * (1 - c) * (1 - eeS));
  const remainingSlowSubstrateFraction = Math.min(0.5, 0.5 * (1 - c) * (1 + eeS));

  return {
    sFactor,
    conversion: c,
    conversionPercent: 100 * c,
    eeSubstrate: eeS,
    eeSubstratePercent,
    erSubstrate,
    eeProduct: eeP,
    eeProductPercent,
    erProduct,
    remainingFastSubstrateFraction,
    remainingSlowSubstrateFraction,
    temperatureK: barrier.temperatureK,
    temperatureC: barrier.temperatureC,
    deltaDeltaGJPerMol: barrier.deltaDeltaGJPerMol,
    deltaDeltaGKjPerMol: barrier.deltaDeltaGKjPerMol,
    deltaDeltaGKcalPerMol: barrier.deltaDeltaGKcalPerMol,
    selectivityTier: classifyKaganSelectivity(sFactor),
    mode,
    ...(massBalanceAudit !== undefined ? { massBalanceAudit } : {}),
  };
}

function buildForwardPrediction(
  sFactor: number,
  conversion: number,
  eeSubstrate: number,
  eeProduct: number,
): KaganForwardPredictionResult {
  const eeSubstratePercent = 100 * eeSubstrate;
  const eeProductPercent = 100 * eeProduct;
  return {
    sFactor,
    conversion,
    conversionPercent: 100 * conversion,
    recoveredSubstrateMaxYieldPercent: 100 * (1 - conversion),
    productMaxYieldPercent: 100 * conversion,
    eeSubstrate,
    eeSubstratePercent,
    erSubstrate: eePercentToEnantiomericRatio(eeSubstratePercent),
    eeProduct,
    eeProductPercent,
    erProduct: eePercentToEnantiomericRatio(eeProductPercent),
  };
}

/**
 * Solves the transcendental Kagan equation `u^s + u - 2(1 - c) = 0` (where `u = (1 - c)(1 + ee_S)`)
 * via safeguarded Newton-Raphson + bisection to predict exact `(ee_substrate, ee_product)`
 * at any conversion `c in (0, 1)` for a given selectivity factor `s >= 1`.
 */
export function predictKaganKineticResolution(
  sFactor: number,
  conversion: number,
): KaganForwardPredictionResult {
  if (typeof sFactor !== 'number' || Number.isNaN(sFactor) || sFactor < 1) {
    throw new RangeError(`sFactor must be >= 1 (received ${String(sFactor)}).`);
  }
  assertFiniteNumber(conversion, 'conversion');
  if (conversion <= 0 || conversion >= 1) {
    throw new RangeError(`conversion must lie strictly within (0, 1) (received ${conversion}).`);
  }

  if (sFactor === 1) {
    return buildForwardPrediction(1, conversion, 0, 0);
  }

  if (sFactor === Number.POSITIVE_INFINITY) {
    if (conversion <= 0.5) {
      const eeS = conversion / (1 - conversion);
      return buildForwardPrediction(sFactor, conversion, eeS, 1);
    }
    const eeP = (1 - conversion) / conversion;
    return buildForwardPrediction(sFactor, conversion, 1, eeP);
  }

  // Solve f(u) = u^s + u - 2(1 - c) = 0 on [lo, hi] = [1 - c, min(1, 2(1 - c))].
  // Notice f(1 - c) = (1 - c)^s - (1 - c) < 0 and f(1) = 2c > 0, with f'(u) = s*u^(s-1) + 1 > 1.
  let lo = 1 - conversion;
  let hi = Math.min(1, 2 * (1 - conversion));
  let u = 0.5 * (lo + hi);

  for (let iter = 0; iter < 80; iter += 1) {
    const uPowSMinus1 = Math.pow(u, sFactor - 1);
    const uPowS = uPowSMinus1 * u;
    const f = uPowS + u - 2 * (1 - conversion);
    if (Math.abs(f) <= 1e-15) {
      break;
    }
    if (f < 0) {
      lo = u;
    } else {
      hi = u;
    }
    const df = sFactor * uPowSMinus1 + 1;
    const nextNewton = u - f / df;
    if (nextNewton > lo && nextNewton < hi) {
      u = nextNewton;
    } else {
      u = 0.5 * (lo + hi);
    }
    if (hi - lo <= 1e-15 * Math.max(1, u)) {
      break;
    }
  }

  const eeSubstrate = Math.min(1, Math.max(0, u / (1 - conversion) - 1));
  const eeProduct = Math.min(1, Math.max(0, ((1 - conversion) / conversion) * eeSubstrate));

  return buildForwardPrediction(sFactor, conversion, eeSubstrate, eeProduct);
}

/**
 * Computes the exact conversion `c` required to enrich unreacted recovered substrate to a target
 * fractional enantiomeric excess `targetEeSubstrate in (0, 1)` given Kagan selectivity `s > 1`:
 * `(1 - c)^(s - 1) = (1 - ee_S) / (1 + ee_S)^s`.
 */
export function solveKaganConversionForTargetSubstrateEe(
  sFactor: number,
  targetEeSubstrate: number,
): KaganForwardPredictionResult {
  if (typeof sFactor !== 'number' || Number.isNaN(sFactor) || sFactor <= 1) {
    throw new RangeError(
      `sFactor must be strictly greater than 1 to enrich substrate ee (received ${String(sFactor)}).`,
    );
  }
  assertFiniteNumber(targetEeSubstrate, 'targetEeSubstrate');
  if (targetEeSubstrate <= 0 || targetEeSubstrate >= 1) {
    throw new RangeError(
      `targetEeSubstrate must lie strictly within (0, 1) (received ${targetEeSubstrate}).`,
    );
  }

  if (sFactor === Number.POSITIVE_INFINITY) {
    // At s -> infinity, ee_S = c / (1 - c) => c = ee_S / (1 + ee_S)
    const c = targetEeSubstrate / (1 + targetEeSubstrate);
    return buildForwardPrediction(sFactor, c, targetEeSubstrate, 1);
  }

  const lnOneMinusC =
    (Math.log(1 - targetEeSubstrate) - sFactor * Math.log(1 + targetEeSubstrate)) /
    (sFactor - 1);
  const oneMinusC = Math.exp(lnOneMinusC);
  const conversion = 1 - oneMinusC;
  const eeProduct = Math.min(1, ((1 - conversion) / conversion) * targetEeSubstrate);

  return buildForwardPrediction(sFactor, conversion, targetEeSubstrate, eeProduct);
}

/**
 * Solves the transcendental Kagan product equation `[1 - c(1 - ee_P)]^s - [1 - c(1 + ee_P)] = 0`
 * on its convex monotonic bracket `(c_min, 1 / (1 + ee_P)]` to determine the exact conversion `c`
 * at which formed product exhibits `targetEeProduct` (feasible iff `0 < ee_P < (s - 1) / (s + 1)`).
 */
export function solveKaganConversionForTargetProductEe(
  sFactor: number,
  targetEeProduct: number,
): KaganForwardPredictionResult {
  if (typeof sFactor !== 'number' || Number.isNaN(sFactor) || sFactor <= 1) {
    throw new RangeError(
      `sFactor must be strictly greater than 1 (received ${String(sFactor)}).`,
    );
  }
  assertFiniteNumber(targetEeProduct, 'targetEeProduct');
  if (targetEeProduct <= 0 || targetEeProduct >= 1) {
    throw new RangeError(
      `targetEeProduct must lie strictly within (0, 1) (received ${targetEeProduct}).`,
    );
  }

  if (sFactor === Number.POSITIVE_INFINITY) {
    // At s -> infinity, product has ee_P = 1 for c <= 0.5, and ee_P = (1 - c) / c for c > 0.5 => c = 1 / (1 + ee_P)
    const c = 1 / (1 + targetEeProduct);
    return buildForwardPrediction(sFactor, c, 1, targetEeProduct);
  }

  const maxInitialProductEe = (sFactor - 1) / (sFactor + 1);
  if (targetEeProduct >= maxInitialProductEe - 1e-14) {
    throw new RangeError(
      `targetEeProduct (${targetEeProduct.toFixed(4)}) is unreachable for s = ${sFactor}: maximum initial product ee at c -> 0+ is (s - 1)/(s + 1) = ${maxInitialProductEe.toFixed(4)}.`,
    );
  }

  // g(c) = [1 - c(1 - e)]^s - [1 - c(1 + e)] has g(0) = 0, g'(0) < 0, g''(c) > 0, and unique stationary minimum c_min > 0:
  // 1 - c_min(1 - e) = [(1 + e) / (s(1 - e))]^(1 / (s - 1)).
  // On [c_min, c_max] with c_max = 1 / (1 + e), g(c_min) < 0 < g(c_max) and g'(c) > 0 strictly.
  const e = targetEeProduct;
  const stationaryBase = Math.pow((1 + e) / (sFactor * (1 - e)), 1 / (sFactor - 1));
  let lo = (1 - stationaryBase) / (1 - e);
  let hi = 1 / (1 + e);
  let c = 0.5 * (lo + hi);

  for (let iter = 0; iter < 80; iter += 1) {
    const baseSlow = 1 - c * (1 - e);
    const powSMinus1 = Math.pow(baseSlow, sFactor - 1);
    const g = powSMinus1 * baseSlow - (1 - c * (1 + e));
    if (Math.abs(g) <= 1e-15) {
      break;
    }
    if (g < 0) {
      lo = c;
    } else {
      hi = c;
    }
    const dg = -sFactor * (1 - e) * powSMinus1 + (1 + e);
    const nextNewton = dg > 0 ? c - g / dg : 0.5 * (lo + hi);
    if (nextNewton > lo && nextNewton < hi) {
      c = nextNewton;
    } else {
      c = 0.5 * (lo + hi);
    }
    if (hi - lo <= 1e-15) {
      break;
    }
  }

  const eeSubstrate = Math.min(1, (c / (1 - c)) * e);
  return buildForwardPrediction(sFactor, c, eeSubstrate, e);
}
