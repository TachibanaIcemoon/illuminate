/**
 * Deterministic Rotating Disk Electrode (RDE) Koutecky-Levich & Rotating Ring-Disk
 * Electrode (RRDE) numerical electrochemistry engine:
 *
 *  1. Levich convective-diffusion mass-transport limiting current density:
 *       j_L [mA cm^-2] = 1000 * 0.62 * n * F * C0 * D^(2/3) * nu^(-1/6) * omega^(1/2)
 *     with literature-standard O2-saturated 0.1 M KOH and 0.1 M HClO4 presets (298.15 K).
 *  2. Multi-rpm Koutecky-Levich linear regression of 1/|j| vs omega^(-1/2):
 *       1/|j| = 1/|j_k| + 1 / (B * omega^(1/2))
 *     extracting kinetic current density j_k, catalyst mass activity, Levich constant B,
 *     and apparent electron-transfer number n (plus multi-potential K-L sweep analysis).
 *  3. RRDE generator-collector ORR pathway analysis:
 *       n = 4 * I_D / (I_D + I_R / N)
 *       %H2O2 = 200 * (I_R / N) / (I_D + I_R / N)
 *       FE_H2O2% = 100 * (I_R / N) / I_D
 *     including background-current subtraction, potential-windowed LSV sweeps, and
 *     empirical ferro/ferricyanide collection-efficiency (N) calibration.
 */

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/**
 * Canonical Bard & Faulkner Levich hydrodynamic prefactor (0.620) when angular
 * velocity omega is expressed in rad s^-1 and D, nu, C0 are in CGS-molar units.
 */
export const DEFAULT_LEVICH_CONSTANT_RAD_PER_SEC = 0.62;

export type O2ElectrolytePresetId = "0.1M_KOH" | "0.1M_HClO4";

export interface ElectrolyteMassTransportParams {
  /** Bulk dissolved reactant (O2) diffusion coefficient D in cm^2 s^-1. */
  readonly diffusionCoefficientCm2PerSec: number;
  /** Electrolyte kinematic viscosity nu in cm^2 s^-1. */
  readonly kinematicViscosityCm2PerSec: number;
  /** Bulk dissolved reactant (O2) concentration C0 in mol cm^-3 (1 mM = 1e-6 mol cm^-3). */
  readonly bulkConcentrationMolPerCm3: number;
  /** Hydrodynamic Levich prefactor for omega in rad s^-1 (defaults to 0.62). */
  readonly levichConstant?: number;
}

/**
 * Benchmark 25 degC (298.15 K), 1 atm O2-saturated aqueous electrolyte parameters:
 * - 0.1M_KOH: Davis, Horvath & Tobias, Electrochim. Acta 1967, 12, 287;
 *             Liang et al., Nat. Mater. 2011, 10, 780 (D = 1.9e-5 cm^2/s, nu = 0.01 cm^2/s, C0 = 1.2e-6 mol/cm^3).
 * - 0.1M_HClO4: Gasteiger et al., Appl. Catal. B 2005, 56, 9;
 *               Takahashi & Kocha, J. Power Sources 2010, 195, 6312 (D = 1.93e-5 cm^2/s, nu = 0.01009 cm^2/s, C0 = 1.26e-6 mol/cm^3).
 */
export const O2_SATURATED_ELECTROLYTE_PRESETS: Readonly<
  Record<O2ElectrolytePresetId, Required<ElectrolyteMassTransportParams>>
> = {
  "0.1M_KOH": {
    diffusionCoefficientCm2PerSec: 1.9e-5,
    kinematicViscosityCm2PerSec: 0.01,
    bulkConcentrationMolPerCm3: 1.2e-6,
    levichConstant: DEFAULT_LEVICH_CONSTANT_RAD_PER_SEC,
  },
  "0.1M_HClO4": {
    diffusionCoefficientCm2PerSec: 1.93e-5,
    kinematicViscosityCm2PerSec: 0.01009,
    bulkConcentrationMolPerCm3: 1.26e-6,
    levichConstant: DEFAULT_LEVICH_CONSTANT_RAD_PER_SEC,
  },
};

const RPM_TO_RAD_PER_SEC = (2 * Math.PI) / 60;
const SQRT_RPM_TO_RAD_PER_SEC = Math.sqrt(RPM_TO_RAD_PER_SEC);
const MASS_TRANSPORT_INTERCEPT_EPSILON = 1e-12;

// ============================================================================
// 1. Hydrodynamic Rotation & Levich Mass-Transport Helpers
// ============================================================================

/** Converts electrode rotation rate from revolutions per minute (rpm) to angular velocity omega (rad s^-1). */
export function rpmToRadPerSec(rotationRpm: number): number {
  if (!Number.isFinite(rotationRpm) || rotationRpm <= 0) {
    throw new Error("rotationRpm must be a finite positive number.");
  }
  return rotationRpm * RPM_TO_RAD_PER_SEC;
}

/** Converts angular velocity omega (rad s^-1) to revolutions per minute (rpm). */
export function radPerSecToRpm(omegaRadPerSec: number): number {
  if (!Number.isFinite(omegaRadPerSec) || omegaRadPerSec <= 0) {
    throw new Error("omegaRadPerSec must be a finite positive number.");
  }
  return omegaRadPerSec / RPM_TO_RAD_PER_SEC;
}

function resolveRotationCoordinates(
  point: { readonly rotationRpm?: number; readonly omegaRadPerSec?: number },
  label: string,
): { readonly rotationRpm: number; readonly omegaRadPerSec: number } {
  const hasRpm = point.rotationRpm !== undefined;
  const hasOmega = point.omegaRadPerSec !== undefined;

  if (!hasRpm && !hasOmega) {
    throw new Error(`${label} must specify either rotationRpm or omegaRadPerSec.`);
  }

  if (hasRpm && (!Number.isFinite(point.rotationRpm) || (point.rotationRpm as number) <= 0)) {
    throw new Error(`${label} rotationRpm must be a finite positive number.`);
  }
  if (
    hasOmega &&
    (!Number.isFinite(point.omegaRadPerSec) || (point.omegaRadPerSec as number) <= 0)
  ) {
    throw new Error(`${label} omegaRadPerSec must be a finite positive number.`);
  }

  if (hasRpm && hasOmega) {
    const expectedOmega = (point.rotationRpm as number) * RPM_TO_RAD_PER_SEC;
    const actualOmega = point.omegaRadPerSec as number;
    if (Math.abs(actualOmega - expectedOmega) / expectedOmega > 1e-4) {
      throw new Error(
        `${label} specifies inconsistent rotationRpm (${point.rotationRpm}) and omegaRadPerSec (${actualOmega}).`,
      );
    }
    return {
      rotationRpm: point.rotationRpm as number,
      omegaRadPerSec: actualOmega,
    };
  }

  if (hasRpm) {
    const rpm = point.rotationRpm as number;
    return {
      rotationRpm: rpm,
      omegaRadPerSec: rpm * RPM_TO_RAD_PER_SEC,
    };
  }

  const omega = point.omegaRadPerSec as number;
  return {
    rotationRpm: omega / RPM_TO_RAD_PER_SEC,
    omegaRadPerSec: omega,
  };
}

