/**
 * Perovskite (ABX3, Double A2BB'X6 & Alloyed Solid-Solution) Geometric Stability Engine
 *
 * Implements deterministic crystallographic descriptors and phase-stability rules:
 * 1. Curated Shannon (1976) coordination-specific effective ionic radii (CN = XII for A-site,
 *    CN = VI for B-site and X-site) + Kieslich/Cheetham (2014/2015) effective radii for
 *    hybrid organic molecular A-site cations (77 curated A/B/X ions).
 * 2. Goldschmidt tolerance factor:
 *      t = (r_A + r_X) / (sqrt(2) * (r_B + r_X))
 * 3. Pauling / Li octahedral factor:
 *      mu = r_B / r_X
 * 4. Bartel 1D data-driven perovskite tolerance factor (Bartel et al., Sci. Adv. 2019, 5, eaav0693):
 *      tau = (r_X / r_B) - n_A * (n_A - (r_A / r_B) / ln(r_A / r_B))   (stable for tau < 4.18, r_A > r_B)
 * 5. Attfield A-site cation size variance sigma_A^2, double-perovskite rock-salt B/B' ordering
 *    mismatch metrics, formal charge-neutrality verification, and cubic / orthorhombic / non-perovskite
 *    structural classification.
 */

export type PerovskiteSiteRole = "A" | "B" | "X";

export type PerovskiteIonCategory =
  | "inorganic-cation"
  | "organic-cation"
  | "anion";

export type PerovskiteRadiusSource =
  | "Shannon-1976"
  | "Kieslich-2014"
  | "Shannon-Extended";

export interface PerovskiteIonRecord {
  readonly symbol: string;
  readonly name: string;
  readonly oxidationState: number;
  readonly category: PerovskiteIonCategory;
  /** Effective ionic radius (Angstrom) in 12-fold cuboctahedral coordination (A-site). */
  readonly radiusXII_A?: number;
  /** Effective ionic radius (Angstrom) in 6-fold octahedral coordination (B-site / X-site). */
  readonly radiusVI_A?: number;
  readonly preferredSites: readonly PerovskiteSiteRole[];
  readonly source: PerovskiteRadiusSource;
  readonly aliases?: readonly string[];
}

export interface CustomPerovskiteIonSpec {
  readonly symbol: string;
  readonly radius_A: number;
  readonly oxidationState: number;
  readonly name?: string;
}

export type PerovskiteIonInput = string | CustomPerovskiteIonSpec;

export interface WeightedSiteComponent {
  readonly ion: PerovskiteIonInput;
  /** Stoichiometric fraction or positive molar weight on this crystallographic site. */
  readonly fraction: number;
}

export type PerovskiteSiteSpecification =
  | PerovskiteIonInput
  | readonly WeightedSiteComponent[];

export interface PerovskiteEvaluationInput {
  /** A-site cation or mixed-cation composition (cuboctahedral CN = XII). */
  readonly siteA: PerovskiteSiteSpecification;
  /** Primary B-site cation or mixed-cation composition (octahedral CN = VI). */
  readonly siteB: PerovskiteSiteSpecification;
  /**
   * Optional secondary B'-site cation for stoichiometric double perovskites A2BB'X6
   * (1:1 B:B' occupancy). Cannot be combined with an array on `siteB`.
   */
  readonly siteBPrime?: PerovskiteIonInput;
  /** X-site anion or mixed-anion composition (CN = VI). */
  readonly siteX: PerovskiteSiteSpecification;
  /** Optional explicit display formula override. */
  readonly label?: string;
}

export interface ResolvedSiteIon {
  readonly symbol: string;
  readonly name: string;
  readonly oxidationState: number;
  readonly radius_A: number;
  readonly fraction: number;
  readonly coordinationUsed: 12 | 6 | "custom";
}

export type PerovskiteStabilityClass =
  | "cubic"
  | "orthorhombic"
  | "non-perovskite";

export type PerovskiteStructuralSubregime =
  | "ideal-cubic"
  | "tetragonal-ferroelectric-or-cubic"
  | "tilted-orthorhombic-Pnma"
  | "hexagonal-face-sharing-non-perovskite"
  | "low-tolerance-edge-sharing-or-ilmenite-non-perovskite"
  | "octahedral-instability-non-perovskite"
  | "bartel-unstable-non-perovskite"
  | "cation-inversion-non-perovskite";

export interface DoublePerovskiteMetrics {
  readonly symbolB1: string;
  readonly symbolB2: string;
  readonly rB1_A: number;
  readonly rB2_A: number;
  readonly muB1: number;
  readonly muB2: number;
  readonly deltaRB_A: number;
  readonly octahedralMismatchDeltaMu: number;
  readonly chargeDifferenceDeltaNB: number;
  readonly subOctahedraStable: boolean;
  readonly rockSaltOrderingTendency:
    | "strong"
    | "moderate"
    | "disordered-random";
}

export interface PerovskiteChargeNeutrality {
  /** Net formal charge per normalized ABX3 unit: n_A + n_B + 3 * n_X. */
  readonly netChargePerABX3: number;
  /** Net formal charge per formula unit (2x ABX3 for A2BB'X6 double perovskites). */
  readonly netChargePerFormula: number;
  readonly isChargeNeutral: boolean;
}

