/**
 * Deterministic Uniaxial Tensile & Compressive Stress-Strain Mechanical Curve Analyzer
 *
 * Implements continuum-mechanics & ASTM E8 / ISO 6892-1 / ASTM E9 / ASTM D638 procedures:
 * 1. Force-displacement to engineering stress-strain conversion (`convertForceDisplacementToEngineeringCurve`)
 * 2. Engineering <-> True (logarithmic/Hencky) stress-strain conversion (`convertEngineeringToTrue`)
 *    accounting for incompressible cross-sectional area shrinkage in tension and expansion in compression
 * 3. Automatic proportional-limit & noise-adaptive OLS detection of the initial Hookean linear elastic
 *    region for Young's modulus `E` (with optional ASTM E8 / D638 toe-region slack compensation)
 * 4. Parallel 0.2% (configurable) offset line segment-intersection solver for yield strength `sigma_y02`
 * 5. Ultimate strength (`UTS`), uniform elongation (Considère necking limit), elongation at break
 *    (total & elastic-unloaded permanent plastic elongation), modulus of resilience (`sigma_y^2 / (2E)`),
 *    composite trapezoidal toughness (`MJ/m³`), and Hollomon uniform plastic strain-hardening (`sigma = K * eps^n`).
 *
 * Dimensional identity: 1 MPa × 1 (mm/mm) = 10^6 N/m² = 10^6 J/m³ = 1 MJ/m³.
 */

export type LoadingMode = "tension" | "compression";

export type StressUnit = "MPa" | "GPa" | "kPa" | "Pa";

export type StrainUnit = "ratio" | "percent";

export type DuctilityClassification = "brittle" | "moderately_ductile" | "ductile";

/** Default ASTM E8 / ISO 6892-1 parallel plastic offset strain (0.2% = 0.002 mm/mm). */
export const DEFAULT_YIELD_OFFSET_STRAIN = 0.002;

/** Default proportional-limit plastic strain departure tolerance (0.0005% = 5 microstrain). */
export const DEFAULT_PROPORTIONAL_LIMIT_STRAIN_TOLERANCE = 5e-6;

export interface StressStrainPoint {
  /** Engineering strain (dimensionless mm/mm by default, or % when `strainUnit: "percent"`). */
  readonly strain: number;
  /** Engineering stress (MPa by default, or scaled according to `stressUnit`). */
  readonly stress: number;
}

export interface ForceDisplacementSample {
  /** Gauge elongation / crosshead displacement ΔL in mm. */
  readonly displacementMm: number;
  /** Applied uniaxial load F in Newtons (N). */
  readonly forceN: number;
}

export interface SpecimenGaugeGeometry {
  /** Initial gauge length L_0 in mm (> 0). */
  readonly gaugeLengthMm: number;
  /** Initial cross-sectional area A_0 in mm² (> 0). Note: 1 N / 1 mm² = 1 MPa. */
  readonly crossSectionAreaMm2: number;
}

export interface TrueStressStrainConversion {
  /** Positive true (Hencky) strain magnitude in mm/mm: ln(1 + e) in tension, -ln(1 - e) in compression. */
  readonly trueStrain: number;
  /** Positive true stress magnitude in MPa: sigma * (1 + e) in tension, sigma * (1 - e) in compression. */
  readonly trueStressMPa: number;
  /** Signed true strain ln(L / L_0) (+ in tension, - in compression). */
  readonly signedTrueStrain: number;
  /** Signed true stress in MPa (+ in tension, - in compression). */
  readonly signedTrueStressMPa: number;
}

export interface TrueStressStrainPoint {
  readonly index: number;
  /** Positive working engineering strain magnitude (mm/mm). */
  readonly engineeringStrain: number;
  /** Positive working engineering strain in percent (%). */
  readonly engineeringStrainPercent: number;
  /** Positive working engineering stress magnitude (MPa). */
  readonly engineeringStressMPa: number;
  /** Positive true (logarithmic / Hencky) strain magnitude (mm/mm). */
  readonly trueStrain: number;
  /** Positive true stress magnitude (MPa). */
  readonly trueStressMPa: number;
  /** Signed engineering strain (+ in tension, - in compression). */
  readonly signedEngineeringStrain: number;
  /** Signed engineering stress in MPa (+ in tension, - in compression). */
  readonly signedEngineeringStressMPa: number;
  /** Signed true strain ln(L / L_0) (+ in tension, - in compression). */
  readonly signedTrueStrain: number;
  /** Signed true stress in MPa (+ in tension, - in compression). */
  readonly signedTrueStressMPa: number;
  /**
   * Indicates whether constant-volume uniform gauge deformation A = A_0 * L_0 / L holds:
   * `true` up to UTS (pre-necking) in tension, and `true` throughout uniform compression.
   */
  readonly isUniformDeformationValid: boolean;
}

export interface ElasticRegionFit {
  /** Young's modulus E in MPa. */
  readonly youngsModulusMPa: number;
  /** Young's modulus E in GPa (E_MPa / 1000). */
  readonly youngsModulusGPa: number;
  /** OLS standard error of Young's modulus in MPa (`undefined` when df = 0). */
  readonly youngsModulusStdErrMPa: number | undefined;
  /** Fitted stress intercept a_E in MPa for sigma = a_E + E * strain. */
  readonly interceptMPa: number;
  /** Zero-stress strain intercept (-a_E / E) in mm/mm. */
  readonly zeroStressStrainIntercept: number;
  /** Coefficient of determination R² in [0, 1] over the elastic window. */
  readonly rSquared: number;
  /** Root-mean-square stress residual in MPa over the elastic window. */
  readonly rmseStressMPa: number;
  /** Start index (inclusive) of the linear elastic region in `curve`. */
  readonly startIndex: number;
  /** End index (inclusive) of the linear elastic region in `curve`. */
  readonly endIndex: number;
  /** Number of points used to regress Young's modulus E. */
  readonly pointCount: number;
  /** Engineering strain (mm/mm) at `endIndex` (detected proportional limit). */
  readonly proportionalLimitStrain: number;
  /** Engineering stress (MPa) at `endIndex` (detected proportional limit). */
  readonly proportionalLimitStressMPa: number;
  /** Method used to select the elastic fit region. */
  readonly detectionMethod: "auto" | "manual_range" | "toe_compensated_auto";
}

