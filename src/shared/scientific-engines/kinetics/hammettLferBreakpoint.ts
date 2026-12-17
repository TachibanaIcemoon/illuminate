/**
 * Hammett & Taft Linear Free-Energy Relationship (LFER) Physical-Organic Kinetics Engine
 *
 * Implements:
 * 1. Curated 51-substituent aromatic Hammett parameter table (`HAMMETT_SUBSTITUENT_TABLE` &
 *    `HAMMETT_SUBSTITUENT_LIST`) spanning `sigma_p`, `sigma_m`, `sigma_plus` (Brown-Okamoto σ⁺),
 *    and `sigma_minus` (nucleophilic through-resonance σ⁻) from Hansch, Leo & Taft (Chem. Rev. 1991, 91, 165).
 * 2. `fitHammettCorrelation`:
 *    - Linear Hammett regression: log10(k_X) = ρ * σ + log10(k_0) (with exact Student-t 95% CI).
 *    - Automatic 4-scale comparator & best σ-scale selector (`sigma_p`, `sigma_m`, `sigma_plus`, `sigma_minus`),
 *      distinguishing Yukawa-Tsuno / Brown-Okamoto direct through-resonance curvature from genuine mechanism breaks.
 *    - Exact Hudson continuous 2-segment piecewise linear regression & extra-sum-of-squares F(2, N - 4)
 *      breakpoint detector for V-shaped (concave-up competing parallel mechanisms, e.g. SN1 -> SN2)
 *      and inverted-V (concave-down rate-determining-step change) Hammett plots.
 * 3. Curated 24-substituent aliphatic Taft parameter table (`TAFT_SUBSTITUENT_TABLE`) &
 *    `fitTaftCorrelation` solving log10(k_R / k_Me) = ρ* σ* + δ E_s + c.
 */

export type HammettSigmaScale = "sigma_p" | "sigma_m" | "sigma_plus" | "sigma_minus";

export const HAMMETT_SIGMA_SCALES: readonly HammettSigmaScale[] = [
  "sigma_p",
  "sigma_m",
  "sigma_plus",
  "sigma_minus",
] as const;

export interface HammettSubstituentEntry {
  /** Canonical short substituent key (e.g. "OMe", "NO2", "CF3", "H"). */
  readonly key: string;
  /** Descriptive chemical group name. */
  readonly name: string;
  /** Accepted chemical formula / shorthand aliases. */
  readonly aliases: readonly string[];
  /** Standard para Hammett constant σ_p (benzoic acid ionization in H2O at 25 °C). */
  readonly sigma_p: number;
  /** Standard meta Hammett constant σ_m (predominantly inductive/field effect). */
  readonly sigma_m: number;
  /** Brown-Okamoto electrophilic resonance constant σ_p⁺ (cumyl chloride SN1 solvolysis). */
  readonly sigma_plus: number;
  /** Nucleophilic resonance constant σ_p⁻ (phenol / anilinium acidity & SNAr). */
  readonly sigma_minus: number;
}

/**
 * Built-in 51-substituent canonical Hammett table compiled from:
 * - Hansch, C.; Leo, A.; Taft, R. W. Chem. Rev. 1991, 91 (2), 165–195.
 * - Brown, H. C.; Okamoto, Y. J. Am. Chem. Soc. 1958, 80 (18), 4979–4987.
 */
export const HAMMETT_SUBSTITUENT_LIST: readonly HammettSubstituentEntry[] = [
  {
    key: "O-",
    name: "oxido (-O⁻)",
    aliases: ["oxido", "O(-)", "O^-"],
    sigma_p: -0.81,
    sigma_m: -0.47,
    sigma_plus: -2.30,
    sigma_minus: -0.81,
  },
  {
    key: "NMe2",
    name: "dimethylamino (-N(CH3)2)",
    aliases: ["N(CH3)2", "dimethylamino"],
    sigma_p: -0.83,
    sigma_m: -0.16,
    sigma_plus: -1.70,
    sigma_minus: -0.12,
  },
  {
    key: "NEt2",
    name: "diethylamino (-N(C2H5)2)",
    aliases: ["N(C2H5)2", "N(Et)2", "diethylamino"],
    sigma_p: -0.72,
    sigma_m: -0.23,
    sigma_plus: -2.07,
    sigma_minus: -0.72,
  },
  {
    key: "NHMe",
    name: "methylamino (-NHCH3)",
    aliases: ["NHCH3", "methylamino"],
    sigma_p: -0.70,
    sigma_m: -0.21,
    sigma_plus: -1.81,
    sigma_minus: -0.70,
  },
  {
    key: "NH2",
    name: "amino (-NH2)",
    aliases: ["amino"],
    sigma_p: -0.66,
    sigma_m: -0.16,
    sigma_plus: -1.30,
    sigma_minus: -0.15,
  },
  {
    key: "NHOH",
    name: "hydroxylamino (-NHOH)",
    aliases: ["hydroxylamino"],
    sigma_p: -0.34,
    sigma_m: -0.04,
    sigma_plus: -0.34,
    sigma_minus: -0.34,
  },
  {
    key: "OH",
    name: "hydroxyl (-OH)",
    aliases: ["hydroxy", "hydroxyl"],
    sigma_p: -0.37,
    sigma_m: 0.12,
    sigma_plus: -0.92,
    sigma_minus: -0.37,
  },
  {
    key: "OMe",
    name: "methoxy (-OCH3)",
    aliases: ["OCH3", "MeO", "CH3O", "methoxy"],
    sigma_p: -0.27,
    sigma_m: 0.12,
    sigma_plus: -0.78,
    sigma_minus: -0.26,
  },
  {
    key: "OEt",
    name: "ethoxy (-OC2H5)",
    aliases: ["OC2H5", "EtO", "C2H5O", "ethoxy"],
    sigma_p: -0.24,
    sigma_m: 0.10,
    sigma_plus: -0.81,
    sigma_minus: -0.28,
  },
  {
    key: "OPr",
    name: "n-propoxy (-OC3H7)",
    aliases: ["OnPr", "OC3H7", "propoxy", "n-propoxy"],
    sigma_p: -0.25,
    sigma_m: 0.10,
    sigma_plus: -0.83,
    sigma_minus: -0.25,
  },
  {
    key: "OiPr",
    name: "isopropoxy (-OCH(CH3)2)",
    aliases: ["OCH(CH3)2", "iPrO", "isopropoxy"],
    sigma_p: -0.45,
    sigma_m: 0.10,
    sigma_plus: -0.85,
    sigma_minus: -0.45,
  },
  {
    key: "OPh",
    name: "phenoxy (-OC6H5)",
    aliases: ["OC6H5", "PhO", "phenoxy"],
    sigma_p: -0.03,
    sigma_m: 0.25,
    sigma_plus: -0.50,
    sigma_minus: -0.10,
  },
  {
    key: "NHAc",
    name: "acetamido (-NHCOCH3)",
    aliases: ["NHCOCH3", "NHCOMe", "acetamido"],
    sigma_p: 0.00,
    sigma_m: 0.21,
    sigma_plus: -0.60,
    sigma_minus: 0.00,
  },
  {
    key: "OAc",
    name: "acetoxy (-OCOCH3)",
    aliases: ["OCOCH3", "OCOMe", "acetoxy"],
    sigma_p: 0.31,
    sigma_m: 0.39,
    sigma_plus: -0.19,
    sigma_minus: 0.31,
  },
  {
    key: "SMe",
    name: "methylthio (-SCH3)",
    aliases: ["SCH3", "MeS", "methylthio"],
    sigma_p: 0.00,
    sigma_m: 0.15,
    sigma_plus: -0.60,
    sigma_minus: 0.06,
  },
  {
    key: "SH",
    name: "mercapto (-SH)",
    aliases: ["mercapto", "thiol"],
    sigma_p: 0.15,
    sigma_m: 0.25,
    sigma_plus: -0.37,
    sigma_minus: 0.15,
  },
  {
    key: "cPr",
    name: "cyclopropyl (-c-C3H5)",
    aliases: ["cyclopropyl", "c-C3H5"],
    sigma_p: -0.21,
    sigma_m: -0.07,
    sigma_plus: -0.41,
    sigma_minus: -0.09,
  },
  {
    key: "tBu",
    name: "tert-butyl (-C(CH3)3)",
    aliases: ["t-Bu", "C(CH3)3", "CMe3", "tert-butyl"],
    sigma_p: -0.20,
    sigma_m: -0.10,
    sigma_plus: -0.26,
    sigma_minus: -0.13,
  },
  {
    key: "Me",
    name: "methyl (-CH3)",
    aliases: ["CH3", "methyl"],
    sigma_p: -0.17,
    sigma_m: -0.07,
    sigma_plus: -0.31,
    sigma_minus: -0.17,
  },
  {
    key: "Et",
    name: "ethyl (-C2H5)",
    aliases: ["C2H5", "CH2CH3", "ethyl"],
    sigma_p: -0.15,
    sigma_m: -0.07,
    sigma_plus: -0.30,
    sigma_minus: -0.19,
  },
  {
    key: "nPr",
    name: "n-propyl (-C3H7)",
    aliases: ["Pr", "C3H7", "CH2CH2CH3", "propyl", "n-propyl"],
    sigma_p: -0.13,
    sigma_m: -0.06,
    sigma_plus: -0.29,
    sigma_minus: -0.13,
  },
  {
    key: "iPr",
    name: "isopropyl (-CH(CH3)2)",
    aliases: ["i-Pr", "CH(CH3)2", "CHMe2", "isopropyl"],
    sigma_p: -0.15,
    sigma_m: -0.04,
    sigma_plus: -0.28,
    sigma_minus: -0.16,
  },
  {
    key: "nBu",
    name: "n-butyl (-C4H9)",
    aliases: ["Bu", "C4H9", "butyl", "n-butyl"],
    sigma_p: -0.16,
    sigma_m: -0.08,
    sigma_plus: -0.29,
    sigma_minus: -0.12,
  },
  {
    key: "Bn",
    name: "benzyl (-CH2C6H5)",
    aliases: ["CH2Ph", "CH2C6H5", "benzyl"],
    sigma_p: -0.09,
    sigma_m: -0.08,
    sigma_plus: -0.28,
    sigma_minus: -0.09,
  },
  {
    key: "SiMe3",
    name: "trimethylsilyl (-Si(CH3)3)",
    aliases: ["TMS", "Si(CH3)3", "trimethylsilyl"],
    sigma_p: -0.07,
    sigma_m: -0.04,
    sigma_plus: 0.02,
    sigma_minus: 0.11,
  },
  {
    key: "H",
    name: "hydrogen (-H)",
    aliases: ["hydrogen", "unsubstituted"],
    sigma_p: 0.00,
    sigma_m: 0.00,
    sigma_plus: 0.00,
    sigma_minus: 0.00,
  },
  {
    key: "Ph",
    name: "phenyl (-C6H5)",
    aliases: ["C6H5", "phenyl"],
    sigma_p: -0.01,
    sigma_m: 0.06,
    sigma_plus: -0.18,
    sigma_minus: 0.02,
  },
  {
    key: "CH=CH2",
    name: "vinyl (-CH=CH2)",
    aliases: ["vinyl", "ethenyl"],
    sigma_p: -0.04,
    sigma_m: 0.06,
    sigma_plus: -0.16,
    sigma_minus: 0.12,
  },
  {
    key: "C#CH",
    name: "ethynyl (-C≡CH)",
    aliases: ["CCH", "ethynyl"],
    sigma_p: 0.23,
    sigma_m: 0.21,
    sigma_plus: 0.18,
    sigma_minus: 0.53,
  },
  {
    key: "F",
    name: "fluoro (-F)",
    aliases: ["fluoro"],
    sigma_p: 0.06,
    sigma_m: 0.34,
    sigma_plus: -0.07,
    sigma_minus: -0.03,
  },
  {
    key: "Cl",
    name: "chloro (-Cl)",
    aliases: ["chloro"],
    sigma_p: 0.23,
    sigma_m: 0.37,
    sigma_plus: 0.11,
    sigma_minus: 0.19,
  },
  {
    key: "Br",
    name: "bromo (-Br)",
    aliases: ["bromo"],
    sigma_p: 0.23,
    sigma_m: 0.39,
    sigma_plus: 0.15,
    sigma_minus: 0.25,
  },
  {
    key: "I",
    name: "iodo (-I)",
    aliases: ["iodo"],
    sigma_p: 0.18,
    sigma_m: 0.35,
    sigma_plus: 0.14,
    sigma_minus: 0.27,
  },
  {
    key: "CH2Cl",
    name: "chloromethyl (-CH2Cl)",
    aliases: ["chloromethyl"],
    sigma_p: 0.12,
    sigma_m: 0.11,
    sigma_plus: -0.01,
    sigma_minus: 0.12,
  },
  {
    key: "OCF3",
    name: "trifluoromethoxy (-OCF3)",
    aliases: ["CF3O", "trifluoromethoxy"],
    sigma_p: 0.35,
    sigma_m: 0.38,
    sigma_plus: 0.35,
    sigma_minus: 0.27,
  },
  {
    key: "SCF3",
    name: "trifluoromethylthio (-SCF3)",
    aliases: ["CF3S", "trifluoromethylthio"],
    sigma_p: 0.50,
    sigma_m: 0.40,
    sigma_plus: 0.50,
    sigma_minus: 0.64,
  },
  {
    key: "CONH2",
    name: "carbamoyl (-CONH2)",
    aliases: ["carbamoyl", "carboxamide"],
    sigma_p: 0.36,
    sigma_m: 0.28,
    sigma_plus: 0.36,
    sigma_minus: 0.61,
  },
  {
    key: "CHO",
    name: "formyl (-CHO)",
    aliases: ["formyl"],
    sigma_p: 0.42,
    sigma_m: 0.35,
    sigma_plus: 0.73,
    sigma_minus: 1.03,
  },
  {
    key: "COPh",
    name: "benzoyl (-COC6H5)",
    aliases: ["Bz", "COC6H5", "benzoyl"],
    sigma_p: 0.43,
    sigma_m: 0.34,
    sigma_plus: 0.51,
    sigma_minus: 0.83,
  },
  {
    key: "CO2H",
    name: "carboxyl (-COOH)",
    aliases: ["COOH", "carboxyl", "carboxy"],
    sigma_p: 0.45,
    sigma_m: 0.37,
    sigma_plus: 0.42,
    sigma_minus: 0.77,
  },
  {
    key: "CO2Me",
    name: "methoxycarbonyl (-COOCH3)",
    aliases: ["COOMe", "COOCH3", "CO2CH3", "methoxycarbonyl"],
    sigma_p: 0.45,
    sigma_m: 0.37,
    sigma_plus: 0.49,
    sigma_minus: 0.75,
  },
  {
    key: "CO2Et",
    name: "ethoxycarbonyl (-COOC2H5)",
    aliases: ["COOEt", "COOC2H5", "CO2C2H5", "ethoxycarbonyl"],
    sigma_p: 0.45,
    sigma_m: 0.37,
    sigma_plus: 0.48,
    sigma_minus: 0.75,
  },
  {
    key: "SOMe",
    name: "methylsulfinyl (-SOCH3)",
    aliases: ["SOCH3", "methylsulfinyl"],
    sigma_p: 0.49,
    sigma_m: 0.52,
    sigma_plus: 0.49,
    sigma_minus: 0.73,
  },
  {
    key: "COMe",
    name: "acetyl (-COCH3)",
    aliases: ["Ac", "COCH3", "acetyl"],
    sigma_p: 0.50,
    sigma_m: 0.38,
    sigma_plus: 0.50,
    sigma_minus: 0.84,
  },
  {
    key: "CF3",
    name: "trifluoromethyl (-CF3)",
    aliases: ["trifluoromethyl"],
    sigma_p: 0.54,
    sigma_m: 0.43,
    sigma_plus: 0.61,
    sigma_minus: 0.65,
  },
  {
    key: "CN",
    name: "cyano (-CN)",
    aliases: ["cyano", "nitrile"],
    sigma_p: 0.66,
    sigma_m: 0.56,
    sigma_plus: 0.66,
    sigma_minus: 1.00,
  },
  {
    key: "SO2Me",
    name: "methylsulfonyl (-SO2CH3)",
    aliases: ["Ms", "SO2CH3", "mesyl", "methylsulfonyl"],
    sigma_p: 0.72,
    sigma_m: 0.60,
    sigma_plus: 0.72,
    sigma_minus: 1.13,
  },
  {
    key: "NO2",
    name: "nitro (-NO2)",
    aliases: ["nitro"],
    sigma_p: 0.78,
    sigma_m: 0.71,
    sigma_plus: 0.79,
    sigma_minus: 1.27,
  },
  {
    key: "NMe3+",
    name: "trimethylammonio (-N(CH3)3⁺)",
    aliases: ["N(CH3)3+", "trimethylammonio"],
    sigma_p: 0.82,
    sigma_m: 0.88,
    sigma_plus: 0.41,
    sigma_minus: 0.77,
  },
  {
    key: "NO",
    name: "nitroso (-NO)",
    aliases: ["nitroso"],
    sigma_p: 0.91,
    sigma_m: 0.62,
    sigma_plus: 0.91,
    sigma_minus: 1.63,
  },
  {
    key: "SO2CF3",
    name: "trifluoromethylsulfonyl (-SO2CF3)",
    aliases: ["Tf", "triflyl", "trifluoromethylsulfonyl"],
    sigma_p: 0.96,
    sigma_m: 0.83,
    sigma_plus: 0.96,
    sigma_minus: 1.63,
  },
] as const;

