/**
 * Deterministic Powder X-Ray Diffraction (PXRD) Crystallite Size, Microstrain
 * & Unit-Cell Lattice Refinement Engine
 *
 * Implements:
 * 1. Bragg's Law (`computeBraggDSpacing`, `predictBraggTwoThetaDeg`)
 *    n * λ = 2 * d * sin(θ) across Cu Kα (1.5406 Å), Mo Kα (0.71073 Å),
 *    Co Kα (1.78897 Å), Cr/Fe/Ag anodes, and custom synchrotron wavelengths.
 * 2. Instrumental Broadening Subtraction (`subtractInstrumentalBroadening`)
 *    Warren–Biscoe Gaussian quadrature subtraction β = sqrt(β_obs² - β_inst²),
 *    Lorentzian linear subtraction, Halder–Wagner Voigt parabolic subtraction,
 *    and optional Caglioti diffractometer resolution U*tan²θ + V*tanθ + W.
 * 3. Scherrer Crystallite Size (`computeScherrerCrystalliteSize`)
 *    D_nm = (K * λ_nm) / (β_rad * cos(θ)) with Williamson–Smallman dislocation density.
 * 4. Williamson–Hall Uniform Deformation Model (`fitWilliamsonHall`)
 *    OLS regression of β_rad * cos(θ) = (K * λ / D) + ε * (4 * sin(θ)),
 *    separating lattice microstrain ε = Δd / d from domain size D_nm with
 *    exact Student-t 95% confidence intervals.
 * 5. Cubic & Hexagonal Unit-Cell OLS Refinement
 *    (`refineCubicLatticeParameter`, `refineHexagonalLatticeParameters`, `refineLatticeParameters`)
 *    Reciprocal-metric linear least-squares on Q_hkl = 1 / d_hkl² with delta-method
 *    parameter uncertainties, covariance-propagated cell volumes, and cubic Bravais
 *    extinction compatibility checks.
 */

/** Standard Cu Kα1 X-ray wavelength in Ångströms (monochromated / Kα2-stripped). */
export const CU_KA_WAVELENGTH_ANGSTROM = 1.5406;

/** Intensity-weighted Cu Kα1,2 doublet average X-ray wavelength in Ångströms. */
export const CU_KA_AVG_WAVELENGTH_ANGSTROM = 1.54184;

/** Standard Mo Kα X-ray wavelength in Ångströms (IUPAC / International Tables). */
export const MO_KA_WAVELENGTH_ANGSTROM = 0.71073;

/** Standard Co Kα1 X-ray wavelength in Ångströms (iron/ferromagnetic sample standard). */
export const CO_KA_WAVELENGTH_ANGSTROM = 1.78897;

/** Intensity-weighted Co Kα1,2 doublet average X-ray wavelength in Ångströms. */
export const CO_KA_AVG_WAVELENGTH_ANGSTROM = 1.79026;

/** Standard Cr Kα1 X-ray wavelength in Ångströms. */
export const CR_KA_WAVELENGTH_ANGSTROM = 2.2897;

/** Standard Fe Kα1 X-ray wavelength in Ångströms. */
export const FE_KA_WAVELENGTH_ANGSTROM = 1.93604;

/** Standard Ag Kα1 X-ray wavelength in Ångströms. */
export const AG_KA_WAVELENGTH_ANGSTROM = 0.55941;

/** Canonical dimensionless Scherrer crystallite shape factor K (spherical/isotropic crystals). */
export const DEFAULT_SCHERRER_SHAPE_FACTOR_K = 0.9;

/** Conversion factor from degrees to radians (π / 180). */
const DEG_TO_RAD = Math.PI / 180;

/** Conversion factor from radians to degrees (180 / π). */
const RAD_TO_DEG = 180 / Math.PI;

/** Standard normal 0.975 quantile Φ⁻¹(0.975) for asymptotic Student-t evaluation. */
const NORMAL_Z_0975 = 1.959963984540054;

export type XrdAnodeType =
  | "Cu_Ka"
  | "Cu_Ka_avg"
  | "Mo_Ka"
  | "Co_Ka"
  | "Co_Ka_avg"
  | "Cr_Ka"
  | "Fe_Ka"
  | "Ag_Ka";

/** Curated map of canonical powder diffractometer X-ray tube anode wavelengths in Ångströms. */
export const XRD_ANODE_WAVELENGTHS_ANGSTROM: Readonly<Record<XrdAnodeType, number>> = {
  Cu_Ka: CU_KA_WAVELENGTH_ANGSTROM,
  Cu_Ka_avg: CU_KA_AVG_WAVELENGTH_ANGSTROM,
  Mo_Ka: MO_KA_WAVELENGTH_ANGSTROM,
  Co_Ka: CO_KA_WAVELENGTH_ANGSTROM,
  Co_Ka_avg: CO_KA_AVG_WAVELENGTH_ANGSTROM,
  Cr_Ka: CR_KA_WAVELENGTH_ANGSTROM,
  Fe_Ka: FE_KA_WAVELENGTH_ANGSTROM,
  Ag_Ka: AG_KA_WAVELENGTH_ANGSTROM,
};

export interface XrdRadiationOptions {
  /** Standard X-ray tube anode preset (e.g. `"Cu_Ka"`, `"Mo_Ka"`, `"Co_Ka"`; default: `"Cu_Ka"` = 1.5406 Å). */
  readonly anode?: XrdAnodeType | string;
  /** Explicit monochromatic X-ray wavelength λ in Ångströms (> 0). Overrides `anode` if provided. */
  readonly wavelengthAngstrom?: number;
}

export type XrdRadiationSourceInput = XrdRadiationOptions | XrdAnodeType | string | number;

/**
 * Resolves an X-ray radiation specification (anode name, custom wavelength in Å, or options object)
 * into a validated positive wavelength λ in Ångströms. Defaults to Cu Kα (1.5406 Å) when omitted.
 */
export function resolveXrdWavelengthAngstrom(source?: XrdRadiationSourceInput): number {
  if (source === undefined) {
    return CU_KA_WAVELENGTH_ANGSTROM;
  }

  if (typeof source === "number") {
    if (!Number.isFinite(source) || !(source > 0)) {
      throw new RangeError(
        `X-ray wavelength (${source} Å) must be a finite positive number (> 0 Å).`,
      );
    }
    return source;
  }

  if (typeof source === "string") {
    const normalized = source
      .trim()
      .toLowerCase()
      .replace(/α/g, "a")
      .replace(/[\s-]+/g, "_");

    switch (normalized) {
      case "cu":
      case "cu_ka":
      case "cuka":
      case "cu_ka1":
      case "cuka1":
        return CU_KA_WAVELENGTH_ANGSTROM;
      case "cu_ka_avg":
      case "cuka_avg":
      case "cu_ka12":
        return CU_KA_AVG_WAVELENGTH_ANGSTROM;
      case "mo":
      case "mo_ka":
      case "moka":
      case "mo_ka1":
      case "moka1":
        return MO_KA_WAVELENGTH_ANGSTROM;
      case "co":
      case "co_ka":
      case "coka":
      case "co_ka1":
      case "coka1":
        return CO_KA_WAVELENGTH_ANGSTROM;
      case "co_ka_avg":
      case "coka_avg":
      case "co_ka12":
        return CO_KA_AVG_WAVELENGTH_ANGSTROM;
      case "cr":
      case "cr_ka":
      case "crka":
      case "cr_ka1":
        return CR_KA_WAVELENGTH_ANGSTROM;
      case "fe":
      case "fe_ka":
      case "feka":
      case "fe_ka1":
        return FE_KA_WAVELENGTH_ANGSTROM;
      case "ag":
      case "ag_ka":
      case "agka":
      case "ag_ka1":
        return AG_KA_WAVELENGTH_ANGSTROM;
      default:
        throw new RangeError(
          `Unsupported X-ray anode specification "${source}". Use "Cu_Ka", "Mo_Ka", "Co_Ka", "Cr_Ka", "Fe_Ka", "Ag_Ka", or provide a numeric wavelengthAngstrom.`,
        );
    }
  }

  if (typeof source === "object" && source !== null) {
    if (source.wavelengthAngstrom !== undefined) {
      return resolveXrdWavelengthAngstrom(source.wavelengthAngstrom);
    }
    if (source.anode !== undefined) {
      return resolveXrdWavelengthAngstrom(source.anode);
    }
    return CU_KA_WAVELENGTH_ANGSTROM;
  }

  throw new TypeError("Invalid X-ray radiation specification.");
}

