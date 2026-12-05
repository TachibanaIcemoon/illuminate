export type MoleculeFormat =
  | "xyz"
  | "pdb"
  | "gro"
  | "mol2"
  | "arc"
  | "psf"
  | "dcd"
  | "lammps-data"
  | "lammps-dump";

/** Unit used by the original file before any safe conversion to ångström. */
export type SourceLengthUnit =
  | "angstrom"
  | "nanometer"
  | "picometer"
  | "meter"
  | "centimeter"
  | "micrometer"
  | "bohr"
  | "unspecified"
  | "reduced";

/** Unit of every coordinate and cell vector stored in this dataset. */
export type MoleculeLengthUnit = "angstrom" | "raw" | "reduced";

export type Vector3Tuple = readonly [x: number, y: number, z: number];

export interface MoleculeCell {
  origin: Vector3Tuple;
  a: Vector3Tuple;
  b: Vector3Tuple;
  c: Vector3Tuple;
  /** Boundary periodicity in a, b and c. Omitted means periodic in all axes. */
  periodic?: readonly [a: boolean, b: boolean, c: boolean];
}

export interface MoleculeAtom {
  /** Stable zero-based position in every frame. */
  index: number;
  /** Serial written by the source format (XYZ uses one-based row numbers). */
  serial: number;
  name: string;
  /** Canonical element symbol. LAMMPS may retain X until the user maps a type. */
  element: string;
  /** Force-field type identifier. It must never be treated as an atomic number. */
  atomType?: string;
  record?: "ATOM" | "HETATM";
  alternateLocation?: string;
  residueName?: string;
  residueSequence?: string;
  chain?: string;
}

export interface MoleculeFrame {
  label: string;
  positions: Vector3Tuple[];
  cell?: MoleculeCell;
  timestep?: number;
  /** Per-frame force-field types, aligned to atoms, when they can change. */
  atomTypes?: string[];
  /** Per-frame elements, aligned to atoms, when they can change. */
  elements?: string[];
}

export interface MoleculeBond {
  /** Zero-based atom indices, always stored with a < b. */
  a: number;
  b: number;
  source: "explicit" | "inferred";
}

export interface MoleculeSampling {
  sourceFrameCount: number;
  loadedFrameCount: number;
  stride: number;
  automatic: boolean;
}

export interface MoleculeDataset {
  format: MoleculeFormat;
  title: string;
  unit: MoleculeLengthUnit;
  sourceUnit: SourceLengthUnit;
  atoms: MoleculeAtom[];
  frames: MoleculeFrame[];
  bonds: MoleculeBond[];
  /** LAMMPS type masses are retained only as an optional bond-radius hint. */
  typeMasses?: Record<string, number>;
  sourceFiles?: string[];
  sourceFormats?: MoleculeFormat[];
  sampling?: MoleculeSampling;
  coordinateNote?: string;
}

export type MoleculeErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "UNSUPPORTED_UNIT"
  | "INCOMPLETE_RECORD"
  | "INVALID_ATOM"
  | "INVALID_COORDINATE"
  | "INVALID_CELL"
  | "INCONSISTENT_FRAMES"
  | "INVALID_CONNECTIVITY"
  | "CAPACITY_EXCEEDED";

export class MoleculeParseError extends Error {
  readonly code: MoleculeErrorCode;

  constructor(code: MoleculeErrorCode, message: string) {
    super(message);
    this.name = "MoleculeParseError";
    this.code = code;
  }
}

export const MAX_ATOMS = 100_000;
export const MAX_FRAMES = 10_000;
export const MAX_COORDINATES = 3_000_000;
export const MAX_ABSOLUTE_COORDINATE = 1_000_000;

export function lengthUnitLabel(dataset: Pick<MoleculeDataset, "unit" | "sourceUnit">): string {
  if (dataset.unit === "angstrom") return "Å";
  if (dataset.unit === "reduced") return "σ";
  switch (dataset.sourceUnit) {
    case "nanometer": return "nm";
    case "picometer": return "pm";
    case "meter": return "m";
    case "centimeter": return "cm";
    case "micrometer": return "µm";
    case "bohr": return "Bohr";
    default: return "原始单位";
  }
}

export function distanceBetween(a: Vector3Tuple, b: Vector3Tuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
