import {
  ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
  type LiteratureDrawHandoffPayload,
  type PdfPositionedTextAtom,
  type RecognizedChemicalEntity,
  type ReconstructedPdfTable,
  type ReconstructedReactionTableRow,
} from "./advancedLookupContracts.js";
import {
  extractVerifiedCasNumbers,
  validateCasNumber,
  type VerifiedCasMatch,
} from "./intel/casRegistryValidator.js";

export {
  ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
  type LiteratureDrawHandoffPayload,
  type PdfPositionedTextAtom,
  type RecognizedChemicalEntity,
  type ReconstructedPdfTable,
  type ReconstructedReactionTableRow,
};

const DRAW_HANDOFF_STORAGE_KEY = "illuminate:pending-literature-draw-handoff";
const DRAW_HANDOFF_TTL_MS = 120_000;
const DEFAULT_ROW_Y_TOLERANCE_PT = 3.5;

// ============================================================================
// 1. Curated 260+ Compound Chemistry Dictionary + IUPAC Mono/Di-Substituted Parser
// ============================================================================

type ChemicalRole = RecognizedChemicalEntity["role"];

interface ChemicalDictionaryRecord {
  readonly canonicalName: string;
  readonly smiles: string;
  readonly molecularFormula?: string;
  readonly role: ChemicalRole;
  readonly aliases: readonly string[];
  /** Enforce case-sensitive matching on short formula/acronym aliases. */
  readonly caseSensitiveAliases?: readonly string[];
}

