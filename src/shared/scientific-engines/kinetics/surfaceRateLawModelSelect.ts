/**
 * Heterogeneous Surface Rate Law Discriminator
 *
 * Fits competing catalytic surface reaction mechanisms — Langmuir-Hinshelwood
 * single-site, Langmuir-Hinshelwood dual-site competitive, Eley-Rideal, and
 * Mars-van Krevelen (plus optional dual-site non-competitive and B-adsorbed
 * Eley-Rideal variants) — to experimental (P_A, P_B, rate) kinetic datasets via
 * multi-start Variable-Projection + box-constrained Levenberg-Marquardt
 * nonlinear least squares, ranking mechanisms by RSS, AIC, AICc, and BIC.
 */

export type SurfaceMechanismId =
  | "lh-single-site"
  | "lh-dual-site-competitive"
  | "eley-rideal"
  | "mars-van-krevelen"
  | "lh-dual-site-noncompetitive"
  | "eley-rideal-b-adsorbed";

export type RankingCriterion = "aicc" | "aic" | "bic" | "rss";

export type DiscriminationStrength = "decisive" | "strong" | "moderate" | "ambiguous";

/** Canonical 4 heterogeneous surface reaction mechanisms compared by default. */
export const DEFAULT_SURFACE_MECHANISMS: readonly SurfaceMechanismId[] = [
  "lh-single-site",
  "lh-dual-site-competitive",
  "eley-rideal",
  "mars-van-krevelen",
] as const;

/** Extended list including dual-site non-competitive LH and B-adsorbed Eley-Rideal. */
export const ALL_SURFACE_MECHANISMS: readonly SurfaceMechanismId[] = [
  "lh-single-site",
  "lh-dual-site-competitive",
  "lh-dual-site-noncompetitive",
  "eley-rideal",
  "eley-rideal-b-adsorbed",
  "mars-van-krevelen",
] as const;

export interface SurfaceRateDataPoint {
  /** Partial pressure or concentration of reactant A (>= 0). */
  pA: number;
  /** Partial pressure or concentration of reactant B (>= 0). */
  pB: number;
  /** Measured intrinsic reaction rate (>= 0). */
  rate: number;
}

export interface SurfaceRateParameters {
  /** Intrinsic surface reaction rate constant k (for Langmuir-Hinshelwood & Eley-Rideal). */
  k?: number;
  /** Adsorption equilibrium constant K_A of reactant A. */
  KA?: number;
  /** Adsorption equilibrium constant K_B of reactant B. */
  KB?: number;
  /** Low-coverage second-order apparent rate constant (k*K_A*K_B for LH; k*K_A or k*K_B for ER). */
  kApparent?: number;
  /** Substrate reduction rate constant k_red (for Mars-van Krevelen). */
  kRed?: number;
  /** Oxidant re-oxidation rate constant k_ox (for Mars-van Krevelen). */
  kOx?: number;
  /** Stoichiometric oxidant moles per mole of A in Mars-van Krevelen (default 1). */
  mvkStoichNu?: number;
  /** Oxidant pressure exponent m in Mars-van Krevelen (default 1; e.g. 0.5 for dissociative O2). */
  mvkOxidantOrder?: number;
}

export interface SurfaceCoverageState {
  /** Adsorbed A fractional coverage (LH and A-adsorbed ER; 0 for B-adsorbed ER). */
  thetaA?: number;
  /** Adsorbed B fractional coverage (LH and B-adsorbed ER; 0 for A-adsorbed ER). */
  thetaB?: number;
  /** Vacant active-site fraction (competitive LH and ER). */
  thetaVacant?: number;
  /** Vacant site-1 fraction for A and site-2 fraction for B (dual-site non-competitive LH). */
  thetaVacantSiteA?: number;
  thetaVacantSiteB?: number;
  /** Oxidized lattice-oxygen fraction (Mars-van Krevelen). */
  thetaOx?: number;
  /** Oxygen-vacancy / reduced site fraction (Mars-van Krevelen). */
  thetaRed?: number;
}

export interface SurfaceModelSelectOptions {
  /** Candidate mechanisms to fit and rank (defaults to DEFAULT_SURFACE_MECHANISMS). */
  mechanisms?: readonly SurfaceMechanismId[];
  /** Primary criterion used to sort rankedModels and choose bestModel (default "aicc"). */
  primaryCriterion?: RankingCriterion;
  /**
   * Whether to count residual error variance sigma^2 in the Gaussian likelihood
   * parameter count K = p + 1 (Burnham & Anderson 2002 / Hurvich & Tsai 1989; default true).
   * Set false to use K = p.
   */
  includeVarianceParameter?: boolean;
  /** Fixed Mars-van Krevelen stoichiometric oxidant factor nu > 0 (default 1). */
  mvkStoichNu?: number;
  /** Fixed Mars-van Krevelen oxidant pressure exponent m > 0 (default 1). */
  mvkOxidantOrder?: number;
  /** Maximum Levenberg-Marquardt iterations per multi-start seed (default 300). */
  maxIterations?: number;
}

export interface InformationCriteriaInput {
  rss: number;
  numObservations: number;
  numParameters: number;
  includeVarianceParameter?: boolean;
  /** Mean squared scale of observed rates for noiseless-fit roundoff floor. */
  meanSquaredRate?: number;
}

export interface InformationCriteriaValues {
  likelihoodParameters: number;
  aic: number;
  aicc: number;
  bic: number;
}

export interface SurfaceMechanismFitResult {
  mechanism: SurfaceMechanismId;
  label: string;
  equation: string;
  parameters: SurfaceRateParameters;
  /** Number of free fitted kinetic parameters p (2 or 3). */
  numParameters: number;
  /** Total Gaussian-likelihood parameters K (p + 1 when includeVarianceParameter is true, else p). */
  likelihoodParameters: number;
  /** Number of experimental observations n. */
  numObservations: number;
  /** Residual degrees of freedom (n - p). */
  degreesOfFreedom: number;
  /** Residual sum of squares sum((r_i - r_hat_i)^2). */
  rss: number;
  /** Root mean square error sqrt(RSS / n). */
  rmse: number;
  /** Coefficient of determination R^2. */
  rSquared: number;
  /** Adjusted coefficient of determination R^2_adj. */
  adjustedRSquared: number;
  /** Akaike Information Criterion. */
  aic: number;
  /** Small-sample corrected Akaike Information Criterion (AICc). */
  aicc: number;
  /** Bayesian (Schwarz) Information Criterion. */
  bic: number;
  /** Difference from minimum AICc across candidate models (>= 0). */
  deltaAicc: number;
  /** Difference from minimum AIC across candidate models (>= 0). */
  deltaAic: number;
  /** Difference from minimum BIC across candidate models (>= 0). */
  deltaBic: number;
  /** Burnham-Anderson Akaike weight computed from AICc (sums to 1). */
  akaikeWeight: number;
  /** Schwarz posterior weight computed from BIC (sums to 1). */
  bicWeight: number;
  /** Model-predicted reaction rates at each input point. */
  predictions: number[];
  /** Residuals (observed - predicted) at each input point. */
  residuals: number[];
  /** Asymptotic 1-sigma parameter standard errors from Gauss-Newton covariance s^2 (J^T J)^-1. */
  parameterStandardErrors: Partial<Record<"k" | "KA" | "KB" | "kRed" | "kOx", number>>;
  /** Whether Levenberg-Marquardt converged within tolerance. */
  converged: boolean;
  /** Number of Levenberg-Marquardt iterations executed on the optimal seed. */
  iterations: number;
}

export interface SurfaceModelSelectionResult {
  primaryCriterion: RankingCriterion;
  bestModel: SurfaceMechanismFitResult;
  /** Ratio w_best / w_secondBest of AICc Akaike weights (>= 1, or Infinity if single model). */
  evidenceRatioAicc: number;
  /** Qualitative Burnham-Anderson support gap against the runner-up model. */
  discriminationStrength: DiscriminationStrength;
  /** Fitted candidate mechanisms sorted ascending by primaryCriterion. */
  rankedModels: SurfaceMechanismFitResult[];
  /** Mechanisms ordered strictly by RSS ascending. */
  rankingByRss: SurfaceMechanismId[];
  /** Mechanisms ordered strictly by AIC ascending. */
  rankingByAic: SurfaceMechanismId[];
  /** Mechanisms ordered strictly by AICc ascending. */
  rankingByAicc: SurfaceMechanismId[];
  /** Mechanisms ordered strictly by BIC ascending. */
  rankingByBic: SurfaceMechanismId[];
}

