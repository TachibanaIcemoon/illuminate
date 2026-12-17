/**
 * Photoreactor Beer-Lambert Penetration Depth (l_90% / l_99%) &
 * Photon-Equivalents Scale-Up Planner.
 *
 * Pure deterministic photochemistry and continuous-flow / batch photoreactor
 * engineering engine implementing:
 * - Decadic Beer-Lambert optical attenuation depths (l_50%, l_90%, l_99%, l_99.9%)
 * - Total absorbed light fraction (1 - 10^(-A)), transmittance 10^(-A), and
 *   multi-chromophore inner-filter competitive photon partitioning
 * - Dark-zone mixing starvation diagnostics across batch flasks/vials vs
 *   microflow fluoropolymer (PFA/FEP) tubing inner diameters (one-sided &
 *   radial-symmetric 360° wrap-around illumination geometries)
 * - Planck-Einstein monochromatic photon energetics, absorbed vs incident
 *   photon flux (einstein/s), irradiation duration & microflow residence-time
 *   planning for target photon equivalents (einstein / mol substrate)
 */

/** Exact SI 2019 Planck constant h in J*s. */
export const PLANCK_CONSTANT_J_S = 6.62607015e-34;

/** Exact SI speed of light in vacuum c in m/s. */
export const SPEED_OF_LIGHT_M_PER_S = 2.99792458e8;

/** Exact SI 2019 Avogadro constant N_A in mol^-1. */
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

/** Exact SI 2019 elementary charge e in J/eV (C). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Standard commercial PFA / FEP microflow photoreactor tubing inner diameters in mm. */
export const STANDARD_MICROFLOW_TUBING_IDS_MM: readonly number[] = [
  0.25, 0.5, 0.8, 1.0, 1.6, 2.4, 3.2, 4.0,
];

export type PhotoreactorVesselType =
  | 'batch-flask'
  | 'batch-vial'
  | 'microflow-tubing'
  | 'cuvette';

export type IlluminationGeometry = 'one-sided' | 'radial-symmetric';

export type OpticalAttenuationRegime =
  | 'photon-slip-optically-thin'
  | 'optimal-uniform-penetration'
  | 'moderate-attenuation-gradient'
  | 'severe-dark-zone-starvation';

export type PhotonEquivalentsBasis = 'absorbed' | 'incident';

/** Competing absorbing species contributing to inner-filter parasitic photon loss. */
export interface CompetingChromophore {
  /** Label of competing chromophore (e.g., colored substrate, EDA byproduct, additive). */
  name: string;
  /** Molar decadic extinction coefficient epsilon at irradiation wavelength (M^-1 cm^-1). */
  epsilonMolarCm: number;
  /** Molar concentration in solution (M = mol/L). */
  concentrationM: number;
}

export interface BeerLambertPenetrationInput {
  /** Molar decadic extinction coefficient epsilon of primary photoactive species (M^-1 cm^-1). */
  epsilonMolarCm: number;
  /** Molar concentration c of primary photoactive species (M = mol/L). */
  concentrationM: number;
  /** Reactor optical path length or vessel/tubing inner diameter L (cm). */
  pathLengthCm: number;
  /** Optional competing chromophores causing inner-filter screening at the same wavelength. */
  competingAbsorbers?: readonly CompetingChromophore[];
  /** Vessel category used for scale-up diagnostics (default: 'batch-flask'). */
  reactorType?: PhotoreactorVesselType;
  /** Illumination geometry: single-beam 'one-sided' or 360-degree 'radial-symmetric' (default: 'one-sided'). */
  illuminationGeometry?: IlluminationGeometry;
}

export interface BeerLambertPenetrationResult {
  /** Primary linear decadic attenuation coefficient alpha_primary = epsilon * c (cm^-1). */
  primaryAttenuationPerCm: number;
  /** Competing inner-filter linear decadic attenuation coefficient sum(epsilon_i * c_i) (cm^-1). */
  competitorAttenuationPerCm: number;
  /** Total linear decadic attenuation coefficient alpha_total (cm^-1). */
  totalAttenuationPerCm: number;
  /** Decadic absorbance of primary species across path length L (unitless). */
  primaryAbsorbance: number;
  /** Decadic absorbance of competing species across path length L (unitless). */
  competitorAbsorbance: number;
  /** Total solution decadic absorbance A_total = alpha_total * L (unitless). */
  totalAbsorbance: number;
  /** Optical depth where 50% of incident photons are absorbed (cm). */
  l50Cm: number;
  /** Optical depth where 50% of incident photons are absorbed (mm). */
  l50Mm: number;
  /** Optical depth l_90 = 1 / alpha_total where 90% of incident photons are absorbed (cm). */
  l90Cm: number;
  /** Optical depth l_90 in mm. */
  l90Mm: number;
  /** Optical depth l_99 = 2 / alpha_total where 99% of incident photons are absorbed (cm). */
  l99Cm: number;
  /** Optical depth l_99 in mm. */
  l99Mm: number;
  /** Optical depth l_99.9 = 3 / alpha_total where 99.9% of incident photons are absorbed (cm). */
  l999Cm: number;
  /** Optical depth l_99.9 in mm. */
  l999Mm: number;
  /** Intrinsic primary-only 99% attenuation depth 2 / (epsilon * c) without competitors (cm). */
  intrinsicPrimaryL99Cm: number;
  /** Fraction of incident light transmitted through path L: T = 10^(-A_total). */
  transmittanceFraction: number;
  /** Total inner-filter / solution light attenuation fraction: 1 - 10^(-A_total). */
  totalAbsorbedFraction: number;
  /** Share of absorbed photons captured productively by primary chromophore: alpha_primary / alpha_total. */
  primaryPhotonPartitionFraction: number;
  /** Net fraction of incident photons productively absorbed by primary chromophore. */
  productiveAbsorbedFraction: number;
  /** Net fraction of incident photons parasitically lost to competing inner-filter absorbers. */
  innerFilterLossFraction: number;
  /** Ratio of productive absorption with competitors vs competitor-free primary absorption (1 - 10^(-A_primary)). */
  innerFilterRetentionRatio: number;
  /** Ratio of reactor optical path length L to l_99. */
  pathToL99Ratio: number;
  /** True when unilluminated region beyond l_99 exists inside the vessel cross-section. */
  hasDarkZone: boolean;
  /** Fraction of optical diameter/chord lying beyond the 99% attenuation horizon l_99. */
  linearDarkZoneFraction: number;
  /** Volumetric/cross-sectional fraction of reactor lying beyond the 99% attenuation horizon l_99. */
  volumetricDarkZoneFraction: number;
  /** True when >= 50% of linear effective depth or volume suffers dark-zone mixing starvation. */
  darkZoneMixingStarvation: boolean;
  /** Classified optical attenuation regime for engineering diagnostics. */
  opticalRegime: OpticalAttenuationRegime;
  /** Largest standard commercial PFA/FEP microflow tubing ID (mm) avoiding a dark core. */
  recommendedMicroflowIdMm: number;
  /** Actionable diagnostics and scale-up warnings. */
  warnings: string[];
}

