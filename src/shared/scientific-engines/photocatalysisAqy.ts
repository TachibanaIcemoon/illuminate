/**
 * Photocatalysis Apparent Quantum Yield (AQY) & Multi-Wavelength Action Spectrum Engine
 *
 * Implements exact SI / CODATA 2018-2019 photochemical physics:
 *   - Planck constant:        h  = 6.62607015e-34 J·s
 *   - Speed of light:         c  = 2.99792458e8   m/s
 *   - Avogadro constant:      N_A = 6.02214076e23 mol^-1
 *   - Elementary charge:      e  = 1.602176634e-19 C
 *   - Photon energy relation: E(eV) = (h·c / e) / λ ≈ 1239.84198433 / λ(nm)
 *
 * Strictly self-contained pure TypeScript module compatible with both Node/Electron
 * main process (NodeNext) and browser renderer (Vite/React).
 */

export const PLANCK_CONSTANT_J_S = 6.62607015e-34;
export const SPEED_OF_LIGHT_M_PER_S = 2.99792458e8;
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Exact hc/e conversion constant in eV·nm (~1239.8419843320028 eV·nm). */
export const HC_EV_NM =
  (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S * 1e9) / ELEMENTARY_CHARGE_C;

export const MIN_WAVELENGTH_NM = 200;
export const MAX_WAVELENGTH_NM = 1200;

export const PHOTOCATALYSIS_PHYSICAL_CONSTANTS = Object.freeze({
  h: PLANCK_CONSTANT_J_S,
  c: SPEED_OF_LIGHT_M_PER_S,
  nA: AVOGADRO_CONSTANT_PER_MOL,
  e: ELEMENTARY_CHARGE_C,
  hcEvNm: HC_EV_NM,
});

export interface ApparentQuantumYieldInput {
  /** Monochromatic excitation wavelength λ in nm (valid domain: [200, 1200] nm). */
  readonly wavelengthNm: number;
  /** Incident light irradiance I at reactor window in mW·cm^-2. */
  readonly irradianceMwPerCm2: number;
  /** Effective illuminated cross-sectional area A in cm^2. */
  readonly illuminatedAreaCm2: number;
  /** Total irradiation duration t in seconds. */
  readonly irradiationTimeSec: number;
  /** Quantified molar amount of target product n_prod in mmol. */
  readonly productMmol: number;
  /**
   * Stoichiometric number of electrons (or photons) required per product molecule ν_e
   * (e.g., 2 for H2 evolution or HMF -> DFF 2e- oxidation, 4 for O2 evolution, 8 for CO2 -> CH4).
   */
  readonly electronsPerMolecule: number;
  /**
   * Optional fraction of incident photons absorbed by the catalyst/solution f_abs in (0, 1]
   * (e.g., f_abs = 1 - 10^(-A_λ) or integrating-sphere 1 - T - R) to compute Internal Quantum Yield (IQY).
   */
  readonly absorbedFraction?: number;
  /** Optional descriptive label for this measurement. */
  readonly label?: string;
}

export interface ApparentQuantumYieldResult {
  readonly wavelengthNm: number;
  readonly irradianceMwPerCm2: number;
  readonly illuminatedAreaCm2: number;
  readonly irradiationTimeSec: number;
  readonly productMmol: number;
  readonly productMol: number;
  readonly electronsPerMolecule: number;
  /** Single-photon energy E = hc / λ in eV (≈ 1239.84198 / λ_nm). */
  readonly photonEnergyEv: number;
  /** Single-photon energy E = hc / λ in Joules. */
  readonly singlePhotonEnergyJoules: number;
  /** Molar energy of 1 einstein (1 mol of photons) in kJ·mol^-1. */
  readonly molarPhotonEnergyKJPerMol: number;
  /** Total radiant power P = I · A entering illuminated area in mW. */
  readonly incidentPowerMw: number;
  /** Total radiant power P = I · A · 10^-3 entering illuminated area in Watts (J·s^-1). */
  readonly incidentPowerWatts: number;
  /** Total incident radiant energy E_total = P · t in Joules. */
  readonly totalRadiantEnergyJoules: number;
  /** Incident photon arrival rate N_dot = P / E_photon in photons·s^-1. */
  readonly incidentPhotonRatePerSec: number;
  /** Incident molar photon flux q_n,p = N_dot / N_A in mol·s^-1 (einsteins·s^-1). */
  readonly incidentPhotonFluxMolPerSec: number;
  /** Incident molar photon flux in μmol·s^-1 (μeinsteins·s^-1). */
  readonly incidentPhotonFluxUmolPerSec: number;
  /** Cumulative incident photons over duration t in mol (einsteins). */
  readonly totalIncidentPhotonsMol: number;
  /** Cumulative incident photons over duration t in mmol (meinsteins). */
  readonly totalIncidentPhotonsMmol: number;
  /** Total reacted electron equivalents ν_e · n_prod in mol. */
  readonly reactedElectronsMol: number;
  /** Dimensionless apparent quantum yield fraction (0..1+ for radical chains). */
  readonly aqyFraction: number;
  /** Apparent Quantum Yield percentage: (ν_e · n_prod_mol / N_incident_mol) × 100%. */
  readonly aqyPercent: number;
  /** Internal Quantum Yield (IQY / QY_abs) percentage when absorbedFraction in (0, 1] is supplied. */
  readonly internalQuantumYieldPercent?: number;
  /** Time-averaged product formation rate in μmol·h^-1. */
  readonly averageProductionRateUmolPerHour: number;
  /** True when AQY > 100% (indicative of radical chain propagation Φ > 1 or calibration offset). */
  readonly exceedsSinglePhotonUnity: boolean;
  /** Diagnostic photochemical note when AQY > 100%. */
  readonly physicalWarning?: string;
  readonly label?: string;
}