function resolveElectrolyteParameters(
  presetId: O2ElectrolytePresetId | undefined,
  overrides: Partial<ElectrolyteMassTransportParams> | undefined,
): {
  readonly resolvedPreset: O2ElectrolytePresetId | "custom";
  readonly parameters: Required<ElectrolyteMassTransportParams>;
} {
  const effectivePresetId: O2ElectrolytePresetId = presetId ?? "0.1M_KOH";
  const basePreset = O2_SATURATED_ELECTROLYTE_PRESETS[effectivePresetId];
  if (!basePreset) {
    throw new Error(
      `Unsupported electrolytePreset "${String(presetId)}". Expected "0.1M_KOH" or "0.1M_HClO4".`,
    );
  }

  const hasCustomOverride =
    overrides !== undefined &&
    (overrides.diffusionCoefficientCm2PerSec !== undefined ||
      overrides.kinematicViscosityCm2PerSec !== undefined ||
      overrides.bulkConcentrationMolPerCm3 !== undefined ||
      overrides.levichConstant !== undefined);

  const diffusionCoefficientCm2PerSec =
    overrides?.diffusionCoefficientCm2PerSec ?? basePreset.diffusionCoefficientCm2PerSec;
  const kinematicViscosityCm2PerSec =
    overrides?.kinematicViscosityCm2PerSec ?? basePreset.kinematicViscosityCm2PerSec;
  const bulkConcentrationMolPerCm3 =
    overrides?.bulkConcentrationMolPerCm3 ?? basePreset.bulkConcentrationMolPerCm3;
  const levichConstant = overrides?.levichConstant ?? basePreset.levichConstant;

  if (!Number.isFinite(diffusionCoefficientCm2PerSec) || diffusionCoefficientCm2PerSec <= 0) {
    throw new Error("diffusionCoefficientCm2PerSec (D) must be a finite positive number.");
  }
  if (!Number.isFinite(kinematicViscosityCm2PerSec) || kinematicViscosityCm2PerSec <= 0) {
    throw new Error("kinematicViscosityCm2PerSec (nu) must be a finite positive number.");
  }
  if (!Number.isFinite(bulkConcentrationMolPerCm3) || bulkConcentrationMolPerCm3 <= 0) {
    throw new Error("bulkConcentrationMolPerCm3 (C0) must be a finite positive number.");
  }
  if (!Number.isFinite(levichConstant) || levichConstant <= 0) {
    throw new Error("levichConstant must be a finite positive number.");
  }

  return {
    resolvedPreset: hasCustomOverride ? "custom" : effectivePresetId,
    parameters: {
      diffusionCoefficientCm2PerSec,
      kinematicViscosityCm2PerSec,
      bulkConcentrationMolPerCm3,
      levichConstant,
    },
  };
}

/**
 * Computes the 1-electron Levich slope B_1 in mA cm^-2 (rad s^-1)^(-1/2):
 *   B_1 = 1000 * C_Levich * F * C0 * D^(2/3) * nu^(-1/6)
 */
function computeUnitElectronLevichSlope(
  params: Required<ElectrolyteMassTransportParams>,
): number {
  return (
    1000 *
    params.levichConstant *
    FARADAY_CONSTANT_C_PER_MOL *
    params.bulkConcentrationMolPerCm3 *
    Math.pow(params.diffusionCoefficientCm2PerSec, 2 / 3) *
    Math.pow(params.kinematicViscosityCm2PerSec, -1 / 6)
  );
}

export interface LevichLimitingCurrentInput {
  /** Stoichiometric electron-transfer number n (> 0, e.g. 4 for 4e- ORR or 2 for 2e- H2O2). */
  readonly electronTransferNumber: number;
  /** Electrode rotation speed in rpm (> 0). Required unless omegaRadPerSec is provided. */
  readonly rotationRpm?: number;
  /** Electrode angular velocity in rad s^-1 (> 0). */
  readonly omegaRadPerSec?: number;
  /** Standard O2-saturated electrolyte preset ("0.1M_KOH" or "0.1M_HClO4", defaults to "0.1M_KOH"). */
  readonly electrolytePreset?: O2ElectrolytePresetId;
  /** Optional custom D, nu, C0, or Levich prefactor overrides. */
  readonly electrolyteParameters?: Partial<ElectrolyteMassTransportParams>;
}

export interface LevichLimitingCurrentResult {
  readonly electrolytePreset: O2ElectrolytePresetId | "custom";
  readonly electrolyteParameters: Required<ElectrolyteMassTransportParams>;
  readonly rotationRpm: number;
  readonly omegaRadPerSec: number;
  readonly unitElectronLevichSlopeMaPerCm2PerRadSecHalf: number;
  readonly levichSlopeMaPerCm2PerRadSecHalf: number;
  readonly levichSlopeMaPerCm2PerRpmHalf: number;
  readonly limitingCurrentDensityMaPerCm2: number;
}

/**
 * Evaluates theoretical RDE Levich diffusion-limited current density j_L (mA cm^-2)
 * and Levich proportionality factor B at a specified rotation rate.
 */