/**
 * Lanczos approximation for ln(Γ(z)) accurate to ~15 significant digits for z > 0.
 */
function logGamma(z: number): number {
  const coefficients = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ] as const;

  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }

  const zm1 = z - 1;
  let series = coefficients[0];
  for (let i = 1; i < coefficients.length; i += 1) {
    series += coefficients[i]! / (zm1 + i);
  }
  const t = zm1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(series);
}

/**
 * Lentz's continued-fraction evaluation for the regularized incomplete beta function I_x(a, b).
 */
function incompleteBetaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 200;
  const epsilon = 3e-16;
  const fpMin = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) {
    d = fpMin;
  }
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) < epsilon) {
      break;
    }
  }

  return h;
}

function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  const logPrefactor =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const prefactor = Math.exp(logPrefactor);

  if (x < (a + 1) / (a + b + 2)) {
    return (prefactor * incompleteBetaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (prefactor * incompleteBetaContinuedFraction(b, a, 1 - x)) / b;
}

function studentTCdfPositive(t: number, df: number): number {
  const x = df / (df + t * t);
  return 1 - 0.5 * regularizedIncompleteBeta(0.5 * df, 0.5, x);
}

function cornishFisherT975(df: number): number {
  const z = NORMAL_Z_0975;
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  const z9 = z7 * z2;

  const g1 = (z3 + z) / 4;
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  const g4 = (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / 92160;

  return z + g1 / df + g2 / (df * df) + g3 / (df * df * df) + g4 / (df * df * df * df);
}

/**
 * Exact two-tailed 95% Student-t critical quantile t_{0.975, df} for `df >= 1`.
 * Returns `undefined` when `df <= 0`.
 */
function studentTCritical95TwoTailed(df: number): number | undefined {
  if (!Number.isFinite(df) || df < 1) {
    return undefined;
  }
  if (df === 1) {
    return Math.tan(0.475 * Math.PI);
  }
  if (df === 2) {
    return Math.sqrt(722 / 39);
  }
  if (df >= 10_000) {
    return cornishFisherT975(df);
  }

  let low = NORMAL_Z_0975;
  let high = 13.0;
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = 0.5 * (low + high);
    if (studentTCdfPositive(mid, df) < 0.975) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return 0.5 * (low + high);
}

function validateTwoThetaDeg(twoThetaDeg: number, contextLabel = "twoThetaDeg"): void {
  if (!Number.isFinite(twoThetaDeg) || !(twoThetaDeg > 0 && twoThetaDeg < 180)) {
    throw new RangeError(
      `${contextLabel} (${twoThetaDeg}°) must lie strictly inside the physical diffraction interval (0°, 180°).`,
    );
  }
}

export interface BraggDSpacingInput extends XrdRadiationOptions {
  /** Measured diffraction angle 2θ in degrees (0 < 2θ < 180). */
  readonly twoThetaDeg: number;
  /** Bragg reflection order n (positive integer, default: 1). */
  readonly orderN?: number;
}

export interface BraggDSpacingResult {
  readonly twoThetaDeg: number;
  readonly thetaDeg: number;
  readonly thetaRad: number;
  readonly sinTheta: number;
  readonly cosTheta: number;
  readonly wavelengthAngstrom: number;
  readonly wavelengthNm: number;
  readonly orderN: number;
  /** Interplanar d-spacing in Ångströms: d = (n * λ) / (2 * sin θ). */
  readonly dSpacingAngstrom: number;
  /** Interplanar d-spacing in nanometers (d_Å / 10). */
  readonly dSpacingNm: number;
  /** Reciprocal d-spacing 1 / d in Å⁻¹. */
  readonly invDSpacingPerAngstrom: number;
  /** Elastic scattering vector magnitude q = (4π sin θ) / λ = 2π / d in Å⁻¹. */
  readonly qPerAngstrom: number;
}

/**
 * Evaluates Bragg's Law `n * λ = 2 * d * sin(θ)` to compute interplanar spacing `d` (Å and nm)
 * and momentum transfer `q` (Å⁻¹) from powder diffraction angle `2θ` (degrees).
 */
export function computeBraggDSpacing(input: BraggDSpacingInput): BraggDSpacingResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("Bragg d-spacing input must be an object.");
  }
  validateTwoThetaDeg(input.twoThetaDeg);
  const wavelengthAngstrom = resolveXrdWavelengthAngstrom(input);
  const orderN = input.orderN ?? 1;
  if (!Number.isInteger(orderN) || orderN < 1) {
    throw new RangeError(`Diffraction orderN (${orderN}) must be a positive integer (>= 1).`);
  }

  const thetaDeg = 0.5 * input.twoThetaDeg;
  const thetaRad = thetaDeg * DEG_TO_RAD;
  const sinTheta = Math.sin(thetaRad);
  const cosTheta = Math.cos(thetaRad);

  const dSpacingAngstrom = (orderN * wavelengthAngstrom) / (2 * sinTheta);
  const dSpacingNm = dSpacingAngstrom / 10;
  const invDSpacingPerAngstrom = 1 / dSpacingAngstrom;
  const qPerAngstrom = 2 * Math.PI * invDSpacingPerAngstrom;

  return {
    twoThetaDeg: input.twoThetaDeg,
    thetaDeg,
    thetaRad,
    sinTheta,
    cosTheta,
    wavelengthAngstrom,
    wavelengthNm: wavelengthAngstrom / 10,
    orderN,
    dSpacingAngstrom,
    dSpacingNm,
    invDSpacingPerAngstrom,
    qPerAngstrom,
  };
}

/**
 * Inverse Bragg's Law: predicts diffraction angle `2θ` in degrees from interplanar spacing `d` (Å)
 * and X-ray radiation source (default: Cu Kα = 1.5406 Å).
 * Throws a `RangeError` if `n * λ / (2 * d) > 1` (reflection outside the Ewald limiting sphere).
 */
export function predictBraggTwoThetaDeg(
  dSpacingAngstrom: number,
  radiation?: XrdRadiationSourceInput,
  orderN = 1,
): number {
  if (!Number.isFinite(dSpacingAngstrom) || !(dSpacingAngstrom > 0)) {
    throw new RangeError(
      `dSpacingAngstrom (${dSpacingAngstrom} Å) must be a finite positive number (> 0 Å).`,
    );
  }
  if (!Number.isInteger(orderN) || orderN < 1) {
    throw new RangeError(`Diffraction orderN (${orderN}) must be a positive integer (>= 1).`);
  }
  const wavelengthAngstrom = resolveXrdWavelengthAngstrom(radiation);
  const sinTheta = (orderN * wavelengthAngstrom) / (2 * dSpacingAngstrom);

  if (sinTheta > 1) {
    throw new RangeError(
      `Plane spacing d = ${dSpacingAngstrom} Å is unobservable at λ = ${wavelengthAngstrom} Å (n = ${orderN}): n*λ/(2*d) = ${sinTheta.toFixed(4)} > 1 lies outside the Ewald limiting sphere.`,
    );
  }
  return 2 * Math.asin(sinTheta) * RAD_TO_DEG;
}

export type BroadeningProfileMode =
  | "gaussian_quadrature"
  | "lorentzian_linear"
  | "halder_wagner";

/**
 * Caglioti diffractometer instrumental resolution parameters (in deg²):
 *   FWHM_inst(2θ)² = U * tan²(θ) + V * tan(θ) + W
 */
export interface CagliotiInstrumentalParams {
  readonly u: number;
  readonly v: number;
  readonly w: number;
}