export interface ActionSpectrumMeasurementInput {
  readonly wavelengthNm: number;
  readonly irradianceMwPerCm2: number;
  readonly productMmol: number;
  /** Illuminated area in cm^2 (overrides top-level illuminatedAreaCm2 if provided). */
  readonly illuminatedAreaCm2?: number;
  /** Irradiation duration in seconds (overrides top-level irradiationTimeSec if provided). */
  readonly irradiationTimeSec?: number;
  /** Stoichiometric electrons per molecule ν_e (overrides top-level electronsPerMolecule if provided). */
  readonly electronsPerMolecule?: number;
  /** Optional bandpass filter or monochromatic LED full-width at half-maximum (FWHM) in nm. */
  readonly fwhmNm?: number;
  readonly absorbedFraction?: number;
  readonly label?: string;
}

export interface UvVisAbsorptionPoint {
  /** Spectrophotometer wavelength λ in nm. */
  readonly wavelengthNm: number;
  /**
   * UV-Vis absorbance or Kubelka-Munk F(R_∞) value (normalized in [0, 1] or raw non-negative intensity;
   * raw spectra with max > 1 are automatically peak-normalized onto [0, 1]).
   */
  readonly absorbanceNormalized: number;
}

export type PhotocatalysisMechanisticRegime =
  | "bandgap_or_molecular_photocatalysis"
  | "plasmonic_or_subband_selective"
  | "thermal_or_scattering_artifact_suspected"
  | "unverified_no_absorption_reference";

export interface ActionSpectrumEvaluatedPoint extends ApparentQuantumYieldResult {
  readonly fwhmNm?: number;
  /** Linearly interpolated normalized UV-Vis absorption at this wavelength (when within spectrum domain). */
  readonly interpolatedAbsorbanceNormalized?: number;
}

export interface ActionSpectrumSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly catalystName?: string;
  readonly reactionName?: string;
  readonly backgroundColor?: string;
}

export interface ActionSpectrumAnalysisInput {
  readonly measurements: readonly ActionSpectrumMeasurementInput[];
  /** Shared reactor illuminated window area in cm^2 when not specified per measurement. */
  readonly illuminatedAreaCm2?: number;
  readonly defaultIlluminatedAreaCm2?: number;
  /** Shared irradiation time in seconds when not specified per measurement. */
  readonly irradiationTimeSec?: number;
  readonly defaultIrradiationTimeSec?: number;
  /** Shared electron stoichiometry ν_e when not specified per measurement. */
  readonly electronsPerMolecule?: number;
  readonly defaultElectronsPerMolecule?: number;
  /** Optional UV-Vis DRS Kubelka-Munk F(R_∞) or solution absorption spectrum for action-spectrum correlation. */
  readonly absorptionSpectrum?: readonly UvVisAbsorptionPoint[];
  readonly catalystName?: string;
  readonly reactionName?: string;
  readonly svgOptions?: ActionSpectrumSvgOptions;
}

export interface ActionSpectrumAnalysisResult {
  readonly catalystName?: string;
  readonly reactionName?: string;
  /** Wavelength-sorted AQY evaluation records. */
  readonly points: readonly ActionSpectrumEvaluatedPoint[];
  /** Sorted & normalized ([0, 1]) UV-Vis absorption curve used for overlay and correlation. */
  readonly normalizedAbsorptionSpectrum: readonly UvVisAbsorptionPoint[];
  /** Wavelength (nm) exhibiting the highest Apparent Quantum Yield. */
  readonly peakWavelengthNm: number;
  /** Highest Apparent Quantum Yield (%) observed across the action spectrum. */
  readonly peakAqyPercent: number;
  /** Number of wavelength points paired between AQY measurements and UV-Vis absorption domain. */
  readonly pairedPointCount: number;
  /**
   * Pearson linear correlation coefficient r in [-1, 1] between catalyst optical absorption
   * and AQY action spectrum (`null` if fewer than 2 paired points or zero variance).
   */
  readonly pearsonR: number | null;
  /** Coefficient of determination R^2 = r^2 for spectral match (`null` when pearsonR is null). */
  readonly spectralMatchRSquared: number | null;
  /** Estimated long-wavelength optical/action onset edge λ_onset in nm (when an edge descent is present). */
  readonly estimatedCutoffWavelengthNm?: number;
  /** Estimated effective optical band gap E_g ≈ hc / λ_onset in eV. */
  readonly estimatedOpticalBandGapEv?: number;
  /** Mechanistic classification distinguishing true band-gap photocatalysis from thermal artifacts. */
  readonly mechanisticRegime: PhotocatalysisMechanisticRegime;
  /** Human-readable mechanistic & photochemical diagnostic summary. */
  readonly diagnosisSummary: string;
  /** Standalone publication-ready dual-axis SVG string. */
  readonly svg: string;
}

function assertFiniteRange(
  value: number,
  name: string,
  min: number,
  max: number,
  inclusiveMin = true,
  inclusiveMax = true,
): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
  const belowMin = inclusiveMin ? value < min : value <= min;
  const aboveMax = inclusiveMax ? value > max : value >= max;
  if (belowMin || aboveMax) {
    const leftBracket = inclusiveMin ? "[" : "(";
    const rightBracket = inclusiveMax ? "]" : ")";
    throw new RangeError(
      `${name} must lie within ${leftBracket}${min}, ${max}${rightBracket} (received ${value}).`,
    );
  }
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Converts wavelength in nanometers to photon energy in electron-volts (eV):
 * E(eV) = (h * c / e) / λ(nm) ≈ 1239.84198433 / λ(nm).
 */
export function wavelengthNmToPhotonEnergyEv(wavelengthNm: number): number {
  assertFiniteRange(wavelengthNm, "wavelengthNm", MIN_WAVELENGTH_NM, MAX_WAVELENGTH_NM);
  return HC_EV_NM / wavelengthNm;
}

/**
 * Computes exact monochromatic Apparent Quantum Yield (AQY %) and incident photon flux
 * from radiometric irradiance, illuminated geometry, reaction time, and product stoichiometry.
 */
