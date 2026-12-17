/**
 * Multi-Component Overdetermined Beer-Lambert Matrix Solver (A = E * C * l)
 * & Molar Extinction Coefficient Calculator.
 *
 * Implements deterministic UV-Vis-NIR spectrophotometric physics and numerical
 * chemometrics:
 *   1. Single-species Beer-Lambert decadic/Napierian extinction, optical
 *      cross-section (sigma_abs), penetration depth, and multi-point standard
 *      calibration curve regression with ICH Q2 LOD / LOQ.
 *   2. Pure-component reference spectra to m x k molar extinction matrix builder.
 *   3. Overdetermined m-wavelength by k-species (m >= k) simultaneous linear &
 *      non-negative least-squares solver:
 *        - Householder QR factorization & Cholesky normal-equation solvers
 *        - Hestenes one-sided Jacobi SVD for exact singular values, 2-norm
 *          condition number kappa_2(E), pairwise spectral cosine overlap, and
 *          Variance Inflation Factors (VIF)
 *        - Lawson-Hanson active-set Non-Negative Least Squares (NNLS) KKT
 *          projection (plus simple orthant clipping option)
 *        - Residual absorbance spectrum audit (SSE, RMSE, MAE, %LOF, R^2,
 *          Durbin-Watson spectral autocorrelation, outlier & saturation flags)
 *
 * Pure self-contained TypeScript — zero external dependencies, zero mocks.
 */

export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;
export const LN10 = Math.LN10;

/**
 * Conversion factor from decadic molar extinction epsilon (L·mol^-1·cm^-1)
 * to single-molecule optical absorption cross-section sigma (cm^2·molecule^-1):
 *   sigma = (1000 * ln(10) / N_A) * epsilon ≈ 3.8235321614585895e-21 * epsilon
 */
export const MOLAR_EXTINCTION_TO_CROSS_SECTION_CM2 =
  (1000 * LN10) / AVOGADRO_CONSTANT_PER_MOL;

/** Typical UV-Vis spectrophotometer photometric linearity ceiling (A = 2.5 AU => T ≈ 0.316%). */
export const DEFAULT_PHOTOMETRIC_LINEARITY_LIMIT_AU = 2.5;

/** Default 2-norm condition number threshold above which spectral collinearity is warned. */
export const DEFAULT_COLLINEARITY_CONDITION_THRESHOLD = 100;

/** Default absolute residual absorbance threshold (AU) flagging outlier wavelengths. */
export const DEFAULT_RESIDUAL_OUTLIER_THRESHOLD_AU = 0.02;

// ============================================================================
// 1. Single-Species Molar Extinction & Calibration Interfaces
// ============================================================================

export interface MolarExtinctionInput {
  /** Known molar concentration c in mol·L^-1 (M), must be > 0. */
  readonly concentrationM: number;
  /** Optical pathlength l in cm (default: 1.0 cm), must be > 0. */
  readonly pathlengthCm?: number;
  /** Measured decadic absorbance A (dimensionless AU). Provide one of absorbance, transmittance, percentTransmittance, or (transmittedIntensity & incidentIntensity). */
  readonly absorbance?: number;
  /** Fractional transmittance T = I / I_0 in (0, 1]. */
  readonly transmittance?: number;
  /** Percentage transmittance %T = 100 * I / I_0 in (0, 100]. */
  readonly percentTransmittance?: number;
  /** Transmitted radiant intensity I (> 0), paired with incidentIntensity I_0. */
  readonly transmittedIntensity?: number;
  /** Incident radiant intensity I_0 (> 0), paired with transmittedIntensity I. */
  readonly incidentIntensity?: number;
  /** Optional solvent/cuvette blank absorbance subtracted from raw absorbance (default: 0). */
  readonly blankAbsorbance?: number;
  /** Optional measurement wavelength lambda in nm (> 0). */
  readonly wavelengthNm?: number;
  /** Optional molar mass M_w in g·mol^-1 (> 0) to also compute mass extinction coefficient (L·g^-1·cm^-1). */
  readonly molarMassGPerMol?: number;
  /** Optional chemical species identifier. */
  readonly speciesName?: string;
  /** Photometric linearity ceiling in AU (default: 2.5 AU). */
  readonly linearityLimitAu?: number;
}

export interface MolarExtinctionResult {
  readonly speciesName?: string;
  readonly wavelengthNm?: number;
  readonly concentrationM: number;
  readonly pathlengthCm: number;
  readonly rawAbsorbanceAu: number;
  readonly blankAbsorbanceAu: number;
  /** Blank-corrected decadic absorbance A_net = A_raw - A_blank. */
  readonly netAbsorbanceAu: number;
  /** Fractional transmittance T = 10^(-A_net). */
  readonly transmittance: number;
  /** Percentage transmittance %T = 100 * T. */
  readonly percentTransmittance: number;
  /** Absorptance / absorbed photon fraction f_abs = 1 - 10^(-A_net). */
  readonly absorbedFraction: number;
  /** Decadic molar extinction coefficient epsilon = A_net / (c * l) in L·mol^-1·cm^-1 (M^-1·cm^-1). */
  readonly molarExtinctionPerMPerCm: number;
  /** Napierian molar absorption coefficient kappa = ln(10) * epsilon in L·mol^-1·cm^-1. */
  readonly napierianMolarExtinctionPerMPerCm: number;
  /** Single-molecule absorption cross-section sigma = (1000 * ln(10) / N_A) * epsilon in cm^2. */
  readonly absorptionCrossSectionCm2: number;
  /** Decadic linear attenuation coefficient alpha_10 = A_net / l in cm^-1. */
  readonly decadicAttenuationPerCm: number;
  /** Napierian linear absorption coefficient alpha_e = ln(10) * A_net / l in cm^-1. */
  readonly napierianAttenuationPerCm: number;
  /** Optical 1/e penetration depth delta_p = 1 / alpha_e in cm (Infinity when A_net === 0). */
  readonly penetrationDepthCm: number;
  /** Mass extinction coefficient epsilon_mass = epsilon / M_w in L·g^-1·cm^-1 (when molarMassGPerMol is supplied). */
  readonly massExtinctionLPerGPerCm?: number;
  /** True when raw or net absorbance exceeds photometric linearity ceiling (default 2.5 AU). */
  readonly exceedsLinearityLimit: boolean;
  readonly warnings: string[];
}

export interface SingleSpeciesConcentrationInput {
  /** Known decadic molar extinction coefficient epsilon in M^-1·cm^-1 (> 0). */
  readonly molarExtinctionPerMPerCm: number;
  /** Optical pathlength l in cm (default: 1.0 cm). */
  readonly pathlengthCm?: number;
  /** Measured decadic absorbance A in AU. */
  readonly absorbance?: number;
  /** Fractional transmittance T in (0, 1]. */
  readonly transmittance?: number;
  /** Percentage transmittance %T in (0, 100]. */
  readonly percentTransmittance?: number;
  /** Optional blank absorbance A_blank (default: 0). */
  readonly blankAbsorbance?: number;
  /** Optional volumetric dilution factor (>= 1, default: 1.0) multiplying cuvette concentration. */
  readonly dilutionFactor?: number;
  /** Optional molar mass in g·mol^-1 (> 0) for mass concentration conversion. */
  readonly molarMassGPerMol?: number;
  /** Photometric linearity ceiling in AU (default: 2.5 AU). */
  readonly linearityLimitAu?: number;
}

export interface SingleSpeciesConcentrationResult {
  readonly netAbsorbanceAu: number;
  readonly transmittance: number;
  readonly absorbedFraction: number;
  readonly cuvetteConcentrationM: number;
  readonly dilutionFactor: number;
  readonly sampleConcentrationM: number;
  readonly sampleConcentrationMm: number;
  readonly sampleConcentrationUm: number;
  readonly sampleMassConcentrationGPerL?: number;
  readonly exceedsLinearityLimit: boolean;
  readonly warnings: string[];
}

export interface CalibrationStandardPoint {
  readonly concentrationM: number;
  readonly absorbanceAu: number;
}

export interface MolarExtinctionCalibrationInput {
  /** Calibration standards {(c_i, A_i)} with at least 2 distinct non-negative concentrations. */
  readonly standards: readonly CalibrationStandardPoint[];
  /** Cuvette pathlength l in cm (default: 1.0 cm). */
  readonly pathlengthCm?: number;
  /** Optional blank absorbance subtracted from every standard prior to regression (default: 0). */
  readonly blankAbsorbanceAu?: number;
  /** When true, constrains regression line through the origin A = (epsilon * l) * c (default: false). */
  readonly forceZeroIntercept?: boolean;
  /** Optional analytical wavelength in nm. */
  readonly wavelengthNm?: number;
  /** Optional species name. */
  readonly speciesName?: string;
  /** Photometric linearity ceiling in AU (default: 2.5 AU). */
  readonly linearityLimitAu?: number;
}

export interface MolarExtinctionCalibrationResult {
  readonly speciesName?: string;
  readonly wavelengthNm?: number;
  readonly pathlengthCm: number;
  readonly standardCount: number;
  readonly forceZeroIntercept: boolean;
  /** Fitted decadic molar extinction coefficient epsilon = slope / l in M^-1·cm^-1. */
  readonly molarExtinctionPerMPerCm: number;
  /** Standard error of fitted molar extinction coefficient in M^-1·cm^-1 (null when DOF === 0). */
  readonly molarExtinctionStdErr: number | null;
  /** Calibration sensitivity slope dA/dc = epsilon * l in AU·M^-1. */
  readonly slopeAuPerM: number;
  /** Fitted absorbance intercept A_0 in AU (0 when forceZeroIntercept is true). */
  readonly interceptAu: number;
  /** Standard error of intercept A_0 in AU (null when forceZeroIntercept is true or DOF === 0). */
  readonly interceptStdErr: number | null;
  /** Zero-intercept through-origin molar extinction sum(c_i * A_i) / (l * sum(c_i^2)) for audit comparison. */
  readonly throughOriginMolarExtinctionPerMPerCm: number;
  /** Coefficient of determination R^2. */
  readonly rSquared: number;
  /** Root-mean-square residual absorbance sqrt(SSE / n) in AU. */
  readonly rmseAu: number;
  /** Residual standard deviation s_{y|x} = sqrt(SSE / dof) in AU (null when dof === 0). */
  readonly residualStdDevAu: number | null;
  /** ICH Q2 Limit of Detection: 3.3 * s_{y|x} / slope in mol·L^-1 (null when dof === 0 or slope <= 0). */
  readonly lodConcentrationM: number | null;
  /** ICH Q2 Limit of Quantification: 10 * s_{y|x} / slope in mol·L^-1 (null when dof === 0 or slope <= 0). */
  readonly loqConcentrationM: number | null;
  /** Absorbance residuals r_i = A_{net,i} - A_{hat,i} in AU. */
  readonly residualsAu: number[];
  /** Indices of standards whose raw absorbance exceeded linearityLimitAu. */
  readonly saturatedStandardIndices: number[];
  readonly warnings: string[];
}