export interface DiscriminationDesignBounds {
  pAMin: number;
  pAMax: number;
  pBMin: number;
  pBMax: number;
  /** Grid resolution along each pressure axis (default 25). */
  gridSteps?: number;
}

export interface DiscriminatingConditionSuggestion {
  pA: number;
  pB: number;
  /** Akaike-weighted pairwise squared rate divergence sum_{i<j} w_i w_j (r_i - r_j)^2. */
  weightedDivergence: number;
  /** Predicted rates at (pA, pB) for each ranked mechanism. */
  predictedRatesByMechanism: Record<string, number>;
}

interface MechanismMetadata {
  label: string;
  equation: string;
  numParameters: number;
}

const MECHANISM_METADATA: Record<SurfaceMechanismId, MechanismMetadata> = {
  "lh-single-site": {
    label: "Langmuir-Hinshelwood (Single-Site)",
    equation: "r = (k * K_A * K_B * P_A * P_B) / (1 + K_A * P_A + K_B * P_B)",
    numParameters: 3,
  },
  "lh-dual-site-competitive": {
    label: "Langmuir-Hinshelwood (Dual-Site Competitive)",
    equation: "r = (k * K_A * K_B * P_A * P_B) / (1 + K_A * P_A + K_B * P_B)^2",
    numParameters: 3,
  },
  "lh-dual-site-noncompetitive": {
    label: "Langmuir-Hinshelwood (Dual-Site Non-Competitive)",
    equation: "r = (k * K_A * K_B * P_A * P_B) / ((1 + K_A * P_A) * (1 + K_B * P_B))",
    numParameters: 3,
  },
  "eley-rideal": {
    label: "Eley-Rideal (Adsorbed A + Gas-Phase B)",
    equation: "r = (k * K_A * P_A * P_B) / (1 + K_A * P_A)",
    numParameters: 2,
  },
  "eley-rideal-b-adsorbed": {
    label: "Eley-Rideal (Adsorbed B + Gas-Phase A)",
    equation: "r = (k * K_B * P_A * P_B) / (1 + K_B * P_B)",
    numParameters: 2,
  },
  "mars-van-krevelen": {
    label: "Mars-van Krevelen (Redox Lattice Oxygen)",
    equation: "r = (k_red * k_ox * P_A * P_B^m) / (k_ox * P_B^m + nu * k_red * P_A)",
    numParameters: 2,
  },
};

/**
 * Evaluates the steady-state intrinsic surface reaction rate r(P_A, P_B)
 * for a specified catalytic mechanism and parameter set.
 */
export function evaluateSurfaceRateLaw(
  mechanism: SurfaceMechanismId,
  pA: number,
  pB: number,
  params: SurfaceRateParameters,
): number {
  if (!Number.isFinite(pA) || !Number.isFinite(pB) || pA < 0 || pB < 0) {
    throw new RangeError(`Partial pressures must be finite and non-negative; got pA=${pA}, pB=${pB}.`);
  }
  if (pA === 0 || pB === 0) {
    return 0;
  }

  switch (mechanism) {
    case "lh-single-site": {
      const k = requireNonNegativeParam(params.k, "k");
      const KA = requireNonNegativeParam(params.KA, "KA");
      const KB = requireNonNegativeParam(params.KB, "KB");
      const denom = 1 + KA * pA + KB * pB;
      return (k * KA * KB * pA * pB) / denom;
    }
    case "lh-dual-site-competitive": {
      const k = requireNonNegativeParam(params.k, "k");
      const KA = requireNonNegativeParam(params.KA, "KA");
      const KB = requireNonNegativeParam(params.KB, "KB");
      const denom = 1 + KA * pA + KB * pB;
      return (k * KA * KB * pA * pB) / (denom * denom);
    }
    case "lh-dual-site-noncompetitive": {
      const k = requireNonNegativeParam(params.k, "k");
      const KA = requireNonNegativeParam(params.KA, "KA");
      const KB = requireNonNegativeParam(params.KB, "KB");
      return (k * KA * KB * pA * pB) / ((1 + KA * pA) * (1 + KB * pB));
    }
    case "eley-rideal": {
      const k = requireNonNegativeParam(params.k, "k");
      const KA = requireNonNegativeParam(params.KA, "KA");
      return (k * KA * pA * pB) / (1 + KA * pA);
    }
    case "eley-rideal-b-adsorbed": {
      const k = requireNonNegativeParam(params.k, "k");
      const KB = requireNonNegativeParam(params.KB, "KB");
      return (k * KB * pA * pB) / (1 + KB * pB);
    }
    case "mars-van-krevelen": {
      const kRed = requireNonNegativeParam(params.kRed, "kRed");
      const kOx = requireNonNegativeParam(params.kOx, "kOx");
      const nu = params.mvkStoichNu ?? 1;
      const m = params.mvkOxidantOrder ?? 1;
      if (!Number.isFinite(nu) || nu <= 0 || !Number.isFinite(m) || m <= 0) {
        throw new RangeError("Mars-van Krevelen stoichiometry nu and oxidant order m must be finite and > 0.");
      }
      const pBm = m === 1 ? pB : Math.pow(pB, m);
      const u = kRed * pA;
      const v = kOx * pBm;
      const denom = v + nu * u;
      return denom <= 0 ? 0 : (u * v) / denom;
    }
  }
}

/**
 * Computes steady-state fractional surface site coverages at (P_A, P_B)
 * obeying exact site-balance conservation.
 */
export function evaluateSurfaceCoverages(
  mechanism: SurfaceMechanismId,
  pA: number,
  pB: number,
  params: SurfaceRateParameters,
): SurfaceCoverageState {
  if (!Number.isFinite(pA) || !Number.isFinite(pB) || pA < 0 || pB < 0) {
    throw new RangeError(`Partial pressures must be finite and non-negative; got pA=${pA}, pB=${pB}.`);
  }

  switch (mechanism) {
    case "lh-single-site":
    case "lh-dual-site-competitive": {
      const KA = requireNonNegativeParam(params.KA, "KA");
      const KB = requireNonNegativeParam(params.KB, "KB");
      const denom = 1 + KA * pA + KB * pB;
      return {
        thetaA: (KA * pA) / denom,
        thetaB: (KB * pB) / denom,
        thetaVacant: 1 / denom,
      };
    }
    case "lh-dual-site-noncompetitive": {
      const KA = requireNonNegativeParam(params.KA, "KA");
      const KB = requireNonNegativeParam(params.KB, "KB");
      const dA = 1 + KA * pA;
      const dB = 1 + KB * pB;
      return {
        thetaA: (KA * pA) / dA,
        thetaB: (KB * pB) / dB,
        thetaVacantSiteA: 1 / dA,
        thetaVacantSiteB: 1 / dB,
      };
    }
    case "eley-rideal": {
      const KA = requireNonNegativeParam(params.KA, "KA");
      const dA = 1 + KA * pA;
      return {
        thetaA: (KA * pA) / dA,
        thetaB: 0,
        thetaVacant: 1 / dA,
      };
    }
    case "eley-rideal-b-adsorbed": {
      const KB = requireNonNegativeParam(params.KB, "KB");
      const dB = 1 + KB * pB;
      return {
        thetaA: 0,
        thetaB: (KB * pB) / dB,
        thetaVacant: 1 / dB,
      };
    }
    case "mars-van-krevelen": {
      const kRed = requireNonNegativeParam(params.kRed, "kRed");
      const kOx = requireNonNegativeParam(params.kOx, "kOx");
      const nu = params.mvkStoichNu ?? 1;
      const m = params.mvkOxidantOrder ?? 1;
      if (!Number.isFinite(nu) || nu <= 0 || !Number.isFinite(m) || m <= 0) {
        throw new RangeError("Mars-van Krevelen stoichiometry nu and oxidant order m must be finite and > 0.");
      }
      const pBm = pB === 0 ? 0 : m === 1 ? pB : Math.pow(pB, m);
      const u = nu * kRed * pA;
      const v = kOx * pBm;
      const denom = v + u;
      if (denom <= 0) {
        return { thetaOx: 1, thetaRed: 0 };
      }
      const thetaOx = v / denom;
      return {
        thetaOx,
        thetaRed: u / denom,
      };
    }
  }
}