export interface BroadeningCorrectionInput {
  /** Measured full-width at half-maximum Δ(2θ)_obs in degrees (> 0). */
  readonly fwhmMeasuredDeg: number;
  /** Instrumental standard FWHM Δ(2θ)_inst in degrees (>= 0, default: 0 unless `caglioti` is given). */
  readonly fwhmInstrumentalDeg?: number;
  /** Peak position 2θ in degrees (required when `caglioti` polynomial parameters are used). */
  readonly twoThetaDeg?: number;
  /** Optional Caglioti resolution polynomial `{ u, v, w }` in deg² (e.g. fitted on NIST LaB₆ SRM 660c). */
  readonly caglioti?: CagliotiInstrumentalParams;
  /** Line-profile deconvolution rule (default: `"gaussian_quadrature"`). */
  readonly mode?: BroadeningProfileMode;
}

export interface BroadeningCorrectionResult {
  readonly fwhmMeasuredDeg: number;
  readonly fwhmInstrumentalDeg: number;
  /** Intrinsic sample broadening β = Δ(2θ)_sample in degrees. */
  readonly fwhmIntrinsicDeg: number;
  /** Intrinsic sample broadening β = Δ(2θ)_sample in radians. */
  readonly betaRad: number;
  readonly mode: BroadeningProfileMode;
}

/**
 * Evaluates Caglioti instrumental FWHM Δ(2θ)_inst in degrees at `twoThetaDeg`:
 *   FWHM_inst = sqrt(U * tan²θ + V * tanθ + W)
 */
export function evaluateCagliotiInstrumentalFwhmDeg(
  twoThetaDeg: number,
  caglioti: CagliotiInstrumentalParams,
): number {
  validateTwoThetaDeg(twoThetaDeg);
  if (
    !Number.isFinite(caglioti.u) ||
    !Number.isFinite(caglioti.v) ||
    !Number.isFinite(caglioti.w)
  ) {
    throw new RangeError("Caglioti parameters { u, v, w } must all be finite numbers.");
  }
  const tanTheta = Math.tan(0.5 * twoThetaDeg * DEG_TO_RAD);
  const fwhmSq = caglioti.u * tanTheta * tanTheta + caglioti.v * tanTheta + caglioti.w;
  if (!(fwhmSq >= 0)) {
    throw new RangeError(
      `Caglioti polynomial U*tan²θ + V*tanθ + W evaluated to negative variance (${fwhmSq} deg²) at 2θ = ${twoThetaDeg}°.`,
    );
  }
  return Math.sqrt(fwhmSq);
}

/**
 * Subtracts instrumental peak broadening Δ(2θ)_inst from measured peak FWHM Δ(2θ)_obs.
 * Default mode `"gaussian_quadrature"` applies Warren–Biscoe quadrature subtraction:
 *   β_sample = sqrt(β_obs² - β_inst²)
 */
export function subtractInstrumentalBroadening(
  input: BroadeningCorrectionInput,
): BroadeningCorrectionResult {
  if (!Number.isFinite(input.fwhmMeasuredDeg) || !(input.fwhmMeasuredDeg > 0)) {
    throw new RangeError(
      `Measured peak FWHM fwhmMeasuredDeg (${input.fwhmMeasuredDeg}°) must be finite and > 0°.`,
    );
  }

  let fwhmInstrumentalDeg: number;
  if (input.fwhmInstrumentalDeg !== undefined) {
    if (!Number.isFinite(input.fwhmInstrumentalDeg) || input.fwhmInstrumentalDeg < 0) {
      throw new RangeError(
        `Instrumental FWHM fwhmInstrumentalDeg (${input.fwhmInstrumentalDeg}°) must be finite and >= 0°.`,
      );
    }
    fwhmInstrumentalDeg = input.fwhmInstrumentalDeg;
  } else if (input.caglioti !== undefined) {
    if (input.twoThetaDeg === undefined) {
      throw new RangeError("twoThetaDeg is required when evaluating Caglioti instrumental FWHM.");
    }
    fwhmInstrumentalDeg = evaluateCagliotiInstrumentalFwhmDeg(input.twoThetaDeg, input.caglioti);
  } else {
    fwhmInstrumentalDeg = 0;
  }

  if (fwhmInstrumentalDeg >= input.fwhmMeasuredDeg) {
    throw new RangeError(
      `Measured FWHM (${input.fwhmMeasuredDeg}°) must strictly exceed instrumental FWHM (${fwhmInstrumentalDeg}°) to resolve intrinsic sample broadening.`,
    );
  }

  const mode: BroadeningProfileMode = input.mode ?? "gaussian_quadrature";
  let fwhmIntrinsicDeg: number;
  if (mode === "gaussian_quadrature") {
    fwhmIntrinsicDeg = Math.sqrt(
      input.fwhmMeasuredDeg * input.fwhmMeasuredDeg -
        fwhmInstrumentalDeg * fwhmInstrumentalDeg,
    );
  } else if (mode === "lorentzian_linear") {
    fwhmIntrinsicDeg = input.fwhmMeasuredDeg - fwhmInstrumentalDeg;
  } else if (mode === "halder_wagner") {
    fwhmIntrinsicDeg =
      input.fwhmMeasuredDeg -
      (fwhmInstrumentalDeg * fwhmInstrumentalDeg) / input.fwhmMeasuredDeg;
  } else {
    throw new RangeError(`Unsupported broadening subtraction mode "${String(mode)}".`);
  }

  return {
    fwhmMeasuredDeg: input.fwhmMeasuredDeg,
    fwhmInstrumentalDeg,
    fwhmIntrinsicDeg,
    betaRad: fwhmIntrinsicDeg * DEG_TO_RAD,
    mode,
  };
}

export type XrdPeakWidthInput =
  | { readonly fwhmDeg: number; readonly fwhmMeasuredDeg?: number }
  | { readonly fwhmMeasuredDeg: number; readonly fwhmDeg?: number };

export interface XrdPeakBaseInput {
  /** Measured peak position 2θ in degrees (0 < 2θ < 180). */
  readonly twoThetaDeg: number;
  /** Optional instrumental broadening FWHM Δ(2θ)_inst in degrees (>= 0, default: 0). */
  readonly fwhmInstrumentalDeg?: number;
  /** Optional Miller indices (h, k, l) associated with this reflection. */
  readonly hkl?: readonly [number, number, number];
  /** Optional reflection label (e.g. `"(111)"`). */
  readonly label?: string;
}

export type ScherrerPeakInput = XrdPeakBaseInput &
  XrdPeakWidthInput &
  XrdRadiationOptions & {
    /** Dimensionless Scherrer shape factor K > 0 (default: 0.9). */
    readonly shapeFactorK?: number;
    /** Optional Caglioti diffractometer instrumental resolution polynomial. */
    readonly caglioti?: CagliotiInstrumentalParams;
    /** Instrumental broadening subtraction rule (default: `"gaussian_quadrature"`). */
    readonly broadeningMode?: BroadeningProfileMode;
    /** Bragg reflection order n (default: 1). */
    readonly orderN?: number;
  };

export interface ScherrerPeakResult {
  readonly twoThetaDeg: number;
  readonly thetaDeg: number;
  readonly thetaRad: number;
  readonly sinTheta: number;
  readonly cosTheta: number;
  readonly wavelengthAngstrom: number;
  readonly dSpacingAngstrom: number;
  readonly dSpacingNm: number;
  readonly fwhmMeasuredDeg: number;
  readonly fwhmInstrumentalDeg: number;
  readonly fwhmIntrinsicDeg: number;
  /** Intrinsic peak broadening β in radians of 2θ. */
  readonly betaRad: number;
  /** Williamson–Hall ordinate β_rad * cos(θ). */
  readonly betaCosTheta: number;
  /** Williamson–Hall abscissa 4 * sin(θ). */
  readonly fourSinTheta: number;
  readonly shapeFactorK: number;
  /** Apparent Scherrer coherent crystallite domain size D in nanometers. */
  readonly crystalliteSizeNm: number;
  /** Alias for `crystalliteSizeNm` (`D_nm`). */
  readonly D_nm: number;
  /** Apparent Scherrer crystallite domain size D in Ångströms. */
  readonly crystalliteSizeAngstrom: number;
  /** Williamson–Smallman dislocation density estimate δ = 1 / D² in nm⁻². */
  readonly dislocationDensityPerNm2: number;
  readonly hkl?: readonly [number, number, number];
  readonly label?: string;
}