export const HAMMETT_SUBSTITUENT_TABLE: Readonly<Record<string, HammettSubstituentEntry>> =
  Object.freeze(
    Object.fromEntries(HAMMETT_SUBSTITUENT_LIST.map((entry) => [entry.key, entry])),
  );

function normalizeSubstituentToken(raw: string): string {
  const compact = raw.trim().replace(/\s+/g, "");
  const withoutLeadingBond = compact.startsWith("-") ? compact.slice(1) : compact;
  return withoutLeadingBond.toLowerCase();
}

const HAMMETT_ALIAS_MAP: ReadonlyMap<string, HammettSubstituentEntry> = (() => {
  const map = new Map<string, HammettSubstituentEntry>();
  for (const entry of HAMMETT_SUBSTITUENT_LIST) {
    map.set(normalizeSubstituentToken(entry.key), entry);
    for (const alias of entry.aliases) {
      map.set(normalizeSubstituentToken(alias), entry);
    }
  }
  return map;
})();

export interface ResolvedHammettSubstituent {
  readonly entry: HammettSubstituentEntry;
  readonly position: "para" | "meta" | undefined;
}

/**
 * Resolves a substituent token (supporting optional positional prefixes such as
 * `"p-OMe"`, `"4-NO2"`, `"m-Cl"`, `"3-CF3"`, or leading bond `"-OCH3"`) against
 * the built-in 51-substituent Hammett table.
 */
export function lookupHammettSubstituent(substituent: string): ResolvedHammettSubstituent {
  if (typeof substituent !== "string" || substituent.trim().length === 0) {
    throw new RangeError("Substituent name must be a non-empty string.");
  }

  const trimmed = substituent.trim();
  const direct = HAMMETT_ALIAS_MAP.get(normalizeSubstituentToken(trimmed));
  if (direct !== undefined) {
    return { entry: direct, position: undefined };
  }

  const paraMatch = /^(?:p|para|4)-(.+)$/i.exec(trimmed);
  if (paraMatch?.[1]) {
    const entry = HAMMETT_ALIAS_MAP.get(normalizeSubstituentToken(paraMatch[1]));
    if (entry !== undefined) {
      return { entry, position: "para" };
    }
  }

  const metaMatch = /^(?:m|meta|3)-(.+)$/i.exec(trimmed);
  if (metaMatch?.[1]) {
    const entry = HAMMETT_ALIAS_MAP.get(normalizeSubstituentToken(metaMatch[1]));
    if (entry !== undefined) {
      return { entry, position: "meta" };
    }
  }

  if (/^(?:o|ortho|2)-(.+)$/i.test(trimmed)) {
    throw new RangeError(
      `Ortho-substituted group "${substituent}" exhibits proximity steric effects not parameterized by standard meta/para Hammett σ constants; use Taft polar/steric LFER (fitTaftCorrelation) or provide an explicit numeric sigma.`,
    );
  }

  throw new RangeError(
    `Unknown Hammett substituent "${substituent}". Provide one of the ${HAMMETT_SUBSTITUENT_LIST.length} built-in substituents (e.g. "OMe", "Me", "H", "Cl", "CF3", "CN", "NO2") or supply an explicit numeric sigma.`,
  );
}

/**
 * Returns the numeric Hammett σ value for a substituent on `scale`.
 * If the substituent explicitly specifies a `meta` ring position (e.g. `"m-OMe"`),
 * returns `sigma_m` when `respectMetaPosition` is true (default).
 */
export function getSubstituentSigma(
  substituent: string,
  scale: HammettSigmaScale = "sigma_p",
  respectMetaPosition = true,
): number {
  const resolved = lookupHammettSubstituent(substituent);
  if (respectMetaPosition && resolved.position === "meta") {
    return resolved.entry.sigma_m;
  }
  return resolved.entry[scale];
}