/**
 * Computes Gaussian least-squares AIC, Hurvich-Tsai small-sample AICc, and Schwarz BIC.
 * Uses a machine-precision roundoff floor (1e-24 * meanSquaredRate) so noiseless exact
 * fits remain finite and properly penalize superfluous parameters without affecting
 * any realistic noisy dataset.
 */
export function computeInformationCriteria(input: InformationCriteriaInput): InformationCriteriaValues {
  const { rss, numObservations: n, numParameters: p } = input;
  const includeVariance = input.includeVarianceParameter ?? true;
  if (!Number.isFinite(rss) || rss < 0) {
    throw new RangeError(`RSS must be finite and non-negative; got ${rss}.`);
  }
  if (!Number.isInteger(n) || n <= 0) {
    throw new RangeError(`numObservations must be a positive integer; got ${n}.`);
  }
  if (!Number.isInteger(p) || p < 0) {
    throw new RangeError(`numParameters must be a non-negative integer; got ${p}.`);
  }

  const K = includeVariance ? p + 1 : p;
  const scale2 = input.meanSquaredRate !== undefined && input.meanSquaredRate > 0 ? input.meanSquaredRate : 1;
  const sigma2Hat = Math.max(rss / n, 1e-24 * scale2);
  const nLnSigma2 = n * Math.log(sigma2Hat);

  const aic = nLnSigma2 + 2 * K;
  const aicc = n <= K + 1 ? Number.POSITIVE_INFINITY : aic + (2 * K * (K + 1)) / (n - K - 1);
  const bic = nLnSigma2 + K * Math.log(n);

  return {
    likelihoodParameters: K,
    aic,
    aicc,
    bic,
  };
}

/**
 * Fits a single heterogeneous surface reaction mechanism to (P_A, P_B, rate) data.
 */
export function fitSurfaceRateLaw(
  mechanism: SurfaceMechanismId,
  data: readonly SurfaceRateDataPoint[],
  options: SurfaceModelSelectOptions = {},
): SurfaceMechanismFitResult {
  validateDataset(data);
  const n = data.length;
  const meta = MECHANISM_METADATA[mechanism];
  const includeVariance = options.includeVarianceParameter ?? true;
  const maxIterations = options.maxIterations ?? 300;
  const mvkStoichNu = options.mvkStoichNu ?? 1;
  const mvkOxidantOrder = options.mvkOxidantOrder ?? 1;

  if (!Number.isFinite(mvkStoichNu) || mvkStoichNu <= 0) {
    throw new RangeError(`mvkStoichNu must be finite and > 0; got ${mvkStoichNu}.`);
  }
  if (!Number.isFinite(mvkOxidantOrder) || mvkOxidantOrder <= 0) {
    throw new RangeError(`mvkOxidantOrder must be finite and > 0; got ${mvkOxidantOrder}.`);
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 10) {
    throw new RangeError(`maxIterations must be an integer >= 10; got ${maxIterations}.`);
  }

  const scales = computeDatasetScales(data);
  const rawFit = fitMechanismInternal(
    mechanism,
    data,
    scales,
    maxIterations,
    mvkStoichNu,
    mvkOxidantOrder,
  );

  const predictions = new Array<number>(n);
  const residuals = new Array<number>(n);
  let rss = 0;
  let meanRate = 0;
  let meanSquaredRate = 0;
  for (let i = 0; i < n; i++) {
    meanRate += data[i].rate;
    meanSquaredRate += data[i].rate * data[i].rate;
  }
  meanRate /= n;
  meanSquaredRate /= n;

  let tss = 0;
  for (let i = 0; i < n; i++) {
    const pred = evaluateSurfaceRateLaw(mechanism, data[i].pA, data[i].pB, rawFit.parameters);
    const res = data[i].rate - pred;
    predictions[i] = pred;
    residuals[i] = res;
    rss += res * res;
    const centered = data[i].rate - meanRate;
    tss += centered * centered;
  }

  const p = meta.numParameters;
  const dof = n - p;
  const rmse = Math.sqrt(rss / n);
  const rSquared = tss > 0 ? 1 - rss / tss : rss === 0 ? 1 : 0;
  const adjustedRSquared = n > p + 1 ? 1 - ((1 - rSquared) * (n - 1)) / (n - p - 1) : Number.NaN;

  const ic = computeInformationCriteria({
    rss,
    numObservations: n,
    numParameters: p,
    includeVarianceParameter: includeVariance,
    meanSquaredRate,
  });

  const parameterStandardErrors = computePhysicalStandardErrors(
    mechanism,
    data,
    rawFit.parameters,
    rss,
    dof,
  );

  return {
    mechanism,
    label: meta.label,
    equation: meta.equation,
    parameters: rawFit.parameters,
    numParameters: p,
    likelihoodParameters: ic.likelihoodParameters,
    numObservations: n,
    degreesOfFreedom: dof,
    rss,
    rmse,
    rSquared,
    adjustedRSquared,
    aic: ic.aic,
    aicc: ic.aicc,
    bic: ic.bic,
    deltaAicc: 0,
    deltaAic: 0,
    deltaBic: 0,
    akaikeWeight: 1,
    bicWeight: 1,
    predictions,
    residuals,
    parameterStandardErrors,
    converged: rawFit.converged,
    iterations: rawFit.iterations,
  };
}

/**
 * Fits all candidate heterogeneous surface rate laws (defaulting to Langmuir-Hinshelwood
 * single-site, Langmuir-Hinshelwood dual-site competitive, Eley-Rideal, and Mars-van Krevelen)
 * to experimental (P_A, P_B, rate) data and ranks mechanisms by RSS, AIC, AICc, and BIC.
 */
export function selectSurfaceRateLawModel(
  data: readonly SurfaceRateDataPoint[],
  options: SurfaceModelSelectOptions = {},
): SurfaceModelSelectionResult {
  validateDataset(data);
  const mechanisms = options.mechanisms ?? DEFAULT_SURFACE_MECHANISMS;
  if (mechanisms.length === 0) {
    throw new RangeError("At least one candidate surface mechanism must be specified.");
  }

  const uniqueMechanisms = Array.from(new Set(mechanisms));
  const primaryCriterion: RankingCriterion = options.primaryCriterion ?? "aicc";

  const fits = uniqueMechanisms.map((mech) => fitSurfaceRateLaw(mech, data, options));

  const minAic = Math.min(...fits.map((f) => f.aic));
  const minAicc = Math.min(...fits.map((f) => f.aicc));
  const minBic = Math.min(...fits.map((f) => f.bic));

  const rawAkaikeWeights = fits.map((f) => {
    const delta = Number.isFinite(f.aicc) && Number.isFinite(minAicc) ? f.aicc - minAicc : Number.POSITIVE_INFINITY;
    f.deltaAicc = Number.isFinite(delta) ? Math.max(0, delta) : Number.POSITIVE_INFINITY;
    f.deltaAic = Math.max(0, f.aic - minAic);
    f.deltaBic = Math.max(0, f.bic - minBic);
    return Number.isFinite(f.deltaAicc) ? Math.exp(-0.5 * f.deltaAicc) : 0;
  });

  // Fallback to AIC weights if small-sample n <= K + 1 made every AICc infinite
  let sumAkaike = rawAkaikeWeights.reduce((acc, w) => acc + w, 0);
  if (sumAkaike <= 0) {
    for (let i = 0; i < fits.length; i++) {
      rawAkaikeWeights[i] = Math.exp(-0.5 * fits[i].deltaAic);
    }
    sumAkaike = rawAkaikeWeights.reduce((acc, w) => acc + w, 0);
  }

  const rawBicWeights = fits.map((f) => Math.exp(-0.5 * f.deltaBic));
  const sumBic = rawBicWeights.reduce((acc, w) => acc + w, 0);

  for (let i = 0; i < fits.length; i++) {
    fits[i].akaikeWeight = sumAkaike > 0 ? rawAkaikeWeights[i] / sumAkaike : 1 / fits.length;
    fits[i].bicWeight = sumBic > 0 ? rawBicWeights[i] / sumBic : 1 / fits.length;
  }

  const comparator = (criterion: RankingCriterion) => (a: SurfaceMechanismFitResult, b: SurfaceMechanismFitResult) => {
    const va = a[criterion];
    const vb = b[criterion];
    if (va !== vb) {
      return va - vb;
    }
    if (a.numParameters !== b.numParameters) {
      return a.numParameters - b.numParameters;
    }
    return a.rss - b.rss;
  };

  const rankedModels = [...fits].sort(comparator(primaryCriterion));
  const byRss = [...fits].sort(comparator("rss"));
  const byAic = [...fits].sort(comparator("aic"));
  const byAicc = [...fits].sort(comparator("aicc"));
  const byBic = [...fits].sort(comparator("bic"));

  const bestAicc = byAicc[0];
  const secondAicc = byAicc[1];
  const evidenceRatioAicc =
    secondAicc === undefined || secondAicc.akaikeWeight <= 0
      ? Number.POSITIVE_INFINITY
      : bestAicc.akaikeWeight / secondAicc.akaikeWeight;

  const runnerUpGap =
    secondAicc === undefined
      ? Number.POSITIVE_INFINITY
      : Number.isFinite(secondAicc.deltaAicc)
        ? secondAicc.deltaAicc - bestAicc.deltaAicc
        : secondAicc.deltaAic - bestAicc.deltaAic;

  const discriminationStrength: DiscriminationStrength =
    runnerUpGap > 10
      ? "decisive"
      : runnerUpGap > 4
        ? "strong"
        : runnerUpGap > 2
          ? "moderate"
          : "ambiguous";

  return {
    primaryCriterion,
    bestModel: rankedModels[0],
    evidenceRatioAicc,
    discriminationStrength,
    rankedModels,
    rankingByRss: byRss.map((m) => m.mechanism),
    rankingByAic: byAic.map((m) => m.mechanism),
    rankingByAicc: byAicc.map((m) => m.mechanism),
    rankingByBic: byBic.map((m) => m.mechanism),
  };
}

