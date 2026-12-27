/**
 * ISO-4 Academic Journal Title Abbreviation & Canonicalizer Engine.
 *
 * Provides deterministic bidirectional resolution between full academic journal
 * titles, standard ISO 4:1997 / ISSN LTWA abbreviations, periodless NLM/PubMed
 * forms, and common community acronyms across 220+ curated chemistry, catalysis,
 * materials science, physics, chemical engineering, life science, and AI/ML
 * venues, backed by a full ISO-4 / LTWA word + morphological suffix fallback engine.
 */

export type JournalDomain =
  | "chemistry"
  | "catalysis_energy"
  | "materials"
  | "physics"
  | "ai_computing"
  | "life_med_chem"
  | "multidisciplinary";

export type Iso4ResolutionSource =
  | "curated_exact"
  | "curated_alias"
  | "iso4_single_word"
  | "ltwa_rule_engine";

export interface CuratedJournalEntry {
  readonly fullTitle: string;
  readonly iso4: string;
  readonly domain: JournalDomain;
  readonly publisher?: string;
  readonly aliases?: readonly string[];
}

export interface Iso4AbbreviateOptions {
  /**
   * Omit periods from abbreviated tokens (e.g. NLM/MEDLINE style `J Am Chem Soc`).
   * @default false
   */
  readonly stripPeriods?: boolean;
  /**
   * Preserve colon subtitle separators (e.g. `Light: Sci. Appl.`).
   * @default true
   */
  readonly preserveColons?: boolean;
}

export interface ExpandJournalOptions {
  /**
   * Apply positional LTWA token expansion when an abbreviated title is not in
   * the curated journal database.
   * @default true
   */
  readonly allowHeuristicFallback?: boolean;
}

export type LtwaAbbreviationRule =
  | "exact_ltwa"
  | "ltwa_unabbreviated"
  | "suffix_rule"
  | "preserved_acronym"
  | "short_word"
  | "already_abbreviated"
  | "unmatched";

export interface LtwaWordResult {
  readonly original: string;
  readonly abbreviated: string;
  readonly rule: LtwaAbbreviationRule;
  readonly matchedSuffix?: string;
}

export interface JournalCanonicalRecord {
  readonly input: string;
  readonly canonicalFullTitle: string;
  readonly iso4Abbreviation: string;
  readonly iso4CompactKey: string;
  readonly source: Iso4ResolutionSource;
  readonly isCurated: boolean;
  readonly domain?: JournalDomain;
  readonly publisher?: string;
}

/**
 * Curated 225-journal authoritative ISO-4 / CASSI / ISSN catalog spanning
 * chemistry, catalysis, energy, materials, physics, chemical engineering,
 * medicinal/biological chemistry, and AI / scientific computing.
 */
