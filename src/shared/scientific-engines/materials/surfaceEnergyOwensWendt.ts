/**
 * Deterministic Contact-Angle Surface Free Energy & Rough/Composite Wetting Engine:
 *  1. Curated standard probe liquid database (20 °C Ström / Owens-Wendt / Rabel benchmarks:
 *     water, diiodomethane, ethylene glycol, formamide, glycerol, hexadecane) + custom liquids.
 *  2. Young-Dupré work of adhesion (W_A), work of cohesion (W_C), solid-liquid interfacial
 *     tension (γ_SL), and spreading parameter (S = γ_S - γ_SL - γ_L = W_A - 2γ_L).
 *  3. Owens-Wendt-Rabel-Kaelble (OWRK) geometric-mean dispersive (γ_S^d) + polar (γ_S^p)
 *     surface free energy regression with KKT non-negativity projection.
 *  4. Wu Harmonic-Mean (1971) dispersive + polar surface free energy nonlinear solver
 *     via box-projected Levenberg-Marquardt with exact analytical Jacobian.
 *  5. Wenzel homogeneous roughness, Cassie-Baxter composite & solid/air-pocket fractions,
 *     and Bico-Quéré thermodynamic Wenzel <-> Cassie-Baxter transition criterion.
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

// ============================================================================
// 1. Standard Probe Liquids (20 °C Reference Surface Tensions in mN/m)
// ============================================================================

export type ProbeLiquidKey =
  | "water"
  | "diiodomethane"
  | "ethylene glycol"
  | "formamide"
  | "glycerol"
  | "hexadecane";

export interface ProbeLiquid {
  /** Canonical display/lookup name of the probe liquid. */
  readonly name: string;
  /** Built-in canonical key when resolved from PROBE_LIQUIDS, or null for custom liquids. */
  readonly builtinKey: ProbeLiquidKey | null;
  /** Total liquid-vapor surface tension γ_L = γ_L^d + γ_L^p (mN/m === mJ/m^2). */
  readonly gammaTotalMnPerM: number;
  /** Dispersive (London dispersion) surface tension component γ_L^d (mN/m). */
  readonly gammaDispersiveMnPerM: number;
  /** Polar (dipole / H-bonding / Lewis acid-base) surface tension component γ_L^p (mN/m). */
  readonly gammaPolarMnPerM: number;
}

export interface CustomProbeLiquidInput {
  readonly name: string;
  readonly gammaDispersiveMnPerM: number;
  readonly gammaPolarMnPerM: number;
  /** Optional total γ_L (mN/m); defaults to gammaDispersiveMnPerM + gammaPolarMnPerM. */
  readonly gammaTotalMnPerM?: number;
}

/**
 * Standard 20 °C probe liquid surface tension components (mN/m),
 * following Owens & Wendt (1969), Rabel (1971), and Ström et al. (1987).
 */
export const PROBE_LIQUIDS: Readonly<Record<ProbeLiquidKey, ProbeLiquid>> = {
  water: {
    name: "water",
    builtinKey: "water",
    gammaTotalMnPerM: 72.8,
    gammaDispersiveMnPerM: 21.8,
    gammaPolarMnPerM: 51.0,
  },
  diiodomethane: {
    name: "diiodomethane",
    builtinKey: "diiodomethane",
    gammaTotalMnPerM: 50.8,
    gammaDispersiveMnPerM: 50.8,
    gammaPolarMnPerM: 0.0,
  },
  "ethylene glycol": {
    name: "ethylene glycol",
    builtinKey: "ethylene glycol",
    gammaTotalMnPerM: 48.0,
    gammaDispersiveMnPerM: 29.0,
    gammaPolarMnPerM: 19.0,
  },
  formamide: {
    name: "formamide",
    builtinKey: "formamide",
    gammaTotalMnPerM: 58.0,
    gammaDispersiveMnPerM: 39.0,
    gammaPolarMnPerM: 19.0,
  },
  glycerol: {
    name: "glycerol",
    builtinKey: "glycerol",
    gammaTotalMnPerM: 64.0,
    gammaDispersiveMnPerM: 34.0,
    gammaPolarMnPerM: 30.0,
  },
  hexadecane: {
    name: "hexadecane",
    builtinKey: "hexadecane",
    gammaTotalMnPerM: 27.6,
    gammaDispersiveMnPerM: 27.6,
    gammaPolarMnPerM: 0.0,
  },
};

const PROBE_LIQUID_ALIASES: Readonly<Record<string, ProbeLiquidKey>> = {
  water: "water",
  "h2o": "water",
  "di water": "water",
  "deionized water": "water",
  diiodomethane: "diiodomethane",
  "methylene iodide": "diiodomethane",
  "ch2i2": "diiodomethane",
  "ethylene glycol": "ethylene glycol",
  "1,2 ethanediol": "ethylene glycol",
  "ethanediol": "ethylene glycol",
  eg: "ethylene glycol",
  formamide: "formamide",
  "hconh2": "formamide",
  "methanamide": "formamide",
  glycerol: "glycerol",
  glycerin: "glycerol",
  glycerine: "glycerol",
  hexadecane: "hexadecane",
  "n hexadecane": "hexadecane",
  "c16h34": "hexadecane",
};

function normalizeLiquidKeyToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

/**
 * Resolves a built-in probe liquid name/alias or validates a custom probe liquid object.
 */
export function resolveProbeLiquid(
  liquid: ProbeLiquidKey | string | CustomProbeLiquidInput,
): ProbeLiquid {
  if (typeof liquid === "string") {
    const normalized = normalizeLiquidKeyToken(liquid);
    const key = PROBE_LIQUID_ALIASES[normalized];
    if (!key) {
      throw new Error(
        `Unknown probe liquid "${liquid}". Supported built-in liquids: ${Object.keys(PROBE_LIQUIDS).join(", ")}.`,
      );
    }
    return PROBE_LIQUIDS[key];
  }

  if (!liquid || typeof liquid !== "object") {
    throw new Error("Probe liquid must be a built-in name or a valid custom liquid object.");
  }

  const name = typeof liquid.name === "string" ? liquid.name.trim() : "";
  if (name.length === 0) {
    throw new Error("Custom probe liquid must provide a non-empty name.");
  }

  const { gammaDispersiveMnPerM, gammaPolarMnPerM, gammaTotalMnPerM } = liquid;
  if (!Number.isFinite(gammaDispersiveMnPerM) || gammaDispersiveMnPerM <= 0) {
    throw new Error(
      `Custom probe liquid "${name}" must have a finite positive gammaDispersiveMnPerM (> 0).`,
    );
  }
  if (!Number.isFinite(gammaPolarMnPerM) || gammaPolarMnPerM < 0) {
    throw new Error(
      `Custom probe liquid "${name}" must have a finite non-negative gammaPolarMnPerM (>= 0).`,
    );
  }

  const componentSum = gammaDispersiveMnPerM + gammaPolarMnPerM;
  if (gammaTotalMnPerM !== undefined) {
    if (!Number.isFinite(gammaTotalMnPerM) || gammaTotalMnPerM <= 0) {
      throw new Error(
        `Custom probe liquid "${name}" gammaTotalMnPerM must be a finite positive number.`,
      );
    }
    if (Math.abs(gammaTotalMnPerM - componentSum) > 0.05) {
      throw new Error(
        `Custom probe liquid "${name}" gammaTotalMnPerM (${gammaTotalMnPerM}) must equal gammaDispersiveMnPerM + gammaPolarMnPerM (${componentSum}) within 0.05 mN/m.`,
      );
    }
  }

  return {
    name,
    builtinKey: null,
    gammaTotalMnPerM: gammaTotalMnPerM ?? componentSum,
    gammaDispersiveMnPerM,
    gammaPolarMnPerM,
  };
}

// ============================================================================
// 2. Young-Dupré Work of Adhesion, Interfacial Tension & Spreading Parameter
// ============================================================================

export type SurfaceEnergyModel = "owens-wendt" | "wu-harmonic";

export interface SolidSurfaceEnergyComponents {
  readonly gammaDispersiveMnPerM: number;
  readonly gammaPolarMnPerM: number;
}