export function computeApparentQuantumYield(
  input: ApparentQuantumYieldInput,
): ApparentQuantumYieldResult {
  const {
    wavelengthNm,
    irradianceMwPerCm2,
    illuminatedAreaCm2,
    irradiationTimeSec,
    productMmol,
    electronsPerMolecule,
    absorbedFraction,
    label,
  } = input;

  assertFiniteRange(wavelengthNm, "wavelengthNm", MIN_WAVELENGTH_NM, MAX_WAVELENGTH_NM, true, true);
  assertFiniteRange(irradianceMwPerCm2, "irradianceMwPerCm2", 0, Number.POSITIVE_INFINITY, false, false);
  assertFiniteRange(illuminatedAreaCm2, "illuminatedAreaCm2", 0, Number.POSITIVE_INFINITY, false, false);
  assertFiniteRange(irradiationTimeSec, "irradiationTimeSec", 0, Number.POSITIVE_INFINITY, false, false);
  assertFiniteRange(productMmol, "productMmol", 0, Number.POSITIVE_INFINITY, true, false);
  assertFiniteRange(electronsPerMolecule, "electronsPerMolecule", 0, Number.POSITIVE_INFINITY, false, false);

  if (absorbedFraction !== undefined) {
    assertFiniteRange(absorbedFraction, "absorbedFraction", 0, 1, false, true);
  }

  const wavelengthMeters = wavelengthNm * 1e-9;
  const singlePhotonEnergyJoules =
    (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S) / wavelengthMeters;
  const photonEnergyEv = HC_EV_NM / wavelengthNm;
  const molarPhotonEnergyKJPerMol =
    (singlePhotonEnergyJoules * AVOGADRO_CONSTANT_PER_MOL) / 1000;

  // Incident optical power: I (mW/cm^2) * A (cm^2) = P (mW) = P * 10^-3 (W = J/s)
  const incidentPowerMw = irradianceMwPerCm2 * illuminatedAreaCm2;
  const incidentPowerWatts = incidentPowerMw * 1e-3;
  const totalRadiantEnergyJoules = incidentPowerWatts * irradiationTimeSec;

  // Photon flux: (J/s) / (J/photon) = photons/s; divide by N_A -> mol photons/s (einsteins/s)
  const incidentPhotonRatePerSec = incidentPowerWatts / singlePhotonEnergyJoules;
  const incidentPhotonFluxMolPerSec =
    incidentPhotonRatePerSec / AVOGADRO_CONSTANT_PER_MOL;
  const incidentPhotonFluxUmolPerSec = incidentPhotonFluxMolPerSec * 1e6;

  const totalIncidentPhotonsMol = incidentPhotonFluxMolPerSec * irradiationTimeSec;
  const totalIncidentPhotonsMmol = totalIncidentPhotonsMol * 1e3;

  const productMol = productMmol * 1e-3;
  const reactedElectronsMol = electronsPerMolecule * productMol;

  const aqyFraction = reactedElectronsMol / totalIncidentPhotonsMol;
  const aqyPercent = aqyFraction * 100;

  const internalQuantumYieldPercent =
    absorbedFraction !== undefined ? aqyPercent / absorbedFraction : undefined;

  const averageProductionRateUmolPerHour =
    (productMmol * 1000) / (irradiationTimeSec / 3600);

  const exceedsSinglePhotonUnity = aqyPercent > 100;
  const physicalWarning = exceedsSinglePhotonUnity
    ? "AQY > 100%：表明体系可能存在自由基链式增殖机理（Radical Chain Propagation, Φ > 1），或需复核暗反应扣除与光功率计探头位置标定。"
    : undefined;

  return {
    wavelengthNm,
    irradianceMwPerCm2,
    illuminatedAreaCm2,
    irradiationTimeSec,
    productMmol,
    productMol,
    electronsPerMolecule,
    photonEnergyEv,
    singlePhotonEnergyJoules,
    molarPhotonEnergyKJPerMol,
    incidentPowerMw,
    incidentPowerWatts,
    totalRadiantEnergyJoules,
    incidentPhotonRatePerSec,
    incidentPhotonFluxMolPerSec,
    incidentPhotonFluxUmolPerSec,
    totalIncidentPhotonsMol,
    totalIncidentPhotonsMmol,
    reactedElectronsMol,
    aqyFraction,
    aqyPercent,
    ...(internalQuantumYieldPercent !== undefined
      ? { internalQuantumYieldPercent }
      : {}),
    averageProductionRateUmolPerHour,
    exceedsSinglePhotonUnity,
    ...(physicalWarning ? { physicalWarning } : {}),
    ...(label ? { label } : {}),
  };
}