function resolveMeasuredFwhmDeg(peak: XrdPeakWidthInput, indexLabel: string): number {
  const raw = peak.fwhmMeasuredDeg ?? peak.fwhmDeg;
  if (typeof raw !== "number" || !Number.isFinite(raw) || !(raw > 0)) {
    throw new RangeError(
      `${indexLabel} must specify a finite positive peak width fwhmDeg / fwhmMeasuredDeg (received ${String(raw)}).`,
    );
  }
  return raw;
}

/**
 * Computes single-peak Bragg d-spacing, quadrature instrumental broadening correction,
 * and Scherrer coherent crystallite size:
 *   D_nm = (K * (λ_Å / 10)) / (β_rad * cos(θ))
 */
export function computeScherrerCrystalliteSize(input: ScherrerPeakInput): ScherrerPeakResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("Scherrer peak input must be an object.");
  }

  const shapeFactorK = input.shapeFactorK ?? DEFAULT_SCHERRER_SHAPE_FACTOR_K;
  if (!Number.isFinite(shapeFactorK) || !(shapeFactorK > 0)) {
    throw new RangeError(
      `Scherrer shapeFactorK (${shapeFactorK}) must be a finite positive number (> 0).`,
    );
  }

  const bragg = computeBraggDSpacing({
    twoThetaDeg: input.twoThetaDeg,
    anode: input.anode,
    wavelengthAngstrom: input.wavelengthAngstrom,
    orderN: input.orderN,
  });

  const fwhmMeasuredDeg = resolveMeasuredFwhmDeg(input, "Peak");
  const broadening = subtractInstrumentalBroadening({
    fwhmMeasuredDeg,
    fwhmInstrumentalDeg: input.fwhmInstrumentalDeg,
    twoThetaDeg: input.twoThetaDeg,
    caglioti: input.caglioti,
    mode: input.broadeningMode,
  });

  const betaCosTheta = broadening.betaRad * bragg.cosTheta;
  const fourSinTheta = 4 * bragg.sinTheta;
  const crystalliteSizeAngstrom = (shapeFactorK * bragg.wavelengthAngstrom) / betaCosTheta;
  const crystalliteSizeNm = crystalliteSizeAngstrom / 10;
  const dislocationDensityPerNm2 = 1 / (crystalliteSizeNm * crystalliteSizeNm);

  return {
    twoThetaDeg: bragg.twoThetaDeg,
    thetaDeg: bragg.thetaDeg,
    thetaRad: bragg.thetaRad,
    sinTheta: bragg.sinTheta,
    cosTheta: bragg.cosTheta,
    wavelengthAngstrom: bragg.wavelengthAngstrom,
    dSpacingAngstrom: bragg.dSpacingAngstrom,
    dSpacingNm: bragg.dSpacingNm,
    fwhmMeasuredDeg: broadening.fwhmMeasuredDeg,
    fwhmInstrumentalDeg: broadening.fwhmInstrumentalDeg,
    fwhmIntrinsicDeg: broadening.fwhmIntrinsicDeg,
    betaRad: broadening.betaRad,
    betaCosTheta,
    fourSinTheta,
    shapeFactorK,
    crystalliteSizeNm,
    D_nm: crystalliteSizeNm,
    crystalliteSizeAngstrom,
    dislocationDensityPerNm2,
    hkl: input.hkl,
    label: input.label,
  };
}

export type WilliamsonHallPeakInput = XrdPeakBaseInput & XrdPeakWidthInput;

export interface WilliamsonHallOptions extends XrdRadiationOptions {
  /** Dimensionless Scherrer shape factor K > 0 (default: 0.9). */
  readonly shapeFactorK?: number;
  /** Optional shared instrumental broadening FWHM Δ(2θ)_inst in degrees when omitted on individual peaks. */
  readonly fwhmInstrumentalDeg?: number;
  /** Optional Caglioti diffractometer resolution polynomial `{ u, v, w }` in deg². */
  readonly caglioti?: CagliotiInstrumentalParams;
  /** Instrumental broadening subtraction rule (default: `"gaussian_quadrature"`). */
  readonly broadeningMode?: BroadeningProfileMode;
}

export interface WilliamsonHallPlotPoint {
  readonly twoThetaDeg: number;
  readonly thetaDeg: number;
  readonly dSpacingAngstrom: number;
  readonly fwhmMeasuredDeg: number;
  readonly fwhmInstrumentalDeg: number;
  readonly fwhmIntrinsicDeg: number;
  readonly betaRad: number;
  /** Horizontal W-H coordinate x = 4 * sin(θ). */
  readonly fourSinTheta: number;
  /** Observed vertical W-H coordinate y = β_rad * cos(θ). */
  readonly observedBetaCosTheta: number;
  /** Fitted vertical W-H coordinate y_hat = intercept + ε * (4 * sin(θ)). */
  readonly predictedBetaCosTheta: number;
  /** Residual y - y_hat in β_rad * cos(θ) units. */
  readonly residualBetaCosTheta: number;
  /** Apparent single-reflection Scherrer crystallite size D_nm (ignoring strain). */
  readonly scherrerSizeNm: number;
  readonly hkl?: readonly [number, number, number];
  readonly label?: string;
}

export type WilliamsonHallStrainRegime =
  | "tensile_or_isotropic_microstrain"
  | "strain_free"
  | "apparent_negative_slope_anisotropic";

export interface WilliamsonHallResult {
  readonly wavelengthAngstrom: number;
  readonly shapeFactorK: number;
  /** Fitted microstrain slope ε = Δd / d (dimensionless). */
  readonly microstrainEpsilon: number;
  /** Alias for `microstrainEpsilon` (`epsilon`). */
  readonly epsilon: number;
  /** Lattice microstrain expressed as percentage (100 * ε). */
  readonly microstrainPercent: number;
  /** Lattice microstrain expressed in ppm / μ-strain (10⁶ * ε). */
  readonly microstrainPpm: number;
  /** OLS standard error of microstrain ε (`undefined` when df = 0). */
  readonly microstrainStdErr: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for microstrain ε (`undefined` when df = 0). */
  readonly microstrainCi95: [number, number] | undefined;
  /** Fitted W-H vertical intercept β_0 = K * λ / D in radians. */
  readonly intercept: number;
  /** OLS standard error of the intercept (`undefined` when df = 0). */
  readonly interceptStdErr: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for the intercept (`undefined` when df = 0). */
  readonly interceptCi95: [number, number] | undefined;
  /** True when fitted intercept > 0 (finite positive coherent domain size). */
  readonly isInterceptPhysical: boolean;
  /** Strain-separated Williamson–Hall crystallite domain size D_nm (`Infinity` if intercept <= 0). */
  readonly crystalliteSizeNm: number;
  /** Alias for `crystalliteSizeNm` (`D_nm`). */
  readonly D_nm: number;
  /** First-order propagated standard error of `crystalliteSizeNm` (`undefined` when df = 0 or intercept <= 0). */
  readonly crystalliteSizeStdErrNm: number | undefined;
  /** Arithmetic mean of apparent single-peak Scherrer sizes across all reflections in nm. */
  readonly meanScherrerSizeNm: number;
  /** Coefficient of determination R² in [0, 1] on `β cos(θ) vs 4 sin(θ)`. */
  readonly rSquared: number;
  /** Root-mean-square error in `β cos(θ)` (radians). */
  readonly rmseBetaCosTheta: number;
  /** Regression degrees of freedom (N - 2). */
  readonly degreesOfFreedom: number;
  /** Two-tailed 95% Student-t critical quantile t_{0.975, df} (`undefined` when df = 0). */
  readonly tCritical95: number | undefined;
  /** Physical classification of the fitted microstrain slope. */
  readonly strainRegime: WilliamsonHallStrainRegime;
  /** Per-reflection Bragg, Scherrer, and Williamson–Hall regression coordinates. */
  readonly points: readonly WilliamsonHallPlotPoint[];
}

