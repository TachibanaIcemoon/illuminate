/**
 * Computational Materials 3rd-Order Birch-Murnaghan Equation of State (E(V))
 * & Plane-Wave DFT Convergence Auditor (ENCUT & k-Mesh meV/atom Gate).
 *
 * Physics & Numerical Foundations:
 * - Finite Eulerian strain:
 *     f(V) = 0.5 * ((V0 / V)^(2/3) - 1)
 * - 3rd-Order Birch-Murnaghan (BM3) internal/total energy (Birch, Phys. Rev. 71, 809, 1947):
 *     E(V) = E0 + (9 / 16) * V0 * B0 * { [(V0/V)^(2/3) - 1]^3 * B0' + [(V0/V)^(2/3) - 1]^2 * [6 - 4*(V0/V)^(2/3)] }
 *          = E0 + (9 / 2)  * V0 * B0 * [ f^2 + (B0' - 4) * f^3 ]
 * - Hydrostatic pressure P(V) = -dE/dV:
 *     P(V) = 3 * B0 * f * (1 + 2*f)^(5/2) * [ 1 + (3/2) * (B0' - 4) * f ]
 * - Isothermal volume-dependent bulk modulus B(V) = -V * dP/dV:
 *     B(V) = B0 * (1 + 2*f)^(5/2) * [ 1 + (3*B0' - 5)*f + (27/2)*(B0' - 4)*f^2 ]
 * - Unit conversion:
 *     1 eV / Å^3 = 160.21766208 GPa
 */

/** Exact pressure/modulus conversion factor: 1 eV / Å^3 in GPa. */
export const EV_PER_A3_TO_GPA = 160.21766208;

/** Energy unit conversion: 1 eV = 1000 meV. */
export const EV_TO_MEV = 1000;

/** Canonical pressure derivative B0' for the 2nd-order Birch-Murnaghan limit. */
export const BM2_CANONICAL_B0_PRIME = 4.0;

export type CubicCellConvention =
  | "conventional-cubic"
  | "primitive-bcc"
  | "primitive-fcc"
  | "general";

export interface EnergyVolumeDataPoint {
  /** Unit-cell volume V in Å^3. */
  volumeA3: number;
  /** DFT total energy E(V) in eV. */
  energyEv: number;
  /** Optional structure/strain point identifier. */
  label?: string;
}

export interface BirchMurnaghanFitOptions {
  /** Number of atoms in the unit cell (enables per-atom V0, E0, and meV/atom fit residuals). */
  atomCount?: number;
  /**
   * Optional fixed pressure derivative B0' (e.g., 4.0 for 2nd-order Birch-Murnaghan).
   * When omitted, full 4-parameter 3rd-order Birch-Murnaghan (E0, V0, B0, B0') is fitted.
   */
  fixedB0Prime?: number;
  /**
   * Optional cubic cell convention to extract conventional cubic lattice constant a0 (Å):
   * - "conventional-cubic": a0 = V0^(1/3)
   * - "primitive-bcc":      a0 = (2 * V0)^(1/3)
   * - "primitive-fcc":      a0 = (4 * V0)^(1/3) (covers FCC, diamond cubic, zincblende, rocksalt primitive cells)
   * - "general":            cubicLatticeConstantA = null
   */
  cellType?: CubicCellConvention;
  /** Maximum Levenberg-Marquardt nonlinear refinement iterations (default: 200). */
  maxIterations?: number;
  /** Parameter/gradient convergence tolerance (default: 1e-12). */
  tolerance?: number;
}

export interface BirchMurnaghanParameters {
  /** Equilibrium unit-cell volume V0 (Å^3). */
  v0A3: number;
  /** Equilibrium minimum energy E0 (eV). */
  e0Ev: number;
  /** Equilibrium isothermal bulk modulus B0 (GPa). */
  b0GPa: number;
  /** Equilibrium isothermal bulk modulus B0 (eV/Å^3). */
  b0EvPerA3: number;
  /** Equilibrium pressure derivative of bulk modulus B0' = (dB/dP)|_{P=0} (dimensionless). */
  b0Prime: number;
}

export interface BirchMurnaghanPolynomialSeed {
  /** Seed equilibrium volume V0 (Å^3) obtained from V^(-2/3) polynomial extremum & Eulerian refinement. */
  v0SeedA3: number;
  /** Seed equilibrium energy E0 (eV). */
  e0SeedEv: number;
  /** Seed bulk modulus B0 (GPa). */
  b0SeedGPa: number;
  /** Seed pressure derivative B0'. */
  b0PrimeSeed: number;
  /** Eulerian strain polynomial coefficients [a0, a1, a2, a3] for E(f) = a0 + a1*f + a2*f^2 + a3*f^3. */
  eulerianPolynomialCoeffs: readonly [number, number, number, number];
}

export interface BirchMurnaghanUncertainties {
  /** 1-sigma asymptotic standard error on V0 (Å^3). */
  v0StdErrA3: number;
  /** 1-sigma asymptotic standard error on E0 (eV). */
  e0StdErrEv: number;
  /** 1-sigma asymptotic standard error on B0 (GPa). */
  b0StdErrGPa: number;
  /** 1-sigma asymptotic standard error on B0' (0 when fixedB0Prime is specified). */
  b0PrimeStdErr: number;
}

export interface BirchMurnaghanResidualPoint {
  volumeA3: number;
  observedEnergyEv: number;
  fittedEnergyEv: number;
  /** Residual (fitted - observed) in meV. */
  residualMeV: number;
  /** Residual (fitted - observed) in meV/atom when atomCount is supplied, else null. */
  residualMeVPerAtom: number | null;
  /** Finite Eulerian strain f = 0.5 * ((V0 / V)^(2/3) - 1) at converged V0. */
  eulerianStrainF: number;
  /** Fitted hydrostatic pressure P(V) in GPa at this volume. */
  fittedPressureGPa: number;
  label?: string;
}

export interface BirchMurnaghanFitResult extends BirchMurnaghanParameters {
  /** EOS expansion order (2 when fixedB0Prime === 4, otherwise 3). */
  eosOrder: 2 | 3;
  /** Equilibrium volume per atom (Å^3/atom) if atomCount was provided, else null. */
  v0PerAtomA3: number | null;
  /** Equilibrium energy per atom (eV/atom) if atomCount was provided, else null. */
  e0PerAtomEv: number | null;
  /** Conventional cubic lattice constant a0 (Å) if cellType is cubic, else null. */
  cubicLatticeConstantA: number | null;
  /** Effective cube root of equilibrium cell volume V0^(1/3) (Å). */
  effectiveCubicEdgeA: number;
  /** Coefficient of determination R^2. */
  rSquared: number;
  /** Degrees-of-freedom adjusted R^2. */
  adjustedRSquared: number;
  /** Sum of squared energy residuals (eV^2). */
  ssrEv2: number;
  /** Root-mean-square energy residual across the cell (meV). */
  rmseMeV: number;
  /** Root-mean-square energy residual per atom (meV/atom) if atomCount was provided, else null. */
  rmseMeVPerAtom: number | null;
  /** Maximum absolute energy residual (meV). */
  maxAbsResidualMeV: number;
  /** Maximum absolute energy residual per atom (meV/atom) if atomCount was provided, else null. */
  maxAbsResidualMeVPerAtom: number | null;
  /** Asymptotic 1-sigma standard errors when N > freeParameters, else null. */
  uncertainties: BirchMurnaghanUncertainties | null;
  /** Initial Eulerian-strain polynomial seed prior to Levenberg-Marquardt refinement. */
  polynomialSeed: BirchMurnaghanPolynomialSeed;
  /** Number of Levenberg-Marquardt iterations executed. */
  iterations: number;
  /** True if nonlinear refinement converged cleanly within maxIterations. */
  converged: boolean;
  /** Point-by-point EOS evaluation and residuals sorted ascending by volumeA3. */
  points: BirchMurnaghanResidualPoint[];
  /** Physical & numerical quality audit warnings (strain range, bracketing, anomalous B0'). */
  warnings: string[];
}

export interface BirchMurnaghanStatePoint {
  volumeA3: number;
  eulerianStrainF: number;
  energyEv: number;
  pressureGPa: number;
  pressureEvPerA3: number;
  bulkModulusGPa: number;
  /** Thermodynamic enthalpy H = E + P * V in eV (T = 0 K static DFT). */
  enthalpyEv: number;
}

