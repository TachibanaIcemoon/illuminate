/**
 * Degree of Unsaturation (DBE / IHD), Nitrogen-Rule & Elemental Mass-% Engine.
 *
 * Pure TypeScript deterministic cheminformatics engine providing:
 * - Arbitrary chemical formula parsing (nested parentheses/brackets/braces, hydrates & salt
 *   dot-adducts `·`/`.`/`*`, Unicode subscripts/superscripts, explicit isotopes `[13C]`/`D`/`T`,
 *   non-colliding organic shorthand macros `Me`/`Et`/`Ph`/`Bn`/`Boc`/..., and formal charges)
 * - Canonical IUPAC Hill System formula generation
 * - Degree of Unsaturation (`DBE / IHD / RDBE`): `DBE = C - (H + X)/2 + N/2 + 1` and generalized
 *   covalent valence RDBE with radical / even-electron / odd-electron ion classification
 * - Exact monoisotopic mass (AME2020 / NIST), electron-adjusted ionic exact mass & `m/z`,
 *   IUPAC CIAAW standard atomic-weight molar mass, nominal mass, and mass defect
 * - Mass-spectrometry Nitrogen-Rule parity engine with isotope & radical parity diagnostics
 * - Elemental mass-% composition (`%C, %H, %N, %O, ...`), ACS combustion `Anal. Calcd` string,
 *   `±0.40%` microanalysis purity verification, and empirical/molecular formula back-calculation
 */

export const ELECTRON_MASS_DA = 0.000548579909065;

export interface ElementReferenceData {
  readonly atomicNumber: number;
  readonly symbol: string;
  readonly name: string;
  /** IUPAC CIAAW conventional standard atomic weight (g/mol). */
  readonly standardAtomicWeight: number;
  /** Exact atomic mass of the most abundant naturally occurring isotope (Da). */
  readonly monoisotopicMass: number;
  /** Integer mass number A of the most abundant naturally occurring isotope (Da). */
  readonly nominalMass: number;
  /** Standard lowest covalent valence used in generalized RDBE (null for metals/noble gases). */
  readonly dbeValence: 1 | 2 | 3 | 4 | null;
  /** True for non-metallic elements where polyatomic trailing digits denote atom count rather than bare metal charge. */
  readonly isNonMetal: boolean;
}

/**
 * Authoritative Periodic Table (Z = 1..118) plus hydrogen isotope symbols D (2H) and T (3H).
 * Nominal masses strictly correspond to the mass number A of the most abundant natural isotope
 * (e.g. Cl = 35, Br = 79, Ni = 58, Zn = 64) as required by MS nominal mass & Nitrogen Rule.
 */