export interface SpatialIrradiancePoint {
  /** Distance x from irradiated reactor wall (cm). */
  depthCm: number;
  /** Distance x from irradiated reactor wall (mm). */
  depthMm: number;
  /** Cumulative absorbance A(x) = alpha_total * x up to depth x. */
  cumulativeAbsorbance: number;
  /** Local relative irradiance I(x) / I_0 = 10^(-alpha_total * x). */
  relativeIrradiance: number;
  /** Cumulative fraction of incident light absorbed within [0, x]: 1 - 10^(-alpha_total * x). */
  cumulativeAbsorbedFraction: number;
}

export interface PhotoreactorScaleUpInput {
  /** Monochromatic / peak irradiation wavelength lambda (nm). */
  wavelengthNm: number;
  /** Molar decadic extinction coefficient epsilon of primary photoactive species (M^-1 cm^-1). */
  epsilonMolarCm: number;
  /** Molar concentration of primary photoactive species (M = mol/L). */
  chromophoreConcentrationM: number;
  /** Reactor optical path length or tubing inner diameter L (cm). */
  pathLengthCm: number;
  /** Total reaction volume to process in the batch or flow campaign (mL). */
  reactionVolumeMl: number;
  /** Limiting substrate molar concentration (M). Provide either this or substrateMoles. */
  substrateConcentrationM?: number;
  /** Limiting substrate total molar amount (mol). Provide either this or substrateConcentrationM. */
  substrateMoles?: number;
  /** Target photon equivalents (einstein / mol substrate). Optional if quantumYield is provided. */
  targetPhotonEquivalents?: number;
  /** Reaction quantum yield Phi (mol product / einstein absorbed). Used to derive targetPhotonEquivalents if omitted. */
  quantumYield?: number;
  /** Target fractional substrate conversion in (0, 1] when deriving photon equivalents from quantumYield (default: 1.0). */
  targetConversionFraction?: number;
  /** Whether targetPhotonEquivalents is defined on 'absorbed' (default) or 'incident' photon basis. */
  photonEquivalentsBasis?: PhotonEquivalentsBasis;
  /** Optical radiant power emitted by lamp/LED at wavelengthNm (W = J/s). Provide this or incidentPhotonFluxEinsteinPerS. */
  opticalPowerW?: number;
  /** Fraction in (0, 1] of opticalPowerW geometrically coupled into the reaction solution (default: 1.0). */
  opticalCouplingEfficiency?: number;
  /** Direct chemical-actinometry incident molar photon flux q_n,p^0 (einstein/s = mol photons/s). */
  incidentPhotonFluxEinsteinPerS?: number;
  /** Optional competing chromophores causing inner-filter parasitic absorption. */
  competingAbsorbers?: readonly CompetingChromophore[];
  /** Vessel type (default: 'batch-flask'). */
  reactorType?: PhotoreactorVesselType;
  /** Illumination geometry (default: 'one-sided'). */
  illuminationGeometry?: IlluminationGeometry;
  /** Active irradiated coil volume for continuous-flow residence-time calculation (mL). */
  irradiatedFlowVolumeMl?: number;
  /** Active irradiated microflow tubing length (m); computes irradiatedFlowVolumeMl from cylindrical ID = pathLengthCm if irradiatedFlowVolumeMl is omitted. */
  flowTubingLengthM?: number;
  /** Optional product molecular weight (g/mol) for mass throughput reporting (g/h, g/day). */
  productMolarMassGPerMol?: number;
  /** Expected chemical yield fraction in (0, 1] for isolated product productivity (default: 1.0). */
  expectedChemicalYieldFraction?: number;
}