export interface OffsetYieldResult {
  /** Parallel plastic strain offset in mm/mm (default: 0.002). */
  readonly offsetStrain: number;
  /** Parallel plastic strain offset in % (default: 0.2). */
  readonly offsetStrainPercent: number;
  /** Engineering offset yield strength (e.g. sigma_y0.2 / R_p0.2) in MPa. */
  readonly yieldStrengthMPa: number;
  /** Total engineering strain (mm/mm) at the offset yield intersection. */
  readonly yieldStrain: number;
  /** Total engineering strain (%) at the offset yield intersection. */
  readonly yieldStrainPercent: number;
  /** True yield stress (MPa) converted at the offset yield point. */
  readonly trueYieldStrengthMPa: number;
  /** True yield strain (mm/mm) converted at the offset yield point. */
  readonly trueYieldStrain: number;
  /** Curve segment index `i` where intersection occurred on `[i, i + 1]`. */
  readonly segmentIndex: number;
}

export interface HollomonHardeningFit {
  /** Hollomon strain-hardening exponent n in sigma_true = K * epsilon_true^n. */
  readonly strainHardeningExponentN: number;
  /** Hollomon strength coefficient K in MPa. */
  readonly strengthCoefficientKMPa: number;
  /** R² of linearized log-log regression over uniform plastic points (yield < strain <= UTS). */
  readonly rSquared: number;
  /** Number of uniform plastic points included in the regression. */
  readonly pointCount: number;
}

export interface StressStrainAnalysisOptions {
  /**
   * Uniaxial test mode:
   * - `"auto"` (default): selects `"compression"` when non-zero input strains & stresses are negative, else `"tension"`.
   * - `"tension"`: uniaxial tensile loading (A shrinks as L elongates).
   * - `"compression"`: uniaxial compressive loading (A expands as L shortens; accepts positive magnitudes or negative signed inputs).
   */
  readonly mode?: LoadingMode | "auto";
  /** Unit of input `stress` values (default: `"MPa"`). */
  readonly stressUnit?: StressUnit;
  /** Unit of input `strain` values (`"ratio"` for mm/mm, `"percent"` for %, default: `"ratio"`). */
  readonly strainUnit?: StrainUnit;
  /** Parallel plastic offset strain in dimensionless mm/mm (default: `0.002` for 0.2% offset). */
  readonly yieldOffsetStrain?: number;
  /** Optional explicit `[minStrain, maxStrain]` bounds (in dimensionless mm/mm) for Young's modulus regression. */
  readonly elasticStrainRange?: readonly [number, number];
  /** Maximum plastic strain departure (mm/mm) permitted at the proportional limit during auto-detection (default: `5e-6`). */
  readonly proportionalLimitStrainTolerance?: number;
  /** Constrain the elastic regression line through the origin `sigma = E * strain` (default: `false`). */
  readonly anchorElasticFitAtOrigin?: boolean;
  /** Apply ASTM E8 / D638 Annex A1 toe-region slack compensation prior to yield & elongation analysis (default: `false`). */
  readonly compensateToeRegion?: boolean;
}

export interface StressStrainAnalysisResult {
  /** Resolved uniaxial loading mode (`"tension"` or `"compression"`). */
  readonly mode: LoadingMode;
  /** Young's modulus E in MPa. */
  readonly youngsModulusMPa: number;
  /** Young's modulus E in GPa. */
  readonly youngsModulusGPa: number;
  /** Detailed linear-elastic regression summary and proportional-limit indices. */
  readonly elasticRegion: ElasticRegionFit;
  /** Plastic offset strain used for yield intersection (default: `0.002`). */
  readonly yieldOffsetStrain: number;
  /** Whether the stress-strain curve crossed the parallel offset yield line prior to fracture. */
  readonly hasYieldPoint: boolean;
  /** Engineering offset yield strength `sigma_y02` in MPa (`null` if brittle fracture precedes offset crossing). */
  readonly yieldStrength02MPa: number | null;
  /** Total engineering strain (mm/mm) at `sigma_y02` (`null` if no crossing). */
  readonly yieldStrain02: number | null;
  /** Total engineering strain (%) at `sigma_y02` (`null` if no crossing). */
  readonly yieldStrain02Percent: number | null;
  /** Full offset yield intersection details (`null` if no crossing). */
  readonly offsetYield: OffsetYieldResult | null;
  /** Ultimate Tensile Strength (or peak compressive engineering strength) in MPa. */
  readonly utsMPa: number;
  /** Index of the UTS / peak stress point in `curve`. */
  readonly utsIndex: number;
  /** Uniform engineering strain (mm/mm) at `utsMPa` (necking onset in tension). */
  readonly uniformElongation: number;
  /** Uniform engineering strain (%) at `utsMPa`. */
  readonly uniformElongationPercent: number;
  /** True stress (MPa) evaluated at `utsMPa`. */
  readonly trueUtsMPa: number;
  /** True strain (mm/mm) evaluated at `utsMPa`. */
  readonly trueUniformStrain: number;
  /** Engineering stress (MPa) at the final break/termination point. */
  readonly fractureStressMPa: number;
  /** Total engineering strain (mm/mm) at break (final curve point). */
  readonly elongationAtBreak: number;
  /** Total engineering strain (%) at break. */
  readonly elongationAtBreakPercent: number;
  /** Elastic-recovery-corrected permanent plastic strain at break `max(0, e_break - sigma_break / E)` (mm/mm). */
  readonly plasticElongationAtBreak: number;
  /** Elastic-recovery-corrected permanent plastic elongation at break (%). */
  readonly plasticElongationAtBreakPercent: number;
  /**
   * Modulus of resilience `U_r` in MJ/m³ (`sigma_y02² / (2E)` when offset yield is reached,
   * or proportional-limit elastic energy density `sigma_prop² / (2E)` for purely brittle fracture).
   */
  readonly modulusOfResilienceMJPerM3: number;
  /** Elastic strain energy density `sigma_prop² / (2E)` up to the proportional limit in MJ/m³. */
  readonly proportionalResilienceMJPerM3: number;
  /** Total modulus of toughness `U_T` integrated via composite trapezoidal rule across engineering curve in MJ/m³. */
  readonly toughnessMJPerM3: number;
  /** Pre-necking engineering toughness integrated from start up to `utsIndex` in MJ/m³. */
  readonly uniformToughnessMJPerM3: number;
  /** Pre-necking true stress-strain work per unit volume integrated up to `utsIndex` in MJ/m³. */
  readonly trueToughnessPreNeckingMJPerM3: number;
  /** Toe-region slack strain offset (mm/mm) subtracted when `compensateToeRegion: true` (`0` otherwise). */
  readonly toeSlackStrainOffset: number;
  /** Materials ductility regime (`"brittle"` < 1% plastic strain or no yield, `"moderately_ductile"` 1..5%, `"ductile"` >= 5%). */
  readonly ductilityClassification: DuctilityClassification;
  /** Hollomon power-law hardening fit `sigma_true = K * eps_true^n` over uniform plastic regime (`null` if < 3 points). */
  readonly hollomonHardening: HollomonHardeningFit | null;
  /** Point-by-point engineering and true stress-strain series. */
  readonly curve: readonly TrueStressStrainPoint[];
}