const RAW_ELEMENTS: ReadonlyArray<ElementReferenceData> = [
  { atomicNumber: 1, symbol: 'H', name: 'Hydrogen', standardAtomicWeight: 1.008, monoisotopicMass: 1.00782503223, nominalMass: 1, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 1, symbol: 'D', name: 'Deuterium', standardAtomicWeight: 2.01410177812, monoisotopicMass: 2.01410177812, nominalMass: 2, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 1, symbol: 'T', name: 'Tritium', standardAtomicWeight: 3.01604928199, monoisotopicMass: 3.01604928199, nominalMass: 3, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 2, symbol: 'He', name: 'Helium', standardAtomicWeight: 4.002602, monoisotopicMass: 4.00260325413, nominalMass: 4, dbeValence: null, isNonMetal: true },
  { atomicNumber: 3, symbol: 'Li', name: 'Lithium', standardAtomicWeight: 6.94, monoisotopicMass: 7.0160034366, nominalMass: 7, dbeValence: null, isNonMetal: false },
  { atomicNumber: 4, symbol: 'Be', name: 'Beryllium', standardAtomicWeight: 9.0121831, monoisotopicMass: 9.012183065, nominalMass: 9, dbeValence: null, isNonMetal: false },
  { atomicNumber: 5, symbol: 'B', name: 'Boron', standardAtomicWeight: 10.81, monoisotopicMass: 11.00930536, nominalMass: 11, dbeValence: 3, isNonMetal: true },
  { atomicNumber: 6, symbol: 'C', name: 'Carbon', standardAtomicWeight: 12.011, monoisotopicMass: 12.0, nominalMass: 12, dbeValence: 4, isNonMetal: true },
  { atomicNumber: 7, symbol: 'N', name: 'Nitrogen', standardAtomicWeight: 14.007, monoisotopicMass: 14.00307400443, nominalMass: 14, dbeValence: 3, isNonMetal: true },
  { atomicNumber: 8, symbol: 'O', name: 'Oxygen', standardAtomicWeight: 15.999, monoisotopicMass: 15.99491461957, nominalMass: 16, dbeValence: 2, isNonMetal: true },
  { atomicNumber: 9, symbol: 'F', name: 'Fluorine', standardAtomicWeight: 18.998403163, monoisotopicMass: 18.99840316273, nominalMass: 19, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 10, symbol: 'Ne', name: 'Neon', standardAtomicWeight: 20.1797, monoisotopicMass: 19.9924401762, nominalMass: 20, dbeValence: null, isNonMetal: true },
  { atomicNumber: 11, symbol: 'Na', name: 'Sodium', standardAtomicWeight: 22.98976928, monoisotopicMass: 22.989769282, nominalMass: 23, dbeValence: null, isNonMetal: false },
  { atomicNumber: 12, symbol: 'Mg', name: 'Magnesium', standardAtomicWeight: 24.305, monoisotopicMass: 23.985041697, nominalMass: 24, dbeValence: null, isNonMetal: false },
  { atomicNumber: 13, symbol: 'Al', name: 'Aluminium', standardAtomicWeight: 26.9815384, monoisotopicMass: 26.98153853, nominalMass: 27, dbeValence: null, isNonMetal: false },
  { atomicNumber: 14, symbol: 'Si', name: 'Silicon', standardAtomicWeight: 28.085, monoisotopicMass: 27.97692653465, nominalMass: 28, dbeValence: 4, isNonMetal: true },
  { atomicNumber: 15, symbol: 'P', name: 'Phosphorus', standardAtomicWeight: 30.973761998, monoisotopicMass: 30.97376199842, nominalMass: 31, dbeValence: 3, isNonMetal: true },
  { atomicNumber: 16, symbol: 'S', name: 'Sulfur', standardAtomicWeight: 32.06, monoisotopicMass: 31.9720711744, nominalMass: 32, dbeValence: 2, isNonMetal: true },
  { atomicNumber: 17, symbol: 'Cl', name: 'Chlorine', standardAtomicWeight: 35.45, monoisotopicMass: 34.968852682, nominalMass: 35, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 18, symbol: 'Ar', name: 'Argon', standardAtomicWeight: 39.95, monoisotopicMass: 39.9623831237, nominalMass: 40, dbeValence: null, isNonMetal: true },
  { atomicNumber: 19, symbol: 'K', name: 'Potassium', standardAtomicWeight: 39.0983, monoisotopicMass: 38.9637064864, nominalMass: 39, dbeValence: null, isNonMetal: false },
  { atomicNumber: 20, symbol: 'Ca', name: 'Calcium', standardAtomicWeight: 40.078, monoisotopicMass: 39.962590863, nominalMass: 40, dbeValence: null, isNonMetal: false },
  { atomicNumber: 21, symbol: 'Sc', name: 'Scandium', standardAtomicWeight: 44.955908, monoisotopicMass: 44.95590828, nominalMass: 45, dbeValence: null, isNonMetal: false },
  { atomicNumber: 22, symbol: 'Ti', name: 'Titanium', standardAtomicWeight: 47.867, monoisotopicMass: 47.94794198, nominalMass: 48, dbeValence: null, isNonMetal: false },
  { atomicNumber: 23, symbol: 'V', name: 'Vanadium', standardAtomicWeight: 50.9415, monoisotopicMass: 50.94395704, nominalMass: 51, dbeValence: null, isNonMetal: false },
  { atomicNumber: 24, symbol: 'Cr', name: 'Chromium', standardAtomicWeight: 51.9961, monoisotopicMass: 51.94050623, nominalMass: 52, dbeValence: null, isNonMetal: false },
  { atomicNumber: 25, symbol: 'Mn', name: 'Manganese', standardAtomicWeight: 54.938043, monoisotopicMass: 54.93804391, nominalMass: 55, dbeValence: null, isNonMetal: false },
  { atomicNumber: 26, symbol: 'Fe', name: 'Iron', standardAtomicWeight: 55.845, monoisotopicMass: 55.93493633, nominalMass: 56, dbeValence: null, isNonMetal: false },
  { atomicNumber: 27, symbol: 'Co', name: 'Cobalt', standardAtomicWeight: 58.933194, monoisotopicMass: 58.93319429, nominalMass: 59, dbeValence: null, isNonMetal: false },
  { atomicNumber: 28, symbol: 'Ni', name: 'Nickel', standardAtomicWeight: 58.6934, monoisotopicMass: 57.93534241, nominalMass: 58, dbeValence: null, isNonMetal: false },
  { atomicNumber: 29, symbol: 'Cu', name: 'Copper', standardAtomicWeight: 63.546, monoisotopicMass: 62.92959772, nominalMass: 63, dbeValence: null, isNonMetal: false },
  { atomicNumber: 30, symbol: 'Zn', name: 'Zinc', standardAtomicWeight: 65.38, monoisotopicMass: 63.92914201, nominalMass: 64, dbeValence: null, isNonMetal: false },
  { atomicNumber: 31, symbol: 'Ga', name: 'Gallium', standardAtomicWeight: 69.723, monoisotopicMass: 68.9255735, nominalMass: 69, dbeValence: null, isNonMetal: false },
  { atomicNumber: 32, symbol: 'Ge', name: 'Germanium', standardAtomicWeight: 72.63, monoisotopicMass: 73.921177761, nominalMass: 74, dbeValence: 4, isNonMetal: false },
  { atomicNumber: 33, symbol: 'As', name: 'Arsenic', standardAtomicWeight: 74.921595, monoisotopicMass: 74.92159457, nominalMass: 75, dbeValence: 3, isNonMetal: true },
  { atomicNumber: 34, symbol: 'Se', name: 'Selenium', standardAtomicWeight: 78.971, monoisotopicMass: 79.9165218, nominalMass: 80, dbeValence: 2, isNonMetal: true },
  { atomicNumber: 35, symbol: 'Br', name: 'Bromine', standardAtomicWeight: 79.904, monoisotopicMass: 78.9183376, nominalMass: 79, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 36, symbol: 'Kr', name: 'Krypton', standardAtomicWeight: 83.798, monoisotopicMass: 83.9114977282, nominalMass: 84, dbeValence: null, isNonMetal: true },
  { atomicNumber: 37, symbol: 'Rb', name: 'Rubidium', standardAtomicWeight: 85.4678, monoisotopicMass: 84.9117897379, nominalMass: 85, dbeValence: null, isNonMetal: false },
  { atomicNumber: 38, symbol: 'Sr', name: 'Strontium', standardAtomicWeight: 87.62, monoisotopicMass: 87.9056125, nominalMass: 88, dbeValence: null, isNonMetal: false },
  { atomicNumber: 39, symbol: 'Y', name: 'Yttrium', standardAtomicWeight: 88.90584, monoisotopicMass: 88.9058403, nominalMass: 89, dbeValence: null, isNonMetal: false },
  { atomicNumber: 40, symbol: 'Zr', name: 'Zirconium', standardAtomicWeight: 91.224, monoisotopicMass: 89.9046977, nominalMass: 90, dbeValence: null, isNonMetal: false },
  { atomicNumber: 41, symbol: 'Nb', name: 'Niobium', standardAtomicWeight: 92.90637, monoisotopicMass: 92.906373, nominalMass: 93, dbeValence: null, isNonMetal: false },
  { atomicNumber: 42, symbol: 'Mo', name: 'Molybdenum', standardAtomicWeight: 95.95, monoisotopicMass: 97.90540482, nominalMass: 98, dbeValence: null, isNonMetal: false },
  { atomicNumber: 43, symbol: 'Tc', name: 'Technetium', standardAtomicWeight: 98.0, monoisotopicMass: 97.9072124, nominalMass: 98, dbeValence: null, isNonMetal: false },
  { atomicNumber: 44, symbol: 'Ru', name: 'Ruthenium', standardAtomicWeight: 101.07, monoisotopicMass: 101.9043441, nominalMass: 102, dbeValence: null, isNonMetal: false },
  { atomicNumber: 45, symbol: 'Rh', name: 'Rhodium', standardAtomicWeight: 102.90549, monoisotopicMass: 102.905498, nominalMass: 103, dbeValence: null, isNonMetal: false },
  { atomicNumber: 46, symbol: 'Pd', name: 'Palladium', standardAtomicWeight: 106.42, monoisotopicMass: 105.9034804, nominalMass: 106, dbeValence: null, isNonMetal: false },
  { atomicNumber: 47, symbol: 'Ag', name: 'Silver', standardAtomicWeight: 107.8682, monoisotopicMass: 106.9050916, nominalMass: 107, dbeValence: null, isNonMetal: false },
  { atomicNumber: 48, symbol: 'Cd', name: 'Cadmium', standardAtomicWeight: 112.414, monoisotopicMass: 113.90336509, nominalMass: 114, dbeValence: null, isNonMetal: false },
  { atomicNumber: 49, symbol: 'In', name: 'Indium', standardAtomicWeight: 114.818, monoisotopicMass: 114.903878776, nominalMass: 115, dbeValence: null, isNonMetal: false },
  { atomicNumber: 50, symbol: 'Sn', name: 'Tin', standardAtomicWeight: 118.71, monoisotopicMass: 119.90220163, nominalMass: 120, dbeValence: null, isNonMetal: false },
  { atomicNumber: 51, symbol: 'Sb', name: 'Antimony', standardAtomicWeight: 121.76, monoisotopicMass: 120.903812, nominalMass: 121, dbeValence: null, isNonMetal: false },
  { atomicNumber: 52, symbol: 'Te', name: 'Tellurium', standardAtomicWeight: 127.6, monoisotopicMass: 129.906222748, nominalMass: 130, dbeValence: 2, isNonMetal: true },
  { atomicNumber: 53, symbol: 'I', name: 'Iodine', standardAtomicWeight: 126.90447, monoisotopicMass: 126.9044719, nominalMass: 127, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 54, symbol: 'Xe', name: 'Xenon', standardAtomicWeight: 131.293, monoisotopicMass: 131.9041550856, nominalMass: 132, dbeValence: null, isNonMetal: true },
  { atomicNumber: 55, symbol: 'Cs', name: 'Cesium', standardAtomicWeight: 132.90545196, monoisotopicMass: 132.905451961, nominalMass: 133, dbeValence: null, isNonMetal: false },
  { atomicNumber: 56, symbol: 'Ba', name: 'Barium', standardAtomicWeight: 137.327, monoisotopicMass: 137.905247, nominalMass: 138, dbeValence: null, isNonMetal: false },
  { atomicNumber: 57, symbol: 'La', name: 'Lanthanum', standardAtomicWeight: 138.90547, monoisotopicMass: 138.9063563, nominalMass: 139, dbeValence: null, isNonMetal: false },
  { atomicNumber: 58, symbol: 'Ce', name: 'Cerium', standardAtomicWeight: 140.116, monoisotopicMass: 139.9054431, nominalMass: 140, dbeValence: null, isNonMetal: false },
  { atomicNumber: 59, symbol: 'Pr', name: 'Praseodymium', standardAtomicWeight: 140.90766, monoisotopicMass: 140.9076576, nominalMass: 141, dbeValence: null, isNonMetal: false },
  { atomicNumber: 60, symbol: 'Nd', name: 'Neodymium', standardAtomicWeight: 144.242, monoisotopicMass: 141.907729, nominalMass: 142, dbeValence: null, isNonMetal: false },
  { atomicNumber: 61, symbol: 'Pm', name: 'Promethium', standardAtomicWeight: 145.0, monoisotopicMass: 144.9127559, nominalMass: 145, dbeValence: null, isNonMetal: false },
  { atomicNumber: 62, symbol: 'Sm', name: 'Samarium', standardAtomicWeight: 150.36, monoisotopicMass: 151.9197397, nominalMass: 152, dbeValence: null, isNonMetal: false },
  { atomicNumber: 63, symbol: 'Eu', name: 'Europium', standardAtomicWeight: 151.964, monoisotopicMass: 152.921238, nominalMass: 153, dbeValence: null, isNonMetal: false },
  { atomicNumber: 64, symbol: 'Gd', name: 'Gadolinium', standardAtomicWeight: 157.25, monoisotopicMass: 157.9241123, nominalMass: 158, dbeValence: null, isNonMetal: false },
  { atomicNumber: 65, symbol: 'Tb', name: 'Terbium', standardAtomicWeight: 158.925354, monoisotopicMass: 158.9253547, nominalMass: 159, dbeValence: null, isNonMetal: false },
  { atomicNumber: 66, symbol: 'Dy', name: 'Dysprosium', standardAtomicWeight: 162.5, monoisotopicMass: 163.9291819, nominalMass: 164, dbeValence: null, isNonMetal: false },
  { atomicNumber: 67, symbol: 'Ho', name: 'Holmium', standardAtomicWeight: 164.930328, monoisotopicMass: 164.9303288, nominalMass: 165, dbeValence: null, isNonMetal: false },
  { atomicNumber: 68, symbol: 'Er', name: 'Erbium', standardAtomicWeight: 167.259, monoisotopicMass: 165.9302995, nominalMass: 166, dbeValence: null, isNonMetal: false },
  { atomicNumber: 69, symbol: 'Tm', name: 'Thulium', standardAtomicWeight: 168.934218, monoisotopicMass: 168.9342179, nominalMass: 169, dbeValence: null, isNonMetal: false },
  { atomicNumber: 70, symbol: 'Yb', name: 'Ytterbium', standardAtomicWeight: 173.045, monoisotopicMass: 173.9388664, nominalMass: 174, dbeValence: null, isNonMetal: false },
  { atomicNumber: 71, symbol: 'Lu', name: 'Lutetium', standardAtomicWeight: 174.9668, monoisotopicMass: 174.9407752, nominalMass: 175, dbeValence: null, isNonMetal: false },
  { atomicNumber: 72, symbol: 'Hf', name: 'Hafnium', standardAtomicWeight: 178.486, monoisotopicMass: 179.946557, nominalMass: 180, dbeValence: null, isNonMetal: false },
  { atomicNumber: 73, symbol: 'Ta', name: 'Tantalum', standardAtomicWeight: 180.94788, monoisotopicMass: 180.9479958, nominalMass: 181, dbeValence: null, isNonMetal: false },
  { atomicNumber: 74, symbol: 'W', name: 'Tungsten', standardAtomicWeight: 183.84, monoisotopicMass: 183.95093092, nominalMass: 184, dbeValence: null, isNonMetal: false },
  { atomicNumber: 75, symbol: 'Re', name: 'Rhenium', standardAtomicWeight: 186.207, monoisotopicMass: 186.9557501, nominalMass: 187, dbeValence: null, isNonMetal: false },
  { atomicNumber: 76, symbol: 'Os', name: 'Osmium', standardAtomicWeight: 190.23, monoisotopicMass: 191.961477, nominalMass: 192, dbeValence: null, isNonMetal: false },
  { atomicNumber: 77, symbol: 'Ir', name: 'Iridium', standardAtomicWeight: 192.217, monoisotopicMass: 192.9629216, nominalMass: 193, dbeValence: null, isNonMetal: false },
  { atomicNumber: 78, symbol: 'Pt', name: 'Platinum', standardAtomicWeight: 195.084, monoisotopicMass: 194.9647917, nominalMass: 195, dbeValence: null, isNonMetal: false },
  { atomicNumber: 79, symbol: 'Au', name: 'Gold', standardAtomicWeight: 196.96657, monoisotopicMass: 196.96656879, nominalMass: 197, dbeValence: null, isNonMetal: false },
  { atomicNumber: 80, symbol: 'Hg', name: 'Mercury', standardAtomicWeight: 200.592, monoisotopicMass: 201.9706434, nominalMass: 202, dbeValence: null, isNonMetal: false },
  { atomicNumber: 81, symbol: 'Tl', name: 'Thallium', standardAtomicWeight: 204.38, monoisotopicMass: 204.9744278, nominalMass: 205, dbeValence: null, isNonMetal: false },
  { atomicNumber: 82, symbol: 'Pb', name: 'Lead', standardAtomicWeight: 207.2, monoisotopicMass: 207.9766525, nominalMass: 208, dbeValence: null, isNonMetal: false },
  { atomicNumber: 83, symbol: 'Bi', name: 'Bismuth', standardAtomicWeight: 208.9804, monoisotopicMass: 208.9803991, nominalMass: 209, dbeValence: null, isNonMetal: false },
  { atomicNumber: 84, symbol: 'Po', name: 'Polonium', standardAtomicWeight: 209.0, monoisotopicMass: 208.9824308, nominalMass: 209, dbeValence: null, isNonMetal: false },
  { atomicNumber: 85, symbol: 'At', name: 'Astatine', standardAtomicWeight: 210.0, monoisotopicMass: 209.9871479, nominalMass: 210, dbeValence: 1, isNonMetal: true },
  { atomicNumber: 86, symbol: 'Rn', name: 'Radon', standardAtomicWeight: 222.0, monoisotopicMass: 222.0175782, nominalMass: 222, dbeValence: null, isNonMetal: true },
  { atomicNumber: 87, symbol: 'Fr', name: 'Francium', standardAtomicWeight: 223.0, monoisotopicMass: 223.019736, nominalMass: 223, dbeValence: null, isNonMetal: false },
  { atomicNumber: 88, symbol: 'Ra', name: 'Radium', standardAtomicWeight: 226.0, monoisotopicMass: 226.0254103, nominalMass: 226, dbeValence: null, isNonMetal: false },
  { atomicNumber: 89, symbol: 'Ac', name: 'Actinium', standardAtomicWeight: 227.0, monoisotopicMass: 227.0277523, nominalMass: 227, dbeValence: null, isNonMetal: false },
  { atomicNumber: 90, symbol: 'Th', name: 'Thorium', standardAtomicWeight: 232.0377, monoisotopicMass: 232.0380558, nominalMass: 232, dbeValence: null, isNonMetal: false },
  { atomicNumber: 91, symbol: 'Pa', name: 'Protactinium', standardAtomicWeight: 231.03588, monoisotopicMass: 231.0358842, nominalMass: 231, dbeValence: null, isNonMetal: false },
  { atomicNumber: 92, symbol: 'U', name: 'Uranium', standardAtomicWeight: 238.02891, monoisotopicMass: 238.0507884, nominalMass: 238, dbeValence: null, isNonMetal: false },
  { atomicNumber: 93, symbol: 'Np', name: 'Neptunium', standardAtomicWeight: 237.0, monoisotopicMass: 237.0481736, nominalMass: 237, dbeValence: null, isNonMetal: false },
  { atomicNumber: 94, symbol: 'Pu', name: 'Plutonium', standardAtomicWeight: 244.0, monoisotopicMass: 244.0642053, nominalMass: 244, dbeValence: null, isNonMetal: false },
  { atomicNumber: 95, symbol: 'Am', name: 'Americium', standardAtomicWeight: 243.0, monoisotopicMass: 243.0613813, nominalMass: 243, dbeValence: null, isNonMetal: false },
  { atomicNumber: 96, symbol: 'Cm', name: 'Curium', standardAtomicWeight: 247.0, monoisotopicMass: 247.0703541, nominalMass: 247, dbeValence: null, isNonMetal: false },
  { atomicNumber: 97, symbol: 'Bk', name: 'Berkelium', standardAtomicWeight: 247.0, monoisotopicMass: 247.0703073, nominalMass: 247, dbeValence: null, isNonMetal: false },
  { atomicNumber: 98, symbol: 'Cf', name: 'Californium', standardAtomicWeight: 251.0, monoisotopicMass: 251.0795886, nominalMass: 251, dbeValence: null, isNonMetal: false },
  { atomicNumber: 99, symbol: 'Es', name: 'Einsteinium', standardAtomicWeight: 252.0, monoisotopicMass: 252.08298, nominalMass: 252, dbeValence: null, isNonMetal: false },
  { atomicNumber: 100, symbol: 'Fm', name: 'Fermium', standardAtomicWeight: 257.0, monoisotopicMass: 257.0951061, nominalMass: 257, dbeValence: null, isNonMetal: false },
  { atomicNumber: 101, symbol: 'Md', name: 'Mendelevium', standardAtomicWeight: 258.0, monoisotopicMass: 258.0984315, nominalMass: 258, dbeValence: null, isNonMetal: false },
  { atomicNumber: 102, symbol: 'No', name: 'Nobelium', standardAtomicWeight: 259.0, monoisotopicMass: 259.10103, nominalMass: 259, dbeValence: null, isNonMetal: false },
  { atomicNumber: 103, symbol: 'Lr', name: 'Lawrencium', standardAtomicWeight: 266.0, monoisotopicMass: 266.11983, nominalMass: 266, dbeValence: null, isNonMetal: false },
  { atomicNumber: 104, symbol: 'Rf', name: 'Rutherfordium', standardAtomicWeight: 267.0, monoisotopicMass: 267.12179, nominalMass: 267, dbeValence: null, isNonMetal: false },
  { atomicNumber: 105, symbol: 'Db', name: 'Dubnium', standardAtomicWeight: 268.0, monoisotopicMass: 268.12567, nominalMass: 268, dbeValence: null, isNonMetal: false },
  { atomicNumber: 106, symbol: 'Sg', name: 'Seaborgium', standardAtomicWeight: 269.0, monoisotopicMass: 269.12863, nominalMass: 269, dbeValence: null, isNonMetal: false },
  { atomicNumber: 107, symbol: 'Bh', name: 'Bohrium', standardAtomicWeight: 270.0, monoisotopicMass: 270.13336, nominalMass: 270, dbeValence: null, isNonMetal: false },
  { atomicNumber: 108, symbol: 'Hs', name: 'Hassium', standardAtomicWeight: 277.0, monoisotopicMass: 277.1519, nominalMass: 277, dbeValence: null, isNonMetal: false },
  { atomicNumber: 109, symbol: 'Mt', name: 'Meitnerium', standardAtomicWeight: 278.0, monoisotopicMass: 278.1563, nominalMass: 278, dbeValence: null, isNonMetal: false },
  { atomicNumber: 110, symbol: 'Ds', name: 'Darmstadtium', standardAtomicWeight: 281.0, monoisotopicMass: 281.1645, nominalMass: 281, dbeValence: null, isNonMetal: false },
  { atomicNumber: 111, symbol: 'Rg', name: 'Roentgenium', standardAtomicWeight: 282.0, monoisotopicMass: 282.1691, nominalMass: 282, dbeValence: null, isNonMetal: false },
  { atomicNumber: 112, symbol: 'Cn', name: 'Copernicium', standardAtomicWeight: 285.0, monoisotopicMass: 285.1771, nominalMass: 285, dbeValence: null, isNonMetal: false },
  { atomicNumber: 113, symbol: 'Nh', name: 'Nihonium', standardAtomicWeight: 286.0, monoisotopicMass: 286.1822, nominalMass: 286, dbeValence: null, isNonMetal: false },
  { atomicNumber: 114, symbol: 'Fl', name: 'Flerovium', standardAtomicWeight: 289.0, monoisotopicMass: 289.1904, nominalMass: 289, dbeValence: null, isNonMetal: false },
  { atomicNumber: 115, symbol: 'Mc', name: 'Moscovium', standardAtomicWeight: 290.0, monoisotopicMass: 290.1961, nominalMass: 290, dbeValence: null, isNonMetal: false },
  { atomicNumber: 116, symbol: 'Lv', name: 'Livermorium', standardAtomicWeight: 293.0, monoisotopicMass: 293.2045, nominalMass: 293, dbeValence: null, isNonMetal: false },
  { atomicNumber: 117, symbol: 'Ts', name: 'Tennessine', standardAtomicWeight: 294.0, monoisotopicMass: 294.2104, nominalMass: 294, dbeValence: null, isNonMetal: false },
  { atomicNumber: 118, symbol: 'Og', name: 'Oganesson', standardAtomicWeight: 294.0, monoisotopicMass: 294.2139, nominalMass: 294, dbeValence: null, isNonMetal: true },
];

