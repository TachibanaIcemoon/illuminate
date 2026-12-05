export type AtomicModelingOperation =
  | "capabilities"
  | "read"
  | "write"
  | "molecule"
  | "bulk"
  | "crystal"
  | "infer_bonds"
  | "add_hydrogens"
  | "optimize"
  | "symmetry"
  | "supercell"
  | "transform_cell"
  | "slab"
  | "sites"
  | "adsorb"
  | "chemistry";

export interface AtomicModelingRequest {
  operation: AtomicModelingOperation;
  parameters?: Record<string, unknown>;
  structure?: unknown;
  format?: string;
  content?: string;
}

export interface AtomicModelingCapabilities {
  available: boolean;
  python?: string;
  modules: Record<string, boolean>;
  versions?: Record<string, string>;
  message?: string;
}

export interface AtomicModelingAPI {
  perform(request: AtomicModelingRequest): Promise<Record<string, unknown>>;
  capabilities(): Promise<AtomicModelingCapabilities>;
  cancel(): Promise<void>;
}
