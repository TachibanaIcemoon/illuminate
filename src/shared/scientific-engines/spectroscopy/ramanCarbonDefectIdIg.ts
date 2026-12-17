/**
 * Carbon & Graphene Raman Defect Characterization Engine
 *
 * Deterministic analytical spectroscopy engine for sp2/sp3 carbon nanomaterials,
 * monolayer-to-multilayer graphene, reduced graphene oxide (rGO), and nanographite:
 *
 *   1. Intensity / area ratios I_D / I_G, I_2D / I_G, and I_D / I_D' with local baseline
 *      correction and graphene layer-number & Eckmann defect-type classification.
 *   2. Cançado / Tuinstra–Koenig laser-wavelength-corrected crystallite domain size:
 *        L_a (nm) = (2.4e-10 * lambda_nm^4) / (I_D / I_G)
 *      (Cançado et al., Appl. Phys. Lett. 2006, 88, 163106; Tuinstra & Koenig,
 *      J. Chem. Phys. 1970, 53, 1126) plus Ferrari–Robertson Stage-2 amorphous trajectory
 *      for L_a < 2.0 nm (Phys. Rev. B 2000, 61, 14095).
 *   3. Point-defect inter-distance L_D (nm) and 2D defect areal density n_D (cm^-2):
 *        L_D (nm) = sqrt((1.8e-9 * lambda_nm^4) / (I_D / I_G))
 *        n_D (cm^-2) = 1e14 / (pi * L_D^2)  [and Cançado Eq. 3 prefactor 1.8e22 / lambda_nm^4 * (I_D / I_G)]
 *      (Cançado et al., Nano Lett. 2011, 11, 3190–3196) plus full dual-branch
 *      Lucchese–Cançado local-activation solver across Stage 1 and Stage 2 defect regimes
 *      (Lucchese et al., Carbon 2010, 48, 1592).
 *   4. Double-resonance Kohn-anomaly phonon dispersion (514.5 / 532 / 633 / 785 nm)
 *      and raw 1D Raman spectrum D / G / 2D peak extraction.
 *
 * Pure self-contained TypeScript — zero external dependencies, zero mocks.
 */

/** Exact SI / CODATA 2018-2019 Planck constant h in J·s. */
export const PLANCK_CONSTANT_J_S = 6.62607015e-34;

/** Exact SI speed of light in vacuum c in m·s^-1. */
export const SPEED_OF_LIGHT_M_PER_S = 299792458;

/** Exact SI elementary charge e in Coulombs. */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Exact photon wavelength-energy conversion constant hc / e in eV·nm (~1239.84198433 eV·nm). */
export const HC_EV_NM =
  (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S * 1e9) / ELEMENTARY_CHARGE_C;

/** Canonical visible/NIR Raman excitation laser wavelengths (nm) in carbon spectroscopy. */
export const STANDARD_RAMAN_LASERS_NM = [514.5, 532, 633, 785] as const;

export type StandardRamanLaserNm = (typeof STANDARD_RAMAN_LASERS_NM)[number];

/**
 * Cançado (2006) universal wavelength prefactor 2.4e-10 nm^-3 for crystallite size:
 * C_A(lambda) = 2.4e-10 * lambda_nm^4 (nm).
 */
export const CANCADO_LA_PREFACTOR_NM_INV3 = 2.4e-10;

/**
 * Cançado (2011) Eq. (2) point-defect distance prefactor 1.8e-9 nm^-2:
 * L_D^2 (nm^2) = (1.8 ± 0.5)e-9 * lambda_nm^4 * (I_D / I_G)^-1.
 */
export const CANCADO_LD2_PREFACTOR_NM_INV2 = 1.8e-9;

/** Experimental 1-sigma uncertainty (±0.5e-9 nm^-2) on Cançado (2011) Eq. (2) prefactor. */
export const CANCADO_LD2_UNCERTAINTY_NM_INV2 = 0.5e-9;

/**
 * Cançado (2011) Eq. (3) rounded 2-significant-figure defect density prefactor:
 * n_D (cm^-2) = (1.8 ± 0.5)e22 / lambda_nm^4 * (I_D / I_G).
 */
export const CANCADO_ND_EQ3_PREFACTOR_NM4_PER_CM2 = 1.8e22;

/** Ferrari–Robertson (2000) Stage-1 (nanocrystalline) to Stage-2 (amorphous) crossover L_a in nm. */
export const STAGE1_STAGE2_CROSSOVER_LA_NM = 2.0;

/**
 * Monolayer graphene areal carbon atom density n_C in atoms·cm^-2:
 * n_C = 4 / (3 * sqrt(3) * a_CC^2) with C–C bond length a_CC = 0.142 nm = 1.42e-8 cm.
 */
export const GRAPHENE_CARBON_ATOM_DENSITY_CM2 =
  4 / (3 * Math.sqrt(3) * Math.pow(1.42e-8, 2));

export type DefectDensityFormula = "geometric" | "cancado_eq3";

export type GrapheneLayerClassification =
  | "monolayer_1L"
  | "bilayer_2L"
  | "few_layer_3_5L"
  | "multilayer_graphite"
  | "disordered_carbon"
  | "unknown";

export type CarbonDefectNature =
  | "pristine"
  | "sp3_functionalization"
  | "vacancy_like"
  | "boundary_edge"
  | "grain_boundary_onsite"
  | "unclassified";

export interface DispersiveRamanBandCenters {
  readonly laserWavelengthNm: number;
  readonly photonEnergyEv: number;
  /** Dispersive D band (~1350 cm^-1 at 514.5 nm, d(omega_D)/dE_L ≈ 50 cm^-1/eV). */
  readonly dBandCm1: number;
  /** Non-dispersive E_2g G band (~1582 cm^-1 in undoped/unstrained sp2 carbon). */
  readonly gBandCm1: number;
  /** Weakly dispersive intravalley D' band (~1620 cm^-1 at 514.5 nm, ~10 cm^-1/eV). */
  readonly dPrimeBandCm1: number;
  /** Strongly dispersive two-phonon 2D (G') band (~2685 cm^-1 at 514.5 nm, ~100 cm^-1/eV). */
  readonly twoDBandCm1: number;
}