const CHEMICAL_DICTIONARY: readonly ChemicalDictionaryRecord[] = [
  // --- Biomass Furans & Carbohydrate Platform Molecules (26) ---
  {
    canonicalName: "5-Hydroxymethylfurfural (HMF)",
    smiles: "OCC1=CC=C(C=O)O1",
    molecularFormula: "C6H6O3",
    role: "substrate",
    aliases: [
      "5-hydroxymethylfurfural",
      "5-(hydroxymethyl)furfural",
      "5-hydroxymethyl-2-furaldehyde",
      "5-(hydroxymethyl)-2-furaldehyde",
      "5-HMF",
    ],
    caseSensitiveAliases: ["HMF"],
  },
  {
    canonicalName: "2,5-Diformylfuran (DFF)",
    smiles: "O=CC1=CC=C(C=O)O1",
    molecularFormula: "C6H4O3",
    role: "product",
    aliases: ["2,5-diformylfuran", "furan-2,5-dicarbaldehyde"],
    caseSensitiveAliases: ["DFF"],
  },
  {
    canonicalName: "2,5-Furandicarboxylic acid (FDCA)",
    smiles: "OC(=O)C1=CC=C(C(=O)O)O1",
    molecularFormula: "C6H4O5",
    role: "product",
    aliases: [
      "2,5-furandicarboxylic acid",
      "furan-2,5-dicarboxylic acid",
      "2,5-fdca",
    ],
    caseSensitiveAliases: ["FDCA"],
  },
  {
    canonicalName: "5-Hydroxymethyl-2-furancarboxylic acid (HMFCA)",
    smiles: "OCC1=CC=C(C(=O)O)O1",
    molecularFormula: "C6H6O4",
    role: "product",
    aliases: [
      "5-hydroxymethyl-2-furancarboxylic acid",
      "5-(hydroxymethyl)furan-2-carboxylic acid",
      "5-hydroxymethyl-2-furoic acid",
      "5-hydroxymethylfuroic acid",
    ],
    caseSensitiveAliases: ["HMFCA"],
  },
  {
    canonicalName: "5-Formyl-2-furancarboxylic acid (FFCA)",
    smiles: "O=CC1=CC=C(C(=O)O)O1",
    molecularFormula: "C6H4O4",
    role: "product",
    aliases: [
      "5-formyl-2-furancarboxylic acid",
      "5-formylfuran-2-carboxylic acid",
      "5-formyl-2-furoic acid",
      "5-formylfuroic acid",
    ],
    caseSensitiveAliases: ["FFCA"],
  },
  {
    canonicalName: "Furfural",
    smiles: "O=CC1=CC=CO1",
    molecularFormula: "C5H4O2",
    role: "substrate",
    aliases: ["furfural", "2-furaldehyde", "furan-2-carbaldehyde"],
  },
  {
    canonicalName: "Furfuryl alcohol",
    smiles: "OCC1=CC=CO1",
    molecularFormula: "C5H6O2",
    role: "product",
    aliases: ["furfuryl alcohol", "2-furanmethanol", "furan-2-ylmethanol"],
  },
  {
    canonicalName: "2,5-Bis(hydroxymethyl)furan (BHMF)",
    smiles: "OCC1=CC=C(CO)O1",
    molecularFormula: "C6H8O3",
    role: "product",
    aliases: [
      "2,5-bis(hydroxymethyl)furan",
      "furan-2,5-diyldimethanol",
    ],
    caseSensitiveAliases: ["BHMF"],
  },
  {
    canonicalName: "2,5-Dimethylfuran",
    smiles: "CC1=CC=C(C)O1",
    molecularFormula: "C6H8O",
    role: "product",
    aliases: ["2,5-dimethylfuran"],
  },
  {
    canonicalName: "2-Methylfuran",
    smiles: "CC1=CC=CO1",
    molecularFormula: "C5H6O",
    role: "product",
    aliases: ["2-methylfuran", "sylvan"],
  },
  {
    canonicalName: "Furan",
    smiles: "c1ccoc1",
    molecularFormula: "C4H4O",
    role: "substrate",
    aliases: ["furan"],
  },
  {
    canonicalName: "2-Furoic acid",
    smiles: "OC(=O)c1ccco1",
    molecularFormula: "C5H4O3",
    role: "product",
    aliases: ["2-furoic acid", "furoic acid", "furan-2-carboxylic acid"],
  },
  {
    canonicalName: "Tetrahydrofurfuryl alcohol (THFA)",
    smiles: "OCC1CCCO1",
    molecularFormula: "C5H10O2",
    role: "product",
    aliases: ["tetrahydrofurfuryl alcohol"],
    caseSensitiveAliases: ["THFA"],
  },
  {
    canonicalName: "2,5-Bis(hydroxymethyl)tetrahydrofuran (BHMTHF)",
    smiles: "OCC1CCC(CO)O1",
    molecularFormula: "C6H12O3",
    role: "product",
    aliases: ["2,5-bis(hydroxymethyl)tetrahydrofuran"],
    caseSensitiveAliases: ["BHMTHF"],
  },
  {
    canonicalName: "Levulinic acid",
    smiles: "CC(=O)CCC(=O)O",
    molecularFormula: "C5H8O3",
    role: "product",
    aliases: ["levulinic acid", "4-oxopentanoic acid"],
  },
  {
    canonicalName: "gamma-Valerolactone (GVL)",
    smiles: "CC1CCC(=O)O1",
    molecularFormula: "C5H8O2",
    role: "product",
    aliases: ["gamma-valerolactone", "γ-valerolactone"],
    caseSensitiveAliases: ["GVL"],
  },
  {
    canonicalName: "Methyl levulinate",
    smiles: "COC(=O)CCC(C)=O",
    molecularFormula: "C6H10O3",
    role: "product",
    aliases: ["methyl levulinate"],
  },
  {
    canonicalName: "Ethyl levulinate",
    smiles: "CCOC(=O)CCC(C)=O",
    molecularFormula: "C7H12O3",
    role: "product",
    aliases: ["ethyl levulinate"],
  },
  {
    canonicalName: "Maleic anhydride",
    smiles: "O=C1C=CC(=O)O1",
    molecularFormula: "C4H2O3",
    role: "product",
    aliases: ["maleic anhydride"],
  },
  {
    canonicalName: "Maleic acid",
    smiles: "OC(=O)/C=C\\C(=O)O",
    molecularFormula: "C4H4O4",
    role: "product",
    aliases: ["maleic acid"],
  },
  {
    canonicalName: "Succinic acid",
    smiles: "OC(=O)CCC(=O)O",
    molecularFormula: "C4H6O4",
    role: "product",
    aliases: ["succinic acid", "butanedioic acid"],
  },
  {
    canonicalName: "Lactic acid",
    smiles: "CC(O)C(=O)O",
    molecularFormula: "C3H6O3",
    role: "product",
    aliases: ["lactic acid", "2-hydroxypropanoic acid"],
  },
  {
    canonicalName: "D-Glucose",
    smiles: "OCC1OC(O)C(O)C(O)C1O",
    molecularFormula: "C6H12O6",
    role: "substrate",
    aliases: ["d-glucose", "glucose"],
  },
  {
    canonicalName: "D-Fructose",
    smiles: "OCC1OC(O)(CO)C(O)C1O",
    molecularFormula: "C6H12O6",
    role: "substrate",
    aliases: ["d-fructose", "fructose"],
  },
  {
    canonicalName: "D-Xylose",
    smiles: "OC1COC(O)C(O)C1O",
    molecularFormula: "C5H10O5",
    role: "substrate",
    aliases: ["d-xylose", "xylose"],
  },
  {
    canonicalName: "Glycerol",
    smiles: "OCC(O)CO",
    molecularFormula: "C3H8O3",
    role: "substrate",
    aliases: ["glycerol", "propane-1,2,3-triol"],
  },
  {
    canonicalName: "5-Methylfurfural",
    smiles: "CC1=CC=C(C=O)O1",
    molecularFormula: "C6H6O2",
    role: "substrate",
    aliases: ["5-methylfurfural", "5-methyl-2-furaldehyde"],
    caseSensitiveAliases: ["5-MF"],
  },
  {
    canonicalName: "5-Chloromethylfurfural (CMF)",
    smiles: "ClCC1=CC=C(C=O)O1",
    molecularFormula: "C6H5ClO2",
    role: "substrate",
    aliases: [
      "5-chloromethylfurfural",
      "5-(chloromethyl)furfural",
      "5-(chloromethyl)-2-furaldehyde",
    ],
    caseSensitiveAliases: ["CMF"],
  },
  {
    canonicalName: "Dimethyl 2,5-furandicarboxylate (DMFDCA)",
    smiles: "COC(=O)C1=CC=C(C(=O)OC)O1",
    molecularFormula: "C8H8O5",
    role: "product",
    aliases: [
      "dimethyl 2,5-furandicarboxylate",
      "dimethyl furan-2,5-dicarboxylate",
    ],
    caseSensitiveAliases: ["DMFDCA", "FDME"],
  },
  {
    canonicalName: "Tetrahydrofuran-2,5-dicarboxylic acid (THFDCA)",
    smiles: "OC(=O)C1CCC(C(=O)O)O1",
    molecularFormula: "C6H8O5",
    role: "product",
    aliases: ["tetrahydrofuran-2,5-dicarboxylic acid"],
    caseSensitiveAliases: ["THFDCA"],
  },
  {
    canonicalName: "2(5H)-Furanone",
    smiles: "O=C1C=CCO1",
    molecularFormula: "C4H4O2",
    role: "product",
    aliases: ["2(5h)-furanone", "furan-2(5h)-one", "gamma-crotonolactone"],
  },
  {
    canonicalName: "gamma-Butyrolactone (GBL)",
    smiles: "O=C1CCCO1",
    molecularFormula: "C4H6O2",
    role: "product",
    aliases: ["gamma-butyrolactone", "γ-butyrolactone", "oxolan-2-one"],
    caseSensitiveAliases: ["GBL"],
  },
  {
    canonicalName: "delta-Valerolactone",
    smiles: "O=C1CCCCO1",
    molecularFormula: "C5H8O2",
    role: "product",
    aliases: ["delta-valerolactone", "δ-valerolactone", "oxan-2-one"],
  },
  {
    canonicalName: "epsilon-Caprolactone",
    smiles: "O=C1CCCCCO1",
    molecularFormula: "C6H10O2",
    role: "substrate",
    aliases: [
      "epsilon-caprolactone",
      "ε-caprolactone",
      "caprolactone",
      "oxepan-2-one",
    ],
  },
  {
    canonicalName: "Fumaric acid",
    smiles: "OC(=O)/C=C/C(=O)O",
    molecularFormula: "C4H4O4",
    role: "product",
    aliases: ["fumaric acid"],
  },
  {
    canonicalName: "Itaconic acid",
    smiles: "C=C(CC(=O)O)C(=O)O",
    molecularFormula: "C5H6O4",
    role: "substrate",
    aliases: ["itaconic acid", "2-methylenesuccinic acid"],
  },
  {
    canonicalName: "Adipic acid",
    smiles: "OC(=O)CCCCC(=O)O",
    molecularFormula: "C6H10O4",
    role: "product",
    aliases: ["adipic acid", "hexanedioic acid"],
  },
  {
    canonicalName: "Glutaric acid",
    smiles: "OC(=O)CCCC(=O)O",
    molecularFormula: "C5H8O4",
    role: "product",
    aliases: ["glutaric acid", "pentanedioic acid"],
  },
  {
    canonicalName: "Malonic acid",
    smiles: "OC(=O)CC(=O)O",
    molecularFormula: "C3H4O4",
    role: "substrate",
    aliases: ["malonic acid", "propanedioic acid"],
  },
  {
    canonicalName: "Oxalic acid",
    smiles: "OC(=O)C(=O)O",
    molecularFormula: "C2H2O4",
    role: "reagent",
    aliases: ["oxalic acid", "ethanedioic acid"],
  },
  {
    canonicalName: "Glycolic acid",
    smiles: "OCC(=O)O",
    molecularFormula: "C2H4O3",
    role: "product",
    aliases: ["glycolic acid", "2-hydroxyacetic acid"],
  },
  {
    canonicalName: "Pyruvic acid",
    smiles: "CC(=O)C(=O)O",
    molecularFormula: "C3H4O3",
    role: "substrate",
    aliases: ["pyruvic acid", "2-oxopropanoic acid"],
  },
  {
    canonicalName: "Ethylene glycol",
    smiles: "OCCO",
    molecularFormula: "C2H6O2",
    role: "substrate",
    aliases: ["ethylene glycol", "ethane-1,2-diol"],
  },
  {
    canonicalName: "1,2-Propanediol",
    smiles: "CC(O)CO",
    molecularFormula: "C3H8O2",
    role: "product",
    aliases: ["1,2-propanediol", "propylene glycol", "propane-1,2-diol"],
  },
  {
    canonicalName: "1,3-Propanediol",
    smiles: "OCCCO",
    molecularFormula: "C3H8O2",
    role: "product",
    aliases: ["1,3-propanediol", "propane-1,3-diol"],
  },
  {
    canonicalName: "1,4-Butanediol",
    smiles: "OCCCCO",
    molecularFormula: "C4H10O2",
    role: "product",
    aliases: ["1,4-butanediol", "butane-1,4-diol"],
  },
  {
    canonicalName: "1,5-Pentanediol",
    smiles: "OCCCCCO",
    molecularFormula: "C5H12O2",
    role: "product",
    aliases: ["1,5-pentanediol", "pentane-1,5-diol"],
  },
  {
    canonicalName: "1,6-Hexanediol",
    smiles: "OCCCCCCO",
    molecularFormula: "C6H14O2",
    role: "product",
    aliases: ["1,6-hexanediol", "hexane-1,6-diol"],
  },
  {
    canonicalName: "Cyclopentanone",
    smiles: "O=C1CCCC1",
    molecularFormula: "C5H8O",
    role: "product",
    aliases: ["cyclopentanone"],
  },
  {
    canonicalName: "Cyclopentanol",
    smiles: "OC1CCCC1",
    molecularFormula: "C5H10O",
    role: "product",
    aliases: ["cyclopentanol"],
  },
  {
    canonicalName: "D-Sorbitol",
    smiles: "OCC(O)C(O)C(O)C(O)CO",
    molecularFormula: "C6H14O6",
    role: "substrate",
    aliases: ["d-sorbitol", "sorbitol", "d-glucitol"],
  },
  {
    canonicalName: "Isosorbide",
    smiles: "OC1COC2C(O)COC12",
    molecularFormula: "C6H10O4",
    role: "product",
    aliases: ["isosorbide"],
  },
  {
    canonicalName: "Guaiacol",
    smiles: "COc1ccccc1O",
    molecularFormula: "C7H8O2",
    role: "substrate",
    aliases: ["guaiacol"],
  },
  {
    canonicalName: "Syringol",
    smiles: "COc1cccc(OC)c1O",
    molecularFormula: "C8H10O3",
    role: "substrate",
    aliases: ["syringol"],
  },
  {
    canonicalName: "Vanillin",
    smiles: "COc1cc(C=O)ccc1O",
    molecularFormula: "C8H8O3",
    role: "product",
    aliases: ["vanillin"],
  },
  {
    canonicalName: "Eugenol",
    smiles: "C=CCc1ccc(O)c(OC)c1",
    molecularFormula: "C10H12O2",
    role: "substrate",
    aliases: ["eugenol"],
  },

  // --- Photoreaction, Carbonyls, Alcohols & Aromatics (24) ---
  {
    canonicalName: "Benzophenone",
    smiles: "O=C(c1ccccc1)c2ccccc2",
    molecularFormula: "C13H10O",
    role: "substrate",
    aliases: ["benzophenone", "diphenylmethanone"],
  },
  {
    canonicalName: "Benzhydrol",
    smiles: "OC(c1ccccc1)c2ccccc2",
    molecularFormula: "C13H12O",
    role: "product",
    aliases: ["benzhydrol", "diphenylmethanol"],
  },
  {
    canonicalName: "Benzopinacol",
    smiles: "OC(c1ccccc1)(c2ccccc2)C(O)(c3ccccc3)c4ccccc4",
    molecularFormula: "C26H22O2",
    role: "product",
    aliases: ["benzopinacol", "1,1,2,2-tetraphenylethane-1,2-diol"],
  },
  {
    canonicalName: "Acetophenone",
    smiles: "CC(=O)c1ccccc1",
    molecularFormula: "C8H8O",
    role: "substrate",
    aliases: ["acetophenone", "1-phenylethanone"],
  },
  {
    canonicalName: "1-Phenylethanol",
    smiles: "CC(O)c1ccccc1",
    molecularFormula: "C8H10O",
    role: "product",
    aliases: ["1-phenylethanol", "sec-phenethyl alcohol", "alpha-methylbenzyl alcohol"],
  },
  {
    canonicalName: "2-Phenylethanol",
    smiles: "OCCc1ccccc1",
    molecularFormula: "C8H10O",
    role: "substrate",
    aliases: ["2-phenylethanol", "phenethyl alcohol"],
  },
  {
    canonicalName: "Benzaldehyde",
    smiles: "O=Cc1ccccc1",
    molecularFormula: "C7H6O",
    role: "substrate",
    aliases: ["benzaldehyde"],
  },
  {
    canonicalName: "Benzyl alcohol",
    smiles: "OCc1ccccc1",
    molecularFormula: "C7H8O",
    role: "substrate",
    aliases: ["benzyl alcohol", "phenylmethanol"],
  },
  {
    canonicalName: "Benzoic acid",
    smiles: "OC(=O)c1ccccc1",
    molecularFormula: "C7H6O2",
    role: "product",
    aliases: ["benzoic acid"],
  },
  {
    canonicalName: "Methyl benzoate",
    smiles: "COC(=O)c1ccccc1",
    molecularFormula: "C8H8O2",
    role: "product",
    aliases: ["methyl benzoate"],
  },
  {
    canonicalName: "Cinnamaldehyde",
    smiles: "O=C/C=C/c1ccccc1",
    molecularFormula: "C9H8O",
    role: "substrate",
    aliases: ["cinnamaldehyde", "trans-cinnamaldehyde"],
  },
  {
    canonicalName: "Cinnamyl alcohol",
    smiles: "OC/C=C/c1ccccc1",
    molecularFormula: "C9H10O",
    role: "substrate",
    aliases: ["cinnamyl alcohol"],
  },
  {
    canonicalName: "Propiophenone",
    smiles: "CCC(=O)c1ccccc1",
    molecularFormula: "C9H10O",
    role: "substrate",
    aliases: ["propiophenone"],
  },
  {
    canonicalName: "Cyclohexanone",
    smiles: "O=C1CCCCC1",
    molecularFormula: "C6H10O",
    role: "substrate",
    aliases: ["cyclohexanone"],
  },
  {
    canonicalName: "Cyclohexanol",
    smiles: "OC1CCCCC1",
    molecularFormula: "C6H12O",
    role: "substrate",
    aliases: ["cyclohexanol"],
  },
  {
    canonicalName: "Styrene",
    smiles: "C=Cc1ccccc1",
    molecularFormula: "C8H8",
    role: "substrate",
    aliases: ["styrene", "vinylbenzene"],
  },
  {
    canonicalName: "Styrene oxide",
    smiles: "C1OC1c2ccccc2",
    molecularFormula: "C8H8O",
    role: "product",
    aliases: ["styrene oxide", "2-phenyloxirane"],
  },
  {
    canonicalName: "Ethylbenzene",
    smiles: "CCc1ccccc1",
    molecularFormula: "C8H10",
    role: "substrate",
    aliases: ["ethylbenzene"],
  },
  {
    canonicalName: "Phenylacetylene",
    smiles: "C#Cc1ccccc1",
    molecularFormula: "C8H6",
    role: "substrate",
    aliases: ["phenylacetylene", "ethynylbenzene"],
  },
  {
    canonicalName: "Stilbene",
    smiles: "c1ccc(/C=C/c2ccccc2)cc1",
    molecularFormula: "C14H12",
    role: "product",
    aliases: ["trans-stilbene", "stilbene", "(e)-stilbene"],
  },
  {
    canonicalName: "Benzil",
    smiles: "O=C(C(=O)c1ccccc1)c2ccccc2",
    molecularFormula: "C14H10O2",
    role: "product",
    aliases: ["benzil", "1,2-diphenylethane-1,2-dione"],
  },
  {
    canonicalName: "Benzoin",
    smiles: "O=C(c1ccccc1)C(O)c2ccccc2",
    molecularFormula: "C14H12O2",
    role: "product",
    aliases: ["benzoin", "2-hydroxy-1,2-diphenylethanone"],
  },
  {
    canonicalName: "9-Fluorenone",
    smiles: "O=C1c2ccccc2-c3ccccc13",
    molecularFormula: "C13H8O",
    role: "substrate",
    aliases: ["9-fluorenone", "fluorenone"],
  },
  {
    canonicalName: "9,10-Anthraquinone",
    smiles: "O=C1c2ccccc2C(=O)c3ccccc13",
    molecularFormula: "C14H8O2",
    role: "catalyst",
    aliases: ["9,10-anthraquinone", "anthraquinone"],
  },
  {
    canonicalName: "Chalcone",
    smiles: "O=C(/C=C/c1ccccc1)c1ccccc1",
    molecularFormula: "C15H12O",
    role: "substrate",
    aliases: ["chalcone", "trans-chalcone"],
  },
  {
    canonicalName: "Methyl cinnamate",
    smiles: "COC(=O)/C=C/c1ccccc1",
    molecularFormula: "C10H10O2",
    role: "product",
    aliases: ["methyl cinnamate", "methyl (e)-cinnamate"],
  },
  {
    canonicalName: "Methyl acrylate",
    smiles: "C=CC(=O)OC",
    molecularFormula: "C4H6O2",
    role: "substrate",
    aliases: ["methyl acrylate"],
  },
  {
    canonicalName: "Ethyl acrylate",
    smiles: "CCOC(=O)C=C",
    molecularFormula: "C5H8O2",
    role: "substrate",
    aliases: ["ethyl acrylate"],
  },
  {
    canonicalName: "Naphthalene",
    smiles: "c1ccc2ccccc2c1",
    molecularFormula: "C10H8",
    role: "substrate",
    aliases: ["naphthalene"],
  },
  {
    canonicalName: "1-Bromonaphthalene",
    smiles: "Brc1cccc2ccccc12",
    molecularFormula: "C10H7Br",
    role: "substrate",
    aliases: ["1-bromonaphthalene"],
  },
  {
    canonicalName: "2-Bromonaphthalene",
    smiles: "Brc1ccc2ccccc2c1",
    molecularFormula: "C10H7Br",
    role: "substrate",
    aliases: ["2-bromonaphthalene"],
  },

  // --- Cross-Coupling Substrates, Boronic Acids, Biaryls & Amines (28) ---
  {
    canonicalName: "Bromobenzene",
    smiles: "Brc1ccccc1",
    molecularFormula: "C6H5Br",
    role: "substrate",
    aliases: ["bromobenzene", "phenyl bromide"],
    caseSensitiveAliases: ["PhBr"],
  },
  {
    canonicalName: "Chlorobenzene",
    smiles: "Clc1ccccc1",
    molecularFormula: "C6H5Cl",
    role: "substrate",
    aliases: ["chlorobenzene", "phenyl chloride"],
    caseSensitiveAliases: ["PhCl"],
  },
  {
    canonicalName: "Iodobenzene",
    smiles: "Ic1ccccc1",
    molecularFormula: "C6H5I",
    role: "substrate",
    aliases: ["iodobenzene", "phenyl iodide"],
    caseSensitiveAliases: ["PhI"],
  },
  {
    canonicalName: "4-Bromoanisole",
    smiles: "COc1ccc(Br)cc1",
    molecularFormula: "C7H7BrO",
    role: "substrate",
    aliases: ["4-bromoanisole", "p-bromoanisole", "1-bromo-4-methoxybenzene"],
  },
  {
    canonicalName: "4-Chloroanisole",
    smiles: "COc1ccc(Cl)cc1",
    molecularFormula: "C7H7ClO",
    role: "substrate",
    aliases: ["4-chloroanisole", "p-chloroanisole", "1-chloro-4-methoxybenzene"],
  },
  {
    canonicalName: "4-Iodoanisole",
    smiles: "COc1ccc(I)cc1",
    molecularFormula: "C7H7IO",
    role: "substrate",
    aliases: ["4-iodoanisole", "p-iodoanisole", "1-iodo-4-methoxybenzene"],
  },
  {
    canonicalName: "4-Bromotoluene",
    smiles: "Cc1ccc(Br)cc1",
    molecularFormula: "C7H7Br",
    role: "substrate",
    aliases: ["4-bromotoluene", "p-bromotoluene", "1-bromo-4-methylbenzene"],
  },
  {
    canonicalName: "4-Bromoacetophenone",
    smiles: "CC(=O)c1ccc(Br)cc1",
    molecularFormula: "C8H7BrO",
    role: "substrate",
    aliases: ["4-bromoacetophenone", "p-bromoacetophenone"],
  },
  {
    canonicalName: "4-Bromobenzonitrile",
    smiles: "N#Cc1ccc(Br)cc1",
    molecularFormula: "C7H4BrN",
    role: "substrate",
    aliases: ["4-bromobenzonitrile", "p-bromobenzonitrile"],
  },
  {
    canonicalName: "Phenylboronic acid",
    smiles: "OB(O)c1ccccc1",
    molecularFormula: "C6H7BO2",
    role: "substrate",
    aliases: ["phenylboronic acid", "benzeneboronic acid"],
    caseSensitiveAliases: ["PhB(OH)2"],
  },
  {
    canonicalName: "4-Methoxyphenylboronic acid",
    smiles: "COc1ccc(B(O)O)cc1",
    molecularFormula: "C7H9BO3",
    role: "substrate",
    aliases: ["4-methoxyphenylboronic acid", "p-methoxyphenylboronic acid"],
  },
  {
    canonicalName: "4-Tolylboronic acid",
    smiles: "Cc1ccc(B(O)O)cc1",
    molecularFormula: "C7H9BO2",
    role: "substrate",
    aliases: ["4-tolylboronic acid", "p-tolylboronic acid", "4-methylphenylboronic acid"],
  },
  {
    canonicalName: "Biphenyl",
    smiles: "c1ccc(-c2ccccc2)cc1",
    molecularFormula: "C12H10",
    role: "product",
    aliases: ["biphenyl", "1,1'-biphenyl"],
  },
  {
    canonicalName: "4-Methoxybiphenyl",
    smiles: "COc1ccc(-c2ccccc2)cc1",
    molecularFormula: "C13H12O",
    role: "product",
    aliases: ["4-methoxybiphenyl", "4-methoxy-1,1'-biphenyl"],
  },
  {
    canonicalName: "4-Methylbiphenyl",
    smiles: "Cc1ccc(-c2ccccc2)cc1",
    molecularFormula: "C13H12",
    role: "product",
    aliases: ["4-methylbiphenyl", "4-methyl-1,1'-biphenyl"],
  },
  {
    canonicalName: "4-Acetylbiphenyl",
    smiles: "CC(=O)c1ccc(-c2ccccc2)cc1",
    molecularFormula: "C14H12O",
    role: "product",
    aliases: ["4-acetylbiphenyl"],
  },
  {
    canonicalName: "4-Cyanobiphenyl",
    smiles: "N#Cc1ccc(-c2ccccc2)cc1",
    molecularFormula: "C13H9N",
    role: "product",
    aliases: ["4-cyanobiphenyl", "biphenyl-4-carbonitrile"],
  },
  {
    canonicalName: "Aniline",
    smiles: "Nc1ccccc1",
    molecularFormula: "C6H7N",
    role: "substrate",
    aliases: ["aniline", "aminobenzene"],
    caseSensitiveAliases: ["PhNH2"],
  },
  {
    canonicalName: "Diphenylamine",
    smiles: "c1ccc(Nc2ccccc2)cc1",
    molecularFormula: "C12H11N",
    role: "product",
    aliases: ["diphenylamine", "n-phenylaniline"],
  },
  {
    canonicalName: "Morpholine",
    smiles: "C1COCCN1",
    molecularFormula: "C4H9NO",
    role: "substrate",
    aliases: ["morpholine"],
  },
  {
    canonicalName: "4-Phenylmorpholine",
    smiles: "c1ccc(N2CCOCC2)cc1",
    molecularFormula: "C10H13NO",
    role: "product",
    aliases: ["4-phenylmorpholine", "n-phenylmorpholine"],
  },
  {
    canonicalName: "Piperidine",
    smiles: "C1CCNCC1",
    molecularFormula: "C5H11N",
    role: "substrate",
    aliases: ["piperidine"],
  },
  {
    canonicalName: "Pyrrolidine",
    smiles: "C1CCNC1",
    molecularFormula: "C4H9N",
    role: "substrate",
    aliases: ["pyrrolidine"],
  },
  {
    canonicalName: "Benzylamine",
    smiles: "NCc1ccccc1",
    molecularFormula: "C7H9N",
    role: "substrate",
    aliases: ["benzylamine"],
  },
  {
    canonicalName: "Nitrobenzene",
    smiles: "[O-][N+](=O)c1ccccc1",
    molecularFormula: "C6H5NO2",
    role: "substrate",
    aliases: ["nitrobenzene"],
  },
  {
    canonicalName: "Phenol",
    smiles: "Oc1ccccc1",
    molecularFormula: "C6H6O",
    role: "substrate",
    aliases: ["phenol"],
    caseSensitiveAliases: ["PhOH"],
  },
  {
    canonicalName: "Anisole",
    smiles: "COc1ccccc1",
    molecularFormula: "C7H8O",
    role: "substrate",
    aliases: ["anisole", "methoxybenzene"],
  },
  {
    canonicalName: "Benzonitrile",
    smiles: "N#Cc1ccccc1",
    molecularFormula: "C7H5N",
    role: "substrate",
    aliases: ["benzonitrile", "cyanobenzene"],
    caseSensitiveAliases: ["PhCN"],
  },
  {
    canonicalName: "Indole",
    smiles: "c1ccc2[nH]ccc2c1",
    molecularFormula: "C8H7N",
    role: "substrate",
    aliases: ["indole", "1h-indole"],
  },
  {
    canonicalName: "Pyridine",
    smiles: "c1ccncc1",
    molecularFormula: "C5H5N",
    role: "reagent",
    aliases: ["pyridine"],
  },
  {
    canonicalName: "Fluorobenzene",
    smiles: "Fc1ccccc1",
    molecularFormula: "C6H5F",
    role: "substrate",
    aliases: ["fluorobenzene", "phenyl fluoride"],
    caseSensitiveAliases: ["PhF"],
  },
  {
    canonicalName: "Phenylboronic acid pinacol ester",
    smiles: "CC1(C)OB(c2ccccc2)OC1(C)C",
    molecularFormula: "C12H17BO2",
    role: "substrate",
    aliases: [
      "phenylboronic acid pinacol ester",
      "2-phenyl-4,4,5,5-tetramethyl-1,3,2-dioxaborolane",
    ],
    caseSensitiveAliases: ["PhBpin", "PhBPin"],
  },
  {
    canonicalName: "2-Bromopyridine",
    smiles: "Brc1ccccn1",
    molecularFormula: "C5H4BrN",
    role: "substrate",
    aliases: ["2-bromopyridine"],
  },
  {
    canonicalName: "3-Bromopyridine",
    smiles: "Brc1cccnc1",
    molecularFormula: "C5H4BrN",
    role: "substrate",
    aliases: ["3-bromopyridine"],
  },
  {
    canonicalName: "2-Bromothiophene",
    smiles: "Brc1cccs1",
    molecularFormula: "C4H3BrS",
    role: "substrate",
    aliases: ["2-bromothiophene"],
  },
  {
    canonicalName: "Thiophene",
    smiles: "c1ccsc1",
    molecularFormula: "C4H4S",
    role: "substrate",
    aliases: ["thiophene"],
  },
  {
    canonicalName: "Pyrrole",
    smiles: "c1cc[nH]c1",
    molecularFormula: "C4H5N",
    role: "substrate",
    aliases: ["pyrrole", "1h-pyrrole"],
  },
  {
    canonicalName: "Imidazole",
    smiles: "c1c[nH]cn1",
    molecularFormula: "C3H4N2",
    role: "reagent",
    aliases: ["imidazole", "1h-imidazole"],
  },
  {
    canonicalName: "Quinoline",
    smiles: "c1ccc2ncccc2c1",
    molecularFormula: "C9H7N",
    role: "substrate",
    aliases: ["quinoline"],
  },
  {
    canonicalName: "Isoquinoline",
    smiles: "c1ccc2cnccc2c1",
    molecularFormula: "C9H7N",
    role: "substrate",
    aliases: ["isoquinoline"],
  },
  {
    canonicalName: "Benzofuran",
    smiles: "c1ccc2occc2c1",
    molecularFormula: "C8H6O",
    role: "substrate",
    aliases: ["benzofuran", "1-benzofuran"],
  },
  {
    canonicalName: "Benzothiophene",
    smiles: "c1ccc2sccc2c1",
    molecularFormula: "C8H6S",
    role: "substrate",
    aliases: ["benzothiophene", "1-benzothiophene"],
  },
  {
    canonicalName: "Benzothiazole",
    smiles: "c1ccc2scnc2c1",
    molecularFormula: "C7H5NS",
    role: "substrate",
    aliases: ["benzothiazole", "1,3-benzothiazole"],
  },
  {
    canonicalName: "Benzoxazole",
    smiles: "c1ccc2ocnc2c1",
    molecularFormula: "C7H5NO",
    role: "substrate",
    aliases: ["benzoxazole", "1,3-benzoxazole"],
  },
  {
    canonicalName: "Benzimidazole",
    smiles: "c1ccc2[nH]cnc2c1",
    molecularFormula: "C7H6N2",
    role: "substrate",
    aliases: ["benzimidazole", "1h-benzimidazole"],
  },
  {
    canonicalName: "Carbazole",
    smiles: "c1ccc2c(c1)[nH]c1ccccc12",
    molecularFormula: "C12H9N",
    role: "substrate",
    aliases: ["carbazole", "9h-carbazole"],
  },

  // --- Common Laboratory Solvents (28) ---
  {
    canonicalName: "MeCN",
    smiles: "CC#N",
    molecularFormula: "C2H3N",
    role: "solvent",
    aliases: ["acetonitrile", "ch3cn"],
    caseSensitiveAliases: ["MeCN", "ACN"],
  },
  {
    canonicalName: "Toluene",
    smiles: "Cc1ccccc1",
    molecularFormula: "C7H8",
    role: "solvent",
    aliases: ["toluene", "methylbenzene"],
    caseSensitiveAliases: ["PhMe"],
  },
  {
    canonicalName: "DMF",
    smiles: "CN(C)C=O",
    molecularFormula: "C3H7NO",
    role: "solvent",
    aliases: ["n,n-dimethylformamide", "dimethylformamide"],
    caseSensitiveAliases: ["DMF"],
  },
  {
    canonicalName: "DMSO",
    smiles: "CS(=O)C",
    molecularFormula: "C2H6OS",
    role: "solvent",
    aliases: ["dimethyl sulfoxide", "dimethylsulfoxide"],
    caseSensitiveAliases: ["DMSO"],
  },
  {
    canonicalName: "THF",
    smiles: "C1CCOC1",
    molecularFormula: "C4H8O",
    role: "solvent",
    aliases: ["tetrahydrofuran"],
    caseSensitiveAliases: ["THF"],
  },
  {
    canonicalName: "2-MeTHF",
    smiles: "CC1CCCO1",
    molecularFormula: "C5H10O",
    role: "solvent",
    aliases: ["2-methyltetrahydrofuran", "2-methf"],
    caseSensitiveAliases: ["2-MeTHF"],
  },
  {
    canonicalName: "1,4-Dioxane",
    smiles: "C1COCCO1",
    molecularFormula: "C4H8O2",
    role: "solvent",
    aliases: ["1,4-dioxane", "dioxane"],
  },
  {
    canonicalName: "MeOH",
    smiles: "CO",
    molecularFormula: "CH4O",
    role: "solvent",
    aliases: ["methanol", "ch3oh"],
    caseSensitiveAliases: ["MeOH"],
  },
  {
    canonicalName: "EtOH",
    smiles: "CCO",
    molecularFormula: "C2H6O",
    role: "solvent",
    aliases: ["ethanol", "ch3ch2oh"],
    caseSensitiveAliases: ["EtOH"],
  },
  {
    canonicalName: "iPrOH",
    smiles: "CC(C)O",
    molecularFormula: "C3H8O",
    role: "solvent",
    aliases: ["isopropanol", "2-propanol", "isopropyl alcohol", "i-proh", "ipa"],
    caseSensitiveAliases: ["iPrOH"],
  },
  {
    canonicalName: "1-Butanol",
    smiles: "CCCCO",
    molecularFormula: "C4H10O",
    role: "solvent",
    aliases: ["1-butanol", "n-butanol"],
    caseSensitiveAliases: ["n-BuOH"],
  },
  {
    canonicalName: "t-BuOH",
    smiles: "CC(C)(C)O",
    molecularFormula: "C4H10O",
    role: "solvent",
    aliases: ["tert-butanol", "tert-butyl alcohol", "2-methyl-2-propanol"],
    caseSensitiveAliases: ["t-BuOH", "tBuOH"],
  },
  {
    canonicalName: "H2O",
    smiles: "O",
    molecularFormula: "H2O",
    role: "solvent",
    aliases: ["deionized water", "water"],
    caseSensitiveAliases: ["H2O"],
  },
  {
    canonicalName: "DCM",
    smiles: "ClCCl",
    molecularFormula: "CH2Cl2",
    role: "solvent",
    aliases: ["dichloromethane", "methylene chloride"],
    caseSensitiveAliases: ["DCM", "CH2Cl2"],
  },
  {
    canonicalName: "DCE",
    smiles: "ClCCCl",
    molecularFormula: "C2H4Cl2",
    role: "solvent",
    aliases: ["1,2-dichloroethane"],
    caseSensitiveAliases: ["DCE"],
  },
  {
    canonicalName: "Chloroform",
    smiles: "ClC(Cl)Cl",
    molecularFormula: "CHCl3",
    role: "solvent",
    aliases: ["chloroform"],
    caseSensitiveAliases: ["CHCl3"],
  },
  {
    canonicalName: "CDCl3",
    smiles: "[2H]C(Cl)(Cl)Cl",
    molecularFormula: "CDCl3",
    role: "solvent",
    aliases: ["deuterated chloroform", "chloroform-d"],
    caseSensitiveAliases: ["CDCl3"],
  },
  {
    canonicalName: "EtOAc",
    smiles: "CCOC(=O)C",
    molecularFormula: "C4H8O2",
    role: "solvent",
    aliases: ["ethyl acetate"],
    caseSensitiveAliases: ["EtOAc", "EA"],
  },
  {
    canonicalName: "Acetone",
    smiles: "CC(=O)C",
    molecularFormula: "C3H6O",
    role: "solvent",
    aliases: ["acetone", "propan-2-one"],
  },
  {
    canonicalName: "DMAc",
    smiles: "CC(=O)N(C)C",
    molecularFormula: "C4H9NO",
    role: "solvent",
    aliases: ["n,n-dimethylacetamide", "dimethylacetamide"],
    caseSensitiveAliases: ["DMAc", "DMA"],
  },
  {
    canonicalName: "NMP",
    smiles: "CN1CCCC1=O",
    molecularFormula: "C5H9NO",
    role: "solvent",
    aliases: ["n-methyl-2-pyrrolidone", "n-methylpyrrolidone"],
    caseSensitiveAliases: ["NMP"],
  },
  {
    canonicalName: "Diethyl ether",
    smiles: "CCOCC",
    molecularFormula: "C4H10O",
    role: "solvent",
    aliases: ["diethyl ether"],
    caseSensitiveAliases: ["Et2O"],
  },
  {
    canonicalName: "MTBE",
    smiles: "COC(C)(C)C",
    molecularFormula: "C5H12O",
    role: "solvent",
    aliases: ["methyl tert-butyl ether"],
    caseSensitiveAliases: ["MTBE"],
  },
  {
    canonicalName: "DME",
    smiles: "COCCOC",
    molecularFormula: "C4H10O2",
    role: "solvent",
    aliases: ["1,2-dimethoxyethane", "glyme"],
    caseSensitiveAliases: ["DME"],
  },
  {
    canonicalName: "n-Hexane",
    smiles: "CCCCCC",
    molecularFormula: "C6H14",
    role: "solvent",
    aliases: ["n-hexane", "hexane"],
  },
  {
    canonicalName: "Cyclohexane",
    smiles: "C1CCCCC1",
    molecularFormula: "C6H12",
    role: "solvent",
    aliases: ["cyclohexane"],
  },
  {
    canonicalName: "p-Xylene",
    smiles: "Cc1ccc(C)cc1",
    molecularFormula: "C8H10",
    role: "solvent",
    aliases: ["p-xylene", "xylene"],
  },
  {
    canonicalName: "Acetic acid",
    smiles: "CC(=O)O",
    molecularFormula: "C2H4O2",
    role: "solvent",
    aliases: ["acetic acid"],
    caseSensitiveAliases: ["AcOH", "HOAc"],
  },
  {
    canonicalName: "Benzene",
    smiles: "c1ccccc1",
    molecularFormula: "C6H6",
    role: "solvent",
    aliases: ["benzene"],
    caseSensitiveAliases: ["PhH"],
  },
  {
    canonicalName: "HFIP",
    smiles: "OC(C(F)(F)F)C(F)(F)F",
    molecularFormula: "C3H2F6O",
    role: "solvent",
    aliases: [
      "1,1,1,3,3,3-hexafluoro-2-propanol",
      "hexafluoroisopropanol",
    ],
    caseSensitiveAliases: ["HFIP"],
  },
  {
    canonicalName: "TFE",
    smiles: "OCC(F)(F)F",
    molecularFormula: "C2H3F3O",
    role: "solvent",
    aliases: ["2,2,2-trifluoroethanol", "trifluoroethanol"],
    caseSensitiveAliases: ["TFE"],
  },
  {
    canonicalName: "PhCF3",
    smiles: "FC(F)(F)c1ccccc1",
    molecularFormula: "C7H5F3",
    role: "solvent",
    aliases: ["trifluorotoluene", "(trifluoromethyl)benzene"],
    caseSensitiveAliases: ["PhCF3"],
  },
  {
    canonicalName: "CPME",
    smiles: "COC1CCCC1",
    molecularFormula: "C6H12O",
    role: "solvent",
    aliases: ["cyclopentyl methyl ether"],
    caseSensitiveAliases: ["CPME"],
  },
  {
    canonicalName: "Sulfolane",
    smiles: "O=S1(=O)CCCC1",
    molecularFormula: "C4H8O2S",
    role: "solvent",
    aliases: ["sulfolane", "tetramethylene sulfone"],
  },
  {
    canonicalName: "Propylene carbonate",
    smiles: "CC1COC(=O)O1",
    molecularFormula: "C4H6O3",
    role: "solvent",
    aliases: ["propylene carbonate"],
  },

  // --- Bases, Oxidants, Reductants, Catalysts & Ligands (48) ---
  {
    canonicalName: "TEMPO",
    smiles: "CC1(C)CCCC(C)(C)N1[O]",
    molecularFormula: "C9H18NO",
    role: "catalyst",
    aliases: ["2,2,6,6-tetramethylpiperidine-1-oxyl"],
    caseSensitiveAliases: ["TEMPO"],
  },
  {
    canonicalName: "ABNO",
    smiles: "[O]N1C2CCCC1CCC2",
    molecularFormula: "C8H14NO",
    role: "catalyst",
    aliases: ["9-azabicyclo[3.3.1]nonane n-oxyl"],
    caseSensitiveAliases: ["ABNO"],
  },
  {
    canonicalName: "NHPI",
    smiles: "ON1C(=O)c2ccccc2C1=O",
    molecularFormula: "C8H5NO3",
    role: "catalyst",
    aliases: ["n-hydroxyphthalimide"],
    caseSensitiveAliases: ["NHPI"],
  },
  {
    canonicalName: "K2CO3",
    smiles: "[K+].[K+].[O-]C([O-])=O",
    molecularFormula: "K2CO3",
    role: "reagent",
    aliases: ["potassium carbonate"],
    caseSensitiveAliases: ["K2CO3"],
  },
  {
    canonicalName: "Cs2CO3",
    smiles: "[Cs+].[Cs+].[O-]C([O-])=O",
    molecularFormula: "Cs2CO3",
    role: "reagent",
    aliases: ["cesium carbonate", "caesium carbonate"],
    caseSensitiveAliases: ["Cs2CO3"],
  },
  {
    canonicalName: "Na2CO3",
    smiles: "[Na+].[Na+].[O-]C([O-])=O",
    molecularFormula: "Na2CO3",
    role: "reagent",
    aliases: ["sodium carbonate"],
    caseSensitiveAliases: ["Na2CO3"],
  },
  {
    canonicalName: "NaHCO3",
    smiles: "[Na+].OC([O-])=O",
    molecularFormula: "NaHCO3",
    role: "reagent",
    aliases: ["sodium bicarbonate", "sodium hydrogen carbonate"],
    caseSensitiveAliases: ["NaHCO3"],
  },
  {
    canonicalName: "KOH",
    smiles: "[K+].[OH-]",
    molecularFormula: "KOH",
    role: "reagent",
    aliases: ["potassium hydroxide"],
    caseSensitiveAliases: ["KOH"],
  },
  {
    canonicalName: "NaOH",
    smiles: "[Na+].[OH-]",
    molecularFormula: "NaOH",
    role: "reagent",
    aliases: ["sodium hydroxide"],
    caseSensitiveAliases: ["NaOH"],
  },
  {
    canonicalName: "KOtBu",
    smiles: "[K+].CC(C)(C)[O-]",
    molecularFormula: "C4H9KO",
    role: "reagent",
    aliases: ["potassium tert-butoxide"],
    caseSensitiveAliases: ["KOtBu", "t-BuOK", "tBuOK"],
  },
  {
    canonicalName: "NaOtBu",
    smiles: "[Na+].CC(C)(C)[O-]",
    molecularFormula: "C4H9NaO",
    role: "reagent",
    aliases: ["sodium tert-butoxide"],
    caseSensitiveAliases: ["NaOtBu", "t-BuONa", "tBuONa"],
  },
  {
    canonicalName: "K3PO4",
    smiles: "[K+].[K+].[K+].[O-]P([O-])([O-])=O",
    molecularFormula: "K3PO4",
    role: "reagent",
    aliases: ["potassium phosphate", "tripotassium phosphate"],
    caseSensitiveAliases: ["K3PO4"],
  },
  {
    canonicalName: "KOAc",
    smiles: "[K+].CC([O-])=O",
    molecularFormula: "C2H3KO2",
    role: "reagent",
    aliases: ["potassium acetate"],
    caseSensitiveAliases: ["KOAc"],
  },
  {
    canonicalName: "NaOAc",
    smiles: "[Na+].CC([O-])=O",
    molecularFormula: "C2H3NaO2",
    role: "reagent",
    aliases: ["sodium acetate"],
    caseSensitiveAliases: ["NaOAc"],
  },
  {
    canonicalName: "CsF",
    smiles: "[Cs+].[F-]",
    molecularFormula: "CsF",
    role: "reagent",
    aliases: ["cesium fluoride"],
    caseSensitiveAliases: ["CsF"],
  },
  {
    canonicalName: "KF",
    smiles: "[K+].[F-]",
    molecularFormula: "KF",
    role: "reagent",
    aliases: ["potassium fluoride"],
    caseSensitiveAliases: ["KF"],
  },
  {
    canonicalName: "Et3N",
    smiles: "CCN(CC)CC",
    molecularFormula: "C6H15N",
    role: "reagent",
    aliases: ["triethylamine"],
    caseSensitiveAliases: ["Et3N", "TEA", "NEt3"],
  },
  {
    canonicalName: "DIPEA",
    smiles: "CCN(C(C)C)C(C)C",
    molecularFormula: "C8H19N",
    role: "reagent",
    aliases: ["n,n-diisopropylethylamine", "diisopropylethylamine"],
    caseSensitiveAliases: ["DIPEA", "iPr2NEt"],
  },
  {
    canonicalName: "DBU",
    smiles: "C1CCN2CCCN=C2CC1",
    molecularFormula: "C9H16N2",
    role: "reagent",
    aliases: ["1,8-diazabicyclo[5.4.0]undec-7-ene"],
    caseSensitiveAliases: ["DBU"],
  },
  {
    canonicalName: "DABCO",
    smiles: "C1CN2CCN1CC2",
    molecularFormula: "C6H12N2",
    role: "reagent",
    aliases: ["1,4-diazabicyclo[2.2.2]octane"],
    caseSensitiveAliases: ["DABCO"],
  },
  {
    canonicalName: "DMAP",
    smiles: "CN(C)c1ccncc1",
    molecularFormula: "C7H10N2",
    role: "reagent",
    aliases: ["4-dimethylaminopyridine", "4-(dimethylamino)pyridine"],
    caseSensitiveAliases: ["DMAP"],
  },
  {
    canonicalName: "2,6-Lutidine",
    smiles: "Cc1cccc(C)n1",
    molecularFormula: "C7H9N",
    role: "reagent",
    aliases: ["2,6-lutidine", "2,6-dimethylpyridine"],
  },
  {
    canonicalName: "TBHP",
    smiles: "CC(C)(C)OO",
    molecularFormula: "C4H10O2",
    role: "reagent",
    aliases: ["tert-butyl hydroperoxide"],
    caseSensitiveAliases: ["TBHP"],
  },
  {
    canonicalName: "H2O2",
    smiles: "OO",
    molecularFormula: "H2O2",
    role: "reagent",
    aliases: ["hydrogen peroxide"],
    caseSensitiveAliases: ["H2O2"],
  },
  {
    canonicalName: "O2",
    smiles: "O=O",
    molecularFormula: "O2",
    role: "reagent",
    aliases: ["molecular oxygen"],
    caseSensitiveAliases: ["O2"],
  },
  {
    canonicalName: "H2",
    smiles: "[H][H]",
    molecularFormula: "H2",
    role: "reagent",
    aliases: ["molecular hydrogen"],
    caseSensitiveAliases: ["H2"],
  },
  {
    canonicalName: "Formic acid",
    smiles: "O=CO",
    molecularFormula: "CH2O2",
    role: "reagent",
    aliases: ["formic acid"],
    caseSensitiveAliases: ["HCOOH"],
  },
  {
    canonicalName: "NaBH4",
    smiles: "[Na+].[BH4-]",
    molecularFormula: "BH4Na",
    role: "reagent",
    aliases: ["sodium borohydride"],
    caseSensitiveAliases: ["NaBH4"],
  },
  {
    canonicalName: "mCPBA",
    smiles: "OOC(=O)c1cccc(Cl)c1",
    molecularFormula: "C7H5ClO3",
    role: "reagent",
    aliases: ["3-chloroperbenzoic acid", "meta-chloroperoxybenzoic acid"],
    caseSensitiveAliases: ["mCPBA", "m-CPBA"],
  },
  {
    canonicalName: "NBS",
    smiles: "O=C1CCC(=O)N1Br",
    molecularFormula: "C4H4BrNO2",
    role: "reagent",
    aliases: ["n-bromosuccinimide"],
    caseSensitiveAliases: ["NBS"],
  },
  {
    canonicalName: "AIBN",
    smiles: "CC(C)(C#N)N=NC(C)(C)C#N",
    molecularFormula: "C8H12N4",
    role: "reagent",
    aliases: ["azobisisobutyronitrile"],
    caseSensitiveAliases: ["AIBN"],
  },
  {
    canonicalName: "TFA",
    smiles: "OC(=O)C(F)(F)F",
    molecularFormula: "C2HF3O2",
    role: "reagent",
    aliases: ["trifluoroacetic acid"],
    caseSensitiveAliases: ["TFA"],
  },
  {
    canonicalName: "TsOH",
    smiles: "Cc1ccc(S(=O)(=O)O)cc1",
    molecularFormula: "C7H8O3S",
    role: "catalyst",
    aliases: ["p-toluenesulfonic acid", "4-methylbenzenesulfonic acid"],
    caseSensitiveAliases: ["TsOH", "p-TsOH"],
  },
  {
    canonicalName: "Pd(OAc)2",
    smiles: "CC(=O)O[Pd]OC(C)=O",
    molecularFormula: "C4H6O4Pd",
    role: "catalyst",
    aliases: ["palladium(ii) acetate", "palladium acetate"],
    caseSensitiveAliases: ["Pd(OAc)2"],
  },
  {
    canonicalName: "PdCl2",
    smiles: "Cl[Pd]Cl",
    molecularFormula: "Cl2Pd",
    role: "catalyst",
    aliases: ["palladium(ii) chloride"],
    caseSensitiveAliases: ["PdCl2"],
  },
  {
    canonicalName: "Pd(PPh3)4",
    smiles: "[Pd].c1ccc(P(c2ccccc2)c3ccccc3)cc1",
    molecularFormula: "C72H60P4Pd",
    role: "catalyst",
    aliases: ["tetrakis(triphenylphosphine)palladium(0)"],
    caseSensitiveAliases: ["Pd(PPh3)4"],
  },
  {
    canonicalName: "Pd2(dba)3",
    smiles: "[Pd].[Pd].O=C(/C=C/c1ccccc1)/C=C/c2ccccc2",
    molecularFormula: "C51H42O3Pd2",
    role: "catalyst",
    aliases: ["tris(dibenzylideneacetone)dipalladium(0)"],
    caseSensitiveAliases: ["Pd2(dba)3"],
  },
  {
    canonicalName: "Pd/C",
    smiles: "[Pd].[C]",
    molecularFormula: "Pd/C",
    role: "catalyst",
    aliases: ["palladium on carbon"],
    caseSensitiveAliases: ["Pd/C"],
  },
  {
    canonicalName: "Pt/C",
    smiles: "[Pt].[C]",
    molecularFormula: "Pt/C",
    role: "catalyst",
    aliases: ["platinum on carbon"],
    caseSensitiveAliases: ["Pt/C"],
  },
  {
    canonicalName: "Au-Pd/TiO2",
    smiles: "[Au].[Pd].O=[Ti]=O",
    molecularFormula: "Au-Pd/TiO2",
    role: "catalyst",
    aliases: [],
    caseSensitiveAliases: ["Au-Pd/TiO2"],
  },
  {
    canonicalName: "Au/TiO2",
    smiles: "[Au].O=[Ti]=O",
    molecularFormula: "Au/TiO2",
    role: "catalyst",
    aliases: [],
    caseSensitiveAliases: ["Au/TiO2"],
  },
  {
    canonicalName: "TiO2",
    smiles: "O=[Ti]=O",
    molecularFormula: "TiO2",
    role: "catalyst",
    aliases: ["titanium dioxide", "titania"],
    caseSensitiveAliases: ["TiO2"],
  },
  {
    canonicalName: "CeO2",
    smiles: "O=[Ce]=O",
    molecularFormula: "CeO2",
    role: "catalyst",
    aliases: ["cerium dioxide", "ceria"],
    caseSensitiveAliases: ["CeO2"],
  },
  {
    canonicalName: "CuBr2",
    smiles: "Br[Cu]Br",
    molecularFormula: "Br2Cu",
    role: "catalyst",
    aliases: ["copper(ii) bromide", "cupric bromide"],
    caseSensitiveAliases: ["CuBr2"],
  },
  {
    canonicalName: "CuCl2",
    smiles: "Cl[Cu]Cl",
    molecularFormula: "Cl2Cu",
    role: "catalyst",
    aliases: ["copper(ii) chloride", "cupric chloride"],
    caseSensitiveAliases: ["CuCl2"],
  },
  {
    canonicalName: "CuI",
    smiles: "[Cu]I",
    molecularFormula: "CuI",
    role: "catalyst",
    aliases: ["copper(i) iodide", "cuprous iodide"],
    caseSensitiveAliases: ["CuI"],
  },
  {
    canonicalName: "Cu(OAc)2",
    smiles: "CC(=O)O[Cu]OC(C)=O",
    molecularFormula: "C4H6CuO4",
    role: "catalyst",
    aliases: ["copper(ii) acetate", "cupric acetate"],
    caseSensitiveAliases: ["Cu(OAc)2"],
  },
  {
    canonicalName: "NiCl2",
    smiles: "Cl[Ni]Cl",
    molecularFormula: "Cl2Ni",
    role: "catalyst",
    aliases: ["nickel(ii) chloride"],
    caseSensitiveAliases: ["NiCl2"],
  },
  {
    canonicalName: "FeCl3",
    smiles: "Cl[Fe](Cl)Cl",
    molecularFormula: "Cl3Fe",
    role: "catalyst",
    aliases: ["iron(iii) chloride", "ferric chloride"],
    caseSensitiveAliases: ["FeCl3"],
  },
  {
    canonicalName: "PPh3",
    smiles: "c1ccc(P(c2ccccc2)c3ccccc3)cc1",
    molecularFormula: "C18H15P",
    role: "ligand",
    aliases: ["triphenylphosphine"],
    caseSensitiveAliases: ["PPh3"],
  },
  {
    canonicalName: "2,2'-Bipyridine",
    smiles: "c1ccnc(-c2ccccn2)c1",
    molecularFormula: "C10H8N2",
    role: "ligand",
    aliases: ["2,2'-bipyridine", "2,2-bipyridine"],
    caseSensitiveAliases: ["bpy"],
  },
  {
    canonicalName: "1,10-Phenanthroline",
    smiles: "c1cnc2c3ncccc3ccc2c1",
    molecularFormula: "C12H8N2",
    role: "ligand",
    aliases: ["1,10-phenanthroline"],
    caseSensitiveAliases: ["phen"],
  },
  {
    canonicalName: "XPhos",
    smiles: "CC(C)c1cc(C(C)C)c(-c2ccccc2P(C2CCCCC2)C2CCCCC2)c(C(C)C)c1",
    molecularFormula: "C33H49P",
    role: "ligand",
    aliases: ["xphos", "2-dicyclohexylphosphino-2',4',6'-triisopropylbiphenyl"],
    caseSensitiveAliases: ["XPhos"],
  },
  {
    canonicalName: "SPhos",
    smiles: "COc1cccc(OC)c1-c1ccccc1P(C1CCCCC1)C1CCCCC1",
    molecularFormula: "C26H35O2P",
    role: "ligand",
    aliases: ["sphos", "2-dicyclohexylphosphino-2',6'-dimethoxybiphenyl"],
    caseSensitiveAliases: ["SPhos"],
  },
  {
    canonicalName: "RuPhos",
    smiles: "CC(C)Oc1cccc(OC(C)C)c1-c1ccccc1P(C1CCCCC1)C1CCCCC1",
    molecularFormula: "C30H43O2P",
    role: "ligand",
    aliases: ["ruphos", "2-dicyclohexylphosphino-2',6'-diisopropoxybiphenyl"],
    caseSensitiveAliases: ["RuPhos"],
  },
  {
    canonicalName: "DavePhos",
    smiles: "CN(C)c1ccccc1-c1ccccc1P(C1CCCCC1)C1CCCCC1",
    molecularFormula: "C26H36NP",
    role: "ligand",
    aliases: [
      "davephos",
      "2-dicyclohexylphosphino-2'-(n,n-dimethylamino)biphenyl",
    ],
    caseSensitiveAliases: ["DavePhos"],
  },
  {
    canonicalName: "JohnPhos",
    smiles: "CC(C)(C)P(c1ccccc1-c1ccccc1)C(C)(C)C",
    molecularFormula: "C20H27P",
    role: "ligand",
    aliases: ["johnphos", "(2-biphenyl)di-tert-butylphosphine"],
    caseSensitiveAliases: ["JohnPhos"],
  },
  {
    canonicalName: "BrettPhos",
    smiles:
      "COc1ccc(OC)c(-c2c(C(C)C)cc(C(C)C)cc2C(C)C)c1P(C1CCCCC1)C1CCCCC1",
    molecularFormula: "C35H53O2P",
    role: "ligand",
    aliases: [
      "brettphos",
      "2-(dicyclohexylphosphino)3,6-dimethoxy-2',4',6'-triisopropyl-1,1'-biphenyl",
    ],
    caseSensitiveAliases: ["BrettPhos"],
  },
  {
    canonicalName: "Xantphos",
    smiles:
      "CC1(C)c2cccc(P(c3ccccc3)c3ccccc3)c2Oc2c(P(c3ccccc3)c3ccccc3)cccc21",
    molecularFormula: "C39H32OP2",
    role: "ligand",
    aliases: [
      "xantphos",
      "4,5-bis(diphenylphosphino)-9,9-dimethylxanthene",
    ],
    caseSensitiveAliases: ["Xantphos"],
  },
  {
    canonicalName: "BINAP",
    smiles:
      "c1ccc(P(c2ccccc2)c2ccc3ccccc3c2-c2c(P(c3ccccc3)c3ccccc3)ccc3ccccc23)cc1",
    molecularFormula: "C44H32P2",
    role: "ligand",
    aliases: [
      "binap",
      "2,2'-bis(diphenylphosphino)-1,1'-binaphthyl",
      "(r)-binap",
      "(s)-binap",
      "rac-binap",
    ],
    caseSensitiveAliases: ["BINAP"],
  },
  {
    canonicalName: "PCy3",
    smiles: "C1CCC(CC1)P(C1CCCCC1)C1CCCCC1",
    molecularFormula: "C18H33P",
    role: "ligand",
    aliases: ["tricyclohexylphosphine"],
    caseSensitiveAliases: ["PCy3"],
  },
  {
    canonicalName: "P(t-Bu)3",
    smiles: "CC(C)(C)P(C(C)(C)C)C(C)(C)C",
    molecularFormula: "C12H27P",
    role: "ligand",
    aliases: ["tri-tert-butylphosphine"],
    caseSensitiveAliases: ["P(t-Bu)3", "PtBu3"],
  },
  {
    canonicalName: "P(o-tol)3",
    smiles: "Cc1ccccc1P(c1ccccc1C)c1ccccc1C",
    molecularFormula: "C21H21P",
    role: "ligand",
    aliases: ["tri(o-tolyl)phosphine", "tri-o-tolylphosphine"],
    caseSensitiveAliases: ["P(o-tol)3"],
  },
  {
    canonicalName: "dppe",
    smiles: "c1ccc(P(CCP(c2ccccc2)c2ccccc2)c2ccccc2)cc1",
    molecularFormula: "C26H24P2",
    role: "ligand",
    aliases: ["1,2-bis(diphenylphosphino)ethane"],
    caseSensitiveAliases: ["dppe", "DPPE"],
  },
  {
    canonicalName: "dppp",
    smiles: "c1ccc(P(CCCP(c2ccccc2)c2ccccc2)c2ccccc2)cc1",
    molecularFormula: "C27H26P2",
    role: "ligand",
    aliases: ["1,3-bis(diphenylphosphino)propane"],
    caseSensitiveAliases: ["dppp", "DPPP"],
  },
  {
    canonicalName: "dppb",
    smiles: "c1ccc(P(CCCCP(c2ccccc2)c2ccccc2)c2ccccc2)cc1",
    molecularFormula: "C28H28P2",
    role: "ligand",
    aliases: ["1,4-bis(diphenylphosphino)butane"],
    caseSensitiveAliases: ["dppb", "DPPB"],
  },
  {
    canonicalName: "TMEDA",
    smiles: "CN(C)CCN(C)C",
    molecularFormula: "C6H16N2",
    role: "ligand",
    aliases: [
      "n,n,n',n'-tetramethylethylenediamine",
      "tetramethylethylenediamine",
    ],
    caseSensitiveAliases: ["TMEDA"],
  },
  {
    canonicalName: "Eosin Y",
    smiles: "O=C1OC2(c3ccccc31)c1cc(Br)c(O)c(Br)c1Oc1c2cc(Br)c(O)c1Br",
    molecularFormula: "C20H8Br4O5",
    role: "catalyst",
    aliases: ["eosin y", "2',4',5',7'-tetrabromofluorescein"],
  },
  {
    canonicalName: "Rose Bengal",
    smiles:
      "O=C1OC2(c3c(Cl)c(Cl)c(Cl)c(Cl)c31)c1cc(I)c(O)c(I)c1Oc1c2cc(I)c(O)c1I",
    molecularFormula: "C20H4Cl4I4O5",
    role: "catalyst",
    aliases: [
      "rose bengal",
      "4,5,6,7-tetrachloro-2',4',5',7'-tetraiodofluorescein",
    ],
  },
  {
    canonicalName: "Methylene Blue",
    smiles: "CN(C)C1=CC2=C(C=C1)N=C1C=CC(=[N+](C)C)C=C1S2.[Cl-]",
    molecularFormula: "C16H18ClN3S",
    role: "catalyst",
    aliases: ["methylene blue", "methylthioninium chloride"],
  },
  {
    canonicalName: "9-Mesityl-10-methylacridinium (Mes-Acr+)",
    smiles: "Cc1cc(C)c(-c2c3ccccc3[n+](C)c3ccccc23)c(C)c1",
    molecularFormula: "C23H22N+",
    role: "catalyst",
    aliases: [
      "9-mesityl-10-methylacridinium",
      "fukuzumi photocatalyst",
      "acridinium",
    ],
    caseSensitiveAliases: [
      "Mes-Acr+",
      "Mes-Acr-Me+",
      "Mes-Acr+ClO4-",
      "Mes-Acr+BF4-",
      "Mes-Acr",
    ],
  },
  {
    canonicalName: "4CzIPN",
    smiles:
      "N#Cc1c(-n2c3ccccc3c3ccccc32)c(-n2c3ccccc3c3ccccc32)c(C#N)c(-n2c3ccccc3c3ccccc32)c1-n1c2ccccc2c2ccccc21",
    molecularFormula: "C56H32N6",
    role: "catalyst",
    aliases: [
      "2,4,5,6-tetra(9h-carbazol-9-yl)isophthalonitrile",
      "1,2,3,5-tetrakis(carbazol-9-yl)-4,6-dicyanobenzene",
    ],
    caseSensitiveAliases: ["4CzIPN"],
  },
  {
    canonicalName: "Rhodamine B",
    smiles:
      "CCN(CC)C1=CC2=C(C=C1)C(c1ccccc1C(=O)O)=C1C=CC(=[N+](CC)CC)C=C1O2.[Cl-]",
    molecularFormula: "C28H31ClN2O3",
    role: "catalyst",
    aliases: ["rhodamine b"],
  },
  {
    canonicalName: "Fluorescein",
    smiles: "O=C1OC2(c3ccccc31)c1ccc(O)cc1Oc1cc(O)ccc12",
    molecularFormula: "C20H12O5",
    role: "catalyst",
    aliases: ["fluorescein"],
  },
  {
    canonicalName: "Riboflavin",
    smiles: "Cc1cc2c(cc1C)N(CC(O)C(O)C(O)CO)C1=NC(=O)NC(=O)C1=N2",
    molecularFormula: "C17H20N4O6",
    role: "catalyst",
    aliases: ["riboflavin", "vitamin b2"],
  },
  {
    canonicalName: "Thioxanthone",
    smiles: "O=C1c2ccccc2Sc2ccccc21",
    molecularFormula: "C13H8OS",
    role: "catalyst",
    aliases: ["thioxanthone", "9h-thioxanthen-9-one"],
  },
  {
    canonicalName: "Xanthone",
    smiles: "O=C1c2ccccc2Oc2ccccc21",
    molecularFormula: "C13H8O2",
    role: "catalyst",
    aliases: ["xanthone", "9h-xanthen-9-one"],
  },
  {
    canonicalName: "MnO2",
    smiles: "O=[Mn]=O",
    molecularFormula: "MnO2",
    role: "catalyst",
    aliases: ["manganese dioxide", "manganese(iv) oxide"],
    caseSensitiveAliases: ["MnO2"],
  },
  {
    canonicalName: "ZnO",
    smiles: "O=[Zn]",
    molecularFormula: "ZnO",
    role: "catalyst",
    aliases: ["zinc oxide"],
    caseSensitiveAliases: ["ZnO"],
  },
  {
    canonicalName: "ZrO2",
    smiles: "O=[Zr]=O",
    molecularFormula: "ZrO2",
    role: "catalyst",
    aliases: ["zirconium dioxide", "zirconia"],
    caseSensitiveAliases: ["ZrO2"],
  },
  {
    canonicalName: "WO3",
    smiles: "O=[W](=O)=O",
    molecularFormula: "WO3",
    role: "catalyst",
    aliases: ["tungsten trioxide", "tungsten(vi) oxide"],
    caseSensitiveAliases: ["WO3"],
  },
  {
    canonicalName: "V2O5",
    smiles: "O=[V](=O)O[V](=O)=O",
    molecularFormula: "V2O5",
    role: "catalyst",
    aliases: ["vanadium pentoxide", "vanadium(v) oxide"],
    caseSensitiveAliases: ["V2O5"],
  },
  {
    canonicalName: "CuO",
    smiles: "[Cu]=O",
    molecularFormula: "CuO",
    role: "catalyst",
    aliases: ["copper(ii) oxide", "cupric oxide"],
    caseSensitiveAliases: ["CuO"],
  },
  {
    canonicalName: "Cu2O",
    smiles: "[Cu]O[Cu]",
    molecularFormula: "Cu2O",
    role: "catalyst",
    aliases: ["copper(i) oxide", "cuprous oxide"],
    caseSensitiveAliases: ["Cu2O"],
  },
  {
    canonicalName: "NCS",
    smiles: "O=C1CCC(=O)N1Cl",
    molecularFormula: "C4H4ClNO2",
    role: "reagent",
    aliases: ["n-chlorosuccinimide"],
    caseSensitiveAliases: ["NCS"],
  },
  {
    canonicalName: "NIS",
    smiles: "O=C1CCC(=O)N1I",
    molecularFormula: "C4H4INO2",
    role: "reagent",
    aliases: ["n-iodosuccinimide"],
    caseSensitiveAliases: ["NIS"],
  },
  {
    canonicalName: "Selectfluor",
    smiles: "ClC[N+]12CC[N+](F)(CC1)CC2.F[B-](F)(F)F.F[B-](F)(F)F",
    molecularFormula: "C7H14B2ClF9N2",
    role: "reagent",
    aliases: [
      "selectfluor",
      "1-chloromethyl-4-fluoro-1,4-diazoniabicyclo[2.2.2]octane bis(tetrafluoroborate)",
    ],
    caseSensitiveAliases: ["F-TEDA-BF4"],
  },
  {
    canonicalName: "NFSI",
    smiles: "FN(S(=O)(=O)c1ccccc1)S(=O)(=O)c1ccccc1",
    molecularFormula: "C12H10FNO4S2",
    role: "reagent",
    aliases: ["n-fluorobenzenesulfonimide"],
    caseSensitiveAliases: ["NFSI"],
  },
  {
    canonicalName: "B2pin2",
    smiles: "CC1(C)OB(B2OC(C)(C)C(C)(C)O2)OC1(C)C",
    molecularFormula: "C12H24B2O4",
    role: "reagent",
    aliases: ["bis(pinacolato)diboron"],
    caseSensitiveAliases: ["B2pin2", "B2Pin2"],
  },
  {
    canonicalName: "HBpin",
    smiles: "CC1(C)OBOC1(C)C",
    molecularFormula: "C6H13BO2",
    role: "reagent",
    aliases: ["pinacolborane", "4,4,5,5-tetramethyl-1,3,2-dioxaborolane"],
    caseSensitiveAliases: ["HBpin", "HBPin"],
  },
  {
    canonicalName: "PhI(OAc)2",
    smiles: "CC(=O)O[I](OC(C)=O)c1ccccc1",
    molecularFormula: "C10H11IO4",
    role: "reagent",
    aliases: ["(diacetoxyiodo)benzene", "iodobenzene diacetate"],
    caseSensitiveAliases: ["PhI(OAc)2", "PIDA"],
  },
  {
    canonicalName: "DDQ",
    smiles: "N#CC1=C(C#N)C(=O)C(Cl)=C(Cl)C1=O",
    molecularFormula: "C8Cl2N2O2",
    role: "reagent",
    aliases: ["2,3-dichloro-5,6-dicyano-1,4-benzoquinone"],
    caseSensitiveAliases: ["DDQ"],
  },
  {
    canonicalName: "K2S2O8",
    smiles: "[K+].[K+].[O-]S(=O)(=O)OOS(=O)(=O)[O-]",
    molecularFormula: "K2O8S2",
    role: "reagent",
    aliases: ["potassium persulfate", "potassium peroxydisulfate"],
    caseSensitiveAliases: ["K2S2O8"],
  },
  {
    canonicalName: "Na2S2O8",
    smiles: "[Na+].[Na+].[O-]S(=O)(=O)OOS(=O)(=O)[O-]",
    molecularFormula: "Na2O8S2",
    role: "reagent",
    aliases: ["sodium persulfate", "sodium peroxydisulfate"],
    caseSensitiveAliases: ["Na2S2O8"],
  },
  {
    canonicalName: "DTBP",
    smiles: "CC(C)(C)OOC(C)(C)C",
    molecularFormula: "C8H18O2",
    role: "reagent",
    aliases: ["di-tert-butyl peroxide"],
    caseSensitiveAliases: ["DTBP"],
  },
  {
    canonicalName: "BPO",
    smiles: "O=C(OOC(=O)c1ccccc1)c1ccccc1",
    molecularFormula: "C14H10O4",
    role: "reagent",
    aliases: ["benzoyl peroxide", "dibenzoyl peroxide"],
    caseSensitiveAliases: ["BPO"],
  },
  {
    canonicalName: "LiOtBu",
    smiles: "[Li+].CC(C)(C)[O-]",
    molecularFormula: "C4H9LiO",
    role: "reagent",
    aliases: ["lithium tert-butoxide"],
    caseSensitiveAliases: ["LiOtBu", "t-BuOLi", "tBuOLi"],
  },
  {
    canonicalName: "NaH",
    smiles: "[Na+].[H-]",
    molecularFormula: "HNa",
    role: "reagent",
    aliases: ["sodium hydride"],
    caseSensitiveAliases: ["NaH"],
  },
  {
    canonicalName: "Ag2CO3",
    smiles: "[Ag+].[Ag+].[O-]C([O-])=O",
    molecularFormula: "CAg2O3",
    role: "reagent",
    aliases: ["silver carbonate"],
    caseSensitiveAliases: ["Ag2CO3"],
  },
  {
    canonicalName: "AgOAc",
    smiles: "[Ag+].CC([O-])=O",
    molecularFormula: "C2H3AgO2",
    role: "reagent",
    aliases: ["silver acetate"],
    caseSensitiveAliases: ["AgOAc"],
  },
  {
    canonicalName: "TfOH",
    smiles: "OS(=O)(=O)C(F)(F)F",
    molecularFormula: "CHF3O3S",
    role: "catalyst",
    aliases: ["trifluoromethanesulfonic acid", "triflic acid"],
    caseSensitiveAliases: ["TfOH"],
  },
  {
    canonicalName: "ZnCl2",
    smiles: "Cl[Zn]Cl",
    molecularFormula: "Cl2Zn",
    role: "catalyst",
    aliases: ["zinc chloride", "zinc(ii) chloride"],
    caseSensitiveAliases: ["ZnCl2"],
  },
  {
    canonicalName: "AlCl3",
    smiles: "Cl[Al](Cl)Cl",
    molecularFormula: "AlCl3",
    role: "catalyst",
    aliases: ["aluminum chloride", "aluminium chloride"],
    caseSensitiveAliases: ["AlCl3"],
  },
  {
    canonicalName: "NiBr2",
    smiles: "Br[Ni]Br",
    molecularFormula: "Br2Ni",
    role: "catalyst",
    aliases: ["nickel(ii) bromide"],
    caseSensitiveAliases: ["NiBr2"],
  },
  {
    canonicalName: "CoCl2",
    smiles: "Cl[Co]Cl",
    molecularFormula: "Cl2Co",
    role: "catalyst",
    aliases: ["cobalt(ii) chloride"],
    caseSensitiveAliases: ["CoCl2"],
  },
  {
    canonicalName: "RuCl3",
    smiles: "Cl[Ru](Cl)Cl",
    molecularFormula: "Cl3Ru",
    role: "catalyst",
    aliases: ["ruthenium(iii) chloride"],
    caseSensitiveAliases: ["RuCl3"],
  },
];