export interface PhotoreactorScaleUpResult {
  /** Embedded Beer-Lambert penetration depth, inner-filter, and dark-zone analysis. */
  optics: BeerLambertPenetrationResult;
  /** Energy of a single photon at wavelengthNm (J). */
  photonEnergyJ: number;
  /** Energy of a single photon at wavelengthNm (eV). */
  photonEnergyEv: number;
  /** Energy of 1 einstein (1 mol of photons) at wavelengthNm (J/mol). */
  einsteinEnergyJPerMol: number;
  /** Energy of 1 einstein (1 mol of photons) at wavelengthNm (kJ/mol). */
  einsteinEnergyKjPerMol: number;
  /** Effective incident optical power entering the reactor window (W). */
  effectiveIncidentOpticalPowerW: number;
  /** Incident molar photon flux entering the reactor (einstein/s = mol photons/s). */
  incidentPhotonFluxEinsteinPerS: number;
  /** Incident molar photon flux in mmol photons/min. */
  incidentPhotonFluxMmolPerMin: number;
  /** Productively absorbed molar photon flux by primary chromophore (einstein/s). */
  productiveAbsorbedPhotonFluxEinsteinPerS: number;
  /** Productively absorbed molar photon flux in mmol photons/min. */
  productiveAbsorbedPhotonFluxMmolPerMin: number;
  /** Total limiting substrate amount in campaign volume (mol). */
  substrateMoles: number;
  /** Limiting substrate molar concentration (M). */
  substrateConcentrationM: number;
  /** Target photon equivalents applied for planning (einstein / mol substrate). */
  targetPhotonEquivalents: number;
  /** Basis on which targetPhotonEquivalents was applied ('absorbed' or 'incident'). */
  photonEquivalentsBasis: PhotonEquivalentsBasis;
  /** Total productively absorbed photons required for campaign (einstein). */
  requiredAbsorbedPhotonsEinstein: number;
  /** Total incident photons required for campaign accounting for transmittance slip & inner-filter losses (einstein). */
  requiredIncidentPhotonsEinstein: number;
  /** Campaign irradiation time accounting for Beer-Lambert transmittance & inner-filter absorption (s). */
  irradiationTimeAbsorbedBasisSec: number;
  /** Campaign irradiation time assuming 100% incident photon capture (s). */
  irradiationTimeIncidentBasisSec: number;
  /** Selected required campaign irradiation duration (s). */
  requiredIrradiationTimeSec: number;
  /** Selected required campaign irradiation duration (min). */
  requiredIrradiationTimeMin: number;
  /** Selected required campaign irradiation duration (h). */
  requiredIrradiationTimeHours: number;
  /** Active irradiated reactor volume used for flow/volumetric metrics (mL). */
  activeIrradiatedVolumeMl: number;
  /** Volumetric rate of productive photon absorption in active volume (mmol photons * L^-1 * min^-1). */
  volumetricPhotonAbsorptionRateMmolPerLMin: number;
  /** Required continuous-flow residence time tau inside activeIrradiatedVolumeMl (s). */
  flowResidenceTimeSec: number;
  /** Required continuous-flow residence time tau (min). */
  flowResidenceTimeMin: number;
  /** Optimal continuous-flow pump rate Q = V_active / tau (mL/min). */
  recommendedFlowRateMlPerMin: number;
  /** Steady-state substrate/product molar throughput (mmol/h). */
  molarProductivityMmolPerHour: number;
  /** Steady-state product mass throughput (g/h) if productMolarMassGPerMol is provided, else null. */
  massProductivityGPerHour: number | null;
  /** Steady-state product mass throughput (g/day) if productMolarMassGPerMol is provided, else null. */
  massProductivityGPerDay: number | null;
}

export interface BatchVsMicroflowComparisonInput {
  /** Monochromatic irradiation wavelength (nm). */
  wavelengthNm: number;
  /** Primary chromophore molar extinction coefficient (M^-1 cm^-1). */
  epsilonMolarCm: number;
  /** Primary chromophore concentration (M). */
  chromophoreConcentrationM: number;
  /** Limiting substrate concentration (M). */
  substrateConcentrationM: number;
  /** Total campaign solution volume to process (mL). */
  campaignVolumeMl: number;
  /** Target absorbed photon equivalents (einstein / mol substrate). */
  targetPhotonEquivalents: number;
  /** Batch flask/vessel internal optical diameter (cm). */
  batchDiameterCm: number;
  /** Coupled optical power reaching the batch vessel (W). */
  batchOpticalPowerW: number;
  /** Batch illumination geometry (default: 'one-sided'). */
  batchIlluminationGeometry?: IlluminationGeometry;
  /** Microflow tubing inner diameter (mm). */
  microflowTubingIdMm: number;
  /** Active irradiated microflow coil volume (mL). */
  microflowCoilVolumeMl: number;
  /** Coupled optical power reaching the microflow coil (W). */
  microflowOpticalPowerW: number;
  /** Microflow illumination geometry (default: 'radial-symmetric'). */
  microflowIlluminationGeometry?: IlluminationGeometry;
  /** Optional competing inner-filter chromophores present in the reaction mixture. */
  competingAbsorbers?: readonly CompetingChromophore[];
}