const ELEMENT_MAP = new Map<string, ElementReferenceData>(
  RAW_ELEMENTS.map((el) => [el.symbol, el]),
);

/** Exact isotopic nuclide masses (AME2020) for bracketed isotopes `[13C]`, `[15N]`, `[18O]`, etc. */
const EXACT_NUCLIDE_MASS_DA: Readonly<Record<string, number>> = {
  '1H': 1.00782503223,
  '2H': 2.01410177812,
  '3H': 3.01604928199,
  '6Li': 6.0151228874,
  '7Li': 7.0160034366,
  '10B': 10.012936862,
  '11B': 11.00930536,
  '12C': 12.0,
  '13C': 13.00335483507,
  '14C': 14.0032419884,
  '14N': 14.00307400443,
  '15N': 15.00010889888,
  '16O': 15.99491461957,
  '17O': 16.9991317565,
  '18O': 17.99915961286,
  '19F': 18.99840316273,
  '28Si': 27.97692653465,
  '29Si': 28.9764946649,
  '30Si': 29.973770136,
  '31P': 30.97376199842,
  '32S': 31.9720711744,
  '33S': 32.9714589098,
  '34S': 33.967867004,
  '35Cl': 34.968852682,
  '37Cl': 36.965902602,
  '79Br': 78.9183376,
  '81Br': 80.9162897,
  '127I': 126.9044719,
  '131I': 130.90612635,
};

/**
 * Unambiguous organic shorthand macros that DO NOT collide with any IUPAC element symbol
 * (note: Ac = Actinium, Pr = Praseodymium, Ts = Tennessine are deliberately excluded so all
 * 118 IUPAC elements remain 100% intact).
 */