/**
 * Hunter-Reiner / Box-Hill experimental design locator: searches [pAMin, pAMax] x [pBMin, pBMax]
 * for the next (P_A, P_B) condition that maximizes Akaike-weighted pairwise rate divergence
 * among competing mechanisms.
 */
export function suggestDiscriminatingConditions(
  selection: SurfaceModelSelectionResult,
  bounds: DiscriminationDesignBounds,
): DiscriminatingConditionSuggestion {
  const { pAMin, pAMax, pBMin, pBMax } = bounds;
  const steps = bounds.gridSteps ?? 25;
  if (
    !Number.isFinite(pAMin) ||
    !Number.isFinite(pAMax) ||
    !Number.isFinite(pBMin) ||
    !Number.isFinite(pBMax) ||
    pAMin < 0 ||
    pBMin < 0 ||
    pAMax < pAMin ||
    pBMax < pBMin
  ) {
    throw new RangeError("Invalid pressure design bounds for discrimination search.");
  }
  if (!Number.isInteger(steps) || steps < 2) {
    throw new RangeError(`gridSteps must be an integer >= 2; got ${steps}.`);
  }

  const models = selection.rankedModels;
  let bestPA = pAMin;
  let bestPB = pBMin;
  let bestDiv = -1;
  let bestPreds: Record<string, number> = {};

  for (let ia = 0; ia < steps; ia++) {
    const pA = pAMin + ((pAMax - pAMin) * ia) / (steps - 1);
    for (let ib = 0; ib < steps; ib++) {
      const pB = pBMin + ((pBMax - pBMin) * ib) / (steps - 1);
      const preds = models.map((m) => evaluateSurfaceRateLaw(m.mechanism, pA, pB, m.parameters));
      let div = 0;
      for (let i = 0; i < models.length; i++) {
        for (let j = i + 1; j < models.length; j++) {
          const diff = preds[i] - preds[j];
          // Add small uniform floor weight (0.05 / M) so plausible runner-up models still contribute
          const wi = 0.9 * models[i].akaikeWeight + 0.1 / models.length;
          const wj = 0.9 * models[j].akaikeWeight + 0.1 / models.length;
          div += wi * wj * diff * diff;
        }
      }
      if (div > bestDiv) {
        bestDiv = div;
        bestPA = pA;
        bestPB = pB;
        const map: Record<string, number> = {};
        for (let i = 0; i < models.length; i++) {
          map[models[i].mechanism] = preds[i];
        }
        bestPreds = map;
      }
    }
  }

  return {
    pA: bestPA,
    pB: bestPB,
    weightedDivergence: Math.max(0, bestDiv),
    predictedRatesByMechanism: bestPreds,
  };
}

// ============================================================================
// Internal Numerical Optimization & Linear Algebra Routines
// ============================================================================

interface DatasetScales {
  pARef: number;
  pBRef: number;
  rateRef: number;
  maxPA: number;
  maxPB: number;
  kAMin: number;
  kBMin: number;
  kAMax: number;
  kBMax: number;
}

interface InternalFitOutcome {
  parameters: SurfaceRateParameters;
  converged: boolean;
  iterations: number;
}

interface LmSolution {
  theta: number[];
  rss: number;
  converged: boolean;
  iterations: number;
}

function requireNonNegativeParam(value: number | undefined, name: string): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`Parameter '${name}' must be a finite non-negative number; got ${value}.`);
  }
  return value;
}

function validateDataset(data: readonly SurfaceRateDataPoint[]): void {
  if (!Array.isArray(data) || data.length < 4) {
    throw new RangeError(
      `Surface rate law discrimination requires at least 4 (pA, pB, rate) observations; received ${data?.length ?? 0}.`,
    );
  }

  let positiveRateCount = 0;
  let positivePressurePairs = 0;
  for (let i = 0; i < data.length; i++) {
    const pt = data[i];
    if (!Number.isFinite(pt.pA) || pt.pA < 0) {
      throw new RangeError(`Invalid pA at index ${i}: expected finite number >= 0, got ${pt.pA}.`);
    }
    if (!Number.isFinite(pt.pB) || pt.pB < 0) {
      throw new RangeError(`Invalid pB at index ${i}: expected finite number >= 0, got ${pt.pB}.`);
    }
    if (!Number.isFinite(pt.rate) || pt.rate < 0) {
      throw new RangeError(`Invalid rate at index ${i}: expected finite number >= 0, got ${pt.rate}.`);
    }
    if (pt.rate > 0) {
      positiveRateCount++;
    }
    if (pt.pA > 0 && pt.pB > 0) {
      positivePressurePairs++;
    }
  }

  if (positiveRateCount === 0) {
    throw new RangeError("Dataset must contain at least one positive reaction rate measurement.");
  }
  if (positivePressurePairs < 3) {
    throw new RangeError("Dataset must contain at least 3 points with pA > 0 and pB > 0.");
  }
}

function medianPositive(values: number[]): number {
  const pos = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (pos.length === 0) {
    return 1;
  }
  const mid = Math.floor(pos.length / 2);
  return pos.length % 2 === 1 ? pos[mid] : 0.5 * (pos[mid - 1] + pos[mid]);
}

function computeDatasetScales(data: readonly SurfaceRateDataPoint[]): DatasetScales {
  const pAs = data.map((d) => d.pA);
  const pBs = data.map((d) => d.pB);
  const rates = data.map((d) => d.rate);

  const pARef = medianPositive(pAs);
  const pBRef = medianPositive(pBs);
  const rateRef = medianPositive(rates);
  const maxPA = Math.max(...pAs, pARef);
  const maxPB = Math.max(...pBs, pBRef);

  return {
    pARef,
    pBRef,
    rateRef,
    maxPA,
    maxPB,
    kAMin: 1e-10 / Math.max(maxPA, 1e-30),
    kBMin: 1e-10 / Math.max(maxPB, 1e-30),
    kAMax: 1e8 / Math.max(pARef, 1e-30),
    kBMax: 1e8 / Math.max(pBRef, 1e-30),
  };
}

function buildAdsorptionGrid(kMin: number, pRef: number, count: number): number[] {
  const invRef = 1 / Math.max(pRef, 1e-30);
  const grid: number[] = [kMin];
  for (let i = 0; i < count; i++) {
    const exp = -3.5 + (7.0 * i) / (count - 1);
    const val = invRef * Math.pow(10, exp);
    if (val > kMin) {
      grid.push(val);
    }
  }
  return grid;
}

