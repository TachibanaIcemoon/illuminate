/**
 * Constant Phase Element (CPE), Brug Effective Capacitance & Warburg Ion-Diffusion EIS Engine:
 *
 *  1. Forward complex impedance evaluator for modified Randles-CPE-Warburg circuits:
 *       Z(ω) = R_s + (CPE || (R_ct + Z_W(ω)))
 *     supporting semi-infinite Warburg diffusion, finite-length transmissive Nernst diffusion (W_s),
 *     finite-space reflective/blocked intercalation diffusion (W_o), and blocking interfaces (R_ct = ∞).
 *
 *  2. Exact Brug interfacial effective capacitance C_eff from (Q, n, R_s, R_ct)
 *     (Brug et al., J. Electroanal. Chem. 1984, 176, 275–295; Hirschorn et al., Electrochim. Acta 2010, 55, 6218):
 *       - Faradaic interface: C_eff,Brug = Q^(1/n) * (1/R_s + 1/R_ct)^((n - 1)/n)
 *       - Blocking interface: C_eff,Brug = Q^(1/n) * R_s^((1 - n)/n)
 *     Explicitly audits and prevents raw-Q unit errors (treating S·s^n as Farads), while reporting
 *     Hsu-Mansfeld normal-distribution capacitance, areal capacitance, and ECSA.
 *
 *  3. Warburg coefficient σ_W extraction from low-frequency Z' vs ω^(-1/2) linear regression
 *     (with optional -Z'' vs ω^(-1/2) 45° phase slope audit and automated low-frequency tail selection),
 *     converting σ_W into solid-state or electrolyte ion diffusivity D_ion via:
 *       - Single-species Nernst-Warburg concentration model: D_ion = (R*T)^2 / (2 * A^2 * z^4 * F^4 * C^2 * σ_W^2)
 *       - Two-species soluble redox couple Bard-Faulkner model
 *       - Solid-state intercalation Ho-Raistrick-Huggins coulometric titration model:
 *           D_ion = 0.5 * (V_m * |dE/dx| / (z * F * A * σ_W))^2
 *
 *  4. Damped Levenberg-Marquardt Complex Nonlinear Least-Squares (CNLS) Nyquist fitter for
 *     R_s + (CPE || (R_ct + Z_W)), simultaneously recovering (R_s, R_ct, Q, n, σ_W) and Brug C_eff.
 */

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** 2019 SI exact molar gas constant R = k_B * N_A (J mol^-1 K^-1). */
export const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;

/** Standard electrochemical reference temperature T = 298.15 K (25.0 °C). */
export const STANDARD_TEMPERATURE_K = 298.15;

/** Standard planar aqueous double-layer specific capacitance benchmark C_s = 40.0 µF cm^-2. */
export const DEFAULT_SPECIFIC_CAPACITANCE_UF_PER_CM2 = 40.0;

// ============================================================================
// 1. Brug Effective Interfacial Capacitance (Avoiding Raw-Q Unit Errors)
// ============================================================================

export interface BrugCapacitanceInput {
  /** CPE prefactor Q (also denoted Y_0 or T) in S·s^n = Ohm^-1·s^n (Q > 0). */
  readonly cpeQ: number;
  /** Dimensionless CPE exponent n in (0, 1] (n = 1 corresponds to an ideal capacitor). */
  readonly cpeExponentN: number;
  /** Uncompensated series / solution resistance R_s in Ohm (must be > 0 when n < 1). */
  readonly rsOhm: number;
  /**
   * Charge-transfer resistance R_ct in Ohm (R_ct > 0).
   * Omit, pass null, or pass Number.POSITIVE_INFINITY for an ideally polarizable blocking electrode.
   */
  readonly rctOhm?: number | null;
  /** Optional geometric electrode area A_geo in cm^2 for areal capacitance and roughness factor. */
  readonly electrodeAreaCm2?: number;
  /**
   * Optional benchmark specific double-layer capacitance C_s in µF cm^-2
   * (defaults to 40.0 µF cm^-2 when computing ECSA).
   */
  readonly specificCapacitanceUfPerCm2?: number;
}

export interface BrugCapacitanceResult {
  /** True Brug surface-distribution effective interfacial capacitance C_eff in Farad (F). */
  readonly cEffBrugFarad: number;
  /** True Brug effective interfacial capacitance in microfarad (µF). */
  readonly cEffBrugMicrofarad: number;
  /**
   * Hsu-Mansfeld (2001) normal-distribution effective capacitance Q^(1/n) * R_ct^((1-n)/n) in Farad (F)
   * for dielectric films/coatings; null for blocking interfaces without finite R_ct.
   */
  readonly cEffHsuMansfeldFarad: number | null;
  /** Whether Brug C_eff was evaluated for a Faradaic (finite R_ct) or blocking (R_ct -> ∞) interface. */
  readonly interfaceRegime: "faradaic" | "blocking";
  /** Effective parallel ohmic resistance (1/R_s + 1/R_ct)^-1 (or R_s when blocking) in Ohm. */
  readonly effectiveParallelResistanceOhm: number;
  /** Characteristic Brug surface relaxation time constant τ_eff = R_eff * C_eff,Brug in seconds. */
  readonly brugTimeConstantSec: number;
  /** Depressed Nyquist semicircle apex angular frequency ω_max = (R_ct * Q)^(-1/n) in rad s^-1 (null if blocking). */
  readonly semicircleApexOmegaRadPerSec: number | null;
  /** Depressed Nyquist semicircle apex frequency f_max = ω_max / (2π) in Hz (null if blocking). */
  readonly semicircleApexFrequencyHz: number | null;
  /** Nyquist semicircle depression angle θ_dep = (1 - n) * 90° in degrees. */
  readonly depressionAngleDeg: number;
  /** Original CPE parameter Q in S·s^n. */
  readonly rawQValue: number;
  /**
   * Ratio Q / C_eff,Brug quantifying the multiplicative factor by which raw Q (S·s^n)
   * differs numerically from true interfacial capacitance (F).
   */
  readonly rawQToBrugRatio: number;
  /**
   * Signed percentage error ((Q - C_eff,Brug) / C_eff,Brug) * 100 that would occur
   * if raw Q were erroneously reported directly as Farads.
   */
  readonly rawQApparentErrorPercent: number;
  /** True when n < 0.98, indicating non-negligible frequency dispersion where raw Q != Farads. */
  readonly hasSignificantCpeDispersion: boolean;
  /** Areal Brug interfacial capacitance in µF cm^-2 (when electrodeAreaCm2 is provided). */
  readonly arealCapacitanceUfPerCm2: number | null;
  /** Electrochemically active surface area ECSA = C_eff,Brug / C_s in cm^2. */
  readonly ecsaCm2: number;
  /** Electrode roughness factor ECSA / A_geo (when electrodeAreaCm2 is provided). */
  readonly roughnessFactor: number | null;
}