const ORGANIC_ABBREVIATIONS_UPPER: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  Me: { C: 1, H: 3 },
  Et: { C: 2, H: 5 },
  Bu: { C: 4, H: 9 },
  Ph: { C: 6, H: 5 },
  Bn: { C: 7, H: 7 },
  Bz: { C: 7, H: 5, O: 1 },
  Boc: { C: 5, H: 9, O: 2 },
  Cbz: { C: 8, H: 7, O: 2 },
  Fmoc: { C: 15, H: 11, O: 2 },
  Tf: { C: 1, F: 3, O: 2, S: 1 },
  Piv: { C: 5, H: 9, O: 1 },
  Mes: { C: 9, H: 11 },
  Cy: { C: 6, H: 11 },
  TMS: { C: 3, H: 9, Si: 1 },
  TBS: { C: 6, H: 15, Si: 1 },
  TBDMS: { C: 6, H: 15, Si: 1 },
  TIPS: { C: 9, H: 21, Si: 1 },
  TBDPS: { C: 16, H: 19, Si: 1 },
  EtOH: { C: 2, H: 6, O: 1 },
  MeOH: { C: 1, H: 4, O: 1 },
  MeCN: { C: 2, H: 3, N: 1 },
};

const ORGANIC_PREFIX_MACROS: ReadonlyArray<
  readonly [prefix: string, counts: Readonly<Record<string, number>>]
> = [
  ['t-Bu', { C: 4, H: 9 }],
  ['n-Bu', { C: 4, H: 9 }],
  ['s-Bu', { C: 4, H: 9 }],
  ['i-Bu', { C: 4, H: 9 }],
  ['i-Pr', { C: 3, H: 7 }],
  ['n-Pr', { C: 3, H: 7 }],
  ['tBu', { C: 4, H: 9 }],
  ['nBu', { C: 4, H: 9 }],
  ['sBu', { C: 4, H: 9 }],
  ['iBu', { C: 4, H: 9 }],
  ['iPr', { C: 3, H: 7 }],
  ['nPr', { C: 3, H: 7 }],
];

const SUBSCRIPT_DIGIT_MAP: Readonly<Record<string, string>> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

const SUPERSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁺': '+',
  '⁻': '-',
};

const COMMON_SOLVATE_MOLECULES = new Set([
  'H2O',
  'D2O',
  'HCl',
  'HBr',
  'HI',
  'HF',
  'HNO3',
  'H2SO4',
  'H3PO4',
  'NH3',
  'CH3OH',
  'MeOH',
  'C2H5OH',
  'EtOH',
  'CH2Cl2',
  'CHCl3',
  'CH3CN',
  'MeCN',
  'CF3COOH',
  'CH3COOH',
  'HCOOH',
  'CH3SO3H',
  'H2C2O4',
  'C4H8O',
]);

export interface FormulaParseOptions {
  /**
   * Expand unambiguous organic group abbreviations (`Me`, `Et`, `Ph`, `Bn`, `Bu`, `tBu`, `iPr`,
   * `Boc`, `Cbz`, `Fmoc`, `Tf`, `Piv`, `TMS`, `TBS`, `TIPS`, `TBDPS`). Default: `true`.
   */
  expandOrganicAbbreviations?: boolean;
}

export interface IsotopicTerm {
  /** Display key (`"C"`, `"D"`, `"[13C]"`, etc.). */
  symbol: string;
  /** Canonical element symbol in Hill table (`"C"`, `"H"`, `"D"`, `"T"`, `"N"`, ...). */
  elementKey: string;
  /** Explicit isotope mass number if specified via `[13C]` or `D`/`T`, else `null`. */
  massNumber: number | null;
  count: number;
  monoisotopicAtomicMass: number;
  standardAtomicWeight: number;
  nominalAtomicMass: number;
}

export interface ParsedChemicalFormula {
  rawFormula: string;
  hillFormula: string;
  charge: number;
  componentCount: number;
  elementCounts: Record<string, number>;
  isotopicTerms: IsotopicTerm[];
  totalAtoms: number;
}

export type ElectronParityClassification =
  | 'closed-shell-neutral'
  | 'neutral-radical'
  | 'even-electron-ion'
  | 'odd-electron-radical-ion'
  | 'saturated-or-adduct-excess';

export interface UnsaturationDbeAnalysis {
  /**
   * Covalent Ring & Double-Bond Equivalent (DBE / IHD / RDBE):
   * `(C + Si + Ge) - (H + D + T + F + Cl + Br + I + At)/2 + (N + P + As + B)/2 + 1`.
   * Equals `C - (H + X)/2 + N/2 + 1` identically for all standard organic CHNOSX formulas.
   */
  dbe: number;
  /** Strict organic formula `C - (H + X)/2 + N/2 + 1` (`H` includes `H, D, T`; `X = F, Cl, Br, I, At`). */
  strictOrganicDbe: number;
  /** Neutral-parent equivalent DBE (`dbe + charge / 2`) for `[M+H]+` / `[M-H]-` ions. */
  chargeAdjustedNeutralDbe: number;
  carbonCount: number;
  hydrogenEquivalentCount: number;
  halogenCount: number;
  nitrogenCount: number;
  oxygenCount: number;
  sulfurCount: number;
  isIntegerDbe: boolean;
  isNonNegative: boolean;
  electronParityClassification: ElectronParityClassification;
  canContainBenzeneRing: boolean;
  maxRingsIfNoPiBonds: number;
  maxDoubleBondsIfAcyclic: number;
  maxTripleBondsIfAcyclic: number;
}

export interface NitrogenRuleAnalysis {
  nitrogenCount: number;
  nitrogenParity: 'even' | 'odd';
  nominalMass: number;
  nominalMassParity: 'even' | 'odd';
  expectedNeutralNominalParity: 'even' | 'odd';
  /** Expected nominal `m/z` of ESI protonated `[M+H]+` adduct (`nominalMass + 1`). */
  expectedProtonatedAdductNominalMz: number;
  expectedProtonatedAdductParity: 'even' | 'odd';
  /** Expected nominal `m/z` of ESI deprotonated `[M-H]-` adduct (`nominalMass - 1`). */
  expectedDeprotonatedAdductNominalMz: number;
  /** True when `nitrogenParity === nominalMassParity` (classic neutral closed-shell Nitrogen Rule). */
  obeysClassicNitrogenRule: boolean;
  /** Causes of any parity shift relative to standard neutral closed-shell valence parity. */
  parityShiftContributors: string[];
  diagnostic: string;
}

export interface ElementCompositionEntry {
  symbol: string;
  name: string;
  atomicNumber: number;
  count: number;
  standardAtomicWeight: number;
  monoisotopicAtomicMass: number;
  nominalAtomicMass: number;
  molarMassContribution: number;
  monoisotopicMassContribution: number;
  massPercent: number;
  moleFraction: number;
}

export interface FormulaDbeMassPctResult {
  rawFormula: string;
  hillFormula: string;
  charge: number;
  componentCount: number;
  totalAtoms: number;
  elementCounts: Record<string, number>;
  /** Degree of Unsaturation (`DBE / IHD`). */
  dbe: number;
  unsaturation: UnsaturationDbeAnalysis;
  /** Exact monoisotopic neutral mass sum of constituent isotopes/atoms (Da). */
  monoisotopicMass: number;
  /** Electron-rest-mass-adjusted exact mass (`monoisotopicMass - charge * m_e`, Da). */
  ionExactMass: number;
  /** Exact mass-to-charge ratio `|ionExactMass / charge|` when `charge !== 0`, else `null`. */
  mz: number | null;
  /** IUPAC standard atomic-weight molar mass (g/mol). */
  molarMass: number;
  /** Integer nominal mass based on most abundant isotopes (Da). */
  nominalMass: number;
  /** Exact mass defect `monoisotopicMass - nominalMass` (Da). */
  massDefectDa: number;
  nitrogenRule: NitrogenRuleAnalysis;
  composition: ElementCompositionEntry[];
  massPercentByElement: Record<string, number>;
  /** Ready-to-paste ACS *J. Org. Chem.* combustion elemental analysis theoretical string. */
  acsAnalCalcdText: string;
}

export interface CombustionElementCheck {
  symbol: string;
  calculatedPct: number;
  foundPct: number;
  deltaPct: number;
  absErrorPct: number;
  withinTolerance: boolean;
}

export interface CombustionVerificationResult {
  hillFormula: string;
  tolerancePct: number;
  passesPurityCriterion: boolean;
  maxAbsErrorPct: number;
  checks: CombustionElementCheck[];
  acsReportText: string;
}

export interface EmpiricalFormulaOptions {
  /** Automatically infer oxygen balance `%O = 100 - sum(inputs)` when remaining balance > 0.05%. Default: `true`. */
  inferOxygenBalance?: boolean;
  /** Optional experimental molar mass (g/mol) to scale empirical formula to true molecular formula. */
  targetMolarMass?: number;
  /** Maximum small-integer denominator tested when rationalizing mole ratios (default `8`). */
  maxMultiplierSearch?: number;
}

export interface EmpiricalFormulaResult {
  empiricalHillFormula: string;
  empiricalCounts: Record<string, number>;
  empiricalMolarMass: number;
  molecularScaleFactor: number;
  molecularHillFormula: string;
  molecularAnalysis: FormulaDbeMassPctResult;
  maxResidualMassPctError: number;
}

export function getElementReference(symbol: string): ElementReferenceData | undefined {
  return ELEMENT_MAP.get(symbol);
}

function roundClean(value: number, decimals = 10): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatCount(count: number): string {
  if (Math.abs(count - 1) < 1e-9) {
    return '';
  }
  if (Math.abs(count - Math.round(count)) < 1e-9) {
    return String(Math.round(count));
  }
  return String(roundClean(count, 6));
}

function formatChargeSuffix(charge: number): string {
  if (charge === 0) {
    return '';
  }
  const abs = Math.abs(charge);
  const sign = charge > 0 ? '+' : '-';
  return abs === 1 ? sign : `${abs}${sign}`;
}

/**
 * Formats an element-count dictionary in canonical IUPAC Hill System order:
 * - If Carbon (`C`) is present: `C`, then `H` (and `D`, `T` if present), then remaining symbols alphabetically.
 * - If Carbon (`C`) is absent: all symbols strictly alphabetically.
 */