interface CompiledAliasPattern {
  readonly regex: RegExp;
  readonly record: ChemicalDictionaryRecord;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const COMPILED_DICTIONARY_PATTERNS: readonly CompiledAliasPattern[] = (() => {
  const entries: Array<{
    aliasLen: number;
    regex: RegExp;
    record: ChemicalDictionaryRecord;
  }> = [];

  for (const record of CHEMICAL_DICTIONARY) {
    for (const alias of record.aliases) {
      const escaped = escapeRegExp(alias).replace(/\s+/g, "\\s+");
      entries.push({
        aliasLen: alias.length,
        regex: new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`, "gi"),
        record,
      });
    }
    for (const alias of record.caseSensitiveAliases ?? []) {
      const escaped = escapeRegExp(alias).replace(/\s+/g, "\\s+");
      entries.push({
        aliasLen: alias.length,
        regex: new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`, "g"),
        record,
      });
    }
  }

  entries.sort((a, b) => b.aliasLen - a.aliasLen);
  return entries.map(({ regex, record }) => ({ regex, record }));
})();

// --- IUPAC Mono-Substituted Benzene Rule Parser ---

type AtomCounts = Readonly<Record<string, number>>;

interface IupacSubstituentSpec {
  readonly label: string;
  readonly smilesBranch: string;
  /** Formula delta when replacing 1 ring H atom on the parent aromatic scaffold. */
  readonly formulaDelta: AtomCounts;
}

