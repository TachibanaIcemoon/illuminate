/**
 * ESI / EI Mass-Spectrometry Pairwise Adduct & Neutral-Loss Difference Network
 *
 * Pure deterministic mass-spectrometry relational difference network engine:
 * - Embeds authoritative IUPAC / AME2020 monoisotopic atomic masses & electron rest mass.
 * - Scans measured peak lists `(mz, intensity)` within `toleranceDa` / `tolerancePpm`
 *   across 54 canonical ESI/MS2 & EI neutral losses (`H2O`, `NH3`, `CO`, `C2H4`, `CO2`,
 *   `HCOOH`, `AcOH`, `SO3`, `HCl`, `HBr`, `Boc 100.0524`, `hexose 162.0528`, etc.).
 * - Reconstructs multi-step sequential neutral-loss fragmentation cascades (DAG paths).
 * - Evaluates pairwise ESI adduct difference equations (`[M+H]+` <-> `[M+Na]+` /
 *   `[M+K]+` / `[M+NH4]+` / `[2M+Na]+`, `[M+2H]2+`, negative ESI `[M-H]-` <-> `[M+Cl]-` /
 *   `[M+HCOO]-` / `[M+AcO]-` / `[2M-H]-`, and EI `[M]+.`), clustering consistent
 *   adduct subnetworks to infer and rank neutral candidate molecular masses `M`.
 */

export const ELECTRON_MASS_DA = 0.000548579909;

/**
 * Authoritative IUPAC CIAAW / AME2020 monoisotopic principal isotope masses (Da, 12C = 12).
 */
export const MONOISOTOPIC_ELEMENT_MASSES: Readonly<Record<string, number>> = {
  H: 1.00782503223,
  D: 2.01410177812,
  Li: 7.0160034366,
  B: 11.00930536,
  C: 12.0,
  N: 14.00307400443,
  O: 15.99491461957,
  F: 18.99840316273,
  Na: 22.989769282,
  Mg: 23.985041697,
  Al: 26.98153853,
  Si: 27.97692653465,
  P: 30.97376199842,
  S: 31.9720711744,
  Cl: 34.968852682,
  K: 38.9637064864,
  Ca: 39.962590863,
  Fe: 55.93493633,
  Cu: 62.92959772,
  Zn: 63.92914201,
  Se: 79.9165218,
  Br: 78.9183376,
  Ag: 106.9050916,
  I: 126.9044719,
  Cs: 132.905451961,
};

export const PROTON_MASS_DA =
  MONOISOTOPIC_ELEMENT_MASSES.H! - ELECTRON_MASS_DA;

export const CARBON13_CARBON12_MASS_DIFF_DA = 1.00335483507;
export const DEFAULT_MS_TOLERANCE_DA = 0.005;
export const DEFAULT_MS_TOLERANCE_PPM = 10.0;
export const HRMS_JOURNAL_5PPM_LIMIT = 5.0;

/**
 * Parses a neutral chemical formula (supporting nested parentheses such as `C5H8O2`
 * or `(CH3)3COCO`) and returns its exact monoisotopic mass in Daltons.
 */
export function computeExactMonoisotopicMass(formula: string): number {
  const trimmed = formula.replace(/\s+/g, "");
  if (!trimmed) {
    throw new Error("Chemical formula cannot be empty.");
  }

  const stack: Array<Record<string, number>> = [Object.create(null) as Record<string, number>];
  let idx = 0;

  while (idx < trimmed.length) {
    const ch = trimmed[idx]!;
    if (ch === "(") {
      stack.push(Object.create(null) as Record<string, number>);
      idx += 1;
      continue;
    }
    if (ch === ")") {
      if (stack.length <= 1) {
        throw new Error(`Unmatched closing parenthesis in formula "${formula}".`);
      }
      idx += 1;
      let numStr = "";
      while (idx < trimmed.length && /\d/.test(trimmed[idx]!)) {
        numStr += trimmed[idx]!;
        idx += 1;
      }
      const mult = numStr ? Number(numStr) : 1;
      const group = stack.pop()!;
      if (Object.keys(group).length === 0) {
        throw new Error(`Empty parenthetical group in formula "${formula}".`);
      }
      const parent = stack[stack.length - 1]!;
      for (const [el, cnt] of Object.entries(group)) {
        parent[el] = (parent[el] ?? 0) + cnt * mult;
      }
      continue;
    }

    if (!/[A-Z]/.test(ch)) {
      throw new Error(`Unexpected character "${ch}" in formula "${formula}".`);
    }

    let symbol = ch;
    idx += 1;
    while (idx < trimmed.length && /[a-z]/.test(trimmed[idx]!)) {
      symbol += trimmed[idx]!;
      idx += 1;
    }

    if (!(symbol in MONOISOTOPIC_ELEMENT_MASSES)) {
      throw new Error(`Unsupported element "${symbol}" in formula "${formula}".`);
    }

    let countStr = "";
    while (idx < trimmed.length && /\d/.test(trimmed[idx]!)) {
      countStr += trimmed[idx]!;
      idx += 1;
    }
    const count = countStr ? Number(countStr) : 1;
    if (!Number.isInteger(count) || count <= 0) {
      throw new Error(`Invalid stoichiometry "${countStr}" for "${symbol}" in "${formula}".`);
    }
    const top = stack[stack.length - 1]!;
    top[symbol] = (top[symbol] ?? 0) + count;
  }

  if (stack.length !== 1) {
    throw new Error(`Unclosed parenthesis in formula "${formula}".`);
  }

  let totalMass = 0;
  for (const [el, count] of Object.entries(stack[0]!)) {
    totalMass += MONOISOTOPIC_ELEMENT_MASSES[el]! * count;
  }
  return totalMass;
}

export type NeutralLossCategory =
  | "small_neutral"
  | "radical_cleavage"
  | "carbonyl_carboxyl"
  | "nitrogenous"
  | "halogen_acid"
  | "sulfur_phosphorus"
  | "protecting_group"
  | "glycan_conjugate";

export type ElectronParity = "even" | "radical";

export interface NeutralLossDefinition {
  /** Canonical short identifier (e.g. "H2O", "Boc", "hexose"). */
  readonly id: string;
  /** Descriptive chemical name / structural origin. */
  readonly name: string;
  /** Molecular formula of the lost neutral or radical fragment. */
  readonly formula: string;
  /** Exact IUPAC monoisotopic mass of the lost species in Daltons. */
  readonly exactMassDa: number;
  /** Functional / mechanistic class. */
  readonly category: NeutralLossCategory;
  /** Even-electron neutral vs odd-electron radical loss. */
  readonly electronParity: ElectronParity;
  /** Brief diagnostic interpretation note. */
  readonly diagnosticNote: string;
}

function defineLoss(
  id: string,
  name: string,
  formula: string,
  category: NeutralLossCategory,
  electronParity: ElectronParity,
  diagnosticNote: string,
): NeutralLossDefinition {
  return {
    id,
    name,
    formula,
    exactMassDa: computeExactMonoisotopicMass(formula),
    category,
    electronParity,
    diagnosticNote,
  };
}

/**
 * 54 canonical ESI-MS/MS and EI-MS neutral & radical losses with exact IUPAC masses.
 */
