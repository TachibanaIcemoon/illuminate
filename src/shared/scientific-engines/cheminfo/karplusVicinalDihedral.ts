/**
 * Karplus & Altona-style Electronegativity-Adjusted Vicinal 3J_HH Dihedral Angle (phi) Solver.
 *
 * Implements:
 * 1. Forward vicinal coupling evaluation:
 *      3J_HH(phi) = A * cos^2(phi) + B * cos(phi) + C
 *    plus signed orientational Haasnoot-de Leeuw-Altona (1980) substituent phase evaluation.
 * 2. Huggins/Altona alpha- and beta-substituent electronegativity adjustments (Delta_chi)
 *    with exact phase-symmetrized projection onto canonical (A, B, C) coefficients.
 * 3. Analytical closed-form inverse dihedral solver yielding all real torsion angle branches
 *    phi in [0, 180 deg] from observed J (Hz), annotated with dJ/dphi sensitivity and
 *    IUPAC Klyne-Prelog conformational regions (sp, sc, ac, ap).
 * 4. Six-membered chair ring (cyclohexane / pyranose) ax-ax, ax-eq, eq-eq stereochemical
 *    classifier and chair-flip diaxial conformer mole-fraction estimator.
 * 5. Alkene (sp2 HC=CH) Banwell-Sheppard / Laszlo-Schleyer electronegativity-adjusted
 *    E / Z (trans / cis) stereochemical classifier.
 *
 * References:
 * - Karplus, M. J. Chem. Phys. 1959, 30, 11-15; J. Am. Chem. Soc. 1963, 85, 2870-2871.
 * - Bothner-By, A. A. Adv. Magn. Reson. 1965, 1, 195-313.
 * - Haasnoot, C. A. G.; de Leeuw, F. A. A. M.; Altona, C. Tetrahedron 1980, 36, 2783-2792.
 * - Banwell, C. N.; Sheppard, N. Discuss. Faraday Soc. 1962, 34, 115-126.
 * - Laszlo, P.; Schleyer, P. v. R. Bull. Soc. Chim. Fr. 1964, 87-89.
 */

export const HUGGINS_CHI_HYDROGEN = 2.20;

/** Haasnoot-de Leeuw-Altona (1980) Eq. 5 empirical constants (Hz and degrees). */
export const ALTONA_1980_CONSTANTS = {
  P1: 13.70,
  P2: -0.73,
  P3: 0.00,
  P4: 0.56,
  P5: -2.47,
  P6: 0.14,
  P7Deg: 16.9,
} as const;

export interface KarplusCoefficients {
  readonly A: number;
  readonly B: number;
  readonly C: number;
}

export interface KarplusPresetDefinition extends KarplusCoefficients {
  readonly description: string;
}

export const KARPLUS_PARAMETER_PRESETS = {
  karplus1963: {
    A: 9.00,
    B: -0.50,
    C: -0.28,
    description: "Karplus (1963) J. Am. Chem. Soc. 85, 2870 hydrocarbon curve",
  },
  bothnerBy1965: {
    A: 10.00,
    B: -1.00,
    C: 2.00,
    description: "Bothner-By (1965) Adv. Magn. Reson. 1, 195 general sp3 CH-CH curve",
  },
  altona1980: {
    A: 13.70,
    B: -0.73,
    C: 0.00,
    description: "Haasnoot-de Leeuw-Altona (1980) Tetrahedron 36, 2783 baseline sp3 curve",
  },
  pardiPeptide1984: {
    A: 6.40,
    B: -1.40,
    C: 1.90,
    description: "Pardi-Billeter-Wuthrich (1984) peptide backbone HN-Halpha vicinal curve",
  },
  alkeneSp2: {
    A: 13.00,
    B: -3.00,
    C: 0.00,
    description: "Baseline 1,2-disubstituted sp2 HC=CH curve (J_cis = 10 Hz, J_trans = 16 Hz)",
  },
} as const satisfies Record<string, KarplusPresetDefinition>;

export type KarplusPresetName = keyof typeof KARPLUS_PARAMETER_PRESETS;

export interface AltonaSubstituentEntry {
  readonly key: string;
  readonly label: string;
  readonly alphaChi: number;
  readonly deltaChi: number;
}

/**
 * Curated Huggins/Altona substituent electronegativity table.
 * Group deltaChi = (chi_alpha - 2.20) - 0.14 * sum(chi_beta - 2.20).
 */