export interface EncutConvergencePointInput {
  /** Plane-wave cutoff kinetic energy ENCUT (eV). */
  encutEv: number;
  /** Total DFT cell energy E_tot (eV). */
  totalEnergyEv: number;
}

export interface EncutConvergenceConfig {
  /** Number of atoms in the DFT simulation cell. */
  atomCount: number;
  /** Target convergence gate threshold in meV/atom (default: 1.0 meV/atom). */
  thresholdMeVPerAtom?: number;
  /**
   * Optional maximum pseudopotential ENMAX (eV) across species in the cell.
   * Used to enforce Pulay-stress safe cutoff (eosPulayFactor * ENMAX) for variable-volume EOS runs.
   */
  enmaxEv?: number;
  /** Multiplier on ENMAX required for Pulay-stress-free EOS calculations (default: 1.3). */
  eosPulayFactor?: number;
}

export interface EncutEvaluatedPoint {
  encutEv: number;
  totalEnergyEv: number;
  energyPerAtomEv: number;
  signedDiffFromRefMeVPerAtom: number;
  absDiffFromRefMeVPerAtom: number;
  stepDiffMeVPerAtom: number | null;
  /** Worst |e_j - e_ref| (meV/atom) across the tail j >= i. */
  tailMaxDiffMeVPerAtom: number;
  /** True iff at least one higher verification cutoff exists (i < N - 1) and tailMaxDiffMeVPerAtom <= threshold. */
  withinGate: boolean;
}

export interface EncutConvergenceReport {
  converged: boolean;
  thresholdMeVPerAtom: number;
  referenceEncutEv: number;
  referenceEnergyPerAtomEv: number;
  /** Lowest ENCUT (eV) passing the tail-envelope meV/atom gate, or null if unconverged. */
  recommendedEncutEv: number | null;
  /** Pulay-stress safe ENCUT = eosPulayFactor * enmaxEv (eV) if enmaxEv was given, else null. */
  eosPulaySafeEncutEv: number | null;
  /** Production EOS ENCUT: max(recommendedEncutEv, eosPulaySafeEncutEv) when EOS gate passes, else null. */
  recommendedEosEncutEv: number | null;
  /** True when converged and (if enmaxEv provided) referenceEncutEv >= eosPulaySafeEncutEv. */
  eosPulayGatePassed: boolean;
  /** Residual error (meV/atom) at recommendedEncutEv, or second-highest cutoff tail error if unconverged. */
  residualAtRecommendedMeVPerAtom: number;
  /** True if total energy changes monotonically (non-increasing or non-decreasing within 1e-6 meV/atom) with ENCUT. */
  isMonotonicEnergy: boolean;
  points: EncutEvaluatedPoint[];
  warnings: string[];
}

export interface KMeshConvergencePointInput {
  /** Brillouin-zone k-point mesh [kx, ky, kz] or string like "8x8x8" / "8×8×8" / "8 8 8". */
  kMesh: readonly [number, number, number] | string;
  /** Total DFT cell energy E_tot (eV). */
  totalEnergyEv: number;
  /** Optional symmetry-reduced irreducible k-point count in the IBZ. */
  irreducibleKPoints?: number;
}

export interface KMeshConvergenceConfig {
  /** Number of atoms in the DFT simulation cell. */
  atomCount: number;
  /** Target convergence gate threshold in meV/atom (default: 1.0 meV/atom). */
  thresholdMeVPerAtom?: number;
  /** Optional direct lattice vector lengths [a, b, c] (Å) to compute max reciprocal spacing 2*pi/(a_i * k_i) (Å^-1). */
  latticeLengthsA?: readonly [number, number, number];
}

export interface KMeshEvaluatedPoint {
  kMesh: readonly [number, number, number];
  kMeshLabel: string;
  totalKPoints: number;
  /** k-points per reciprocal atom (kx * ky * kz * atomCount). */
  kppa: number;
  irreducibleKPoints: number | null;
  /** Maximum reciprocal-space grid spacing max_i(2*pi / (L_i * k_i)) in Å^-1 if latticeLengthsA provided, else null. */
  maxKSpacingPerA: number | null;
  totalEnergyEv: number;
  energyPerAtomEv: number;
  signedDiffFromRefMeVPerAtom: number;
  absDiffFromRefMeVPerAtom: number;
  stepDiffMeVPerAtom: number | null;
  tailMaxDiffMeVPerAtom: number;
  withinGate: boolean;
}

export interface KMeshConvergenceReport {
  converged: boolean;
  thresholdMeVPerAtom: number;
  referenceKMesh: readonly [number, number, number];
  referenceKMeshLabel: string;
  referenceKppa: number;
  referenceEnergyPerAtomEv: number;
  recommendedKMesh: readonly [number, number, number] | null;
  recommendedKMeshLabel: string | null;
  recommendedKppa: number | null;
  recommendedMaxKSpacingPerA: number | null;
  residualAtRecommendedMeVPerAtom: number;
  /** True if step-to-step energy differences change sign (typical of metallic Fermi-surface oscillations). */
  isOscillatory: boolean;
  points: KMeshEvaluatedPoint[];
  warnings: string[];
}

export interface DftConvergenceGateInput {
  atomCount: number;
  thresholdMeVPerAtom?: number;
  enmaxEv?: number;
  eosPulayFactor?: number;
  latticeLengthsA?: readonly [number, number, number];
  encutSeries?: ReadonlyArray<EncutConvergencePointInput>;
  kMeshSeries?: ReadonlyArray<KMeshConvergencePointInput>;
}

export interface DftConvergenceGateReport {
  /** True iff at least one series was supplied, every supplied series converged, and Pulay EOS gate passed. */
  gatePassed: boolean;
  thresholdMeVPerAtom: number;
  encutReport: EncutConvergenceReport | null;
  kMeshReport: KMeshConvergenceReport | null;
  /** Worst-case linear sum of residual basis + k-mesh errors (meV/atom) when gatePassed, else null. */
  combinedLinearErrorBoundMeVPerAtom: number | null;
  /** Root-sum-square (quadrature) combined residual error (meV/atom) when gatePassed, else null. */
  combinedQuadratureErrorMeVPerAtom: number | null;
  blockingReasons: string[];
}

/**
 * Computes the finite Eulerian strain f = 0.5 * ((V0 / V)^(2/3) - 1).
 * Positive f corresponds to hydrostatic compression (V < V0); negative f to expansion (V > V0).
 */
export function computeEulerianStrain(volumeA3: number, v0A3: number): number {
  if (!Number.isFinite(volumeA3) || volumeA3 <= 0) {
    throw new Error(`Volume V must be a finite positive number (got ${String(volumeA3)} Å^3).`);
  }
  if (!Number.isFinite(v0A3) || v0A3 <= 0) {
    throw new Error(`Reference equilibrium volume V0 must be a finite positive number (got ${String(v0A3)} Å^3).`);
  }
  return 0.5 * (Math.pow(v0A3 / volumeA3, 2 / 3) - 1);
}

/**
 * Evaluates 3rd-order Birch-Murnaghan energy E(V), hydrostatic pressure P(V) = -dE/dV,
 * isothermal bulk modulus B(V) = -V*(dP/dV), and static enthalpy H(V) = E(V) + P(V)*V.
 */
export function evaluateBirchMurnaghanState(
  volumeA3: number,
  params: Pick<BirchMurnaghanParameters, "v0A3" | "e0Ev" | "b0GPa" | "b0Prime">,
): BirchMurnaghanStatePoint {
  if (!Number.isFinite(params.e0Ev)) {
    throw new Error(`Equilibrium energy E0 must be finite (got ${String(params.e0Ev)}).`);
  }
  if (!Number.isFinite(params.b0GPa) || params.b0GPa <= 0) {
    throw new Error(`Bulk modulus B0 must be finite and positive (got ${String(params.b0GPa)} GPa).`);
  }
  if (!Number.isFinite(params.b0Prime)) {
    throw new Error(`Pressure derivative B0' must be finite (got ${String(params.b0Prime)}).`);
  }

  const f = computeEulerianStrain(volumeA3, params.v0A3);
  const onePlus2f = 1 + 2 * f;
  const b0EvPerA3 = params.b0GPa / EV_PER_A3_TO_GPA;
  const dm4 = params.b0Prime - 4;

  const energyEv = params.e0Ev + 4.5 * params.v0A3 * b0EvPerA3 * f * f * (1 + dm4 * f);
  const onePlus2fPow25 = Math.pow(onePlus2f, 2.5);
  const pressureEvPerA3 = 3 * b0EvPerA3 * f * onePlus2fPow25 * (1 + 1.5 * dm4 * f);
  const pressureGPa = pressureEvPerA3 * EV_PER_A3_TO_GPA;

  const c = 1.5 * dm4;
  const bulkModulusGPa = params.b0GPa * onePlus2fPow25 * (1 + (7 + 2 * c) * f + 9 * c * f * f);
  const enthalpyEv = energyEv + pressureEvPerA3 * volumeA3;

  return {
    volumeA3,
    eulerianStrainF: f,
    energyEv,
    pressureGPa,
    pressureEvPerA3,
    bulkModulusGPa,
    enthalpyEv,
  };
}