/**
 * Performs Williamson–Hall Uniform Deformation Model (UDM) OLS regression:
 *   β_rad * cos(θ) = (K * λ / D) + ε * (4 * sin(θ))
 * separating lattice microstrain `ε` (slope) from volume-weighted crystallite size `D_nm` (from intercept).
 */
export function fitWilliamsonHall(
  peaks: ReadonlyArray<WilliamsonHallPeakInput>,
  options?: WilliamsonHallOptions,
): WilliamsonHallResult {
  if (!Array.isArray(peaks) || peaks.length < 2) {
    throw new RangeError(
      `At least 2 diffraction peaks are required for Williamson–Hall size-strain separation (received ${Array.isArray(peaks) ? peaks.length : 0}).`,
    );
  }

  const wavelengthAngstrom = resolveXrdWavelengthAngstrom(options);
  const shapeFactorK = options?.shapeFactorK ?? DEFAULT_SCHERRER_SHAPE_FACTOR_K;
  if (!Number.isFinite(shapeFactorK) || !(shapeFactorK > 0)) {
    throw new RangeError(
      `Scherrer shapeFactorK (${shapeFactorK}) must be a finite positive number (> 0).`,
    );
  }

  const evaluatedPeaks: ScherrerPeakResult[] = peaks.map((peak, index) => {
    if (!peak || typeof peak !== "object") {
      throw new TypeError(`Peak at index ${index} must be an object.`);
    }
    const fwhmMeasuredDeg = resolveMeasuredFwhmDeg(peak, `Peak at index ${index}`);
    return computeScherrerCrystalliteSize({
      twoThetaDeg: peak.twoThetaDeg,
      fwhmMeasuredDeg,
      fwhmInstrumentalDeg: peak.fwhmInstrumentalDeg ?? options?.fwhmInstrumentalDeg,
      caglioti: options?.caglioti,
      broadeningMode: options?.broadeningMode,
      wavelengthAngstrom,
      shapeFactorK,
      hkl: peak.hkl,
      label: peak.label,
    });
  });

  const n = evaluatedPeaks.length;
  let sumX = 0;
  let sumY = 0;
  let sumScherrer = 0;
  for (let i = 0; i < n; i += 1) {
    const pt = evaluatedPeaks[i]!;
    sumX += pt.fourSinTheta;
    sumY += pt.betaCosTheta;
    sumScherrer += pt.crystalliteSizeNm;
  }

  const meanX = sumX / n;
  const meanY = sumY / n;
  const meanScherrerSizeNm = sumScherrer / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const pt = evaluatedPeaks[i]!;
    const dx = pt.fourSinTheta - meanX;
    const dy = pt.betaCosTheta - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (!(sxx > 1e-24)) {
    throw new RangeError(
      "At least two peaks at distinct 2θ diffraction angles are required for Williamson–Hall regression.",
    );
  }

  const microstrainEpsilon = sxy / sxx;
  const intercept = meanY - microstrainEpsilon * meanX;

  let rss = 0;
  const points: WilliamsonHallPlotPoint[] = new Array<WilliamsonHallPlotPoint>(n);
  for (let i = 0; i < n; i += 1) {
    const pt = evaluatedPeaks[i]!;
    const predictedBetaCosTheta = intercept + microstrainEpsilon * pt.fourSinTheta;
    const residualBetaCosTheta = pt.betaCosTheta - predictedBetaCosTheta;
    rss += residualBetaCosTheta * residualBetaCosTheta;
    points[i] = {
      twoThetaDeg: pt.twoThetaDeg,
      thetaDeg: pt.thetaDeg,
      dSpacingAngstrom: pt.dSpacingAngstrom,
      fwhmMeasuredDeg: pt.fwhmMeasuredDeg,
      fwhmInstrumentalDeg: pt.fwhmInstrumentalDeg,
      fwhmIntrinsicDeg: pt.fwhmIntrinsicDeg,
      betaRad: pt.betaRad,
      fourSinTheta: pt.fourSinTheta,
      observedBetaCosTheta: pt.betaCosTheta,
      predictedBetaCosTheta,
      residualBetaCosTheta,
      scherrerSizeNm: pt.crystalliteSizeNm,
      hkl: pt.hkl,
      label: pt.label,
    };
  }

  const rSquared =
    syy <= 0
      ? rss <= 1e-24
        ? 1
        : 0
      : Math.min(1, Math.max(0, 1 - rss / syy));
  const rmseBetaCosTheta = Math.sqrt(rss / n);

  const degreesOfFreedom = n - 2;
  const tCritical95 = studentTCritical95TwoTailed(degreesOfFreedom);

  let microstrainStdErr: number | undefined;
  let microstrainCi95: [number, number] | undefined;
  let interceptStdErr: number | undefined;
  let interceptCi95: [number, number] | undefined;

  if (degreesOfFreedom >= 1) {
    const mse = rss / degreesOfFreedom;
    microstrainStdErr = Math.sqrt(mse / sxx);
    interceptStdErr = Math.sqrt(mse * (1 / n + (meanX * meanX) / sxx));
    if (tCritical95 !== undefined) {
      const epsHalf = tCritical95 * microstrainStdErr;
      microstrainCi95 = [microstrainEpsilon - epsHalf, microstrainEpsilon + epsHalf];
      const intHalf = tCritical95 * interceptStdErr;
      interceptCi95 = [intercept - intHalf, intercept + intHalf];
    }
  }

  const isInterceptPhysical = intercept > 1e-15;
  const wavelengthNm = wavelengthAngstrom / 10;
  const crystalliteSizeNm = isInterceptPhysical
    ? (shapeFactorK * wavelengthNm) / intercept
    : Number.POSITIVE_INFINITY;

  const crystalliteSizeStdErrNm =
    isInterceptPhysical && interceptStdErr !== undefined
      ? crystalliteSizeNm * (interceptStdErr / intercept)
      : undefined;

  const strainRegime: WilliamsonHallStrainRegime =
    microstrainEpsilon > 1e-5
      ? "tensile_or_isotropic_microstrain"
      : microstrainEpsilon < -1e-5
        ? "apparent_negative_slope_anisotropic"
        : "strain_free";

  return {
    wavelengthAngstrom,
    shapeFactorK,
    microstrainEpsilon,
    epsilon: microstrainEpsilon,
    microstrainPercent: microstrainEpsilon * 100,
    microstrainPpm: microstrainEpsilon * 1e6,
    microstrainStdErr,
    microstrainCi95,
    intercept,
    interceptStdErr,
    interceptCi95,
    isInterceptPhysical,
    crystalliteSizeNm,
    D_nm: crystalliteSizeNm,
    crystalliteSizeStdErrNm,
    meanScherrerSizeNm,
    rSquared,
    rmseBetaCosTheta,
    degreesOfFreedom,
    tCritical95,
    strainRegime,
    points,
  };
}

export type ReflectionPositionInput =
  | { readonly twoThetaDeg: number; readonly dSpacingAngstrom?: number }
  | { readonly dSpacingAngstrom: number; readonly twoThetaDeg?: number };

export type MillerReflectionInput = ReflectionPositionInput & {
  /** Miller index h (integer). */
  readonly h: number;
  /** Miller index k (integer). */
  readonly k: number;
  /** Miller index l (integer). */
  readonly l: number;
};

export interface LatticeRefinementOptions extends XrdRadiationOptions {}

export type CubicBravaisCentering = "P" | "I" | "F" | "Fd-3m";

export interface RefinedReflectionDiagnostic {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  /** Miller–Bravais fourth index i = -(h + k), populated for hexagonal crystal systems. */
  readonly millerBravaisI?: number;
  readonly observedDSpacingAngstrom: number;
  readonly calculatedDSpacingAngstrom: number;
  /** Residual d_obs - d_calc in Ångströms. */
  readonly residualDSpacingAngstrom: number;
  /** Observed 2θ in degrees (when observable at reference wavelength λ). */
  readonly observedTwoThetaDeg: number | undefined;
  /** Calculated 2θ in degrees (when observable at reference wavelength λ). */
  readonly calculatedTwoThetaDeg: number | undefined;
  /** Angular residual 2θ_obs - 2θ_calc in degrees (`undefined` if outside Ewald sphere). */
  readonly residualTwoThetaDeg: number | undefined;
  /** Observed reciprocal-metric value Q_obs = 1 / d_obs² in Å⁻². */
  readonly observedInvDSquared: number;
  /** Calculated reciprocal-metric value Q_calc = 1 / d_calc² in Å⁻². */
  readonly calculatedInvDSquared: number;
}