export const ALTONA_SUBSTITUENT_CATALOG = {
  H: { key: "H", label: "Hydrogen (-H)", alphaChi: 2.20, deltaChi: 0.00 },
  Me: { key: "Me", label: "Methyl (-CH3)", alphaChi: 2.60, deltaChi: 0.40 },
  alkyl: { key: "alkyl", label: "Primary alkyl / ring methylene (-CH2R)", alphaChi: 2.60, deltaChi: 0.344 },
  secondaryAlkyl: { key: "secondaryAlkyl", label: "Secondary alkyl (-CHR2)", alphaChi: 2.60, deltaChi: 0.288 },
  tertiaryAlkyl: { key: "tertiaryAlkyl", label: "Tertiary alkyl (-CR3)", alphaChi: 2.60, deltaChi: 0.232 },
  aryl: { key: "aryl", label: "Aryl / phenyl (-Ph)", alphaChi: 2.60, deltaChi: 0.288 },
  vinyl: { key: "vinyl", label: "Alkenyl (-CH=CR2)", alphaChi: 2.60, deltaChi: 0.344 },
  carbonyl: { key: "carbonyl", label: "Carbonyl / acyl / carboxyl (-C(=O)R)", alphaChi: 2.60, deltaChi: 0.036 },
  cyano: { key: "cyano", label: "Cyano (-CN)", alphaChi: 2.60, deltaChi: 0.043 },
  OH: { key: "OH", label: "Hydroxyl (-OH)", alphaChi: 3.50, deltaChi: 1.30 },
  OMe: { key: "OMe", label: "Methoxy (-OCH3)", alphaChi: 3.50, deltaChi: 1.244 },
  OR: { key: "OR", label: "Alkoxy / ether (-OR)", alphaChi: 3.50, deltaChi: 1.244 },
  OAc: { key: "OAc", label: "Acyloxy / ester (-OC(=O)R)", alphaChi: 3.50, deltaChi: 1.244 },
  NH2: { key: "NH2", label: "Primary amino (-NH2)", alphaChi: 3.05, deltaChi: 0.85 },
  NHR: { key: "NHR", label: "Secondary amino (-NHR)", alphaChi: 3.05, deltaChi: 0.794 },
  NR2: { key: "NR2", label: "Tertiary amino (-NR2)", alphaChi: 3.05, deltaChi: 0.738 },
  NHAc: { key: "NHAc", label: "Amido (-NHC(=O)R)", alphaChi: 3.05, deltaChi: 0.794 },
  NO2: { key: "NO2", label: "Nitro (-NO2)", alphaChi: 3.05, deltaChi: 0.486 },
  F: { key: "F", label: "Fluoro (-F)", alphaChi: 3.90, deltaChi: 1.70 },
  Cl: { key: "Cl", label: "Chloro (-Cl)", alphaChi: 3.15, deltaChi: 0.95 },
  Br: { key: "Br", label: "Bromo (-Br)", alphaChi: 2.95, deltaChi: 0.75 },
  I: { key: "I", label: "Iodo (-I)", alphaChi: 2.65, deltaChi: 0.45 },
  SH: { key: "SH", label: "Thiol (-SH)", alphaChi: 2.60, deltaChi: 0.40 },
  SR: { key: "SR", label: "Thioether (-SR)", alphaChi: 2.60, deltaChi: 0.344 },
  SiMe3: { key: "SiMe3", label: "Trimethylsilyl (-SiMe3)", alphaChi: 1.90, deltaChi: -0.468 },
} as const satisfies Record<string, AltonaSubstituentEntry>;

export type AltonaSubstituentKey = keyof typeof ALTONA_SUBSTITUENT_CATALOG;

export type SubstituentInput =
  | AltonaSubstituentKey
  | {
      readonly deltaChi: number;
      readonly xi?: 1 | -1;
      readonly label?: string;
    }
  | {
      readonly alphaChi: number;
      readonly betaChis?: readonly number[];
      readonly xi?: 1 | -1;
      readonly label?: string;
    };

export interface ResolvedSubstituent {
  readonly label: string;
  readonly deltaChi: number;
  readonly xi?: 1 | -1;
}

export type KlynePrelogRegion =
  | "synperiplanar"
  | "synclinal"
  | "anticlinal"
  | "antiperiplanar";

export interface KarplusModelOptions {
  readonly coefficients?: KarplusCoefficients;
  readonly preset?: KarplusPresetName;
  readonly substituents?: readonly SubstituentInput[];
  readonly deltaChiSum?: number;
}

export interface DerivedKarplusParameters extends KarplusCoefficients {
  readonly sourceModel: string;
  readonly deltaChiValues: readonly number[];
  readonly deltaChiSum: number;
  readonly jAt0DegHz: number;
  readonly jAt60DegHz: number;
  readonly jAt90DegHz: number;
  readonly jAt180DegHz: number;
  readonly jMinHz: number;
  readonly jMaxHz: number;
  readonly phiAtJMinDeg: number;
  readonly phiAtJMaxDeg: number;
}

export interface DihedralBranch {
  readonly phiDeg: number;
  readonly phiRad: number;
  readonly cosPhi: number;
  readonly predictedJHz: number;
  readonly dJdPhiHzPerDeg: number;
  readonly klynePrelogRegion: KlynePrelogRegion;
}

export interface KarplusInverseResult {
  readonly observedJHz: number;
  readonly parameters: DerivedKarplusParameters;
  readonly branches: readonly DihedralBranch[];
  readonly branchCount: number;
  readonly withinModelRange: boolean;
  readonly nearestBoundaryPhiDeg: number;
  readonly clampedResidualHz: number;
}

export type CyclohexaneStereochemistry =
  | "ax-ax"
  | "ax-eq"
  | "eq-eq"
  | "intermediate-or-twist"
  | "out-of-range";

export interface CyclohexaneClassificationOptions {
  readonly coefficients?: KarplusCoefficients;
  readonly substituents?: readonly SubstituentInput[];
  readonly deltaChiSum?: number;
  readonly includeEndocyclicCarbons?: boolean;
}

export interface CyclohexaneClassificationResult {
  readonly observedJHz: number;
  readonly relationship: CyclohexaneStereochemistry;
  readonly possibleRelationships: readonly ("ax-ax" | "ax-eq" | "eq-eq")[];
  readonly confidence: "high" | "medium" | "low";
  readonly expectedAxAxHz: number;
  readonly expectedAxEqHz: number;
  readonly expectedEqEqHz: number;
  readonly matchedBranchesDeg: readonly number[];
  readonly estimatedDiaxialProtonFraction: number;
  readonly parameters: DerivedKarplusParameters;
  readonly rationale: string;
}

