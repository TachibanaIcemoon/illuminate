/**
 * Photoelectrochemical (PEC) Quantum Efficiency & Solar-to-Hydrogen Engine
 *
 * Implements deterministic SI / CODATA 2019 & IUPAC / ASTM G173-03 photoelectrochemical physics
 * following standard PEC reporting conventions (Chen et al., J. Mater. Res. 2010, 25, 3–16):
 *   1. Monochromatic Incident Photon-to-Current Efficiency (IPCE):
 *        IPCE(λ) [fraction] = (h·c / e) · |J_ph(mA/cm²)| / (λ_nm · P_mono(mW/cm²))
 *        IPCE(λ) [%]        = 100 · 1239.84198433 · |J_ph(mA/cm²)| / (λ_nm · P_mono(mW/cm²))
 *   2. Light Harvesting Efficiency (LHE) & Absorbed Photon-to-Current Efficiency (APCE / IQE):
 *        LHE(λ)  = (1 - R) · (1 - 10^(-A(λ)))   [reduces to 1 - 10^(-A) when R = 0]
 *        APCE(λ) = IPCE(λ) / LHE(λ)
 *   3. Trapezoidal AM1.5G (ASTM G173-03 Global Tilt) Integrated Photocurrent Density J_sc
 *      & Solar-Simulator Spectral Mismatch Check:
 *        J_sc,AM1.5G = ∫ IPCE_fraction(λ) · (λ / (h·c/e)) · E_AM1.5G(λ) dλ
 *   4. Applied Bias Photon-to-Current Efficiency (ABPE% vs V_app, 2-electrode & diagnostic 3-electrode):
 *        ABPE(%) = [ |J_ph(mA/cm²)| · (E°_H2O - |V_app(V)|) · η_F / P_solar(mW/cm²) ] × 100%
 *   5. Unbiased Solar-to-Hydrogen Conversion Efficiency (STH%, V_app = 0 V, no sacrificial reagents)
 *      via short-circuit photocurrent (Eq. 4) and/or evolved H₂ gas molar flux (Eq. 2), plus
 *      dual-absorber photoanode–photocathode unbiased tandem operating-point intersection.
 *
 * Strictly self-contained pure TypeScript module compatible with NodeNext and Vite/browser targets.
 */

export const PLANCK_CONSTANT_J_S = 6.62607015e-34;
export const SPEED_OF_LIGHT_M_PER_S = 2.99792458e8;
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

/** Exact 2019 SI Faraday constant F = e · N_A (~96485.33212331002 C·mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL =
  ELEMENTARY_CHARGE_C * AVOGADRO_CONSTANT_PER_MOL;

/** Exact hc/e photon-voltage wavelength conversion constant (~1239.8419843320028 V·nm or eV·nm). */
export const HC_OVER_E_EV_NM =
  (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S * 1e9) / ELEMENTARY_CHARGE_C;

/** Conventional PEC water-splitting thermodynamic potential at 298.15 K (1.23 V; ΔG° ≈ 237.2 kJ/mol). */
export const STANDARD_WATER_SPLITTING_POTENTIAL_V = 1.23;

/** Standard Gibbs free energy of liquid water splitting H2O(l) -> H2(g) + 1/2 O2(g) at 298.15 K (kJ·mol^-1). */
export const WATER_SPLITTING_GIBBS_FREE_ENERGY_298K_KJ_PER_MOL = 237.2;

/** Standard 1-sun ASTM G173-03 AM1.5G total global-tilt irradiance (100 mW·cm^-2 = 1000 W·m^-2). */
export const STANDARD_AM15G_IRRADIANCE_MW_PER_CM2 = 100.0;

export const MIN_PEC_WAVELENGTH_NM = 200;
export const MAX_PEC_WAVELENGTH_NM = 2500;

export interface SolarSpectralIrradiancePoint {
  /** Wavelength λ in nm. */
  readonly wavelengthNm: number;
  /**
   * Spectral irradiance E_λ in W·m^-2·nm^-1 (ASTM G173-03 standard unit).
   * Note: 1 W·m^-2·nm^-1 = 0.1 mW·cm^-2·nm^-1.
   */
  readonly spectralIrradianceWPerM2PerNm: number;
}

/**
 * Built-in 10-nm bin-calibrated ASTM G173-03 AM1.5G Global Tilt (37°) reference solar spectrum
 * covering 280–1200 nm (UV, visible, and silicon-active NIR including Fraunhofer, O2-A/B, and H2O bands).
 */
export const ASTM_G173_AM15G_REFERENCE_SPECTRUM: ReadonlyArray<SolarSpectralIrradiancePoint> =
  Object.freeze([
    { wavelengthNm: 280, spectralIrradianceWPerM2PerNm: 0.0 },
    { wavelengthNm: 290, spectralIrradianceWPerM2PerNm: 0.0005 },
    { wavelengthNm: 300, spectralIrradianceWPerM2PerNm: 0.001 },
    { wavelengthNm: 310, spectralIrradianceWPerM2PerNm: 0.0509 },
    { wavelengthNm: 320, spectralIrradianceWPerM2PerNm: 0.181 },
    { wavelengthNm: 330, spectralIrradianceWPerM2PerNm: 0.3953 },
    { wavelengthNm: 340, spectralIrradianceWPerM2PerNm: 0.4351 },
    { wavelengthNm: 350, spectralIrradianceWPerM2PerNm: 0.483 },
    { wavelengthNm: 360, spectralIrradianceWPerM2PerNm: 0.5205 },
    { wavelengthNm: 370, spectralIrradianceWPerM2PerNm: 0.6662 },
    { wavelengthNm: 380, spectralIrradianceWPerM2PerNm: 0.7005 },
    { wavelengthNm: 390, spectralIrradianceWPerM2PerNm: 0.7208 },
    { wavelengthNm: 400, spectralIrradianceWPerM2PerNm: 1.114 },
    { wavelengthNm: 410, spectralIrradianceWPerM2PerNm: 1.302 },
    { wavelengthNm: 420, spectralIrradianceWPerM2PerNm: 1.325 },
    { wavelengthNm: 430, spectralIrradianceWPerM2PerNm: 1.198 },
    { wavelengthNm: 440, spectralIrradianceWPerM2PerNm: 1.432 },
    { wavelengthNm: 450, spectralIrradianceWPerM2PerNm: 1.56 },
    { wavelengthNm: 460, spectralIrradianceWPerM2PerNm: 1.599 },
    { wavelengthNm: 470, spectralIrradianceWPerM2PerNm: 1.581 },
    { wavelengthNm: 480, spectralIrradianceWPerM2PerNm: 1.618 },
    { wavelengthNm: 490, spectralIrradianceWPerM2PerNm: 1.539 },
    { wavelengthNm: 500, spectralIrradianceWPerM2PerNm: 1.545 },
    { wavelengthNm: 510, spectralIrradianceWPerM2PerNm: 1.529 },
    { wavelengthNm: 520, spectralIrradianceWPerM2PerNm: 1.482 },
    { wavelengthNm: 530, spectralIrradianceWPerM2PerNm: 1.542 },
    { wavelengthNm: 540, spectralIrradianceWPerM2PerNm: 1.524 },
    { wavelengthNm: 550, spectralIrradianceWPerM2PerNm: 1.539 },
    { wavelengthNm: 560, spectralIrradianceWPerM2PerNm: 1.501 },
    { wavelengthNm: 570, spectralIrradianceWPerM2PerNm: 1.485 },
    { wavelengthNm: 580, spectralIrradianceWPerM2PerNm: 1.492 },
    { wavelengthNm: 590, spectralIrradianceWPerM2PerNm: 1.462 },
    { wavelengthNm: 600, spectralIrradianceWPerM2PerNm: 1.475 },
    { wavelengthNm: 610, spectralIrradianceWPerM2PerNm: 1.465 },
    { wavelengthNm: 620, spectralIrradianceWPerM2PerNm: 1.452 },
    { wavelengthNm: 630, spectralIrradianceWPerM2PerNm: 1.418 },
    { wavelengthNm: 640, spectralIrradianceWPerM2PerNm: 1.412 },
    { wavelengthNm: 650, spectralIrradianceWPerM2PerNm: 1.378 },
    { wavelengthNm: 660, spectralIrradianceWPerM2PerNm: 1.369 },
    { wavelengthNm: 670, spectralIrradianceWPerM2PerNm: 1.374 },
    { wavelengthNm: 680, spectralIrradianceWPerM2PerNm: 1.344 },
    { wavelengthNm: 690, spectralIrradianceWPerM2PerNm: 1.182 },
    { wavelengthNm: 700, spectralIrradianceWPerM2PerNm: 1.284 },
    { wavelengthNm: 710, spectralIrradianceWPerM2PerNm: 1.272 },
    { wavelengthNm: 720, spectralIrradianceWPerM2PerNm: 1.074 },
    { wavelengthNm: 730, spectralIrradianceWPerM2PerNm: 1.132 },
    { wavelengthNm: 740, spectralIrradianceWPerM2PerNm: 1.211 },
    { wavelengthNm: 750, spectralIrradianceWPerM2PerNm: 1.201 },
    { wavelengthNm: 760, spectralIrradianceWPerM2PerNm: 0.642 },
    { wavelengthNm: 770, spectralIrradianceWPerM2PerNm: 1.151 },
    { wavelengthNm: 780, spectralIrradianceWPerM2PerNm: 1.135 },
    { wavelengthNm: 790, spectralIrradianceWPerM2PerNm: 1.089 },
    { wavelengthNm: 800, spectralIrradianceWPerM2PerNm: 1.072 },
    { wavelengthNm: 810, spectralIrradianceWPerM2PerNm: 1.012 },
    { wavelengthNm: 820, spectralIrradianceWPerM2PerNm: 0.865 },
    { wavelengthNm: 830, spectralIrradianceWPerM2PerNm: 0.942 },
    { wavelengthNm: 840, spectralIrradianceWPerM2PerNm: 1.002 },
    { wavelengthNm: 850, spectralIrradianceWPerM2PerNm: 0.962 },
    { wavelengthNm: 860, spectralIrradianceWPerM2PerNm: 0.968 },
    { wavelengthNm: 870, spectralIrradianceWPerM2PerNm: 0.949 },
    { wavelengthNm: 880, spectralIrradianceWPerM2PerNm: 0.932 },
    { wavelengthNm: 890, spectralIrradianceWPerM2PerNm: 0.908 },
    { wavelengthNm: 900, spectralIrradianceWPerM2PerNm: 0.748 },
    { wavelengthNm: 910, spectralIrradianceWPerM2PerNm: 0.665 },
    { wavelengthNm: 920, spectralIrradianceWPerM2PerNm: 0.692 },
    { wavelengthNm: 930, spectralIrradianceWPerM2PerNm: 0.402 },
    { wavelengthNm: 940, spectralIrradianceWPerM2PerNm: 0.258 },
    { wavelengthNm: 950, spectralIrradianceWPerM2PerNm: 0.292 },
    { wavelengthNm: 960, spectralIrradianceWPerM2PerNm: 0.526 },
    { wavelengthNm: 970, spectralIrradianceWPerM2PerNm: 0.684 },
    { wavelengthNm: 980, spectralIrradianceWPerM2PerNm: 0.746 },
    { wavelengthNm: 990, spectralIrradianceWPerM2PerNm: 0.752 },
    { wavelengthNm: 1000, spectralIrradianceWPerM2PerNm: 0.741 },
    { wavelengthNm: 1010, spectralIrradianceWPerM2PerNm: 0.725 },
    { wavelengthNm: 1020, spectralIrradianceWPerM2PerNm: 0.708 },
    { wavelengthNm: 1030, spectralIrradianceWPerM2PerNm: 0.691 },
    { wavelengthNm: 1040, spectralIrradianceWPerM2PerNm: 0.674 },
    { wavelengthNm: 1050, spectralIrradianceWPerM2PerNm: 0.655 },
    { wavelengthNm: 1060, spectralIrradianceWPerM2PerNm: 0.635 },
    { wavelengthNm: 1070, spectralIrradianceWPerM2PerNm: 0.614 },
    { wavelengthNm: 1080, spectralIrradianceWPerM2PerNm: 0.592 },
    { wavelengthNm: 1090, spectralIrradianceWPerM2PerNm: 0.568 },
    { wavelengthNm: 1100, spectralIrradianceWPerM2PerNm: 0.485 },
    { wavelengthNm: 1110, spectralIrradianceWPerM2PerNm: 0.412 },
    { wavelengthNm: 1120, spectralIrradianceWPerM2PerNm: 0.158 },
    { wavelengthNm: 1130, spectralIrradianceWPerM2PerNm: 0.112 },
    { wavelengthNm: 1140, spectralIrradianceWPerM2PerNm: 0.184 },
    { wavelengthNm: 1150, spectralIrradianceWPerM2PerNm: 0.246 },
    { wavelengthNm: 1160, spectralIrradianceWPerM2PerNm: 0.368 },
    { wavelengthNm: 1170, spectralIrradianceWPerM2PerNm: 0.452 },
    { wavelengthNm: 1180, spectralIrradianceWPerM2PerNm: 0.468 },
    { wavelengthNm: 1190, spectralIrradianceWPerM2PerNm: 0.462 },
    { wavelengthNm: 1200, spectralIrradianceWPerM2PerNm: 0.448 },
  ]);