function normalizeAndSortAbsorptionSpectrum(
  spectrum?: readonly UvVisAbsorptionPoint[],
): UvVisAbsorptionPoint[] {
  if (!spectrum || spectrum.length === 0) return [];

  const grouped = new Map<number, { sum: number; count: number }>();
  for (const pt of spectrum) {
    assertFiniteRange(pt.wavelengthNm, "absorptionSpectrum.wavelengthNm", 180, 2500, true, true);
    assertFiniteRange(
      pt.absorbanceNormalized,
      "absorptionSpectrum.absorbanceNormalized",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    const existing = grouped.get(pt.wavelengthNm);
    if (existing) {
      existing.sum += pt.absorbanceNormalized;
      existing.count += 1;
    } else {
      grouped.set(pt.wavelengthNm, { sum: pt.absorbanceNormalized, count: 1 });
    }
  }

  const merged = Array.from(grouped.entries())
    .map(([wavelengthNm, { sum, count }]) => ({
      wavelengthNm,
      absorbanceNormalized: sum / count,
    }))
    .sort((a, b) => a.wavelengthNm - b.wavelengthNm);

  const maxAbs = merged.reduce((acc, p) => Math.max(acc, p.absorbanceNormalized), 0);
  if (maxAbs > 1 + 1e-9) {
    return merged.map((p) => ({
      wavelengthNm: p.wavelengthNm,
      absorbanceNormalized: p.absorbanceNormalized / maxAbs,
    }));
  }
  return merged;
}

function interpolateAbsorptionAtWavelength(
  sortedSpectrum: readonly UvVisAbsorptionPoint[],
  wavelengthNm: number,
  boundaryToleranceNm = 5,
): number | undefined {
  if (sortedSpectrum.length === 0) return undefined;
  if (sortedSpectrum.length === 1) {
    return Math.abs(sortedSpectrum[0].wavelengthNm - wavelengthNm) <= boundaryToleranceNm
      ? sortedSpectrum[0].absorbanceNormalized
      : undefined;
  }

  const minW = sortedSpectrum[0].wavelengthNm;
  const maxW = sortedSpectrum[sortedSpectrum.length - 1].wavelengthNm;
  if (wavelengthNm < minW - boundaryToleranceNm || wavelengthNm > maxW + boundaryToleranceNm) {
    return undefined;
  }

  const clamped = Math.min(maxW, Math.max(minW, wavelengthNm));
  for (let i = 0; i < sortedSpectrum.length - 1; i++) {
    const p0 = sortedSpectrum[i];
    const p1 = sortedSpectrum[i + 1];
    if (clamped >= p0.wavelengthNm && clamped <= p1.wavelengthNm) {
      const span = p1.wavelengthNm - p0.wavelengthNm;
      if (span <= 1e-12) return p0.absorbanceNormalized;
      const t = (clamped - p0.wavelengthNm) / span;
      return p0.absorbanceNormalized + t * (p1.absorbanceNormalized - p0.absorbanceNormalized);
    }
  }
  return sortedSpectrum[sortedSpectrum.length - 1].absorbanceNormalized;
}

/**
 * Computes exact sample Pearson correlation coefficient r in [-1, 1].
 * Returns null if fewer than 2 pairs or either series has zero variance.
 */
export function computePearsonCorrelation(
  xs: readonly number[],
  ys: readonly number[],
): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 1e-18 || syy <= 1e-18) {
    return null;
  }

  const rawR = sxy / Math.sqrt(sxx * syy);
  return Math.max(-1, Math.min(1, rawR));
}

function estimateLongWavelengthCutoffNm(
  series: ReadonlyArray<{ wavelengthNm: number; value: number }>,
): number | undefined {
  if (series.length < 3) return undefined;

  let peakIdx = 0;
  for (let i = 1; i < series.length; i++) {
    if (series[i].value > series[peakIdx].value) {
      peakIdx = i;
    }
  }
  const peakVal = series[peakIdx].value;
  if (peakVal <= 1e-9) return undefined;

  // Verify the long-wavelength tail actually drops significantly (< 35% of peak)
  let minTailVal = peakVal;
  for (let i = peakIdx + 1; i < series.length; i++) {
    if (series[i].value < minTailVal) {
      minTailVal = series[i].value;
    }
  }
  if (minTailVal > 0.35 * peakVal) {
    return undefined;
  }

  // Find steepest descent segment on long-wavelength side where upper point >= 20% of peak
  let steepestSlope = 0; // negative dValue / dLambda
  let bestInterceptNm: number | undefined;
  for (let i = peakIdx; i < series.length - 1; i++) {
    const p0 = series[i];
    const p1 = series[i + 1];
    const dLambda = p1.wavelengthNm - p0.wavelengthNm;
    const dVal = p1.value - p0.value;
    if (dLambda <= 0 || dVal >= 0 || p0.value < 0.2 * peakVal) continue;
    const slope = dVal / dLambda;
    if (slope < steepestSlope) {
      steepestSlope = slope;
      const extrapolated = p0.wavelengthNm + (p0.value / (p0.value - p1.value)) * dLambda;
      const maxReasonable = Math.min(MAX_WAVELENGTH_NM, series[series.length - 1].wavelengthNm + 80);
      bestInterceptNm = Math.min(maxReasonable, Math.max(p0.wavelengthNm, extrapolated));
    }
  }

  return bestInterceptNm;
}

function chooseNiceAxisMax(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 10;
  const padded = maxVal * 1.15;
  const exponent = Math.floor(Math.log10(padded));
  const fraction = padded / 10 ** exponent;
  let niceFraction: number;
  if (fraction <= 1.2) niceFraction = 1.2;
  else if (fraction <= 1.5) niceFraction = 1.5;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 2.5) niceFraction = 2.5;
  else if (fraction <= 3) niceFraction = 3;
  else if (fraction <= 4) niceFraction = 4;
  else if (fraction <= 5) niceFraction = 5;
  else if (fraction <= 6) niceFraction = 6;
  else if (fraction <= 8) niceFraction = 8;
  else niceFraction = 10;
  return niceFraction * 10 ** exponent;
}

function buildWavelengthTicks(minNm: number, maxNm: number): number[] {
  const span = Math.max(20, maxNm - minNm);
  const step =
    span <= 120 ? 20 : span <= 220 ? 25 : span <= 450 ? 50 : 100;
  const first = Math.ceil(minNm / step) * step;
  const ticks: number[] = [];
  for (let w = first; w <= maxNm + 1e-6; w += step) {
    ticks.push(w);
  }
  if (ticks.length < 2) {
    return [Math.round(minNm), Math.round(maxNm)];
  }
  return ticks;
}

/**
 * Renders a standalone publication-grade dual-axis SVG chart comparing
 * Multi-Wavelength Apparent Quantum Yield (Left Y-axis, %) against
 * Normalized UV-Vis Absorption / Kubelka-Munk F(R_∞) (Right Y-axis, 0..1),
 * complete with top Photon Energy (eV) scale and Pearson r correlation badge.
 */