interface IupacParentScaffoldSpec {
  readonly name: string;
  readonly headGroupSmiles: string;
  readonly baseFormula: AtomCounts;
  readonly role: ChemicalRole;
}

const IUPAC_SUBSTITUENTS: Readonly<Record<string, IupacSubstituentSpec>> = {
  methyl: { label: "methyl", smilesBranch: "C", formulaDelta: { C: 1, H: 2 } },
  ethyl: { label: "ethyl", smilesBranch: "CC", formulaDelta: { C: 2, H: 4 } },
  isopropyl: {
    label: "isopropyl",
    smilesBranch: "C(C)C",
    formulaDelta: { C: 3, H: 6 },
  },
  "tert-butyl": {
    label: "tert-butyl",
    smilesBranch: "C(C)(C)C",
    formulaDelta: { C: 4, H: 8 },
  },
  methoxy: {
    label: "methoxy",
    smilesBranch: "OC",
    formulaDelta: { C: 1, H: 2, O: 1 },
  },
  ethoxy: {
    label: "ethoxy",
    smilesBranch: "OCC",
    formulaDelta: { C: 2, H: 4, O: 1 },
  },
  hydroxy: { label: "hydroxy", smilesBranch: "O", formulaDelta: { O: 1 } },
  amino: { label: "amino", smilesBranch: "N", formulaDelta: { H: 1, N: 1 } },
  dimethylamino: {
    label: "dimethylamino",
    smilesBranch: "N(C)C",
    formulaDelta: { C: 2, H: 5, N: 1 },
  },
  fluoro: { label: "fluoro", smilesBranch: "F", formulaDelta: { H: -1, F: 1 } },
  chloro: {
    label: "chloro",
    smilesBranch: "Cl",
    formulaDelta: { H: -1, Cl: 1 },
  },
  bromo: { label: "bromo", smilesBranch: "Br", formulaDelta: { H: -1, Br: 1 } },
  iodo: { label: "iodo", smilesBranch: "I", formulaDelta: { H: -1, I: 1 } },
  nitro: {
    label: "nitro",
    smilesBranch: "[N+](=O)[O-]",
    formulaDelta: { H: -1, N: 1, O: 2 },
  },
  cyano: {
    label: "cyano",
    smilesBranch: "C#N",
    formulaDelta: { C: 1, H: -1, N: 1 },
  },
  trifluoromethyl: {
    label: "trifluoromethyl",
    smilesBranch: "C(F)(F)F",
    formulaDelta: { C: 1, H: -1, F: 3 },
  },
  acetyl: {
    label: "acetyl",
    smilesBranch: "C(C)=O",
    formulaDelta: { C: 2, H: 2, O: 1 },
  },
};

const IUPAC_PARENT_SCAFFOLDS: Readonly<Record<string, IupacParentScaffoldSpec>> = {
  benzaldehyde: {
    name: "benzaldehyde",
    headGroupSmiles: "O=C",
    baseFormula: { C: 7, H: 6, O: 1 },
    role: "substrate",
  },
  acetophenone: {
    name: "acetophenone",
    headGroupSmiles: "CC(=O)",
    baseFormula: { C: 8, H: 8, O: 1 },
    role: "substrate",
  },
  aniline: {
    name: "aniline",
    headGroupSmiles: "N",
    baseFormula: { C: 6, H: 7, N: 1 },
    role: "substrate",
  },
  bromobenzene: {
    name: "bromobenzene",
    headGroupSmiles: "Br",
    baseFormula: { C: 6, H: 5, Br: 1 },
    role: "substrate",
  },
  chlorobenzene: {
    name: "chlorobenzene",
    headGroupSmiles: "Cl",
    baseFormula: { C: 6, H: 5, Cl: 1 },
    role: "substrate",
  },
  iodobenzene: {
    name: "iodobenzene",
    headGroupSmiles: "I",
    baseFormula: { C: 6, H: 5, I: 1 },
    role: "substrate",
  },
  "benzoic acid": {
    name: "benzoic acid",
    headGroupSmiles: "OC(=O)",
    baseFormula: { C: 7, H: 6, O: 2 },
    role: "product",
  },
  "benzyl alcohol": {
    name: "benzyl alcohol",
    headGroupSmiles: "OC",
    baseFormula: { C: 7, H: 8, O: 1 },
    role: "substrate",
  },
  benzonitrile: {
    name: "benzonitrile",
    headGroupSmiles: "N#C",
    baseFormula: { C: 7, H: 5, N: 1 },
    role: "substrate",
  },
  phenol: {
    name: "phenol",
    headGroupSmiles: "O",
    baseFormula: { C: 6, H: 6, O: 1 },
    role: "substrate",
  },
  toluene: {
    name: "toluene",
    headGroupSmiles: "C",
    baseFormula: { C: 7, H: 8 },
    role: "substrate",
  },
  anisole: {
    name: "anisole",
    headGroupSmiles: "CO",
    baseFormula: { C: 7, H: 8, O: 1 },
    role: "substrate",
  },
  styrene: {
    name: "styrene",
    headGroupSmiles: "C=C",
    baseFormula: { C: 8, H: 8 },
    role: "substrate",
  },
  "phenylboronic acid": {
    name: "phenylboronic acid",
    headGroupSmiles: "OB(O)",
    baseFormula: { C: 6, H: 7, B: 1, O: 2 },
    role: "substrate",
  },
  biphenyl: {
    name: "biphenyl",
    headGroupSmiles: "c2ccccc2-",
    baseFormula: { C: 12, H: 10 },
    role: "product",
  },
};

const IUPAC_SUB_ALTERNATION = Object.keys(IUPAC_SUBSTITUENTS)
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|");

const IUPAC_PARENT_ALTERNATION = Object.keys(IUPAC_PARENT_SCAFFOLDS)
  .sort((a, b) => b.length - a.length)
  .map((k) => escapeRegExp(k).replace(/\s+/g, "\\s+"))
  .join("|");

const IUPAC_RULE_REGEX = new RegExp(
  `(?<![A-Za-z0-9-])(2|3|4|o|m|p|ortho|meta|para)'?-(${IUPAC_SUB_ALTERNATION})-?(${IUPAC_PARENT_ALTERNATION})(?![A-Za-z0-9-])`,
  "gi",
);

type DiLocantPair = "2,3" | "2,4" | "2,5" | "2,6" | "3,4" | "3,5";

const VALID_DI_LOCANT_PAIRS = new Set<string>([
  "2,3",
  "2,4",
  "2,5",
  "2,6",
  "3,4",
  "3,5",
]);

function isValidDiLocantPair(value: string): value is DiLocantPair {
  return VALID_DI_LOCANT_PAIRS.has(value);
}

const IUPAC_HOMO_DI_RULE_REGEX = new RegExp(
  `(?<![A-Za-z0-9-])(2,3|2,4|2,5|2,6|3,4|3,5)-(?:(di)-?(${IUPAC_SUB_ALTERNATION})|(bis)\\((${IUPAC_SUB_ALTERNATION})\\))-?(${IUPAC_PARENT_ALTERNATION})(?![A-Za-z0-9-])`,
  "gi",
);

const IUPAC_HETERO_DI_RULE_REGEX = new RegExp(
  `(?<![A-Za-z0-9-])([2-6])-(${IUPAC_SUB_ALTERNATION})-([2-6])-(${IUPAC_SUB_ALTERNATION})-?(${IUPAC_PARENT_ALTERNATION})(?![A-Za-z0-9-])`,
  "gi",
);