export interface HammettDataPointInput {
  /** Substituent symbol from `HAMMETT_SUBSTITUENT_TABLE` (e.g. "OMe", "p-NO2", "m-Cl", "H"). Optional when numeric `sigma` is provided. */
  readonly substituent?: string;
  /** Optional explicit ring position ("para" | "meta"). Overrides prefix parsing when supplied. */
  readonly position?: "para" | "meta";
  /** Explicit numeric Hammett σ value (optional override for non-tabulated groups). */
  readonly sigma?: number;
  /** Rate constant k (> 0). */
  readonly rateConstant?: number;
  /** Shorthand alias for `rateConstant` k (> 0). */
  readonly k?: number;
  /** Equilibrium constant K (> 0), transformed identically via log10(K). */
  readonly equilibriumConstant?: number;
  /** Directly supplied base-10 log value: log10(k), log10(k_X / k_H), or log10(K). */
  readonly log10K?: number;
  /** Acid dissociation pKa (-log10 Ka), transformed via log10(Ka) = -pKa. */
  readonly pKa?: number;
  /** Optional standard uncertainty σ(log10 k) > 0 in base-10 log units for inverse-variance WLS. */
  readonly sigmaLog10K?: number;
}

export interface HammettFitOptions {
  /**
   * Which Hammett σ scale to use for the primary correlation:
   * - `"auto"` (default): selects the best-fitting scale among `sigma_p`, `sigma_m`, `sigma_plus`, `sigma_minus`
   *   via Schwarz BIC across single-line and statistically validated 2-segment models (preferring `sigma_p` on exact ties).
   * - `"sigma_p"` | `"sigma_m"` | `"sigma_plus"` | `"sigma_minus"`: pins the primary regression and breakpoint
   *   detector to that scale while still reporting `bestSigmaScale` and `scaleComparisons`.
   */
  readonly sigmaScale?: HammettSigmaScale | "auto";
  /** Optional reference rate/equilibrium constant k_H (> 0) used to compute `observedLog10KRel = log10(k / k_H)`. */
  readonly referenceRateConstant?: number;
  /** Significance level α for the extra-sum-of-squares F(2, N - 4) breakpoint test (default: 0.05). */
  readonly breakpointAlpha?: number;
  /** Minimum absolute slope change |ρ_right - ρ_left| required to declare a physical mechanism/RDS breakpoint (default: 0.35). */
  readonly minBreakpointDeltaRho?: number;
}

export interface HammettScaleComparison {
  readonly scale: HammettSigmaScale;
  readonly rho: number;
  readonly rhoStdErr: number | undefined;
  readonly intercept: number;
  readonly rSquared: number;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number | undefined;
}

export type HammettCurvatureType =
  | "linear_single_regime"
  | "concave_up_v_shape"
  | "concave_up_bilinear"
  | "concave_down_inverted_v"
  | "concave_down_bilinear";

export type HammettMechanisticDiagnosis =
  | "single_concerted_or_fixed_rds_mechanism"
  | "competing_parallel_mechanisms"
  | "change_in_rate_determining_step";

export interface HammettPiecewiseBreakpointResult {
  /** True when a statistically significant (p < α) and physically meaningful (|Δρ| >= threshold) 2-segment break exists. */
  readonly detected: boolean;
  /** True when a significant breakpoint inverts slope sign from negative to positive (ρ_left < 0 < ρ_right, classic V-shape minimum). */
  readonly isVShaped: boolean;
  /** True when a significant breakpoint inverts slope sign from positive to negative (ρ_left > 0 > ρ_right, inverted-V maximum). */
  readonly isInvertedV: boolean;
  /** Optimal continuous join-point Hammett σ coordinate (`undefined` when < 4 distinct σ values). */
  readonly breakpointSigma: number | undefined;
  /** Fitted log10(k) response at `breakpointSigma`. */
  readonly apexLog10K: number | undefined;
  /** Left-arm reaction constant ρ_left for electron-donating side (σ <= breakpointSigma). */
  readonly rhoLeft: number | undefined;
  /** Right-arm reaction constant ρ_right for electron-withdrawing side (σ > breakpointSigma). */
  readonly rhoRight: number | undefined;
  /** Slope change Δρ = ρ_right - ρ_left (> 0 concave-up; < 0 concave-down). */
  readonly deltaRho: number | undefined;
  /** Coefficient of determination R² of the 2-segment continuous fit. */
  readonly rSquared: number | undefined;
  /** Weighted residual sum of squares of the 2-segment fit. */
  readonly rss: number | undefined;
  /** Root-mean-square error of the 2-segment fit in log10 units. */
  readonly rmse: number | undefined;
  /** Number of data points on the left arm (σ <= breakpointSigma). */
  readonly leftPointCount: number;
  /** Number of data points on the right arm (σ > breakpointSigma). */
  readonly rightPointCount: number;
  /** Extra-sum-of-squares F(2, N - 4) statistic comparing 2-segment vs 1-line linear fit (`undefined` when N < 5). */
  readonly fStatistic: number | undefined;
  /** Exact upper-tail p-value P(F_{2, N-4} >= F_obs) (`undefined` when N < 5). */
  readonly pValue: number | undefined;
  /** AIC improvement ΔAIC = AIC_linear - AIC_piecewise (> 0 favors 2-segment model). */
  readonly deltaAic: number | undefined;
  /** Geometric shape classification of the Hammett correlation. */
  readonly curvatureType: HammettCurvatureType;
  /** Physical-organic mechanistic diagnosis. */
  readonly mechanisticDiagnosis: HammettMechanisticDiagnosis;
  /** Concise physical-organic summary of the piecewise breakpoint analysis. */
  readonly summary: string;
}

export interface HammettPredictedPoint {
  readonly index: number;
  readonly substituent: string | undefined;
  readonly position: "para" | "meta" | undefined;
  readonly sigma: number;
  readonly observedLog10K: number;
  /** log10(k_X / k_ref) relative to explicit `referenceRateConstant`, unsubstituted `"H"`, or fitted intercept. */
  readonly observedLog10KRel: number;
  readonly predictedLinearLog10K: number;
  readonly linearResidualLog10K: number;
  readonly predictedActiveLog10K: number;
  readonly activeResidualLog10K: number;
  readonly weight: number;
}

export interface HammettCorrelationResult {
  /** Scale used for the primary correlation (`bestSigmaScale` when `sigmaScale="auto"`, or `"custom"` for raw numeric σ). */
  readonly selectedScale: HammettSigmaScale | "custom";
  /** Best-fitting built-in Hammett scale among `sigma_p`, `sigma_m`, `sigma_plus`, `sigma_minus` (`undefined` if raw numeric σ without substituent names). */
  readonly bestSigmaScale: HammettSigmaScale | undefined;
  /** Best-fitting built-in Hammett scale under strictly single-line linear regression (`undefined` if raw numeric σ). */
  readonly bestLinearSigmaScale: HammettSigmaScale | undefined;
  /** Ranked single-line regression metrics across all evaluable built-in σ scales. */
  readonly scaleComparisons: readonly HammettScaleComparison[];
  /** True when apparent curvature on `sigma_p` is resolved to a clean straight line (`R² >= 0.98`) by `sigma_plus` or `sigma_minus`. */
  readonly curvatureExplainedByResonanceScale: boolean;
  /** Single-line Hammett reaction constant ρ (slope of log10(k) vs σ on `selectedScale`). */
  readonly rho: number;
  /** Standard error of single-line ρ (`undefined` when df < 1). */
  readonly rhoStdErr: number | undefined;
  /** Two-tailed 95% Student-t confidence interval `[low, high]` for single-line ρ (`undefined` when df < 1). */
  readonly rhoCi95: [number, number] | undefined;
  /** Single-line intercept log10(k_0) at σ = 0. */
  readonly intercept: number;
  /** Standard error of single-line intercept (`undefined` when df < 1). */
  readonly interceptStdErr: number | undefined;
  /** Predicted reference rate/equilibrium constant k_0 = 10^(intercept) at σ = 0. */
  readonly predictedK0: number;
  /** Single-line coefficient of determination R² in [0, 1] on `selectedScale`. */
  readonly rSquared: number;
  /** Adjusted R² for the single-line fit (`undefined` when N <= 2). */
  readonly adjustedRSquared: number | undefined;
  /** Root-mean-square error of the single-line fit in log10 units. */
  readonly rmse: number;
  /** Weighted residual sum of squares of the single-line fit. */
  readonly rss: number;
  /** Regression degrees of freedom (N - 2) for the single-line fit. */
  readonly degreesOfFreedom: number;
  /** Exact two-tailed Student-t critical quantile t_{0.975, df} (`undefined` when df < 1). */
  readonly tCritical95: number | undefined;
  /** True when inverse-variance weights from `sigmaLog10K` were applied. */
  readonly isWeighted: boolean;
  /** Continuous 2-segment V-shaped / inverted-V mechanism-change breakpoint analysis on `selectedScale`. */
  readonly breakpoint: HammettPiecewiseBreakpointResult;
  /** Physical-organic mechanistic interpretation of ρ, resonance scale preference, and breakpoint structure. */
  readonly mechanisticInterpretation: string;
  /** Point-by-point observations and predictions in input order. */
  readonly predictedPoints: readonly HammettPredictedPoint[];
}

const NORMAL_Z_0975 = 1.959963984540054;
const LOG_LIKELIHOOD_RSS_FLOOR = 1e-30;

function logGamma(z: number): number {
  const coefficients = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ] as const;

  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }

  const zm1 = z - 1;
  let series = coefficients[0];
  for (let i = 1; i < coefficients.length; i += 1) {
    series += coefficients[i]! / (zm1 + i);
  }
  const t = zm1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(series);
}

function incompleteBetaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 200;
  const epsilon = 3e-16;
  const fpMin = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) {
    d = fpMin;
  }
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) < epsilon) {
      break;
    }
  }

  return h;
}