export function computeBrugEffectiveCapacitance(
  input: BrugCapacitanceInput,
): BrugCapacitanceResult {
  const {
    cpeQ,
    cpeExponentN,
    rsOhm,
    rctOhm,
    electrodeAreaCm2,
    specificCapacitanceUfPerCm2 = DEFAULT_SPECIFIC_CAPACITANCE_UF_PER_CM2,
  } = input;

  if (!Number.isFinite(cpeQ) || cpeQ <= 0) {
    throw new Error("cpeQ must be a finite positive number (S·s^n).");
  }
  if (!Number.isFinite(cpeExponentN) || cpeExponentN <= 0 || cpeExponentN > 1) {
    throw new Error("cpeExponentN (n) must lie strictly within (0, 1].");
  }
  if (!Number.isFinite(rsOhm) || rsOhm < 0) {
    throw new Error("rsOhm must be a finite non-negative resistance in Ohm.");
  }
  if (cpeExponentN < 1 && rsOhm <= 0) {
    throw new Error(
      "Brug surface-distribution effective capacitance requires strictly positive rsOhm > 0 when cpeExponentN < 1.",
    );
  }

  const isBlocking =
    rctOhm === undefined || rctOhm === null || rctOhm === Number.POSITIVE_INFINITY;
  if (!isBlocking && (!Number.isFinite(rctOhm) || rctOhm <= 0)) {
    throw new Error(
      "rctOhm must be a finite positive resistance in Ohm (or omitted / Infinity for a blocking electrode).",
    );
  }
  if (
    electrodeAreaCm2 !== undefined &&
    (!Number.isFinite(electrodeAreaCm2) || electrodeAreaCm2 <= 0)
  ) {
    throw new Error("electrodeAreaCm2 must be a finite positive area in cm^2.");
  }
  if (
    !Number.isFinite(specificCapacitanceUfPerCm2) ||
    specificCapacitanceUfPerCm2 <= 0
  ) {
    throw new Error("specificCapacitanceUfPerCm2 must be a finite positive number.");
  }

  const finiteRct = isBlocking ? null : (rctOhm as number);

  let effectiveParallelResistanceOhm: number;
  let cEffBrugFarad: number;

  if (cpeExponentN === 1) {
    effectiveParallelResistanceOhm =
      finiteRct === null
        ? rsOhm
        : rsOhm === 0
          ? 0
          : (rsOhm * finiteRct) / (rsOhm + finiteRct);
    cEffBrugFarad = cpeQ;
  } else if (finiteRct === null) {
    // Blocking electrode: C_eff = Q^(1/n) * R_s^((1 - n)/n) = (Q * R_s^(1 - n))^(1/n)
    effectiveParallelResistanceOhm = rsOhm;
    cEffBrugFarad = Math.pow(cpeQ * Math.pow(rsOhm, 1 - cpeExponentN), 1 / cpeExponentN);
  } else {
    // Faradaic electrode: C_eff = Q^(1/n) * (1/R_s + 1/R_ct)^((n - 1)/n)
    const conductanceSum = 1 / rsOhm + 1 / finiteRct;
    effectiveParallelResistanceOhm = 1 / conductanceSum;
    cEffBrugFarad = Math.pow(
      cpeQ * Math.pow(conductanceSum, cpeExponentN - 1),
      1 / cpeExponentN,
    );
  }

  const cEffBrugMicrofarad = cEffBrugFarad * 1e6;
  const cEffHsuMansfeldFarad =
    finiteRct === null
      ? null
      : cpeExponentN === 1
        ? cpeQ
        : Math.pow(cpeQ * Math.pow(finiteRct, 1 - cpeExponentN), 1 / cpeExponentN);

  const brugTimeConstantSec = effectiveParallelResistanceOhm * cEffBrugFarad;
  const semicircleApexOmegaRadPerSec =
    finiteRct === null ? null : Math.pow(finiteRct * cpeQ, -1 / cpeExponentN);
  const semicircleApexFrequencyHz =
    semicircleApexOmegaRadPerSec === null
      ? null
      : semicircleApexOmegaRadPerSec / (2 * Math.PI);

  const depressionAngleDeg = (1 - cpeExponentN) * 90;
  const rawQToBrugRatio = cpeQ / cEffBrugFarad;
  const rawQApparentErrorPercent = ((cpeQ - cEffBrugFarad) / cEffBrugFarad) * 100;
  const hasSignificantCpeDispersion = cpeExponentN < 0.98;

  const ecsaCm2 = cEffBrugMicrofarad / specificCapacitanceUfPerCm2;
  const arealCapacitanceUfPerCm2 =
    electrodeAreaCm2 !== undefined ? cEffBrugMicrofarad / electrodeAreaCm2 : null;
  const roughnessFactor =
    electrodeAreaCm2 !== undefined ? ecsaCm2 / electrodeAreaCm2 : null;

  return {
    cEffBrugFarad,
    cEffBrugMicrofarad,
    cEffHsuMansfeldFarad,
    interfaceRegime: isBlocking ? "blocking" : "faradaic",
    effectiveParallelResistanceOhm,
    brugTimeConstantSec,
    semicircleApexOmegaRadPerSec,
    semicircleApexFrequencyHz,
    depressionAngleDeg,
    rawQValue: cpeQ,
    rawQToBrugRatio,
    rawQApparentErrorPercent,
    hasSignificantCpeDispersion,
    arealCapacitanceUfPerCm2,
    ecsaCm2,
    roughnessFactor,
  };
}

// ============================================================================
// 2. Modified Randles-CPE-Warburg Circuit Evaluator: R_s + (CPE || (R_ct + Z_W))
// ============================================================================

export type WarburgBoundaryType =
  | "semi_infinite"
  | "finite_transmissive"
  | "finite_reflective";

export interface EisCpeWarburgCircuitParams {
  /** Uncompensated series ohmic resistance R_s in Ohm (R_s >= 0). */
  readonly rsOhm: number;
  /**
   * Interfacial charge-transfer resistance R_ct in Ohm (R_ct >= 0, or Infinity for blocking interface).
   */
  readonly rctOhm: number;
  /** Constant phase element admittance parameter Q in S·s^n (Q > 0). */
  readonly cpeQ: number;
  /** Constant phase element exponent n in (0, 1]. */
  readonly cpeExponentN: number;
  /** Semi-infinite / asymptotic Warburg coefficient σ_W in Ohm·s^(-1/2) (defaults to 0). */
  readonly sigmaWarburgOhmPerSqrtSec?: number;
  /** Warburg diffusion boundary condition (defaults to "semi_infinite"). */
  readonly warburgType?: WarburgBoundaryType;
  /**
   * Characteristic diffusion time constant τ_d = L_d^2 / D in seconds
   * (required when warburgType is "finite_transmissive" or "finite_reflective" and σ_W > 0).
   */
  readonly warburgTimeConstantSec?: number;
  /** Optional geometric electrode area A_geo in cm^2 (forwarded to Brug C_eff calculation). */
  readonly electrodeAreaCm2?: number;
  /** Optional benchmark specific capacitance C_s in µF cm^-2 (forwarded to Brug C_eff calculation). */
  readonly specificCapacitanceUfPerCm2?: number;
}

export interface EvaluatedEisImpedancePoint {
  readonly frequencyHz: number;
  readonly omegaRadPerSec: number;
  readonly invSqrtOmega: number;
  /** Real impedance component Z'(ω) = Re(Z) in Ohm. */
  readonly zRealOhm: number;
  /** Signed imaginary impedance component Z''(ω) = Im(Z) in Ohm (< 0 for capacitive/diffusive loops). */
  readonly zImagOhm: number;
  /** Negated imaginary impedance -Z''(ω) = -Im(Z) in Ohm (> 0 standard Nyquist convention). */
  readonly zImagNegOhm: number;
  /** Complex impedance modulus |Z(ω)| in Ohm. */
  readonly magnitudeOhm: number;
  /** Phase angle φ(ω) = atan2(Z'', Z') in degrees. */
  readonly phaseDeg: number;
  /** Real part of the Warburg element Re(Z_W(ω)) in Ohm. */
  readonly warburgRealOhm: number;
  /** Negated imaginary part of the Warburg element -Im(Z_W(ω)) in Ohm. */
  readonly warburgImagNegOhm: number;
}

export interface EisCpeWarburgSpectrumResult {
  readonly points: ReadonlyArray<EvaluatedEisImpedancePoint>;
  /** True Brug interfacial capacitance analysis (null only if rsOhm === 0 and cpeExponentN < 1). */
  readonly brugCapacitance: BrugCapacitanceResult | null;
  /** Equivalent Warburg admittance parameter Y_0,W = 1 / (sqrt(2) * σ_W) in S·s^(1/2) (null if σ_W === 0). */
  readonly warburgAdmittanceY0SiemensSqrtSec: number | null;
  /** Finite DC limit Z'(ω -> 0) in Ohm when well-defined (σ_W === 0 or finite_transmissive), otherwise null. */
  readonly dcLimitRealOhm: number | null;
}

function validateCircuitParams(params: EisCpeWarburgCircuitParams): {
  readonly rsOhm: number;
  readonly rctOhm: number;
  readonly cpeQ: number;
  readonly cpeExponentN: number;
  readonly sigmaW: number;
  readonly warburgType: WarburgBoundaryType;
  readonly warburgTauSec: number | undefined;
} {
  const {
    rsOhm,
    rctOhm,
    cpeQ,
    cpeExponentN,
    sigmaWarburgOhmPerSqrtSec = 0,
    warburgType = "semi_infinite",
    warburgTimeConstantSec,
  } = params;

  if (!Number.isFinite(rsOhm) || rsOhm < 0) {
    throw new Error("rsOhm must be a finite non-negative number.");
  }
  if (
    rctOhm !== Number.POSITIVE_INFINITY &&
    (!Number.isFinite(rctOhm) || rctOhm < 0)
  ) {
    throw new Error(
      "rctOhm must be a finite non-negative number or Number.POSITIVE_INFINITY.",
    );
  }
  if (!Number.isFinite(cpeQ) || cpeQ <= 0) {
    throw new Error("cpeQ must be a finite positive number.");
  }
  if (!Number.isFinite(cpeExponentN) || cpeExponentN <= 0 || cpeExponentN > 1) {
    throw new Error("cpeExponentN must lie strictly within (0, 1].");
  }
  if (!Number.isFinite(sigmaWarburgOhmPerSqrtSec) || sigmaWarburgOhmPerSqrtSec < 0) {
    throw new Error("sigmaWarburgOhmPerSqrtSec must be a finite non-negative number.");
  }
  if (
    warburgType !== "semi_infinite" &&
    warburgType !== "finite_transmissive" &&
    warburgType !== "finite_reflective"
  ) {
    throw new Error(`Unsupported warburgType "${String(warburgType)}".`);
  }
  if (
    warburgType !== "semi_infinite" &&
    sigmaWarburgOhmPerSqrtSec > 0 &&
    (warburgTimeConstantSec === undefined ||
      !Number.isFinite(warburgTimeConstantSec) ||
      warburgTimeConstantSec <= 0)
  ) {
    throw new Error(
      "warburgTimeConstantSec must be a finite positive number for finite_transmissive or finite_reflective Warburg elements.",
    );
  }

  return {
    rsOhm,
    rctOhm,
    cpeQ,
    cpeExponentN,
    sigmaW: sigmaWarburgOhmPerSqrtSec,
    warburgType,
    warburgTauSec: warburgTimeConstantSec,
  };
}