function fitMechanismInternal(
  mechanism: SurfaceMechanismId,
  data: readonly SurfaceRateDataPoint[],
  scales: DatasetScales,
  maxIterations: number,
  mvkStoichNu: number,
  mvkOxidantOrder: number,
): InternalFitOutcome {
  switch (mechanism) {
    case "lh-single-site":
    case "lh-dual-site-competitive":
    case "lh-dual-site-noncompetitive":
      return fitThreeParamLh(mechanism, data, scales, maxIterations);
    case "eley-rideal":
      return fitTwoParamEr(data, scales, maxIterations, "A");
    case "eley-rideal-b-adsorbed":
      return fitTwoParamEr(data, scales, maxIterations, "B");
    case "mars-van-krevelen":
      return fitMarsVanKrevelen(data, scales, maxIterations, mvkStoichNu, mvkOxidantOrder);
  }
}

/**
 * Fits 3-parameter Langmuir-Hinshelwood models via internal reparameterization
 * (alpha = k * K_A * K_B, K_A, K_B) using Variable Projection multi-start +
 * weighted Hougen-Watson linearization + projected Levenberg-Marquardt.
 */
function fitThreeParamLh(
  mechanism: "lh-single-site" | "lh-dual-site-competitive" | "lh-dual-site-noncompetitive",
  data: readonly SurfaceRateDataPoint[],
  scales: DatasetScales,
  maxIterations: number,
): InternalFitOutcome {
  const n = data.length;
  const alphaScale = scales.rateRef / Math.max(scales.pARef * scales.pBRef, 1e-30);
  const alphaMin = 1e-18 * alphaScale;
  const alphaMax = 1e18 * alphaScale;

  const basisEval = (pA: number, pB: number, KA: number, KB: number): number => {
    if (pA === 0 || pB === 0) return 0;
    if (mechanism === "lh-single-site") {
      return (pA * pB) / (1 + KA * pA + KB * pB);
    }
    if (mechanism === "lh-dual-site-competitive") {
      const d = 1 + KA * pA + KB * pB;
      return (pA * pB) / (d * d);
    }
    return (pA * pB) / ((1 + KA * pA) * (1 + KB * pB));
  };

  // Variable Projection over 2D (K_A, K_B) grid to locate top global candidate basins
  const gridKA = buildAdsorptionGrid(scales.kAMin, scales.pARef, 19);
  const gridKB = buildAdsorptionGrid(scales.kBMin, scales.pBRef, 19);

  const candidates: Array<{ rss: number; theta: [number, number, number] }> = [];
  for (const KA of gridKA) {
    for (const KB of gridKB) {
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        const f = basisEval(data[i].pA, data[i].pB, KA, KB);
        num += data[i].rate * f;
        den += f * f;
      }
      if (den <= 0) continue;
      const alpha = clamp(num / den, alphaMin, alphaMax);
      let rss = 0;
      for (let i = 0; i < n; i++) {
        const e = alpha * basisEval(data[i].pA, data[i].pB, KA, KB) - data[i].rate;
        rss += e * e;
      }
      candidates.push({ rss, theta: [alpha, KA, KB] });
    }
  }
  candidates.sort((a, b) => a.rss - b.rss);

  const seeds: Array<[number, number, number]> = [];
  for (const c of candidates) {
    if (seeds.length >= 4) break;
    const isNearExisting = seeds.some(
      (s) =>
        Math.abs(Math.log(c.theta[1] / s[1])) < 0.6 &&
        Math.abs(Math.log(c.theta[2] / s[2])) < 0.6,
    );
    if (!isNearExisting) {
      seeds.push(c.theta);
    }
  }

  // Add weighted Hougen-Watson linearized regression seed
  const linSeed = linearizedLhSeed(mechanism, data, scales, alphaMin, alphaMax);
  if (linSeed !== null) {
    seeds.push(linSeed);
  }
  if (seeds.length === 0) {
    seeds.push([alphaScale, 1 / scales.pARef, 1 / scales.pBRef]);
  }

  const lower = [alphaMin, scales.kAMin, scales.kBMin];
  const upper = [alphaMax, scales.kAMax, scales.kBMax];
  const paramScales = [alphaScale, 1 / scales.pARef, 1 / scales.pBRef];

  const evaluateAndJacobian = (theta: readonly number[], preds: number[], jac: number[][]): void => {
    const [alpha, KA, KB] = theta;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      if (pA === 0 || pB === 0) {
        preds[i] = 0;
        jac[i][0] = 0;
        jac[i][1] = 0;
        jac[i][2] = 0;
        continue;
      }
      if (mechanism === "lh-single-site") {
        const d = 1 + KA * pA + KB * pB;
        const f = (pA * pB) / d;
        const rHat = alpha * f;
        preds[i] = rHat;
        jac[i][0] = f;
        jac[i][1] = (-rHat * pA) / d;
        jac[i][2] = (-rHat * pB) / d;
      } else if (mechanism === "lh-dual-site-competitive") {
        const d = 1 + KA * pA + KB * pB;
        const f = (pA * pB) / (d * d);
        const rHat = alpha * f;
        preds[i] = rHat;
        jac[i][0] = f;
        jac[i][1] = (-2 * rHat * pA) / d;
        jac[i][2] = (-2 * rHat * pB) / d;
      } else {
        const dA = 1 + KA * pA;
        const dB = 1 + KB * pB;
        const f = (pA * pB) / (dA * dB);
        const rHat = alpha * f;
        preds[i] = rHat;
        jac[i][0] = f;
        jac[i][1] = (-rHat * pA) / dA;
        jac[i][2] = (-rHat * pB) / dB;
      }
    }
  };

  let bestSol: LmSolution | null = null;
  for (const seed of seeds) {
    const sol = projectedLevenbergMarquardt(
      data,
      seed,
      lower,
      upper,
      paramScales,
      evaluateAndJacobian,
      maxIterations,
    );
    if (bestSol === null || sol.rss < bestSol.rss) {
      bestSol = sol;
    }
  }

  const finalSol = bestSol!;
  const [alpha, KA, KB] = finalSol.theta;
  const k = alpha / (KA * KB);

  return {
    parameters: {
      k,
      KA,
      KB,
      kApparent: alpha,
    },
    converged: finalSol.converged,
    iterations: finalSol.iterations,
  };
}

function linearizedLhSeed(
  mechanism: "lh-single-site" | "lh-dual-site-competitive" | "lh-dual-site-noncompetitive",
  data: readonly SurfaceRateDataPoint[],
  scales: DatasetScales,
  alphaMin: number,
  alphaMax: number,
): [number, number, number] | null {
  const X: number[][] = [];
  const y: number[] = [];
  const sqrtW: number[] = [];

  for (const pt of data) {
    if (pt.pA <= 0 || pt.pB <= 0 || pt.rate <= 0) continue;
    const prod = pt.pA * pt.pB;
    if (mechanism === "lh-dual-site-competitive") {
      // sqrt(pA*pB/r) = 1/sqrt(alpha) + (KA/sqrt(alpha))*pA + (KB/sqrt(alpha))*pB
      X.push([1, pt.pA, pt.pB]);
      y.push(Math.sqrt(prod / pt.rate));
      sqrtW.push(Math.pow(pt.rate, 1.5) / Math.sqrt(prod));
    } else {
      // pA*pB/r = 1/alpha + (KA/alpha)*pA + (KB/alpha)*pB (+ small cross-term for noncompetitive)
      X.push([1, pt.pA, pt.pB]);
      y.push(prod / pt.rate);
      sqrtW.push((pt.rate * pt.rate) / prod);
    }
  }

  if (X.length < 3) return null;
  const coeffs = solveWeightedLeastSquares(X, y, sqrtW);
  if (coeffs === null || coeffs[0] <= 0) return null;

  if (mechanism === "lh-dual-site-competitive") {
    const invSqrtAlpha = coeffs[0];
    const alpha = clamp(1 / (invSqrtAlpha * invSqrtAlpha), alphaMin, alphaMax);
    const KA = clamp(coeffs[1] / invSqrtAlpha, scales.kAMin, scales.kAMax);
    const KB = clamp(coeffs[2] / invSqrtAlpha, scales.kBMin, scales.kBMax);
    return [alpha, KA, KB];
  }

  const invAlpha = coeffs[0];
  const alpha = clamp(1 / invAlpha, alphaMin, alphaMax);
  const KA = clamp(coeffs[1] / invAlpha, scales.kAMin, scales.kAMax);
  const KB = clamp(coeffs[2] / invAlpha, scales.kBMin, scales.kBMax);
  return [alpha, KA, KB];
}