export interface BatchVsMicroflowComparisonResult {
  batch: PhotoreactorScaleUpResult;
  microflow: PhotoreactorScaleUpResult;
  /** Reduction in volumetric dark-zone fraction: batch.volumetricDarkZone - microflow.volumetricDarkZone. */
  volumetricDarkZoneReduction: number;
  /** True when batch suffers dark-zone mixing starvation and microflow eliminates it. */
  eliminatesDarkZoneStarvation: boolean;
  /** Ratio of microflow molar productivity to batch molar productivity. */
  productivityGainFactor: number;
  /** Summary recommendation comparing the batch flask vs microflow coil configuration. */
  recommendation: string;
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number (received ${String(value)}).`);
  }
}

/**
 * Computes 1 - 10^(-A) accurately across both tiny A (avoiding catastrophic
 * floating-point cancellation) and large A (avoiding NaN/underflow issues).
 */
export function computeDecadicAbsorbedFraction(absorbance: number): number {
  assertNonNegativeFinite(absorbance, 'absorbance');
  if (absorbance === 0) {
    return 0;
  }
  if (absorbance < 1e-8) {
    return -Math.expm1(-absorbance * Math.LN10);
  }
  return 1 - Math.pow(10, -absorbance);
}

/**
 * Computes monochromatic photon and einstein (1 mol photons) energies at lambda (nm).
 */
export function computeEinsteinPhotonEnergy(wavelengthNm: number): {
  photonEnergyJ: number;
  photonEnergyEv: number;
  einsteinEnergyJPerMol: number;
  einsteinEnergyKjPerMol: number;
} {
  assertPositiveFinite(wavelengthNm, 'wavelengthNm');
  const wavelengthM = wavelengthNm * 1e-9;
  const photonEnergyJ = (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S) / wavelengthM;
  const photonEnergyEv = photonEnergyJ / ELEMENTARY_CHARGE_C;
  const einsteinEnergyJPerMol = photonEnergyJ * AVOGADRO_CONSTANT_PER_MOL;
  const einsteinEnergyKjPerMol = einsteinEnergyJPerMol / 1000;
  return {
    photonEnergyJ,
    photonEnergyEv,
    einsteinEnergyJPerMol,
    einsteinEnergyKjPerMol,
  };
}

/**
 * Evaluates Beer-Lambert optical penetration depths (l_50, l_90, l_99, l_99.9),
 * inner-filter competitive photon absorption, dark-zone mixing starvation, and
 * recommended microflow tubing inner diameter.
 */
export function computeBeerLambertPenetration(
  input: BeerLambertPenetrationInput,
): BeerLambertPenetrationResult {
  assertPositiveFinite(input.epsilonMolarCm, 'epsilonMolarCm');
  assertPositiveFinite(input.concentrationM, 'concentrationM');
  assertPositiveFinite(input.pathLengthCm, 'pathLengthCm');

  const reactorType: PhotoreactorVesselType = input.reactorType ?? 'batch-flask';
  const illuminationGeometry: IlluminationGeometry =
    input.illuminationGeometry ?? 'one-sided';

  const primaryAttenuationPerCm = input.epsilonMolarCm * input.concentrationM;

  let competitorAttenuationPerCm = 0;
  if (input.competingAbsorbers !== undefined) {
    for (let i = 0; i < input.competingAbsorbers.length; i += 1) {
      const comp = input.competingAbsorbers[i]!;
      assertNonNegativeFinite(
        comp.epsilonMolarCm,
        `competingAbsorbers[${String(i)}].epsilonMolarCm`,
      );
      assertNonNegativeFinite(
        comp.concentrationM,
        `competingAbsorbers[${String(i)}].concentrationM`,
      );
      competitorAttenuationPerCm += comp.epsilonMolarCm * comp.concentrationM;
    }
  }

  const totalAttenuationPerCm = primaryAttenuationPerCm + competitorAttenuationPerCm;
  const primaryAbsorbance = primaryAttenuationPerCm * input.pathLengthCm;
  const competitorAbsorbance = competitorAttenuationPerCm * input.pathLengthCm;
  const totalAbsorbance = totalAttenuationPerCm * input.pathLengthCm;

  const l50Cm = Math.LOG10E * Math.LN2 / totalAttenuationPerCm;
  const l90Cm = 1 / totalAttenuationPerCm;
  const l99Cm = 2 / totalAttenuationPerCm;
  const l999Cm = 3 / totalAttenuationPerCm;
  const intrinsicPrimaryL99Cm = 2 / primaryAttenuationPerCm;

  const l50Mm = l50Cm * 10;
  const l90Mm = l90Cm * 10;
  const l99Mm = l99Cm * 10;
  const l999Mm = l999Cm * 10;

  const transmittanceFraction = Math.pow(10, -totalAbsorbance);
  const totalAbsorbedFraction = computeDecadicAbsorbedFraction(totalAbsorbance);
  const primaryPhotonPartitionFraction =
    primaryAttenuationPerCm / totalAttenuationPerCm;
  const productiveAbsorbedFraction =
    totalAbsorbedFraction * primaryPhotonPartitionFraction;
  const innerFilterLossFraction =
    totalAbsorbedFraction * (competitorAttenuationPerCm / totalAttenuationPerCm);

  const competitorFreePrimaryAbsorbed =
    computeDecadicAbsorbedFraction(primaryAbsorbance);
  const innerFilterRetentionRatio =
    competitorFreePrimaryAbsorbed > 0
      ? productiveAbsorbedFraction / competitorFreePrimaryAbsorbed
      : 1;

  const pathToL99Ratio = input.pathLengthCm / l99Cm;

  // Effective distance from irradiated wall(s) before 99% light extinction:
  // - one-sided: beam traverses full path L from one side -> dark zone starts at x = l_99
  // - radial-symmetric: light enters from all sides around diameter D = L -> dark core starts when R = L/2 > l_99
  let linearDarkZoneFraction: number;
  let volumetricDarkZoneFraction: number;
  if (illuminationGeometry === 'radial-symmetric') {
    linearDarkZoneFraction = Math.max(0, 1 - (2 * l99Cm) / input.pathLengthCm);
    volumetricDarkZoneFraction = linearDarkZoneFraction * linearDarkZoneFraction;
  } else {
    linearDarkZoneFraction = Math.max(0, 1 - l99Cm / input.pathLengthCm);
    volumetricDarkZoneFraction = linearDarkZoneFraction;
  }

  const hasDarkZone = linearDarkZoneFraction > 0;
  const darkZoneMixingStarvation =
    linearDarkZoneFraction >= 0.5 || volumetricDarkZoneFraction >= 0.5;

  let opticalRegime: OpticalAttenuationRegime;
  if (totalAbsorbance < 0.3010299956639812) {
    opticalRegime = 'photon-slip-optically-thin';
  } else if (!hasDarkZone) {
    opticalRegime = 'optimal-uniform-penetration';
  } else if (!darkZoneMixingStarvation) {
    opticalRegime = 'moderate-attenuation-gradient';
  } else {
    opticalRegime = 'severe-dark-zone-starvation';
  }

  const maxNoDarkZoneIdMm =
    illuminationGeometry === 'radial-symmetric' ? 2 * l99Mm : l99Mm;
  let recommendedMicroflowIdMm = STANDARD_MICROFLOW_TUBING_IDS_MM[0]!;
  for (let i = 0; i < STANDARD_MICROFLOW_TUBING_IDS_MM.length; i += 1) {
    const candidateMm = STANDARD_MICROFLOW_TUBING_IDS_MM[i]!;
    if (candidateMm <= maxNoDarkZoneIdMm) {
      recommendedMicroflowIdMm = candidateMm;
    }
  }

  const warnings: string[] = [];
  if (darkZoneMixingStarvation) {
    warnings.push(
      `Dark-zone mixing starvation: 99% of photons extinguish within l_99 = ${l99Mm.toFixed(2)} mm across path ${(input.pathLengthCm * 10).toFixed(1)} mm (${(volumetricDarkZoneFraction * 100).toFixed(1)}% dark volume). Switch from ${reactorType} to <= ${recommendedMicroflowIdMm.toFixed(2)} mm ID microflow tubing or lower photocatalyst loading.`,
    );
  } else if (hasDarkZone) {
    warnings.push(
      `Moderate optical gradient: path ${(input.pathLengthCm * 10).toFixed(2)} mm exceeds l_99 = ${l99Mm.toFixed(2)} mm (${(volumetricDarkZoneFraction * 100).toFixed(1)}% dark zone); ensure intense convective or Taylor-slug mixing.`,
    );
  }

  if (opticalRegime === 'photon-slip-optically-thin') {
    warnings.push(
      `Optically thin photon-slip regime (A = ${totalAbsorbance.toFixed(3)}): ${(transmittanceFraction * 100).toFixed(1)}% of incident photons pass through unabsorbed. Increase chromophore concentration, path length, or use a reflective chamber.`,
    );
  }

  if (competitorAttenuationPerCm > 0 && primaryPhotonPartitionFraction < 0.8) {
    warnings.push(
      `Severe inner-filter parasitic absorption: competing species steal ${((1 - primaryPhotonPartitionFraction) * 100).toFixed(1)}% of absorbed photons, reducing productive catalyst excitation to ${(productiveAbsorbedFraction * 100).toFixed(1)}% of incident flux.`,
    );
  }

  if (maxNoDarkZoneIdMm < STANDARD_MICROFLOW_TUBING_IDS_MM[0]!) {
    warnings.push(
      `Ultra-high optical density (l_99 = ${l99Mm.toFixed(3)} mm < 0.25 mm): even narrow microchannels form a dark boundary layer; dilute photocatalyst concentration or shift irradiation to the red-edge absorption tail.`,
    );
  }

  return {
    primaryAttenuationPerCm,
    competitorAttenuationPerCm,
    totalAttenuationPerCm,
    primaryAbsorbance,
    competitorAbsorbance,
    totalAbsorbance,
    l50Cm,
    l50Mm,
    l90Cm,
    l90Mm,
    l99Cm,
    l99Mm,
    l999Cm,
    l999Mm,
    intrinsicPrimaryL99Cm,
    transmittanceFraction,
    totalAbsorbedFraction,
    primaryPhotonPartitionFraction,
    productiveAbsorbedFraction,
    innerFilterLossFraction,
    innerFilterRetentionRatio,
    pathToL99Ratio,
    hasDarkZone,
    linearDarkZoneFraction,
    volumetricDarkZoneFraction,
    darkZoneMixingStarvation,
    opticalRegime,
    recommendedMicroflowIdMm,
    warnings,
  };
}

/**
 * Generates an N-point spatial Beer-Lambert irradiance attenuation curve across [0, pathLengthCm].
 */
export function computeSpatialIntensityProfile(
  input: BeerLambertPenetrationInput,
  numPoints = 21,
): SpatialIrradiancePoint[] {
  if (!Number.isInteger(numPoints) || numPoints < 2) {
    throw new RangeError(
      `numPoints must be an integer >= 2 (received ${String(numPoints)}).`,
    );
  }
  const optics = computeBeerLambertPenetration(input);
  const points: SpatialIrradiancePoint[] = [];
  for (let i = 0; i < numPoints; i += 1) {
    const fraction = i / (numPoints - 1);
    const depthCm = fraction * input.pathLengthCm;
    const cumulativeAbsorbance = optics.totalAttenuationPerCm * depthCm;
    const relativeIrradiance = Math.pow(10, -cumulativeAbsorbance);
    const cumulativeAbsorbedFraction =
      computeDecadicAbsorbedFraction(cumulativeAbsorbance);
    points.push({
      depthCm,
      depthMm: depthCm * 10,
      cumulativeAbsorbance,
      relativeIrradiance,
      cumulativeAbsorbedFraction,
    });
  }
  return points;
}

/**
 * Plans batch irradiation time, continuous-flow residence time, pump flow rate,
 * and molar/mass productivity required to deliver target photon equivalents
 * (einstein / mol substrate).
 */
export function planPhotoreactorScaleUp(
  input: PhotoreactorScaleUpInput,
): PhotoreactorScaleUpResult {
  assertPositiveFinite(input.wavelengthNm, 'wavelengthNm');
  assertPositiveFinite(input.reactionVolumeMl, 'reactionVolumeMl');

  const reactionVolumeL = input.reactionVolumeMl * 1e-3;

  // Resolve limiting substrate concentration & moles
  let substrateMoles: number;
  let substrateConcentrationM: number;
  if (
    input.substrateMoles !== undefined &&
    input.substrateConcentrationM !== undefined
  ) {
    assertPositiveFinite(input.substrateMoles, 'substrateMoles');
    assertPositiveFinite(
      input.substrateConcentrationM,
      'substrateConcentrationM',
    );
    const expectedMoles = input.substrateConcentrationM * reactionVolumeL;
    const relDiff =
      Math.abs(expectedMoles - input.substrateMoles) / input.substrateMoles;
    if (relDiff > 0.01) {
      throw new RangeError(
        `Inconsistent substrateMoles (${String(input.substrateMoles)} mol) vs substrateConcentrationM * reactionVolumeMl (${expectedMoles.toExponential(4)} mol).`,
      );
    }
    substrateMoles = input.substrateMoles;
    substrateConcentrationM = input.substrateConcentrationM;
  } else if (input.substrateMoles !== undefined) {
    assertPositiveFinite(input.substrateMoles, 'substrateMoles');
    substrateMoles = input.substrateMoles;
    substrateConcentrationM = substrateMoles / reactionVolumeL;
  } else if (input.substrateConcentrationM !== undefined) {
    assertPositiveFinite(
      input.substrateConcentrationM,
      'substrateConcentrationM',
    );
    substrateConcentrationM = input.substrateConcentrationM;
    substrateMoles = substrateConcentrationM * reactionVolumeL;
  } else {
    throw new Error(
      'Either substrateConcentrationM or substrateMoles must be provided.',
    );
  }

  // Resolve target photon equivalents (einstein / mol substrate)
  let targetPhotonEquivalents: number;
  if (input.targetPhotonEquivalents !== undefined) {
    assertPositiveFinite(
      input.targetPhotonEquivalents,
      'targetPhotonEquivalents',
    );
    targetPhotonEquivalents = input.targetPhotonEquivalents;
  } else if (input.quantumYield !== undefined) {
    assertPositiveFinite(input.quantumYield, 'quantumYield');
    const conversion = input.targetConversionFraction ?? 1.0;
    if (!Number.isFinite(conversion) || conversion <= 0 || conversion > 1) {
      throw new RangeError(
        `targetConversionFraction must be in (0, 1] (received ${String(conversion)}).`,
      );
    }
    targetPhotonEquivalents = conversion / input.quantumYield;
  } else {
    throw new Error(
      'Either targetPhotonEquivalents or quantumYield must be provided.',
    );
  }

  const photonEquivalentsBasis: PhotonEquivalentsBasis =
    input.photonEquivalentsBasis ?? 'absorbed';

  const energetics = computeEinsteinPhotonEnergy(input.wavelengthNm);

  // Resolve incident photon flux (einstein / s) and effective incident optical power (W)
  const couplingEfficiency = input.opticalCouplingEfficiency ?? 1.0;
  if (
    !Number.isFinite(couplingEfficiency) ||
    couplingEfficiency <= 0 ||
    couplingEfficiency > 1
  ) {
    throw new RangeError(
      `opticalCouplingEfficiency must be in (0, 1] (received ${String(couplingEfficiency)}).`,
    );
  }

  let incidentPhotonFluxEinsteinPerS: number;
  let effectiveIncidentOpticalPowerW: number;
  if (input.incidentPhotonFluxEinsteinPerS !== undefined) {
    assertPositiveFinite(
      input.incidentPhotonFluxEinsteinPerS,
      'incidentPhotonFluxEinsteinPerS',
    );
    incidentPhotonFluxEinsteinPerS = input.incidentPhotonFluxEinsteinPerS;
    effectiveIncidentOpticalPowerW =
      incidentPhotonFluxEinsteinPerS * energetics.einsteinEnergyJPerMol;
  } else if (input.opticalPowerW !== undefined) {
    assertPositiveFinite(input.opticalPowerW, 'opticalPowerW');
    effectiveIncidentOpticalPowerW = input.opticalPowerW * couplingEfficiency;
    incidentPhotonFluxEinsteinPerS =
      effectiveIncidentOpticalPowerW / energetics.einsteinEnergyJPerMol;
  } else {
    throw new Error(
      'Either opticalPowerW or incidentPhotonFluxEinsteinPerS must be provided.',
    );
  }

  const opticsInput: BeerLambertPenetrationInput = {
    epsilonMolarCm: input.epsilonMolarCm,
    concentrationM: input.chromophoreConcentrationM,
    pathLengthCm: input.pathLengthCm,
  };
  if (input.competingAbsorbers !== undefined) {
    opticsInput.competingAbsorbers = input.competingAbsorbers;
  }
  if (input.reactorType !== undefined) {
    opticsInput.reactorType = input.reactorType;
  }
  if (input.illuminationGeometry !== undefined) {
    opticsInput.illuminationGeometry = input.illuminationGeometry;
  }
  const optics = computeBeerLambertPenetration(opticsInput);

  const productiveAbsorbedPhotonFluxEinsteinPerS =
    incidentPhotonFluxEinsteinPerS * optics.productiveAbsorbedFraction;

  const incidentPhotonFluxMmolPerMin =
    incidentPhotonFluxEinsteinPerS * 1000 * 60;
  const productiveAbsorbedPhotonFluxMmolPerMin =
    productiveAbsorbedPhotonFluxEinsteinPerS * 1000 * 60;

  let requiredAbsorbedPhotonsEinstein: number;
  let requiredIncidentPhotonsEinstein: number;
  if (photonEquivalentsBasis === 'absorbed') {
    requiredAbsorbedPhotonsEinstein = substrateMoles * targetPhotonEquivalents;
    requiredIncidentPhotonsEinstein =
      requiredAbsorbedPhotonsEinstein / optics.productiveAbsorbedFraction;
  } else {
    requiredIncidentPhotonsEinstein = substrateMoles * targetPhotonEquivalents;
    requiredAbsorbedPhotonsEinstein =
      requiredIncidentPhotonsEinstein * optics.productiveAbsorbedFraction;
  }

  const irradiationTimeAbsorbedBasisSec =
    (substrateMoles * targetPhotonEquivalents) /
    productiveAbsorbedPhotonFluxEinsteinPerS;
  const irradiationTimeIncidentBasisSec =
    (substrateMoles * targetPhotonEquivalents) /
    incidentPhotonFluxEinsteinPerS;

  const requiredIrradiationTimeSec =
    photonEquivalentsBasis === 'absorbed'
      ? irradiationTimeAbsorbedBasisSec
      : irradiationTimeIncidentBasisSec;
  const requiredIrradiationTimeMin = requiredIrradiationTimeSec / 60;
  const requiredIrradiationTimeHours = requiredIrradiationTimeSec / 3600;

  // Active irradiated volume (mL) for continuous-flow or batch reactor
  let activeIrradiatedVolumeMl: number;
  if (input.irradiatedFlowVolumeMl !== undefined) {
    assertPositiveFinite(
      input.irradiatedFlowVolumeMl,
      'irradiatedFlowVolumeMl',
    );
    activeIrradiatedVolumeMl = input.irradiatedFlowVolumeMl;
  } else if (input.flowTubingLengthM !== undefined) {
    assertPositiveFinite(input.flowTubingLengthM, 'flowTubingLengthM');
    const radiusCm = input.pathLengthCm / 2;
    const lengthCm = input.flowTubingLengthM * 100;
    activeIrradiatedVolumeMl = Math.PI * radiusCm * radiusCm * lengthCm;
  } else {
    activeIrradiatedVolumeMl = input.reactionVolumeMl;
  }

  const activeIrradiatedVolumeL = activeIrradiatedVolumeMl * 1e-3;
  const volumetricPhotonAbsorptionRateMmolPerLMin =
    productiveAbsorbedPhotonFluxMmolPerMin / activeIrradiatedVolumeL;

  // Flow residence time tau = t_campaign * (V_active / V_campaign)
  const flowResidenceTimeSec =
    requiredIrradiationTimeSec *
    (activeIrradiatedVolumeMl / input.reactionVolumeMl);
  const flowResidenceTimeMin = flowResidenceTimeSec / 60;
  const recommendedFlowRateMlPerMin =
    activeIrradiatedVolumeMl / flowResidenceTimeMin;

  const yieldFraction = input.expectedChemicalYieldFraction ?? 1.0;
  if (!Number.isFinite(yieldFraction) || yieldFraction <= 0 || yieldFraction > 1) {
    throw new RangeError(
      `expectedChemicalYieldFraction must be in (0, 1] (received ${String(yieldFraction)}).`,
    );
  }

  const molarProductivityMmolPerHour =
    ((substrateMoles * yieldFraction * 1000) / requiredIrradiationTimeSec) *
    3600;

  let massProductivityGPerHour: number | null = null;
  let massProductivityGPerDay: number | null = null;
  if (input.productMolarMassGPerMol !== undefined) {
    assertPositiveFinite(
      input.productMolarMassGPerMol,
      'productMolarMassGPerMol',
    );
    massProductivityGPerHour =
      (molarProductivityMmolPerHour * 1e-3) * input.productMolarMassGPerMol;
    massProductivityGPerDay = massProductivityGPerHour * 24;
  }

  return {
    optics,
    photonEnergyJ: energetics.photonEnergyJ,
    photonEnergyEv: energetics.photonEnergyEv,
    einsteinEnergyJPerMol: energetics.einsteinEnergyJPerMol,
    einsteinEnergyKjPerMol: energetics.einsteinEnergyKjPerMol,
    effectiveIncidentOpticalPowerW,
    incidentPhotonFluxEinsteinPerS,
    incidentPhotonFluxMmolPerMin,
    productiveAbsorbedPhotonFluxEinsteinPerS,
    productiveAbsorbedPhotonFluxMmolPerMin,
    substrateMoles,
    substrateConcentrationM,
    targetPhotonEquivalents,
    photonEquivalentsBasis,
    requiredAbsorbedPhotonsEinstein,
    requiredIncidentPhotonsEinstein,
    irradiationTimeAbsorbedBasisSec,
    irradiationTimeIncidentBasisSec,
    requiredIrradiationTimeSec,
    requiredIrradiationTimeMin,
    requiredIrradiationTimeHours,
    activeIrradiatedVolumeMl,
    volumetricPhotonAbsorptionRateMmolPerLMin,
    flowResidenceTimeSec,
    flowResidenceTimeMin,
    recommendedFlowRateMlPerMin,
    molarProductivityMmolPerHour,
    massProductivityGPerHour,
    massProductivityGPerDay,
  };
}

/**
 * Head-to-head comparison of a batch flask photoreactor vs a continuous-flow
 * microflow coil photoreactor for identical reaction mixture and photon equivalents.
 */
export function compareBatchVsMicroflowPhotoreactor(
  input: BatchVsMicroflowComparisonInput,
): BatchVsMicroflowComparisonResult {
  assertPositiveFinite(input.batchDiameterCm, 'batchDiameterCm');
  assertPositiveFinite(input.microflowTubingIdMm, 'microflowTubingIdMm');
  assertPositiveFinite(input.microflowCoilVolumeMl, 'microflowCoilVolumeMl');

  const batchInput: PhotoreactorScaleUpInput = {
    wavelengthNm: input.wavelengthNm,
    epsilonMolarCm: input.epsilonMolarCm,
    chromophoreConcentrationM: input.chromophoreConcentrationM,
    pathLengthCm: input.batchDiameterCm,
    reactionVolumeMl: input.campaignVolumeMl,
    substrateConcentrationM: input.substrateConcentrationM,
    targetPhotonEquivalents: input.targetPhotonEquivalents,
    opticalPowerW: input.batchOpticalPowerW,
    reactorType: 'batch-flask',
    illuminationGeometry: input.batchIlluminationGeometry ?? 'one-sided',
  };
  if (input.competingAbsorbers !== undefined) {
    batchInput.competingAbsorbers = input.competingAbsorbers;
  }

  const microflowInput: PhotoreactorScaleUpInput = {
    wavelengthNm: input.wavelengthNm,
    epsilonMolarCm: input.epsilonMolarCm,
    chromophoreConcentrationM: input.chromophoreConcentrationM,
    pathLengthCm: input.microflowTubingIdMm / 10,
    reactionVolumeMl: input.campaignVolumeMl,
    substrateConcentrationM: input.substrateConcentrationM,
    targetPhotonEquivalents: input.targetPhotonEquivalents,
    opticalPowerW: input.microflowOpticalPowerW,
    reactorType: 'microflow-tubing',
    illuminationGeometry:
      input.microflowIlluminationGeometry ?? 'radial-symmetric',
    irradiatedFlowVolumeMl: input.microflowCoilVolumeMl,
  };
  if (input.competingAbsorbers !== undefined) {
    microflowInput.competingAbsorbers = input.competingAbsorbers;
  }

  const batch = planPhotoreactorScaleUp(batchInput);
  const microflow = planPhotoreactorScaleUp(microflowInput);

  const volumetricDarkZoneReduction =
    batch.optics.volumetricDarkZoneFraction -
    microflow.optics.volumetricDarkZoneFraction;
  const eliminatesDarkZoneStarvation =
    batch.optics.darkZoneMixingStarvation &&
    !microflow.optics.darkZoneMixingStarvation;
  const productivityGainFactor =
    microflow.molarProductivityMmolPerHour / batch.molarProductivityMmolPerHour;

  const recommendation = eliminatesDarkZoneStarvation
    ? `Microflow (${input.microflowTubingIdMm.toFixed(2)} mm ID, tau = ${microflow.flowResidenceTimeMin.toFixed(2)} min at ${microflow.recommendedFlowRateMlPerMin.toFixed(2)} mL/min) eliminates batch dark-zone starvation (${(batch.optics.volumetricDarkZoneFraction * 100).toFixed(1)}% -> ${(microflow.optics.volumetricDarkZoneFraction * 100).toFixed(1)}% dark volume) with ${productivityGainFactor.toFixed(2)}x molar throughput.`
    : `Batch dark volume is ${(batch.optics.volumetricDarkZoneFraction * 100).toFixed(1)}% vs ${(microflow.optics.volumetricDarkZoneFraction * 100).toFixed(1)}% in ${input.microflowTubingIdMm.toFixed(2)} mm ID microflow (l_99 = ${batch.optics.l99Mm.toFixed(2)} mm); microflow delivers ${productivityGainFactor.toFixed(2)}x molar throughput.`;

  return {
    batch,
    microflow,
    volumetricDarkZoneReduction,
    eliminatesDarkZoneStarvation,
    productivityGainFactor,
    recommendation,
  };
}