function stressScaleToMPa(unit: StressUnit): number {
  switch (unit) {
    case "MPa":
      return 1;
    case "GPa":
      return 1e3;
    case "kPa":
      return 1e-3;
    case "Pa":
      return 1e-6;
  }
}

function strainScaleToRatio(unit: StrainUnit): number {
  switch (unit) {
    case "ratio":
      return 1;
    case "percent":
      return 0.01;
  }
}

/**
 * Converts raw uniaxial testing machine `(displacementMm, forceN)` records into engineering
 * `(strain, stress)` in `(mm/mm, MPa)` using `strain = ΔL / L_0` and `stress = F / A_0`.
 */
export function convertForceDisplacementToEngineeringCurve(
  samples: ReadonlyArray<ForceDisplacementSample>,
  geometry: SpecimenGaugeGeometry,
): StressStrainPoint[] {
  if (!Array.isArray(samples) || samples.length < 2) {
    throw new RangeError("At least 2 force-displacement samples are required.");
  }
  if (!Number.isFinite(geometry.gaugeLengthMm) || !(geometry.gaugeLengthMm > 0)) {
    throw new RangeError(
      `gaugeLengthMm (${geometry.gaugeLengthMm}) must be a finite positive number (> 0 mm).`,
    );
  }
  if (!Number.isFinite(geometry.crossSectionAreaMm2) || !(geometry.crossSectionAreaMm2 > 0)) {
    throw new RangeError(
      `crossSectionAreaMm2 (${geometry.crossSectionAreaMm2}) must be a finite positive number (> 0 mm²).`,
    );
  }

  return samples.map((sample, index) => {
    if (!Number.isFinite(sample.displacementMm) || !Number.isFinite(sample.forceN)) {
      throw new RangeError(
        `Force-displacement sample at index ${index} must have finite displacementMm and forceN.`,
      );
    }
    return {
      strain: sample.displacementMm / geometry.gaugeLengthMm,
      stress: sample.forceN / geometry.crossSectionAreaMm2,
    };
  });
}

/**
 * Converts an engineering `(strain, stressMPa)` state into true (logarithmic/Hencky) strain and true stress
 * under constant-volume deformation (`A * L = A_0 * L_0`):
 * - Tension (`L / L_0 = 1 + e`):
 *     `eps_true = ln(1 + e)`, `sigma_true = sigma_eng * (1 + e)`
 * - Compression (`L / L_0 = 1 - e_c`, accepting either positive compressive magnitude `e_c in [0, 1)`
 *   or signed negative strain `e = -e_c in (-1, 0]`):
 *     `eps_true_mag = -ln(1 - e_c)`, `sigma_true_mag = sigma_c * (1 - e_c)`
 */
export function convertEngineeringToTrue(
  engineeringStrain: number,
  engineeringStressMPa: number,
  mode: LoadingMode = "tension",
): TrueStressStrainConversion {
  if (!Number.isFinite(engineeringStrain) || !Number.isFinite(engineeringStressMPa)) {
    throw new RangeError("Engineering strain and engineering stress must be finite numbers.");
  }

  if (mode === "tension") {
    if (engineeringStrain <= -1) {
      throw new RangeError(
        `Tensile engineering strain (${engineeringStrain}) must be strictly greater than -1 (L > 0).`,
      );
    }
    const trueStrain = Math.log1p(engineeringStrain);
    const trueStressMPa = engineeringStressMPa * (1 + engineeringStrain);
    return {
      trueStrain,
      trueStressMPa,
      signedTrueStrain: trueStrain,
      signedTrueStressMPa: trueStressMPa,
    };
  }

  // Compression mode: accept either positive compressive magnitudes (e_c >= 0, sigma_c >= 0)
  // or negative signed values (e_signed <= 0, sigma_signed <= 0).
  const compressiveStrainMag =
    engineeringStrain < 0 ? -engineeringStrain : engineeringStrain;
  const compressiveStressMag =
    engineeringStressMPa < 0 ? -engineeringStressMPa : engineeringStressMPa;

  if (compressiveStrainMag >= 1) {
    throw new RangeError(
      `Compressive engineering strain magnitude (${compressiveStrainMag}) must be < 1 (specimen length L > 0).`,
    );
  }

  const signedTrueStrain = Math.log1p(-compressiveStrainMag);
  const trueStrain = -signedTrueStrain === 0 ? 0 : -signedTrueStrain;
  const trueStressMPa = compressiveStressMag * (1 - compressiveStrainMag);
  const signedTrueStressMPa = trueStressMPa === 0 ? 0 : -trueStressMPa;

  return {
    trueStrain,
    trueStressMPa,
    signedTrueStrain,
    signedTrueStressMPa,
  };
}

/**
 * Integrates engineering toughness `U_T = ∫ sigma_eng d(eps_eng)` via the composite trapezoidal rule.
 * When `strain` is dimensionless (`mm/mm`) and `stress` is in `MPa`, the result is in `MJ/m³`.
 */
export function computeTrapezoidalToughnessMJPerM3(
  points: ReadonlyArray<StressStrainPoint>,
): number {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError("At least 2 stress-strain points are required for trapezoidal integration.");
  }
  let area = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    if (
      !Number.isFinite(p0.strain) ||
      !Number.isFinite(p0.stress) ||
      !Number.isFinite(p1.strain) ||
      !Number.isFinite(p1.stress)
    ) {
      throw new RangeError("All stress-strain points must contain finite numbers.");
    }
    const dStrain = p1.strain - p0.strain;
    if (dStrain < -1e-12) {
      throw new RangeError(
        `Strain values must be monotonically non-decreasing (index ${i} -> ${i + 1}: ${p0.strain} -> ${p1.strain}).`,
      );
    }
    if (dStrain > 0) {
      area += 0.5 * (p0.stress + p1.stress) * dStrain;
    }
  }
  return area;
}

interface OlsWindowSummary {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly pointCount: number;
  readonly slope: number;
  readonly slopeStdErr: number | undefined;
  readonly intercept: number;
  readonly rSquared: number;
  readonly rmseStress: number;
}