function formatHillFormula(
  base: AtomCounts,
  ...deltas: AtomCounts[]
): string {
  const merged = new Map<string, number>();
  for (const [el, count] of Object.entries(base)) {
    merged.set(el, (merged.get(el) ?? 0) + count);
  }
  for (const delta of deltas) {
    for (const [el, count] of Object.entries(delta)) {
      merged.set(el, (merged.get(el) ?? 0) + count);
    }
  }

  const orderedElements: string[] = [];
  if ((merged.get("C") ?? 0) > 0) orderedElements.push("C");
  if ((merged.get("H") ?? 0) > 0) orderedElements.push("H");
  const rest = [...merged.keys()]
    .filter((el) => el !== "C" && el !== "H" && (merged.get(el) ?? 0) > 0)
    .sort();
  orderedElements.push(...rest);

  return orderedElements
    .map((el) => {
      const n = merged.get(el) ?? 0;
      return n === 1 ? el : `${el}${n}`;
    })
    .join("");
}

function normalizeLocant(rawLocant: string): "2" | "3" | "4" {
  const lower = rawLocant.toLowerCase();
  if (lower === "2" || lower === "o" || lower === "ortho") return "2";
  if (lower === "3" || lower === "m" || lower === "meta") return "3";
  return "4";
}

function buildMonoSubstitutedBenzeneSmiles(
  locant: "2" | "3" | "4",
  headGroupSmiles: string,
  branchSmiles: string,
): string {
  if (locant === "2") {
    return `${headGroupSmiles}c1c(${branchSmiles})cccc1`;
  }
  if (locant === "3") {
    return `${headGroupSmiles}c1cc(${branchSmiles})ccc1`;
  }
  return `${headGroupSmiles}c1ccc(${branchSmiles})cc1`;
}

function buildDiSubstitutedBenzeneSmiles(
  locantPair: DiLocantPair,
  headGroupSmiles: string,
  branch1Smiles: string,
  branch2Smiles: string,
): string {
  switch (locantPair) {
    case "2,3":
      return `${headGroupSmiles}c1c(${branch1Smiles})c(${branch2Smiles})ccc1`;
    case "2,4":
      return `${headGroupSmiles}c1c(${branch1Smiles})cc(${branch2Smiles})cc1`;
    case "2,5":
      return `${headGroupSmiles}c1c(${branch1Smiles})ccc(${branch2Smiles})c1`;
    case "2,6":
      return `${headGroupSmiles}c1c(${branch1Smiles})cccc1${branch2Smiles}`;
    case "3,4":
      return `${headGroupSmiles}c1cc(${branch1Smiles})c(${branch2Smiles})cc1`;
    case "3,5":
      return `${headGroupSmiles}c1cc(${branch1Smiles})cc(${branch2Smiles})c1`;
  }
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value[0].toUpperCase() + value.slice(1);
}

const CONTEXT_CAS_WINDOW_CHARS = 48;

const CURATED_CAS_CANDIDATES_BY_CANONICAL_NAME: Readonly<
  Record<string, string>
> = {
  "5-Hydroxymethylfurfural (HMF)": "67-47-0",
  "2,5-Diformylfuran (DFF)": "823-82-5",
  "2,5-Furandicarboxylic acid (FDCA)": "3238-40-2",
  "5-Hydroxymethyl-2-furancarboxylic acid (HMFCA)": "6338-41-6",
  "5-Formyl-2-furancarboxylic acid (FFCA)": "13529-17-4",
  Furfural: "98-01-1",
  "Furfuryl alcohol": "98-00-0",
  "2,5-Bis(hydroxymethyl)furan (BHMF)": "1883-75-6",
  "2,5-Dimethylfuran": "625-86-5",
  "2-Methylfuran": "534-22-5",
  Furan: "110-00-9",
  "2-Furoic acid": "88-14-2",
  "Tetrahydrofurfuryl alcohol (THFA)": "97-99-4",
  "Levulinic acid": "123-76-2",
  "gamma-Valerolactone (GVL)": "108-29-2",
  "Maleic anhydride": "108-31-6",
  "Succinic acid": "110-15-6",
  "D-Glucose": "50-99-7",
  "D-Fructose": "57-48-7",
  Glycerol: "56-81-5",
  "gamma-Butyrolactone (GBL)": "96-48-0",
  Vanillin: "121-33-5",
  Benzophenone: "119-61-9",
  Benzhydrol: "91-01-0",
  Benzopinacol: "464-72-2",
  Acetophenone: "98-86-2",
  Benzaldehyde: "100-52-7",
  "Benzyl alcohol": "100-51-6",
  "Benzoic acid": "65-85-0",
  Styrene: "100-42-5",
  Bromobenzene: "108-86-1",
  Chlorobenzene: "108-90-7",
  Iodobenzene: "591-50-4",
  "4-Bromoanisole": "104-92-7",
  "Phenylboronic acid": "98-80-6",
  Biphenyl: "92-52-4",
  "4-Methoxybiphenyl": "613-37-6",
  Aniline: "62-53-3",
  Morpholine: "110-91-8",
  Nitrobenzene: "98-95-3",
  Phenol: "108-95-2",
  Anisole: "100-66-3",
  Pyridine: "110-86-1",
  MeCN: "75-05-8",
  Toluene: "108-88-3",
  DMF: "68-12-2",
  DMSO: "67-68-5",
  THF: "109-99-9",
  "1,4-Dioxane": "123-91-1",
  MeOH: "67-56-1",
  EtOH: "64-17-5",
  iPrOH: "67-63-0",
  H2O: "7732-18-5",
  DCM: "75-09-2",
  Chloroform: "67-66-3",
  CDCl3: "865-49-6",
  EtOAc: "141-78-6",
  Acetone: "67-64-1",
  "Diethyl ether": "60-29-7",
  "n-Hexane": "110-54-3",
  Benzene: "71-43-2",
  "Acetic acid": "64-19-7",
  TEMPO: "2564-83-2",
  K2CO3: "584-08-7",
  Cs2CO3: "534-17-8",
  Na2CO3: "497-19-8",
  NaHCO3: "144-55-8",
  KOH: "1310-58-3",
  NaOH: "1310-73-2",
  KOtBu: "865-47-4",
  K3PO4: "7778-53-2",
  Et3N: "121-44-8",
  DIPEA: "7087-68-5",
  DBU: "6674-22-2",
  DMAP: "1122-58-3",
  TBHP: "75-91-2",
  H2O2: "7722-84-1",
  O2: "7782-44-7",
  H2: "1333-74-0",
  NaBH4: "16940-66-2",
  NBS: "128-08-5",
  NCS: "128-09-6",
  TFA: "76-05-1",
  "Pd(OAc)2": "3375-31-3",
  PdCl2: "7647-10-1",
  "Pd(PPh3)4": "14221-01-3",
  "Pd2(dba)3": "51364-51-3",
  CuBr2: "7789-45-9",
  CuCl2: "7447-39-4",
  CuI: "7681-65-4",
  PPh3: "603-35-0",
  XPhos: "564483-18-7",
  SPhos: "657408-07-6",
  RuPhos: "787618-22-8",
  Xantphos: "161265-03-8",
  MnO2: "1313-13-9",
  TiO2: "13463-67-7",
  CeO2: "1306-38-3",
  B2pin2: "73183-34-3",
  Selectfluor: "140681-55-6",
  "4CzIPN": "1416881-52-1",
};

const VERIFIED_DICTIONARY_CAS_MAP: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [canonicalName, rawCas] of Object.entries(
    CURATED_CAS_CANDIDATES_BY_CANONICAL_NAME,
  )) {
    const validated = validateCasNumber(rawCas);
    if (validated.valid) {
      map.set(canonicalName, validated.normalized);
    }
  }
  return map;
})();

interface CandidateEntitySpan {
  readonly start: number;
  readonly end: number;
  readonly entity: RecognizedChemicalEntity;
}

function assignNearbyContextCasBySpanIndex(
  text: string,
  accepted: readonly CandidateEntitySpan[],
  verifiedMatches: readonly VerifiedCasMatch[],
): ReadonlyMap<number, string> {
  const assigned = new Map<number, string>();
  if (accepted.length === 0 || verifiedMatches.length === 0) {
    return assigned;
  }

  for (const match of verifiedMatches) {
    const validated = validateCasNumber(match.cas);
    if (!validated.valid) {
      continue;
    }

    let bestIdx = -1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let idx = 0; idx < accepted.length; idx += 1) {
      const span = accepted[idx];

      // Case 1: CAS written within +48 chars after the compound token
      if (
        match.startIndex >= span.end &&
        match.startIndex - span.end <= CONTEXT_CAS_WINDOW_CHARS
      ) {
        const between = text.slice(span.end, match.startIndex);
        if (/[;\n|]|\.\s+[A-Z]/.test(between)) {
          continue;
        }
        if (/\b(?:and|or|with|into|vs\.?)\b/i.test(between)) {
          continue;
        }
        const crossesOtherCompound = accepted.some(
          (other, otherIdx) =>
            otherIdx !== idx &&
            other.start >= span.end &&
            other.end <= match.startIndex &&
            other.entity.smiles !== span.entity.smiles,
        );
        if (crossesOtherCompound) {
          continue;
        }
        const dist = match.startIndex - span.end;
        if (dist < bestScore) {
          bestScore = dist;
          bestIdx = idx;
        }
      } else if (
        // Case 2: CAS written within -48 chars before the compound token (e.g. "CAS 104-87-0: 4-methylbenzaldehyde")
        match.endIndex <= span.start &&
        span.start - match.endIndex <= CONTEXT_CAS_WINDOW_CHARS
      ) {
        const between = text.slice(match.endIndex, span.start);
        if (!/^[\s,;:–—\-([/]*$/.test(between) || /^[)\]]/.test(between.trim())) {
          continue;
        }
        const crossesOtherCompound = accepted.some(
          (other, otherIdx) =>
            otherIdx !== idx &&
            other.start >= match.endIndex &&
            other.end <= span.start &&
            other.entity.smiles !== span.entity.smiles,
        );
        if (crossesOtherCompound) {
          continue;
        }
        // Slight penalty vs trailing parenthetical CAS so "HMF (67-47-0), furfural" binds to HMF
        const dist = span.start - match.endIndex + 24;
        if (dist < bestScore) {
          bestScore = dist;
          bestIdx = idx;
        }
      }
    }

    if (bestIdx !== -1 && !assigned.has(bestIdx)) {
      assigned.set(bestIdx, validated.normalized);
    }
  }

  return assigned;
}

/**
 * Recognizes known chemical structures, solvents, catalysts, reagents, and
 * IUPAC mono-substituted aromatic derivatives in literature text, returning
 * canonical names, SMILES, molecular formulas, and roles.
 */
export function recognizeChemicalEntitiesInText(
  text: string,
  pageNumber?: number,
): RecognizedChemicalEntity[] {
  if (!text || !text.trim()) {
    return [];
  }

  const candidates: CandidateEntitySpan[] = [];

  // 1. Exact dictionary scan
  for (const { regex, record } of COMPILED_DICTIONARY_PATTERNS) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const rawToken = match[0];
      const curatedCas = VERIFIED_DICTIONARY_CAS_MAP.get(record.canonicalName);
      candidates.push({
        start: match.index,
        end: match.index + rawToken.length,
        entity: {
          rawToken,
          canonicalName: record.canonicalName,
          smiles: record.smiles,
          molecularFormula: record.molecularFormula,
          role: record.role,
          confidence: "exact-dictionary",
          ...(curatedCas ? { casNumber: curatedCas } : {}),
          ...(pageNumber !== undefined ? { pageNumber } : {}),
        },
      });
    }
  }

  // 2. IUPAC mono-substituted aromatic rule scan
  IUPAC_RULE_REGEX.lastIndex = 0;
  let iupacMatch: RegExpExecArray | null;
  while ((iupacMatch = IUPAC_RULE_REGEX.exec(text)) !== null) {
    const rawToken = iupacMatch[0];
    const locant = normalizeLocant(iupacMatch[1]);
    const subKey = iupacMatch[2].toLowerCase();
    const parentKey = iupacMatch[3].toLowerCase().replace(/\s+/g, " ");
    const subSpec = IUPAC_SUBSTITUENTS[subKey];
    const parentSpec = IUPAC_PARENT_SCAFFOLDS[parentKey];
    if (!subSpec || !parentSpec) continue;

    const canonicalName = `${locant}-${capitalizeFirst(subSpec.label)}${parentSpec.name}`;
    const smiles = buildMonoSubstitutedBenzeneSmiles(
      locant,
      parentSpec.headGroupSmiles,
      subSpec.smilesBranch,
    );
    const molecularFormula = formatHillFormula(
      parentSpec.baseFormula,
      subSpec.formulaDelta,
    );

    candidates.push({
      start: iupacMatch.index,
      end: iupacMatch.index + rawToken.length,
      entity: {
        rawToken,
        canonicalName,
        smiles,
        molecularFormula,
        role: parentSpec.role,
        confidence: "iupac-rule",
        ...(pageNumber !== undefined ? { pageNumber } : {}),
      },
    });
  }

  // 3. IUPAC di-substituted aromatic rule scan (homo- and hetero-disubstituted benzenes)
  IUPAC_HOMO_DI_RULE_REGEX.lastIndex = 0;
  let homoDiMatch: RegExpExecArray | null;
  while ((homoDiMatch = IUPAC_HOMO_DI_RULE_REGEX.exec(text)) !== null) {
    const rawToken = homoDiMatch[0];
    const locantPair = homoDiMatch[1];
    if (!isValidDiLocantPair(locantPair)) continue;

    const isBis = Boolean(homoDiMatch[4]);
    const subKey = (homoDiMatch[3] ?? homoDiMatch[5] ?? "").toLowerCase();
    const parentKey = (homoDiMatch[6] ?? "").toLowerCase().replace(/\s+/g, " ");
    const subSpec = IUPAC_SUBSTITUENTS[subKey];
    const parentSpec = IUPAC_PARENT_SCAFFOLDS[parentKey];
    if (!subSpec || !parentSpec) continue;

    const multPrefix = isBis
      ? `Bis(${subSpec.label})`
      : subSpec.label.includes("-")
        ? `Di-${subSpec.label}`
        : `Di${subSpec.label}`;
    const canonicalName = `${locantPair}-${multPrefix}${parentSpec.name}`;
    const smiles = buildDiSubstitutedBenzeneSmiles(
      locantPair,
      parentSpec.headGroupSmiles,
      subSpec.smilesBranch,
      subSpec.smilesBranch,
    );
    const molecularFormula = formatHillFormula(
      parentSpec.baseFormula,
      subSpec.formulaDelta,
      subSpec.formulaDelta,
    );

    candidates.push({
      start: homoDiMatch.index,
      end: homoDiMatch.index + rawToken.length,
      entity: {
        rawToken,
        canonicalName,
        smiles,
        molecularFormula,
        role: parentSpec.role,
        confidence: "iupac-rule",
        ...(pageNumber !== undefined ? { pageNumber } : {}),
      },
    });
  }

  IUPAC_HETERO_DI_RULE_REGEX.lastIndex = 0;
  let heteroDiMatch: RegExpExecArray | null;
  while ((heteroDiMatch = IUPAC_HETERO_DI_RULE_REGEX.exec(text)) !== null) {
    const rawToken = heteroDiMatch[0];
    const locA = Number(heteroDiMatch[1]);
    const subKeyA = heteroDiMatch[2].toLowerCase();
    const locB = Number(heteroDiMatch[3]);
    const subKeyB = heteroDiMatch[4].toLowerCase();
    const parentKey = heteroDiMatch[5].toLowerCase().replace(/\s+/g, " ");
    if (locA === locB) continue;

    const subSpecA = IUPAC_SUBSTITUENTS[subKeyA];
    const subSpecB = IUPAC_SUBSTITUENTS[subKeyB];
    const parentSpec = IUPAC_PARENT_SCAFFOLDS[parentKey];
    if (!subSpecA || !subSpecB || !parentSpec) continue;

    const pairKey = locA < locB ? `${locA},${locB}` : `${locB},${locA}`;
    if (!isValidDiLocantPair(pairKey)) continue;

    const firstSub = locA < locB ? subSpecA : subSpecB;
    const secondSub = locA < locB ? subSpecB : subSpecA;
    const canonicalName = `${locA}-${capitalizeFirst(subSpecA.label)}-${locB}-${subSpecB.label}${parentSpec.name}`;
    const smiles = buildDiSubstitutedBenzeneSmiles(
      pairKey,
      parentSpec.headGroupSmiles,
      firstSub.smilesBranch,
      secondSub.smilesBranch,
    );
    const molecularFormula = formatHillFormula(
      parentSpec.baseFormula,
      firstSub.formulaDelta,
      secondSub.formulaDelta,
    );

    candidates.push({
      start: heteroDiMatch.index,
      end: heteroDiMatch.index + rawToken.length,
      entity: {
        rawToken,
        canonicalName,
        smiles,
        molecularFormula,
        role: parentSpec.role,
        confidence: "iupac-rule",
        ...(pageNumber !== undefined ? { pageNumber } : {}),
      },
    });
  }

  if (candidates.length === 0) {
    return [];
  }

  // Prefer longer spans first; on equal span length, prefer exact-dictionary over iupac-rule.
  candidates.sort((a, b) => {
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (a.entity.confidence !== b.entity.confidence) {
      return a.entity.confidence === "exact-dictionary" ? -1 : 1;
    }
    return a.start - b.start;
  });

  const accepted: CandidateEntitySpan[] = [];
  for (const cand of candidates) {
    const overlaps = accepted.some(
      (existing) => cand.start < existing.end && cand.end > existing.start,
    );
    if (!overlaps) {
      accepted.push(cand);
    }
  }

  accepted.sort((a, b) => a.start - b.start);

  const verifiedCasMatches = /\d/.test(text)
    ? extractVerifiedCasNumbers(text).verifiedMatches
    : [];
  const nearbyCasBySpanIdx = assignNearbyContextCasBySpanIndex(
    text,
    accepted,
    verifiedCasMatches,
  );

  const indexByCanonical = new Map<string, number>();
  const results: RecognizedChemicalEntity[] = [];
  accepted.forEach(({ entity }, spanIdx) => {
    const resolvedCas = entity.casNumber ?? nearbyCasBySpanIdx.get(spanIdx);
    const enrichedEntity: RecognizedChemicalEntity =
      resolvedCas && resolvedCas !== entity.casNumber
        ? { ...entity, casNumber: resolvedCas }
        : entity;
    const key = `${enrichedEntity.canonicalName.toLowerCase()}::${enrichedEntity.smiles}`;
    const existingIdx = indexByCanonical.get(key);
    if (existingIdx === undefined) {
      indexByCanonical.set(key, results.length);
      results.push(enrichedEntity);
    } else if (!results[existingIdx].casNumber && enrichedEntity.casNumber) {
      results[existingIdx] = {
        ...results[existingIdx],
        casNumber: enrichedEntity.casNumber,
      };
    }
  });

  return results;
}

// ============================================================================
// 2. Shared Table Formatting (RFC 4180 CSV, GFM Markdown) & Reaction Extraction
// ============================================================================

function cleanCellText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function escapeCsvCell(cell: string): string {
  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

function buildRfc4180Csv(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): string {
  const allRows = [headers, ...rows];
  return allRows
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(","))
    .join("\n");
}