/**
 * Fits 2-parameter Eley-Rideal mechanism (either A-adsorbed or B-adsorbed)
 * via 1D Variable Projection + weighted linearization + projected Levenberg-Marquardt.
 */
function fitTwoParamEr(
  data: readonly SurfaceRateDataPoint[],
  scales: DatasetScales,
  maxIterations: number,
  adsorbedSpecies: "A" | "B",
): InternalFitOutcome {
  const n = data.length;
  const alphaScale = scales.rateRef / Math.max(scales.pARef * scales.pBRef, 1e-30);
  const alphaMin = 1e-18 * alphaScale;
  const alphaMax = 1e18 * alphaScale;
  const kMin = adsorbedSpecies === "A" ? scales.kAMin : scales.kBMin;
  const kMax = adsorbedSpecies === "A" ? scales.kAMax : scales.kBMax;
  const pRef = adsorbedSpecies === "A" ? scales.pARef : scales.pBRef;

  const gridK = buildAdsorptionGrid(kMin, pRef, 61);
  const candidates: Array<{ rss: number; theta: [number, number] }> = [];

  for (const K of gridK) {
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      if (pA === 0 || pB === 0) continue;
      const pAds = adsorbedSpecies === "A" ? pA : pB;
      const f = (pA * pB) / (1 + K * pAds);
      num += data[i].rate * f;
      den += f * f;
    }
    if (den <= 0) continue;
    const alpha = clamp(num / den, alphaMin, alphaMax);
    let rss = 0;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      const pAds = adsorbedSpecies === "A" ? pA : pB;
      const rHat = pA === 0 || pB === 0 ? 0 : (alpha * pA * pB) / (1 + K * pAds);
      const e = rHat - data[i].rate;
      rss += e * e;
    }
    candidates.push({ rss, theta: [alpha, K] });
  }
  candidates.sort((a, b) => a.rss - b.rss);

  const seeds: Array<[number, number]> = [];
  for (const c of candidates) {
    if (seeds.length >= 3) break;
    const isNear = seeds.some((s) => Math.abs(Math.log(c.theta[1] / s[1])) < 0.5);
    if (!isNear) {
      seeds.push(c.theta);
    }
  }

  // Weighted linearized seed: pA*pB/r = 1/alpha + (K/alpha)*pAds
  const X: number[][] = [];
  const y: number[] = [];
  const sqrtW: number[] = [];
  for (const pt of data) {
    if (pt.pA <= 0 || pt.pB <= 0 || pt.rate <= 0) continue;
    const prod = pt.pA * pt.pB;
    const pAds = adsorbedSpecies === "A" ? pt.pA : pt.pB;
    X.push([1, pAds]);
    y.push(prod / pt.rate);
    sqrtW.push((pt.rate * pt.rate) / prod);
  }
  if (X.length >= 2) {
    const coeffs = solveWeightedLeastSquares(X, y, sqrtW);
    if (coeffs !== null && coeffs[0] > 0) {
      const alpha = clamp(1 / coeffs[0], alphaMin, alphaMax);
      const K = clamp(coeffs[1] / coeffs[0], kMin, kMax);
      seeds.push([alpha, K]);
    }
  }
  if (seeds.length === 0) {
    seeds.push([alphaScale, 1 / pRef]);
  }

  const lower = [alphaMin, kMin];
  const upper = [alphaMax, kMax];
  const paramScales = [alphaScale, 1 / pRef];

  const evaluateAndJacobian = (theta: readonly number[], preds: number[], jac: number[][]): void => {
    const [alpha, K] = theta;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      if (pA === 0 || pB === 0) {
        preds[i] = 0;
        jac[i][0] = 0;
        jac[i][1] = 0;
        continue;
      }
      const pAds = adsorbedSpecies === "A" ? pA : pB;
      const d = 1 + K * pAds;
      const f = (pA * pB) / d;
      const rHat = alpha * f;
      preds[i] = rHat;
      jac[i][0] = f;
      jac[i][1] = (-rHat * pAds) / d;
    }
  };

  let bestSol: LmSolution | null = null;
  for (const seed of seeds) {
    const sol = projectedLevenbergMarquardt(
      data,
      seed,
      lower,
      upper,
      paramScales,
      evaluateAndJacobian,
      maxIterations,
    );
    if (bestSol === null || sol.rss < bestSol.rss) {
      bestSol = sol;
    }
  }

  const finalSol = bestSol!;
  const [alpha, K] = finalSol.theta;
  const k = alpha / K;

  return {
    parameters:
      adsorbedSpecies === "A"
        ? { k, KA: K, kApparent: alpha }
        : { k, KB: K, kApparent: alpha },
    converged: finalSol.converged,
    iterations: finalSol.iterations,
  };
}

/**
 * Fits 2-parameter Mars-van Krevelen redox mechanism:
 *   r = (k_red * k_ox * P_A * P_B^m) / (k_ox * P_B^m + nu * k_red * P_A)
 * via 1D Variable Projection over rho = (nu * k_red) / k_ox + weighted reciprocal
 * linearization + projected Levenberg-Marquardt directly in (k_red, k_ox).
 */
function fitMarsVanKrevelen(
  data: readonly SurfaceRateDataPoint[],
  scales: DatasetScales,
  maxIterations: number,
  nu: number,
  m: number,
): InternalFitOutcome {
  const n = data.length;
  const pBmRef = m === 1 ? scales.pBRef : Math.pow(scales.pBRef, m);
  const kRedScale = scales.rateRef / Math.max(scales.pARef, 1e-30);
  const kOxScale = (nu * scales.rateRef) / Math.max(pBmRef, 1e-30);
  const kRedMin = 1e-12 * kRedScale;
  const kRedMax = 1e12 * kRedScale;
  const kOxMin = 1e-12 * kOxScale;
  const kOxMax = 1e12 * kOxScale;

  // Variable Projection over rho = nu * k_red / k_ox: r = k_red * (pA * pB^m) / (pB^m + rho * pA)
  const rhoRef = pBmRef / Math.max(scales.pARef, 1e-30);
  const candidates: Array<{ rss: number; theta: [number, number] }> = [];
  const gridSteps = 81;
  for (let s = 0; s < gridSteps; s++) {
    const exp = -6 + (12 * s) / (gridSteps - 1);
    const rho = rhoRef * Math.pow(10, exp);
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      if (pA === 0 || pB === 0) continue;
      const pBm = m === 1 ? pB : Math.pow(pB, m);
      const f = (pA * pBm) / (pBm + rho * pA);
      num += data[i].rate * f;
      den += f * f;
    }
    if (den <= 0) continue;
    const kRed = clamp(num / den, kRedMin, kRedMax);
    const kOx = clamp((nu * kRed) / rho, kOxMin, kOxMax);
    let rss = 0;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      if (pA === 0 || pB === 0) {
        rss += data[i].rate * data[i].rate;
        continue;
      }
      const pBm = m === 1 ? pB : Math.pow(pB, m);
      const u = kRed * pA;
      const v = kOx * pBm;
      const rHat = (u * v) / (v + nu * u);
      const e = rHat - data[i].rate;
      rss += e * e;
    }
    candidates.push({ rss, theta: [kRed, kOx] });
  }
  candidates.sort((a, b) => a.rss - b.rss);

  const seeds: Array<[number, number]> = [];
  for (const c of candidates) {
    if (seeds.length >= 3) break;
    const isNear = seeds.some(
      (s) => Math.abs(Math.log((c.theta[0] / c.theta[1]) / (s[0] / s[1]))) < 0.5,
    );
    if (!isNear) {
      seeds.push(c.theta);
    }
  }

  // Weighted linearized seed: (pA * pB^m) / r = (1 / k_red) * pB^m + (nu / k_ox) * pA
  const X: number[][] = [];
  const y: number[] = [];
  const sqrtW: number[] = [];
  for (const pt of data) {
    if (pt.pA <= 0 || pt.pB <= 0 || pt.rate <= 0) continue;
    const pBm = m === 1 ? pt.pB : Math.pow(pt.pB, m);
    const prod = pt.pA * pBm;
    X.push([pBm, pt.pA]);
    y.push(prod / pt.rate);
    sqrtW.push((pt.rate * pt.rate) / prod);
  }
  if (X.length >= 2) {
    const coeffs = solveWeightedLeastSquares(X, y, sqrtW);
    if (coeffs !== null && coeffs[0] > 0 && coeffs[1] > 0) {
      const kRed = clamp(1 / coeffs[0], kRedMin, kRedMax);
      const kOx = clamp(nu / coeffs[1], kOxMin, kOxMax);
      seeds.push([kRed, kOx]);
    }
  }
  if (seeds.length === 0) {
    seeds.push([kRedScale, kOxScale]);
  }

  const lower = [kRedMin, kOxMin];
  const upper = [kRedMax, kOxMax];
  const paramScales = [kRedScale, kOxScale];

  const evaluateAndJacobian = (theta: readonly number[], preds: number[], jac: number[][]): void => {
    const [kRed, kOx] = theta;
    for (let i = 0; i < n; i++) {
      const { pA, pB } = data[i];
      if (pA === 0 || pB === 0) {
        preds[i] = 0;
        jac[i][0] = 0;
        jac[i][1] = 0;
        continue;
      }
      const pBm = m === 1 ? pB : Math.pow(pB, m);
      const u = kRed * pA;
      const v = kOx * pBm;
      const s = v + nu * u;
      if (s <= 0) {
        preds[i] = 0;
        jac[i][0] = 0;
        jac[i][1] = 0;
        continue;
      }
      const vOverS = v / s;
      const uOverS = u / s;
      preds[i] = (u * v) / s;
      jac[i][0] = pA * vOverS * vOverS;
      jac[i][1] = nu * pBm * uOverS * uOverS;
    }
  };

  let bestSol: LmSolution | null = null;
  for (const seed of seeds) {
    const sol = projectedLevenbergMarquardt(
      data,
      seed,
      lower,
      upper,
      paramScales,
      evaluateAndJacobian,
      maxIterations,
    );
    if (bestSol === null || sol.rss < bestSol.rss) {
      bestSol = sol;
    }
  }

  const finalSol = bestSol!;
  return {
    parameters: {
      kRed: finalSol.theta[0],
      kOx: finalSol.theta[1],
      mvkStoichNu: nu,
      mvkOxidantOrder: m,
    },
    converged: finalSol.converged,
    iterations: finalSol.iterations,
  };
}