// ============================================================================
// Helpers & Validation
// ============================================================================

function assertFiniteNumber(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function assertFiniteRange(
  value: number,
  name: string,
  min: number,
  max: number,
  inclusiveMin = true,
  inclusiveMax = true,
): void {
  assertFiniteNumber(value, name);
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

function interpolatePiecewiseLinear(
  sortedPoints: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  targetX: number,
): number {
  const n = sortedPoints.length;
  if (n === 0) {
    return 0;
  }
  if (targetX <= sortedPoints[0].x) {
    return sortedPoints[0].y;
  }
  if (targetX >= sortedPoints[n - 1].x) {
    return sortedPoints[n - 1].y;
  }

  // Binary search bracket
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (sortedPoints[mid].x <= targetX) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const left = sortedPoints[lo];
  const right = sortedPoints[hi];
  const span = right.x - left.x;
  if (span <= 1e-15) {
    return 0.5 * (left.y + right.y);
  }
  const t = (targetX - left.x) / span;
  return left.y + t * (right.y - left.y);
}

// ============================================================================
// 1. Monochromatic IPCE, LHE & APCE
// ============================================================================

export interface MonochromaticIpceInput {
  /** Monochromatic illumination wavelength λ in nm (valid range: [200, 2500] nm). */
  readonly wavelengthNm: number;
  /** Incident monochromatic optical irradiance P_mono in mW·cm^-2 (must be > 0). */
  readonly incidentIrradianceMwPerCm2: number;
  /**
   * Net steady-state photocurrent density J_ph = J_light - J_dark in mA·cm^-2.
   * May be positive (anodic) or negative (cathodic); magnitude |J_ph| is used for IPCE.
   * Either `photocurrentDensityMaPerCm2` or `lightCurrentDensityMaPerCm2` must be supplied.
   */
  readonly photocurrentDensityMaPerCm2?: number;
  /** Steady-state illuminated current density J_light in mA·cm^-2 (used when J_ph is not given directly). */
  readonly lightCurrentDensityMaPerCm2?: number;
  /** Steady-state dark current density J_dark in mA·cm^-2 (defaults to 0 when lightCurrentDensityMaPerCm2 is given). */
  readonly darkCurrentDensityMaPerCm2?: number;
  /**
   * Optical absorbance A(λ) = -log10(T) >= 0 for computing Light Harvesting Efficiency
   * LHE(λ) = (1 - R) * (1 - 10^(-A)) and APCE(λ)% = IPCE(λ)% / LHE(λ).
   */
  readonly absorbance?: number;
  /** Optional specular/diffuse reflectance fraction R(λ) in [0, 1) (defaults to 0). */
  readonly reflectanceFraction?: number;
  /**
   * Optional directly measured Light Harvesting Efficiency (absorptance η_abs = 1 - R - T) in [0, 1].
   * Ignored if `absorbance` is provided; used directly when `absorbance` is omitted.
   */
  readonly lheFraction?: number;
  /** Optional conversion constant override in V·nm (defaults to exact CODATA `HC_OVER_E_EV_NM` ≈ 1239.84198433). */
  readonly hcOverEEvNm?: number;
}

export interface MonochromaticIpceResult {
  readonly wavelengthNm: number;
  readonly photonEnergyEv: number;
  readonly incidentIrradianceMwPerCm2: number;
  /** Incident monochromatic photon flux Φ_ph in photons·cm^-2·s^-1. */
  readonly incidentPhotonFluxPerCm2PerSec: number;
  /** Signed net photocurrent density J_ph = J_light - J_dark in mA·cm^-2. */
  readonly signedPhotocurrentDensityMaPerCm2: number;
  /** Unsigned net photocurrent density |J_ph| in mA·cm^-2. */
  readonly absPhotocurrentDensityMaPerCm2: number;
  /** Spectral responsivity R(λ) = |J_ph| / P_mono in A·W^-1 (mA·mW^-1). */
  readonly spectralResponsivityAmpPerWatt: number;
  /** Dimensionless IPCE fraction in [0, 1+] = (hc/e) * |J_ph| / (λ_nm * P_mono). */
  readonly ipceFraction: number;
  /** Incident Photon-to-Current Efficiency percentage = 100 * ipceFraction. */
  readonly ipcePercent: number;
  readonly absorbance?: number;
  /** Light Harvesting Efficiency LHE = 1 - 10^(-A) (with optional (1 - R) factor), or null if no optical data. */
  readonly lheFraction: number | null;
  readonly lhePercent: number | null;
  /** Absorbed Photon-to-Current Efficiency fraction APCE = IPCE_fraction / LHE, or null if LHE is unavailable/zero. */
  readonly apceFraction: number | null;
  /** Absorbed Photon-to-Current Efficiency percentage APCE(%) = IPCE(%) / LHE, or null if LHE is unavailable/zero. */
  readonly apcePercent: number | null;
  /** True if IPCE% > 100% or APCE% > 100% (e.g. current doubling by radical intermediates or calibration offset). */
  readonly exceedsUnityQuantumEfficiency: boolean;
  readonly physicalWarning?: string;
}

/**
 * Computes Light Harvesting Efficiency (absorptance fraction) from UV-Vis absorbance A(λ):
 *   LHE(λ) = (1 - R) · (1 - 10^(-A))
 * When reflectance R is omitted or 0, reduces strictly to LHE = 1 - 10^(-A).
 */
export function computeLightHarvestingEfficiency(
  absorbance: number,
  reflectanceFraction = 0,
): number {
  assertFiniteRange(absorbance, "absorbance", 0, Number.POSITIVE_INFINITY, true, false);
  assertFiniteRange(reflectanceFraction, "reflectanceFraction", 0, 1, true, false);
  if (absorbance === 0) {
    return 0;
  }
  return (1 - reflectanceFraction) * (1 - Math.pow(10, -absorbance));
}

function resolveNetPhotocurrentDensity(
  input: {
    readonly photocurrentDensityMaPerCm2?: number;
    readonly lightCurrentDensityMaPerCm2?: number;
    readonly darkCurrentDensityMaPerCm2?: number;
  },
  contextLabel = "input",
): number {
  if (input.photocurrentDensityMaPerCm2 !== undefined) {
    assertFiniteNumber(
      input.photocurrentDensityMaPerCm2,
      `${contextLabel}.photocurrentDensityMaPerCm2`,
    );
    return input.photocurrentDensityMaPerCm2;
  }
  if (input.lightCurrentDensityMaPerCm2 !== undefined) {
    assertFiniteNumber(
      input.lightCurrentDensityMaPerCm2,
      `${contextLabel}.lightCurrentDensityMaPerCm2`,
    );
    const darkJ = input.darkCurrentDensityMaPerCm2 ?? 0;
    assertFiniteNumber(darkJ, `${contextLabel}.darkCurrentDensityMaPerCm2`);
    return input.lightCurrentDensityMaPerCm2 - darkJ;
  }
  throw new RangeError(
    `${contextLabel} must provide either photocurrentDensityMaPerCm2 or lightCurrentDensityMaPerCm2.`,
  );
}

/**
 * Evaluates monochromatic IPCE(λ)%, LHE(λ) = 1 - 10^(-A), and APCE(λ)% = IPCE(λ)% / LHE(λ).
 */
export function computeMonochromaticIpceApce(
  input: MonochromaticIpceInput,
): MonochromaticIpceResult {
  const {
    wavelengthNm,
    incidentIrradianceMwPerCm2,
    absorbance,
    reflectanceFraction = 0,
    lheFraction: directLheFraction,
    hcOverEEvNm = HC_OVER_E_EV_NM,
  } = input;

  assertFiniteRange(
    wavelengthNm,
    "wavelengthNm",
    MIN_PEC_WAVELENGTH_NM,
    MAX_PEC_WAVELENGTH_NM,
  );
  assertFiniteRange(
    incidentIrradianceMwPerCm2,
    "incidentIrradianceMwPerCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  assertFiniteRange(hcOverEEvNm, "hcOverEEvNm", 1200, 1280, true, true);

  const signedJ = resolveNetPhotocurrentDensity(input, "MonochromaticIpceInput");
  const absJ = Math.abs(signedJ);

  const photonEnergyEv = hcOverEEvNm / wavelengthNm;
  const singlePhotonEnergyJ = photonEnergyEv * ELEMENTARY_CHARGE_C;
  const incidentPhotonFluxPerCm2PerSec =
    (incidentIrradianceMwPerCm2 * 1e-3) / singlePhotonEnergyJ;

  const spectralResponsivityAmpPerWatt = absJ / incidentIrradianceMwPerCm2;
  const ipceFraction =
    (hcOverEEvNm * absJ) / (wavelengthNm * incidentIrradianceMwPerCm2);
  const ipcePercent = ipceFraction * 100;

  let lheFraction: number | null = null;
  if (absorbance !== undefined) {
    lheFraction = computeLightHarvestingEfficiency(absorbance, reflectanceFraction);
  } else if (directLheFraction !== undefined) {
    assertFiniteRange(directLheFraction, "lheFraction", 0, 1, true, true);
    lheFraction = directLheFraction;
  }

  const lhePercent = lheFraction !== null ? lheFraction * 100 : null;
  const apceFraction =
    lheFraction !== null && lheFraction > 1e-12 ? ipceFraction / lheFraction : null;
  const apcePercent = apceFraction !== null ? apceFraction * 100 : null;

  const exceedsUnityQuantumEfficiency =
    ipcePercent > 100.000001 || (apcePercent !== null && apcePercent > 100.000001);

  let physicalWarning: string | undefined;
  if (ipcePercent > 100.000001) {
    physicalWarning =
      "IPCE > 100%: indicates radical current-doubling (hole scavenger oxidation), multi-exciton generation, or monochromator irradiance under-calibration.";
  } else if (apcePercent !== null && apcePercent > 100.000001) {
    physicalWarning =
      "APCE > 100% while IPCE <= 100%: check optical absorbance A(λ) pathlength/scattering correction or current-doubling mechanism.";
  }

  return {
    wavelengthNm,
    photonEnergyEv,
    incidentIrradianceMwPerCm2,
    incidentPhotonFluxPerCm2PerSec,
    signedPhotocurrentDensityMaPerCm2: signedJ,
    absPhotocurrentDensityMaPerCm2: absJ,
    spectralResponsivityAmpPerWatt,
    ipceFraction,
    ipcePercent,
    ...(absorbance !== undefined ? { absorbance } : {}),
    lheFraction,
    lhePercent,
    apceFraction,
    apcePercent,
    exceedsUnityQuantumEfficiency,
    ...(physicalWarning !== undefined ? { physicalWarning } : {}),
  };
}

// ============================================================================
// 2. Trapezoidal AM1.5G Integrated Photocurrent & Mismatch Check
// ============================================================================

export interface PrecomputedIpceSpectrumPoint {
  readonly wavelengthNm: number;
  /** Already computed IPCE(%) >= 0 at this wavelength. */
  readonly ipcePercent: number;
  readonly absorbance?: number;
  readonly reflectanceFraction?: number;
  readonly lheFraction?: number;
}

export type IpceSpectrumPointInput =
  | MonochromaticIpceInput
  | PrecomputedIpceSpectrumPoint;

export interface EvaluatedAm15gSpectrumPoint {
  readonly wavelengthNm: number;
  readonly photonEnergyEv: number;
  readonly ipceFraction: number;
  readonly ipcePercent: number;
  readonly lheFraction: number | null;
  readonly apcePercent: number | null;
  /** Interpolated AM1.5G spectral irradiance at this wavelength in W·m^-2·nm^-1. */
  readonly am15gIrradianceWPerM2PerNm: number;
  /** Differential AM1.5G photocurrent density dJ_sc/dλ at this wavelength in mA·cm^-2·nm^-1. */
  readonly differentialPhotocurrentMaPerCm2PerNm: number;
  /** Cumulative trapezoidal AM1.5G integrated photocurrent from integrationStartNm up to this λ in mA·cm^-2. */
  readonly cumulativePhotocurrentMaPerCm2: number;
}

export type SpectralMismatchAuditStatus = "pass" | "warning" | "fail";

export interface Am15gMismatchCheckResult {
  /** Measured 1-sun solar-simulator photocurrent magnitude |J_measured| in mA·cm^-2. */
  readonly measuredPhotocurrentMaPerCm2: number;
  /** Trapezoidal AM1.5G IPCE-integrated photocurrent J_sc,IPCE in mA·cm^-2. */
  readonly integratedPhotocurrentMaPerCm2: number;
  /** Ratio |J_measured| / J_sc,IPCE (ideal unity = 1.0). */
  readonly spectralMismatchRatio: number;
  /** Signed relative error ((|J_measured| - J_sc,IPCE) / J_sc,IPCE) * 100%. */
  readonly relativeMismatchErrorPercent: number;
  /** Absolute relative discrepancy |(|J_measured| - J_sc,IPCE) / J_sc,IPCE| * 100%. */
  readonly absMismatchPercent: number;
  /** Acceptance tolerance threshold (%) applied for pass/fail audit. */
  readonly tolerancePercent: number;
  /** True when absMismatchPercent <= tolerancePercent. */
  readonly withinTolerance: boolean;
  /** "pass" (<= tolerance), "warning" (<= 2x tolerance), or "fail" (> 2x tolerance). */
  readonly status: SpectralMismatchAuditStatus;
  readonly diagnosticNote: string;
}

export interface PecSpectrumSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
}

export interface Am15gIpceIntegrationInput {
  /** Monochromatic IPCE measurements or precomputed (λ, IPCE%) points (at least 2 distinct wavelengths). */
  readonly spectrum: ReadonlyArray<IpceSpectrumPointInput>;
  /**
   * Optional 1-sun AM1.5G solar-simulator photocurrent density J_solar (mA·cm^-2) measured at the
   * identical bias potential, enabling automatic AM1.5G spectral mismatch auditing.
   */
  readonly measuredSolarPhotocurrentMaPerCm2?: number;
  /** Allowed relative discrepancy (%) between measured 1-sun J_ph and integrated J_sc,AM1.5G (defaults to 10%). */
  readonly mismatchTolerancePercent?: number;
  /** Reference solar spectral irradiance table (defaults to built-in ASTM G173-03 AM1.5G Global Tilt). */
  readonly referenceSpectrum?: ReadonlyArray<SolarSpectralIrradiancePoint>;
  readonly svgOptions?: PecSpectrumSvgOptions;
}

export interface Am15gIpceIntegrationResult {
  readonly evaluatedPoints: ReadonlyArray<EvaluatedAm15gSpectrumPoint>;
  readonly integrationStartNm: number;
  readonly integrationEndNm: number;
  /** Trapezoidal AM1.5G integrated photocurrent density J_sc,AM1.5G in mA·cm^-2. */
  readonly integratedPhotocurrentMaPerCm2: number;
  /** Trapezoidal AM1.5G optical irradiance contained inside [integrationStartNm, integrationEndNm] in mW·cm^-2. */
  readonly windowSolarIrradianceMwPerCm2: number;
  /** Upper-bound 100%-IPCE AM1.5G photocurrent density inside [integrationStartNm, integrationEndNm] in mA·cm^-2. */
  readonly theoreticalMaxWindowPhotocurrentMaPerCm2: number;
  /** Effective external quantum utilization across the measured spectral window (100 * J_sc / J_max,window). */
  readonly windowQuantumUtilizationPercent: number;
  readonly peakIpcePercent: number;
  readonly peakIpceWavelengthNm: number;
  readonly peakApcePercent: number | null;
  readonly peakApceWavelengthNm: number | null;
  /** Estimated long-wavelength IPCE onset λ_onset (nm) where IPCE crosses 5% of peak IPCE (or null if flat). */
  readonly estimatedOnsetWavelengthNm: number | null;
  /** Estimated effective PEC band gap E_g = (hc/e) / λ_onset in eV. */
  readonly estimatedEffectiveBandGapEv: number | null;
  /** Present whenever `measuredSolarPhotocurrentMaPerCm2` is supplied. */
  readonly mismatchCheck: Am15gMismatchCheckResult | null;
  /** Publication-ready dual-axis SVG displaying IPCE(%), optional APCE(%), and cumulative AM1.5G J_sc(λ). */
  readonly svg: string;
}

function isPrecomputedIpcePoint(
  pt: IpceSpectrumPointInput,
): pt is PrecomputedIpceSpectrumPoint {
  return "ipcePercent" in pt && typeof pt.ipcePercent === "number";
}

function buildSortedUniqueUnionGrid(
  xsA: ReadonlyArray<number>,
  xsB: ReadonlyArray<number>,
  minX: number,
  maxX: number,
): number[] {
  const combined: number[] = [minX, maxX];
  for (const x of xsA) {
    if (x >= minX - 1e-12 && x <= maxX + 1e-12) {
      combined.push(Math.min(maxX, Math.max(minX, x)));
    }
  }
  for (const x of xsB) {
    if (x >= minX - 1e-12 && x <= maxX + 1e-12) {
      combined.push(Math.min(maxX, Math.max(minX, x)));
    }
  }
  combined.sort((a, b) => a - b);

  const unique: number[] = [];
  for (const x of combined) {
    if (unique.length === 0 || x - unique[unique.length - 1] > 1e-9) {
      unique.push(x);
    }
  }
  return unique;
}

function renderIpceAm15gSvg(
  points: ReadonlyArray<EvaluatedAm15gSpectrumPoint>,
  integratedJsc: number,
  options?: PecSpectrumSvgOptions,
): string {
  const width = options?.width ?? 720;
  const height = options?.height ?? 420;
  const title =
    options?.title ??
    `PEC IPCE / APCE & AM1.5G Integrated Photocurrent (${integratedJsc.toFixed(2)} mA/cm²)`;

  const padLeft = 64;
  const padRight = 72;
  const padTop = 48;
  const padBottom = 54;
  const plotW = Math.max(100, width - padLeft - padRight);
  const plotH = Math.max(100, height - padTop - padBottom);

  const minLambda = points[0].wavelengthNm;
  const maxLambda = points[points.length - 1].wavelengthNm;
  const lambdaSpan = Math.max(1, maxLambda - minLambda);

  let maxEff = 100;
  for (const pt of points) {
    if (pt.ipcePercent > maxEff) maxEff = pt.ipcePercent;
    if (pt.apcePercent !== null && pt.apcePercent > maxEff) maxEff = pt.apcePercent;
  }
  const yLeftMax = Math.ceil(maxEff / 10) * 10;
  const yRightMax = Math.max(0.1, integratedJsc * 1.15);

  const mapX = (lam: number): number =>
    padLeft + ((lam - minLambda) / lambdaSpan) * plotW;
  const mapYLeft = (eff: number): number =>
    padTop + plotH - (Math.max(0, eff) / yLeftMax) * plotH;
  const mapYRight = (jsc: number): number =>
    padTop + plotH - (Math.max(0, jsc) / yRightMax) * plotH;

  const ipcePoly = points
    .map((p) => `${mapX(p.wavelengthNm).toFixed(2)},${mapYLeft(p.ipcePercent).toFixed(2)}`)
    .join(" ");

  const apcePoints = points.filter((p) => p.apcePercent !== null);
  const apcePoly =
    apcePoints.length >= 2
      ? apcePoints
          .map(
            (p) =>
              `${mapX(p.wavelengthNm).toFixed(2)},${mapYLeft(p.apcePercent ?? 0).toFixed(2)}`,
          )
          .join(" ")
      : "";

  const jscPoly = points
    .map(
      (p) =>
        `${mapX(p.wavelengthNm).toFixed(2)},${mapYRight(p.cumulativePhotocurrentMaPerCm2).toFixed(2)}`,
    )
    .join(" ");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />`,
    `  <text x="${(width / 2).toFixed(1)}" y="26" text-anchor="middle" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#0f172a">${escapeXml(title)}</text>`,
    `  <rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />`,
    `  <polyline fill="none" stroke="#2563eb" stroke-width="2.2" points="${ipcePoly}" />`,
    apcePoly
      ? `  <polyline fill="none" stroke="#7c3aed" stroke-width="2" stroke-dasharray="5,3" points="${apcePoly}" />`
      : "",
    `  <polyline fill="none" stroke="#dc2626" stroke-width="2.2" points="${jscPoly}" />`,
    `  <text x="${(padLeft + plotW / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#334155">Wavelength λ (nm) [${minLambda.toFixed(0)}–${maxLambda.toFixed(0)} nm]</text>`,
    `  <text x="18" y="${(padTop + plotH / 2).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#2563eb" transform="rotate(-90 18 ${(padTop + plotH / 2).toFixed(1)})">IPCE / APCE (%)</text>`,
    `  <text x="${width - 16}" y="${(padTop + plotH / 2).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#dc2626" transform="rotate(90 ${width - 16} ${(padTop + plotH / 2).toFixed(1)})">Integrated J_sc,AM1.5G (mA/cm²)</text>`,
    `</svg>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Integrates an experimental IPCE(λ) action spectrum against the ASTM G173-03 AM1.5G solar
 * photon-flux spectrum via composite trapezoidal quadrature on the union wavelength grid,
 * and performs a solar-simulator J_sc spectral mismatch audit when `measuredSolarPhotocurrentMaPerCm2`
 * is provided.
 */
export function integrateIpceOverAm15g(
  input: Am15gIpceIntegrationInput,
): Am15gIpceIntegrationResult {
  const {
    spectrum,
    measuredSolarPhotocurrentMaPerCm2,
    mismatchTolerancePercent = 10,
    referenceSpectrum = ASTM_G173_AM15G_REFERENCE_SPECTRUM,
    svgOptions,
  } = input;

  if (!Array.isArray(spectrum) || spectrum.length < 2) {
    throw new RangeError(
      "Am15gIpceIntegrationInput.spectrum must contain at least 2 wavelength points.",
    );
  }
  if (!Array.isArray(referenceSpectrum) || referenceSpectrum.length < 2) {
    throw new RangeError("referenceSpectrum must contain at least 2 wavelength points.");
  }
  assertFiniteRange(
    mismatchTolerancePercent,
    "mismatchTolerancePercent",
    0,
    100,
    false,
    true,
  );

  // Normalize & sort reference solar spectrum
  const sortedRef = [...referenceSpectrum]
    .map((pt, idx) => {
      assertFiniteRange(
        pt.wavelengthNm,
        `referenceSpectrum[${idx}].wavelengthNm`,
        MIN_PEC_WAVELENGTH_NM,
        4000,
      );
      assertFiniteRange(
        pt.spectralIrradianceWPerM2PerNm,
        `referenceSpectrum[${idx}].spectralIrradianceWPerM2PerNm`,
        0,
        Number.POSITIVE_INFINITY,
        true,
        false,
      );
      return pt;
    })
    .sort((a, b) => a.wavelengthNm - b.wavelengthNm);

  // Evaluate each experimental point and average duplicates at identical wavelengths
  interface NormalizedExpPoint {
    readonly wavelengthNm: number;
    readonly ipceFraction: number;
    readonly ipcePercent: number;
    readonly lheFraction: number | null;
    readonly apcePercent: number | null;
  }

  const rawEvaluated: NormalizedExpPoint[] = spectrum.map((pt, idx) => {
    if (isPrecomputedIpcePoint(pt)) {
      assertFiniteRange(
        pt.wavelengthNm,
        `spectrum[${idx}].wavelengthNm`,
        MIN_PEC_WAVELENGTH_NM,
        MAX_PEC_WAVELENGTH_NM,
      );
      assertFiniteRange(
        pt.ipcePercent,
        `spectrum[${idx}].ipcePercent`,
        0,
        Number.POSITIVE_INFINITY,
        true,
        false,
      );
      const ipceFraction = pt.ipcePercent / 100;
      let lheFraction: number | null = null;
      if (pt.absorbance !== undefined) {
        lheFraction = computeLightHarvestingEfficiency(
          pt.absorbance,
          pt.reflectanceFraction ?? 0,
        );
      } else if (pt.lheFraction !== undefined) {
        assertFiniteRange(pt.lheFraction, `spectrum[${idx}].lheFraction`, 0, 1);
        lheFraction = pt.lheFraction;
      }
      const apcePercent =
        lheFraction !== null && lheFraction > 1e-12
          ? pt.ipcePercent / lheFraction
          : null;
      return {
        wavelengthNm: pt.wavelengthNm,
        ipceFraction,
        ipcePercent: pt.ipcePercent,
        lheFraction,
        apcePercent,
      };
    }

    const mono = computeMonochromaticIpceApce(pt);
    return {
      wavelengthNm: mono.wavelengthNm,
      ipceFraction: mono.ipceFraction,
      ipcePercent: mono.ipcePercent,
      lheFraction: mono.lheFraction,
      apcePercent: mono.apcePercent,
    };
  });

  rawEvaluated.sort((a, b) => a.wavelengthNm - b.wavelengthNm);

  // Deduplicate identical wavelengths by arithmetic mean
  const dedupExp: NormalizedExpPoint[] = [];
  for (const pt of rawEvaluated) {
    const prev = dedupExp[dedupExp.length - 1];
    if (prev && Math.abs(pt.wavelengthNm - prev.wavelengthNm) <= 1e-9) {
      const avgIpceFrac = 0.5 * (prev.ipceFraction + pt.ipceFraction);
      const avgIpcePct = 0.5 * (prev.ipcePercent + pt.ipcePercent);
      const avgLhe =
        prev.lheFraction !== null && pt.lheFraction !== null
          ? 0.5 * (prev.lheFraction + pt.lheFraction)
          : (prev.lheFraction ?? pt.lheFraction);
      const avgApce =
        avgLhe !== null && avgLhe > 1e-12 ? avgIpcePct / avgLhe : null;
      dedupExp[dedupExp.length - 1] = {
        wavelengthNm: prev.wavelengthNm,
        ipceFraction: avgIpceFrac,
        ipcePercent: avgIpcePct,
        lheFraction: avgLhe,
        apcePercent: avgApce,
      };
    } else {
      dedupExp.push(pt);
    }
  }

  if (dedupExp.length < 2) {
    throw new RangeError(
      "Am15gIpceIntegrationInput.spectrum requires at least 2 distinct wavelengths.",
    );
  }

  const integrationStartNm = Math.max(
    dedupExp[0].wavelengthNm,
    sortedRef[0].wavelengthNm,
  );
  const integrationEndNm = Math.min(
    dedupExp[dedupExp.length - 1].wavelengthNm,
    sortedRef[sortedRef.length - 1].wavelengthNm,
  );

  if (integrationEndNm <= integrationStartNm) {
    throw new RangeError(
      `IPCE wavelength span [${dedupExp[0].wavelengthNm}, ${dedupExp[dedupExp.length - 1].wavelengthNm}] nm does not overlap reference solar spectrum [${sortedRef[0].wavelengthNm}, ${sortedRef[sortedRef.length - 1].wavelengthNm}] nm.`,
    );
  }

  const ipceCurve = dedupExp.map((p) => ({
    x: p.wavelengthNm,
    y: p.ipceFraction,
  }));
  const refCurve = sortedRef.map((p) => ({
    x: p.wavelengthNm,
    y: p.spectralIrradianceWPerM2PerNm,
  }));

  const unionGrid = buildSortedUniqueUnionGrid(
    dedupExp.map((p) => p.wavelengthNm),
    sortedRef.map((p) => p.wavelengthNm),
    integrationStartNm,
    integrationEndNm,
  );

  // Differential photocurrent density at node λ:
  //   E_λ (mW·cm^-2·nm^-1) = 0.1 * E_λ (W·m^-2·nm^-1)
  //   dJ_sc/dλ (mA·cm^-2·nm^-1) = IPCE_fraction(λ) * (λ / HC_OVER_E_EV_NM) * (0.1 * E_λ_W_m2_nm)
  const gridDiffJ: number[] = [];
  const gridMaxDiffJ: number[] = [];
  const gridIrrMwCm2Nm: number[] = [];
  const gridCumulativeJ: number[] = [0];

  for (let i = 0; i < unionGrid.length; i += 1) {
    const lam = unionGrid[i];
    const ipceFrac = interpolatePiecewiseLinear(ipceCurve, lam);
    const eWPerM2Nm = interpolatePiecewiseLinear(refCurve, lam);
    const eMwPerCm2Nm = 0.1 * eWPerM2Nm;
    const maxDiffJ = (lam / HC_OVER_E_EV_NM) * eMwPerCm2Nm;
    const diffJ = ipceFrac * maxDiffJ;

    gridIrrMwCm2Nm.push(eMwPerCm2Nm);
    gridMaxDiffJ.push(maxDiffJ);
    gridDiffJ.push(diffJ);

    if (i > 0) {
      const dLam = unionGrid[i] - unionGrid[i - 1];
      const trapJ = 0.5 * (gridDiffJ[i - 1] + gridDiffJ[i]) * dLam;
      gridCumulativeJ.push(gridCumulativeJ[i - 1] + trapJ);
    }
  }

  let windowSolarIrradianceMwPerCm2 = 0;
  let theoreticalMaxWindowPhotocurrentMaPerCm2 = 0;
  for (let i = 1; i < unionGrid.length; i += 1) {
    const dLam = unionGrid[i] - unionGrid[i - 1];
    windowSolarIrradianceMwPerCm2 +=
      0.5 * (gridIrrMwCm2Nm[i - 1] + gridIrrMwCm2Nm[i]) * dLam;
    theoreticalMaxWindowPhotocurrentMaPerCm2 +=
      0.5 * (gridMaxDiffJ[i - 1] + gridMaxDiffJ[i]) * dLam;
  }

  const integratedPhotocurrentMaPerCm2 =
    gridCumulativeJ[gridCumulativeJ.length - 1];
  const windowQuantumUtilizationPercent =
    theoreticalMaxWindowPhotocurrentMaPerCm2 > 1e-15
      ? (integratedPhotocurrentMaPerCm2 /
          theoreticalMaxWindowPhotocurrentMaPerCm2) *
        100
      : 0;

  const cumulativeCurve = unionGrid.map((lam, i) => ({
    x: lam,
    y: gridCumulativeJ[i],
  }));

  let peakIpcePercent = -1;
  let peakIpceWavelengthNm = dedupExp[0].wavelengthNm;
  let peakApcePercent: number | null = null;
  let peakApceWavelengthNm: number | null = null;

  const evaluatedPoints: EvaluatedAm15gSpectrumPoint[] = dedupExp.map((pt) => {
    const eWPerM2Nm =
      pt.wavelengthNm >= sortedRef[0].wavelengthNm &&
      pt.wavelengthNm <= sortedRef[sortedRef.length - 1].wavelengthNm
        ? interpolatePiecewiseLinear(refCurve, pt.wavelengthNm)
        : 0;
    const diffJ =
      pt.ipceFraction * (pt.wavelengthNm / HC_OVER_E_EV_NM) * (0.1 * eWPerM2Nm);
    const cumJ =
      pt.wavelengthNm <= integrationStartNm
        ? 0
        : pt.wavelengthNm >= integrationEndNm
          ? integratedPhotocurrentMaPerCm2
          : interpolatePiecewiseLinear(cumulativeCurve, pt.wavelengthNm);

    if (pt.ipcePercent > peakIpcePercent) {
      peakIpcePercent = pt.ipcePercent;
      peakIpceWavelengthNm = pt.wavelengthNm;
    }
    if (
      pt.apcePercent !== null &&
      (peakApcePercent === null || pt.apcePercent > peakApcePercent)
    ) {
      peakApcePercent = pt.apcePercent;
      peakApceWavelengthNm = pt.wavelengthNm;
    }

    return {
      wavelengthNm: pt.wavelengthNm,
      photonEnergyEv: HC_OVER_E_EV_NM / pt.wavelengthNm,
      ipceFraction: pt.ipceFraction,
      ipcePercent: pt.ipcePercent,
      lheFraction: pt.lheFraction,
      apcePercent: pt.apcePercent,
      am15gIrradianceWPerM2PerNm: eWPerM2Nm,
      differentialPhotocurrentMaPerCm2PerNm: diffJ,
      cumulativePhotocurrentMaPerCm2: cumJ,
    };
  });

  // Estimate long-wavelength onset edge where IPCE descends below 5% of peakIpcePercent
  let estimatedOnsetWavelengthNm: number | null = null;
  if (peakIpcePercent > 0.5) {
    const onsetThreshold = 0.05 * peakIpcePercent;
    for (let i = evaluatedPoints.length - 1; i >= 1; i -= 1) {
      const right = evaluatedPoints[i];
      const left = evaluatedPoints[i - 1];
      if (right.ipcePercent <= onsetThreshold && left.ipcePercent > onsetThreshold) {
        const drop = left.ipcePercent - right.ipcePercent;
        const frac =
          drop > 1e-12 ? (left.ipcePercent - onsetThreshold) / drop : 0.5;
        estimatedOnsetWavelengthNm =
          left.wavelengthNm + frac * (right.wavelengthNm - left.wavelengthNm);
        break;
      }
    }
  }
  const estimatedEffectiveBandGapEv =
    estimatedOnsetWavelengthNm !== null
      ? HC_OVER_E_EV_NM / estimatedOnsetWavelengthNm
      : null;

  let mismatchCheck: Am15gMismatchCheckResult | null = null;
  if (measuredSolarPhotocurrentMaPerCm2 !== undefined) {
    assertFiniteNumber(
      measuredSolarPhotocurrentMaPerCm2,
      "measuredSolarPhotocurrentMaPerCm2",
    );
    const absMeasuredJ = Math.abs(measuredSolarPhotocurrentMaPerCm2);
    if (integratedPhotocurrentMaPerCm2 <= 1e-12) {
      throw new RangeError(
        "Cannot compute relative AM1.5G mismatch check when integrated IPCE photocurrent is zero.",
      );
    }

    const spectralMismatchRatio = absMeasuredJ / integratedPhotocurrentMaPerCm2;
    const relativeMismatchErrorPercent =
      ((absMeasuredJ - integratedPhotocurrentMaPerCm2) /
        integratedPhotocurrentMaPerCm2) *
      100;
    const absMismatchPercent = Math.abs(relativeMismatchErrorPercent);
    const withinTolerance = absMismatchPercent <= mismatchTolerancePercent;
    const status: SpectralMismatchAuditStatus = withinTolerance
      ? "pass"
      : absMismatchPercent <= 2 * mismatchTolerancePercent
        ? "warning"
        : "fail";

    let diagnosticNote: string;
    if (withinTolerance) {
      diagnosticNote = `AM1.5G spectral mismatch check PASSED (|ΔJ|/J_IPCE = ${absMismatchPercent.toFixed(2)}% <= ${mismatchTolerancePercent.toFixed(1)}%): 1-sun simulator J_ph (${absMeasuredJ.toFixed(3)} mA/cm²) is consistent with integrated IPCE (${integratedPhotocurrentMaPerCm2.toFixed(3)} mA/cm²).`;
    } else if (relativeMismatchErrorPercent > 0) {
      diagnosticNote = `Solar-simulator J_ph (${absMeasuredJ.toFixed(3)} mA/cm²) exceeds AM1.5G IPCE integral (${integratedPhotocurrentMaPerCm2.toFixed(3)} mA/cm²) by +${relativeMismatchErrorPercent.toFixed(2)}%: suspect Xe-arc UV/NIR spectral excess, unmasked electrode edge illumination, or dark/capacitive transient inflation.`;
    } else {
      diagnosticNote = `Solar-simulator J_ph (${absMeasuredJ.toFixed(3)} mA/cm²) falls below AM1.5G IPCE integral (${integratedPhotocurrentMaPerCm2.toFixed(3)} mA/cm²) by ${relativeMismatchErrorPercent.toFixed(2)}%: suspect high-flux bimolecular recombination / series-resistance loss at 1-sun intensity or incomplete UV IPCE coverage.`;
    }

    mismatchCheck = {
      measuredPhotocurrentMaPerCm2: absMeasuredJ,
      integratedPhotocurrentMaPerCm2,
      spectralMismatchRatio,
      relativeMismatchErrorPercent,
      absMismatchPercent,
      tolerancePercent: mismatchTolerancePercent,
      withinTolerance,
      status,
      diagnosticNote,
    };
  }

  const svg = renderIpceAm15gSvg(
    evaluatedPoints,
    integratedPhotocurrentMaPerCm2,
    svgOptions,
  );

  return {
    evaluatedPoints,
    integrationStartNm,
    integrationEndNm,
    integratedPhotocurrentMaPerCm2,
    windowSolarIrradianceMwPerCm2,
    theoreticalMaxWindowPhotocurrentMaPerCm2,
    windowQuantumUtilizationPercent,
    peakIpcePercent,
    peakIpceWavelengthNm,
    peakApcePercent,
    peakApceWavelengthNm,
    estimatedOnsetWavelengthNm,
    estimatedEffectiveBandGapEv,
    mismatchCheck,
    svg,
  };
}

export interface TheoreticalBandgapLimitInput {
  /** Semiconductor optical band gap E_g in eV (provide either bandGapEv or cutoffWavelengthNm). */
  readonly bandGapEv?: number;
  /** Absorption edge cutoff wavelength λ_g = (hc/e) / E_g in nm. */
  readonly cutoffWavelengthNm?: number;
  /** Reference solar spectrum (defaults to ASTM G173-03 AM1.5G Global Tilt). */
  readonly referenceSpectrum?: ReadonlyArray<SolarSpectralIrradiancePoint>;
  /** Water-splitting thermodynamic potential in V (defaults to 1.23 V). */
  readonly thermodynamicVoltageV?: number;
  /** Total incident 1-sun irradiance in mW·cm^-2 (defaults to 100.0 mW·cm^-2). */
  readonly incidentIrradianceMwPerCm2?: number;
}

export interface TheoreticalBandgapLimitResult {
  readonly bandGapEv: number;
  readonly cutoffWavelengthNm: number;
  /** Maximum 100%-IPCE AM1.5G photocurrent density J_max (λ <= λ_g) in mA·cm^-2. */
  readonly maxPhotocurrentDensityMaPerCm2: number;
  /** Upper-bound 100%-IPCE unbiased STH% = (J_max * E°_H2O / P_solar) * 100%. */
  readonly maxTheoreticalSthPercent: number;
}

/**
 * Computes the theoretical 100%-IPCE ASTM G173-03 AM1.5G maximum photocurrent density J_max
 * and upper-bound Solar-to-Hydrogen limit for a given semiconductor band gap E_g (e.g.,
 * BiVO4 2.4 eV -> ~7.5–7.7 mA/cm²; α-Fe2O3 2.1 eV -> ~12.6 mA/cm²; c-Si 1.12 eV -> ~43.8 mA/cm²).
 */
export function computeTheoreticalAm15gBandgapLimit(
  input: TheoreticalBandgapLimitInput,
): TheoreticalBandgapLimitResult {
  const {
    referenceSpectrum = ASTM_G173_AM15G_REFERENCE_SPECTRUM,
    thermodynamicVoltageV = STANDARD_WATER_SPLITTING_POTENTIAL_V,
    incidentIrradianceMwPerCm2 = STANDARD_AM15G_IRRADIANCE_MW_PER_CM2,
  } = input;

  assertFiniteRange(thermodynamicVoltageV, "thermodynamicVoltageV", 0.1, 5.0);
  assertFiniteRange(
    incidentIrradianceMwPerCm2,
    "incidentIrradianceMwPerCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );

  let cutoffWavelengthNm: number;
  let bandGapEv: number;
  if (input.bandGapEv !== undefined) {
    assertFiniteRange(input.bandGapEv, "bandGapEv", 0.5, 6.2);
    bandGapEv = input.bandGapEv;
    cutoffWavelengthNm = HC_OVER_E_EV_NM / bandGapEv;
  } else if (input.cutoffWavelengthNm !== undefined) {
    assertFiniteRange(
      input.cutoffWavelengthNm,
      "cutoffWavelengthNm",
      MIN_PEC_WAVELENGTH_NM,
      MAX_PEC_WAVELENGTH_NM,
    );
    cutoffWavelengthNm = input.cutoffWavelengthNm;
    bandGapEv = HC_OVER_E_EV_NM / cutoffWavelengthNm;
  } else {
    throw new RangeError(
      "computeTheoreticalAm15gBandgapLimit requires either bandGapEv or cutoffWavelengthNm.",
    );
  }

  const sortedRef = [...referenceSpectrum].sort(
    (a, b) => a.wavelengthNm - b.wavelengthNm,
  );
  const startNm = sortedRef[0].wavelengthNm;
  if (cutoffWavelengthNm <= startNm) {
    return {
      bandGapEv,
      cutoffWavelengthNm,
      maxPhotocurrentDensityMaPerCm2: 0,
      maxTheoreticalSthPercent: 0,
    };
  }

  const effectiveCutoff = Math.min(
    cutoffWavelengthNm,
    sortedRef[sortedRef.length - 1].wavelengthNm,
  );

  const integration = integrateIpceOverAm15g({
    spectrum: [
      { wavelengthNm: startNm, ipcePercent: 100 },
      { wavelengthNm: effectiveCutoff, ipcePercent: 100 },
    ],
    referenceSpectrum: sortedRef,
  });

  const maxPhotocurrentDensityMaPerCm2 =
    integration.integratedPhotocurrentMaPerCm2;
  const maxTheoreticalSthPercent =
    ((maxPhotocurrentDensityMaPerCm2 * thermodynamicVoltageV) /
      incidentIrradianceMwPerCm2) *
    100;

  return {
    bandGapEv,
    cutoffWavelengthNm,
    maxPhotocurrentDensityMaPerCm2,
    maxTheoreticalSthPercent,
  };
}

// ============================================================================
// 3. Applied Bias Photon-to-Current Efficiency (ABPE% vs V_app)
// ============================================================================

export type PecElectrodeConfiguration =
  | "two-electrode"
  | "three-electrode-photoanode-rhe"
  | "three-electrode-photocathode-rhe";

export interface AbpePointInput {
  /**
   * Applied external bias voltage V_app (V) in 2-electrode mode, or working-electrode potential
   * E_we (V vs RHE) when `electrodeConfiguration` is a 3-electrode half-cell diagnostic mode.
   */
  readonly appliedBiasV: number;
  /** Net photocurrent density J_ph in mA·cm^-2 (or provide lightCurrentDensityMaPerCm2). */
  readonly photocurrentDensityMaPerCm2?: number;
  readonly lightCurrentDensityMaPerCm2?: number;
  readonly darkCurrentDensityMaPerCm2?: number;
  /** Incident broadband solar irradiance P_solar in mW·cm^-2 (defaults to 100.0 mW·cm^-2 for 1-sun AM1.5G). */
  readonly incidentIrradianceMwPerCm2?: number;
  /** Faradaic efficiency η_F for H2/O2 evolution in [0, 1] (defaults to 1.0). */
  readonly faradaicEfficiency?: number;
  /** Thermodynamic water-splitting cell voltage E°_H2O in V (defaults to 1.23 V). */
  readonly thermodynamicVoltageV?: number;
  /** Electrode configuration (defaults to strict IUPAC/JMR `"two-electrode"` ABPE). */
  readonly electrodeConfiguration?: PecElectrodeConfiguration;
}

export interface AbpePointResult {
  readonly appliedBiasV: number;
  /** Equivalent 2-electrode external bias magnitude |V_app| in V. */
  readonly effectiveExternalBiasV: number;
  /** Photovoltage contribution saved toward water splitting (E°_H2O - |V_app|) in V. */
  readonly effectiveSavedVoltageV: number;
  readonly signedPhotocurrentDensityMaPerCm2: number;
  readonly absPhotocurrentDensityMaPerCm2: number;
  /** Applied Bias Photon-to-Current Efficiency (%) clamped >= 0 above thermodynamic voltage limit. */
  readonly abpePercent: number;
  /** Raw signed algebraic efficiency [|J_ph| * (E°_H2O - |V_app|) * η_F / P_solar] * 100% (negative for |V_app| > E°_H2O). */
  readonly netAlgebraicAbpePercent: number;
  /** Gross chemical H2 free-energy output power density |J_ph| * E°_H2O * η_F in mW·cm^-2. */
  readonly chemicalOutputPowerMwPerCm2: number;
  /** External electrical power input density |J_ph| * |V_app| in mW·cm^-2. */
  readonly electricalInputPowerMwPerCm2: number;
  /** Net solar-to-chemical power stored (chemicalOutput - electricalInput) in mW·cm^-2. */
  readonly netSolarStoredPowerMwPerCm2: number;
  readonly isThreeElectrodeDiagnostic: boolean;
}

/**
 * Evaluates Applied Bias Photon-to-Current Efficiency (ABPE%) at a single bias voltage:
 *   ABPE(%) = [ |J_ph(mA/cm²)| · (E°_H2O - |V_app(V)|) · η_F / P_solar(mW/cm²) ] × 100%
 */
export function computeAbpePoint(input: AbpePointInput): AbpePointResult {
  const {
    appliedBiasV,
    incidentIrradianceMwPerCm2 = STANDARD_AM15G_IRRADIANCE_MW_PER_CM2,
    faradaicEfficiency = 1.0,
    thermodynamicVoltageV = STANDARD_WATER_SPLITTING_POTENTIAL_V,
    electrodeConfiguration = "two-electrode",
  } = input;

  assertFiniteNumber(appliedBiasV, "appliedBiasV");
  assertFiniteRange(
    incidentIrradianceMwPerCm2,
    "incidentIrradianceMwPerCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  assertFiniteRange(faradaicEfficiency, "faradaicEfficiency", 0, 1);
  assertFiniteRange(thermodynamicVoltageV, "thermodynamicVoltageV", 0.1, 5.0);

  const signedJ = resolveNetPhotocurrentDensity(input, "AbpePointInput");
  const absJ = Math.abs(signedJ);

  let effectiveSavedVoltageV: number;
  let effectiveExternalBiasV: number;
  const isThreeElectrodeDiagnostic = electrodeConfiguration !== "two-electrode";

  if (electrodeConfiguration === "two-electrode") {
    effectiveExternalBiasV = Math.abs(appliedBiasV);
    effectiveSavedVoltageV = thermodynamicVoltageV - effectiveExternalBiasV;
  } else if (electrodeConfiguration === "three-electrode-photoanode-rhe") {
    // Photoanode OER vs ideal HER cathode at 0 V vs RHE: saved potential = 1.23 - E_we(RHE)
    effectiveSavedVoltageV = thermodynamicVoltageV - appliedBiasV;
    effectiveExternalBiasV = Math.max(0, appliedBiasV);
  } else {
    // Photocathode HER vs ideal OER anode at 1.23 V vs RHE: saved potential = E_we(RHE) - 0
    effectiveSavedVoltageV = appliedBiasV;
    effectiveExternalBiasV = Math.max(0, thermodynamicVoltageV - appliedBiasV);
  }

  const chemicalOutputPowerMwPerCm2 =
    absJ * thermodynamicVoltageV * faradaicEfficiency;
  const electricalInputPowerMwPerCm2 =
    absJ * (thermodynamicVoltageV - effectiveSavedVoltageV) * faradaicEfficiency;
  const netSolarStoredPowerMwPerCm2 =
    absJ * effectiveSavedVoltageV * faradaicEfficiency;

  const netAlgebraicAbpePercent =
    (netSolarStoredPowerMwPerCm2 / incidentIrradianceMwPerCm2) * 100;
  const abpePercent = Math.max(0, netAlgebraicAbpePercent);

  return {
    appliedBiasV,
    effectiveExternalBiasV,
    effectiveSavedVoltageV,
    signedPhotocurrentDensityMaPerCm2: signedJ,
    absPhotocurrentDensityMaPerCm2: absJ,
    abpePercent,
    netAlgebraicAbpePercent,
    chemicalOutputPowerMwPerCm2,
    electricalInputPowerMwPerCm2,
    netSolarStoredPowerMwPerCm2,
    isThreeElectrodeDiagnostic,
  };
}

export interface AbpeCurvePointInput {
  readonly appliedBiasV: number;
  readonly photocurrentDensityMaPerCm2?: number;
  readonly lightCurrentDensityMaPerCm2?: number;
  readonly darkCurrentDensityMaPerCm2?: number;
}

export interface AbpeCurveInput {
  readonly points: ReadonlyArray<AbpeCurvePointInput>;
  readonly incidentIrradianceMwPerCm2?: number;
  readonly faradaicEfficiency?: number;
  readonly thermodynamicVoltageV?: number;
  readonly electrodeConfiguration?: PecElectrodeConfiguration;
  /** Threshold |J_ph| in mA·cm^-2 used to identify photocurrent onset bias (defaults to 0.1 mA·cm^-2). */
  readonly onsetCurrentThresholdMaPerCm2?: number;
}

export interface AbpeCurveAnalysisResult {
  readonly evaluatedPoints: ReadonlyArray<AbpePointResult>;
  /** Maximum ABPE(%) achieved along the J–V sweep. */
  readonly maxAbpePercent: number;
  /** Applied bias V_app (V) at maximum ABPE(%). */
  readonly optimalAppliedBiasV: number;
  /** Net photocurrent density |J_ph| (mA·cm^-2) at maximum ABPE(%). */
  readonly optimalPhotocurrentMaPerCm2: number;
  /** Short-circuit photocurrent |J_ph(V_app = 0 V)| in mA·cm^-2 (interpolated when 0 V lies within sweep, else null). */
  readonly zeroBiasPhotocurrentMaPerCm2: number | null;
  /** Unbiased ABPE(V_app = 0 V)% (= electrical STH% in 2-electrode pure water splitting), or null if 0 V is out of bounds. */
  readonly zeroBiasAbpeSthPercent: number | null;
  /** Interpolated onset bias V_onset (V) where |J_ph| reaches onsetCurrentThresholdMaPerCm2 (or null if never reached). */
  readonly onsetAppliedBiasV: number | null;
  readonly isThreeElectrodeDiagnostic: boolean;
  readonly reportingWarning?: string;
}

/**
 * Evaluates a PEC J–V_app polarization curve to extract the full ABPE% vs V_app profile,
 * maximum power-point bias (V_MPP, ABPE_max), zero-bias short-circuit STH%, and onset voltage.
 */
export function analyzeAbpeCurve(input: AbpeCurveInput): AbpeCurveAnalysisResult {
  const {
    points,
    incidentIrradianceMwPerCm2 = STANDARD_AM15G_IRRADIANCE_MW_PER_CM2,
    faradaicEfficiency = 1.0,
    thermodynamicVoltageV = STANDARD_WATER_SPLITTING_POTENTIAL_V,
    electrodeConfiguration = "two-electrode",
    onsetCurrentThresholdMaPerCm2 = 0.1,
  } = input;

  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(
      "AbpeCurveInput.points must contain at least 2 bias-current data points.",
    );
  }
  assertFiniteRange(
    onsetCurrentThresholdMaPerCm2,
    "onsetCurrentThresholdMaPerCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );

  const evaluatedPoints = points
    .map((pt) =>
      computeAbpePoint({
        ...pt,
        incidentIrradianceMwPerCm2,
        faradaicEfficiency,
        thermodynamicVoltageV,
        electrodeConfiguration,
      }),
    )
    .sort((a, b) => a.appliedBiasV - b.appliedBiasV);

  let maxAbpePercent = -1;
  let optimalAppliedBiasV = evaluatedPoints[0].appliedBiasV;
  let optimalPhotocurrentMaPerCm2 = evaluatedPoints[0].absPhotocurrentDensityMaPerCm2;

  for (const pt of evaluatedPoints) {
    if (pt.abpePercent > maxAbpePercent) {
      maxAbpePercent = pt.abpePercent;
      optimalAppliedBiasV = pt.appliedBiasV;
      optimalPhotocurrentMaPerCm2 = pt.absPhotocurrentDensityMaPerCm2;
    }
  }

  // Zero-bias (V_app = 0 V) short-circuit interpolation
  let zeroBiasPhotocurrentMaPerCm2: number | null = null;
  let zeroBiasAbpeSthPercent: number | null = null;
  const minV = evaluatedPoints[0].appliedBiasV;
  const maxV = evaluatedPoints[evaluatedPoints.length - 1].appliedBiasV;

  if (0 >= minV - 1e-12 && 0 <= maxV + 1e-12) {
    const jCurve = evaluatedPoints.map((p) => ({
      x: p.appliedBiasV,
      y: p.absPhotocurrentDensityMaPerCm2,
    }));
    zeroBiasPhotocurrentMaPerCm2 = interpolatePiecewiseLinear(jCurve, 0);
    const zeroPt = computeAbpePoint({
      appliedBiasV: 0,
      photocurrentDensityMaPerCm2: zeroBiasPhotocurrentMaPerCm2,
      incidentIrradianceMwPerCm2,
      faradaicEfficiency,
      thermodynamicVoltageV,
      electrodeConfiguration,
    });
    zeroBiasAbpeSthPercent = zeroPt.abpePercent;
  }

  // Onset bias interpolation
  let onsetAppliedBiasV: number | null = null;
  if (electrodeConfiguration === "three-electrode-photocathode-rhe") {
    // Photocathodes turn on as potential sweeps negatively (from positive onset V_RHE downward)
    for (let i = evaluatedPoints.length - 1; i >= 0; i -= 1) {
      if (
        evaluatedPoints[i].absPhotocurrentDensityMaPerCm2 >=
        onsetCurrentThresholdMaPerCm2
      ) {
        if (i === evaluatedPoints.length - 1) {
          onsetAppliedBiasV = evaluatedPoints[i].appliedBiasV;
        } else {
          const lowJ = evaluatedPoints[i + 1];
          const highJ = evaluatedPoints[i];
          const dJ =
            highJ.absPhotocurrentDensityMaPerCm2 -
            lowJ.absPhotocurrentDensityMaPerCm2;
          const frac =
            dJ > 1e-12
              ? (onsetCurrentThresholdMaPerCm2 -
                  lowJ.absPhotocurrentDensityMaPerCm2) /
                dJ
              : 0;
          onsetAppliedBiasV =
            lowJ.appliedBiasV + frac * (highJ.appliedBiasV - lowJ.appliedBiasV);
        }
        break;
      }
    }
  } else {
    // 2-electrode or photoanode turns on as V_app increases
    for (let i = 0; i < evaluatedPoints.length; i += 1) {
      if (
        evaluatedPoints[i].absPhotocurrentDensityMaPerCm2 >=
        onsetCurrentThresholdMaPerCm2
      ) {
        if (i === 0) {
          onsetAppliedBiasV = evaluatedPoints[0].appliedBiasV;
        } else {
          const lowJ = evaluatedPoints[i - 1];
          const highJ = evaluatedPoints[i];
          const dJ =
            highJ.absPhotocurrentDensityMaPerCm2 -
            lowJ.absPhotocurrentDensityMaPerCm2;
          const frac =
            dJ > 1e-12
              ? (onsetCurrentThresholdMaPerCm2 -
                  lowJ.absPhotocurrentDensityMaPerCm2) /
                dJ
              : 0;
          onsetAppliedBiasV =
            lowJ.appliedBiasV + frac * (highJ.appliedBiasV - lowJ.appliedBiasV);
        }
        break;
      }
    }
  }

  const isThreeElectrodeDiagnostic = electrodeConfiguration !== "two-electrode";
  const reportingWarning = isThreeElectrodeDiagnostic
    ? "3-electrode RHE half-cell diagnostic efficiency assumes an ideal zero-overpotential counter electrode and zero iR/mass-transport cell loss; do not report as true 2-electrode device ABPE or STH (Chen et al., J. Mater. Res. 2010)."
    : undefined;

  return {
    evaluatedPoints,
    maxAbpePercent,
    optimalAppliedBiasV,
    optimalPhotocurrentMaPerCm2,
    zeroBiasPhotocurrentMaPerCm2,
    zeroBiasAbpeSthPercent,
    onsetAppliedBiasV,
    isThreeElectrodeDiagnostic,
    ...(reportingWarning !== undefined ? { reportingWarning } : {}),
  };
}

// ============================================================================
// 4. Unbiased Solar-to-Hydrogen Efficiency (STH%) & Tandem Operating Point
// ============================================================================

export interface UnbiasedSthInput {
  /**
   * Unbiased 2-electrode short-circuit photocurrent density J_sc (V_app = 0 V) in mA·cm^-2.
   * Provide `shortCircuitPhotocurrentMaPerCm2`, H2 gas evolution rate/amount, or both.
   */
  readonly shortCircuitPhotocurrentMaPerCm2?: number;
  /** Faradaic efficiency η_F for H2 evolution in [0, 1] (used for current-based STH when gas rate is not given; defaults to 1.0). */
  readonly faradaicEfficiency?: number;
  /** Direct measured H2 evolution rate in μmol·h^-1 across `illuminatedAreaCm2` (GC/MS quantification). */
  readonly h2EvolutionRateUmolPerHour?: number;
  /** Alternative direct measured H2 evolution rate in mmol·s^-1 across `illuminatedAreaCm2`. */
  readonly h2EvolutionRateMmolPerSec?: number;
  /** Cumulative evolved H2 molar amount in μmol over `irradiationTimeSec` (converted to rate). */
  readonly evolvedH2Umol?: number;
  /** Irradiation time in seconds corresponding to `evolvedH2Umol`. */
  readonly irradiationTimeSec?: number;
  /** Optional measured O2 co-evolution rate in μmol·h^-1 to audit stoichiometric 2:1 H2:O2 water splitting. */
  readonly o2EvolutionRateUmolPerHour?: number;
  /** Illuminated active photoelectrode/sheet area A in cm^2 (defaults to 1.0 cm^2). */
  readonly illuminatedAreaCm2?: number;
  /** Incident broadband AM1.5G irradiance P_solar in mW·cm^-2 (defaults to 100.0 mW·cm^-2). */
  readonly incidentIrradianceMwPerCm2?: number;
  /** Thermodynamic water-splitting potential E°_H2O in V for Eq. 4 current-based STH (defaults to 1.23 V). */
  readonly thermodynamicVoltageV?: number;
  /** Gibbs free energy ΔG° of H2O(l) -> H2(g) + 1/2 O2(g) in kJ·mol^-1 for Eq. 2 gas-flux STH (defaults to 237.2 kJ·mol^-1). */
  readonly gibbsFreeEnergyKjPerMol?: number;
  /** Applied external voltage bias V_app in V (must be 0 V for true STH; non-zero triggers audit invalidation). */
  readonly appliedBiasV?: number;
  /** Whether sacrificial hole/electron scavengers (e.g. Na2SO3, MeOH, TEOA, AgNO3) were present. */
  readonly hasSacrificialReagent?: boolean;
  /** pH difference |pH_cathode - pH_anode| across membrane compartments (non-zero introduces chemical Nernst bias). */
  readonly compartmentDeltaPh?: number;
}

export interface UnbiasedSthResult {
  /** Authoritative Solar-to-Hydrogen efficiency (%) — uses direct H2 gas evolution when supplied, else electrical J_sc. */
  readonly sthPercent: number;
  /** Electrical Eq. 4 STH(%) = [|J_sc| * E°_H2O * η_F / P_solar] * 100%, or null if J_sc was omitted. */
  readonly sthFromCurrentPercent: number | null;
  /** Chemical Eq. 2 STH(%) = [r_H2(mmol/s) * ΔG°(J/mol) / (P_solar(mW/cm²) * A(cm²))] * 100%, or null if gas data was omitted. */
  readonly sthFromGasPercent: number | null;
  /** Equivalent or measured unbiased H2 production flux per unit area in μmol·cm^-2·h^-1. */
  readonly h2FluxUmolPerCm2PerHour: number;
  /** Total H2 evolution rate across `illuminatedAreaCm2` in mmol·s^-1. */
  readonly h2EvolutionRateMmolPerSec: number;
  /** Equivalent short-circuit H2 partial photocurrent density 2·F·r_H2 / A in mA·cm^-2. */
  readonly equivalentPhotocurrentMaPerCm2: number;
  /** Experimentally cross-validated Faradaic efficiency η_F = 2·F·r_H2 / |I_sc| when both J_sc and H2 gas are given. */
  readonly measuredFaradaicEfficiency: number | null;
  /** Molar H2:O2 evolution ratio (ideal overall water splitting = 2.0) when O2 rate is supplied. */
  readonly h2ToO2MolarRatio: number | null;
  /** True only when V_app == 0 V, no sacrificial reagent is present, ΔpH == 0, and H2:O2 stoichiometry (if given) is valid. */
  readonly isTrueUnbiasedSth: boolean;
  /** Equivalent 2-electrode ABPE(%) when a non-zero appliedBiasV was supplied. */
  readonly equivalentAbpePercent?: number;
  readonly validityWarnings: ReadonlyArray<string>;
}

/**
 * Evaluates unbiased Solar-to-Hydrogen (STH%) conversion efficiency via short-circuit photocurrent
 * (Chen et al. Eq. 4), direct evolved H2 gas molar rate (Eq. 2), or combined coulometric–gas
 * cross-validation, enforcing strict IUPAC/JMR true-STH qualification checks.
 */
export function computeUnbiasedSth(input: UnbiasedSthInput): UnbiasedSthResult {
  const {
    shortCircuitPhotocurrentMaPerCm2,
    faradaicEfficiency = 1.0,
    h2EvolutionRateUmolPerHour,
    h2EvolutionRateMmolPerSec: directH2MmolPerSec,
    evolvedH2Umol,
    irradiationTimeSec,
    o2EvolutionRateUmolPerHour,
    illuminatedAreaCm2 = 1.0,
    incidentIrradianceMwPerCm2 = STANDARD_AM15G_IRRADIANCE_MW_PER_CM2,
    thermodynamicVoltageV = STANDARD_WATER_SPLITTING_POTENTIAL_V,
    gibbsFreeEnergyKjPerMol = WATER_SPLITTING_GIBBS_FREE_ENERGY_298K_KJ_PER_MOL,
    appliedBiasV = 0,
    hasSacrificialReagent = false,
    compartmentDeltaPh = 0,
  } = input;

  assertFiniteRange(faradaicEfficiency, "faradaicEfficiency", 0, 1);
  assertFiniteRange(
    illuminatedAreaCm2,
    "illuminatedAreaCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  assertFiniteRange(
    incidentIrradianceMwPerCm2,
    "incidentIrradianceMwPerCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  assertFiniteRange(thermodynamicVoltageV, "thermodynamicVoltageV", 0.1, 5.0);
  assertFiniteRange(gibbsFreeEnergyKjPerMol, "gibbsFreeEnergyKjPerMol", 10, 1000);
  assertFiniteNumber(appliedBiasV, "appliedBiasV");
  assertFiniteRange(
    compartmentDeltaPh,
    "compartmentDeltaPh",
    0,
    14,
    true,
    true,
  );

  let gasRateMmolPerSec: number | null = null;
  if (directH2MmolPerSec !== undefined) {
    assertFiniteRange(
      directH2MmolPerSec,
      "h2EvolutionRateMmolPerSec",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    gasRateMmolPerSec = directH2MmolPerSec;
  } else if (h2EvolutionRateUmolPerHour !== undefined) {
    assertFiniteRange(
      h2EvolutionRateUmolPerHour,
      "h2EvolutionRateUmolPerHour",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    // 1 μmol/h = 1e-3 mmol / 3600 s
    gasRateMmolPerSec = (h2EvolutionRateUmolPerHour * 1e-3) / 3600;
  } else if (evolvedH2Umol !== undefined) {
    assertFiniteRange(
      evolvedH2Umol,
      "evolvedH2Umol",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    if (irradiationTimeSec === undefined) {
      throw new RangeError(
        "irradiationTimeSec must be provided when evolvedH2Umol is specified.",
      );
    }
    assertFiniteRange(
      irradiationTimeSec,
      "irradiationTimeSec",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    gasRateMmolPerSec = (evolvedH2Umol * 1e-3) / irradiationTimeSec;
  }

  let absJsc: number | null = null;
  if (shortCircuitPhotocurrentMaPerCm2 !== undefined) {
    assertFiniteNumber(
      shortCircuitPhotocurrentMaPerCm2,
      "shortCircuitPhotocurrentMaPerCm2",
    );
    absJsc = Math.abs(shortCircuitPhotocurrentMaPerCm2);
  }

  if (absJsc === null && gasRateMmolPerSec === null) {
    throw new RangeError(
      "computeUnbiasedSth requires shortCircuitPhotocurrentMaPerCm2 and/or H2 gas evolution input.",
    );
  }

  // Eq. 2: STH_gas(%) = [ r_H2(mmol/s) * ΔG°(J/mol) / (P_solar(mW/cm²) * A(cm²)) ] * 100%
  // Note unit identity: (mmol/s) * (J/mol) = 10^-3 J/s = mW!
  const deltaGJPerMol = gibbsFreeEnergyKjPerMol * 1000;
  const incidentPowerMw = incidentIrradianceMwPerCm2 * illuminatedAreaCm2;
  const sthFromGasPercent =
    gasRateMmolPerSec !== null
      ? ((gasRateMmolPerSec * deltaGJPerMol) / incidentPowerMw) * 100
      : null;

  let measuredFaradaicEfficiency: number | null = null;
  if (absJsc !== null && gasRateMmolPerSec !== null) {
    const totalCurrentAmp = absJsc * 1e-3 * illuminatedAreaCm2;
    const h2RateMolPerSec = gasRateMmolPerSec * 1e-3;
    if (totalCurrentAmp > 1e-15) {
      measuredFaradaicEfficiency =
        (2 * FARADAY_CONSTANT_C_PER_MOL * h2RateMolPerSec) / totalCurrentAmp;
    } else {
      measuredFaradaicEfficiency = h2RateMolPerSec === 0 ? 1 : null;
    }
  }

  const effectiveEtaF =
    measuredFaradaicEfficiency !== null
      ? Math.min(1, Math.max(0, measuredFaradaicEfficiency))
      : faradaicEfficiency;

  const sthFromCurrentPercent =
    absJsc !== null
      ? ((absJsc * thermodynamicVoltageV * effectiveEtaF) /
          incidentIrradianceMwPerCm2) *
        100
      : null;

  const sthPercent = sthFromGasPercent ?? sthFromCurrentPercent ?? 0;

  // Derived H2 molar rates & equivalent photocurrent density
  const resolvedH2RateMmolPerSec =
    gasRateMmolPerSec !== null
      ? gasRateMmolPerSec
      : ((absJsc ?? 0) * illuminatedAreaCm2 * effectiveEtaF) /
        (2 * FARADAY_CONSTANT_C_PER_MOL);
  const h2FluxUmolPerCm2PerHour =
    ((resolvedH2RateMmolPerSec * 1e3 * 3600) / illuminatedAreaCm2);
  const equivalentPhotocurrentMaPerCm2 =
    (2 * FARADAY_CONSTANT_C_PER_MOL * resolvedH2RateMmolPerSec) /
    illuminatedAreaCm2;

  let h2ToO2MolarRatio: number | null = null;
  if (o2EvolutionRateUmolPerHour !== undefined) {
    assertFiniteRange(
      o2EvolutionRateUmolPerHour,
      "o2EvolutionRateUmolPerHour",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    const totalH2UmolPerHour = h2FluxUmolPerCm2PerHour * illuminatedAreaCm2;
    if (o2EvolutionRateUmolPerHour > 1e-12) {
      h2ToO2MolarRatio = totalH2UmolPerHour / o2EvolutionRateUmolPerHour;
    }
  }

  const validityWarnings: string[] = [];
  let equivalentAbpePercent: number | undefined;

  if (Math.abs(appliedBiasV) > 1e-6) {
    validityWarnings.push(
      `External bias V_app = ${appliedBiasV} V != 0 V: biased operation disqualifies true unbiased STH% and must be reported as ABPE%.`,
    );
    equivalentAbpePercent = computeAbpePoint({
      appliedBiasV,
      photocurrentDensityMaPerCm2: equivalentPhotocurrentMaPerCm2,
      incidentIrradianceMwPerCm2,
      faradaicEfficiency: 1.0,
      thermodynamicVoltageV,
    }).abpePercent;
  }

  if (hasSacrificialReagent) {
    validityWarnings.push(
      "Sacrificial electron donor/acceptor present: ΔG° < 237.2 kJ/mol, disqualifying true overall water-splitting STH%.",
    );
  }

  if (compartmentDeltaPh > 1e-6) {
    const chemicalBiasMv = compartmentDeltaPh * 59.16;
    validityWarnings.push(
      `Inter-compartment ΔpH = ${compartmentDeltaPh.toFixed(2)} introduces ${chemicalBiasMv.toFixed(1)} mV of Nernstian chemical bias; true STH% requires uniform electrolyte pH.`,
    );
  }

  if (
    measuredFaradaicEfficiency !== null &&
    measuredFaradaicEfficiency > 1.05
  ) {
    validityWarnings.push(
      `Measured H2 Faradaic efficiency (${(measuredFaradaicEfficiency * 100).toFixed(1)}%) exceeds 100% (>5% tolerance): verify GC calibration, headspace leak, or active area.`,
    );
  }

  if (
    h2ToO2MolarRatio !== null &&
    Math.abs(h2ToO2MolarRatio - 2.0) > 0.3
  ) {
    validityWarnings.push(
      `Measured H2:O2 molar ratio (${h2ToO2MolarRatio.toFixed(2)}) deviates from stoichiometric 2.0: suspect photoanode self-oxidation/photocorrosion or O2 crossover/reduction.`,
    );
  }

  const isTrueUnbiasedSth = validityWarnings.length === 0;

  return {
    sthPercent,
    sthFromCurrentPercent,
    sthFromGasPercent,
    h2FluxUmolPerCm2PerHour,
    h2EvolutionRateMmolPerSec: resolvedH2RateMmolPerSec,
    equivalentPhotocurrentMaPerCm2,
    measuredFaradaicEfficiency,
    h2ToO2MolarRatio,
    isTrueUnbiasedSth,
    ...(equivalentAbpePercent !== undefined ? { equivalentAbpePercent } : {}),
    validityWarnings,
  };
}

export interface HalfCellPolarizationPoint {
  readonly potentialVvsRHE: number;
  /** Photocurrent density J in mA·cm^-2 (signed or unsigned; magnitude |J| is matched). */
  readonly currentDensityMaPerCm2: number;
}

export interface TandemOperatingPointInput {
  /** Photoanode OER J–V curve measured vs RHE under 1-sun (or top-absorber) illumination. */
  readonly photoanodeCurve: ReadonlyArray<HalfCellPolarizationPoint>;
  /** Photocathode HER J–V curve measured vs RHE under filtered transmitted (or bottom-absorber) illumination. */
  readonly photocathodeCurve: ReadonlyArray<HalfCellPolarizationPoint>;
  readonly faradaicEfficiency?: number;
  readonly incidentIrradianceMwPerCm2?: number;
  readonly thermodynamicVoltageV?: number;
}

export interface TandemOperatingPointResult {
  readonly hasIntersection: boolean;
  /** Common operating potential E_op (V vs RHE) where J_photoanode(E) == |J_photocathode(E)|, or null if no overlap. */
  readonly operatingPotentialVvsRHE: number | null;
  /** Predicted unbiased operating photocurrent density J_op in mA·cm^-2 (0 when curves do not overlap). */
  readonly operatingPhotocurrentMaPerCm2: number;
  /** Predicted unbiased tandem Solar-to-Hydrogen efficiency STH(%). */
  readonly predictedUnbiasedSthPercent: number;
}

/**
 * Determines the unbiased two-electrode operating point (E_op vs RHE, J_op) and predicted STH%
 * of a wired photoanode–photocathode PEC tandem cell by finding the linear intersection of
 * J_photoanode(E_RHE) and |J_photocathode(E_RHE)| across their shared potential window.
 */
export function findTandemUnbiasedOperatingPoint(
  input: TandemOperatingPointInput,
): TandemOperatingPointResult {
  const {
    photoanodeCurve,
    photocathodeCurve,
    faradaicEfficiency = 1.0,
    incidentIrradianceMwPerCm2 = STANDARD_AM15G_IRRADIANCE_MW_PER_CM2,
    thermodynamicVoltageV = STANDARD_WATER_SPLITTING_POTENTIAL_V,
  } = input;

  if (!Array.isArray(photoanodeCurve) || photoanodeCurve.length < 2) {
    throw new RangeError("photoanodeCurve requires at least 2 polarization points.");
  }
  if (!Array.isArray(photocathodeCurve) || photocathodeCurve.length < 2) {
    throw new RangeError("photocathodeCurve requires at least 2 polarization points.");
  }

  const anodeSorted = [...photoanodeCurve]
    .map((p, i) => {
      assertFiniteNumber(p.potentialVvsRHE, `photoanodeCurve[${i}].potentialVvsRHE`);
      assertFiniteNumber(
        p.currentDensityMaPerCm2,
        `photoanodeCurve[${i}].currentDensityMaPerCm2`,
      );
      return { x: p.potentialVvsRHE, y: Math.max(0, p.currentDensityMaPerCm2) };
    })
    .sort((a, b) => a.x - b.x);

  const cathodeSorted = [...photocathodeCurve]
    .map((p, i) => {
      assertFiniteNumber(
        p.potentialVvsRHE,
        `photocathodeCurve[${i}].potentialVvsRHE`,
      );
      assertFiniteNumber(
        p.currentDensityMaPerCm2,
        `photocathodeCurve[${i}].currentDensityMaPerCm2`,
      );
      return {
        x: p.potentialVvsRHE,
        y: Math.abs(p.currentDensityMaPerCm2),
      };
    })
    .sort((a, b) => a.x - b.x);

  const overlapMinV = Math.max(anodeSorted[0].x, cathodeSorted[0].x);
  const overlapMaxV = Math.min(
    anodeSorted[anodeSorted.length - 1].x,
    cathodeSorted[cathodeSorted.length - 1].x,
  );

  if (overlapMaxV <= overlapMinV) {
    return {
      hasIntersection: false,
      operatingPotentialVvsRHE: null,
      operatingPhotocurrentMaPerCm2: 0,
      predictedUnbiasedSthPercent: 0,
    };
  }

  const vGrid = buildSortedUniqueUnionGrid(
    anodeSorted.map((p) => p.x),
    cathodeSorted.map((p) => p.x),
    overlapMinV,
    overlapMaxV,
  );

  // Scan sub-intervals for sign change of diff(E) = J_anode(E) - |J_cathode(E)|
  for (let i = 0; i < vGrid.length - 1; i += 1) {
    const v0 = vGrid[i];
    const v1 = vGrid[i + 1];
    const ja0 = interpolatePiecewiseLinear(anodeSorted, v0);
    const jc0 = interpolatePiecewiseLinear(cathodeSorted, v0);
    const ja1 = interpolatePiecewiseLinear(anodeSorted, v1);
    const jc1 = interpolatePiecewiseLinear(cathodeSorted, v1);

    const d0 = ja0 - jc0;
    const d1 = ja1 - jc1;

    if (Math.abs(d0) <= 1e-12 && ja0 > 1e-9) {
      const sth = computeUnbiasedSth({
        shortCircuitPhotocurrentMaPerCm2: ja0,
        faradaicEfficiency,
        incidentIrradianceMwPerCm2,
        thermodynamicVoltageV,
      });
      return {
        hasIntersection: true,
        operatingPotentialVvsRHE: v0,
        operatingPhotocurrentMaPerCm2: ja0,
        predictedUnbiasedSthPercent: sth.sthPercent,
      };
    }

    if ((d0 < 0 && d1 >= 0) || (d0 > 0 && d1 <= 0)) {
      const denom = d1 - d0;
      const frac = Math.abs(denom) > 1e-15 ? -d0 / denom : 0.5;
      const vOp = v0 + frac * (v1 - v0);
      const jOp = ja0 + frac * (ja1 - ja0);
      if (jOp > 1e-9) {
        const sth = computeUnbiasedSth({
          shortCircuitPhotocurrentMaPerCm2: jOp,
          faradaicEfficiency,
          incidentIrradianceMwPerCm2,
          thermodynamicVoltageV,
        });
        return {
          hasIntersection: true,
          operatingPotentialVvsRHE: vOp,
          operatingPhotocurrentMaPerCm2: jOp,
          predictedUnbiasedSthPercent: sth.sthPercent,
        };
      }
    }
  }

  return {
    hasIntersection: false,
    operatingPotentialVvsRHE: null,
    operatingPhotocurrentMaPerCm2: 0,
    predictedUnbiasedSthPercent: 0,
  };
}