export function computeLevichLimitingCurrentDensity(
  input: LevichLimitingCurrentInput,
): LevichLimitingCurrentResult {
  if (
    !input ||
    !Number.isFinite(input.electronTransferNumber) ||
    input.electronTransferNumber <= 0
  ) {
    throw new Error("electronTransferNumber must be a finite positive number.");
  }

  const { rotationRpm, omegaRadPerSec } = resolveRotationCoordinates(input, "Levich input");
  const { resolvedPreset, parameters } = resolveElectrolyteParameters(
    input.electrolytePreset,
    input.electrolyteParameters,
  );

  const b1 = computeUnitElectronLevichSlope(parameters);
  const bRad = input.electronTransferNumber * b1;
  const bRpm = bRad * SQRT_RPM_TO_RAD_PER_SEC;
  const limitingCurrentDensityMaPerCm2 = bRad * Math.sqrt(omegaRadPerSec);

  return {
    electrolytePreset: resolvedPreset,
    electrolyteParameters: parameters,
    rotationRpm,
    omegaRadPerSec,
    unitElectronLevichSlopeMaPerCm2PerRadSecHalf: b1,
    levichSlopeMaPerCm2PerRadSecHalf: bRad,
    levichSlopeMaPerCm2PerRpmHalf: bRpm,
    limitingCurrentDensityMaPerCm2,
  };
}

// ============================================================================
// 2. RDE Koutecky-Levich Multi-RPM Linear Regression Engine
// ============================================================================

export interface KouteckyLevichPoint {
  /** Electrode rotation speed in revolutions per minute (rpm > 0). Required unless omegaRadPerSec is provided. */
  readonly rotationRpm?: number;
  /** Electrode angular velocity in rad s^-1 (omega > 0). */
  readonly omegaRadPerSec?: number;
  /** Disk current density j in mA cm^-2 (signed cathodic < 0 or positive magnitude > 0). */
  readonly currentDensityMaPerCm2?: number;
  /** Raw disk current I_D in mA (used with diskAreaCm2 when currentDensityMaPerCm2 is omitted). */
  readonly currentMa?: number;
}

export interface TransformedKouteckyLevichPoint {
  readonly rotationRpm: number;
  readonly omegaRadPerSec: number;
  /** Koutecky-Levich abscissa x = omega^(-1/2) in (rad s^-1)^(-1/2). */
  readonly invSqrtOmegaRadSecHalf: number;
  /** Signed input disk current density j in mA cm^-2. */
  readonly currentDensityMaPerCm2: number;
  /** Unsigned disk current density magnitude |j| in mA cm^-2. */
  readonly absCurrentDensityMaPerCm2: number;
  /** Koutecky-Levich ordinate y = 1 / |j| in (mA cm^-2)^(-1). */
  readonly invAbsCurrentDensityCm2PerMa: number;
  /** Fitted ordinate y_hat = intercept + slope * omega^(-1/2) in (mA cm^-2)^(-1). */
  readonly fittedInvAbsCurrentDensityCm2PerMa: number;
  /** Mass-transport limiting current density B * omega^(1/2) implied by the fitted slope (mA cm^-2). */
  readonly fittedLimitingCurrentDensityMaPerCm2: number;
}

export interface KouteckyLevichInput {
  readonly points: ReadonlyArray<KouteckyLevichPoint>;
  /** Standard O2-saturated electrolyte preset ("0.1M_KOH" or "0.1M_HClO4", defaults to "0.1M_KOH"). */
  readonly electrolytePreset?: O2ElectrolytePresetId;
  /** Optional custom mass-transport parameters (D, nu, C0, levichConstant). */
  readonly electrolyteParameters?: Partial<ElectrolyteMassTransportParams>;
  /** Optional disk geometric area A_disk in cm^2 (required when points specify currentMa instead of currentDensityMaPerCm2). */
  readonly diskAreaCm2?: number;
  /** Optional catalyst mass loading on the disk in mg cm^-2 for mass-activity calculation (mA mg^-1 = A g^-1). */
  readonly catalystLoadingMgPerCm2?: number;
  /** Optional disk potential label (V) for this Koutecky-Levich slice. */
  readonly potentialV?: number;
}

export interface KouteckyLevichResult {
  readonly potentialV: number | null;
  readonly electrolytePreset: O2ElectrolytePresetId | "custom";
  readonly electrolyteParameters: Required<ElectrolyteMassTransportParams>;
  readonly reactionPolarity: "cathodic" | "anodic";
  /** Koutecky-Levich OLS slope d(1/|j|)/d(omega^-1/2) = 1/B in (mA cm^-2)^(-1) (rad s^-1)^(1/2). */
  readonly slopeInvMaCm2PerRadSecHalf: number;
  /** Koutecky-Levich OLS intercept 1/|j_k| in (mA cm^-2)^(-1). */
  readonly interceptInvMaCm2: number;
  readonly slopeStdError: number | null;
  readonly interceptStdError: number | null;
  readonly rmseInvMaCm2: number;
  readonly rSquared: number;
  /** Theoretical 1-electron Levich factor B_1 in mA cm^-2 (rad s^-1)^(-1/2). */
  readonly unitElectronLevichSlopeMaPerCm2PerRadSecHalf: number;
  /** Experimental Levich factor B = 1 / slope in mA cm^-2 (rad s^-1)^(-1/2). */
  readonly levichSlopeMaPerCm2PerRadSecHalf: number;
  /** Experimental Levich factor B_rpm in mA cm^-2 rpm^(-1/2). */
  readonly levichSlopeMaPerCm2PerRpmHalf: number;
  /** Apparent electron-transfer number n = B / B_1. */
  readonly electronTransferNumber: number;
  /** First-order propagated standard error of n (null when point count < 3). */
  readonly electronTransferNumberStdError: number | null;
  /** Implied 2e-/4e- ORR molar peroxide selectivity clamp(50 * (4 - n), 0, 100) in %. */
  readonly impliedOrrPeroxideYieldPercent: number;
  /** True when intercept 1/|j_k| <= 0 (pure diffusion plateau where j_k -> infinity). */
  readonly isMassTransportLimited: boolean;
  /** Unsigned kinetic current density magnitude |j_k| in mA cm^-2 (null if pure mass-transport limited). */
  readonly kineticCurrentDensityMaPerCm2: number | null;
  /** Signed kinetic current density j_k in mA cm^-2 matching input current polarity (null if pure mass-transport limited). */
  readonly signedKineticCurrentDensityMaPerCm2: number | null;
  /** Catalyst mass activity |j_k| / loading in mA mg^-1 (A g^-1) when catalystLoadingMgPerCm2 is supplied. */
  readonly massActivityMaPerMg: number | null;
  readonly transformedPoints: ReadonlyArray<TransformedKouteckyLevichPoint>;
}