export interface EvaluateSolidLiquidWettingInput {
  readonly solid: SolidSurfaceEnergyComponents;
  readonly liquid: ProbeLiquidKey | string | CustomProbeLiquidInput;
  /** Interfacial combining rule (defaults to "owens-wendt"). */
  readonly model?: SurfaceEnergyModel;
  /** Optional measured equilibrium contact angle θ (deg) for experimental comparison. */
  readonly measuredContactAngleDeg?: number;
}

export interface SolidLiquidWettingEvaluation {
  readonly model: SurfaceEnergyModel;
  readonly liquid: ProbeLiquid;
  readonly solidGammaDispersiveMnPerM: number;
  readonly solidGammaPolarMnPerM: number;
  readonly solidGammaTotalMnPerM: number;
  readonly workOfAdhesionDispersiveMnPerM: number;
  readonly workOfAdhesionPolarMnPerM: number;
  readonly workOfAdhesionMnPerM: number;
  readonly workOfCohesionMnPerM: number;
  readonly interfacialTensionSlMnPerM: number;
  readonly spreadingParameterMnPerM: number;
  readonly spontaneousSpreading: boolean;
  readonly rawPredictedCosTheta: number;
  readonly predictedContactAngleDeg: number;
  readonly wettingRegime: "complete_spreading" | "lyophilic" | "lyophobic";
  readonly measuredContactAngleDeg: number | null;
  readonly experimentalWorkOfAdhesionMnPerM: number | null;
  readonly experimentalSpreadingParameterMnPerM: number | null;
  readonly contactAngleResidualDeg: number | null;
}

function clampCos(value: number): number {
  if (value >= 1) return 1;
  if (value <= -1) return -1;
  return value;
}

function validateContactAngleDeg(angleDeg: number, label = "contactAngleDeg"): void {
  if (!Number.isFinite(angleDeg) || angleDeg < 0 || angleDeg > 180) {
    throw new Error(`${label} must be a finite angle within [0, 180] degrees.`);
  }
}

function computeModelAdhesionComponents(
  gammaSd: number,
  gammaSp: number,
  gammaLd: number,
  gammaLp: number,
  model: SurfaceEnergyModel,
): { readonly waDispersive: number; readonly waPolar: number; readonly waTotal: number } {
  if (model === "owens-wendt") {
    const waDispersive = 2 * Math.sqrt(Math.max(0, gammaSd) * Math.max(0, gammaLd));
    const waPolar = 2 * Math.sqrt(Math.max(0, gammaSp) * Math.max(0, gammaLp));
    return {
      waDispersive,
      waPolar,
      waTotal: waDispersive + waPolar,
    };
  }

  const denomD = gammaSd + gammaLd;
  const waDispersive = denomD > 0 ? (4 * gammaSd * gammaLd) / denomD : 0;
  const denomP = gammaSp + gammaLp;
  const waPolar = denomP > 0 ? (4 * gammaSp * gammaLp) / denomP : 0;
  return {
    waDispersive,
    waPolar,
    waTotal: waDispersive + waPolar,
  };
}

/**
 * Evaluates interfacial tension γ_SL, Young-Dupré work of adhesion W_A, liquid work of cohesion W_C,
 * spreading parameter S = γ_S - γ_SL - γ_L = W_A - 2γ_L, and equilibrium Young contact angle θ_Y.
 */
export function evaluateSolidLiquidWetting(
  input: EvaluateSolidLiquidWettingInput,
): SolidLiquidWettingEvaluation {
  const { solid, liquid: rawLiquid, model = "owens-wendt", measuredContactAngleDeg } = input;
  if (!solid || typeof solid !== "object") {
    throw new Error("solid surface energy components must be provided.");
  }
  const { gammaDispersiveMnPerM: gammaSd, gammaPolarMnPerM: gammaSp } = solid;
  if (!Number.isFinite(gammaSd) || gammaSd < 0) {
    throw new Error("solid.gammaDispersiveMnPerM must be a finite non-negative number.");
  }
  if (!Number.isFinite(gammaSp) || gammaSp < 0) {
    throw new Error("solid.gammaPolarMnPerM must be a finite non-negative number.");
  }
  if (model !== "owens-wendt" && model !== "wu-harmonic") {
    throw new Error(`Unsupported surface energy model "${String(model)}".`);
  }
  if (measuredContactAngleDeg !== undefined) {
    validateContactAngleDeg(measuredContactAngleDeg, "measuredContactAngleDeg");
  }

  const liquid = resolveProbeLiquid(rawLiquid);
  const gammaS = gammaSd + gammaSp;
  const gammaL = liquid.gammaTotalMnPerM;

  const { waDispersive, waPolar, waTotal } = computeModelAdhesionComponents(
    gammaSd,
    gammaSp,
    liquid.gammaDispersiveMnPerM,
    liquid.gammaPolarMnPerM,
    model,
  );

  const workOfCohesionMnPerM = 2 * gammaL;
  const interfacialTensionSlMnPerM = Math.max(0, gammaS + gammaL - waTotal);
  const spreadingParameterMnPerM = waTotal - workOfCohesionMnPerM;
  const spontaneousSpreading = spreadingParameterMnPerM >= -1e-12;
  const rawPredictedCosTheta = waTotal / gammaL - 1;
  const predictedContactAngleDeg = spontaneousSpreading
    ? 0
    : Math.acos(clampCos(rawPredictedCosTheta)) * RAD_TO_DEG;

  const wettingRegime: "complete_spreading" | "lyophilic" | "lyophobic" =
    spontaneousSpreading
      ? "complete_spreading"
      : predictedContactAngleDeg < 90
        ? "lyophilic"
        : "lyophobic";

  let experimentalWorkOfAdhesionMnPerM: number | null = null;
  let experimentalSpreadingParameterMnPerM: number | null = null;
  let contactAngleResidualDeg: number | null = null;

  if (measuredContactAngleDeg !== undefined) {
    const cosMeas = Math.cos(measuredContactAngleDeg * DEG_TO_RAD);
    experimentalWorkOfAdhesionMnPerM = gammaL * (1 + cosMeas);
    experimentalSpreadingParameterMnPerM = gammaL * (cosMeas - 1);
    contactAngleResidualDeg = measuredContactAngleDeg - predictedContactAngleDeg;
  }

  return {
    model,
    liquid,
    solidGammaDispersiveMnPerM: gammaSd,
    solidGammaPolarMnPerM: gammaSp,
    solidGammaTotalMnPerM: gammaS,
    workOfAdhesionDispersiveMnPerM: waDispersive,
    workOfAdhesionPolarMnPerM: waPolar,
    workOfAdhesionMnPerM: waTotal,
    workOfCohesionMnPerM,
    interfacialTensionSlMnPerM,
    spreadingParameterMnPerM,
    spontaneousSpreading,
    rawPredictedCosTheta,
    predictedContactAngleDeg,
    wettingRegime,
    measuredContactAngleDeg: measuredContactAngleDeg ?? null,
    experimentalWorkOfAdhesionMnPerM,
    experimentalSpreadingParameterMnPerM,
    contactAngleResidualDeg,
  };
}

// ============================================================================
// 3. Owens-Wendt-Rabel-Kaelble (OWRK) Surface Free Energy Regression
// ============================================================================

export interface ContactAngleMeasurement {
  /** Built-in probe liquid key/alias or custom probe liquid definition. */
  readonly liquid: ProbeLiquidKey | string | CustomProbeLiquidInput;
  /** Measured equilibrium (or apparent Wenzel) static contact angle θ in degrees [0, 180]. */
  readonly contactAngleDeg: number;
}

export interface FitOwensWendtInput {
  readonly measurements: ReadonlyArray<ContactAngleMeasurement>;
  /**
   * Regression weighting convention:
   *  - "rabel" (default): Standard OWRK Rabel linear plot y = sqrt(γ_S^d) + sqrt(γ_S^p) * x
   *    with x = sqrt(γ_L^p / γ_L^d), y = γ_L (1 + cos θ) / (2 sqrt(γ_L^d)).
   *  - "work_of_adhesion": Direct least-squares fit in W_A = 2 sqrt(γ_S^d γ_L^d) + 2 sqrt(γ_S^p γ_L^p).
   */
  readonly weighting?: "rabel" | "work_of_adhesion";
  /**
   * Optional Wenzel surface roughness ratio r = A_true / A_proj >= 1.
   * When > 1, apparent contact angles θ* are pre-corrected to Young angles via cos(θ_Y) = cos(θ*) / r.
   */
  readonly wenzelRoughnessFactor?: number;
}

