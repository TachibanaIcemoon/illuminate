/**
 * General Triclinic..Cubic Crystallographic Metric Tensor, Unit-Cell Volume,
 * Interplanar Spacing (d_hkl & Bragg 2θ), Formula Units (Z), Theoretical X-Ray
 * Density (ρ_calc), and Void Porosity Engine.
 *
 * Implements exact 3D non-orthogonal lattice tensor algebra following IUCr
 * (International Tables for Crystallography, Vol. A) and 2019 SI definitions:
 *   - Direct metric tensor:      G_ij = a_i · a_j                 (Å^2)
 *   - Unit-cell volume:          V = sqrt(det(G))                 (Å^3)
 *   - Reciprocal metric tensor:  G* = G^-1 (a_i · a_j* = δ_ij)    (Å^-2)
 *   - Interplanar spacing:       1 / d_hkl^2 = [h k l] G* [h k l]^T
 *   - Bragg diffraction law:     n · λ = 2 · d_hkl · sin(θ)
 *   - Theoretical X-ray density: ρ_calc = (Z · M) / (N_A · V · 10^-24) (g·cm^-3)
 *   - Void porosity fraction:    macroscopic bulk porosity 1 - ρ_bulk / ρ_calc
 *                                and intrinsic crystallographic void fraction 1 - APF.
 *
 * Self-contained pure TypeScript module with zero external runtime dependencies.
 */

/** 2019 SI exact Avogadro constant N_A (mol^-1). */
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

/** Exact volume conversion factor 1 Å^3 = 10^-24 cm^3. */
export const ANGSTROM3_TO_CM3 = 1e-24;

/** Exact volume conversion factor 1 Å^3 = 10^-3 nm^3. */
export const ANGSTROM3_TO_NM3 = 1e-3;

/** Cu Kα1 characteristic X-ray wavelength in Å (Hölzer et al., IUCr 1997). */
export const CU_KALPHA1_WAVELENGTH_A = 1.540598;

/** Intensity-weighted Cu Kα(1,2) doublet average X-ray wavelength in Å. */
export const CU_KALPHA_AVG_WAVELENGTH_A = 1.54184;

/** Mo Kα1 characteristic X-ray wavelength in Å (Hölzer et al., IUCr 1997). */
export const MO_KALPHA1_WAVELENGTH_A = 0.709319;

/** Co Kα1 characteristic X-ray wavelength in Å (Hölzer et al., IUCr 1997). */
export const CO_KALPHA1_WAVELENGTH_A = 1.78901;

/** Ag Kα1 characteristic X-ray wavelength in Å (Hölzer et al., IUCr 1997). */
export const AG_KALPHA1_WAVELENGTH_A = 0.559422;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const SQRT3_HALF = Math.sqrt(3) / 2;

export type Matrix3x3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

export type CrystalSystem =
  | "cubic"
  | "tetragonal"
  | "orthorhombic"
  | "hexagonal"
  | "trigonal"
  | "monoclinic"
  | "triclinic";

export interface MillerIndices {
  readonly h: number;
  readonly k: number;
  readonly l: number;
}

export type MillerIndicesInput =
  | MillerIndices
  | readonly [number, number, number];

export interface UnitCellParametersInput {
  /** Direct lattice length a in Å (must be > 0). */
  readonly a: number;
  /** Direct lattice length b in Å (must be > 0; defaults to `a` when omitted). */
  readonly b?: number;
  /** Direct lattice length c in Å (must be > 0; defaults to `a` when omitted). */
  readonly c?: number;
  /** Interaxial angle α = ∠(b, c) in degrees (0 < α < 180; defaults to 90°). */
  readonly alphaDeg?: number;
  /** Alias for `alphaDeg` in degrees (0 < α < 180). */
  readonly alpha?: number;
  /** Interaxial angle β = ∠(a, c) in degrees (0 < β < 180; defaults to 90°). */
  readonly betaDeg?: number;
  /** Alias for `betaDeg` in degrees (0 < β < 180). */
  readonly beta?: number;
  /** Interaxial angle γ = ∠(a, b) in degrees (0 < γ < 180; defaults to 90°). */
  readonly gammaDeg?: number;
  /** Alias for `gammaDeg` in degrees (0 < γ < 180). */
  readonly gamma?: number;
}

export interface NormalizedUnitCellParameters {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly alphaDeg: number;
  readonly betaDeg: number;
  readonly gammaDeg: number;
}

export interface ReciprocalUnitCellParameters {
  /** Reciprocal lattice vector length a* in Å^-1 (crystallographic a_i · a_j* = δ_ij convention). */
  readonly aStarInvA: number;
  /** Reciprocal lattice vector length b* in Å^-1. */
  readonly bStarInvA: number;
  /** Reciprocal lattice vector length c* in Å^-1. */
  readonly cStarInvA: number;
  /** Reciprocal interaxial angle α* = ∠(b*, c*) in degrees. */
  readonly alphaStarDeg: number;
  /** Reciprocal interaxial angle β* = ∠(a*, c*) in degrees. */
  readonly betaStarDeg: number;
  /** Reciprocal interaxial angle γ* = ∠(a*, b*) in degrees. */
  readonly gammaStarDeg: number;
}