export interface LuccheseActivationParams {
  /** Structurally disordered radius r_S around a point defect in nm (default: 1.0 nm). */
  readonly rSNm?: number;
  /** Raman D-band activated radius r_A around a point defect in nm (default: 3.1 nm). */
  readonly rANm?: number;
  /** Optional structural disorder weighting coefficient C_S (default: 0 for area ratios). */
  readonly cS?: number;
}

export interface LuccheseBranchSolution {
  /** Defect distance L_D,peak (nm) at which the Lucchese–Cançado curve attains maximum I_D/I_G. */
  readonly peakActivationLdNm: number;
  /** Theoretical maximum single-point-defect I_D / I_G at this excitation laser wavelength. */
  readonly maxTheoreticalIdIg: number;
  /** Whether measured I_D / I_G exceeds the theoretical point-defect maximum (e.g., grain boundaries / edges). */
  readonly exceedsPointDefectMax: boolean;
  /** Low-defect Stage-1 root (L_D >= L_D,peak), or null when I_D/I_G exceeds maxTheoreticalIdIg. */
  readonly stage1LowDefectLdNm: number | null;
  /** High-defect Stage-2 root (L_D <= L_D,peak), or null when I_D/I_G === 0 or exceeds maxTheoreticalIdIg. */
  readonly stage2HighDefectLdNm: number | null;
}

export interface RamanCarbonDefectInput {
  /** Excitation laser wavelength lambda_L in nm (e.g., 514.5, 532, 633, 785). */
  readonly laserWavelengthNm: number;
  /** Measured D-band (~1305–1355 cm^-1) intensity or integrated area (>= baselineOffset). */
  readonly iD: number;
  /** Measured G-band (~1580 cm^-1) intensity or integrated area (> baselineOffset). */
  readonly iG: number;
  /** Optional measured 2D-band (~2600–2700 cm^-1) intensity or integrated area. */
  readonly i2D?: number;
  /** Optional measured D'-band (~1620 cm^-1) intensity or integrated area for Eckmann defect typing. */
  readonly iDPrime?: number;
  /** Optional uniform background intensity subtracted from iD, iG, i2D, and iDPrime (default: 0). */
  readonly baselineOffset?: number;
  /** Optional fitted 2D-band FWHM in cm^-1 to refine graphene layer-number classification. */
  readonly fwhm2DCm1?: number;
  /** Optional fitted G-band FWHM in cm^-1. */
  readonly fwhmGCm1?: number;
  /**
   * Defect density formula selection:
   * - "geometric" (default): n_D = 1e14 / (pi * L_D^2), exact geometric identity with L_D.
   * - "cancado_eq3": n_D = (1.8e22 / lambda_nm^4) * (I_D / I_G), Cançado (2011) Eq. 3 rounded prefactor.
   */
  readonly defectDensityFormula?: DefectDensityFormula;
}

export interface RamanCarbonDefectResult {
  readonly laserWavelengthNm: number;
  readonly photonEnergyEv: number;
  readonly isStandardLaser: boolean;
  readonly nearestStandardLaserNm: StandardRamanLaserNm;
  /** Baseline-corrected D-band intensity or area. */
  readonly correctedID: number;
  /** Baseline-corrected G-band intensity or area. */
  readonly correctedIG: number;
  /** Baseline-corrected 2D-band intensity or area (null if omitted). */
  readonly correctedI2D: number | null;
  /** Baseline-corrected D'-band intensity or area (null if omitted). */
  readonly correctedIDPrime: number | null;
  /** Defect-to-graphitic ratio I_D / I_G. */
  readonly idIgRatio: number;
  /** Second-order 2D-to-G ratio I_2D / I_G (null if i2D omitted). */
  readonly i2dIgRatio: number | null;
  /** Intravalley defect ratio I_D / I_D' (null if iDPrime omitted). */
  readonly idIdPrimeRatio: number | null;
  /** Cançado wavelength-dependent Tuinstra–Koenig proportionality constant C_A(lambda) = 2.4e-10 * lambda_nm^4 (nm). */
  readonly cancadoCoefficientNm: number;
  /**
   * Stage-1 Cançado / Tuinstra–Koenig in-plane sp2 crystallite domain size:
   * L_a (nm) = (2.4e-10 * lambda_nm^4) / (I_D / I_G).
   * Equals POSITIVE_INFINITY for defect-free pristine graphene/graphite (I_D = 0).
   */
  readonly laNm: number;
  /**
   * Ferrari–Robertson Stage-2 amorphous carbon domain size (for L_a < 2.0 nm regime)
   * matched continuously to C_A(lambda) at L_a = 2.0 nm: L_a,stage2 = sqrt(8 * (I_D/I_G) / C_A(lambda)).
   */
  readonly stage2AmorphousLaNm: number;
  /**
   * Cançado (2011) Eq. (2) mean point-defect inter-distance:
   * L_D (nm) = sqrt((1.8e-9 * lambda_nm^4) / (I_D / I_G)).
   */
  readonly ldNm: number;
  /** Experimental uncertainty bounds [L_D,min, L_D,max] in nm from (1.8 ± 0.5)e-9 prefactor. */
  readonly ldUncertaintyBoundsNm: readonly [number, number];
  /** Primary 2D point-defect areal density n_D in cm^-2 according to defectDensityFormula. */
  readonly ndCm2: number;
  /** Exact geometric 2D defect density 1e14 / (pi * L_D^2) in cm^-2. */
  readonly ndGeometricCm2: number;
  /** Cançado (2011) Eq. (3) 2-sig-fig prefactor defect density (1.8e22 / lambda_nm^4) * (I_D / I_G) in cm^-2. */
  readonly ndCancadoEq3Cm2: number;
  /** Experimental uncertainty bounds [n_D,min, n_D,max] in cm^-2 corresponding to L_D bounds. */
  readonly ndUncertaintyBoundsCm2: readonly [number, number];
  /** Atomic point-defect concentration relative to monolayer graphene carbon density (ppm). */
  readonly defectAtomicFractionPpm: number;
  /** Estimated graphene stacking / carbon disorder classification from I_2D/I_G, FWHM_2D, and I_D/I_G. */
  readonly grapheneLayerClass: GrapheneLayerClassification;
  /** Eckmann (2012) predominant defect nature inferred from I_D / I_D'. */
  readonly defectNature: CarbonDefectNature;
  /** Expected dispersive band centers at this excitation laser wavelength. */
  readonly expectedBandCentersCm1: DispersiveRamanBandCenters;
  /** Exact Stage-1 & Stage-2 dual-branch solutions of the full Lucchese–Cançado activation curve. */
  readonly luccheseBranches: LuccheseBranchSolution;
}