export const CANONICAL_NEUTRAL_LOSSES: ReadonlyArray<NeutralLossDefinition> = [
  defineLoss("H", "Hydrogen radical", "H", "radical_cleavage", "radical", "Homolytic H• loss (aldehydes, benzylic/allylic EI)"),
  defineLoss("H2", "Molecular hydrogen", "H2", "small_neutral", "even", "1,2-Dehydrogenation / aromatization"),
  defineLoss("CH3", "Methyl radical", "CH3", "radical_cleavage", "radical", "Homolytic •CH3 cleavage (methoxyaryl, N-methyl, EI)"),
  defineLoss("O", "Atomic oxygen", "O", "small_neutral", "even", "N-oxide, sulfoxide, or epoxide deoxygenation"),
  defineLoss("CH4", "Methane", "CH4", "small_neutral", "even", "Concerted methyl + H alkane elimination"),
  defineLoss("OH", "Hydroxyl radical", "HO", "radical_cleavage", "radical", "Carboxylic acid / oxime / ortho-nitro •OH cleavage"),
  defineLoss("NH3", "Ammonia", "NH3", "nitrogenous", "even", "Primary amine, carboxamide, or [M+NH4]+ deamination"),
  defineLoss("H2O", "Water", "H2O", "small_neutral", "even", "Alcohol, carboxylic acid, or polyol dehydration"),
  defineLoss("HF", "Hydrogen fluoride", "HF", "halogen_acid", "even", "Organofluorine HF β-elimination"),
  defineLoss("C2H2", "Ethyne (acetylene)", "C2H2", "small_neutral", "even", "Aromatic ring retro-cleavage"),
  defineLoss("HCN", "Hydrogen cyanide", "CHN", "nitrogenous", "even", "Nitrile, aniline, or N-heterocycle ring contraction"),
  defineLoss("CO", "Carbon monoxide", "CO", "carbonyl_carboxyl", "even", "Acylium, phenol, quinone, or cyclic ketone decarbonylation"),
  defineLoss("N2", "Dinitrogen", "N2", "nitrogenous", "even", "Azide, diazo, triazole, or tetrazole N2 extrusion"),
  defineLoss("C2H4", "Ethene (ethylene)", "C2H4", "small_neutral", "even", "Ethyl ester McLafferty or cyclohexene retro-Diels-Alder"),
  defineLoss("CHO", "Formyl radical", "CHO", "radical_cleavage", "radical", "Aromatic aldehyde / phenol •CHO loss"),
  defineLoss("CH2NH", "Methanimine", "CH3N", "nitrogenous", "even", "N-methylamine / alkaloid imine elimination"),
  defineLoss("C2H5", "Ethyl radical", "C2H5", "radical_cleavage", "radical", "Alkyl chain α-cleavage •C2H5 loss"),
  defineLoss("NO", "Nitric oxide radical", "NO", "radical_cleavage", "radical", "Nitroaromatic nitro-to-nitrite rearrangement •NO loss"),
  defineLoss("CH2O", "Formaldehyde", "CH2O", "carbonyl_carboxyl", "even", "Hydroxymethyl or aryl-OCH3 formaldehyde extrusion"),
  defineLoss("C2H6", "Ethane", "C2H6", "small_neutral", "even", "Gem-dimethyl / ethyl + H elimination"),
  defineLoss("CH3O", "Methoxy radical", "CH3O", "radical_cleavage", "radical", "Methyl ester α-cleavage •OCH3 loss"),
  defineLoss("CH3NH2", "Methylamine", "CH5N", "nitrogenous", "even", "Secondary N-methylamine elimination"),
  defineLoss("CH3OH", "Methanol", "CH4O", "small_neutral", "even", "Methyl ester or methyl ether methanol loss"),
  defineLoss("H2S", "Hydrogen sulfide", "H2S", "sulfur_phosphorus", "even", "Thiol / cysteine H2S elimination"),
  defineLoss("HCl", "Hydrogen chloride", "HCl", "halogen_acid", "even", "Organochloride dehydrochlorination (H35Cl)"),
  defineLoss("C2H2O", "Ketene", "C2H2O", "carbonyl_carboxyl", "even", "O-Acetyl or N-acetyl deacetylation"),
  defineLoss("C3H6", "Propene", "C3H6", "small_neutral", "even", "Propyl / isopropyl McLafferty elimination"),
  defineLoss("HNCO", "Isocyanic acid", "CHNO", "nitrogenous", "even", "Carbamate, urea, or uracil retro-cleavage"),
  defineLoss("CO2", "Carbon dioxide", "CO2", "carbonyl_carboxyl", "even", "Carboxylic acid, lactone, or ester decarboxylation"),
  defineLoss("C2H4O", "Acetaldehyde", "C2H4O", "carbonyl_carboxyl", "even", "Ethylene glycol / threonine side-chain loss"),
  defineLoss("HCONH2", "Formamide", "CH3NO", "nitrogenous", "even", "Primary carboxamide elimination"),
  defineLoss("NO2", "Nitrogen dioxide radical", "NO2", "radical_cleavage", "radical", "Nitro group homolytic •NO2 cleavage"),
  defineLoss("HCOOH", "Formic acid", "CH2O2", "carbonyl_carboxyl", "even", "Carboxylic acid H2O+CO loss or formate elimination"),
  defineLoss("C2H5OH", "Ethanol", "C2H6O", "small_neutral", "even", "Ethyl ester or ethyl ether ethanol loss"),
  defineLoss("CH3SH", "Methanethiol", "CH4S", "sulfur_phosphorus", "even", "Thioether / methionine CH3SH side-chain loss"),
  defineLoss("C4H8", "Isobutene", "C4H8", "protecting_group", "even", "tert-Butyl ester/ether or first-stage Boc cleavage"),
  defineLoss("AcOH", "Acetic acid", "C2H4O2", "carbonyl_carboxyl", "even", "O-Acetate ester β-elimination (CH3COOH)"),
  defineLoss("SO2", "Sulfur dioxide", "SO2", "sulfur_phosphorus", "even", "Sulfone or sulfonamide SO2 extrusion"),
  defineLoss("CH3SOH", "Methanesulfenic acid", "CH4OS", "sulfur_phosphorus", "even", "Oxidized methionine Met(O) diagnostic loss"),
  defineLoss("HBr", "Hydrogen bromide", "HBr", "halogen_acid", "even", "Organobromide dehydrobromination (H79Br)"),
  defineLoss("SO3", "Sulfur trioxide", "SO3", "sulfur_phosphorus", "even", "O/N-Sulfate ester or sulfopeptide desulfation"),
  defineLoss("HPO3", "Metaphosphoric acid", "HPO3", "sulfur_phosphorus", "even", "Phosphate ester / phosphotyrosine dephosphorylation"),
  defineLoss("H2SO4", "Sulfuric acid", "H2SO4", "sulfur_phosphorus", "even", "Alkyl sulfate H2SO4 β-elimination"),
  defineLoss("H3PO4", "Phosphoric acid", "H3PO4", "sulfur_phosphorus", "even", "Phosphoserine / phosphothreonine H3PO4 β-elimination"),
  defineLoss("Boc", "Boc (isobutene + CO2)", "C5H8O2", "protecting_group", "even", "N-Boc carbamate concerted/stepwise C4H8 + CO2 loss (100.0524 Da)"),
  defineLoss("TFA", "Trifluoroacetic acid", "C2HF3O2", "protecting_group", "even", "Trifluoroacetate ion-pair or N-TFA loss"),
  defineLoss("HI", "Hydrogen iodide", "HI", "halogen_acid", "even", "Organoiodide dehydroiodination"),
  defineLoss("pyroGlu", "Pyroglutamic acid", "C5H7NO3", "glycan_conjugate", "even", "Phase II glutathione (GSH) conjugate diagnostic 129.0426 Da loss"),
  defineLoss("pentose", "Anhydropentose", "C5H8O4", "glycan_conjugate", "even", "O-Pentoside (xylose/arabinose/ribose) deglycosylation"),
  defineLoss("deoxyhexose", "Anhydrodeoxyhexose", "C6H10O4", "glycan_conjugate", "even", "O-Deoxyhexoside (rhamnose/fucose) deglycosylation"),
  defineLoss("hexose", "Anhydrohexose", "C6H10O5", "glycan_conjugate", "even", "O/N-Hexoside (glucose/galactose/mannose) deglycosylation (162.0528 Da)"),
  defineLoss("glucuronide", "Anhydroglucuronic acid", "C6H8O6", "glycan_conjugate", "even", "Phase II O/N-glucuronide metabolite cleavage"),
  defineLoss("Fmoc", "Fmoc (dibenzofulvene + CO2)", "C15H10O2", "protecting_group", "even", "N-Fmoc carbamate loss of C14H10 + CO2"),
  defineLoss("GSH", "Glutathione", "C10H17N3O6S", "glycan_conjugate", "even", "Intact reduced glutathione conjugate elimination"),
];

export const NEUTRAL_LOSS_BY_ID: Readonly<Record<string, NeutralLossDefinition>> =
  Object.fromEntries(CANONICAL_NEUTRAL_LOSSES.map((entry) => [entry.id, entry]));

export type AdductPolarity = "positive" | "negative";

export type AdductSymbol =
  | "[M+H]+"
  | "[M+NH4]+"
  | "[M+Na]+"
  | "[M+K]+"
  | "[M+CH3OH+H]+"
  | "[M+ACN+H]+"
  | "[2M+H]+"
  | "[2M+NH4]+"
  | "[2M+Na]+"
  | "[2M+K]+"
  | "[M+2H]2+"
  | "[M+H+Na]2+"
  | "[M+2Na]2+"
  | "[M+Li]+"
  | "[M+2Na-H]+"
  | "[M+ACN+Na]+"
  | "[M+DMSO+H]+"
  | "[M]+."
  | "[M-H]-"
  | "[M+Cl]-"
  | "[M+HCOO]-"
  | "[M+AcO]-"
  | "[M+Br]-"
  | "[M+TFA-H]-"
  | "[2M-H]-"
  | "[M-2H]2-"
  | "[M]-."
  | "[M+F]-"
  | "[M+Na-2H]-"
  | "[M+K-2H]-";

export interface AdductDefinition {
  /** Adduct notation, e.g. "[M+H]+", "[M+Na]+", "[2M+Na]+". */
  readonly id: AdductSymbol | string;
  /** Charge polarity ("positive" or "negative"). */
  readonly polarity: AdductPolarity;
  /** Number of neutral M molecules in the cluster (1 for [M+H]+, 2 for [2M+Na]+). */
  readonly multimerCount: number;
  /** Absolute integer charge state |q| >= 1. */
  readonly chargeMagnitude: number;
  /** Signed integer charge q (+z or -z). */
  readonly signedCharge: number;
  /**
   * Exact ion mass offset Δm_ion (Da) including electron rest mass correction:
   * `mz = (multimerCount * M + ionMassDeltaDa) / chargeMagnitude`.
   */
  readonly ionMassDeltaDa: number;
  /** Whether included in the primary non-degenerate ESI default scan set. */
  readonly isPrimary: boolean;
  /** Physical prior weight (0..1) for scoring inferred neutral M candidates. */
  readonly priorWeight: number;
  /** Whether this adduct is a canonical molecular / quasi-molecular anchor ([M+H]+, [M-H]-, [M]+.). */
  readonly isAnchor: boolean;
}