/**
 * Box-constrained active-set Levenberg-Marquardt solver with unit-invariant
 * Marquardt diagonal scaling.
 */
function projectedLevenbergMarquardt(
  data: readonly SurfaceRateDataPoint[],
  initialTheta: readonly number[],
  lower: readonly number[],
  upper: readonly number[],
  scales: readonly number[],
  evaluateAndJacobian: (theta: readonly number[], preds: number[], jac: number[][]) => void,
  maxIterations: number,
): LmSolution {
  const n = data.length;
  const d = initialTheta.length;
  let theta = initialTheta.map((v, j) => clamp(v, lower[j], upper[j]));

  const preds = new Array<number>(n);
  const jac = Array.from({ length: n }, () => new Array<number>(d).fill(0));
  const trialPreds = new Array<number>(n);
  const dummyJac = Array.from({ length: n }, () => new Array<number>(d).fill(0));

  let sumR2 = 0;
  for (let i = 0; i < n; i++) {
    sumR2 += data[i].rate * data[i].rate;
  }
  const rateEnergy = sumR2 > 0 ? sumR2 : 1;
  const rssZeroFloor = 1e-30 * rateEnergy;

  evaluateAndJacobian(theta, preds, jac);
  let rss = computeRssFromPreds(data, preds);

  let lambda = 1e-3;
  let converged = false;
  let iter = 0;

  for (iter = 0; iter < maxIterations; iter++) {
    if (rss <= rssZeroFloor) {
      converged = true;
      break;
    }

    const grad = new Array<number>(d).fill(0);
    const H = Array.from({ length: d }, () => new Array<number>(d).fill(0));

    for (let i = 0; i < n; i++) {
      const err = preds[i] - data[i].rate;
      const ji = jac[i];
      for (let j = 0; j < d; j++) {
        grad[j] += ji[j] * err;
        for (let k = j; k < d; k++) {
          H[j][k] += ji[j] * ji[k];
        }
      }
    }
    for (let j = 0; j < d; j++) {
      for (let k = 0; k < j; k++) {
        H[j][k] = H[k][j];
      }
    }

    const freeIndices: number[] = [];
    let maxNormProjGrad = 0;
    for (let j = 0; j < d; j++) {
      const atLower = theta[j] <= lower[j] * (1 + 1e-12);
      const atUpper = theta[j] >= upper[j] * (1 - 1e-12);
      if ((atLower && grad[j] >= 0) || (atUpper && grad[j] <= 0)) {
        continue;
      }
      freeIndices.push(j);
      const denomRss = rss > 0 ? rss : rateEnergy;
      const normG = (Math.abs(grad[j]) * Math.max(Math.abs(theta[j]), scales[j])) / denomRss;
      if (normG > maxNormProjGrad) {
        maxNormProjGrad = normG;
      }
    }

    if (freeIndices.length === 0 || maxNormProjGrad < 1e-12) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    while (lambda <= 1e16) {
      const m = freeIndices.length;
      const A = Array.from({ length: m }, () => new Array<number>(m).fill(0));
      const b = new Array<number>(m);

      for (let r = 0; r < m; r++) {
        const jr = freeIndices[r];
        b[r] = -grad[jr];
        for (let c = 0; c < m; c++) {
          const jc = freeIndices[c];
          A[r][c] = H[jr][jc];
        }
        const scaleJr = scales[jr] > 0 ? scales[jr] : 1;
        const fallbackDiag = (1e-15 * rateEnergy) / (scaleJr * scaleJr);
        const diagScale = Math.max(H[jr][jr], fallbackDiag);
        A[r][r] += lambda * diagScale;
      }

      const deltaFree = solveLinearSystem(A, b);
      if (deltaFree === null) {
        lambda *= 10;
        continue;
      }

      const fullDelta = new Array<number>(d).fill(0);
      for (let r = 0; r < m; r++) {
        fullDelta[freeIndices[r]] = deltaFree[r];
      }

      // Test full projected step, plus damped backtracking if a bound clips the direction
      let acceptedTheta: number[] | null = null;
      let acceptedRss = rss;

      for (const stepFraction of [1.0, 0.25]) {
        const candidate = theta.map((v, j) => clamp(v + stepFraction * fullDelta[j], lower[j], upper[j]));
        evaluateAndJacobian(candidate, trialPreds, dummyJac);
        const candRss = computeRssFromPreds(data, trialPreds);
        if (candRss < acceptedRss) {
          acceptedRss = candRss;
          acceptedTheta = candidate;
          if (stepFraction === 1.0) break;
        }
      }

      if (acceptedTheta !== null) {
        let maxRelStep = 0;
        for (let j = 0; j < d; j++) {
          const rel = Math.abs(acceptedTheta[j] - theta[j]) / Math.max(Math.abs(acceptedTheta[j]), scales[j]);
          if (rel > maxRelStep) maxRelStep = rel;
        }
        const relRssDrop = rss > 0 ? (rss - acceptedRss) / rss : 0;

        theta = acceptedTheta;
        rss = acceptedRss;
        evaluateAndJacobian(theta, preds, jac);
        lambda = Math.max(lambda / 3, 1e-15);
        stepAccepted = true;

        if (maxRelStep < 1e-13 && relRssDrop < 1e-15) {
          converged = true;
        }
        break;
      }

      lambda *= 5;
    }

    if (converged) {
      iter++;
      break;
    }
    if (!stepAccepted) {
      // If Marquardt damping exhausted because projected gradient is already minuscule, treat as converged
      converged = maxNormProjGrad < 1e-7;
      break;
    }
  }

  return {
    theta,
    rss,
    converged,
    iterations: iter,
  };
}

function computeRssFromPreds(data: readonly SurfaceRateDataPoint[], preds: readonly number[]): number {
  let rss = 0;
  for (let i = 0; i < data.length; i++) {
    const e = preds[i] - data[i].rate;
    rss += e * e;
  }
  return rss;
}

/**
 * Computes asymptotic 1-sigma parameter standard errors directly in the physical
 * parameter space using s^2 * (J_phys^T J_phys)^(-1).
 */