export function formatHillFormula(
  elementCounts: Readonly<Record<string, number>>,
  charge = 0,
): string {
  const keys = Object.keys(elementCounts).filter((k) => (elementCounts[k] ?? 0) > 1e-12);
  const hasCarbon = keys.includes('C');

  const orderedKeys: string[] = [];
  if (hasCarbon) {
    orderedKeys.push('C');
    for (const hSym of ['H', 'D', 'T']) {
      if (keys.includes(hSym)) {
        orderedKeys.push(hSym);
      }
    }
    const rest = keys
      .filter((k) => k !== 'C' && k !== 'H' && k !== 'D' && k !== 'T')
      .sort((a, b) => a.localeCompare(b));
    orderedKeys.push(...rest);
  } else {
    orderedKeys.push(...keys.sort((a, b) => a.localeCompare(b)));
  }

  const core = orderedKeys.map((sym) => `${sym}${formatCount(elementCounts[sym] ?? 0)}`).join('');
  if (!charge) {
    return core;
  }
  const suffix = formatChargeSuffix(charge);
  return Math.abs(charge) > 1 ? `[${core}]${suffix}` : `${core}${suffix}`;
}

function normalizeUnicodeAndExtractCharge(rawInput: string): {
  coreFormula: string;
  charge: number;
} {
  let s = rawInput.trim();
  if (!s) {
    throw new Error('Chemical formula cannot be empty.');
  }

  // Normalize Unicode minus characters to ASCII '-'
  s = s.replace(/[−–—]/g, '-');

  // Extract trailing Unicode superscript charge block before normalizing subscripts, e.g. SO₄²⁻, NH₄⁺, [Fe(CN)₆]³⁻
  let charge = 0;
  let chargeExtracted = false;

  const trailingSupMatch = s.match(/([⁰¹²³⁴⁵⁶⁷⁸⁹]*[⁺⁻][⁰¹²³⁴⁵⁶⁷⁸⁹]*)$/);
  if (trailingSupMatch && trailingSupMatch[1]) {
    const rawSup = trailingSupMatch[1];
    const asciiSup = Array.from(rawSup)
      .map((ch) => SUPERSCRIPT_CHAR_MAP[ch] ?? ch)
      .join('');
    const sign = asciiSup.includes('+') ? 1 : -1;
    const digits = asciiSup.replace(/[+-]/g, '');
    const mag = digits ? Number.parseInt(digits, 10) : 1;
    charge = sign * mag;
    chargeExtracted = true;
    s = s.slice(0, s.length - rawSup.length).trim();
  }

  // Convert Unicode subscript digits ₀..₉ -> 0..9
  s = Array.from(s)
    .map((ch) => SUBSCRIPT_DIGIT_MAP[ch] ?? ch)
    .join('');

  if (s.match(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/)) {
    throw new Error(`Unexpected superscript character in middle of formula "${rawInput}".`);
  }

  if (!chargeExtracted) {
    // Case 1: Caret charge at end: SO4^2-, SO4^-2, NH4^+, Ca^2+
    const caretMatch = s.match(/\^\s*(?:(\d+)\s*([+-])|([+-])\s*(\d+)|([+-]+))\s*$/);
    if (caretMatch) {
      if (caretMatch[1] && caretMatch[2]) {
        charge = (caretMatch[2] === '+' ? 1 : -1) * Number.parseInt(caretMatch[1], 10);
      } else if (caretMatch[3] && caretMatch[4]) {
        charge = (caretMatch[3] === '+' ? 1 : -1) * Number.parseInt(caretMatch[4], 10);
      } else if (caretMatch[5]) {
        const signs = caretMatch[5];
        if (!/^(\++|-+)$/.test(signs)) {
          throw new Error(`Invalid charge notation in "${rawInput}".`);
        }
        charge = (signs[0] === '+' ? 1 : -1) * signs.length;
      }
      chargeExtracted = true;
      s = s.slice(0, caretMatch.index).trim();
    }
  }

  if (!chargeExtracted) {
    // Case 2: Parenthesized explicit charge at end: SO4(2-), SO4(-2), NH4(+), CH3COO(-)
    const parenChargeMatch = s.match(/\(\s*(?:(\d+)\s*([+-])|([+-])\s*(\d+)|([+-]))\s*\)\s*$/);
    if (parenChargeMatch && (parenChargeMatch.index ?? 0) > 0) {
      if (parenChargeMatch[1] && parenChargeMatch[2]) {
        charge = (parenChargeMatch[2] === '+' ? 1 : -1) * Number.parseInt(parenChargeMatch[1], 10);
      } else if (parenChargeMatch[3] && parenChargeMatch[4]) {
        charge = (parenChargeMatch[3] === '+' ? 1 : -1) * Number.parseInt(parenChargeMatch[4], 10);
      } else if (parenChargeMatch[5]) {
        charge = parenChargeMatch[5] === '+' ? 1 : -1;
      }
      chargeExtracted = true;
      s = s.slice(0, parenChargeMatch.index).trim();
    }
  }

  if (!chargeExtracted) {
    // Case 3: Charge immediately after closing square/round/curly bracket: [Fe(CN)6]3-, [Co(NH3)6]3+, [C8H11N4O2]+
    const postBracketMatch = s.match(/([)\]}])\s*(?:(\d+)([+-])|([+-])(\d+)|(\++|-+))\s*$/);
    if (postBracketMatch) {
      const bracketEndIndex = (postBracketMatch.index ?? 0) + 1;
      if (postBracketMatch[2] && postBracketMatch[3]) {
        charge = (postBracketMatch[3] === '+' ? 1 : -1) * Number.parseInt(postBracketMatch[2], 10);
      } else if (postBracketMatch[4] && postBracketMatch[5]) {
        charge = (postBracketMatch[4] === '+' ? 1 : -1) * Number.parseInt(postBracketMatch[5], 10);
      } else if (postBracketMatch[6]) {
        const signs = postBracketMatch[6];
        charge = (signs[0] === '+' ? 1 : -1) * signs.length;
      }
      chargeExtracted = true;
      s = s.slice(0, bracketEndIndex).trim();
    }
  }

  if (!chargeExtracted) {
    // Case 4: Space-separated or sign-first trailing charge: "SO4 2-", "Ca+2", "SO4-2", "Fe+3"
    const signFirstOrSpacedMatch = s.match(/(?:\s+(\d+)([+-])|([+-])(\d+))\s*$/);
    if (signFirstOrSpacedMatch && (signFirstOrSpacedMatch.index ?? 0) > 0) {
      if (signFirstOrSpacedMatch[1] && signFirstOrSpacedMatch[2]) {
        charge =
          (signFirstOrSpacedMatch[2] === '+' ? 1 : -1) *
          Number.parseInt(signFirstOrSpacedMatch[1], 10);
      } else if (signFirstOrSpacedMatch[3] && signFirstOrSpacedMatch[4]) {
        charge =
          (signFirstOrSpacedMatch[3] === '+' ? 1 : -1) *
          Number.parseInt(signFirstOrSpacedMatch[4], 10);
      }
      chargeExtracted = true;
      s = s.slice(0, signFirstOrSpacedMatch.index).trim();
    }
  }

  if (!chargeExtracted) {
    // Case 5: Bare monatomic metal cation notation "Ca2+", "Fe3+", "Mg2+", "Al3+"
    const bareMetalMatch = s.match(/^([A-Z][a-z]?)([2-8])([+-])$/);
    if (bareMetalMatch && bareMetalMatch[1] && bareMetalMatch[2] && bareMetalMatch[3]) {
      const ref = ELEMENT_MAP.get(bareMetalMatch[1]);
      if (ref && !ref.isNonMetal) {
        charge =
          (bareMetalMatch[3] === '+' ? 1 : -1) * Number.parseInt(bareMetalMatch[2], 10);
        chargeExtracted = true;
        s = bareMetalMatch[1];
      }
    }
  }

  if (!chargeExtracted) {
    // Case 6: Trailing '+', '-', '++', '--' (leaves preceding atom count untouched: NH4+, C8H11N4O2+, N3-, O2-)
    const trailingSignsMatch = s.match(/(\++|-+)\s*$/);
    if (trailingSignsMatch && trailingSignsMatch[1] && (trailingSignsMatch.index ?? 0) > 0) {
      const signs = trailingSignsMatch[1];
      charge = (signs[0] === '+' ? 1 : -1) * signs.length;
      s = s.slice(0, trailingSignsMatch.index).trim();
    }
  }

  if (!s) {
    throw new Error(`Formula "${rawInput}" contains no chemical elements.`);
  }

  return { coreFormula: s, charge };
}

/**
 * Splits top-level adduct / hydrate components separated by `·`, `•`, `⋅`, `*`, or context-aware `.`
 * while preserving decimal stoichiometry numbers (`Fe0.95O`, `0.5H2O`, `YBa2Cu3O6.9`).
 */