export function renderActionSpectrumSvg(
  data: {
    readonly points: readonly ActionSpectrumEvaluatedPoint[];
    readonly normalizedAbsorptionSpectrum?: readonly UvVisAbsorptionPoint[];
    readonly pearsonR?: number | null;
    readonly estimatedCutoffWavelengthNm?: number;
    readonly catalystName?: string;
    readonly reactionName?: string;
  },
  options: ActionSpectrumSvgOptions = {},
): string {
  const width = options.width ?? 760;
  const height = options.height ?? 420;
  const bg = options.backgroundColor ?? "#ffffff";
  const catalystName = options.catalystName ?? data.catalystName;
  const reactionName = options.reactionName ?? data.reactionName;

  const padL = 68;
  const padR = 72;
  const padT = 66;
  const padB = 56;
  const plotW = Math.max(120, width - padL - padR);
  const plotH = Math.max(120, height - padT - padB);

  const absPoints = data.normalizedAbsorptionSpectrum ?? [];
  const hasAbsorption = absPoints.length > 0;

  const allWavelengths = [
    ...data.points.map((p) => p.wavelengthNm),
    ...absPoints.map((p) => p.wavelengthNm),
  ];
  const rawMinW = allWavelengths.length > 0 ? Math.min(...allWavelengths) : 350;
  const rawMaxW = allWavelengths.length > 0 ? Math.max(...allWavelengths) : 650;
  const padW = Math.max(15, (rawMaxW - rawMinW) * 0.06);
  const minW = Math.max(MIN_WAVELENGTH_NM, Math.floor((rawMinW - padW) / 10) * 10);
  const maxW = Math.min(
    MAX_WAVELENGTH_NM,
    Math.max(minW + 40, Math.ceil((rawMaxW + padW) / 10) * 10),
  );
  const spanW = Math.max(1, maxW - minW);

  const maxObservedAqy = data.points.reduce((acc, p) => Math.max(acc, p.aqyPercent), 0);
  const maxAqyAxis = chooseNiceAxisMax(maxObservedAqy);

  const sx = (nm: number): number =>
    padL + Math.max(0, Math.min(1, (nm - minW) / spanW)) * plotW;
  const syAqy = (aqy: number): number =>
    padT + plotH - Math.max(0, Math.min(1, aqy / maxAqyAxis)) * plotH;
  const syAbs = (absNorm: number): number =>
    padT + plotH - Math.max(0, Math.min(1, absNorm / 1.05)) * plotH;

  const xTicks = buildWavelengthTicks(minW, maxW);
  const yFractions = [0, 0.25, 0.5, 0.75, 1];

  const titleParts = [
    reactionName?.trim(),
    catalystName?.trim() ? `(${catalystName.trim()})` : undefined,
  ].filter(Boolean);
  const headerTitle =
    options.title?.trim() ||
    (titleParts.length > 0
      ? `Action Spectrum vs. Optical Absorption · ${titleParts.join(" ")}`
      : "Photocatalytic Action Spectrum vs. UV-Vis Optical Absorption");

  const gridLinesSvg = yFractions
    .map((f) => {
      const y = padT + plotH * (1 - f);
      const aqyTick = maxAqyAxis * f;
      const absTick = 1.0 * f;
      const yAbsPos = syAbs(absTick);
      const aqyLabel =
        maxAqyAxis >= 10
          ? aqyTick.toFixed(1)
          : maxAqyAxis >= 1
            ? aqyTick.toFixed(2)
            : aqyTick.toFixed(3);
      return [
        `<line x1="${padL.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${y.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="0.9" />`,
        `<text x="${(padL - 9).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#1d4ed8" font-weight="600">${aqyLabel}%</text>`,
        hasAbsorption
          ? `<text x="${(padL + plotW + 9).toFixed(1)}" y="${(yAbsPos + 4).toFixed(1)}" text-anchor="start" font-size="11" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#b45309" font-weight="600">${absTick.toFixed(2)}</text>`
          : "",
      ].join("");
    })
    .join("\n    ");

  const xTicksSvg = xTicks
    .map((w) => {
      const x = sx(w);
      const ev = HC_EV_NM / w;
      return [
        `<line x1="${x.toFixed(1)}" y1="${padT.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8" />`,
        `<line x1="${x.toFixed(1)}" y1="${(padT + plotH).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(padT + plotH + 5).toFixed(1)}" stroke="#334155" stroke-width="1.1" />`,
        `<text x="${x.toFixed(1)}" y="${(padT + plotH + 19).toFixed(1)}" text-anchor="middle" font-size="11" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#0f172a">${w}</text>`,
        `<line x1="${x.toFixed(1)}" y1="${(padT - 4).toFixed(1)}" x2="${x.toFixed(1)}" y2="${padT.toFixed(1)}" stroke="#64748b" stroke-width="1" />`,
        `<text x="${x.toFixed(1)}" y="${(padT - 8).toFixed(1)}" text-anchor="middle" font-size="10" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#475569">${ev.toFixed(2)} eV</text>`,
      ].join("");
    })
    .join("\n    ");

  let absorptionPathSvg = "";
  if (absPoints.length >= 2) {
    const coords = absPoints.map((p) => ({
      x: sx(p.wavelengthNm),
      y: syAbs(p.absorbanceNormalized),
    }));
    const lineD = coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
      .join(" ");
    const baseY = (padT + plotH).toFixed(2);
    const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(2)} ${baseY} L ${coords[0].x.toFixed(2)} ${baseY} Z`;
    absorptionPathSvg = [
      `<path d="${areaD}" fill="#f59e0b" fill-opacity="0.14" stroke="none" data-series="uv-vis-area" />`,
      `<path d="${lineD}" fill="none" stroke="#d97706" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" data-series="uv-vis-curve" />`,
    ].join("\n    ");
  } else if (absPoints.length === 1) {
    const cx = sx(absPoints[0].wavelengthNm);
    const cy = syAbs(absPoints[0].absorbanceNormalized);
    absorptionPathSvg = `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="4" fill="#d97706" />`;
  }

  let cutoffLineSvg = "";
  if (
    typeof data.estimatedCutoffWavelengthNm === "number" &&
    data.estimatedCutoffWavelengthNm >= minW &&
    data.estimatedCutoffWavelengthNm <= maxW
  ) {
    const cx = sx(data.estimatedCutoffWavelengthNm);
    const eg = HC_EV_NM / data.estimatedCutoffWavelengthNm;
    cutoffLineSvg = [
      `<line x1="${cx.toFixed(2)}" y1="${padT.toFixed(1)}" x2="${cx.toFixed(2)}" y2="${(padT + plotH).toFixed(1)}" stroke="#059669" stroke-width="1.3" stroke-dasharray="5 4" />`,
      `<text x="${(cx - 5).toFixed(2)}" y="${(padT + 15).toFixed(1)}" text-anchor="end" font-size="10" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#047857" font-weight="600">λ_onset ≈ ${data.estimatedCutoffWavelengthNm.toFixed(0)} nm (${eg.toFixed(2)} eV)</text>`,
    ].join("\n    ");
  }

  let aqyConnectSvg = "";
  if (data.points.length >= 2) {
    const d = data.points
      .map((p, idx) => {
        const cx = sx(p.wavelengthNm);
        const cy = syAqy(p.aqyPercent);
        return `${idx === 0 ? "M" : "L"} ${cx.toFixed(2)} ${cy.toFixed(2)}`;
      })
      .join(" ");
    aqyConnectSvg = `<path d="${d}" fill="none" stroke="#2563eb" stroke-width="2.1" stroke-dasharray="5 3" data-series="aqy-line" />`;
  }

  const peakPoint =
    data.points.length > 0
      ? data.points.reduce((best, cur) => (cur.aqyPercent > best.aqyPercent ? cur : best))
      : undefined;

  const aqyMarkersSvg = data.points
    .map((pt) => {
      const cx = sx(pt.wavelengthNm);
      const cy = syAqy(pt.aqyPercent);
      const isPeak = peakPoint && pt.wavelengthNm === peakPoint.wavelengthNm && pt.aqyPercent === peakPoint.aqyPercent;
      const fwhmSvg =
        typeof pt.fwhmNm === "number" && pt.fwhmNm > 0
          ? (() => {
              const xLeft = sx(Math.max(minW, pt.wavelengthNm - pt.fwhmNm / 2));
              const xRight = sx(Math.min(maxW, pt.wavelengthNm + pt.fwhmNm / 2));
              return [
                `<line x1="${xLeft.toFixed(2)}" y1="${cy.toFixed(2)}" x2="${xRight.toFixed(2)}" y2="${cy.toFixed(2)}" stroke="#1e40af" stroke-width="1.6" />`,
                `<line x1="${xLeft.toFixed(2)}" y1="${(cy - 3.5).toFixed(2)}" x2="${xLeft.toFixed(2)}" y2="${(cy + 3.5).toFixed(2)}" stroke="#1e40af" stroke-width="1.4" />`,
                `<line x1="${xRight.toFixed(2)}" y1="${(cy - 3.5).toFixed(2)}" x2="${xRight.toFixed(2)}" y2="${(cy + 3.5).toFixed(2)}" stroke="#1e40af" stroke-width="1.4" />`,
              ].join("");
            })()
          : "";
      const tooltip = escapeXml(
        `λ = ${pt.wavelengthNm} nm (${pt.photonEnergyEv.toFixed(3)} eV) | AQY = ${pt.aqyPercent.toFixed(2)}% | Flux = ${pt.incidentPhotonFluxUmolPerSec.toFixed(3)} μmol/s`,
      );
      const labelY = cy > padT + 22 ? cy - 10 : cy + 17;
      const valText = pt.aqyPercent >= 10 ? pt.aqyPercent.toFixed(1) : pt.aqyPercent.toFixed(2);
      return [
        `<g data-series="aqy-point" data-wavelength="${pt.wavelengthNm}">`,
        `<title>${tooltip}</title>`,
        fwhmSvg,
        `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${isPeak ? "6.0" : "5.0"}" fill="${isPeak ? "#1d4ed8" : "#3b82f6"}" stroke="#ffffff" stroke-width="1.8" />`,
        `<text x="${cx.toFixed(2)}" y="${labelY.toFixed(2)}" text-anchor="middle" font-size="10" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#1e3a8a" font-weight="${isPeak ? "700" : "600"}">${valText}%</text>`,
        `</g>`,
      ].join("");
    })
    .join("\n    ");

  const rBadgeText =
    typeof data.pearsonR === "number"
      ? `Pearson r = ${data.pearsonR.toFixed(3)} (${
          data.pearsonR >= 0.75
            ? "Photocatalytic Match"
            : data.pearsonR >= 0.35
              ? "Partial/Plasmonic Match"
              : "Thermal/Artifact Alert"
        })`
      : "AQY Monochromatic Action Profile";

  const rBadgeFill =
    typeof data.pearsonR !== "number"
      ? "#eff6ff"
      : data.pearsonR >= 0.75
        ? "#ecfdf5"
        : data.pearsonR >= 0.35
          ? "#fffbeb"
          : "#fef2f2";
  const rBadgeStroke =
    typeof data.pearsonR !== "number"
      ? "#bfdbfe"
      : data.pearsonR >= 0.75
        ? "#6ee7b7"
        : data.pearsonR >= 0.35
          ? "#fcd34d"
          : "#fca5a5";
  const rBadgeInk =
    typeof data.pearsonR !== "number"
      ? "#1d4ed8"
      : data.pearsonR >= 0.75
        ? "#047857"
        : data.pearsonR >= 0.35
          ? "#b45309"
          : "#b91c1c";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(headerTitle)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${escapeXml(bg)}" stroke="#e2e8f0" stroke-width="1" />
  <text x="${padL}" y="26" font-size="13.5" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#0f172a">${escapeXml(headerTitle)}</text>

  <!-- Legend & Spectral Correlation Pill -->
  <g transform="translate(${padL}, 34)">
    <circle cx="6" cy="6" r="4.5" fill="#2563eb" />
    <text x="15" y="10" font-size="11" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#1e3a8a" font-weight="600">AQY Action Spectrum (%)</text>
    ${
      hasAbsorption
        ? `<line x1="168" y1="6" x2="188" y2="6" stroke="#d97706" stroke-width="2.4" />
    <text x="194" y="10" font-size="11" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#92400e" font-weight="600">Normalized UV-Vis / F(R∞)</text>`
        : ""
    }
  </g>
  <g transform="translate(${width - padR - 236}, 12)">
    <rect x="0" y="0" width="236" height="22" rx="11" fill="${rBadgeFill}" stroke="${rBadgeStroke}" stroke-width="1" />
    <text x="118" y="14.5" text-anchor="middle" font-size="10.5" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="${rBadgeInk}">${escapeXml(rBadgeText)}</text>
  </g>

  <!-- Grid & Dual Axes -->
  <g>
    ${gridLinesSvg}
    ${xTicksSvg}
    <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#475569" stroke-width="1.2" />
  </g>

  <!-- Data Series -->
  <g>
    ${absorptionPathSvg}
    ${cutoffLineSvg}
    ${aqyConnectSvg}
    ${aqyMarkersSvg}
  </g>

  <!-- Axis Titles -->
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${(height - 14).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#0f172a">Excitation Wavelength, λ (nm)</text>
  <text x="18" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#1d4ed8" transform="rotate(-90 18 ${(padT + plotH / 2).toFixed(1)})">Apparent Quantum Yield, AQY (%)</text>
  ${
    hasAbsorption
      ? `<text x="${width - 16}" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#b45309" transform="rotate(90 ${width - 16} ${(padT + plotH / 2).toFixed(1)})">Normalized UV-Vis Absorption (a.u.)</text>`
      : ""
  }
</svg>`;
}

/**
 * Evaluates multi-wavelength AQY measurements, aligns them against an optional
 * UV-Vis diffuse reflectance / absorption spectrum, computes Pearson correlation r
 * to confirm true photocatalysis vs thermal artifact, and renders a dual-axis SVG.
 */
export function buildActionSpectrumAnalysis(
  input: ActionSpectrumAnalysisInput,
): ActionSpectrumAnalysisResult {
  if (!input.measurements || input.measurements.length === 0) {
    throw new RangeError("measurements must contain at least 1 wavelength point.");
  }

  const sharedArea = input.illuminatedAreaCm2 ?? input.defaultIlluminatedAreaCm2;
  const sharedTime = input.irradiationTimeSec ?? input.defaultIrradiationTimeSec;
  const sharedElectrons =
    input.electronsPerMolecule ?? input.defaultElectronsPerMolecule;

  const normalizedAbsorptionSpectrum = normalizeAndSortAbsorptionSpectrum(
    input.absorptionSpectrum,
  );

  const sortedMeasurements = [...input.measurements].sort(
    (a, b) => a.wavelengthNm - b.wavelengthNm,
  );

  const points: ActionSpectrumEvaluatedPoint[] = sortedMeasurements.map((m, idx) => {
    const area = m.illuminatedAreaCm2 ?? sharedArea;
    const timeSec = m.irradiationTimeSec ?? sharedTime;
    const nuE = m.electronsPerMolecule ?? sharedElectrons;

    if (area === undefined) {
      throw new RangeError(
        `Measurement #${idx + 1} (${m.wavelengthNm} nm) is missing illuminatedAreaCm2.`,
      );
    }
    if (timeSec === undefined) {
      throw new RangeError(
        `Measurement #${idx + 1} (${m.wavelengthNm} nm) is missing irradiationTimeSec.`,
      );
    }
    if (nuE === undefined) {
      throw new RangeError(
        `Measurement #${idx + 1} (${m.wavelengthNm} nm) is missing electronsPerMolecule.`,
      );
    }
    if (m.fwhmNm !== undefined) {
      assertFiniteRange(m.fwhmNm, "fwhmNm", 0, 200, true, true);
    }

    const aqyRes = computeApparentQuantumYield({
      wavelengthNm: m.wavelengthNm,
      irradianceMwPerCm2: m.irradianceMwPerCm2,
      illuminatedAreaCm2: area,
      irradiationTimeSec: timeSec,
      productMmol: m.productMmol,
      electronsPerMolecule: nuE,
      absorbedFraction: m.absorbedFraction,
      label: m.label,
    });

    const interpolatedAbs = interpolateAbsorptionAtWavelength(
      normalizedAbsorptionSpectrum,
      m.wavelengthNm,
    );

    return {
      ...aqyRes,
      ...(m.fwhmNm !== undefined ? { fwhmNm: m.fwhmNm } : {}),
      ...(interpolatedAbs !== undefined
        ? { interpolatedAbsorbanceNormalized: interpolatedAbs }
        : {}),
    };
  });

  const pairedAbs: number[] = [];
  const pairedAqy: number[] = [];
  for (const pt of points) {
    if (pt.interpolatedAbsorbanceNormalized !== undefined) {
      pairedAbs.push(pt.interpolatedAbsorbanceNormalized);
      pairedAqy.push(pt.aqyPercent);
    }
  }

  const pearsonR = computePearsonCorrelation(pairedAbs, pairedAqy);
  const spectralMatchRSquared = pearsonR !== null ? pearsonR * pearsonR : null;

  const peakPoint = points.reduce((best, cur) =>
    cur.aqyPercent > best.aqyPercent ? cur : best,
  );

  const estimatedCutoffWavelengthNm =
    estimateLongWavelengthCutoffNm(
      normalizedAbsorptionSpectrum.map((p) => ({
        wavelengthNm: p.wavelengthNm,
        value: p.absorbanceNormalized,
      })),
    ) ??
    estimateLongWavelengthCutoffNm(
      points.map((p) => ({
        wavelengthNm: p.wavelengthNm,
        value: p.aqyPercent,
      })),
    );

  const estimatedOpticalBandGapEv =
    estimatedCutoffWavelengthNm !== undefined
      ? HC_EV_NM / estimatedCutoffWavelengthNm
      : undefined;

  let mechanisticRegime: PhotocatalysisMechanisticRegime;
  let diagnosisSummary: string;

  if (pearsonR === null) {
    mechanisticRegime = "unverified_no_absorption_reference";
    diagnosisSummary = `已完成 ${points.length} 个单色波长的表观量子产率测定：峰值 AQY = ${peakPoint.aqyPercent.toFixed(2)}%（λ = ${peakPoint.wavelengthNm} nm, hν = ${peakPoint.photonEnergyEv.toFixed(2)} eV）。建议录入催化剂 UV-Vis DRS 漫反射吸收谱以开展作用光谱相关性核验。`;
  } else if (pearsonR >= 0.75) {
    mechanisticRegime = "bandgap_or_molecular_photocatalysis";
    diagnosisSummary = `作用光谱与催化剂光学吸收边高度一致（Pearson r = ${pearsonR.toFixed(3)}, R² = ${(pearsonR * pearsonR).toFixed(3)}），峰值 AQY = ${peakPoint.aqyPercent.toFixed(2)}% @ ${peakPoint.wavelengthNm} nm${
      estimatedCutoffWavelengthNm
        ? `，吸收阈值边 λ_onset ≈ ${estimatedCutoffWavelengthNm.toFixed(0)} nm（E_g ≈ ${estimatedOpticalBandGapEv!.toFixed(2)} eV）`
        : ""
    }，确证反应由本征光生载流子/激发态量子过程驱动而非宏观光热效应。`;
  } else if (pearsonR >= 0.35) {
    mechanisticRegime = "plasmonic_or_subband_selective";
    diagnosisSummary = `作用光谱与体相吸收呈中等相关（Pearson r = ${pearsonR.toFixed(3)}），峰值 AQY = ${peakPoint.aqyPercent.toFixed(2)}% @ ${peakPoint.wavelengthNm} nm。提示可能存在局域表面等离激元共振（LSPR）、缺陷态亚带激发或短波段内滤光/散射损耗。`;
  } else {
    mechanisticRegime = "thermal_or_scattering_artifact_suspected";
    diagnosisSummary = `预警：作用光谱走势与催化剂 UV-Vis 吸收谱显著背离（Pearson r = ${pearsonR.toFixed(3)}）！长波低吸收区仍出现异常表观活性或短波活性反转，强烈建议开展等温控温对照与暗反应动力学排查以排除光热升温伪影（Photothermal Artifact）。`;
  }

  const svg = renderActionSpectrumSvg(
    {
      points,
      normalizedAbsorptionSpectrum,
      pearsonR,
      estimatedCutoffWavelengthNm,
      catalystName: input.catalystName,
      reactionName: input.reactionName,
    },
    input.svgOptions,
  );

  return {
    ...(input.catalystName ? { catalystName: input.catalystName } : {}),
    ...(input.reactionName ? { reactionName: input.reactionName } : {}),
    points,
    normalizedAbsorptionSpectrum,
    peakWavelengthNm: peakPoint.wavelengthNm,
    peakAqyPercent: peakPoint.aqyPercent,
    pairedPointCount: pairedAbs.length,
    pearsonR,
    spectralMatchRSquared,
    ...(estimatedCutoffWavelengthNm !== undefined
      ? { estimatedCutoffWavelengthNm }
      : {}),
    ...(estimatedOpticalBandGapEv !== undefined
      ? { estimatedOpticalBandGapEv }
      : {}),
    mechanisticRegime,
    diagnosisSummary,
    svg,
  };
}