export interface CubicLatticeRefinementResult {
  readonly crystalSystem: "cubic";
  readonly wavelengthAngstrom: number;
  /** Refined cubic unit-cell edge length a in Ångströms. */
  readonly aAngstrom: number;
  /** Shorthand alias for `aAngstrom`. */
  readonly a: number;
  /** Refined cubic unit-cell edge length a in nanometers. */
  readonly aNm: number;
  /** Delta-method OLS standard error σ(a) in Ångströms (`undefined` when df = 0, i.e. 1 reflection). */
  readonly aStdErrAngstrom: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for a in Ångströms (`undefined` when df = 0). */
  readonly aCi95Angstrom: [number, number] | undefined;
  /** Cubic unit-cell volume V = a³ in Å³. */
  readonly unitCellVolumeAngstrom3: number;
  /** Propagated standard error σ(V) = 3 * a² * σ(a) in Å³ (`undefined` when df = 0). */
  readonly unitCellVolumeStdErrAngstrom3: number | undefined;
  /** Regression degrees of freedom (N - 1). */
  readonly degreesOfFreedom: number;
  /** Two-tailed 95% Student-t critical quantile t_{0.975, df} (`undefined` when df = 0). */
  readonly tCritical95: number | undefined;
  /** Coefficient of determination R² in Q = 1 / d² space. */
  readonly rSquared: number;
  /** Root-mean-square residual in d-spacing (Å). */
  readonly rmseDSpacingAngstrom: number;
  /** Root-mean-square residual in 2θ (deg) across reflections observable at `wavelengthAngstrom`. */
  readonly rmseTwoThetaDeg: number | undefined;
  /** Root-mean-square residual in Q = 1 / d² (Å⁻²). */
  readonly rmseInvDSquared: number;
  /** Cubic Bravais lattice centerings compatible with all supplied (hkl) reflection parities. */
  readonly compatibleCubicCenterings: readonly CubicBravaisCentering[];
  readonly reflections: readonly RefinedReflectionDiagnostic[];
}

export interface HexagonalLatticeRefinementResult {
  readonly crystalSystem: "hexagonal";
  readonly wavelengthAngstrom: number;
  /** Refined hexagonal basal lattice parameter a in Ångströms. */
  readonly aAngstrom: number;
  /** Shorthand alias for `aAngstrom`. */
  readonly a: number;
  /** Refined hexagonal basal lattice parameter a in nanometers. */
  readonly aNm: number;
  /** Delta-method OLS standard error σ(a) in Ångströms (`undefined` when df = 0, i.e. 2 reflections). */
  readonly aStdErrAngstrom: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for a in Ångströms (`undefined` when df = 0). */
  readonly aCi95Angstrom: [number, number] | undefined;
  /** Refined hexagonal axial lattice parameter c in Ångströms. */
  readonly cAngstrom: number;
  /** Shorthand alias for `cAngstrom`. */
  readonly c: number;
  /** Refined hexagonal axial lattice parameter c in nanometers. */
  readonly cNm: number;
  /** Delta-method OLS standard error σ(c) in Ångströms (`undefined` when df = 0). */
  readonly cStdErrAngstrom: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for c in Ångströms (`undefined` when df = 0). */
  readonly cCi95Angstrom: [number, number] | undefined;
  /** Axial-to-basal aspect ratio c / a. */
  readonly cOverARatio: number;
  /** Hexagonal unit-cell volume V = (√3 / 2) * a² * c in Å³. */
  readonly unitCellVolumeAngstrom3: number;
  /** Covariance-propagated standard error σ(V) in Å³ (`undefined` when df = 0). */
  readonly unitCellVolumeStdErrAngstrom3: number | undefined;
  /** Regression degrees of freedom (N - 2). */
  readonly degreesOfFreedom: number;
  /** Two-tailed 95% Student-t critical quantile t_{0.975, df} (`undefined` when df = 0). */
  readonly tCritical95: number | undefined;
  /** Coefficient of determination R² in Q = 1 / d² space. */
  readonly rSquared: number;
  /** Root-mean-square residual in d-spacing (Å). */
  readonly rmseDSpacingAngstrom: number;
  /** Root-mean-square residual in 2θ (deg) across reflections observable at `wavelengthAngstrom`. */
  readonly rmseTwoThetaDeg: number | undefined;
  /** Root-mean-square residual in Q = 1 / d² (Å⁻²). */
  readonly rmseInvDSquared: number;
  readonly reflections: readonly RefinedReflectionDiagnostic[];
}

interface NormalizedMillerReflection {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  readonly observedDSpacingAngstrom: number;
  readonly observedTwoThetaDeg: number | undefined;
  readonly observedInvDSquared: number;
}

function tryPredictTwoThetaDeg(dSpacingAngstrom: number, wavelengthAngstrom: number): number | undefined {
  const sinTheta = wavelengthAngstrom / (2 * dSpacingAngstrom);
  if (sinTheta > 1) {
    return undefined;
  }
  return 2 * Math.asin(sinTheta) * RAD_TO_DEG;
}

function normalizeMillerReflections(
  reflections: ReadonlyArray<MillerReflectionInput>,
  wavelengthAngstrom: number,
  minCount: number,
  systemLabel: string,
): NormalizedMillerReflection[] {
  if (!Array.isArray(reflections) || reflections.length < minCount) {
    throw new RangeError(
      `At least ${minCount} indexed reflection(s) are required for ${systemLabel} lattice refinement (received ${Array.isArray(reflections) ? reflections.length : 0}).`,
    );
  }

  return reflections.map((ref, idx) => {
    if (!ref || typeof ref !== "object") {
      throw new TypeError(`Reflection at index ${idx} must be an object.`);
    }
    const { h, k, l } = ref;
    if (!Number.isInteger(h) || !Number.isInteger(k) || !Number.isInteger(l)) {
      throw new RangeError(
        `Reflection at index ${idx} has non-integer Miller indices (${h}, ${k}, ${l}).`,
      );
    }
    if (h === 0 && k === 0 && l === 0) {
      throw new RangeError(`Reflection at index ${idx} cannot have zero Miller indices (0, 0, 0).`);
    }

    let observedDSpacingAngstrom: number;
    let observedTwoThetaDeg: number | undefined;

    if (ref.twoThetaDeg !== undefined) {
      validateTwoThetaDeg(ref.twoThetaDeg, `Reflection[${idx}].twoThetaDeg`);
      observedTwoThetaDeg = ref.twoThetaDeg;
      observedDSpacingAngstrom =
        wavelengthAngstrom / (2 * Math.sin(0.5 * ref.twoThetaDeg * DEG_TO_RAD));
    } else if (ref.dSpacingAngstrom !== undefined) {
      if (!Number.isFinite(ref.dSpacingAngstrom) || !(ref.dSpacingAngstrom > 0)) {
        throw new RangeError(
          `Reflection[${idx}].dSpacingAngstrom (${ref.dSpacingAngstrom} Å) must be finite and > 0 Å.`,
        );
      }
      observedDSpacingAngstrom = ref.dSpacingAngstrom;
      observedTwoThetaDeg = tryPredictTwoThetaDeg(observedDSpacingAngstrom, wavelengthAngstrom);
    } else {
      throw new RangeError(
        `Reflection at index ${idx} must provide either twoThetaDeg or dSpacingAngstrom.`,
      );
    }

    const observedInvDSquared = 1 / (observedDSpacingAngstrom * observedDSpacingAngstrom);
    return {
      h,
      k,
      l,
      observedDSpacingAngstrom,
      observedTwoThetaDeg,
      observedInvDSquared,
    };
  });
}

