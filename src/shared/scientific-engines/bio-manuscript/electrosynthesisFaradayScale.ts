/**
 * Preparative Organic Electrosynthesis Constant-Current / Charge-Equivalent Planner
 * (`electrosynthesisFaradayScale.ts`).
 *
 * Deterministic physical-organic electrochemistry engine covering:
 *  1. Stoichiometric Faraday charge `Q_theo = n_sub * z * F` (Coulombs & mAh).
 *  2. Constant-current electrolysis duration `t_min` from applied current `I_mA`
 *     and target charge equivalents (`F/mol` substrate, e.g., `2.2 F/mol`), or
 *     inverse solving for required current `I_mA` from target reaction time.
 *  3. Electrode active wetted area (direct, rectangular plate, cylindrical rod)
 *     and current density `j (mA/cm^2)` regime auditing.
 *  4. Supporting electrolyte formulation (`Bu4NPF6`, `LiClO4`, `Bu4NBF4`, `Et4NBF4`,
 *     `Et4NOTs`, `Bu4NBr`, etc., plus custom salts) with purity-adjusted balance mass
 *     and perchlorate / redox-mediator / low-conductivity safety diagnostics.
 *  5. Post-run isolated yield (from `%`, `mmol`, or `mg` + `MW`, supporting 1:1 and
 *     homocoupling/dimerization stoichiometries) -> actual Faradaic efficiency (`FE%`).
 *  6. Constant-current-density (`j = const`) preparative scale-up planning.
 */

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** Faraday constant expressed in mAh mol^-1 (1 F = 96485.33212 / 3.6 mAh mol^-1). */
export const FARADAY_CONSTANT_MAH_PER_MOL = FARADAY_CONSTANT_C_PER_MOL / 3.6;

// ============================================================================
// 1. Canonical Supporting Electrolyte Registry & Mass Calculator
// ============================================================================

export type SupportingElectrolyteId =
  | "Bu4NPF6"
  | "Bu4NBF4"
  | "Bu4NClO4"
  | "Bu4NBr"
  | "Bu4NI"
  | "Et4NBF4"
  | "Et4NPF6"
  | "Et4NOTs"
  | "LiClO4"
  | "LiBF4"
  | "KPF6"
  | "NaBr";

export interface SupportingElectrolyteSpec {
  readonly id: SupportingElectrolyteId | "custom";
  readonly name: string;
  readonly formula: string | null;
  readonly molarMassGPerMol: number;
  readonly aliases: ReadonlyArray<string>;
  readonly isRedoxActiveMediator: boolean;
  readonly hasPerchlorateHazard: boolean;
  readonly notes: string;
}

export interface CustomSupportingElectrolyte {
  readonly name: string;
  readonly molarMassGPerMol: number;
  readonly formula?: string;
  readonly isRedoxActiveMediator?: boolean;
  readonly hasPerchlorateHazard?: boolean;
  readonly notes?: string;
}

export const SUPPORTING_ELECTROLYTE_CATALOG: Readonly<
  Record<SupportingElectrolyteId, SupportingElectrolyteSpec>