function makeAdduct(params: {
  id: AdductSymbol;
  polarity: AdductPolarity;
  multimerCount: number;
  chargeMagnitude: number;
  addedFormula?: string;
  removedFormula?: string;
  isPrimary: boolean;
  priorWeight: number;
  isAnchor?: boolean;
}): AdductDefinition {
  const addedMass = params.addedFormula
    ? computeExactMonoisotopicMass(params.addedFormula)
    : 0;
  const removedMass = params.removedFormula
    ? computeExactMonoisotopicMass(params.removedFormula)
    : 0;
  const signedCharge =
    params.polarity === "positive"
      ? params.chargeMagnitude
      : -params.chargeMagnitude;
  const ionMassDeltaDa =
    addedMass - removedMass - signedCharge * ELECTRON_MASS_DA;

  return {
    id: params.id,
    polarity: params.polarity,
    multimerCount: params.multimerCount,
    chargeMagnitude: params.chargeMagnitude,
    signedCharge,
    ionMassDeltaDa,
    isPrimary: params.isPrimary,
    priorWeight: params.priorWeight,
    isAnchor: params.isAnchor ?? false,
  };
}

/**
 * Exact IUPAC monoisotopic ESI+, ESI-, and EI adduct definitions.
 */
export const CANONICAL_ADDUCT_DEFINITIONS: ReadonlyArray<AdductDefinition> = [
  // Primary Positive ESI adducts
  makeAdduct({
    id: "[M+H]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "H",
    isPrimary: true,
    priorWeight: 1.0,
    isAnchor: true,
  }),
  makeAdduct({
    id: "[M+NH4]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "NH4",
    isPrimary: true,
    priorWeight: 0.86,
  }),
  makeAdduct({
    id: "[M+Na]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "Na",
    isPrimary: true,
    priorWeight: 0.92,
  }),
  makeAdduct({
    id: "[M+K]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "K",
    isPrimary: true,
    priorWeight: 0.82,
  }),
  makeAdduct({
    id: "[M+CH3OH+H]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "CH5O",
    isPrimary: true,
    priorWeight: 0.65,
  }),
  makeAdduct({
    id: "[M+ACN+H]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "C2H4N",
    isPrimary: true,
    priorWeight: 0.68,
  }),
  makeAdduct({
    id: "[2M+H]+",
    polarity: "positive",
    multimerCount: 2,
    chargeMagnitude: 1,
    addedFormula: "H",
    isPrimary: true,
    priorWeight: 0.72,
  }),
  makeAdduct({
    id: "[2M+Na]+",
    polarity: "positive",
    multimerCount: 2,
    chargeMagnitude: 1,
    addedFormula: "Na",
    isPrimary: true,
    priorWeight: 0.78,
  }),
  makeAdduct({
    id: "[M+2H]2+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 2,
    addedFormula: "H2",
    isPrimary: true,
    priorWeight: 0.76,
  }),

  // Extended Positive ESI & EI adducts
  makeAdduct({
    id: "[M]+.",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    isPrimary: false,
    priorWeight: 0.95,
    isAnchor: true,
  }),
  makeAdduct({
    id: "[M+Li]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "Li",
    isPrimary: false,
    priorWeight: 0.6,
  }),
  makeAdduct({
    id: "[M+2Na-H]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "Na2",
    removedFormula: "H",
    isPrimary: false,
    priorWeight: 0.55,
  }),
  makeAdduct({
    id: "[M+ACN+Na]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "C2H3NNa",
    isPrimary: false,
    priorWeight: 0.55,
  }),
  makeAdduct({
    id: "[M+DMSO+H]+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "C2H7OS",
    isPrimary: false,
    priorWeight: 0.52,
  }),
  makeAdduct({
    id: "[2M+NH4]+",
    polarity: "positive",
    multimerCount: 2,
    chargeMagnitude: 1,
    addedFormula: "NH4",
    isPrimary: false,
    priorWeight: 0.62,
  }),
  makeAdduct({
    id: "[2M+K]+",
    polarity: "positive",
    multimerCount: 2,
    chargeMagnitude: 1,
    addedFormula: "K",
    isPrimary: false,
    priorWeight: 0.6,
  }),
  makeAdduct({
    id: "[M+H+Na]2+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 2,
    addedFormula: "HNa",
    isPrimary: false,
    priorWeight: 0.62,
  }),
  makeAdduct({
    id: "[M+2Na]2+",
    polarity: "positive",
    multimerCount: 1,
    chargeMagnitude: 2,
    addedFormula: "Na2",
    isPrimary: false,
    priorWeight: 0.58,
  }),

  // Primary Negative ESI adducts
  makeAdduct({
    id: "[M-H]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    removedFormula: "H",
    isPrimary: true,
    priorWeight: 1.0,
    isAnchor: true,
  }),
  makeAdduct({
    id: "[M+Cl]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "Cl",
    isPrimary: true,
    priorWeight: 0.85,
  }),
  makeAdduct({
    id: "[M+HCOO]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "CHO2",
    isPrimary: true,
    priorWeight: 0.88,
  }),
  makeAdduct({
    id: "[M+AcO]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "C2H3O2",
    isPrimary: true,
    priorWeight: 0.84,
  }),
  makeAdduct({
    id: "[M+Br]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "Br",
    isPrimary: true,
    priorWeight: 0.72,
  }),
  makeAdduct({
    id: "[M+TFA-H]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "C2F3O2",
    isPrimary: true,
    priorWeight: 0.76,
  }),
  makeAdduct({
    id: "[2M-H]-",
    polarity: "negative",
    multimerCount: 2,
    chargeMagnitude: 1,
    removedFormula: "H",
    isPrimary: true,
    priorWeight: 0.74,
  }),
  makeAdduct({
    id: "[M-2H]2-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 2,
    removedFormula: "H2",
    isPrimary: true,
    priorWeight: 0.72,
  }),

  // Extended Negative ESI adducts
  makeAdduct({
    id: "[M]-.",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    isPrimary: false,
    priorWeight: 0.65,
    isAnchor: true,
  }),
  makeAdduct({
    id: "[M+F]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "F",
    isPrimary: false,
    priorWeight: 0.55,
  }),
  makeAdduct({
    id: "[M+Na-2H]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "Na",
    removedFormula: "H2",
    isPrimary: false,
    priorWeight: 0.58,
  }),
  makeAdduct({
    id: "[M+K-2H]-",
    polarity: "negative",
    multimerCount: 1,
    chargeMagnitude: 1,
    addedFormula: "K",
    removedFormula: "H2",
    isPrimary: false,
    priorWeight: 0.52,
  }),
];

export const ADDUCT_DEFINITION_BY_ID: Readonly<Record<string, AdductDefinition>> =
  Object.fromEntries(CANONICAL_ADDUCT_DEFINITIONS.map((def) => [def.id, def]));

function resolveAdductDefinition(
  adduct: AdductSymbol | string | AdductDefinition,
): AdductDefinition {
  if (typeof adduct !== "string") {
    return adduct;
  }
  const found = ADDUCT_DEFINITION_BY_ID[adduct];
  if (!found) {
    throw new Error(`Unknown adduct definition "${adduct}".`);
  }
  return found;
}

/**
 * Computes theoretical ion m/z from neutral monoisotopic mass M (Da) and an adduct species.
 */
export function computeAdductMzFromNeutralMass(
  neutralMassDa: number,
  adduct: AdductSymbol | string | AdductDefinition,
): number {
  if (!Number.isFinite(neutralMassDa) || neutralMassDa <= 0) {
    throw new RangeError("neutralMassDa must be a positive finite number.");
  }
  const def = resolveAdductDefinition(adduct);
  return (def.multimerCount * neutralMassDa + def.ionMassDeltaDa) / def.chargeMagnitude;
}

/**
 * Computes implied neutral monoisotopic mass M (Da) from measured ion m/z and an adduct species.
 */
export function inferNeutralMassFromAdductMz(
  mz: number,
  adduct: AdductSymbol | string | AdductDefinition,
): number {
  if (!Number.isFinite(mz) || mz <= 0) {
    throw new RangeError("mz must be a positive finite number.");
  }
  const def = resolveAdductDefinition(adduct);
  return (def.chargeMagnitude * mz - def.ionMassDeltaDa) / def.multimerCount;
}

export interface MsToleranceOptions {
  /** Absolute mass tolerance window in Daltons (Da / Th). */
  readonly toleranceDa?: number;
  /** Relative mass tolerance window in parts-per-million (ppm). */
  readonly tolerancePpm?: number;
}

/**
 * Resolves the allowed m/z error window (in Th / Da) at `referenceMz`.
 * - If only `toleranceDa` is supplied, returns `toleranceDa`.
 * - If only `tolerancePpm` is supplied, returns `referenceMz * tolerancePpm * 1e-6`.
 * - If both are supplied, returns `Math.max(toleranceDa, referenceMz * tolerancePpm * 1e-6)`.
 * - If neither is supplied, uses HRMS defaults `max(0.005 Da, referenceMz * 10 ppm)`.
 */