/**
 * Overflow-safe evaluation of Warburg impedance Z_W(ω) = R_W + j X_W (with X_W <= 0).
 * Uses exp(-2u) scaling so tanh(u + j u) and coth(u + j u) remain exact across all ω in (0, ∞).
 */
function computeWarburgImpedance(
  omegaRadPerSec: number,
  sigmaW: number,
  warburgType: WarburgBoundaryType,
  warburgTauSec: number | undefined,
): { readonly zWarburgReal: number; readonly zWarburgImag: number } {
  if (sigmaW === 0) {
    return { zWarburgReal: 0, zWarburgImag: 0 };
  }

  const baseScale = sigmaW / Math.sqrt(omegaRadPerSec);
  if (warburgType === "semi_infinite") {
    return { zWarburgReal: baseScale, zWarburgImag: -baseScale };
  }

  const tau = warburgTauSec as number;
  // sqrt(j * ω * τ) = u * (1 + j), where u = sqrt(ω * τ / 2) > 0
  const u = Math.sqrt(0.5 * omegaRadPerSec * tau);
  const a = Math.exp(-2 * u);
  const cos2u = Math.cos(2 * u);
  const sin2u = Math.sin(2 * u);

  let factorRe: number;
  let factorIm: number;

  if (warburgType === "finite_transmissive") {
    // tanh(u + j u) = [(1 - a^2) + j (2 a sin(2u))] / [(1 + a cos(2u))^2 + (a sin(2u))^2]
    const denom =
      (1 + a * cos2u) * (1 + a * cos2u) + a * sin2u * (a * sin2u);
    factorRe = (1 - a * a) / denom;
    factorIm = (2 * a * sin2u) / denom;
  } else {
    // coth(u + j u) = [(1 - a^2) - j (2 a sin(2u))] / [(1 - a cos(2u))^2 + (a sin(2u))^2]
    const denom =
      (1 - a * cos2u) * (1 - a * cos2u) + a * sin2u * (a * sin2u);
    factorRe = (1 - a * a) / denom;
    factorIm = (-2 * a * sin2u) / denom;
  }

  // Z_W = baseScale * (1 - j) * (factorRe + j factorIm)
  //     = baseScale * [(factorRe + factorIm) + j (factorIm - factorRe)]
  return {
    zWarburgReal: baseScale * (factorRe + factorIm),
    zWarburgImag: baseScale * (factorIm - factorRe),
  };
}

function evaluateValidatedCircuitPoint(
  frequencyHz: number,
  rsOhm: number,
  rctOhm: number,
  cpeQ: number,
  cpeExponentN: number,
  cosHalfNPi: number,
  sinHalfNPi: number,
  sigmaW: number,
  warburgType: WarburgBoundaryType,
  warburgTauSec: number | undefined,
): EvaluatedEisImpedancePoint {
  const omegaRadPerSec = 2 * Math.PI * frequencyHz;
  const invSqrtOmega = 1 / Math.sqrt(omegaRadPerSec);

  const { zWarburgReal, zWarburgImag } =
    rctOhm === Number.POSITIVE_INFINITY
      ? { zWarburgReal: 0, zWarburgImag: 0 }
      : computeWarburgImpedance(omegaRadPerSec, sigmaW, warburgType, warburgTauSec);

  // CPE admittance Y_CPE = Q * ω^n * [cos(nπ/2) + j sin(nπ/2)]
  const qOmegaN = cpeQ * Math.pow(omegaRadPerSec, cpeExponentN);
  const gCpe = qOmegaN * cosHalfNPi;
  const bCpe = qOmegaN * sinHalfNPi;

  let zRealOhm: number;
  let zImagOhm: number;

  if (rctOhm === Number.POSITIVE_INFINITY) {
    // Pure blocking R_s + CPE
    const yMagSq = gCpe * gCpe + bCpe * bCpe;
    zRealOhm = rsOhm + gCpe / yMagSq;
    zImagOhm = -bCpe / yMagSq;
  } else {
    const rFaradaic = rctOhm + zWarburgReal;
    const xFaradaic = zWarburgImag;
    const faradaicMagSq = rFaradaic * rFaradaic + xFaradaic * xFaradaic;

    if (faradaicMagSq === 0) {
      // Shorted Faradaic branch (R_ct = 0 and σ_W = 0)
      zRealOhm = rsOhm;
      zImagOhm = 0;
    } else {
      // Faradaic admittance Y_F = 1 / (rFaradaic + j xFaradaic)
      const gFaradaic = rFaradaic / faradaicMagSq;
      const bFaradaic = -xFaradaic / faradaicMagSq;

      const gTotal = gCpe + gFaradaic;
      const bTotal = bCpe + bFaradaic;
      const yTotalMagSq = gTotal * gTotal + bTotal * bTotal;

      zRealOhm = rsOhm + gTotal / yTotalMagSq;
      zImagOhm = -bTotal / yTotalMagSq;
    }
  }

  const zImagNegOhm = -zImagOhm;
  const magnitudeOhm = Math.hypot(zRealOhm, zImagOhm);
  const phaseDeg = (Math.atan2(zImagOhm, zRealOhm) * 180) / Math.PI;

  return {
    frequencyHz,
    omegaRadPerSec,
    invSqrtOmega,
    zRealOhm,
    zImagOhm,
    zImagNegOhm,
    magnitudeOhm,
    phaseDeg,
    warburgRealOhm: zWarburgReal,
    warburgImagNegOhm: -zWarburgImag,
  };
}

export function evaluateEisCpeWarburgPoint(
  frequencyHz: number,
  params: EisCpeWarburgCircuitParams,
): EvaluatedEisImpedancePoint {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
    throw new Error("frequencyHz must be a finite positive frequency in Hz.");
  }
  const validated = validateCircuitParams(params);
  const halfNPi = 0.5 * validated.cpeExponentN * Math.PI;
  return evaluateValidatedCircuitPoint(
    frequencyHz,
    validated.rsOhm,
    validated.rctOhm,
    validated.cpeQ,
    validated.cpeExponentN,
    Math.cos(halfNPi),
    Math.sin(halfNPi),
    validated.sigmaW,
    validated.warburgType,
    validated.warburgTauSec,
  );
}

export function evaluateEisCpeWarburgSpectrum(
  frequenciesHz: ReadonlyArray<number>,
  params: EisCpeWarburgCircuitParams,
): EisCpeWarburgSpectrumResult {
  if (!Array.isArray(frequenciesHz) || frequenciesHz.length === 0) {
    throw new Error("frequenciesHz must contain at least 1 positive frequency.");
  }
  const validated = validateCircuitParams(params);
  const halfNPi = 0.5 * validated.cpeExponentN * Math.PI;
  const cosHalfNPi = Math.cos(halfNPi);
  const sinHalfNPi = Math.sin(halfNPi);

  const points = frequenciesHz.map((freq, idx) => {
    if (!Number.isFinite(freq) || freq <= 0) {
      throw new Error(`Invalid non-positive frequencyHz at index ${idx}.`);
    }
    return evaluateValidatedCircuitPoint(
      freq,
      validated.rsOhm,
      validated.rctOhm,
      validated.cpeQ,
      validated.cpeExponentN,
      cosHalfNPi,
      sinHalfNPi,
      validated.sigmaW,
      validated.warburgType,
      validated.warburgTauSec,
    );
  });

  const canComputeBrug =
    (validated.rsOhm > 0 || validated.cpeExponentN === 1) &&
    (validated.rctOhm === Number.POSITIVE_INFINITY || validated.rctOhm > 0);

  const brugCapacitance = canComputeBrug
    ? computeBrugEffectiveCapacitance({
        cpeQ: validated.cpeQ,
        cpeExponentN: validated.cpeExponentN,
        rsOhm: validated.rsOhm,
        rctOhm: validated.rctOhm,
        electrodeAreaCm2: params.electrodeAreaCm2,
        specificCapacitanceUfPerCm2: params.specificCapacitanceUfPerCm2,
      })
    : null;

  const warburgAdmittanceY0SiemensSqrtSec =
    validated.sigmaW > 0 ? 1 / (Math.SQRT2 * validated.sigmaW) : null;

  let dcLimitRealOhm: number | null = null;
  if (validated.rctOhm !== Number.POSITIVE_INFINITY) {
    if (validated.sigmaW === 0) {
      dcLimitRealOhm = validated.rsOhm + validated.rctOhm;
    } else if (
      validated.warburgType === "finite_transmissive" &&
      validated.warburgTauSec !== undefined
    ) {
      dcLimitRealOhm =
        validated.rsOhm +
        validated.rctOhm +
        Math.SQRT2 * validated.sigmaW * Math.sqrt(validated.warburgTauSec);
    }
  }

  return {
    points,
    brugCapacitance,
    warburgAdmittanceY0SiemensSqrtSec,
    dcLimitRealOhm,
  };
}