function fitLinearWindow(
  points: ReadonlyArray<StressStrainPoint>,
  startIndex: number,
  endIndex: number,
  anchorOrigin: boolean,
): OlsWindowSummary {
  const count = endIndex - startIndex + 1;
  if (count < 2) {
    throw new RangeError("At least 2 points are required for linear elastic regression.");
  }

  if (anchorOrigin) {
    let sumXX = 0;
    let sumXY = 0;
    let sumY = 0;
    for (let i = startIndex; i <= endIndex; i += 1) {
      const x = points[i]!.strain;
      const y = points[i]!.stress;
      sumXX += x * x;
      sumXY += x * y;
      sumY += y;
    }
    if (!(sumXX > 1e-30)) {
      throw new RangeError("Elastic region points must span a positive non-zero strain range.");
    }
    const slope = sumXY / sumXX;
    const meanY = sumY / count;
    let rss = 0;
    let tss = 0;
    for (let i = startIndex; i <= endIndex; i += 1) {
      const x = points[i]!.strain;
      const y = points[i]!.stress;
      const residual = y - slope * x;
      rss += residual * residual;
      const dy = y - meanY;
      tss += dy * dy;
    }
    const df = count - 1;
    const rmseStress = df > 0 ? Math.sqrt(rss / df) : 0;
    const slopeStdErr = df > 0 ? Math.sqrt(rss / df / sumXX) : undefined;
    const rSquared =
      tss <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / tss));
    return {
      startIndex,
      endIndex,
      pointCount: count,
      slope,
      slopeStdErr,
      intercept: 0,
      rSquared,
      rmseStress,
    };
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = startIndex; i <= endIndex; i += 1) {
    sumX += points[i]!.strain;
    sumY += points[i]!.stress;
  }
  const meanX = sumX / count;
  const meanY = sumY / count;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = startIndex; i <= endIndex; i += 1) {
    const dx = points[i]!.strain - meanX;
    const dy = points[i]!.stress - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (!(sxx > 1e-30)) {
    throw new RangeError("Elastic region points must contain at least two distinct strain values.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let rss = 0;
  for (let i = startIndex; i <= endIndex; i += 1) {
    const yHat = intercept + slope * points[i]!.strain;
    const residual = points[i]!.stress - yHat;
    rss += residual * residual;
  }

  const df = count - 2;
  const rmseStress = df > 0 ? Math.sqrt(rss / df) : 0;
  const slopeStdErr = df > 0 ? Math.sqrt(rss / df / sxx) : undefined;
  const rSquared =
    syy <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / syy));

  return {
    startIndex,
    endIndex,
    pointCount: count,
    slope,
    slopeStdErr,
    intercept,
    rSquared,
    rmseStress,
  };
}

function findPeakStressIndex(points: ReadonlyArray<StressStrainPoint>): number {
  let peakIdx = 0;
  let peakStress = -Infinity;
  for (let i = 0; i < points.length; i += 1) {
    if (points[i]!.stress > peakStress) {
      peakStress = points[i]!.stress;
      peakIdx = i;
    }
  }
  return peakIdx;
}

/**
 * Auto-detects the initial Hookean linear elastic window `[0 .. endIndex]` up to `peakIndex`.
 * Combines high-R² linear prefix seeding (scaled to the linear regime span so large post-yield
 * strain hardening never biases the seed) with sequential proportional-limit departure testing
 * and 1-step noise-spike lookahead.
 */
function autoDetectInitialElasticWindow(
  points: ReadonlyArray<StressStrainPoint>,
  peakIndex: number,
  propStrainTol: number,
  anchorOrigin: boolean,
): OlsWindowSummary {
  if (peakIndex < 1) {
    throw new RangeError(
      "Stress-strain curve must exhibit positive stress rise after the initial point to determine Young's modulus.",
    );
  }

  if (peakIndex === 1) {
    return fitLinearWindow(points, 0, 1, anchorOrigin);
  }

  const prefixFits: OlsWindowSummary[] = [];
  for (let k = 1; k <= peakIndex; k += 1) {
    if (points[k]!.strain > points[0]!.strain + 1e-15) {
      prefixFits.push(fitLinearWindow(points, 0, k, anchorOrigin));
    }
  }

  if (prefixFits.length === 0) {
    throw new RangeError("No positive strain increment found prior to peak stress.");
  }

  const twoPointFit = prefixFits[0]!;
  const multiPointFits = prefixFits.filter((f) => f.pointCount >= 3 && f.slope > 0);

  if (multiPointFits.length === 0) {
    return twoPointFit;
  }

  let bestMultiR2 = -Infinity;
  for (const fit of multiPointFits) {
    if (fit.rSquared > bestMultiR2) {
      bestMultiR2 = fit.rSquared;
    }
  }

  // Coarse 2-point elastic segment followed immediately by plastic yielding at index 2
  if (
    bestMultiR2 < 0.96 &&
    twoPointFit.slope > 0 &&
    twoPointFit.slope > 1.15 * multiPointFits[0]!.slope
  ) {
    return twoPointFit;
  }

  const r2Threshold = Math.max(0.95, Math.min(0.995, bestMultiR2 - 0.004));
  const linearCandidates = multiPointFits.filter((f) => f.rSquared >= r2Threshold);

  if (linearCandidates.length === 0) {
    // Fallback to highest-R² positive-slope prefix
    let bestFit = multiPointFits[0]!;
    for (const fit of multiPointFits) {
      if (fit.rSquared > bestFit.rSquared) {
        bestFit = fit;
      }
    }
    return bestFit;
  }

  const baseStress = points[0]!.stress;
  let maxCandidateStressSpan = 0;
  for (const cand of linearCandidates) {
    const span = points[cand.endIndex]!.stress - baseStress;
    if (span > maxCandidateStressSpan) {
      maxCandidateStressSpan = span;
    }
  }

  // Pick an early seed inside the linear plateau (>= 20% of linear-regime stress span)
  // so smooth Ramberg-Osgood yield knees have not yet depressed the tangent modulus,
  // while noisy curves have enough span to stabilize RMSE.
  const targetSeedSpan = 0.2 * maxCandidateStressSpan;
  let seedFit = linearCandidates[0]!;
  for (const cand of linearCandidates) {
    const span = points[cand.endIndex]!.stress - baseStress;
    if (span >= targetSeedSpan) {
      seedFit = cand;
      break;
    }
  }

  let currentFit = seedFit;
  const seedSlope = seedFit.slope;
  let seedMeanStrain = 0;
  for (let i = seedFit.startIndex; i <= seedFit.endIndex; i += 1) {
    seedMeanStrain += points[i]!.strain;
  }
  seedMeanStrain /= seedFit.pointCount;

  for (let nextIdx = seedFit.endIndex + 1; nextIdx <= peakIndex; nextIdx += 1) {
    const pt = points[nextIdx]!;
    const predictedStress = currentFit.intercept + currentFit.slope * pt.strain;
    const plasticDepartureStrain = (predictedStress - pt.stress) / currentFit.slope;
    const noiseStrainTol =
      currentFit.pointCount >= 4 ? (3.5 * currentFit.rmseStress) / currentFit.slope : 0;
    const effectiveTol = Math.max(propStrainTol, noiseStrainTol);

    // Cumulative plastic strain departure relative to initial Hookean seed (prevents smooth
    // Ramberg-Osgood knees from slowly dragging the moving OLS slope downward).
    const seedPredictedStress = seedFit.intercept + seedSlope * pt.strain;
    const seedPlasticDeparture = (seedPredictedStress - pt.stress) / seedSlope;
    const seedExtrapolationStrainTol =
      seedFit.slopeStdErr !== undefined
        ? (3.0 * seedFit.slopeStdErr * Math.abs(pt.strain - seedMeanStrain)) / seedSlope
        : 0;
    const effectiveSeedTol = Math.max(propStrainTol, noiseStrainTol, seedExtrapolationStrainTol);

    const candidateNextFit = fitLinearWindow(points, 0, nextIdx, anchorOrigin);
    const slopeDropFraction = (seedSlope - candidateNextFit.slope) / seedSlope;
    const allowedSlopeDrop =
      seedFit.slopeStdErr !== undefined
        ? Math.max(0.001, (3.0 * seedFit.slopeStdErr) / seedSlope)
        : 0.001;

    const withinBounds =
      plasticDepartureStrain <= effectiveTol &&
      seedPlasticDeparture <= effectiveSeedTol &&
      Math.abs(plasticDepartureStrain) <= Math.max(3 * propStrainTol, 1.25 * effectiveTol) &&
      slopeDropFraction <= allowedSlopeDrop;

    if (withinBounds) {
      currentFit = candidateNextFit;
      continue;
    }

    // 1-point lookahead to avoid terminating early on an isolated experimental noise spike
    if (nextIdx + 1 <= peakIndex) {
      const lookaheadPt = points[nextIdx + 1]!;
      const lookaheadPred = currentFit.intercept + currentFit.slope * lookaheadPt.strain;
      const lookaheadDep = (lookaheadPred - lookaheadPt.stress) / currentFit.slope;
      const lookaheadSeedDep =
        (seedFit.intercept + seedSlope * lookaheadPt.strain - lookaheadPt.stress) / seedSlope;
      const lookaheadFit = fitLinearWindow(points, 0, nextIdx + 1, anchorOrigin);
      const lookaheadDrop = (seedSlope - lookaheadFit.slope) / seedSlope;

      if (
        Math.abs(lookaheadDep) <= effectiveTol &&
        lookaheadSeedDep <= effectiveSeedTol &&
        lookaheadFit.rSquared >= r2Threshold &&
        lookaheadDrop <= allowedSlopeDrop
      ) {
        currentFit = lookaheadFit;
        nextIdx += 1;
        continue;
      }
    }

    break;
  }

  return currentFit;
}