/**
 * Solves for the equilibrium compressed/expanded cell volume V(P) at a target hydrostatic
 * pressure P (GPa) on the mechanically stable branch (B(V) > 0) using bracketed Newton-Raphson.
 */
export function solveBirchMurnaghanVolumeAtPressure(
  targetPressureGPa: number,
  params: Pick<BirchMurnaghanParameters, "v0A3" | "e0Ev" | "b0GPa" | "b0Prime">,
  pressureToleranceGPa = 1e-10,
): BirchMurnaghanStatePoint {
  if (!Number.isFinite(targetPressureGPa)) {
    throw new Error(`Target pressure must be finite (got ${String(targetPressureGPa)} GPa).`);
  }
  if (!Number.isFinite(pressureToleranceGPa) || pressureToleranceGPa <= 0) {
    throw new Error(`Pressure tolerance must be positive (got ${String(pressureToleranceGPa)} GPa).`);
  }

  const atZero = evaluateBirchMurnaghanState(params.v0A3, params);
  if (Math.abs(targetPressureGPa) <= pressureToleranceGPa) {
    return atZero;
  }

  let vLow = params.v0A3;
  let vHigh = params.v0A3;

  if (targetPressureGPa > 0) {
    // Compression: V < V0 => P(V) > 0
    vHigh = params.v0A3;
    let factor = 0.9;
    let bracketed = false;
    for (let step = 0; step < 60; step++) {
      vLow = params.v0A3 * factor;
      const st = evaluateBirchMurnaghanState(vLow, params);
      if (st.bulkModulusGPa <= 0) {
        throw new Error(
          `BM3 EOS loses mechanical stability (B(V) <= 0) before reaching ${targetPressureGPa} GPa (B0' = ${params.b0Prime}).`,
        );
      }
      if (st.pressureGPa >= targetPressureGPa) {
        bracketed = true;
        break;
      }
      vHigh = vLow;
      factor *= 0.82;
    }
    if (!bracketed) {
      throw new Error(`Unable to bracket target compression pressure ${targetPressureGPa} GPa.`);
    }
  } else {
    // Tension (negative pressure): V > V0 => P(V) < 0 up to spinodal cavitation limit B(V) = 0
    vLow = params.v0A3;
    let stepScale = 1.02;
    let bracketed = false;
    for (let step = 0; step < 80; step++) {
      const candidate = vLow * stepScale;
      const st = evaluateBirchMurnaghanState(candidate, params);
      if (st.bulkModulusGPa <= 0) {
        throw new Error(
          `Target tensile pressure ${targetPressureGPa} GPa exceeds spinodal cavitation limit where B(V) -> 0.`,
        );
      }
      if (st.pressureGPa <= targetPressureGPa) {
        vHigh = candidate;
        bracketed = true;
        break;
      }
      vLow = candidate;
      stepScale = 1.03;
    }
    if (!bracketed) {
      throw new Error(`Target tensile pressure ${targetPressureGPa} GPa is unreachable on the stable BM3 branch.`);
    }
  }

  // Hybrid safeguarded Newton-Raphson + bisection using exact dP/dV = -B(V) / V
  let v = 0.5 * (vLow + vHigh);
  for (let iter = 0; iter < 80; iter++) {
    const st = evaluateBirchMurnaghanState(v, params);
    const diff = st.pressureGPa - targetPressureGPa;
    if (Math.abs(diff) <= pressureToleranceGPa) {
      return st;
    }
    // P(V) is monotonically decreasing on the stable branch (dP/dV = -B/V < 0):
    // diff > 0 means P(v) > P_target => v is too small => move vLow up to v.
    if (diff > 0) {
      vLow = v;
    } else {
      vHigh = v;
    }

    const dPdV = -st.bulkModulusGPa / v;
    const newtonNext = dPdV < 0 ? v - diff / dPdV : 0.5 * (vLow + vHigh);
    if (newtonNext > vLow && newtonNext < vHigh) {
      v = newtonNext;
    } else {
      v = 0.5 * (vLow + vHigh);
    }
  }

  return evaluateBirchMurnaghanState(v, params);
}

/**
 * Fits 3rd-order (or fixed-B0' / 2nd-order) Birch-Murnaghan EOS to DFT energy-volume data (V_A3, E_eV)
 * via two-stage Eulerian strain polynomial seeding + Levenberg-Marquardt nonlinear least-squares refinement.
 */