function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  const logPrefactor =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const prefactor = Math.exp(logPrefactor);

  if (x < (a + 1) / (a + b + 2)) {
    return (prefactor * incompleteBetaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (prefactor * incompleteBetaContinuedFraction(b, a, 1 - x)) / b;
}

function studentTCdfPositive(t: number, df: number): number {
  const x = df / (df + t * t);
  return 1 - 0.5 * regularizedIncompleteBeta(0.5 * df, 0.5, x);
}

function studentTCritical95TwoTailed(df: number): number | undefined {
  if (!Number.isFinite(df) || df < 1) {
    return undefined;
  }
  if (df === 1) {
    return Math.tan(0.475 * Math.PI);
  }
  if (df === 2) {
    return Math.sqrt(722 / 39);
  }
  let low = NORMAL_Z_0975;
  let high = 13.0;
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = 0.5 * (low + high);
    if (studentTCdfPositive(mid, df) < 0.975) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return 0.5 * (low + high);
}

function computeGaussianAic(n: number, rss: number, paramCountWithVariance: number): {
  readonly aic: number;
  readonly aicc: number | undefined;
  readonly bic: number;
} {
  const safeRss = Math.max(rss, LOG_LIKELIHOOD_RSS_FLOOR);
  const aic = n * Math.log(safeRss / n) + 2 * paramCountWithVariance;
  const denom = n - paramCountWithVariance - 1;
  const aicc =
    denom > 0
      ? aic + (2 * paramCountWithVariance * (paramCountWithVariance + 1)) / denom
      : undefined;
  const bic = n * Math.log(safeRss / n) + paramCountWithVariance * Math.log(n);
  return { aic, aicc, bic };
}

interface LinearOlsSummary {
  readonly slope: number;
  readonly intercept: number;
  readonly slopeStdErr: number | undefined;
  readonly interceptStdErr: number | undefined;
  readonly rSquared: number;
  readonly adjustedRSquared: number | undefined;
  readonly rss: number;
  readonly syy: number;
  readonly rmse: number;
  readonly degreesOfFreedom: number;
  readonly tCritical95: number | undefined;
  readonly predictedY: readonly number[];
  readonly residualsY: readonly number[];
  readonly aic: number;
  readonly aicc: number | undefined;
  readonly bic: number;
}

function fitWeightedLine(
  xs: readonly number[],
  ys: readonly number[],
  weights: readonly number[],
): LinearOlsSummary | undefined {
  const n = xs.length;
  let wSum = 0;
  let wxSum = 0;
  let wySum = 0;
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    wSum += w;
    wxSum += w * xs[i]!;
    wySum += w * ys[i]!;
  }
  if (!(wSum > 0) || !Number.isFinite(wSum)) {
    return undefined;
  }

  const meanX = wxSum / wSum;
  const meanY = wySum / wSum;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += w * dx * dx;
    sxy += w * dx * dy;
    syy += w * dy * dy;
  }

  if (!(sxx > 1e-24)) {
    return undefined;
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  const predictedY = new Array<number>(n);
  const residualsY = new Array<number>(n);
  let rss = 0;
  for (let i = 0; i < n; i += 1) {
    const yHat = intercept + slope * xs[i]!;
    const res = ys[i]! - yHat;
    predictedY[i] = yHat;
    residualsY[i] = res;
    rss += weights[i]! * res * res;
  }

  const rSquared =
    syy <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / syy));
  const degreesOfFreedom = n - 2;
  const adjustedRSquared =
    degreesOfFreedom >= 1 ? 1 - ((1 - rSquared) * (n - 1)) / degreesOfFreedom : undefined;
  const rmse = Math.sqrt(rss / wSum);
  const tCritical95 = studentTCritical95TwoTailed(degreesOfFreedom);

  let slopeStdErr: number | undefined;
  let interceptStdErr: number | undefined;
  if (degreesOfFreedom >= 1) {
    const s2 = rss / degreesOfFreedom;
    slopeStdErr = Math.sqrt(s2 / sxx);
    interceptStdErr = Math.sqrt(s2 * (1 / wSum + (meanX * meanX) / sxx));
  }

  const info = computeGaussianAic(n, rss, 3);

  return {
    slope,
    intercept,
    slopeStdErr,
    interceptStdErr,
    rSquared,
    adjustedRSquared,
    rss,
    syy,
    rmse,
    degreesOfFreedom,
    tCritical95,
    predictedY,
    residualsY,
    aic: info.aic,
    aicc: info.aicc,
    bic: info.bic,
  };
}

/**
 * Solves a 3x3 linear system A * x = b using Gaussian elimination with partial pivoting.
 * Returns `undefined` when A is singular or near-singular.
 */
function solveLinear3x3(
  matrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
  rhs: readonly [number, number, number],
): [number, number, number] | undefined {
  const a: [number[], number[], number[]] = [
    [matrix[0][0], matrix[0][1], matrix[0][2], rhs[0]],
    [matrix[1][0], matrix[1][1], matrix[1][2], rhs[1]],
    [matrix[2][0], matrix[2][1], matrix[2][2], rhs[2]],
  ];

  let maxNorm = 0;
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      const absVal = Math.abs(a[r]![c]!);
      if (absVal > maxNorm) {
        maxNorm = absVal;
      }
    }
  }
  if (!(maxNorm > 0)) {
    return undefined;
  }
  const pivotTol = 1e-14 * maxNorm;

  for (let col = 0; col < 3; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(a[col]![col]!);
    for (let row = col + 1; row < 3; row += 1) {
      const candidateAbs = Math.abs(a[row]![col]!);
      if (candidateAbs > pivotAbs) {
        pivotAbs = candidateAbs;
        pivotRow = row;
      }
    }
    if (pivotAbs <= pivotTol) {
      return undefined;
    }
    if (pivotRow !== col) {
      const tmp = a[col]!;
      a[col] = a[pivotRow]!;
      a[pivotRow] = tmp;
    }

    const pivot = a[col]![col]!;
    for (let row = col + 1; row < 3; row += 1) {
      const factor = a[row]![col]! / pivot;
      a[row]![col] = 0;
      for (let k = col + 1; k < 4; k += 1) {
        a[row]![k]! -= factor * a[col]![k]!;
      }
    }
  }

  const x: [number, number, number] = [0, 0, 0];
  for (let row = 2; row >= 0; row -= 1) {
    let sum = a[row]![3]!;
    for (let col = row + 1; col < 3; col += 1) {
      sum -= a[row]![col]! * x[col]!;
    }
    const diag = a[row]![row]!;
    if (Math.abs(diag) <= pivotTol) {
      return undefined;
    }
    x[row] = sum / diag;
  }

  return x.every(Number.isFinite) ? x : undefined;
}

interface HingeCandidateFit {
  readonly tau: number;
  readonly apexY: number;
  readonly rhoLeft: number;
  readonly rhoRight: number;
  readonly rss: number;
}

function solveContinuousHingeAtTau(
  xs: readonly number[],
  ys: readonly number[],
  weights: readonly number[],
  tau: number,
): HingeCandidateFit | undefined {
  let s00 = 0;
  let s01 = 0;
  let s02 = 0;
  let s11 = 0;
  let s22 = 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;

  // Note: u_i = min(0, x_i - tau) and v_i = max(0, x_i - tau) satisfy u_i * v_i === 0 identically!
  for (let i = 0; i < xs.length; i += 1) {
    const w = weights[i]!;
    const y = ys[i]!;
    const diff = xs[i]! - tau;
    const u = diff < 0 ? diff : 0;
    const v = diff > 0 ? diff : 0;

    s00 += w;
    s01 += w * u;
    s02 += w * v;
    s11 += w * u * u;
    s22 += w * v * v;

    b0 += w * y;
    b1 += w * u * y;
    b2 += w * v * y;
  }

  if (!(s11 > 1e-24) || !(s22 > 1e-24)) {
    return undefined;
  }

  const beta = solveLinear3x3(
    [
      [s00, s01, s02],
      [s01, s11, 0],
      [s02, 0, s22],
    ],
    [b0, b1, b2],
  );
  if (beta === undefined) {
    return undefined;
  }

  const [apexY, rhoLeft, rhoRight] = beta;
  let rss = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const diff = xs[i]! - tau;
    const yHat = apexY + (diff <= 0 ? rhoLeft * diff : rhoRight * diff);
    const res = ys[i]! - yHat;
    rss += weights[i]! * res * res;
  }

  return { tau, apexY, rhoLeft, rhoRight, rss };
}

/**
 * Exact Hudson (J. Am. Stat. Assoc. 1966, 61, 1097) continuous 2-segment piecewise linear
 * solver over the interior support (x_(2), x_(M-1)) guaranteeing >= 2 distinct σ points strictly
 * on each side of the breakpoint.
 */