/**
 * ASTM E8 / D638 Annex A1 toe-region detector & slack compensator.
 * Locates the steepest high-linearity Hookean window prior to peak stress; if initial low-stiffness
 * slack produces a positive zero-stress intercept `e_toe = -a_E / E > 0`, shifts the strain axis
 * by `-e_toe` and anchors the corrected Hookean start to `(0, 0)`.
 */
function applyToeRegionCompensation(
  points: ReadonlyArray<StressStrainPoint>,
  peakIndex: number,
  propStrainTol: number,
): {
  readonly compensatedPoints: StressStrainPoint[];
  readonly toeSlackStrainOffset: number;
  readonly wasCompensated: boolean;
} {
  if (peakIndex < 4) {
    return { compensatedPoints: [...points], toeSlackStrainOffset: 0, wasCompensated: false };
  }

  const winSize = Math.max(3, Math.min(6, Math.floor((peakIndex + 1) / 3)));
  let bestWindow: OlsWindowSummary | undefined;

  for (let start = 0; start <= peakIndex - winSize + 1; start += 1) {
    const end = start + winSize - 1;
    if (points[end]!.strain <= points[start]!.strain + 1e-15) {
      continue;
    }
    const fit = fitLinearWindow(points, start, end, false);
    if (fit.slope > 0 && fit.rSquared >= 0.99) {
      if (bestWindow === undefined || fit.slope > bestWindow.slope) {
        bestWindow = fit;
      }
    }
  }

  if (bestWindow === undefined || bestWindow.startIndex === 0) {
    return { compensatedPoints: [...points], toeSlackStrainOffset: 0, wasCompensated: false };
  }

  // Expand best Hookean window backward and forward within proportional-limit tolerance
  let startIdx = bestWindow.startIndex;
  let endIdx = bestWindow.endIndex;
  let fit = bestWindow;

  while (startIdx > 0) {
    const prevPt = points[startIdx - 1]!;
    const pred = fit.intercept + fit.slope * prevPt.strain;
    const dep = Math.abs(pred - prevPt.stress) / fit.slope;
    const noiseTol = fit.pointCount >= 4 ? (3.5 * fit.rmseStress) / fit.slope : 0;
    if (dep <= Math.max(propStrainTol, noiseTol)) {
      startIdx -= 1;
      fit = fitLinearWindow(points, startIdx, endIdx, false);
    } else {
      break;
    }
  }

  while (endIdx < peakIndex) {
    const nextPt = points[endIdx + 1]!;
    const pred = fit.intercept + fit.slope * nextPt.strain;
    const dep = (pred - nextPt.stress) / fit.slope;
    const noiseTol = fit.pointCount >= 4 ? (3.5 * fit.rmseStress) / fit.slope : 0;
    if (dep <= Math.max(propStrainTol, noiseTol) && Math.abs(dep) <= Math.max(3 * propStrainTol, 1.5 * noiseTol)) {
      endIdx += 1;
      fit = fitLinearWindow(points, startIdx, endIdx, false);
    } else {
      break;
    }
  }

  const toeIntercept = -fit.intercept / fit.slope;
  if (!(toeIntercept > propStrainTol) || startIdx === 0) {
    return { compensatedPoints: [...points], toeSlackStrainOffset: 0, wasCompensated: false };
  }

  // Per ASTM D638 Annex A1: replace slack artifact prior to Hookean startIdx with (0, 0) at B = toeIntercept
  const compensated: StressStrainPoint[] = [{ strain: 0, stress: 0 }];
  for (let i = startIdx; i < points.length; i += 1) {
    const shiftedStrain = points[i]!.strain - toeIntercept;
    if (shiftedStrain > 0) {
      compensated.push({
        strain: shiftedStrain,
        stress: points[i]!.stress,
      });
    }
  }

  if (compensated.length < 3) {
    return { compensatedPoints: [...points], toeSlackStrainOffset: 0, wasCompensated: false };
  }

  return {
    compensatedPoints: compensated,
    toeSlackStrainOffset: toeIntercept,
    wasCompensated: true,
  };
}