export function fitBirchMurnaghanEos(
  dataPoints: ReadonlyArray<EnergyVolumeDataPoint>,
  options: BirchMurnaghanFitOptions = {},
): BirchMurnaghanFitResult {
  const fixedB0Prime = options.fixedB0Prime;
  if (fixedB0Prime !== undefined && !Number.isFinite(fixedB0Prime)) {
    throw new Error(`fixedB0Prime must be finite when provided (got ${String(fixedB0Prime)}).`);
  }
  const atomCount = options.atomCount;
  if (atomCount !== undefined && (!Number.isFinite(atomCount) || atomCount <= 0)) {
    throw new Error(`atomCount must be a positive finite number when provided (got ${String(atomCount)}).`);
  }

  const freeParamCount = fixedB0Prime === undefined ? 4 : 3;
  if (dataPoints.length < freeParamCount) {
    throw new Error(
      `Birch-Murnaghan fit requires at least ${freeParamCount} (V, E) points for ${freeParamCount} free parameters (got ${dataPoints.length}).`,
    );
  }

  const sortedPoints = [...dataPoints]
    .map((pt, idx) => {
      if (!Number.isFinite(pt.volumeA3) || pt.volumeA3 <= 0) {
        throw new Error(`Point ${idx} has invalid volumeA3 (${String(pt.volumeA3)}); expected V > 0 Å^3.`);
      }
      if (!Number.isFinite(pt.energyEv)) {
        throw new Error(`Point ${idx} has non-finite energyEv (${String(pt.energyEv)}).`);
      }
      return {
        volumeA3: pt.volumeA3,
        energyEv: pt.energyEv,
        ...(pt.label !== undefined ? { label: pt.label } : {}),
      };
    })
    .sort((a, b) => a.volumeA3 - b.volumeA3);

  let distinctVolumeCount = 1;
  for (let i = 1; i < sortedPoints.length; i++) {
    const prev = sortedPoints[i - 1]!;
    const curr = sortedPoints[i]!;
    if (Math.abs(curr.volumeA3 - prev.volumeA3) > 1e-10 * Math.max(1, curr.volumeA3)) {
      distinctVolumeCount++;
    }
  }
  if (distinctVolumeCount < freeParamCount) {
    throw new Error(
      `Birch-Murnaghan fit requires at least ${freeParamCount} distinct volumes (found ${distinctVolumeCount}).`,
    );
  }

  const maxIterations = options.maxIterations ?? 200;
  const tolerance = options.tolerance ?? 1e-12;

  // Stage 1: Seed V0 via centered V^(-2/3) polynomial extremum + Eulerian strain polynomial E(f)
  const polynomialSeed = computeEulerianPolynomialSeed(sortedPoints, fixedB0Prime);

  // Stage 2: Damped Gauss-Newton / Levenberg-Marquardt refinement on exact nonlinear BM3 equation
  let e0Ev = polynomialSeed.e0SeedEv;
  let v0A3 = polynomialSeed.v0SeedA3;
  let b0EvPerA3 = Math.max(1e-6, polynomialSeed.b0SeedGPa / EV_PER_A3_TO_GPA);
  let b0Prime = fixedB0Prime ?? polynomialSeed.b0PrimeSeed;

  const minVol = sortedPoints[0]!.volumeA3;
  const maxVol = sortedPoints[sortedPoints.length - 1]!.volumeA3;

  let currentEval = evaluateResidualsAndJacobian(sortedPoints, e0Ev, v0A3, b0EvPerA3, b0Prime, fixedB0Prime === undefined);
  let lambda = 1e-6;
  let iterations = 0;
  let converged = false;

  const initGradInf = maxAbsVector(currentEval.gradient);
  if (initGradInf <= tolerance || currentEval.ssr <= 1e-28) {
    converged = true;
  } else {
    for (let iter = 1; iter <= maxIterations; iter++) {
      iterations = iter;
      const gradInf = maxAbsVector(currentEval.gradient);
      if (gradInf <= tolerance) {
        converged = true;
        break;
      }

      let stepAccepted = false;
      for (let sub = 0; sub < 18; sub++) {
        const dampedHessian = buildMarquardtSystem(currentEval.jtj, lambda);
        const negGrad = currentEval.gradient.map((g) => -g);
        const delta = solveLinearSystem(dampedHessian, negGrad);

        if (delta !== null) {
          const candE0 = e0Ev + delta[0]!;
          const candV0 = v0A3 + delta[1]!;
          const candB0 = b0EvPerA3 + delta[2]!;
          const candB0Prime = fixedB0Prime !== undefined ? fixedB0Prime : b0Prime + delta[3]!;

          if (
            Number.isFinite(candE0) &&
            Number.isFinite(candV0) &&
            candV0 > 0.05 * minVol &&
            candV0 < 20 * maxVol &&
            Number.isFinite(candB0) &&
            candB0 > 1e-8 &&
            Number.isFinite(candB0Prime) &&
            Math.abs(candB0Prime) < 100
          ) {
            const candEval = evaluateResidualsAndJacobian(
              sortedPoints,
              candE0,
              candV0,
              candB0,
              candB0Prime,
              fixedB0Prime === undefined,
            );
            if (candEval.ssr < currentEval.ssr || (currentEval.ssr <= 1e-26 && candEval.ssr <= currentEval.ssr)) {
              const paramNorm = Math.hypot(e0Ev, v0A3, b0EvPerA3, b0Prime);
              const stepNorm = Math.hypot(...delta);
              e0Ev = candE0;
              v0A3 = candV0;
              b0EvPerA3 = candB0;
              b0Prime = candB0Prime;
              currentEval = candEval;
              lambda = Math.max(1e-15, lambda * 0.2);
              stepAccepted = true;

              if (
                stepNorm <= tolerance * (1 + paramNorm) ||
                maxAbsVector(currentEval.gradient) <= tolerance ||
                currentEval.ssr <= 1e-28
              ) {
                converged = true;
              }
              break;
            }
          }
        }
        lambda *= 10;
        if (lambda > 1e15) {
          break;
        }
      }

      if (converged) {
        break;
      }
      if (!stepAccepted && maxAbsVector(currentEval.gradient) <= 1e-8) {
        converged = true;
        break;
      }
      if (!stepAccepted && lambda > 1e15) {
        break;
      }
    }
  }

  const b0GPa = b0EvPerA3 * EV_PER_A3_TO_GPA;
  const n = sortedPoints.length;
  const ssrEv2 = currentEval.ssr;
  const rmseEv = Math.sqrt(ssrEv2 / n);
  const rmseMeV = rmseEv * EV_TO_MEV;

  const meanEnergy = sortedPoints.reduce((acc, pt) => acc + pt.energyEv, 0) / n;
  const sstEv2 = sortedPoints.reduce((acc, pt) => {
    const d = pt.energyEv - meanEnergy;
    return acc + d * d;
  }, 0);
  const rSquared = sstEv2 > 0 ? Math.max(0, 1 - ssrEv2 / sstEv2) : ssrEv2 <= 1e-24 ? 1 : 0;
  const adjustedRSquared = n > freeParamCount ? 1 - ((1 - rSquared) * (n - 1)) / (n - freeParamCount) : rSquared;

  // Parameter standard errors from covariance = s^2 * (J^T J)^(-1)
  let uncertainties: BirchMurnaghanUncertainties | null = null;
  if (n > freeParamCount) {
    const s2 = ssrEv2 / (n - freeParamCount);
    const invJtj = invertMatrixGaussJordan(currentEval.jtj);
    if (invJtj !== null) {
      uncertainties = {
        e0StdErrEv: Math.sqrt(Math.max(0, s2 * invJtj[0]![0]!)),
        v0StdErrA3: Math.sqrt(Math.max(0, s2 * invJtj[1]![1]!)),
        b0StdErrGPa: Math.sqrt(Math.max(0, s2 * invJtj[2]![2]!)) * EV_PER_A3_TO_GPA,
        b0PrimeStdErr: freeParamCount === 4 ? Math.sqrt(Math.max(0, s2 * invJtj[3]![3]!)) : 0,
      };
    }
  }

  let maxAbsResidualMeV = 0;
  let maxAbsEulerianStrain = 0;
  const residualPoints: BirchMurnaghanResidualPoint[] = sortedPoints.map((pt) => {
    const state = evaluateBirchMurnaghanState(pt.volumeA3, { v0A3, e0Ev, b0GPa, b0Prime });
    const residualMeV = (state.energyEv - pt.energyEv) * EV_TO_MEV;
    const absRes = Math.abs(residualMeV);
    if (absRes > maxAbsResidualMeV) {
      maxAbsResidualMeV = absRes;
    }
    const absStrain = Math.abs(state.eulerianStrainF);
    if (absStrain > maxAbsEulerianStrain) {
      maxAbsEulerianStrain = absStrain;
    }
    return {
      volumeA3: pt.volumeA3,
      observedEnergyEv: pt.energyEv,
      fittedEnergyEv: state.energyEv,
      residualMeV,
      residualMeVPerAtom: atomCount !== undefined ? residualMeV / atomCount : null,
      eulerianStrainF: state.eulerianStrainF,
      fittedPressureGPa: state.pressureGPa,
      ...(pt.label !== undefined ? { label: pt.label } : {}),
    };
  });

  const warnings: string[] = [];
  if (v0A3 < minVol || v0A3 > maxVol) {
    warnings.push(
      `Fitted equilibrium volume V0 (${v0A3.toFixed(4)} Å^3) lies outside sampled volume bracket [${minVol.toFixed(4)}, ${maxVol.toFixed(4)}] Å^3.`,
    );
  }
  if (maxAbsEulerianStrain > 0.1) {
    warnings.push(
      `Maximum |Eulerian strain f| = ${maxAbsEulerianStrain.toFixed(4)} exceeds 0.10; 3rd-order Birch-Murnaghan truncation bias may appear at large compressions.`,
    );
  }
  if ((maxVol - minVol) / v0A3 < 0.03) {
    warnings.push(
      `Sampled volume span (((Vmax - Vmin) / V0) = ${(((maxVol - minVol) / v0A3) * 100).toFixed(2)}%) is narrower than 3%, elevating uncertainty in B0'.`,
    );
  }
  if (b0Prime < 1.5 || b0Prime > 10.0) {
    warnings.push(
      `Fitted pressure derivative B0' (${b0Prime.toFixed(3)}) lies outside typical crystalline range [1.5, 10.0]; verify DFT Pulay stress or phase stability.`,
    );
  }

  const cellType = options.cellType ?? "general";
  let cubicLatticeConstantA: number | null = null;
  if (cellType === "conventional-cubic") {
    cubicLatticeConstantA = Math.cbrt(v0A3);
  } else if (cellType === "primitive-bcc") {
    cubicLatticeConstantA = Math.cbrt(2 * v0A3);
  } else if (cellType === "primitive-fcc") {
    cubicLatticeConstantA = Math.cbrt(4 * v0A3);
  }

  const eosOrder: 2 | 3 = fixedB0Prime !== undefined && Math.abs(fixedB0Prime - 4) <= 1e-12 ? 2 : 3;

  return {
    eosOrder,
    v0A3,
    e0Ev,
    b0GPa,
    b0EvPerA3,
    b0Prime,
    v0PerAtomA3: atomCount !== undefined ? v0A3 / atomCount : null,
    e0PerAtomEv: atomCount !== undefined ? e0Ev / atomCount : null,
    cubicLatticeConstantA,
    effectiveCubicEdgeA: Math.cbrt(v0A3),
    rSquared,
    adjustedRSquared,
    ssrEv2,
    rmseMeV,
    rmseMeVPerAtom: atomCount !== undefined ? rmseMeV / atomCount : null,
    maxAbsResidualMeV,
    maxAbsResidualMeVPerAtom: atomCount !== undefined ? maxAbsResidualMeV / atomCount : null,
    uncertainties,
    polynomialSeed,
    iterations,
    converged,
    points: residualPoints,
    warnings,
  };
}