function computePhysicalStandardErrors(
  mechanism: SurfaceMechanismId,
  data: readonly SurfaceRateDataPoint[],
  params: SurfaceRateParameters,
  rss: number,
  dof: number,
): Partial<Record<"k" | "KA" | "KB" | "kRed" | "kOx", number>> {
  if (dof <= 0 || !Number.isFinite(rss)) {
    return {};
  }
  const s2 = rss / dof;
  const n = data.length;

  let names: Array<"k" | "KA" | "KB" | "kRed" | "kOx">;
  let J: number[][];

  switch (mechanism) {
    case "lh-single-site": {
      const k = params.k!;
      const KA = params.KA!;
      const KB = params.KB!;
      names = ["k", "KA", "KB"];
      J = data.map(({ pA, pB }) => {
        if (pA === 0 || pB === 0) return [0, 0, 0];
        const d = 1 + KA * pA + KB * pB;
        const d2 = d * d;
        return [
          (KA * KB * pA * pB) / d,
          (k * KB * pA * pB * (1 + KB * pB)) / d2,
          (k * KA * pA * pB * (1 + KA * pA)) / d2,
        ];
      });
      break;
    }
    case "lh-dual-site-competitive": {
      const k = params.k!;
      const KA = params.KA!;
      const KB = params.KB!;
      names = ["k", "KA", "KB"];
      J = data.map(({ pA, pB }) => {
        if (pA === 0 || pB === 0) return [0, 0, 0];
        const d = 1 + KA * pA + KB * pB;
        const d2 = d * d;
        const d3 = d2 * d;
        return [
          (KA * KB * pA * pB) / d2,
          (k * KB * pA * pB * (1 - KA * pA + KB * pB)) / d3,
          (k * KA * pA * pB * (1 + KA * pA - KB * pB)) / d3,
        ];
      });
      break;
    }
    case "lh-dual-site-noncompetitive": {
      const k = params.k!;
      const KA = params.KA!;
      const KB = params.KB!;
      names = ["k", "KA", "KB"];
      J = data.map(({ pA, pB }) => {
        if (pA === 0 || pB === 0) return [0, 0, 0];
        const dA = 1 + KA * pA;
        const dB = 1 + KB * pB;
        return [
          (KA * KB * pA * pB) / (dA * dB),
          (k * KB * pA * pB) / (dA * dA * dB),
          (k * KA * pA * pB) / (dA * dB * dB),
        ];
      });
      break;
    }
    case "eley-rideal": {
      const k = params.k!;
      const KA = params.KA!;
      names = ["k", "KA"];
      J = data.map(({ pA, pB }) => {
        if (pA === 0 || pB === 0) return [0, 0];
        const dA = 1 + KA * pA;
        return [(KA * pA * pB) / dA, (k * pA * pB) / (dA * dA)];
      });
      break;
    }
    case "eley-rideal-b-adsorbed": {
      const k = params.k!;
      const KB = params.KB!;
      names = ["k", "KB"];
      J = data.map(({ pA, pB }) => {
        if (pA === 0 || pB === 0) return [0, 0];
        const dB = 1 + KB * pB;
        return [(KB * pA * pB) / dB, (k * pA * pB) / (dB * dB)];
      });
      break;
    }
    case "mars-van-krevelen": {
      const kRed = params.kRed!;
      const kOx = params.kOx!;
      const nu = params.mvkStoichNu ?? 1;
      const m = params.mvkOxidantOrder ?? 1;
      names = ["kRed", "kOx"];
      J = data.map(({ pA, pB }) => {
        if (pA === 0 || pB === 0) return [0, 0];
        const pBm = m === 1 ? pB : Math.pow(pB, m);
        const u = kRed * pA;
        const v = kOx * pBm;
        const s = v + nu * u;
        if (s <= 0) return [0, 0];
        const vOverS = v / s;
        const uOverS = u / s;
        return [pA * vOverS * vOverS, nu * pBm * uOverS * uOverS];
      });
      break;
    }
  }

  const p = names.length;
  const JTJ = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < p; r++) {
      for (let c = r; c < p; c++) {
        JTJ[r][c] += J[i][r] * J[i][c];
      }
    }
  }
  for (let r = 0; r < p; r++) {
    for (let c = 0; c < r; c++) {
      JTJ[r][c] = JTJ[c][r];
    }
  }

  const inv = invertDenseMatrix(JTJ);
  if (inv === null) {
    return {};
  }

  const out: Partial<Record<"k" | "KA" | "KB" | "kRed" | "kOx", number>> = {};
  for (let r = 0; r < p; r++) {
    const diag = inv[r][r];
    if (Number.isFinite(diag) && diag >= 0) {
      out[names[r]] = Math.sqrt(s2 * diag);
    }
  }
  return out;
}

function solveWeightedLeastSquares(
  X: readonly (readonly number[])[],
  y: readonly number[],
  sqrtW: readonly number[],
): number[] | null {
  const n = X.length;
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const b = new Array<number>(p).fill(0);

  for (let i = 0; i < n; i++) {
    const w = sqrtW[i] * sqrtW[i];
    if (!Number.isFinite(w) || w <= 0) continue;
    for (let r = 0; r < p; r++) {
      b[r] += w * X[i][r] * y[i];
      for (let c = r; c < p; c++) {
        A[r][c] += w * X[i][r] * X[i][c];
      }
    }
  }
  for (let r = 0; r < p; r++) {
    for (let c = 0; c < r; c++) {
      A[r][c] = A[c][r];
    }
    if (A[r][r] > 0) {
      A[r][r] *= 1 + 1e-14;
    }
  }
  return solveLinearSystem(A, b);
}

function solveLinearSystem(A: readonly (readonly number[])[], b: readonly number[]): number[] | null {
  const m = A.length;
  // Row and column equilibration so pivoting is completely invariant to physical parameter units
  const rowScale = new Array<number>(m).fill(0);
  for (let i = 0; i < m; i++) {
    let maxRow = 0;
    for (let j = 0; j < m; j++) {
      const v = Math.abs(A[i][j]);
      if (v > maxRow) maxRow = v;
    }
    if (maxRow === 0 || !Number.isFinite(maxRow)) {
      return null;
    }
    rowScale[i] = maxRow;
  }

  const colScale = new Array<number>(m).fill(0);
  for (let j = 0; j < m; j++) {
    let maxCol = 0;
    for (let i = 0; i < m; i++) {
      const v = Math.abs(A[i][j]) / rowScale[i];
      if (v > maxCol) maxCol = v;
    }
    if (maxCol === 0 || !Number.isFinite(maxCol)) {
      return null;
    }
    colScale[j] = maxCol;
  }

  const aug = Array.from({ length: m }, (_, i) => {
    const row = new Array<number>(m + 1);
    for (let j = 0; j < m; j++) {
      row[j] = A[i][j] / (rowScale[i] * colScale[j]);
    }
    row[m] = b[i] / rowScale[i];
    return row;
  });

  const pivotTol = 1e-13;

  for (let col = 0; col < m; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col][col]);
    for (let row = col + 1; row < m; row++) {
      const cand = Math.abs(aug[row][col]);
      if (cand > pivotAbs) {
        pivotAbs = cand;
        pivotRow = row;
      }
    }
    if (pivotAbs <= pivotTol || !Number.isFinite(pivotAbs)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col][col];
    for (let row = col + 1; row < m; row++) {
      const factor = aug[row][col] / pivot;
      if (factor === 0) continue;
      for (let k = col; k <= m; k++) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  const xScaled = new Array<number>(m);
  for (let row = m - 1; row >= 0; row--) {
    let sum = aug[row][m];
    for (let col = row + 1; col < m; col++) {
      sum -= aug[row][col] * xScaled[col];
    }
    xScaled[row] = sum / aug[row][row];
    if (!Number.isFinite(xScaled[row])) {
      return null;
    }
  }

  return xScaled.map((val, j) => val / colScale[j]);
}

function invertDenseMatrix(M: readonly (readonly number[])[]): number[][] | null {
  const m = M.length;
  const cols: number[][] = [];
  for (let j = 0; j < m; j++) {
    const ej = new Array<number>(m).fill(0);
    ej[j] = 1;
    const col = solveLinearSystem(M, ej);
    if (col === null) {
      return null;
    }
    cols.push(col);
  }
  return Array.from({ length: m }, (_, r) => Array.from({ length: m }, (__, c) => cols[c][r]));
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