function detectPiecewiseHammettBreakpoint(
  xs: readonly number[],
  ys: readonly number[],
  weights: readonly number[],
  linearFit: LinearOlsSummary,
  alpha: number,
  minDeltaRho: number,
): {
  readonly breakpoint: HammettPiecewiseBreakpointResult;
  readonly bicPiecewise: number | undefined;
} {
  const n = xs.length;
  const distinctSortedX: number[] = [];
  const sortedXCopy = [...xs].sort((a, b) => a - b);
  for (const x of sortedXCopy) {
    if (
      distinctSortedX.length === 0 ||
      Math.abs(x - distinctSortedX[distinctSortedX.length - 1]!) > 1e-11
    ) {
      distinctSortedX.push(x);
    }
  }

  const m = distinctSortedX.length;
  if (m < 4) {
    return {
      breakpoint: {
        detected: false,
        isVShaped: false,
        isInvertedV: false,
        breakpointSigma: undefined,
        apexLog10K: undefined,
        rhoLeft: undefined,
        rhoRight: undefined,
        deltaRho: undefined,
        rSquared: undefined,
        rss: undefined,
        rmse: undefined,
        leftPointCount: 0,
        rightPointCount: 0,
        fStatistic: undefined,
        pValue: undefined,
        deltaAic: undefined,
        curvatureType: "linear_single_regime",
        mechanisticDiagnosis: "single_concerted_or_fixed_rds_mechanism",
        summary:
          "Fewer than 4 distinct substituent σ values available; piecewise 2-segment breakpoint analysis requires at least 4 distinct σ coordinates (N >= 5 for F-test significance).",
      },
      bicPiecewise: undefined,
    };
  }

  // Admissible breakpoint domain: strictly between 2nd smallest and 2nd largest distinct σ
  // so every candidate breakpoint has >= 2 distinct σ values strictly on the left and >= 2 strictly on the right.
  const tauLower = distinctSortedX[1]!;
  const tauUpper = distinctSortedX[m - 2]!;
  const candidateTaus: number[] = [];

  // 1. Hudson Type-2 knot candidates: interior distinct abscissas x_(2)..x_(M-3) in 0-based indexing
  for (let j = 2; j <= m - 3; j += 1) {
    candidateTaus.push(distinctSortedX[j]!);
  }

  // 2. Hudson Type-1 unconstrained two-arm intersection candidates + fine sub-interval grid
  for (let k = 1; k <= m - 3; k += 1) {
    const leftBound = distinctSortedX[k]!;
    const rightBound = distinctSortedX[k + 1]!;
    const span = rightBound - leftBound;
    if (!(span > 1e-11)) {
      continue;
    }

    const leftXs: number[] = [];
    const leftYs: number[] = [];
    const leftWs: number[] = [];
    const rightXs: number[] = [];
    const rightYs: number[] = [];
    const rightWs: number[] = [];

    for (let i = 0; i < n; i += 1) {
      if (xs[i]! <= leftBound + 1e-12) {
        leftXs.push(xs[i]!);
        leftYs.push(ys[i]!);
        leftWs.push(weights[i]!);
      } else if (xs[i]! >= rightBound - 1e-12) {
        rightXs.push(xs[i]!);
        rightYs.push(ys[i]!);
        rightWs.push(weights[i]!);
      }
    }

    const leftLine = fitWeightedLine(leftXs, leftYs, leftWs);
    const rightLine = fitWeightedLine(rightXs, rightYs, rightWs);
    if (leftLine !== undefined && rightLine !== undefined) {
      const slopeDiff = rightLine.slope - leftLine.slope;
      if (Math.abs(slopeDiff) > 1e-12) {
        const intersectionTau = (leftLine.intercept - rightLine.intercept) / slopeDiff;
        if (
          intersectionTau > leftBound + 1e-11 * span &&
          intersectionTau < rightBound - 1e-11 * span
        ) {
          candidateTaus.push(intersectionTau);
        }
      }
    }

    const gridSteps = 32;
    for (let g = 1; g < gridSteps; g += 1) {
      candidateTaus.push(leftBound + (span * g) / gridSteps);
    }
  }

  let bestHinge: HingeCandidateFit | undefined;
  for (const tau of candidateTaus) {
    if (!(tau > tauLower + 1e-12 && tau < tauUpper - 1e-12)) {
      continue;
    }
    const fit = solveContinuousHingeAtTau(xs, ys, weights, tau);
    if (fit !== undefined && (bestHinge === undefined || fit.rss < bestHinge.rss)) {
      bestHinge = fit;
    }
  }

  if (bestHinge === undefined) {
    return {
      breakpoint: {
        detected: false,
        isVShaped: false,
        isInvertedV: false,
        breakpointSigma: undefined,
        apexLog10K: undefined,
        rhoLeft: undefined,
        rhoRight: undefined,
        deltaRho: undefined,
        rSquared: undefined,
        rss: undefined,
        rmse: undefined,
        leftPointCount: 0,
        rightPointCount: 0,
        fStatistic: undefined,
        pValue: undefined,
        deltaAic: undefined,
        curvatureType: "linear_single_regime",
        mechanisticDiagnosis: "single_concerted_or_fixed_rds_mechanism",
        summary: "No admissible interior 2-segment breakpoint candidate could be conditioned.",
      },
      bicPiecewise: undefined,
    };
  }

  const wSum = weights.reduce((acc, w) => acc + w, 0);
  const rSquared =
    linearFit.syy <= 0
      ? bestHinge.rss <= 1e-24
        ? 1
        : 0
      : Math.min(1, Math.max(0, 1 - bestHinge.rss / linearFit.syy));
  const rmse = Math.sqrt(bestHinge.rss / wSum);
  const deltaRho = bestHinge.rhoRight - bestHinge.rhoLeft;

  let leftPointCount = 0;
  let rightPointCount = 0;
  for (const x of xs) {
    if (x <= bestHinge.tau) {
      leftPointCount += 1;
    } else {
      rightPointCount += 1;
    }
  }

  let fStatistic: number | undefined;
  let pValue: number | undefined;
  const df2 = n - 4;
  if (df2 >= 1) {
    const rssImprovement = Math.max(0, linearFit.rss - bestHinge.rss);
    const scaleTol = 1e-24 * Math.max(1, linearFit.syy);
    if (rssImprovement <= scaleTol) {
      fStatistic = 0;
      pValue = 1;
    } else if (bestHinge.rss <= scaleTol) {
      fStatistic = Number.POSITIVE_INFINITY;
      pValue = 0;
    } else {
      fStatistic = (rssImprovement / 2) / (bestHinge.rss / df2);
      // Exact closed-form upper-tail survival probability for F(2, df2):
      // P(F_{2, df2} >= f) = I_{df2 / (df2 + 2f)}(df2 / 2, 1) = (df2 / (df2 + 2f))^(df2 / 2)
      pValue = Math.pow(df2 / (df2 + 2 * fStatistic), 0.5 * df2);
    }
  }

  const piecewiseInfo = computeGaussianAic(n, bestHinge.rss, 5);
  const deltaAic = linearFit.aic - piecewiseInfo.aic;

  const detected =
    pValue !== undefined && pValue < alpha && Math.abs(deltaRho) >= minDeltaRho;

  const isVShaped = detected && bestHinge.rhoLeft < 0 && bestHinge.rhoRight > 0;
  const isInvertedV = detected && bestHinge.rhoLeft > 0 && bestHinge.rhoRight < 0;

  let curvatureType: HammettCurvatureType = "linear_single_regime";
  let mechanisticDiagnosis: HammettMechanisticDiagnosis =
    "single_concerted_or_fixed_rds_mechanism";

  if (detected) {
    if (deltaRho > 0) {
      curvatureType = isVShaped ? "concave_up_v_shape" : "concave_up_bilinear";
      mechanisticDiagnosis = "competing_parallel_mechanisms";
    } else {
      curvatureType = isInvertedV ? "concave_down_inverted_v" : "concave_down_bilinear";
      mechanisticDiagnosis = "change_in_rate_determining_step";
    }
  }

  let summary: string;
  if (!detected) {
    summary =
      `Single linear Hammett regime holds (ρ = ${linearFit.slope.toFixed(3)}, R² = ${linearFit.rSquared.toFixed(4)}); ` +
      `2-segment breakpoint candidate at σ = ${bestHinge.tau.toFixed(3)} is not statistically significant` +
      (pValue !== undefined ? ` (F = ${Number.isFinite(fStatistic) ? fStatistic!.toFixed(2) : "∞"}, p = ${pValue.toFixed(4)} >= α = ${alpha}).` : " (N < 5).");
  } else if (deltaRho > 0) {
    summary =
      `Concave-up ${isVShaped ? "V-shaped " : ""}breakpoint detected at σ_bp = ${bestHinge.tau.toFixed(3)} ` +
      `(ρ_left = ${bestHinge.rhoLeft.toFixed(3)} -> ρ_right = ${bestHinge.rhoRight.toFixed(3)}, Δρ = +${deltaRho.toFixed(3)}, ` +
      `R²_2seg = ${rSquared.toFixed(4)}, p = ${pValue!.toExponential(2)}): indicates a change in reaction mechanism between two competing parallel pathways (k_obs = k_1 + k_2).`;
  } else {
    summary =
      `Concave-down ${isInvertedV ? "inverted-V " : ""}breakpoint detected at σ_bp = ${bestHinge.tau.toFixed(3)} ` +
      `(ρ_left = ${bestHinge.rhoLeft.toFixed(3)} -> ρ_right = ${bestHinge.rhoRight.toFixed(3)}, Δρ = ${deltaRho.toFixed(3)}, ` +
      `R²_2seg = ${rSquared.toFixed(4)}, p = ${pValue!.toExponential(2)}): indicates a change in rate-determining step (RDS) along a sequential multi-step pathway.`;
  }

  return {
    breakpoint: {
      detected,
      isVShaped,
      isInvertedV,
      breakpointSigma: bestHinge.tau,
      apexLog10K: bestHinge.apexY,
      rhoLeft: bestHinge.rhoLeft,
      rhoRight: bestHinge.rhoRight,
      deltaRho,
      rSquared,
      rss: bestHinge.rss,
      rmse,
      leftPointCount,
      rightPointCount,
      fStatistic,
      pValue,
      deltaAic,
      curvatureType,
      mechanisticDiagnosis,
      summary,
    },
    bicPiecewise: piecewiseInfo.bic,
  };
}

interface NormalizedHammettPoint {
  readonly index: number;
  readonly substituentLabel: string | undefined;
  readonly resolvedEntry: HammettSubstituentEntry | undefined;
  readonly position: "para" | "meta" | undefined;
  readonly explicitSigma: number | undefined;
  readonly observedLog10K: number;
  readonly sigmaLog10K: number | undefined;
}

function normalizeHammettPoints(
  points: ReadonlyArray<HammettDataPointInput>,
): NormalizedHammettPoint[] {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(
      `At least 2 data points are required for Hammett LFER correlation (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  const normalized: NormalizedHammettPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Hammett point at index ${i} must be an object.`);
    }

    let resolvedEntry: HammettSubstituentEntry | undefined;
    let parsedPosition: "para" | "meta" | undefined;
    let substituentLabel: string | undefined;

    if (pt.substituent !== undefined) {
      const resolved = lookupHammettSubstituent(pt.substituent);
      resolvedEntry = resolved.entry;
      parsedPosition = pt.position ?? resolved.position;
      substituentLabel =
        parsedPosition === "meta"
          ? `m-${resolved.entry.key}`
          : parsedPosition === "para"
            ? `p-${resolved.entry.key}`
            : resolved.entry.key;
    } else if (pt.position !== undefined) {
      parsedPosition = pt.position;
    }

    if (pt.sigma !== undefined && !Number.isFinite(pt.sigma)) {
      throw new RangeError(`Point at index ${i} has non-finite sigma (${pt.sigma}).`);
    }

    if (resolvedEntry === undefined && pt.sigma === undefined) {
      throw new RangeError(
        `Point at index ${i} must provide either a built-in substituent name or a finite numeric sigma.`,
      );
    }

    let observedLog10K: number;
    const rawPositiveConstant = pt.rateConstant ?? pt.k ?? pt.equilibriumConstant;
    if (typeof pt.log10K === "number") {
      if (!Number.isFinite(pt.log10K)) {
        throw new RangeError(`Point at index ${i} has non-finite log10K (${pt.log10K}).`);
      }
      observedLog10K = pt.log10K;
    } else if (typeof rawPositiveConstant === "number") {
      if (!Number.isFinite(rawPositiveConstant) || !(rawPositiveConstant > 0)) {
        throw new RangeError(
          `Point at index ${i} has invalid rate/equilibrium constant (${rawPositiveConstant}); must be finite and > 0.`,
        );
      }
      observedLog10K = Math.log10(rawPositiveConstant);
    } else if (typeof pt.pKa === "number") {
      if (!Number.isFinite(pt.pKa)) {
        throw new RangeError(`Point at index ${i} has non-finite pKa (${pt.pKa}).`);
      }
      observedLog10K = -pt.pKa;
    } else {
      throw new RangeError(
        `Point at index ${i} must supply rateConstant (or k / equilibriumConstant > 0), log10K, or pKa.`,
      );
    }

    if (pt.sigmaLog10K !== undefined) {
      if (!Number.isFinite(pt.sigmaLog10K) || !(pt.sigmaLog10K > 0)) {
        throw new RangeError(
          `Point at index ${i} has invalid sigmaLog10K (${pt.sigmaLog10K}); uncertainty must be finite and > 0.`,
        );
      }
    }

    normalized.push({
      index: i,
      substituentLabel,
      resolvedEntry,
      position: parsedPosition,
      explicitSigma: pt.sigma,
      observedLog10K,
      sigmaLog10K: pt.sigmaLog10K,
    });
  }

  return normalized;
}

function buildScaleSigmas(
  points: readonly NormalizedHammettPoint[],
  scale: HammettSigmaScale,
): number[] {
  const hasExplicitMeta = points.some((pt) => pt.position === "meta");
  return points.map((pt) => {
    if (pt.explicitSigma !== undefined && pt.resolvedEntry === undefined) {
      return pt.explicitSigma;
    }
    const entry = pt.resolvedEntry!;
    if (hasExplicitMeta && pt.position === "meta") {
      return entry.sigma_m;
    }
    return entry[scale];
  });
}