// ============================================================================
// 2. Reference Spectra -> Extinction Matrix Builder Interfaces
// ============================================================================

export interface PureComponentReferenceSpectrum {
  /** Species identifier. */
  readonly name: string;
  /** Known reference concentration in mol·L^-1 (> 0). */
  readonly concentrationM: number;
  /** Reference cuvette pathlength in cm (overrides defaultPathlengthCm when supplied). */
  readonly pathlengthCm?: number;
  /** Measured reference absorbance vector across wavelengthsNm (length m). */
  readonly absorbancesAu: readonly number[];
  /** Optional species-specific blank absorbance vector (length m, overrides shared blankAbsorbancesAu). */
  readonly blankAbsorbancesAu?: readonly number[];
}

export interface ReferenceSpectraMatrixInput {
  /** Wavelength grid in nm (length m >= 1). */
  readonly wavelengthsNm: readonly number[];
  /** Pure-component reference spectra (length k >= 1). */
  readonly references: readonly PureComponentReferenceSpectrum[];
  /** Default pathlength in cm when omitted on individual references (default: 1.0 cm). */
  readonly defaultPathlengthCm?: number;
  /** Optional shared solvent blank spectrum (length m). */
  readonly blankAbsorbancesAu?: readonly number[];
  /** Clamp tiny negative baseline noise in derived epsilon to 0 (default: true). */
  readonly clampNegativeExtinctionToZero?: boolean;
  /** Photometric linearity ceiling in AU for reference audit warnings (default: 2.5 AU). */
  readonly linearityLimitAu?: number;
}

export interface ExtinctionMatrixBuildResult {
  readonly wavelengthsNm: number[];
  readonly speciesNames: string[];
  /** Derived m x k molar extinction matrix E_{i,j} = epsilon_j(lambda_i) in M^-1·cm^-1. */
  readonly extinctionMatrix: number[][];
  /** Wavelength lambda_max (nm) of peak molar extinction for each species. */
  readonly peakWavelengthPerSpeciesNm: number[];
  /** Maximum molar extinction epsilon_max (M^-1·cm^-1) for each species. */
  readonly peakExtinctionPerSpecies: number[];
  readonly warnings: string[];
}

// ============================================================================
// 3. Multi-Component Overdetermined Beer-Lambert Matrix Solver Interfaces
// ============================================================================

export type BeerLambertSolverMethod = "qr" | "normal-equations";

export type NonNegativityProjectionMode = "nnls" | "clip" | "none";

export type CollinearitySeverity =
  | "well_conditioned"
  | "moderate_collinearity"
  | "severe_collinearity"
  | "rank_deficient";

export type ResidualAuditStatus = "pass" | "warning" | "fail";

export interface MulticomponentBeerLambertInput {
  /** Measured mixture absorbance vector A(lambda_i) of length m (m >= k). */
  readonly absorbances: readonly number[];
  /**
   * Molar extinction coefficient matrix E of shape m x k (m >= k >= 1),
   * where extinctionMatrix[i][j] = epsilon_j(lambda_i) in L·mol^-1·cm^-1 (M^-1·cm^-1).
   */
  readonly extinctionMatrix: readonly (readonly number[])[];
  /** Analytical wavelengths lambda_i in nm of length m (optional; defaults to [1, 2, ..., m] if omitted). */
  readonly wavelengthsNm?: readonly number[];
  /** Cuvette optical pathlength l in cm (default: 1.0 cm). */
  readonly pathlengthCm?: number;
  /** Optional chemical species labels of length k (default: ["Species 1", ..., "Species k"]). */
  readonly speciesNames?: readonly string[];
  /** Optional blank/baseline absorbance vector of length m subtracted prior to solving. */
  readonly blankAbsorbances?: readonly number[];
  /** Optional positive per-wavelength weights w_i > 0 of length m for weighted least squares. */
  readonly weights?: readonly number[];
  /** Optional sample dilution factor (>= 1, default: 1.0) scaling cuvette concentrations to undiluted sample. */
  readonly dilutionFactor?: number;
  /** Optional species molar masses (g·mol^-1) of length k for mass concentration reporting (g·L^-1). */
  readonly speciesMolarMassesGPerMol?: readonly (number | null | undefined)[];
  /** Linear least-squares engine: "qr" (Householder QR, default) or "normal-equations" (Cholesky E^T E). */
  readonly solverMethod?: BeerLambertSolverMethod;
  /** Project negative concentrations onto the physical non-negative orthant c >= 0 (default: true). */
  readonly enforceNonNegativity?: boolean;
  /**
   * Non-negativity projection strategy when enforceNonNegativity is true:
   *   - "nnls": Lawson-Hanson active-set KKT-optimal Non-Negative Least Squares (default)
   *   - "clip": Euclidean coordinate clamping max(0, c_ols)
   *   - "none": Keep unconstrained signed least-squares concentrations
   */
  readonly nonNegativityMode?: NonNegativityProjectionMode;
  /** Optional Tikhonov ridge regularization parameter lambda >= 0 (default: 0). */
  readonly tikhonovLambda?: number;
  /** 2-norm condition number kappa_2(E) threshold triggering collinearityWarning (default: 100). */
  readonly collinearityConditionThreshold?: number;
  /** Absorbance ceiling (AU) above which detector stray-light saturation is flagged (default: 2.5 AU). */
  readonly linearityLimitAu?: number;
  /** Absolute residual absorbance threshold (AU) flagging outlier wavelengths (default: 0.02 AU). */
  readonly residualOutlierThresholdAu?: number;
  /** Allow negative molar extinction entries (e.g., transient/redox difference spectra Delta_epsilon; default: false). */
  readonly allowNegativeExtinction?: boolean;
}

export interface SpeciesConcentrationSummary {
  readonly index: number;
  readonly name: string;
  /** Solved cuvette molar concentration c_j in mol·L^-1 (M). */
  readonly concentrationM: number;
  /** Solved cuvette concentration in mmol·L^-1 (mM). */
  readonly concentrationMm: number;
  /** Solved cuvette concentration in umol·L^-1 (uM). */
  readonly concentrationUm: number;
  /** Dilution-corrected sample concentration c_j * dilutionFactor in mol·L^-1 (M). */
  readonly undilutedConcentrationM: number;
  /** Unconstrained least-squares concentration prior to non-negativity projection in mol·L^-1. */
  readonly unconstrainedConcentrationM: number;
  /** Parameter standard error SE(c_j) in mol·L^-1 (null when m === k or rank-deficient). */
  readonly stdErrorM: number | null;
  /** Percentage relative standard error 100 * SE(c_j) / |c_j| (null when stdErrorM is null or c_j === 0). */
  readonly relativeStdErrorPercent: number | null;
  /** Molar fraction c_j / sum(c) among quantified species (0 when total concentration is 0). */
  readonly moleFraction: number;
  /** Cuvette mass concentration in g·L^-1 when species molar mass is supplied, else null. */
  readonly massConcentrationGPerL: number | null;
  /** True when unconstrained concentration was < 0 and non-negativity projection clamped/drove it to 0. */
  readonly wasProjectedToZero: boolean;
  /** Multi-collinearity Variance Inflation Factor VIF_j >= 1 (Infinity if collinear/rank-deficient). */
  readonly varianceInflationFactor: number;
  /** Reconstructed pure-component absorbance spectrum A_j(lambda_i) = epsilon_j(lambda_i) * c_j * l. */
  readonly componentSpectrumAu: number[];
}

export interface CollinearityAuditResult {
  /** Spectral 2-norm condition number kappa_2 = sigma_max / sigma_min (Infinity if rank-deficient). */
  readonly conditionNumber: number;
  /** Singular values sigma_1 >= sigma_2 >= ... >= sigma_k >= 0 of the design matrix K = l * E. */
  readonly singularValues: number[];
  /** Numerical rank of the design matrix under IEEE-754 machine-precision threshold. */
  readonly numericalRank: number;
  /** True when numericalRank === k. */
  readonly isFullRank: boolean;
  /** True when conditionNumber >= thresholdUsed or !isFullRank. */
  readonly collinearityWarning: boolean;
  /** Categorical collinearity diagnosis. */
  readonly severity: CollinearitySeverity;
  /** Condition-number warning threshold used. */
  readonly thresholdUsed: number;
  /** Symmetric k x k matrix of pairwise spectral cosine similarities cos(theta_{ij}) in [-1, 1]. */
  readonly pairwiseCosineSimilarity: number[][];
  /** Maximum absolute off-diagonal spectral cosine similarity (0 when k < 2). */
  readonly maxPairwiseCosineSimilarity: number;
  /** Pair of species names exhibiting the strongest spectral overlap (null when k < 2). */
  readonly mostCollinearPair: readonly [string, string] | null;
  /** Per-species Variance Inflation Factors VIF_j = (C_corr^-1)_{jj}. */
  readonly varianceInflationFactors: number[];
}

export interface WavelengthResidualPoint {
  readonly index: number;
  readonly wavelengthNm: number;
  readonly rawAbsorbanceAu: number;
  readonly netAbsorbanceAu: number;
  readonly predictedAbsorbanceAu: number;
  /** Residual absorbance r_i = A_net(lambda_i) - A_hat(lambda_i) in AU. */
  readonly residualAbsorbanceAu: number;
  /** Percentage relative residual 100 * r_i / A_net(lambda_i) (null when |A_net| < 1e-12). */
  readonly relativeResidualPercent: number | null;
  readonly isOutlier: boolean;
  readonly exceedsLinearityLimit: boolean;
}