export interface MultiLaserRamanPrediction {
  readonly laserWavelengthNm: number;
  readonly photonEnergyEv: number;
  readonly cancadoCoefficientNm: number;
  readonly predictedIdIgRatio: number;
  readonly laNm: number;
  readonly ldNm: number;
  readonly ndCm2: number;
  readonly expectedBandCentersCm1: DispersiveRamanBandCenters;
}

export interface ExtractedRamanBandMetrics {
  readonly centerCm1: number;
  readonly rawApexIntensity: number;
  readonly localBaselineIntensity: number;
  readonly netApexIntensity: number;
  readonly fwhmCm1: number;
  readonly integratedNetArea: number;
}

export interface CarbonRamanSpectrumInput {
  /** Monotonic or unsorted Raman shift abscissa in cm^-1 (typically covering 1100..2900 cm^-1). */
  readonly wavenumberCm1: readonly number[];
  /** Measured Raman intensity counts corresponding 1-to-1 with wavenumberCm1. */
  readonly intensity: readonly number[];
  /** Excitation laser wavelength lambda_L in nm (e.g., 514.5, 532, 633, 785). */
  readonly laserWavelengthNm: number;
  /** Quantification basis for I_D/I_G and I_2D/I_G: "peak_height" or "integrated_area" (default: "integrated_area"). */
  readonly quantificationMode?: "peak_height" | "integrated_area";
  /** Defect density formula passed through to analyzeRamanCarbonDefects. */
  readonly defectDensityFormula?: DefectDensityFormula;
}

export interface SpectrumRamanDefectResult {
  readonly dBand: ExtractedRamanBandMetrics;
  readonly gBand: ExtractedRamanBandMetrics;
  readonly twoDBand: ExtractedRamanBandMetrics | null;
  readonly quantificationMode: "peak_height" | "integrated_area";
  readonly analysis: RamanCarbonDefectResult;
}

function assertPositiveFiniteWavelength(laserWavelengthNm: number): void {
  if (!Number.isFinite(laserWavelengthNm) || laserWavelengthNm <= 0) {
    throw new RangeError(
      `laserWavelengthNm must be a positive finite number (received ${String(laserWavelengthNm)}).`,
    );
  }
}

function assertNonNegativeFiniteRatio(idIgRatio: number, label = "idIgRatio"): void {
  if (!Number.isFinite(idIgRatio) || idIgRatio < 0) {
    throw new RangeError(
      `${label} must be a non-negative finite number (received ${String(idIgRatio)}).`,
    );
  }
}

/**
 * Converts excitation laser wavelength lambda_L (nm) to photon energy E_L (eV).
 */
export function laserWavelengthNmToEv(laserWavelengthNm: number): number {
  assertPositiveFiniteWavelength(laserWavelengthNm);
  return HC_EV_NM / laserWavelengthNm;
}

/**
 * Converts photon energy E_L (eV) to excitation laser wavelength lambda_L (nm).
 */
export function laserEnergyEvToWavelengthNm(photonEnergyEv: number): number {
  if (!Number.isFinite(photonEnergyEv) || photonEnergyEv <= 0) {
    throw new RangeError(
      `photonEnergyEv must be a positive finite number (received ${String(photonEnergyEv)}).`,
    );
  }
  return HC_EV_NM / photonEnergyEv;
}

/**
 * Finds the nearest canonical carbon Raman laser in [514.5, 532, 633, 785] nm
 * and checks whether the supplied wavelength matches within 0.35 nm (covering He-Ne 632.8 / 633.0 nm).
 */
export function matchStandardRamanLaser(laserWavelengthNm: number): {
  readonly isStandardLaser: boolean;
  readonly nearestStandardLaserNm: StandardRamanLaserNm;
} {
  assertPositiveFiniteWavelength(laserWavelengthNm);
  let nearest: StandardRamanLaserNm = STANDARD_RAMAN_LASERS_NM[0];
  let bestDelta = Math.abs(laserWavelengthNm - nearest);
  for (const candidate of STANDARD_RAMAN_LASERS_NM) {
    const delta = Math.abs(laserWavelengthNm - candidate);
    if (delta < bestDelta) {
      bestDelta = delta;
      nearest = candidate;
    }
  }
  return {
    isStandardLaser: bestDelta <= 0.35,
    nearestStandardLaserNm: nearest,
  };
}

/**
 * Predicts expected Raman peak centers (D, G, D', 2D) in cm^-1 accounting for
 * double-resonance Kohn-anomaly phonon dispersion with excitation photon energy E_L:
 *   - omega_D(E_L)  = 1350 + 50  * (E_L - E_514.5)
 *   - omega_G       = 1582 (non-dispersive first-order E_2g zone-center phonon)
 *   - omega_D'(E_L) = 1620 + 10  * (E_L - E_514.5)
 *   - omega_2D(E_L) = 2685 + 100 * (E_L - E_514.5)
 */
export function predictDispersiveRamanBands(
  laserWavelengthNm: number,
): DispersiveRamanBandCenters {
  const photonEnergyEv = laserWavelengthNmToEv(laserWavelengthNm);
  const refEnergyEv = HC_EV_NM / 514.5;
  const deltaEv = photonEnergyEv - refEnergyEv;
  return {
    laserWavelengthNm,
    photonEnergyEv,
    dBandCm1: 1350.0 + 50.0 * deltaEv,
    gBandCm1: 1582.0,
    dPrimeBandCm1: 1620.0 + 10.0 * deltaEv,
    twoDBandCm1: 2685.0 + 100.0 * deltaEv,
  };
}

/**
 * Computes the Cançado (2006) wavelength-dependent Tuinstra–Koenig coefficient:
 *   C_A(lambda) = 2.4e-10 * lambda_nm^4  [nm]
 */
export function computeCancadoCoefficientNm(laserWavelengthNm: number): number {
  assertPositiveFiniteWavelength(laserWavelengthNm);
  return CANCADO_LA_PREFACTOR_NM_INV3 * Math.pow(laserWavelengthNm, 4);
}