export interface PerovskiteStabilityResult {
  readonly formula: string;
  readonly formulaType: "ABX3" | "A2BBPrimeX6" | "alloyed-ABX3";
  readonly resolvedSites: {
    readonly siteA: readonly ResolvedSiteIon[];
    readonly siteB: readonly ResolvedSiteIon[];
    readonly siteX: readonly ResolvedSiteIon[];
  };
  readonly effectiveRadii_A: {
    readonly rA: number;
    readonly rB: number;
    readonly rX: number;
  };
  readonly effectiveOxidationStates: {
    readonly nA: number;
    readonly nB: number;
    readonly nX: number;
  };
  readonly chargeNeutrality: PerovskiteChargeNeutrality;
  readonly goldschmidtToleranceFactor: number;
  readonly octahedralFactor: number;
  readonly bartelToleranceFactor: number;
  /** Calibrated logistic probability P(perovskite | tau) centered at tau = 4.18. */
  readonly bartelProbability: number;
  /** Ideal hard-sphere corner-sharing pseudo-cubic lattice constant a_0 = 2 * (r_B + r_X) in Angstroms. */
  readonly estimatedPseudoCubicLattice_A: number;
  /** Attfield A-site cation radius variance sigma_A^2 = <r_A^2> - <r_A>^2 in Angstrom^2. */
  readonly cationSizeVarianceA_A2: number;
  readonly passesPaulingOctahedralRule: boolean;
  readonly passesEffectiveOctahedralRule: boolean;
  readonly passesGoldschmidtRule: boolean;
  readonly isBartelStable: boolean;
  /** Classification using Goldschmidt t + octahedral mu alone (without Bartel tau filter). */
  readonly goldschmidtClass: PerovskiteStabilityClass;
  /** Combined physical prediction integrating Goldschmidt t, octahedral mu, and Bartel tau < 4.18. */
  readonly stabilityClass: PerovskiteStabilityClass;
  readonly bartelOverridesGoldschmidt: boolean;
  readonly structuralSubregime: PerovskiteStructuralSubregime;
  readonly doublePerovskiteMetrics?: DoublePerovskiteMetrics;
  readonly warnings: readonly string[];
}

export interface BinaryASiteAlloyScanInput {
  /** Base A-site ion at fraction (1 - x), i.e., x = 0 end-member. */
  readonly baseIonA: PerovskiteIonInput;
  /** Alloying A'-site ion at fraction x, i.e., x = 1 end-member. */
  readonly dopantIonA: PerovskiteIonInput;
  readonly siteB: PerovskiteSiteSpecification;
  readonly siteBPrime?: PerovskiteIonInput;
  readonly siteX: PerovskiteSiteSpecification;
  /** Number of uniform grid intervals across x in [0, 1] (default 100, producing 101 points). */
  readonly steps?: number;
}

export interface BinaryASiteAlloyPoint {
  readonly dopantFractionX: number;
  readonly rA_A: number;
  readonly goldschmidtToleranceFactor: number;
  readonly bartelToleranceFactor: number;
  readonly cationSizeVarianceA_A2: number;
  readonly stabilityClass: PerovskiteStabilityClass;
}

export interface BinaryASiteAlloyScanResult {
  readonly points: readonly BinaryASiteAlloyPoint[];
  readonly bartelStableWindowX: { readonly minX: number; readonly maxX: number } | null;
  readonly cubicStableWindowX: { readonly minX: number; readonly maxX: number } | null;
  readonly optimalCubicPoint: BinaryASiteAlloyPoint | null;
}

/** Bartel et al. (Sci. Adv. 2019, 5, eaav0693) decision boundary: tau < 4.18 predicts perovskite stability. */
export const BARTEL_STABILITY_THRESHOLD = 4.18;

/** Exact Pauling hard-sphere octahedral lower limit: sqrt(2) - 1 ~= 0.41421356. */
export const PAULING_OCTAHEDRAL_MIN = Math.SQRT2 - 1;

/** Empirical octahedral upper limit for 6-coordinate perovskite BX6 frameworks (Li et al., Acta Cryst. B 2008). */
export const EMPIRICAL_OCTAHEDRAL_MAX = 0.895;

/**
 * Lower effective-radius mu bound for divalent-anion (O2-/S2-/Se2-) perovskites using Shannon IR radii,
 * which subtract 0.14 A from cations relative to crystal radii (e.g., CaMnO3 mu = 0.3786, LaAlO3 mu = 0.3821).
 */
export const OXIDE_EFFECTIVE_OCTAHEDRAL_MIN = 0.37;

export const GOLDSCHMIDT_ORTHORHOMBIC_MIN = 0.78;
export const GOLDSCHMIDT_CUBIC_MIN = 0.9;
export const GOLDSCHMIDT_IDEAL_CUBIC_MAX = 1.02;
export const GOLDSCHMIDT_PEROVSKITE_MAX = 1.065;

/**
 * Curated database of 77 inorganic & hybrid organic A/B/X ions with coordination-resolved
 * Shannon (1976) effective ionic radii and Kieslich/Cheetham (2014/2015) molecular radii (Angstroms).
 */