export type AlkeneStereochemistry = "E" | "Z" | "ambiguous" | "out-of-range";

export interface AlkeneClassificationOptions {
  readonly substituents?: readonly SubstituentInput[];
  readonly deltaChiSum?: number;
}

export interface AlkeneClassificationResult {
  readonly observedJHz: number;
  readonly stereochemistry: AlkeneStereochemistry;
  readonly geometry: "trans" | "cis" | "ambiguous" | "out-of-range";
  readonly confidence: "high" | "medium" | "low";
  readonly expectedJTransHz: number;
  readonly expectedJCisHz: number;
  readonly decisionBoundaryHz: number;
  readonly deltaChiSum: number;
  readonly estimatedDihedralPhiDeg: number | null;
  readonly rationale: string;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const ROOT_BOUND_TOL = 1e-9;
const DEDUP_DEG_TOL = 1e-6;

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function isKarplusCoefficients(
  input: KarplusModelOptions | KarplusCoefficients | undefined,
): input is KarplusCoefficients {
  return (
    typeof input === "object" &&
    input !== null &&
    "A" in input &&
    "B" in input &&
    "C" in input &&
    typeof input.A === "number"
  );
}

/**
 * Resolves a substituent preset name or custom alpha/beta electronegativity descriptor
 * into an Altona group electronegativity difference Delta_chi.
 */
export function resolveSubstituentDeltaChi(input: SubstituentInput): ResolvedSubstituent {
  if (typeof input === "string") {
    const entry = ALTONA_SUBSTITUENT_CATALOG[input];
    if (!entry) {
      throw new RangeError(`Unknown Altona substituent key "${String(input)}".`);
    }
    return {
      label: entry.label,
      deltaChi: entry.deltaChi,
    };
  }

  if ("deltaChi" in input) {
    assertFiniteNumber(input.deltaChi, "substituent.deltaChi");
    return {
      label: input.label ?? `custom(deltaChi=${input.deltaChi.toFixed(3)})`,
      deltaChi: input.deltaChi,
      ...(input.xi !== undefined ? { xi: input.xi } : {}),
    };
  }

  assertFiniteNumber(input.alphaChi, "substituent.alphaChi");
  let betaTerm = 0;
  if (input.betaChis) {
    for (const betaChi of input.betaChis) {
      assertFiniteNumber(betaChi, "substituent.betaChis[]");
      betaTerm += betaChi - HUGGINS_CHI_HYDROGEN;
    }
  }
  const deltaChi =
    input.alphaChi - HUGGINS_CHI_HYDROGEN - ALTONA_1980_CONSTANTS.P6 * betaTerm;

  return {
    label: input.label ?? `custom(alphaChi=${input.alphaChi.toFixed(2)})`,
    deltaChi,
    ...(input.xi !== undefined ? { xi: input.xi } : {}),
  };
}

/**
 * Classifies a dihedral angle phi (degrees) into its IUPAC Klyne-Prelog torsion sector.
 */
export function classifyKlynePrelogRegion(phiDeg: number): KlynePrelogRegion {
  assertFiniteNumber(phiDeg, "phiDeg");
  const normalized = Math.abs(((phiDeg % 360) + 540) % 360 - 180);
  if (normalized <= 30) {
    return "synperiplanar";
  }
  if (normalized <= 90) {
    return "synclinal";
  }
  if (normalized < 150) {
    return "anticlinal";
  }
  return "antiperiplanar";
}

function evaluatePolynomialJ(cosPhi: number, A: number, B: number, C: number): number {
  return A * cosPhi * cosPhi + B * cosPhi + C;
}

function computeModelExtrema(
  A: number,
  B: number,
  C: number,
): {
  jMinHz: number;
  jMaxHz: number;
  phiAtJMinDeg: number;
  phiAtJMaxDeg: number;
} {
  const candidates: Array<{ cosPhi: number; phiDeg: number; jHz: number }> = [
    { cosPhi: 1, phiDeg: 0, jHz: evaluatePolynomialJ(1, A, B, C) },
    { cosPhi: -1, phiDeg: 180, jHz: evaluatePolynomialJ(-1, A, B, C) },
  ];

  if (Math.abs(A) > 1e-12) {
    const uVertex = -B / (2 * A);
    if (uVertex > -1 && uVertex < 1) {
      candidates.push({
        cosPhi: uVertex,
        phiDeg: Math.acos(uVertex) * RAD_TO_DEG,
        jHz: evaluatePolynomialJ(uVertex, A, B, C),
      });
    }
  }

  let minEntry = candidates[0]!;
  let maxEntry = candidates[0]!;
  for (const entry of candidates) {
    if (entry.jHz < minEntry.jHz) {
      minEntry = entry;
    }
    if (entry.jHz > maxEntry.jHz) {
      maxEntry = entry;
    }
  }

  return {
    jMinHz: minEntry.jHz,
    jMaxHz: maxEntry.jHz,
    phiAtJMinDeg: minEntry.phiDeg,
    phiAtJMaxDeg: maxEntry.phiDeg,
  };
}

/**
 * Derives canonical (A, B, C) coefficients for 3J_HH(phi) = A cos^2(phi) + B cos(phi) + C,
 * applying exact phase-symmetrized Haasnoot-de Leeuw-Altona (1980) substituent adjustments:
 *   0.5 * [cos^2(phi + delta_i) + cos^2(-phi + delta_i)] = cos(2*delta_i) * cos^2(phi) + sin^2(delta_i)
 * where delta_i = P7 * |Delta_chi_i|.
 */
export function deriveKarplusParameters(
  options?: KarplusModelOptions | KarplusCoefficients,
): DerivedKarplusParameters {
  if (isKarplusCoefficients(options)) {
    assertFiniteNumber(options.A, "coefficients.A");
    assertFiniteNumber(options.B, "coefficients.B");
    assertFiniteNumber(options.C, "coefficients.C");
    const extrema = computeModelExtrema(options.A, options.B, options.C);
    return {
      A: options.A,
      B: options.B,
      C: options.C,
      sourceModel: "customCoefficients",
      deltaChiValues: [],
      deltaChiSum: 0,
      jAt0DegHz: evaluatePolynomialJ(1, options.A, options.B, options.C),
      jAt60DegHz: evaluatePolynomialJ(0.5, options.A, options.B, options.C),
      jAt90DegHz: evaluatePolynomialJ(0, options.A, options.B, options.C),
      jAt180DegHz: evaluatePolynomialJ(-1, options.A, options.B, options.C),
      ...extrema,
    };
  }

  const opts = options ?? {};
  const hasSubstituents = Boolean(
    (opts.substituents && opts.substituents.length > 0) || opts.deltaChiSum !== undefined,
  );

  let base: KarplusCoefficients;
  let sourceModel: string;

  if (opts.coefficients) {
    assertFiniteNumber(opts.coefficients.A, "coefficients.A");
    assertFiniteNumber(opts.coefficients.B, "coefficients.B");
    assertFiniteNumber(opts.coefficients.C, "coefficients.C");
    base = opts.coefficients;
    sourceModel = "customCoefficients";
  } else if (opts.preset) {
    const presetDef = KARPLUS_PARAMETER_PRESETS[opts.preset];
    if (!presetDef) {
      throw new RangeError(`Unknown Karplus preset "${String(opts.preset)}".`);
    }
    base = presetDef;
    sourceModel = opts.preset;
  } else if (hasSubstituents) {
    base = KARPLUS_PARAMETER_PRESETS.altona1980;
    sourceModel = "altona1980";
  } else {
    base = KARPLUS_PARAMETER_PRESETS.karplus1963;
    sourceModel = "karplus1963";
  }

  const deltaChiValues: number[] = [];
  if (opts.substituents && opts.substituents.length > 0) {
    if (opts.substituents.length > 4) {
      throw new RangeError(
        `A vicinal HC-CH fragment carries at most 4 non-coupled substituents (received ${opts.substituents.length}).`,
      );
    }
    for (const sub of opts.substituents) {
      const resolved = resolveSubstituentDeltaChi(sub);
      if (resolved.deltaChi !== 0) {
        deltaChiValues.push(resolved.deltaChi);
      }
    }
  } else if (opts.deltaChiSum !== undefined) {
    assertFiniteNumber(opts.deltaChiSum, "deltaChiSum");
    if (opts.deltaChiSum !== 0) {
      // Split aggregate Delta_chi evenly across up to 4 virtual positions so large sums retain physical Altona phase damping.
      const virtualCount = Math.min(4, Math.max(1, Math.ceil(Math.abs(opts.deltaChiSum) / 1.25)));
      const perSub = opts.deltaChiSum / virtualCount;
      for (let i = 0; i < virtualCount; i += 1) {
        deltaChiValues.push(perSub);
      }
    }
  }

  let A = base.A;
  const B = base.B;
  let C = base.C;
  let deltaChiSum = 0;

  for (const dChi of deltaChiValues) {
    deltaChiSum += dChi;
    const deltaRad = ALTONA_1980_CONSTANTS.P7Deg * Math.abs(dChi) * DEG_TO_RAD;
    const cos2Delta = Math.cos(2 * deltaRad);
    const sinDelta = Math.sin(deltaRad);
    const sinSqDelta = sinDelta * sinDelta;

    A += dChi * ALTONA_1980_CONSTANTS.P5 * cos2Delta;
    C += dChi * (ALTONA_1980_CONSTANTS.P4 + ALTONA_1980_CONSTANTS.P5 * sinSqDelta);
  }

  if (deltaChiValues.length > 0) {
    sourceModel = `${sourceModel}+altonaElectronegativity`;
  }

  const extrema = computeModelExtrema(A, B, C);

  return {
    A,
    B,
    C,
    sourceModel,
    deltaChiValues,
    deltaChiSum,
    jAt0DegHz: evaluatePolynomialJ(1, A, B, C),
    jAt60DegHz: evaluatePolynomialJ(0.5, A, B, C),
    jAt90DegHz: evaluatePolynomialJ(0, A, B, C),
    jAt180DegHz: evaluatePolynomialJ(-1, A, B, C),
    ...extrema,
  };
}

/**
 * Evaluates forward vicinal coupling 3J_HH(phi) = A cos^2(phi) + B cos(phi) + C (in Hz)
 * for any dihedral angle phiDeg (in degrees).
 */
export function computeKarplusCoupling(
  phiDeg: number,
  options?: KarplusModelOptions | KarplusCoefficients,
): number {
  assertFiniteNumber(phiDeg, "phiDeg");
  const params = deriveKarplusParameters(options);
  const cosPhi = Math.cos(phiDeg * DEG_TO_RAD);
  return evaluatePolynomialJ(cosPhi, params.A, params.B, params.C);
}

/**
 * Evaluates the full signed Haasnoot-de Leeuw-Altona (1980) Eq. 4-5 coupling (in Hz)
 * when substituent torsion orientation signs xi_i in {+1, -1} are known:
 *   3J(phi) = P1 cos^2(phi) + P2 cos(phi) + P3
 *             + sum_i Delta_chi_i * [P4 + P5 cos^2(xi_i * phi + P7 * |Delta_chi_i|)]
 * Substituents without an explicit xi use the exact phase-symmetrized average over xi = +/-1.
 */
export function computeOrientedAltonaCoupling(
  phiDeg: number,
  substituents: readonly SubstituentInput[],
): number {
  assertFiniteNumber(phiDeg, "phiDeg");
  if (substituents.length > 4) {
    throw new RangeError(
      `A vicinal HC-CH fragment carries at most 4 non-coupled substituents (received ${substituents.length}).`,
    );
  }

  const phiRad = phiDeg * DEG_TO_RAD;
  const cosPhi = Math.cos(phiRad);
  let jHz =
    ALTONA_1980_CONSTANTS.P1 * cosPhi * cosPhi +
    ALTONA_1980_CONSTANTS.P2 * cosPhi +
    ALTONA_1980_CONSTANTS.P3;

  for (const sub of substituents) {
    const resolved = resolveSubstituentDeltaChi(sub);
    if (resolved.deltaChi === 0) {
      continue;
    }
    const phaseShiftDeg = ALTONA_1980_CONSTANTS.P7Deg * Math.abs(resolved.deltaChi);
    if (resolved.xi !== undefined) {
      const shiftedCos = Math.cos((resolved.xi * phiDeg + phaseShiftDeg) * DEG_TO_RAD);
      jHz +=
        resolved.deltaChi *
        (ALTONA_1980_CONSTANTS.P4 + ALTONA_1980_CONSTANTS.P5 * shiftedCos * shiftedCos);
    } else {
      const plusCos = Math.cos((phiDeg + phaseShiftDeg) * DEG_TO_RAD);
      const minusCos = Math.cos((-phiDeg + phaseShiftDeg) * DEG_TO_RAD);
      const avgCosSq = 0.5 * (plusCos * plusCos + minusCos * minusCos);
      jHz +=
        resolved.deltaChi *
        (ALTONA_1980_CONSTANTS.P4 + ALTONA_1980_CONSTANTS.P5 * avgCosSq);
    }
  }

  return jHz;
}

function buildDihedralBranch(cosPhiRaw: number, params: DerivedKarplusParameters): DihedralBranch {
  const cosPhi = Math.max(-1, Math.min(1, cosPhiRaw));
  const phiRad = Math.acos(cosPhi);
  const phiDeg = phiRad * RAD_TO_DEG;
  const sinPhi = Math.sin(phiRad);
  const predictedJHz = evaluatePolynomialJ(cosPhi, params.A, params.B, params.C);
  const dJdPhiHzPerDeg = -(2 * params.A * cosPhi + params.B) * sinPhi * DEG_TO_RAD;

  return {
    phiDeg,
    phiRad,
    cosPhi,
    predictedJHz,
    dJdPhiHzPerDeg,
    klynePrelogRegion: classifyKlynePrelogRegion(phiDeg),
  };
}

/**
 * Solves all real inverse dihedral angle branches phi in [0, 180 deg] satisfying
 *   A * cos^2(phi) + B * cos(phi) + C = observedJHz.
 */
export function solveKarplusDihedral(
  observedJHz: number,
  options?: KarplusModelOptions | KarplusCoefficients,
): KarplusInverseResult {
  assertFiniteNumber(observedJHz, "observedJHz");
  const params = deriveKarplusParameters(options);
  const { A, B, C } = params;
  const c0 = C - observedJHz;

  const candidateCosRoots: number[] = [];

  if (Math.abs(A) <= 1e-12) {
    if (Math.abs(B) <= 1e-12) {
      throw new RangeError(
        "Cannot invert a degenerate constant Karplus curve where both A and B are zero.",
      );
    }
    candidateCosRoots.push(-c0 / B);
  } else {
    const discriminant = B * B - 4 * A * c0;
    if (discriminant >= -ROOT_BOUND_TOL) {
      const safeSqrt = Math.sqrt(Math.max(0, discriminant));
      if (safeSqrt <= 1e-12) {
        candidateCosRoots.push(-B / (2 * A));
      } else if (Math.abs(B) > 1e-12) {
        // Numerically stable Citardauq / Vieta root pairing
        const q = -0.5 * (B + (B >= 0 ? 1 : -1) * safeSqrt);
        candidateCosRoots.push(q / A, c0 / q);
      } else {
        candidateCosRoots.push(safeSqrt / (2 * A), -safeSqrt / (2 * A));
      }
    }
  }

  const rawBranches: DihedralBranch[] = [];
  for (const u of candidateCosRoots) {
    if (u >= -1 - ROOT_BOUND_TOL && u <= 1 + ROOT_BOUND_TOL) {
      rawBranches.push(buildDihedralBranch(u, params));
    }
  }

  rawBranches.sort((left, right) => left.phiDeg - right.phiDeg);

  const branches: DihedralBranch[] = [];
  for (const branch of rawBranches) {
    const prev = branches[branches.length - 1];
    if (!prev || Math.abs(branch.phiDeg - prev.phiDeg) > DEDUP_DEG_TOL) {
      branches.push(branch);
    }
  }

  let nearestBoundaryPhiDeg: number;
  let clampedResidualHz: number;
  if (branches.length > 0) {
    nearestBoundaryPhiDeg = branches[0]!.phiDeg;
    clampedResidualHz = 0;
  } else if (observedJHz >= params.jMaxHz) {
    nearestBoundaryPhiDeg = params.phiAtJMaxDeg;
    clampedResidualHz = observedJHz - params.jMaxHz;
  } else {
    nearestBoundaryPhiDeg = params.phiAtJMinDeg;
    clampedResidualHz = observedJHz - params.jMinHz;
  }

  return {
    observedJHz,
    parameters: params,
    branches,
    branchCount: branches.length,
    withinModelRange: branches.length > 0,
    nearestBoundaryPhiDeg,
    clampedResidualHz,
  };
}

/**
 * Classifies vicinal 3J_HH coupling in a six-membered chair ring (cyclohexane, pyranose,
 * piperidine) into ax-ax (trans-diaxial), ax-eq (cis-axial-equatorial), eq-eq (trans-diequatorial),
 * intermediate-or-twist (chair-chair ring inversion / twist-boat), or out-of-range.
 */
export function classifyCyclohexaneCoupling(
  observedJHz: number,
  options?: CyclohexaneClassificationOptions,
): CyclohexaneClassificationResult {
  assertFiniteNumber(observedJHz, "observedJHz");
  const opts = options ?? {};

  let ringSubstituents: SubstituentInput[] = [...(opts.substituents ?? [])];
  if (ringSubstituents.length > 4) {
    throw new RangeError(
      `A cyclohexane HC-CH fragment carries at most 4 substituent bonds (received ${ringSubstituents.length}).`,
    );
  }

  const shouldFillEndocyclic =
    opts.includeEndocyclicCarbons ??
    (opts.coefficients === undefined && opts.deltaChiSum === undefined);

  if (shouldFillEndocyclic) {
    const endocyclicNeeded = Math.min(2, Math.max(0, 4 - ringSubstituents.length));
    const endocyclicCarbons: SubstituentInput[] = Array.from(
      { length: endocyclicNeeded },
      () => "alkyl" as const,
    );
    ringSubstituents = [...endocyclicCarbons, ...ringSubstituents];
  }

  const modelOptions: KarplusModelOptions = {
    ...(opts.coefficients !== undefined
      ? { coefficients: opts.coefficients }
      : { preset: "altona1980" as const }),
    ...(ringSubstituents.length > 0 ? { substituents: ringSubstituents } : {}),
    ...(ringSubstituents.length === 0 && opts.deltaChiSum !== undefined
      ? { deltaChiSum: opts.deltaChiSum }
      : {}),
  };

  const inverse = solveKarplusDihedral(observedJHz, modelOptions);
  const params = inverse.parameters;
  const matchedBranchesDeg = inverse.branches.map((b) => b.phiDeg);

  // Compute realistic chair reference couplings (ax-ax ~178 deg, ax-eq ~56 deg, eq-eq ~60 deg with Booth anti-ring effect)
  const expectedAxAxHz = evaluatePolynomialJ(
    Math.cos(178 * DEG_TO_RAD),
    params.A,
    params.B,
    params.C,
  );

  let expectedAxEqHz: number;
  let expectedEqEqHz: number;

  if (opts.coefficients === undefined && ringSubstituents.length >= 1) {
    // Pad to all 4 tetrahedral HC-CH substituent slots with H (deltaChi = 0) and sort by deltaChi descending.
    // In any staggered gauche chair geometry, strictly 2 tetrahedral slots are antiperiplanar (xi = -1)
    // and 2 slots are gauche (xi = +1).
    const fourSlots: ResolvedSubstituent[] = [
      ...ringSubstituents.map((sub) => resolveSubstituentDeltaChi(sub)),
      ...Array.from(
        { length: Math.max(0, 4 - ringSubstituents.length) },
        (): ResolvedSubstituent => ({
          label: "Hydrogen (-H)",
          deltaChi: 0,
        }),
      ),
    ].sort((left, right) => right.deltaChi - left.deltaChi);

    // eq-eq places both highest-electronegativity ring/heteroatom bonds in antiperiplanar (xi = -1) slots
    const orientedEqEq: SubstituentInput[] = fourSlots.map((slot, idx) => ({
      deltaChi: slot.deltaChi,
      xi: slot.xi ?? (idx === 0 || idx === 1 ? -1 : 1),
      label: slot.label,
    }));
    // ax-eq places one stronger and one weaker substituent in antiperiplanar (xi = -1) slots
    const orientedAxEq: SubstituentInput[] = fourSlots.map((slot, idx) => ({
      deltaChi: slot.deltaChi,
      xi: slot.xi ?? (idx === 0 || idx === 3 ? -1 : 1),
      label: slot.label,
    }));

    expectedEqEqHz = Math.max(0.5, computeOrientedAltonaCoupling(60, orientedEqEq));
    expectedAxEqHz = Math.max(
      expectedEqEqHz + 0.4,
      computeOrientedAltonaCoupling(56, orientedAxEq),
    );
  } else {
    expectedEqEqHz = Math.max(
      0.5,
      evaluatePolynomialJ(Math.cos(62 * DEG_TO_RAD), params.A, params.B, params.C),
    );
    expectedAxEqHz = Math.max(
      expectedEqEqHz + 0.4,
      evaluatePolynomialJ(Math.cos(55 * DEG_TO_RAD), params.A, params.B, params.C),
    );
  }

  const denom = Math.max(0.5, expectedAxAxHz - expectedEqEqHz);
  const estimatedDiaxialProtonFraction = Math.max(
    0,
    Math.min(1, (observedJHz - expectedEqEqHz) / denom),
  );

  const upperPhysicalBoundHz = Math.max(15.5, expectedAxAxHz + 3.0);
  if (observedJHz < 0.2 || observedJHz > upperPhysicalBoundHz) {
    return {
      observedJHz,
      relationship: "out-of-range",
      possibleRelationships: [],
      confidence: "high",
      expectedAxAxHz,
      expectedAxEqHz,
      expectedEqEqHz,
      matchedBranchesDeg,
      estimatedDiaxialProtonFraction,
      parameters: params,
      rationale: `Observed 3J_HH = ${observedJHz.toFixed(2)} Hz lies outside the physical chair vicinal coupling window [0.20, ${upperPhysicalBoundHz.toFixed(2)}] Hz.`,
    };
  }

  const axAxThresholdHz = Math.min(8.0, Math.max(6.2, 0.75 * expectedAxAxHz));
  const gaucheMaxThresholdHz = Math.min(axAxThresholdHz - 0.8, Math.max(5.5, expectedAxEqHz + 1.8));
  const gaucheSplitHz = 0.5 * (expectedAxEqHz + expectedEqEqHz);
  const overlapHalfWidthHz = 0.45;

  if (observedJHz >= axAxThresholdHz) {
    const confidence =
      observedJHz >= axAxThresholdHz + 1.0 && observedJHz <= expectedAxAxHz + 1.8
        ? "high"
        : "medium";
    return {
      observedJHz,
      relationship: "ax-ax",
      possibleRelationships: ["ax-ax"],
      confidence,
      expectedAxAxHz,
      expectedAxEqHz,
      expectedEqEqHz,
      matchedBranchesDeg,
      estimatedDiaxialProtonFraction,
      parameters: params,
      rationale: `Large antiperiplanar coupling (${observedJHz.toFixed(2)} Hz >= ${axAxThresholdHz.toFixed(2)} Hz; expected ax-ax ~ ${expectedAxAxHz.toFixed(2)} Hz) assigns trans-diaxial (ax-ax, phi ~ 170-180 deg) chair stereochemistry.`,
    };
  }

  if (observedJHz > gaucheMaxThresholdHz) {
    return {
      observedJHz,
      relationship: "intermediate-or-twist",
      possibleRelationships: ["ax-ax", "ax-eq"],
      confidence: "medium",
      expectedAxAxHz,
      expectedAxEqHz,
      expectedEqEqHz,
      matchedBranchesDeg,
      estimatedDiaxialProtonFraction,
      parameters: params,
      rationale: `Intermediate coupling (${observedJHz.toFixed(2)} Hz) lies between gauche (<=${gaucheMaxThresholdHz.toFixed(2)} Hz) and locked ax-ax (>=${axAxThresholdHz.toFixed(2)} Hz), indicating rapid chair-chair ring inversion (~${(estimatedDiaxialProtonFraction * 100).toFixed(0)}% ax-ax conformer) or twist-boat distortion.`,
    };
  }

  const inGaucheOverlap = Math.abs(observedJHz - gaucheSplitHz) <= overlapHalfWidthHz;
  if (observedJHz >= gaucheSplitHz) {
    return {
      observedJHz,
      relationship: "ax-eq",
      possibleRelationships: inGaucheOverlap ? ["ax-eq", "eq-eq"] : ["ax-eq"],
      confidence: inGaucheOverlap ? "medium" : "high",
      expectedAxAxHz,
      expectedAxEqHz,
      expectedEqEqHz,
      matchedBranchesDeg,
      estimatedDiaxialProtonFraction,
      parameters: params,
      rationale: `Gauche coupling (${observedJHz.toFixed(2)} Hz >= ${gaucheSplitHz.toFixed(2)} Hz; expected ax-eq ~ ${expectedAxEqHz.toFixed(2)} Hz vs eq-eq ~ ${expectedEqEqHz.toFixed(2)} Hz) assigns cis-axial-equatorial (ax-eq, phi ~ 55-60 deg).`,
    };
  }

  return {
    observedJHz,
    relationship: "eq-eq",
    possibleRelationships: inGaucheOverlap ? ["eq-eq", "ax-eq"] : ["eq-eq"],
    confidence: inGaucheOverlap ? "medium" : "high",
    expectedAxAxHz,
    expectedAxEqHz,
    expectedEqEqHz,
    matchedBranchesDeg,
    estimatedDiaxialProtonFraction,
    parameters: params,
    rationale: `Small Booth-attenuated gauche coupling (${observedJHz.toFixed(2)} Hz < ${gaucheSplitHz.toFixed(2)} Hz; expected eq-eq ~ ${expectedEqEqHz.toFixed(2)} Hz vs ax-eq ~ ${expectedAxEqHz.toFixed(2)} Hz) assigns trans-diequatorial (eq-eq, phi ~ 60 deg).`,
  };
}

/**
 * Classifies vicinal vinylic 3J_HH coupling across an alkene double bond (HC=CH)
 * into E (trans, phi ~ 180 deg) or Z (cis, phi ~ 0 deg) stereochemistry, incorporating
 * Banwell-Sheppard / Laszlo-Schleyer substituent electronegativity shifts when provided.
 */
export function classifyAlkeneCoupling(
  observedJHz: number,
  options?: AlkeneClassificationOptions,
): AlkeneClassificationResult {
  assertFiniteNumber(observedJHz, "observedJHz");
  const opts = options ?? {};

  if (opts.substituents && opts.substituents.length > 2) {
    throw new RangeError(
      `A vicinal vinylic HC=CH alkene carries at most 2 non-hydrogen substituents (received ${opts.substituents.length}).`,
    );
  }

  let deltaChiSum = 0;
  let hasExplicitElectronegativity = false;

  if (opts.substituents && opts.substituents.length > 0) {
    hasExplicitElectronegativity = true;
    for (const sub of opts.substituents) {
      deltaChiSum += resolveSubstituentDeltaChi(sub).deltaChi;
    }
  } else if (opts.deltaChiSum !== undefined) {
    assertFiniteNumber(opts.deltaChiSum, "deltaChiSum");
    hasExplicitElectronegativity = true;
    deltaChiSum = opts.deltaChiSum;
  }

  // Banwell-Sheppard / Laszlo-Schleyer electronegativity model relative to ethylene (19.0 / 11.7 Hz)
  const expectedJTransHz = hasExplicitElectronegativity
    ? Math.max(3.0, 19.0 - 3.1 * deltaChiSum)
    : 16.0;
  const expectedJCisHz = hasExplicitElectronegativity
    ? Math.max(0.8, 11.7 - 3.3 * deltaChiSum)
    : 10.0;
  const decisionBoundaryHz = hasExplicitElectronegativity
    ? 0.5 * (expectedJTransHz + expectedJCisHz)
    : 12.0;

  // Map onto sp2 Karplus curve J(0) = expectedJCisHz, J(180) = expectedJTransHz, J(90) = 0
  const sp2Coeffs: KarplusCoefficients = {
    A: 0.5 * (expectedJTransHz + expectedJCisHz),
    B: 0.5 * (expectedJCisHz - expectedJTransHz),
    C: 0,
  };
  const sp2Inverse = solveKarplusDihedral(observedJHz, sp2Coeffs);
  let estimatedDihedralPhiDeg: number | null = null;
  if (sp2Inverse.branches.length > 0) {
    // Select the planar-nearest branch (closest to 0 deg for Z or 180 deg for E)
    let bestBranch = sp2Inverse.branches[0]!;
    let bestPlanarDist = Math.min(bestBranch.phiDeg, 180 - bestBranch.phiDeg);
    for (const branch of sp2Inverse.branches) {
      const dist = Math.min(branch.phiDeg, 180 - branch.phiDeg);
      if (dist < bestPlanarDist) {
        bestBranch = branch;
        bestPlanarDist = dist;
      }
    }
    estimatedDihedralPhiDeg = bestBranch.phiDeg;
  } else if (observedJHz > expectedJTransHz) {
    estimatedDihedralPhiDeg = 180;
  }

  const minVicinalHz = hasExplicitElectronegativity
    ? Math.max(0.4, expectedJCisHz - 3.5)
    : 4.0;
  const maxVicinalHz = Math.max(22.5, expectedJTransHz + 4.5);

  if (observedJHz < minVicinalHz || observedJHz > maxVicinalHz) {
    return {
      observedJHz,
      stereochemistry: "out-of-range",
      geometry: "out-of-range",
      confidence: "high",
      expectedJTransHz,
      expectedJCisHz,
      decisionBoundaryHz,
      deltaChiSum,
      estimatedDihedralPhiDeg: null,
      rationale: `Observed J = ${observedJHz.toFixed(2)} Hz lies outside the vicinal alkene 3J_HH window [${minVicinalHz.toFixed(2)}, ${maxVicinalHz.toFixed(2)}] Hz (likely geminal 2J_HH or allylic 4J_HH if < 4 Hz).`,
    };
  }

  const ambiguousHalfBandHz = 0.4;
  if (Math.abs(observedJHz - decisionBoundaryHz) <= ambiguousHalfBandHz) {
    return {
      observedJHz,
      stereochemistry: "ambiguous",
      geometry: "ambiguous",
      confidence: "low",
      expectedJTransHz,
      expectedJCisHz,
      decisionBoundaryHz,
      deltaChiSum,
      estimatedDihedralPhiDeg,
      rationale: `Observed 3J_HH = ${observedJHz.toFixed(2)} Hz falls inside the cis/trans boundary overlap zone (${(decisionBoundaryHz - ambiguousHalfBandHz).toFixed(2)}-${(decisionBoundaryHz + ambiguousHalfBandHz).toFixed(2)} Hz); NOE/ROESY confirmation recommended.`,
    };
  }

  if (observedJHz > decisionBoundaryHz) {
    const confidence = observedJHz >= decisionBoundaryHz + 1.2 ? "high" : "medium";
    return {
      observedJHz,
      stereochemistry: "E",
      geometry: "trans",
      confidence,
      expectedJTransHz,
      expectedJCisHz,
      decisionBoundaryHz,
      deltaChiSum,
      estimatedDihedralPhiDeg,
      rationale: `Vicinal vinylic 3J_HH = ${observedJHz.toFixed(2)} Hz exceeds the E/Z threshold (${decisionBoundaryHz.toFixed(2)} Hz; expected trans ~ ${expectedJTransHz.toFixed(2)} Hz), assigning (E) / trans alkene stereochemistry (phi ~ 180 deg).`,
    };
  }

  const confidence = observedJHz <= decisionBoundaryHz - 1.2 ? "high" : "medium";
  return {
    observedJHz,
    stereochemistry: "Z",
    geometry: "cis",
    confidence,
    expectedJTransHz,
    expectedJCisHz,
    decisionBoundaryHz,
    deltaChiSum,
    estimatedDihedralPhiDeg,
    rationale: `Vicinal vinylic 3J_HH = ${observedJHz.toFixed(2)} Hz is below the E/Z threshold (${decisionBoundaryHz.toFixed(2)} Hz; expected cis ~ ${expectedJCisHz.toFixed(2)} Hz), assigning (Z) / cis alkene stereochemistry (phi ~ 0 deg).`,
  };
}