/**
 * Computes the Stage-1 Cançado / Tuinstra–Koenig in-plane crystallite domain size L_a (nm):
 *   L_a (nm) = (2.4e-10 * lambda_nm^4) / (I_D / I_G)
 *
 * Returns Number.POSITIVE_INFINITY when idIgRatio === 0.
 */
export function computeCancadoCrystalliteSizeLaNm(
  idIgRatio: number,
  laserWavelengthNm: number,
): number {
  assertNonNegativeFiniteRatio(idIgRatio);
  const coeffNm = computeCancadoCoefficientNm(laserWavelengthNm);
  if (idIgRatio === 0) {
    return Number.POSITIVE_INFINITY;
  }
  return coeffNm / idIgRatio;
}

/**
 * Computes the Ferrari–Robertson (2000) Stage-2 amorphous carbon domain size L_a (nm)
 * valid in the L_a < 2.0 nm regime where sixfold rings break and I_D / I_G = C'(lambda) * L_a^2,
 * matched continuously to Cançado's C_A(lambda) at L_a = 2.0 nm (C'(lambda) = C_A(lambda) / 8).
 */
export function computeStage2AmorphousLaNm(
  idIgRatio: number,
  laserWavelengthNm: number,
): number {
  assertNonNegativeFiniteRatio(idIgRatio);
  const coeffNm = computeCancadoCoefficientNm(laserWavelengthNm);
  const cPrimePerNm2 = coeffNm / Math.pow(STAGE1_STAGE2_CROSSOVER_LA_NM, 3);
  return Math.sqrt(idIgRatio / cPrimePerNm2);
}

/**
 * Computes the Cançado et al. (Nano Lett. 2011, 11, 3190, Eq. 2) mean point-defect
 * inter-distance L_D (nm) in low-defect graphene:
 *   L_D (nm) = sqrt((1.8e-9 * lambda_nm^4) / (I_D / I_G))
 *
 * Returns Number.POSITIVE_INFINITY when idIgRatio === 0.
 */