/**
 * Audits a DFT plane-wave cutoff (ENCUT, eV) convergence scan against a strict tail-envelope
 * meV/atom gate and optional Pulay-stress variable-volume EOS requirement (ENCUT >= 1.3 * ENMAX).
 */
export function auditEncutConvergence(
  series: ReadonlyArray<EncutConvergencePointInput>,
  config: EncutConvergenceConfig,
): EncutConvergenceReport {
  if (!Number.isFinite(config.atomCount) || config.atomCount <= 0) {
    throw new Error(`atomCount must be a finite positive number (got ${String(config.atomCount)}).`);
  }
  const thresholdMeVPerAtom = config.thresholdMeVPerAtom ?? 1.0;
  if (!Number.isFinite(thresholdMeVPerAtom) || thresholdMeVPerAtom <= 0) {
    throw new Error(`thresholdMeVPerAtom must be positive (got ${String(thresholdMeVPerAtom)}).`);
  }
  if (series.length < 2) {
    throw new Error(`ENCUT convergence audit requires at least 2 cutoff points (got ${series.length}).`);
  }
  if (config.enmaxEv !== undefined && (!Number.isFinite(config.enmaxEv) || config.enmaxEv <= 0)) {
    throw new Error(`enmaxEv must be positive when provided (got ${String(config.enmaxEv)}).`);
  }
  const eosPulayFactor = config.eosPulayFactor ?? 1.3;
  if (!Number.isFinite(eosPulayFactor) || eosPulayFactor < 1.0) {
    throw new Error(`eosPulayFactor must be >= 1.0 (got ${String(eosPulayFactor)}).`);
  }

  const sorted = [...series]
    .map((pt, idx) => {
      if (!Number.isFinite(pt.encutEv) || pt.encutEv <= 0) {
        throw new Error(`ENCUT point ${idx} must have encutEv > 0 (got ${String(pt.encutEv)}).`);
      }
      if (!Number.isFinite(pt.totalEnergyEv)) {
        throw new Error(`ENCUT point ${idx} has non-finite totalEnergyEv (${String(pt.totalEnergyEv)}).`);
      }
      return { encutEv: pt.encutEv, totalEnergyEv: pt.totalEnergyEv };
    })
    .sort((a, b) => a.encutEv - b.encutEv);

  for (let i = 1; i < sorted.length; i++) {
    if (Math.abs(sorted[i]!.encutEv - sorted[i - 1]!.encutEv) <= 1e-9) {
      throw new Error(`Duplicate ENCUT value detected (${sorted[i]!.encutEv} eV).`);
    }
  }

  const n = sorted.length;
  const refPoint = sorted[n - 1]!;
  const refEnergyPerAtomEv = refPoint.totalEnergyEv / config.atomCount;

  const absDiffs = sorted.map(
    (pt) => Math.abs(pt.totalEnergyEv / config.atomCount - refEnergyPerAtomEv) * EV_TO_MEV,
  );
  const tailMaxDiffs = new Array<number>(n).fill(0);
  let runningMax = 0;
  for (let i = n - 1; i >= 0; i--) {
    runningMax = Math.max(runningMax, absDiffs[i]!);
    tailMaxDiffs[i] = runningMax;
  }

  let nonIncreasing = true;
  let nonDecreasing = true;
  const evaluatedPoints: EncutEvaluatedPoint[] = sorted.map((pt, i) => {
    const energyPerAtomEv = pt.totalEnergyEv / config.atomCount;
    const signedDiffFromRefMeVPerAtom = (energyPerAtomEv - refEnergyPerAtomEv) * EV_TO_MEV;
    const absDiffFromRefMeVPerAtom = absDiffs[i]!;
    let stepDiffMeVPerAtom: number | null = null;
    if (i > 0) {
      const prevPerAtom = sorted[i - 1]!.totalEnergyEv / config.atomCount;
      const signedStep = (energyPerAtomEv - prevPerAtom) * EV_TO_MEV;
      if (signedStep > 1e-6) {
        nonIncreasing = false;
      }
      if (signedStep < -1e-6) {
        nonDecreasing = false;
      }
      stepDiffMeVPerAtom = Math.abs(signedStep);
    }
    const tailMaxDiffMeVPerAtom = tailMaxDiffs[i]!;
    const withinGate = i < n - 1 && tailMaxDiffMeVPerAtom <= thresholdMeVPerAtom;
    return {
      encutEv: pt.encutEv,
      totalEnergyEv: pt.totalEnergyEv,
      energyPerAtomEv,
      signedDiffFromRefMeVPerAtom,
      absDiffFromRefMeVPerAtom,
      stepDiffMeVPerAtom,
      tailMaxDiffMeVPerAtom,
      withinGate,
    };
  });

  const firstPassing = evaluatedPoints.find((pt) => pt.withinGate) ?? null;
  const converged = firstPassing !== null;
  const recommendedEncutEv = firstPassing ? firstPassing.encutEv : null;
  const residualAtRecommendedMeVPerAtom = firstPassing
    ? firstPassing.tailMaxDiffMeVPerAtom
    : evaluatedPoints[n - 2]!.tailMaxDiffMeVPerAtom;

  const isMonotonicEnergy = nonIncreasing || nonDecreasing;
  const eosPulaySafeEncutEv = config.enmaxEv !== undefined ? eosPulayFactor * config.enmaxEv : null;

  const warnings: string[] = [];
  if (!isMonotonicEnergy) {
    warnings.push(
      `Total energy is non-monotonic with respect to ENCUT; inspect FFT grid wrap-around or PAW augmentation cutoff (PREC/ENAUG).`,
    );
  }

  let eosPulayGatePassed = converged;
  let recommendedEosEncutEv: number | null = recommendedEncutEv;

  if (eosPulaySafeEncutEv !== null) {
    if (refPoint.encutEv + 1e-9 < eosPulaySafeEncutEv) {
      eosPulayGatePassed = false;
      recommendedEosEncutEv = null;
      warnings.push(
        `Highest tested ENCUT (${refPoint.encutEv.toFixed(1)} eV) is below Pulay-stress safe EOS cutoff ${eosPulayFactor.toFixed(2)} * ENMAX (${eosPulaySafeEncutEv.toFixed(1)} eV).`,
      );
    } else if (recommendedEncutEv !== null) {
      recommendedEosEncutEv = Math.max(recommendedEncutEv, eosPulaySafeEncutEv);
      if (recommendedEncutEv < eosPulaySafeEncutEv) {
        warnings.push(
          `Fixed-cell energy converged at ${recommendedEncutEv.toFixed(1)} eV, elevated to ${recommendedEosEncutEv.toFixed(1)} eV (${eosPulayFactor.toFixed(2)} * ENMAX) to suppress Pulay stress in EOS volume scans.`,
        );
      }
    } else {
      eosPulayGatePassed = false;
      recommendedEosEncutEv = null;
    }
  }

  if (!converged) {
    warnings.push(
      `ENCUT series did not converge within ${thresholdMeVPerAtom.toFixed(3)} meV/atom (penultimate residual = ${residualAtRecommendedMeVPerAtom.toFixed(3)} meV/atom vs ${refPoint.encutEv.toFixed(1)} eV).`,
    );
  }

  return {
    converged,
    thresholdMeVPerAtom,
    referenceEncutEv: refPoint.encutEv,
    referenceEnergyPerAtomEv: refEnergyPerAtomEv,
    recommendedEncutEv,
    eosPulaySafeEncutEv,
    recommendedEosEncutEv,
    eosPulayGatePassed,
    residualAtRecommendedMeVPerAtom,
    isMonotonicEnergy,
    points: evaluatedPoints,
    warnings,
  };
}

/**
 * Parses a k-point grid specification ([kx, ky, kz] or "8x8x8" / "8×8×8" / "8 8 8") into positive integers.
 */
export function parseKMeshTriplet(kMesh: readonly [number, number, number] | string): [number, number, number] {
  let parts: number[];
  if (typeof kMesh === "string") {
    const tokens = kMesh
      .trim()
      .split(/[xX×,\s]+/)
      .filter((t) => t.length > 0);
    if (tokens.length !== 3) {
      throw new Error(`Invalid k-mesh string "${kMesh}"; expected 3 positive integers such as "8x8x8".`);
    }
    parts = tokens.map((tok) => Number(tok));
  } else {
    if (kMesh.length !== 3) {
      throw new Error(`kMesh tuple must contain exactly 3 integers.`);
    }
    parts = [kMesh[0], kMesh[1], kMesh[2]];
  }

  for (const val of parts) {
    if (!Number.isInteger(val) || val <= 0) {
      throw new Error(`Invalid k-mesh division (${String(val)}); divisions must be positive integers.`);
    }
  }
  return [parts[0]!, parts[1]!, parts[2]!];
}