export interface OwensWendtLiquidEvaluation {
  readonly liquid: ProbeLiquid;
  readonly measuredContactAngleDeg: number;
  readonly youngCorrectedContactAngleDeg: number;
  readonly predictedContactAngleDeg: number;
  readonly contactAngleResidualDeg: number;
  readonly rabelX: number;
  readonly rabelY: number;
  readonly fittedRabelY: number;
  readonly experimentalWorkOfAdhesionMnPerM: number;
  readonly predictedWorkOfAdhesionMnPerM: number;
  readonly workOfCohesionMnPerM: number;
  readonly interfacialTensionSlMnPerM: number;
  readonly experimentalSpreadingParameterMnPerM: number;
  readonly predictedSpreadingParameterMnPerM: number;
  readonly spontaneousSpreadingPredicted: boolean;
}

export interface OwensWendtFitResult {
  readonly method: "owens-wendt";
  readonly weighting: "rabel" | "work_of_adhesion";
  readonly gammaDispersiveMnPerM: number;
  readonly gammaPolarMnPerM: number;
  readonly gammaTotalMnPerM: number;
  readonly dispersiveFraction: number;
  readonly polarityFraction: number;
  readonly polarityPercent: number;
  readonly rabelInterceptSqrtDispersive: number;
  readonly rabelSlopeSqrtPolar: number;
  readonly rawRabelIntercept: number;
  readonly rawRabelSlope: number;
  readonly clampedNonNegative: boolean;
  readonly rSquared: number;
  readonly rabelRSquared: number;
  readonly workOfAdhesionRSquared: number;
  readonly workOfAdhesionRmseMnPerM: number;
  readonly contactAngleRmseDeg: number;
  readonly wenzelRoughnessFactor: number;
  readonly liquidEvaluations: ReadonlyArray<OwensWendtLiquidEvaluation>;
}

interface ParsedMeasurement {
  readonly liquid: ProbeLiquid;
  readonly measuredAngleDeg: number;
  readonly youngAngleDeg: number;
  readonly cosYoung: number;
  readonly waExp: number;
  readonly rabelX: number;
  readonly rabelY: number;
}

function parseAndValidateMeasurements(
  measurements: ReadonlyArray<ContactAngleMeasurement>,
  wenzelRoughnessFactor: number,
): ParsedMeasurement[] {
  if (!Array.isArray(measurements) || measurements.length < 2) {
    throw new Error(
      "Surface free energy regression requires at least 2 contact-angle measurements.",
    );
  }
  if (!Number.isFinite(wenzelRoughnessFactor) || wenzelRoughnessFactor < 1) {
    throw new Error("wenzelRoughnessFactor must be a finite number >= 1.");
  }

  const parsed: ParsedMeasurement[] = measurements.map((m, idx) => {
    if (!m || typeof m !== "object") {
      throw new Error(`Invalid measurement entry at index ${idx}.`);
    }
    validateContactAngleDeg(m.contactAngleDeg, `measurements[${idx}].contactAngleDeg`);
    const liquid = resolveProbeLiquid(m.liquid);
    const cosApparent = Math.cos(m.contactAngleDeg * DEG_TO_RAD);
    const cosYoung = clampCos(cosApparent / wenzelRoughnessFactor);
    const youngAngleDeg =
      wenzelRoughnessFactor === 1
        ? m.contactAngleDeg
        : Math.acos(cosYoung) * RAD_TO_DEG;
    const waExp = liquid.gammaTotalMnPerM * (1 + cosYoung);
    const sqrtLd = Math.sqrt(liquid.gammaDispersiveMnPerM);
    const rabelX = Math.sqrt(liquid.gammaPolarMnPerM / liquid.gammaDispersiveMnPerM);
    const rabelY = waExp / (2 * sqrtLd);

    return {
      liquid,
      measuredAngleDeg: m.contactAngleDeg,
      youngAngleDeg,
      cosYoung,
      waExp,
      rabelX,
      rabelY,
    };
  });

  let minX = Infinity;
  let maxX = -Infinity;
  for (const pt of parsed) {
    if (pt.rabelX < minX) minX = pt.rabelX;
    if (pt.rabelX > maxX) maxX = pt.rabelX;
  }
  if (maxX - minX <= 1e-9) {
    throw new Error(
      "Surface free energy regression requires at least two probe liquids with distinct polar-to-dispersive ratios (γ_L^p / γ_L^d).",
    );
  }

  return parsed;
}

function computeCoefficientOfDetermination(
  observed: ReadonlyArray<number>,
  predicted: ReadonlyArray<number>,
): number {
  const n = observed.length;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += observed[i];
  }
  const mean = sum / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const dy = observed[i] - mean;
    const res = observed[i] - predicted[i];
    ssTot += dy * dy;
    ssRes += res * res;
  }
  if (ssTot <= 1e-24) {
    return ssRes <= 1e-24 ? 1 : 0;
  }
  return Math.max(0, Math.min(1, 1 - ssRes / ssTot));
}

/**
 * Solves non-negative linear least squares min_{u>=0, v>=0} sum_i (a_i * u + b_i * v - z_i)^2
 * exactly via 2-variable KKT active-set enumeration.
 */
function solveNonNegative2VarLeastSquares(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
  z: ReadonlyArray<number>,
): {
  readonly u: number;
  readonly v: number;
  readonly rawU: number;
  readonly rawV: number;
  readonly clamped: boolean;
} {
  const n = z.length;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  let saz = 0;
  let sbz = 0;
  for (let i = 0; i < n; i += 1) {
    saa += a[i] * a[i];
    sbb += b[i] * b[i];
    sab += a[i] * b[i];
    saz += a[i] * z[i];
    sbz += b[i] * z[i];
  }

  const det = saa * sbb - sab * sab;
  if (det <= 1e-18) {
    throw new Error("Collinear design matrix in 2-component Owens-Wendt regression.");
  }

  const rawU = (saz * sbb - sbz * sab) / det;
  const rawV = (saa * sbz - sab * saz) / det;

  if (rawU >= 0 && rawV >= 0) {
    return { u: rawU, v: rawV, rawU, rawV, clamped: false };
  }

  const evalSse = (uVal: number, vVal: number): number => {
    let sse = 0;
    for (let i = 0; i < n; i += 1) {
      const r = a[i] * uVal + b[i] * vVal - z[i];
      sse += r * r;
    }
    return sse;
  };

  // Candidate boundary faces of the first quadrant {u >= 0, v >= 0}:
  const candidates: Array<{ u: number; v: number }> = [
    { u: 0, v: 0 },
    { u: saa > 0 ? Math.max(0, saz / saa) : 0, v: 0 },
    { u: 0, v: sbb > 0 ? Math.max(0, sbz / sbb) : 0 },
  ];

  let best = candidates[0];
  let bestSse = evalSse(best.u, best.v);
  for (let i = 1; i < candidates.length; i += 1) {
    const sse = evalSse(candidates[i].u, candidates[i].v);
    if (sse < bestSse) {
      best = candidates[i];
      bestSse = sse;
    }
  }

  return {
    u: best.u,
    v: best.v,
    rawU,
    rawV,
    clamped: true,
  };
}

/**
 * Regresses solid dispersive (γ_S^d) and polar (γ_S^p) surface free energy components (mN/m)
 * using the Owens-Wendt-Rabel-Kaelble (OWRK) geometric-mean model.
 */
