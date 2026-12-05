import { booleanValue, finiteNumber, knownKeys } from "../ai/toolContracts";

export function text(value: unknown, name: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw Error(`${name}须为非空文本，最多${max}字。`);
  return value.trim();
}
export function number(
  value: unknown,
  name: string,
  min = -100000,
  max = 100000,
): number {
  const n = finiteNumber(value, name);
  if (n < min || n > max) throw Error(`${name}须在${min}至${max}之间。`);
  return n;
}
export function integer(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number {
  const n = number(value, name, min, max);
  if (!Number.isInteger(n)) throw Error(`${name}须为整数。`);
  return n;
}
export function ids(
  value: unknown,
  name = "atom_ids",
  maximum = 5000,
): string[] {
  if (!Array.isArray(value) || value.length > maximum)
    throw Error(`${name}须为ID数组，最多${maximum}项。`);
  const result = value.map((v) => text(v, name, 80));
  if (new Set(result).size !== result.length)
    throw Error(`${name}包含重复ID。`);
  return result;
}
export function triple(value: unknown, name: string): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3)
    throw Error(`${name}须含三个数。`);
  return value.map((v) => number(v, name)) as [number, number, number];
}
export function flags(
  value: unknown,
  name: string,
): [boolean, boolean, boolean] {
  if (!Array.isArray(value) || value.length !== 3)
    throw Error(`${name}须含三个布尔值。`);
  return value.map((v) => booleanValue(v, name)) as [boolean, boolean, boolean];
}
export function page(args: Record<string, unknown>) {
  knownKeys(args, ["offset", "limit"]);
  return {
    offset: integer(args.offset ?? 0, "offset", 0, 60000),
    limit: integer(args.limit ?? 80, "limit", 1, 200),
  };
}
export function forceFieldParameters(args: Record<string, unknown>) {
  const field = args.force_field ?? "MMFF94";
  if (field !== "MMFF94" && field !== "UFF")
    throw Error("力场仅支持MMFF94或UFF。");
  return {
    force_field: field,
    steps: integer(args.steps ?? 250, "steps", 1, 2000),
  };
}
export function receipt(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