/**
 * Audits a Brillouin-zone k-mesh convergence scan against a strict tail-envelope meV/atom gate,
 * safeguarding against false crossings during Fermi-surface oscillations.
 */
export function auditKMeshConvergence(
  series: ReadonlyArray<KMeshConvergencePointInput>,
  config: KMeshConvergenceConfig,
): KMeshConvergenceReport {
  if (!Number.isFinite(config.atomCount) || config.atomCount <= 0) {
    throw new Error(`atomCount must be a finite positive number (got ${String(config.atomCount)}).`);
  }
  const thresholdMeVPerAtom = config.thresholdMeVPerAtom ?? 1.0;
  if (!Number.isFinite(thresholdMeVPerAtom) || thresholdMeVPerAtom <= 0) {
    throw new Error(`thresholdMeVPerAtom must be positive (got ${String(thresholdMeVPerAtom)}).`);
  }
  if (series.length < 2) {
    throw new Error(`k-mesh convergence audit requires at least 2 k-point grids (got ${series.length}).`);
  }

  const latticeLengths = config.latticeLengthsA;
  if (latticeLengths !== undefined) {
    if (
      latticeLengths.length !== 3 ||
      !latticeLengths.every((len) => Number.isFinite(len) && len > 0)
    ) {
      throw new Error(`latticeLengthsA must contain 3 positive finite lengths [a, b, c] in Å.`);
    }
  }

  const parsed = series
    .map((pt, idx) => {
      if (!Number.isFinite(pt.totalEnergyEv)) {
        throw new Error(`k-mesh point ${idx} has non-finite totalEnergyEv (${String(pt.totalEnergyEv)}).`);
      }
      if (
        pt.irreducibleKPoints !== undefined &&
        (!Number.isInteger(pt.irreducibleKPoints) || pt.irreducibleKPoints <= 0)
      ) {
        throw new Error(`irreducibleKPoints must be a positive integer when provided.`);
      }
      const triplet = parseKMeshTriplet(pt.kMesh);
      const totalKPoints = triplet[0] * triplet[1] * triplet[2];
      const label = `${triplet[0]}x${triplet[1]}x${triplet[2]}`;
      const maxKSpacingPerA =
        latticeLengths !== undefined
          ? Math.max(
              (2 * Math.PI) / (latticeLengths[0] * triplet[0]),
              (2 * Math.PI) / (latticeLengths[1] * triplet[1]),
              (2 * Math.PI) / (latticeLengths[2] * triplet[2]),
            )
          : null;
      return {
        kMesh: triplet as readonly [number, number, number],
        kMeshLabel: label,
        totalKPoints,
        kppa: totalKPoints * config.atomCount,
        irreducibleKPoints: pt.irreducibleKPoints ?? null,
        maxKSpacingPerA,
        totalEnergyEv: pt.totalEnergyEv,
      };
    })
    .sort((a, b) => {
      if (a.totalKPoints !== b.totalKPoints) {
        return a.totalKPoints - b.totalKPoints;
      }
      const sumA = a.kMesh[0] + a.kMesh[1] + a.kMesh[2];
      const sumB = b.kMesh[0] + b.kMesh[1] + b.kMesh[2];
      return sumA - sumB;
    });

  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i]!.kMeshLabel === parsed[i - 1]!.kMeshLabel) {
      throw new Error(`Duplicate k-mesh grid detected (${parsed[i]!.kMeshLabel}).`);
    }
  }

  const n = parsed.length;
  const ref = parsed[n - 1]!;
  const refEnergyPerAtomEv = ref.totalEnergyEv / config.atomCount;

  const absDiffs = parsed.map(
    (pt) => Math.abs(pt.totalEnergyEv / config.atomCount - refEnergyPerAtomEv) * EV_TO_MEV,
  );
  const tailMaxDiffs = new Array<number>(n).fill(0);
  let runningMax = 0;
  for (let i = n - 1; i >= 0; i--) {
    runningMax = Math.max(runningMax, absDiffs[i]!);
    tailMaxDiffs[i] = runningMax;
  }

  let isOscillatory = false;
  let prevSignedStep: number | null = null;

  const evaluatedPoints: KMeshEvaluatedPoint[] = parsed.map((pt, i) => {
    const energyPerAtomEv = pt.totalEnergyEv / config.atomCount;
    const signedDiffFromRefMeVPerAtom = (energyPerAtomEv - refEnergyPerAtomEv) * EV_TO_MEV;
    const absDiffFromRefMeVPerAtom = absDiffs[i]!;
    let stepDiffMeVPerAtom: number | null = null;
    if (i > 0) {
      const prevPerAtom = parsed[i - 1]!.totalEnergyEv / config.atomCount;
      const signedStep = (energyPerAtomEv - prevPerAtom) * EV_TO_MEV;
      if (
        prevSignedStep !== null &&
        ((prevSignedStep > 1e-6 && signedStep < -1e-6) || (prevSignedStep < -1e-6 && signedStep > 1e-6))
      ) {
        isOscillatory = true;
      }
      if (Math.abs(signedStep) > 1e-6) {
        prevSignedStep = signedStep;
      }
      stepDiffMeVPerAtom = Math.abs(signedStep);
    }
    const tailMaxDiffMeVPerAtom = tailMaxDiffs[i]!;
    const withinGate = i < n - 1 && tailMaxDiffMeVPerAtom <= thresholdMeVPerAtom;
    return {
      ...pt,
      energyPerAtomEv,
      signedDiffFromRefMeVPerAtom,
      absDiffFromRefMeVPerAtom,
      stepDiffMeVPerAtom,
      tailMaxDiffMeVPerAtom,
      withinGate,
    };
  });

  const firstPassing = evaluatedPoints.find((pt) => pt.withinGate) ?? null;
  const converged = firstPassing !== null;

  const warnings: string[] = [];
  if (isOscillatory) {
    warnings.push(
      `Oscillatory k-mesh energy convergence detected; tail-envelope criterion applied to prevent premature false-crossing selection.`,
    );
  }
  if (!converged) {
    warnings.push(
      `k-mesh series did not converge within ${thresholdMeVPerAtom.toFixed(3)} meV/atom (penultimate tail error = ${evaluatedPoints[n - 2]!.tailMaxDiffMeVPerAtom.toFixed(3)} meV/atom vs ${ref.kMeshLabel}).`,
    );
  }

  return {
    converged,
    thresholdMeVPerAtom,
    referenceKMesh: ref.kMesh,
    referenceKMeshLabel: ref.kMeshLabel,
    referenceKppa: ref.kppa,
    referenceEnergyPerAtomEv: refEnergyPerAtomEv,
    recommendedKMesh: firstPassing ? firstPassing.kMesh : null,
    recommendedKMeshLabel: firstPassing ? firstPassing.kMeshLabel : null,
    recommendedKppa: firstPassing ? firstPassing.kppa : null,
    recommendedMaxKSpacingPerA: firstPassing ? firstPassing.maxKSpacingPerA : null,
    residualAtRecommendedMeVPerAtom: firstPassing
      ? firstPassing.tailMaxDiffMeVPerAtom
      : evaluatedPoints[n - 2]!.tailMaxDiffMeVPerAtom,
    isOscillatory,
    points: evaluatedPoints,
    warnings,
  };
}

/**
 * Combined DFT Convergence Gate for EOS & Thermodynamic Production Workflows:
 * Evaluates ENCUT and/or k-mesh series against a target meV/atom convergence threshold
 * and Pulay-stress variable-cell EOS cutoff criterion.
 */