export function resolveMzToleranceDa(
  referenceMz: number,
  options?: MsToleranceOptions,
): number {
  if (!Number.isFinite(referenceMz) || referenceMz <= 0) {
    throw new RangeError("referenceMz must be a positive finite number.");
  }
  const tolDa = options?.toleranceDa;
  const tolPpm = options?.tolerancePpm;

  if (tolDa !== undefined && (!Number.isFinite(tolDa) || tolDa <= 0)) {
    throw new RangeError("toleranceDa must be a positive finite number.");
  }
  if (tolPpm !== undefined && (!Number.isFinite(tolPpm) || tolPpm <= 0)) {
    throw new RangeError("tolerancePpm must be a positive finite number.");
  }

  if (tolDa !== undefined && tolPpm !== undefined) {
    return Math.max(tolDa, referenceMz * tolPpm * 1e-6);
  }
  if (tolDa !== undefined) {
    return tolDa;
  }
  if (tolPpm !== undefined) {
    return referenceMz * tolPpm * 1e-6;
  }
  return Math.max(
    DEFAULT_MS_TOLERANCE_DA,
    referenceMz * DEFAULT_MS_TOLERANCE_PPM * 1e-6,
  );
}

export interface MeasuredMsPeak {
  readonly mz: number;
  readonly intensity: number;
  readonly label?: string;
}

export interface NormalizedMsPeak {
  /** Index in the ascending-m/z filtered peak array (0..N-1). */
  readonly peakIndex: number;
  /** Index in the caller's original `peaks` array. */
  readonly originalIndex: number;
  readonly mz: number;
  readonly intensity: number;
  /** Intensity normalized to base peak = 100. */
  readonly relativeIntensity: number;
  readonly label?: string;
}

export type MsPolarityMode = "positive" | "negative" | "ei" | "both";

export interface NeutralLossMatch {
  readonly precursorPeakIndex: number;
  readonly fragmentPeakIndex: number;
  readonly precursorMz: number;
  readonly fragmentMz: number;
  readonly precursorIntensity: number;
  readonly fragmentIntensity: number;
  readonly precursorRelativeIntensity: number;
  readonly fragmentRelativeIntensity: number;
  readonly charge: number;
  readonly observedDeltaMz: number;
  readonly observedLossDa: number;
  readonly lossId: string;
  readonly lossName: string;
  readonly formula: string;
  readonly expectedLossDa: number;
  readonly category: NeutralLossCategory;
  readonly electronParity: ElectronParity;
  readonly diagnosticNote: string;
  /** Signed mass error in Da: `observedLossDa - expectedLossDa`. */
  readonly errorDa: number;
  /** Signed m/z error in Th: `observedDeltaMz - expectedLossDa / charge`. */
  readonly errorMz: number;
  /** Signed ppm error relative to `precursorMz`: `(errorMz / precursorMz) * 1e6`. */
  readonly ppmError: number;
  readonly passesJournal5PpmRule: boolean;
}

export interface NeutralLossChain {
  /** Ordered peak indices from highest-m/z precursor root to lowest-m/z terminal fragment. */
  readonly peakIndices: ReadonlyArray<number>;
  readonly mzPath: ReadonlyArray<number>;
  readonly lossIds: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<NeutralLossMatch>;
  readonly startMz: number;
  readonly endMz: number;
  readonly totalObservedLossDa: number;
  readonly totalExpectedLossDa: number;
  readonly rmsPpmError: number;
}

export interface AdductPairMatch {
  readonly polarity: AdductPolarity;
  /** Lower-m/z peak index in `normalizedPeaks`. */
  readonly peak1Index: number;
  /** Higher-m/z peak index in `normalizedPeaks`. */
  readonly peak2Index: number;
  readonly mz1: number;
  readonly mz2: number;
  readonly intensity1: number;
  readonly intensity2: number;
  readonly relativeIntensity1: number;
  readonly relativeIntensity2: number;
  /** Adduct assigned to `peak1` (`mz1`). */
  readonly adduct1: string;
  /** Adduct assigned to `peak2` (`mz2`). */
  readonly adduct2: string;
  /** Human-readable pair label, e.g. "[M+H]+ <-> [M+Na]+". */
  readonly pairLabel: string;
  readonly observedDeltaMz: number;
  /** Theoretical `mz2` predicted from `mz1` under `(adduct1, adduct2)`. */
  readonly expectedMz2: number;
  /** Neutral mass M implied by `(mz1, adduct1)`. */
  readonly impliedNeutralMass1Da: number;
  /** Neutral mass M implied by `(mz2, adduct2)`. */
  readonly impliedNeutralMass2Da: number;
  /** Intensity-weighted consensus neutral mass M from the pair. */
  readonly meanNeutralMassDa: number;
  /** Signed neutral-mass difference `M2 - M1` (Da). */
  readonly neutralMassDiscrepancyDa: number;
  /** Signed m/z prediction error `mz2 - expectedMz2` (Th). */
  readonly errorMz: number;
  /** Signed ppm error `(errorMz / expectedMz2) * 1e6`. */
  readonly ppmError: number;
  readonly passesJournal5PpmRule: boolean;
}

export interface SupportingAdductAssignment {
  readonly peakIndex: number;
  readonly mz: number;
  readonly intensity: number;
  readonly relativeIntensity: number;
  readonly adduct: string;
  readonly multimerCount: number;
  readonly chargeMagnitude: number;
  readonly impliedNeutralMassDa: number;
  readonly calcMz: number;
  readonly errorDa: number;
  readonly ppmError: number;
}

export type NeutralCandidateInferenceSource =
  | "adduct_network"
  | "ei_molecular_ion_root";

export interface LinkedNeutralLossEvidence {
  readonly fromAdduct: string;
  readonly match: NeutralLossMatch;
}

export interface NeutralMassCandidate {
  readonly rank: number;
  readonly polarity: AdductPolarity;
  readonly inferenceSource: NeutralCandidateInferenceSource;
  /** Consensus neutral monoisotopic molecular mass M (Da). */
  readonly neutralMassDa: number;
  /** Unweighted arithmetic mean of member implied neutral masses (Da). */
  readonly unweightedNeutralMassDa: number;
  /** Standard deviation of implied neutral masses across supporting adducts (Da). */
  readonly neutralMassStdDa: number;
  readonly meanAbsPpmError: number;
  readonly maxAbsPpmError: number;
  readonly supportingAdducts: ReadonlyArray<SupportingAdductAssignment>;
  readonly adductLabels: ReadonlyArray<string>;
  readonly supportingPairCount: number;
  readonly hasAnchorAdduct: boolean;
  readonly linkedNeutralLosses: ReadonlyArray<LinkedNeutralLossEvidence>;
  /** Unbounded deterministic composite ranking score. */
  readonly rankingScore: number;
  /** Bounded confidence score in (0, 1). */
  readonly confidenceScore: number;
}

export interface MsNetworkNode {
  readonly peakIndex: number;
  readonly mz: number;
  readonly intensity: number;
  readonly relativeIntensity: number;
  readonly label?: string;
  readonly outgoingNeutralLossCount: number;
  readonly incomingNeutralLossCount: number;
  readonly adductEdgeCount: number;
  readonly assignedRoles: ReadonlyArray<string>;
}

export interface AnalyzeMsNetworkOptions extends MsToleranceOptions {
  readonly peaks: ReadonlyArray<MeasuredMsPeak>;
  /** Ionization / polarity mode. Defaults to "positive" (ESI+). */
  readonly polarity?: MsPolarityMode;
  /** Minimum relative intensity % (0..100, relative to base peak) to retain peaks. Defaults to 0. */
  readonly minRelativeIntensityPercent?: number;
  /** Minimum raw intensity threshold. Defaults to 0. */
  readonly minIntensity?: number;
  /** Include extended secondary adducts ([M+Li]+, [M+2Na-H]+, [M+ACN+Na]+, etc.). Defaults to false. */
  readonly includeExtendedAdducts?: boolean;
  /** Explicit subset or custom list of adducts to evaluate. */
  readonly adducts?: ReadonlyArray<AdductSymbol | string | AdductDefinition>;
  /** Custom neutral losses appended to (or replacing) canonical list. */
  readonly customNeutralLosses?: ReadonlyArray<NeutralLossDefinition>;
  /** Whether to include the built-in 54 canonical neutral losses. Defaults to true. */
  readonly includeCanonicalNeutralLosses?: boolean;
  /** Charge states z >= 1 to scan for neutral losses (Δm/z = lossDa / z). Defaults to [1]. */
  readonly neutralLossCharges?: ReadonlyArray<number>;
  /** Allow multimer-to-multimer adduct pairs (e.g. [2M+H]+ <-> [2M+Na]+) without a monomer. Defaults to false. */
  readonly allowMultimerOnlyPairs?: boolean;
  /** Maximum number of sequential neutral-loss steps in `neutralLossChains`. Defaults to 4. */
  readonly maxChainLength?: number;
  /** Retain lower-scoring harmonic/shadow neutral M candidates whose peaks are 100% explained by higher-ranked candidates. Defaults to false. */
  readonly includeSubsumedCandidates?: boolean;
  /** Include N x N pairwise Δ(m/z) matrix (`matrix[i][j] = mz[j] - mz[i]`). Auto-enabled for N <= 150. */
  readonly includePairwiseMatrix?: boolean;
}

export interface MsDifferenceNetworkResult {
  readonly polarity: MsPolarityMode;
  readonly normalizedPeaks: ReadonlyArray<NormalizedMsPeak>;
  readonly basePeakMz: number | null;
  readonly basePeakIntensity: number;
  readonly neutralLossCatalogSize: number;
  readonly activeAdductCount: number;
  readonly neutralLossMatches: ReadonlyArray<NeutralLossMatch>;
  readonly neutralLossChains: ReadonlyArray<NeutralLossChain>;
  readonly adductPairMatches: ReadonlyArray<AdductPairMatch>;
  readonly inferredNeutralCandidates: ReadonlyArray<NeutralMassCandidate>;
  readonly bestNeutralCandidate: NeutralMassCandidate | null;
  readonly nodes: ReadonlyArray<MsNetworkNode>;
  readonly pairwiseDeltaMzMatrix: ReadonlyArray<ReadonlyArray<number>> | null;
  readonly summary: string;
}