export interface UnitCellMetricResult {
  readonly directCell: NormalizedUnitCellParameters;
  readonly reciprocalCell: ReciprocalUnitCellParameters;
  /** Symmetric 3x3 direct metric tensor G_ij = a_i · a_j in Å^2. */
  readonly directMetricTensorA2: Matrix3x3;
  /** Symmetric 3x3 reciprocal metric tensor G*_ij = (G^-1)_ij = a_i* · a_j* in Å^-2. */
  readonly reciprocalMetricTensorInvA2: Matrix3x3;
  /** Determinant det(G) = V^2 in Å^6. */
  readonly detDirectMetricA6: number;
  /** Determinant det(G*) = 1 / V^2 in Å^-6. */
  readonly detReciprocalMetricInvA6: number;
  /** Unit-cell volume V = sqrt(det(G)) in Å^3. */
  readonly volumeA3: number;
  /** Unit-cell volume in nm^3 (1 nm^3 = 1000 Å^3). */
  readonly volumeNm3: number;
  /** Unit-cell volume in cm^3 (1 Å^3 = 10^-24 cm^3). */
  readonly volumeCm3: number;
  /** Reciprocal unit-cell volume V* = 1 / V in Å^-3. */
  readonly reciprocalVolumeInvA3: number;
  /** Frobenius norm ||G · G* - I_3||_F auditing numerical metric inversion accuracy. */
  readonly inversionIdentityResidual: number;
  /** Highest-symmetry metric crystal system implied by (a, b, c, α, β, γ). */
  readonly metricCrystalSystem: CrystalSystem;
}

export interface ComputeDhklInput {
  /** Direct unit-cell parameters or precomputed `UnitCellMetricResult`. */
  readonly cell: UnitCellParametersInput | UnitCellMetricResult;
  /** Miller indices (h, k, l), either as `{ h, k, l }` or `[h, k, l]`, not all zero. */
  readonly hkl: MillerIndicesInput;
  /** Monochromatic radiation wavelength λ in Å (defaults to Cu Kα1 = 1.540598 Å). */
  readonly wavelengthA?: number;
  /** Positive integer Bragg harmonic order n in n·λ = 2·d_hkl·sin(θ) (defaults to 1). */
  readonly diffractionOrder?: number;
}

export interface DhklBraggResult {
  readonly h: number;
  readonly k: number;
  readonly l: number;
  /** Quadratic form 1 / d_hkl^2 = [h k l] G* [h k l]^T in Å^-2. */
  readonly invDSquaredInvA2: number;
  /** Crystallographic reciprocal vector magnitude s = 1 / d_hkl in Å^-1. */
  readonly reciprocalLengthInvA: number;
  /** Wavevector transfer magnitude q = 2π / d_hkl in Å^-1. */
  readonly scatteringVectorQInvA: number;
  /** Exact interplanar spacing d_hkl in Å. */
  readonly dSpacingA: number;
  /** Radiation wavelength λ in Å used for Bragg evaluation. */
  readonly wavelengthA: number;
  /** Bragg harmonic order n in n·λ = 2·d_hkl·sin(θ). */
  readonly diffractionOrder: number;
  /** Dimensionless ratio n·λ / (2·d_hkl). Observable within Ewald sphere iff <= 1. */
  readonly sinTheta: number;
  /** True iff n·λ <= 2·d_hkl (reflection lies inside or on the limiting Ewald sphere). */
  readonly isObservable: boolean;
  /** Bragg half-angle θ in degrees, or null when sinTheta > 1. */
  readonly thetaDeg: number | null;
  /** Diffraction angle 2θ in degrees, or null when sinTheta > 1. */
  readonly twoThetaDeg: number | null;
}

export interface BatchDhklOptions {
  /** Radiation wavelength λ in Å (defaults to Cu Kα1 = 1.540598 Å). */
  readonly wavelengthA?: number;
  /** Bragg harmonic order n (defaults to 1). */
  readonly diffractionOrder?: number;
  /** When true, sorts returned reflections by descending d_hkl (ascending 2θ). */
  readonly sortByDSpacingDesc?: boolean;
}

export interface SolveFormulaUnitsZInput {
  /** Unit-cell lattice parameters or precomputed metric result, or omit when `volumeA3` is given. */
  readonly cell?: UnitCellParametersInput | UnitCellMetricResult;
  /** Explicit unit-cell volume V in Å^3 (> 0). */
  readonly volumeA3?: number;
  /** Molar mass of one formula unit M in g·mol^-1 (> 0). */
  readonly formulaMolarMassGPerMol: number;
  /** Experimental pycnometric / flotation / bulk density ρ_meas in g·cm^-3 (> 0). */
  readonly measuredDensityGPerCm3: number;
}

export interface FormulaUnitsZResult {
  readonly volumeA3: number;
  readonly formulaMolarMassGPerMol: number;
  readonly measuredDensityGPerCm3: number;
  /** Continuous real formula-unit count Z_exact = (ρ_meas · N_A · V · 10^-24) / M. */
  readonly zExact: number;
  /** Nearest physically valid positive integer formula units Z >= 1. */
  readonly zRounded: number;
  /** Absolute deviation |Z_exact - Z_rounded|. */
  readonly integerRoundingDiscrepancy: number;
  /** Theoretical X-ray crystal density ρ_calc evaluated at integer `zRounded` in g·cm^-3. */
  readonly theoreticalDensityAtRoundedZGPerCm3: number;
}

export interface UnitCellAtomSphere {
  /** Optional chemical species / site label (e.g. "Si", "Al3+", "O2-"). */
  readonly label?: string;
  /** Atomic, covalent, metallic, ionic, or van der Waals sphere radius r in Å (> 0). */
  readonly radiusA: number;
  /** Total multiplicity / atom count per unit cell (> 0). */
  readonly countPerUnitCell: number;
}