export interface ResidualSpectrumAuditResult {
  /** Blank-subtracted measured mixture spectrum A_net(lambda_i) in AU. */
  readonly netAbsorbancesAu: number[];
  /** Reconstructed mixture spectrum A_hat(lambda_i) = (E * c * l)_i in AU. */
  readonly reconstructedAbsorbancesAu: number[];
  /** Reconstructed spectrum using unconstrained OLS concentrations in AU. */
  readonly unconstrainedReconstructedAbsorbancesAu: number[];
  /** Residual absorbance vector r_i = A_net(lambda_i) - A_hat(lambda_i) in AU. */
  readonly residualsAu: number[];
  /** Sum of squared absorbance residuals sum(r_i^2) in AU^2. */
  readonly sseAu2: number;
  /** Root-mean-square residual absorbance sqrt(SSE / m) in AU. */
  readonly rmseAu: number;
  /** Mean absolute residual absorbance (1 / m) * sum(|r_i|) in AU. */
  readonly maeAu: number;
  /** Signed mean residual (1 / m) * sum(r_i) in AU (detects uncompensated baseline offset). */
  readonly meanResidualAu: number;
  /** Regression standard error s_y = sqrt(SSE / (m - k)) in AU (null when m === k). */
  readonly standardErrorOfRegressionAu: number | null;
  /** Peak absolute residual max_i |r_i| in AU. */
  readonly maxAbsResidualAu: number;
  /** Wavelength (nm) at which maxAbsResidualAu occurs. */
  readonly maxAbsResidualWavelengthNm: number;
  /** Zero-based index at which maxAbsResidualAu occurs. */
  readonly maxAbsResidualIndex: number;
  /** Chemometric Lack-of-Fit percentage: 100 * ||r||_2 / ||A_net||_2 (0 when ||r||_2 === 0). */
  readonly lackOfFitPercent: number;
  /** Coefficient of determination R^2. */
  readonly rSquared: number;
  /** Adjusted R^2 when m > k and m > 1, else null. */
  readonly adjustedRSquared: number | null;
  /**
   * Durbin-Watson statistic along wavelength-sorted residuals:
   *   DW = sum_{i=2}^m (r_(i) - r_(i-1))^2 / sum_{i=1}^m r_(i)^2
   * Values << 1.0 indicate structured spectral peaks from an unmodeled interferent or baseline drift.
   * Null when m < 3 or SSE <= 1e-24.
   */
  readonly durbinWatsonStatistic: number | null;
  /** Wavelengths where |r_i| > residualOutlierThresholdAu. */
  readonly outlierWavelengthsNm: number[];
  /** Wavelengths where raw or net absorbance exceeds linearityLimitAu. */
  readonly saturatedWavelengthsNm: number[];
  /** True when large or strongly autocorrelated residuals indicate an unmodeled absorbing species or baseline drift. */
  readonly suspectedUnmodeledInterferent: boolean;
  /** Overall residual spectrum quality gate ("pass" | "warning" | "fail"). */
  readonly auditStatus: ResidualAuditStatus;
  /** Per-wavelength measured vs reconstructed vs residual audit table. */
  readonly wavelengthBreakdown: WavelengthResidualPoint[];
  /** Diagnostic chemometric audit messages. */
  readonly auditNotes: string[];
}

export interface MulticomponentBeerLambertResult {
  readonly speciesCount: number;
  readonly wavelengthCount: number;
  readonly degreesOfFreedom: number;
  readonly pathlengthCm: number;
  readonly dilutionFactor: number;
  readonly solverMethod: BeerLambertSolverMethod;
  readonly nonNegativityMode: NonNegativityProjectionMode;
  /** True when non-negativity projection modified at least one negative unconstrained concentration. */
  readonly nonNegativityApplied: boolean;
  /** Final solved cuvette concentrations [c_1, ..., c_k] in mol·L^-1 (M). */
  readonly concentrationsM: number[];
  /** Dilution-corrected sample concentrations [c_1 * DF, ..., c_k * DF] in mol·L^-1 (M). */
  readonly undilutedConcentrationsM: number[];
  /** Unconstrained least-squares concentrations prior to non-negativity projection in mol·L^-1 (M). */
  readonly unconstrainedConcentrationsM: number[];
  /** Standard errors [SE(c_1), ..., SE(c_k)] in mol·L^-1 (null entries when m === k or rank-deficient). */
  readonly concentrationStdErrorsM: (number | null)[];
  /** Molar fractions [x_1, ..., x_k] summing to 1 (or 0 when all concentrations are 0). */
  readonly moleFractions: number[];
  /** Sum of all solved cuvette species concentrations in mol·L^-1 (M). */
  readonly totalConcentrationM: number;
  /** Detailed per-species concentration, uncertainty, VIF, and pure-component spectrum breakdown. */
  readonly speciesResults: SpeciesConcentrationSummary[];
  /** Condition-number, singular-value, spectral overlap cosine, and VIF collinearity diagnostics. */
  readonly collinearityAudit: CollinearityAuditResult;
  /** Full residual absorbance spectrum audit. */
  readonly residualAudit: ResidualSpectrumAuditResult;
  /** Consolidated physical, numerical, and residual warnings. */
  readonly warnings: string[];
}

// ============================================================================
// Internal Validation & Numerical Linear Algebra Primitives
// ============================================================================

function assertFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number (received ${String(value)}).`);
  }
  return value;
}

function assertPositiveNumber(value: unknown, label: string): number {
  const num = assertFiniteNumber(value, label);
  if (num <= 0) {
    throw new Error(`${label} must be strictly positive (> 0, received ${num}).`);
  }
  return num;
}

function resolveRawAbsorbance(input: {
  readonly absorbance?: number;
  readonly transmittance?: number;
  readonly percentTransmittance?: number;
  readonly transmittedIntensity?: number;
  readonly incidentIntensity?: number;
}): number {
  const providedModes =
    (input.absorbance !== undefined ? 1 : 0) +
    (input.transmittance !== undefined ? 1 : 0) +
    (input.percentTransmittance !== undefined ? 1 : 0) +
    (input.transmittedIntensity !== undefined || input.incidentIntensity !== undefined ? 1 : 0);

  if (providedModes === 0) {
    throw new Error(
      "Must supply one optical measurement: absorbance, transmittance, percentTransmittance, or (transmittedIntensity & incidentIntensity).",
    );
  }
  if (providedModes > 1) {
    throw new Error(
      "Supply exactly one optical measurement mode (absorbance, transmittance, percentTransmittance, or intensity pair) to avoid conflicting inputs.",
    );
  }

  if (input.absorbance !== undefined) {
    return assertFiniteNumber(input.absorbance, "absorbance");
  }
  if (input.transmittance !== undefined) {
    const t = assertPositiveNumber(input.transmittance, "transmittance");
    return -Math.log10(t);
  }
  if (input.percentTransmittance !== undefined) {
    const pctT = assertPositiveNumber(input.percentTransmittance, "percentTransmittance");
    return -Math.log10(pctT / 100);
  }
  if (input.transmittedIntensity === undefined || input.incidentIntensity === undefined) {
    throw new Error("Both transmittedIntensity and incidentIntensity must be provided together.");
  }
  const iTrans = assertPositiveNumber(input.transmittedIntensity, "transmittedIntensity");
  const iInc = assertPositiveNumber(input.incidentIntensity, "incidentIntensity");
  return -Math.log10(iTrans / iInc);
}

interface JacobiSvdResult {
  /** Left singular vectors U of shape rows x cols (orthonormal columns for sigma_j > 0). */
  readonly u: number[][];
  /** Singular values sorted in descending order sigma_1 >= sigma_2 >= ... >= sigma_cols >= 0. */
  readonly singularValues: number[];
  /** Right singular vectors V of shape cols x cols (orthogonal matrix, columns are v_j). */
  readonly v: number[][];
}

/**
 * Computes the thin Singular Value Decomposition A = U * diag(sigma) * V^T
 * of an m x p matrix (m >= p >= 1) via Hestenes one-sided orthogonal Jacobi
 * rotations directly on columns of A, avoiding A^T A condition-number squaring.
 */
function computeOneSidedJacobiSvd(matrix: readonly (readonly number[])[]): JacobiSvdResult {
  const m = matrix.length;
  const p = matrix[0]?.length ?? 0;

  const workU: number[][] = Array.from({ length: m }, (_, r) =>
    Array.from({ length: p }, (__, c) => matrix[r]![c]!),
  );
  const workV: number[][] = Array.from({ length: p }, (_, r) =>
    Array.from({ length: p }, (__, c) => (r === c ? 1 : 0)),
  );

  if (p > 1) {
    const maxSweeps = 60;
    const eps = 1e-15;

    for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
      let maxOffDiagRatio = 0;

      for (let colA = 0; colA < p - 1; colA += 1) {
        for (let colB = colA + 1; colB < p; colB += 1) {
          let normSqA = 0;
          let normSqB = 0;
          let dotAB = 0;

          for (let r = 0; r < m; r += 1) {
            const uA = workU[r]![colA]!;
            const uB = workU[r]![colB]!;
            normSqA += uA * uA;
            normSqB += uB * uB;
            dotAB += uA * uB;
          }

          const denom = Math.sqrt(normSqA * normSqB);
          if (denom <= 0) {
            continue;
          }
          const ratio = Math.abs(dotAB) / denom;
          if (ratio > maxOffDiagRatio) {
            maxOffDiagRatio = ratio;
          }

          if (ratio > eps) {
            // Rutishauser stable Jacobi angle orthogonalizing columns colA and colB
            const zeta = (normSqB - normSqA) / (2 * dotAB);
            const signZeta = zeta >= 0 ? 1 : -1;
            const t = signZeta / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
            const cosTheta = 1 / Math.sqrt(1 + t * t);
            const sinTheta = t * cosTheta;

            for (let r = 0; r < m; r += 1) {
              const uA = workU[r]![colA]!;
              const uB = workU[r]![colB]!;
              workU[r]![colA] = cosTheta * uA - sinTheta * uB;
              workU[r]![colB] = sinTheta * uA + cosTheta * uB;
            }

            for (let r = 0; r < p; r += 1) {
              const vA = workV[r]![colA]!;
              const vB = workV[r]![colB]!;
              workV[r]![colA] = cosTheta * vA - sinTheta * vB;
              workV[r]![colB] = sinTheta * vA + cosTheta * vB;
            }
          }
        }
      }

      if (maxOffDiagRatio <= eps) {
        break;
      }
    }
  }

  // Extract column norms as singular values and normalize U columns
  const rawSigmas = new Array<number>(p).fill(0);
  for (let c = 0; c < p; c += 1) {
    let sumSq = 0;
    for (let r = 0; r < m; r += 1) {
      const val = workU[r]![c]!;
      sumSq += val * val;
    }
    const sigma = Math.sqrt(sumSq);
    rawSigmas[c] = sigma;
    if (sigma > 0) {
      for (let r = 0; r < m; r += 1) {
        workU[r]![c] = workU[r]![c]! / sigma;
      }
    }
  }

  // Sort singular values descending and permute columns of U and V identically
  const order = Array.from({ length: p }, (_, idx) => idx).sort(
    (a, b) => rawSigmas[b]! - rawSigmas[a]!,
  );

  const singularValues = order.map((idx) => rawSigmas[idx]!);
  const sortedU: number[][] = Array.from({ length: m }, (_, r) =>
    order.map((idx) => workU[r]![idx]!),
  );
  const sortedV: number[][] = Array.from({ length: p }, (_, r) =>
    order.map((idx) => workV[r]![idx]!),
  );

  return {
    u: sortedU,
    singularValues,
    v: sortedV,
  };
}

/**
 * Truncated SVD minimum-norm least-squares fallback used only when a matrix or
 * active-set submatrix is numerically rank-deficient.
 */
function solveViaTruncatedSvd(
  a: readonly (readonly number[])[],
  b: readonly number[],
): number[] {
  const m = a.length;
  const p = a[0]?.length ?? 0;
  const svd = computeOneSidedJacobiSvd(a);
  const sigmaMax = svd.singularValues[0] ?? 0;
  const rankTol = Math.max(m, p) * Number.EPSILON * sigmaMax;

  const x = new Array<number>(p).fill(0);
  if (sigmaMax <= 0) {
    return x;
  }

  for (let j = 0; j < p; j += 1) {
    const sigma = svd.singularValues[j]!;
    if (sigma <= rankTol) {
      continue;
    }
    let utb = 0;
    for (let i = 0; i < m; i += 1) {
      utb += svd.u[i]![j]! * b[i]!;
    }
    const coeff = utb / sigma;
    for (let r = 0; r < p; r += 1) {
      x[r] = x[r]! + coeff * svd.v[r]![j]!;
    }
  }
  return x;
}

/**
 * Solves the overdetermined linear least-squares problem min_x ||A x - b||_2^2
 * (for A in R^{m x p}, m >= p >= 1) via Householder QR factorization, falling
 * back to minimum-norm truncated SVD if R is numerically rank-deficient.
 */
function solveHouseholderQr(
  a: readonly (readonly number[])[],
  b: readonly number[],
): number[] {
  const m = a.length;
  const p = a[0]?.length ?? 0;

  const rMat: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: p }, (__, j) => a[i]![j]!),
  );
  const rhs = Array.from({ length: m }, (_, i) => b[i]!);

  let maxAbsDiag = 0;

  for (let col = 0; col < p; col += 1) {
    let normSq = 0;
    for (let row = col; row < m; row += 1) {
      const val = rMat[row]![col]!;
      normSq += val * val;
    }
    const alpha = Math.sqrt(normSq);
    if (alpha === 0) {
      return solveViaTruncatedSvd(a, b);
    }

    const pivot = rMat[col]![col]!;
    const signedAlpha = pivot >= 0 ? -alpha : alpha;
    const v0 = pivot - signedAlpha;

    let vNormSq = v0 * v0;
    for (let row = col + 1; row < m; row += 1) {
      const val = rMat[row]![col]!;
      vNormSq += val * val;
    }
    if (vNormSq <= 0) {
      return solveViaTruncatedSvd(a, b);
    }

    // Apply Householder reflector H = I - 2 * (v v^T) / ||v||^2 to trailing columns
    for (let c = col + 1; c < p; c += 1) {
      let dot = v0 * rMat[col]![c]!;
      for (let row = col + 1; row < m; row += 1) {
        dot += rMat[row]![col]! * rMat[row]![c]!;
      }
      const tau = (2 * dot) / vNormSq;
      rMat[col]![c] = rMat[col]![c]! - tau * v0;
      for (let row = col + 1; row < m; row += 1) {
        rMat[row]![c] = rMat[row]![c]! - tau * rMat[row]![col]!;
      }
    }

    // Apply Householder reflector to right-hand side vector
    let dotB = v0 * rhs[col]!;
    for (let row = col + 1; row < m; row += 1) {
      dotB += rMat[row]![col]! * rhs[row]!;
    }
    const tauB = (2 * dotB) / vNormSq;
    rhs[col] = rhs[col]! - tauB * v0;
    for (let row = col + 1; row < m; row += 1) {
      rhs[row] = rhs[row]! - tauB * rMat[row]![col]!;
    }

    rMat[col]![col] = signedAlpha;
    for (let row = col + 1; row < m; row += 1) {
      rMat[row]![col] = 0;
    }
    if (Math.abs(signedAlpha) > maxAbsDiag) {
      maxAbsDiag = Math.abs(signedAlpha);
    }
  }

  const diagTol = Math.max(m, p) * Number.EPSILON * maxAbsDiag;
  for (let col = 0; col < p; col += 1) {
    if (Math.abs(rMat[col]![col]!) <= diagTol) {
      return solveViaTruncatedSvd(a, b);
    }
  }

  // Back-substitution on upper-triangular R x = (Q^T b)_{0..p-1}
  const x = new Array<number>(p).fill(0);
  for (let row = p - 1; row >= 0; row -= 1) {
    let sum = rhs[row]!;
    for (let col = row + 1; col < p; col += 1) {
      sum -= rMat[row]![col]! * x[col]!;
    }
    x[row] = sum / rMat[row]![row]!;
  }
  return x;
}

/**
 * Solves the normal-equations system (A^T A + lambda * I) x = A^T b via
 * symmetric Cholesky factorization L L^T, falling back to truncated SVD if
 * A^T A is numerically singular.
 */
function solveNormalEquationsCholesky(
  a: readonly (readonly number[])[],
  b: readonly number[],
  tikhonovLambda: number,
): number[] {
  const m = a.length;
  const p = a[0]?.length ?? 0;

  const gram: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const atb = new Array<number>(p).fill(0);

  for (let i = 0; i < m; i += 1) {
    const row = a[i]!;
    const bi = b[i]!;
    for (let j = 0; j < p; j += 1) {
      const aij = row[j]!;
      atb[j] = atb[j]! + aij * bi;
      for (let c = 0; c <= j; c += 1) {
        gram[j]![c] = gram[j]![c]! + aij * row[c]!;
      }
    }
  }

  let maxDiag = 0;
  for (let j = 0; j < p; j += 1) {
    gram[j]![j] = gram[j]![j]! + tikhonovLambda;
    if (gram[j]![j]! > maxDiag) {
      maxDiag = gram[j]![j]!;
    }
    for (let c = 0; c < j; c += 1) {
      gram[c]![j] = gram[j]![c]!;
    }
  }

  if (maxDiag <= 0) {
    return new Array<number>(p).fill(0);
  }

  const cholTol = p * Number.EPSILON * maxDiag;
  const lMat: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));

  for (let i = 0; i < p; i += 1) {
    for (let j = 0; j < i; j += 1) {
      let sum = gram[i]![j]!;
      for (let s = 0; s < j; s += 1) {
        sum -= lMat[i]![s]! * lMat[j]![s]!;
      }
      lMat[i]![j] = sum / lMat[j]![j]!;
    }

    let diag = gram[i]![i]!;
    for (let s = 0; s < i; s += 1) {
      const lis = lMat[i]![s]!;
      diag -= lis * lis;
    }
    if (diag <= cholTol) {
      // Gram matrix numerically rank-deficient; fall back to SVD minimum-norm solver
      return solveViaTruncatedSvd(a, b);
    }
    lMat[i]![i] = Math.sqrt(diag);
  }

  // Forward substitution: L u = A^T b
  const u = new Array<number>(p).fill(0);
  for (let i = 0; i < p; i += 1) {
    let sum = atb[i]!;
    for (let s = 0; s < i; s += 1) {
      sum -= lMat[i]![s]! * u[s]!;
    }
    u[i] = sum / lMat[i]![i]!;
  }

  // Backward substitution: L^T x = u
  const x = new Array<number>(p).fill(0);
  for (let i = p - 1; i >= 0; i -= 1) {
    let sum = u[i]!;
    for (let s = i + 1; s < p; s += 1) {
      sum -= lMat[s]![i]! * x[s]!;
    }
    x[i] = sum / lMat[i]![i]!;
  }
  return x;
}

/**
 * Solves Non-Negative Least Squares:
 *   min_{x >= 0} ||A x - b||_2^2
 * via Lawson & Hanson's active-set algorithm with Householder QR subproblem solves.
 * Satisfies exact KKT conditions:
 *   x >= 0,  g = A^T(A x - b) >= 0,  and  x_j * g_j = 0  for all j.
 */
function solveLawsonHansonNnls(
  a: readonly (readonly number[])[],
  b: readonly number[],
  solverMethod: BeerLambertSolverMethod,
): number[] {
  const m = a.length;
  const p = a[0]?.length ?? 0;

  let frobSq = 0;
  for (let i = 0; i < m; i += 1) {
    for (let j = 0; j < p; j += 1) {
      const val = a[i]![j]!;
      frobSq += val * val;
    }
  }
  let bNormSq = 0;
  for (let i = 0; i < m; i += 1) {
    bNormSq += b[i]! * b[i]!;
  }
  const dualTol = 1e-12 * Math.sqrt(frobSq * bNormSq) + 1e-15;

  const x = new Array<number>(p).fill(0);
  const inPassive = new Array<boolean>(p).fill(false);

  const solvePassiveSubproblem = (passiveIndices: readonly number[]): number[] => {
    const subA: number[][] = Array.from({ length: m }, (_, r) =>
      passiveIndices.map((colIdx) => a[r]![colIdx]!),
    );
    return solverMethod === "normal-equations"
      ? solveNormalEquationsCholesky(subA, b, 0)
      : solveHouseholderQr(subA, b);
  };

  const maxOuterIterations = Math.max(30, 6 * p);
  for (let outer = 0; outer < maxOuterIterations; outer += 1) {
    // Residual r = b - A x
    const residual = new Array<number>(m);
    for (let i = 0; i < m; i += 1) {
      let ax = 0;
      for (let j = 0; j < p; j += 1) {
        if (x[j]! !== 0) {
          ax += a[i]![j]! * x[j]!;
        }
      }
      residual[i] = b[i]! - ax;
    }

    // Negative gradient w = A^T (b - A x)
    let bestIdx = -1;
    let bestW = dualTol;
    for (let j = 0; j < p; j += 1) {
      if (inPassive[j]) {
        continue;
      }
      let wj = 0;
      for (let i = 0; i < m; i += 1) {
        wj += a[i]![j]! * residual[i]!;
      }
      if (wj > bestW) {
        bestW = wj;
        bestIdx = j;
      }
    }

    if (bestIdx === -1) {
      // All active-set dual multipliers satisfy KKT optimality
      break;
    }

    inPassive[bestIdx] = true;

    // Inner feasibility loop
    const maxInnerIterations = Math.max(20, 4 * p);
    for (let inner = 0; inner < maxInnerIterations; inner += 1) {
      const passiveIndices: number[] = [];
      for (let j = 0; j < p; j += 1) {
        if (inPassive[j]) {
          passiveIndices.push(j);
        }
      }
      if (passiveIndices.length === 0) {
        break;
      }

      const zPassive = solvePassiveSubproblem(passiveIndices);
      const zFull = new Array<number>(p).fill(0);
      let minPassiveZ = Number.POSITIVE_INFINITY;
      for (let idx = 0; idx < passiveIndices.length; idx += 1) {
        const col = passiveIndices[idx]!;
        const val = zPassive[idx]!;
        zFull[col] = val;
        if (val < minPassiveZ) {
          minPassiveZ = val;
        }
      }

      if (minPassiveZ > 0) {
        for (let j = 0; j < p; j += 1) {
          x[j] = inPassive[j] ? zFull[j]! : 0;
        }
        break;
      }

      // Interpolate step alpha in [0, 1] back onto the non-negative boundary
      let alpha = 1;
      let blockingIdx = -1;
      for (const col of passiveIndices) {
        const zVal = zFull[col]!;
        if (zVal <= 0) {
          const xVal = x[col]!;
          const step = xVal / (xVal - zVal);
          if (step <= alpha) {
            alpha = step;
            blockingIdx = col;
          }
        }
      }

      for (let j = 0; j < p; j += 1) {
        if (inPassive[j]) {
          x[j] = x[j]! + alpha * (zFull[j]! - x[j]!);
          if (x[j]! <= 1e-15) {
            x[j] = 0;
            inPassive[j] = false;
          }
        } else {
          x[j] = 0;
        }
      }
      if (blockingIdx !== -1 && inPassive[blockingIdx]) {
        x[blockingIdx] = 0;
        inPassive[blockingIdx] = false;
      }
    }
  }

  for (let j = 0; j < p; j += 1) {
    if (x[j]! < 0) {
      x[j] = 0;
    }
  }
  return x;
}

// ============================================================================
// Public Engine Functions
// ============================================================================

/**
 * Calculates single-species decadic & Napierian molar extinction coefficients,
 * single-molecule absorption cross-section, attenuation coefficients, and
 * optical penetration depth from Beer-Lambert spectrophotometric measurements.
 */
export function calculateMolarExtinction(
  input: MolarExtinctionInput,
): MolarExtinctionResult {
  const concentrationM = assertPositiveNumber(input.concentrationM, "concentrationM");
  const pathlengthCm =
    input.pathlengthCm !== undefined
      ? assertPositiveNumber(input.pathlengthCm, "pathlengthCm")
      : 1.0;
  const blankAbsorbanceAu =
    input.blankAbsorbance !== undefined
      ? assertFiniteNumber(input.blankAbsorbance, "blankAbsorbance")
      : 0;
  const linearityLimitAu =
    input.linearityLimitAu !== undefined
      ? assertPositiveNumber(input.linearityLimitAu, "linearityLimitAu")
      : DEFAULT_PHOTOMETRIC_LINEARITY_LIMIT_AU;

  if (input.wavelengthNm !== undefined) {
    assertPositiveNumber(input.wavelengthNm, "wavelengthNm");
  }
  if (input.molarMassGPerMol !== undefined) {
    assertPositiveNumber(input.molarMassGPerMol, "molarMassGPerMol");
  }

  const rawAbsorbanceAu = resolveRawAbsorbance(input);
  const netAbsorbanceAu = rawAbsorbanceAu - blankAbsorbanceAu;

  const transmittance = Math.pow(10, -netAbsorbanceAu);
  const percentTransmittance = 100 * transmittance;
  const absorbedFraction = 1 - transmittance;

  const molarExtinctionPerMPerCm = netAbsorbanceAu / (concentrationM * pathlengthCm);
  const napierianMolarExtinctionPerMPerCm = LN10 * molarExtinctionPerMPerCm;
  const absorptionCrossSectionCm2 =
    MOLAR_EXTINCTION_TO_CROSS_SECTION_CM2 * molarExtinctionPerMPerCm;

  const decadicAttenuationPerCm = netAbsorbanceAu / pathlengthCm;
  const napierianAttenuationPerCm = LN10 * decadicAttenuationPerCm;
  const penetrationDepthCm =
    napierianAttenuationPerCm > 0
      ? 1 / napierianAttenuationPerCm
      : napierianAttenuationPerCm === 0
        ? Number.POSITIVE_INFINITY
        : 1 / napierianAttenuationPerCm;

  const massExtinctionLPerGPerCm =
    input.molarMassGPerMol !== undefined
      ? molarExtinctionPerMPerCm / input.molarMassGPerMol
      : undefined;

  const warnings: string[] = [];
  const exceedsLinearityLimit =
    rawAbsorbanceAu > linearityLimitAu || netAbsorbanceAu > linearityLimitAu;

  if (exceedsLinearityLimit) {
    warnings.push(
      `Absorbance (${Math.max(rawAbsorbanceAu, netAbsorbanceAu).toFixed(3)} AU) exceeds photometric linearity limit (${linearityLimitAu.toFixed(2)} AU); stray light may underestimate true molar extinction.`,
    );
  }
  if (netAbsorbanceAu < 0) {
    warnings.push(
      `Net absorbance (${netAbsorbanceAu.toFixed(4)} AU) is negative after blank subtraction; check blank reference or emission/scattering offset.`,
    );
  }

  return {
    speciesName: input.speciesName,
    wavelengthNm: input.wavelengthNm,
    concentrationM,
    pathlengthCm,
    rawAbsorbanceAu,
    blankAbsorbanceAu,
    netAbsorbanceAu,
    transmittance,
    percentTransmittance,
    absorbedFraction,
    molarExtinctionPerMPerCm,
    napierianMolarExtinctionPerMPerCm,
    absorptionCrossSectionCm2,
    decadicAttenuationPerCm,
    napierianAttenuationPerCm,
    penetrationDepthCm,
    massExtinctionLPerGPerCm,
    exceedsLinearityLimit,
    warnings,
  };
}

/**
 * Evaluates unknown single-species concentration from measured absorbance or
 * transmittance using Beer-Lambert's law c = A_net / (epsilon * l).
 */
export function calculateConcentrationFromAbsorbance(
  input: SingleSpeciesConcentrationInput,
): SingleSpeciesConcentrationResult {
  const epsilon = assertPositiveNumber(
    input.molarExtinctionPerMPerCm,
    "molarExtinctionPerMPerCm",
  );
  const pathlengthCm =
    input.pathlengthCm !== undefined
      ? assertPositiveNumber(input.pathlengthCm, "pathlengthCm")
      : 1.0;
  const blankAbsorbance =
    input.blankAbsorbance !== undefined
      ? assertFiniteNumber(input.blankAbsorbance, "blankAbsorbance")
      : 0;
  const dilutionFactor =
    input.dilutionFactor !== undefined
      ? assertPositiveNumber(input.dilutionFactor, "dilutionFactor")
      : 1.0;
  const linearityLimitAu =
    input.linearityLimitAu !== undefined
      ? assertPositiveNumber(input.linearityLimitAu, "linearityLimitAu")
      : DEFAULT_PHOTOMETRIC_LINEARITY_LIMIT_AU;

  if (input.molarMassGPerMol !== undefined) {
    assertPositiveNumber(input.molarMassGPerMol, "molarMassGPerMol");
  }

  const rawAbsorbance = resolveRawAbsorbance(input);
  const netAbsorbanceAu = rawAbsorbance - blankAbsorbance;
  const transmittance = Math.pow(10, -netAbsorbanceAu);
  const absorbedFraction = 1 - transmittance;

  const cuvetteConcentrationM = netAbsorbanceAu / (epsilon * pathlengthCm);
  const sampleConcentrationM = cuvetteConcentrationM * dilutionFactor;
  const sampleConcentrationMm = sampleConcentrationM * 1e3;
  const sampleConcentrationUm = sampleConcentrationM * 1e6;
  const sampleMassConcentrationGPerL =
    input.molarMassGPerMol !== undefined
      ? sampleConcentrationM * input.molarMassGPerMol
      : undefined;

  const warnings: string[] = [];
  const exceedsLinearityLimit =
    rawAbsorbance > linearityLimitAu || netAbsorbanceAu > linearityLimitAu;
  if (exceedsLinearityLimit) {
    warnings.push(
      `Absorbance (${Math.max(rawAbsorbance, netAbsorbanceAu).toFixed(3)} AU) exceeds linearity ceiling (${linearityLimitAu.toFixed(2)} AU); dilute sample for quantitative Beer-Lambert accuracy.`,
    );
  }
  if (netAbsorbanceAu < 0) {
    warnings.push(
      `Net absorbance (${netAbsorbanceAu.toFixed(4)} AU) is negative; check blank cuvette subtraction.`,
    );
  }

  return {
    netAbsorbanceAu,
    transmittance,
    absorbedFraction,
    cuvetteConcentrationM,
    dilutionFactor,
    sampleConcentrationM,
    sampleConcentrationMm,
    sampleConcentrationUm,
    sampleMassConcentrationGPerL,
    exceedsLinearityLimit,
    warnings,
  };
}

/**
 * Regresses a multi-point Beer-Lambert standard curve {(c_i, A_i)} to extract
 * molar extinction epsilon, standard error, R^2, and ICH Q2 LOD / LOQ.
 */
export function fitMolarExtinctionCalibration(
  input: MolarExtinctionCalibrationInput,
): MolarExtinctionCalibrationResult {
  if (!Array.isArray(input.standards) || input.standards.length < 2) {
    throw new Error("At least 2 calibration standards are required to regress molar extinction.");
  }

  const pathlengthCm =
    input.pathlengthCm !== undefined
      ? assertPositiveNumber(input.pathlengthCm, "pathlengthCm")
      : 1.0;
  const blankAu =
    input.blankAbsorbanceAu !== undefined
      ? assertFiniteNumber(input.blankAbsorbanceAu, "blankAbsorbanceAu")
      : 0;
  const forceZeroIntercept = input.forceZeroIntercept ?? false;
  const linearityLimitAu =
    input.linearityLimitAu !== undefined
      ? assertPositiveNumber(input.linearityLimitAu, "linearityLimitAu")
      : DEFAULT_PHOTOMETRIC_LINEARITY_LIMIT_AU;

  if (input.wavelengthNm !== undefined) {
    assertPositiveNumber(input.wavelengthNm, "wavelengthNm");
  }

  const n = input.standards.length;
  const cVec = new Array<number>(n);
  const yVec = new Array<number>(n);
  const saturatedStandardIndices: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const pt = input.standards[i]!;
    const c = assertFiniteNumber(pt.concentrationM, `standards[${i}].concentrationM`);
    if (c < 0) {
      throw new Error(`standards[${i}].concentrationM cannot be negative (received ${c}).`);
    }
    const rawA = assertFiniteNumber(pt.absorbanceAu, `standards[${i}].absorbanceAu`);
    if (rawA > linearityLimitAu || rawA - blankAu > linearityLimitAu) {
      saturatedStandardIndices.push(i);
    }
    cVec[i] = c;
    yVec[i] = rawA - blankAu;
  }

  let sumC = 0;
  let sumY = 0;
  let sumCC = 0;
  let sumCY = 0;
  for (let i = 0; i < n; i += 1) {
    const c = cVec[i]!;
    const y = yVec[i]!;
    sumC += c;
    sumY += y;
    sumCC += c * c;
    sumCY += c * y;
  }

  if (sumCC <= 0) {
    throw new Error("Calibration standards must include at least one positive concentration.");
  }

  const meanC = sumC / n;
  const meanY = sumY / n;
  let sxx = 0;
  let sxy = 0;
  let sstCentered = 0;
  for (let i = 0; i < n; i += 1) {
    const dc = cVec[i]! - meanC;
    const dy = yVec[i]! - meanY;
    sxx += dc * dc;
    sxy += dc * dy;
    sstCentered += dy * dy;
  }

  if (!forceZeroIntercept && sxx <= 0) {
    throw new Error(
      "Free-intercept calibration requires at least two distinct concentration levels.",
    );
  }

  const throughOriginSlope = sumCY / sumCC;
  const throughOriginMolarExtinctionPerMPerCm = throughOriginSlope / pathlengthCm;

  let slopeAuPerM: number;
  let interceptAu: number;
  if (forceZeroIntercept) {
    slopeAuPerM = throughOriginSlope;
    interceptAu = 0;
  } else {
    slopeAuPerM = sxy / sxx;
    interceptAu = meanY - slopeAuPerM * meanC;
  }

  const molarExtinctionPerMPerCm = slopeAuPerM / pathlengthCm;

  const residualsAu = new Array<number>(n);
  let sse = 0;
  for (let i = 0; i < n; i += 1) {
    const pred = slopeAuPerM * cVec[i]! + interceptAu;
    const r = yVec[i]! - pred;
    residualsAu[i] = r;
    sse += r * r;
  }

  const rmseAu = Math.sqrt(sse / n);
  const dof = forceZeroIntercept ? n - 1 : n - 2;
  const residualStdDevAu = dof > 0 ? Math.sqrt(sse / dof) : null;

  let molarExtinctionStdErr: number | null = null;
  let interceptStdErr: number | null = null;
  if (residualStdDevAu !== null) {
    if (forceZeroIntercept) {
      const slopeSe = residualStdDevAu / Math.sqrt(sumCC);
      molarExtinctionStdErr = slopeSe / pathlengthCm;
    } else {
      const slopeSe = residualStdDevAu / Math.sqrt(sxx);
      molarExtinctionStdErr = slopeSe / pathlengthCm;
      interceptStdErr = residualStdDevAu * Math.sqrt(1 / n + (meanC * meanC) / sxx);
    }
  }

  const rSquared =
    sstCentered > 0
      ? 1 - sse / sstCentered
      : sse <= 1e-24
        ? 1
        : 0;

  const lodConcentrationM =
    residualStdDevAu !== null && slopeAuPerM > 0
      ? (3.3 * residualStdDevAu) / slopeAuPerM
      : null;
  const loqConcentrationM =
    residualStdDevAu !== null && slopeAuPerM > 0
      ? (10 * residualStdDevAu) / slopeAuPerM
      : null;

  const warnings: string[] = [];
  if (saturatedStandardIndices.length > 0) {
    warnings.push(
      `${saturatedStandardIndices.length} calibration standard(s) exceeded ${linearityLimitAu.toFixed(2)} AU linearity limit (indices: ${saturatedStandardIndices.join(", ")}).`,
    );
  }
  if (rSquared < 0.99) {
    warnings.push(
      `Calibration R^2 (${rSquared.toFixed(4)}) is below 0.99; inspect standards for high-concentration Beer-Lambert deviation or chemical aggregation.`,
    );
  }

  return {
    speciesName: input.speciesName,
    wavelengthNm: input.wavelengthNm,
    pathlengthCm,
    standardCount: n,
    forceZeroIntercept,
    molarExtinctionPerMPerCm,
    molarExtinctionStdErr,
    slopeAuPerM,
    interceptAu,
    interceptStdErr,
    throughOriginMolarExtinctionPerMPerCm,
    rSquared,
    rmseAu,
    residualStdDevAu,
    lodConcentrationM,
    loqConcentrationM,
    residualsAu,
    saturatedStandardIndices,
    warnings,
  };
}

/**
 * Constructs an m x k molar extinction matrix E_{i,j} = epsilon_j(lambda_i)
 * directly from pure-component reference absorbance spectra.
 */
export function buildExtinctionMatrixFromReferences(
  input: ReferenceSpectraMatrixInput,
): ExtinctionMatrixBuildResult {
  if (!Array.isArray(input.wavelengthsNm) || input.wavelengthsNm.length === 0) {
    throw new Error("wavelengthsNm must be a non-empty array of wavelengths.");
  }
  if (!Array.isArray(input.references) || input.references.length === 0) {
    throw new Error("references must contain at least one pure-component reference spectrum.");
  }

  const m = input.wavelengthsNm.length;
  const k = input.references.length;
  const defaultPathlengthCm =
    input.defaultPathlengthCm !== undefined
      ? assertPositiveNumber(input.defaultPathlengthCm, "defaultPathlengthCm")
      : 1.0;
  const clampNegative = input.clampNegativeExtinctionToZero ?? true;
  const linearityLimitAu =
    input.linearityLimitAu !== undefined
      ? assertPositiveNumber(input.linearityLimitAu, "linearityLimitAu")
      : DEFAULT_PHOTOMETRIC_LINEARITY_LIMIT_AU;

  const wavelengthsNm = input.wavelengthsNm.map((w, i) =>
    assertPositiveNumber(w, `wavelengthsNm[${i}]`),
  );

  if (input.blankAbsorbancesAu !== undefined && input.blankAbsorbancesAu.length !== m) {
    throw new Error(
      `blankAbsorbancesAu length (${input.blankAbsorbancesAu.length}) must match wavelengthsNm length (${m}).`,
    );
  }

  const extinctionMatrix: number[][] = Array.from({ length: m }, () =>
    new Array<number>(k).fill(0),
  );
  const speciesNames: string[] = [];
  const peakWavelengthPerSpeciesNm = new Array<number>(k).fill(wavelengthsNm[0]!);
  const peakExtinctionPerSpecies = new Array<number>(k).fill(Number.NEGATIVE_INFINITY);
  const warnings: string[] = [];

  for (let j = 0; j < k; j += 1) {
    const ref = input.references[j]!;
    const name = ref.name.trim() || `Species ${j + 1}`;
    speciesNames.push(name);

    const cRef = assertPositiveNumber(ref.concentrationM, `references[${j}].concentrationM`);
    const lRef =
      ref.pathlengthCm !== undefined
        ? assertPositiveNumber(ref.pathlengthCm, `references[${j}].pathlengthCm`)
        : defaultPathlengthCm;

    if (!Array.isArray(ref.absorbancesAu) || ref.absorbancesAu.length !== m) {
      throw new Error(
        `references[${j}] (${name}) absorbancesAu length (${ref.absorbancesAu?.length ?? 0}) must match wavelengthsNm length (${m}).`,
      );
    }
    if (ref.blankAbsorbancesAu !== undefined && ref.blankAbsorbancesAu.length !== m) {
      throw new Error(
        `references[${j}] (${name}) blankAbsorbancesAu length (${ref.blankAbsorbancesAu.length}) must match wavelengthsNm length (${m}).`,
      );
    }

    let saturatedCount = 0;
    let clampedCount = 0;

    for (let i = 0; i < m; i += 1) {
      const rawA = assertFiniteNumber(
        ref.absorbancesAu[i],
        `references[${j}].absorbancesAu[${i}]`,
      );
      const blankA =
        ref.blankAbsorbancesAu !== undefined
          ? assertFiniteNumber(
              ref.blankAbsorbancesAu[i],
              `references[${j}].blankAbsorbancesAu[${i}]`,
            )
          : input.blankAbsorbancesAu !== undefined
            ? assertFiniteNumber(input.blankAbsorbancesAu[i], `blankAbsorbancesAu[${i}]`)
            : 0;

      if (rawA > linearityLimitAu) {
        saturatedCount += 1;
      }

      const netA = rawA - blankA;
      let eps = netA / (cRef * lRef);
      if (eps < 0 && clampNegative) {
        eps = 0;
        clampedCount += 1;
      }

      extinctionMatrix[i]![j] = eps;
      if (eps > peakExtinctionPerSpecies[j]!) {
        peakExtinctionPerSpecies[j] = eps;
        peakWavelengthPerSpeciesNm[j] = wavelengthsNm[i]!;
      }
    }

    if (saturatedCount > 0) {
      warnings.push(
        `Reference "${name}" exceeded ${linearityLimitAu.toFixed(2)} AU at ${saturatedCount} wavelength(s).`,
      );
    }
    if (clampedCount > 0) {
      warnings.push(
        `Clamped ${clampedCount} slightly negative blank-subtracted extinction value(s) to 0 for "${name}".`,
      );
    }
  }

  return {
    wavelengthsNm,
    speciesNames,
    extinctionMatrix,
    peakWavelengthPerSpeciesNm,
    peakExtinctionPerSpecies,
    warnings,
  };
}

/**
 * Solves an m-wavelength by k-species (m >= k) multi-component Beer-Lambert
 * mixture system:
 *   A_net(lambda_i) = sum_{j=1}^k E_{i,j} * c_j * l + r_i
 * via Householder QR or Cholesky normal-equation least squares, coupled with
 * condition-number spectral collinearity diagnostics, active-set NNLS
 * non-negativity projection, and residual absorbance spectrum auditing.
 */
export function solveMulticomponentBeerLambert(
  input: MulticomponentBeerLambertInput,
): MulticomponentBeerLambertResult {
  if (!Array.isArray(input.absorbances) || input.absorbances.length === 0) {
    throw new Error("absorbances must be a non-empty array of measured mixture absorbances.");
  }
  if (!Array.isArray(input.extinctionMatrix) || input.extinctionMatrix.length === 0) {
    throw new Error("extinctionMatrix must be a non-empty m x k matrix.");
  }

  const m = input.absorbances.length;
  if (input.extinctionMatrix.length !== m) {
    throw new Error(
      `extinctionMatrix row count (${input.extinctionMatrix.length}) must equal absorbances length (${m}).`,
    );
  }

  const firstRow = input.extinctionMatrix[0];
  if (!Array.isArray(firstRow) || firstRow.length === 0) {
    throw new Error("extinctionMatrix must contain at least 1 species column (k >= 1).");
  }
  const k = firstRow.length;

  if (m < k) {
    throw new Error(
      `Underdetermined Beer-Lambert system: wavelength count m (${m}) must be >= species count k (${k}).`,
    );
  }

  const pathlengthCm =
    input.pathlengthCm !== undefined
      ? assertPositiveNumber(input.pathlengthCm, "pathlengthCm")
      : 1.0;
  const dilutionFactor =
    input.dilutionFactor !== undefined
      ? assertPositiveNumber(input.dilutionFactor, "dilutionFactor")
      : 1.0;
  const solverMethod: BeerLambertSolverMethod = input.solverMethod ?? "qr";
  const enforceNonNegativity = input.enforceNonNegativity ?? true;
  const nonNegativityMode: NonNegativityProjectionMode = enforceNonNegativity
    ? (input.nonNegativityMode ?? "nnls")
    : "none";
  const tikhonovLambda =
    input.tikhonovLambda !== undefined
      ? assertFiniteNumber(input.tikhonovLambda, "tikhonovLambda")
      : 0;
  if (tikhonovLambda < 0) {
    throw new Error(`tikhonovLambda must be >= 0 (received ${tikhonovLambda}).`);
  }

  const collinearityThreshold =
    input.collinearityConditionThreshold !== undefined
      ? assertPositiveNumber(
          input.collinearityConditionThreshold,
          "collinearityConditionThreshold",
        )
      : DEFAULT_COLLINEARITY_CONDITION_THRESHOLD;
  const linearityLimitAu =
    input.linearityLimitAu !== undefined
      ? assertPositiveNumber(input.linearityLimitAu, "linearityLimitAu")
      : DEFAULT_PHOTOMETRIC_LINEARITY_LIMIT_AU;
  const residualOutlierThresholdAu =
    input.residualOutlierThresholdAu !== undefined
      ? assertPositiveNumber(input.residualOutlierThresholdAu, "residualOutlierThresholdAu")
      : DEFAULT_RESIDUAL_OUTLIER_THRESHOLD_AU;
  const allowNegativeExtinction = input.allowNegativeExtinction ?? false;

  const wavelengthsNm: number[] =
    input.wavelengthsNm !== undefined
      ? (() => {
          if (input.wavelengthsNm.length !== m) {
            throw new Error(
              `wavelengthsNm length (${input.wavelengthsNm.length}) must equal absorbances length (${m}).`,
            );
          }
          return input.wavelengthsNm.map((w, i) =>
            assertPositiveNumber(w, `wavelengthsNm[${i}]`),
          );
        })()
      : Array.from({ length: m }, (_, i) => i + 1);

  const speciesNames: string[] =
    input.speciesNames !== undefined
      ? (() => {
          if (input.speciesNames.length !== k) {
            throw new Error(
              `speciesNames length (${input.speciesNames.length}) must equal species count k (${k}).`,
            );
          }
          return input.speciesNames.map((s, j) => s.trim() || `Species ${j + 1}`);
        })()
      : Array.from({ length: k }, (_, j) => `Species ${j + 1}`);

  if (input.blankAbsorbances !== undefined && input.blankAbsorbances.length !== m) {
    throw new Error(
      `blankAbsorbances length (${input.blankAbsorbances.length}) must equal absorbances length (${m}).`,
    );
  }
  if (input.weights !== undefined && input.weights.length !== m) {
    throw new Error(`weights length (${input.weights.length}) must equal absorbances length (${m}).`);
  }
  if (
    input.speciesMolarMassesGPerMol !== undefined &&
    input.speciesMolarMassesGPerMol.length !== k
  ) {
    throw new Error(
      `speciesMolarMassesGPerMol length (${input.speciesMolarMassesGPerMol.length}) must equal species count k (${k}).`,
    );
  }

  const rawAbsorbancesAu = new Array<number>(m);
  const netAbsorbancesAu = new Array<number>(m);
  const sqrtWeights = new Array<number>(m);

  for (let i = 0; i < m; i += 1) {
    const rawA = assertFiniteNumber(input.absorbances[i], `absorbances[${i}]`);
    const blankA =
      input.blankAbsorbances !== undefined
        ? assertFiniteNumber(input.blankAbsorbances[i], `blankAbsorbances[${i}]`)
        : 0;
    const w =
      input.weights !== undefined
        ? assertPositiveNumber(input.weights[i], `weights[${i}]`)
        : 1.0;

    rawAbsorbancesAu[i] = rawA;
    netAbsorbancesAu[i] = rawA - blankA;
    sqrtWeights[i] = Math.sqrt(w);
  }

  // Validate extinction matrix E and build physical K = l * E and weighted K_w = W^{1/2} * l * E
  const designK: number[][] = Array.from({ length: m }, () => new Array<number>(k).fill(0));
  const weightedK: number[][] = Array.from({ length: m }, () => new Array<number>(k).fill(0));
  const weightedA = new Array<number>(m);
  let totalFrobSq = 0;

  for (let i = 0; i < m; i += 1) {
    const row = input.extinctionMatrix[i];
    if (!Array.isArray(row) || row.length !== k) {
      throw new Error(
        `extinctionMatrix[${i}] length (${row?.length ?? 0}) must equal species count k (${k}).`,
      );
    }
    const sw = sqrtWeights[i]!;
    weightedA[i] = sw * netAbsorbancesAu[i]!;

    for (let j = 0; j < k; j += 1) {
      const eps = assertFiniteNumber(row[j], `extinctionMatrix[${i}][${j}]`);
      if (!allowNegativeExtinction && eps < 0) {
        throw new Error(
          `extinctionMatrix[${i}][${j}] (${eps}) cannot be negative unless allowNegativeExtinction is true.`,
        );
      }
      const kij = eps * pathlengthCm;
      designK[i]![j] = kij;
      const wkij = sw * kij;
      weightedK[i]![j] = wkij;
      totalFrobSq += wkij * wkij;
    }
  }

  if (totalFrobSq <= 0) {
    throw new Error("extinctionMatrix cannot be identically zero across all wavelengths and species.");
  }

  // Build augmented design system when Tikhonov ridge regularization is requested
  const effectiveMatrix: number[][] =
    tikhonovLambda > 0
      ? [
          ...weightedK.map((r) => [...r]),
          ...Array.from({ length: k }, (_, r) =>
            Array.from({ length: k }, (__, c) => (r === c ? Math.sqrt(tikhonovLambda) : 0)),
          ),
        ]
      : weightedK;
  const effectiveRhs: number[] =
    tikhonovLambda > 0 ? [...weightedA, ...new Array<number>(k).fill(0)] : weightedA;

  // 1. SVD & Spectral Collinearity Audit on weighted design matrix K_w
  const svd = computeOneSidedJacobiSvd(weightedK);
  const singularValues = svd.singularValues;
  const sigmaMax = singularValues[0] ?? 0;
  const sigmaMin = singularValues[k - 1] ?? 0;
  const rankTol = Math.max(m, k) * Number.EPSILON * sigmaMax;

  let numericalRank = 0;
  for (let j = 0; j < k; j += 1) {
    if (singularValues[j]! > rankTol) {
      numericalRank += 1;
    }
  }
  const isFullRank = numericalRank === k;
  const conditionNumber =
    isFullRank && sigmaMin > 0 ? sigmaMax / sigmaMin : Number.POSITIVE_INFINITY;

  // Pairwise cosine similarity between species extinction spectra
  const colNormsPhysical = new Array<number>(k).fill(0);
  const colNormsWeighted = new Array<number>(k).fill(0);
  for (let j = 0; j < k; j += 1) {
    let sumPhys = 0;
    let sumWeight = 0;
    for (let i = 0; i < m; i += 1) {
      const kp = designK[i]![j]!;
      const kw = weightedK[i]![j]!;
      sumPhys += kp * kp;
      sumWeight += kw * kw;
    }
    colNormsPhysical[j] = Math.sqrt(sumPhys);
    colNormsWeighted[j] = Math.sqrt(sumWeight);
  }

  const pairwiseCosineSimilarity: number[][] = Array.from({ length: k }, () =>
    new Array<number>(k).fill(0),
  );
  let maxPairwiseCosineSimilarity = 0;
  let mostCollinearPair: readonly [string, string] | null = null;

  for (let pIdx = 0; pIdx < k; pIdx += 1) {
    pairwiseCosineSimilarity[pIdx]![pIdx] = colNormsPhysical[pIdx]! > 0 ? 1 : 0;
    for (let qIdx = pIdx + 1; qIdx < k; qIdx += 1) {
      let dot = 0;
      for (let i = 0; i < m; i += 1) {
        dot += designK[i]![pIdx]! * designK[i]![qIdx]!;
      }
      const denom = colNormsPhysical[pIdx]! * colNormsPhysical[qIdx]!;
      const cosVal =
        denom > 0 ? Math.max(-1, Math.min(1, dot / denom)) : 0;
      pairwiseCosineSimilarity[pIdx]![qIdx] = cosVal;
      pairwiseCosineSimilarity[qIdx]![pIdx] = cosVal;

      if (Math.abs(cosVal) > maxPairwiseCosineSimilarity || mostCollinearPair === null) {
        maxPairwiseCosineSimilarity = Math.abs(cosVal);
        mostCollinearPair = [speciesNames[pIdx]!, speciesNames[qIdx]!];
      }
    }
  }

  // Variance Inflation Factors VIF_j = ||K_{w,.,j}||_2^2 * [(K_w^T K_w)^-1]_{j,j}
  const varianceInflationFactors = new Array<number>(k).fill(1);
  for (let j = 0; j < k; j += 1) {
    if (colNormsWeighted[j]! <= 0) {
      varianceInflationFactors[j] = Number.POSITIVE_INFINITY;
      continue;
    }
    let hasNullspaceComponent = false;
    let invDiag = 0;
    for (let r = 0; r < k; r += 1) {
      const vjr = svd.v[j]![r]!;
      const sig = singularValues[r]!;
      if (sig <= rankTol) {
        if (Math.abs(vjr) > 1e-10) {
          hasNullspaceComponent = true;
        }
      } else {
        invDiag += (vjr * vjr) / (sig * sig);
      }
    }
    varianceInflationFactors[j] = hasNullspaceComponent
      ? Number.POSITIVE_INFINITY
      : Math.max(1, colNormsWeighted[j]! * colNormsWeighted[j]! * invDiag);
  }

  let severity: CollinearitySeverity;
  if (!isFullRank || conditionNumber >= 1e12) {
    severity = "rank_deficient";
  } else if (conditionNumber >= 10 * collinearityThreshold) {
    severity = "severe_collinearity";
  } else if (conditionNumber >= collinearityThreshold) {
    severity = "moderate_collinearity";
  } else {
    severity = "well_conditioned";
  }
  const collinearityWarning = !isFullRank || conditionNumber >= collinearityThreshold;

  const collinearityAudit: CollinearityAuditResult = {
    conditionNumber,
    singularValues,
    numericalRank,
    isFullRank,
    collinearityWarning,
    severity,
    thresholdUsed: collinearityThreshold,
    pairwiseCosineSimilarity,
    maxPairwiseCosineSimilarity,
    mostCollinearPair,
    varianceInflationFactors,
  };

  // 2. Unconstrained Least-Squares Solve (QR vs Cholesky Normal Equations)
  const unconstrainedConcentrationsM =
    solverMethod === "normal-equations"
      ? solveNormalEquationsCholesky(weightedK, weightedA, tikhonovLambda)
      : solveHouseholderQr(effectiveMatrix, effectiveRhs);

  // 3. Non-Negativity Projection onto c >= 0
  const hasNegativeUnconstrained = unconstrainedConcentrationsM.some((c) => c < -1e-15);
  let concentrationsM: number[];
  let nonNegativityApplied = false;

  if (nonNegativityMode === "none") {
    concentrationsM = [...unconstrainedConcentrationsM];
  } else if (nonNegativityMode === "clip") {
    concentrationsM = unconstrainedConcentrationsM.map((c) => (c < 0 ? 0 : c));
    nonNegativityApplied = hasNegativeUnconstrained;
  } else {
    // nonNegativityMode === "nnls"
    if (!hasNegativeUnconstrained) {
      concentrationsM = unconstrainedConcentrationsM.map((c) => (c < 0 ? 0 : c));
    } else {
      concentrationsM = solveLawsonHansonNnls(effectiveMatrix, effectiveRhs, solverMethod);
      nonNegativityApplied = true;
    }
  }

  // 4. Reconstructed Spectra, Parameter Standard Errors & Residual Absorbance Audit
  const reconstructedAbsorbancesAu = new Array<number>(m).fill(0);
  const unconstrainedReconstructedAbsorbancesAu = new Array<number>(m).fill(0);
  const residualsAu = new Array<number>(m).fill(0);

  let sseAu2 = 0;
  let weightedSse = 0;
  let maeSum = 0;
  let signedSum = 0;
  let netNormSq = 0;
  let meanNet = 0;
  for (let i = 0; i < m; i += 1) {
    meanNet += netAbsorbancesAu[i]!;
  }
  meanNet /= m;

  let sstCentered = 0;
  let maxAbsResidualAu = -1;
  let maxAbsResidualIndex = 0;
  const outlierWavelengthsNm: number[] = [];
  const saturatedWavelengthsNm: number[] = [];
  const wavelengthBreakdown: WavelengthResidualPoint[] = new Array<WavelengthResidualPoint>(m);

  for (let i = 0; i < m; i += 1) {
    let pred = 0;
    let predUnconstrained = 0;
    for (let j = 0; j < k; j += 1) {
      const kij = designK[i]![j]!;
      pred += kij * concentrationsM[j]!;
      predUnconstrained += kij * unconstrainedConcentrationsM[j]!;
    }
    reconstructedAbsorbancesAu[i] = pred;
    unconstrainedReconstructedAbsorbancesAu[i] = predUnconstrained;

    const netA = netAbsorbancesAu[i]!;
    const res = netA - pred;
    residualsAu[i] = res;

    const absRes = Math.abs(res);
    sseAu2 += res * res;
    const wRes = sqrtWeights[i]! * res;
    weightedSse += wRes * wRes;
    maeSum += absRes;
    signedSum += res;
    netNormSq += netA * netA;
    const dNet = netA - meanNet;
    sstCentered += dNet * dNet;

    if (absRes > maxAbsResidualAu) {
      maxAbsResidualAu = absRes;
      maxAbsResidualIndex = i;
    }

    const isOutlier = absRes > residualOutlierThresholdAu;
    if (isOutlier) {
      outlierWavelengthsNm.push(wavelengthsNm[i]!);
    }

    const exceedsLinearityLimit =
      rawAbsorbancesAu[i]! > linearityLimitAu || netA > linearityLimitAu;
    if (exceedsLinearityLimit) {
      saturatedWavelengthsNm.push(wavelengthsNm[i]!);
    }

    const relativeResidualPercent =
      Math.abs(netA) >= 1e-12 ? (100 * res) / netA : null;

    wavelengthBreakdown[i] = {
      index: i,
      wavelengthNm: wavelengthsNm[i]!,
      rawAbsorbanceAu: rawAbsorbancesAu[i]!,
      netAbsorbanceAu: netA,
      predictedAbsorbanceAu: pred,
      residualAbsorbanceAu: res,
      relativeResidualPercent,
      isOutlier,
      exceedsLinearityLimit,
    };
  }

  const degreesOfFreedom = m - k;
  const rmseAu = Math.sqrt(sseAu2 / m);
  const maeAu = maeSum / m;
  const meanResidualAu = signedSum / m;
  const standardErrorOfRegressionAu =
    degreesOfFreedom > 0 ? Math.sqrt(sseAu2 / degreesOfFreedom) : null;
  const weightedSigma =
    degreesOfFreedom > 0 ? Math.sqrt(weightedSse / degreesOfFreedom) : null;

  const lackOfFitPercent =
    sseAu2 <= 0
      ? 0
      : netNormSq > 0
        ? 100 * Math.sqrt(sseAu2 / netNormSq)
        : 100;

  const rSquared =
    sstCentered > 1e-24
      ? 1 - sseAu2 / sstCentered
      : netNormSq > 1e-24
        ? 1 - sseAu2 / netNormSq
        : sseAu2 <= 1e-24
          ? 1
          : 0;

  const adjustedRSquared =
    degreesOfFreedom > 0 && m > 1 && sstCentered > 1e-24
      ? 1 - (sseAu2 / degreesOfFreedom) / (sstCentered / (m - 1))
      : null;

  // Durbin-Watson statistic along ascending wavelength order
  let durbinWatsonStatistic: number | null = null;
  if (m >= 3 && sseAu2 > 1e-24) {
    const sortedIndices = Array.from({ length: m }, (_, idx) => idx).sort(
      (a, b) => wavelengthsNm[a]! - wavelengthsNm[b]!,
    );
    let diffSqSum = 0;
    for (let s = 1; s < m; s += 1) {
      const dr = residualsAu[sortedIndices[s]!]! - residualsAu[sortedIndices[s - 1]!]!;
      diffSqSum += dr * dr;
    }
    durbinWatsonStatistic = diffSqSum / sseAu2;
  }

  // Parameter standard errors from SVD sandwich covariance:
  // Var(c_hat) = s_w^2 * V * diag(sigma_r^2 / (sigma_r^2 + lambda)^2) * V^T
  const concentrationStdErrorsM: (number | null)[] = new Array<number | null>(k).fill(null);
  if (weightedSigma !== null && isFullRank) {
    for (let j = 0; j < k; j += 1) {
      let covDiag = 0;
      for (let r = 0; r < k; r += 1) {
        const sigSq = singularValues[r]! * singularValues[r]!;
        const denom = sigSq + tikhonovLambda;
        const vjr = svd.v[j]![r]!;
        covDiag += (vjr * vjr * sigSq) / (denom * denom);
      }
      concentrationStdErrorsM[j] = weightedSigma * Math.sqrt(covDiag);
    }
  }

  // Audit diagnostics & warnings
  const suspectedUnmodeledInterferent =
    maxAbsResidualAu > residualOutlierThresholdAu &&
    (lackOfFitPercent > 5 ||
      Math.abs(meanResidualAu) > 0.5 * residualOutlierThresholdAu ||
      (durbinWatsonStatistic !== null && durbinWatsonStatistic < 1.0 && m >= 5));

  const auditNotes: string[] = [];
  if (saturatedWavelengthsNm.length > 0) {
    auditNotes.push(
      `Photometric saturation ceiling (${linearityLimitAu.toFixed(2)} AU) exceeded at ${saturatedWavelengthsNm.length} wavelength(s): ${saturatedWavelengthsNm.slice(0, 5).join(", ")} nm.`,
    );
  }
  if (outlierWavelengthsNm.length > 0) {
    auditNotes.push(
      `Residual absorbance exceeded ±${residualOutlierThresholdAu.toFixed(3)} AU at ${outlierWavelengthsNm.length} wavelength(s); peak |r| = ${maxAbsResidualAu.toFixed(4)} AU at ${wavelengthsNm[maxAbsResidualIndex]!} nm.`,
    );
  }
  if (suspectedUnmodeledInterferent) {
    auditNotes.push(
      `Structured or elevated residual spectrum (LOF = ${lackOfFitPercent.toFixed(2)}%${durbinWatsonStatistic !== null ? `, DW = ${durbinWatsonStatistic.toFixed(2)}` : ""}) suggests an unmodeled absorbing interferent, Rayleigh/Mie scattering baseline, or pH/solvatochromic band shift.`,
    );
  }

  let auditStatus: ResidualAuditStatus = "pass";
  if (lackOfFitPercent > 10 || maxAbsResidualAu > 2.5 * residualOutlierThresholdAu) {
    auditStatus = "fail";
  } else if (
    outlierWavelengthsNm.length > 0 ||
    saturatedWavelengthsNm.length > 0 ||
    suspectedUnmodeledInterferent ||
    lackOfFitPercent > 3
  ) {
    auditStatus = "warning";
  }

  const residualAudit: ResidualSpectrumAuditResult = {
    netAbsorbancesAu,
    reconstructedAbsorbancesAu,
    unconstrainedReconstructedAbsorbancesAu,
    residualsAu,
    sseAu2,
    rmseAu,
    maeAu,
    meanResidualAu,
    standardErrorOfRegressionAu,
    maxAbsResidualAu,
    maxAbsResidualWavelengthNm: wavelengthsNm[maxAbsResidualIndex]!,
    maxAbsResidualIndex,
    lackOfFitPercent,
    rSquared,
    adjustedRSquared,
    durbinWatsonStatistic,
    outlierWavelengthsNm,
    saturatedWavelengthsNm,
    suspectedUnmodeledInterferent,
    auditStatus,
    wavelengthBreakdown,
    auditNotes,
  };

  // Assemble per-species summaries & global warnings
  let totalConcentrationM = 0;
  for (let j = 0; j < k; j += 1) {
    totalConcentrationM += Math.max(0, concentrationsM[j]!);
  }
  const moleFractions = concentrationsM.map((c) =>
    totalConcentrationM > 0 && c > 0 ? c / totalConcentrationM : 0,
  );
  const undilutedConcentrationsM = concentrationsM.map((c) => c * dilutionFactor);

  const speciesResults: SpeciesConcentrationSummary[] = Array.from(
    { length: k },
    (_, j) => {
      const cM = concentrationsM[j]!;
      const cUnconstrained = unconstrainedConcentrationsM[j]!;
      const seM = concentrationStdErrorsM[j]!;
      const rsePct =
        seM !== null && Math.abs(cM) > 1e-18 ? (100 * seM) / Math.abs(cM) : null;
      const molarMass = input.speciesMolarMassesGPerMol?.[j];
      const massConcentrationGPerL =
        molarMass !== undefined && molarMass !== null
          ? (() => {
              const mw = assertPositiveNumber(
                molarMass,
                `speciesMolarMassesGPerMol[${j}]`,
              );
              return cM * mw;
            })()
          : null;

      const componentSpectrumAu = Array.from(
        { length: m },
        (__, i) => designK[i]![j]! * cM,
      );

      return {
        index: j,
        name: speciesNames[j]!,
        concentrationM: cM,
        concentrationMm: cM * 1e3,
        concentrationUm: cM * 1e6,
        undilutedConcentrationM: undilutedConcentrationsM[j]!,
        unconstrainedConcentrationM: cUnconstrained,
        stdErrorM: seM,
        relativeStdErrorPercent: rsePct,
        moleFraction: moleFractions[j]!,
        massConcentrationGPerL,
        wasProjectedToZero: cUnconstrained < -1e-15 && cM === 0,
        varianceInflationFactor: varianceInflationFactors[j]!,
        componentSpectrumAu,
      };
    },
  );

  const warnings: string[] = [];
  if (collinearityWarning) {
    const condText = Number.isFinite(conditionNumber)
      ? conditionNumber.toFixed(1)
      : "Infinity";
    const pairText =
      mostCollinearPair !== null
        ? ` (strongest spectral overlap: "${mostCollinearPair[0]}" vs "${mostCollinearPair[1]}", cos = ${maxPairwiseCosineSimilarity.toFixed(4)})`
        : "";
    warnings.push(
      `Spectral collinearity detected [${severity}]: condition number kappa_2 = ${condText} >= ${collinearityThreshold}${pairText}.`,
    );
  }
  if (nonNegativityApplied) {
    const projectedNames = speciesNames.filter(
      (_, j) => unconstrainedConcentrationsM[j]! < -1e-15,
    );
    warnings.push(
      `Non-negativity projection (${nonNegativityMode.toUpperCase()}) constrained negative unconstrained concentration(s) for: ${projectedNames.join(", ")}.`,
    );
  }
  warnings.push(...auditNotes);

  return {
    speciesCount: k,
    wavelengthCount: m,
    degreesOfFreedom,
    pathlengthCm,
    dilutionFactor,
    solverMethod,
    nonNegativityMode,
    nonNegativityApplied,
    concentrationsM,
    undilutedConcentrationsM,
    unconstrainedConcentrationsM,
    concentrationStdErrorsM,
    moleFractions,
    totalConcentrationM,
    speciesResults,
    collinearityAudit,
    residualAudit,
    warnings,
  };
}