function normalizeAndSortPeaks(
  peaks: ReadonlyArray<MeasuredMsPeak>,
  minIntensity: number,
  minRelativeIntensityPercent: number,
): {
  normalizedPeaks: NormalizedMsPeak[];
  basePeakMz: number | null;
  basePeakIntensity: number;
} {
  if (!Number.isFinite(minIntensity) || minIntensity < 0) {
    throw new RangeError("minIntensity must be a non-negative finite number.");
  }
  if (
    !Number.isFinite(minRelativeIntensityPercent) ||
    minRelativeIntensityPercent < 0 ||
    minRelativeIntensityPercent > 100
  ) {
    throw new RangeError("minRelativeIntensityPercent must be between 0 and 100.");
  }

  let basePeakIntensity = 0;
  let basePeakMz: number | null = null;

  const preFiltered: Array<{ originalIndex: number; peak: MeasuredMsPeak }> = [];
  for (let i = 0; i < peaks.length; i += 1) {
    const p = peaks[i]!;
    if (!Number.isFinite(p.mz) || p.mz <= 0) {
      throw new RangeError(`Peak at index ${i} has invalid m/z "${String(p.mz)}".`);
    }
    if (!Number.isFinite(p.intensity) || p.intensity < 0) {
      throw new RangeError(
        `Peak at index ${i} has invalid intensity "${String(p.intensity)}".`,
      );
    }
    if (p.intensity < minIntensity) {
      continue;
    }
    preFiltered.push({ originalIndex: i, peak: p });
    if (
      p.intensity > basePeakIntensity ||
      (p.intensity === basePeakIntensity &&
        p.intensity > 0 &&
        (basePeakMz === null || p.mz < basePeakMz))
    ) {
      basePeakIntensity = p.intensity;
      basePeakMz = p.mz;
    }
  }

  preFiltered.sort((a, b) => a.peak.mz - b.peak.mz || b.peak.intensity - a.peak.intensity);

  const normalizedPeaks: NormalizedMsPeak[] = [];
  for (const entry of preFiltered) {
    const relativeIntensity =
      basePeakIntensity > 0 ? (entry.peak.intensity / basePeakIntensity) * 100 : 0;
    if (relativeIntensity < minRelativeIntensityPercent) {
      continue;
    }
    normalizedPeaks.push({
      peakIndex: normalizedPeaks.length,
      originalIndex: entry.originalIndex,
      mz: entry.peak.mz,
      intensity: entry.peak.intensity,
      relativeIntensity,
      ...(entry.peak.label !== undefined ? { label: entry.peak.label } : {}),
    });
  }

  return {
    normalizedPeaks,
    basePeakMz: normalizedPeaks.length > 0 ? basePeakMz : null,
    basePeakIntensity: normalizedPeaks.length > 0 ? basePeakIntensity : 0,
  };
}

function selectActiveAdducts(
  polarity: MsPolarityMode,
  includeExtendedAdducts: boolean,
  customAdducts?: ReadonlyArray<AdductSymbol | string | AdductDefinition>,
): AdductDefinition[] {
  if (customAdducts !== undefined) {
    return customAdducts.map((a) => resolveAdductDefinition(a));
  }
  if (polarity === "ei") {
    return [ADDUCT_DEFINITION_BY_ID["[M]+."]!];
  }
  return CANONICAL_ADDUCT_DEFINITIONS.filter((def) => {
    if (!includeExtendedAdducts && !def.isPrimary) {
      return false;
    }
    if (polarity === "both") {
      return true;
    }
    return def.polarity === polarity;
  });
}

function scanNeutralLosses(
  peaks: ReadonlyArray<NormalizedMsPeak>,
  lossCatalog: ReadonlyArray<NeutralLossDefinition>,
  charges: ReadonlyArray<number>,
  toleranceOptions: MsToleranceOptions,
  polarity: MsPolarityMode,
): NeutralLossMatch[] {
  if (peaks.length < 2 || lossCatalog.length === 0) {
    return [];
  }

  const sortedLosses = [...lossCatalog].sort(
    (a, b) => a.exactMassDa - b.exactMassDa,
  );
  const minLossDa = sortedLosses[0]!.exactMassDa;
  const maxLossDa = sortedLosses[sortedLosses.length - 1]!.exactMassDa;

  const matches: NeutralLossMatch[] = [];

  for (let highIdx = 1; highIdx < peaks.length; highIdx += 1) {
    const highPeak = peaks[highIdx]!;
    const allowedDeltaMz = resolveMzToleranceDa(highPeak.mz, toleranceOptions);

    for (let lowIdx = 0; lowIdx < highIdx; lowIdx += 1) {
      const lowPeak = peaks[lowIdx]!;
      const observedDeltaMz = highPeak.mz - lowPeak.mz;

      for (const charge of charges) {
        const observedLossDa = observedDeltaMz * charge;
        const allowedLossDa = allowedDeltaMz * charge;

        if (observedLossDa < minLossDa - allowedLossDa) {
          continue;
        }
        if (observedLossDa > maxLossDa + allowedLossDa) {
          continue;
        }

        // Binary search lower bound in sortedLosses
        let lo = 0;
        let hi = sortedLosses.length;
        const targetMin = observedLossDa - allowedLossDa;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (sortedLosses[mid]!.exactMassDa < targetMin) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }

        for (
          let k = lo;
          k < sortedLosses.length &&
          sortedLosses[k]!.exactMassDa <= observedLossDa + allowedLossDa;
          k += 1
        ) {
          const loss = sortedLosses[k]!;

          // Guard ESI 13C M+1 isotope satellites (Δ = 1.003355 Da) from masquerading as H• (1.007825 Da)
          if (
            polarity !== "ei" &&
            loss.id === "H" &&
            charge === 1 &&
            highPeak.intensity < lowPeak.intensity &&
            Math.abs(observedLossDa - CARBON13_CARBON12_MASS_DIFF_DA) <
              Math.abs(observedLossDa - loss.exactMassDa)
          ) {
            continue;
          }

          const errorDa = observedLossDa - loss.exactMassDa;
          const errorMz = observedDeltaMz - loss.exactMassDa / charge;
          if (Math.abs(errorMz) > allowedDeltaMz + 1e-12) {
            continue;
          }
          const ppmError = (errorMz / highPeak.mz) * 1e6;

          matches.push({
            precursorPeakIndex: highPeak.peakIndex,
            fragmentPeakIndex: lowPeak.peakIndex,
            precursorMz: highPeak.mz,
            fragmentMz: lowPeak.mz,
            precursorIntensity: highPeak.intensity,
            fragmentIntensity: lowPeak.intensity,
            precursorRelativeIntensity: highPeak.relativeIntensity,
            fragmentRelativeIntensity: lowPeak.relativeIntensity,
            charge,
            observedDeltaMz,
            observedLossDa,
            lossId: loss.id,
            lossName: loss.name,
            formula: loss.formula,
            expectedLossDa: loss.exactMassDa,
            category: loss.category,
            electronParity: loss.electronParity,
            diagnosticNote: loss.diagnosticNote,
            errorDa,
            errorMz,
            ppmError,
            passesJournal5PpmRule: Math.abs(ppmError) <= HRMS_JOURNAL_5PPM_LIMIT,
          });
        }
      }
    }
  }

  matches.sort(
    (a, b) =>
      b.precursorMz - a.precursorMz ||
      a.expectedLossDa - b.expectedLossDa ||
      Math.abs(a.ppmError) - Math.abs(b.ppmError),
  );
  return matches;
}