// ============================================================================
// 3. Warburg Coefficient σ_W Extraction (Z' vs ω^-1/2) & Solid/Electrolyte D_ion
// ============================================================================

export interface WarburgImpedancePoint {
  readonly frequencyHz: number;
  /** Real part of impedance Z'(ω) in Ohm. */
  readonly zRealOhm: number;
  /** Optional negated imaginary part -Z''(ω) > 0 in Ohm (for -Z'' cross-check and 45° tail audit). */
  readonly zImagNegOhm?: number;
  /** Optional signed imaginary part Z''(ω) < 0 in Ohm (used if zImagNegOhm is omitted). */
  readonly zImagOhm?: number;
}

export interface WarburgDiffusivityParameters {
  /** Active or geometric electrode area A in cm^2 (A > 0). */
  readonly electrodeAreaCm2?: number;
  /** Charge-transfer electron number or ion valence z (defaults to 1). */
  readonly electronsTransferred?: number;
  /** Absolute temperature T in Kelvin (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Single diffusing ion concentration C in mol cm^-3 (solid host or electrolyte). */
  readonly concentrationMolPerCm3?: number;
  /** Convenience single diffusing ion concentration in mol L^-1 (M = 10^-3 mol cm^-3). */
  readonly concentrationMolPerL?: number;
  /** Soluble redox couple oxidized species bulk concentration C_O* in mol cm^-3. */
  readonly oxidizedConcentrationMolPerCm3?: number;
  /** Convenience oxidized species concentration C_O* in mol L^-1 (M). */
  readonly oxidizedConcentrationMolPerL?: number;
  /** Soluble redox couple reduced species bulk concentration C_R* in mol cm^-3. */
  readonly reducedConcentrationMolPerCm3?: number;
  /** Convenience reduced species concentration C_R* in mol L^-1 (M). */
  readonly reducedConcentrationMolPerL?: number;
  /**
   * Host crystal molar volume V_m in cm^3 mol^-1 for solid-state intercalation
   * Ho-Raistrick-Huggins analysis (paired with dEdxVolts).
   */
  readonly molarVolumeCm3PerMol?: number;
  /**
   * Magnitude of the open-circuit coulometric titration slope |dE/dx| in Volts
   * per unit guest stoichiometry x (paired with molarVolumeCm3PerMol).
   */
  readonly dEdxVolts?: number;
  /** Optional characteristic diffusion path length L in cm (e.g., film thickness or particle radius). */
  readonly diffusionLengthCm?: number;
}

export interface ComputeDiffusivityFromWarburgInput
  extends WarburgDiffusivityParameters {
  /** Extracted Warburg coefficient σ_W in Ohm·s^(-1/2) (σ_W > 0). */
  readonly sigmaWarburgOhmPerSqrtSec: number;
  /** Required electrode area A in cm^2 (A > 0). */
  readonly electrodeAreaCm2: number;
}

export type WarburgDiffusionModelKind =
  | "single_concentration"
  | "redox_couple"
  | "solid_intercalation_huggins";

export interface WarburgIonDiffusivityResult {
  readonly diffusionModel: WarburgDiffusionModelKind;
  readonly dIonCm2PerSec: number;
  readonly dIonM2PerSec: number;
  readonly effectiveConcentrationMolPerCm3: number | null;
  readonly characteristicDiffusionTimeSec: number | null;
}

export interface ExtractWarburgDiffusivityInput
  extends WarburgDiffusivityParameters {
  readonly points: ReadonlyArray<WarburgImpedancePoint>;
  /**
   * Strategy for selecting the Warburg diffusion regression window:
   *  - "all" (default): regresses all points (after applying maxFrequencyHz filter if provided).
   *  - "auto_low_freq": automatically isolates the contiguous lowest-frequency Warburg tail
   *    from a broadband Nyquist spectrum containing a high-frequency charge-transfer semicircle.
   */
  readonly tailSelection?: "all" | "auto_low_freq";
  /** Optional upper frequency cutoff f_max in Hz for filtering the low-frequency Warburg tail. */
  readonly maxFrequencyHz?: number;
  /** Minimum contiguous points required when tailSelection === "auto_low_freq" (defaults to 4). */
  readonly minTailPoints?: number;
}

export interface WarburgRegressionPoint {
  readonly frequencyHz: number;
  readonly omegaRadPerSec: number;
  readonly invSqrtOmega: number;
  readonly zRealOhm: number;
  readonly fittedZRealOhm: number;
  readonly zImagNegOhm: number | null;
  readonly fittedZImagNegOhm: number | null;
}

export interface WarburgExtractionResult {
  /** Warburg coefficient σ_W in Ohm·s^(-1/2), extracted as dZ'/d(ω^-1/2). */
  readonly sigmaWarburgOhmPerSqrtSec: number;
  /** Equivalent Warburg admittance prefactor Y_0,W = 1 / (sqrt(2) * σ_W) in S·s^(1/2). */
  readonly warburgAdmittanceY0SiemensSqrtSec: number;
  /** Linear intercept Z'_0 of Z' vs ω^(-1/2) in Ohm (approaches R_s + R_ct - 2*σ_W^2*C_dl). */
  readonly zRealInterceptOhm: number;
  /** Coefficient of determination R^2 of Z' vs ω^(-1/2). */
  readonly zRealRSquared: number;
  /** Slope of -Z'' vs ω^(-1/2) in Ohm·s^(-1/2) when imaginary data is supplied, otherwise null. */
  readonly zImagNegSlopeOhmPerSqrtSec: number | null;
  /** Intercept of -Z'' vs ω^(-1/2) in Ohm when imaginary data is supplied, otherwise null. */
  readonly zImagNegInterceptOhm: number | null;
  /** R^2 of -Z'' vs ω^(-1/2) when imaginary data is supplied, otherwise null. */
  readonly zImagNegRSquared: number | null;
  /** Ratio σ_W(Z') / σ_W(-Z'') (ideal semi-infinite Warburg = 1.0). */
  readonly realToImagSlopeRatio: number | null;
  /** Low-frequency Nyquist tail angle atan2(Δ(-Z''), ΔZ') in degrees (ideal Warburg = 45°). */
  readonly nyquistTailAngleDeg: number | null;
  /** True if nyquistTailAngleDeg lies within 45° ± 8° (37°..53°), null if imaginary data omitted. */
  readonly isIdeal45DegWarburgTail: boolean | null;
  readonly selectedPointCount: number;
  readonly frequencyWindowHz: readonly [number, number];
  readonly diffusionModelUsed: WarburgDiffusionModelKind | null;
  /** Extracted ion chemical/self diffusion coefficient D_ion in cm^2 s^-1 (null if concentration/Huggins inputs omitted). */
  readonly dIonCm2PerSec: number | null;
  /** Extracted ion diffusion coefficient D_ion in SI m^2 s^-1 (null if concentration/Huggins inputs omitted). */
  readonly dIonM2PerSec: number | null;
  /** Characteristic diffusion relaxation time τ_D = L^2 / D_ion in s (when diffusionLengthCm and D_ion exist). */
  readonly characteristicDiffusionTimeSec: number | null;
  readonly regressionPoints: ReadonlyArray<WarburgRegressionPoint>;
}

interface OlsFit {
  readonly slope: number;
  readonly intercept: number;
  readonly rSquared: number;
}