export function computePointDefectDistanceLdNm(
  idIgRatio: number,
  laserWavelengthNm: number,
): number {
  assertNonNegativeFiniteRatio(idIgRatio);
  assertPositiveFiniteWavelength(laserWavelengthNm);
  if (idIgRatio === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const lambda4 = Math.pow(laserWavelengthNm, 4);
  return Math.sqrt((CANCADO_LD2_PREFACTOR_NM_INV2 * lambda4) / idIgRatio);
}

/**
 * Computes the 2D point-defect areal density n_D (cm^-2) in graphene:
 *   - "geometric" (default): exact geometric relation n_D = 1e14 / (pi * L_D^2)
 *   - "cancado_eq3": Cançado (2011) Eq. (3) rounded 2-sig-fig prefactor (1.8e22 / lambda_nm^4) * (I_D / I_G)
 */
export function computePointDefectDensityNdCm2(
  idIgRatio: number,
  laserWavelengthNm: number,
  formula: DefectDensityFormula = "geometric",
): number {
  assertNonNegativeFiniteRatio(idIgRatio);
  assertPositiveFiniteWavelength(laserWavelengthNm);
  if (idIgRatio === 0) {
    return 0;
  }
  const lambda4 = Math.pow(laserWavelengthNm, 4);
  if (formula === "cancado_eq3") {
    return (CANCADO_ND_EQ3_PREFACTOR_NM4_PER_CM2 / lambda4) * idIgRatio;
  }
  const ld2Nm2 = (CANCADO_LD2_PREFACTOR_NM_INV2 * lambda4) / idIgRatio;
  return 1e14 / (Math.PI * ld2Nm2);
}

/**
 * Evaluates I_D / I_G across arbitrary defect distance L_D (nm) using the full
 * non-monotonic Lucchese–Cançado local-activation model (Carbon 2010, 48, 1592;
 * Nano Lett. 2011, 11, 3190):
 *
 *   I_D / I_G = C_A * ((r_A^2 - r_S^2) / (r_A^2 - 2 r_S^2))
 *                 * [exp(-pi r_S^2 / L_D^2) - exp(-pi (r_A^2 - r_S^2) / L_D^2)]
 *             + C_S * [1 - exp(-pi r_S^2 / L_D^2)]
 *
 * where C_A(lambda) is calibrated so the large-L_D asymptote matches Cançado Eq. (2)
 * I_D / I_G ~ (1.8e-9 * lambda_nm^4) / L_D^2 identically.
 */
export function evaluateLuccheseCancadoIdIg(
  ldNm: number,
  laserWavelengthNm: number,
  params: LuccheseActivationParams = {},
): number {
  assertPositiveFiniteWavelength(laserWavelengthNm);
  if ((!Number.isFinite(ldNm) && ldNm !== Number.POSITIVE_INFINITY) || ldNm <= 0) {
    throw new RangeError(
      `ldNm must be a positive number (received ${String(ldNm)}).`,
    );
  }
  if (ldNm === Number.POSITIVE_INFINITY) {
    return 0;
  }
  const rS = params.rSNm ?? 1.0;
  const rA = params.rANm ?? 3.1;
  const cS = params.cS ?? 0;
  if (!(rS > 0 && rA > Math.SQRT2 * rS)) {
    throw new RangeError(
      `Lucchese radii must satisfy rA > sqrt(2) * rS > 0 (received rS=${rS}, rA=${rA}).`,
    );
  }

  const rS2 = rS * rS;
  const rA2 = rA * rA;
  const activeRingArea = Math.PI * (rA2 - rS2);
  const lambda4 = Math.pow(laserWavelengthNm, 4);
  const cA = (CANCADO_LD2_PREFACTOR_NM_INV2 * lambda4) / activeRingArea;

  const ld2 = ldNm * ldNm;
  const expStructural = Math.exp((-Math.PI * rS2) / ld2);
  const expActivated = Math.exp((-Math.PI * (rA2 - rS2)) / ld2);
  const geomFactor = (rA2 - rS2) / (rA2 - 2 * rS2);

  return cA * geomFactor * (expStructural - expActivated) + cS * (1 - expStructural);
}

/**
 * Solves the inverse Lucchese–Cançado local-activation curve for both the
 * Stage-1 low-defect branch (L_D >= L_D,peak) and Stage-2 high-defect branch (L_D <= L_D,peak).
 */
export function solveLuccheseCancadoLdBranches(
  idIgRatio: number,
  laserWavelengthNm: number,
  params: LuccheseActivationParams = {},
): LuccheseBranchSolution {
  assertNonNegativeFiniteRatio(idIgRatio);
  assertPositiveFiniteWavelength(laserWavelengthNm);

  const rS = params.rSNm ?? 1.0;
  const rA = params.rANm ?? 3.1;
  const rS2 = rS * rS;
  const rA2 = rA * rA;

  // Closed-form peak L_D when cS = 0; refined via golden-section search if cS !== 0
  let peakLdNm = Math.sqrt(
    (Math.PI * (rA2 - 2 * rS2)) / Math.log((rA2 - rS2) / rS2),
  );

  if ((params.cS ?? 0) !== 0) {
    let lo = 0.2 * rS;
    let hi = 4.0 * rA;
    const phi = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - phi * (hi - lo);
    let x2 = lo + phi * (hi - lo);
    let f1 = evaluateLuccheseCancadoIdIg(x1, laserWavelengthNm, params);
    let f2 = evaluateLuccheseCancadoIdIg(x2, laserWavelengthNm, params);
    for (let iter = 0; iter < 90; iter += 1) {
      if (f1 < f2) {
        lo = x1;
        x1 = x2;
        f1 = f2;
        x2 = lo + phi * (hi - lo);
        f2 = evaluateLuccheseCancadoIdIg(x2, laserWavelengthNm, params);
      } else {
        hi = x2;
        x2 = x1;
        f2 = f1;
        x1 = hi - phi * (hi - lo);
        f1 = evaluateLuccheseCancadoIdIg(x1, laserWavelengthNm, params);
      }
    }
    peakLdNm = 0.5 * (lo + hi);
  }

  const maxTheoreticalIdIg = evaluateLuccheseCancadoIdIg(
    peakLdNm,
    laserWavelengthNm,
    params,
  );

  if (idIgRatio === 0) {
    return {
      peakActivationLdNm: peakLdNm,
      maxTheoreticalIdIg,
      exceedsPointDefectMax: false,
      stage1LowDefectLdNm: Number.POSITIVE_INFINITY,
      stage2HighDefectLdNm: null,
    };
  }

  if (idIgRatio > maxTheoreticalIdIg * (1 + 1e-12)) {
    return {
      peakActivationLdNm: peakLdNm,
      maxTheoreticalIdIg,
      exceedsPointDefectMax: true,
      stage1LowDefectLdNm: null,
      stage2HighDefectLdNm: null,
    };
  }

  if (Math.abs(idIgRatio - maxTheoreticalIdIg) <= maxTheoreticalIdIg * 1e-12) {
    return {
      peakActivationLdNm: peakLdNm,
      maxTheoreticalIdIg,
      exceedsPointDefectMax: false,
      stage1LowDefectLdNm: peakLdNm,
      stage2HighDefectLdNm: peakLdNm,
    };
  }

  // Stage 1 branch: monotonically decreasing on [peakLdNm, upperLd]
  const asymptoticLd = computePointDefectDistanceLdNm(idIgRatio, laserWavelengthNm);
  let s1Lo = peakLdNm;
  let s1Hi = Math.max(peakLdNm * 2, asymptoticLd * 2.5);
  while (evaluateLuccheseCancadoIdIg(s1Hi, laserWavelengthNm, params) > idIgRatio) {
    s1Hi *= 2;
  }
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = 0.5 * (s1Lo + s1Hi);
    const val = evaluateLuccheseCancadoIdIg(mid, laserWavelengthNm, params);
    if (val > idIgRatio) {
      s1Lo = mid;
    } else {
      s1Hi = mid;
    }
  }
  const stage1LowDefectLdNm = 0.5 * (s1Lo + s1Hi);

  // Stage 2 branch: monotonically increasing on (0, peakLdNm] if cS < target
  const minStage2Val = params.cS ?? 0;
  let stage2HighDefectLdNm: number | null = null;
  if (idIgRatio > minStage2Val) {
    let s2Lo = 1e-4;
    let s2Hi = peakLdNm;
    for (let iter = 0; iter < 80; iter += 1) {
      const mid = 0.5 * (s2Lo + s2Hi);
      const val = evaluateLuccheseCancadoIdIg(mid, laserWavelengthNm, params);
      if (val < idIgRatio) {
        s2Lo = mid;
      } else {
        s2Hi = mid;
      }
    }
    stage2HighDefectLdNm = 0.5 * (s2Lo + s2Hi);
  }

  return {
    peakActivationLdNm: peakLdNm,
    maxTheoreticalIdIg,
    exceedsPointDefectMax: false,
    stage1LowDefectLdNm,
    stage2HighDefectLdNm,
  };
}

/**
 * Classifies graphene layer count / graphitic stacking from I_2D / I_G, optional FWHM_2D, and I_D / I_G
 * following Ferrari et al. (Phys. Rev. Lett. 2006, 97, 187401).
 */
export function classifyGrapheneLayers(
  i2dIgRatio: number | null,
  idIgRatio: number,
  fwhm2DCm1?: number,
): GrapheneLayerClassification {
  if (i2dIgRatio === null) {
    return "unknown";
  }
  if (idIgRatio > 0.8 && i2dIgRatio < 0.45) {
    return "disordered_carbon";
  }
  if (i2dIgRatio >= 2.0) {
    if (fwhm2DCm1 !== undefined && fwhm2DCm1 > 40) {
      return fwhm2DCm1 <= 62 ? "bilayer_2L" : "few_layer_3_5L";
    }
    return "monolayer_1L";
  }
  if (i2dIgRatio >= 0.8) {
    return "bilayer_2L";
  }
  if (i2dIgRatio >= 0.45) {
    return "few_layer_3_5L";
  }
  return "multilayer_graphite";
}

/**
 * Classifies predominant structural defect chemistry in graphene using Eckmann et al.
 * (Nano Lett. 2012, 12, 3925) empirical I_D / I_D' ratios:
 *   - sp3 functionalization: I_D / I_D' ~ 13 (threshold >= 10)
 *   - Vacancy-like defects:  I_D / I_D' ~ 7  (5.0 <= ratio < 10)
 *   - Armchair/zigzag edges: I_D / I_D' ~ 3.5 (2.2 <= ratio < 5.0)
 *   - Grain-boundary/on-site: I_D / I_D' ~ 1.3 (0 < ratio < 2.2)
 */