> = {
  Bu4NPF6: {
    id: "Bu4NPF6",
    name: "Tetrabutylammonium hexafluorophosphate",
    formula: "C16H36F6NP",
    molarMassGPerMol: 387.43,
    aliases: ["TBAPF6", "n-Bu4NPF6", "NBu4PF6", "(n-Bu)4NPF6"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "Wide electrochemical window non-coordinating organic supporting electrolyte (MeCN, DCM, DMF, THF).",
  },
  Bu4NBF4: {
    id: "Bu4NBF4",
    name: "Tetrabutylammonium tetrafluoroborate",
    formula: "C16H36BF4N",
    molarMassGPerMol: 329.27,
    aliases: ["TBABF4", "n-Bu4NBF4", "NBu4BF4", "(n-Bu)4NBF4"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "High-solubility non-coordinating organic supporting electrolyte.",
  },
  Bu4NClO4: {
    id: "Bu4NClO4",
    name: "Tetrabutylammonium perchlorate",
    formula: "C16H36ClNO4",
    molarMassGPerMol: 341.91,
    aliases: ["TBAClO4", "n-Bu4NClO4", "NBu4ClO4"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: true,
    notes: "Organic perchlorate electrolyte; never concentrate to dryness with oxidizable organics due to shock/thermal explosion hazard.",
  },
  Bu4NBr: {
    id: "Bu4NBr",
    name: "Tetrabutylammonium bromide",
    formula: "C16H36BrN",
    molarMassGPerMol: 322.37,
    aliases: ["TBAB", "TBABr", "n-Bu4NBr", "NBu4Br"],
    isRedoxActiveMediator: true,
    hasPerchlorateHazard: false,
    notes: "Dual supporting electrolyte and anodic Br-/Br3-/Br2 redox mediator (E_ox ~ +0.7–1.1 V vs Fc/Fc+).",
  },
  Bu4NI: {
    id: "Bu4NI",
    name: "Tetrabutylammonium iodide",
    formula: "C16H36IN",
    molarMassGPerMol: 369.37,
    aliases: ["TBAI", "n-Bu4NI", "NBu4I"],
    isRedoxActiveMediator: true,
    hasPerchlorateHazard: false,
    notes: "Dual supporting electrolyte and low-potential I-/I3-/I2 anodic redox mediator.",
  },
  Et4NBF4: {
    id: "Et4NBF4",
    name: "Tetraethylammonium tetrafluoroborate",
    formula: "C8H20BF4N",
    molarMassGPerMol: 217.06,
    aliases: ["TEABF4", "NEt4BF4"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "High-conductivity supporting electrolyte for polar solvents (MeCN, MeOH, propylene carbonate).",
  },
  Et4NPF6: {
    id: "Et4NPF6",
    name: "Tetraethylammonium hexafluorophosphate",
    formula: "C8H20F6NP",
    molarMassGPerMol: 275.22,
    aliases: ["TEAPF6", "NEt4PF6"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "Inert hexafluorophosphate electrolyte with lower molecular weight than Bu4NPF6.",
  },
  Et4NOTs: {
    id: "Et4NOTs",
    name: "Tetraethylammonium p-toluenesulfonate",
    formula: "C15H27NO3S",
    molarMassGPerMol: 301.44,
    aliases: ["TEAOTs", "NEt4OTs", "Et4NTos"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "Hydrophilic supporting electrolyte widely used in Shono anodic oxidations in MeOH/AcOH and easy aqueous extraction removal.",
  },
  LiClO4: {
    id: "LiClO4",
    name: "Lithium perchlorate (anhydrous)",
    formula: "LiClO4",
    molarMassGPerMol: 106.39,
    aliases: ["lithium perchlorate"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: true,
    notes: "High solubility in THF, MeCN, MeOH, and nitromethane; Lewis-acidic Li+ ion; avoid rotary evaporation to dryness with organics (perchlorate detonation risk).",
  },
  LiBF4: {
    id: "LiBF4",
    name: "Lithium tetrafluoroborate",
    formula: "LiBF4",
    molarMassGPerMol: 93.75,
    aliases: ["lithium tetrafluoroborate"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "Non-perchlorate Li+ supporting electrolyte alternative to LiClO4.",
  },
  KPF6: {
    id: "KPF6",
    name: "Potassium hexafluorophosphate",
    formula: "KPF6",
    molarMassGPerMol: 184.06,
    aliases: ["potassium hexafluorophosphate"],
    isRedoxActiveMediator: false,
    hasPerchlorateHazard: false,
    notes: "Inorganic hexafluorophosphate salt suitable for polar organic/aqueous cosolvent mixtures.",
  },
  NaBr: {
    id: "NaBr",
    name: "Sodium bromide",
    formula: "NaBr",
    molarMassGPerMol: 102.89,
    aliases: ["sodium bromide"],
    isRedoxActiveMediator: true,
    hasPerchlorateHazard: false,
    notes: "Aqueous/biphasic supporting electrolyte and bromide anodic mediator.",
  },
};

function normalizeElectrolyteLookupToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^n-/, "")
    .replace(/[\s()_-]+/g, "");
}

const ELECTROLYTE_LOOKUP_MAP: ReadonlyMap<string, SupportingElectrolyteSpec> = (() => {
  const map = new Map<string, SupportingElectrolyteSpec>();
  for (const spec of Object.values(SUPPORTING_ELECTROLYTE_CATALOG)) {
    map.set(normalizeElectrolyteLookupToken(spec.id), spec);
    map.set(normalizeElectrolyteLookupToken(spec.name), spec);
    if (spec.formula) {
      map.set(normalizeElectrolyteLookupToken(spec.formula), spec);
    }
    for (const alias of spec.aliases) {
      map.set(normalizeElectrolyteLookupToken(alias), spec);
    }
  }
  return map;
})();

export function resolveSupportingElectrolyte(
  electrolyte: SupportingElectrolyteId | string | CustomSupportingElectrolyte,
): SupportingElectrolyteSpec {
  if (typeof electrolyte === "string") {
    const key = normalizeElectrolyteLookupToken(electrolyte);
    if (!key) {
      throw new Error("Supporting electrolyte identifier must be a non-empty string.");
    }
    const found = ELECTROLYTE_LOOKUP_MAP.get(key);
    if (!found) {
      const supported = Object.keys(SUPPORTING_ELECTROLYTE_CATALOG).join(", ");
      throw new Error(
        `Unknown supporting electrolyte "${electrolyte}". Supported catalog IDs: ${supported} (or pass a custom { name, molarMassGPerMol } object).`,
      );
    }
    return found;
  }

  if (
    !electrolyte ||
    typeof electrolyte.name !== "string" ||
    electrolyte.name.trim().length === 0
  ) {
    throw new Error("Custom supporting electrolyte requires a non-empty name.");
  }
  if (
    !Number.isFinite(electrolyte.molarMassGPerMol) ||
    electrolyte.molarMassGPerMol <= 0
  ) {
    throw new Error(
      "Custom supporting electrolyte molarMassGPerMol must be a finite positive number.",
    );
  }

  const inferredPerchlorate =
    electrolyte.hasPerchlorateHazard ??
    /perchlorate|clo4/i.test(`${electrolyte.name} ${electrolyte.formula ?? ""}`);

  return {
    id: "custom",
    name: electrolyte.name.trim(),
    formula: electrolyte.formula?.trim() || null,
    molarMassGPerMol: electrolyte.molarMassGPerMol,
    aliases: [],
    isRedoxActiveMediator: electrolyte.isRedoxActiveMediator ?? false,
    hasPerchlorateHazard: inferredPerchlorate,
    notes: electrolyte.notes?.trim() || "User-specified supporting electrolyte.",
  };
}

export interface ComputeSupportingElectrolyteInput {
  readonly electrolyte: SupportingElectrolyteId | string | CustomSupportingElectrolyte;
  /** Total reaction solution volume in mL (> 0). */
  readonly reactionVolumeMl: number;
  /** Target supporting electrolyte molarity in mol L^-1 (M, > 0; typically 0.05–0.20 M). */
  readonly concentrationM: number;
  /** Optional reagent assay purity fraction in (0, 1] (defaults to 1.0). */
  readonly purityFraction?: number;
  /** Optional reagent assay purity in percent (0, 100]; used when purityFraction is omitted. */
  readonly purityPercent?: number;
  /** Optional limiting substrate amount in mmol to evaluate electrolyte-to-substrate ratio. */
  readonly substrateMmol?: number;
}

export interface SupportingElectrolyteResult {
  readonly electrolyte: SupportingElectrolyteSpec;
  readonly reactionVolumeMl: number;
  readonly concentrationM: number;
  readonly molesMol: number;
  readonly amountMmol: number;
  readonly pureMassG: number;
  readonly pureMassMg: number;
  readonly purityFraction: number;
  readonly weighMassG: number;
  readonly weighMassMg: number;
  readonly electrolyteToSubstrateRatio: number | null;
  readonly warnings: ReadonlyArray<string>;
}

function resolvePurityFraction(
  purityFraction?: number,
  purityPercent?: number,
): number {
  if (purityFraction !== undefined) {
    if (!Number.isFinite(purityFraction) || purityFraction <= 0 || purityFraction > 1) {
      throw new Error("purityFraction must lie within (0, 1].");
    }
    return purityFraction;
  }
  if (purityPercent !== undefined) {
    if (!Number.isFinite(purityPercent) || purityPercent <= 0 || purityPercent > 100) {
      throw new Error("purityPercent must lie within (0, 100].");
    }
    return purityPercent / 100;
  }
  return 1.0;
}

export function computeSupportingElectrolyte(
  input: ComputeSupportingElectrolyteInput,
): SupportingElectrolyteResult {
  const {
    electrolyte: rawElectrolyte,
    reactionVolumeMl,
    concentrationM,
    purityFraction: rawPurityFraction,
    purityPercent,
    substrateMmol,
  } = input;

  if (!Number.isFinite(reactionVolumeMl) || reactionVolumeMl <= 0) {
    throw new Error("reactionVolumeMl must be a finite positive number.");
  }
  if (!Number.isFinite(concentrationM) || concentrationM <= 0) {
    throw new Error("concentrationM must be a finite positive number.");
  }
  if (
    substrateMmol !== undefined &&
    (!Number.isFinite(substrateMmol) || substrateMmol <= 0)
  ) {
    throw new Error("substrateMmol must be a finite positive number when provided.");
  }

  const spec = resolveSupportingElectrolyte(rawElectrolyte);
  const purityFraction = resolvePurityFraction(rawPurityFraction, purityPercent);

  const volumeL = reactionVolumeMl * 1e-3;
  const molesMol = concentrationM * volumeL;
  const amountMmol = concentrationM * reactionVolumeMl;
  const pureMassG = molesMol * spec.molarMassGPerMol;
  const pureMassMg = pureMassG * 1000;
  const weighMassG = pureMassG / purityFraction;
  const weighMassMg = weighMassG * 1000;
  const electrolyteToSubstrateRatio =
    substrateMmol !== undefined ? amountMmol / substrateMmol : null;

  const warnings: string[] = [];
  if (spec.hasPerchlorateHazard) {
    warnings.push(
      `SAFETY (${spec.id === "custom" ? spec.name : spec.id}): Perchlorate supporting electrolyte poses severe shock/thermal explosion hazard when concentrated with organic solvents; quench/wash aqueous prior to concentrating to dryness.`,
    );
  }
  if (spec.isRedoxActiveMediator) {
    warnings.push(
      `REDOX NOTE (${spec.id === "custom" ? spec.name : spec.id}): Halide anion is anodically electroactive and can act as an indirect redox mediator or halogenating reagent.`,
    );
  }
  if (concentrationM < 0.02) {
    warnings.push(
      `LOW CONDUCTIVITY: Supporting electrolyte concentration (${concentrationM.toFixed(4)} M) is below 0.02 M; expect high ohmic iR drop and potential compliance limits in batch organic cells unless microflow narrow-gap geometry is used.`,
    );
  } else if (concentrationM > 0.5) {
    warnings.push(
      `HIGH SALT LOADING: Supporting electrolyte concentration (${concentrationM.toFixed(2)} M) exceeds 0.50 M; verify solubility and downstream chromatographic/extractive salt removal.`,
    );
  }

  return {
    electrolyte: spec,
    reactionVolumeMl,
    concentrationM,
    molesMol,
    amountMmol,
    pureMassG,
    pureMassMg,
    purityFraction,
    weighMassG,
    weighMassMg,
    electrolyteToSubstrateRatio,
    warnings,
  };
}

// ============================================================================
// 2. Electrode Immersion Geometry & Current Density Classification
// ============================================================================

export type ElectrodeGeometryInput =
  | {
      readonly kind: "direct";
      readonly areaCm2: number;
    }
  | {
      readonly kind: "plate";
      readonly widthCm: number;
      readonly immersedDepthCm: number;
      /** Plate thickness in cm (used only when includeEdges is true; defaults to 0). */
      readonly thicknessCm?: number;
      /** Number of electrochemically active planar faces: 1 (single facing side) or 2 (both faces immersed). Defaults to 1. */
      readonly activeFaces?: 1 | 2;
      /** Include lateral + bottom immersed edge area (defaults to false). */
      readonly includeEdges?: boolean;
    }
  | {
      readonly kind: "rod";
      readonly diameterCm: number;
      readonly immersedDepthCm: number;
      /** Include circular bottom tip area pi * (d/2)^2 (defaults to true). */
      readonly includeBottomDisk?: boolean;
    };

export type CurrentDensityRegime =
  | "low_analytical"
  | "standard_preparative"
  | "high_intensity"
  | "extreme_overdrive";

export function computeImmersedElectrodeAreaCm2(
  geometry: ElectrodeGeometryInput,
): number {
  if (!geometry || typeof geometry !== "object") {
    throw new Error("Electrode geometry object is required.");
  }

  if (geometry.kind === "direct") {
    if (!Number.isFinite(geometry.areaCm2) || geometry.areaCm2 <= 0) {
      throw new Error("Direct electrode areaCm2 must be a finite positive number.");
    }
    return geometry.areaCm2;
  }

  if (geometry.kind === "plate") {
    const {
      widthCm,
      immersedDepthCm,
      thicknessCm = 0,
      activeFaces = 1,
      includeEdges = false,
    } = geometry;

    if (!Number.isFinite(widthCm) || widthCm <= 0) {
      throw new Error("Plate electrode widthCm must be a finite positive number.");
    }
    if (!Number.isFinite(immersedDepthCm) || immersedDepthCm <= 0) {
      throw new Error("Plate electrode immersedDepthCm must be a finite positive number.");
    }
    if (activeFaces !== 1 && activeFaces !== 2) {
      throw new Error("Plate electrode activeFaces must be either 1 or 2.");
    }
    if (!Number.isFinite(thicknessCm) || thicknessCm < 0) {
      throw new Error("Plate electrode thicknessCm must be a finite non-negative number.");
    }

    const planarArea = activeFaces * widthCm * immersedDepthCm;
    const edgeArea = includeEdges
      ? 2 * thicknessCm * immersedDepthCm + widthCm * thicknessCm
      : 0;
    return planarArea + edgeArea;
  }

  if (geometry.kind === "rod") {
    const { diameterCm, immersedDepthCm, includeBottomDisk = true } = geometry;
    if (!Number.isFinite(diameterCm) || diameterCm <= 0) {
      throw new Error("Rod electrode diameterCm must be a finite positive number.");
    }
    if (!Number.isFinite(immersedDepthCm) || immersedDepthCm <= 0) {
      throw new Error("Rod electrode immersedDepthCm must be a finite positive number.");
    }
    const radiusCm = 0.5 * diameterCm;
    const lateralArea = Math.PI * diameterCm * immersedDepthCm;
    const tipArea = includeBottomDisk ? Math.PI * radiusCm * radiusCm : 0;
    return lateralArea + tipArea;
  }

  throw new Error("Unsupported electrode geometry kind.");
}

export function classifyCurrentDensityRegime(
  currentDensityMaPerCm2: number,
): CurrentDensityRegime {
  if (!Number.isFinite(currentDensityMaPerCm2) || currentDensityMaPerCm2 <= 0) {
    throw new Error("currentDensityMaPerCm2 must be a finite positive number.");
  }
  if (currentDensityMaPerCm2 < 1.0) {
    return "low_analytical";
  }
  if (currentDensityMaPerCm2 <= 25.0) {
    return "standard_preparative";
  }
  if (currentDensityMaPerCm2 <= 100.0) {
    return "high_intensity";
  }
  return "extreme_overdrive";
}

// ============================================================================
// 3. Substrate Scale & Isolated Yield -> Actual Faradaic Efficiency
// ============================================================================

export interface SubstrateScaleFields {
  /** Limiting substrate amount in mmol (> 0). */
  readonly substrateMmol?: number;
  /** Limiting substrate amount in mol (> 0); used if substrateMmol is omitted. */
  readonly substrateMol?: number;
  /** Limiting substrate mass in mg (> 0); requires substrateMolarMassGPerMol. */
  readonly substrateMassMg?: number;
  /** Limiting substrate mass in g (> 0); requires substrateMolarMassGPerMol. */
  readonly substrateMassG?: number;
  /** Limiting substrate molar mass in g mol^-1 (> 0). */
  readonly substrateMolarMassGPerMol?: number;
}

function resolveSubstrateMol(fields: SubstrateScaleFields): number {
  if (fields.substrateMmol !== undefined) {
    if (!Number.isFinite(fields.substrateMmol) || fields.substrateMmol <= 0) {
      throw new Error("substrateMmol must be a finite positive number.");
    }
    return fields.substrateMmol * 1e-3;
  }
  if (fields.substrateMol !== undefined) {
    if (!Number.isFinite(fields.substrateMol) || fields.substrateMol <= 0) {
      throw new Error("substrateMol must be a finite positive number.");
    }
    return fields.substrateMol;
  }
  if (fields.substrateMassMg !== undefined || fields.substrateMassG !== undefined) {
    const mw = fields.substrateMolarMassGPerMol;
    if (mw === undefined || !Number.isFinite(mw) || mw <= 0) {
      throw new Error(
        "substrateMolarMassGPerMol must be a finite positive number when specifying substrate mass.",
      );
    }
    const massG =
      fields.substrateMassG !== undefined
        ? fields.substrateMassG
        : (fields.substrateMassMg as number) * 1e-3;
    if (!Number.isFinite(massG) || massG <= 0) {
      throw new Error("Substrate mass must be a finite positive number.");
    }
    return massG / mw;
  }

  throw new Error(
    "Substrate amount is required: specify substrateMmol, substrateMol, or (substrateMassMg / substrateMassG + substrateMolarMassGPerMol).",
  );
}

export interface ComputeYieldFaradaicInput extends SubstrateScaleFields {
  /** Stoichiometric electrons transferred per substrate molecule (z > 0). */
  readonly electronsPerMolecule: number;
  /**
   * Molecules of limiting substrate incorporated per molecule of isolated product
   * (defaults to 1; set to 2 for homocoupling / Kolbe dimerization 2 A -> A-A).
   */
  readonly substrateEquivalentsPerProduct?: number;
  /** Optional product molar mass in g mol^-1 (> 0) for mass-based yield inputs/outputs. */
  readonly productMolarMassGPerMol?: number;

  // Isolated product specification (provide one):
  /** Isolated yield of pure product in % [0, 100]. */
  readonly isolatedYieldPercent?: number;
  /** Isolated product amount in mmol (>= 0). */
  readonly isolatedProductMmol?: number;
  /** Isolated product amount in mol (>= 0). */
  readonly isolatedProductMol?: number;
  /** Isolated pure product mass in mg (>= 0; requires productMolarMassGPerMol). */
  readonly isolatedProductMassMg?: number;
  /** Isolated pure product mass in g (>= 0; requires productMolarMassGPerMol). */
  readonly isolatedProductMassG?: number;

  // Passed charge specification (provide one):
  /** Total actual charge passed in Coulombs (C, > 0). */
  readonly passedChargeCoulombs?: number;
  /** Actual charge equivalents passed in F per mol substrate (> 0, e.g., 2.2). */
  readonly chargeEquivalentsFPerMol?: number;
  /** Applied constant current in mA (> 0), paired with durationMin or durationSec. */
  readonly appliedCurrentMa?: number;
  /** Actual electrolysis duration in minutes (> 0), paired with appliedCurrentMa. */
  readonly durationMin?: number;
  /** Actual electrolysis duration in seconds (> 0), paired with appliedCurrentMa. */
  readonly durationSec?: number;
}

export interface YieldAndFaradaicEfficiencyResult {
  readonly substrateMol: number;
  readonly substrateMmol: number;
  readonly substrateEquivalentsPerProduct: number;
  readonly theoreticalMaxProductMol: number;
  readonly theoreticalMaxProductMmol: number;
  readonly isolatedProductMol: number;
  readonly isolatedProductMmol: number;
  readonly isolatedProductMassMg: number | null;
  readonly isolatedProductMassG: number | null;
  readonly isolatedYieldFraction: number;
  readonly isolatedYieldPercent: number;
  readonly electronsPerSubstrateMolecule: number;
  readonly electronsPerProductMolecule: number;
  readonly theoreticalSubstrateChargeCoulombs: number;
  readonly productiveChargeCoulombs: number;
  readonly unproductiveChargeCoulombs: number;
  readonly passedChargeCoulombs: number;
  readonly passedChargeEquivalentsFPerMol: number;
  readonly faradaicEfficiencyFraction: number;
  readonly faradaicEfficiencyPercent: number;
  /** True when FE > 100% (e.g., electro-initiated radical chain propagation). */
  readonly exceedsSinglePassFaradaicLimit: boolean;
}

export function computeElectrosynthesisYieldAndFaradaicEfficiency(
  input: ComputeYieldFaradaicInput,
): YieldAndFaradaicEfficiencyResult {
  const substrateMol = resolveSubstrateMol(input);
  const substrateMmol = substrateMol * 1000;

  const {
    electronsPerMolecule,
    substrateEquivalentsPerProduct = 1,
    productMolarMassGPerMol,
  } = input;

  if (!Number.isFinite(electronsPerMolecule) || electronsPerMolecule <= 0) {
    throw new Error("electronsPerMolecule must be a finite positive number.");
  }
  if (
    !Number.isFinite(substrateEquivalentsPerProduct) ||
    substrateEquivalentsPerProduct <= 0
  ) {
    throw new Error(
      "substrateEquivalentsPerProduct must be a finite positive number.",
    );
  }
  if (
    productMolarMassGPerMol !== undefined &&
    (!Number.isFinite(productMolarMassGPerMol) || productMolarMassGPerMol <= 0)
  ) {
    throw new Error(
      "productMolarMassGPerMol must be a finite positive number when provided.",
    );
  }

  // Resolve total passed charge Q_passed (C)
  let passedChargeCoulombs: number;
  if (input.passedChargeCoulombs !== undefined) {
    if (
      !Number.isFinite(input.passedChargeCoulombs) ||
      input.passedChargeCoulombs <= 0
    ) {
      throw new Error("passedChargeCoulombs must be a finite positive number.");
    }
    passedChargeCoulombs = input.passedChargeCoulombs;
  } else if (input.chargeEquivalentsFPerMol !== undefined) {
    if (
      !Number.isFinite(input.chargeEquivalentsFPerMol) ||
      input.chargeEquivalentsFPerMol <= 0
    ) {
      throw new Error("chargeEquivalentsFPerMol must be a finite positive number.");
    }
    passedChargeCoulombs =
      substrateMol * input.chargeEquivalentsFPerMol * FARADAY_CONSTANT_C_PER_MOL;
  } else if (
    input.appliedCurrentMa !== undefined &&
    (input.durationMin !== undefined || input.durationSec !== undefined)
  ) {
    if (!Number.isFinite(input.appliedCurrentMa) || input.appliedCurrentMa <= 0) {
      throw new Error("appliedCurrentMa must be a finite positive number.");
    }
    const resolvedSec =
      input.durationSec !== undefined
        ? input.durationSec
        : (input.durationMin as number) * 60;
    if (!Number.isFinite(resolvedSec) || resolvedSec <= 0) {
      throw new Error("Electrolysis duration must be a finite positive number.");
    }
    passedChargeCoulombs = (input.appliedCurrentMa * 1e-3) * resolvedSec;
  } else {
    throw new Error(
      "Passed charge is required: provide passedChargeCoulombs, chargeEquivalentsFPerMol, or (appliedCurrentMa + durationMin/durationSec).",
    );
  }

  const theoreticalMaxProductMol = substrateMol / substrateEquivalentsPerProduct;
  const theoreticalMaxProductMmol = theoreticalMaxProductMol * 1000;

  // Resolve isolated product moles & isolated yield fraction
  let isolatedProductMol: number;
  if (input.isolatedYieldPercent !== undefined) {
    if (
      !Number.isFinite(input.isolatedYieldPercent) ||
      input.isolatedYieldPercent < 0 ||
      input.isolatedYieldPercent > 100 + 1e-6
    ) {
      throw new Error(
        "isolatedYieldPercent must lie within [0, 100]. Pure isolated product cannot exceed 100% stoichiometric yield.",
      );
    }
    const clampedPercent = Math.min(100, input.isolatedYieldPercent);
    isolatedProductMol = (clampedPercent / 100) * theoreticalMaxProductMol;
  } else if (input.isolatedProductMmol !== undefined) {
    if (!Number.isFinite(input.isolatedProductMmol) || input.isolatedProductMmol < 0) {
      throw new Error("isolatedProductMmol must be a finite non-negative number.");
    }
    isolatedProductMol = input.isolatedProductMmol * 1e-3;
  } else if (input.isolatedProductMol !== undefined) {
    if (!Number.isFinite(input.isolatedProductMol) || input.isolatedProductMol < 0) {
      throw new Error("isolatedProductMol must be a finite non-negative number.");
    }
    isolatedProductMol = input.isolatedProductMol;
  } else if (
    input.isolatedProductMassMg !== undefined ||
    input.isolatedProductMassG !== undefined
  ) {
    if (productMolarMassGPerMol === undefined) {
      throw new Error(
        "productMolarMassGPerMol is required when specifying isolatedProductMassMg or isolatedProductMassG.",
      );
    }
    const prodMassG =
      input.isolatedProductMassG !== undefined
        ? input.isolatedProductMassG
        : (input.isolatedProductMassMg as number) * 1e-3;
    if (!Number.isFinite(prodMassG) || prodMassG < 0) {
      throw new Error("Isolated product mass must be a finite non-negative number.");
    }
    isolatedProductMol = prodMassG / productMolarMassGPerMol;
  } else {
    throw new Error(
      "Isolated product amount is required: provide isolatedYieldPercent, isolatedProductMmol, isolatedProductMol, or (isolatedProductMassMg/G + productMolarMassGPerMol).",
    );
  }

  const isolatedYieldFraction = isolatedProductMol / theoreticalMaxProductMol;
  if (isolatedYieldFraction > 1 + 1e-6) {
    throw new Error(
      `Isolated product (${(isolatedProductMol * 1000).toFixed(4)} mmol) exceeds theoretical maximum (${theoreticalMaxProductMmol.toFixed(4)} mmol, ${(isolatedYieldFraction * 100).toFixed(2)}% > 100%). Verify product purity or stoichiometry.`,
    );
  }

  const isolatedYieldPercent = isolatedYieldFraction * 100;
  const isolatedProductMmol = isolatedProductMol * 1000;
  const isolatedProductMassG =
    productMolarMassGPerMol !== undefined
      ? isolatedProductMol * productMolarMassGPerMol
      : null;
  const isolatedProductMassMg =
    isolatedProductMassG !== null ? isolatedProductMassG * 1000 : null;

  const electronsPerProductMolecule =
    electronsPerMolecule * substrateEquivalentsPerProduct;
  const theoreticalSubstrateChargeCoulombs =
    substrateMol * electronsPerMolecule * FARADAY_CONSTANT_C_PER_MOL;
  const productiveChargeCoulombs =
    isolatedProductMol * electronsPerProductMolecule * FARADAY_CONSTANT_C_PER_MOL;
  const unproductiveChargeCoulombs = Math.max(
    0,
    passedChargeCoulombs - productiveChargeCoulombs,
  );
  const passedChargeEquivalentsFPerMol =
    passedChargeCoulombs / (substrateMol * FARADAY_CONSTANT_C_PER_MOL);
  const faradaicEfficiencyFraction =
    productiveChargeCoulombs / passedChargeCoulombs;
  const faradaicEfficiencyPercent = faradaicEfficiencyFraction * 100;

  return {
    substrateMol,
    substrateMmol,
    substrateEquivalentsPerProduct,
    theoreticalMaxProductMol,
    theoreticalMaxProductMmol,
    isolatedProductMol,
    isolatedProductMmol,
    isolatedProductMassMg,
    isolatedProductMassG,
    isolatedYieldFraction,
    isolatedYieldPercent,
    electronsPerSubstrateMolecule: electronsPerMolecule,
    electronsPerProductMolecule,
    theoreticalSubstrateChargeCoulombs,
    productiveChargeCoulombs,
    unproductiveChargeCoulombs,
    passedChargeCoulombs,
    passedChargeEquivalentsFPerMol,
    faradaicEfficiencyFraction,
    faradaicEfficiencyPercent,
    exceedsSinglePassFaradaicLimit: faradaicEfficiencyPercent > 100 + 1e-6,
  };
}

// ============================================================================
// 4. Preparative Constant-Current / Charge-Equivalent Planner
// ============================================================================

export type ChargeEquivalentRegime =
  | "substoichiometric_catalytic"
  | "stoichiometric"
  | "superstoichiometric_excess";

export interface SupportingElectrolytePlanOption {
  readonly electrolyte: SupportingElectrolyteId | string | CustomSupportingElectrolyte;
  readonly concentrationM: number;
  readonly purityFraction?: number;
  readonly purityPercent?: number;
}

export interface ElectrosynthesisEnergeticsSummary {
  readonly averageCellVoltageV: number;
  readonly cellPowerMw: number;
  readonly totalEnergyJoules: number;
  readonly totalEnergyWh: number;
  readonly specificEnergyKwhPerMolProduct: number | null;
  readonly specificEnergyKwhPerKgProduct: number | null;
}

export interface ElectrosynthesisPlanInput extends SubstrateScaleFields {
  /** Stoichiometric electrons transferred per substrate molecule (z > 0). */
  readonly electronsPerMolecule: number;
  /**
   * Desired charge equivalents to pass in Faradays per mole of substrate (F/mol, e.g., 2.2).
   * Defaults to stoichiometric `electronsPerMolecule` (z) when omitted.
   */
  readonly chargeEquivalentsFPerMol?: number;

  /**
   * Constant applied current I_mA in milliamperes (> 0).
   * Either `appliedCurrentMa` or `targetDurationMin` must be provided.
   */
  readonly appliedCurrentMa?: number;
  /**
   * Target electrolysis time in minutes (> 0); solves for required `appliedCurrentMa`
   * when `appliedCurrentMa` is omitted.
   */
  readonly targetDurationMin?: number;

  /** Working electrode active wetted geometric area in cm^2 (> 0). */
  readonly electrodeAreaCm2?: number;
  /** Optional physical plate/rod immersion geometry (used if electrodeAreaCm2 is omitted). */
  readonly electrodeGeometry?: ElectrodeGeometryInput;
  /** Optional counter electrode active wetted area in cm^2 (> 0). */
  readonly counterElectrodeAreaCm2?: number;

  /** Reaction solution volume in mL (> 0). Required if supportingElectrolyte is configured. */
  readonly reactionVolumeMl?: number;
  /** Optional supporting electrolyte recipe (e.g., 0.10 M Bu4NPF6 or LiClO4). */
  readonly supportingElectrolyte?: SupportingElectrolytePlanOption;

  /** Optional average terminal cell voltage U_cell in Volts (> 0) for power & kWh estimates. */
  readonly averageCellVoltageV?: number;

  // Optional post-run isolated yield evaluation fields:
  readonly substrateEquivalentsPerProduct?: number;
  readonly productMolarMassGPerMol?: number;
  readonly isolatedYieldPercent?: number;
  readonly isolatedProductMmol?: number;
  readonly isolatedProductMol?: number;
  readonly isolatedProductMassMg?: number;
  readonly isolatedProductMassG?: number;
  /** Optional actual passed charge in C if post-run termination differed from planned charge. */
  readonly actualPassedChargeCoulombs?: number;
  /** Optional actual run duration in min if post-run termination differed from planned duration. */
  readonly actualDurationMin?: number;
}

export interface ElectrosynthesisPlanResult {
  readonly substrateMol: number;
  readonly substrateMmol: number;
  readonly reactionVolumeMl: number | null;
  readonly substrateConcentrationM: number | null;
  readonly electronsPerMolecule: number;
  readonly theoreticalChargeCoulombs: number;
  readonly theoreticalChargeMah: number;
  readonly theoreticalElectronMmol: number;
  readonly chargeEquivalentsFPerMol: number;
  readonly chargeExcessRatio: number;
  readonly chargeExcessPercent: number;
  readonly chargeRegime: ChargeEquivalentRegime;
  readonly appliedChargeCoulombs: number;
  readonly appliedChargeMah: number;
  readonly appliedElectronMmol: number;
  readonly appliedCurrentMa: number;
  readonly appliedCurrentAmp: number;
  readonly durationSec: number;
  readonly durationMin: number;
  readonly durationHours: number;
  readonly formattedDuration: string;
  readonly electrodeAreaCm2: number | null;
  readonly currentDensityMaPerCm2: number | null;
  readonly counterElectrodeAreaCm2: number | null;
  readonly counterCurrentDensityMaPerCm2: number | null;
  readonly currentDensityRegime: CurrentDensityRegime | null;
  readonly supportingElectrolyte: SupportingElectrolyteResult | null;
  readonly energetics: ElectrosynthesisEnergeticsSummary | null;
  readonly postRunEfficiency: YieldAndFaradaicEfficiencyResult | null;
  readonly spaceTimeYieldGPerLPerHour: number | null;
  readonly warnings: ReadonlyArray<string>;
}

export function formatElectrolysisDuration(durationSec: number): string {
  if (!Number.isFinite(durationSec) || durationSec < 0) {
    throw new Error("durationSec must be a finite non-negative number.");
  }
  const roundedSec = Math.round(durationSec);
  const hours = Math.floor(roundedSec / 3600);
  const minutes = Math.floor((roundedSec % 3600) / 60);
  const seconds = roundedSec % 60;

  if (hours > 0) {
    return `${hours} h ${minutes} min ${seconds} s`;
  }
  if (minutes > 0) {
    return `${minutes} min ${seconds} s`;
  }
  return `${seconds} s`;
}

export function planElectrosynthesisFaraday(
  input: ElectrosynthesisPlanInput,
): ElectrosynthesisPlanResult {
  const substrateMol = resolveSubstrateMol(input);
  const substrateMmol = substrateMol * 1000;

  const { electronsPerMolecule } = input;
  if (!Number.isFinite(electronsPerMolecule) || electronsPerMolecule <= 0) {
    throw new Error("electronsPerMolecule must be a finite positive number.");
  }

  const chargeEquivalentsFPerMol =
    input.chargeEquivalentsFPerMol ?? electronsPerMolecule;
  if (
    !Number.isFinite(chargeEquivalentsFPerMol) ||
    chargeEquivalentsFPerMol <= 0
  ) {
    throw new Error("chargeEquivalentsFPerMol must be a finite positive number.");
  }

  if (
    input.appliedCurrentMa !== undefined &&
    input.targetDurationMin !== undefined
  ) {
    throw new Error(
      "Specify either appliedCurrentMa or targetDurationMin, not both simultaneously.",
    );
  }
  if (
    input.appliedCurrentMa === undefined &&
    input.targetDurationMin === undefined
  ) {
    throw new Error(
      "Either appliedCurrentMa or targetDurationMin must be provided to plan constant-current electrolysis.",
    );
  }

  const theoreticalElectronMol = substrateMol * electronsPerMolecule;
  const theoreticalChargeCoulombs =
    theoreticalElectronMol * FARADAY_CONSTANT_C_PER_MOL;
  const theoreticalChargeMah = theoreticalChargeCoulombs / 3.6;
  const theoreticalElectronMmol = theoreticalElectronMol * 1000;

  const appliedElectronMol = substrateMol * chargeEquivalentsFPerMol;
  const appliedChargeCoulombs =
    appliedElectronMol * FARADAY_CONSTANT_C_PER_MOL;
  const appliedChargeMah = appliedChargeCoulombs / 3.6;
  const appliedElectronMmol = appliedElectronMol * 1000;

  const chargeExcessRatio = chargeEquivalentsFPerMol / electronsPerMolecule;
  const chargeExcessPercent = (chargeExcessRatio - 1) * 100;
  const chargeRegime: ChargeEquivalentRegime =
    Math.abs(chargeExcessRatio - 1) <= 1e-9
      ? "stoichiometric"
      : chargeExcessRatio < 1
        ? "substoichiometric_catalytic"
        : "superstoichiometric_excess";

  let appliedCurrentMa: number;
  let durationSec: number;

  if (input.appliedCurrentMa !== undefined) {
    if (!Number.isFinite(input.appliedCurrentMa) || input.appliedCurrentMa <= 0) {
      throw new Error("appliedCurrentMa must be a finite positive number.");
    }
    appliedCurrentMa = input.appliedCurrentMa;
    durationSec = appliedChargeCoulombs / (appliedCurrentMa * 1e-3);
  } else {
    const targetDurationMin = input.targetDurationMin as number;
    if (!Number.isFinite(targetDurationMin) || targetDurationMin <= 0) {
      throw new Error("targetDurationMin must be a finite positive number.");
    }
    durationSec = targetDurationMin * 60;
    appliedCurrentMa = (appliedChargeCoulombs / durationSec) * 1000;
  }

  const appliedCurrentAmp = appliedCurrentMa * 1e-3;
  const durationMin = durationSec / 60;
  const durationHours = durationSec / 3600;
  const formattedDuration = formatElectrolysisDuration(durationSec);

  const warnings: string[] = [];
  if (chargeRegime === "substoichiometric_catalytic") {
    warnings.push(
      `SUBSTOICHIOMETRIC CHARGE: Planned charge (${chargeEquivalentsFPerMol.toFixed(3)} F/mol) is below stoichiometric ${electronsPerMolecule.toFixed(3)} F/mol; full conversion requires a radical-chain or electro-catalytic initiation mechanism.`,
    );
  } else if (chargeExcessRatio > 2.5) {
    warnings.push(
      `LARGE CHARGE EXCESS: Planned charge (${chargeEquivalentsFPerMol.toFixed(2)} F/mol) exceeds 2.5x theoretical stoichiometry (${electronsPerMolecule} F/mol); monitor for product over-oxidation or over-reduction.`,
    );
  }

  // Electrode area & current density j (mA/cm^2)
  let electrodeAreaCm2: number | null = null;
  if (input.electrodeAreaCm2 !== undefined) {
    if (!Number.isFinite(input.electrodeAreaCm2) || input.electrodeAreaCm2 <= 0) {
      throw new Error("electrodeAreaCm2 must be a finite positive number.");
    }
    electrodeAreaCm2 = input.electrodeAreaCm2;
  } else if (input.electrodeGeometry !== undefined) {
    electrodeAreaCm2 = computeImmersedElectrodeAreaCm2(input.electrodeGeometry);
  }

  const currentDensityMaPerCm2 =
    electrodeAreaCm2 !== null ? appliedCurrentMa / electrodeAreaCm2 : null;
  const currentDensityRegime =
    currentDensityMaPerCm2 !== null
      ? classifyCurrentDensityRegime(currentDensityMaPerCm2)
      : null;

  if (currentDensityMaPerCm2 !== null && currentDensityRegime !== null) {
    if (currentDensityRegime === "extreme_overdrive") {
      warnings.push(
        `EXTREME CURRENT DENSITY (${currentDensityMaPerCm2.toFixed(1)} mA/cm^2 > 100 mA/cm^2): High risk of solvent breakdown, severe Joule heating, and electrode fouling on planar electrodes; consider 3D porous RVC/foam electrodes or flow-cell scale-up.`,
      );
    } else if (currentDensityRegime === "high_intensity") {
      warnings.push(
        `HIGH CURRENT DENSITY (${currentDensityMaPerCm2.toFixed(1)} mA/cm^2): Verify vigorous stirring / flow mass transport and temperature control to prevent mass-transfer starvation.`,
      );
    }
  }

  let counterElectrodeAreaCm2: number | null = null;
  let counterCurrentDensityMaPerCm2: number | null = null;
  if (input.counterElectrodeAreaCm2 !== undefined) {
    if (
      !Number.isFinite(input.counterElectrodeAreaCm2) ||
      input.counterElectrodeAreaCm2 <= 0
    ) {
      throw new Error("counterElectrodeAreaCm2 must be a finite positive number.");
    }
    counterElectrodeAreaCm2 = input.counterElectrodeAreaCm2;
    counterCurrentDensityMaPerCm2 = appliedCurrentMa / counterElectrodeAreaCm2;
  }

  // Reaction volume & supporting electrolyte
  let reactionVolumeMl: number | null = null;
  if (input.reactionVolumeMl !== undefined) {
    if (!Number.isFinite(input.reactionVolumeMl) || input.reactionVolumeMl <= 0) {
      throw new Error("reactionVolumeMl must be a finite positive number.");
    }
    reactionVolumeMl = input.reactionVolumeMl;
  }

  const substrateConcentrationM =
    reactionVolumeMl !== null ? substrateMmol / reactionVolumeMl : null;

  let supportingElectrolyteResult: SupportingElectrolyteResult | null = null;
  if (input.supportingElectrolyte !== undefined) {
    if (reactionVolumeMl === null) {
      throw new Error(
        "reactionVolumeMl is required when supportingElectrolyte is specified.",
      );
    }
    supportingElectrolyteResult = computeSupportingElectrolyte({
      electrolyte: input.supportingElectrolyte.electrolyte,
      reactionVolumeMl,
      concentrationM: input.supportingElectrolyte.concentrationM,
      purityFraction: input.supportingElectrolyte.purityFraction,
      purityPercent: input.supportingElectrolyte.purityPercent,
      substrateMmol,
    });
    for (const w of supportingElectrolyteResult.warnings) {
      warnings.push(w);
    }
  }

  // Post-run isolated yield & Faradaic efficiency (when any isolated product field is supplied)
  const hasIsolatedProductInput =
    input.isolatedYieldPercent !== undefined ||
    input.isolatedProductMmol !== undefined ||
    input.isolatedProductMol !== undefined ||
    input.isolatedProductMassMg !== undefined ||
    input.isolatedProductMassG !== undefined;

  let postRunEfficiency: YieldAndFaradaicEfficiencyResult | null = null;
  if (hasIsolatedProductInput) {
    const actualChargeCoulombs =
      input.actualPassedChargeCoulombs !== undefined
        ? input.actualPassedChargeCoulombs
        : input.actualDurationMin !== undefined
          ? appliedCurrentAmp * (input.actualDurationMin * 60)
          : appliedChargeCoulombs;

    postRunEfficiency = computeElectrosynthesisYieldAndFaradaicEfficiency({
      substrateMol,
      electronsPerMolecule,
      substrateEquivalentsPerProduct: input.substrateEquivalentsPerProduct,
      productMolarMassGPerMol: input.productMolarMassGPerMol,
      isolatedYieldPercent: input.isolatedYieldPercent,
      isolatedProductMmol: input.isolatedProductMmol,
      isolatedProductMol: input.isolatedProductMol,
      isolatedProductMassMg: input.isolatedProductMassMg,
      isolatedProductMassG: input.isolatedProductMassG,
      passedChargeCoulombs: actualChargeCoulombs,
    });

    if (postRunEfficiency.exceedsSinglePassFaradaicLimit) {
      warnings.push(
        `APPARENT FE > 100% (${postRunEfficiency.faradaicEfficiencyPercent.toFixed(1)}%): Isolated product exceeds single-pass Faradaic stoichiometry, indicating electro-initiated radical-chain propagation (turnover ~ ${(postRunEfficiency.faradaicEfficiencyFraction).toFixed(2)} mol e- eq^-1) or non-Faradaic background conversion.`,
      );
    }
  }

  // Cell energetics (when averageCellVoltageV is provided)
  let energetics: ElectrosynthesisEnergeticsSummary | null = null;
  if (input.averageCellVoltageV !== undefined) {
    if (
      !Number.isFinite(input.averageCellVoltageV) ||
      input.averageCellVoltageV <= 0
    ) {
      throw new Error("averageCellVoltageV must be a finite positive number.");
    }
    const effectiveChargeC =
      postRunEfficiency !== null
        ? postRunEfficiency.passedChargeCoulombs
        : appliedChargeCoulombs;
    const cellPowerMw = appliedCurrentMa * input.averageCellVoltageV;
    const totalEnergyJoules = effectiveChargeC * input.averageCellVoltageV;
    const totalEnergyWh = totalEnergyJoules / 3600;
    const totalEnergyKwh = totalEnergyWh / 1000;

    const specificEnergyKwhPerMolProduct =
      postRunEfficiency !== null && postRunEfficiency.isolatedProductMol > 0
        ? totalEnergyKwh / postRunEfficiency.isolatedProductMol
        : null;
    const specificEnergyKwhPerKgProduct =
      postRunEfficiency !== null &&
      postRunEfficiency.isolatedProductMassG !== null &&
      postRunEfficiency.isolatedProductMassG > 0
        ? totalEnergyKwh / (postRunEfficiency.isolatedProductMassG * 1e-3)
        : null;

    energetics = {
      averageCellVoltageV: input.averageCellVoltageV,
      cellPowerMw,
      totalEnergyJoules,
      totalEnergyWh,
      specificEnergyKwhPerMolProduct,
      specificEnergyKwhPerKgProduct,
    };
  }

  // Space-time yield (g L^-1 h^-1) when reaction volume, product mass, and duration are known
  const effectiveDurationHours =
    input.actualDurationMin !== undefined
      ? input.actualDurationMin / 60
      : durationHours;
  if (
    input.actualDurationMin !== undefined &&
    (!Number.isFinite(input.actualDurationMin) || input.actualDurationMin <= 0)
  ) {
    throw new Error("actualDurationMin must be a finite positive number.");
  }

  const spaceTimeYieldGPerLPerHour =
    postRunEfficiency !== null &&
    postRunEfficiency.isolatedProductMassG !== null &&
    reactionVolumeMl !== null &&
    effectiveDurationHours > 0
      ? postRunEfficiency.isolatedProductMassG /
        ((reactionVolumeMl * 1e-3) * effectiveDurationHours)
      : null;

  return {
    substrateMol,
    substrateMmol,
    reactionVolumeMl,
    substrateConcentrationM,
    electronsPerMolecule,
    theoreticalChargeCoulombs,
    theoreticalChargeMah,
    theoreticalElectronMmol,
    chargeEquivalentsFPerMol,
    chargeExcessRatio,
    chargeExcessPercent,
    chargeRegime,
    appliedChargeCoulombs,
    appliedChargeMah,
    appliedElectronMmol,
    appliedCurrentMa,
    appliedCurrentAmp,
    durationSec,
    durationMin,
    durationHours,
    formattedDuration,
    electrodeAreaCm2,
    currentDensityMaPerCm2,
    counterElectrodeAreaCm2,
    counterCurrentDensityMaPerCm2,
    currentDensityRegime,
    supportingElectrolyte: supportingElectrolyteResult,
    energetics,
    postRunEfficiency,
    spaceTimeYieldGPerLPerHour,
    warnings,
  };
}

// ============================================================================
// 5. Preparative Constant-Current-Density (`j = const`) Scale-Up Planner
// ============================================================================

export interface ScaleElectrosynthesisInput {
  /** Optimized discovery-scale reference protocol (must include electrode area / current density). */
  readonly reference: ElectrosynthesisPlanInput | ElectrosynthesisPlanResult;
  /** Target preparative scale in mmol of limiting substrate (> 0). */
  readonly targetSubstrateMmol: number;
  /**
   * Optional working electrode active area of the scale-up reactor in cm^2 (> 0).
   * - If provided: preserves `j_ref` by setting `I_scaled = j_ref * targetElectrodeAreaCm2`.
   * - If `maxDurationMin` is provided instead: solves minimum required `electrodeAreaCm2` at `j_ref`.
   * - If neither is provided: scales electrode area proportionally (`A_scaled = A_ref * scaleFactor`)
   *   so both `j_ref` and `t_min` remain invariant (numbering-up / flow-stack scaling).
   */
  readonly targetElectrodeAreaCm2?: number;
  /**
   * Optional maximum allowable electrolysis duration in minutes (> 0) at preserved `j_ref`;
   * computes the minimum required working electrode area `cm^2`.
   */
  readonly maxDurationMin?: number;
  /** Optional supporting electrolyte recipe override for the scaled batch. */
  readonly supportingElectrolyte?: SupportingElectrolytePlanOption;
}

export interface ScaleElectrosynthesisResult {
  readonly scaleFactor: number;
  readonly preservedCurrentDensityMaPerCm2: number;
  readonly scalingStrategy:
    | "fixed_target_electrode_area"
    | "duration_constrained_electrode_sizing"
    | "proportional_area_numbering_up";
  readonly referencePlan: ElectrosynthesisPlanResult;
  readonly scaledPlan: ElectrosynthesisPlanResult;
}

function isPlanResult(
  ref: ElectrosynthesisPlanInput | ElectrosynthesisPlanResult,
): ref is ElectrosynthesisPlanResult {
  return (
    "theoreticalChargeCoulombs" in ref &&
    "appliedChargeCoulombs" in ref &&
    "durationMin" in ref
  );
}

export function scaleElectrosynthesisPlan(
  input: ScaleElectrosynthesisInput,
): ScaleElectrosynthesisResult {
  const {
    reference,
    targetSubstrateMmol,
    targetElectrodeAreaCm2,
    maxDurationMin,
  } = input;

  if (!Number.isFinite(targetSubstrateMmol) || targetSubstrateMmol <= 0) {
    throw new Error("targetSubstrateMmol must be a finite positive number.");
  }
  if (
    targetElectrodeAreaCm2 !== undefined &&
    maxDurationMin !== undefined
  ) {
    throw new Error(
      "Specify either targetElectrodeAreaCm2 or maxDurationMin for constant-current-density scale-up, not both.",
    );
  }

  const referencePlan = isPlanResult(reference)
    ? reference
    : planElectrosynthesisFaraday(reference);

  if (
    referencePlan.electrodeAreaCm2 === null ||
    referencePlan.currentDensityMaPerCm2 === null
  ) {
    throw new Error(
      "Reference electrosynthesis plan must define working electrodeAreaCm2 (or electrodeGeometry) to preserve current density j during scale-up.",
    );
  }

  const scaleFactor = targetSubstrateMmol / referencePlan.substrateMmol;
  const preservedJ = referencePlan.currentDensityMaPerCm2;

  let resolvedElectrodeAreaCm2: number;
  let scalingStrategy: ScaleElectrosynthesisResult["scalingStrategy"];

  if (targetElectrodeAreaCm2 !== undefined) {
    if (
      !Number.isFinite(targetElectrodeAreaCm2) ||
      targetElectrodeAreaCm2 <= 0
    ) {
      throw new Error("targetElectrodeAreaCm2 must be a finite positive number.");
    }
    resolvedElectrodeAreaCm2 = targetElectrodeAreaCm2;
    scalingStrategy = "fixed_target_electrode_area";
  } else if (maxDurationMin !== undefined) {
    if (!Number.isFinite(maxDurationMin) || maxDurationMin <= 0) {
      throw new Error("maxDurationMin must be a finite positive number.");
    }
    const scaledAppliedChargeC =
      (targetSubstrateMmol * 1e-3) *
      referencePlan.chargeEquivalentsFPerMol *
      FARADAY_CONSTANT_C_PER_MOL;
    const requiredCurrentMa =
      (scaledAppliedChargeC / (maxDurationMin * 60)) * 1000;
    resolvedElectrodeAreaCm2 = requiredCurrentMa / preservedJ;
    scalingStrategy = "duration_constrained_electrode_sizing";
  } else {
    resolvedElectrodeAreaCm2 = referencePlan.electrodeAreaCm2 * scaleFactor;
    scalingStrategy = "proportional_area_numbering_up";
  }

  const scaledCurrentMa = preservedJ * resolvedElectrodeAreaCm2;
  const scaledVolumeMl =
    referencePlan.reactionVolumeMl !== null
      ? referencePlan.reactionVolumeMl * scaleFactor
      : undefined;

  const inheritedElectrolyte: SupportingElectrolytePlanOption | undefined =
    input.supportingElectrolyte ??
    (referencePlan.supportingElectrolyte !== null
      ? {
          electrolyte:
            referencePlan.supportingElectrolyte.electrolyte.id === "custom"
              ? {
                  name: referencePlan.supportingElectrolyte.electrolyte.name,
                  molarMassGPerMol:
                    referencePlan.supportingElectrolyte.electrolyte
                      .molarMassGPerMol,
                  formula:
                    referencePlan.supportingElectrolyte.electrolyte.formula ??
                    undefined,
                  isRedoxActiveMediator:
                    referencePlan.supportingElectrolyte.electrolyte
                      .isRedoxActiveMediator,
                  hasPerchlorateHazard:
                    referencePlan.supportingElectrolyte.electrolyte
                      .hasPerchlorateHazard,
                }
              : referencePlan.supportingElectrolyte.electrolyte.id,
          concentrationM: referencePlan.supportingElectrolyte.concentrationM,
          purityFraction: referencePlan.supportingElectrolyte.purityFraction,
        }
      : undefined);

  const scaledPlan = planElectrosynthesisFaraday({
    substrateMmol: targetSubstrateMmol,
    electronsPerMolecule: referencePlan.electronsPerMolecule,
    chargeEquivalentsFPerMol: referencePlan.chargeEquivalentsFPerMol,
    appliedCurrentMa: scaledCurrentMa,
    electrodeAreaCm2: resolvedElectrodeAreaCm2,
    reactionVolumeMl: scaledVolumeMl,
    supportingElectrolyte: inheritedElectrolyte,
    averageCellVoltageV: referencePlan.energetics?.averageCellVoltageV,
  });

  return {
    scaleFactor,
    preservedCurrentDensityMaPerCm2: preservedJ,
    scalingStrategy,
    referencePlan,
    scaledPlan,
  };
}