function buildNeutralLossChains(
  peaks: ReadonlyArray<NormalizedMsPeak>,
  matches: ReadonlyArray<NeutralLossMatch>,
  maxChainLength: number,
): NeutralLossChain[] {
  if (matches.length < 2 || maxChainLength < 2) {
    return [];
  }

  const outgoingByPeak = new Map<number, NeutralLossMatch[]>();
  const hasIncoming = new Set<number>();

  // Deduplicate parallel matches between same peak pair to lowest-|ppmError| loss for chain traversal
  const bestEdgeByPair = new Map<string, NeutralLossMatch>();
  for (const m of matches) {
    const key = `${m.precursorPeakIndex}->${m.fragmentPeakIndex}`;
    const existing = bestEdgeByPair.get(key);
    if (!existing || Math.abs(m.ppmError) < Math.abs(existing.ppmError)) {
      bestEdgeByPair.set(key, m);
    }
  }

  for (const edge of bestEdgeByPair.values()) {
    const list = outgoingByPeak.get(edge.precursorPeakIndex) ?? [];
    list.push(edge);
    outgoingByPeak.set(edge.precursorPeakIndex, list);
    hasIncoming.add(edge.fragmentPeakIndex);
  }

  for (const list of outgoingByPeak.values()) {
    list.sort((a, b) => b.fragmentIntensity - a.fragmentIntensity);
  }

  const roots = [...outgoingByPeak.keys()]
    .filter((idx) => !hasIncoming.has(idx))
    .sort((a, b) => b - a);
  const startNodes = roots.length > 0 ? roots : [...outgoingByPeak.keys()].sort((a, b) => b - a);

  const chains: NeutralLossChain[] = [];
  const maxTotalChains = 150;

  function dfs(currentPeakIdx: number, pathSteps: NeutralLossMatch[]): void {
    if (chains.length >= maxTotalChains) {
      return;
    }
    const nextEdges = outgoingByPeak.get(currentPeakIdx);
    const canExtend =
      nextEdges !== undefined &&
      nextEdges.length > 0 &&
      pathSteps.length < maxChainLength;

    if (!canExtend) {
      if (pathSteps.length >= 2) {
        const peakIndices = [
          pathSteps[0]!.precursorPeakIndex,
          ...pathSteps.map((s) => s.fragmentPeakIndex),
        ];
        const mzPath = peakIndices.map((idx) => peaks[idx]!.mz);
        const totalExpectedLossDa = pathSteps.reduce(
          (sum, s) => sum + s.expectedLossDa,
          0,
        );
        const startMz = pathSteps[0]!.precursorMz;
        const endMz = pathSteps[pathSteps.length - 1]!.fragmentMz;
        const meanSqPpm =
          pathSteps.reduce((sum, s) => sum + s.ppmError * s.ppmError, 0) /
          pathSteps.length;

        chains.push({
          peakIndices,
          mzPath,
          lossIds: pathSteps.map((s) => s.lossId),
          steps: [...pathSteps],
          startMz,
          endMz,
          totalObservedLossDa: startMz - endMz,
          totalExpectedLossDa,
          rmsPpmError: Math.sqrt(meanSqPpm),
        });
      }
      return;
    }

    let extended = false;
    for (const edge of nextEdges) {
      pathSteps.push(edge);
      extended = true;
      dfs(edge.fragmentPeakIndex, pathSteps);
      pathSteps.pop();
      if (chains.length >= maxTotalChains) {
        return;
      }
    }

    if (!extended && pathSteps.length >= 2) {
      const peakIndices = [
        pathSteps[0]!.precursorPeakIndex,
        ...pathSteps.map((s) => s.fragmentPeakIndex),
      ];
      const mzPath = peakIndices.map((idx) => peaks[idx]!.mz);
      const totalExpectedLossDa = pathSteps.reduce(
        (sum, s) => sum + s.expectedLossDa,
        0,
      );
      const startMz = pathSteps[0]!.precursorMz;
      const endMz = pathSteps[pathSteps.length - 1]!.fragmentMz;
      const meanSqPpm =
        pathSteps.reduce((sum, s) => sum + s.ppmError * s.ppmError, 0) /
        pathSteps.length;
      chains.push({
        peakIndices,
        mzPath,
        lossIds: pathSteps.map((s) => s.lossId),
        steps: [...pathSteps],
        startMz,
        endMz,
        totalObservedLossDa: startMz - endMz,
        totalExpectedLossDa,
        rmsPpmError: Math.sqrt(meanSqPpm),
      });
    }
  }

  for (const startIdx of startNodes) {
    dfs(startIdx, []);
    if (chains.length >= maxTotalChains) {
      break;
    }
  }

  chains.sort(
    (a, b) =>
      b.steps.length - a.steps.length ||
      b.startMz - a.startMz ||
      a.rmsPpmError - b.rmsPpmError,
  );
  return chains;
}

interface PeakAdductHypothesis {
  readonly peak: NormalizedMsPeak;
  readonly adduct: AdductDefinition;
  readonly impliedNeutralMassDa: number;
}