export interface ComputeDensityAndPorosityInput {
  /** Direct unit-cell parameters or precomputed metric result (optional if `volumeA3` is provided). */
  readonly cell?: UnitCellParametersInput | UnitCellMetricResult;
  /** Explicit unit-cell volume V in Å^3 (> 0; optional if `cell` is provided). */
  readonly volumeA3?: number;
  /** Molar mass of one formula unit M in g·mol^-1 (> 0). */
  readonly formulaMolarMassGPerMol: number;
  /**
   * Formula units per unit cell Z (> 0).
   * If omitted, `bulkOrMeasuredDensityGPerCm3` must be positive and integer Z is inferred automatically.
   */
  readonly formulaUnitsZ?: number;
  /**
   * Experimental bulk / apparent / pycnometric density ρ_bulk in g·cm^-3 (>= 0).
   * Used to infer integer Z when `formulaUnitsZ` is omitted, and to compute macroscopic
   * relative density `ρ_bulk / ρ_calc` and bulk void porosity fraction `1 - ρ_bulk / ρ_calc`.
   */
  readonly bulkOrMeasuredDensityGPerCm3?: number;
  /**
   * Optional hard-sphere atomic/ionic inventory in the unit cell for computing
   * Atomic Packing Factor (APF) and intrinsic crystallographic void fraction `1 - APF`.
   */
  readonly atomSpheres?: ReadonlyArray<UnitCellAtomSphere>;
  /**
   * Optional occupied framework / van der Waals volume per unit cell in Å^3 (0 <= V_occ <= V),
   * e.g. for zeolites, MOFs, or clathrates. Cannot be combined with `atomSpheres`.
   */
  readonly occupiedVolumePerCellA3?: number;
}

export interface DensityAndPorosityResult {
  readonly volumeA3: number;
  readonly volumeCm3: number;
  readonly formulaMolarMassGPerMol: number;
  /** Formula units per unit cell Z used for ρ_calc. */
  readonly formulaUnitsZ: number;
  /** True when `formulaUnitsZ` was inferred by rounding `zFromBulkOrMeasuredDensity`. */
  readonly zWasInferredFromDensity: boolean;
  /** Continuous Z implied by `bulkOrMeasuredDensityGPerCm3`, or null if no experimental density was supplied. */
  readonly zFromBulkOrMeasuredDensity: number | null;
  /** Volume per formula unit V / Z in Å^3. */
  readonly volumePerFormulaUnitA3: number;
  /** Mass of a single unit cell (Z · M) / N_A in grams. */
  readonly unitCellMassG: number;
  /** Theoretical crystallographic X-ray density ρ_calc in g·cm^-3. */
  readonly rhoCalcGPerCm3: number;
  /** Theoretical crystallographic X-ray density in kg·m^-3 (SI). */
  readonly rhoCalcKgPerM3: number;
  /** Supplied bulk / experimental density in g·cm^-3, or null if omitted. */
  readonly bulkOrMeasuredDensityGPerCm3: number | null;
  /** Relative density ratio ρ_bulk / ρ_calc, or null if no bulk density was supplied. */
  readonly relativeDensityFraction: number | null;
  /** Macroscopic bulk void porosity fraction 1 - ρ_bulk / ρ_calc in [0, 1], or null if no bulk density was supplied. */
  readonly bulkVoidPorosityFraction: number | null;
  /** Occupied atomic / framework volume per unit cell in Å^3, or null if not supplied. */
  readonly occupiedVolumePerCellA3: number | null;
  /** Unoccupied intrinsic void volume per unit cell V - V_occ in Å^3, or null if not supplied. */
  readonly crystallographicVoidVolumePerCellA3: number | null;
  /** Crystallographic Atomic Packing Factor APF = V_occ / V in [0, 1], or null if not supplied. */
  readonly atomicPackingFactor: number | null;
  /** Intrinsic crystallographic unit-cell void fraction 1 - V_occ / V in [0, 1], or null if not supplied. */
  readonly crystallographicVoidFraction: number | null;
  /** Intrinsic specific pore volume V_void / m_cell = φ_crystal / ρ_calc in cm^3·g^-1, or null if not supplied. */
  readonly specificCrystallographicVoidVolumeCm3PerG: number | null;
  /**
   * Overall void porosity fraction in [0, 1]:
   *   - `crystallographicVoidFraction` when only unit-cell occupied/sphere volume is supplied,
   *   - `bulkVoidPorosityFraction` when only bulk density is supplied,
   *   - `1 - (1 - φ_bulk) * (1 - φ_crystal)` total void fraction when both interparticle bulk
   *     porosity and intracrystalline void porosity are present,
   *   - `null` when neither bulk density nor occupied/sphere volume is supplied.
   */
  readonly voidPorosityFraction: number | null;
}

export interface AnalyzeUnitCellCrystallographyInput {
  readonly cell: UnitCellParametersInput;
  readonly reflections?: ReadonlyArray<MillerIndicesInput>;
  readonly wavelengthA?: number;
  readonly diffractionOrder?: number;
  readonly sortReflectionsByDSpacingDesc?: boolean;
  readonly formulaMolarMassGPerMol?: number;
  readonly formulaUnitsZ?: number;
  readonly bulkOrMeasuredDensityGPerCm3?: number;
  readonly atomSpheres?: ReadonlyArray<UnitCellAtomSphere>;
  readonly occupiedVolumePerCellA3?: number;
}

export interface UnitCellCrystallographyReport {
  readonly metrics: UnitCellMetricResult;
  readonly reflections: ReadonlyArray<DhklBraggResult>;
  readonly densityAndPorosity: DensityAndPorosityResult | null;
}

// ============================================================================
// Exact Special-Angle Trigonometry & Validation Helpers
// ============================================================================

function cosDegExact(angleDeg: number): number {
  if (angleDeg === 90) {
    return 0;
  }
  if (angleDeg === 60) {
    return 0.5;
  }
  if (angleDeg === 120) {
    return -0.5;
  }
  return Math.cos(angleDeg * DEG_TO_RAD);
}