function escapeMarkdownCell(cell: string): string {
  return cell.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function buildGfmMarkdownTable(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): string {
  const headLine = `| ${headers.map(escapeMarkdownCell).join(" | ")} |`;
  const sepLine = `| ${headers.map(() => "---").join(" | ")} |`;
  const bodyLines = rows.map(
    (row) => `| ${row.map(escapeMarkdownCell).join(" | ")} |`,
  );
  return [headLine, sepLine, ...bodyLines].join("\n");
}

function roundTo(num: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

const SUPERSCRIPT_FOOTNOTE_CHARS =
  "\\u00AA\\u00B2\\u00B3\\u00B9\\u02B0\\u02B2\\u02B3\\u02B7\\u02B8\\u02E1-\\u02E3\\u1D2C-\\u1D43\\u1D47-\\u1D49\\u1D4D\\u1D4F\\u1D50\\u1D52\\u1D56-\\u1D58\\u1D5B\\u1D9C\\u1DA0\\u1DBB\\u2070\\u2071\\u2074-\\u2079\\u207F†‡§*";

const SUPERSCRIPT_FOOTNOTE_RUN_RE = new RegExp(
  `[${SUPERSCRIPT_FOOTNOTE_CHARS}]+(?:\\s*[,/]\\s*[${SUPERSCRIPT_FOOTNOTE_CHARS}]+)*`,
  "g",
);

const ONLY_SUPERSCRIPT_FOOTNOTE_RE = new RegExp(
  `^[${SUPERSCRIPT_FOOTNOTE_CHARS}]+(?:[,/][${SUPERSCRIPT_FOOTNOTE_CHARS}]+)*$`,
);

const BRACKETED_FOOTNOTE_RE =
  /\[\s*(?:[a-z*†‡§]{1,2}|\d{1,2})(?:\s*[,/]\s*(?:[a-z*†‡§]{1,2}|\d{1,2}))*\s*\]/gi;

const ONLY_BRACKETED_FOOTNOTE_RE =
  /^\[\s*(?:[a-z*†‡§]{1,2}|\d{1,2})(?:\s*[,/]\s*(?:[a-z*†‡§]{1,2}|\d{1,2}))*\s*\]$/i;

function stripTableFootnoteMarkers(value: string): string {
  return cleanCellText(
    value
      .replace(SUPERSCRIPT_FOOTNOTE_RUN_RE, " ")
      .replace(BRACKETED_FOOTNOTE_RE, " "),
  );
}

const TABLE_CAPTION_LINE_RE =
  /^(?:Table|Tab\.?)\s*(?:S?\d+|[IVX]+)\b[:.\s–—-]*|^表\s*S?\d+\b[:.\s、.–—-]*/i;

const TABLE_HEADER_KEYWORD_RE =
  /\b(?:entry|entries|run|substrate|reactant|product|cat\.?|catalyst|ligand|solv\.?|solvent|base|oxidant|additive|temp\.?|temperature|time|yield|conv\.?|conversion|sel\.?|selectivity|e\.?e\.?|tof|ton|loading|pressure)\b|条目|序号|底物|反应物|产物|催化剂|配体|溶剂|碱|温度|时间|收率|产率|转化率|选择性/i;

const UNIT_CONTINUATION_CORE_SOURCE =
  "(?:°\\s*C|℃|deg\\s*C|K|h|hr|hrs|hours?|min|mins|s|%|mol\\s*%|wt\\.?\\s*%|vol\\.?\\s*%|equiv\\.?|eq\\.?|mmol|μmol|umol|mol|mg|g|mL|μL|uL|L|M|mM|MPa|kPa|bar|mbar|atm|psi|ppm|nm|h(?:-1|−1|⁻¹)|s(?:-1|−1|⁻¹)|min(?:-1|−1|⁻¹)|mmol\\s*g(?:-1|−1|⁻¹)\\s*h(?:-1|−1|⁻¹)|(?:mg|g|mmol|mol|mL)\\s*\\/\\s*(?:L|mL|g|min|h)|%\\s*e\\.?e\\.?|e\\.?e\\.?\\s*,?\\s*%|v\\/v|w\\/w)";

const UNIT_CONTINUATION_CELL_RE = new RegExp(
  `^(?:\\(\\s*${UNIT_CONTINUATION_CORE_SOURCE}\\s*\\)|\\[\\s*${UNIT_CONTINUATION_CORE_SOURCE}\\s*\\]|\\/\\s*${UNIT_CONTINUATION_CORE_SOURCE}|${UNIT_CONTINUATION_CORE_SOURCE})$`,
  "i",
);

function isUnitContinuationCell(rawCell: string): boolean {
  const rawCleaned = cleanCellText(rawCell);
  if (!rawCleaned) return false;
  if (UNIT_CONTINUATION_CELL_RE.test(rawCleaned)) {
    return true;
  }
  const normalizedExponents = rawCleaned.replace(
    /[⁻−]([¹²³])/g,
    (_m, d: string) => `-${d === "¹" ? "1" : d === "²" ? "2" : "3"}`,
  );
  const withoutFootnotes = stripTableFootnoteMarkers(normalizedExponents);
  if (!withoutFootnotes) return false;
  return UNIT_CONTINUATION_CELL_RE.test(withoutFootnotes);
}

function formatMergedHeaderWithUnit(header: string, rawUnitCell: string): string {
  const compactUnit = cleanCellText(rawUnitCell)
    .replace(/^\(\s+/, "(")
    .replace(/\s+\)$/, ")")
    .replace(/^\[\s+/, "[")
    .replace(/\s+\]$/, "]");
  if (!compactUnit) return header;
  if (!header) return compactUnit;
  if (
    compactUnit.startsWith("(") ||
    compactUnit.startsWith("[") ||
    compactUnit.startsWith("/")
  ) {
    return `${header} ${compactUnit}`;
  }
  return `${header} (${compactUnit})`;
}

function isUnitContinuationHeaderRow(
  headers: readonly string[],
  candidateRow: readonly string[],
): boolean {
  if (headers.length < 2) return false;
  const cleanedHeaders = headers.map((h) => cleanCellText(h));
  if (!cleanedHeaders.some((h) => h.length > 0)) return false;
  // Header row itself must not look like a numbered data row
  if (/^\d+[a-z]?$/i.test(cleanedHeaders[0] ?? "")) return false;

  const entryColIdx = cleanedHeaders.findIndex((h) =>
    /^(?:#|no\.?|run|entry|entries|条目|序号|编号)$/i.test(
      stripTableFootnoteMarkers(h),
    ),
  );
  if (
    entryColIdx !== -1 &&
    cleanCellText(candidateRow[entryColIdx] ?? "") !== ""
  ) {
    return false;
  }

  let nonEmptyUnitCount = 0;
  let alignedWithNamedHeaderCount = 0;
  const colCount = Math.max(cleanedHeaders.length, candidateRow.length);

  for (let idx = 0; idx < colCount; idx += 1) {
    const cell = cleanCellText(candidateRow[idx] ?? "");
    if (!cell) continue;
    if (!isUnitContinuationCell(cell)) {
      return false;
    }
    nonEmptyUnitCount += 1;
    if ((cleanedHeaders[idx] ?? "").length > 0) {
      alignedWithNamedHeaderCount += 1;
    }
  }

  return nonEmptyUnitCount >= 1 && alignedWithNamedHeaderCount >= 1;
}

function mergeSplitHeaderUnitRows(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): { headers: string[]; rows: string[][] } {
  const mergedHeaders = headers.map((h) => cleanCellText(h));
  let startRowIdx = 0;
  const maxUnitRows = Math.min(2, rows.length);

  while (
    startRowIdx < maxUnitRows &&
    isUnitContinuationHeaderRow(mergedHeaders, rows[startRowIdx] ?? [])
  ) {
    const unitRow = rows[startRowIdx] ?? [];
    for (let colIdx = 0; colIdx < mergedHeaders.length; colIdx += 1) {
      const unitCell = cleanCellText(unitRow[colIdx] ?? "");
      if (unitCell) {
        mergedHeaders[colIdx] = formatMergedHeaderWithUnit(
          mergedHeaders[colIdx] ?? "",
          unitCell,
        );
      }
    }
    startRowIdx += 1;
  }

  return {
    headers: mergedHeaders,
    rows: rows
      .slice(startRowIdx)
      .map((row) =>
        Array.from({ length: mergedHeaders.length }, (_, idx) =>
          cleanCellText(row[idx] ?? ""),
        ),
      ),
  };
}

function countHeaderKeywords(cells: readonly string[]): number {
  let count = 0;
  for (const cell of cells) {
    if (TABLE_HEADER_KEYWORD_RE.test(stripTableFootnoteMarkers(cell))) {
      count += 1;
    }
  }
  return count;
}

function isEmptyPlaceholder(raw: string): boolean {
  const trimmed = raw.trim();
  return (
    !trimmed ||
    trimmed === "-" ||
    trimmed === "—" ||
    trimmed === "–" ||
    /^(?:n\/a|none|nil)$/i.test(trimmed)
  );
}

function parseTemperatureValue(
  rawCell: string,
  headerText = "",
): { temperatureRaw?: string; temperatureC?: number } {
  const cleaned = cleanCellText(rawCell);
  const norm = stripTableFootnoteMarkers(cleaned);
  if (isEmptyPlaceholder(norm)) return {};

  if (
    /^(?:r\.?t\.?|room\s+temp(?:erature)?\.?|ambient(?:\s+temp(?:erature)?\.?)?|室温)(?:\s*\(\s*(-?\d{1,2}(?:\.\d+)?)\s*(?:°\s*C|℃)\s*\))?$/i.test(
      norm,
    )
  ) {
    const explicitParenC = /\(\s*(-?\d{1,2}(?:\.\d+)?)\s*(?:°\s*C|℃)\s*\)/i.exec(
      norm,
    );
    const parsedC = explicitParenC?.[1] ? Number(explicitParenC[1]) : 25;
    return {
      temperatureRaw: norm,
      temperatureC: Number.isFinite(parsedC) ? parsedC : 25,
    };
  }
  const inlineRtMatch =
    /(?:^|[\s,(])(r\.t\.|r\.t\b|rt\b|room\s+temp(?:erature)?\.?|ambient(?:\s+temp(?:erature)?\.?)?|室温)(?=$|[\s,);])/i.exec(
      norm,
    );
  if (inlineRtMatch?.[1]) {
    return {
      temperatureRaw: cleanCellText(inlineRtMatch[1]),
      temperatureC: 25,
    };
  }
  if (/\breflux\b|回流/i.test(norm)) {
    return { temperatureRaw: norm };
  }

  const rangeMatch =
    /(-?\d{1,3}(?:\.\d+)?)\s*(?:[-–~]|to)\s*(-?\d{1,3}(?:\.\d+)?)\s*(°\s*C|℃|deg\s*C|K)?/i.exec(
      norm,
    );
  if (rangeMatch && (rangeMatch[3] || /temp|^T\b|°\s*C|℃|\bK\b|温度/i.test(headerText))) {
    const v1 = Number(rangeMatch[1]);
    const v2 = Number(rangeMatch[2]);
    const unit = rangeMatch[3] ?? (/\(K\)|\bK\b/.test(headerText) ? "K" : "°C");
    if (Number.isFinite(v1) && Number.isFinite(v2)) {
      const mid = (v1 + v2) / 2;
      const tempC = /^k$/i.test(unit.trim()) ? roundTo(mid - 273.15, 1) : roundTo(mid, 1);
      return { temperatureRaw: norm, temperatureC: tempC };
    }
  }

  const kelvinMatch = /\b(2[4-9]\d|[3-9]\d{2}(?:\.\d+)?)\s*K\b/.exec(norm);
  if (kelvinMatch) {
    const kVal = Number(kelvinMatch[1]);
    return {
      temperatureRaw: norm,
      temperatureC: roundTo(kVal - 273.15, 1),
    };
  }

  const celsiusMatch = /(-?\d{1,3}(?:\.\d+)?)\s*(?:°\s*C|℃|deg\s*C)/i.exec(norm);
  if (celsiusMatch) {
    const cVal = Number(celsiusMatch[1]);
    if (cVal >= -120 && cVal <= 1200) {
      return { temperatureRaw: norm, temperatureC: cVal };
    }
  }

  // Bare number inside an explicit Temperature column
  if (/temp|^T\s*[(/[]|°\s*C|℃|[\(\[]\s*K\s*[\)\]]|温度/i.test(headerText)) {
    const bare = /^-?\d{1,4}(?:\.\d+)?/.exec(norm);
    if (bare) {
      const num = Number(bare[0]);
      if (Number.isFinite(num)) {
        const isKelvin = /[\(\[]\s*K\s*[\)\]]|\/\s*K\b/i.test(headerText);
        return {
          temperatureRaw: isKelvin ? `${bare[0]} K` : `${bare[0]} °C`,
          temperatureC: isKelvin ? roundTo(num - 273.15, 1) : num,
        };
      }
    }
  }

  return {};
}

function parseTimeValue(
  rawCell: string,
  headerText = "",
): { timeRaw?: string; timeHours?: number } {
  const cleaned = cleanCellText(rawCell);
  const norm = stripTableFootnoteMarkers(cleaned);
  if (isEmptyPlaceholder(norm)) return {};

  const withUnit =
    /(\d{1,3}(?:\.\d+)?)\s*(?:[-–~]|to)\s*(\d{1,3}(?:\.\d+)?)\s*(h|hr|hrs|hours?|min|mins|minutes?|d|days?|小时|分钟)\b/i.exec(
      norm,
    ) ??
    /(\d{1,3}(?:\.\d+)?)\s*(h|hr|hrs|hours?|min|mins|minutes?|d|days?|小时|分钟)\b/i.exec(
      norm,
    );

  if (withUnit) {
    const hasSecond =
      withUnit.length >= 4 &&
      withUnit[3] !== undefined &&
      !/^(?:h|m|d|小|分)/i.test(withUnit[2]);
    const v1 = Number(withUnit[1]);
    const v2 = hasSecond ? Number(withUnit[2]) : undefined;
    const unit = (hasSecond ? withUnit[3] : withUnit[2]).toLowerCase();
    const val = v2 !== undefined && Number.isFinite(v2) ? (v1 + v2) / 2 : v1;
    if (Number.isFinite(val) && val > 0) {
      let hours = val;
      if (unit.startsWith("min") || unit.startsWith("分")) {
        hours = roundTo(val / 60, 2);
      } else if (unit.startsWith("d")) {
        hours = roundTo(val * 24, 2);
      } else {
        hours = roundTo(val, 2);
      }
      return { timeRaw: norm, timeHours: hours };
    }
  }

  if (/time|duration|^t\s*[(/[]|时间/i.test(headerText)) {
    const bare = /^\d{1,3}(?:\.\d+)?/.exec(norm);
    if (bare) {
      const num = Number(bare[0]);
      if (Number.isFinite(num) && num > 0) {
        const isMin = /\bmin\b|分钟/i.test(headerText);
        return {
          timeRaw: isMin ? `${bare[0]} min` : `${bare[0]} h`,
          timeHours: isMin ? roundTo(num / 60, 2) : roundTo(num, 2),
        };
      }
    }
  }

  return {};
}

function parsePercentageValue(
  rawCell: string,
  allowBareNumber: boolean,
): number | undefined {
  const cleaned = cleanCellText(rawCell);
  if (isEmptyPlaceholder(cleaned)) {
    return undefined;
  }

  let norm = stripTableFootnoteMarkers(cleaned);
  norm = norm
    .replace(
      /(\d(?:\.\d+)?\s*%?)\s*[a-h](?:[,/][a-h])*(?=\s*(?:$|[()±/]))/gi,
      "$1",
    )
    .trim();

  if (isEmptyPlaceholder(norm)) {
    return undefined;
  }

  // Explicit parenthetical zero alongside qualitative label, e.g. "n.d. (0%)" or "trace (0)"
  if (
    /^(?:trace|n\.?d\.?|n\.?r\.?|no\s+reaction|decomp\.?)\s*\(\s*0(?:\.0+)?\s*%?\s*\)$/i.test(
      norm,
    )
  ) {
    return 0;
  }

  if (
    /^(?:trace|n\.?d\.?|n\.?r\.?|no\s+reaction|decomp\.?)$/i.test(norm)
  ) {
    return undefined;
  }

  if (/^[<≤]\s*\d/.test(norm)) {
    // Upper-bound trace threshold (e.g. "<5%"): never fabricate as an exact numeric yield.
    return undefined;
  }

  // Primary leading percentage / bare cell value with optional ">"/ "≥", ± SD, or parenthetical isolated yield e.g. "92% (89%)"
  const leadingMatch =
    /^[>≥~≈]?\s*(\d{1,3}(?:\.\d+)?)\s*(%)?(?:\s*±\s*\d+(?:\.\d+)?\s*%?)?(?:\s*\([^)]*\))?$/i.exec(
      norm,
    );
  if (leadingMatch) {
    const hasPercentSign = Boolean(leadingMatch[2]) || norm.includes("%");
    if (hasPercentSign || allowBareNumber) {
      const val = Number(leadingMatch[1]);
      if (Number.isFinite(val) && val >= 0 && val <= 100) {
        return val;
      }
    }
  }

  const pctMatch = /(?<![<≤]\s*)(\d{1,3}(?:\.\d+)?)\s*%/.exec(norm);
  if (pctMatch) {
    const val = Number(pctMatch[1]);
    if (Number.isFinite(val) && val >= 0 && val <= 100) {
      return val;
    }
  }

  if (allowBareNumber) {
    const bareMatch =
      /^[>≥]?\s*(\d{1,3}(?:\.\d+)?)(?:\s*(?:\/\s*[>≥]?\s*\d{1,3}(?:\.\d+)?|\([^)]*\)))?/.exec(
        norm,
      );
    if (bareMatch) {
      const val = Number(bareMatch[1]);
      if (Number.isFinite(val) && val >= 0 && val <= 100) {
        return val;
      }
    }
  }

  return undefined;
}

interface ColumnRoleMapping {
  entryIdx: number;
  substrateIdx: number;
  productIdx: number;
  reactionIdx: number;
  catalystIdx: number;
  solventIdx: number;
  tempIdx: number;
  timeIdx: number;
  yieldIdx: number;
  selectivityIdx: number;
  conditionIdx: number;
}

function detectColumnRoles(headers: readonly string[]): ColumnRoleMapping {
  const mapping: ColumnRoleMapping = {
    entryIdx: -1,
    substrateIdx: -1,
    productIdx: -1,
    reactionIdx: -1,
    catalystIdx: -1,
    solventIdx: -1,
    tempIdx: -1,
    timeIdx: -1,
    yieldIdx: -1,
    selectivityIdx: -1,
    conditionIdx: -1,
  };

  headers.forEach((rawHeader, idx) => {
    const h = stripTableFootnoteMarkers(cleanCellText(rawHeader));
    if (!h) return;

    if (
      mapping.entryIdx === -1 &&
      (/^(?:#|no\.?|run|entry|entries|条目|序号|编号)$/i.test(h) || /\bentry\b/i.test(h))
    ) {
      mapping.entryIdx = idx;
      return;
    }
    if (
      mapping.substrateIdx === -1 &&
      /\b(?:substrate|reactant|starting\s+material|feedstock|aryl\s+halide)\b|底物|反应物|原料/i.test(
        h,
      )
    ) {
      mapping.substrateIdx = idx;
      return;
    }
    if (
      mapping.productIdx === -1 &&
      /\b(?:product|target)\b|产物|目标产物/i.test(h)
    ) {
      mapping.productIdx = idx;
      return;
    }
    if (
      mapping.reactionIdx === -1 &&
      /\b(?:reaction|transformation)\b|反应/i.test(h) &&
      !/time|temp|condition/i.test(h)
    ) {
      mapping.reactionIdx = idx;
      return;
    }
    if (
      mapping.catalystIdx === -1 &&
      /\b(?:cat\.?|catalyst|photocatalyst)\b|催化剂/i.test(h) &&
      !/\bloading\b|负载量|用量/i.test(h)
    ) {
      mapping.catalystIdx = idx;
      return;
    }
    if (
      mapping.solventIdx === -1 &&
      /\b(?:solv\.?|solvent|medium)\b|溶剂/i.test(h)
    ) {
      mapping.solventIdx = idx;
      return;
    }
    if (
      mapping.tempIdx === -1 &&
      (/\b(?:temp\.?|temperature)\b|°\s*C|℃|温度/i.test(h) || /^T\s*[(/[]/.test(h))
    ) {
      mapping.tempIdx = idx;
      return;
    }
    if (
      mapping.timeIdx === -1 &&
      (/\b(?:time|duration)\b|时间/i.test(h) || /^t\s*[(/[]/.test(h))
    ) {
      mapping.timeIdx = idx;
      return;
    }
    if (
      mapping.yieldIdx === -1 &&
      /\b(?:yield)\b|收率|产率/i.test(h)
    ) {
      mapping.yieldIdx = idx;
      return;
    }
    if (
      mapping.selectivityIdx === -1 &&
      /\b(?:sel\.?|selectivity|e\.?e\.?)\b|选择性/i.test(h)
    ) {
      mapping.selectivityIdx = idx;
      return;
    }
    if (
      mapping.conditionIdx === -1 &&
      /\b(?:conditions?)\b|条件/i.test(h)
    ) {
      mapping.conditionIdx = idx;
    }
  });

  // Fallback: if no explicit Yield column exists but Conversion column exists
  if (mapping.yieldIdx === -1) {
    const convIdx = headers.findIndex((h) =>
      /\b(?:conv\.?|conversion)\b|转化率/i.test(h),
    );
    if (convIdx !== -1) {
      mapping.yieldIdx = convIdx;
    }
  }

  return mapping;
}

function inferCaptionSubstrateAndProduct(caption: string): {
  substrate?: RecognizedChemicalEntity;
  product?: RecognizedChemicalEntity;
} {
  if (!caption) return {};

  const proseMatch =
    /(?:oxidation|conversion|hydrogenation|reduction|coupling|transformation|reaction|valorization)\s+of\s+([^,.;:()]{2,65}?)\s*(?:to|into|→|->|=>)\s*([^,.;:()]{2,80}?)(?=\s+(?:over|with|in|under|using|catalyzed|at|by)\b|[.,;:]|$)/i.exec(
      caption,
    );
  if (proseMatch) {
    const subEntity = recognizeChemicalEntitiesInText(proseMatch[1])[0];
    const rhsRaw = proseMatch[2];
    let prodEntity: RecognizedChemicalEntity | undefined;
    if (/(?:→|->|=>)/.test(rhsRaw)) {
      const steps = rhsRaw.split(/\s*(?:→|->|=>)\s*/);
      for (let idx = steps.length - 1; idx >= 0; idx -= 1) {
        const found = recognizeChemicalEntitiesInText(steps[idx])[0];
        if (found) {
          prodEntity = found;
          break;
        }
      }
    } else {
      prodEntity = recognizeChemicalEntitiesInText(rhsRaw)[0];
    }
    if (subEntity || prodEntity) {
      return { substrate: subEntity, product: prodEntity };
    }
  }

  const arrowChainMatch =
    /\b([A-Za-z0-9,'()-]+(?:\s+[A-Za-z0-9,'()-]+){0,3}(?:\s*(?:→|->|=>)\s*[A-Za-z0-9,'()-]+(?:\s+[A-Za-z0-9,'()-]+){0,3})+)/.exec(
      caption,
    );
  if (!arrowChainMatch) return {};

  const chainSegments = arrowChainMatch[1].split(/\s*(?:→|->|=>)\s*/);
  if (chainSegments.length < 2) return {};

  const subEntity = recognizeChemicalEntitiesInText(chainSegments[0]).at(-1);
  const lastRaw = chainSegments[chainSegments.length - 1].replace(
    /\s+(?:over|with|in|under|using|catalyzed|at|by)\b[\s\S]*$/i,
    "",
  );
  const prodEntity = recognizeChemicalEntitiesInText(lastRaw)[0];
  return { substrate: subEntity, product: prodEntity };
}

function extractReactionEntriesFromGrid(
  caption: string,
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): ReconstructedReactionTableRow[] {
  const roles = detectColumnRoles(headers);
  const hasMappedChemistryColumns =
    roles.substrateIdx !== -1 ||
    roles.productIdx !== -1 ||
    roles.reactionIdx !== -1 ||
    roles.catalystIdx !== -1 ||
    roles.solventIdx !== -1 ||
    roles.tempIdx !== -1 ||
    roles.timeIdx !== -1 ||
    roles.yieldIdx !== -1 ||
    roles.selectivityIdx !== -1 ||
    roles.conditionIdx !== -1;

  if (!hasMappedChemistryColumns) {
    return [];
  }

  const captionPair = inferCaptionSubstrateAndProduct(caption);
  const reactionEntries: ReconstructedReactionTableRow[] = [];

  rows.forEach((row, rowIdx) => {
    const rawEntry =
      roles.entryIdx !== -1 ? cleanCellText(row[roles.entryIdx] ?? "") : "";
    const entryLabel = rawEntry || String(rowIdx + 1);

    let substrateName: string | undefined;
    let substrateSmiles: string | undefined;
    let productName: string | undefined;
    let productSmiles: string | undefined;

    if (roles.substrateIdx !== -1) {
      const cell = cleanCellText(row[roles.substrateIdx] ?? "");
      if (!isEmptyPlaceholder(cell)) {
        substrateName = cell;
        const entities = recognizeChemicalEntitiesInText(cell);
        if (entities.length > 0) {
          substrateSmiles = entities.map((e) => e.smiles).join(".");
        }
      }
    }

    if (roles.productIdx !== -1) {
      const cell = cleanCellText(row[roles.productIdx] ?? "");
      if (!isEmptyPlaceholder(cell)) {
        productName = cell;
        const entity = recognizeChemicalEntitiesInText(cell)[0];
        if (entity) {
          productSmiles = entity.smiles;
        }
      }
    }

    if (roles.reactionIdx !== -1) {
      const cell = cleanCellText(row[roles.reactionIdx] ?? "");
      const parts = cell.split(/\s*(?:→|->|=>|\bto\b)\s*/i);
      if (parts.length >= 2) {
        const firstPart = parts[0];
        const lastPart = parts[parts.length - 1];
        if (!substrateName && !isEmptyPlaceholder(firstPart)) {
          substrateName = firstPart;
          substrateSmiles = recognizeChemicalEntitiesInText(firstPart)[0]?.smiles;
        }
        if (!productName && !isEmptyPlaceholder(lastPart)) {
          productName = lastPart;
          productSmiles = recognizeChemicalEntitiesInText(lastPart)[0]?.smiles;
        }
      }
    }

    if (!substrateName && roles.substrateIdx === -1 && captionPair.substrate) {
      substrateName = captionPair.substrate.rawToken;
      substrateSmiles = captionPair.substrate.smiles;
    }
    if (!productName && roles.productIdx === -1 && captionPair.product) {
      productName = captionPair.product.rawToken;
      productSmiles = captionPair.product.smiles;
    }

    const reactionSmiles =
      substrateSmiles && productSmiles
        ? `${substrateSmiles}>>${productSmiles}`
        : undefined;

    let catalyst: string | undefined;
    if (roles.catalystIdx !== -1) {
      const cell = cleanCellText(row[roles.catalystIdx] ?? "");
      if (!isEmptyPlaceholder(cell)) {
        catalyst = cell;
      }
    }

    let solvent: string | undefined;
    if (roles.solventIdx !== -1) {
      const cell = cleanCellText(row[roles.solventIdx] ?? "");
      if (!isEmptyPlaceholder(cell)) {
        solvent = cell;
      }
    }

    let tempParsed: { temperatureRaw?: string; temperatureC?: number } = {};
    if (roles.tempIdx !== -1) {
      tempParsed = parseTemperatureValue(
        row[roles.tempIdx] ?? "",
        headers[roles.tempIdx] ?? "",
      );
    }

    let timeParsed: { timeRaw?: string; timeHours?: number } = {};
    if (roles.timeIdx !== -1) {
      timeParsed = parseTimeValue(
        row[roles.timeIdx] ?? "",
        headers[roles.timeIdx] ?? "",
      );
    }

    if (roles.conditionIdx !== -1) {
      const condCell = row[roles.conditionIdx] ?? "";
      if (!tempParsed.temperatureRaw) {
        tempParsed = parseTemperatureValue(condCell, "");
      }
      if (!timeParsed.timeRaw) {
        timeParsed = parseTimeValue(condCell, "");
      }
      if (!solvent || !catalyst) {
        const condEntities = recognizeChemicalEntitiesInText(condCell);
        if (!solvent) {
          solvent = condEntities.find((e) => e.role === "solvent")?.canonicalName;
        }
        if (!catalyst) {
          catalyst = condEntities.find((e) => e.role === "catalyst")?.canonicalName;
        }
      }
    }

    const yieldPercent =
      roles.yieldIdx !== -1
        ? parsePercentageValue(row[roles.yieldIdx] ?? "", true)
        : undefined;

    const selectivityPercent =
      roles.selectivityIdx !== -1
        ? parsePercentageValue(row[roles.selectivityIdx] ?? "", true)
        : undefined;

    const hasSignal = Boolean(
      substrateName ||
        productName ||
        catalyst ||
        solvent ||
        tempParsed.temperatureRaw ||
        timeParsed.timeRaw ||
        yieldPercent !== undefined ||
        selectivityPercent !== undefined,
    );

    if (!hasSignal) return;

    reactionEntries.push({
      entryLabel,
      ...(substrateName ? { substrateName } : {}),
      ...(substrateSmiles ? { substrateSmiles } : {}),
      ...(productName ? { productName } : {}),
      ...(productSmiles ? { productSmiles } : {}),
      ...(reactionSmiles ? { reactionSmiles } : {}),
      ...(catalyst ? { catalyst } : {}),
      ...(solvent ? { solvent } : {}),
      ...(tempParsed.temperatureRaw
        ? { temperatureRaw: tempParsed.temperatureRaw }
        : {}),
      ...(tempParsed.temperatureC !== undefined
        ? { temperatureC: tempParsed.temperatureC }
        : {}),
      ...(timeParsed.timeRaw ? { timeRaw: timeParsed.timeRaw } : {}),
      ...(timeParsed.timeHours !== undefined
        ? { timeHours: timeParsed.timeHours }
        : {}),
      ...(yieldPercent !== undefined ? { yieldPercent } : {}),
      ...(selectivityPercent !== undefined ? { selectivityPercent } : {}),
    });
  });

  return reactionEntries;
}

function assembleReconstructedTable(params: {
  readonly tableIndex: number;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly pageNumber: number;
  readonly caption: string;
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
}): ReconstructedPdfTable {
  const {
    tableIndex,
    paperId,
    paperTitle,
    pageNumber,
    caption,
    headers,
    rows,
  } = params;
  const colCount = headers.length;
  const normalizedRows = rows.map((row) => {
    const padded = Array.from({ length: colCount }, (_, idx) =>
      cleanCellText(row[idx] ?? ""),
    );
    return padded;
  });
  const normalizedHeaders = headers.map(cleanCellText);
  const finalCaption =
    cleanCellText(caption) ||
    `${cleanCellText(paperTitle) || "Literature"} · Table ${tableIndex + 1} (p.${pageNumber})`;

  const fullTableText = [
    finalCaption,
    normalizedHeaders.join(" | "),
    ...normalizedRows.map((r) => r.join(" | ")),
  ].join("\n");

  const recognizedChemicals = recognizeChemicalEntitiesInText(
    fullTableText,
    pageNumber,
  );
  const reactionEntries = extractReactionEntriesFromGrid(
    finalCaption,
    normalizedHeaders,
    normalizedRows,
  );

  const idPrefix = paperId
    ? paperId.replace(/[^A-Za-z0-9_-]/g, "-")
    : (paperTitle || "paper")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 24) || "paper";

  return {
    id: `${idPrefix}-p${pageNumber}-table-${tableIndex + 1}`,
    ...(paperId ? { paperId } : {}),
    paperTitle,
    pageNumber,
    caption: finalCaption,
    headers: normalizedHeaders,
    rows: normalizedRows,
    csvText: buildRfc4180Csv(normalizedHeaders, normalizedRows),
    markdownTable: buildGfmMarkdownTable(normalizedHeaders, normalizedRows),
    reactionEntries,
    recognizedChemicals,
  };
}

// ============================================================================
// 3. Positioned PDF Text Atoms -> Multi-Column Table Grid Reconstruction
// ============================================================================

interface PositionedCellToken {
  text: string;
  x: number;
  xEnd: number;
  hasExplicitWidth: boolean;
}

interface PositionedHorizontalRow {
  centerY: number;
  minInputIdx: number;
  cells: PositionedCellToken[];
  joinedText: string;
}

function groupPositionedAtomsIntoRows(
  items: readonly PdfPositionedTextAtom[],
  yTolerancePt = DEFAULT_ROW_Y_TOLERANCE_PT,
): PositionedHorizontalRow[] {
  const valid = items
    .map((atom, inputIdx) => ({ atom, inputIdx }))
    .filter(
      ({ atom }) =>
        Boolean(atom) &&
        typeof atom.str === "string" &&
        atom.str.trim().length > 0 &&
        Number.isFinite(atom.x) &&
        Number.isFinite(atom.y),
    );

  if (valid.length === 0) return [];

  // Sort by Y ascending to cluster horizontal lines within yTolerancePt
  const byY = [...valid].sort((a, b) => a.atom.y - b.atom.y);
  const rawClusters: Array<{
    sumY: number;
    minInputIdx: number;
    entries: typeof valid;
  }> = [];

  for (const item of byY) {
    const last = rawClusters.at(-1);
    const meanY = last ? last.sumY / last.entries.length : 0;
    if (last && Math.abs(item.atom.y - meanY) <= yTolerancePt) {
      last.entries.push(item);
      last.sumY += item.atom.y;
      last.minInputIdx = Math.min(last.minInputIdx, item.inputIdx);
    } else {
      rawClusters.push({
        sumY: item.atom.y,
        minInputIdx: item.inputIdx,
        entries: [item],
      });
    }
  }

  const rows: PositionedHorizontalRow[] = rawClusters.map((cluster) => {
    const centerY = cluster.sumY / cluster.entries.length;
    const sortedByX = [...cluster.entries].sort(
      (a, b) => a.atom.x - b.atom.x || a.inputIdx - b.inputIdx,
    );

    const cells: PositionedCellToken[] = [];
    for (const { atom } of sortedByX) {
      const str = cleanCellText(atom.str);
      if (!str) continue;
      const hasExplicitWidth =
        typeof atom.width === "number" &&
        Number.isFinite(atom.width) &&
        atom.width > 0;
      const width = hasExplicitWidth ? (atom.width as number) : 0;
      const x = atom.x;
      const xEnd = x + width;

      const prev = cells.at(-1);
      if (prev) {
        const isNumberPlusUnit =
          /\d$/.test(prev.text) &&
          /^(?:°\s*C|℃|K|%|h|hr|hrs|min|mins|mol\s*%|wt\s*%|equiv\.?|mmol|mg|mL)\b/i.test(
            str,
          ) &&
          x - prev.x >= 0 &&
          x - prev.x <= 28;
        const isFootnoteSuffix =
          /[\d%]$/.test(prev.text) &&
          (ONLY_SUPERSCRIPT_FOOTNOTE_RE.test(str) ||
            ONLY_BRACKETED_FOOTNOTE_RE.test(str)) &&
          x - prev.x >= 0 &&
          x - prev.x <= 32;
        const isParentheticalYieldSuffix =
          /\d\s*%?$/.test(stripTableFootnoteMarkers(prev.text)) &&
          /^\(\s*[>≥]?\s*\d{1,3}(?:\.\d+)?\s*%?[^()]{0,16}\)$/.test(str) &&
          x - prev.x >= 0 &&
          x - prev.x <= 40;
        const shouldMerge =
          isNumberPlusUnit ||
          isFootnoteSuffix ||
          isParentheticalYieldSuffix ||
          (prev.hasExplicitWidth && hasExplicitWidth
            ? x - prev.xEnd >= -2 && x - prev.xEnd <= 6.5
            : Math.abs(x - prev.x) <= 2.5);
        if (shouldMerge) {
          const glueNoSpace =
            str === "%" || ONLY_SUPERSCRIPT_FOOTNOTE_RE.test(str);
          prev.text = glueNoSpace ? `${prev.text}${str}` : `${prev.text} ${str}`;
          prev.xEnd = Math.max(prev.xEnd, xEnd);
          prev.hasExplicitWidth = prev.hasExplicitWidth && hasExplicitWidth;
          continue;
        }
      }

      cells.push({ text: str, x, xEnd, hasExplicitWidth });
    }

    return {
      centerY,
      minInputIdx: cluster.minInputIdx,
      cells,
      joinedText: cells.map((c) => c.text).join(" "),
    };
  });

  // Determine vertical coordinate orientation:
  // PDF user-space (`pdfjs` transform[5]) has descending Y top-to-bottom;
  // synthetic screen-space coordinates may have ascending Y top-to-bottom.
  let orientationVote = 0;
  const captionRow = rows.find((r) => TABLE_CAPTION_LINE_RE.test(r.joinedText));
  const headerRow = rows.find(
    (r) => r.cells.length >= 3 && countHeaderKeywords(r.cells.map((c) => c.text)) >= 2,
  );
  const entry1Row = rows.find(
    (r) => r.cells.length >= 2 && /^1[a-z]?$/i.test(r.cells[0].text),
  );
  const entry2Row = rows.find(
    (r) => r.cells.length >= 2 && /^2[a-z]?$/i.test(r.cells[0].text),
  );

  if (captionRow && headerRow && Math.abs(captionRow.centerY - headerRow.centerY) < 160) {
    orientationVote += captionRow.centerY > headerRow.centerY ? 3 : -3;
  }
  if (headerRow && entry1Row && Math.abs(headerRow.centerY - entry1Row.centerY) < 160) {
    orientationVote += headerRow.centerY > entry1Row.centerY ? 3 : -3;
  }
  if (entry1Row && entry2Row && Math.abs(entry1Row.centerY - entry2Row.centerY) < 120) {
    orientationVote += entry1Row.centerY > entry2Row.centerY ? 2 : -2;
  }

  if (orientationVote === 0 && rows.length >= 3) {
    const byInput = [...rows].sort((a, b) => a.minInputIdx - b.minInputIdx);
    let ascSteps = 0;
    let descSteps = 0;
    for (let i = 1; i < byInput.length; i += 1) {
      if (byInput[i].centerY > byInput[i - 1].centerY) ascSteps += 1;
      else if (byInput[i].centerY < byInput[i - 1].centerY) descSteps += 1;
    }
    if (ascSteps > 0 && descSteps === 0) {
      orientationVote = -1;
    }
  }

  const descendingY = orientationVote >= 0;
  rows.sort((a, b) =>
    descendingY ? b.centerY - a.centerY : a.centerY - b.centerY,
  );

  return rows;
}

interface CandidateTableBlock {
  caption: string;
  hasExplicitCaption: boolean;
  rows: PositionedHorizontalRow[];
}

function isFootnoteOrFigureRow(row: PositionedHorizontalRow): boolean {
  const txt = row.joinedText;
  if (/^(?:Fig(?:ure)?\.?|Scheme)\s*S?\d+\b/i.test(txt)) return true;
  if (
    row.cells.length <= 2 &&
    /^(?:[a-d*†‡]\s*)?(?:Reaction\s+conditions|Conditions|Note|Notes|Footnote)\s*[:.]/i.test(
      txt,
    )
  ) {
    return true;
  }
  return false;
}

function isLikelyProseRow(row: PositionedHorizontalRow): boolean {
  if (row.cells.length === 0) return true;
  if (row.cells.length === 1) return true;
  // Two-column journal prose lines typically have 2 long sentence fragments
  if (row.cells.length === 2) {
    const avgLen =
      (row.cells[0].text.length + row.cells[1].text.length) / 2;
    if (avgLen > 42 && countHeaderKeywords(row.cells.map((c) => c.text)) === 0) {
      return true;
    }
  }
  return false;
}

function segmentRowsIntoCandidateBlocks(
  rows: readonly PositionedHorizontalRow[],
): CandidateTableBlock[] {
  const blocks: CandidateTableBlock[] = [];
  let pendingCaption = "";
  let hasExplicitCaption = false;
  let currentRows: PositionedHorizontalRow[] = [];

  const flushCurrent = () => {
    if (currentRows.length >= 2) {
      blocks.push({
        caption: pendingCaption,
        hasExplicitCaption,
        rows: currentRows,
      });
    }
    pendingCaption = "";
    hasExplicitCaption = false;
    currentRows = [];
  };

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (TABLE_CAPTION_LINE_RE.test(row.joinedText)) {
      flushCurrent();
      pendingCaption = row.joinedText;
      hasExplicitCaption = true;
      // Check if immediately next line is a 1-cell wrapped caption continuation
      const next = rows[i + 1];
      const afterNext = rows[i + 2];
      if (
        next &&
        next.cells.length === 1 &&
        !TABLE_CAPTION_LINE_RE.test(next.joinedText) &&
        !isFootnoteOrFigureRow(next) &&
        next.joinedText.length <= 120 &&
        afterNext &&
        afterNext.cells.length >= 2
      ) {
        pendingCaption = `${pendingCaption} ${next.joinedText}`;
        i += 1;
      }
      continue;
    }

    if (
      isFootnoteOrFigureRow(row) ||
      (isLikelyProseRow(row) &&
        !(
          currentRows.length > 0 &&
          row.cells.length === 1 &&
          isUnitContinuationCell(row.cells[0]?.text ?? "")
        ))
    ) {
      if (currentRows.length > 0) {
        flushCurrent();
      } else if (
        hasExplicitCaption &&
        row.cells.length === 1 &&
        row.joinedText.length > 90
      ) {
        // Long paragraph after a table reference mention in prose, reset caption
        pendingCaption = "";
        hasExplicitCaption = false;
      }
      continue;
    }

    const prevRow = currentRows.at(-1);
    if (prevRow && Math.abs(prevRow.centerY - row.centerY) > 60) {
      flushCurrent();
    }

    currentRows.push(row);
  }

  flushCurrent();
  return blocks;
}

function clusterColumnCenters(
  tableRows: readonly PositionedHorizontalRow[],
): number[] {
  const intraRowDxs: number[] = [];
  const allX: number[] = [];

  for (const row of tableRows) {
    for (let i = 0; i < row.cells.length; i += 1) {
      allX.push(row.cells[i].x);
      if (i > 0) {
        const dx = row.cells[i].x - row.cells[i - 1].x;
        if (dx >= 18) {
          intraRowDxs.push(dx);
        }
      }
    }
  }

  if (allX.length === 0) return [];

  intraRowDxs.sort((a, b) => a - b);
  const refDx =
    intraRowDxs.length > 0
      ? intraRowDxs[Math.floor(intraRowDxs.length * 0.1)]
      : Number.POSITIVE_INFINITY;

  const tolerance = Number.isFinite(refDx)
    ? Math.min(26, Math.max(12, refDx * 0.42))
    : 18;

  const sortedX = [...allX].sort((a, b) => a - b);
  const clusters: Array<{ xs: number[]; center: number }> = [];

  for (const x of sortedX) {
    const last = clusters.at(-1);
    if (last && Math.abs(x - last.center) <= tolerance) {
      last.xs.push(x);
      last.center = last.xs.reduce((acc, v) => acc + v, 0) / last.xs.length;
    } else {
      clusters.push({ xs: [x], center: x });
    }
  }

  // Retain column clusters that appear in header row or in at least 2 rows (or all if small table)
  const headerXs = tableRows[0]?.cells.map((c) => c.x) ?? [];
  const filtered = clusters.filter((cluster) => {
    if (cluster.xs.length >= 2) return true;
    return headerXs.some((hx) => Math.abs(hx - cluster.center) <= tolerance);
  });

  return (filtered.length >= 2 ? filtered : clusters).map((c) => c.center);
}

function inferSyntheticHeadersForHeaderlessGrid(
  gridRows: ReadonlyArray<readonly string[]>,
): string[] {
  const colCount = gridRows[0]?.length ?? 0;
  return Array.from({ length: colCount }, (_, colIdx) => {
    const colSamples = gridRows
      .map((r) => r[colIdx] ?? "")
      .filter((v) => !isEmptyPlaceholder(v));
    if (colIdx === 0 && colSamples.every((v) => /^\d+[a-z]?$/i.test(v))) {
      return "Entry";
    }
    if (
      colSamples.some((v) =>
        /(?:°\s*C|℃|\br\.?t\.?(?=\s|$|[,;)])|\broom\s+temp|\bambient\b)/i.test(
          v,
        ),
      )
    ) {
      return "Temp";
    }
    if (colSamples.some((v) => /^\d+(?:\.\d+)?\s*(?:h|hr|min)\b/i.test(v))) {
      return "Time";
    }
    if (colSamples.some((v) => /\d+(?:\.\d+)?\s*%/.test(v))) {
      return "Yield (%)";
    }
    const entities = colSamples
      .map((v) => recognizeChemicalEntitiesInText(v)[0])
      .filter((e): e is RecognizedChemicalEntity => Boolean(e));
    if (entities.length > 0) {
      const roles = entities.map((e) => e.role);
      if (roles.every((r) => r === "solvent")) return "Solvent";
      if (roles.every((r) => r === "catalyst")) return "Catalyst";
      if (roles.every((r) => r === "product")) return "Product";
      if (roles.every((r) => r === "substrate")) return "Substrate";
    }
    return `Column ${colIdx + 1}`;
  });
}

/**
 * Reconstructs multi-column tables from PDF positioned text atoms (`pdfjs`),
 * preserving empty cells via X-coordinate column boundary clustering.
 */
export function reconstructTablesFromPositionedItems(options: {
  paperId?: string;
  paperTitle: string;
  pageNumber: number;
  items: readonly PdfPositionedTextAtom[];
}): ReconstructedPdfTable[] {
  const { paperId, paperTitle, pageNumber, items } = options;
  if (!items || items.length === 0) {
    return [];
  }

  const groupedRows = groupPositionedAtomsIntoRows(items);
  if (groupedRows.length < 2) {
    return [];
  }

  const candidateBlocks = segmentRowsIntoCandidateBlocks(groupedRows);
  const results: ReconstructedPdfTable[] = [];

  for (const block of candidateBlocks) {
    const colCenters = clusterColumnCenters(block.rows);
    const colCount = colCenters.length;

    // Enforce multi-column grid thresholds:
    // - Without caption: >= 3 aligned columns across >= 3 rows
    // - With `Table 1/S1` / `表 1` caption: >= 3 columns across >= 2 rows (or >= 2 columns across >= 3 rows)
    if (!block.hasExplicitCaption) {
      if (colCount < 3 || block.rows.length < 3) {
        continue;
      }
    } else if (
      !(
        (colCount >= 3 && block.rows.length >= 2) ||
        (colCount >= 2 && block.rows.length >= 3)
      )
    ) {
      continue;
    }

    const rawGrid: string[][] = block.rows.map((row) => {
      const aligned = Array.from({ length: colCount }, () => "");
      for (const cell of row.cells) {
        let bestCol = 0;
        let bestDist = Math.abs(cell.x - colCenters[0]);
        for (let k = 1; k < colCount; k += 1) {
          const dist = Math.abs(cell.x - colCenters[k]);
          if (dist < bestDist) {
            bestDist = dist;
            bestCol = k;
          }
        }
        aligned[bestCol] = aligned[bestCol]
          ? `${aligned[bestCol]} ${cell.text}`
          : cell.text;
      }
      return aligned;
    });

    // Drop any completely empty columns
    const activeColIndices = Array.from({ length: colCount }, (_, idx) => idx).filter(
      (colIdx) => rawGrid.some((r) => r[colIdx].trim().length > 0),
    );

    if (
      (!block.hasExplicitCaption && activeColIndices.length < 3) ||
      activeColIndices.length < 2
    ) {
      continue;
    }

    // Check column alignment consistency (>= 3 columns populated across >= 2 rows when uncaptioned)
    if (!block.hasExplicitCaption) {
      const multiRowCols = activeColIndices.filter(
        (colIdx) =>
          rawGrid.filter((r) => r[colIdx].trim().length > 0).length >= 2,
      );
      if (multiRowCols.length < 3) {
        continue;
      }
    }

    const compactGrid = rawGrid.map((r) =>
      activeColIndices.map((colIdx) => cleanCellText(r[colIdx])),
    );

    const firstRow = compactGrid[0];
    const secondRow = compactGrid[1];
    const isHeaderlessNumbered =
      countHeaderKeywords(firstRow) === 0 &&
      /^1[a-z]?$/i.test(firstRow[0] ?? "") &&
      Boolean(secondRow) &&
      /^2[a-z]?$/i.test(secondRow[0] ?? "");

    const rawHeaders = isHeaderlessNumbered
      ? inferSyntheticHeadersForHeaderlessGrid(compactGrid)
      : firstRow;
    const rawDataRows = isHeaderlessNumbered ? compactGrid : compactGrid.slice(1);
    const { headers, rows: dataRows } = isHeaderlessNumbered
      ? { headers: rawHeaders, rows: rawDataRows }
      : mergeSplitHeaderUnitRows(rawHeaders, rawDataRows);

    if (dataRows.length === 0) {
      continue;
    }

    results.push(
      assembleReconstructedTable({
        tableIndex: results.length,
        paperId,
        paperTitle,
        pageNumber,
        caption: block.caption,
        headers,
        rows: dataRows,
      }),
    );
  }

  return results;
}

// ============================================================================
// 4. Plain-Text & OA XML Table Reconstruction (`reconstructTablesFromPlainText`)
// ============================================================================

function decodeBasicXmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&deg;|&#176;|&#x00b0;/gi, "°")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripXmlTags(input: string): string {
  return cleanCellText(decodeBasicXmlEntities(input.replace(/<[^>]+>/g, " ")));
}

function extractXmlHtmlTables(options: {
  paperId?: string;
  paperTitle: string;
  pageNumber: number;
  text: string;
  startIndex: number;
}): { tables: ReconstructedPdfTable[]; remainingText: string } {
  const { paperId, paperTitle, pageNumber, text, startIndex } = options;
  if (!/<table[\s>]/i.test(text)) {
    return { tables: [], remainingText: text };
  }

  const tables: ReconstructedPdfTable[] = [];
  const blockRe =
    /<table-wrap\b[^>]*>[\s\S]*?<\/table-wrap>|<table\b[^>]*>[\s\S]*?<\/table>/gi;

  const remainingText = text.replace(blockRe, (blockXml) => {
    const labelMatch = /<label\b[^>]*>([\s\S]*?)<\/label>/i.exec(blockXml);
    const captionMatch = /<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(blockXml);
    const captionParts = [
      labelMatch ? stripXmlTags(labelMatch[1]) : "",
      captionMatch ? stripXmlTags(captionMatch[1]) : "",
    ].filter(Boolean);
    const caption = captionParts.join(". ");

    const trMatches = [...blockXml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    const parsedRows: string[][] = [];
    for (const tr of trMatches) {
      const cellMatches = [
        ...tr[1].matchAll(/<(?:th|td)\b([^>]*)>([\s\S]*?)<\/(?:th|td)>/gi),
      ];
      if (cellMatches.length === 0) continue;
      const rowCells: string[] = [];
      for (const cell of cellMatches) {
        const attrs = cell[1] ?? "";
        const content = stripXmlTags(cell[2] ?? "");
        const colspanMatch = /\bcolspan\s*=\s*["']?(\d+)/i.exec(attrs);
        const colspan = colspanMatch
          ? Math.min(12, Math.max(1, Number(colspanMatch[1])))
          : 1;
        rowCells.push(content);
        for (let c = 1; c < colspan; c += 1) {
          rowCells.push("");
        }
      }
      if (rowCells.some((c) => c.length > 0)) {
        parsedRows.push(rowCells);
      }
    }

    if (parsedRows.length >= 2) {
      const maxCols = Math.max(...parsedRows.map((r) => r.length));
      if (maxCols >= 2) {
        const rawHeaders = Array.from(
          { length: maxCols },
          (_, i) => parsedRows[0][i] ?? "",
        );
        const { headers, rows: dataRows } = mergeSplitHeaderUnitRows(
          rawHeaders,
          parsedRows.slice(1),
        );
        if (dataRows.length > 0) {
          tables.push(
            assembleReconstructedTable({
              tableIndex: startIndex + tables.length,
              paperId,
              paperTitle,
              pageNumber,
              caption,
              headers,
              rows: dataRows,
            }),
          );
        }
      }
    }
    return "\n";
  });

  return { tables, remainingText };
}

const GFM_SEPARATOR_LINE_RE =
  /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;

function splitPipeRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((c) => cleanCellText(c));
}

function splitAlignedColumnsWithOffsets(
  line: string,
): Array<{ text: string; offset: number }> {
  if (line.includes("\t")) {
    const parts = line.split("\t");
    let cursor = 0;
    const result: Array<{ text: string; offset: number }> = [];
    for (const part of parts) {
      result.push({ text: cleanCellText(part), offset: cursor });
      cursor += part.length + 1;
    }
    return result;
  }

  const tokens: Array<{ text: string; offset: number }> = [];
  const tokenRe = /\S+(?:\s\S+)*/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(line)) !== null) {
    tokens.push({ text: cleanCellText(m[0]), offset: m.index });
  }
  return tokens;
}

interface InlineScreeningParsedRow {
  entryLabel: string;
  substrate?: string;
  product?: string;
  catalyst?: string;
  solvent?: string;
  temperature?: string;
  time?: string;
  yieldText?: string;
  selectivityText?: string;
}

const NUMBERED_SCREENING_LINE_RE =
  /^\s*(?:Entry\s*#?\s*)?(\d{1,2}[a-z]?)\s*(?:[:.)\-–]\s+|\s+)(.+)$/i;

function parseInlineScreeningLine(
  line: string,
): InlineScreeningParsedRow | null {
  const m = NUMBERED_SCREENING_LINE_RE.exec(line);
  if (!m) return null;
  const entryLabel = m[1];
  const body = m[2].trim();
  if (!body || body.length > 260) return null;

  const entities = recognizeChemicalEntitiesInText(body);
  const tempMatch =
    /(-?\d{1,3}(?:\.\d+)?\s*(?:°\s*C|℃)|(?:2[5-9]\d|[3-9]\d{2})\s*K|\br\.t\.(?=\s|$|[,;)])|\br\.?t\b|\broom\s+temp(?:erature)?\.?(?=\s|$|[,;)])|\bambient(?:\s+temp(?:erature)?\.?)?(?=\s|$|[,;)])|\breflux\b|室温)/i.exec(
      body,
    );
  const timeMatch =
    /\b(\d{1,3}(?:\.\d+)?\s*(?:h|hr|hrs|hours?|min|mins|minutes?))\b/i.exec(
      body,
    );
  const pctMatches = [
    ...body.matchAll(
      /(?:[>≥]\s*)?(\d{1,3}(?:\.\d+)?\s*%)(?:[^\w\s,%()[\].;-]+|\s*\[[a-z0-9*†‡,]+\])?(?:\s*\(\s*\d{1,3}(?:\.\d+)?\s*%?[^()]{0,14}\))?(?:\s*(yield|conv(?:ersion)?|sel(?:ectivity)?|ee))?/gi,
    ),
  ];

  // Require genuine chemistry screening evidence on the line
  const evidenceScore =
    (entities.length > 0 ? 1 : 0) +
    (tempMatch ? 1 : 0) +
    (timeMatch ? 1 : 0) +
    (pctMatches.length > 0 ? 1 : 0);
  if (evidenceScore < 2) {
    return null;
  }

  let yieldText: string | undefined;
  let selectivityText: string | undefined;
  for (const pm of pctMatches) {
    const val = cleanCellText(pm[1]);
    const tag = (pm[2] ?? "").toLowerCase();
    if (tag.startsWith("sel") || tag === "ee") {
      selectivityText = selectivityText ?? val;
    } else {
      yieldText = yieldText ?? val;
    }
  }

  const substrates = entities.filter((e) => e.role === "substrate");
  const products = entities.filter((e) => e.role === "product");
  const catalysts = entities.filter((e) => e.role === "catalyst");
  const solvents = entities.filter((e) => e.role === "solvent");

  // Also check explicit "Cat." or metal/support token if not in dictionary
  let catalystName = catalysts[0]?.rawToken;
  if (!catalystName) {
    const catFallback =
      /\b((?:Au|Pd|Pt|Ru|Rh|Ir|Cu|Ni|Co|Fe|Mn|Ag)(?:[-/](?:Pd|Pt|Au|Cu|Ni|Co|Fe|C|TiO2|CeO2|Al2O3|SiO2|ZrO2|MOF|g-C3N4))+)\b/.exec(
        body,
      );
    if (catFallback) catalystName = catFallback[1];
  }

  return {
    entryLabel,
    substrate: substrates[0]?.rawToken,
    product: products[0]?.rawToken,
    catalyst: catalystName,
    solvent: solvents[0]?.canonicalName,
    temperature: tempMatch ? cleanCellText(tempMatch[1]) : undefined,
    time: timeMatch ? cleanCellText(timeMatch[1]) : undefined,
    yieldText,
    selectivityText,
  };
}

/**
 * Reconstructs structured chemistry / screening tables from plain page text or
 * OA XML / Markdown / tab-aligned / multi-space / numbered screening snippets.
 */
export function reconstructTablesFromPlainText(options: {
  paperId?: string;
  paperTitle: string;
  pageNumber?: number;
  text: string;
}): ReconstructedPdfTable[] {
  const { paperId, paperTitle, pageNumber = 1, text } = options;
  if (!text || !text.trim()) {
    return [];
  }

  const results: ReconstructedPdfTable[] = [];

  // 1. Extract XML / HTML `<table>` blocks first (OA full-text XML snippets)
  const xmlExtracted = extractXmlHtmlTables({
    paperId,
    paperTitle,
    pageNumber,
    text,
    startIndex: 0,
  });
  results.push(...xmlExtracted.tables);

  const lines = xmlExtracted.remainingText.split(/\r?\n/);
  let pendingCaption = "";
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (TABLE_CAPTION_LINE_RE.test(trimmed) && !trimmed.includes("|")) {
      pendingCaption = cleanCellText(trimmed);
      i += 1;
      continue;
    }

    // 2. Pipe / Markdown table block
    const pipeCount = (trimmed.match(/\|/g) ?? []).length;
    if (pipeCount >= 2) {
      const pipeLines: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (!cur || (cur.match(/\|/g) ?? []).length < 2) break;
        pipeLines.push(cur);
        i += 1;
      }
      const contentRows = pipeLines
        .filter((l) => !GFM_SEPARATOR_LINE_RE.test(l))
        .map(splitPipeRow)
        .filter((cells) => cells.length >= 2 && cells.some(Boolean));

      if (contentRows.length >= 2) {
        const colCount = Math.max(...contentRows.map((r) => r.length));
        if (colCount >= 2) {
          const rawHeaders = Array.from(
            { length: colCount },
            (_, idx) => contentRows[0][idx] ?? "",
          );
          const { headers, rows: mergedPipeRows } = mergeSplitHeaderUnitRows(
            rawHeaders,
            contentRows.slice(1),
          );
          if (mergedPipeRows.length > 0) {
            results.push(
              assembleReconstructedTable({
                tableIndex: results.length,
                paperId,
                paperTitle,
                pageNumber,
                caption: pendingCaption,
                headers,
                rows: mergedPipeRows,
              }),
            );
            pendingCaption = "";
            continue;
          }
        }
      }
    }

    // 3. Tab-separated or multi-space (`\s{2,}`) aligned multi-column block
    const isTabOrMultiSpace =
      rawLine.includes("\t") || /\S\s{2,}\S/.test(rawLine);
    if (isTabOrMultiSpace) {
      const firstCells = splitAlignedColumnsWithOffsets(rawLine);
      if (firstCells.length >= 3) {
        const blockLines: Array<Array<{ text: string; offset: number }>> = [
          firstCells,
        ];
        let j = i + 1;
        while (j < lines.length) {
          const nextRaw = lines[j];
          const nextTrim = nextRaw.trim();
          if (!nextTrim || TABLE_CAPTION_LINE_RE.test(nextTrim)) break;
          const isSingleIndentedUnitSubRow =
            j === i + 1 &&
            !nextRaw.includes("\t") &&
            /^\s{2,}\S/.test(nextRaw);
          if (
            !nextRaw.includes("\t") &&
            !/\S\s{2,}\S/.test(nextRaw) &&
            !isSingleIndentedUnitSubRow
          ) {
            break;
          }
          const cells = splitAlignedColumnsWithOffsets(nextRaw);
          if (cells.length < 2) {
            if (
              isSingleIndentedUnitSubRow &&
              cells.length === 1 &&
              isUnitContinuationCell(cells[0]?.text ?? "")
            ) {
              blockLines.push(cells);
              j += 1;
              continue;
            }
            break;
          }
          blockLines.push(cells);
          j += 1;
        }

        const minRowsRequired = pendingCaption ? 2 : 3;
        if (blockLines.length >= minRowsRequired) {
          const headerLine = blockLines[0];
          const allSameColCount = blockLines.every(
            (r) => r.length === headerLine.length,
          );

          let headers: string[];
          let dataRows: string[][];

          if (allSameColCount) {
            const rawGrid = blockLines.map((r) => r.map((c) => c.text));
            const isHeaderless =
              countHeaderKeywords(rawGrid[0]) === 0 &&
              /^1[a-z]?$/i.test(rawGrid[0][0] ?? "") &&
              /^2[a-z]?$/i.test(rawGrid[1]?.[0] ?? "");
            if (isHeaderless) {
              headers = inferSyntheticHeadersForHeaderlessGrid(rawGrid);
              dataRows = rawGrid;
            } else {
              const merged = mergeSplitHeaderUnitRows(
                rawGrid[0],
                rawGrid.slice(1),
              );
              headers = merged.headers;
              dataRows = merged.rows;
            }
          } else {
            // Reconstruct missing blank cells via character-offset X-clustering!
            const syntheticPositioned: PdfPositionedTextAtom[] = [];
            blockLines.forEach((rowTokens, rowIdx) => {
              const y = 1000 - rowIdx * 20;
              for (const tok of rowTokens) {
                syntheticPositioned.push({
                  str: tok.text,
                  x: tok.offset * 6,
                  y,
                });
              }
            });
            const reconstructed = reconstructTablesFromPositionedItems({
              paperId,
              paperTitle,
              pageNumber,
              items: syntheticPositioned,
            })[0];
            if (reconstructed) {
              headers = [...reconstructed.headers];
              dataRows = reconstructed.rows.map((r) => [...r]);
            } else {
              const maxCols = Math.max(...blockLines.map((r) => r.length));
              headers = Array.from(
                { length: maxCols },
                (_, idx) => headerLine[idx]?.text ?? "",
              );
              dataRows = blockLines
                .slice(1)
                .map((r) =>
                  Array.from({ length: maxCols }, (_, idx) => r[idx]?.text ?? ""),
                );
            }
          }

          if (dataRows.length > 0 && headers.length >= 3) {
            results.push(
              assembleReconstructedTable({
                tableIndex: results.length,
                paperId,
                paperTitle,
                pageNumber,
                caption: pendingCaption,
                headers,
                rows: dataRows,
              }),
            );
            pendingCaption = "";
            i = j;
            continue;
          }
        }
      }
    }

    // 4. Single-space header + numbered chemistry screening lines OR `Entry 1 ... 94%` blocks
    let startIdx = i;
    const singleSpaceWords = trimmed.split(/\s+/);
    const hasSingleSpaceHeader =
      singleSpaceWords.length >= 4 &&
      singleSpaceWords.length <= 12 &&
      countHeaderKeywords(singleSpaceWords) >= 3;
    if (hasSingleSpaceHeader) {
      startIdx = i + 1;
    }

    const screeningRows: InlineScreeningParsedRow[] = [];
    let k = startIdx;
    while (k < lines.length) {
      const candidateLine = lines[k].trim();
      if (!candidateLine) break;
      const parsed = parseInlineScreeningLine(candidateLine);
      if (!parsed) break;
      screeningRows.push(parsed);
      k += 1;
    }

    if (screeningRows.length >= 2) {
      const optionalColumns: Array<{
        header: string;
        pick: (r: InlineScreeningParsedRow) => string;
      }> = [
        { header: "Entry", pick: (r) => r.entryLabel },
        { header: "Substrate", pick: (r) => r.substrate ?? "" },
        { header: "Product", pick: (r) => r.product ?? "" },
        { header: "Catalyst", pick: (r) => r.catalyst ?? "" },
        { header: "Solvent", pick: (r) => r.solvent ?? "" },
        { header: "Temp", pick: (r) => r.temperature ?? "" },
        { header: "Time", pick: (r) => r.time ?? "" },
        { header: "Yield (%)", pick: (r) => r.yieldText ?? "" },
        { header: "Selectivity (%)", pick: (r) => r.selectivityText ?? "" },
      ];

      const activeCols = optionalColumns.filter(
        (col, idx) =>
          idx === 0 || screeningRows.some((r) => col.pick(r).length > 0),
      );

      if (activeCols.length >= 3) {
        const headers = activeCols.map((c) => c.header);
        const dataRows = screeningRows.map((r) =>
          activeCols.map((c) => c.pick(r)),
        );
        results.push(
          assembleReconstructedTable({
            tableIndex: results.length,
            paperId,
            paperTitle,
            pageNumber,
            caption: pendingCaption,
            headers,
            rows: dataRows,
          }),
        );
        pendingCaption = "";
        i = k;
        continue;
      }
    }

    i += 1;
  }

  return results;
}