function scanAdductPairs(
  peaks: ReadonlyArray<NormalizedMsPeak>,
  activeAdducts: ReadonlyArray<AdductDefinition>,
  toleranceOptions: MsToleranceOptions,
  allowMultimerOnlyPairs: boolean,
): AdductPairMatch[] {
  if (peaks.length < 2 || activeAdducts.length < 2) {
    return [];
  }

  const byPolarity: Record<AdductPolarity, AdductDefinition[]> = {
    positive: [],
    negative: [],
  };
  for (const adduct of activeAdducts) {
    byPolarity[adduct.polarity].push(adduct);
  }

  const matches: AdductPairMatch[] = [];

  for (const pol of ["positive", "negative"] as const) {
    const adducts = byPolarity[pol];
    if (adducts.length < 2) {
      continue;
    }

    // Generate all physically valid (peak, adduct) -> impliedNeutralMassDa hypotheses
    const hypotheses: PeakAdductHypothesis[] = [];
    for (const peak of peaks) {
      for (const adduct of adducts) {
        const impliedM = inferNeutralMassFromAdductMz(peak.mz, adduct);
        if (impliedM > 1.0) {
          hypotheses.push({
            peak,
            adduct,
            impliedNeutralMassDa: impliedM,
          });
        }
      }
    }

    hypotheses.sort((a, b) => a.impliedNeutralMassDa - b.impliedNeutralMassDa);

    // Precompute generous neutral-mass window bound so sliding window never misses a valid m/z match
    const maxCharge = Math.max(...adducts.map((a) => a.chargeMagnitude));

    for (let i = 0; i < hypotheses.length; i += 1) {
      const hA = hypotheses[i]!;
      // Upper bound on |M_B - M_A| that could possibly match within m/z tolerance
      const roughRefMz = Math.max(hA.peak.mz, hA.impliedNeutralMassDa * 2 + 120);
      const maxNeutralWindow =
        resolveMzToleranceDa(roughRefMz, toleranceOptions) * maxCharge * 2.5;

      for (let j = i + 1; j < hypotheses.length; j += 1) {
        const hB = hypotheses[j]!;
        if (
          hB.impliedNeutralMassDa - hA.impliedNeutralMassDa >
          maxNeutralWindow
        ) {
          break;
        }
        if (
          hA.peak.peakIndex === hB.peak.peakIndex ||
          hA.adduct.id === hB.adduct.id
        ) {
          continue;
        }
        if (
          !allowMultimerOnlyPairs &&
          hA.adduct.multimerCount > 1 &&
          hB.adduct.multimerCount > 1
        ) {
          continue;
        }

        // Order pair canonically so peak1 has lower m/z than peak2
        const [lowH, highH] =
          hA.peak.mz <= hB.peak.mz ? [hA, hB] : [hB, hA];

        const expectedMz2 = computeAdductMzFromNeutralMass(
          lowH.impliedNeutralMassDa,
          highH.adduct,
        );
        if (expectedMz2 <= 0) {
          continue;
        }
        const allowedDeltaMz = resolveMzToleranceDa(
          expectedMz2,
          toleranceOptions,
        );
        const errorMz = highH.peak.mz - expectedMz2;
        if (Math.abs(errorMz) > allowedDeltaMz + 1e-12) {
          continue;
        }

        const ppmError = (errorMz / expectedMz2) * 1e6;
        const w1 = Math.sqrt(Math.max(lowH.peak.intensity, 1e-9)) * lowH.adduct.priorWeight;
        const w2 = Math.sqrt(Math.max(highH.peak.intensity, 1e-9)) * highH.adduct.priorWeight;
        const meanNeutralMassDa =
          (w1 * lowH.impliedNeutralMassDa + w2 * highH.impliedNeutralMassDa) /
          (w1 + w2);

        matches.push({
          polarity: pol,
          peak1Index: lowH.peak.peakIndex,
          peak2Index: highH.peak.peakIndex,
          mz1: lowH.peak.mz,
          mz2: highH.peak.mz,
          intensity1: lowH.peak.intensity,
          intensity2: highH.peak.intensity,
          relativeIntensity1: lowH.peak.relativeIntensity,
          relativeIntensity2: highH.peak.relativeIntensity,
          adduct1: lowH.adduct.id,
          adduct2: highH.adduct.id,
          pairLabel: `${lowH.adduct.id} <-> ${highH.adduct.id}`,
          observedDeltaMz: highH.peak.mz - lowH.peak.mz,
          expectedMz2,
          impliedNeutralMass1Da: lowH.impliedNeutralMassDa,
          impliedNeutralMass2Da: highH.impliedNeutralMassDa,
          meanNeutralMassDa,
          neutralMassDiscrepancyDa:
            highH.impliedNeutralMassDa - lowH.impliedNeutralMassDa,
          errorMz,
          ppmError,
          passesJournal5PpmRule: Math.abs(ppmError) <= HRMS_JOURNAL_5PPM_LIMIT,
        });
      }
    }
  }

  // Deduplicate identical (polarity, peak1Index, adduct1, peak2Index, adduct2) entries if any
  const seen = new Set<string>();
  const uniqueMatches: AdductPairMatch[] = [];
  for (const m of matches) {
    const key = `${m.polarity}:${m.peak1Index}:${m.adduct1}:${m.peak2Index}:${m.adduct2}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueMatches.push(m);
    }
  }

  uniqueMatches.sort(
    (a, b) =>
      Math.abs(a.ppmError) - Math.abs(b.ppmError) ||
      a.mz1 - b.mz1 ||
      a.mz2 - b.mz2,
  );
  return uniqueMatches;
}

interface TypedAdductNode {
  readonly key: string;
  readonly polarity: AdductPolarity;
  readonly peak: NormalizedMsPeak;
  readonly adduct: AdductDefinition;
  readonly impliedNeutralMassDa: number;
}

function inferNeutralCandidates(
  peaks: ReadonlyArray<NormalizedMsPeak>,
  adductMap: Readonly<Record<string, AdductDefinition>>,
  adductPairMatches: ReadonlyArray<AdductPairMatch>,
  neutralLossMatches: ReadonlyArray<NeutralLossMatch>,
  toleranceOptions: MsToleranceOptions,
  polarityMode: MsPolarityMode,
  allowMultimerOnlyPairs: boolean,
  includeSubsumedCandidates: boolean,
): NeutralMassCandidate[] {
  const outgoingLossesByPeak = new Map<number, NeutralLossMatch[]>();
  for (const nl of neutralLossMatches) {
    const list = outgoingLossesByPeak.get(nl.precursorPeakIndex) ?? [];
    list.push(nl);
    outgoingLossesByPeak.set(nl.precursorPeakIndex, list);
  }

  const rawCandidates: Array<Omit<NeutralMassCandidate, "rank">> = [];

  if (adductPairMatches.length > 0) {
    const nodes = new Map<string, TypedAdductNode>();
    const adj = new Map<string, Set<string>>();

    function registerNode(
      pol: AdductPolarity,
      peakIndex: number,
      adductId: string,
      impliedM: number,
    ): string {
      const key = `${pol}:${peakIndex}:${adductId}`;
      if (!nodes.has(key)) {
        nodes.set(key, {
          key,
          polarity: pol,
          peak: peaks[peakIndex]!,
          adduct: adductMap[adductId]!,
          impliedNeutralMassDa: impliedM,
        });
        adj.set(key, new Set<string>());
      }
      return key;
    }

    for (const pair of adductPairMatches) {
      const k1 = registerNode(
        pair.polarity,
        pair.peak1Index,
        pair.adduct1,
        pair.impliedNeutralMass1Da,
      );
      const k2 = registerNode(
        pair.polarity,
        pair.peak2Index,
        pair.adduct2,
        pair.impliedNeutralMass2Da,
      );
      adj.get(k1)!.add(k2);
      adj.get(k2)!.add(k1);
    }

    const visited = new Set<string>();
    const rawClusters: TypedAdductNode[][] = [];

    for (const startKey of nodes.keys()) {
      if (visited.has(startKey)) {
        continue;
      }
      const component: TypedAdductNode[] = [];
      const queue = [startKey];
      visited.add(startKey);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        component.push(nodes.get(curr)!);
        for (const nb of adj.get(curr)!) {
          if (!visited.has(nb)) {
            visited.add(nb);
            queue.push(nb);
          }
        }
      }

      component.sort((a, b) => a.impliedNeutralMassDa - b.impliedNeutralMassDa);

      // Guard against single-linkage chaining across distinct masses
      let sliceStart = 0;
      for (let idx = 1; idx <= component.length; idx += 1) {
        const shouldSplit =
          idx === component.length ||
          component[idx]!.impliedNeutralMassDa -
            component[sliceStart]!.impliedNeutralMassDa >
            2.5 *
              resolveMzToleranceDa(
                Math.max(component[sliceStart]!.impliedNeutralMassDa, 50),
                toleranceOptions,
              );
        if (shouldSplit) {
          const sub = component.slice(sliceStart, idx);
          if (sub.length >= 2) {
            rawClusters.push(sub);
          }
          sliceStart = idx;
        }
      }
    }

    for (const cluster of rawClusters) {
      const pol = cluster[0]!.polarity;
      const medianM =
        cluster[Math.floor(cluster.length / 2)]!.impliedNeutralMassDa;

      // Ensure at most 1 peak per adduct species (closest implied M to cluster median)
      const byAdduct = new Map<string, TypedAdductNode>();
      for (const node of cluster) {
        const prev = byAdduct.get(node.adduct.id);
        if (
          !prev ||
          Math.abs(node.impliedNeutralMassDa - medianM) <
            Math.abs(prev.impliedNeutralMassDa - medianM)
        ) {
          byAdduct.set(node.adduct.id, node);
        }
      }

      // Ensure at most 1 adduct role per peak (highest priorWeight)
      const byPeak = new Map<number, TypedAdductNode>();
      for (const node of byAdduct.values()) {
        const prev = byPeak.get(node.peak.peakIndex);
        if (!prev || node.adduct.priorWeight > prev.adduct.priorWeight) {
          byPeak.set(node.peak.peakIndex, node);
        }
      }

      const members = [...byPeak.values()].sort(
        (a, b) => a.peak.mz - b.peak.mz,
      );
      if (members.length < 2) {
        continue;
      }
      if (
        !allowMultimerOnlyPairs &&
        !members.some((m) => m.adduct.multimerCount === 1)
      ) {
        continue;
      }

      let weightedSum = 0;
      let weightTotal = 0;
      let unweightedSum = 0;
      for (const m of members) {
        const w =
          Math.sqrt(Math.max(m.peak.intensity, 1e-9)) * m.adduct.priorWeight;
        weightedSum += w * m.impliedNeutralMassDa;
        weightTotal += w;
        unweightedSum += m.impliedNeutralMassDa;
      }
      const neutralMassDa = weightedSum / weightTotal;
      const unweightedNeutralMassDa = unweightedSum / members.length;

      const variance =
        members.reduce((acc, m) => {
          const diff = m.impliedNeutralMassDa - unweightedNeutralMassDa;
          return acc + diff * diff;
        }, 0) / members.length;
      const neutralMassStdDa = Math.sqrt(variance);

      const supportingAdducts: SupportingAdductAssignment[] = members.map(
        (m) => {
          const calcMz = computeAdductMzFromNeutralMass(
            neutralMassDa,
            m.adduct,
          );
          const errorDa = m.peak.mz - calcMz;
          const ppmError = (errorDa / calcMz) * 1e6;
          return {
            peakIndex: m.peak.peakIndex,
            mz: m.peak.mz,
            intensity: m.peak.intensity,
            relativeIntensity: m.peak.relativeIntensity,
            adduct: m.adduct.id,
            multimerCount: m.adduct.multimerCount,
            chargeMagnitude: m.adduct.chargeMagnitude,
            impliedNeutralMassDa: m.impliedNeutralMassDa,
            calcMz,
            errorDa,
            ppmError,
          };
        },
      );

      const memberKeySet = new Set(
        members.map((m) => `${m.peak.peakIndex}:${m.adduct.id}`),
      );
      let supportingPairCount = 0;
      for (const pair of adductPairMatches) {
        if (
          pair.polarity === pol &&
          memberKeySet.has(`${pair.peak1Index}:${pair.adduct1}`) &&
          memberKeySet.has(`${pair.peak2Index}:${pair.adduct2}`)
        ) {
          supportingPairCount += 1;
        }
      }
      if (supportingPairCount === 0) {
        continue;
      }

      const linkedNeutralLosses: LinkedNeutralLossEvidence[] = [];
      for (const m of members) {
        const outgoing = outgoingLossesByPeak.get(m.peak.peakIndex) ?? [];
        for (const nl of outgoing) {
          linkedNeutralLosses.push({
            fromAdduct: m.adduct.id,
            match: nl,
          });
        }
      }

      const meanAbsPpmError =
        supportingAdducts.reduce((s, a) => s + Math.abs(a.ppmError), 0) /
        supportingAdducts.length;
      const maxAbsPpmError = Math.max(
        ...supportingAdducts.map((a) => Math.abs(a.ppmError)),
      );
      const meanAbsErrorDa =
        supportingAdducts.reduce((s, a) => s + Math.abs(a.errorDa), 0) /
        supportingAdducts.length;
      const allowedScaleDa = resolveMzToleranceDa(
        Math.max(neutralMassDa, 50),
        toleranceOptions,
      );

      const adductWeightSum = members.reduce(
        (s, m) => s + m.adduct.priorWeight,
        0,
      );
      const hasAnchorAdduct = members.some((m) => m.adduct.isAnchor);
      const anchorBonus = hasAnchorAdduct ? 0.75 : 0;
      const nlBonus = 0.12 * Math.min(5, linkedNeutralLosses.length);
      const accuracyFactor =
        1 - 0.35 * Math.min(1, meanAbsErrorDa / Math.max(allowedScaleDa, 1e-9));
      const maxRelInt = Math.max(
        ...members.map((m) => m.peak.relativeIntensity),
      );
      const intensityFactor = 0.55 + 0.45 * (maxRelInt / 100);

      const rankingScore =
        (adductWeightSum + anchorBonus + nlBonus) *
        accuracyFactor *
        intensityFactor;
      const confidenceScore = Math.min(
        0.999,
        1 - Math.exp(-0.55 * rankingScore),
      );

      rawCandidates.push({
        polarity: pol,
        inferenceSource: "adduct_network",
        neutralMassDa,
        unweightedNeutralMassDa,
        neutralMassStdDa,
        meanAbsPpmError,
        maxAbsPpmError,
        supportingAdducts,
        adductLabels: supportingAdducts.map((a) => a.adduct),
        supportingPairCount,
        hasAnchorAdduct,
        linkedNeutralLosses,
        rankingScore,
        confidenceScore,
      });
    }
  } else if (polarityMode === "ei" && neutralLossMatches.length > 0) {
    // In 70 eV EI mode without electrospray adducts, infer molecular candidate M from [M]+. precursor root(s)
    const incomingFragments = new Set(
      neutralLossMatches.map((m) => m.fragmentPeakIndex),
    );
    const eiAdduct = ADDUCT_DEFINITION_BY_ID["[M]+."]!;

    for (const [peakIdx, outgoing] of outgoingLossesByPeak.entries()) {
      if (incomingFragments.has(peakIdx)) {
        continue;
      }
      const rootPeak = peaks[peakIdx]!;
      const neutralMassDa = inferNeutralMassFromAdductMz(
        rootPeak.mz,
        eiAdduct,
      );
      const calcMz = computeAdductMzFromNeutralMass(neutralMassDa, eiAdduct);
      const linkedNeutralLosses: LinkedNeutralLossEvidence[] = outgoing.map(
        (match) => ({
          fromAdduct: "[M]+.",
          match,
        }),
      );
      const meanAbsPpmError =
        outgoing.reduce((s, o) => s + Math.abs(o.ppmError), 0) /
        outgoing.length;
      const rankingScore =
        (1.0 + 0.35 * Math.min(6, outgoing.length)) *
        (0.5 + 0.5 * (rootPeak.relativeIntensity / 100));
      const confidenceScore = Math.min(
        0.96,
        1 - Math.exp(-0.5 * rankingScore),
      );

      rawCandidates.push({
        polarity: "positive",
        inferenceSource: "ei_molecular_ion_root",
        neutralMassDa,
        unweightedNeutralMassDa: neutralMassDa,
        neutralMassStdDa: 0,
        meanAbsPpmError,
        maxAbsPpmError: Math.max(...outgoing.map((o) => Math.abs(o.ppmError))),
        supportingAdducts: [
          {
            peakIndex: rootPeak.peakIndex,
            mz: rootPeak.mz,
            intensity: rootPeak.intensity,
            relativeIntensity: rootPeak.relativeIntensity,
            adduct: "[M]+.",
            multimerCount: 1,
            chargeMagnitude: 1,
            impliedNeutralMassDa: neutralMassDa,
            calcMz,
            errorDa: 0,
            ppmError: 0,
          },
        ],
        adductLabels: ["[M]+."],
        supportingPairCount: 0,
        hasAnchorAdduct: true,
        linkedNeutralLosses,
        rankingScore,
        confidenceScore,
      });
    }
  }

  rawCandidates.sort(
    (a, b) =>
      b.rankingScore - a.rankingScore ||
      b.supportingAdducts.length - a.supportingAdducts.length ||
      a.meanAbsPpmError - b.meanAbsPpmError ||
      a.neutralMassDa - b.neutralMassDa,
  );

  const acceptedCandidates: Array<Omit<NeutralMassCandidate, "rank">> = [];
  const claimedPeakByPolarity: Record<AdductPolarity, Set<number>> = {
    positive: new Set<number>(),
    negative: new Set<number>(),
  };

  for (const cand of rawCandidates) {
    const claimed = claimedPeakByPolarity[cand.polarity];
    const isFullySubsumed = cand.supportingAdducts.every((a) =>
      claimed.has(a.peakIndex),
    );
    if (!includeSubsumedCandidates && isFullySubsumed) {
      continue;
    }
    acceptedCandidates.push(cand);
    for (const a of cand.supportingAdducts) {
      claimed.add(a.peakIndex);
    }
  }

  return acceptedCandidates.map((cand, idx) => ({
    rank: idx + 1,
    ...cand,
  }));
}

/**
 * Scans a measured ESI or EI peak list `(mz, intensity)` to construct the
 * Pairwise Adduct & Neutral-Loss Difference Network and infer neutral molecular
 * mass candidates `M`.
 */
export function analyzeMsNeutralLossAdductNetwork(
  options: AnalyzeMsNetworkOptions,
): MsDifferenceNetworkResult {
  const polarity: MsPolarityMode = options.polarity ?? "positive";
  const minIntensity = options.minIntensity ?? 0;
  const minRelPercent = options.minRelativeIntensityPercent ?? 0;
  const maxChainLength = options.maxChainLength ?? 4;

  if (!Number.isInteger(maxChainLength) || maxChainLength < 1) {
    throw new RangeError("maxChainLength must be a positive integer.");
  }

  const charges = options.neutralLossCharges ?? [1];
  for (const z of charges) {
    if (!Number.isInteger(z) || z <= 0) {
      throw new RangeError("neutralLossCharges must contain positive integers.");
    }
  }

  // Validate tolerance options upfront even if peak list is empty
  if (
    options.toleranceDa !== undefined ||
    options.tolerancePpm !== undefined
  ) {
    resolveMzToleranceDa(100, options);
  }

  const { normalizedPeaks, basePeakMz, basePeakIntensity } =
    normalizeAndSortPeaks(options.peaks, minIntensity, minRelPercent);

  const includeCanonical = options.includeCanonicalNeutralLosses ?? true;
  const lossCatalog: NeutralLossDefinition[] = [
    ...(includeCanonical ? CANONICAL_NEUTRAL_LOSSES : []),
    ...(options.customNeutralLosses ?? []),
  ];

  const activeAdducts = selectActiveAdducts(
    polarity,
    options.includeExtendedAdducts ?? false,
    options.adducts,
  );
  const adductMap: Record<string, AdductDefinition> = {
    ...ADDUCT_DEFINITION_BY_ID,
  };
  for (const a of activeAdducts) {
    adductMap[a.id] = a;
  }

  const toleranceOpts: MsToleranceOptions = {
    ...(options.toleranceDa !== undefined
      ? { toleranceDa: options.toleranceDa }
      : {}),
    ...(options.tolerancePpm !== undefined
      ? { tolerancePpm: options.tolerancePpm }
      : {}),
  };

  const neutralLossMatches = scanNeutralLosses(
    normalizedPeaks,
    lossCatalog,
    charges,
    toleranceOpts,
    polarity,
  );

  const neutralLossChains = buildNeutralLossChains(
    normalizedPeaks,
    neutralLossMatches,
    maxChainLength,
  );

  const adductPairMatches = scanAdductPairs(
    normalizedPeaks,
    activeAdducts,
    toleranceOpts,
    options.allowMultimerOnlyPairs ?? false,
  );

  const inferredNeutralCandidates = inferNeutralCandidates(
    normalizedPeaks,
    adductMap,
    adductPairMatches,
    neutralLossMatches,
    toleranceOpts,
    polarity,
    options.allowMultimerOnlyPairs ?? false,
    options.includeSubsumedCandidates ?? false,
  );

  const bestNeutralCandidate = inferredNeutralCandidates[0] ?? null;

  // Annotate per-peak network node metadata
  const outCount = new Array<number>(normalizedPeaks.length).fill(0);
  const inCount = new Array<number>(normalizedPeaks.length).fill(0);
  const adductCount = new Array<number>(normalizedPeaks.length).fill(0);
  const roleSets = Array.from(
    { length: normalizedPeaks.length },
    () => new Set<string>(),
  );

  for (const nl of neutralLossMatches) {
    outCount[nl.precursorPeakIndex]! += 1;
    inCount[nl.fragmentPeakIndex]! += 1;
    roleSets[nl.fragmentPeakIndex]!.add(`-${nl.lossId}`);
  }
  for (const ap of adductPairMatches) {
    adductCount[ap.peak1Index]! += 1;
    adductCount[ap.peak2Index]! += 1;
  }
  for (const cand of inferredNeutralCandidates) {
    for (const sa of cand.supportingAdducts) {
      roleSets[sa.peakIndex]!.add(
        `${sa.adduct} (M=${cand.neutralMassDa.toFixed(4)})`,
      );
    }
  }

  const nodes: MsNetworkNode[] = normalizedPeaks.map((p, idx) => ({
    peakIndex: p.peakIndex,
    mz: p.mz,
    intensity: p.intensity,
    relativeIntensity: p.relativeIntensity,
    ...(p.label !== undefined ? { label: p.label } : {}),
    outgoingNeutralLossCount: outCount[idx]!,
    incomingNeutralLossCount: inCount[idx]!,
    adductEdgeCount: adductCount[idx]!,
    assignedRoles: [...roleSets[idx]!],
  }));

  const shouldIncludeMatrix =
    options.includePairwiseMatrix ?? normalizedPeaks.length <= 150;
  const pairwiseDeltaMzMatrix: number[][] | null = shouldIncludeMatrix
    ? normalizedPeaks.map((rowPeak) =>
        normalizedPeaks.map((colPeak) => colPeak.mz - rowPeak.mz),
      )
    : null;

  const summary = bestNeutralCandidate
    ? `Scanned ${normalizedPeaks.length} peaks (${polarity}): ${adductPairMatches.length} adduct pairs, ${neutralLossMatches.length} neutral losses, top M = ${bestNeutralCandidate.neutralMassDa.toFixed(4)} Da via [${bestNeutralCandidate.adductLabels.join(", ")}].`
    : `Scanned ${normalizedPeaks.length} peaks (${polarity}): ${adductPairMatches.length} adduct pairs, ${neutralLossMatches.length} neutral losses, no consensus neutral M inferred.`;

  return {
    polarity,
    normalizedPeaks,
    basePeakMz,
    basePeakIntensity,
    neutralLossCatalogSize: lossCatalog.length,
    activeAdductCount: activeAdducts.length,
    neutralLossMatches,
    neutralLossChains,
    adductPairMatches,
    inferredNeutralCandidates,
    bestNeutralCandidate,
    nodes,
    pairwiseDeltaMzMatrix,
    summary,
  };
}