export function classifyEckmannDefectNature(
  idIgRatio: number,
  idIdPrimeRatio: number | null,
): CarbonDefectNature {
  if (idIgRatio === 0) {
    return "pristine";
  }
  if (idIdPrimeRatio === null || !Number.isFinite(idIdPrimeRatio) || idIdPrimeRatio <= 0) {
    return "unclassified";
  }
  if (idIdPrimeRatio >= 10.0) {
    return "sp3_functionalization";
  }
  if (idIdPrimeRatio >= 5.0) {
    return "vacancy_like";
  }
  if (idIdPrimeRatio >= 2.2) {
    return "boundary_edge";
  }
  return "grain_boundary_onsite";
}

/**
 * Primary Carbon & Graphene Raman Defect Analysis engine.
 * Computes baseline-corrected I_D / I_G and I_2D / I_G, Cançado/Tuinstra–Koenig L_a (nm),
 * point-defect inter-distance L_D (nm), defect density n_D (cm^-2), uncertainty bounds,
 * Lucchese–Cançado dual-branch roots, and graphene stacking / defect classifications.
 */
export function analyzeRamanCarbonDefects(
  input: RamanCarbonDefectInput,
): RamanCarbonDefectResult {
  assertPositiveFiniteWavelength(input.laserWavelengthNm);
  const baseline = input.baselineOffset ?? 0;
  if (!Number.isFinite(baseline)) {
    throw new RangeError("baselineOffset must be a finite number.");
  }
  if (!Number.isFinite(input.iD) || !Number.isFinite(input.iG)) {
    throw new RangeError("iD and iG must be finite numbers.");
  }

  const correctedID = input.iD - baseline;
  const correctedIG = input.iG - baseline;
  if (correctedID < 0) {
    throw new RangeError(
      `Baseline-corrected D-band intensity must be >= 0 (received ${correctedID}).`,
    );
  }
  if (correctedIG <= 0) {
    throw new RangeError(
      `Baseline-corrected G-band intensity must be > 0 (received ${correctedIG}).`,
    );
  }

  let correctedI2D: number | null = null;
  if (input.i2D !== undefined) {
    if (!Number.isFinite(input.i2D)) {
      throw new RangeError("i2D must be a finite number when provided.");
    }
    correctedI2D = input.i2D - baseline;
    if (correctedI2D < 0) {
      throw new RangeError(
        `Baseline-corrected 2D-band intensity must be >= 0 (received ${correctedI2D}).`,
      );
    }
  }

  let correctedIDPrime: number | null = null;
  if (input.iDPrime !== undefined) {
    if (!Number.isFinite(input.iDPrime)) {
      throw new RangeError("iDPrime must be a finite number when provided.");
    }
    correctedIDPrime = input.iDPrime - baseline;
    if (correctedIDPrime < 0) {
      throw new RangeError(
        `Baseline-corrected D'-band intensity must be >= 0 (received ${correctedIDPrime}).`,
      );
    }
  }

  const idIgRatio = correctedID / correctedIG;
  const i2dIgRatio = correctedI2D !== null ? correctedI2D / correctedIG : null;
  const idIdPrimeRatio =
    correctedIDPrime !== null && correctedIDPrime > 0
      ? correctedID / correctedIDPrime
      : null;

  const photonEnergyEv = laserWavelengthNmToEv(input.laserWavelengthNm);
  const { isStandardLaser, nearestStandardLaserNm } = matchStandardRamanLaser(
    input.laserWavelengthNm,
  );
  const cancadoCoefficientNm = computeCancadoCoefficientNm(input.laserWavelengthNm);
  const laNm = computeCancadoCrystalliteSizeLaNm(idIgRatio, input.laserWavelengthNm);
  const stage2AmorphousLaNm = computeStage2AmorphousLaNm(
    idIgRatio,
    input.laserWavelengthNm,
  );

  const ldNm = computePointDefectDistanceLdNm(idIgRatio, input.laserWavelengthNm);
  const ndGeometricCm2 = computePointDefectDensityNdCm2(
    idIgRatio,
    input.laserWavelengthNm,
    "geometric",
  );
  const ndCancadoEq3Cm2 = computePointDefectDensityNdCm2(
    idIgRatio,
    input.laserWavelengthNm,
    "cancado_eq3",
  );
  const formula = input.defectDensityFormula ?? "geometric";
  const ndCm2 = formula === "cancado_eq3" ? ndCancadoEq3Cm2 : ndGeometricCm2;

  const lowFactor =
    (CANCADO_LD2_PREFACTOR_NM_INV2 - CANCADO_LD2_UNCERTAINTY_NM_INV2) /
    CANCADO_LD2_PREFACTOR_NM_INV2; // 1.3 / 1.8
  const highFactor =
    (CANCADO_LD2_PREFACTOR_NM_INV2 + CANCADO_LD2_UNCERTAINTY_NM_INV2) /
    CANCADO_LD2_PREFACTOR_NM_INV2; // 2.3 / 1.8

  const ldUncertaintyBoundsNm: readonly [number, number] =
    idIgRatio === 0
      ? [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
      : [ldNm * Math.sqrt(lowFactor), ldNm * Math.sqrt(highFactor)];

  const ndUncertaintyBoundsCm2: readonly [number, number] =
    idIgRatio === 0
      ? [0, 0]
      : formula === "cancado_eq3"
        ? [ndCm2 * lowFactor, ndCm2 * highFactor]
        : [ndGeometricCm2 / highFactor, ndGeometricCm2 / lowFactor];

  const defectAtomicFractionPpm =
    (ndCm2 / GRAPHENE_CARBON_ATOM_DENSITY_CM2) * 1e6;

  const grapheneLayerClass = classifyGrapheneLayers(
    i2dIgRatio,
    idIgRatio,
    input.fwhm2DCm1,
  );
  const defectNature = classifyEckmannDefectNature(idIgRatio, idIdPrimeRatio);
  const expectedBandCentersCm1 = predictDispersiveRamanBands(
    input.laserWavelengthNm,
  );
  const luccheseBranches = solveLuccheseCancadoLdBranches(
    idIgRatio,
    input.laserWavelengthNm,
  );

  return {
    laserWavelengthNm: input.laserWavelengthNm,
    photonEnergyEv,
    isStandardLaser,
    nearestStandardLaserNm,
    correctedID,
    correctedIG,
    correctedI2D,
    correctedIDPrime,
    idIgRatio,
    i2dIgRatio,
    idIdPrimeRatio,
    cancadoCoefficientNm,
    laNm,
    stage2AmorphousLaNm,
    ldNm,
    ldUncertaintyBoundsNm,
    ndCm2,
    ndGeometricCm2,
    ndCancadoEq3Cm2,
    ndUncertaintyBoundsCm2,
    defectAtomicFractionPpm,
    grapheneLayerClass,
    defectNature,
    expectedBandCentersCm1,
    luccheseBranches,
  };
}

/**
 * Projects an intrinsic carbon crystallite domain size L_a (nm) or point-defect
 * distance L_D (nm) across multiple Raman excitation lasers (defaults to [514.5, 532, 633, 785] nm),
 * predicting the exact lambda^4-scaled I_D / I_G ratio and dispersive band positions at each laser.
 */
export function predictMultiLaserRamanResponse(options: {
  readonly laNm?: number;
  readonly ldNm?: number;
  readonly lasersNm?: readonly number[];
  readonly defectDensityFormula?: DefectDensityFormula;
}): MultiLaserRamanPrediction[] {
  const hasLa = options.laNm !== undefined;
  const hasLd = options.ldNm !== undefined;
  if (hasLa === hasLd) {
    throw new RangeError("Provide exactly one of laNm or ldNm to predictMultiLaserRamanResponse.");
  }

  const lasers = options.lasersNm ?? STANDARD_RAMAN_LASERS_NM;
  if (lasers.length === 0) {
    throw new RangeError("lasersNm must contain at least one excitation wavelength.");
  }

  return lasers.map((laserWavelengthNm) => {
    assertPositiveFiniteWavelength(laserWavelengthNm);
    const cancadoCoefficientNm = computeCancadoCoefficientNm(laserWavelengthNm);
    let predictedIdIgRatio: number;
    if (options.laNm !== undefined) {
      if (!Number.isFinite(options.laNm) || options.laNm <= 0) {
        throw new RangeError(`laNm must be a positive finite number (received ${options.laNm}).`);
      }
      predictedIdIgRatio = cancadoCoefficientNm / options.laNm;
    } else {
      const ld = options.ldNm!;
      if (!Number.isFinite(ld) || ld <= 0) {
        throw new RangeError(`ldNm must be a positive finite number (received ${ld}).`);
      }
      predictedIdIgRatio =
        (CANCADO_LD2_PREFACTOR_NM_INV2 * Math.pow(laserWavelengthNm, 4)) / (ld * ld);
    }

    const res = analyzeRamanCarbonDefects({
      laserWavelengthNm,
      iD: predictedIdIgRatio,
      iG: 1.0,
      defectDensityFormula: options.defectDensityFormula,
    });

    return {
      laserWavelengthNm,
      photonEnergyEv: res.photonEnergyEv,
      cancadoCoefficientNm,
      predictedIdIgRatio,
      laNm: res.laNm,
      ldNm: res.ldNm,
      ndCm2: res.ndCm2,
      expectedBandCentersCm1: res.expectedBandCentersCm1,
    };
  });
}

function computeMeanInWindow(
  xs: readonly number[],
  ys: readonly number[],
  minX: number,
  maxX: number,
): { readonly meanX: number; readonly meanY: number; readonly count: number } {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i]!;
    if (x >= minX && x <= maxX) {
      sumX += x;
      sumY += ys[i]!;
      count += 1;
    }
  }
  if (count === 0) {
    return { meanX: 0.5 * (minX + maxX), meanY: 0, count: 0 };
  }
  return { meanX: sumX / count, meanY: sumY / count, count };
}

