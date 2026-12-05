export interface TerminalPort {
  pending: string;
  write?: (text: string) => void;
  size?: { columns: number; rows: number };
  copy?: () => void;
  paste?: () => void;
}

export function terminalError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}

export function byteSize(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  if (value < 1024) return value + " B";
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let next = value / 1024;
  let unit = 0;
  while (next >= 1024 && unit < units.length - 1) { next /= 1024; unit++; }
  return next.toFixed(next < 10 ? 1 : 0) + " " + units[unit];
}