function fitLinearOls(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): OlsFit {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    throw new Error("Linear regression requires at least 2 paired data points.");
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0) {
    throw new Error("Linear regression requires distinct frequency values.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const res = ys[i] - (intercept + slope * xs[i]);
    ssRes += res * res;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;

  return { slope, intercept, rSquared };
}

function resolveOptionalConcentrationMolPerCm3(
  molPerCm3: number | undefined,
  molPerL: number | undefined,
  label: string,
): number | undefined {
  if (molPerCm3 !== undefined) {
    if (!Number.isFinite(molPerCm3) || molPerCm3 <= 0) {
      throw new Error(`${label}MolPerCm3 must be a finite positive concentration.`);
    }
    return molPerCm3;
  }
  if (molPerL !== undefined) {
    if (!Number.isFinite(molPerL) || molPerL <= 0) {
      throw new Error(`${label}MolPerL must be a finite positive concentration.`);
    }
    return molPerL * 1e-3;
  }
  return undefined;
}

export function computeIonDiffusivityFromWarburg(
  input: ComputeDiffusivityFromWarburgInput,
): WarburgIonDiffusivityResult {
  const {
    sigmaWarburgOhmPerSqrtSec,
    electrodeAreaCm2,
    electronsTransferred = 1,
    temperatureK = STANDARD_TEMPERATURE_K,
    molarVolumeCm3PerMol,
    dEdxVolts,
    diffusionLengthCm,
  } = input;

  if (
    !Number.isFinite(sigmaWarburgOhmPerSqrtSec) ||
    sigmaWarburgOhmPerSqrtSec <= 0
  ) {
    throw new Error("sigmaWarburgOhmPerSqrtSec must be a finite positive number.");
  }
  if (!Number.isFinite(electrodeAreaCm2) || electrodeAreaCm2 <= 0) {
    throw new Error("electrodeAreaCm2 must be a finite positive area in cm^2.");
  }
  if (!Number.isFinite(electronsTransferred) || electronsTransferred <= 0) {
    throw new Error("electronsTransferred (z) must be a finite positive number.");
  }
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a finite positive temperature in K.");
  }
  if (
    diffusionLengthCm !== undefined &&
    (!Number.isFinite(diffusionLengthCm) || diffusionLengthCm <= 0)
  ) {
    throw new Error("diffusionLengthCm must be a finite positive length in cm.");
  }

  const singleC = resolveOptionalConcentrationMolPerCm3(
    input.concentrationMolPerCm3,
    input.concentrationMolPerL,
    "concentration",
  );
  const cOx = resolveOptionalConcentrationMolPerCm3(
    input.oxidizedConcentrationMolPerCm3,
    input.oxidizedConcentrationMolPerL,
    "oxidizedConcentration",
  );
  const cRed = resolveOptionalConcentrationMolPerCm3(
    input.reducedConcentrationMolPerCm3,
    input.reducedConcentrationMolPerL,
    "reducedConcentration",
  );

  const hasHuggins =
    molarVolumeCm3PerMol !== undefined || dEdxVolts !== undefined;

  let diffusionModel: WarburgDiffusionModelKind;
  let dIonCm2PerSec: number;
  let effectiveConcentrationMolPerCm3: number | null = null;

  if (hasHuggins) {
    if (
      molarVolumeCm3PerMol === undefined ||
      !Number.isFinite(molarVolumeCm3PerMol) ||
      molarVolumeCm3PerMol <= 0
    ) {
      throw new Error(
        "molarVolumeCm3PerMol must be a finite positive host molar volume in cm^3 mol^-1.",
      );
    }
    if (dEdxVolts === undefined || !Number.isFinite(dEdxVolts) || Math.abs(dEdxVolts) <= 0) {
      throw new Error(
        "dEdxVolts must be a finite non-zero coulometric titration slope |dE/dx| in Volts.",
      );
    }
    // Ho-Raistrick-Huggins (1980): D = 0.5 * (V_m * |dE/dx| / (z * F * A * σ_W))^2
    const sqrt2D =
      (molarVolumeCm3PerMol * Math.abs(dEdxVolts)) /
      (electronsTransferred *
        FARADAY_CONSTANT_C_PER_MOL *
        electrodeAreaCm2 *
        sigmaWarburgOhmPerSqrtSec);
    dIonCm2PerSec = 0.5 * sqrt2D * sqrt2D;
    diffusionModel = "solid_intercalation_huggins";
  } else if (cOx !== undefined || cRed !== undefined) {
    if (cOx === undefined || cRed === undefined) {
      throw new Error(
        "Both oxidized and reduced bulk concentrations are required for the two-species redox couple Warburg model.",
      );
    }
    // Bard & Faulkner Eq. 10.2.26 (with common D_O = D_R = D):
    // σ_W = [R*T / (z^2 * F^2 * A * sqrt(2*D))] * (1/C_O* + 1/C_R*)
    const invCEff = 1 / cOx + 1 / cRed;
    effectiveConcentrationMolPerCm3 = 1 / invCEff;
    const sqrt2D =
      (GAS_CONSTANT_J_PER_MOL_K * temperatureK * invCEff) /
      (electronsTransferred *
        electronsTransferred *
        FARADAY_CONSTANT_C_PER_MOL *
        FARADAY_CONSTANT_C_PER_MOL *
        electrodeAreaCm2 *
        sigmaWarburgOhmPerSqrtSec);
    dIonCm2PerSec = 0.5 * sqrt2D * sqrt2D;
    diffusionModel = "redox_couple";
  } else if (singleC !== undefined) {
    // Single-species Nernst-Warburg diffusivity:
    // D = (R * T)^2 / (2 * A^2 * z^4 * F^4 * C^2 * σ_W^2)
    effectiveConcentrationMolPerCm3 = singleC;
    const sqrt2D =
      (GAS_CONSTANT_J_PER_MOL_K * temperatureK) /
      (electrodeAreaCm2 *
        electronsTransferred *
        electronsTransferred *
        FARADAY_CONSTANT_C_PER_MOL *
        FARADAY_CONSTANT_C_PER_MOL *
        singleC *
        sigmaWarburgOhmPerSqrtSec);
    dIonCm2PerSec = 0.5 * sqrt2D * sqrt2D;
    diffusionModel = "single_concentration";
  } else {
    throw new Error(
      "Diffusivity calculation requires concentration (mol/cm^3 or mol/L), redox couple (C_O, C_R), or solid-state (molarVolumeCm3PerMol + dEdxVolts).",
    );
  }

  const dIonM2PerSec = dIonCm2PerSec * 1e-4;
  const characteristicDiffusionTimeSec =
    diffusionLengthCm !== undefined
      ? (diffusionLengthCm * diffusionLengthCm) / dIonCm2PerSec
      : null;

  return {
    diffusionModel,
    dIonCm2PerSec,
    dIonM2PerSec,
    effectiveConcentrationMolPerCm3,
    characteristicDiffusionTimeSec,
  };
}

interface NormalizedWarburgPoint {
  readonly frequencyHz: number;
  readonly omegaRadPerSec: number;
  readonly invSqrtOmega: number;
  readonly zRealOhm: number;
  readonly zImagNegOhm: number | null;
}

/**
 * Automatically selects the contiguous lowest-frequency Warburg diffusion tail
 * from points sorted by ascending frequency (index 0 = lowest frequency, largest ω^-1/2).
 */
function selectAutoLowFrequencyWarburgTail(
  sortedAscByFreq: ReadonlyArray<NormalizedWarburgPoint>,
  minTailPoints: number,
): ReadonlyArray<NormalizedWarburgPoint> {
  if (sortedAscByFreq.length <= minTailPoints) {
    return sortedAscByFreq;
  }

  const hasAllImag = sortedAscByFreq.every((pt) => pt.zImagNegOhm !== null);

  // Determine maximum prefix still inside the diffusive regime (before semicircle downward bend).
  let maxCandidateLen = sortedAscByFreq.length;
  if (hasAllImag) {
    for (let i = 1; i < sortedAscByFreq.length; i += 1) {
      // Going from higher freq (i) to lower freq (i - 1): both Z' and -Z'' must increase near 45°.
      const dReal = sortedAscByFreq[i - 1].zRealOhm - sortedAscByFreq[i].zRealOhm;
      const dImagNeg =
        (sortedAscByFreq[i - 1].zImagNegOhm as number) -
        (sortedAscByFreq[i].zImagNegOhm as number);
      if (dReal <= 0 || dImagNeg <= 0) {
        maxCandidateLen = Math.max(minTailPoints, i);
        break;
      }
      const ratio = dImagNeg / dReal;
      if (ratio < 0.65 || ratio > 1.55) {
        maxCandidateLen = Math.max(minTailPoints, i);
        break;
      }
    }
  }

  let bestLen = minTailPoints;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let len = minTailPoints; len <= maxCandidateLen; len += 1) {
    const slice = sortedAscByFreq.slice(0, len);
    const xs = slice.map((p) => p.invSqrtOmega);
    const ys = slice.map((p) => p.zRealOhm);
    const olsRe = fitLinearOls(xs, ys);
    if (olsRe.slope <= 0) {
      continue;
    }

    let anglePenalty = 0;
    if (hasAllImag) {
      const imYs = slice.map((p) => p.zImagNegOhm as number);
      const olsIm = fitLinearOls(xs, imYs);
      if (olsIm.slope <= 0) {
        continue;
      }
      const slopeRatio = olsRe.slope / olsIm.slope;
      anglePenalty = Math.abs(Math.log(slopeRatio)) * 0.08;
    }

    // Strongly prioritize asymptotic linearity R^2, with a tiny tie-breaker favoring broader low-freq span
    // only while R^2 stays essentially indistinguishable from ideal linearity.
    const score = olsRe.rSquared - anglePenalty + 1e-5 * Math.min(len, 8);
    if (score > bestScore) {
      bestScore = score;
      bestLen = len;
    }
  }

  return sortedAscByFreq.slice(0, bestLen);
}