function evaluateCompatibleCubicCenterings(
  reflections: ReadonlyArray<{ readonly h: number; readonly k: number; readonly l: number }>,
): CubicBravaisCentering[] {
  let allBcc = true;
  let allFcc = true;
  let allDiamond = true;

  for (let i = 0; i < reflections.length; i += 1) {
    const { h, k, l } = reflections[i]!;
    const ah = Math.abs(h);
    const ak = Math.abs(k);
    const al = Math.abs(l);

    if ((ah + ak + al) % 2 !== 0) {
      allBcc = false;
    }

    const pH = ah % 2;
    const pK = ak % 2;
    const pL = al % 2;
    const unmixedParity = pH === pK && pK === pL;
    if (!unmixedParity) {
      allFcc = false;
      allDiamond = false;
    } else if (pH === 0 && (ah + ak + al) % 4 !== 0) {
      allDiamond = false;
    }
  }

  const compatible: CubicBravaisCentering[] = ["P"];
  if (allBcc) {
    compatible.push("I");
  }
  if (allFcc) {
    compatible.push("F");
  }
  if (allDiamond) {
    compatible.push("Fd-3m");
  }
  return compatible;
}

function computeCenteredRSquared(
  observedQ: readonly number[],
  rssQ: number,
): number {
  const n = observedQ.length;
  if (n <= 1) {
    return rssQ <= 1e-24 ? 1 : 0;
  }
  let sumQ = 0;
  for (let i = 0; i < n; i += 1) {
    sumQ += observedQ[i]!;
  }
  const meanQ = sumQ / n;
  let tssQ = 0;
  for (let i = 0; i < n; i += 1) {
    const dq = observedQ[i]! - meanQ;
    tssQ += dq * dq;
  }
  if (tssQ <= 0) {
    return rssQ <= 1e-24 ? 1 : 0;
  }
  return Math.min(1, Math.max(0, 1 - rssQ / tssQ));
}

/**
 * Refines the cubic unit-cell lattice parameter `a` (Å) via reciprocal-metric ordinary least squares:
 *   Q_i = 1 / d_i² = (1 / a²) * (h_i² + k_i² + l_i²)
 * (mathematically equivalent to minimizing Σ (sin²θ_obs - sin²θ_calc)²).
 */
export function refineCubicLatticeParameter(
  reflections: ReadonlyArray<MillerReflectionInput>,
  options?: LatticeRefinementOptions,
): CubicLatticeRefinementResult {
  const wavelengthAngstrom = resolveXrdWavelengthAngstrom(options);
  const normalized = normalizeMillerReflections(reflections, wavelengthAngstrom, 1, "cubic");
  const n = normalized.length;

  let sMM = 0;
  let sMQ = 0;
  const mFactors: number[] = new Array<number>(n);
  const observedQs: number[] = new Array<number>(n);

  for (let i = 0; i < n; i += 1) {
    const ref = normalized[i]!;
    const m = ref.h * ref.h + ref.k * ref.k + ref.l * ref.l;
    mFactors[i] = m;
    observedQs[i] = ref.observedInvDSquared;
    sMM += m * m;
    sMQ += m * ref.observedInvDSquared;
  }

  const invASquared = sMQ / sMM;
  if (!(invASquared > 0) || !Number.isFinite(invASquared)) {
    throw new RangeError("Cubic lattice OLS yielded non-positive reciprocal metric 1/a².");
  }

  const aAngstrom = 1 / Math.sqrt(invASquared);
  const unitCellVolumeAngstrom3 = aAngstrom * aAngstrom * aAngstrom;

  let rssQ = 0;
  let rssD = 0;
  let rssTwoTheta = 0;
  let allHaveTwoTheta = true;
  const diagnostics: RefinedReflectionDiagnostic[] = new Array<RefinedReflectionDiagnostic>(n);

  for (let i = 0; i < n; i += 1) {
    const ref = normalized[i]!;
    const m = mFactors[i]!;
    const calculatedInvDSquared = invASquared * m;
    const calculatedDSpacingAngstrom = aAngstrom / Math.sqrt(m);
    const residualQ = ref.observedInvDSquared - calculatedInvDSquared;
    const residualDSpacingAngstrom = ref.observedDSpacingAngstrom - calculatedDSpacingAngstrom;

    rssQ += residualQ * residualQ;
    rssD += residualDSpacingAngstrom * residualDSpacingAngstrom;

    const calculatedTwoThetaDeg = tryPredictTwoThetaDeg(
      calculatedDSpacingAngstrom,
      wavelengthAngstrom,
    );
    let residualTwoThetaDeg: number | undefined;
    if (ref.observedTwoThetaDeg !== undefined && calculatedTwoThetaDeg !== undefined) {
      residualTwoThetaDeg = ref.observedTwoThetaDeg - calculatedTwoThetaDeg;
      rssTwoTheta += residualTwoThetaDeg * residualTwoThetaDeg;
    } else {
      allHaveTwoTheta = false;
    }

    diagnostics[i] = {
      h: ref.h,
      k: ref.k,
      l: ref.l,
      observedDSpacingAngstrom: ref.observedDSpacingAngstrom,
      calculatedDSpacingAngstrom,
      residualDSpacingAngstrom,
      observedTwoThetaDeg: ref.observedTwoThetaDeg,
      calculatedTwoThetaDeg,
      residualTwoThetaDeg,
      observedInvDSquared: ref.observedInvDSquared,
      calculatedInvDSquared,
    };
  }

  const degreesOfFreedom = n - 1;
  const tCritical95 = studentTCritical95TwoTailed(degreesOfFreedom);
  let aStdErrAngstrom: number | undefined;
  let aCi95Angstrom: [number, number] | undefined;
  let unitCellVolumeStdErrAngstrom3: number | undefined;

  if (degreesOfFreedom >= 1) {
    const mseQ = rssQ / degreesOfFreedom;
    const invASqStdErr = Math.sqrt(mseQ / sMM);
    aStdErrAngstrom = 0.5 * unitCellVolumeAngstrom3 * invASqStdErr;
    unitCellVolumeStdErrAngstrom3 = 3 * aAngstrom * aAngstrom * aStdErrAngstrom;
    if (tCritical95 !== undefined) {
      const halfWidth = tCritical95 * aStdErrAngstrom;
      aCi95Angstrom = [aAngstrom - halfWidth, aAngstrom + halfWidth];
    }
  }

  return {
    crystalSystem: "cubic",
    wavelengthAngstrom,
    aAngstrom,
    a: aAngstrom,
    aNm: aAngstrom / 10,
    aStdErrAngstrom,
    aCi95Angstrom,
    unitCellVolumeAngstrom3,
    unitCellVolumeStdErrAngstrom3,
    degreesOfFreedom,
    tCritical95,
    rSquared: computeCenteredRSquared(observedQs, rssQ),
    rmseDSpacingAngstrom: Math.sqrt(rssD / n),
    rmseTwoThetaDeg: allHaveTwoTheta ? Math.sqrt(rssTwoTheta / n) : undefined,
    rmseInvDSquared: Math.sqrt(rssQ / n),
    compatibleCubicCenterings: evaluateCompatibleCubicCenterings(normalized),
    reflections: diagnostics,
  };
}

/**
 * Refines hexagonal unit-cell lattice parameters `(a, c)` (Å) via 2-parameter reciprocal-metric OLS:
 *   Q_i = 1 / d_i² = (1 / a²) * [ (4/3) * (h_i² + h_i*k_i + k_i²) ] + (1 / c²) * l_i²
 * with covariance-propagated uncertainties on `a`, `c`, and hexagonal cell volume `V = (√3 / 2) * a² * c`.
 */