const CURATED_ISO4_JOURNALS: readonly CuratedJournalEntry[] = [
  // --- Multidisciplinary & Flagship Science ---
  {
    fullTitle: "Nature",
    iso4: "Nature",
    domain: "multidisciplinary",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Science",
    iso4: "Science",
    domain: "multidisciplinary",
    publisher: "AAAS",
  },
  {
    fullTitle: "Proceedings of the National Academy of Sciences of the United States of America",
    iso4: "Proc. Natl. Acad. Sci. U. S. A.",
    domain: "multidisciplinary",
    publisher: "NAS",
    aliases: [
      "PNAS",
      "Proc. Natl. Acad. Sci. USA",
      "Proceedings of the National Academy of Sciences",
    ],
  },
  {
    fullTitle: "Nature Communications",
    iso4: "Nat. Commun.",
    domain: "multidisciplinary",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Science Advances",
    iso4: "Sci. Adv.",
    domain: "multidisciplinary",
    publisher: "AAAS",
  },
  {
    fullTitle: "National Science Review",
    iso4: "Natl. Sci. Rev.",
    domain: "multidisciplinary",
    publisher: "Oxford University Press",
    aliases: ["NSR"],
  },
  {
    fullTitle: "Science Bulletin",
    iso4: "Sci. Bull.",
    domain: "multidisciplinary",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Cell",
    iso4: "Cell",
    domain: "multidisciplinary",
    publisher: "Cell Press",
  },
  {
    fullTitle: "iScience",
    iso4: "iScience",
    domain: "multidisciplinary",
    publisher: "Cell Press",
  },
  {
    fullTitle: "Scientific Reports",
    iso4: "Sci. Rep.",
    domain: "multidisciplinary",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Research",
    iso4: "Research",
    domain: "multidisciplinary",
    publisher: "AAAS",
  },
  {
    fullTitle: "The Innovation",
    iso4: "Innovation",
    domain: "multidisciplinary",
    publisher: "Cell Press",
  },
  {
    fullTitle: "Communications Chemistry",
    iso4: "Commun. Chem.",
    domain: "chemistry",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Communications Materials",
    iso4: "Commun. Mater.",
    domain: "materials",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Communications Physics",
    iso4: "Commun. Phys.",
    domain: "physics",
    publisher: "Springer Nature",
  },

  // --- Core, Organic, Inorganic, Physical & Analytical Chemistry ---
  {
    fullTitle: "Journal of the American Chemical Society",
    iso4: "J. Am. Chem. Soc.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["JACS"],
  },
  {
    fullTitle: "Angewandte Chemie International Edition",
    iso4: "Angew. Chem. Int. Ed.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
    aliases: [
      "Angew. Chem., Int. Ed.",
      "Angew. Chem. Int. Ed. Engl.",
      "Angewandte Chemie - International Edition",
    ],
  },
  {
    fullTitle: "Angewandte Chemie",
    iso4: "Angew. Chem.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Chemical Reviews",
    iso4: "Chem. Rev.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Chemical Society Reviews",
    iso4: "Chem. Soc. Rev.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "Accounts of Chemical Research",
    iso4: "Acc. Chem. Res.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Nature Chemistry",
    iso4: "Nat. Chem.",
    domain: "chemistry",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Chem",
    iso4: "Chem",
    domain: "chemistry",
    publisher: "Cell Press",
  },
  {
    fullTitle: "Chemical Science",
    iso4: "Chem. Sci.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "JACS Au",
    iso4: "JACS Au",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "ACS Central Science",
    iso4: "ACS Cent. Sci.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Nature Synthesis",
    iso4: "Nat. Synth.",
    domain: "chemistry",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Reviews Chemistry",
    iso4: "Nat. Rev. Chem.",
    domain: "chemistry",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Trends in Chemistry",
    iso4: "Trends Chem.",
    domain: "chemistry",
    publisher: "Cell Press",
  },
  {
    fullTitle: "CCS Chemistry",
    iso4: "CCS Chem.",
    domain: "chemistry",
    publisher: "CCS",
  },
  {
    fullTitle: "Science China Chemistry",
    iso4: "Sci. China Chem.",
    domain: "chemistry",
    publisher: "Springer",
  },
  {
    fullTitle: "Chinese Journal of Chemistry",
    iso4: "Chin. J. Chem.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Chemical Communications",
    iso4: "Chem. Commun.",
    domain: "chemistry",
    publisher: "RSC",
    aliases: ["ChemComm"],
  },
  {
    fullTitle: "Chemistry - A European Journal",
    iso4: "Chem. Eur. J.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
    aliases: ["Chem. - Eur. J.", "Chemistry: A European Journal"],
  },
  {
    fullTitle: "Chemistry - An Asian Journal",
    iso4: "Chem. Asian J.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
    aliases: ["Chem. - Asian J.", "Chemistry: An Asian Journal"],
  },
  {
    fullTitle: "Organic Letters",
    iso4: "Org. Lett.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "The Journal of Organic Chemistry",
    iso4: "J. Org. Chem.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["Journal of Organic Chemistry", "JOC"],
  },
  {
    fullTitle: "Organic Chemistry Frontiers",
    iso4: "Org. Chem. Front.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "Organic & Biomolecular Chemistry",
    iso4: "Org. Biomol. Chem.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "Advanced Synthesis & Catalysis",
    iso4: "Adv. Synth. Catal.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Organic Process Research & Development",
    iso4: "Org. Process Res. Dev.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["OPRD"],
  },
  {
    fullTitle: "Synthesis",
    iso4: "Synthesis",
    domain: "chemistry",
    publisher: "Thieme",
  },
  {
    fullTitle: "Synlett",
    iso4: "Synlett",
    domain: "chemistry",
    publisher: "Thieme",
  },
  {
    fullTitle: "Tetrahedron",
    iso4: "Tetrahedron",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Tetrahedron Letters",
    iso4: "Tetrahedron Lett.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "European Journal of Organic Chemistry",
    iso4: "Eur. J. Org. Chem.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
    aliases: ["EurJOC"],
  },
  {
    fullTitle: "Beilstein Journal of Organic Chemistry",
    iso4: "Beilstein J. Org. Chem.",
    domain: "chemistry",
    publisher: "Beilstein-Institut",
  },
  {
    fullTitle: "Inorganic Chemistry",
    iso4: "Inorg. Chem.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Inorganic Chemistry Frontiers",
    iso4: "Inorg. Chem. Front.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "Dalton Transactions",
    iso4: "Dalton Trans.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "European Journal of Inorganic Chemistry",
    iso4: "Eur. J. Inorg. Chem.",
    domain: "chemistry",
    publisher: "Wiley-VCH",
    aliases: ["EurJIC"],
  },
  {
    fullTitle: "Organometallics",
    iso4: "Organometallics",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Journal of Organometallic Chemistry",
    iso4: "J. Organomet. Chem.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Coordination Chemistry Reviews",
    iso4: "Coord. Chem. Rev.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Inorganica Chimica Acta",
    iso4: "Inorg. Chim. Acta",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Polyhedron",
    iso4: "Polyhedron",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of Fluorine Chemistry",
    iso4: "J. Fluorine Chem.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Bulletin of the Chemical Society of Japan",
    iso4: "Bull. Chem. Soc. Jpn.",
    domain: "chemistry",
    publisher: "CSJ",
    aliases: ["BCSJ"],
  },
  {
    fullTitle: "Chemistry Letters",
    iso4: "Chem. Lett.",
    domain: "chemistry",
    publisher: "CSJ",
  },
  {
    fullTitle: "Helvetica Chimica Acta",
    iso4: "Helv. Chim. Acta",
    domain: "chemistry",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Pure and Applied Chemistry",
    iso4: "Pure Appl. Chem.",
    domain: "chemistry",
    publisher: "De Gruyter",
  },
  {
    fullTitle: "Analytical Chemistry",
    iso4: "Anal. Chem.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Analytica Chimica Acta",
    iso4: "Anal. Chim. Acta",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "The Analyst",
    iso4: "Analyst",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "TrAC Trends in Analytical Chemistry",
    iso4: "TrAC, Trends Anal. Chem.",
    domain: "chemistry",
    publisher: "Elsevier",
    aliases: ["Trends in Analytical Chemistry", "TrAC Trends Anal. Chem."],
  },
  {
    fullTitle: "Talanta",
    iso4: "Talanta",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Microchimica Acta",
    iso4: "Microchim. Acta",
    domain: "chemistry",
    publisher: "Springer",
  },
  {
    fullTitle: "Lab on a Chip",
    iso4: "Lab Chip",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "Journal of Chromatography A",
    iso4: "J. Chromatogr. A",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Sensors and Actuators B: Chemical",
    iso4: "Sens. Actuators, B",
    domain: "chemistry",
    publisher: "Elsevier",
    aliases: ["Sens. Actuators B", "Sensors and Actuators B"],
  },
  {
    fullTitle: "Biosensors and Bioelectronics",
    iso4: "Biosens. Bioelectron.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Spectrochimica Acta Part A: Molecular and Biomolecular Spectroscopy",
    iso4: "Spectrochim. Acta, Part A",
    domain: "chemistry",
    publisher: "Elsevier",
    aliases: ["Spectrochimica Acta Part A", "Spectrochim. Acta Part A"],
  },
  {
    fullTitle: "Journal of Mass Spectrometry",
    iso4: "J. Mass Spectrom.",
    domain: "chemistry",
    publisher: "Wiley",
  },
  {
    fullTitle: "Journal of the American Society for Mass Spectrometry",
    iso4: "J. Am. Soc. Mass Spectrom.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["JASMS"],
  },
  {
    fullTitle: "Journal of Magnetic Resonance",
    iso4: "J. Magn. Reson.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Magnetic Resonance in Chemistry",
    iso4: "Magn. Reson. Chem.",
    domain: "chemistry",
    publisher: "Wiley",
  },
  {
    fullTitle: "Green Chemistry",
    iso4: "Green Chem.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "ACS Sustainable Chemistry & Engineering",
    iso4: "ACS Sustainable Chem. Eng.",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "ChemSusChem",
    iso4: "ChemSusChem",
    domain: "chemistry",
    publisher: "Wiley-VCH",
  },

  // --- Physical, Theoretical & Computational Chemistry ---
  {
    fullTitle: "The Journal of Physical Chemistry Letters",
    iso4: "J. Phys. Chem. Lett.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["JPCL"],
  },
  {
    fullTitle: "The Journal of Physical Chemistry A",
    iso4: "J. Phys. Chem. A",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "The Journal of Physical Chemistry B",
    iso4: "J. Phys. Chem. B",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "The Journal of Physical Chemistry C",
    iso4: "J. Phys. Chem. C",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "The Journal of Chemical Physics",
    iso4: "J. Chem. Phys.",
    domain: "chemistry",
    publisher: "AIP",
    aliases: ["JCP"],
  },
  {
    fullTitle: "Physical Chemistry Chemical Physics",
    iso4: "Phys. Chem. Chem. Phys.",
    domain: "chemistry",
    publisher: "RSC",
    aliases: ["PCCP"],
  },
  {
    fullTitle: "Chemical Physics Letters",
    iso4: "Chem. Phys. Lett.",
    domain: "chemistry",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Annual Review of Physical Chemistry",
    iso4: "Annu. Rev. Phys. Chem.",
    domain: "chemistry",
    publisher: "Annual Reviews",
  },
  {
    fullTitle: "Journal of Chemical Theory and Computation",
    iso4: "J. Chem. Theory Comput.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["JCTC"],
  },
  {
    fullTitle: "Journal of Computational Chemistry",
    iso4: "J. Comput. Chem.",
    domain: "chemistry",
    publisher: "Wiley",
  },
  {
    fullTitle: "Journal of Chemical Information and Modeling",
    iso4: "J. Chem. Inf. Model.",
    domain: "chemistry",
    publisher: "ACS",
    aliases: ["JCIM"],
  },
  {
    fullTitle: "WIREs Computational Molecular Science",
    iso4: "WIREs Comput. Mol. Sci.",
    domain: "chemistry",
    publisher: "Wiley",
    aliases: ["Wiley Interdisciplinary Reviews: Computational Molecular Science"],
  },
  {
    fullTitle: "International Journal of Quantum Chemistry",
    iso4: "Int. J. Quantum Chem.",
    domain: "chemistry",
    publisher: "Wiley",
  },
  {
    fullTitle: "Theoretical Chemistry Accounts",
    iso4: "Theor. Chem. Acc.",
    domain: "chemistry",
    publisher: "Springer",
  },
  {
    fullTitle: "Molecular Physics",
    iso4: "Mol. Phys.",
    domain: "chemistry",
    publisher: "Taylor & Francis",
  },
  {
    fullTitle: "Molecular Simulation",
    iso4: "Mol. Simul.",
    domain: "chemistry",
    publisher: "Taylor & Francis",
  },
  {
    fullTitle: "Faraday Discussions",
    iso4: "Faraday Discuss.",
    domain: "chemistry",
    publisher: "RSC",
  },
  {
    fullTitle: "ChemPhysChem",
    iso4: "ChemPhysChem",
    domain: "chemistry",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Langmuir",
    iso4: "Langmuir",
    domain: "chemistry",
    publisher: "ACS",
  },
  {
    fullTitle: "Journal of Colloid and Interface Science",
    iso4: "J. Colloid Interface Sci.",
    domain: "chemistry",
    publisher: "Elsevier",
    aliases: ["JCIS"],
  },
  {
    fullTitle: "Surface Science",
    iso4: "Surf. Sci.",
    domain: "chemistry",
    publisher: "Elsevier",
  },

  // --- Medicinal, Biological & Natural Product Chemistry ---
  {
    fullTitle: "Journal of Medicinal Chemistry",
    iso4: "J. Med. Chem.",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "ACS Medicinal Chemistry Letters",
    iso4: "ACS Med. Chem. Lett.",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "European Journal of Medicinal Chemistry",
    iso4: "Eur. J. Med. Chem.",
    domain: "life_med_chem",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Bioorganic & Medicinal Chemistry",
    iso4: "Bioorg. Med. Chem.",
    domain: "life_med_chem",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Bioorganic & Medicinal Chemistry Letters",
    iso4: "Bioorg. Med. Chem. Lett.",
    domain: "life_med_chem",
    publisher: "Elsevier",
    aliases: ["BMCL"],
  },
  {
    fullTitle: "Nature Chemical Biology",
    iso4: "Nat. Chem. Biol.",
    domain: "life_med_chem",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "ACS Chemical Biology",
    iso4: "ACS Chem. Biol.",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "Biochemistry",
    iso4: "Biochemistry",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "Annual Review of Biochemistry",
    iso4: "Annu. Rev. Biochem.",
    domain: "life_med_chem",
    publisher: "Annual Reviews",
  },
  {
    fullTitle: "Bioconjugate Chemistry",
    iso4: "Bioconjugate Chem.",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "Biomacromolecules",
    iso4: "Biomacromolecules",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "Journal of Biological Chemistry",
    iso4: "J. Biol. Chem.",
    domain: "life_med_chem",
    publisher: "ASBMB",
    aliases: ["JBC"],
  },
  {
    fullTitle: "Journal of Natural Products",
    iso4: "J. Nat. Prod.",
    domain: "life_med_chem",
    publisher: "ACS",
  },
  {
    fullTitle: "Nucleic Acids Research",
    iso4: "Nucleic Acids Res.",
    domain: "life_med_chem",
    publisher: "Oxford University Press",
    aliases: ["NAR"],
  },
  {
    fullTitle: "Nature Biotechnology",
    iso4: "Nat. Biotechnol.",
    domain: "life_med_chem",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Methods",
    iso4: "Nat. Methods",
    domain: "life_med_chem",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Structural & Molecular Biology",
    iso4: "Nat. Struct. Mol. Biol.",
    domain: "life_med_chem",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Biomedical Engineering",
    iso4: "Nat. Biomed. Eng.",
    domain: "life_med_chem",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Science Translational Medicine",
    iso4: "Sci. Transl. Med.",
    domain: "life_med_chem",
    publisher: "AAAS",
  },

  // --- Catalysis, Electrochemistry, Energy & Chemical Engineering ---
  {
    fullTitle: "Nature Catalysis",
    iso4: "Nat. Catal.",
    domain: "catalysis_energy",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "ACS Catalysis",
    iso4: "ACS Catal.",
    domain: "catalysis_energy",
    publisher: "ACS",
  },
  {
    fullTitle: "Chem Catalysis",
    iso4: "Chem Catal.",
    domain: "catalysis_energy",
    publisher: "Cell Press",
  },
  {
    fullTitle: "Journal of Catalysis",
    iso4: "J. Catal.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Applied Catalysis B: Environment and Energy",
    iso4: "Appl. Catal., B",
    domain: "catalysis_energy",
    publisher: "Elsevier",
    aliases: ["Applied Catalysis B: Environmental", "Appl. Catal. B"],
  },
  {
    fullTitle: "Applied Catalysis A: General",
    iso4: "Appl. Catal., A",
    domain: "catalysis_energy",
    publisher: "Elsevier",
    aliases: ["Appl. Catal. A"],
  },
  {
    fullTitle: "Catalysis Science & Technology",
    iso4: "Catal. Sci. Technol.",
    domain: "catalysis_energy",
    publisher: "RSC",
  },
  {
    fullTitle: "Catalysis Today",
    iso4: "Catal. Today",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Catalysis Reviews",
    iso4: "Catal. Rev.",
    domain: "catalysis_energy",
    publisher: "Taylor & Francis",
  },
  {
    fullTitle: "Catalysis Letters",
    iso4: "Catal. Lett.",
    domain: "catalysis_energy",
    publisher: "Springer",
  },
  {
    fullTitle: "Catalysis Communications",
    iso4: "Catal. Commun.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Topics in Catalysis",
    iso4: "Top. Catal.",
    domain: "catalysis_energy",
    publisher: "Springer",
  },
  {
    fullTitle: "Molecular Catalysis",
    iso4: "Mol. Catal.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of Molecular Catalysis A: Chemical",
    iso4: "J. Mol. Catal. A: Chem.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
    aliases: ["J. Mol. Catal. A"],
  },
  {
    fullTitle: "Chinese Journal of Catalysis",
    iso4: "Chin. J. Catal.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "ChemCatChem",
    iso4: "ChemCatChem",
    domain: "catalysis_energy",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Nature Energy",
    iso4: "Nat. Energy",
    domain: "catalysis_energy",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Joule",
    iso4: "Joule",
    domain: "catalysis_energy",
    publisher: "Cell Press",
  },
  {
    fullTitle: "Energy & Environmental Science",
    iso4: "Energy Environ. Sci.",
    domain: "catalysis_energy",
    publisher: "RSC",
    aliases: ["EES"],
  },
  {
    fullTitle: "ACS Energy Letters",
    iso4: "ACS Energy Lett.",
    domain: "catalysis_energy",
    publisher: "ACS",
  },
  {
    fullTitle: "Advanced Energy Materials",
    iso4: "Adv. Energy Mater.",
    domain: "catalysis_energy",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Nano Energy",
    iso4: "Nano Energy",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Energy Storage Materials",
    iso4: "Energy Storage Mater.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "International Journal of Hydrogen Energy",
    iso4: "Int. J. Hydrogen Energy",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Renewable and Sustainable Energy Reviews",
    iso4: "Renewable Sustainable Energy Rev.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Applied Energy",
    iso4: "Appl. Energy",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Energy",
    iso4: "Energy",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Fuel",
    iso4: "Fuel",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of CO2 Utilization",
    iso4: "J. CO2 Util.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of Power Sources",
    iso4: "J. Power Sources",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Electrochimica Acta",
    iso4: "Electrochim. Acta",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of The Electrochemical Society",
    iso4: "J. Electrochem. Soc.",
    domain: "catalysis_energy",
    publisher: "IOP",
  },
  {
    fullTitle: "Journal of Electroanalytical Chemistry",
    iso4: "J. Electroanal. Chem.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Electrochemistry Communications",
    iso4: "Electrochem. Commun.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "ChemElectroChem",
    iso4: "ChemElectroChem",
    domain: "catalysis_energy",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Carbon Energy",
    iso4: "Carbon Energy",
    domain: "catalysis_energy",
    publisher: "Wiley",
  },
  {
    fullTitle: "eScience",
    iso4: "eScience",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Nature Chemical Engineering",
    iso4: "Nat. Chem. Eng.",
    domain: "catalysis_energy",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "AIChE Journal",
    iso4: "AIChE J.",
    domain: "catalysis_energy",
    publisher: "Wiley",
  },
  {
    fullTitle: "Chemical Engineering Journal",
    iso4: "Chem. Eng. J.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Chemical Engineering Science",
    iso4: "Chem. Eng. Sci.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Industrial & Engineering Chemistry Research",
    iso4: "Ind. Eng. Chem. Res.",
    domain: "catalysis_energy",
    publisher: "ACS",
  },
  {
    fullTitle: "Journal of Membrane Science",
    iso4: "J. Membr. Sci.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Separation and Purification Technology",
    iso4: "Sep. Purif. Technol.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Desalination",
    iso4: "Desalination",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Environmental Science & Technology",
    iso4: "Environ. Sci. Technol.",
    domain: "catalysis_energy",
    publisher: "ACS",
    aliases: ["ES&T"],
  },
  {
    fullTitle: "Water Research",
    iso4: "Water Res.",
    domain: "catalysis_energy",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Nature Sustainability",
    iso4: "Nat. Sustainability",
    domain: "catalysis_energy",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Water",
    iso4: "Nat. Water",
    domain: "catalysis_energy",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "npj Clean Water",
    iso4: "npj Clean Water",
    domain: "catalysis_energy",
    publisher: "Springer Nature",
  },

  // --- Materials Science, Nanoscience & Polymers ---
  {
    fullTitle: "Nature Materials",
    iso4: "Nat. Mater.",
    domain: "materials",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Nanotechnology",
    iso4: "Nat. Nanotechnol.",
    domain: "materials",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Reviews Materials",
    iso4: "Nat. Rev. Mater.",
    domain: "materials",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Electronics",
    iso4: "Nat. Electron.",
    domain: "materials",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Advanced Materials",
    iso4: "Adv. Mater.",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Advanced Functional Materials",
    iso4: "Adv. Funct. Mater.",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Advanced Science",
    iso4: "Adv. Sci.",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Advanced Optical Materials",
    iso4: "Adv. Opt. Mater.",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Advanced Healthcare Materials",
    iso4: "Adv. Healthcare Mater.",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Advanced Materials Interfaces",
    iso4: "Adv. Mater. Interfaces",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Small",
    iso4: "Small",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Small Methods",
    iso4: "Small Methods",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Matter",
    iso4: "Matter",
    domain: "materials",
    publisher: "Cell Press",
  },
  {
    fullTitle: "ACS Nano",
    iso4: "ACS Nano",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "Nano Letters",
    iso4: "Nano Lett.",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "ACS Materials Letters",
    iso4: "ACS Mater. Lett.",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "ACS Applied Materials & Interfaces",
    iso4: "ACS Appl. Mater. Interfaces",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "ACS Applied Nano Materials",
    iso4: "ACS Appl. Nano Mater.",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "Chemistry of Materials",
    iso4: "Chem. Mater.",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "Materials Horizons",
    iso4: "Mater. Horiz.",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Journal of Materials Chemistry A",
    iso4: "J. Mater. Chem. A",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Journal of Materials Chemistry B",
    iso4: "J. Mater. Chem. B",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Journal of Materials Chemistry C",
    iso4: "J. Mater. Chem. C",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Nanoscale",
    iso4: "Nanoscale",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Nanoscale Horizons",
    iso4: "Nanoscale Horiz.",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Nano Research",
    iso4: "Nano Res.",
    domain: "materials",
    publisher: "Springer",
  },
  {
    fullTitle: "Nano-Micro Letters",
    iso4: "Nano-Micro Lett.",
    domain: "materials",
    publisher: "Springer",
  },
  {
    fullTitle: "Materials Today",
    iso4: "Mater. Today",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Progress in Materials Science",
    iso4: "Prog. Mater. Sci.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Annual Review of Materials Research",
    iso4: "Annu. Rev. Mater. Res.",
    domain: "materials",
    publisher: "Annual Reviews",
  },
  {
    fullTitle: "Materials Science and Engineering: R: Reports",
    iso4: "Mater. Sci. Eng., R",
    domain: "materials",
    publisher: "Elsevier",
    aliases: ["Mater. Sci. Eng. R"],
  },
  {
    fullTitle: "Acta Materialia",
    iso4: "Acta Mater.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Scripta Materialia",
    iso4: "Scr. Mater.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of the American Ceramic Society",
    iso4: "J. Am. Ceram. Soc.",
    domain: "materials",
    publisher: "Wiley",
  },
  {
    fullTitle: "Journal of Alloys and Compounds",
    iso4: "J. Alloys Compd.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Ceramics International",
    iso4: "Ceram. Int.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Composites Science and Technology",
    iso4: "Compos. Sci. Technol.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Applied Surface Science",
    iso4: "Appl. Surf. Sci.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Thin Solid Films",
    iso4: "Thin Solid Films",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Carbon",
    iso4: "Carbon",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Crystal Growth & Design",
    iso4: "Cryst. Growth Des.",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "Journal of Crystal Growth",
    iso4: "J. Cryst. Growth",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "CrystEngComm",
    iso4: "CrystEngComm",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Soft Matter",
    iso4: "Soft Matter",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Macromolecules",
    iso4: "Macromolecules",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "ACS Macro Letters",
    iso4: "ACS Macro Lett.",
    domain: "materials",
    publisher: "ACS",
  },
  {
    fullTitle: "Polymer Chemistry",
    iso4: "Polym. Chem.",
    domain: "materials",
    publisher: "RSC",
  },
  {
    fullTitle: "Progress in Polymer Science",
    iso4: "Prog. Polym. Sci.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Polymer",
    iso4: "Polymer",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "European Polymer Journal",
    iso4: "Eur. Polym. J.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Macromolecular Rapid Communications",
    iso4: "Macromol. Rapid Commun.",
    domain: "materials",
    publisher: "Wiley-VCH",
  },
  {
    fullTitle: "Journal of Polymer Science",
    iso4: "J. Polym. Sci.",
    domain: "materials",
    publisher: "Wiley",
  },
  {
    fullTitle: "Carbohydrate Polymers",
    iso4: "Carbohydr. Polym.",
    domain: "materials",
    publisher: "Elsevier",
  },
  {
    fullTitle: "International Journal of Biological Macromolecules",
    iso4: "Int. J. Biol. Macromol.",
    domain: "materials",
    publisher: "Elsevier",
  },

  // --- Physics, Condensed Matter, Quantum & Photonics ---
  {
    fullTitle: "Nature Physics",
    iso4: "Nat. Phys.",
    domain: "physics",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Photonics",
    iso4: "Nat. Photonics",
    domain: "physics",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Reviews of Modern Physics",
    iso4: "Rev. Mod. Phys.",
    domain: "physics",
    publisher: "APS",
    aliases: ["RMP"],
  },
  {
    fullTitle: "Physical Review Letters",
    iso4: "Phys. Rev. Lett.",
    domain: "physics",
    publisher: "APS",
    aliases: ["PRL"],
  },
  {
    fullTitle: "Physical Review X",
    iso4: "Phys. Rev. X",
    domain: "physics",
    publisher: "APS",
    aliases: ["PRX"],
  },
  {
    fullTitle: "Physical Review A",
    iso4: "Phys. Rev. A",
    domain: "physics",
    publisher: "APS",
    aliases: ["PRA"],
  },
  {
    fullTitle: "Physical Review B",
    iso4: "Phys. Rev. B",
    domain: "physics",
    publisher: "APS",
    aliases: ["PRB"],
  },
  {
    fullTitle: "Physical Review C",
    iso4: "Phys. Rev. C",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "Physical Review D",
    iso4: "Phys. Rev. D",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "Physical Review E",
    iso4: "Phys. Rev. E",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "Physical Review Materials",
    iso4: "Phys. Rev. Mater.",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "Physical Review Applied",
    iso4: "Phys. Rev. Appl.",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "PRX Energy",
    iso4: "PRX Energy",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "PRX Quantum",
    iso4: "PRX Quantum",
    domain: "physics",
    publisher: "APS",
  },
  {
    fullTitle: "npj Quantum Materials",
    iso4: "npj Quantum Mater.",
    domain: "physics",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Applied Physics Letters",
    iso4: "Appl. Phys. Lett.",
    domain: "physics",
    publisher: "AIP",
    aliases: ["APL"],
  },
  {
    fullTitle: "Applied Physics Reviews",
    iso4: "Appl. Phys. Rev.",
    domain: "physics",
    publisher: "AIP",
  },
  {
    fullTitle: "Journal of Applied Physics",
    iso4: "J. Appl. Phys.",
    domain: "physics",
    publisher: "AIP",
  },
  {
    fullTitle: "Review of Scientific Instruments",
    iso4: "Rev. Sci. Instrum.",
    domain: "physics",
    publisher: "AIP",
  },
  {
    fullTitle: "Reports on Progress in Physics",
    iso4: "Rep. Prog. Phys.",
    domain: "physics",
    publisher: "IOP",
  },
  {
    fullTitle: "New Journal of Physics",
    iso4: "New J. Phys.",
    domain: "physics",
    publisher: "IOP",
  },
  {
    fullTitle: "Journal of Physics: Condensed Matter",
    iso4: "J. Phys.: Condens. Matter",
    domain: "physics",
    publisher: "IOP",
  },
  {
    fullTitle: "Journal of Synchrotron Radiation",
    iso4: "J. Synchrotron Radiat.",
    domain: "physics",
    publisher: "IUCr",
  },
  {
    fullTitle: "ACS Photonics",
    iso4: "ACS Photonics",
    domain: "physics",
    publisher: "ACS",
  },
  {
    fullTitle: "Optics Express",
    iso4: "Opt. Express",
    domain: "physics",
    publisher: "Optica",
  },
  {
    fullTitle: "Optics Letters",
    iso4: "Opt. Lett.",
    domain: "physics",
    publisher: "Optica",
  },
  {
    fullTitle: "Light: Science & Applications",
    iso4: "Light: Sci. Appl.",
    domain: "physics",
    publisher: "Springer Nature",
  },

  // --- AI, Machine Learning, Cheminformatics & Scientific Computing ---
  {
    fullTitle: "Nature Machine Intelligence",
    iso4: "Nat. Mach. Intell.",
    domain: "ai_computing",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Nature Computational Science",
    iso4: "Nat. Comput. Sci.",
    domain: "ai_computing",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Science Robotics",
    iso4: "Sci. Rob.",
    domain: "ai_computing",
    publisher: "AAAS",
  },
  {
    fullTitle: "Digital Discovery",
    iso4: "Digit. Discovery",
    domain: "ai_computing",
    publisher: "RSC",
  },
  {
    fullTitle: "Machine Learning: Science and Technology",
    iso4: "Mach. Learn.: Sci. Technol.",
    domain: "ai_computing",
    publisher: "IOP",
  },
  {
    fullTitle: "npj Computational Materials",
    iso4: "npj Comput. Mater.",
    domain: "ai_computing",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Journal of Cheminformatics",
    iso4: "J. Cheminf.",
    domain: "ai_computing",
    publisher: "Springer Nature",
  },
  {
    fullTitle: "Journal of Molecular Graphics and Modelling",
    iso4: "J. Mol. Graphics Modell.",
    domain: "ai_computing",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Bioinformatics",
    iso4: "Bioinformatics",
    domain: "ai_computing",
    publisher: "Oxford University Press",
  },
  {
    fullTitle: "Briefings in Bioinformatics",
    iso4: "Briefings Bioinf.",
    domain: "ai_computing",
    publisher: "Oxford University Press",
  },
  {
    fullTitle: "Journal of Machine Learning Research",
    iso4: "J. Mach. Learn. Res.",
    domain: "ai_computing",
    publisher: "JMLR",
    aliases: ["JMLR"],
  },
  {
    fullTitle: "Journal of Artificial Intelligence Research",
    iso4: "J. Artif. Intell. Res.",
    domain: "ai_computing",
    publisher: "AAAI",
    aliases: ["JAIR"],
  },
  {
    fullTitle: "IEEE Transactions on Pattern Analysis and Machine Intelligence",
    iso4: "IEEE Trans. Pattern Anal. Mach. Intell.",
    domain: "ai_computing",
    publisher: "IEEE",
    aliases: ["TPAMI", "IEEE TPAMI"],
  },
  {
    fullTitle: "IEEE Transactions on Neural Networks and Learning Systems",
    iso4: "IEEE Trans. Neural Networks Learn. Syst.",
    domain: "ai_computing",
    publisher: "IEEE",
    aliases: ["TNNLS"],
  },
  {
    fullTitle: "IEEE Transactions on Knowledge and Data Engineering",
    iso4: "IEEE Trans. Knowl. Data Eng.",
    domain: "ai_computing",
    publisher: "IEEE",
    aliases: ["TKDE"],
  },
  {
    fullTitle: "Artificial Intelligence",
    iso4: "Artif. Intell.",
    domain: "ai_computing",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Machine Learning",
    iso4: "Mach. Learn.",
    domain: "ai_computing",
    publisher: "Springer",
  },
  {
    fullTitle: "Neural Networks",
    iso4: "Neural Networks",
    domain: "ai_computing",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Neural Computation",
    iso4: "Neural Comput.",
    domain: "ai_computing",
    publisher: "MIT Press",
  },
  {
    fullTitle: "Pattern Recognition",
    iso4: "Pattern Recognit.",
    domain: "ai_computing",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Advances in Neural Information Processing Systems",
    iso4: "Adv. Neural Inf. Process. Syst.",
    domain: "ai_computing",
    publisher: "NeurIPS",
    aliases: ["NeurIPS", "NIPS"],
  },
  {
    fullTitle: "Proceedings of the International Conference on Machine Learning",
    iso4: "Proc. Int. Conf. Mach. Learn.",
    domain: "ai_computing",
    publisher: "PMLR",
    aliases: ["ICML"],
  },
  {
    fullTitle: "International Conference on Learning Representations",
    iso4: "Int. Conf. Learn. Represent.",
    domain: "ai_computing",
    publisher: "ICLR",
    aliases: ["ICLR"],
  },
  {
    fullTitle: "Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition",
    iso4: "Proc. IEEE/CVF Conf. Comput. Vis. Pattern Recognit.",
    domain: "ai_computing",
    publisher: "IEEE",
    aliases: ["CVPR"],
  },
  {
    fullTitle: "Transactions of the Association for Computational Linguistics",
    iso4: "Trans. Assoc. Comput. Linguist.",
    domain: "ai_computing",
    publisher: "ACL",
    aliases: ["TACL"],
  },
  {
    fullTitle: "Communications of the ACM",
    iso4: "Commun. ACM",
    domain: "ai_computing",
    publisher: "ACM",
    aliases: ["CACM"],
  },
  {
    fullTitle: "ACM Computing Surveys",
    iso4: "ACM Comput. Surv.",
    domain: "ai_computing",
    publisher: "ACM",
  },
  {
    fullTitle: "SIAM Journal on Scientific Computing",
    iso4: "SIAM J. Sci. Comput.",
    domain: "ai_computing",
    publisher: "SIAM",
  },
  {
    fullTitle: "SIAM Review",
    iso4: "SIAM Rev.",
    domain: "ai_computing",
    publisher: "SIAM",
  },
  {
    fullTitle: "Computer Physics Communications",
    iso4: "Comput. Phys. Commun.",
    domain: "ai_computing",
    publisher: "Elsevier",
  },
  {
    fullTitle: "Journal of Computational Physics",
    iso4: "J. Comput. Phys.",
    domain: "ai_computing",
    publisher: "Elsevier",
  },
];