/**
 * Exports multi-wavelength AQY action spectrum & paired UV-Vis absorption table as UTF-8 BOM CSV.
 */
export function exportActionSpectrumCsv(
  analysis: ActionSpectrumAnalysisResult,
): string {
  const header = [
    "Wavelength_nm",
    "FWHM_nm",
    "PhotonEnergy_eV",
    "MolarPhotonEnergy_kJ_per_mol",
    "Irradiance_mW_per_cm2",
    "IlluminatedArea_cm2",
    "IrradiationTime_s",
    "IncidentPower_mW",
    "PhotonFlux_mol_per_s",
    "PhotonFlux_umol_per_s",
    "TotalIncidentPhotons_mmol",
    "Product_mmol",
    "ElectronsPerMolecule",
    "AQY_percent",
    "InterpolatedUvVisAbsorbance_norm",
  ].join(",");

  const rows = analysis.points.map((pt) =>
    [
      pt.wavelengthNm.toFixed(1),
      pt.fwhmNm !== undefined ? pt.fwhmNm.toFixed(1) : "",
      pt.photonEnergyEv.toFixed(4),
      pt.molarPhotonEnergyKJPerMol.toFixed(2),
      pt.irradianceMwPerCm2.toFixed(3),
      pt.illuminatedAreaCm2.toFixed(3),
      pt.irradiationTimeSec.toFixed(1),
      pt.incidentPowerMw.toFixed(3),
      pt.incidentPhotonFluxMolPerSec.toExponential(6),
      pt.incidentPhotonFluxUmolPerSec.toFixed(5),
      pt.totalIncidentPhotonsMmol.toFixed(5),
      pt.productMmol.toFixed(5),
      String(pt.electronsPerMolecule),
      pt.aqyPercent.toFixed(4),
      pt.interpolatedAbsorbanceNormalized !== undefined
        ? pt.interpolatedAbsorbanceNormalized.toFixed(4)
        : "",
    ].join(","),
  );

  return `\uFEFF${[header, ...rows].join("\n")}\n`;
}