/**
 * Intersects the parallel offset line `sigma_offset(e) = a_E + E * (e - offsetStrain)`
 * with the piecewise-linear engineering stress-strain curve.
 */
function findParallelOffsetYield(
  points: ReadonlyArray<StressStrainPoint>,
  elasticSlopeMPa: number,
  elasticInterceptMPa: number,
  offsetStrain: number,
  mode: LoadingMode,
): OffsetYieldResult | null {
  const diffAt = (pt: StressStrainPoint): number =>
    pt.stress - (elasticInterceptMPa + elasticSlopeMPa * (pt.strain - offsetStrain));

  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const d0 = diffAt(p0);
    const d1 = diffAt(p1);

    // Crossing from curve >= offset line (d0 >= 0) to curve <= offset line (d1 <= 0)
    if (d0 >= 0 && d1 <= 0 && d0 - d1 > 0) {
      const t = d0 / (d0 - d1);
      const yieldStrain = p0.strain + t * (p1.strain - p0.strain);
      const yieldStrengthMPa = p0.stress + t * (p1.stress - p0.stress);
      const trueYield = convertEngineeringToTrue(yieldStrain, yieldStrengthMPa, mode);

      return {
        offsetStrain,
        offsetStrainPercent: offsetStrain * 100,
        yieldStrengthMPa,
        yieldStrain,
        yieldStrainPercent: yieldStrain * 100,
        trueYieldStrengthMPa: trueYield.trueStressMPa,
        trueYieldStrain: trueYield.trueStrain,
        segmentIndex: i,
      };
    }
  }

  return null;
}

/**
 * Fits Hollomon power-law strain hardening `sigma_true = K * eps_true^n`
 * over the continuous uniform plastic work-hardening regime (`yieldStrain < e <= uniformElongation`),
 * excluding any flat/discontinuous Lüders yield-point elongation plateau per ASTM E646.
 */