export function fitOwensWendtSurfaceEnergy(
  input: FitOwensWendtInput,
): OwensWendtFitResult;
export function fitOwensWendtSurfaceEnergy(
  measurements: ReadonlyArray<ContactAngleMeasurement>,
): OwensWendtFitResult;
export function fitOwensWendtSurfaceEnergy(
  inputOrMeasurements: FitOwensWendtInput | ReadonlyArray<ContactAngleMeasurement>,
): OwensWendtFitResult {
  const normalized: FitOwensWendtInput = Array.isArray(inputOrMeasurements)
    ? { measurements: inputOrMeasurements }
    : (inputOrMeasurements as FitOwensWendtInput);

  if (!normalized || typeof normalized !== "object") {
    throw new Error("Owens-Wendt input must be provided.");
  }

  const {
    measurements,
    weighting = "rabel",
    wenzelRoughnessFactor = 1,
  } = normalized;

  if (weighting !== "rabel" && weighting !== "work_of_adhesion") {
    throw new Error(`Unsupported OWRK weighting "${String(weighting)}".`);
  }

  const parsed = parseAndValidateMeasurements(measurements, wenzelRoughnessFactor);

  const basisA: number[] = [];
  const basisB: number[] = [];
  const targetZ: number[] = [];

  for (const pt of parsed) {
    if (weighting === "rabel") {
      basisA.push(1);
      basisB.push(pt.rabelX);
      targetZ.push(pt.rabelY);
    } else {
      basisA.push(2 * Math.sqrt(pt.liquid.gammaDispersiveMnPerM));
      basisB.push(2 * Math.sqrt(pt.liquid.gammaPolarMnPerM));
      targetZ.push(pt.waExp);
    }
  }

  const nnls = solveNonNegative2VarLeastSquares(basisA, basisB, targetZ);
  const sqrtGammaSd = nnls.u;
  const sqrtGammaSp = nnls.v;
  const gammaDispersiveMnPerM = sqrtGammaSd * sqrtGammaSd;
  const gammaPolarMnPerM = sqrtGammaSp * sqrtGammaSp;
  const gammaTotalMnPerM = gammaDispersiveMnPerM + gammaPolarMnPerM;

  const dispersiveFraction =
    gammaTotalMnPerM > 0 ? gammaDispersiveMnPerM / gammaTotalMnPerM : 0;
  const polarityFraction =
    gammaTotalMnPerM > 0 ? gammaPolarMnPerM / gammaTotalMnPerM : 0;
  const polarityPercent = polarityFraction * 100;

  const observedRabelY: number[] = [];
  const fittedRabelYs: number[] = [];
  const observedWa: number[] = [];
  const predictedWa: number[] = [];
  let sumSqWaErr = 0;
  let sumSqAngleErr = 0;

  const liquidEvaluations: OwensWendtLiquidEvaluation[] = parsed.map((pt) => {
    const gammaL = pt.liquid.gammaTotalMnPerM;
    const fittedRabelY = sqrtGammaSd + sqrtGammaSp * pt.rabelX;
    const waPred =
      2 *
      (sqrtGammaSd * Math.sqrt(pt.liquid.gammaDispersiveMnPerM) +
        sqrtGammaSp * Math.sqrt(pt.liquid.gammaPolarMnPerM));
    const wc = 2 * gammaL;
    const gammaSl = Math.max(0, gammaTotalMnPerM + gammaL - waPred);
    const sExp = gammaL * (pt.cosYoung - 1);
    const sPred = waPred - wc;
    const spontaneous = sPred >= -1e-12;
    const predYoungAngleDeg = spontaneous
      ? 0
      : Math.acos(clampCos(waPred / gammaL - 1)) * RAD_TO_DEG;
    const residualDeg = pt.youngAngleDeg - predYoungAngleDeg;

    observedRabelY.push(pt.rabelY);
    fittedRabelYs.push(fittedRabelY);
    observedWa.push(pt.waExp);
    predictedWa.push(waPred);

    const waErr = pt.waExp - waPred;
    sumSqWaErr += waErr * waErr;
    sumSqAngleErr += residualDeg * residualDeg;

    return {
      liquid: pt.liquid,
      measuredContactAngleDeg: pt.measuredAngleDeg,
      youngCorrectedContactAngleDeg: pt.youngAngleDeg,
      predictedContactAngleDeg: predYoungAngleDeg,
      contactAngleResidualDeg: residualDeg,
      rabelX: pt.rabelX,
      rabelY: pt.rabelY,
      fittedRabelY,
      experimentalWorkOfAdhesionMnPerM: pt.waExp,
      predictedWorkOfAdhesionMnPerM: waPred,
      workOfCohesionMnPerM: wc,
      interfacialTensionSlMnPerM: gammaSl,
      experimentalSpreadingParameterMnPerM: sExp,
      predictedSpreadingParameterMnPerM: sPred,
      spontaneousSpreadingPredicted: spontaneous,
    };
  });

  const rabelRSquared = computeCoefficientOfDetermination(observedRabelY, fittedRabelYs);
  const workOfAdhesionRSquared = computeCoefficientOfDetermination(observedWa, predictedWa);
  const rSquared = weighting === "rabel" ? rabelRSquared : workOfAdhesionRSquared;
  const n = parsed.length;

  return {
    method: "owens-wendt",
    weighting,
    gammaDispersiveMnPerM,
    gammaPolarMnPerM,
    gammaTotalMnPerM,
    dispersiveFraction,
    polarityFraction,
    polarityPercent,
    rabelInterceptSqrtDispersive: sqrtGammaSd,
    rabelSlopeSqrtPolar: sqrtGammaSp,
    rawRabelIntercept: nnls.rawU,
    rawRabelSlope: nnls.rawV,
    clampedNonNegative: nnls.clamped,
    rSquared,
    rabelRSquared,
    workOfAdhesionRSquared,
    workOfAdhesionRmseMnPerM: Math.sqrt(sumSqWaErr / n),
    contactAngleRmseDeg: Math.sqrt(sumSqAngleErr / n),
    wenzelRoughnessFactor,
    liquidEvaluations,
  };
}

// ============================================================================
// 4. Wu Harmonic-Mean (1971) Surface Free Energy Solver & Regression
// ============================================================================

export interface FitWuHarmonicInput {
  readonly measurements: ReadonlyArray<ContactAngleMeasurement>;
  /**
   * Optional Wenzel surface roughness ratio r = A_true / A_proj >= 1.
   * When > 1, apparent contact angles θ* are pre-corrected to Young angles via cos(θ_Y) = cos(θ*) / r.
   */
  readonly wenzelRoughnessFactor?: number;
  readonly maxIterations?: number;
  readonly tolerance?: number;
}

export interface WuLiquidEvaluation {
  readonly liquid: ProbeLiquid;
  readonly measuredContactAngleDeg: number;
  readonly youngCorrectedContactAngleDeg: number;
  readonly predictedContactAngleDeg: number;
  readonly contactAngleResidualDeg: number;
  readonly experimentalWorkOfAdhesionMnPerM: number;
  readonly predictedWorkOfAdhesionMnPerM: number;
  readonly workOfCohesionMnPerM: number;
  readonly interfacialTensionSlMnPerM: number;
  readonly experimentalSpreadingParameterMnPerM: number;
  readonly predictedSpreadingParameterMnPerM: number;
  readonly spontaneousSpreadingPredicted: boolean;
}

export interface WuHarmonicFitResult {
  readonly method: "wu-harmonic";
  readonly gammaDispersiveMnPerM: number;
  readonly gammaPolarMnPerM: number;
  readonly gammaTotalMnPerM: number;
  readonly dispersiveFraction: number;
  readonly polarityFraction: number;
  readonly polarityPercent: number;
  readonly rSquared: number;
  readonly workOfAdhesionRmseMnPerM: number;
  readonly contactAngleRmseDeg: number;
  readonly converged: boolean;
  readonly iterations: number;
  readonly wenzelRoughnessFactor: number;
  readonly liquidEvaluations: ReadonlyArray<WuLiquidEvaluation>;
}

const WU_MAX_GAMMA_BOUND = 5000;

interface WuOptimizationRun {
  readonly gammaSd: number;
  readonly gammaSp: number;
  readonly halfSse: number;
  readonly projGradNorm: number;
  readonly iterations: number;
  readonly converged: boolean;
}