function extractBandInWindow(
  xs: readonly number[],
  ys: readonly number[],
  searchMinCm1: number,
  searchMaxCm1: number,
  integrateHalfWidthCm1: number,
  baselineSlope: number,
  baselineIntercept: number,
): ExtractedRamanBandMetrics | null {
  let apexIdx = -1;
  let maxNet = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i]!;
    if (x >= searchMinCm1 && x <= searchMaxCm1) {
      const base = baselineIntercept + baselineSlope * x;
      const net = ys[i]! - base;
      if (net > maxNet) {
        maxNet = net;
        apexIdx = i;
      }
    }
  }

  if (apexIdx === -1) {
    return null;
  }

  const centerCm1 = xs[apexIdx]!;
  const rawApexIntensity = ys[apexIdx]!;
  const localBaselineIntensity = baselineIntercept + baselineSlope * centerCm1;
  const netApexIntensity = Math.max(0, rawApexIntensity - localBaselineIntensity);

  const intMin = centerCm1 - integrateHalfWidthCm1;
  const intMax = centerCm1 + integrateHalfWidthCm1;

  // Trapezoidal integration of clamped non-negative baseline-subtracted profile inside [intMin, intMax]
  let integratedNetArea = 0;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    if (x1 < intMin || x0 > intMax) {
      continue;
    }
    const y0 = Math.max(0, ys[i]! - (baselineIntercept + baselineSlope * x0));
    const y1 = Math.max(0, ys[i + 1]! - (baselineIntercept + baselineSlope * x1));
    integratedNetArea += 0.5 * (y0 + y1) * (x1 - x0);
  }

  // Linear half-maximum crossing FWHM estimation
  let fwhmCm1 = 0;
  if (netApexIntensity > 0) {
    const halfMax = 0.5 * netApexIntensity;
    let leftX = xs[0]!;
    for (let i = apexIdx; i > 0; i -= 1) {
      const yCurr = ys[i]! - (baselineIntercept + baselineSlope * xs[i]!);
      const yPrev = ys[i - 1]! - (baselineIntercept + baselineSlope * xs[i - 1]!);
      if (yPrev <= halfMax && yCurr >= halfMax) {
        const denom = yCurr - yPrev;
        const frac = denom > 0 ? (halfMax - yPrev) / denom : 0;
        leftX = xs[i - 1]! + frac * (xs[i]! - xs[i - 1]!);
        break;
      }
    }
    let rightX = xs[xs.length - 1]!;
    for (let i = apexIdx; i < xs.length - 1; i += 1) {
      const yCurr = ys[i]! - (baselineIntercept + baselineSlope * xs[i]!);
      const yNext = ys[i + 1]! - (baselineIntercept + baselineSlope * xs[i + 1]!);
      if (yCurr >= halfMax && yNext <= halfMax) {
        const denom = yCurr - yNext;
        const frac = denom > 0 ? (yCurr - halfMax) / denom : 0;
        rightX = xs[i]! + frac * (xs[i + 1]! - xs[i]!);
        break;
      }
    }
    fwhmCm1 = Math.max(0, rightX - leftX);
  }

  return {
    centerCm1,
    rawApexIntensity,
    localBaselineIntensity,
    netApexIntensity,
    fwhmCm1,
    integratedNetArea,
  };
}

