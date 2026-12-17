/**
 * Scientific Unit & Exact SI Dimensional Vector Normalizer
 *
 * Provides deterministic SI dimensional analysis over the 6-component vector
 * `[M, L, T, Theta, N, I]` (mass, length, time, thermodynamic temperature,
 * amount of substance, electric current) together with high-precision CODATA /
 * 2019-SI unit conversion across quantum/chemical energy (`kJ/mol`, `kcal/mol`,
 * `eV`, `cm-1`, `Ha`), pressure (`Pa`, `kPa`, `MPa`, `bar`, `atm`, `Torr`, `psi`),
 * molar concentration (`M`, `mM`, `uM`, `mol/m3`), and compound SI expressions.
 */

/**
 * Exact 6-element SI base dimension exponent vector:
 * `[M (kg), L (m), T (s), Theta (K), N (mol), I (A)]`.
 */
export type DimensionVector = readonly [
  M: number,
  L: number,
  T: number,
  Theta: number,
  N: number,
  I: number,
];

export const SI_DIMENSION_SYMBOLS = ["M", "L", "T", "Theta", "N", "I"] as const;
export const SI_BASE_UNIT_SYMBOLS = ["kg", "m", "s", "K", "mol", "A"] as const;

export const DIMENSIONLESS_VECTOR: DimensionVector = [0, 0, 0, 0, 0, 0];

/**
 * Exact 2019 SI defining constants and NIST CODATA recommended values.
 */
export const CODATA_CONSTANTS = {
  /** Planck constant h in J*s (exact, 2019 SI) */
  PLANCK_H_J_S: 6.62607015e-34,
  /** Speed of light in vacuum c in m/s (exact, SI) */
  SPEED_OF_LIGHT_M_S: 299792458,
  /** Elementary charge e in C (exact, 2019 SI) */
  ELEMENTARY_CHARGE_C: 1.602176634e-19,
  /** Avogadro constant N_A in mol^-1 (exact, 2019 SI) */
  AVOGADRO_NA_PER_MOL: 6.02214076e23,
  /** Boltzmann constant k_B in J/K (exact, 2019 SI) */
  BOLTZMANN_KB_J_PER_K: 1.380649e-23,
  /** Hartree atomic energy E_h in J (NIST CODATA 2018/2022) */
  HARTREE_EH_J: 4.3597447222071e-18,
  /** Thermochemical calorie in J (exact, IUPAC/NIST) */
  THERMOCHEMICAL_CAL_J: 4.184,
  /** Standard acceleration of gravity g_n in m/s^2 (exact, 3rd CGPM) */
  STANDARD_GRAVITY_M_S2: 9.80665,
  /** International avoirdupois pound in kg (exact, 1959) */
  AVOIRDUPOIS_POUND_KG: 0.45359237,
  /** International inch in m (exact, 1959) */
  INTERNATIONAL_INCH_M: 0.0254,
} as const;

export type ScientificUnitDomain =
  | "energy"
  | "molar_energy"
  | "wavenumber"
  | "pressure"
  | "concentration"
  | "mass"
  | "length"
  | "volume"
  | "time"
  | "frequency"
  | "temperature"
  | "amount"
  | "electromagnetic"
  | "mechanical"
  | "compound";

export type PhysicalConstantBridge =
  | "exact_si"
  | "avogadro_constant"
  | "planck_speed_of_light"
  | "planck_c_avogadro"
  | "none";

export interface UnitDefinition {
  readonly canonicalSymbol: string;
  readonly domain: ScientificUnitDomain;
  readonly dimension: DimensionVector;
  /** Multiplicative scale factor mapping 1 unit to coherent SI base units. */
  readonly toSiFactor: number;
  /** Optional additive offset in coherent SI base units (kelvin for degC/degF). */
  readonly toSiOffset?: number;
}

export interface CompatibilityCheckOptions {
  /**
   * When true, only units with identical 6-component SI vectors `[M,L,T,Theta,N,I]`
   * are considered compatible (disables quantum/spectroscopic/molar energy bridges).
   * Defaults to `false`.
   */
  readonly strictSiOnly?: boolean;
}

export interface DimensionalCompatibilityResult {
  readonly fromUnit: string;
  readonly toUnit: string;
  readonly canonicalFromUnit: string;
  readonly canonicalToUnit: string;
  readonly fromDimension: DimensionVector;
  readonly toDimension: DimensionVector;
  readonly differenceVector: DimensionVector;
  /** True iff all 6 SI exponents `[M, L, T, Theta, N, I]` match identically. */
  readonly exactSiMatch: boolean;
  /** True if convertible under the active options (exact SI or physical constant bridge). */
  readonly compatible: boolean;
  readonly bridge: PhysicalConstantBridge;
  readonly explanation: string;
}

export interface ConvertScientificUnitOptions {
  /**
   * Disallow bridging between single-particle energy (`eV`, `Ha`), molar energy
   * (`kJ/mol`, `kcal/mol`), and spectroscopic wavenumber (`cm-1`) via `N_A` and `h*c`.
   * Defaults to `false`.
   */
  readonly strictSiOnly?: boolean;
}