function describeSingleLineRho(rho: number, scale: HammettSigmaScale | "custom"): string {
  const scaleText =
    scale === "sigma_plus"
      ? "Brown-Okamoto σ⁺ (direct electrophilic through-resonance stabilization of electron-deficient center)"
      : scale === "sigma_minus"
        ? "nucleophilic σ⁻ (direct through-resonance delocalization of negative/lone-pair charge density)"
        : scale === "sigma_m"
          ? "inductive-dominant σ_m (minimal resonance conjugation with reaction center)"
          : scale === "sigma_p"
            ? "standard Hammett σ_p (balanced field/inductive + resonance electronic sensitivity)"
            : "custom user-supplied σ";

  if (Math.abs(rho) < 0.15) {
    return `Near-zero reaction constant (ρ = ${rho.toFixed(3)} on ${scaleText}): transition state exhibits minimal net charge change at the aryl-coupled reaction center (or compensating multi-step electronic effects).`;
  }
  if (rho > 1.0) {
    return `Large positive reaction constant (ρ = +${rho.toFixed(3)} on ${scaleText}): strong accumulation of negative charge (or loss of positive charge) at the reaction center in the rate-determining transition state / product, strongly accelerated by electron-withdrawing substituents.`;
  }
  if (rho > 0) {
    return `Moderate positive reaction constant (ρ = +${rho.toFixed(3)} on ${scaleText}): partial negative charge buildup (or nucleophilic attack character) in the transition state, favored by electron-withdrawing substituents.`;
  }
  if (rho < -1.0) {
    return `Large negative reaction constant (ρ = ${rho.toFixed(3)} on ${scaleText}): substantial positive charge / carbocationic or electrophilic character developed at the reaction center in the transition state, strongly accelerated by electron-donating substituents.`;
  }
  return `Moderate negative reaction constant (ρ = ${rho.toFixed(3)} on ${scaleText}): partial electron-deficiency / positive charge development in the transition state, favored by electron-donating substituents.`;
}

/**
 * Fits a Hammett Linear Free-Energy Relationship (`log10(k_X) = ρ σ + log10(k_0)`),
 * compares all 4 canonical Hammett scales (`sigma_p`, `sigma_m`, `sigma_plus`, `sigma_minus`)
 * to identify the optimal resonance/inductive scale, and runs an exact continuous 2-segment
 * piecewise regression to detect V-shaped (mechanism-change) or inverted-V (RDS-change) breakpoints.
 */
export function fitHammettCorrelation(
  points: ReadonlyArray<HammettDataPointInput>,
  options?: HammettFitOptions,
): HammettCorrelationResult {
  const breakpointAlpha = options?.breakpointAlpha ?? 0.05;
  if (!Number.isFinite(breakpointAlpha) || !(breakpointAlpha > 0 && breakpointAlpha < 1)) {
    throw new RangeError(
      `breakpointAlpha (${breakpointAlpha}) must lie strictly in (0, 1).`,
    );
  }

  const minBreakpointDeltaRho = options?.minBreakpointDeltaRho ?? 0.35;
  if (!Number.isFinite(minBreakpointDeltaRho) || minBreakpointDeltaRho < 0) {
    throw new RangeError(
      `minBreakpointDeltaRho (${minBreakpointDeltaRho}) must be finite and >= 0.`,
    );
  }

  if (options?.referenceRateConstant !== undefined) {
    if (
      !Number.isFinite(options.referenceRateConstant) ||
      !(options.referenceRateConstant > 0)
    ) {
      throw new RangeError(
        `referenceRateConstant (${options.referenceRateConstant}) must be finite and > 0.`,
      );
    }
  }

  const normalized = normalizeHammettPoints(points);
  const ys = normalized.map((pt) => pt.observedLog10K);
  const isWeighted = normalized.every((pt) => pt.sigmaLog10K !== undefined);
  const weights = isWeighted
    ? normalized.map((pt) => 1 / (pt.sigmaLog10K! * pt.sigmaLog10K!))
    : normalized.map(() => 1);

  const allHaveTableEntry = normalized.every((pt) => pt.resolvedEntry !== undefined);
  const anyExplicitSigmaOverride = normalized.some((pt) => pt.explicitSigma !== undefined);

  const requestedScale = options?.sigmaScale ?? "auto";

  // Evaluate all 4 canonical scales whenever every point resolves to a built-in substituent
  // (unless raw numeric sigma overrides were passed without substituent names).
  const canEvaluateMultiScale =
    allHaveTableEntry && !(anyExplicitSigmaOverride && requestedScale !== "auto");

  interface EvaluatedScaleBundle {
    readonly scale: HammettSigmaScale;
    readonly sigmas: readonly number[];
    readonly linear: LinearOlsSummary;
    readonly piecewise: HammettPiecewiseBreakpointResult;
    readonly bicPiecewise: number | undefined;
  }

  const evaluatedBundles = new Map<HammettSigmaScale, EvaluatedScaleBundle>();
  if (allHaveTableEntry) {
    for (const scale of HAMMETT_SIGMA_SCALES) {
      const sigmas = buildScaleSigmas(normalized, scale);
      const linear = fitWeightedLine(sigmas, ys, weights);
      if (linear !== undefined) {
        const pw = detectPiecewiseHammettBreakpoint(
          sigmas,
          ys,
          weights,
          linear,
          breakpointAlpha,
          minBreakpointDeltaRho,
        );
        evaluatedBundles.set(scale, {
          scale,
          sigmas,
          linear,
          piecewise: pw.breakpoint,
          bicPiecewise: pw.bicPiecewise,
        });
      }
    }
  }

  const scaleComparisons: HammettScaleComparison[] = [];
  let bestLinearSigmaScale: HammettSigmaScale | undefined;
  let bestSigmaScale: HammettSigmaScale | undefined;

  if (evaluatedBundles.size > 0) {
    for (const scale of HAMMETT_SIGMA_SCALES) {
      const bundle = evaluatedBundles.get(scale);
      if (bundle !== undefined) {
        scaleComparisons.push({
          scale,
          rho: bundle.linear.slope,
          rhoStdErr: bundle.linear.slopeStdErr,
          intercept: bundle.linear.intercept,
          rSquared: bundle.linear.rSquared,
          rmse: bundle.linear.rmse,
          rss: bundle.linear.rss,
          aic: bundle.linear.aic,
          aicc: bundle.linear.aicc,
        });
      }
    }

    // Sort comparisons descending by R² (tie-breaking in canonical HAMMETT_SIGMA_SCALES order)
    scaleComparisons.sort((a, b) => {
      const diff = b.rSquared - a.rSquared;
      if (Math.abs(diff) > 1e-11) {
        return diff;
      }
      return HAMMETT_SIGMA_SCALES.indexOf(a.scale) - HAMMETT_SIGMA_SCALES.indexOf(b.scale);
    });

    bestLinearSigmaScale = scaleComparisons[0]?.scale;

    // Best overall scale selection via Schwarz BIC across 1-line and validated 2-segment models:
    // - If a single resonance scale (e.g. sigma_plus or sigma_minus) linearizes the data cleanly,
    //   its 3-parameter 1-line BIC beats every 5-parameter 2-segment fit across all scales.
    // - If a genuine V-shaped / inverted-V mechanism change exists, all four 1-line models fail,
    //   and the scale whose 2-segment piecewise arms are truly collinear achieves the lowest BIC!
    const minLinearBic = Math.min(
      ...HAMMETT_SIGMA_SCALES.map((s) => evaluatedBundles.get(s)?.linear.bic ?? Infinity),
    );

    let winningScale: HammettSigmaScale | undefined;
    let winningBic = Infinity;
    for (const scale of HAMMETT_SIGMA_SCALES) {
      const bundle = evaluatedBundles.get(scale);
      if (bundle === undefined) {
        continue;
      }
      const effectiveScaleBic =
        bundle.piecewise.detected &&
        bundle.bicPiecewise !== undefined &&
        bundle.bicPiecewise < minLinearBic - 2.0
          ? bundle.bicPiecewise
          : bundle.linear.bic;

      if (winningScale === undefined || effectiveScaleBic < winningBic - 1e-9) {
        winningBic = effectiveScaleBic;
        winningScale = scale;
      }
    }
    bestSigmaScale = winningScale ?? bestLinearSigmaScale;
  }

  let selectedScale: HammettSigmaScale | "custom";
  let activeSigmas: readonly number[];
  let activeLinear: LinearOlsSummary;
  let activeBreakpoint: HammettPiecewiseBreakpointResult;

  if (anyExplicitSigmaOverride && !allHaveTableEntry) {
    if (requestedScale !== "auto" && normalized.some((pt) => pt.explicitSigma === undefined)) {
      selectedScale = requestedScale;
    } else {
      selectedScale = "custom";
    }
    activeSigmas = normalized.map((pt) => {
      if (pt.explicitSigma !== undefined) {
        return pt.explicitSigma;
      }
      const scaleToUse: HammettSigmaScale =
        requestedScale === "auto" ? "sigma_p" : requestedScale;
      return pt.position === "meta" ? pt.resolvedEntry!.sigma_m : pt.resolvedEntry![scaleToUse];
    });
    const linear = fitWeightedLine(activeSigmas, ys, weights);
    if (linear === undefined) {
      throw new RangeError(
        "At least two distinct Hammett σ values are required to fit reaction constant ρ.",
      );
    }
    activeLinear = linear;
    activeBreakpoint = detectPiecewiseHammettBreakpoint(
      activeSigmas,
      ys,
      weights,
      linear,
      breakpointAlpha,
      minBreakpointDeltaRho,
    ).breakpoint;
  } else if (anyExplicitSigmaOverride && allHaveTableEntry && requestedScale === "auto") {
    selectedScale = "custom";
    activeSigmas = normalized.map((pt) => pt.explicitSigma ?? pt.resolvedEntry!.sigma_p);
    const linear = fitWeightedLine(activeSigmas, ys, weights);
    if (linear === undefined) {
      throw new RangeError(
        "At least two distinct Hammett σ values are required to fit reaction constant ρ.",
      );
    }
    activeLinear = linear;
    activeBreakpoint = detectPiecewiseHammettBreakpoint(
      activeSigmas,
      ys,
      weights,
      linear,
      breakpointAlpha,
      minBreakpointDeltaRho,
    ).breakpoint;
  } else {
    const chosenScale: HammettSigmaScale =
      requestedScale === "auto" ? (bestSigmaScale ?? "sigma_p") : requestedScale;
    selectedScale = chosenScale;

    const cachedBundle = canEvaluateMultiScale ? evaluatedBundles.get(chosenScale) : undefined;
    if (cachedBundle !== undefined && !anyExplicitSigmaOverride) {
      activeSigmas = cachedBundle.sigmas;
      activeLinear = cachedBundle.linear;
      activeBreakpoint = cachedBundle.piecewise;
    } else {
      activeSigmas = normalized.map(
        (pt) =>
          pt.explicitSigma ??
          (pt.position === "meta" ? pt.resolvedEntry!.sigma_m : pt.resolvedEntry![chosenScale]),
      );
      const linear = fitWeightedLine(activeSigmas, ys, weights);
      if (linear === undefined) {
        throw new RangeError(
          `At least two distinct Hammett σ values on scale "${chosenScale}" are required to fit reaction constant ρ.`,
        );
      }
      activeLinear = linear;
      activeBreakpoint = detectPiecewiseHammettBreakpoint(
        activeSigmas,
        ys,
        weights,
        linear,
        breakpointAlpha,
        minBreakpointDeltaRho,
      ).breakpoint;
    }
  }

  const sigmaPBundle = evaluatedBundles.get("sigma_p");
  const bestAltResonanceBundle =
    bestLinearSigmaScale === "sigma_plus" || bestLinearSigmaScale === "sigma_minus"
      ? evaluatedBundles.get(bestLinearSigmaScale)
      : undefined;

  const curvatureExplainedByResonanceScale =
    sigmaPBundle !== undefined &&
    bestAltResonanceBundle !== undefined &&
    bestAltResonanceBundle.linear.rSquared >= 0.98 &&
    bestAltResonanceBundle.linear.rSquared - sigmaPBundle.linear.rSquared >= 0.015 &&
    !bestAltResonanceBundle.piecewise.detected;

  const rhoCi95: [number, number] | undefined =
    activeLinear.slopeStdErr !== undefined && activeLinear.tCritical95 !== undefined
      ? [
          activeLinear.slope - activeLinear.tCritical95 * activeLinear.slopeStdErr,
          activeLinear.slope + activeLinear.tCritical95 * activeLinear.slopeStdErr,
        ]
      : undefined;

  // Determine log10(k_ref) for relative log10(k_X / k_H) reporting
  const hPoint = normalized.find(
    (pt) => pt.resolvedEntry?.key === "H" || (pt.explicitSigma === 0 && pt.resolvedEntry === undefined),
  );
  const referenceLog10K =
    options?.referenceRateConstant !== undefined
      ? Math.log10(options.referenceRateConstant)
      : hPoint !== undefined
        ? hPoint.observedLog10K
        : activeLinear.intercept;

  const predictedPoints: HammettPredictedPoint[] = normalized.map((pt, idx) => {
    const sigma = activeSigmas[idx]!;
    const predictedLinearLog10K = activeLinear.predictedY[idx]!;
    const linearResidualLog10K = activeLinear.residualsY[idx]!;

    let predictedActiveLog10K = predictedLinearLog10K;
    if (
      activeBreakpoint.detected &&
      activeBreakpoint.breakpointSigma !== undefined &&
      activeBreakpoint.apexLog10K !== undefined &&
      activeBreakpoint.rhoLeft !== undefined &&
      activeBreakpoint.rhoRight !== undefined
    ) {
      const diff = sigma - activeBreakpoint.breakpointSigma;
      predictedActiveLog10K =
        activeBreakpoint.apexLog10K +
        (diff <= 0 ? activeBreakpoint.rhoLeft * diff : activeBreakpoint.rhoRight * diff);
    }

    return {
      index: pt.index,
      substituent: pt.substituentLabel,
      position: pt.position,
      sigma,
      observedLog10K: pt.observedLog10K,
      observedLog10KRel: pt.observedLog10K - referenceLog10K,
      predictedLinearLog10K,
      linearResidualLog10K,
      predictedActiveLog10K,
      activeResidualLog10K: pt.observedLog10K - predictedActiveLog10K,
      weight: weights[idx]!,
    };
  });

  let mechanisticInterpretation: string;
  if (activeBreakpoint.detected) {
    if (selectedScale === "sigma_p" && curvatureExplainedByResonanceScale && bestLinearSigmaScale) {
      mechanisticInterpretation =
        `Apparent curvature on σ_p disappears when correlated against ${bestLinearSigmaScale} ` +
        `(linear R² = ${bestAltResonanceBundle!.linear.rSquared.toFixed(4)}, ρ = ${bestAltResonanceBundle!.linear.slope.toFixed(3)}): ` +
        `deviation on σ_p reflects direct through-resonance conjugation rather than a dual-mechanism break.`;
    } else {
      mechanisticInterpretation = activeBreakpoint.summary;
    }
  } else {
    mechanisticInterpretation = describeSingleLineRho(activeLinear.slope, selectedScale);
  }

  return {
    selectedScale,
    bestSigmaScale,
    bestLinearSigmaScale,
    scaleComparisons,
    curvatureExplainedByResonanceScale,
    rho: activeLinear.slope,
    rhoStdErr: activeLinear.slopeStdErr,
    rhoCi95,
    intercept: activeLinear.intercept,
    interceptStdErr: activeLinear.interceptStdErr,
    predictedK0: Math.pow(10, activeLinear.intercept),
    rSquared: activeLinear.rSquared,
    adjustedRSquared: activeLinear.adjustedRSquared,
    rmse: activeLinear.rmse,
    rss: activeLinear.rss,
    degreesOfFreedom: activeLinear.degreesOfFreedom,
    tCritical95: activeLinear.tCritical95,
    isWeighted,
    breakpoint: activeBreakpoint,
    mechanisticInterpretation,
    predictedPoints,
  };
}