export function extractWarburgIonDiffusivity(
  input: ExtractWarburgDiffusivityInput,
): WarburgExtractionResult {
  const {
    points,
    tailSelection = "all",
    maxFrequencyHz,
    minTailPoints = 4,
  } = input;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error("Warburg extraction requires at least 2 EIS impedance points.");
  }
  if (
    maxFrequencyHz !== undefined &&
    (!Number.isFinite(maxFrequencyHz) || maxFrequencyHz <= 0)
  ) {
    throw new Error("maxFrequencyHz must be a finite positive frequency in Hz.");
  }
  if (!Number.isInteger(minTailPoints) || minTailPoints < 2) {
    throw new Error("minTailPoints must be an integer >= 2.");
  }

  const normalizedAll: NormalizedWarburgPoint[] = points.map((pt, idx) => {
    if (
      !pt ||
      !Number.isFinite(pt.frequencyHz) ||
      pt.frequencyHz <= 0 ||
      !Number.isFinite(pt.zRealOhm)
    ) {
      throw new Error(`Invalid frequencyHz or zRealOhm at index ${idx}.`);
    }
    let zImagNegOhm: number | null = null;
    if (pt.zImagNegOhm !== undefined) {
      if (!Number.isFinite(pt.zImagNegOhm)) {
        throw new Error(`Invalid non-finite zImagNegOhm at index ${idx}.`);
      }
      zImagNegOhm = pt.zImagNegOhm;
    } else if (pt.zImagOhm !== undefined) {
      if (!Number.isFinite(pt.zImagOhm)) {
        throw new Error(`Invalid non-finite zImagOhm at index ${idx}.`);
      }
      zImagNegOhm = -pt.zImagOhm;
    }

    const omegaRadPerSec = 2 * Math.PI * pt.frequencyHz;
    return {
      frequencyHz: pt.frequencyHz,
      omegaRadPerSec,
      invSqrtOmega: 1 / Math.sqrt(omegaRadPerSec),
      zRealOhm: pt.zRealOhm,
      zImagNegOhm,
    };
  });

  const freqFiltered =
    maxFrequencyHz !== undefined
      ? normalizedAll.filter((pt) => pt.frequencyHz <= maxFrequencyHz)
      : normalizedAll;

  if (freqFiltered.length < 2) {
    throw new Error(
      "At least 2 EIS points must remain after applying maxFrequencyHz cutoff.",
    );
  }

  const sortedAscByFreq = [...freqFiltered].sort(
    (a, b) => a.frequencyHz - b.frequencyHz,
  );

  const selected =
    tailSelection === "auto_low_freq"
      ? selectAutoLowFrequencyWarburgTail(
          sortedAscByFreq,
          Math.min(minTailPoints, sortedAscByFreq.length),
        )
      : sortedAscByFreq;

  const invSqrtOmegas = selected.map((pt) => pt.invSqrtOmega);
  const zReals = selected.map((pt) => pt.zRealOhm);
  const realFit = fitLinearOls(invSqrtOmegas, zReals);

  if (realFit.slope <= 0) {
    throw new Error(
      "Extracted Warburg coefficient σ_W must be strictly positive (Z' must increase with ω^-1/2 at low frequency).",
    );
  }

  const sigmaWarburgOhmPerSqrtSec = realFit.slope;
  const warburgAdmittanceY0SiemensSqrtSec =
    1 / (Math.SQRT2 * sigmaWarburgOhmPerSqrtSec);

  const hasCompleteImag = selected.every((pt) => pt.zImagNegOhm !== null);
  let zImagNegSlopeOhmPerSqrtSec: number | null = null;
  let zImagNegInterceptOhm: number | null = null;
  let zImagNegRSquared: number | null = null;
  let realToImagSlopeRatio: number | null = null;
  let nyquistTailAngleDeg: number | null = null;
  let isIdeal45DegWarburgTail: boolean | null = null;

  if (hasCompleteImag) {
    const zImags = selected.map((pt) => pt.zImagNegOhm as number);
    const imagFit = fitLinearOls(invSqrtOmegas, zImags);
    zImagNegSlopeOhmPerSqrtSec = imagFit.slope;
    zImagNegInterceptOhm = imagFit.intercept;
    zImagNegRSquared = imagFit.rSquared;

    if (imagFit.slope > 0) {
      realToImagSlopeRatio = sigmaWarburgOhmPerSqrtSec / imagFit.slope;
    }
    // Regress -Z'' against Z' across the selected Warburg tail for Nyquist phase angle
    const nyquistLine = fitLinearOls(zReals, zImags);
    nyquistTailAngleDeg = (Math.atan(nyquistLine.slope) * 180) / Math.PI;
    isIdeal45DegWarburgTail =
      nyquistTailAngleDeg >= 37.0 && nyquistTailAngleDeg <= 53.0;
  }

  const hasDiffusivityInputs =
    input.concentrationMolPerCm3 !== undefined ||
    input.concentrationMolPerL !== undefined ||
    input.oxidizedConcentrationMolPerCm3 !== undefined ||
    input.oxidizedConcentrationMolPerL !== undefined ||
    input.reducedConcentrationMolPerCm3 !== undefined ||
    input.reducedConcentrationMolPerL !== undefined ||
    input.molarVolumeCm3PerMol !== undefined ||
    input.dEdxVolts !== undefined;

  let diffusionResult: WarburgIonDiffusivityResult | null = null;
  if (hasDiffusivityInputs) {
    if (input.electrodeAreaCm2 === undefined) {
      throw new Error(
        "electrodeAreaCm2 is required when computing D_ion from Warburg impedance.",
      );
    }
    diffusionResult = computeIonDiffusivityFromWarburg({
      ...input,
      electrodeAreaCm2: input.electrodeAreaCm2,
      sigmaWarburgOhmPerSqrtSec,
    });
  }

  const regressionPoints: WarburgRegressionPoint[] = selected.map((pt) => ({
    frequencyHz: pt.frequencyHz,
    omegaRadPerSec: pt.omegaRadPerSec,
    invSqrtOmega: pt.invSqrtOmega,
    zRealOhm: pt.zRealOhm,
    fittedZRealOhm: realFit.intercept + sigmaWarburgOhmPerSqrtSec * pt.invSqrtOmega,
    zImagNegOhm: pt.zImagNegOhm,
    fittedZImagNegOhm:
      hasCompleteImag &&
      zImagNegInterceptOhm !== null &&
      zImagNegSlopeOhmPerSqrtSec !== null
        ? zImagNegInterceptOhm + zImagNegSlopeOhmPerSqrtSec * pt.invSqrtOmega
        : null,
  }));

  return {
    sigmaWarburgOhmPerSqrtSec,
    warburgAdmittanceY0SiemensSqrtSec,
    zRealInterceptOhm: realFit.intercept,
    zRealRSquared: realFit.rSquared,
    zImagNegSlopeOhmPerSqrtSec,
    zImagNegInterceptOhm,
    zImagNegRSquared,
    realToImagSlopeRatio,
    nyquistTailAngleDeg,
    isIdeal45DegWarburgTail,
    selectedPointCount: selected.length,
    frequencyWindowHz: [
      selected[0].frequencyHz,
      selected[selected.length - 1].frequencyHz,
    ],
    diffusionModelUsed: diffusionResult?.diffusionModel ?? null,
    dIonCm2PerSec: diffusionResult?.dIonCm2PerSec ?? null,
    dIonM2PerSec: diffusionResult?.dIonM2PerSec ?? null,
    characteristicDiffusionTimeSec:
      diffusionResult?.characteristicDiffusionTimeSec ?? null,
    regressionPoints,
  };
}

// ============================================================================
// 4. Damped Levenberg-Marquardt CNLS Fitter for R_s + (CPE || (R_ct + Z_W))
// ============================================================================

export interface MeasuredEisNyquistPoint {
  readonly frequencyHz: number;
  /** Real part of measured impedance Z'(ω) in Ohm. */
  readonly zRealOhm: number;
  /** Negated imaginary part -Z''(ω) in Ohm (provide either zImagNegOhm or zImagOhm). */
  readonly zImagNegOhm?: number;
  /** Signed imaginary part Z''(ω) in Ohm (used if zImagNegOhm is omitted). */
  readonly zImagOhm?: number;
}

export interface FitEisCpeWarburgInput {
  readonly points: ReadonlyArray<MeasuredEisNyquistPoint>;
  /** Whether to fit semi-infinite Warburg element σ_W (defaults to true). */
  readonly includeWarburg?: boolean;
  /** Optional geometric electrode area A_geo in cm^2 (forwarded to Brug C_eff). */
  readonly electrodeAreaCm2?: number;
  /** Optional specific double-layer capacitance C_s in µF cm^-2 (forwarded to Brug C_eff). */
  readonly specificCapacitanceUfPerCm2?: number;
  readonly maxIterations?: number;
  readonly tolerance?: number;
}

export interface FittedEisNyquistPoint {
  readonly frequencyHz: number;
  readonly zRealOhm: number;
  readonly zImagNegOhm: number;
  readonly fittedZRealOhm: number;
  readonly fittedZImagNegOhm: number;
  readonly complexResidualOhm: number;
}

export interface EisCpeWarburgFitResult {
  readonly rsOhm: number;
  readonly rctOhm: number;
  readonly cpeQ: number;
  readonly cpeExponentN: number;
  readonly sigmaWarburgOhmPerSqrtSec: number;
  readonly brugCapacitance: BrugCapacitanceResult | null;
  readonly rmseOhm: number;
  readonly componentRmseOhm: number;
  readonly rSquaredComplex: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly fittedPoints: ReadonlyArray<FittedEisNyquistPoint>;
}