function fitHollomonUniformHardening(
  curve: ReadonlyArray<TrueStressStrainPoint>,
  minPlasticEngineeringStrain: number,
  utsIndex: number,
): HollomonHardeningFit | null {
  // Walk backward from utsIndex across the continuous positive engineering work-hardening branch
  // so discontinuous yield drops / flat Lüders plateaus before homogeneous hardening are excluded.
  let hardeningStartIdx = utsIndex;
  while (hardeningStartIdx > 0) {
    const prev = curve[hardeningStartIdx - 1]!;
    const curr = curve[hardeningStartIdx]!;
    if (prev.engineeringStrain <= minPlasticEngineeringStrain + 1e-9) {
      break;
    }
    if (curr.engineeringStressMPa <= prev.engineeringStressMPa + 1e-9) {
      // Reached end of a flat Lüders plateau or yield drop; homogeneous hardening starts after `curr`
      hardeningStartIdx += 1;
      break;
    }
    hardeningStartIdx -= 1;
  }

  const logStrains: number[] = [];
  const logStresses: number[] = [];

  for (let i = hardeningStartIdx; i <= utsIndex; i += 1) {
    const pt = curve[i]!;
    if (
      pt.engineeringStrain > minPlasticEngineeringStrain + 1e-9 &&
      pt.trueStrain > 0 &&
      pt.trueStressMPa > 0
    ) {
      logStrains.push(Math.log(pt.trueStrain));
      logStresses.push(Math.log(pt.trueStressMPa));
    }
  }

  const nPts = logStrains.length;
  if (nPts < 3) {
    return null;
  }

  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < nPts; i += 1) {
    meanX += logStrains[i]!;
    meanY += logStresses[i]!;
  }
  meanX /= nPts;
  meanY /= nPts;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < nPts; i += 1) {
    const dx = logStrains[i]! - meanX;
    const dy = logStresses[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (!(sxx > 1e-24)) {
    return null;
  }

  const exponentN = sxy / sxx;
  if (!(exponentN > 0) || !Number.isFinite(exponentN)) {
    return null;
  }

  const lnK = meanY - exponentN * meanX;
  const strengthCoefficientKMPa = Math.exp(lnK);

  let rss = 0;
  for (let i = 0; i < nPts; i += 1) {
    const residual = logStresses[i]! - (lnK + exponentN * logStrains[i]!);
    rss += residual * residual;
  }
  const rSquared =
    syy <= 0 ? 1 : Math.min(1, Math.max(0, 1 - rss / syy));

  return {
    strainHardeningExponentN: exponentN,
    strengthCoefficientKMPa,
    rSquared,
    pointCount: nPts,
  };
}

/**
 * Full uniaxial tensile / compressive stress-strain curve analyzer:
 * - Resolves loading mode & unit scaling (`MPa`, `mm/mm`)
 * - Converts engineering curve to true stress / true strain
 * - Auto-detects (or fits manual range) initial linear elastic region for Young's modulus `E`
 * - Solves 0.2% (configurable) parallel offset yield intersection `sigma_y02`
 * - Locates `UTS`, uniform elongation, elongation at break, modulus of resilience,
 *   trapezoidal toughness (`MJ/m³`), and Hollomon strain-hardening parameters.
 */
export function analyzeStressStrainCurve(
  rawPoints: ReadonlyArray<StressStrainPoint>,
  options?: StressStrainAnalysisOptions,
): StressStrainAnalysisResult {
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) {
    throw new RangeError(
      `At least 2 stress-strain data points are required (received ${Array.isArray(rawPoints) ? rawPoints.length : 0}).`,
    );
  }

  const stressScale = stressScaleToMPa(options?.stressUnit ?? "MPa");
  const strainScale = strainScaleToRatio(options?.strainUnit ?? "ratio");
  const yieldOffsetStrain = options?.yieldOffsetStrain ?? DEFAULT_YIELD_OFFSET_STRAIN;
  if (!Number.isFinite(yieldOffsetStrain) || !(yieldOffsetStrain > 0) || yieldOffsetStrain >= 1) {
    throw new RangeError(
      `yieldOffsetStrain (${yieldOffsetStrain}) must be a finite number in (0, 1).`,
    );
  }

  const propStrainTol =
    options?.proportionalLimitStrainTolerance ?? DEFAULT_PROPORTIONAL_LIMIT_STRAIN_TOLERANCE;
  if (!Number.isFinite(propStrainTol) || !(propStrainTol > 0)) {
    throw new RangeError(
      `proportionalLimitStrainTolerance (${propStrainTol}) must be a finite positive number.`,
    );
  }

  const scaledInput = rawPoints.map((pt, idx) => {
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${idx} must be an object with { strain, stress }.`);
    }
    if (!Number.isFinite(pt.strain) || !Number.isFinite(pt.stress)) {
      throw new RangeError(
        `Point at index ${idx} contains non-finite strain (${pt.strain}) or stress (${pt.stress}).`,
      );
    }
    return {
      strain: pt.strain * strainScale,
      stress: pt.stress * stressScale,
    };
  });

  // Resolve loading mode ("tension" vs "compression") and detect negative-signed compression curves
  const requestedMode = options?.mode ?? "auto";
  const hasNegativeNonZeroStrain = scaledInput.some((p) => p.strain < -1e-12);
  const hasPositiveNonZeroStrain = scaledInput.some((p) => p.strain > 1e-12);
  const hasNegativeNonZeroStress = scaledInput.some((p) => p.stress < -1e-9);
  const hasPositiveNonZeroStress = scaledInput.some((p) => p.stress > 1e-9);

  let resolvedMode: LoadingMode;
  let flipNegativeCompressionSign = false;

  if (requestedMode === "auto") {
    if (
      hasNegativeNonZeroStrain &&
      !hasPositiveNonZeroStrain &&
      hasNegativeNonZeroStress &&
      !hasPositiveNonZeroStress
    ) {
      resolvedMode = "compression";
      flipNegativeCompressionSign = true;
    } else {
      resolvedMode = "tension";
    }
  } else if (requestedMode === "compression") {
    resolvedMode = "compression";
    if (hasNegativeNonZeroStrain && !hasPositiveNonZeroStrain) {
      flipNegativeCompressionSign = true;
    }
  } else {
    resolvedMode = "tension";
  }

  // Normalize working curve into positive magnitude coordinates (strain >= 0, stress in MPa)
  // and merge exact duplicate strain readings while enforcing monotonic uniaxial progression.
  const magnitudeRaw: StressStrainPoint[] = scaledInput.map((pt, idx) => {
    const strain = flipNegativeCompressionSign ? -pt.strain : pt.strain;
    const stress = flipNegativeCompressionSign ? -pt.stress : pt.stress;
    if (strain < -1e-12) {
      throw new RangeError(
        `Uniaxial ${resolvedMode} strain at index ${idx} (${pt.strain}) cannot reverse sign relative to loading direction.`,
      );
    }
    const clampedStrain = strain < 0 ? 0 : strain;
    if (resolvedMode === "compression" && clampedStrain >= 1) {
      throw new RangeError(
        `Compressive engineering strain magnitude at index ${idx} (${clampedStrain}) must be < 1 (L > 0).`,
      );
    }
    return { strain: clampedStrain, stress };
  });

  const mergedPoints: StressStrainPoint[] = [];
  for (let i = 0; i < magnitudeRaw.length; i += 1) {
    const current = magnitudeRaw[i]!;
    if (mergedPoints.length === 0) {
      mergedPoints.push(current);
      continue;
    }
    const prev = mergedPoints[mergedPoints.length - 1]!;
    if (current.strain < prev.strain - 1e-12) {
      throw new RangeError(
        `Uniaxial strain magnitude must be monotonically non-decreasing (index ${i}: ${current.strain} < ${prev.strain}).`,
      );
    }
    if (Math.abs(current.strain - prev.strain) <= 1e-12) {
      mergedPoints[mergedPoints.length - 1] = {
        strain: prev.strain,
        stress: 0.5 * (prev.stress + current.stress),
      };
    } else {
      mergedPoints.push(current);
    }
  }

  if (mergedPoints.length < 2) {
    throw new RangeError("At least 2 distinct strain values are required in the stress-strain curve.");
  }

  let workingPoints = mergedPoints;
  let toeSlackStrainOffset = 0;
  let wasToeCompensated = false;

  const initialPeakIdx = findPeakStressIndex(workingPoints);
  if (options?.compensateToeRegion && options.elasticStrainRange === undefined) {
    const toeComp = applyToeRegionCompensation(workingPoints, initialPeakIdx, propStrainTol);
    workingPoints = toeComp.compensatedPoints;
    toeSlackStrainOffset = toeComp.toeSlackStrainOffset;
    wasToeCompensated = toeComp.wasCompensated;
  }

  const utsIndex = findPeakStressIndex(workingPoints);
  const anchorOrigin = options?.anchorElasticFitAtOrigin ?? false;

  let olsElastic: OlsWindowSummary;
  let detectionMethod: ElasticRegionFit["detectionMethod"];

  if (options?.elasticStrainRange !== undefined) {
    const [minE, maxE] = options.elasticStrainRange;
    if (!Number.isFinite(minE) || !Number.isFinite(maxE) || !(maxE > minE)) {
      throw new RangeError(
        `elasticStrainRange [${minE}, ${maxE}] must contain finite numbers with maxStrain > minStrain.`,
      );
    }
    let startIdx = -1;
    let endIdx = -1;
    for (let i = 0; i < workingPoints.length; i += 1) {
      const e = workingPoints[i]!.strain;
      if (e >= minE - 1e-12 && e <= maxE + 1e-12) {
        if (startIdx === -1) {
          startIdx = i;
        }
        endIdx = i;
      }
    }
    if (startIdx === -1 || endIdx - startIdx + 1 < 2) {
      throw new RangeError(
        `Fewer than 2 curve points lie within elasticStrainRange [${minE}, ${maxE}].`,
      );
    }
    olsElastic = fitLinearWindow(workingPoints, startIdx, endIdx, anchorOrigin);
    detectionMethod = "manual_range";
  } else {
    olsElastic = autoDetectInitialElasticWindow(
      workingPoints,
      utsIndex,
      propStrainTol,
      anchorOrigin,
    );
    detectionMethod = wasToeCompensated ? "toe_compensated_auto" : "auto";
  }

  if (!(olsElastic.slope > 0) || !Number.isFinite(olsElastic.slope)) {
    throw new RangeError(
      `Fitted Young's modulus E (${olsElastic.slope} MPa) must be finite and strictly positive.`,
    );
  }

  const youngsModulusMPa = olsElastic.slope;
  const youngsModulusGPa = youngsModulusMPa / 1000;
  const zeroStressStrainIntercept =
    olsElastic.intercept === 0 ? 0 : -olsElastic.intercept / youngsModulusMPa;

  const propEndPt = workingPoints[olsElastic.endIndex]!;
  const elasticRegion: ElasticRegionFit = {
    youngsModulusMPa,
    youngsModulusGPa,
    youngsModulusStdErrMPa: olsElastic.slopeStdErr,
    interceptMPa: olsElastic.intercept,
    zeroStressStrainIntercept,
    rSquared: olsElastic.rSquared,
    rmseStressMPa: olsElastic.rmseStress,
    startIndex: olsElastic.startIndex,
    endIndex: olsElastic.endIndex,
    pointCount: olsElastic.pointCount,
    proportionalLimitStrain: propEndPt.strain,
    proportionalLimitStressMPa: propEndPt.stress,
    detectionMethod,
  };

  // Build point-by-point engineering & true stress-strain series
  const curve: TrueStressStrainPoint[] = workingPoints.map((pt, index) => {
    const conv = convertEngineeringToTrue(pt.strain, pt.stress, resolvedMode);
    const sign = resolvedMode === "compression" ? -1 : 1;
    const signedEngineeringStrain = pt.strain === 0 ? 0 : sign * pt.strain;
    const signedEngineeringStressMPa = pt.stress === 0 ? 0 : sign * pt.stress;
    const isUniformDeformationValid =
      resolvedMode === "tension" ? index <= utsIndex : true;

    return {
      index,
      engineeringStrain: pt.strain,
      engineeringStrainPercent: pt.strain * 100,
      engineeringStressMPa: pt.stress,
      trueStrain: conv.trueStrain,
      trueStressMPa: conv.trueStressMPa,
      signedEngineeringStrain,
      signedEngineeringStressMPa,
      signedTrueStrain: conv.signedTrueStrain,
      signedTrueStressMPa: conv.signedTrueStressMPa,
      isUniformDeformationValid,
    };
  });

  // Solve parallel 0.2% (or custom) offset line intersection
  const offsetYield = findParallelOffsetYield(
    workingPoints,
    youngsModulusMPa,
    olsElastic.intercept,
    yieldOffsetStrain,
    resolvedMode,
  );

  const hasYieldPoint = offsetYield !== null;
  const yieldStrength02MPa = offsetYield ? offsetYield.yieldStrengthMPa : null;
  const yieldStrain02 = offsetYield ? offsetYield.yieldStrain : null;
  const yieldStrain02Percent = offsetYield ? offsetYield.yieldStrainPercent : null;

  // UTS & uniform elongation
  const utsPoint = curve[utsIndex]!;
  const utsMPa = utsPoint.engineeringStressMPa;
  const uniformElongation = utsPoint.engineeringStrain;
  const uniformElongationPercent = utsPoint.engineeringStrainPercent;
  const trueUtsMPa = utsPoint.trueStressMPa;
  const trueUniformStrain = utsPoint.trueStrain;

  // Elongation at break (final point) & unloaded permanent plastic elongation
  const breakPoint = curve[curve.length - 1]!;
  const fractureStressMPa = breakPoint.engineeringStressMPa;
  const elongationAtBreak = breakPoint.engineeringStrain;
  const elongationAtBreakPercent = breakPoint.engineeringStrainPercent;
  const elasticRecoveryAtBreak = Math.max(0, fractureStressMPa) / youngsModulusMPa;
  const plasticElongationAtBreak = Math.max(0, elongationAtBreak - elasticRecoveryAtBreak);
  const plasticElongationAtBreakPercent = plasticElongationAtBreak * 100;

  // Modulus of Resilience U_r = sigma_y^2 / (2E) in MJ/m³ (1 MPa = 1 MJ/m³)
  const proportionalResilienceMJPerM3 =
    (propEndPt.stress * propEndPt.stress) / (2 * youngsModulusMPa);
  const modulusOfResilienceMJPerM3 =
    yieldStrength02MPa !== null
      ? (yieldStrength02MPa * yieldStrength02MPa) / (2 * youngsModulusMPa)
      : proportionalResilienceMJPerM3;

  // Composite trapezoidal toughness (MJ/m³)
  const toughnessMJPerM3 = computeTrapezoidalToughnessMJPerM3(workingPoints);
  const uniformToughnessMJPerM3 =
    utsIndex >= 1
      ? computeTrapezoidalToughnessMJPerM3(workingPoints.slice(0, utsIndex + 1))
      : 0;

  let trueToughnessPreNeckingMJPerM3 = 0;
  for (let i = 0; i < utsIndex; i += 1) {
    const c0 = curve[i]!;
    const c1 = curve[i + 1]!;
    trueToughnessPreNeckingMJPerM3 +=
      0.5 * (c0.trueStressMPa + c1.trueStressMPa) * (c1.trueStrain - c0.trueStrain);
  }

  // Ductility classification based on permanent plastic strain at fracture and offset yield presence
  const ductilityClassification: DuctilityClassification =
    !hasYieldPoint || plasticElongationAtBreak < 0.01
      ? "brittle"
      : plasticElongationAtBreak < 0.05
        ? "moderately_ductile"
        : "ductile";

  // Hollomon power-law strain-hardening fit over uniform plastic points (between yield and UTS)
  const hollomonHardening =
    offsetYield !== null
      ? fitHollomonUniformHardening(curve, offsetYield.yieldStrain, utsIndex)
      : null;

  return {
    mode: resolvedMode,
    youngsModulusMPa,
    youngsModulusGPa,
    elasticRegion,
    yieldOffsetStrain,
    hasYieldPoint,
    yieldStrength02MPa,
    yieldStrain02,
    yieldStrain02Percent,
    offsetYield,
    utsMPa,
    utsIndex,
    uniformElongation,
    uniformElongationPercent,
    trueUtsMPa,
    trueUniformStrain,
    fractureStressMPa,
    elongationAtBreak,
    elongationAtBreakPercent,
    plasticElongationAtBreak,
    plasticElongationAtBreakPercent,
    modulusOfResilienceMJPerM3,
    proportionalResilienceMJPerM3,
    toughnessMJPerM3,
    uniformToughnessMJPerM3,
    trueToughnessPreNeckingMJPerM3,
    toeSlackStrainOffset,
    ductilityClassification,
    hollomonHardening,
    curve,
  };
}