function sinDegExact(angleDeg: number): number {
  if (angleDeg === 90) {
    return 1;
  }
  if (angleDeg === 60 || angleDeg === 120) {
    return SQRT3_HALF;
  }
  return Math.sin(angleDeg * DEG_TO_RAD);
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${name} (${value}) must be a finite positive number (> 0).`);
  }
}

function resolveInteraxialAngleDeg(
  explicitDeg: number | undefined,
  aliasDeg: number | undefined,
  label: string,
): number {
  if (explicitDeg !== undefined && aliasDeg !== undefined) {
    if (
      !Number.isFinite(explicitDeg) ||
      !Number.isFinite(aliasDeg) ||
      Math.abs(explicitDeg - aliasDeg) > 1e-12
    ) {
      throw new RangeError(
        `Conflicting values supplied for ${label}Deg (${explicitDeg}) and ${label} (${aliasDeg}).`,
      );
    }
  }
  const resolved = explicitDeg ?? aliasDeg ?? 90;
  if (!Number.isFinite(resolved) || !(resolved > 0 && resolved < 180)) {
    throw new RangeError(
      `Interaxial angle ${label} (${resolved}°) must satisfy 0° < ${label} < 180°.`,
    );
  }
  return resolved;
}

/**
 * Normalizes and validates direct unit-cell parameters `(a, b, c, α, β, γ)`,
 * enforcing positive edge lengths, open angle bounds `(0°, 180°)`, and the
 * 3D polyhedral solid-angle positivity inequalities.
 */
export function normalizeUnitCellParameters(
  input: UnitCellParametersInput,
): NormalizedUnitCellParameters {
  const a = input.a;
  assertPositiveFinite(a, "Lattice parameter a");
  const b = input.b ?? a;
  assertPositiveFinite(b, "Lattice parameter b");
  const c = input.c ?? a;
  assertPositiveFinite(c, "Lattice parameter c");

  const alphaDeg = resolveInteraxialAngleDeg(input.alphaDeg, input.alpha, "alpha");
  const betaDeg = resolveInteraxialAngleDeg(input.betaDeg, input.beta, "beta");
  const gammaDeg = resolveInteraxialAngleDeg(input.gammaDeg, input.gamma, "gamma");

  const angleSum = alphaDeg + betaDeg + gammaDeg;
  if (!(angleSum < 360 - 1e-11)) {
    throw new RangeError(
      `Unit-cell angles (α=${alphaDeg}°, β=${betaDeg}°, γ=${gammaDeg}°) are coplanar or invalid: α + β + γ (${angleSum}°) must be strictly < 360°.`,
    );
  }
  if (
    !(
      alphaDeg + betaDeg > gammaDeg + 1e-11 &&
      alphaDeg + gammaDeg > betaDeg + 1e-11 &&
      betaDeg + gammaDeg > alphaDeg + 1e-11
    )
  ) {
    throw new RangeError(
      `Unit-cell angles (α=${alphaDeg}°, β=${betaDeg}°, γ=${gammaDeg}°) violate the 3D trihedral triangle inequality.`,
    );
  }

  return { a, b, c, alphaDeg, betaDeg, gammaDeg };
}

/**
 * Classifies the highest-symmetry metric crystal system compatible with `(a, b, c, α, β, γ)`.
 */
export function classifyMetricCrystalSystem(
  cell: NormalizedUnitCellParameters,
  relativeLengthTol = 1e-5,
  angleTolDeg = 1e-4,
): CrystalSystem {
  const { a, b, c, alphaDeg, betaDeg, gammaDeg } = cell;
  const eqLen = (x: number, y: number): boolean =>
    Math.abs(x - y) <= relativeLengthTol * Math.max(x, y);
  const eqAng = (u: number, v: number): boolean => Math.abs(u - v) <= angleTolDeg;

  const isAlpha90 = eqAng(alphaDeg, 90);
  const isBeta90 = eqAng(betaDeg, 90);
  const isGamma90 = eqAng(gammaDeg, 90);

  if (isAlpha90 && isBeta90 && isGamma90) {
    if (eqLen(a, b) && eqLen(b, c)) {
      return "cubic";
    }
    if (eqLen(a, b) || eqLen(b, c) || eqLen(a, c)) {
      return "tetragonal";
    }
    return "orthorhombic";
  }

  if (
    (isAlpha90 && isBeta90 && eqAng(gammaDeg, 120) && eqLen(a, b)) ||
    (isAlpha90 && isGamma90 && eqAng(betaDeg, 120) && eqLen(a, c)) ||
    (isBeta90 && isGamma90 && eqAng(alphaDeg, 120) && eqLen(b, c))
  ) {
    return "hexagonal";
  }

  if (
    eqLen(a, b) &&
    eqLen(b, c) &&
    eqAng(alphaDeg, betaDeg) &&
    eqAng(betaDeg, gammaDeg)
  ) {
    return "trigonal";
  }

  const rightAngleCount =
    (isAlpha90 ? 1 : 0) + (isBeta90 ? 1 : 0) + (isGamma90 ? 1 : 0);
  if (rightAngleCount === 2) {
    return "monoclinic";
  }

  return "triclinic";
}

function isPrecomputedMetricResult(
  cell: UnitCellParametersInput | UnitCellMetricResult,
): cell is UnitCellMetricResult {
  return (
    typeof cell === "object" &&
    cell !== null &&
    "directMetricTensorA2" in cell &&
    "reciprocalMetricTensorInvA2" in cell &&
    "volumeA3" in cell
  );
}

function computeIdentityResidualFrobenius(g: Matrix3x3, gStar: Matrix3x3): number {
  let sumSq = 0;
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      let dot = 0;
      for (let m = 0; m < 3; m += 1) {
        dot += g[i][m] * gStar[m][j];
      }
      const target = i === j ? 1 : 0;
      const err = dot - target;
      sumSq += err * err;
    }
  }
  return Math.sqrt(sumSq);
}

// ============================================================================
// 1. Direct & Reciprocal Metric Tensors (G, G*) and Unit-Cell Volume (V)
// ============================================================================

/**
 * Computes the direct metric tensor `G` (Å^2), reciprocal metric tensor `G* = G^-1` (Å^-2),
 * unit-cell volume `V` (Å^3, nm^3, cm^3), reciprocal lattice parameters `(a*, b*, c*, α*, β*, γ*)`,
 * and metric crystal system for any triclinic..cubic crystal cell.
 */
export function computeUnitCellMetrics(
  input: UnitCellParametersInput,
): UnitCellMetricResult {
  const directCell = normalizeUnitCellParameters(input);
  const { a, b, c, alphaDeg, betaDeg, gammaDeg } = directCell;

  const cosAlpha = cosDegExact(alphaDeg);
  const cosBeta = cosDegExact(betaDeg);
  const cosGamma = cosDegExact(gammaDeg);

  const sinAlpha = sinDegExact(alphaDeg);
  const sinBeta = sinDegExact(betaDeg);
  const sinGamma = sinDegExact(gammaDeg);

  const angularVolumeFactorSq =
    1 -
    cosAlpha * cosAlpha -
    cosBeta * cosBeta -
    cosGamma * cosGamma +
    2 * cosAlpha * cosBeta * cosGamma;

  if (!(angularVolumeFactorSq > 1e-18)) {
    throw new RangeError(
      `Degenerate unit-cell metric tensor: angular volume factor (${angularVolumeFactorSq}) is non-positive.`,
    );
  }

  const g11 = a * a;
  const g22 = b * b;
  const g33 = c * c;
  const g12 = a * b * cosGamma;
  const g13 = a * c * cosBeta;
  const g23 = b * c * cosAlpha;

  const directMetricTensorA2: Matrix3x3 = [
    [g11, g12, g13],
    [g12, g22, g23],
    [g13, g23, g33],
  ];

  const volumeA3 = a * b * c * Math.sqrt(angularVolumeFactorSq);
  const detDirectMetricA6 = volumeA3 * volumeA3;
  const invV2 = 1 / detDirectMetricA6;

  // Exact analytical cofactor entries S_ij of G such that G* = G^-1 = S / V^2
  const s11 = b * b * c * c * (sinAlpha * sinAlpha);
  const s22 = a * a * c * c * (sinBeta * sinBeta);
  const s33 = a * a * b * b * (sinGamma * sinGamma);

  const numGammaStar = cosAlpha * cosBeta - cosGamma;
  const numBetaStar = cosAlpha * cosGamma - cosBeta;
  const numAlphaStar = cosBeta * cosGamma - cosAlpha;

  const s12 = numGammaStar === 0 ? 0 : a * b * c * c * numGammaStar;
  const s13 = numBetaStar === 0 ? 0 : a * b * b * c * numBetaStar;
  const s23 = numAlphaStar === 0 ? 0 : a * a * b * c * numAlphaStar;

  const gs11 = s11 * invV2;
  const gs22 = s22 * invV2;
  const gs33 = s33 * invV2;
  const gs12 = s12 === 0 ? 0 : s12 * invV2;
  const gs13 = s13 === 0 ? 0 : s13 * invV2;
  const gs23 = s23 === 0 ? 0 : s23 * invV2;

  const reciprocalMetricTensorInvA2: Matrix3x3 = [
    [gs11, gs12, gs13],
    [gs12, gs22, gs23],
    [gs13, gs23, gs33],
  ];

  const aStarInvA = (b * c * sinAlpha) / volumeA3;
  const bStarInvA = (a * c * sinBeta) / volumeA3;
  const cStarInvA = (a * b * sinGamma) / volumeA3;

  const clampCos = (v: number): number => Math.max(-1, Math.min(1, v));
  const cosAlphaStar =
    numAlphaStar === 0 ? 0 : clampCos(numAlphaStar / (sinBeta * sinGamma));
  const cosBetaStar =
    numBetaStar === 0 ? 0 : clampCos(numBetaStar / (sinAlpha * sinGamma));
  const cosGammaStar =
    numGammaStar === 0 ? 0 : clampCos(numGammaStar / (sinAlpha * sinBeta));

  const alphaStarDeg =
    cosAlphaStar === 0 ? 90 : Math.acos(cosAlphaStar) * RAD_TO_DEG;
  const betaStarDeg =
    cosBetaStar === 0 ? 90 : Math.acos(cosBetaStar) * RAD_TO_DEG;
  const gammaStarDeg =
    cosGammaStar === 0 ? 90 : Math.acos(cosGammaStar) * RAD_TO_DEG;

  const reciprocalVolumeInvA3 = 1 / volumeA3;
  const detReciprocalMetricInvA6 = reciprocalVolumeInvA3 * reciprocalVolumeInvA3;
  const inversionIdentityResidual = computeIdentityResidualFrobenius(
    directMetricTensorA2,
    reciprocalMetricTensorInvA2,
  );
  const metricCrystalSystem = classifyMetricCrystalSystem(directCell);

  return {
    directCell,
    reciprocalCell: {
      aStarInvA,
      bStarInvA,
      cStarInvA,
      alphaStarDeg,
      betaStarDeg,
      gammaStarDeg,
    },
    directMetricTensorA2,
    reciprocalMetricTensorInvA2,
    detDirectMetricA6,
    detReciprocalMetricInvA6,
    volumeA3,
    volumeNm3: volumeA3 * ANGSTROM3_TO_NM3,
    volumeCm3: volumeA3 * ANGSTROM3_TO_CM3,
    reciprocalVolumeInvA3,
    inversionIdentityResidual,
    metricCrystalSystem,
  };
}

// ============================================================================
// 2. Exact (h k l) Interplanar Spacing d_hkl & Bragg Diffraction Angle 2θ
// ============================================================================

function normalizeMillerIndices(input: MillerIndicesInput): MillerIndices {
  const [h, k, l] = Array.isArray(input)
    ? input
    : [(input as MillerIndices).h, (input as MillerIndices).k, (input as MillerIndices).l];

  if (!Number.isFinite(h) || !Number.isFinite(k) || !Number.isFinite(l)) {
    throw new RangeError(
      `Miller indices (h=${h}, k=${k}, l=${l}) must be finite numbers.`,
    );
  }
  if (h === 0 && k === 0 && l === 0) {
    throw new RangeError(
      "Miller indices (0, 0, 0) represent the origin of reciprocal space and have no finite interplanar spacing d_hkl.",
    );
  }
  return { h, k, l };
}

/**
 * Computes the exact interplanar spacing `d_hkl` via the reciprocal metric tensor
 * quadratic form `1 / d_hkl^2 = [h k l] G* [h k l]^T`, scattering wavevector `q = 2π / d_hkl`,
 * and Bragg diffraction angles `θ` and `2θ` (`n · λ = 2 · d_hkl · sin θ`).
 */
export function computeDhklSpacing(input: ComputeDhklInput): DhklBraggResult {
  const metrics = isPrecomputedMetricResult(input.cell)
    ? input.cell
    : computeUnitCellMetrics(input.cell);
  const { h, k, l } = normalizeMillerIndices(input.hkl);

  const wavelengthA = input.wavelengthA ?? CU_KALPHA1_WAVELENGTH_A;
  assertPositiveFinite(wavelengthA, "Wavelength λ (Å)");

  const diffractionOrder = input.diffractionOrder ?? 1;
  if (
    !Number.isFinite(diffractionOrder) ||
    !Number.isInteger(diffractionOrder) ||
    diffractionOrder < 1
  ) {
    throw new RangeError(
      `Diffraction order n (${diffractionOrder}) must be a positive integer (>= 1).`,
    );
  }

  const gStar = metrics.reciprocalMetricTensorInvA2;
  const invDSquaredInvA2 =
    h * h * gStar[0][0] +
    k * k * gStar[1][1] +
    l * l * gStar[2][2] +
    2 * h * k * gStar[0][1] +
    2 * h * l * gStar[0][2] +
    2 * k * l * gStar[1][2];

  if (!(invDSquaredInvA2 > 0)) {
    throw new RangeError(
      `Computed 1/d_hkl^2 (${invDSquaredInvA2}) is non-positive for (${h} ${k} ${l}).`,
    );
  }

  const reciprocalLengthInvA = Math.sqrt(invDSquaredInvA2);
  const dSpacingA = 1 / reciprocalLengthInvA;
  const scatteringVectorQInvA = 2 * Math.PI * reciprocalLengthInvA;

  const sinTheta = (diffractionOrder * wavelengthA) / (2 * dSpacingA);
  const isObservable = sinTheta <= 1;
  const thetaDeg = isObservable ? Math.asin(sinTheta) * RAD_TO_DEG : null;
  const twoThetaDeg = thetaDeg !== null ? 2 * thetaDeg : null;

  return {
    h,
    k,
    l,
    invDSquaredInvA2,
    reciprocalLengthInvA,
    scatteringVectorQInvA,
    dSpacingA,
    wavelengthA,
    diffractionOrder,
    sinTheta,
    isObservable,
    thetaDeg,
    twoThetaDeg,
  };
}

/**
 * Evaluates interplanar spacings `d_hkl` and Bragg `2θ` angles for a batch of `(h, k, l)`
 * reflections, reusing a single metric tensor inversion.
 */
export function computeDhklBatch(
  cell: UnitCellParametersInput | UnitCellMetricResult,
  hkls: ReadonlyArray<MillerIndicesInput>,
  options?: BatchDhklOptions,
): ReadonlyArray<DhklBraggResult> {
  const metrics = isPrecomputedMetricResult(cell)
    ? cell
    : computeUnitCellMetrics(cell);
  const results = hkls.map((hkl) =>
    computeDhklSpacing({
      cell: metrics,
      hkl,
      wavelengthA: options?.wavelengthA,
      diffractionOrder: options?.diffractionOrder,
    }),
  );

  if (options?.sortByDSpacingDesc) {
    return [...results].sort((r1, r2) => r2.dSpacingA - r1.dSpacingA);
  }
  return results;
}

// ============================================================================
// 3. Formula Units Z, Theoretical X-Ray Density ρ_calc & Void Porosity Fraction
// ============================================================================

function resolveUnitCellVolumeA3(
  cell: UnitCellParametersInput | UnitCellMetricResult | undefined,
  explicitVolumeA3: number | undefined,
): number {
  if (cell === undefined && explicitVolumeA3 === undefined) {
    throw new RangeError(
      "Either `cell` lattice parameters or explicit `volumeA3` must be supplied.",
    );
  }

  let cellVolumeA3: number | undefined;
  if (cell !== undefined) {
    const metrics = isPrecomputedMetricResult(cell)
      ? cell
      : computeUnitCellMetrics(cell);
    cellVolumeA3 = metrics.volumeA3;
  }

  if (explicitVolumeA3 !== undefined) {
    assertPositiveFinite(explicitVolumeA3, "Unit-cell volume V (Å^3)");
    if (
      cellVolumeA3 !== undefined &&
      Math.abs(cellVolumeA3 - explicitVolumeA3) >
        1e-6 * Math.max(cellVolumeA3, explicitVolumeA3)
    ) {
      throw new RangeError(
        `Supplied volumeA3 (${explicitVolumeA3} Å^3) conflicts with volume computed from cell parameters (${cellVolumeA3} Å^3).`,
      );
    }
    return explicitVolumeA3;
  }

  return cellVolumeA3 as number;
}

/**
 * Solves the number of formula units per unit cell `Z` from unit-cell volume `V (Å^3)`,
 * formula molar mass `M (g/mol)`, and experimental density `ρ_meas (g/cm^3)`:
 *   Z_exact = (ρ_meas · N_A · V · 10^-24) / M
 */
export function solveFormulaUnitsZ(
  input: SolveFormulaUnitsZInput,
): FormulaUnitsZResult {
  const volumeA3 = resolveUnitCellVolumeA3(input.cell, input.volumeA3);
  assertPositiveFinite(
    input.formulaMolarMassGPerMol,
    "Formula molar mass M (g/mol)",
  );
  assertPositiveFinite(
    input.measuredDensityGPerCm3,
    "Measured density ρ_meas (g/cm^3)",
  );

  const zExact =
    (input.measuredDensityGPerCm3 *
      AVOGADRO_CONSTANT_PER_MOL *
      volumeA3 *
      ANGSTROM3_TO_CM3) /
    input.formulaMolarMassGPerMol;

  const zRounded = Math.max(1, Math.round(zExact));
  const integerRoundingDiscrepancy = Math.abs(zExact - zRounded);
  const theoreticalDensityAtRoundedZGPerCm3 =
    (zRounded * input.formulaMolarMassGPerMol) /
    (AVOGADRO_CONSTANT_PER_MOL * volumeA3 * ANGSTROM3_TO_CM3);

  return {
    volumeA3,
    formulaMolarMassGPerMol: input.formulaMolarMassGPerMol,
    measuredDensityGPerCm3: input.measuredDensityGPerCm3,
    zExact,
    zRounded,
    integerRoundingDiscrepancy,
    theoreticalDensityAtRoundedZGPerCm3,
  };
}

/**
 * Computes formula units `Z` (explicit or inferred from experimental density),
 * theoretical X-ray crystal density `ρ_calc (g/cm^3)`, macroscopic bulk void porosity
 * fraction (`1 - ρ_bulk / ρ_calc`), and intrinsic crystallographic unit-cell void
 * porosity fraction (`1 - APF`).
 */
export function computeTheoreticalDensityAndPorosity(
  input: ComputeDensityAndPorosityInput,
): DensityAndPorosityResult {
  const volumeA3 = resolveUnitCellVolumeA3(input.cell, input.volumeA3);
  const volumeCm3 = volumeA3 * ANGSTROM3_TO_CM3;
  const molarMass = input.formulaMolarMassGPerMol;
  assertPositiveFinite(molarMass, "Formula molar mass M (g/mol)");

  const bulkDensity = input.bulkOrMeasuredDensityGPerCm3;
  if (bulkDensity !== undefined) {
    if (!Number.isFinite(bulkDensity) || bulkDensity < 0) {
      throw new RangeError(
        `Bulk or measured density (${bulkDensity} g/cm^3) must be a finite non-negative number.`,
      );
    }
  }

  let formulaUnitsZ: number;
  let zWasInferredFromDensity = false;
  const zFromBulkOrMeasuredDensity =
    bulkDensity !== undefined
      ? (bulkDensity * AVOGADRO_CONSTANT_PER_MOL * volumeCm3) / molarMass
      : null;

  if (input.formulaUnitsZ !== undefined) {
    assertPositiveFinite(input.formulaUnitsZ, "Formula units Z");
    formulaUnitsZ = input.formulaUnitsZ;
  } else {
    if (bulkDensity === undefined || !(bulkDensity > 0)) {
      throw new RangeError(
        "When `formulaUnitsZ` is omitted, a positive `bulkOrMeasuredDensityGPerCm3` (> 0) is required to solve integer Z.",
      );
    }
    formulaUnitsZ = Math.max(1, Math.round(zFromBulkOrMeasuredDensity as number));
    zWasInferredFromDensity = true;
  }

  const unitCellMassG = (formulaUnitsZ * molarMass) / AVOGADRO_CONSTANT_PER_MOL;
  const rhoCalcGPerCm3 = unitCellMassG / volumeCm3;
  const rhoCalcKgPerM3 = rhoCalcGPerCm3 * 1000;
  const volumePerFormulaUnitA3 = volumeA3 / formulaUnitsZ;

  let relativeDensityFraction: number | null = null;
  let bulkVoidPorosityFraction: number | null = null;
  if (bulkDensity !== undefined) {
    if (
      !zWasInferredFromDensity &&
      bulkDensity > rhoCalcGPerCm3 * (1 + 1e-9)
    ) {
      throw new RangeError(
        `Bulk density (${bulkDensity} g/cm^3) exceeds theoretical X-ray crystal density (${rhoCalcGPerCm3} g/cm^3) for fixed Z=${formulaUnitsZ}.`,
      );
    }
    relativeDensityFraction = bulkDensity / rhoCalcGPerCm3;
    bulkVoidPorosityFraction = Math.max(0, 1 - relativeDensityFraction);
  }

  if (
    input.atomSpheres !== undefined &&
    input.occupiedVolumePerCellA3 !== undefined
  ) {
    throw new RangeError(
      "Provide either `atomSpheres` or `occupiedVolumePerCellA3`, not both simultaneously.",
    );
  }

  let occupiedVolumePerCellA3: number | null = null;
  if (input.atomSpheres !== undefined) {
    if (input.atomSpheres.length === 0) {
      throw new RangeError("`atomSpheres` cannot be an empty array when provided.");
    }
    let sumSphereVol = 0;
    const fourThirdsPi = (4 / 3) * Math.PI;
    for (const sphere of input.atomSpheres) {
      assertPositiveFinite(
        sphere.radiusA,
        `Atom sphere radius${sphere.label ? ` (${sphere.label})` : ""} (Å)`,
      );
      assertPositiveFinite(
        sphere.countPerUnitCell,
        `Atom count per unit cell${sphere.label ? ` (${sphere.label})` : ""}`,
      );
      sumSphereVol +=
        sphere.countPerUnitCell *
        fourThirdsPi *
        sphere.radiusA *
        sphere.radiusA *
        sphere.radiusA;
    }
    occupiedVolumePerCellA3 = sumSphereVol;
  } else if (input.occupiedVolumePerCellA3 !== undefined) {
    if (
      !Number.isFinite(input.occupiedVolumePerCellA3) ||
      input.occupiedVolumePerCellA3 < 0
    ) {
      throw new RangeError(
        `occupiedVolumePerCellA3 (${input.occupiedVolumePerCellA3} Å^3) must be a finite non-negative number.`,
      );
    }
    occupiedVolumePerCellA3 = input.occupiedVolumePerCellA3;
  }

  let crystallographicVoidVolumePerCellA3: number | null = null;
  let atomicPackingFactor: number | null = null;
  let crystallographicVoidFraction: number | null = null;
  let specificCrystallographicVoidVolumeCm3PerG: number | null = null;

  if (occupiedVolumePerCellA3 !== null) {
    if (occupiedVolumePerCellA3 > volumeA3 * (1 + 1e-9)) {
      throw new RangeError(
        `Occupied atomic/framework volume (${occupiedVolumePerCellA3} Å^3) cannot exceed unit-cell volume V (${volumeA3} Å^3).`,
      );
    }
    const clampedOccupied = Math.min(volumeA3, occupiedVolumePerCellA3);
    crystallographicVoidVolumePerCellA3 = Math.max(0, volumeA3 - clampedOccupied);
    atomicPackingFactor = clampedOccupied / volumeA3;
    crystallographicVoidFraction = Math.max(0, 1 - atomicPackingFactor);
    specificCrystallographicVoidVolumeCm3PerG =
      crystallographicVoidFraction / rhoCalcGPerCm3;
  }

  let voidPorosityFraction: number | null = null;
  if (
    bulkVoidPorosityFraction !== null &&
    crystallographicVoidFraction !== null
  ) {
    voidPorosityFraction =
      1 -
      (1 - bulkVoidPorosityFraction) * (1 - crystallographicVoidFraction);
  } else if (crystallographicVoidFraction !== null) {
    voidPorosityFraction = crystallographicVoidFraction;
  } else if (bulkVoidPorosityFraction !== null) {
    voidPorosityFraction = bulkVoidPorosityFraction;
  }

  return {
    volumeA3,
    volumeCm3,
    formulaMolarMassGPerMol: molarMass,
    formulaUnitsZ,
    zWasInferredFromDensity,
    zFromBulkOrMeasuredDensity,
    volumePerFormulaUnitA3,
    unitCellMassG,
    rhoCalcGPerCm3,
    rhoCalcKgPerM3,
    bulkOrMeasuredDensityGPerCm3: bulkDensity ?? null,
    relativeDensityFraction,
    bulkVoidPorosityFraction,
    occupiedVolumePerCellA3,
    crystallographicVoidVolumePerCellA3,
    atomicPackingFactor,
    crystallographicVoidFraction,
    specificCrystallographicVoidVolumeCm3PerG,
    voidPorosityFraction,
  };
}

// ============================================================================
// 4. Unified Crystallographic Unit-Cell, Diffraction & Density Analyzer
// ============================================================================

/**
 * End-to-end crystallographic evaluation combining direct/reciprocal metric tensors
 * `G` & `G*`, unit-cell volume `V`, optional `(h k l)` interplanar spacings `d_hkl`
 * & Bragg `2θ` diffraction angles, formula units `Z`, X-ray density `ρ_calc`, and
 * void porosity fraction.
 */
export function analyzeUnitCellCrystallography(
  input: AnalyzeUnitCellCrystallographyInput,
): UnitCellCrystallographyReport {
  const metrics = computeUnitCellMetrics(input.cell);

  const reflections =
    input.reflections !== undefined
      ? computeDhklBatch(metrics, input.reflections, {
          wavelengthA: input.wavelengthA,
          diffractionOrder: input.diffractionOrder,
          sortByDSpacingDesc: input.sortReflectionsByDSpacingDesc,
        })
      : [];

  const densityAndPorosity =
    input.formulaMolarMassGPerMol !== undefined
      ? computeTheoreticalDensityAndPorosity({
          cell: metrics,
          formulaMolarMassGPerMol: input.formulaMolarMassGPerMol,
          formulaUnitsZ: input.formulaUnitsZ,
          bulkOrMeasuredDensityGPerCm3: input.bulkOrMeasuredDensityGPerCm3,
          atomSpheres: input.atomSpheres,
          occupiedVolumePerCellA3: input.occupiedVolumePerCellA3,
        })
      : null;

  return {
    metrics,
    reflections,
    densityAndPorosity,
  };
}