export interface UnitConversionDetail {
  readonly inputValue: number;
  readonly convertedValue: number;
  readonly fromUnit: string;
  readonly toUnit: string;
  readonly canonicalFromUnit: string;
  readonly canonicalToUnit: string;
  readonly fromDimension: DimensionVector;
  readonly toDimension: DimensionVector;
  readonly exactSiMatch: boolean;
  readonly bridge: PhysicalConstantBridge;
  /** Effective multiplicative factor (undefined only for affine temperature offsets). */
  readonly effectiveFactor: number | null;
}

export interface NormalizedSiQuantity {
  readonly inputValue: number;
  readonly inputUnit: string;
  readonly canonicalUnit: string;
  readonly siValue: number;
  readonly siUnitExpression: string;
  readonly dimension: DimensionVector;
}

export class DimensionalMismatchError extends Error {
  public readonly fromUnit: string;
  public readonly toUnit: string;
  public readonly fromDimension: DimensionVector;
  public readonly toDimension: DimensionVector;

  constructor(
    fromUnit: string,
    toUnit: string,
    fromDimension: DimensionVector,
    toDimension: DimensionVector,
    reason?: string,
  ) {
    const detail = reason ? ` (${reason})` : "";
    super(
      `Incompatible dimensions between "${fromUnit}" [${fromDimension.join(", ")}] ` +
        `and "${toUnit}" [${toDimension.join(", ")}]${detail}.`,
    );
    this.name = "DimensionalMismatchError";
    this.fromUnit = fromUnit;
    this.toUnit = toUnit;
    this.fromDimension = fromDimension;
    this.toDimension = toDimension;
  }
}

const PSI_TO_PA =
  (CODATA_CONSTANTS.AVOIRDUPOIS_POUND_KG * CODATA_CONSTANTS.STANDARD_GRAVITY_M_S2) /
  (CODATA_CONSTANTS.INTERNATIONAL_INCH_M * CODATA_CONSTANTS.INTERNATIONAL_INCH_M);

const TORR_TO_PA = 101325 / 760;
const MMHG_TO_PA = 13.5951 * CODATA_CONSTANTS.STANDARD_GRAVITY_M_S2;
const HC_J_M = CODATA_CONSTANTS.PLANCK_H_J_S * CODATA_CONSTANTS.SPEED_OF_LIGHT_M_S;

const ENERGY_DIM: DimensionVector = [1, 2, -2, 0, 0, 0];
const MOLAR_ENERGY_DIM: DimensionVector = [1, 2, -2, 0, -1, 0];
const WAVENUMBER_DIM: DimensionVector = [0, -1, 0, 0, 0, 0];
const PRESSURE_DIM: DimensionVector = [1, -1, -2, 0, 0, 0];
const CONCENTRATION_DIM: DimensionVector = [0, -3, 0, 0, 1, 0];