function runProjectedLevenbergMarquardtWu(
  parsed: ReadonlyArray<ParsedMeasurement>,
  initSd: number,
  initSp: number,
  maxIterations: number,
  tolerance: number,
): WuOptimizationRun {
  let x = Math.max(0, Math.min(WU_MAX_GAMMA_BOUND, initSd));
  let y = Math.max(0, Math.min(WU_MAX_GAMMA_BOUND, initSp));
  let lambda = 1e-4;

  const evalState = (
    sd: number,
    sp: number,
  ): {
    readonly halfSse: number;
    readonly g0: number;
    readonly g1: number;
    readonly h00: number;
    readonly h01: number;
    readonly h11: number;
  } => {
    let halfSse = 0;
    let g0 = 0;
    let g1 = 0;
    let h00 = 0;
    let h01 = 0;
    let h11 = 0;

    for (const pt of parsed) {
      const ld = pt.liquid.gammaDispersiveMnPerM;
      const lp = pt.liquid.gammaPolarMnPerM;

      const denomD = sd + ld;
      const termD = denomD > 0 ? (4 * sd * ld) / denomD : 0;
      const dTermD = ld > 0 ? (4 * ld * ld) / (denomD * denomD) : 0;

      const denomP = sp + lp;
      const termP = lp > 0 && denomP > 0 ? (4 * sp * lp) / denomP : 0;
      const dTermP = lp > 0 ? (4 * lp * lp) / (denomP * denomP) : 0;

      const r = termD + termP - pt.waExp;
      halfSse += 0.5 * r * r;
      g0 += dTermD * r;
      g1 += dTermP * r;
      h00 += dTermD * dTermD;
      h01 += dTermD * dTermP;
      h11 += dTermP * dTermP;
    }

    return { halfSse, g0, g1, h00, h01, h11 };
  };

  const clampBox = (v: number): number =>
    Math.max(0, Math.min(WU_MAX_GAMMA_BOUND, v));

  let state = evalState(x, y);
  let iterations = 0;
  let converged = false;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    const pg0 = Math.abs(clampBox(x - state.g0) - x);
    const pg1 = Math.abs(clampBox(y - state.g1) - y);
    const projGradNorm = Math.max(pg0, pg1);
    if (projGradNorm <= tolerance || state.halfSse <= 1e-26) {
      converged = true;
      break;
    }

    iterations = iter + 1;
    const free0 = !((x <= 0 && state.g0 >= 0) || (x >= WU_MAX_GAMMA_BOUND && state.g0 <= 0));
    const free1 = !((y <= 0 && state.g1 >= 0) || (y >= WU_MAX_GAMMA_BOUND && state.g1 <= 0));

    if (!free0 && !free1) {
      converged = true;
      break;
    }

    let accepted = false;
    for (let sub = 0; sub < 25; sub += 1) {
      let dx = 0;
      let dy = 0;

      if (free0 && free1) {
        const a00 = state.h00 + lambda * Math.max(state.h00, 1e-6);
        const a11 = state.h11 + lambda * Math.max(state.h11, 1e-6);
        const a01 = state.h01;
        const det = a00 * a11 - a01 * a01;
        if (det > 1e-24) {
          dx = (-state.g0 * a11 + state.g1 * a01) / det;
          dy = (-a00 * state.g1 + a01 * state.g0) / det;
        } else {
          dx = -state.g0 / Math.max(a00, 1e-9);
          dy = -state.g1 / Math.max(a11, 1e-9);
        }
      } else if (free0) {
        const a00 = state.h00 + lambda * Math.max(state.h00, 1e-6);
        dx = -state.g0 / Math.max(a00, 1e-12);
      } else if (free1) {
        const a11 = state.h11 + lambda * Math.max(state.h11, 1e-6);
        dy = -state.g1 / Math.max(a11, 1e-12);
      }

      const candX = clampBox(x + dx);
      const candY = clampBox(y + dy);
      const stepNorm = Math.hypot(candX - x, candY - y);

      if (stepNorm <= tolerance * 1e-2) {
        converged = true;
        accepted = true;
        break;
      }

      const candState = evalState(candX, candY);
      if (candState.halfSse < state.halfSse - 1e-18 * state.halfSse || candState.halfSse < state.halfSse) {
        const improvement = state.halfSse - candState.halfSse;
        x = candX;
        y = candY;
        state = candState;
        lambda = Math.max(1e-14, lambda / 3);
        accepted = true;
        if (stepNorm <= tolerance && improvement <= tolerance * tolerance) {
          converged = true;
        }
        break;
      }

      lambda = Math.min(1e14, lambda * 4);
    }

    if (converged || !accepted) {
      break;
    }
  }

  const finalPg0 = Math.abs(clampBox(x - state.g0) - x);
  const finalPg1 = Math.abs(clampBox(y - state.g1) - y);
  const finalProjGradNorm = Math.max(finalPg0, finalPg1);
  if (finalProjGradNorm <= Math.max(tolerance * 100, 1e-9) || state.halfSse <= 1e-24) {
    converged = true;
  }

  return {
    gammaSd: x,
    gammaSp: y,
    halfSse: state.halfSse,
    projGradNorm: finalProjGradNorm,
    iterations,
    converged,
  };
}

/**
 * Fits solid dispersive (γ_S^d) and polar (γ_S^p) surface free energy components (mN/m)
 * using Wu's (1971) Harmonic-Mean interfacial equation:
 *   γ_L (1 + cos θ) = 4 [ γ_S^d γ_L^d / (γ_S^d + γ_L^d) + γ_S^p γ_L^p / (γ_S^p + γ_L^p) ].
 */