/** Solves an m x m linear system A * x = b using Gaussian elimination with partial pivoting. */
function solveLinearSystem(
  matrix: ReadonlyArray<ReadonlyArray<number>>,
  rhs: ReadonlyArray<number>,
): number[] | null {
  const m = rhs.length;
  const aug: number[][] = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < m; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < m; r += 1) {
      const candidate = Math.abs(aug[r][col]);
      if (candidate > maxVal) {
        maxVal = candidate;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-18 || !Number.isFinite(maxVal)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let r = col + 1; r < m; r += 1) {
      const factor = aug[r][col] / pivot;
      for (let c = col; c <= m; c += 1) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const x = new Array<number>(m).fill(0);
  for (let r = m - 1; r >= 0; r -= 1) {
    let sum = aug[r][m];
    for (let c = r + 1; c < m; c += 1) {
      sum -= aug[r][c] * x[c];
    }
    x[r] = sum / aug[r][r];
    if (!Number.isFinite(x[r])) {
      return null;
    }
  }
  return x;
}

interface InternalMeasuredPoint {
  readonly frequencyHz: number;
  readonly omega: number;
  readonly invSqrtOmega: number;
  readonly zReal: number;
  readonly zImagNeg: number;
}

/**
 * Parameter vector θ = [rsOhm, ln(rctOhm), ln(cpeQ), cpeExponentN, (optional) sigmaW]
 */
function projectTheta(theta: ReadonlyArray<number>, includeWarburg: boolean): number[] {
  const projected = [
    Math.max(0, theta[0]),
    Math.max(-20, Math.min(25, theta[1])),
    Math.max(-30, Math.min(10, theta[2])),
    Math.max(0.1, Math.min(1.0, theta[3])),
  ];
  if (includeWarburg) {
    projected.push(Math.max(0, theta[4]));
  }
  return projected;
}

function evaluateResidualsForTheta(
  points: ReadonlyArray<InternalMeasuredPoint>,
  theta: ReadonlyArray<number>,
  includeWarburg: boolean,
): { readonly residuals: number[]; readonly sse: number } {
  const rs = theta[0];
  const rct = Math.exp(theta[1]);
  const q = Math.exp(theta[2]);
  const n = theta[3];
  const sigmaW = includeWarburg ? theta[4] : 0;

  const halfNPi = 0.5 * n * Math.PI;
  const cosHalf = Math.cos(halfNPi);
  const sinHalf = Math.sin(halfNPi);

  const residuals = new Array<number>(points.length * 2);
  let sse = 0;

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const w = sigmaW * pt.invSqrtOmega;
    const rF = rct + w;
    const xF = -w;
    const fMagSq = rF * rF + xF * xF;

    const gF = rF / fMagSq;
    const bF = -xF / fMagSq;

    const qOmegaN = q * Math.pow(pt.omega, n);
    const gTot = qOmegaN * cosHalf + gF;
    const bTot = qOmegaN * sinHalf + bF;
    const yMagSq = gTot * gTot + bTot * bTot;

    const zRealHat = rs + gTot / yMagSq;
    const zImagNegHat = bTot / yMagSq;

    const rRe = zRealHat - pt.zReal;
    const rIm = zImagNegHat - pt.zImagNeg;
    residuals[2 * i] = rRe;
    residuals[2 * i + 1] = rIm;
    sse += rRe * rRe + rIm * rIm;
  }

  return { residuals, sse };
}

function buildInitialSeeds(
  sortedDescByFreq: ReadonlyArray<InternalMeasuredPoint>,
  includeWarburg: boolean,
): number[][] {
  const count = sortedDescByFreq.length;
  const minZReal = Math.min(...sortedDescByFreq.map((p) => p.zReal));
  const maxZReal = Math.max(...sortedDescByFreq.map((p) => p.zReal));
  const rs0 = Math.max(0, Math.min(sortedDescByFreq[0].zReal, minZReal) * 0.98);

  // Estimate σ_W from lowest-frequency tail increments
  let sigmaTail = 0;
  if (includeWarburg && count >= 3) {
    const lowA = sortedDescByFreq[count - 1];
    const lowB = sortedDescByFreq[count - Math.min(3, count)];
    const dInvSqrt = lowA.invSqrtOmega - lowB.invSqrtOmega;
    const dRe = lowA.zReal - lowB.zReal;
    const dIm = lowA.zImagNeg - lowB.zImagNeg;
    if (dInvSqrt > 1e-12 && dRe > 0 && dIm > 0) {
      sigmaTail = Math.max(0, 0.5 * (dRe / dInvSqrt + dIm / dInvSqrt));
    }
  }

  // Seed 1: Direct high-to-low frequency local peak & valley detection
  let peakIdx = 0;
  for (let i = 1; i < count - 1; i += 1) {
    if (
      sortedDescByFreq[i].zImagNeg >= sortedDescByFreq[i - 1].zImagNeg &&
      sortedDescByFreq[i].zImagNeg >= sortedDescByFreq[i + 1].zImagNeg
    ) {
      peakIdx = i;
      break;
    }
  }
  if (peakIdx === 0) {
    for (let i = 1; i < count; i += 1) {
      if (sortedDescByFreq[i].zImagNeg > sortedDescByFreq[peakIdx].zImagNeg) {
        peakIdx = i;
      }
    }
  }

  let valleyIdx = peakIdx;
  for (let i = peakIdx + 1; i < count; i += 1) {
    if (sortedDescByFreq[i].zImagNeg <= sortedDescByFreq[valleyIdx].zImagNeg) {
      valleyIdx = i;
    } else {
      break;
    }
  }

  const peakPt = sortedDescByFreq[peakIdx];
  const valleyPt = sortedDescByFreq[valleyIdx];
  const rctFromPeak = Math.max(1e-3, 2 * (peakPt.zReal - rs0));
  const rctFromValley = Math.max(1e-3, valleyPt.zReal - rs0);
  const rct1 = Math.max(rctFromPeak, rctFromValley);
  const tanQuarterNPi = Math.max(0.15, Math.min(1.0, (2 * peakPt.zImagNeg) / rct1));
  const n1 = Math.max(0.4, Math.min(1.0, (4 / Math.PI) * Math.atan(tanQuarterNPi)));
  const q1 = Math.max(1e-11, 1 / (rct1 * Math.pow(peakPt.omega, n1)));

  const seed1 = projectTheta(
    [rs0, Math.log(rct1), Math.log(q1), n1, sigmaTail],
    includeWarburg,
  );

  // Seed 2: Warburg-stripped arc initialization (handles overlapping Warburg + fast charge transfer)
  const stripped = sortedDescByFreq.map((pt) => ({
    omega: pt.omega,
    zRe: Math.max(rs0, pt.zReal - sigmaTail * pt.invSqrtOmega),
    zImNeg: Math.max(0, pt.zImagNeg - sigmaTail * pt.invSqrtOmega),
  }));
  let sPeakIdx = 0;
  for (let i = 1; i < stripped.length; i += 1) {
    if (stripped[i].zImNeg > stripped[sPeakIdx].zImNeg) {
      sPeakIdx = i;
    }
  }
  const rct2 = Math.max(
    1e-3,
    stripped[stripped.length - 1].zRe - rs0,
    2 * (stripped[sPeakIdx].zRe - rs0),
    0.25 * (maxZReal - rs0),
  );
  const tan2 = Math.max(0.15, Math.min(1.0, (2 * stripped[sPeakIdx].zImNeg) / rct2));
  const n2 = Math.max(0.4, Math.min(1.0, (4 / Math.PI) * Math.atan(tan2)));
  const q2 = Math.max(1e-11, 1 / (rct2 * Math.pow(stripped[sPeakIdx].omega, n2)));

  const seed2 = projectTheta(
    [rs0, Math.log(rct2), Math.log(q2), n2, sigmaTail * 0.8],
    includeWarburg,
  );

  return [seed1, seed2];
}