export function auditDftConvergenceGate(input: DftConvergenceGateInput): DftConvergenceGateReport {
  const thresholdMeVPerAtom = input.thresholdMeVPerAtom ?? 1.0;
  if (!input.encutSeries && !input.kMeshSeries) {
    throw new Error(`auditDftConvergenceGate requires at least one of encutSeries or kMeshSeries.`);
  }

  const encutReport = input.encutSeries
    ? auditEncutConvergence(input.encutSeries, {
        atomCount: input.atomCount,
        thresholdMeVPerAtom,
        ...(input.enmaxEv !== undefined ? { enmaxEv: input.enmaxEv } : {}),
        ...(input.eosPulayFactor !== undefined ? { eosPulayFactor: input.eosPulayFactor } : {}),
      })
    : null;

  const kMeshReport = input.kMeshSeries
    ? auditKMeshConvergence(input.kMeshSeries, {
        atomCount: input.atomCount,
        thresholdMeVPerAtom,
        ...(input.latticeLengthsA !== undefined ? { latticeLengthsA: input.latticeLengthsA } : {}),
      })
    : null;

  const blockingReasons: string[] = [];
  if (encutReport !== null) {
    if (!encutReport.converged) {
      blockingReasons.push(
        `ENCUT convergence failed (${encutReport.residualAtRecommendedMeVPerAtom.toFixed(3)} meV/atom > ${thresholdMeVPerAtom.toFixed(3)} meV/atom).`,
      );
    } else if (!encutReport.eosPulayGatePassed) {
      blockingReasons.push(
        `ENCUT scan max (${encutReport.referenceEncutEv.toFixed(1)} eV) does not cover Pulay-safe EOS cutoff (${(encutReport.eosPulaySafeEncutEv ?? 0).toFixed(1)} eV).`,
      );
    }
  }

  if (kMeshReport !== null && !kMeshReport.converged) {
    blockingReasons.push(
      `k-mesh convergence failed (${kMeshReport.residualAtRecommendedMeVPerAtom.toFixed(3)} meV/atom > ${thresholdMeVPerAtom.toFixed(3)} meV/atom).`,
    );
  }

  const gatePassed = blockingReasons.length === 0;
  let combinedLinearErrorBoundMeVPerAtom: number | null = null;
  let combinedQuadratureErrorMeVPerAtom: number | null = null;

  if (gatePassed) {
    const eErr = encutReport ? encutReport.residualAtRecommendedMeVPerAtom : 0;
    const kErr = kMeshReport ? kMeshReport.residualAtRecommendedMeVPerAtom : 0;
    combinedLinearErrorBoundMeVPerAtom = eErr + kErr;
    combinedQuadratureErrorMeVPerAtom = Math.hypot(eErr, kErr);
  }

  return {
    gatePassed,
    thresholdMeVPerAtom,
    encutReport,
    kMeshReport,
    combinedLinearErrorBoundMeVPerAtom,
    combinedQuadratureErrorMeVPerAtom,
    blockingReasons,
  };
}

// ============================================================================
// Internal Numerical Linear Algebra & Seeding Helpers
// ============================================================================

function computeEulerianPolynomialSeed(
  sortedPoints: ReadonlyArray<{ volumeA3: number; energyEv: number }>,
  fixedB0Prime: number | undefined,
): BirchMurnaghanPolynomialSeed {
  const n = sortedPoints.length;
  const minVol = sortedPoints[0]!.volumeA3;
  const maxVol = sortedPoints[n - 1]!.volumeA3;

  let minEnergyIdx = 0;
  for (let i = 1; i < n; i++) {
    if (sortedPoints[i]!.energyEv < sortedPoints[minEnergyIdx]!.energyEv) {
      minEnergyIdx = i;
    }
  }
  let v0SeedA3 = sortedPoints[minEnergyIdx]!.volumeA3;

  // Step 1A: Fit E as polynomial in standardized u = (V^(-2/3) - mean) / std
  const xVals = sortedPoints.map((pt) => Math.pow(pt.volumeA3, -2 / 3));
  const xMean = xVals.reduce((a, b) => a + b, 0) / n;
  const xVar = xVals.reduce((acc, x) => acc + (x - xMean) * (x - xMean), 0) / n;
  const xStd = Math.sqrt(xVar) || 1;
  const uVals = xVals.map((x) => (x - xMean) / xStd);
  const yVals = sortedPoints.map((pt) => pt.energyEv);

  let foundV0FromPoly = false;
  if (fixedB0Prime === undefined && n >= 4) {
    const designCubic = uVals.map((u) => [1, u, u * u, u * u * u]);
    const beta = solveLeastSquaresQr(designCubic, yVals);
    if (beta !== null) {
      const uRoot = findPositiveCurvatureCubicRoot(beta[1]!, beta[2]!, beta[3]!);
      if (uRoot !== null) {
        const xRoot = xMean + xStd * uRoot;
        if (xRoot > 0) {
          const vCand = Math.pow(xRoot, -1.5);
          if (vCand >= 0.4 * minVol && vCand <= 2.5 * maxVol) {
            v0SeedA3 = vCand;
            foundV0FromPoly = true;
          }
        }
      }
    }
  }

  if (!foundV0FromPoly && n >= 3) {
    const designQuad = uVals.map((u) => [1, u, u * u]);
    const gamma = solveLeastSquaresQr(designQuad, yVals);
    if (gamma !== null && gamma[2]! > 1e-14) {
      const uRoot = -gamma[1]! / (2 * gamma[2]!);
      const xRoot = xMean + xStd * uRoot;
      if (xRoot > 0) {
        const vCand = Math.pow(xRoot, -1.5);
        if (vCand >= 0.4 * minVol && vCand <= 2.5 * maxVol) {
          v0SeedA3 = vCand;
        }
      }
    }
  }

  // Step 1B: Fit explicit Eulerian strain polynomial E(f) around v0SeedA3 (and refine f0 -> 0 once)
  for (let pass = 0; pass < 2; pass++) {
    const fVals = sortedPoints.map((pt) => computeEulerianStrain(pt.volumeA3, v0SeedA3));
    if (fixedB0Prime === undefined && n >= 4) {
      const fDesign = fVals.map((f) => [1, f, f * f, f * f * f]);
      const coeffs = solveLeastSquaresQr(fDesign, yVals);
      if (coeffs !== null) {
        const a0 = coeffs[0]!;
        const a1 = coeffs[1]!;
        const a2 = coeffs[2]!;
        const a3 = coeffs[3]!;
        if (pass === 0 && Math.abs(a1) > 1e-12) {
          const fShift = findPositiveCurvatureCubicRoot(a1, a2, a3);
          if (fShift !== null && 1 + 2 * fShift > 0.25) {
            const vRefined = v0SeedA3 * Math.pow(1 + 2 * fShift, -1.5);
            if (vRefined >= 0.4 * minVol && vRefined <= 2.5 * maxVol) {
              v0SeedA3 = vRefined;
              continue;
            }
          }
        }
        const b0EvPerA3Seed = Math.max(1e-5, (2 * a2) / (9 * v0SeedA3));
        const b0PrimeRaw = a2 > 1e-10 ? 4 + a3 / a2 : 4.0;
        const b0PrimeSeed = Math.min(25, Math.max(-5, b0PrimeRaw));
        return {
          v0SeedA3,
          e0SeedEv: a0,
          b0SeedGPa: b0EvPerA3Seed * EV_PER_A3_TO_GPA,
          b0PrimeSeed,
          eulerianPolynomialCoeffs: [a0, a1, a2, a3],
        };
      }
    } else {
      const dm4 = (fixedB0Prime ?? 4.0) - 4.0;
      const fDesign = fVals.map((f) => [1, f, f * f * (1 + dm4 * f)]);
      const coeffs = solveLeastSquaresQr(fDesign, yVals);
      if (coeffs !== null) {
        const a0 = coeffs[0]!;
        const a1 = coeffs[1]!;
        const a2 = coeffs[2]!;
        if (pass === 0 && a2 > 1e-10 && Math.abs(a1) > 1e-12) {
          const fShift = findPositiveCurvatureCubicRoot(a1, a2, a2 * dm4);
          if (fShift !== null && 1 + 2 * fShift > 0.25) {
            const vRefined = v0SeedA3 * Math.pow(1 + 2 * fShift, -1.5);
            if (vRefined >= 0.4 * minVol && vRefined <= 2.5 * maxVol) {
              v0SeedA3 = vRefined;
              continue;
            }
          }
        }
        const b0EvPerA3Seed = Math.max(1e-5, (2 * a2) / (9 * v0SeedA3));
        return {
          v0SeedA3,
          e0SeedEv: a0,
          b0SeedGPa: b0EvPerA3Seed * EV_PER_A3_TO_GPA,
          b0PrimeSeed: fixedB0Prime ?? 4.0,
          eulerianPolynomialCoeffs: [a0, a1, a2, a2 * dm4],
        };
      }
    }
  }

  return {
    v0SeedA3,
    e0SeedEv: sortedPoints[minEnergyIdx]!.energyEv,
    b0SeedGPa: 100.0,
    b0PrimeSeed: fixedB0Prime ?? 4.0,
    eulerianPolynomialCoeffs: [sortedPoints[minEnergyIdx]!.energyEv, 0, 0, 0],
  };
}