export function fitWuHarmonicSurfaceEnergy(
  input: FitWuHarmonicInput,
): WuHarmonicFitResult;
export function fitWuHarmonicSurfaceEnergy(
  measurements: ReadonlyArray<ContactAngleMeasurement>,
): WuHarmonicFitResult;
export function fitWuHarmonicSurfaceEnergy(
  inputOrMeasurements: FitWuHarmonicInput | ReadonlyArray<ContactAngleMeasurement>,
): WuHarmonicFitResult {
  const normalized: FitWuHarmonicInput = Array.isArray(inputOrMeasurements)
    ? { measurements: inputOrMeasurements }
    : (inputOrMeasurements as FitWuHarmonicInput);

  if (!normalized || typeof normalized !== "object") {
    throw new Error("Wu harmonic input must be provided.");
  }

  const {
    measurements,
    wenzelRoughnessFactor = 1,
    maxIterations = 200,
    tolerance = 1e-12,
  } = normalized;

  if (!Number.isInteger(maxIterations) || maxIterations < 5) {
    throw new Error("maxIterations must be an integer >= 5.");
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error("tolerance must be a finite positive number.");
  }

  const parsed = parseAndValidateMeasurements(measurements, wenzelRoughnessFactor);

  // Initialize from OWRK geometric-mean estimate (selects physical branch adjacent to OWRK).
  const owrkSeed = fitOwensWendtSurfaceEnergy({
    measurements,
    wenzelRoughnessFactor,
  });

  let bestRun = runProjectedLevenbergMarquardtWu(
    parsed,
    owrkSeed.gammaDispersiveMnPerM,
    owrkSeed.gammaPolarMnPerM,
    maxIterations,
    tolerance,
  );

  // Fallback multi-start check only if primary OWRK-seeded solve did not reach KKT convergence
  // or hit the upper safeguard bound.
  if (
    !bestRun.converged ||
    bestRun.gammaSd >= WU_MAX_GAMMA_BOUND - 1 ||
    bestRun.gammaSp >= WU_MAX_GAMMA_BOUND - 1
  ) {
    const fallbackSeeds: Array<[number, number]> = [
      [25, 10],
      [35, 2],
      [15, 35],
    ];
    for (const pt of parsed) {
      if (pt.liquid.gammaPolarMnPerM === 0) {
        const denom = 4 * pt.liquid.gammaDispersiveMnPerM - pt.waExp;
        if (denom > 1e-6) {
          const exactSd = (pt.waExp * pt.liquid.gammaDispersiveMnPerM) / denom;
          fallbackSeeds.unshift([exactSd, owrkSeed.gammaPolarMnPerM]);
        }
      }
    }
    for (const [seedSd, seedSp] of fallbackSeeds) {
      const candidate = runProjectedLevenbergMarquardtWu(
        parsed,
        seedSd,
        seedSp,
        maxIterations,
        tolerance,
      );
      if (candidate.halfSse + 1e-18 < bestRun.halfSse) {
        bestRun = candidate;
      }
    }
  }

  const gammaDispersiveMnPerM = bestRun.gammaSd;
  const gammaPolarMnPerM = bestRun.gammaSp;
  const gammaTotalMnPerM = gammaDispersiveMnPerM + gammaPolarMnPerM;
  const dispersiveFraction =
    gammaTotalMnPerM > 0 ? gammaDispersiveMnPerM / gammaTotalMnPerM : 0;
  const polarityFraction =
    gammaTotalMnPerM > 0 ? gammaPolarMnPerM / gammaTotalMnPerM : 0;
  const polarityPercent = polarityFraction * 100;

  const observedWa: number[] = [];
  const predictedWa: number[] = [];
  let sumSqWaErr = 0;
  let sumSqAngleErr = 0;

  const liquidEvaluations: WuLiquidEvaluation[] = parsed.map((pt) => {
    const gammaL = pt.liquid.gammaTotalMnPerM;
    const { waTotal: waPred } = computeModelAdhesionComponents(
      gammaDispersiveMnPerM,
      gammaPolarMnPerM,
      pt.liquid.gammaDispersiveMnPerM,
      pt.liquid.gammaPolarMnPerM,
      "wu-harmonic",
    );
    const wc = 2 * gammaL;
    const gammaSl = Math.max(0, gammaTotalMnPerM + gammaL - waPred);
    const sExp = gammaL * (pt.cosYoung - 1);
    const sPred = waPred - wc;
    const spontaneous = sPred >= -1e-12;
    const predYoungAngleDeg = spontaneous
      ? 0
      : Math.acos(clampCos(waPred / gammaL - 1)) * RAD_TO_DEG;
    const residualDeg = pt.youngAngleDeg - predYoungAngleDeg;

    observedWa.push(pt.waExp);
    predictedWa.push(waPred);
    const waErr = pt.waExp - waPred;
    sumSqWaErr += waErr * waErr;
    sumSqAngleErr += residualDeg * residualDeg;

    return {
      liquid: pt.liquid,
      measuredContactAngleDeg: pt.measuredAngleDeg,
      youngCorrectedContactAngleDeg: pt.youngAngleDeg,
      predictedContactAngleDeg: predYoungAngleDeg,
      contactAngleResidualDeg: residualDeg,
      experimentalWorkOfAdhesionMnPerM: pt.waExp,
      predictedWorkOfAdhesionMnPerM: waPred,
      workOfCohesionMnPerM: wc,
      interfacialTensionSlMnPerM: gammaSl,
      experimentalSpreadingParameterMnPerM: sExp,
      predictedSpreadingParameterMnPerM: sPred,
      spontaneousSpreadingPredicted: spontaneous,
    };
  });

  const n = parsed.length;
  const rSquared = computeCoefficientOfDetermination(observedWa, predictedWa);

  return {
    method: "wu-harmonic",
    gammaDispersiveMnPerM,
    gammaPolarMnPerM,
    gammaTotalMnPerM,
    dispersiveFraction,
    polarityFraction,
    polarityPercent,
    rSquared,
    workOfAdhesionRmseMnPerM: Math.sqrt(sumSqWaErr / n),
    contactAngleRmseDeg: Math.sqrt(sumSqAngleErr / n),
    converged: bestRun.converged,
    iterations: bestRun.iterations,
    wenzelRoughnessFactor,
    liquidEvaluations,
  };
}

export interface SurfaceEnergyComparisonResult {
  readonly owensWendt: OwensWendtFitResult;
  readonly wuHarmonic: WuHarmonicFitResult;
  readonly deltaGammaTotalMnPerM: number;
  readonly deltaPolarityPercent: number;
}

/**
 * Runs both Owens-Wendt-Rabel-Kaelble (geometric-mean) and Wu (harmonic-mean)
 * surface free energy regressions on the same contact-angle dataset.
 */
export function compareSurfaceEnergyModels(
  measurements: ReadonlyArray<ContactAngleMeasurement>,
  options?: { readonly wenzelRoughnessFactor?: number },
): SurfaceEnergyComparisonResult {
  const wenzelRoughnessFactor = options?.wenzelRoughnessFactor ?? 1;
  const owensWendt = fitOwensWendtSurfaceEnergy({
    measurements,
    wenzelRoughnessFactor,
  });
  const wuHarmonic = fitWuHarmonicSurfaceEnergy({
    measurements,
    wenzelRoughnessFactor,
  });

  return {
    owensWendt,
    wuHarmonic,
    deltaGammaTotalMnPerM: wuHarmonic.gammaTotalMnPerM - owensWendt.gammaTotalMnPerM,
    deltaPolarityPercent: wuHarmonic.polarityPercent - owensWendt.polarityPercent,
  };
}

// ============================================================================
// 5. Wenzel & Cassie-Baxter Roughness and Heterogeneous Wetting Models
// ============================================================================

export interface ComputeWenzelWettingInput {
  /** Intrinsic smooth-surface Young contact angle θ_Y in degrees [0, 180]. */
  readonly youngContactAngleDeg: number;
  /** Wenzel surface roughness ratio r = A_true / A_projected (>= 1). */
  readonly roughnessFactor: number;
}

export interface WenzelWettingResult {
  readonly youngContactAngleDeg: number;
  readonly roughnessFactor: number;
  readonly rawWenzelCosTheta: number;
  readonly clampedCosTheta: number;
  readonly apparentContactAngleDeg: number;
  readonly wettingAmplificationDeg: number;
  readonly saturatedCompleteWetting: boolean;
  readonly exceedsGeometricDewettingLimit: boolean;
}

/**
 * Evaluates Wenzel homogeneous rough-surface wetting: cos(θ_W*) = r * cos(θ_Y).
 */
export function computeWenzelWetting(
  input: ComputeWenzelWettingInput,
): WenzelWettingResult {
  const { youngContactAngleDeg, roughnessFactor } = input;
  validateContactAngleDeg(youngContactAngleDeg, "youngContactAngleDeg");
  if (!Number.isFinite(roughnessFactor) || roughnessFactor < 1) {
    throw new Error("roughnessFactor must be a finite number >= 1.");
  }

  const rawWenzelCosTheta = roughnessFactor * Math.cos(youngContactAngleDeg * DEG_TO_RAD);
  const saturatedCompleteWetting = rawWenzelCosTheta >= 1;
  const exceedsGeometricDewettingLimit = rawWenzelCosTheta <= -1;
  const clampedCosTheta = clampCos(rawWenzelCosTheta);
  const apparentContactAngleDeg = Math.acos(clampedCosTheta) * RAD_TO_DEG;

  return {
    youngContactAngleDeg,
    roughnessFactor,
    rawWenzelCosTheta,
    clampedCosTheta,
    apparentContactAngleDeg,
    wettingAmplificationDeg: apparentContactAngleDeg - youngContactAngleDeg,
    saturatedCompleteWetting,
    exceedsGeometricDewettingLimit,
  };
}

export interface SolveWenzelRoughnessInput {
  /** Intrinsic smooth-surface Young contact angle θ_Y in degrees [0, 180], θ_Y != 90°. */
  readonly youngContactAngleDeg: number;
  /** Measured apparent Wenzel contact angle θ_W* in degrees [0, 180]. */
  readonly apparentContactAngleDeg: number;
}

/**
 * Extracts the Wenzel roughness factor r = cos(θ_W*) / cos(θ_Y) >= 1 from paired
 * smooth (θ_Y) and rough homogeneous-wetting (θ_W*) contact angles.
 */