// ============================================================================
// 5. Literature -> `/draw` Structure & Reaction SMILES Handoff
// ============================================================================

let pendingDrawHandoff: LiteratureDrawHandoffPayload | undefined;

function getSessionStorageSafe(): Storage | undefined {
  if (typeof window !== "undefined") {
    try {
      return window.sessionStorage;
    } catch {
      return undefined;
    }
  }
  if (typeof sessionStorage !== "undefined") {
    try {
      return sessionStorage;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function isHandoffFresh(
  payload: LiteratureDrawHandoffPayload | undefined,
): payload is LiteratureDrawHandoffPayload {
  return Boolean(
    payload &&
      typeof payload.createdAt === "number" &&
      Number.isFinite(payload.createdAt) &&
      Date.now() - payload.createdAt < DRAW_HANDOFF_TTL_MS,
  );
}

export function requestLiteratureDrawHandoff(
  payload: LiteratureDrawHandoffPayload,
): void {
  pendingDrawHandoff = payload;
  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      storage.setItem(DRAW_HANDOFF_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* sessionStorage optional */
    }
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(
      new CustomEvent<LiteratureDrawHandoffPayload>(
        ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
        { detail: payload },
      ),
    );
  }
}

export function consumeLiteratureDrawHandoff():
  | LiteratureDrawHandoffPayload
  | undefined {
  let candidate = pendingDrawHandoff;
  pendingDrawHandoff = undefined;

  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      const raw = storage.getItem(DRAW_HANDOFF_STORAGE_KEY);
      storage.removeItem(DRAW_HANDOFF_STORAGE_KEY);
      if (!candidate && raw) {
        candidate = JSON.parse(raw) as LiteratureDrawHandoffPayload;
      }
    } catch {
      /* ignore malformed sessionStorage */
    }
  }

  return isHandoffFresh(candidate) ? candidate : undefined;
}