/**
 * Normalizes a journal title or abbreviation into a punctuation-insensitive,
 * whitespace-collapsed, case-folded lookup key.
 */
function normalizeLookupKey(raw: string): string {
  return raw
    .normalize("NFKC")
    .trim()
    .replace(/&/g, " and ")
    .replace(/[.,:;–—\-/()[\]'’"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

interface IndexedCuratedMatch {
  readonly entry: CuratedJournalEntry;
  readonly isAlias: boolean;
}

const CURATED_INDEX: ReadonlyMap<string, IndexedCuratedMatch> = (() => {
  const map = new Map<string, IndexedCuratedMatch>();

  // Pass 1: exact canonical full titles and authoritative ISO-4 strings
  for (const entry of CURATED_ISO4_JOURNALS) {
    const fullKey = normalizeLookupKey(entry.fullTitle);
    map.set(fullKey, { entry, isAlias: false });

    const isoKey = normalizeLookupKey(entry.iso4);
    if (!map.has(isoKey)) {
      map.set(isoKey, { entry, isAlias: false });
    }
  }

  // Pass 2: article-stripped variants and community acronyms / alternate abbreviations
  for (const entry of CURATED_ISO4_JOURNALS) {
    const fullKey = normalizeLookupKey(entry.fullTitle);
    if (fullKey.startsWith("the ") && fullKey.length > 4) {
      const strippedThe = fullKey.slice(4);
      if (!map.has(strippedThe)) {
        map.set(strippedThe, { entry, isAlias: false });
      }
    }

    if (entry.aliases) {
      for (const alias of entry.aliases) {
        const aliasKey = normalizeLookupKey(alias);
        if (!map.has(aliasKey)) {
          map.set(aliasKey, { entry, isAlias: true });
        }
      }
    }
  }

  return map;
})();

function lookupCurated(input: string): IndexedCuratedMatch | undefined {
  const key = normalizeLookupKey(input);
  if (!key) {
    return undefined;
  }
  const direct = CURATED_INDEX.get(key);
  if (direct) {
    return direct;
  }
  if (key.startsWith("the ") && key.length > 4) {
    return CURATED_INDEX.get(key.slice(4));
  }
  return undefined;
}

const LEADING_ARTICLES = new Set([
  "the",
  "a",
  "an",
  "le",
  "la",
  "les",
  "der",
  "die",
  "das",
  "el",
  "il",
]);

/**
 * ISO 4 §4.3 stopwords (articles, conjunctions, and prepositions) omitted
 * during multi-word title abbreviation.
 */
const ISO4_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "nor",
  "of",
  "in",
  "on",
  "for",
  "to",
  "at",
  "by",
  "with",
  "from",
  "into",
  "upon",
  "between",
  "among",
  "through",
  "within",
  "without",
  "over",
  "under",
  "about",
  "across",
  "against",
  "towards",
  "toward",
  "der",
  "die",
  "das",
  "und",
  "fur",
  "für",
  "von",
  "zu",
  "zur",
  "zum",
  "im",
  "am",
  "le",
  "la",
  "les",
  "de",
  "du",
  "des",
  "et",
  "sur",
  "dans",
  "pour",
  "el",
  "los",
  "las",
  "del",
  "y",
  "e",
  "di",
  "della",
]);

const BRAND_CASING: Readonly<Record<string, string>> = {
  npj: "npj",
  iscience: "iScience",
  escience: "eScience",
  elife: "eLife",
  mbio: "mBio",
  wires: "WIREs",
  aiche: "AIChE",
  plos: "PLOS",
  trac: "TrAC",
  pnas: "PNAS",
  jacs: "JACS",
  ieee: "IEEE",
  acs: "ACS",
  rsc: "RSC",
  acm: "ACM",
  siam: "SIAM",
  iupac: "IUPAC",
  spie: "SPIE",
  cvf: "CVF",
  nmr: "NMR",
  dna: "DNA",
  rna: "RNA",
  co2: "CO2",
};

/**
 * LTWA exact word & stem dictionary.
 * Value `null` explicitly marks words that ISO-4 / ISSN LTWA keeps unabbreviated
 * (preventing suffix truncation from shortening them).
 */
const LTWA_EXACT_WORDS: Readonly<Record<string, string | null>> = {
  // High-frequency publication nouns
  journal: "J.",
  journals: "J.",
  proceedings: "Proc.",
  proceeding: "Proc.",
  transactions: "Trans.",
  transaction: "Trans.",
  review: "Rev.",
  reviews: "Rev.",
  letters: "Lett.",
  letter: "Lett.",
  communications: "Commun.",
  communication: "Commun.",
  bulletin: "Bull.",
  bulletins: "Bull.",
  annals: "Ann.",
  annalen: "Ann.",
  annales: "Ann.",
  annual: "Annu.",
  accounts: "Acc.",
  account: "Acc.",
  archives: "Arch.",
  archive: "Arch.",
  archiv: "Arch.",
  reports: "Rep.",
  report: "Rep.",
  advances: "Adv.",
  advanced: "Adv.",
  advance: "Adv.",
  progress: "Prog.",
  trends: null,
  frontiers: "Front.",
  horizons: "Horiz.",
  perspectives: "Perspect.",
  perspective: "Perspect.",
  discussions: "Discuss.",
  discussion: "Discuss.",
  symposium: "Symp.",
  symposia: "Symp.",
  conference: "Conf.",
  conferences: "Conf.",
  congress: "Congr.",
  workshop: "Workshop",
  edition: "Ed.",
  editions: "Ed.",
  section: "Sect.",
  series: "Ser.",
  supplement: "Suppl.",
  volume: "Vol.",
  part: null,
  acta: null,
  zeitschrift: "Z.",
  berichte: "Ber.",
  monatshefte: "Monatsh.",
  quarterly: "Q.",
  monthly: "Mon.",
  handbook: "Handb.",
  briefings: null,

  // Organizations & Geography
  society: "Soc.",
  societies: "Soc.",
  societe: "Soc.",
  academy: "Acad.",
  academies: "Acad.",
  association: "Assoc.",
  institute: "Inst.",
  institution: "Inst.",
  federation: "Fed.",
  foundation: "Found.",
  university: "Univ.",
  organization: "Organ.",
  committee: "Comm.",
  national: "Natl.",
  nationale: "Natl.",
  international: "Int.",
  internationale: "Int.",
  american: "Am.",
  america: "Am.",
  european: "Eur.",
  europe: "Eur.",
  asian: null,
  asia: null,
  chinese: "Chin.",
  china: null,
  japanese: "Jpn.",
  japan: "Jpn.",
  british: "Br.",
  royal: "R.",
  canadian: "Can.",
  australian: "Aust.",
  german: "Ger.",
  russian: "Russ.",
  french: "Fr.",
  italian: "Ital.",
  indian: null,
  korean: null,
  united: "U.",
  states: "S.",
  world: null,
  global: "Glob.",

  // Core Sciences, Chemistry, Catalysis & Materials
  science: "Sci.",
  sciences: "Sci.",
  scientific: "Sci.",
  nature: "Nat.",
  natural: "Nat.",
  research: "Res.",
  chemistry: "Chem.",
  chemical: "Chem.",
  chemicals: "Chem.",
  chemische: "Chem.",
  chimica: "Chim.",
  chimie: "Chim.",
  organic: "Org.",
  inorganic: "Inorg.",
  organometallic: "Organomet.",
  organometallics: "Organomet.",
  physical: "Phys.",
  physics: "Phys.",
  physik: "Phys.",
  physique: "Phys.",
  analytical: "Anal.",
  analysis: "Anal.",
  analyses: "Anal.",
  catalysis: "Catal.",
  catalyst: "Catal.",
  catalysts: "Catal.",
  catalytic: "Catal.",
  synthesis: "Synth.",
  synthetic: "Synth.",
  materials: "Mater.",
  material: "Mater.",
  materialia: "Mater.",
  scripta: "Scr.",
  macromolecular: "Macromol.",
  macromolecules: "Macromol.",
  macromolecule: "Macromol.",
  molecular: "Mol.",
  molecules: "Mol.",
  molecule: "Mol.",
  biomolecular: "Biomol.",
  supramolecular: "Supramol.",
  polymer: "Polym.",
  polymers: "Polym.",
  polymeric: "Polym.",
  biopolymer: "Biopolym.",
  biopolymers: "Biopolym.",
  carbohydrate: "Carbohydr.",
  carbohydrates: "Carbohydr.",
  crystal: "Cryst.",
  crystals: "Cryst.",
  crystalline: "Cryst.",
  crystallography: "Crystallogr.",
  crystallographic: "Crystallogr.",
  crystallographica: "Crystallogr.",
  ceramic: "Ceram.",
  ceramics: "Ceram.",
  composite: "Compos.",
  composites: "Compos.",
  alloys: null,
  alloy: null,
  compounds: "Compd.",
  compound: "Compd.",
  metallic: "Met.",
  metals: "Met.",
  metal: "Met.",
  metallurgy: "Metall.",
  metallurgical: "Metall.",
  corrosion: "Corros.",
  surface: "Surf.",
  surfaces: "Surf.",
  interface: null,
  interfaces: null,
  colloid: null,
  colloids: null,
  colloidal: "Colloid.",
  membrane: "Membr.",
  membranes: "Membr.",
  porous: null,
  carbon: null,
  hydrogen: null,
  fluorine: null,
  energy: null,
  power: null,
  sources: null,
  fuel: null,
  fuels: null,
  water: null,
  clean: null,
  green: null,
  storage: null,
  utilization: "Util.",
  battery: "Batt.",
  batteries: "Batt.",
  solar: "Sol.",
  nuclear: "Nucl.",
  atomic: "At.",
  quantum: null,
  condensed: "Condens.",
  matter: null,
  solid: null,
  state: null,
  soft: null,
  thin: null,
  films: null,
  light: null,
  optics: "Opt.",
  optical: "Opt.",
  photonics: null,
  photonic: "Photonic",
  synchrotron: null,
  radiation: "Radiat.",
  radiative: "Radiat.",
  magnetic: "Magn.",
  magnetism: "Magn.",
  resonance: "Reson.",
  electronic: "Electron.",
  electronics: "Electron.",
  electrical: "Electr.",
  electric: "Electr.",
  electrochemical: "Electrochem.",
  electrochemistry: "Electrochem.",
  electrochimica: "Electrochim.",
  electroanalytical: "Electroanal.",
  spectroscopy: "Spectrosc.",
  spectroscopic: "Spectrosc.",
  spectrochimica: "Spectrochim.",
  spectrometry: "Spectrom.",
  spectrometric: "Spectrom.",
  chromatography: "Chromatogr.",
  chromatographic: "Chromatogr.",
  sensors: "Sens.",
  sensor: "Sens.",
  actuators: null,
  biosensors: "Biosens.",
  microchimica: "Microchim.",
  nanotechnology: "Nanotechnol.",
  nanotechnologies: "Nanotechnol.",
  nanoscience: "Nanosci.",
  nanoscale: null,
  nano: null,
  micro: null,
  macro: null,
  small: null,

  // Engineering, Environment & Process
  applied: "Appl.",
  application: "Appl.",
  applications: "Appl.",
  engineering: "Eng.",
  engineer: "Eng.",
  engineers: "Eng.",
  technology: "Technol.",
  technologies: "Technol.",
  technological: "Technol.",
  technical: "Tech.",
  technique: "Tech.",
  techniques: "Tech.",
  industrial: "Ind.",
  industry: "Ind.",
  process: null,
  processes: "Process.",
  processing: "Process.",
  development: "Dev.",
  design: "Des.",
  growth: null,
  separation: "Sep.",
  purification: "Purif.",
  environmental: "Environ.",
  environment: "Environ.",
  sustainable: "Sustainable",
  sustainability: "Sustainability",
  renewable: null,
  experimental: "Exp.",
  experiment: "Exp.",
  experiments: "Exp.",
  instruments: "Instrum.",
  instrument: "Instrum.",
  instrumentation: "Instrum.",
  measurement: "Meas.",
  measurements: "Meas.",
  quantitative: "Quant.",
  qualitative: "Qual.",
  transfer: null,
  transport: "Transp.",
  fluid: null,
  fluids: null,
  thermal: "Therm.",
  temperature: "Temp.",
  temperatures: "Temp.",
  pressure: "Press.",
  vacuum: "Vac.",
  mechanics: "Mech.",
  mechanical: "Mech.",
  dynamics: "Dyn.",
  dynamic: "Dyn.",
  dynamical: "Dyn.",
  kinetics: "Kinet.",
  kinetic: "Kinet.",
  acoustics: "Acoust.",
  acoustic: "Acoust.",
  combustion: "Combust.",
  equilibrium: "Equilib.",
  equilibria: "Equilib.",
  heterogeneous: "Heterog.",
  homogeneous: "Homog.",
  hazardous: "Hazard.",
  pollution: "Pollut.",
  atmospheric: "Atmos.",
  atmosphere: "Atmos.",
  agricultural: "Agric.",
  agriculture: "Agric.",
  food: null,
  genetics: "Genet.",
  genetic: "Genet.",
  therapeutics: "Ther.",
  therapeutic: "Ther.",
  therapy: "Ther.",
  general: "Gen.",
  modern: "Mod.",
  new: null,
  pure: null,
  rapid: null,
  central: "Cent.",
  today: null,
  express: null,
  methods: null,
  method: null,
  topics: "Top.",

  // Life, Medicinal & Biological Sciences
  biology: "Biol.",
  biological: "Biol.",
  biochemistry: "Biochem.",
  biochemical: "Biochem.",
  biophysics: "Biophys.",
  biophysical: "Biophys.",
  biomedical: "Biomed.",
  biomedicine: "Biomed.",
  biotechnology: "Biotechnol.",
  bioorganic: "Bioorg.",
  bioconjugate: null,
  healthcare: null,
  medicine: "Med.",
  medicinal: "Med.",
  medical: "Med.",
  clinical: "Clin.",
  translational: "Transl.",
  pharmacology: "Pharmacol.",
  pharmaceutical: "Pharm.",
  pharmacy: "Pharm.",
  drug: null,
  drugs: null,
  delivery: "Deliv.",
  products: "Prod.",
  product: "Prod.",
  nucleic: null,
  acids: null,
  acid: null,
  protein: "Prot.",
  proteins: "Prot.",
  structural: "Struct.",
  structure: "Struct.",
  structures: "Struct.",
  functional: "Funct.",
  function: "Funct.",
  cellular: "Cell.",
  cells: null,
  cell: null,

  // AI, Computing, Math & Data Science
  artificial: "Artif.",
  intelligence: "Intell.",
  intelligent: "Intell.",
  machine: "Mach.",
  machines: "Mach.",
  learning: "Learn.",
  neural: null,
  networks: null,
  network: "Netw.",
  deep: null,
  pattern: null,
  patterns: null,
  recognition: "Recognit.",
  vision: "Vis.",
  robotics: "Rob.",
  robotic: "Rob.",
  computational: "Comput.",
  computation: "Comput.",
  computing: "Comput.",
  computer: "Comput.",
  computers: "Comput.",
  informatics: "Inf.",
  information: "Inf.",
  cheminformatics: "Cheminf.",
  bioinformatics: "Bioinf.",
  knowledge: "Knowl.",
  data: null,
  digital: "Digit.",
  discovery: null,
  modeling: "Model.",
  modelling: "Modell.",
  simulation: "Simul.",
  simulations: "Simul.",
  graphics: null,
  systems: "Syst.",
  system: "Syst.",
  representations: "Represent.",
  representation: "Represent.",
  linguistics: "Linguist.",
  linguistic: "Linguist.",
  language: "Lang.",
  surveys: "Surv.",
  survey: "Surv.",
  theory: null,
  theoretical: "Theor.",
  mathematics: "Math.",
  mathematical: "Math.",
  statistics: "Stat.",
  statistical: "Stat.",
  numerical: "Numer.",
  optimization: "Optim.",
  algorithm: "Algor.",
  algorithms: "Algor.",
  cybernetics: "Cybern.",
  control: null,
  automatics: "Autom.",
  automation: "Autom.",
};

interface LtwaSuffixRule {
  readonly suffix: string;
  readonly replacement: string;
  readonly minStemLength: number;
}

/**
 * Deterministic LTWA morphological & compound-root suffix truncation rules,
 * ordered longest-first within each morphological family.
 */
const LTWA_SUFFIX_RULES: readonly LtwaSuffixRule[] = [
  // Compound scientific domain suffixes (e.g. Photochemistry -> Photochem., Electrocatalysis -> Electrocatal.)
  { suffix: "chromatographic", replacement: "chromatogr.", minStemLength: 3 },
  { suffix: "chromatography", replacement: "chromatogr.", minStemLength: 3 },
  { suffix: "spectroscopic", replacement: "spectrosc.", minStemLength: 3 },
  { suffix: "spectroscopy", replacement: "spectrosc.", minStemLength: 3 },
  { suffix: "spectrometric", replacement: "spectrom.", minStemLength: 3 },
  { suffix: "spectrometry", replacement: "spectrom.", minStemLength: 3 },
  { suffix: "technological", replacement: "technol.", minStemLength: 3 },
  { suffix: "technologies", replacement: "technol.", minStemLength: 3 },
  { suffix: "technology", replacement: "technol.", minStemLength: 3 },
  { suffix: "engineering", replacement: "eng.", minStemLength: 3 },
  { suffix: "electronics", replacement: "electron.", minStemLength: 3 },
  { suffix: "electronic", replacement: "electron.", minStemLength: 3 },
  { suffix: "informatics", replacement: "inf.", minStemLength: 3 },
  { suffix: "therapeutics", replacement: "ther.", minStemLength: 3 },
  { suffix: "therapeutic", replacement: "ther.", minStemLength: 3 },
  { suffix: "therapy", replacement: "ther.", minStemLength: 4 },
  { suffix: "chemistry", replacement: "chem.", minStemLength: 3 },
  { suffix: "chemical", replacement: "chem.", minStemLength: 3 },
  { suffix: "catalysts", replacement: "catal.", minStemLength: 3 },
  { suffix: "catalyst", replacement: "catal.", minStemLength: 3 },
  { suffix: "catalytic", replacement: "catal.", minStemLength: 3 },
  { suffix: "catalysis", replacement: "catal.", minStemLength: 3 },
  { suffix: "synthesis", replacement: "synth.", minStemLength: 3 },
  { suffix: "synthetic", replacement: "synth.", minStemLength: 3 },
  { suffix: "materials", replacement: "mater.", minStemLength: 3 },
  { suffix: "material", replacement: "mater.", minStemLength: 3 },
  { suffix: "mechanics", replacement: "mech.", minStemLength: 3 },
  { suffix: "mechanical", replacement: "mech.", minStemLength: 3 },
  { suffix: "dynamics", replacement: "dyn.", minStemLength: 3 },
  { suffix: "dynamical", replacement: "dyn.", minStemLength: 3 },
  { suffix: "dynamic", replacement: "dyn.", minStemLength: 3 },
  { suffix: "kinetics", replacement: "kinet.", minStemLength: 3 },
  { suffix: "kinetic", replacement: "kinet.", minStemLength: 3 },
  { suffix: "physics", replacement: "phys.", minStemLength: 3 },
  { suffix: "physical", replacement: "phys.", minStemLength: 3 },

  // Classical LTWA Greek/Latin morphological suffixes
  { suffix: "ologically", replacement: "ol.", minStemLength: 2 },
  { suffix: "ological", replacement: "ol.", minStemLength: 2 },
  { suffix: "ologies", replacement: "ol.", minStemLength: 2 },
  { suffix: "ologists", replacement: "ol.", minStemLength: 2 },
  { suffix: "ologist", replacement: "ol.", minStemLength: 2 },
  { suffix: "ology", replacement: "ol.", minStemLength: 2 },

  { suffix: "ographical", replacement: "ogr.", minStemLength: 3 },
  { suffix: "ographic", replacement: "ogr.", minStemLength: 3 },
  { suffix: "ographies", replacement: "ogr.", minStemLength: 3 },
  { suffix: "ography", replacement: "ogr.", minStemLength: 3 },

  { suffix: "ometrical", replacement: "om.", minStemLength: 3 },
  { suffix: "ometrics", replacement: "om.", minStemLength: 3 },
  { suffix: "ometric", replacement: "om.", minStemLength: 3 },
  { suffix: "ometries", replacement: "om.", minStemLength: 3 },
  { suffix: "ometry", replacement: "om.", minStemLength: 3 },

  { suffix: "imetrical", replacement: "im.", minStemLength: 3 },
  { suffix: "imetrics", replacement: "im.", minStemLength: 3 },
  { suffix: "imetric", replacement: "im.", minStemLength: 3 },
  { suffix: "imetries", replacement: "im.", minStemLength: 3 },
  { suffix: "imetry", replacement: "im.", minStemLength: 3 },

  { suffix: "oscopical", replacement: "osc.", minStemLength: 3 },
  { suffix: "oscopic", replacement: "osc.", minStemLength: 3 },
  { suffix: "oscopies", replacement: "osc.", minStemLength: 3 },
  { suffix: "oscopy", replacement: "osc.", minStemLength: 3 },

  { suffix: "escence", replacement: "esc.", minStemLength: 4 },
  { suffix: "escent", replacement: "esc.", minStemLength: 4 },

  { suffix: "abilities", replacement: "ab.", minStemLength: 2 },
  { suffix: "ability", replacement: "ab.", minStemLength: 2 },

  { suffix: "ivities", replacement: "iv.", minStemLength: 4 },
  { suffix: "ivity", replacement: "iv.", minStemLength: 4 },

  { suffix: "istical", replacement: "ist.", minStemLength: 4 },
  { suffix: "istics", replacement: "ist.", minStemLength: 4 },
  { suffix: "istic", replacement: "ist.", minStemLength: 4 },

  { suffix: "etical", replacement: "et.", minStemLength: 3 },
  { suffix: "etics", replacement: "et.", minStemLength: 3 },
  { suffix: "etic", replacement: "et.", minStemLength: 3 },

  { suffix: "ically", replacement: ".", minStemLength: 4 },
  { suffix: "ical", replacement: ".", minStemLength: 4 },
];

function capitalizeIso4Token(token: string): string {
  if (!token) {
    return token;
  }
  return token[0].toUpperCase() + token.slice(1);
}

function isPreservedAcronym(word: string): boolean {
  if (word.length < 2) {
    return false;
  }
  // Uppercase initialisms/acronyms including digits or slashes: ACS, IEEE, IEEE/CVF, CO2, 3D, NMR
  if (/^[A-Z0-9]{2,}(?:\/[A-Z0-9]{2,})?$/.test(word)) {
    return true;
  }
  // Mixed-case camel/acronym tokens with >= 2 uppercase letters (e.g. AIChE, ChemComm, PhD)
  const upperCount = (word.match(/[A-Z]/g) ?? []).length;
  return upperCount >= 2 && word !== word.toUpperCase();
}

/**
 * Applies ISO-4 / LTWA single-word abbreviation (exact LTWA lookup followed by
 * morphological suffix truncation fallback).
 */
export function abbreviateWordLtwa(rawWord: string): LtwaWordResult {
  const cleaned = rawWord.trim();
  if (!cleaned) {
    return { original: rawWord, abbreviated: "", rule: "short_word" };
  }

  if (cleaned.endsWith(".")) {
    const base = cleaned.slice(0, -1);
    const brand = BRAND_CASING[base.toLowerCase()];
    return {
      original: rawWord,
      abbreviated: brand ? `${brand}.` : capitalizeIso4Token(cleaned),
      rule: "already_abbreviated",
    };
  }

  const lower = cleaned.toLowerCase();
  const brand = BRAND_CASING[lower];
  if (brand) {
    return {
      original: rawWord,
      abbreviated: brand,
      rule: "preserved_acronym",
    };
  }

  if (isPreservedAcronym(cleaned)) {
    return {
      original: rawWord,
      abbreviated: cleaned,
      rule: "preserved_acronym",
    };
  }

  if (Object.prototype.hasOwnProperty.call(LTWA_EXACT_WORDS, lower)) {
    const exact = LTWA_EXACT_WORDS[lower];
    if (exact === null) {
      return {
        original: rawWord,
        abbreviated: capitalizeIso4Token(lower),
        rule: "ltwa_unabbreviated",
      };
    }
    return {
      original: rawWord,
      abbreviated: exact,
      rule: "exact_ltwa",
    };
  }

  // ISO 4 §4.2.3: words of 5 letters or fewer without an LTWA entry are not abbreviated.
  if (lower.length <= 5) {
    return {
      original: rawWord,
      abbreviated: capitalizeIso4Token(lower),
      rule: "short_word",
    };
  }

  for (const rule of LTWA_SUFFIX_RULES) {
    if (lower.endsWith(rule.suffix)) {
      const stem = lower.slice(0, lower.length - rule.suffix.length);
      if (stem.length >= rule.minStemLength) {
        const candidate = capitalizeIso4Token(stem + rule.replacement);
        const lettersBeforeDot = candidate.endsWith(".")
          ? candidate.length - 1
          : candidate.length;
        // ISO 4 requires saving at least 2 characters (including the trailing period)
        if (lettersBeforeDot >= 3 && candidate.length <= lower.length - 2) {
          return {
            original: rawWord,
            abbreviated: candidate,
            rule: "suffix_rule",
            matchedSuffix: `-${rule.suffix}`,
          };
        }
      }
    }
  }

  return {
    original: rawWord,
    abbreviated: capitalizeIso4Token(lower),
    rule: "unmatched",
  };
}

function abbreviateCompoundToken(token: string): string {
  if (!token.includes("-")) {
    return abbreviateWordLtwa(token).abbreviated;
  }
  const parts = token.split("-").filter((part) => part.length > 0);
  return parts.map((part) => abbreviateWordLtwa(part).abbreviated).join("-");
}

function isSectionDesignatorA(tokens: readonly string[], index: number): boolean {
  const token = tokens[index];
  if (token !== "A") {
    return false;
  }
  // Final token in clause (e.g. "Journal of Physical Chemistry A", "Applied Catalysis A: General")
  if (index === tokens.length - 1 && index > 0) {
    return true;
  }
  const prev = index > 0 ? tokens[index - 1].toLowerCase().replace(/\.$/, "") : "";
  if (prev === "part" || prev === "section" || prev === "sect" || prev === "series" || prev === "ser") {
    return true;
  }
  return false;
}

function formatPeriods(iso4: string, stripPeriods: boolean): string {
  if (!stripPeriods) {
    return iso4;
  }
  return iso4.replace(/\./g, "").replace(/\s+/g, " ").trim();
}

function tokenizeClauseWords(clause: string): string[] {
  return clause
    .replace(/&/g, " ")
    .replace(/[,;()[\]"“”]/g, " ")
    .replace(/[–—]/g, " ")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && tok !== "-");
}

function abbreviateByIso4Rules(
  normalizedTitle: string,
  preserveColons: boolean
): { iso4: string; isSingleWord: boolean } {
  const rawClauses = preserveColons
    ? normalizedTitle.split(":")
    : [normalizedTitle.replace(/:/g, " ")];

  const allTokensAcrossTitle = tokenizeClauseWords(normalizedTitle.replace(/:/g, " "));
  if (allTokensAcrossTitle.length === 0) {
    return { iso4: "", isSingleWord: false };
  }

  // ISO 4 §4.2.1 Single-word rule: strip a single leading article and check if 1 word remains
  const strippedArticleTokens =
    allTokensAcrossTitle.length >= 2 &&
    LEADING_ARTICLES.has(allTokensAcrossTitle[0].toLowerCase())
      ? allTokensAcrossTitle.slice(1)
      : allTokensAcrossTitle;

  if (strippedArticleTokens.length === 1 && rawClauses.length === 1) {
    const single = strippedArticleTokens[0];
    if (single.endsWith(".")) {
      return { iso4: capitalizeIso4Token(single), isSingleWord: false };
    }
    const brand = BRAND_CASING[single.toLowerCase()];
    const formatted = brand
      ? brand
      : isPreservedAcronym(single)
        ? single
        : single
            .split("-")
            .map((part) => capitalizeIso4Token(part))
            .join("-");
    return { iso4: formatted, isSingleWord: true };
  }

  const abbreviatedClauses: string[] = [];

  for (const rawClause of rawClauses) {
    const tokens = tokenizeClauseWords(rawClause);
    const outTokens: string[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const lowerNoDot = tok.toLowerCase().replace(/\.$/, "");

      if (isSectionDesignatorA(tokens, i)) {
        outTokens.push("A");
        continue;
      }

      // Single-letter uppercase section designators B..Z or Roman numerals I..X
      if (/^(?:[B-Z]|II|III|IV|VI|VII|VIII|IX)$/.test(tok)) {
        outTokens.push(tok);
        continue;
      }

      if (!tok.endsWith(".") && ISO4_STOPWORDS.has(lowerNoDot)) {
        continue;
      }

      outTokens.push(abbreviateCompoundToken(tok));
    }

    if (outTokens.length > 0) {
      abbreviatedClauses.push(outTokens.join(" "));
    }
  }

  return {
    iso4: abbreviatedClauses.join(": "),
    isSingleWord: false,
  };
}

interface ReverseLtwaTokenSpec {
  readonly noun: string;
  readonly adjective?: string;
  readonly takesOfWhenHead?: boolean;
}

const LTWA_REVERSE_MAP: Readonly<Record<string, ReverseLtwaTokenSpec>> = {
  j: { noun: "Journal", takesOfWhenHead: true },
  proc: { noun: "Proceedings", takesOfWhenHead: true },
  trans: { noun: "Transactions", takesOfWhenHead: true },
  bull: { noun: "Bulletin", takesOfWhenHead: true },
  ann: { noun: "Annals", takesOfWhenHead: true },
  annu: { noun: "Annual", adjective: "Annual" },
  rev: { noun: "Reviews", adjective: "Review", takesOfWhenHead: true },
  acc: { noun: "Accounts", takesOfWhenHead: true },
  lett: { noun: "Letters" },
  commun: { noun: "Communications" },
  rep: { noun: "Reports" },
  adv: { noun: "Advances", adjective: "Advanced" },
  prog: { noun: "Progress" },
  front: { noun: "Frontiers" },
  horiz: { noun: "Horizons" },
  discuss: { noun: "Discussions" },
  symp: { noun: "Symposium" },
  conf: { noun: "Conference" },
  arch: { noun: "Archives" },
  soc: { noun: "Society" },
  acad: { noun: "Academy" },
  assoc: { noun: "Association" },
  inst: { noun: "Institute" },
  univ: { noun: "University" },
  int: { noun: "International", adjective: "International" },
  natl: { noun: "National", adjective: "National" },
  am: { noun: "American", adjective: "American" },
  eur: { noun: "European", adjective: "European" },
  chin: { noun: "Chinese", adjective: "Chinese" },
  jpn: { noun: "Japan", adjective: "Japanese" },
  br: { noun: "British", adjective: "British" },
  can: { noun: "Canadian", adjective: "Canadian" },
  aust: { noun: "Australian", adjective: "Australian" },
  ger: { noun: "German", adjective: "German" },
  russ: { noun: "Russian", adjective: "Russian" },
  sci: { noun: "Science", adjective: "Scientific" },
  nat: { noun: "Nature", adjective: "Natural" },
  res: { noun: "Research" },
  chem: { noun: "Chemistry", adjective: "Chemical" },
  org: { noun: "Organic", adjective: "Organic" },
  inorg: { noun: "Inorganic", adjective: "Inorganic" },
  organomet: { noun: "Organometallic", adjective: "Organometallic" },
  phys: { noun: "Physics", adjective: "Physical" },
  anal: { noun: "Analysis", adjective: "Analytical" },
  catal: { noun: "Catalysis", adjective: "Catalytic" },
  synth: { noun: "Synthesis", adjective: "Synthetic" },
  mater: { noun: "Materials", adjective: "Materials" },
  macromol: { noun: "Macromolecules", adjective: "Macromolecular" },
  mol: { noun: "Molecules", adjective: "Molecular" },
  biomol: { noun: "Biomolecules", adjective: "Biomolecular" },
  polym: { noun: "Polymer", adjective: "Polymer" },
  cryst: { noun: "Crystal", adjective: "Crystal" },
  crystallogr: { noun: "Crystallography", adjective: "Crystallographic" },
  ceram: { noun: "Ceramics", adjective: "Ceramic" },
  compos: { noun: "Composites", adjective: "Composite" },
  surf: { noun: "Surface", adjective: "Surface" },
  membr: { noun: "Membrane", adjective: "Membrane" },
  opt: { noun: "Optics", adjective: "Optical" },
  magn: { noun: "Magnetism", adjective: "Magnetic" },
  reson: { noun: "Resonance" },
  electron: { noun: "Electronics", adjective: "Electronic" },
  electrochem: { noun: "Electrochemistry", adjective: "Electrochemical" },
  electroanal: { noun: "Electroanalysis", adjective: "Electroanalytical" },
  spectrosc: { noun: "Spectroscopy", adjective: "Spectroscopic" },
  spectrom: { noun: "Spectrometry", adjective: "Spectrometric" },
  chromatogr: { noun: "Chromatography", adjective: "Chromatographic" },
  nanotechnol: { noun: "Nanotechnology" },
  appl: { noun: "Applications", adjective: "Applied" },
  eng: { noun: "Engineering" },
  technol: { noun: "Technology" },
  ind: { noun: "Industry", adjective: "Industrial" },
  dev: { noun: "Development" },
  des: { noun: "Design" },
  sep: { noun: "Separation" },
  purif: { noun: "Purification" },
  environ: { noun: "Environment", adjective: "Environmental" },
  exp: { noun: "Experiments", adjective: "Experimental" },
  biol: { noun: "Biology", adjective: "Biological" },
  biochem: { noun: "Biochemistry", adjective: "Biochemical" },
  biophys: { noun: "Biophysics", adjective: "Biophysical" },
  biomed: { noun: "Biomedicine", adjective: "Biomedical" },
  biotechnol: { noun: "Biotechnology" },
  med: { noun: "Medicine", adjective: "Medicinal" },
  pharm: { noun: "Pharmacy", adjective: "Pharmaceutical" },
  pharmacol: { noun: "Pharmacology", adjective: "Pharmacological" },
  struct: { noun: "Structure", adjective: "Structural" },
  funct: { noun: "Function", adjective: "Functional" },
  artif: { noun: "Artificial", adjective: "Artificial" },
  intell: { noun: "Intelligence", adjective: "Intelligent" },
  mach: { noun: "Machine", adjective: "Machine" },
  learn: { noun: "Learning" },
  recognit: { noun: "Recognition" },
  vis: { noun: "Vision" },
  comput: { noun: "Computation", adjective: "Computational" },
  inf: { noun: "Information" },
  cheminf: { noun: "Cheminformatics" },
  bioinf: { noun: "Bioinformatics" },
  model: { noun: "Modeling" },
  simul: { noun: "Simulation" },
  syst: { noun: "Systems" },
  theor: { noun: "Theoretical", adjective: "Theoretical" },
  math: { noun: "Mathematics", adjective: "Mathematical" },
  stat: { noun: "Statistics", adjective: "Statistical" },
  mech: { noun: "Mechanics", adjective: "Mechanical" },
  dyn: { noun: "Dynamics", adjective: "Dynamical" },
  thermodyn: { noun: "Thermodynamics", adjective: "Thermodynamic" },
  kinet: { noun: "Kinetics", adjective: "Kinetic" },
  photochem: { noun: "Photochemistry", adjective: "Photochemical" },
  photocatal: { noun: "Photocatalysis", adjective: "Photocatalytic" },
  electrocatal: { noun: "Electrocatalysis", adjective: "Electrocatalytic" },
  tribol: { noun: "Tribology", adjective: "Tribological" },
  rheol: { noun: "Rheology", adjective: "Rheological" },
  toxicol: { noun: "Toxicology", adjective: "Toxicological" },
  luminesc: { noun: "Luminescence", adjective: "Luminescent" },
  microsc: { noun: "Microscopy", adjective: "Microscopic" },
  temp: { noun: "Temperature", adjective: "Temperature" },
  ed: { noun: "Edition" },
  sect: { noun: "Section" },
};

const HEAD_PUBLICATION_NOUNS = new Set([
  "j",
  "soc",
  "acad",
  "assoc",
  "inst",
  "rev",
  "lett",
  "commun",
  "bull",
  "trans",
  "proc",
  "ann",
  "rep",
  "ed",
]);

function heuristicExpandAbbreviatedTitle(normalized: string): string {
  const clauses = normalized.split(":");
  const expandedClauses: string[] = [];

  for (const clause of clauses) {
    const rawTokens = clause
      .replace(/,/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);

    const out: string[] = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      const cleanLower = tok.toLowerCase().replace(/\.$/, "");
      const nextLower =
        i + 1 < rawTokens.length
          ? rawTokens[i + 1].toLowerCase().replace(/\.$/, "")
          : "";
      const isLast = i === rawTokens.length - 1;

      const brand = BRAND_CASING[cleanLower];
      if (brand) {
        out.push(brand);
        continue;
      }

      if (/^[A-Z0-9]{2,}(?:\/[A-Z0-9]{2,})?$/.test(tok) || /^[A-Z]$/.test(tok)) {
        out.push(tok);
        continue;
      }

      const spec = LTWA_REVERSE_MAP[cleanLower];
      if (!spec) {
        out.push(
          tok
            .replace(/\.$/, "")
            .split("-")
            .map((part) => capitalizeIso4Token(part))
            .join("-")
        );
        continue;
      }

      // Use adjective form when modifying a following noun (e.g. "Chem. Soc." -> "Chemical Society",
      // "Am. Chem. Soc." -> "American Chemical Society", "Eur. Polym. J." -> "European Polymer Journal")
      const shouldUseAdjective =
        Boolean(spec.adjective) &&
        !isLast &&
        (HEAD_PUBLICATION_NOUNS.has(nextLower) || cleanLower !== "j");

      // Exceptions: "Nat. X" at index 0 is almost always "Nature X" (Springer Nature family)
      if (cleanLower === "nat" && i === 0 && !isLast) {
        out.push("Nature");
        continue;
      }
      // "Adv. X Mater." -> "Advanced X Materials", while "Adv. in ..." at start before non-adjective noun
      if (cleanLower === "adv" && !isLast) {
        out.push("Advanced");
        continue;
      }

      const word = shouldUseAdjective && spec.adjective ? spec.adjective : spec.noun;
      out.push(word);

      if (spec.takesOfWhenHead && !isLast && cleanLower === "j") {
        out.push("of");
      } else if (
        spec.takesOfWhenHead &&
        i === 0 &&
        !isLast &&
        (cleanLower === "proc" || cleanLower === "bull" || cleanLower === "ann")
      ) {
        out.push("of");
      }
    }

    if (out.length > 0) {
      expandedClauses.push(out.join(" "));
    }
  }

  return expandedClauses.join(": ");
}

/**
 * Resolves an input journal title, abbreviation, or acronym into a complete
 * canonical record containing both the full title and the ISO-4 abbreviation.
 */
export function canonicalizeJournalTitle(
  input: string,
  options?: Iso4AbbreviateOptions
): JournalCanonicalRecord {
  const trimmed = input.normalize("NFKC").trim().replace(/\s+/g, " ");
  const stripPeriods = options?.stripPeriods ?? false;
  const preserveColons = options?.preserveColons ?? true;

  if (!trimmed) {
    return {
      input,
      canonicalFullTitle: "",
      iso4Abbreviation: "",
      iso4CompactKey: "",
      source: "ltwa_rule_engine",
      isCurated: false,
    };
  }

  const curated = lookupCurated(trimmed);
  if (curated) {
    const formattedIso4 = formatPeriods(curated.entry.iso4, stripPeriods);
    return {
      input,
      canonicalFullTitle: curated.entry.fullTitle,
      iso4Abbreviation: formattedIso4,
      iso4CompactKey: normalizeLookupKey(curated.entry.iso4),
      source: curated.isAlias ? "curated_alias" : "curated_exact",
      isCurated: true,
      domain: curated.entry.domain,
      publisher: curated.entry.publisher,
    };
  }

  const { iso4, isSingleWord } = abbreviateByIso4Rules(trimmed, preserveColons);
  const formattedIso4 = formatPeriods(iso4, stripPeriods);
  const looksAbbreviated = /\b[A-Za-z]{1,10}\./.test(trimmed);
  const canonicalFullTitle = looksAbbreviated
    ? heuristicExpandAbbreviatedTitle(trimmed)
    : trimmed;

  return {
    input,
    canonicalFullTitle,
    iso4Abbreviation: formattedIso4,
    iso4CompactKey: normalizeLookupKey(iso4),
    source: isSingleWord ? "iso4_single_word" : "ltwa_rule_engine",
    isCurated: false,
  };
}

/**
 * Abbreviates an academic journal title (or canonicalizes an existing
 * abbreviation / alias) to its standard ISO 4:1997 title abbreviation.
 */
export function abbreviateJournalIso4(
  title: string,
  options?: Iso4AbbreviateOptions
): string {
  return canonicalizeJournalTitle(title, options).iso4Abbreviation;
}

/**
 * Expands an ISO-4 abbreviated journal title (with or without periods) or
 * common community acronym (e.g. `JACS`, `PNAS`, `PRL`, `NeurIPS`) to its
 * canonical full journal title.
 */
export function expandJournalTitle(
  abbreviatedOrAlias: string,
  options?: ExpandJournalOptions
): string {
  const trimmed = abbreviatedOrAlias
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ");
  if (!trimmed) {
    return "";
  }

  const curated = lookupCurated(trimmed);
  if (curated) {
    return curated.entry.fullTitle;
  }

  const allowHeuristic = options?.allowHeuristicFallback ?? true;
  if (!allowHeuristic) {
    return trimmed;
  }

  return heuristicExpandAbbreviatedTitle(trimmed);
}

/**
 * Deterministically checks whether two journal title strings (full titles,
 * ISO-4 abbreviations, periodless PubMed strings, or curated aliases) refer
 * to the same academic venue.
 */
export function areSameJournalTitle(titleA: string, titleB: string): boolean {
  const recA = canonicalizeJournalTitle(titleA);
  const recB = canonicalizeJournalTitle(titleB);
  if (!recA.iso4CompactKey || !recB.iso4CompactKey) {
    return false;
  }
  if (recA.isCurated && recB.isCurated) {
    return recA.canonicalFullTitle === recB.canonicalFullTitle;
  }
  return recA.iso4CompactKey === recB.iso4CompactKey;
}

/**
 * Returns the immutable catalog of curated academic journal ISO-4 mappings.
 */
export function getCuratedJournalCatalog(): readonly CuratedJournalEntry[] {
  return CURATED_ISO4_JOURNALS;
}