export function solveWenzelRoughnessFactor(
  input: SolveWenzelRoughnessInput,
): number {
  const { youngContactAngleDeg, apparentContactAngleDeg } = input;
  validateContactAngleDeg(youngContactAngleDeg, "youngContactAngleDeg");
  validateContactAngleDeg(apparentContactAngleDeg, "apparentContactAngleDeg");

  const cosYoung = Math.cos(youngContactAngleDeg * DEG_TO_RAD);
  if (Math.abs(cosYoung) <= 1e-12) {
    throw new Error(
      "Wenzel roughness factor r is unidentifiable when youngContactAngleDeg is 90 degrees.",
    );
  }

  const cosApparent = Math.cos(apparentContactAngleDeg * DEG_TO_RAD);
  const r = cosApparent / cosYoung;
  if (r < 1 - 1e-9) {
    throw new Error(
      `Apparent contact angle (${apparentContactAngleDeg}°) and Young angle (${youngContactAngleDeg}°) yield r = ${r.toFixed(4)} < 1, violating homogeneous Wenzel wetting (indicates Cassie-Baxter air entrapment or chemical heterogeneity).`,
    );
  }

  return Math.max(1, r);
}

/**
 * Recovers the intrinsic smooth Young contact angle θ_Y = arccos(cos(θ_W*) / r)
 * from an apparent Wenzel contact angle θ_W* and known AFM/profilometry roughness r >= 1.
 */
export function correctWenzelApparentToYoungAngle(input: {
  readonly apparentContactAngleDeg: number;
  readonly roughnessFactor: number;
}): number {
  const { apparentContactAngleDeg, roughnessFactor } = input;
  validateContactAngleDeg(apparentContactAngleDeg, "apparentContactAngleDeg");
  if (!Number.isFinite(roughnessFactor) || roughnessFactor < 1) {
    throw new Error("roughnessFactor must be a finite number >= 1.");
  }
  const cosYoung = clampCos(
    Math.cos(apparentContactAngleDeg * DEG_TO_RAD) / roughnessFactor,
  );
  return Math.acos(cosYoung) * RAD_TO_DEG;
}

export interface ComputeCassieBaxterAirPocketInput {
  /** Intrinsic smooth-surface Young contact angle θ_Y in degrees [0, 180]. */
  readonly youngContactAngleDeg: number;
  /** Wetted solid projected area fraction f_s in [0, 1] (with trapped air fraction f_air = 1 - f_s). */
  readonly solidAreaFraction: number;
  /** Optional local roughness ratio r_f >= 1 of the wetted solid pillar tops (defaults to 1). */
  readonly wettedTopRoughnessFactor?: number;
}

export interface CassieBaxterAirPocketResult {
  readonly youngContactAngleDeg: number;
  readonly solidAreaFraction: number;
  readonly airAreaFraction: number;
  readonly wettedTopRoughnessFactor: number;
  readonly cosThetaApparent: number;
  readonly apparentContactAngleDeg: number;
  readonly isSuperhydrophobic: boolean;
}

/**
 * Evaluates Cassie-Baxter porous / textured air-trapping ("Fakir") wetting:
 *   cos(θ_CB*) = r_f * f_s * cos(θ_Y) - (1 - f_s)
 * (reducing for flat-top pillars r_f = 1 to cos(θ_CB*) = f_s (cos(θ_Y) + 1) - 1).
 */
export function computeCassieBaxterAirPocket(
  input: ComputeCassieBaxterAirPocketInput,
): CassieBaxterAirPocketResult {
  const {
    youngContactAngleDeg,
    solidAreaFraction,
    wettedTopRoughnessFactor = 1,
  } = input;

  validateContactAngleDeg(youngContactAngleDeg, "youngContactAngleDeg");
  if (
    !Number.isFinite(solidAreaFraction) ||
    solidAreaFraction < 0 ||
    solidAreaFraction > 1
  ) {
    throw new Error("solidAreaFraction must lie within [0, 1].");
  }
  if (!Number.isFinite(wettedTopRoughnessFactor) || wettedTopRoughnessFactor < 1) {
    throw new Error("wettedTopRoughnessFactor must be a finite number >= 1.");
  }

  const airAreaFraction = 1 - solidAreaFraction;
  const rawCos =
    wettedTopRoughnessFactor *
      solidAreaFraction *
      Math.cos(youngContactAngleDeg * DEG_TO_RAD) -
    airAreaFraction;
  const cosThetaApparent = clampCos(rawCos);
  const apparentContactAngleDeg = Math.acos(cosThetaApparent) * RAD_TO_DEG;

  return {
    youngContactAngleDeg,
    solidAreaFraction,
    airAreaFraction,
    wettedTopRoughnessFactor,
    cosThetaApparent,
    apparentContactAngleDeg,
    isSuperhydrophobic: apparentContactAngleDeg >= 150,
  };
}

export interface SolveCassieBaxterSolidFractionInput {
  /** Intrinsic smooth-surface Young contact angle θ_Y in degrees [0, 180). */
  readonly youngContactAngleDeg: number;
  /** Measured apparent Cassie-Baxter contact angle θ_CB* in degrees [0, 180]. */
  readonly apparentContactAngleDeg: number;
  /** Optional local roughness ratio r_f >= 1 of the wetted solid tops (defaults to 1). */
  readonly wettedTopRoughnessFactor?: number;
}

export interface CassieBaxterFractionSolution {
  readonly solidAreaFraction: number;
  readonly airAreaFraction: number;
  readonly wettedTopRoughnessFactor: number;
  readonly apparentContactAngleDeg: number;
  readonly youngContactAngleDeg: number;
}

/**
 * Solves for the Cassie-Baxter wetted solid fraction f_s and trapped air-pocket fraction f_air = 1 - f_s:
 *   f_s = (1 + cos(θ_CB*)) / (1 + r_f * cos(θ_Y)).
 */
export function solveCassieBaxterSolidFraction(
  input: SolveCassieBaxterSolidFractionInput,
): CassieBaxterFractionSolution {
  const {
    youngContactAngleDeg,
    apparentContactAngleDeg,
    wettedTopRoughnessFactor = 1,
  } = input;

  validateContactAngleDeg(youngContactAngleDeg, "youngContactAngleDeg");
  validateContactAngleDeg(apparentContactAngleDeg, "apparentContactAngleDeg");
  if (!Number.isFinite(wettedTopRoughnessFactor) || wettedTopRoughnessFactor < 1) {
    throw new Error("wettedTopRoughnessFactor must be a finite number >= 1.");
  }

  const denom =
    1 + wettedTopRoughnessFactor * Math.cos(youngContactAngleDeg * DEG_TO_RAD);
  if (Math.abs(denom) <= 1e-12) {
    throw new Error(
      "Cassie-Baxter solid fraction is singular when 1 + r_f * cos(youngContactAngleDeg) == 0.",
    );
  }

  const numer = 1 + Math.cos(apparentContactAngleDeg * DEG_TO_RAD);
  const rawFs = numer / denom;

  if (rawFs < -1e-9 || rawFs > 1 + 1e-9) {
    throw new Error(
      `Computed Cassie-Baxter solid area fraction f_s = ${rawFs.toFixed(4)} lies outside [0, 1] for Young angle ${youngContactAngleDeg}° and apparent angle ${apparentContactAngleDeg}°.`,
    );
  }

  const solidAreaFraction = Math.max(0, Math.min(1, rawFs));
  return {
    solidAreaFraction,
    airAreaFraction: 1 - solidAreaFraction,
    wettedTopRoughnessFactor,
    apparentContactAngleDeg,
    youngContactAngleDeg,
  };
}

export interface CassieBaxterPhase {
  readonly label?: string;
  readonly areaFraction: number;
  readonly youngContactAngleDeg: number;
}

export interface CassieBaxterCompositeResult {
  readonly apparentContactAngleDeg: number;
  readonly cosThetaApparent: number;
  readonly phases: ReadonlyArray<CassieBaxterPhase>;
}

/**
 * Evaluates general multi-component Cassie-Baxter wetting on a chemically heterogeneous flat surface:
 *   cos(θ_CB*) = sum_k f_k * cos(θ_k), with sum_k f_k = 1.
 */