function runLevenbergMarquardtFromSeed(
  points: ReadonlyArray<InternalMeasuredPoint>,
  initialSeed: ReadonlyArray<number>,
  includeWarburg: boolean,
  maxIterations: number,
  tolerance: number,
): {
  readonly theta: number[];
  readonly sse: number;
  readonly iterations: number;
  readonly converged: boolean;
} {
  const m = includeWarburg ? 5 : 4;
  const nRes = points.length * 2;
  let theta = projectTheta(initialSeed, includeWarburg);
  let current = evaluateResidualsForTheta(points, theta, includeWarburg);
  let lambda = 1e-3;
  let converged = false;
  let iter = 0;

  for (iter = 1; iter <= maxIterations; iter += 1) {
    // Boundary-aware numerical Jacobian J (nRes x m)
    const jacobian: number[][] = Array.from({ length: nRes }, () =>
      new Array<number>(m).fill(0),
    );

    for (let j = 0; j < m; j += 1) {
      const baseVal = theta[j];
      const step =
        j === 1 || j === 2 || j === 3
          ? 1e-6
          : Math.max(1e-7, 1e-6 * Math.abs(baseVal));

      const lowerBound = j === 0 || j === 4 ? 0 : j === 3 ? 0.1 : -35;
      const upperBound = j === 3 ? 1.0 : j === 1 ? 25 : j === 2 ? 10 : Number.POSITIVE_INFINITY;

      let denom: number;
      let resPlus: number[];
      let resMinus: number[];

      if (baseVal - step < lowerBound) {
        const thetaPlus = [...theta];
        thetaPlus[j] = Math.min(upperBound, baseVal + step);
        resPlus = evaluateResidualsForTheta(points, thetaPlus, includeWarburg).residuals;
        resMinus = current.residuals;
        denom = thetaPlus[j] - baseVal;
      } else if (baseVal + step > upperBound) {
        const thetaMinus = [...theta];
        thetaMinus[j] = Math.max(lowerBound, baseVal - step);
        resPlus = current.residuals;
        resMinus = evaluateResidualsForTheta(points, thetaMinus, includeWarburg).residuals;
        denom = baseVal - thetaMinus[j];
      } else {
        const thetaPlus = [...theta];
        const thetaMinus = [...theta];
        thetaPlus[j] = baseVal + step;
        thetaMinus[j] = baseVal - step;
        resPlus = evaluateResidualsForTheta(points, thetaPlus, includeWarburg).residuals;
        resMinus = evaluateResidualsForTheta(points, thetaMinus, includeWarburg).residuals;
        denom = 2 * step;
      }

      for (let i = 0; i < nRes; i += 1) {
        jacobian[i][j] = (resPlus[i] - resMinus[i]) / denom;
      }
    }

    const jtj: number[][] = Array.from({ length: m }, () =>
      new Array<number>(m).fill(0),
    );
    const negJtr = new Array<number>(m).fill(0);

    for (let i = 0; i < nRes; i += 1) {
      const ri = current.residuals[i];
      const row = jacobian[i];
      for (let r = 0; r < m; r += 1) {
        negJtr[r] -= row[r] * ri;
        for (let c = r; c < m; c += 1) {
          jtj[r][c] += row[r] * row[c];
        }
      }
    }
    for (let r = 0; r < m; r += 1) {
      for (let c = 0; c < r; c += 1) {
        jtj[r][c] = jtj[c][r];
      }
    }

    let accepted = false;
    for (let subTry = 0; subTry < 10; subTry += 1) {
      const damped = jtj.map((row, idx) =>
        row.map((val, colIdx) =>
          idx === colIdx ? val + lambda * Math.max(1e-6, val) : val,
        ),
      );

      const delta = solveLinearSystem(damped, negJtr);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const trialTheta = projectTheta(
        theta.map((v, idx) => v + delta[idx]),
        includeWarburg,
      );
      const actualStepNorm = Math.hypot(
        ...trialTheta.map((v, idx) => v - theta[idx]),
      );
      const paramScale = 1 + Math.hypot(...theta);

      const trialEval = evaluateResidualsForTheta(
        points,
        trialTheta,
        includeWarburg,
      );

      if (trialEval.sse < current.sse) {
        const relImprovement =
          (current.sse - trialEval.sse) / Math.max(1e-24, current.sse);
        theta = trialTheta;
        current = trialEval;
        lambda = Math.max(1e-12, lambda / 3);
        accepted = true;

        if (
          actualStepNorm / paramScale < tolerance ||
          current.sse < 1e-26 ||
          (relImprovement < tolerance * tolerance &&
            actualStepNorm / paramScale < Math.sqrt(tolerance))
        ) {
          converged = true;
        }
        break;
      }

      if (actualStepNorm / paramScale < tolerance * 0.1) {
        converged = true;
        accepted = true;
        break;
      }

      lambda *= 5;
      if (lambda > 1e12) {
        break;
      }
    }

    if (converged || !accepted) {
      break;
    }
  }

  return {
    theta,
    sse: current.sse,
    iterations: Math.min(iter, maxIterations),
    converged: converged || current.sse < 1e-20,
  };
}

export function fitEisCpeWarburgCircuit(
  input: FitEisCpeWarburgInput | ReadonlyArray<MeasuredEisNyquistPoint>,
): EisCpeWarburgFitResult {
  const normalizedInput: FitEisCpeWarburgInput = Array.isArray(input)
    ? { points: input }
    : (input as FitEisCpeWarburgInput);

  const {
    points,
    includeWarburg = true,
    electrodeAreaCm2,
    specificCapacitanceUfPerCm2,
    maxIterations = 120,
    tolerance = 1e-10,
  } = normalizedInput;

  const minRequiredPoints = includeWarburg ? 4 : 3;
  if (!Array.isArray(points) || points.length < minRequiredPoints) {
    throw new Error(
      `EIS CNLS circuit fitting requires at least ${minRequiredPoints} Nyquist impedance points.`,
    );
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new Error("maxIterations must be a positive integer.");
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error("tolerance must be a finite positive number.");
  }

  const parsed: InternalMeasuredPoint[] = points.map((pt, idx) => {
    if (
      !pt ||
      !Number.isFinite(pt.frequencyHz) ||
      pt.frequencyHz <= 0 ||
      !Number.isFinite(pt.zRealOhm)
    ) {
      throw new Error(`Invalid Nyquist point at index ${idx}.`);
    }
    let zImagNeg: number;
    if (pt.zImagNegOhm !== undefined) {
      if (!Number.isFinite(pt.zImagNegOhm)) {
        throw new Error(`Invalid non-finite zImagNegOhm at index ${idx}.`);
      }
      zImagNeg = pt.zImagNegOhm;
    } else if (pt.zImagOhm !== undefined) {
      if (!Number.isFinite(pt.zImagOhm)) {
        throw new Error(`Invalid non-finite zImagOhm at index ${idx}.`);
      }
      zImagNeg = -pt.zImagOhm;
    } else {
      throw new Error(
        `Either zImagNegOhm or zImagOhm must be provided at index ${idx}.`,
      );
    }

    const omega = 2 * Math.PI * pt.frequencyHz;
    return {
      frequencyHz: pt.frequencyHz,
      omega,
      invSqrtOmega: 1 / Math.sqrt(omega),
      zReal: pt.zRealOhm,
      zImagNeg,
    };
  });

  const sortedDesc = [...parsed].sort((a, b) => b.frequencyHz - a.frequencyHz);
  const seeds = buildInitialSeeds(sortedDesc, includeWarburg);

  let bestRun = runLevenbergMarquardtFromSeed(
    parsed,
    seeds[0],
    includeWarburg,
    maxIterations,
    tolerance,
  );

  // Always check Seed 2 unless Seed 1 already achieved near-machine-zero SSE
  if (bestRun.sse > 1e-18) {
    const secondRun = runLevenbergMarquardtFromSeed(
      parsed,
      seeds[1],
      includeWarburg,
      maxIterations,
      tolerance,
    );
    if (secondRun.sse < bestRun.sse) {
      bestRun = secondRun;
    }
  }

  const rsOhm = bestRun.theta[0];
  const rctOhm = Math.exp(bestRun.theta[1]);
  const cpeQ = Math.exp(bestRun.theta[2]);
  const cpeExponentN = bestRun.theta[3];
  const sigmaWarburgOhmPerSqrtSec = includeWarburg ? bestRun.theta[4] : 0;

  const evaluated = evaluateEisCpeWarburgSpectrum(
    parsed.map((p) => p.frequencyHz),
    {
      rsOhm,
      rctOhm,
      cpeQ,
      cpeExponentN,
      sigmaWarburgOhmPerSqrtSec,
      electrodeAreaCm2,
      specificCapacitanceUfPerCm2,
    },
  );

  let meanRe = 0;
  let meanIm = 0;
  for (const pt of parsed) {
    meanRe += pt.zReal;
    meanIm += pt.zImagNeg;
  }
  meanRe /= parsed.length;
  meanIm /= parsed.length;

  let ssTot = 0;
  let ssRes = 0;
  const fittedPoints: FittedEisNyquistPoint[] = parsed.map((pt, idx) => {
    const modelPt = evaluated.points[idx];
    const dRe = modelPt.zRealOhm - pt.zReal;
    const dIm = modelPt.zImagNegOhm - pt.zImagNeg;
    const errSq = dRe * dRe + dIm * dIm;
    ssRes += errSq;
    ssTot +=
      (pt.zReal - meanRe) * (pt.zReal - meanRe) +
      (pt.zImagNeg - meanIm) * (pt.zImagNeg - meanIm);

    return {
      frequencyHz: pt.frequencyHz,
      zRealOhm: pt.zReal,
      zImagNegOhm: pt.zImagNeg,
      fittedZRealOhm: modelPt.zRealOhm,
      fittedZImagNegOhm: modelPt.zImagNegOhm,
      complexResidualOhm: Math.sqrt(errSq),
    };
  });

  const rmseOhm = Math.sqrt(ssRes / parsed.length);
  const componentRmseOhm = Math.sqrt(ssRes / (2 * parsed.length));
  const rSquaredComplex =
    ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : ssRes <= 1e-24 ? 1 : 0;

  return {
    rsOhm,
    rctOhm,
    cpeQ,
    cpeExponentN,
    sigmaWarburgOhmPerSqrtSec,
    brugCapacitance: evaluated.brugCapacitance,
    rmseOhm,
    componentRmseOhm,
    rSquaredComplex,
    iterations: bestRun.iterations,
    converged: bestRun.converged,
    fittedPoints,
  };
}