export const SHANNON_PEROVSKITE_IONS: readonly PerovskiteIonRecord[] = [
  // --- Inorganic monovalent cations (+1) ---
  {
    symbol: "Li+",
    name: "Lithium(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 0.92,
    radiusVI_A: 0.76,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Na+",
    name: "Sodium(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.39,
    radiusVI_A: 1.02,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "K+",
    name: "Potassium(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.64,
    radiusVI_A: 1.38,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Rb+",
    name: "Rubidium(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.72,
    radiusVI_A: 1.52,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Cs+",
    name: "Cesium(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.88,
    radiusVI_A: 1.67,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Tl+",
    name: "Thallium(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.7,
    radiusVI_A: 1.5,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ag+",
    name: "Silver(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.48,
    radiusVI_A: 1.15,
    preferredSites: ["B", "A"],
    source: "Shannon-1976",
  },
  {
    symbol: "Cu+",
    name: "Copper(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusVI_A: 0.77,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Au+",
    name: "Gold(I)",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusVI_A: 1.37,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "NH4+",
    name: "Ammonium",
    oxidationState: 1,
    category: "inorganic-cation",
    radiusXII_A: 1.46,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["Ammonium+"],
  },

  // --- Hybrid organic monovalent A-site cations (+1, Kieslich et al. 2014/2015) ---
  {
    symbol: "MA+",
    name: "Methylammonium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.17,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["CH3NH3+", "MeNH3+"],
  },
  {
    symbol: "FA+",
    name: "Formamidinium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.53,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["HC(NH2)2+", "CH(NH2)2+"],
  },
  {
    symbol: "EA+",
    name: "Ethylammonium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.74,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["CH3CH2NH3+", "EtNH3+"],
  },
  {
    symbol: "GA+",
    name: "Guanidinium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.78,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["C(NH2)3+", "GUA+"],
  },
  {
    symbol: "DMA+",
    name: "Dimethylammonium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.72,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["(CH3)2NH2+"],
  },
  {
    symbol: "HA+",
    name: "Hydroxylammonium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.16,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["NH3OH+"],
  },
  {
    symbol: "HZ+",
    name: "Hydrazinium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.17,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["NH2NH3+", "N2H5+"],
  },
  {
    symbol: "AZE+",
    name: "Azetidinium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.5,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["(CH2)3NH2+"],
  },
  {
    symbol: "IM+",
    name: "Imidazolium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.58,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["C3N2H5+"],
  },
  {
    symbol: "TMA+",
    name: "Tetramethylammonium",
    oxidationState: 1,
    category: "organic-cation",
    radiusXII_A: 2.92,
    preferredSites: ["A"],
    source: "Kieslich-2014",
    aliases: ["(CH3)4N+"],
  },

  // --- Divalent cations (+2) ---
  {
    symbol: "Mg2+",
    name: "Magnesium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 0.89,
    radiusVI_A: 0.72,
    preferredSites: ["B", "A"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ca2+",
    name: "Calcium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.34,
    radiusVI_A: 1.0,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sr2+",
    name: "Strontium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.44,
    radiusVI_A: 1.18,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ba2+",
    name: "Barium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.61,
    radiusVI_A: 1.35,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Pb2+",
    name: "Lead(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.49,
    radiusVI_A: 1.19,
    preferredSites: ["B", "A"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sn2+",
    name: "Tin(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.36,
    radiusVI_A: 1.15,
    preferredSites: ["B", "A"],
    source: "Shannon-Extended",
  },
  {
    symbol: "Ge2+",
    name: "Germanium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusVI_A: 0.73,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ni2+",
    name: "Nickel(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusVI_A: 0.69,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Co2+",
    name: "Cobalt(II) HS",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusVI_A: 0.745,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Fe2+",
    name: "Iron(II) HS",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 0.92,
    radiusVI_A: 0.78,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Mn2+",
    name: "Manganese(II) HS",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 0.96,
    radiusVI_A: 0.83,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Cu2+",
    name: "Copper(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusVI_A: 0.73,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Zn2+",
    name: "Zinc(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusVI_A: 0.74,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Cd2+",
    name: "Cadmium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.31,
    radiusVI_A: 0.95,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Hg2+",
    name: "Mercury(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusVI_A: 1.02,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Eu2+",
    name: "Europium(II)",
    oxidationState: 2,
    category: "inorganic-cation",
    radiusXII_A: 1.45,
    radiusVI_A: 1.17,
    preferredSites: ["A", "B"],
    source: "Shannon-Extended",
  },

  // --- Trivalent cations (+3) ---
  {
    symbol: "Al3+",
    name: "Aluminum(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.535,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ga3+",
    name: "Gallium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.62,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "In3+",
    name: "Indium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.8,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Tl3+",
    name: "Thallium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.885,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sc3+",
    name: "Scandium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.745,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Y3+",
    name: "Yttrium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.19,
    radiusVI_A: 0.9,
    preferredSites: ["A", "B"],
    source: "Shannon-Extended",
  },
  {
    symbol: "La3+",
    name: "Lanthanum(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.36,
    radiusVI_A: 1.032,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ce3+",
    name: "Cerium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.34,
    radiusVI_A: 1.01,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Nd3+",
    name: "Neodymium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.27,
    radiusVI_A: 0.983,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sm3+",
    name: "Samarium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.24,
    radiusVI_A: 0.958,
    preferredSites: ["A", "B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Gd3+",
    name: "Gadolinium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.22,
    radiusVI_A: 0.938,
    preferredSites: ["A", "B"],
    source: "Shannon-Extended",
  },
  {
    symbol: "Bi3+",
    name: "Bismuth(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusXII_A: 1.36,
    radiusVI_A: 1.03,
    preferredSites: ["B", "A"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sb3+",
    name: "Antimony(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.76,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Cr3+",
    name: "Chromium(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.615,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Mn3+",
    name: "Manganese(III) HS",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.645,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Fe3+",
    name: "Iron(III) HS",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.645,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Co3+",
    name: "Cobalt(III) HS",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.61,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ni3+",
    name: "Nickel(III) LS",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.56,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Au3+",
    name: "Gold(III)",
    oxidationState: 3,
    category: "inorganic-cation",
    radiusVI_A: 0.85,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },

  // --- Tetravalent, pentavalent & hexavalent B-site cations (+4, +5, +6) ---
  {
    symbol: "Si4+",
    name: "Silicon(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.4,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ge4+",
    name: "Germanium(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.53,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sn4+",
    name: "Tin(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.69,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Pb4+",
    name: "Lead(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.775,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ti4+",
    name: "Titanium(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.605,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Zr4+",
    name: "Zirconium(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.72,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Hf4+",
    name: "Hafnium(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.71,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ce4+",
    name: "Cerium(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusXII_A: 1.14,
    radiusVI_A: 0.87,
    preferredSites: ["B", "A"],
    source: "Shannon-1976",
  },
  {
    symbol: "Mn4+",
    name: "Manganese(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.53,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ru4+",
    name: "Ruthenium(IV)",
    oxidationState: 4,
    category: "inorganic-cation",
    radiusVI_A: 0.62,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Nb5+",
    name: "Niobium(V)",
    oxidationState: 5,
    category: "inorganic-cation",
    radiusVI_A: 0.64,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Ta5+",
    name: "Tantalum(V)",
    oxidationState: 5,
    category: "inorganic-cation",
    radiusVI_A: 0.64,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Sb5+",
    name: "Antimony(V)",
    oxidationState: 5,
    category: "inorganic-cation",
    radiusVI_A: 0.6,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "Mo6+",
    name: "Molybdenum(VI)",
    oxidationState: 6,
    category: "inorganic-cation",
    radiusVI_A: 0.59,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },
  {
    symbol: "W6+",
    name: "Tungsten(VI)",
    oxidationState: 6,
    category: "inorganic-cation",
    radiusVI_A: 0.6,
    preferredSites: ["B"],
    source: "Shannon-1976",
  },

  // --- X-site anions (-1, -2) ---
  {
    symbol: "F-",
    name: "Fluoride",
    oxidationState: -1,
    category: "anion",
    radiusVI_A: 1.33,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
  {
    symbol: "Cl-",
    name: "Chloride",
    oxidationState: -1,
    category: "anion",
    radiusVI_A: 1.81,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
  {
    symbol: "Br-",
    name: "Bromide",
    oxidationState: -1,
    category: "anion",
    radiusVI_A: 1.96,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
  {
    symbol: "I-",
    name: "Iodide",
    oxidationState: -1,
    category: "anion",
    radiusVI_A: 2.2,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
  {
    symbol: "O2-",
    name: "Oxide",
    oxidationState: -2,
    category: "anion",
    radiusVI_A: 1.4,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
  {
    symbol: "S2-",
    name: "Sulfide",
    oxidationState: -2,
    category: "anion",
    radiusVI_A: 1.84,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
  {
    symbol: "Se2-",
    name: "Selenide",
    oxidationState: -2,
    category: "anion",
    radiusVI_A: 1.98,
    preferredSites: ["X"],
    source: "Shannon-1976",
  },
];

const ION_LOOKUP_MAP: ReadonlyMap<string, PerovskiteIonRecord> = (() => {
  const map = new Map<string, PerovskiteIonRecord>();
  for (const ion of SHANNON_PEROVSKITE_IONS) {
    map.set(ion.symbol.toLowerCase(), ion);
    if (ion.aliases) {
      for (const alias of ion.aliases) {
        map.set(alias.toLowerCase(), ion);
      }
    }
  }
  return map;
})();

/** Returns the complete curated list of Shannon & Kieslich perovskite ions. */
export function listPerovskiteIons(): readonly PerovskiteIonRecord[] {
  return SHANNON_PEROVSKITE_IONS;
}

/** Looks up an embedded ion record by canonical symbol (e.g. `"Cs+"`, `"Pb2+"`, `"MA+"`) or alias (`"CH3NH3+"`). */
export function getPerovskiteIon(
  symbolOrAlias: string,
): PerovskiteIonRecord | undefined {
  return ION_LOOKUP_MAP.get(symbolOrAlias.trim().toLowerCase());
}

/**
 * Goldschmidt tolerance factor for corner-sharing ABX3 / A2BB'X6 perovskites:
 *   t = (r_A + r_X) / (sqrt(2) * (r_B + r_X))
 */
export function computeGoldschmidtToleranceFactor(
  rA_A: number,
  rB_A: number,
  rX_A: number,
): number {
  assertPositiveFinite(rA_A, "rA_A");
  assertPositiveFinite(rB_A, "rB_A");
  assertPositiveFinite(rX_A, "rX_A");
  return (rA_A + rX_A) / (Math.SQRT2 * (rB_A + rX_A));
}

/**
 * Octahedral factor for 6-coordinate BX6 octahedra:
 *   mu = r_B / r_X
 */
export function computeOctahedralFactor(rB_A: number, rX_A: number): number {
  assertPositiveFinite(rB_A, "rB_A");
  assertPositiveFinite(rX_A, "rX_A");
  return rB_A / rX_A;
}

/**
 * Bartel 1D perovskite tolerance factor (Bartel et al., Sci. Adv. 2019, 5, eaav0693):
 *   tau = (r_X / r_B) - n_A * (n_A - (r_A / r_B) / ln(r_A / r_B))
 *
 * Returns `Number.POSITIVE_INFINITY` if `rA_A <= rB_A` (violates the A > B size prerequisite
 * of the perovskite topology, yielding P(perovskite) = 0).
 */
export function computeBartelToleranceFactor(
  rA_A: number,
  rB_A: number,
  rX_A: number,
  nA: number,
): number {
  assertPositiveFinite(rA_A, "rA_A");
  assertPositiveFinite(rB_A, "rB_A");
  assertPositiveFinite(rX_A, "rX_A");
  if (!Number.isFinite(nA) || nA <= 0) {
    throw new Error(
      `A-site oxidation state nA must be a positive finite number, received ${String(nA)}.`,
    );
  }
  const ratioAB = rA_A / rB_A;
  if (ratioAB <= 1 + 1e-12) {
    return Number.POSITIVE_INFINITY;
  }
  return rX_A / rB_A - nA * (nA - ratioAB / Math.log(ratioAB));
}

/**
 * Smooth Platt-scaled perovskite stability probability P(perovskite | tau) centered at
 * the Bartel decision boundary tau_0 = 4.18 (P = 0.5 at tau = 4.18; P -> 0 as tau -> +inf).
 */
export function computeBartelPerovskiteProbability(tau: number): number {
  if (Number.isNaN(tau)) {
    throw new Error("tau must not be NaN.");
  }
  if (!Number.isFinite(tau)) {
    return tau > 0 ? 0 : 1;
  }
  const slope = 5.0;
  return 1 / (1 + Math.exp(slope * (tau - BARTEL_STABILITY_THRESHOLD)));
}

/**
 * Resolves a single ion input (database symbol or custom `{ symbol, radius_A, oxidationState }`)
 * for a specific crystallographic site (`"A"` uses CN=12 when available; `"B"` and `"X"` use CN=6).
 */
export function resolvePerovskiteSiteIon(
  spec: PerovskiteIonInput,
  site: PerovskiteSiteRole,
  fraction = 1,
): ResolvedSiteIon {
  if (!Number.isFinite(fraction) || fraction <= 0) {
    throw new Error(
      `Site component fraction must be a positive finite number, received ${String(fraction)}.`,
    );
  }

  if (typeof spec !== "string") {
    const symbol = spec.symbol.trim();
    if (!symbol) {
      throw new Error("Custom ion specification requires a non-empty symbol.");
    }
    assertPositiveFinite(spec.radius_A, `${symbol}.radius_A`);
    if (!Number.isFinite(spec.oxidationState) || spec.oxidationState === 0) {
      throw new Error(
        `Custom ion ${symbol} requires a non-zero finite oxidationState.`,
      );
    }
    validateSiteChargeSign(symbol, spec.oxidationState, site);
    return {
      symbol,
      name: spec.name ?? symbol,
      oxidationState: spec.oxidationState,
      radius_A: spec.radius_A,
      fraction,
      coordinationUsed: "custom",
    };
  }

  const record = getPerovskiteIon(spec);
  if (!record) {
    throw new Error(
      `Unknown ion "${spec}". Pass a curated symbol (e.g. "Cs+", "MA+", "Pb2+", "Ti4+", "O2-", "I-") or a custom ion object { symbol, radius_A, oxidationState }.`,
    );
  }

  validateSiteChargeSign(record.symbol, record.oxidationState, site);

  if (site === "A") {
    if (record.radiusXII_A !== undefined) {
      return {
        symbol: record.symbol,
        name: record.name,
        oxidationState: record.oxidationState,
        radius_A: record.radiusXII_A,
        fraction,
        coordinationUsed: 12,
      };
    }
    if (record.radiusVI_A !== undefined) {
      return {
        symbol: record.symbol,
        name: record.name,
        oxidationState: record.oxidationState,
        radius_A: record.radiusVI_A,
        fraction,
        coordinationUsed: 6,
      };
    }
  } else {
    if (record.radiusVI_A !== undefined) {
      return {
        symbol: record.symbol,
        name: record.name,
        oxidationState: record.oxidationState,
        radius_A: record.radiusVI_A,
        fraction,
        coordinationUsed: 6,
      };
    }
    if (record.radiusXII_A !== undefined) {
      return {
        symbol: record.symbol,
        name: record.name,
        oxidationState: record.oxidationState,
        radius_A: record.radiusXII_A,
        fraction,
        coordinationUsed: 12,
      };
    }
  }

  throw new Error(
    `No Shannon radius available for ion "${record.symbol}" on site ${site}.`,
  );
}

/**
 * Evaluates Goldschmidt tolerance factor `t`, octahedral factor `mu`, Bartel tolerance factor `tau`,
 * charge neutrality, double-perovskite rock-salt ordering tendency, and crystal-phase stability
 * (`"cubic" | "orthorhombic" | "non-perovskite"`) for ABX3, double A2BB'X6, or alloyed perovskites.
 */
export function evaluatePerovskiteStability(
  input: PerovskiteEvaluationInput,
): PerovskiteStabilityResult {
  const warnings: string[] = [];

  if (input.siteBPrime !== undefined && isComponentArray(input.siteB)) {
    throw new Error(
      "Cannot specify both `siteBPrime` (for stoichiometric A2BB'X6 double perovskites) and a multi-component array on `siteB`. Use either `siteB` + `siteBPrime` or a weighted array on `siteB`.",
    );
  }

  const isDoublePerovskite = input.siteBPrime !== undefined;

  const resolvedA = resolveSiteSpecification(input.siteA, "A", warnings);
  const resolvedB = isDoublePerovskite
    ? [
        resolvePerovskiteSiteIon(
          input.siteB as PerovskiteIonInput,
          "B",
          0.5,
        ),
        resolvePerovskiteSiteIon(input.siteBPrime!, "B", 0.5),
      ]
    : resolveSiteSpecification(input.siteB, "B", warnings);
  const resolvedX = resolveSiteSpecification(input.siteX, "X", warnings);

  for (const ionA of resolvedA) {
    if (ionA.coordinationUsed === 6) {
      warnings.push(
        `A-site ion ${ionA.symbol} lacks a tabulated CN=12 radius; using CN=6 Shannon radius (${ionA.radius_A.toFixed(3)} A) as fallback.`,
      );
    }
  }
  for (const ionB of resolvedB) {
    if (ionB.coordinationUsed === 12) {
      warnings.push(
        `B-site ion ${ionB.symbol} lacks a tabulated CN=6 radius; using CN=12 radius (${ionB.radius_A.toFixed(3)} A) as fallback.`,
      );
    }
  }

  const rA = weightedMean(resolvedA, (c) => c.radius_A);
  const rB = weightedMean(resolvedB, (c) => c.radius_A);
  const rX = weightedMean(resolvedX, (c) => c.radius_A);

  const nA = weightedMean(resolvedA, (c) => c.oxidationState);
  const nB = weightedMean(resolvedB, (c) => c.oxidationState);
  const nX = weightedMean(resolvedX, (c) => c.oxidationState);

  const cationSizeVarianceA_A2 = resolvedA.reduce(
    (acc, c) => acc + c.fraction * (c.radius_A - rA) * (c.radius_A - rA),
    0,
  );
  if (cationSizeVarianceA_A2 > 0.015) {
    warnings.push(
      `High A-site cation size variance (sigma_A^2 = ${cationSizeVarianceA_A2.toFixed(4)} A^2) may induce phase segregation or local lattice strain.`,
    );
  }

  const netChargePerABX3 = nA + nB + 3 * nX;
  const formulaMultiplier = isDoublePerovskite ? 2 : 1;
  const netChargePerFormula = netChargePerABX3 * formulaMultiplier;
  const isChargeNeutral = Math.abs(netChargePerABX3) <= 1e-6;
  if (!isChargeNeutral) {
    warnings.push(
      `Composition is not charge-balanced: net formal charge is ${netChargePerFormula >= 0 ? "+" : ""}${netChargePerFormula.toFixed(3)} per formula unit.`,
    );
  }

  const goldschmidtToleranceFactor = computeGoldschmidtToleranceFactor(
    rA,
    rB,
    rX,
  );
  const octahedralFactor = computeOctahedralFactor(rB, rX);
  const bartelToleranceFactor = computeBartelToleranceFactor(rA, rB, rX, nA);
  const bartelProbability = computeBartelPerovskiteProbability(
    bartelToleranceFactor,
  );
  const estimatedPseudoCubicLattice_A = 2 * (rB + rX);

  const effectiveOctahedralMin =
    Math.abs(nX) >= 1.5 ? OXIDE_EFFECTIVE_OCTAHEDRAL_MIN : PAULING_OCTAHEDRAL_MIN;

  const passesPaulingOctahedralRule =
    octahedralFactor >= PAULING_OCTAHEDRAL_MIN &&
    octahedralFactor <= EMPIRICAL_OCTAHEDRAL_MAX;

  let passesEffectiveOctahedralRule =
    octahedralFactor >= effectiveOctahedralMin &&
    octahedralFactor <= EMPIRICAL_OCTAHEDRAL_MAX;

  let doublePerovskiteMetrics: DoublePerovskiteMetrics | undefined;
  if (isDoublePerovskite) {
    const b1 = resolvedB[0]!;
    const b2 = resolvedB[1]!;
    const muB1 = b1.radius_A / rX;
    const muB2 = b2.radius_A / rX;
    const deltaRB_A = Math.abs(b1.radius_A - b2.radius_A);
    const octahedralMismatchDeltaMu = deltaRB_A / rX;
    const chargeDifferenceDeltaNB = Math.abs(
      b1.oxidationState - b2.oxidationState,
    );
    const subOctahedraStable =
      muB1 >= effectiveOctahedralMin &&
      muB1 <= EMPIRICAL_OCTAHEDRAL_MAX &&
      muB2 >= effectiveOctahedralMin &&
      muB2 <= EMPIRICAL_OCTAHEDRAL_MAX;

    if (!subOctahedraStable) {
      passesEffectiveOctahedralRule = false;
      warnings.push(
        `Double perovskite sub-octahedron falls outside octahedral stability limits (mu_${b1.symbol} = ${muB1.toFixed(3)}, mu_${b2.symbol} = ${muB2.toFixed(3)}).`,
      );
    }

    const rockSaltOrderingTendency: DoublePerovskiteMetrics["rockSaltOrderingTendency"] =
      chargeDifferenceDeltaNB > 2 ||
      (chargeDifferenceDeltaNB >= 2 && deltaRB_A >= 0.08) ||
      deltaRB_A >= 0.18
        ? "strong"
        : chargeDifferenceDeltaNB >= 2 ||
            (chargeDifferenceDeltaNB >= 1 && deltaRB_A >= 0.1) ||
            deltaRB_A >= 0.1
          ? "moderate"
          : "disordered-random";

    doublePerovskiteMetrics = {
      symbolB1: b1.symbol,
      symbolB2: b2.symbol,
      rB1_A: b1.radius_A,
      rB2_A: b2.radius_A,
      muB1,
      muB2,
      deltaRB_A,
      octahedralMismatchDeltaMu,
      chargeDifferenceDeltaNB,
      subOctahedraStable,
      rockSaltOrderingTendency,
    };
  }

  const passesGoldschmidtRule =
    goldschmidtToleranceFactor >= GOLDSCHMIDT_ORTHORHOMBIC_MIN &&
    goldschmidtToleranceFactor <= GOLDSCHMIDT_PEROVSKITE_MAX;

  const isBartelStable =
    rA > rB && bartelToleranceFactor < BARTEL_STABILITY_THRESHOLD;

  const goldschmidtClass: PerovskiteStabilityClass =
    rA <= rB || !passesEffectiveOctahedralRule || !passesGoldschmidtRule
      ? "non-perovskite"
      : goldschmidtToleranceFactor >= GOLDSCHMIDT_CUBIC_MIN
        ? "cubic"
        : "orthorhombic";

  let stabilityClass: PerovskiteStabilityClass;
  let structuralSubregime: PerovskiteStructuralSubregime;

  if (rA <= rB) {
    stabilityClass = "non-perovskite";
    structuralSubregime = "cation-inversion-non-perovskite";
  } else if (!passesEffectiveOctahedralRule) {
    stabilityClass = "non-perovskite";
    structuralSubregime = "octahedral-instability-non-perovskite";
  } else if (goldschmidtToleranceFactor > GOLDSCHMIDT_PEROVSKITE_MAX) {
    stabilityClass = "non-perovskite";
    structuralSubregime = "hexagonal-face-sharing-non-perovskite";
  } else if (goldschmidtToleranceFactor < GOLDSCHMIDT_ORTHORHOMBIC_MIN) {
    stabilityClass = "non-perovskite";
    structuralSubregime =
      "low-tolerance-edge-sharing-or-ilmenite-non-perovskite";
  } else if (!isBartelStable) {
    stabilityClass = "non-perovskite";
    structuralSubregime = "bartel-unstable-non-perovskite";
  } else if (goldschmidtToleranceFactor >= GOLDSCHMIDT_CUBIC_MIN) {
    stabilityClass = "cubic";
    structuralSubregime =
      goldschmidtToleranceFactor <= GOLDSCHMIDT_IDEAL_CUBIC_MAX
        ? "ideal-cubic"
        : "tetragonal-ferroelectric-or-cubic";
  } else {
    stabilityClass = "orthorhombic";
    structuralSubregime = "tilted-orthorhombic-Pnma";
  }

  const bartelOverridesGoldschmidt =
    goldschmidtClass !== "non-perovskite" &&
    stabilityClass === "non-perovskite";

  if (
    isBartelStable &&
    bartelToleranceFactor >= BARTEL_STABILITY_THRESHOLD - 0.12
  ) {
    warnings.push(
      `Borderline Bartel tolerance factor (tau = ${bartelToleranceFactor.toFixed(3)} near 4.18 threshold); polymorphism or moisture/thermal phase instability may occur.`,
    );
  }

  const isAlloyed =
    resolvedA.length > 1 ||
    (!isDoublePerovskite && resolvedB.length > 1) ||
    resolvedX.length > 1;

  const formulaType: PerovskiteStabilityResult["formulaType"] =
    isDoublePerovskite
      ? "A2BBPrimeX6"
      : isAlloyed
        ? "alloyed-ABX3"
        : "ABX3";

  const formula =
    input.label?.trim() ||
    formatPerovskiteFormula(resolvedA, resolvedB, resolvedX, isDoublePerovskite);

  return {
    formula,
    formulaType,
    resolvedSites: {
      siteA: resolvedA,
      siteB: resolvedB,
      siteX: resolvedX,
    },
    effectiveRadii_A: {
      rA,
      rB,
      rX,
    },
    effectiveOxidationStates: {
      nA,
      nB,
      nX,
    },
    chargeNeutrality: {
      netChargePerABX3,
      netChargePerFormula,
      isChargeNeutral,
    },
    goldschmidtToleranceFactor,
    octahedralFactor,
    bartelToleranceFactor,
    bartelProbability,
    estimatedPseudoCubicLattice_A,
    cationSizeVarianceA_A2,
    passesPaulingOctahedralRule,
    passesEffectiveOctahedralRule,
    passesGoldschmidtRule,
    isBartelStable,
    goldschmidtClass,
    stabilityClass,
    bartelOverridesGoldschmidt,
    structuralSubregime,
    ...(doublePerovskiteMetrics ? { doublePerovskiteMetrics } : {}),
    warnings,
  };
}

/**
 * Deterministically scans a binary A-site solid solution A_(1-x) A'_x B X_3 (or double A2BB'X6)
 * across x in [0, 1], locating the Bartel-stable window (tau < 4.18), the cubic perovskite window,
 * and the optimal composition x* minimizing |t(x) - 1.0| within the stable cubic regime.
 */
export function scanBinaryASitePerovskiteAlloy(
  params: BinaryASiteAlloyScanInput,
): BinaryASiteAlloyScanResult {
  const steps = params.steps ?? 100;
  if (!Number.isInteger(steps) || steps < 2 || steps > 10000) {
    throw new Error(
      `steps must be an integer between 2 and 10000, received ${String(steps)}.`,
    );
  }

  const points: BinaryASiteAlloyPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = i / steps;
    const siteA: PerovskiteSiteSpecification =
      i === 0
        ? params.baseIonA
        : i === steps
          ? params.dopantIonA
          : [
              { ion: params.baseIonA, fraction: 1 - x },
              { ion: params.dopantIonA, fraction: x },
            ];

    const res = evaluatePerovskiteStability({
      siteA,
      siteB: params.siteB,
      ...(params.siteBPrime !== undefined
        ? { siteBPrime: params.siteBPrime }
        : {}),
      siteX: params.siteX,
    });

    points.push({
      dopantFractionX: x,
      rA_A: res.effectiveRadii_A.rA,
      goldschmidtToleranceFactor: res.goldschmidtToleranceFactor,
      bartelToleranceFactor: res.bartelToleranceFactor,
      cationSizeVarianceA_A2: res.cationSizeVarianceA_A2,
      stabilityClass: res.stabilityClass,
    });
  }

  const bartelIndices = points.filter(
    (p) => p.stabilityClass !== "non-perovskite",
  );
  const bartelStableWindowX =
    bartelIndices.length > 0
      ? {
          minX: bartelIndices[0]!.dopantFractionX,
          maxX: bartelIndices[bartelIndices.length - 1]!.dopantFractionX,
        }
      : null;

  const cubicPoints = points.filter((p) => p.stabilityClass === "cubic");
  const cubicStableWindowX =
    cubicPoints.length > 0
      ? {
          minX: cubicPoints[0]!.dopantFractionX,
          maxX: cubicPoints[cubicPoints.length - 1]!.dopantFractionX,
        }
      : null;

  let optimalCubicPoint: BinaryASiteAlloyPoint | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const pt of cubicPoints) {
    const delta = Math.abs(pt.goldschmidtToleranceFactor - 1.0);
    if (delta < bestDelta) {
      bestDelta = delta;
      optimalCubicPoint = pt;
    }
  }

  return {
    points,
    bartelStableWindowX,
    cubicStableWindowX,
    optimalCubicPoint,
  };
}

// --- Internal helpers ---

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `${name} must be a positive finite number (in Angstroms), received ${String(value)}.`,
    );
  }
}

function validateSiteChargeSign(
  symbol: string,
  oxidationState: number,
  site: PerovskiteSiteRole,
): void {
  if ((site === "A" || site === "B") && oxidationState <= 0) {
    throw new Error(
      `Ion "${symbol}" has oxidation state ${oxidationState} and cannot occupy cation site ${site}.`,
    );
  }
  if (site === "X" && oxidationState >= 0) {
    throw new Error(
      `Ion "${symbol}" has oxidation state +${oxidationState} and cannot occupy anion site X.`,
    );
  }
}

function isComponentArray(
  spec: PerovskiteSiteSpecification,
): spec is readonly WeightedSiteComponent[] {
  return Array.isArray(spec);
}

function resolveSiteSpecification(
  spec: PerovskiteSiteSpecification,
  site: PerovskiteSiteRole,
  warnings: string[],
): ResolvedSiteIon[] {
  if (!isComponentArray(spec)) {
    return [resolvePerovskiteSiteIon(spec, site, 1)];
  }

  if (spec.length === 0) {
    throw new Error(`Site ${site} component list must not be empty.`);
  }

  let totalWeight = 0;
  for (const item of spec) {
    if (!Number.isFinite(item.fraction) || item.fraction <= 0) {
      throw new Error(
        `Site ${site} component fraction must be a positive finite number, received ${String(item.fraction)}.`,
      );
    }
    totalWeight += item.fraction;
  }

  if (Math.abs(totalWeight - 1) > 1e-3) {
    warnings.push(
      `Site ${site} component weights sum to ${totalWeight.toFixed(4)}; normalized to unity.`,
    );
  }

  return spec.map((item) =>
    resolvePerovskiteSiteIon(item.ion, site, item.fraction / totalWeight),
  );
}

function weightedMean(
  items: readonly ResolvedSiteIon[],
  selector: (item: ResolvedSiteIon) => number,
): number {
  let sum = 0;
  for (const item of items) {
    sum += item.fraction * selector(item);
  }
  return sum;
}

function stripIonCharge(symbol: string): string {
  return symbol.replace(/[0-9]*[+-]+$/, "");
}

function formatStoichNumber(value: number): string {
  if (Math.abs(value - Math.round(value)) < 1e-6) {
    const rounded = Math.round(value);
    return rounded === 1 ? "" : String(rounded);
  }
  return Number(value.toFixed(3)).toString();
}

function formatSiteGroup(
  ions: readonly ResolvedSiteIon[],
  siteStoichMultiplier: number,
  wrapPolyatomicWhenScaled: boolean,
): string {
  if (ions.length === 1) {
    const bare = stripIonCharge(ions[0]!.symbol);
    const countStr = formatStoichNumber(siteStoichMultiplier);
    if (!countStr) {
      return bare;
    }
    const isPolyatomic =
      bare.length > 2 || /[0-9()]/.test(bare) || bare === "MA" || bare === "FA";
    return wrapPolyatomicWhenScaled && isPolyatomic
      ? `(${bare})${countStr}`
      : `${bare}${countStr}`;
  }

  const inner = ions
    .map((c) => {
      const bare = stripIonCharge(c.symbol);
      const fracStr = formatStoichNumber(c.fraction * siteStoichMultiplier);
      const isPolyatomic = /[0-9()]/.test(bare);
      return isPolyatomic && fracStr ? `(${bare})${fracStr}` : `${bare}${fracStr}`;
    })
    .join("");

  return inner;
}

function formatPerovskiteFormula(
  siteA: readonly ResolvedSiteIon[],
  siteB: readonly ResolvedSiteIon[],
  siteX: readonly ResolvedSiteIon[],
  isDoublePerovskite: boolean,
): string {
  if (isDoublePerovskite && siteB.length === 2) {
    const partA = formatSiteGroup(siteA, 2, true);
    const partB1 = stripIonCharge(siteB[0]!.symbol);
    const partB2 = stripIonCharge(siteB[1]!.symbol);
    const partX =
      siteX.length === 1
        ? `${stripIonCharge(siteX[0]!.symbol)}6`
        : `(${siteX.map((c) => `${stripIonCharge(c.symbol)}${formatStoichNumber(c.fraction)}`).join("")})6`;
    return `${partA}${partB1}${partB2}${partX}`;
  }

  const partA = formatSiteGroup(siteA, 1, false);
  const partB = formatSiteGroup(siteB, 1, false);
  const partX =
    siteX.length === 1
      ? `${stripIonCharge(siteX[0]!.symbol)}3`
      : `(${siteX.map((c) => `${stripIonCharge(c.symbol)}${formatStoichNumber(c.fraction)}`).join("")})3`;
  return `${partA}${partB}${partX}`;
}