const CANONICAL_UNITS: readonly UnitDefinition[] = [
  // Energy (particle / total) [1, 2, -2, 0, 0, 0]
  { canonicalSymbol: "J", domain: "energy", dimension: ENERGY_DIM, toSiFactor: 1 },
  { canonicalSymbol: "kJ", domain: "energy", dimension: ENERGY_DIM, toSiFactor: 1e3 },
  { canonicalSymbol: "MJ", domain: "energy", dimension: ENERGY_DIM, toSiFactor: 1e6 },
  { canonicalSymbol: "mJ", domain: "energy", dimension: ENERGY_DIM, toSiFactor: 1e-3 },
  {
    canonicalSymbol: "cal",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: CODATA_CONSTANTS.THERMOCHEMICAL_CAL_J,
  },
  {
    canonicalSymbol: "kcal",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: 1e3 * CODATA_CONSTANTS.THERMOCHEMICAL_CAL_J,
  },
  {
    canonicalSymbol: "eV",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: CODATA_CONSTANTS.ELEMENTARY_CHARGE_C,
  },
  {
    canonicalSymbol: "meV",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: 1e-3 * CODATA_CONSTANTS.ELEMENTARY_CHARGE_C,
  },
  {
    canonicalSymbol: "keV",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: 1e3 * CODATA_CONSTANTS.ELEMENTARY_CHARGE_C,
  },
  {
    canonicalSymbol: "Ha",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: CODATA_CONSTANTS.HARTREE_EH_J,
  },
  {
    canonicalSymbol: "mHa",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: 1e-3 * CODATA_CONSTANTS.HARTREE_EH_J,
  },
  {
    canonicalSymbol: "Ry",
    domain: "energy",
    dimension: ENERGY_DIM,
    toSiFactor: 0.5 * CODATA_CONSTANTS.HARTREE_EH_J,
  },
  { canonicalSymbol: "erg", domain: "energy", dimension: ENERGY_DIM, toSiFactor: 1e-7 },

  // Molar energy [1, 2, -2, 0, -1, 0]
  { canonicalSymbol: "J/mol", domain: "molar_energy", dimension: MOLAR_ENERGY_DIM, toSiFactor: 1 },
  {
    canonicalSymbol: "kJ/mol",
    domain: "molar_energy",
    dimension: MOLAR_ENERGY_DIM,
    toSiFactor: 1e3,
  },
  {
    canonicalSymbol: "cal/mol",
    domain: "molar_energy",
    dimension: MOLAR_ENERGY_DIM,
    toSiFactor: CODATA_CONSTANTS.THERMOCHEMICAL_CAL_J,
  },
  {
    canonicalSymbol: "kcal/mol",
    domain: "molar_energy",
    dimension: MOLAR_ENERGY_DIM,
    toSiFactor: 1e3 * CODATA_CONSTANTS.THERMOCHEMICAL_CAL_J,
  },

  // Spectroscopic wavenumber [0, -1, 0, 0, 0, 0]
  { canonicalSymbol: "m-1", domain: "wavenumber", dimension: WAVENUMBER_DIM, toSiFactor: 1 },
  { canonicalSymbol: "cm-1", domain: "wavenumber", dimension: WAVENUMBER_DIM, toSiFactor: 100 },

  // Pressure [1, -1, -2, 0, 0, 0]
  { canonicalSymbol: "Pa", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1 },
  { canonicalSymbol: "mPa", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e-3 },
  { canonicalSymbol: "hPa", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e2 },
  { canonicalSymbol: "kPa", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e3 },
  { canonicalSymbol: "MPa", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e6 },
  { canonicalSymbol: "GPa", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e9 },
  { canonicalSymbol: "bar", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e5 },
  { canonicalSymbol: "mbar", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 1e2 },
  { canonicalSymbol: "atm", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: 101325 },
  { canonicalSymbol: "Torr", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: TORR_TO_PA },
  { canonicalSymbol: "mmHg", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: MMHG_TO_PA },
  { canonicalSymbol: "psi", domain: "pressure", dimension: PRESSURE_DIM, toSiFactor: PSI_TO_PA },

  // Molar concentration [0, -3, 0, 0, 1, 0] (1 M = 1 mol/L = 1000 mol/m^3; 1 mM = 1 mol/m^3)
  {
    canonicalSymbol: "mol/m3",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1,
  },
  {
    canonicalSymbol: "M",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1e3,
  },
  {
    canonicalSymbol: "mM",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1,
  },
  {
    canonicalSymbol: "uM",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1e-3,
  },
  {
    canonicalSymbol: "nM",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1e-6,
  },
  {
    canonicalSymbol: "pM",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1e-9,
  },
  {
    canonicalSymbol: "mol/cm3",
    domain: "concentration",
    dimension: CONCENTRATION_DIM,
    toSiFactor: 1e6,
  },

  // Base & auxiliary SI units for general dimensional verification & compound expressions
  { canonicalSymbol: "kg", domain: "mass", dimension: [1, 0, 0, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "g", domain: "mass", dimension: [1, 0, 0, 0, 0, 0], toSiFactor: 1e-3 },
  { canonicalSymbol: "mg", domain: "mass", dimension: [1, 0, 0, 0, 0, 0], toSiFactor: 1e-6 },
  { canonicalSymbol: "ug", domain: "mass", dimension: [1, 0, 0, 0, 0, 0], toSiFactor: 1e-9 },

  { canonicalSymbol: "m", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "dm", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1e-1 },
  { canonicalSymbol: "cm", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1e-2 },
  { canonicalSymbol: "mm", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1e-3 },
  { canonicalSymbol: "um", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1e-6 },
  { canonicalSymbol: "nm", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1e-9 },
  { canonicalSymbol: "pm", domain: "length", dimension: [0, 1, 0, 0, 0, 0], toSiFactor: 1e-12 },
  {
    canonicalSymbol: "angstrom",
    domain: "length",
    dimension: [0, 1, 0, 0, 0, 0],
    toSiFactor: 1e-10,
  },

  { canonicalSymbol: "m3", domain: "volume", dimension: [0, 3, 0, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "L", domain: "volume", dimension: [0, 3, 0, 0, 0, 0], toSiFactor: 1e-3 },
  { canonicalSymbol: "mL", domain: "volume", dimension: [0, 3, 0, 0, 0, 0], toSiFactor: 1e-6 },
  { canonicalSymbol: "uL", domain: "volume", dimension: [0, 3, 0, 0, 0, 0], toSiFactor: 1e-9 },

  { canonicalSymbol: "s", domain: "time", dimension: [0, 0, 1, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "ms", domain: "time", dimension: [0, 0, 1, 0, 0, 0], toSiFactor: 1e-3 },
  { canonicalSymbol: "us", domain: "time", dimension: [0, 0, 1, 0, 0, 0], toSiFactor: 1e-6 },
  { canonicalSymbol: "ns", domain: "time", dimension: [0, 0, 1, 0, 0, 0], toSiFactor: 1e-9 },
  { canonicalSymbol: "min", domain: "time", dimension: [0, 0, 1, 0, 0, 0], toSiFactor: 60 },
  { canonicalSymbol: "h", domain: "time", dimension: [0, 0, 1, 0, 0, 0], toSiFactor: 3600 },

  { canonicalSymbol: "Hz", domain: "frequency", dimension: [0, 0, -1, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "kHz", domain: "frequency", dimension: [0, 0, -1, 0, 0, 0], toSiFactor: 1e3 },
  { canonicalSymbol: "MHz", domain: "frequency", dimension: [0, 0, -1, 0, 0, 0], toSiFactor: 1e6 },
  { canonicalSymbol: "GHz", domain: "frequency", dimension: [0, 0, -1, 0, 0, 0], toSiFactor: 1e9 },
  { canonicalSymbol: "THz", domain: "frequency", dimension: [0, 0, -1, 0, 0, 0], toSiFactor: 1e12 },

  { canonicalSymbol: "K", domain: "temperature", dimension: [0, 0, 0, 1, 0, 0], toSiFactor: 1 },
  {
    canonicalSymbol: "degC",
    domain: "temperature",
    dimension: [0, 0, 0, 1, 0, 0],
    toSiFactor: 1,
    toSiOffset: 273.15,
  },
  {
    canonicalSymbol: "degF",
    domain: "temperature",
    dimension: [0, 0, 0, 1, 0, 0],
    toSiFactor: 5 / 9,
    toSiOffset: (459.67 * 5) / 9,
  },

  { canonicalSymbol: "mol", domain: "amount", dimension: [0, 0, 0, 0, 1, 0], toSiFactor: 1 },
  { canonicalSymbol: "mmol", domain: "amount", dimension: [0, 0, 0, 0, 1, 0], toSiFactor: 1e-3 },
  { canonicalSymbol: "umol", domain: "amount", dimension: [0, 0, 0, 0, 1, 0], toSiFactor: 1e-6 },
  { canonicalSymbol: "nmol", domain: "amount", dimension: [0, 0, 0, 0, 1, 0], toSiFactor: 1e-9 },

  { canonicalSymbol: "A", domain: "electromagnetic", dimension: [0, 0, 0, 0, 0, 1], toSiFactor: 1 },
  {
    canonicalSymbol: "mA",
    domain: "electromagnetic",
    dimension: [0, 0, 0, 0, 0, 1],
    toSiFactor: 1e-3,
  },
  {
    canonicalSymbol: "uA",
    domain: "electromagnetic",
    dimension: [0, 0, 0, 0, 0, 1],
    toSiFactor: 1e-6,
  },
  { canonicalSymbol: "C", domain: "electromagnetic", dimension: [0, 0, 1, 0, 0, 1], toSiFactor: 1 },
  {
    canonicalSymbol: "V",
    domain: "electromagnetic",
    dimension: [1, 2, -3, 0, 0, -1],
    toSiFactor: 1,
  },
  {
    canonicalSymbol: "mV",
    domain: "electromagnetic",
    dimension: [1, 2, -3, 0, 0, -1],
    toSiFactor: 1e-3,
  },
  {
    canonicalSymbol: "Ohm",
    domain: "electromagnetic",
    dimension: [1, 2, -3, 0, 0, -2],
    toSiFactor: 1,
  },

  { canonicalSymbol: "N", domain: "mechanical", dimension: [1, 1, -2, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "kN", domain: "mechanical", dimension: [1, 1, -2, 0, 0, 0], toSiFactor: 1e3 },
  { canonicalSymbol: "W", domain: "mechanical", dimension: [1, 2, -3, 0, 0, 0], toSiFactor: 1 },
  { canonicalSymbol: "kW", domain: "mechanical", dimension: [1, 2, -3, 0, 0, 0], toSiFactor: 1e3 },
  {
    canonicalSymbol: "mW",
    domain: "mechanical",
    dimension: [1, 2, -3, 0, 0, 0],
    toSiFactor: 1e-3,
  },
];

const UNIT_MAP = new Map<string, UnitDefinition>();
for (const def of CANONICAL_UNITS) {
  UNIT_MAP.set(def.canonicalSymbol, def);
}

/**
 * Case-preserving alias table avoiding SI prefix collisions (`M` vs `m`, `MPa` vs `mPa`).
 */
const EXPLICIT_ALIASES: Readonly<Record<string, string>> = {
  // Energy & spectroscopic aliases
  "kj/mol": "kJ/mol",
  "kJ*mol-1": "kJ/mol",
  "kJ*mol^-1": "kJ/mol",
  "kJ mol-1": "kJ/mol",
  "kJ mol^-1": "kJ/mol",
  "kcal*mol-1": "kcal/mol",
  "kcal*mol^-1": "kcal/mol",
  "kcal mol-1": "kcal/mol",
  "kcal mol^-1": "kcal/mol",
  "J*mol-1": "J/mol",
  "J*mol^-1": "J/mol",
  "J mol-1": "J/mol",
  "cal*mol-1": "cal/mol",
  "cal mol-1": "cal/mol",
  ev: "eV",
  EV: "eV",
  hartree: "Ha",
  Hartree: "Ha",
  Eh: "Ha",
  "E_h": "Ha",
  "a.u.": "Ha",
  "cm^-1": "cm-1",
  "1/cm": "cm-1",
  "m^-1": "m-1",
  "1/m": "m-1",

  // Pressure aliases
  pa: "Pa",
  kpa: "kPa",
  torr: "Torr",
  PSI: "psi",
  "lbf/in2": "psi",
  "lbf/in^2": "psi",

  // Concentration aliases
  "mol/L": "M",
  "mol*L-1": "M",
  "mol*L^-1": "M",
  "mol L-1": "M",
  "mol/dm3": "M",
  "mol/dm^3": "M",
  "mmol/L": "mM",
  "mmol*L-1": "mM",
  "mmol L-1": "mM",
  "umol/L": "uM",
  "umol*L-1": "uM",
  "umol L-1": "uM",
  "nmol/L": "nM",
  "pmol/L": "pM",
  "mol/m^3": "mol/m3",
  "mol*m-3": "mol/m3",
  "mol*m^-3": "mol/m3",
  "mol m-3": "mol/m3",
  "mol m^-3": "mol/m3",
  "mol/cm^3": "mol/cm3",
  "mol/mL": "mol/cm3",

  // General SI typography aliases
  Å: "angstrom",
  Angstrom: "angstrom",
  l: "L",
  ml: "mL",
  ul: "uL",
  hr: "h",
  sec: "s",
  "°C": "degC",
  "°F": "degF",
  Ω: "Ohm",
  ohm: "Ohm",
};

const SUPERSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
};

function sanitizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

function makeDimensionVector(
  m: number,
  l: number,
  t: number,
  theta: number,
  n: number,
  i: number,
): DimensionVector {
  return [
    sanitizeZero(m),
    sanitizeZero(l),
    sanitizeZero(t),
    sanitizeZero(theta),
    sanitizeZero(n),
    sanitizeZero(i),
  ];
}

/**
 * Normalizes Unicode typography (micro signs, minus signs, superscripts, middle dots)
 * into clean ASCII unit notation while preserving SI prefix casing.
 */
export function normalizeUnitTypography(rawUnit: string): string {
  let text = rawUnit.trim();
  if (text.length === 0) {
    throw new Error("Unit string must not be empty.");
  }

  // Normalize Unicode micro signs (U+03BC Greek mu, U+00B5 micro sign) -> 'u'
  text = text.replace(/[\u03BC\u00B5]/g, "u");
  // Normalize Unicode minus / en-dash -> '-'
  text = text.replace(/[\u2212\u2013]/g, "-");
  // Normalize middle dots / multiplication signs -> '*'
  text = text.replace(/[\u00B7\u22C5\u00D7]/g, "*");
  // Convert Unicode superscript runs into explicit integer strings
  text = text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, (seq) =>
    Array.from(seq)
      .map((ch) => SUPERSCRIPT_CHAR_MAP[ch] ?? ch)
      .join(""),
  );
  // Collapse multiple internal spaces
  text = text.replace(/\s+/g, " ");
  return text;
}

interface CompoundToken {
  readonly kind: "mul" | "div" | "lparen" | "rparen" | "term";
  readonly value: string;
}

function tokenizeCompoundUnit(expr: string): CompoundToken[] {
  const tokens: CompoundToken[] = [];
  let idx = 0;

  while (idx < expr.length) {
    const ch = expr[idx]!;
    if (ch === " ") {
      // Space between two terms or ')' and term acts as implicit multiplication
      const prev = tokens[tokens.length - 1];
      let nextIdx = idx + 1;
      while (nextIdx < expr.length && expr[nextIdx] === " ") {
        nextIdx += 1;
      }
      const nextCh = expr[nextIdx];
      if (
        prev &&
        (prev.kind === "term" || prev.kind === "rparen") &&
        nextCh !== undefined &&
        nextCh !== "*" &&
        nextCh !== "/" &&
        nextCh !== ")"
      ) {
        tokens.push({ kind: "mul", value: "*" });
      }
      idx = nextIdx;
      continue;
    }
    if (ch === "*") {
      tokens.push({ kind: "mul", value: "*" });
      idx += 1;
      continue;
    }
    if (ch === "/") {
      tokens.push({ kind: "div", value: "/" });
      idx += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(" });
      idx += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")" });
      idx += 1;
      continue;
    }

    let end = idx;
    while (end < expr.length && ![" ", "*", "/", "(", ")"].includes(expr[end]!)) {
      end += 1;
    }
    tokens.push({ kind: "term", value: expr.slice(idx, end) });
    idx = end;
  }

  return tokens;
}

function resolveAtomicFactor(token: string): {
  readonly dimension: DimensionVector;
  readonly toSiFactor: number;
} {
  if ( token === "1" ) {
    return { dimension: DIMENSIONLESS_VECTOR, toSiFactor: 1 };
  }

  const directAlias = EXPLICIT_ALIASES[token] ?? token;
  const directDef = UNIT_MAP.get(directAlias);
  if (directDef) {
    if (directDef.toSiOffset !== undefined) {
      throw new Error(
        `Affine temperature unit "${token}" cannot be combined inside compound unit expressions.`,
      );
    }
    return { dimension: directDef.dimension, toSiFactor: directDef.toSiFactor };
  }

  // Match base symbol + optional '^' + signed exponent, e.g. 'm^2', 's^-2', 'cm-1', 'm3'
  const match = /^([A-Za-zÅΩ°]+)\^?([+-]?\d+(?:\.\d+)?)$/.exec(token);
  if (!match) {
    throw new Error(`Unrecognized scientific unit token: "${token}".`);
  }

  const rawBase = match[1]!;
  const exp = Number(match[2]!);
  if (!Number.isFinite(exp)) {
    throw new Error(`Invalid exponent in unit token: "${token}".`);
  }

  const canonicalBase = EXPLICIT_ALIASES[rawBase] ?? rawBase;
  const baseDef = UNIT_MAP.get(canonicalBase);
  if (!baseDef) {
    throw new Error(`Unrecognized base unit "${rawBase}" in token "${token}".`);
  }
  if (baseDef.toSiOffset !== undefined) {
    throw new Error(
      `Affine temperature unit "${rawBase}" cannot carry exponent "${exp}" in "${token}".`,
    );
  }

  const scaledDim = makeDimensionVector(
    baseDef.dimension[0] * exp,
    baseDef.dimension[1] * exp,
    baseDef.dimension[2] * exp,
    baseDef.dimension[3] * exp,
    baseDef.dimension[4] * exp,
    baseDef.dimension[5] * exp,
  );
  return {
    dimension: scaledDim,
    toSiFactor: Math.pow(baseDef.toSiFactor, exp),
  };
}

function parseCompoundExpression(normalized: string): UnitDefinition {
  const tokens = tokenizeCompoundUnit(normalized);
  if (tokens.length === 0) {
    throw new Error(`Unable to parse empty unit expression "${normalized}".`);
  }

  let cursor = 0;

  function parseGroup(): { dimension: DimensionVector; toSiFactor: number } {
    let dim: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
    let scale = 1;
    let sign = 1;
    let expectFactor = true;

    while (cursor < tokens.length) {
      const tok = tokens[cursor]!;
      if (tok.kind === "rparen") {
        break;
      }

      if (expectFactor) {
        let factorResult: { dimension: DimensionVector; toSiFactor: number };
        if (tok.kind === "lparen") {
          cursor += 1;
          const inner = parseGroup();
          if (cursor >= tokens.length || tokens[cursor]!.kind !== "rparen") {
            throw new Error(`Unclosed parenthesis in unit expression "${normalized}".`);
          }
          cursor += 1;

          // Support optional power on parenthesized group? Not separate token unless attached, handled cleanly.
          factorResult = inner;
        } else if (tok.kind === "term") {
          cursor += 1;
          factorResult = resolveAtomicFactor(tok.value);
        } else {
          throw new Error(`Unexpected operator "${tok.value}" in unit expression "${normalized}".`);
        }

        for (let k = 0; k < 6; k += 1) {
          dim[k] = dim[k]! + sign * factorResult.dimension[k]!;
        }
        scale *= sign === 1 ? factorResult.toSiFactor : 1 / factorResult.toSiFactor;
        expectFactor = false;
      } else {
        if (tok.kind === "mul") {
          sign = 1;
          cursor += 1;
          expectFactor = true;
        } else if (tok.kind === "div") {
          sign = -1;
          cursor += 1;
          expectFactor = true;
        } else {
          throw new Error(`Unexpected token "${tok.value}" in unit expression "${normalized}".`);
        }
      }
    }

    if (expectFactor) {
      throw new Error(`Trailing operator in unit expression "${normalized}".`);
    }

    return {
      dimension: makeDimensionVector(dim[0], dim[1], dim[2], dim[3], dim[4], dim[5]),
      toSiFactor: scale,
    };
  }

  const parsed = parseGroup();
  if (cursor < tokens.length) {
    throw new Error(`Unexpected closing parenthesis in unit expression "${normalized}".`);
  }

  return {
    canonicalSymbol: normalized,
    domain: "compound",
    dimension: parsed.dimension,
    toSiFactor: parsed.toSiFactor,
  };
}

/**
 * Resolves any supported scientific unit or compound SI expression into its
 * canonical `UnitDefinition` (including exact `[M, L, T, Theta, N, I]` vector and SI factor).
 */
export function resolveUnitDefinition(unit: string): UnitDefinition {
  const normalized = normalizeUnitTypography(unit);
  const canonicalName = EXPLICIT_ALIASES[normalized] ?? normalized;
  const direct = UNIT_MAP.get(canonicalName);
  if (direct) {
    return direct;
  }
  return parseCompoundExpression(normalized);
}

/**
 * Returns the exact 6-element SI dimension vector `[M, L, T, Theta, N, I]` for a unit.
 */
export function getUnitDimensionVector(unit: string): DimensionVector {
  return resolveUnitDefinition(unit).dimension;
}

/**
 * Checks exact component-by-component equality of two `[M, L, T, Theta, N, I]` vectors.
 */
export function areDimensionVectorsEqual(a: DimensionVector, b: DimensionVector): boolean {
  return (
    a[0] === b[0] &&
    a[1] === b[1] &&
    a[2] === b[2] &&
    a[3] === b[3] &&
    a[4] === b[4] &&
    a[5] === b[5]
  );
}

/**
 * Formats an SI dimension vector `[M, L, T, Theta, N, I]` into algebraic notation
 * (e.g. `[1, 2, -2, 0, -1, 0]` -> `"M^1 L^2 T^-2 N^-1"`, `[0,0,0,0,0,0]` -> `"1"`).
 */
export function formatDimensionVector(
  vec: DimensionVector,
  useBaseUnits = false,
): string {
  const labels = useBaseUnits ? SI_BASE_UNIT_SYMBOLS : SI_DIMENSION_SYMBOLS;
  const parts: string[] = [];
  for (let idx = 0; idx < 6; idx += 1) {
    const exp = vec[idx]!;
    if (exp !== 0) {
      parts.push(exp === 1 && useBaseUnits ? `${labels[idx]}` : `${labels[idx]}^${exp}`);
    }
  }
  return parts.length === 0 ? "1" : parts.join(" ");
}

type EnergyFamilyKind = "particle_energy" | "molar_energy" | "wavenumber";

function classifyEnergyFamily(dim: DimensionVector): EnergyFamilyKind | null {
  if (areDimensionVectorsEqual(dim, ENERGY_DIM)) {
    return "particle_energy";
  }
  if (areDimensionVectorsEqual(dim, MOLAR_ENERGY_DIM)) {
    return "molar_energy";
  }
  if (areDimensionVectorsEqual(dim, WAVENUMBER_DIM)) {
    return "wavenumber";
  }
  return null;
}

function determineEnergyBridge(
  fromKind: EnergyFamilyKind,
  toKind: EnergyFamilyKind,
): { bridge: PhysicalConstantBridge; factorBetweenSiBases: number; explanation: string } {
  // Convert source coherent SI base -> single-quantum energy in Joules -> target coherent SI base
  const toQuantumJoule =
    fromKind === "particle_energy"
      ? 1
      : fromKind === "molar_energy"
        ? 1 / CODATA_CONSTANTS.AVOGADRO_NA_PER_MOL
        : HC_J_M;

  const fromQuantumJoule =
    toKind === "particle_energy"
      ? 1
      : toKind === "molar_energy"
        ? CODATA_CONSTANTS.AVOGADRO_NA_PER_MOL
        : 1 / HC_J_M;

  const factorBetweenSiBases = toQuantumJoule * fromQuantumJoule;

  const pair = new Set<EnergyFamilyKind>([fromKind, toKind]);
  if (pair.has("particle_energy") && pair.has("molar_energy")) {
    return {
      bridge: "avogadro_constant",
      factorBetweenSiBases,
      explanation: "Bridged between particle energy and molar energy via Avogadro constant N_A.",
    };
  }
  if (pair.has("particle_energy") && pair.has("wavenumber")) {
    return {
      bridge: "planck_speed_of_light",
      factorBetweenSiBases,
      explanation: "Bridged between quantum energy and spectroscopic wavenumber via Planck relation E = h*c*nu_tilde.",
    };
  }
  return {
    bridge: "planck_c_avogadro",
    factorBetweenSiBases,
    explanation: "Bridged between molar energy and spectroscopic wavenumber via E_m = N_A*h*c*nu_tilde.",
  };
}

/**
 * Verifies exact SI dimensional vector `[M, L, T, Theta, N, I]` compatibility
 * and reports whether units match strictly in SI or via exact CODATA quantum/molar constants.
 */
export function verifyDimensionalCompatibility(
  fromUnit: string,
  toUnit: string,
  options?: CompatibilityCheckOptions,
): DimensionalCompatibilityResult {
  const fromDef = resolveUnitDefinition(fromUnit);
  const toDef = resolveUnitDefinition(toUnit);
  const strictSiOnly = options?.strictSiOnly ?? false;

  const diff = makeDimensionVector(
    fromDef.dimension[0] - toDef.dimension[0],
    fromDef.dimension[1] - toDef.dimension[1],
    fromDef.dimension[2] - toDef.dimension[2],
    fromDef.dimension[3] - toDef.dimension[3],
    fromDef.dimension[4] - toDef.dimension[4],
    fromDef.dimension[5] - toDef.dimension[5],
  );

  const exactSiMatch = areDimensionVectorsEqual(fromDef.dimension, toDef.dimension);
  if (exactSiMatch) {
    return {
      fromUnit,
      toUnit,
      canonicalFromUnit: fromDef.canonicalSymbol,
      canonicalToUnit: toDef.canonicalSymbol,
      fromDimension: fromDef.dimension,
      toDimension: toDef.dimension,
      differenceVector: diff,
      exactSiMatch: true,
      compatible: true,
      bridge: "exact_si",
      explanation: `Identical SI dimension vector [${fromDef.dimension.join(", ")}] (${formatDimensionVector(fromDef.dimension)}).`,
    };
  }

  const fromEnergyKind = classifyEnergyFamily(fromDef.dimension);
  const toEnergyKind = classifyEnergyFamily(toDef.dimension);

  if (fromEnergyKind !== null && toEnergyKind !== null) {
    const bridgeInfo = determineEnergyBridge(fromEnergyKind, toEnergyKind);
    return {
      fromUnit,
      toUnit,
      canonicalFromUnit: fromDef.canonicalSymbol,
      canonicalToUnit: toDef.canonicalSymbol,
      fromDimension: fromDef.dimension,
      toDimension: toDef.dimension,
      differenceVector: diff,
      exactSiMatch: false,
      compatible: !strictSiOnly,
      bridge: bridgeInfo.bridge,
      explanation: strictSiOnly
        ? `Strict SI mismatch [${fromDef.dimension.join(", ")}] vs [${toDef.dimension.join(", ")}]; ${bridgeInfo.explanation}`
        : bridgeInfo.explanation,
    };
  }

  return {
    fromUnit,
    toUnit,
    canonicalFromUnit: fromDef.canonicalSymbol,
    canonicalToUnit: toDef.canonicalSymbol,
    fromDimension: fromDef.dimension,
    toDimension: toDef.dimension,
    differenceVector: diff,
    exactSiMatch: false,
    compatible: false,
    bridge: "none",
    explanation:
      `Incompatible SI dimension vectors: "${fromUnit}" has [${fromDef.dimension.join(", ")}] ` +
      `whereas "${toUnit}" has [${toDef.dimension.join(", ")}].`,
  };
}

/**
 * Strictly checks whether two units share the exact same 6-component SI dimension vector
 * `[M, L, T, Theta, N, I]` without any physical-constant bridge.
 */
export function verifyExactSiCompatibility(fromUnit: string, toUnit: string): boolean {
  return verifyDimensionalCompatibility(fromUnit, toUnit, { strictSiOnly: true }).exactSiMatch;
}

/**
 * Converts a numeric scientific quantity from `fromUnit` to `toUnit` with full metadata.
 */
export function convertScientificUnitDetailed(
  value: number,
  fromUnit: string,
  toUnit: string,
  options?: ConvertScientificUnitOptions,
): UnitConversionDetail {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Scientific unit conversion value must be finite, received: ${value}.`);
  }

  const fromDef = resolveUnitDefinition(fromUnit);
  const toDef = resolveUnitDefinition(toUnit);
  const compatibility = verifyDimensionalCompatibility(fromUnit, toUnit, {
    strictSiOnly: options?.strictSiOnly,
  });

  if (!compatibility.compatible) {
    throw new DimensionalMismatchError(
      fromUnit,
      toUnit,
      fromDef.dimension,
      toDef.dimension,
      options?.strictSiOnly ? "strictSiOnly enabled" : undefined,
    );
  }

  // Handle affine temperature scales (K, degC, degF)
  if (fromDef.toSiOffset !== undefined || toDef.toSiOffset !== undefined) {
    const kelvin = value * fromDef.toSiFactor + (fromDef.toSiOffset ?? 0);
    const converted = (kelvin - (toDef.toSiOffset ?? 0)) / toDef.toSiFactor;
    return {
      inputValue: value,
      convertedValue: sanitizeZero(converted),
      fromUnit,
      toUnit,
      canonicalFromUnit: fromDef.canonicalSymbol,
      canonicalToUnit: toDef.canonicalSymbol,
      fromDimension: fromDef.dimension,
      toDimension: toDef.dimension,
      exactSiMatch: true,
      bridge: "exact_si",
      effectiveFactor: null,
    };
  }

  if (fromDef.canonicalSymbol === toDef.canonicalSymbol) {
    return {
      inputValue: value,
      convertedValue: sanitizeZero(value),
      fromUnit,
      toUnit,
      canonicalFromUnit: fromDef.canonicalSymbol,
      canonicalToUnit: toDef.canonicalSymbol,
      fromDimension: fromDef.dimension,
      toDimension: toDef.dimension,
      exactSiMatch: true,
      bridge: "exact_si",
      effectiveFactor: 1,
    };
  }

  let bridgeScale = 1;
  if (!compatibility.exactSiMatch) {
    const fromKind = classifyEnergyFamily(fromDef.dimension)!;
    const toKind = classifyEnergyFamily(toDef.dimension)!;
    bridgeScale = determineEnergyBridge(fromKind, toKind).factorBetweenSiBases;
  }

  const effectiveFactor = (fromDef.toSiFactor * bridgeScale) / toDef.toSiFactor;
  const convertedValue = sanitizeZero(value * effectiveFactor);

  return {
    inputValue: value,
    convertedValue,
    fromUnit,
    toUnit,
    canonicalFromUnit: fromDef.canonicalSymbol,
    canonicalToUnit: toDef.canonicalSymbol,
    fromDimension: fromDef.dimension,
    toDimension: toDef.dimension,
    exactSiMatch: compatibility.exactSiMatch,
    bridge: compatibility.bridge,
    effectiveFactor,
  };
}

/**
 * Converts `value` from `fromUnit` to `toUnit` across energy (`kJ/mol`, `kcal/mol`,
 * `eV`, `cm-1`, `Ha`), pressure (`Pa`, `kPa`, `MPa`, `bar`, `atm`, `Torr`, `psi`),
 * concentration (`M`, `mM`, `uM`, `mol/m3`), and general compatible SI units.
 */
export function convertScientificUnit(
  value: number,
  fromUnit: string,
  toUnit: string,
  options?: ConvertScientificUnitOptions,
): number {
  return convertScientificUnitDetailed(value, fromUnit, toUnit, options).convertedValue;
}

/**
 * Normalizes a value and unit into coherent SI base units along with its
 * exact `[M, L, T, Theta, N, I]` dimension vector.
 */
export function normalizeToCoherentSi(value: number, unit: string): NormalizedSiQuantity {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Quantity value must be finite, received: ${value}.`);
  }
  const def = resolveUnitDefinition(unit);
  const siValue = sanitizeZero(value * def.toSiFactor + (def.toSiOffset ?? 0));
  return {
    inputValue: value,
    inputUnit: unit,
    canonicalUnit: def.canonicalSymbol,
    siValue,
    siUnitExpression: formatDimensionVector(def.dimension, true),
    dimension: def.dimension,
  };
}