export function computeCassieBaxterComposite(
  phases: ReadonlyArray<CassieBaxterPhase>,
): CassieBaxterCompositeResult {
  if (!Array.isArray(phases) || phases.length === 0) {
    throw new Error("computeCassieBaxterComposite requires at least 1 surface phase.");
  }

  let fractionSum = 0;
  let cosSum = 0;

  for (let i = 0; i < phases.length; i += 1) {
    const phase = phases[i];
    if (
      !phase ||
      !Number.isFinite(phase.areaFraction) ||
      phase.areaFraction < 0 ||
      phase.areaFraction > 1
    ) {
      throw new Error(`phases[${i}].areaFraction must lie within [0, 1].`);
    }
    validateContactAngleDeg(
      phase.youngContactAngleDeg,
      `phases[${i}].youngContactAngleDeg`,
    );
    fractionSum += phase.areaFraction;
    cosSum += phase.areaFraction * Math.cos(phase.youngContactAngleDeg * DEG_TO_RAD);
  }

  if (Math.abs(fractionSum - 1) > 1e-6) {
    throw new Error(
      `Cassie-Baxter phase area fractions must sum to 1.0 (received ${fractionSum}).`,
    );
  }

  const cosThetaApparent = clampCos(cosSum / fractionSum);
  return {
    apparentContactAngleDeg: Math.acos(cosThetaApparent) * RAD_TO_DEG,
    cosThetaApparent,
    phases,
  };
}

export interface SolveCassieBaxterTwoPhaseInput {
  readonly contactAngle1Deg: number;
  readonly contactAngle2Deg: number;
  readonly apparentContactAngleDeg: number;
}

export interface CassieBaxterTwoPhaseSolution {
  readonly fraction1: number;
  readonly fraction2: number;
  readonly apparentContactAngleDeg: number;
}

/**
 * Solves for the two surface composition fractions (f_1, f_2 = 1 - f_1) of a binary
 * heterogeneous surface from cos(θ*) = f_1 cos(θ_1) + (1 - f_1) cos(θ_2).
 */
export function solveCassieBaxterTwoPhaseFractions(
  input: SolveCassieBaxterTwoPhaseInput,
): CassieBaxterTwoPhaseSolution {
  const { contactAngle1Deg, contactAngle2Deg, apparentContactAngleDeg } = input;
  validateContactAngleDeg(contactAngle1Deg, "contactAngle1Deg");
  validateContactAngleDeg(contactAngle2Deg, "contactAngle2Deg");
  validateContactAngleDeg(apparentContactAngleDeg, "apparentContactAngleDeg");

  const cos1 = Math.cos(contactAngle1Deg * DEG_TO_RAD);
  const cos2 = Math.cos(contactAngle2Deg * DEG_TO_RAD);
  const denom = cos1 - cos2;
  if (Math.abs(denom) <= 1e-12) {
    throw new Error(
      "Binary Cassie-Baxter fractions require distinct phase contact angles (contactAngle1Deg != contactAngle2Deg).",
    );
  }

  const cosApp = Math.cos(apparentContactAngleDeg * DEG_TO_RAD);
  const rawF1 = (cosApp - cos2) / denom;
  if (rawF1 < -1e-9 || rawF1 > 1 + 1e-9) {
    throw new Error(
      `Apparent contact angle (${apparentContactAngleDeg}°) lies outside the binary Cassie-Baxter interval [${ Math.min(contactAngle1Deg, contactAngle2Deg)}°, ${Math.max(contactAngle1Deg, contactAngle2Deg)}°].`,
    );
  }

  const fraction1 = Math.max(0, Math.min(1, rawF1));
  return {
    fraction1,
    fraction2: 1 - fraction1,
    apparentContactAngleDeg,
  };
}

export interface EvaluateWettingTransitionInput {
  readonly youngContactAngleDeg: number;
  /** Total Wenzel surface roughness ratio r = A_true / A_proj (> 1). */
  readonly roughnessFactor: number;
  /** Wetted top solid fraction f_s in (0, 1). */
  readonly solidAreaFraction: number;
  /** Optional local roughness ratio r_f >= 1 of the wetted solid tops (defaults to 1). */
  readonly wettedTopRoughnessFactor?: number;
}

export interface WettingRegimeTransitionResult {
  readonly wenzelApparentAngleDeg: number;
  readonly cassieBaxterApparentAngleDeg: number;
  /** Bico-Quéré critical contact angle θ_c where Wenzel and Cassie-Baxter free energies cross: cos(θ_c) = (f_s - 1) / (r - r_f * f_s). */
  readonly criticalTransitionAngleDeg: number;
  /** Critical total roughness r_c above which Cassie-Baxter becomes globally stable (null when θ_Y <= 90°). */
  readonly criticalRoughnessFactor: number | null;
  readonly thermodynamicallyStableState:
    | "wenzel_impregnating"
    | "cassie_baxter_air_trapping"
    | "coexistence_threshold";
  readonly cassieBaxterMetastableOnly: boolean;
}

/**
 * Evaluates the Bico-Quéré-Lafuma thermodynamic stability boundary between homogeneous
 * Wenzel wetting and air-pocket Cassie-Baxter superhydrophobic wetting:
 *   cos(θ_c) = (f_s - 1) / (r - r_f * f_s).
 */
export function evaluateWettingRegimeTransition(
  input: EvaluateWettingTransitionInput,
): WettingRegimeTransitionResult {
  const {
    youngContactAngleDeg,
    roughnessFactor,
    solidAreaFraction,
    wettedTopRoughnessFactor = 1,
  } = input;

  validateContactAngleDeg(youngContactAngleDeg, "youngContactAngleDeg");
  if (!Number.isFinite(roughnessFactor) || roughnessFactor <= 1) {
    throw new Error("roughnessFactor must be strictly greater than 1 for texture transition analysis.");
  }
  if (
    !Number.isFinite(solidAreaFraction) ||
    solidAreaFraction <= 0 ||
    solidAreaFraction >= 1
  ) {
    throw new Error("solidAreaFraction must lie strictly within (0, 1).");
  }
  if (!Number.isFinite(wettedTopRoughnessFactor) || wettedTopRoughnessFactor < 1) {
    throw new Error("wettedTopRoughnessFactor must be a finite number >= 1.");
  }
  if (roughnessFactor < wettedTopRoughnessFactor * solidAreaFraction + 1e-9) {
    throw new Error(
      "Total roughnessFactor r must exceed wetted top area contribution r_f * f_s.",
    );
  }

  const wenzel = computeWenzelWetting({
    youngContactAngleDeg,
    roughnessFactor,
  });
  const cassie = computeCassieBaxterAirPocket({
    youngContactAngleDeg,
    solidAreaFraction,
    wettedTopRoughnessFactor,
  });

  const rawCosCrit =
    (solidAreaFraction - 1) /
    (roughnessFactor - wettedTopRoughnessFactor * solidAreaFraction);
  const criticalTransitionAngleDeg =
    rawCosCrit <= -1 ? 180 : Math.acos(clampCos(rawCosCrit)) * RAD_TO_DEG;

  const cosYoung = Math.cos(youngContactAngleDeg * DEG_TO_RAD);
  const criticalRoughnessFactor =
    cosYoung < -1e-12
      ? wettedTopRoughnessFactor * solidAreaFraction +
        (solidAreaFraction - 1) / cosYoung
      : null;

  let thermodynamicallyStableState:
    | "wenzel_impregnating"
    | "cassie_baxter_air_trapping"
    | "coexistence_threshold";
  let cassieBaxterMetastableOnly = false;

  if (youngContactAngleDeg <= 90) {
    // Hydrophilic / lyophilic chemistry (cos θ_Y >= 0): Wenzel (or hemi-wicking) is always lower in energy.
    thermodynamicallyStableState = "wenzel_impregnating";
    cassieBaxterMetastableOnly = true;
  } else if (Math.abs(cosYoung - rawCosCrit) <= 1e-9) {
    thermodynamicallyStableState = "coexistence_threshold";
    cassieBaxterMetastableOnly = false;
  } else if (youngContactAngleDeg > criticalTransitionAngleDeg) {
    thermodynamicallyStableState = "cassie_baxter_air_trapping";
    cassieBaxterMetastableOnly = false;
  } else {
    thermodynamicallyStableState = "wenzel_impregnating";
    cassieBaxterMetastableOnly = true;
  }

  return {
    wenzelApparentAngleDeg: wenzel.apparentContactAngleDeg,
    cassieBaxterApparentAngleDeg: cassie.apparentContactAngleDeg,
    criticalTransitionAngleDeg,
    criticalRoughnessFactor,
    thermodynamicallyStableState,
    cassieBaxterMetastableOnly,
  };
}