function splitAdductComponents(coreFormula: string): string[] {
  const components: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < coreFormula.length; i += 1) {
    const ch = coreFormula[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
    } else if (depth === 0 && (ch === '·' || ch === '•' || ch === '⋅' || ch === '*')) {
      components.push(coreFormula.slice(start, i).trim());
      start = i + 1;
    } else if (depth === 0 && ch === '.') {
      const prev = i > start ? coreFormula[i - 1] : '';
      const beforeSegment = coreFormula.slice(start, i);
      const afterSegment = coreFormula.slice(i + 1).trim();

      let isAdductDot = false;
      if (/[A-Za-z)\]}]/.test(prev ?? '')) {
        // e.g. "C10H15NO.HCl" or "[Co(NH3)6]Cl3.H2O"
        isAdductDot = true;
      } else if (/\d/.test(prev ?? '')) {
        // Check if preceding number is "0" (e.g. "Fe0.95O" or "0.5H2O") -> always decimal point
        const trailingNumMatch = beforeSegment.match(/(\d+)$/);
        const precedingInt = trailingNumMatch?.[1] ?? '';
        if (precedingInt !== '0') {
          // If after '.' is "0.5H2O" (two dots, e.g. "CuSO4.0.5H2O") or "<int><KnownSolvate>" ("CuSO4.5H2O") or starts directly with a letter ("CuSO4.H2O")
          if (/^[A-Za-z([{]/.test(afterSegment) || /^0\.\d+\s*[A-Za-z([{]/.test(afterSegment)) {
            isAdductDot = true;
          } else {
            const solvateMatch = afterSegment.match(/^(\d+)\s*([A-Za-z0-9()]+)$/);
            if (solvateMatch && solvateMatch[2] && COMMON_SOLVATE_MOLECULES.has(solvateMatch[2])) {
              isAdductDot = true;
            }
          }
        }
      }

      if (isAdductDot) {
        components.push(beforeSegment.trim());
        start = i + 1;
      }
    }
  }

  components.push(coreFormula.slice(start).trim());
  if (components.some((c) => c.length === 0)) {
    throw new Error(`Malformed hydrate/adduct separator in formula "${coreFormula}".`);
  }
  return components;
}

interface RawTermAccumulator {
  symbol: string;
  elementKey: string;
  massNumber: number | null;
  count: number;
  monoisotopicAtomicMass: number;
  standardAtomicWeight: number;
  nominalAtomicMass: number;
}

function addTermToMap(map: Map<string, RawTermAccumulator>, term: RawTermAccumulator): void {
  const existing = map.get(term.symbol);
  if (existing) {
    existing.count += term.count;
  } else {
    map.set(term.symbol, { ...term });
  }
}

function parseComponentIntoTerms(
  componentStr: string,
  expandMacros: boolean,
): Map<string, RawTermAccumulator> {
  // Remove internal whitespace
  const s = componentStr.replace(/\s+/g, '');
  let pos = 0;

  function readOptionalNumber(defaultVal: number): number {
    const slice = s.slice(pos);
    const numMatch = slice.match(/^(\d+(?:\.\d+)?)/);
    if (!numMatch || !numMatch[1]) {
      return defaultVal;
    }
    pos += numMatch[1].length;
    const val = Number.parseFloat(numMatch[1]);
    if (!Number.isFinite(val) || val <= 0) {
      throw new Error(`Stoichiometric count must be positive in "${componentStr}".`);
    }
    return val;
  }

  // Leading stoichiometric coefficient, e.g. "5H2O" or "0.5H2O"
  let leadingMultiplier = 1;
  const leadMatch = s.match(/^(\d+(?:\.\d+)?)(?=[A-Za-z([{])/);
  if (leadMatch && leadMatch[1]) {
    leadingMultiplier = Number.parseFloat(leadMatch[1]);
    if (!Number.isFinite(leadingMultiplier) || leadingMultiplier <= 0) {
      throw new Error(`Invalid leading coefficient in "${componentStr}".`);
    }
    pos = leadMatch[1].length;
  }

  function parseGroup(closingChar: string | null): Map<string, RawTermAccumulator> {
    const groupTerms = new Map<string, RawTermAccumulator>();

    while (pos < s.length) {
      const ch = s[pos];

      if (closingChar !== null && ch === closingChar) {
        pos += 1;
        return groupTerms;
      }

      if (ch === ')' || ch === ']' || ch === '}') {
        throw new Error(`Unmatched closing bracket "${ch}" in formula "${componentStr}".`);
      }

      // Check explicit isotope bracket `[13C]`, `[2H]`, `[15N]`, `[18O]` vs grouping `[Co(NH3)6]`
      if (ch === '[') {
        const isoMatch = s.slice(pos).match(/^\[(\d+)([A-Z][a-z]?)\]/);
        if (isoMatch && isoMatch[1] && isoMatch[2]) {
          const massNumber = Number.parseInt(isoMatch[1], 10);
          const baseSym = isoMatch[2];
          const ref = ELEMENT_MAP.get(baseSym);
          if (!ref || baseSym === 'D' || baseSym === 'T') {
            throw new Error(`Unknown element "${baseSym}" in isotope "[${massNumber}${baseSym}]".`);
          }
          pos += isoMatch[0].length;
          const count = readOptionalNumber(1);
          const nuclideKey = `${massNumber}${baseSym}`;
          const exactIsoMass = EXACT_NUCLIDE_MASS_DA[nuclideKey] ?? massNumber;
          addTermToMap(groupTerms, {
            symbol: `[${nuclideKey}]`,
            elementKey: baseSym,
            massNumber,
            count,
            monoisotopicAtomicMass: exactIsoMass,
            standardAtomicWeight: exactIsoMass,
            nominalAtomicMass: massNumber,
          });
          continue;
        }
      }

      if (ch === '(' || ch === '[' || ch === '{') {
        const expectedClose = ch === '(' ? ')' : ch === '[' ? ']' : '}';
        pos += 1;
        const inner = parseGroup(expectedClose);
        if (inner.size === 0) {
          throw new Error(`Empty bracket group "${ch}${expectedClose}" in formula "${componentStr}".`);
        }
        const mult = readOptionalNumber(1);
        for (const term of inner.values()) {
          addTermToMap(groupTerms, { ...term, count: term.count * mult });
        }
        continue;
      }

      // Optional lowercase-prefixed organic macros (`tBu`, `iPr`, `n-Bu`, etc.) at group boundary
      if (expandMacros) {
        let matchedPrefix = false;
        const remaining = s.slice(pos);
        for (const [prefix, macroCounts] of ORGANIC_PREFIX_MACROS) {
          if (remaining.startsWith(prefix)) {
            pos += prefix.length;
            const mult = readOptionalNumber(1);
            for (const [elSym, elCnt] of Object.entries(macroCounts)) {
              const ref = ELEMENT_MAP.get(elSym)!;
              addTermToMap(groupTerms, {
                symbol: elSym,
                elementKey: elSym,
                massNumber: elSym === 'D' ? 2 : elSym === 'T' ? 3 : null,
                count: elCnt * mult,
                monoisotopicAtomicMass: ref.monoisotopicMass,
                standardAtomicWeight: ref.standardAtomicWeight,
                nominalAtomicMass: ref.nominalMass,
              });
            }
            matchedPrefix = true;
            break;
          }
        }
        if (matchedPrefix) {
          continue;
        }
      }

      // Uppercase-starting token: check multi-letter organic abbreviations (`TMS`, `TBDPS`, `Boc`, `Ph`, `Me`, `Et`, ...) or standard IUPAC element `[A-Z][a-z]?`
      if (ch && ch >= 'A' && ch <= 'Z') {
        if (expandMacros) {
          // Check multi-uppercase macros like TBDPS, TBDMS, TIPS, TMS, Fmoc, EtOH, MeOH, MeCN first (longest-first)
          const remaining = s.slice(pos);
          const macroKeys = Object.keys(ORGANIC_ABBREVIATIONS_UPPER).sort(
            (a, b) => b.length - a.length,
          );
          let matchedMacro: string | null = null;
          for (const key of macroKeys) {
            if (remaining.startsWith(key)) {
              // Ensure we don't split a longer lowercase tail like "Mes" into "Me" + "s"
              const nextChar = remaining[key.length];
              if (nextChar && nextChar >= 'a' && nextChar <= 'z') {
                continue;
              }
              matchedMacro = key;
              break;
            }
          }

          if (matchedMacro) {
            pos += matchedMacro.length;
            const mult = readOptionalNumber(1);
            const macroCounts = ORGANIC_ABBREVIATIONS_UPPER[matchedMacro]!;
            for (const [elSym, elCnt] of Object.entries(macroCounts)) {
              const ref = ELEMENT_MAP.get(elSym)!;
              addTermToMap(groupTerms, {
                symbol: elSym,
                elementKey: elSym,
                massNumber: null,
                count: elCnt * mult,
                monoisotopicAtomicMass: ref.monoisotopicMass,
                standardAtomicWeight: ref.standardAtomicWeight,
                nominalAtomicMass: ref.nominalMass,
              });
            }
            continue;
          }
        }

        // Standard IUPAC element token: `[A-Z][a-z]*`
        const symMatch = s.slice(pos).match(/^([A-Z][a-z]*)/);
        const token = symMatch?.[1] ?? '';
        const ref = ELEMENT_MAP.get(token);
        if (!ref) {
          throw new Error(`Unknown chemical element symbol "${token}" in formula "${componentStr}".`);
        }
        pos += token.length;
        const count = readOptionalNumber(1);
        addTermToMap(groupTerms, {
          symbol: token,
          elementKey: token,
          massNumber: token === 'D' ? 2 : token === 'T' ? 3 : null,
          count,
          monoisotopicAtomicMass: ref.monoisotopicMass,
          standardAtomicWeight: ref.standardAtomicWeight,
          nominalAtomicMass: ref.nominalMass,
        });
        continue;
      }

      throw new Error(
        `Unexpected character "${ch}" at position ${pos} in formula "${componentStr}".`,
      );
    }

    if (closingChar !== null) {
      throw new Error(
        `Unclosed bracket expecting "${closingChar}" in formula "${componentStr}".`,
      );
    }

    return groupTerms;
  }

  const parsed = parseGroup(null);
  if (parsed.size === 0) {
    throw new Error(`No elements parsed from component "${componentStr}".`);
  }

  if (leadingMultiplier !== 1) {
    for (const term of parsed.values()) {
      term.count *= leadingMultiplier;
    }
  }
  return parsed;
}

/**
 * Parses an arbitrary chemical formula into canonical element counts, isotopic terms, formal charge,
 * and Hill System formula string.
 */
export function parseChemicalFormula(
  formula: string,
  options?: FormulaParseOptions,
): ParsedChemicalFormula {
  const expandMacros = options?.expandOrganicAbbreviations ?? true;
  const { coreFormula, charge } = normalizeUnicodeAndExtractCharge(formula);
  const components = splitAdductComponents(coreFormula);

  const combinedTerms = new Map<string, RawTermAccumulator>();
  for (const comp of components) {
    const compTerms = parseComponentIntoTerms(comp, expandMacros);
    for (const term of compTerms.values()) {
      addTermToMap(combinedTerms, term);
    }
  }

  const rawElementCounts: Record<string, number> = {};
  const isotopicTerms: IsotopicTerm[] = [];
  let totalAtoms = 0;

  for (const term of combinedTerms.values()) {
    const cleanCount = roundClean(term.count, 8);
    rawElementCounts[term.elementKey] = roundClean(
      (rawElementCounts[term.elementKey] ?? 0) + cleanCount,
      8,
    );
    totalAtoms += cleanCount;
    isotopicTerms.push({
      symbol: term.symbol,
      elementKey: term.elementKey,
      massNumber: term.massNumber,
      count: cleanCount,
      monoisotopicAtomicMass: term.monoisotopicAtomicMass,
      standardAtomicWeight: term.standardAtomicWeight,
      nominalAtomicMass: term.nominalAtomicMass,
    });
  }

  const hillFormula = formatHillFormula(rawElementCounts, charge);

  // Order elementCounts keys in Hill System order
  const hillOrderedCounts: Record<string, number> = {};
  const keys = Object.keys(rawElementCounts);
  const hasC = keys.includes('C');
  const orderedKeys = hasC
    ? [
        'C',
        ...['H', 'D', 'T'].filter((k) => keys.includes(k)),
        ...keys
          .filter((k) => k !== 'C' && k !== 'H' && k !== 'D' && k !== 'T')
          .sort((a, b) => a.localeCompare(b)),
      ]
    : keys.sort((a, b) => a.localeCompare(b));

  for (const k of orderedKeys) {
    hillOrderedCounts[k] = rawElementCounts[k]!;
  }

  return {
    rawFormula: formula.trim(),
    hillFormula,
    charge,
    componentCount: components.length,
    elementCounts: hillOrderedCounts,
    isotopicTerms,
    totalAtoms: roundClean(totalAtoms, 8),
  };
}

/**
 * Computes Degree of Unsaturation (`DBE / IHD`) and structural/electronic diagnostics from element counts.
 *
 * Implements both:
 * - `strictOrganicDbe = C - (H + X)/2 + N/2 + 1` (`H` includes `H, D, T`; `X = F, Cl, Br, I, At`)
 * - `dbe = (C + Si + Ge) - (H + D + T + X)/2 + (N + P + As + B)/2 + 1` (identical for all CHNOSX compounds,
 *   while remaining chemically exact for organosilicon/organophosphorus/organoboron compounds).
 */
export function computeDbeFromCounts(
  elementCounts: Readonly<Record<string, number>>,
  charge = 0,
): UnsaturationDbeAnalysis {
  const c = elementCounts.C ?? 0;
  const si = elementCounts.Si ?? 0;
  const ge = elementCounts.Ge ?? 0;

  const hEquiv = (elementCounts.H ?? 0) + (elementCounts.D ?? 0) + (elementCounts.T ?? 0);
  const halogens =
    (elementCounts.F ?? 0) +
    (elementCounts.Cl ?? 0) +
    (elementCounts.Br ?? 0) +
    (elementCounts.I ?? 0) +
    (elementCounts.At ?? 0);

  const n = elementCounts.N ?? 0;
  const p = elementCounts.P ?? 0;
  const asCount = elementCounts.As ?? 0;
  const b = elementCounts.B ?? 0;

  const o = elementCounts.O ?? 0;
  const s = elementCounts.S ?? 0;

  const strictOrganicDbe = roundClean(c - (hEquiv + halogens) / 2 + n / 2 + 1, 6);
  const dbe = roundClean(
    c + si + ge - (hEquiv + halogens) / 2 + (n + p + asCount + b) / 2 + 1,
    6,
  );
  const chargeAdjustedNeutralDbe = roundClean(dbe + charge / 2, 6);

  const isIntegerDbe = Math.abs(dbe - Math.round(dbe)) < 1e-9;
  const isHalfIntegerDbe = Math.abs(Math.abs(dbe % 1) - 0.5) < 1e-9;
  const isNonNegative = dbe >= -1e-9;

  let electronParityClassification: ElectronParityClassification;
  if (charge === 0) {
    if (dbe < -1e-9) {
      electronParityClassification = 'saturated-or-adduct-excess';
    } else if (isHalfIntegerDbe) {
      electronParityClassification = 'neutral-radical';
    } else {
      electronParityClassification = 'closed-shell-neutral';
    }
  } else if (isHalfIntegerDbe) {
    electronParityClassification = 'even-electron-ion';
  } else {
    electronParityClassification = 'odd-electron-radical-ion';
  }

  const nonNegFloor = dbe >= 0 ? Math.floor(dbe + 1e-9) : 0;

  return {
    dbe,
    strictOrganicDbe,
    chargeAdjustedNeutralDbe,
    carbonCount: c,
    hydrogenEquivalentCount: hEquiv,
    halogenCount: halogens,
    nitrogenCount: n,
    oxygenCount: o,
    sulfurCount: s,
    isIntegerDbe,
    isNonNegative,
    electronParityClassification,
    canContainBenzeneRing: dbe >= 4 - 1e-9 && c >= 6 - 1e-9,
    maxRingsIfNoPiBonds: nonNegFloor,
    maxDoubleBondsIfAcyclic: nonNegFloor,
    maxTripleBondsIfAcyclic: Math.floor(nonNegFloor / 2),
  };
}

/**
 * Full formula analyzer computing DBE/IHD, monoisotopic exact mass, IUPAC molar mass,
 * Nitrogen-Rule nominal mass parity, elemental `%C, %H, %N, %O, ...` mass percentages,
 * and ACS `Anal. Calcd` combustion microanalysis text.
 */
export function analyzeFormulaDbeMassPct(
  formula: string,
  options?: FormulaParseOptions,
): FormulaDbeMassPctResult {
  const parsed = parseChemicalFormula(formula, options);
  const unsaturation = computeDbeFromCounts(parsed.elementCounts, parsed.charge);

  let monoisotopicMass = 0;
  let molarMass = 0;
  let nominalMassFloat = 0;

  // Group isotopic terms by Hill elementKey for composition table
  const byElement = new Map<
    string,
    {
      count: number;
      molarContrib: number;
      monoContrib: number;
      nominalWeighted: number;
    }
  >();

  const parityShiftContributors: string[] = [];

  for (const term of parsed.isotopicTerms) {
    const monoContrib = term.count * term.monoisotopicAtomicMass;
    const molarContrib = term.count * term.standardAtomicWeight;
    const nomContrib = term.count * term.nominalAtomicMass;

    monoisotopicMass += monoContrib;
    molarMass += molarContrib;
    nominalMassFloat += nomContrib;

    const bucket = byElement.get(term.elementKey);
    if (bucket) {
      bucket.count += term.count;
      bucket.molarContrib += molarContrib;
      bucket.monoContrib += monoContrib;
      bucket.nominalWeighted += nomContrib;
    } else {
      byElement.set(term.elementKey, {
        count: term.count,
        molarContrib,
        monoContrib,
        nominalWeighted: nomContrib,
      });
    }

    // Track non-standard isotope parity shifts when present in an odd integer count (net parity flip mod 2)
    const roundedTermCount = Math.round(term.count);
    const hasOddTermCount = Math.abs(roundedTermCount) % 2 === 1;
    if (term.symbol === 'D' && hasOddTermCount) {
      parityShiftContributors.push(`D x${roundedTermCount} (2H: even mass 2, odd valence 1)`);
    } else if (term.massNumber !== null && term.symbol !== 'T' && hasOddTermCount) {
      const baseRef = ELEMENT_MAP.get(term.elementKey);
      if (baseRef && term.massNumber % 2 !== baseRef.nominalMass % 2) {
        parityShiftContributors.push(
          `${term.symbol} x${roundedTermCount} (isotope mass parity differs from ${baseRef.nominalMass}${term.elementKey})`,
        );
      }
    } else if (hasOddTermCount) {
      const ref = ELEMENT_MAP.get(term.elementKey);
      if (ref && ref.symbol !== 'N' && ref.dbeValence === null && ref.nominalMass % 2 !== 0) {
        parityShiftContributors.push(
          `${ref.symbol} x${roundedTermCount} (metal/element with odd nominal mass ${ref.nominalMass})`,
        );
      } else if (ref && ref.symbol === 'Be') {
        parityShiftContributors.push(`Be x${roundedTermCount} (odd nominal mass 9, even valence 2)`);
      }
    }
  }

  const rawMonoisotopicMass = monoisotopicMass;
  const rawMolarMass = molarMass;
  const nominalMass = Math.round(nominalMassFloat);
  const rawIonExactMass = rawMonoisotopicMass - parsed.charge * ELECTRON_MASS_DA;

  monoisotopicMass = roundClean(rawMonoisotopicMass, 10);
  molarMass = roundClean(rawMolarMass, 8);
  const massDefectDa = roundClean(rawMonoisotopicMass - nominalMass, 10);
  const ionExactMass = roundClean(rawIonExactMass, 10);
  const mz =
    parsed.charge !== 0 ? roundClean(rawIonExactMass / Math.abs(parsed.charge), 10) : null;

  // Nitrogen Rule Evaluation
  const nCountRounded = Math.round(parsed.elementCounts.N ?? 0);
  const nitrogenParity: 'even' | 'odd' = Math.abs(nCountRounded) % 2 === 0 ? 'even' : 'odd';
  const nominalMassParity: 'even' | 'odd' = Math.abs(nominalMass) % 2 === 0 ? 'even' : 'odd';
  const expectedProtonatedAdductNominalMz = nominalMass + 1;
  const expectedProtonatedAdductParity: 'even' | 'odd' =
    Math.abs(expectedProtonatedAdductNominalMz) % 2 === 0 ? 'even' : 'odd';
  const expectedDeprotonatedAdductNominalMz = nominalMass - 1;
  const obeysClassicNitrogenRule = nitrogenParity === nominalMassParity;

  if (parsed.charge !== 0) {
    parityShiftContributors.push(`formal charge (${formatChargeSuffix(parsed.charge)})`);
  }
  if (unsaturation.electronParityClassification === 'neutral-radical') {
    parityShiftContributors.push('odd-electron neutral radical (half-integer DBE)');
  }

  let diagnostic: string;
  if (obeysClassicNitrogenRule) {
    diagnostic = `Obeys classic Nitrogen Rule: ${nitrogenParity} N count (${nCountRounded}) matches ${nominalMassParity} nominal mass (${nominalMass} Da); [M+H]+ nominal m/z = ${expectedProtonatedAdductNominalMz} (${expectedProtonatedAdductParity}).`;
  } else if (parityShiftContributors.length > 0) {
    diagnostic = `Deviates from classic neutral Nitrogen Rule (${nitrogenParity} N = ${nCountRounded} vs ${nominalMassParity} nominal mass = ${nominalMass} Da) due to: ${parityShiftContributors.join(', ')}.`;
  } else {
    diagnostic = `Deviates from classic neutral Nitrogen Rule (${nitrogenParity} N = ${nCountRounded} vs ${nominalMassParity} nominal mass = ${nominalMass} Da).`;
  }

  const nitrogenRule: NitrogenRuleAnalysis = {
    nitrogenCount: nCountRounded,
    nitrogenParity,
    nominalMass,
    nominalMassParity,
    expectedNeutralNominalParity: nitrogenParity,
    expectedProtonatedAdductNominalMz,
    expectedProtonatedAdductParity,
    expectedDeprotonatedAdductNominalMz,
    obeysClassicNitrogenRule,
    parityShiftContributors,
    diagnostic,
  };

  // Elemental Mass-% Composition in Hill System order
  const composition: ElementCompositionEntry[] = [];
  const massPercentByElement: Record<string, number> = {};

  for (const sym of Object.keys(parsed.elementCounts)) {
    const bucket = byElement.get(sym)!;
    const ref = ELEMENT_MAP.get(sym)!;
    const massPercent = molarMass > 0 ? roundClean((bucket.molarContrib / molarMass) * 100, 6) : 0;
    const moleFraction =
      parsed.totalAtoms > 0 ? roundClean(bucket.count / parsed.totalAtoms, 8) : 0;

    massPercentByElement[sym] = massPercent;
    composition.push({
      symbol: sym,
      name: ref.name,
      atomicNumber: ref.atomicNumber,
      count: bucket.count,
      standardAtomicWeight: roundClean(bucket.molarContrib / bucket.count, 8),
      monoisotopicAtomicMass: roundClean(bucket.monoContrib / bucket.count, 9),
      nominalAtomicMass: Math.round(bucket.nominalWeighted / bucket.count),
      molarMassContribution: roundClean(bucket.molarContrib, 8),
      monoisotopicMassContribution: roundClean(bucket.monoContrib, 9),
      massPercent,
      moleFraction,
    });
  }

  const acsSegments = composition.map((entry) => `${entry.symbol}, ${entry.massPercent.toFixed(2)}`);
  const acsAnalCalcdText = `Anal. Calcd for ${parsed.hillFormula}: ${acsSegments.join('; ')}.`;

  return {
    rawFormula: parsed.rawFormula,
    hillFormula: parsed.hillFormula,
    charge: parsed.charge,
    componentCount: parsed.componentCount,
    totalAtoms: parsed.totalAtoms,
    elementCounts: parsed.elementCounts,
    dbe: unsaturation.dbe,
    unsaturation,
    monoisotopicMass,
    ionExactMass,
    mz,
    molarMass,
    nominalMass,
    massDefectDa,
    nitrogenRule,
    composition,
    massPercentByElement,
    acsAnalCalcdText,
  };
}

/**
 * Audits experimental CHN / CHNS combustion microanalysis values against theoretical elemental mass-%
 * using the standard ACS / RSC `±0.40%` absolute purity tolerance.
 */
export function verifyCombustionAnalysis(
  formula: string,
  measuredMassPercent: Readonly<Record<string, number>>,
  tolerancePct = 0.4,
  options?: FormulaParseOptions,
): CombustionVerificationResult {
  if (!Number.isFinite(tolerancePct) || tolerancePct <= 0) {
    throw new Error('Combustion tolerancePct must be a positive number.');
  }
  const analysis = analyzeFormulaDbeMassPct(formula, options);
  const measuredEntries = Object.entries(measuredMassPercent);
  if (measuredEntries.length === 0) {
    throw new Error('measuredMassPercent must provide at least one element (e.g. { C, H, N }).');
  }

  const checks: CombustionElementCheck[] = [];
  let maxAbsErrorPct = 0;
  let passesPurityCriterion = true;

  // Preserve Hill ordering for measured elements
  const orderedMeasuredSymbols = Object.keys(analysis.elementCounts).filter(
    (sym) => measuredMassPercent[sym] !== undefined,
  );
  for (const sym of Object.keys(measuredMassPercent)) {
    if (!orderedMeasuredSymbols.includes(sym)) {
      orderedMeasuredSymbols.push(sym);
    }
  }

  for (const sym of orderedMeasuredSymbols) {
    const foundPct = measuredMassPercent[sym]!;
    const calculatedPct = analysis.massPercentByElement[sym] ?? 0;
    const deltaPct = roundClean(foundPct - calculatedPct, 4);
    const absErrorPct = Math.abs(deltaPct);
    const withinTolerance = absErrorPct <= tolerancePct + 1e-9;

    if (absErrorPct > maxAbsErrorPct) {
      maxAbsErrorPct = absErrorPct;
    }
    if (!withinTolerance) {
      passesPurityCriterion = false;
    }

    checks.push({
      symbol: sym,
      calculatedPct,
      foundPct,
      deltaPct,
      absErrorPct,
      withinTolerance,
    });
  }

  const calcdPart = checks.map((c) => `${c.symbol}, ${c.calculatedPct.toFixed(2)}`).join('; ');
  const foundPart = checks.map((c) => `${c.symbol}, ${c.foundPct.toFixed(2)}`).join('; ');
  const acsReportText = `Anal. Calcd for ${analysis.hillFormula}: ${calcdPart}. Found: ${foundPart}.`;

  return {
    hillFormula: analysis.hillFormula,
    tolerancePct,
    passesPurityCriterion,
    maxAbsErrorPct: roundClean(maxAbsErrorPct, 4),
    checks,
    acsReportText,
  };
}

/**
 * Derives the empirical (and optional molecular) chemical formula from elemental mass-% composition
 * (`%C, %H, %N, ...`), automatically inferring oxygen balance `%O = 100 - sum` when applicable.
 */
export function deriveEmpiricalFormulaFromMassPct(
  massPercentInput: Readonly<Record<string, number>>,
  options?: EmpiricalFormulaOptions,
): EmpiricalFormulaResult {
  const inferOxygen = options?.inferOxygenBalance ?? true;
  const maxMult = options?.maxMultiplierSearch ?? 12;

  const workingPct: Record<string, number> = {};
  let sumPct = 0;

  for (const [sym, pct] of Object.entries(massPercentInput)) {
    const ref = ELEMENT_MAP.get(sym);
    if (!ref) {
      throw new Error(`Unknown element symbol "${sym}" in massPercentInput.`);
    }
    if (!Number.isFinite(pct) || pct < 0) {
      throw new Error(`Element mass percent for "${sym}" must be non-negative.`);
    }
    if (pct > 0) {
      workingPct[sym] = pct;
      sumPct += pct;
    }
  }

  if (Object.keys(workingPct).length === 0) {
    throw new Error('At least one positive elemental mass percentage is required.');
  }
  if (sumPct > 101.5) {
    throw new Error(`Elemental mass percentages sum to ${sumPct.toFixed(2)}% (> 100%).`);
  }

  if (inferOxygen && workingPct.O === undefined && 100 - sumPct > 0.05) {
    workingPct.O = roundClean(100 - sumPct, 6);
  }

  // Convert mass-% to molar amounts per 100 g sample
  const rawMoles: Record<string, number> = {};
  let minMoles = Number.POSITIVE_INFINITY;
  for (const [sym, pct] of Object.entries(workingPct)) {
    const ref = ELEMENT_MAP.get(sym)!;
    const moles = pct / ref.standardAtomicWeight;
    rawMoles[sym] = moles;
    if (moles < minMoles) {
      minMoles = moles;
    }
  }

  const normalizedRatios: Record<string, number> = {};
  for (const [sym, moles] of Object.entries(rawMoles)) {
    normalizedRatios[sym] = moles / minMoles;
  }

  // Search smallest integer multiplier k in 1..maxMult minimizing max deviation from integers
  let bestK = 1;
  let bestMaxErr = Number.POSITIVE_INFINITY;
  for (let k = 1; k <= maxMult; k += 1) {
    let maxIntDeviation = 0;
    for (const ratio of Object.values(normalizedRatios)) {
      const scaled = ratio * k;
      const dev = Math.abs(scaled - Math.round(scaled));
      if (dev > maxIntDeviation) {
        maxIntDeviation = dev;
      }
    }
    if (maxIntDeviation < 0.06) {
      bestK = k;
      bestMaxErr = maxIntDeviation;
      break;
    }
    if (maxIntDeviation < bestMaxErr) {
      bestMaxErr = maxIntDeviation;
      bestK = k;
    }
  }

  // Divide by GCD of rounded integer counts
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const empiricalRaw: Record<string, number> = {};
  let commonDivisor = 0;
  for (const [sym, ratio] of Object.entries(normalizedRatios)) {
    const intCount = Math.max(1, Math.round(ratio * bestK));
    empiricalRaw[sym] = intCount;
    commonDivisor = commonDivisor === 0 ? intCount : gcd(commonDivisor, intCount);
  }
  for (const sym of Object.keys(empiricalRaw)) {
    empiricalRaw[sym] = Math.round(empiricalRaw[sym]! / commonDivisor);
  }

  const empiricalHillFormula = formatHillFormula(empiricalRaw, 0);
  const empiricalAnalysis = analyzeFormulaDbeMassPct(empiricalHillFormula, {
    expandOrganicAbbreviations: false,
  });

  let molecularScaleFactor = 1;
  if (options?.targetMolarMass !== undefined) {
    if (!Number.isFinite(options.targetMolarMass) || options.targetMolarMass <= 0) {
      throw new Error('targetMolarMass must be a positive number.');
    }
    molecularScaleFactor = Math.max(
      1,
      Math.round(options.targetMolarMass / empiricalAnalysis.molarMass),
    );
  }

  const molecularCounts: Record<string, number> = {};
  for (const [sym, cnt] of Object.entries(empiricalAnalysis.elementCounts)) {
    molecularCounts[sym] = cnt * molecularScaleFactor;
  }
  const molecularHillFormula = formatHillFormula(molecularCounts, 0);
  const molecularAnalysis = analyzeFormulaDbeMassPct(molecularHillFormula, {
    expandOrganicAbbreviations: false,
  });

  // Compute maximum residual mass-% discrepancy against normalized input
  const totalInputPct = Object.values(workingPct).reduce((acc, v) => acc + v, 0);
  let maxResidualMassPctError = 0;
  for (const [sym, pct] of Object.entries(workingPct)) {
    const normalizedInputPct = (pct / totalInputPct) * 100;
    const calcPct = molecularAnalysis.massPercentByElement[sym] ?? 0;
    const err = Math.abs(normalizedInputPct - calcPct);
    if (err > maxResidualMassPctError) {
      maxResidualMassPctError = err;
    }
  }

  return {
    empiricalHillFormula,
    empiricalCounts: empiricalAnalysis.elementCounts,
    empiricalMolarMass: empiricalAnalysis.molarMass,
    molecularScaleFactor,
    molecularHillFormula,
    molecularAnalysis,
    maxResidualMassPctError: roundClean(maxResidualMassPctError, 4),
  };
}