/**
 * Predicts `log10(k)` and `k = 10^(log10K)` from a fitted `HammettCorrelationResult`
 * for either a substituent name (e.g. `"p-CF3"`, `"OMe"`) or an explicit numeric `sigma`.
 * Automatically applies the 2-segment piecewise model if `fit.breakpoint.detected` is true
 * (unless `curvatureExplainedByResonanceScale` indicates the pinned σ_p curvature was purely resonance).
 */
export function predictHammettResponse(
  fit: HammettCorrelationResult,
  substituentOrSigma: string | number,
): { readonly sigma: number; readonly predictedLog10K: number; readonly predictedK: number } {
  let sigma: number;
  if (typeof substituentOrSigma === "number") {
    if (!Number.isFinite(substituentOrSigma)) {
      throw new RangeError("Numeric sigma for Hammett prediction must be finite.");
    }
    sigma = substituentOrSigma;
  } else {
    const scaleToUse: HammettSigmaScale =
      fit.selectedScale === "custom" ? "sigma_p" : fit.selectedScale;
    sigma = getSubstituentSigma(substituentOrSigma, scaleToUse, true);
  }

  let predictedLog10K: number;
  if (
    fit.breakpoint.detected &&
    fit.breakpoint.breakpointSigma !== undefined &&
    fit.breakpoint.apexLog10K !== undefined &&
    fit.breakpoint.rhoLeft !== undefined &&
    fit.breakpoint.rhoRight !== undefined
  ) {
    const diff = sigma - fit.breakpoint.breakpointSigma;
    predictedLog10K =
      fit.breakpoint.apexLog10K +
      (diff <= 0 ? fit.breakpoint.rhoLeft * diff : fit.breakpoint.rhoRight * diff);
  } else {
    predictedLog10K = fit.intercept + fit.rho * sigma;
  }

  return {
    sigma,
    predictedLog10K,
    predictedK: Math.pow(10, predictedLog10K),
  };
}

// ============================================================================
// Taft Aliphatic Polar (σ*) & Steric (E_s) Dual-Parameter LFER Engine
// ============================================================================

export interface TaftSubstituentEntry {
  readonly key: string;
  readonly name: string;
  readonly aliases: readonly string[];
  /** Taft aliphatic polar (inductive) constant σ* referenced to CH3 = 0.00. */
  readonly sigma_star: number;
  /** Taft aliphatic steric constant E_s referenced to CH3 = 0.00. */
  readonly e_s: number;
}

/**
 * Curated 24-substituent Taft aliphatic polar (σ*) and steric (E_s) table from:
 * Taft, R. W., Jr. "Separation of Polar, Steric, and Resonance Effects in Reactivity",
 * in Steric Effects in Organic Chemistry (Newman, M. S., Ed.), Wiley, 1956, Ch. 13.
 */
export const TAFT_SUBSTITUENT_LIST: readonly TaftSubstituentEntry[] = [
  { key: "H", name: "hydrogen (-H)", aliases: ["hydrogen"], sigma_star: 0.49, e_s: 1.24 },
  { key: "Me", name: "methyl (-CH3)", aliases: ["CH3", "methyl"], sigma_star: 0.00, e_s: 0.00 },
  { key: "Et", name: "ethyl (-C2H5)", aliases: ["C2H5", "ethyl"], sigma_star: -0.10, e_s: -0.07 },
  {
    key: "nPr",
    name: "n-propyl (-C3H7)",
    aliases: ["Pr", "C3H7", "propyl", "n-propyl"],
    sigma_star: -0.115,
    e_s: -0.36,
  },
  {
    key: "nBu",
    name: "n-butyl (-C4H9)",
    aliases: ["Bu", "C4H9", "butyl", "n-butyl"],
    sigma_star: -0.13,
    e_s: -0.39,
  },
  {
    key: "iBu",
    name: "isobutyl (-CH2CH(CH3)2)",
    aliases: ["i-Bu", "isobutyl"],
    sigma_star: -0.125,
    e_s: -0.93,
  },
  {
    key: "neopentyl",
    name: "neopentyl (-CH2C(CH3)3)",
    aliases: ["CH2tBu", "CH2C(CH3)3"],
    sigma_star: -0.165,
    e_s: -1.74,
  },
  {
    key: "iPr",
    name: "isopropyl (-CH(CH3)2)",
    aliases: ["i-Pr", "CH(CH3)2", "isopropyl"],
    sigma_star: -0.19,
    e_s: -0.47,
  },
  {
    key: "sBu",
    name: "sec-butyl (-CH(CH3)C2H5)",
    aliases: ["s-Bu", "sec-butyl"],
    sigma_star: -0.21,
    e_s: -1.13,
  },
  {
    key: "cPent",
    name: "cyclopentyl (-c-C5H9)",
    aliases: ["cyclopentyl", "c-C5H9"],
    sigma_star: -0.20,
    e_s: -0.51,
  },
  {
    key: "cHex",
    name: "cyclohexyl (-c-C6H11)",
    aliases: ["Cy", "cyclohexyl", "c-C6H11"],
    sigma_star: -0.15,
    e_s: -0.79,
  },
  {
    key: "tBu",
    name: "tert-butyl (-C(CH3)3)",
    aliases: ["t-Bu", "C(CH3)3", "tert-butyl"],
    sigma_star: -0.30,
    e_s: -1.54,
  },
  {
    key: "Bn",
    name: "benzyl (-CH2C6H5)",
    aliases: ["CH2Ph", "CH2C6H5", "benzyl"],
    sigma_star: 0.215,
    e_s: -0.38,
  },
  {
    key: "CH2CH2Ph",
    name: "2-phenylethyl (-CH2CH2C6H5)",
    aliases: ["phenethyl"],
    sigma_star: 0.08,
    e_s: -0.38,
  },
  {
    key: "CHPh2",
    name: "diphenylmethyl (-CH(C6H5)2)",
    aliases: ["benzhydryl"],
    sigma_star: 0.405,
    e_s: -1.76,
  },
  {
    key: "Ph",
    name: "phenyl (-C6H5)",
    aliases: ["C6H5", "phenyl"],
    sigma_star: 0.60,
    e_s: -2.55,
  },
  {
    key: "CH2OH",
    name: "hydroxymethyl (-CH2OH)",
    aliases: ["hydroxymethyl"],
    sigma_star: 0.555,
    e_s: -0.07,
  },
  {
    key: "CH2OMe",
    name: "methoxymethyl (-CH2OCH3)",
    aliases: ["CH2OCH3", "methoxymethyl"],
    sigma_star: 0.52,
    e_s: -0.19,
  },
  {
    key: "CH2F",
    name: "fluoromethyl (-CH2F)",
    aliases: ["fluoromethyl"],
    sigma_star: 1.10,
    e_s: -0.24,
  },
  {
    key: "CH2Cl",
    name: "chloromethyl (-CH2Cl)",
    aliases: ["chloromethyl"],
    sigma_star: 1.05,
    e_s: -0.24,
  },
  {
    key: "CH2Br",
    name: "bromomethyl (-CH2Br)",
    aliases: ["bromomethyl"],
    sigma_star: 1.00,
    e_s: -0.27,
  },
  {
    key: "CH2I",
    name: "iodomethyl (-CH2I)",
    aliases: ["iodomethyl"],
    sigma_star: 0.85,
    e_s: -0.37,
  },
  {
    key: "CHCl2",
    name: "dichloromethyl (-CHCl2)",
    aliases: ["dichloromethyl"],
    sigma_star: 1.94,
    e_s: -1.54,
  },
  {
    key: "CCl3",
    name: "trichloromethyl (-CCl3)",
    aliases: ["trichloromethyl"],
    sigma_star: 2.65,
    e_s: -2.06,
  },
] as const;