export function refineHexagonalLatticeParameters(
  reflections: ReadonlyArray<MillerReflectionInput>,
  options?: LatticeRefinementOptions,
): HexagonalLatticeRefinementResult {
  const wavelengthAngstrom = resolveXrdWavelengthAngstrom(options);
  const normalized = normalizeMillerReflections(reflections, wavelengthAngstrom, 2, "hexagonal");
  const n = normalized.length;

  let sUU = 0;
  let sUV = 0;
  let sVV = 0;
  let sUQ = 0;
  let sVQ = 0;

  const uFactors: number[] = new Array<number>(n);
  const vFactors: number[] = new Array<number>(n);
  const observedQs: number[] = new Array<number>(n);

  for (let i = 0; i < n; i += 1) {
    const ref = normalized[i]!;
    const u = (4 / 3) * (ref.h * ref.h + ref.h * ref.k + ref.k * ref.k);
    const v = ref.l * ref.l;
    const q = ref.observedInvDSquared;

    uFactors[i] = u;
    vFactors[i] = v;
    observedQs[i] = q;

    sUU += u * u;
    sUV += u * v;
    sVV += v * v;
    sUQ += u * q;
    sVQ += v * q;
  }

  if (!(sUU > 0)) {
    throw new RangeError(
      "Hexagonal lattice refinement requires at least one reflection with non-zero basal indices (h, k) to determine 'a'.",
    );
  }
  if (!(sVV > 0)) {
    throw new RangeError(
      "Hexagonal lattice refinement requires at least one reflection with non-zero axial index l != 0 to determine 'c'.",
    );
  }

  const detG = sUU * sVV - sUV * sUV;
  if (!(detG > 1e-18 * sUU * sVV)) {
    throw new RangeError(
      "Hexagonal reflections have collinear (4/3*(h²+hk+k²), l²) index ratios (e.g. harmonic multiples of a single plane); at least two crystallographically independent planes are required to separate 'a' and 'c'.",
    );
  }

  const invASquared = (sVV * sUQ - sUV * sVQ) / detG;
  const invCSquared = (sUU * sVQ - sUV * sUQ) / detG;

  if (!(invASquared > 0) || !Number.isFinite(invASquared)) {
    throw new RangeError(
      `Hexagonal OLS yielded unphysical non-positive 1/a² (${invASquared}); verify (hkl) indexing consistency.`,
    );
  }
  if (!(invCSquared > 0) || !Number.isFinite(invCSquared)) {
    throw new RangeError(
      `Hexagonal OLS yielded unphysical non-positive 1/c² (${invCSquared}); verify (hkl) indexing consistency.`,
    );
  }

  const aAngstrom = 1 / Math.sqrt(invASquared);
  const cAngstrom = 1 / Math.sqrt(invCSquared);
  const cOverARatio = cAngstrom / aAngstrom;
  const unitCellVolumeAngstrom3 = (0.5 * Math.sqrt(3)) * aAngstrom * aAngstrom * cAngstrom;

  let rssQ = 0;
  let rssD = 0;
  let rssTwoTheta = 0;
  let allHaveTwoTheta = true;
  const diagnostics: RefinedReflectionDiagnostic[] = new Array<RefinedReflectionDiagnostic>(n);

  for (let i = 0; i < n; i += 1) {
    const ref = normalized[i]!;
    const calculatedInvDSquared = invASquared * uFactors[i]! + invCSquared * vFactors[i]!;
    const calculatedDSpacingAngstrom = 1 / Math.sqrt(calculatedInvDSquared);
    const residualQ = ref.observedInvDSquared - calculatedInvDSquared;
    const residualDSpacingAngstrom = ref.observedDSpacingAngstrom - calculatedDSpacingAngstrom;

    rssQ += residualQ * residualQ;
    rssD += residualDSpacingAngstrom * residualDSpacingAngstrom;

    const calculatedTwoThetaDeg = tryPredictTwoThetaDeg(
      calculatedDSpacingAngstrom,
      wavelengthAngstrom,
    );
    let residualTwoThetaDeg: number | undefined;
    if (ref.observedTwoThetaDeg !== undefined && calculatedTwoThetaDeg !== undefined) {
      residualTwoThetaDeg = ref.observedTwoThetaDeg - calculatedTwoThetaDeg;
      rssTwoTheta += residualTwoThetaDeg * residualTwoThetaDeg;
    } else {
      allHaveTwoTheta = false;
    }

    const hkSum = ref.h + ref.k;
    diagnostics[i] = {
      h: ref.h,
      k: ref.k,
      l: ref.l,
      millerBravaisI: hkSum === 0 ? 0 : -hkSum,
      observedDSpacingAngstrom: ref.observedDSpacingAngstrom,
      calculatedDSpacingAngstrom,
      residualDSpacingAngstrom,
      observedTwoThetaDeg: ref.observedTwoThetaDeg,
      calculatedTwoThetaDeg,
      residualTwoThetaDeg,
      observedInvDSquared: ref.observedInvDSquared,
      calculatedInvDSquared,
    };
  }

  const degreesOfFreedom = n - 2;
  const tCritical95 = studentTCritical95TwoTailed(degreesOfFreedom);

  let aStdErrAngstrom: number | undefined;
  let aCi95Angstrom: [number, number] | undefined;
  let cStdErrAngstrom: number | undefined;
  let cCi95Angstrom: [number, number] | undefined;
  let unitCellVolumeStdErrAngstrom3: number | undefined;

  if (degreesOfFreedom >= 1) {
    const mseQ = rssQ / degreesOfFreedom;
    const varA = (mseQ * sVV) / detG;
    const varC = (mseQ * sUU) / detG;
    const covAC = -(mseQ * sUV) / detG;

    aStdErrAngstrom = 0.5 * aAngstrom * aAngstrom * aAngstrom * Math.sqrt(varA);
    cStdErrAngstrom = 0.5 * cAngstrom * cAngstrom * cAngstrom * Math.sqrt(varC);

    // Exact covariance propagation for V = (√3 / 2) * A⁻¹ * C^(-1/2):
    //   Var(V) / V² = Var(A)/A² + Var(C)/(4*C²) + Cov(A,C)/(A*C)
    const relVarVolume =
      varA / (invASquared * invASquared) +
      varC / (4 * invCSquared * invCSquared) +
      covAC / (invASquared * invCSquared);
    unitCellVolumeStdErrAngstrom3 =
      unitCellVolumeAngstrom3 * Math.sqrt(Math.max(0, relVarVolume));

    if (tCritical95 !== undefined) {
      const aHalf = tCritical95 * aStdErrAngstrom;
      aCi95Angstrom = [aAngstrom - aHalf, aAngstrom + aHalf];
      const cHalf = tCritical95 * cStdErrAngstrom;
      cCi95Angstrom = [cAngstrom - cHalf, cAngstrom + cHalf];
    }
  }

  return {
    crystalSystem: "hexagonal",
    wavelengthAngstrom,
    aAngstrom,
    a: aAngstrom,
    aNm: aAngstrom / 10,
    aStdErrAngstrom,
    aCi95Angstrom,
    cAngstrom,
    c: cAngstrom,
    cNm: cAngstrom / 10,
    cStdErrAngstrom,
    cCi95Angstrom,
    cOverARatio,
    unitCellVolumeAngstrom3,
    unitCellVolumeStdErrAngstrom3,
    degreesOfFreedom,
    tCritical95,
    rSquared: computeCenteredRSquared(observedQs, rssQ),
    rmseDSpacingAngstrom: Math.sqrt(rssD / n),
    rmseTwoThetaDeg: allHaveTwoTheta ? Math.sqrt(rssTwoTheta / n) : undefined,
    rmseInvDSquared: Math.sqrt(rssQ / n),
    reflections: diagnostics,
  };
}

export interface UnifiedLatticeRefinementInput extends LatticeRefinementOptions {
  readonly crystalSystem: "cubic" | "hexagonal";
  readonly reflections: ReadonlyArray<MillerReflectionInput>;
}

export type LatticeRefinementResult =
  | CubicLatticeRefinementResult
  | HexagonalLatticeRefinementResult;

/**
 * Unified dispatcher for cubic (`a`) and hexagonal (`a, c`) unit-cell OLS refinement.
 */
export function refineLatticeParameters(
  input: UnifiedLatticeRefinementInput,
): LatticeRefinementResult {
  if (input.crystalSystem === "cubic") {
    return refineCubicLatticeParameter(input.reflections, input);
  }
  if (input.crystalSystem === "hexagonal") {
    return refineHexagonalLatticeParameters(input.reflections, input);
  }
  throw new RangeError(
    `Unsupported crystalSystem "${String(input.crystalSystem)}"; expected "cubic" or "hexagonal".`,
  );
}
