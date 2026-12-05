/** illuminate electronic structure data. Coordinates Å, scalar units explicit.
 * Storage: x outermost, z innermost. No physical identity is inferred from Cube values. */
export type Vec3 = [number, number, number];
export type FieldKind =
  | "unknown"
  | "density"
  | "spinDensity"
  | "partialDensity"
  | "differenceDensity"
  | "orbital"
  | "elf"
  | "lol"
  | "rdg"
  | "interactionDensity"
  | "densityGradient"
  | "potential";
export type FieldUnit =
  | "unspecified"
  | "electronsPerAngstrom3"
  | "orbitalPerAngstromThreeHalves"
  | "electronVolt"
  | "dimensionless"
  | "electronsPerAngstrom4";
export const BOHR = 0.529177210903,
  HARTREE = 27.211386245981;
export const MAX_POINTS = 16_000_000,
  MAX_VALUES = 32_000_000,
  MAX_BYTES = 512 * 1024 * 1024;
export const fieldTitles: Record<FieldKind, string> = {
  unknown: "标量场",
  density: "电子密度",
  spinDensity: "自旋密度",
  partialDensity: "能带分解密度",
  differenceDensity: "差分电子密度",
  orbital: "轨道",
  elf: "ELF",
  lol: "LOL",
  rdg: "RDG",
  interactionDensity: "sign(λ₂)ρ",
  densityGradient: "δg",
  potential: "势",
};
export const unitTitles: Record<FieldUnit, string> = {
  unspecified: "未指定（原值）",
  electronsPerAngstrom3: "e/Å³",
  orbitalPerAngstromThreeHalves: "Å⁻³ᐟ²",
  electronVolt: "eV",
  dimensionless: "无量纲",
  electronsPerAngstrom4: "e/Å⁴",
};
export const ELEMENTS =
  "X H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og".split(
    " ",
  );
export interface ElectronicAtom {
  atomicNumber: number;
  element: string;
  nuclearCharge?: number;
  position: Vec3;
}
export interface ElectronicField {
  id: string;
  title: string;
  kind: FieldKind;
  unit: FieldUnit;
  datasetIndex?: number;
  spinChannel?: string;
  values: Float64Array;
}
export interface ElectronicSource {
  filename: string;
  sha256: string;
  /** Original gzip bytes, when the parser's sha256 describes decompressed text. */
  compressedSHA256?: string;
  format: string;
  parserVersion: number;
  transformations: string[];
  warnings: string[];
}
export interface ElectronicVolume {
  atoms: ElectronicAtom[];
  origin: Vec3;
  steps: [Vec3, Vec3, Vec3];
  dimensions: Vec3;
  periodic: boolean;
  fields: ElectronicField[];
  source: ElectronicSource;
}
export interface GaussianCheckpoint {
  title: string;
  method: string;
  basis: string;
  atoms: ElectronicAtom[];
  charge: number;
  multiplicity: number;
  electrons: number;
  alphaElectrons: number;
  betaElectrons: number;
  basisFunctions: number;
  alphaEnergies: number[];
  betaEnergies: number[];
  hasAlphaCoefficients: boolean;
  hasBetaCoefficients: boolean;
  hasBasis: boolean;
  densityMatrices: string[];
  totalEnergy?: number;
  periodic: boolean;
  source: ElectronicSource;
}
export type ParsedElectronic =
  | { type: "volume"; volume: ElectronicVolume }
  | { type: "checkpoint"; checkpoint: GaussianCheckpoint };
export interface CubeOptions {
  kind?: FieldKind;
  lengthUnit?: "bohr" | "angstrom";
}
export type GaussianGridOperation =
  | "orbital"
  | "density"
  | "spinDensity"
  | "potential"
  | "elf"
  | "lol"
  | "rdg"
  | "interactionDensity";
export type GaussianAnalysisOperation =
  | "mulliken"
  | "lowdin"
  | "hirshfeld"
  | "cm5"
  | "mayer"
  | "wiberg"
  | "qtaim"
  | "espSurface"
  | "nci"
  | "igmh";
export type WavefunctionOperation =
  | GaussianGridOperation
  | GaussianAnalysisOperation;
export interface WavefunctionEngineRequest {
  jobID: string;
  bytes: Uint8Array;
  filename: string;
  expectedSHA256: string;
  operation: WavefunctionOperation;
  quality: 1 | 2 | 3;
  orbital?: number;
  beta?: boolean;
  fragments?: number[][];
}
export interface ElectronicReport {
  title: string;
  columns: string[];
  rows: { label: string; values: number[] }[];
  summary: string[];
  warnings: string[];
  criticalPoints?: { index: number; type: number; position: Vec3 }[];
  paths?: Vec3[][];
}
export interface EngineManifest {
  engine: string;
  version: string;
  engineSHA256: string;
  inputSHA256: string[];
  outputSHA256: Record<string, string>;
  parameters: unknown;
  durationSeconds: number;
  date: string;
  citations: string[];
}
export interface WavefunctionEngineResult {
  volumes: ElectronicVolume[];
  report?: ElectronicReport;
  artifacts: Record<string, Uint8Array>;
  log: string;
  manifest: EngineManifest;
}
export interface WavefunctionEngineStatus {
  multiwfn: {
    available: boolean;
    version?: string;
    path?: string;
    reason?: string;
  };
  bader: { available: boolean; path?: string; reason?: string };
}
export interface BaderEngineRequest {
  jobID: string;
  charge: ElectronicVolume;
  reference: ElectronicVolume;
  zval?: number[];
}
/** Only these fixed operations cross the native bridge. Executable paths are selected by a native dialog. */
export interface WavefunctionNativeAPI {
  status(): Promise<WavefunctionEngineStatus>;
  configure(tool: "multiwfn" | "bader"): Promise<WavefunctionEngineStatus>;
  calculate(
    request: WavefunctionEngineRequest,
  ): Promise<WavefunctionEngineResult>;
  bader(request: BaderEngineRequest): Promise<WavefunctionEngineResult>;
  cancel(jobID: string): Promise<void>;
}

export * from "./wavefunction-math.js";
export * from "./wavefunction-parser.js";
export * from "./wavefunction-analysis.js";