export const TAFT_SUBSTITUENT_TABLE: Readonly<Record<string, TaftSubstituentEntry>> =
  Object.freeze(
    Object.fromEntries(TAFT_SUBSTITUENT_LIST.map((entry) => [entry.key, entry])),
  );

const TAFT_ALIAS_MAP: ReadonlyMap<string, TaftSubstituentEntry> = (() => {
  const map = new Map<string, TaftSubstituentEntry>();
  for (const entry of TAFT_SUBSTITUENT_LIST) {
    map.set(normalizeSubstituentToken(entry.key), entry);
    for (const alias of entry.aliases) {
      map.set(normalizeSubstituentToken(alias), entry);
    }
  }
  return map;
})();

export function lookupTaftSubstituent(substituent: string): TaftSubstituentEntry {
  if (typeof substituent !== "string" || substituent.trim().length === 0) {
    throw new RangeError("Taft substituent name must be a non-empty string.");
  }
  const entry = TAFT_ALIAS_MAP.get(normalizeSubstituentToken(substituent));
  if (entry === undefined) {
    throw new RangeError(
      `Unknown Taft aliphatic substituent "${substituent}". Provide a built-in group (e.g. "Me", "Et", "iPr", "tBu", "Bn", "CH2Cl", "CHCl2", "CCl3") or explicit numeric sigma_star and e_s.`,
    );
  }
  return entry;
}

export interface TaftDataPointInput {
  readonly substituent?: string;
  readonly sigma_star?: number;
  readonly e_s?: number;
  readonly rateConstant?: number;
  readonly k?: number;
  readonly equilibriumConstant?: number;
  readonly log10K?: number;
}

export type TaftModelMode = "dual" | "polar_only" | "steric_only";

export interface TaftFitOptions {
  /** Regression mode: `"dual"` (`ρ* σ* + δ E_s + c`, default), `"polar_only"` (`ρ* σ* + c`), or `"steric_only"` (`δ E_s + c`). */
  readonly mode?: TaftModelMode;
}

export interface TaftPredictedPoint {
  readonly index: number;
  readonly substituent: string | undefined;
  readonly sigma_star: number;
  readonly e_s: number;
  readonly observedLog10K: number;
  readonly predictedLog10K: number;
  readonly residualLog10K: number;
}

export interface TaftCorrelationResult {
  readonly mode: TaftModelMode;
  /** Taft polar sensitivity constant ρ* (0 when `mode="steric_only"`). */
  readonly rhoStar: number;
  readonly rhoStarStdErr: number | undefined;
  /** Taft steric sensitivity constant δ (0 when `mode="polar_only"`). */
  readonly deltaSteric: number;
  readonly deltaStericStdErr: number | undefined;
  /** Intercept log10(k_Me) at (σ* = 0, E_s = 0). */
  readonly intercept: number;
  readonly interceptStdErr: number | undefined;
  readonly rSquared: number;
  readonly adjustedRSquared: number | undefined;
  readonly rmse: number;
  readonly rss: number;
  readonly degreesOfFreedom: number;
  readonly predictedPoints: readonly TaftPredictedPoint[];
}

/**
 * Fits the Taft aliphatic Linear Free-Energy Relationship:
 *   log10(k_R) = ρ* σ* + δ E_s + log10(k_0)
 */
export function fitTaftCorrelation(
  points: ReadonlyArray<TaftDataPointInput>,
  options?: TaftFitOptions,
): TaftCorrelationResult {
  const mode: TaftModelMode = options?.mode ?? "dual";
  const minPoints = mode === "dual" ? 3 : 2;
  if (!Array.isArray(points) || points.length < minPoints) {
    throw new RangeError(
      `At least ${minPoints} data points are required for Taft "${mode}" correlation (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  const sigmaStars: number[] = [];
  const eSs: number[] = [];
  const ys: number[] = [];
  const labels: (string | undefined)[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Taft point at index ${i} must be an object.`);
    }
    const entry = pt.substituent !== undefined ? lookupTaftSubstituent(pt.substituent) : undefined;
    const sigmaStar = pt.sigma_star ?? entry?.sigma_star;
    const eS = pt.e_s ?? entry?.e_s;

    if (sigmaStar === undefined || !Number.isFinite(sigmaStar)) {
      throw new RangeError(`Taft point at index ${i} is missing a finite sigma_star.`);
    }
    if (eS === undefined || !Number.isFinite(eS)) {
      throw new RangeError(`Taft point at index ${i} is missing a finite e_s.`);
    }

    const rawK = pt.rateConstant ?? pt.k ?? pt.equilibriumConstant;
    let y: number;
    if (typeof pt.log10K === "number") {
      if (!Number.isFinite(pt.log10K)) {
        throw new RangeError(`Taft point at index ${i} has non-finite log10K.`);
      }
      y = pt.log10K;
    } else if (typeof rawK === "number") {
      if (!Number.isFinite(rawK) || !(rawK > 0)) {
        throw new RangeError(`Taft point at index ${i} must have positive rate/equilibrium constant.`);
      }
      y = Math.log10(rawK);
    } else {
      throw new RangeError(
        `Taft point at index ${i} must supply rateConstant (or k / equilibriumConstant > 0) or log10K.`,
      );
    }

    sigmaStars.push(sigmaStar);
    eSs.push(eS);
    ys.push(y);
    labels.push(entry?.key ?? pt.substituent);
  }

  const n = points.length;
  const ones = ys.map(() => 1);

  if (mode === "polar_only" || mode === "steric_only") {
    const xs = mode === "polar_only" ? sigmaStars : eSs;
    const fit = fitWeightedLine(xs, ys, ones);
    if (fit === undefined) {
      throw new RangeError(
        `Substituents in Taft "${mode}" regression lack distinct ${mode === "polar_only" ? "sigma_star" : "e_s"} values.`,
      );
    }
    return {
      mode,
      rhoStar: mode === "polar_only" ? fit.slope : 0,
      rhoStarStdErr: mode === "polar_only" ? fit.slopeStdErr : undefined,
      deltaSteric: mode === "steric_only" ? fit.slope : 0,
      deltaStericStdErr: mode === "steric_only" ? fit.slopeStdErr : undefined,
      intercept: fit.intercept,
      interceptStdErr: fit.interceptStdErr,
      rSquared: fit.rSquared,
      adjustedRSquared: fit.adjustedRSquared,
      rmse: fit.rmse,
      rss: fit.rss,
      degreesOfFreedom: fit.degreesOfFreedom,
      predictedPoints: ys.map((y, idx) => ({
        index: idx,
        substituent: labels[idx],
        sigma_star: sigmaStars[idx]!,
        e_s: eSs[idx]!,
        observedLog10K: y,
        predictedLog10K: fit.predictedY[idx]!,
        residualLog10K: fit.residualsY[idx]!,
      })),
    };
  }

  // Dual-parameter OLS: y = intercept + rhoStar * sigma_star + deltaSteric * e_s
  const meanS = sigmaStars.reduce((a, b) => a + b, 0) / n;
  const meanE = eSs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;

  let sss = 0;
  let see = 0;
  let sse = 0;
  let ssy = 0;
  let sey = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const ds = sigmaStars[i]! - meanS;
    const de = eSs[i]! - meanE;
    const dy = ys[i]! - meanY;
    sss += ds * ds;
    see += de * de;
    sse += ds * de;
    ssy += ds * dy;
    sey += de * dy;
    syy += dy * dy;
  }

  const det = sss * see - sse * sse;
  if (!(det > 1e-20 * Math.max(1, sss * see))) {
    throw new RangeError(
      "Taft dual-parameter regression matrix is collinear; select substituents spanning independent polar (σ*) and steric (E_s) variation.",
    );
  }

  const rhoStar = (see * ssy - sse * sey) / det;
  const deltaSteric = (sss * sey - sse * ssy) / det;
  const intercept = meanY - rhoStar * meanS - deltaSteric * meanE;

  let rss = 0;
  const predictedPoints: TaftPredictedPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const yHat = intercept + rhoStar * sigmaStars[i]! + deltaSteric * eSs[i]!;
    const res = ys[i]! - yHat;
    rss += res * res;
    predictedPoints.push({
      index: i,
      substituent: labels[i],
      sigma_star: sigmaStars[i]!,
      e_s: eSs[i]!,
      observedLog10K: ys[i]!,
      predictedLog10K: yHat,
      residualLog10K: res,
    });
  }

  const rSquared = syy <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / syy));
  const degreesOfFreedom = n - 3;
  const adjustedRSquared =
    degreesOfFreedom >= 1 ? 1 - ((1 - rSquared) * (n - 1)) / degreesOfFreedom : undefined;
  const rmse = Math.sqrt(rss / n);

  let rhoStarStdErr: number | undefined;
  let deltaStericStdErr: number | undefined;
  let interceptStdErr: number | undefined;
  if (degreesOfFreedom >= 1) {
    const s2 = rss / degreesOfFreedom;
    const invSS = see / det;
    const invEE = sss / det;
    const invSE = -sse / det;
    rhoStarStdErr = Math.sqrt(s2 * invSS);
    deltaStericStdErr = Math.sqrt(s2 * invEE);
    interceptStdErr = Math.sqrt(
      s2 *
        (1 / n +
          meanS * meanS * invSS +
          meanE * meanE * invEE +
          2 * meanS * meanE * invSE),
    );
  }

  return {
    mode,
    rhoStar,
    rhoStarStdErr,
    deltaSteric,
    deltaStericStdErr,
    intercept,
    interceptStdErr,
    rSquared,
    adjustedRSquared,
    rmse,
    rss,
    degreesOfFreedom,
    predictedPoints,
  };
}