interface OlsRegressionMetrics {
  readonly slope: number;
  readonly intercept: number;
  readonly rSquared: number;
  readonly rmse: number;
  readonly slopeStdError: number | null;
  readonly interceptStdError: number | null;
}

function fitLinearRegressionWithErrors(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): OlsRegressionMetrics {
  const m = xs.length;
  if (m < 2 || ys.length !== m) {
    throw new Error("Koutecky-Levich linear regression requires at least 2 data points.");
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i += 1) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < m; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 1e-24) {
    throw new Error("Koutecky-Levich regression requires at least 2 distinct rotation rates.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < m; i += 1) {
    const residual = ys[i] - (intercept + slope * xs[i]);
    ssRes += residual * residual;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;
  const rmse = Math.sqrt(ssRes / m);

  let slopeStdError: number | null = null;
  let interceptStdError: number | null = null;
  if (m >= 3) {
    const residualVariance = ssRes / (m - 2);
    slopeStdError = Math.sqrt(residualVariance / sxx);
    interceptStdError = Math.sqrt(residualVariance * (1 / m + (meanX * meanX) / sxx));
  }

  return {
    slope,
    intercept,
    rSquared,
    rmse,
    slopeStdError,
    interceptStdError,
  };
}

/**
 * Performs multi-rpm RDE Koutecky-Levich linear regression of 1/|j| vs omega^(-1/2)
 * at a single potential to extract electron-transfer number n and kinetic current density j_k.
 */
export function analyzeKouteckyLevich(input: KouteckyLevichInput): KouteckyLevichResult {
  if (!input || !Array.isArray(input.points) || input.points.length < 2) {
    throw new Error("Koutecky-Levich analysis requires at least 2 multi-rpm data points.");
  }

  if (
    input.diskAreaCm2 !== undefined &&
    (!Number.isFinite(input.diskAreaCm2) || input.diskAreaCm2 <= 0)
  ) {
    throw new Error("diskAreaCm2 must be a finite positive number when provided.");
  }

  if (
    input.catalystLoadingMgPerCm2 !== undefined &&
    (!Number.isFinite(input.catalystLoadingMgPerCm2) || input.catalystLoadingMgPerCm2 <= 0)
  ) {
    throw new Error("catalystLoadingMgPerCm2 must be a finite positive number when provided.");
  }

  if (input.potentialV !== undefined && !Number.isFinite(input.potentialV)) {
    throw new Error("potentialV must be a finite number when provided.");
  }

  const { resolvedPreset, parameters } = resolveElectrolyteParameters(
    input.electrolytePreset,
    input.electrolyteParameters,
  );

  let hasPositiveJ = false;
  let hasNegativeJ = false;

  const parsedPoints = input.points.map((pt, index) => {
    if (!pt) {
      throw new Error(`Invalid Koutecky-Levich point at index ${index}.`);
    }
    const { rotationRpm, omegaRadPerSec } = resolveRotationCoordinates(
      pt,
      `Koutecky-Levich point[${index}]`,
    );

    let jMaPerCm2: number;
    if (pt.currentDensityMaPerCm2 !== undefined) {
      if (!Number.isFinite(pt.currentDensityMaPerCm2) || pt.currentDensityMaPerCm2 === 0) {
        throw new Error(
          `Koutecky-Levich point[${index}] currentDensityMaPerCm2 must be a finite non-zero number.`,
        );
      }
      if (pt.currentMa !== undefined && input.diskAreaCm2 !== undefined) {
        const expectedJ = pt.currentMa / input.diskAreaCm2;
        if (
          !Number.isFinite(pt.currentMa) ||
          Math.abs(pt.currentDensityMaPerCm2 - expectedJ) / Math.abs(pt.currentDensityMaPerCm2) >
            1e-4
        ) {
          throw new Error(
            `Koutecky-Levich point[${index}] specifies inconsistent currentDensityMaPerCm2 and currentMa / diskAreaCm2.`,
          );
        }
      }
      jMaPerCm2 = pt.currentDensityMaPerCm2;
    } else if (pt.currentMa !== undefined) {
      if (!Number.isFinite(pt.currentMa) || pt.currentMa === 0) {
        throw new Error(
          `Koutecky-Levich point[${index}] currentMa must be a finite non-zero number.`,
        );
      }
      if (input.diskAreaCm2 === undefined) {
        throw new Error(
          `diskAreaCm2 is required when Koutecky-Levich point[${index}] supplies raw currentMa.`,
        );
      }
      jMaPerCm2 = pt.currentMa / input.diskAreaCm2;
    } else {
      throw new Error(
        `Koutecky-Levich point[${index}] must specify currentDensityMaPerCm2 or currentMa (with diskAreaCm2).`,
      );
    }

    if (jMaPerCm2 > 0) hasPositiveJ = true;
    if (jMaPerCm2 < 0) hasNegativeJ = true;

    const absJ = Math.abs(jMaPerCm2);
    return {
      rotationRpm,
      omegaRadPerSec,
      invSqrtOmegaRadSecHalf: 1 / Math.sqrt(omegaRadPerSec),
      currentDensityMaPerCm2: jMaPerCm2,
      absCurrentDensityMaPerCm2: absJ,
      invAbsCurrentDensityCm2PerMa: 1 / absJ,
    };
  });

  if (hasPositiveJ && hasNegativeJ) {
    throw new Error(
      "Koutecky-Levich points at a fixed potential must have consistent current sign (all cathodic < 0 or all > 0).",
    );
  }

  const reactionPolarity: "cathodic" | "anodic" = hasNegativeJ ? "cathodic" : "anodic";
  const sortedPoints = [...parsedPoints].sort((a, b) => a.omegaRadPerSec - b.omegaRadPerSec);

  const xs = sortedPoints.map((pt) => pt.invSqrtOmegaRadSecHalf);
  const ys = sortedPoints.map((pt) => pt.invAbsCurrentDensityCm2PerMa);
  const ols = fitLinearRegressionWithErrors(xs, ys);

  if (ols.slope <= 0) {
    throw new Error(
      "Koutecky-Levich slope d(1/|j|)/d(omega^-1/2) must be strictly positive (|j| must increase with rotation speed).",
    );
  }

  const b1 = computeUnitElectronLevichSlope(parameters);
  const bRad = 1 / ols.slope;
  const bRpm = bRad * SQRT_RPM_TO_RAD_PER_SEC;
  const electronTransferNumber = bRad / b1;
  const electronTransferNumberStdError =
    ols.slopeStdError !== null
      ? electronTransferNumber * (ols.slopeStdError / ols.slope)
      : null;

  const impliedOrrPeroxideYieldPercent = Math.max(
    0,
    Math.min(100, 50 * (4 - electronTransferNumber)),
  );

  const isMassTransportLimited = ols.intercept <= MASS_TRANSPORT_INTERCEPT_EPSILON;
  const kineticCurrentDensityMaPerCm2 = isMassTransportLimited ? null : 1 / ols.intercept;
  const signedKineticCurrentDensityMaPerCm2 =
    kineticCurrentDensityMaPerCm2 === null
      ? null
      : reactionPolarity === "cathodic"
        ? -kineticCurrentDensityMaPerCm2
        : kineticCurrentDensityMaPerCm2;

  const massActivityMaPerMg =
    kineticCurrentDensityMaPerCm2 !== null && input.catalystLoadingMgPerCm2 !== undefined
      ? kineticCurrentDensityMaPerCm2 / input.catalystLoadingMgPerCm2
      : null;

  const transformedPoints: TransformedKouteckyLevichPoint[] = sortedPoints.map((pt) => ({
    rotationRpm: pt.rotationRpm,
    omegaRadPerSec: pt.omegaRadPerSec,
    invSqrtOmegaRadSecHalf: pt.invSqrtOmegaRadSecHalf,
    currentDensityMaPerCm2: pt.currentDensityMaPerCm2,
    absCurrentDensityMaPerCm2: pt.absCurrentDensityMaPerCm2,
    invAbsCurrentDensityCm2PerMa: pt.invAbsCurrentDensityCm2PerMa,
    fittedInvAbsCurrentDensityCm2PerMa: ols.intercept + ols.slope * pt.invSqrtOmegaRadSecHalf,
    fittedLimitingCurrentDensityMaPerCm2: bRad * Math.sqrt(pt.omegaRadPerSec),
  }));

  return {
    potentialV: input.potentialV ?? null,
    electrolytePreset: resolvedPreset,
    electrolyteParameters: parameters,
    reactionPolarity,
    slopeInvMaCm2PerRadSecHalf: ols.slope,
    interceptInvMaCm2: ols.intercept,
    slopeStdError: ols.slopeStdError,
    interceptStdError: ols.interceptStdError,
    rmseInvMaCm2: ols.rmse,
    rSquared: ols.rSquared,
    unitElectronLevichSlopeMaPerCm2PerRadSecHalf: b1,
    levichSlopeMaPerCm2PerRadSecHalf: bRad,
    levichSlopeMaPerCm2PerRpmHalf: bRpm,
    electronTransferNumber,
    electronTransferNumberStdError,
    impliedOrrPeroxideYieldPercent,
    isMassTransportLimited,
    kineticCurrentDensityMaPerCm2,
    signedKineticCurrentDensityMaPerCm2,
    massActivityMaPerMg,
    transformedPoints,
  };
}

export interface PotentialKouteckyLevichSlice {
  readonly potentialV: number;
  readonly points: ReadonlyArray<KouteckyLevichPoint>;
}

export interface MultiPotentialKouteckyLevichInput {
  readonly slices: ReadonlyArray<PotentialKouteckyLevichSlice>;
  readonly electrolytePreset?: O2ElectrolytePresetId;
  readonly electrolyteParameters?: Partial<ElectrolyteMassTransportParams>;
  readonly diskAreaCm2?: number;
  readonly catalystLoadingMgPerCm2?: number;
}

export interface KineticPolarizationPoint {
  readonly potentialV: number;
  readonly kineticCurrentDensityMaPerCm2: number;
  readonly signedKineticCurrentDensityMaPerCm2: number;
  readonly massActivityMaPerMg: number | null;
  readonly electronTransferNumber: number;
  readonly rSquared: number;
}

export interface MultiPotentialKouteckyLevichResult {
  readonly electrolytePreset: O2ElectrolytePresetId | "custom";
  readonly electrolyteParameters: Required<ElectrolyteMassTransportParams>;
  readonly sliceResults: ReadonlyArray<KouteckyLevichResult>;
  readonly meanElectronTransferNumber: number;
  readonly minElectronTransferNumber: number;
  readonly maxElectronTransferNumber: number;
  readonly meanRSquared: number;
  /** Mass-transport-free kinetic polarization curve (slices with resolvable finite |j_k|). */
  readonly kineticPolarizationPoints: ReadonlyArray<KineticPolarizationPoint>;
}

/**
 * Evaluates Koutecky-Levich regressions across multiple disk potentials to inspect
 * potential-dependent electron-transfer number n(E) and extract mass-transport-free j_k(E).
 */
export function analyzeMultiPotentialKouteckyLevich(
  input: MultiPotentialKouteckyLevichInput,
): MultiPotentialKouteckyLevichResult {
  if (!input || !Array.isArray(input.slices) || input.slices.length === 0) {
    throw new Error("analyzeMultiPotentialKouteckyLevich requires at least 1 potential slice.");
  }

  const sliceResults = input.slices.map((slice, idx) => {
    if (!slice || !Number.isFinite(slice.potentialV)) {
      throw new Error(`Invalid potentialV at slice index ${idx}.`);
    }
    return analyzeKouteckyLevich({
      points: slice.points,
      potentialV: slice.potentialV,
      electrolytePreset: input.electrolytePreset,
      electrolyteParameters: input.electrolyteParameters,
      diskAreaCm2: input.diskAreaCm2,
      catalystLoadingMgPerCm2: input.catalystLoadingMgPerCm2,
    });
  });

  let sumN = 0;
  let minN = Infinity;
  let maxN = -Infinity;
  let sumR2 = 0;
  const kineticPolarizationPoints: KineticPolarizationPoint[] = [];

  for (const res of sliceResults) {
    sumN += res.electronTransferNumber;
    if (res.electronTransferNumber < minN) minN = res.electronTransferNumber;
    if (res.electronTransferNumber > maxN) maxN = res.electronTransferNumber;
    sumR2 += res.rSquared;

    if (
      res.kineticCurrentDensityMaPerCm2 !== null &&
      res.signedKineticCurrentDensityMaPerCm2 !== null &&
      res.potentialV !== null
    ) {
      kineticPolarizationPoints.push({
        potentialV: res.potentialV,
        kineticCurrentDensityMaPerCm2: res.kineticCurrentDensityMaPerCm2,
        signedKineticCurrentDensityMaPerCm2: res.signedKineticCurrentDensityMaPerCm2,
        massActivityMaPerMg: res.massActivityMaPerMg,
        electronTransferNumber: res.electronTransferNumber,
        rSquared: res.rSquared,
      });
    }
  }

  const count = sliceResults.length;
  return {
    electrolytePreset: sliceResults[0].electrolytePreset,
    electrolyteParameters: sliceResults[0].electrolyteParameters,
    sliceResults,
    meanElectronTransferNumber: sumN / count,
    minElectronTransferNumber: minN,
    maxElectronTransferNumber: maxN,
    meanRSquared: sumR2 / count,
    kineticPolarizationPoints,
  };
}

// ============================================================================
// 3. RRDE Electron-Transfer Number (n), Peroxide Yield (%H2O2) & Calibration
// ============================================================================

export interface RrdeSinglePointInput {
  /**
   * Raw disk current I_D (in mA or any consistent current unit matching ringCurrentMa).
   * Accepts either negative cathodic ORR current (IUPAC convention) or positive magnitude.
   */
  readonly diskCurrentMa: number;
  /**
   * Raw anodic ring peroxide-oxidation current I_R >= 0 (in the same current unit as diskCurrentMa).
   */
  readonly ringCurrentMa: number;
  /** Empirical RRDE geometric collection efficiency N in (0, 1]. */
  readonly collectionEfficiency: number;
  /** Optional N2-saturated capacitive disk background current subtracted before taking |I_D|. */
  readonly diskBackgroundCurrentMa?: number;
  /** Optional ring background offset current subtracted from ringCurrentMa. */
  readonly ringBackgroundCurrentMa?: number;
  /** When true, clamps negative net ring baseline jitter (after background subtraction) to 0. */
  readonly clampNegativeNetRingToZero?: boolean;
  /** Optional disk geometric area A_disk in cm^2 for reporting diskCurrentDensityMaPerCm2. */
  readonly diskAreaCm2?: number;
  /** Optional disk electrode potential E_D (V). */
  readonly potentialV?: number;
}

export interface RrdePointResult {
  readonly potentialV: number | null;
  /** Net signed disk current (diskCurrentMa - diskBackgroundCurrentMa). */
  readonly netSignedDiskCurrentMa: number;
  /** Unsigned disk current magnitude I_D = |netSignedDiskCurrentMa| > 0. */
  readonly absDiskCurrentMa: number;
  /** Net anodic ring current I_R >= 0. */
  readonly netRingCurrentMa: number;
  readonly collectionEfficiency: number;
  /** Dimensionless raw ring-to-disk current ratio I_R / I_D. */
  readonly ringToDiskCurrentRatio: number;
  /** Disk-generated 2e- peroxide partial current I_2e = I_R / N. */
  readonly peroxidePartialCurrentMa: number;
  /** Clamped 4e- water-formation partial current max(0, I_D - I_R / N). */
  readonly fourElectronPartialCurrentMa: number;
  /** RRDE electron-transfer number n = 4 * I_D / (I_D + I_R / N). */
  readonly electronTransferNumber: number;
  /** RRDE molar peroxide yield %H2O2 = 200 * (I_R / N) / (I_D + I_R / N). */
  readonly peroxideYieldPercent: number;
  /** Peroxide electron/Faradaic selectivity FE_H2O2% = 100 * (I_R / N) / I_D. */
  readonly peroxideFaradaicEfficiencyPercent: number;
  /** True if I_R / N > I_D (producing n < 2 and %H2O2 > 100%, indicating unsubtracted ring background or miscalibrated N). */
  readonly exceedsTwoElectronPeroxideLimit: boolean;
  /** Signed disk current density j_D in mA cm^-2 when diskAreaCm2 is supplied. */
  readonly diskCurrentDensityMaPerCm2: number | null;
}

/**
 * Evaluates RRDE electron-transfer number n = 4*I_D / (I_D + I_R/N) and molar
 * peroxide selectivity %H2O2 = 200*(I_R/N) / (I_D + I_R/N) at a single operating point.
 */
export function computeRrdeMetrics(input: RrdeSinglePointInput): RrdePointResult {
  if (!input) {
    throw new Error("RRDE input object is required.");
  }
  const {
    diskCurrentMa,
    ringCurrentMa,
    collectionEfficiency,
    diskBackgroundCurrentMa = 0,
    ringBackgroundCurrentMa = 0,
    clampNegativeNetRingToZero = false,
    diskAreaCm2,
    potentialV,
  } = input;

  if (!Number.isFinite(diskCurrentMa)) {
    throw new Error("diskCurrentMa must be a finite number.");
  }
  if (!Number.isFinite(ringCurrentMa)) {
    throw new Error("ringCurrentMa must be a finite number.");
  }
  if (
    !Number.isFinite(collectionEfficiency) ||
    collectionEfficiency <= 0 ||
    collectionEfficiency > 1
  ) {
    throw new Error("collectionEfficiency (N) must lie within (0, 1].");
  }
  if (!Number.isFinite(diskBackgroundCurrentMa)) {
    throw new Error("diskBackgroundCurrentMa must be a finite number.");
  }
  if (!Number.isFinite(ringBackgroundCurrentMa)) {
    throw new Error("ringBackgroundCurrentMa must be a finite number.");
  }
  if (diskAreaCm2 !== undefined && (!Number.isFinite(diskAreaCm2) || diskAreaCm2 <= 0)) {
    throw new Error("diskAreaCm2 must be a finite positive number when provided.");
  }
  if (potentialV !== undefined && !Number.isFinite(potentialV)) {
    throw new Error("potentialV must be a finite number when provided.");
  }

  const netSignedDiskCurrentMa = diskCurrentMa - diskBackgroundCurrentMa;
  const absDiskCurrentMa = Math.abs(netSignedDiskCurrentMa);
  if (absDiskCurrentMa <= 0) {
    throw new Error("Net disk current magnitude I_D must be strictly positive.");
  }

  let netRingCurrentMa = ringCurrentMa - ringBackgroundCurrentMa;
  if (netRingCurrentMa < 0) {
    if (clampNegativeNetRingToZero) {
      netRingCurrentMa = 0;
    } else {
      throw new Error(
        "Net ring current I_R must be non-negative (anodic peroxide oxidation current >= 0).",
      );
    }
  }

  const irOverN = netRingCurrentMa / collectionEfficiency;
  const denominator = absDiskCurrentMa + irOverN;
  const electronTransferNumber = (4 * absDiskCurrentMa) / denominator;
  const peroxideYieldPercent = (200 * irOverN) / denominator;
  const peroxideFaradaicEfficiencyPercent = (100 * irOverN) / absDiskCurrentMa;
  const exceedsTwoElectronPeroxideLimit = irOverN > absDiskCurrentMa * (1 + 1e-12);
  const fourElectronPartialCurrentMa = Math.max(0, absDiskCurrentMa - irOverN);

  return {
    potentialV: potentialV ?? null,
    netSignedDiskCurrentMa,
    absDiskCurrentMa,
    netRingCurrentMa,
    collectionEfficiency,
    ringToDiskCurrentRatio: netRingCurrentMa / absDiskCurrentMa,
    peroxidePartialCurrentMa: irOverN,
    fourElectronPartialCurrentMa,
    electronTransferNumber,
    peroxideYieldPercent,
    peroxideFaradaicEfficiencyPercent,
    exceedsTwoElectronPeroxideLimit,
    diskCurrentDensityMaPerCm2:
      diskAreaCm2 !== undefined ? netSignedDiskCurrentMa / diskAreaCm2 : null,
  };
}

export interface RrdeSweepPoint {
  readonly potentialV: number;
  readonly diskCurrentMa: number;
  readonly ringCurrentMa: number;
}

export interface AnalyzeRrdePolarizationInput {
  readonly points: ReadonlyArray<RrdeSweepPoint>;
  readonly collectionEfficiency: number;
  readonly diskBackgroundCurrentMa?: number;
  readonly ringBackgroundCurrentMa?: number;
  readonly clampNegativeNetRingToZero?: boolean;
  readonly diskAreaCm2?: number;
  /** Minimum |I_D| threshold (mA) for inclusion in summary averages (defaults to 0, excluding only |I_D| == 0). */
  readonly minAbsDiskCurrentMa?: number;
  /** Optional potential window [E_min, E_max] (V) for summary n and %H2O2 statistics. */
  readonly evaluationPotentialWindowV?: readonly [number, number];
}

export interface RrdePolarizationResult {
  readonly collectionEfficiency: number;
  readonly points: ReadonlyArray<RrdePointResult>;
  readonly evaluatedWindowPoints: ReadonlyArray<RrdePointResult>;
  readonly meanElectronTransferNumber: number;
  readonly minElectronTransferNumber: number;
  readonly maxElectronTransferNumber: number;
  readonly meanPeroxideYieldPercent: number;
  readonly minPeroxideYieldPercent: number;
  readonly maxPeroxideYieldPercent: number;
  readonly meanPeroxideFaradaicEfficiencyPercent: number;
  readonly anyExceedsTwoElectronPeroxideLimit: boolean;
}

/**
 * Evaluates n(E) and %H2O2(E) across an RRDE linear-sweep voltammetry curve and summarizes
 * pathway selectivity within an active Faradaic current / potential window.
 */
export function analyzeRrdePolarization(
  input: AnalyzeRrdePolarizationInput,
): RrdePolarizationResult {
  if (!input || !Array.isArray(input.points) || input.points.length === 0) {
    throw new Error("analyzeRrdePolarization requires at least 1 RRDE sweep point.");
  }

  const {
    collectionEfficiency,
    diskBackgroundCurrentMa = 0,
    ringBackgroundCurrentMa = 0,
    clampNegativeNetRingToZero = false,
    diskAreaCm2,
    minAbsDiskCurrentMa = 0,
    evaluationPotentialWindowV,
  } = input;

  if (!Number.isFinite(minAbsDiskCurrentMa) || minAbsDiskCurrentMa < 0) {
    throw new Error("minAbsDiskCurrentMa must be a finite non-negative number.");
  }

  let windowMinV = -Infinity;
  let windowMaxV = Infinity;
  if (evaluationPotentialWindowV !== undefined) {
    const [v0, v1] = evaluationPotentialWindowV;
    if (!Number.isFinite(v0) || !Number.isFinite(v1)) {
      throw new Error("evaluationPotentialWindowV bounds must be finite numbers.");
    }
    windowMinV = Math.min(v0, v1);
    windowMaxV = Math.max(v0, v1);
  }

  const evaluatedPoints: RrdePointResult[] = [];
  for (let i = 0; i < input.points.length; i += 1) {
    const pt = input.points[i];
    if (!pt || !Number.isFinite(pt.potentialV) || !Number.isFinite(pt.diskCurrentMa)) {
      throw new Error(`Invalid RRDE sweep point at index ${i}.`);
    }
    const netDisk = pt.diskCurrentMa - diskBackgroundCurrentMa;
    if (Math.abs(netDisk) === 0 && minAbsDiskCurrentMa > 0) {
      continue;
    }
    evaluatedPoints.push(
      computeRrdeMetrics({
        potentialV: pt.potentialV,
        diskCurrentMa: pt.diskCurrentMa,
        ringCurrentMa: pt.ringCurrentMa,
        collectionEfficiency,
        diskBackgroundCurrentMa,
        ringBackgroundCurrentMa,
        clampNegativeNetRingToZero,
        diskAreaCm2,
      }),
    );
  }

  const evaluatedWindowPoints = evaluatedPoints.filter((pt) => {
    const v = pt.potentialV as number;
    return (
      pt.absDiskCurrentMa >= minAbsDiskCurrentMa - 1e-15 &&
      v >= windowMinV - 1e-12 &&
      v <= windowMaxV + 1e-12
    );
  });

  if (evaluatedWindowPoints.length === 0) {
    throw new Error(
      "No RRDE sweep points matched the specified minAbsDiskCurrentMa and evaluationPotentialWindowV criteria.",
    );
  }

  let sumN = 0;
  let minN = Infinity;
  let maxN = -Infinity;
  let sumPeroxide = 0;
  let minPeroxide = Infinity;
  let maxPeroxide = -Infinity;
  let sumFe = 0;
  let anyExceeds = false;

  for (const pt of evaluatedWindowPoints) {
    sumN += pt.electronTransferNumber;
    if (pt.electronTransferNumber < minN) minN = pt.electronTransferNumber;
    if (pt.electronTransferNumber > maxN) maxN = pt.electronTransferNumber;

    sumPeroxide += pt.peroxideYieldPercent;
    if (pt.peroxideYieldPercent < minPeroxide) minPeroxide = pt.peroxideYieldPercent;
    if (pt.peroxideYieldPercent > maxPeroxide) maxPeroxide = pt.peroxideYieldPercent;

    sumFe += pt.peroxideFaradaicEfficiencyPercent;
    if (pt.exceedsTwoElectronPeroxideLimit) anyExceeds = true;
  }

  const count = evaluatedWindowPoints.length;
  return {
    collectionEfficiency,
    points: evaluatedPoints,
    evaluatedWindowPoints,
    meanElectronTransferNumber: sumN / count,
    minElectronTransferNumber: minN,
    maxElectronTransferNumber: maxN,
    meanPeroxideYieldPercent: sumPeroxide / count,
    minPeroxideYieldPercent: minPeroxide,
    maxPeroxideYieldPercent: maxPeroxide,
    meanPeroxideFaradaicEfficiencyPercent: sumFe / count,
    anyExceedsTwoElectronPeroxideLimit: anyExceeds,
  };
}

export interface CollectionEfficiencyCalibrationPoint {
  readonly rotationRpm?: number;
  /** Limiting disk current I_D (e.g. [Fe(CN)6]^3- + e- -> [Fe(CN)6]^4- reduction plateau). */
  readonly diskCurrentMa: number;
  /** Limiting ring current I_R (e.g. [Fe(CN)6]^4- -> [Fe(CN)6]^3- + e- oxidation plateau). */
  readonly ringCurrentMa: number;
}

export interface CalibrateCollectionEfficiencyInput {
  readonly points: ReadonlyArray<CollectionEfficiencyCalibrationPoint>;
  readonly diskBackgroundCurrentMa?: number;
  readonly ringBackgroundCurrentMa?: number;
}

export interface CollectionEfficiencyCalibrationResult {
  /** Arithmetic mean of point-wise N_i = |I_R,i| / |I_D,i|. */
  readonly meanCollectionEfficiency: number;
  /** Sample standard deviation of point-wise N_i (0 when only 1 point is supplied). */
  readonly stdDevCollectionEfficiency: number;
  /** Relative standard deviation (100 * stdDev / mean) in %. */
  readonly rsdPercent: number;
  /** Through-origin least-squares ratio sum(|I_D| * |I_R|) / sum(|I_D|^2). */
  readonly throughOriginCollectionEfficiency: number;
  readonly pointCollectionEfficiencies: ReadonlyArray<{
    readonly rotationRpm: number | null;
    readonly absDiskCurrentMa: number;
    readonly absRingCurrentMa: number;
    readonly collectionEfficiency: number;
  }>;
}

/**
 * Calibrates empirical RRDE collection efficiency N = |I_R| / |I_D| across one or more
 * rotation speeds from a reversible 1-electron redox probe (e.g. K3[Fe(CN)6]).
 */
export function calibrateRrdeCollectionEfficiency(
  input: CalibrateCollectionEfficiencyInput,
): CollectionEfficiencyCalibrationResult {
  if (!input || !Array.isArray(input.points) || input.points.length === 0) {
    throw new Error("calibrateRrdeCollectionEfficiency requires at least 1 calibration point.");
  }

  const { diskBackgroundCurrentMa = 0, ringBackgroundCurrentMa = 0 } = input;
  if (!Number.isFinite(diskBackgroundCurrentMa) || !Number.isFinite(ringBackgroundCurrentMa)) {
    throw new Error("Background currents must be finite numbers.");
  }

  let sumN = 0;
  let sumIdIr = 0;
  let sumIdSq = 0;

  const pointCollectionEfficiencies = input.points.map((pt, idx) => {
    if (!pt || !Number.isFinite(pt.diskCurrentMa) || !Number.isFinite(pt.ringCurrentMa)) {
      throw new Error(`Invalid calibration point at index ${idx}.`);
    }
    if (
      pt.rotationRpm !== undefined &&
      (!Number.isFinite(pt.rotationRpm) || pt.rotationRpm <= 0)
    ) {
      throw new Error(`Calibration point[${idx}] rotationRpm must be a finite positive number.`);
    }

    const netDisk = pt.diskCurrentMa - diskBackgroundCurrentMa;
    const netRing = pt.ringCurrentMa - ringBackgroundCurrentMa;
    const absDiskCurrentMa = Math.abs(netDisk);
    if (absDiskCurrentMa <= 0) {
      throw new Error(`Calibration point[${idx}] net disk current must be non-zero.`);
    }
    if (netRing <= 0) {
      throw new Error(
        `Calibration point[${idx}] net ring oxidation current must be strictly positive.`,
      );
    }
    const absRingCurrentMa = netRing;
    const nPoint = absRingCurrentMa / absDiskCurrentMa;
    if (nPoint <= 0 || nPoint > 1) {
      throw new Error(
        `Calibration point[${idx}] yielded unphysical collection efficiency N = ${nPoint.toFixed(4)} outside (0, 1].`,
      );
    }

    sumN += nPoint;
    sumIdIr += absDiskCurrentMa * absRingCurrentMa;
    sumIdSq += absDiskCurrentMa * absDiskCurrentMa;

    return {
      rotationRpm: pt.rotationRpm ?? null,
      absDiskCurrentMa,
      absRingCurrentMa,
      collectionEfficiency: nPoint,
    };
  });

  const m = pointCollectionEfficiencies.length;
  const meanCollectionEfficiency = sumN / m;

  let sumSqDiff = 0;
  for (const pt of pointCollectionEfficiencies) {
    const diff = pt.collectionEfficiency - meanCollectionEfficiency;
    sumSqDiff += diff * diff;
  }
  const stdDevCollectionEfficiency = m >= 2 ? Math.sqrt(sumSqDiff / (m - 1)) : 0;
  const rsdPercent = (100 * stdDevCollectionEfficiency) / meanCollectionEfficiency;
  const throughOriginCollectionEfficiency = sumIdIr / sumIdSq;

  return {
    meanCollectionEfficiency,
    stdDevCollectionEfficiency,
    rsdPercent,
    throughOriginCollectionEfficiency,
    pointCollectionEfficiencies,
  };
}
