import type { MoleculeAtom } from "./types";

const PERIODIC_SYMBOLS = new Set([
  "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne",
  "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca",
  "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn",
  "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr",
  "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn",
  "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd",
  "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb",
  "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg",
  "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th",
  "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm",
  "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds",
  "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
]);

const atomicNumbers = new Map([...PERIODIC_SYMBOLS].map((element, index) => [element, index + 1]));

/** Atomic number is an element property, never a serial or a force-field type. */
export function atomicNumber(symbol: string): number | undefined {
  return atomicNumbers.get(symbol === "D" ? "H" : symbol);
}

/** Deuterium is retained as an identity but uses hydrogen geometry. */
export const isKnownElement = (symbol: string): boolean =>
  symbol === "D" || PERIODIC_SYMBOLS.has(symbol);

export function canonicalElementSymbol(raw: string): string | null {
  const letters = raw.trim().replace(/[^A-Za-z]/g, "");
  if (letters.length < 1 || letters.length > 2) return null;
  if (letters.toUpperCase() === "D") return "D";
  const symbol = letters[0].toUpperCase() + letters.slice(1).toLowerCase();
  return isKnownElement(symbol) ? symbol : null;
}

/**
 * PDB atom-name fallback following its column alignment convention.
 * A leading space denotes a one-letter element (" CA " is carbon alpha),
 * while a left-aligned two-letter token may denote e.g. calcium or chlorine.
 */
export function elementFromPdbAtomName(rawName: string): string | null {
  const letters = rawName.replace(/[^A-Za-z]/g, "");
  if (!letters) return null;

  if (/^[\s\d]/.test(rawName)) {
    return canonicalElementSymbol(letters[0]);
  }

  return (
    canonicalElementSymbol(letters.slice(0, 2)) ??
    canonicalElementSymbol(letters[0])
  );
}

const GROMACS_ION_ELEMENTS: Record<string, string> = {
  NA: "Na",
  SOD: "Na",
  MG: "Mg",
  CLA: "Cl",
  CL: "Cl",
  K: "K",
  POT: "K",
  CA: "Ca",
  CAL: "Ca",
  FE: "Fe",
  ZN: "Zn",
};

/**
 * GRO has no element column. Prefer an unambiguous ion residue, otherwise use
 * the atom-label convention used by common force fields (OW -> O, HW1 -> H).
 */
export function elementFromGroAtomName(
  atomName: string,
  residueName: string,
): string | null {
  const atomLetters = atomName.replace(/[^A-Za-z]/g, "").toUpperCase();
  const residue = residueName.replace(/[^A-Za-z]/g, "").toUpperCase();
  if (!atomLetters) return null;

  const ionElement = GROMACS_ION_ELEMENTS[residue];
  if (ionElement && (atomLetters === residue || atomLetters.startsWith(ionElement.toUpperCase()))) {
    return ionElement;
  }
  if (atomLetters.startsWith("CL")) return "Cl";
  if (atomLetters.startsWith("BR")) return "Br";
  return canonicalElementSymbol(atomLetters[0]);
}

const ELEMENT_COLORS: Record<string, number> = {
  H: 0xf2f5f7,
  D: 0xd9ecf5,
  C: 0x5d6972,
  N: 0x3f78db,
  O: 0xe4564f,
  F: 0x79c267,
  P: 0xea8c32,
  S: 0xe8c949,
  Cl: 0x49ad63,
  Br: 0x99463f,
  I: 0x7650a3,
  Si: 0xc89074,
  B: 0xe5a69e,
  Na: 0x7a6de0,
  Mg: 0x79bd73,
  Ca: 0x62ba8b,
  Fe: 0xc76b3d,
  Cu: 0xb67a43,
  Zn: 0x8793ae,
  Pd: 0xaab5bd,
  Ag: 0xc5d0d7,
  Pt: 0x9da9b3,
  Au: 0xe5b946,
};

const DISPLAY_RADII: Record<string, number> = {
  H: 0.27,
  D: 0.27,
  C: 0.4,
  N: 0.38,
  O: 0.36,
  F: 0.35,
  P: 0.44,
  S: 0.44,
  Cl: 0.45,
  Br: 0.47,
  I: 0.5,
};

/** Covalent radii in ångström for distance-based visual bond inference. */
const COVALENT_RADII: Record<string, number> = {
  H: 0.31, D: 0.31, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57,
  Si: 1.11, P: 1.07, S: 1.05, Cl: 1.02, Br: 1.2, I: 1.39,
  Na: 1.66, Mg: 1.41, Al: 1.21, K: 2.03, Ca: 1.76,
  Fe: 1.32, Co: 1.26, Ni: 1.24, Cu: 1.32, Zn: 1.22,
  Pd: 1.39, Ag: 1.45, Pt: 1.36, Au: 1.36,
};

export function elementColor(element: string): number {
  return ELEMENT_COLORS[element] ?? 0xa7b0b7;
}

export function atomDisplayRadius(atom: MoleculeAtom): number {
  return DISPLAY_RADII[atom.element] ?? 0.42;
}

export function covalentRadius(element: string): number {
  return COVALENT_RADII[element] ?? 0.77;
}