/**
 * Extracts dispersion-aware D, G, and (when covered by spectral range) 2D bands
 * from a 1D Raman spectrum with regional linear baseline subtraction, then runs
 * the complete Cançado / Ferrari carbon defect & graphene layer characterization.
 */
export function extractAndAnalyzeCarbonRamanSpectrum(
  spectrum: CarbonRamanSpectrumInput,
): SpectrumRamanDefectResult {
  assertPositiveFiniteWavelength(spectrum.laserWavelengthNm);
  const n = spectrum.wavenumberCm1.length;
  if (n < 10 || spectrum.intensity.length !== n) {
    throw new RangeError(
      "Raman spectrum requires equal-length wavenumberCm1 and intensity arrays with at least 10 points.",
    );
  }

  const pairs = new Array<{ readonly x: number; readonly y: number }>(n);
  for (let i = 0; i < n; i += 1) {
    const x = spectrum.wavenumberCm1[i]!;
    const y = spectrum.intensity[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError("Raman spectrum contains non-finite wavenumber or intensity values.");
    }
    pairs[i] = { x, y };
  }
  pairs.sort((a, b) => a.x - b.x);
  const xs = pairs.map((p) => p.x);
  const ys = pairs.map((p) => p.y);

  const expected = predictDispersiveRamanBands(spectrum.laserWavelengthNm);

  // Regional linear baseline anchoring the first-order D–G region
  const dgLeftAnchor = computeMeanInWindow(
    xs,
    ys,
    expected.dBandCm1 - 210,
    expected.dBandCm1 - 140,
  );
  const dgRightAnchor = computeMeanInWindow(xs, ys, 1710, 1790);

  let dgSlope = 0;
  let dgIntercept = Math.min(...ys);
  if (dgLeftAnchor.count > 0 && dgRightAnchor.count > 0 && dgRightAnchor.meanX > dgLeftAnchor.meanX) {
    dgSlope =
      (dgRightAnchor.meanY - dgLeftAnchor.meanY) /
      (dgRightAnchor.meanX - dgLeftAnchor.meanX);
    dgIntercept = dgLeftAnchor.meanY - dgSlope * dgLeftAnchor.meanX;
  } else if (dgLeftAnchor.count > 0) {
    dgIntercept = dgLeftAnchor.meanY;
  } else if (dgRightAnchor.count > 0) {
    dgIntercept = dgRightAnchor.meanY;
  }

  const dBand = extractBandInWindow(
    xs,
    ys,
    expected.dBandCm1 - 45,
    expected.dBandCm1 + 45,
    105,
    dgSlope,
    dgIntercept,
  );
  const gBand = extractBandInWindow(
    xs,
    ys,
    1540,
    1610,
    85,
    dgSlope,
    dgIntercept,
  );

  if (dBand === null || gBand === null || gBand.netApexIntensity <= 0) {
    throw new RangeError(
      "Raman spectrum must span the first-order carbon D and G band region (~1250–1650 cm^-1) with a positive G peak.",
    );
  }

  // Optional 2D band extraction if spectrum extends across expected 2D region
  let twoDBand: ExtractedRamanBandMetrics | null = null;
  const maxWavenumber = xs[xs.length - 1]!;
  if (maxWavenumber >= expected.twoDBandCm1 + 30) {
    const twoDLeft = computeMeanInWindow(
      xs,
      ys,
      expected.twoDBandCm1 - 220,
      expected.twoDBandCm1 - 150,
    );
    const twoDRight = computeMeanInWindow(
      xs,
      ys,
      expected.twoDBandCm1 + 150,
      expected.twoDBandCm1 + 220,
    );
    let twoDSlope = dgSlope;
    let twoDIntercept = dgIntercept;
    if (
      twoDLeft.count > 0 &&
      twoDRight.count > 0 &&
      twoDRight.meanX > twoDLeft.meanX
    ) {
      twoDSlope =
        (twoDRight.meanY - twoDLeft.meanY) / (twoDRight.meanX - twoDLeft.meanX);
      twoDIntercept = twoDLeft.meanY - twoDSlope * twoDLeft.meanX;
    } else if (twoDLeft.count > 0) {
      twoDSlope = 0;
      twoDIntercept = twoDLeft.meanY;
    }

    twoDBand = extractBandInWindow(
      xs,
      ys,
      expected.twoDBandCm1 - 65,
      expected.twoDBandCm1 + 65,
      115,
      twoDSlope,
      twoDIntercept,
    );
  }

  const quantificationMode = spectrum.quantificationMode ?? "integrated_area";
  const useArea = quantificationMode === "integrated_area";

  const iDVal = useArea ? dBand.integratedNetArea : dBand.netApexIntensity;
  const iGVal = useArea ? gBand.integratedNetArea : gBand.netApexIntensity;
  const i2DVal =
    twoDBand !== null
      ? useArea
        ? twoDBand.integratedNetArea
        : twoDBand.netApexIntensity
      : undefined;

  const analysis = analyzeRamanCarbonDefects({
    laserWavelengthNm: spectrum.laserWavelengthNm,
    iD: iDVal,
    iG: iGVal,
    i2D: i2DVal,
    fwhm2DCm1: twoDBand?.fwhmCm1,
    fwhmGCm1: gBand.fwhmCm1,
    defectDensityFormula: spectrum.defectDensityFormula,
  });

  return {
    dBand,
    gBand,
    twoDBand,
    quantificationMode,
    analysis,
  };
}