/**
 * Solves b1 + 2*b2*u + 3*b3*u^2 = 0 for the unique real root u* with positive second derivative
 * 2*b2 + 6*b3*u* > 0 (local energy minimum).
 */
function findPositiveCurvatureCubicRoot(b1: number, b2: number, b3: number): number | null {
  if (Math.abs(b3) <= 1e-14 * Math.max(1, Math.abs(b2))) {
    if (b2 > 1e-14) {
      return -b1 / (2 * b2);
    }
    return null;
  }

  const disc = 4 * b2 * b2 - 12 * b1 * b3;
  if (disc <= 0) {
    return null;
  }
  const sqrtDisc = Math.sqrt(disc);
  // Second derivative 2*b2 + 6*b3*u equals +sqrtDisc > 0 on the (-2*b2 + sqrtDisc)/(6*b3) branch.
  // Use the rationalized conjugate when b2 >= 0 to prevent catastrophic cancellation as b1*b3 -> 0.
  const uMin =
    b2 >= 0
      ? (-2 * b1) / (2 * b2 + sqrtDisc)
      : (-2 * b2 + sqrtDisc) / (6 * b3);
  return Number.isFinite(uMin) ? uMin : null;
}

function evaluateResidualsAndJacobian(
  points: ReadonlyArray<{ volumeA3: number; energyEv: number }>,
  e0Ev: number,
  v0A3: number,
  b0EvPerA3: number,
  b0Prime: number,
  fitB0Prime: boolean,
): { ssr: number; gradient: number[]; jtj: number[][] } {
  const p = fitB0Prime ? 4 : 3;
  const gradient = new Array<number>(p).fill(0);
  const jtj: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  let ssr = 0;

  const dm4 = b0Prime - 4;
  for (const pt of points) {
    const f = 0.5 * (Math.pow(v0A3 / pt.volumeA3, 2 / 3) - 1);
    const f2 = f * f;
    const f3 = f2 * f;
    const modelE = e0Ev + 4.5 * v0A3 * b0EvPerA3 * (f2 + dm4 * f3);
    const r = modelE - pt.energyEv;
    ssr += r * r;

    const dEdE0 = 1;
    const dEdV0 = b0EvPerA3 * f * (3 + 10.5 * f + 4.5 * dm4 * f * (1 + 3 * f));
    const dEdB0 = 4.5 * v0A3 * (f2 + dm4 * f3);
    const row = fitB0Prime ? [dEdE0, dEdV0, dEdB0, 4.5 * v0A3 * b0EvPerA3 * f3] : [dEdE0, dEdV0, dEdB0];

    for (let i = 0; i < p; i++) {
      const ji = row[i]!;
      gradient[i]! += ji * r;
      const jtjRow = jtj[i]!;
      for (let j = 0; j < p; j++) {
        jtjRow[j]! += ji * row[j]!;
      }
    }
  }

  return { ssr, gradient, jtj };
}

function buildMarquardtSystem(jtj: ReadonlyArray<ReadonlyArray<number>>, lambda: number): number[][] {
  return jtj.map((row, i) =>
    row.map((val, j) => {
      if (i !== j) {
        return val;
      }
      const scale = Math.max(val, 1e-10);
      return val + lambda * scale;
    }),
  );
}

function maxAbsVector(vec: ReadonlyArray<number>): number {
  let maxVal = 0;
  for (const v of vec) {
    const a = Math.abs(v);
    if (a > maxVal) {
      maxVal = a;
    }
  }
  return maxVal;
}

/**
 * Overdetermined m x n (m >= n) linear least-squares solver via Householder QR factorization.
 */
function solveLeastSquaresQr(design: ReadonlyArray<ReadonlyArray<number>>, rhs: ReadonlyArray<number>): number[] | null {
  const m = design.length;
  if (m === 0) {
    return null;
  }
  const n = design[0]!.length;
  if (m < n || rhs.length !== m) {
    return null;
  }

  const rMat: number[][] = design.map((row) => [...row]);
  const bVec: number[] = [...rhs];

  for (let k = 0; k < n; k++) {
    let normSq = 0;
    for (let i = k; i < m; i++) {
      const v = rMat[i]![k]!;
      normSq += v * v;
    }
    const sigma = Math.sqrt(normSq);
    if (sigma <= 1e-15) {
      return null;
    }

    const rkk = rMat[k]![k]!;
    const alpha = rkk >= 0 ? -sigma : sigma;
    const vVec = new Array<number>(m - k).fill(0);
    vVec[0] = rkk - alpha;
    let vNormSq = vVec[0]! * vVec[0]!;
    for (let i = k + 1; i < m; i++) {
      const val = rMat[i]![k]!;
      vVec[i - k] = val;
      vNormSq += val * val;
    }
    const vNorm = Math.sqrt(vNormSq);
    if (vNorm <= 1e-15) {
      continue;
    }
    for (let i = 0; i < vVec.length; i++) {
      vVec[i]! /= vNorm;
    }

    for (let j = k; j < n; j++) {
      let dot = 0;
      for (let i = k; i < m; i++) {
        dot += vVec[i - k]! * rMat[i]![j]!;
      }
      for (let i = k; i < m; i++) {
        rMat[i]![j]! -= 2 * vVec[i - k]! * dot;
      }
    }

    let bDot = 0;
    for (let i = k; i < m; i++) {
      bDot += vVec[i - k]! * bVec[i]!;
    }
    for (let i = k; i < m; i++) {
      bVec[i]! -= 2 * vVec[i - k]! * bDot;
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    const diag = rMat[k]![k]!;
    if (Math.abs(diag) <= 1e-15) {
      return null;
    }
    let sum = bVec[k]!;
    for (let j = k + 1; j < n; j++) {
      sum -= rMat[k]![j]! * x[j]!;
    }
    x[k] = sum / diag;
  }
  return x;
}

function solveLinearSystem(matrix: ReadonlyArray<ReadonlyArray<number>>, rhs: ReadonlyArray<number>): number[] | null {
  const n = matrix.length;
  const aug: number[][] = matrix.map((row, i) => [...row, rhs[i]!]);

  for (let k = 0; k < n; k++) {
    let pivotRow = k;
    let maxVal = Math.abs(aug[k]![k]!);
    for (let r = k + 1; r < n; r++) {
      const v = Math.abs(aug[r]![k]!);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal <= 1e-15) {
      return null;
    }
    if (pivotRow !== k) {
      const tmp = aug[k]!;
      aug[k] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }

    const pivot = aug[k]![k]!;
    for (let r = k + 1; r < n; r++) {
      const factor = aug[r]![k]! / pivot;
      for (let c = k; c <= n; c++) {
        aug[r]![c]! -= factor * aug[k]![c]!;
      }
    }
  }

  const sol = new Array<number>(n).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    let sum = aug[k]![n]!;
    for (let c = k + 1; c < n; c++) {
      sum -= aug[k]![c]! * sol[c]!;
    }
    sol[k] = sum / aug[k]![k]!;
  }
  return sol;
}

function invertMatrixGaussJordan(matrix: ReadonlyArray<ReadonlyArray<number>>): number[][] | null {
  const n = matrix.length;
  const aug: number[][] = matrix.map((row, i) => {
    const ident = new Array<number>(n).fill(0);
    ident[i] = 1;
    return [...row, ...ident];
  });

  for (let k = 0; k < n; k++) {
    let pivotRow = k;
    let maxVal = Math.abs(aug[k]![k]!);
    for (let r = k + 1; r < n; r++) {
      const v = Math.abs(aug[r]![k]!);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal <= 1e-15) {
      return null;
    }
    if (pivotRow !== k) {
      const tmp = aug[k]!;
      aug[k] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }

    const pivot = aug[k]![k]!;
    for (let c = 0; c < 2 * n; c++) {
      aug[k]![c]! /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === k) {
        continue;
      }
      const factor = aug[r]![k]!;
      for (let c = 0; c < 2 * n; c++) {
        aug[r]![c]! -= factor * aug[k]![c]!;
      }
    }
  }

  return aug.map((row) => row.slice(n, 2 * n));
}
