import {
  MAX_POINTS,
  MAX_VALUES,
  type Vec3,
  type FieldKind,
  type ElectronicVolume,
} from "./wavefunction.js";
export const densityKind = (kind: FieldKind) =>
  ["density", "spinDensity", "partialDensity", "differenceDensity"].includes(
    kind,
  );
export const add = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const mul = (a: Vec3, n: number): Vec3 => [a[0] * n, a[1] * n, a[2] * n];
export const dot = (a: Vec3, b: Vec3) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3) => Math.hypot(...a);
export const normalize = (a: Vec3): Vec3 => mul(a, 1 / (length(a) || 1));
export const det = (m: readonly Vec3[]) => dot(m[0], cross(m[1], m[2]));
export const inverseApply = (m: readonly Vec3[], p: Vec3): Vec3 => {
  const d = det(m);
  return [
    dot(p, cross(m[1], m[2])) / d,
    dot(p, cross(m[2], m[0])) / d,
    dot(p, cross(m[0], m[1])) / d,
  ];
};
export const position = (v: ElectronicVolume, q: Vec3): Vec3 =>
  add(
    v.origin,
    add(
      mul(v.steps[0], q[0]),
      add(mul(v.steps[1], q[1]), mul(v.steps[2], q[2])),
    ),
  );
export const gridIndex = (
  v: ElectronicVolume,
  x: number,
  y: number,
  z: number,
) => (x * v.dimensions[1] + y) * v.dimensions[2] + z;
export const pointCount = (v: ElectronicVolume) =>
  v.dimensions[0] * v.dimensions[1] * v.dimensions[2];
export const voxelVolume = (v: ElectronicVolume) => Math.abs(det(v.steps));
export const validPoint = (v: Vec3) =>
  v.length === 3 && v.every(Number.isFinite) && length(v) < 1e8;
export const fail = (s: string): never => {
  throw new Error(s);
};
export function numberValue(s: string): number {
  const v = Number(s.replace(/[dD]/g, "e"));
  return s.trim() && Number.isFinite(v) && Math.abs(v) <= 1e100
    ? v
    : fail("数值缺失、超限或不是有限数：" + s.slice(0, 32));
}
export const intValue = (s: string): number =>
  /^[-+]?\d+$/.test(s) && Number.isSafeInteger(Number(s))
    ? Number(s)
    : fail("整数无效：" + s);
export const dimensions = (a: string[]): Vec3 => {
  if (a.length !== 3) fail("网格需要三个整数。");
  const d = a.map(intValue) as Vec3;
  if (
    d.some((n) => n <= 0 || n > MAX_POINTS) ||
    d[0] * d[1] * d[2] > MAX_POINTS
  )
    fail("网格无效或超过1600万点。");
  return d;
};
export const vector = (a: string[]): Vec3 =>
  a.length === 3 ? (a.map(numberValue) as Vec3) : fail("三维向量长度不符。");
export const tokens = (s: string) => s.trim().split(/\s+/).filter(Boolean);
export function validateVolume(v: ElectronicVolume): ElectronicVolume {
  dimensions(v.dimensions.map(String));
  const n = pointCount(v);
  if (
    v.steps.length !== 3 ||
    !validPoint(v.origin) ||
    !v.steps.every(validPoint) ||
    !Number.isFinite(voxelVolume(v)) ||
    voxelVolume(v) <= 1e-16
  )
    fail("网格坐标/体积无效。");
  if (
    !v.fields.length ||
    v.fields.length > 32 ||
    n * v.fields.length > MAX_VALUES ||
    new Set(v.fields.map((f) => f.id)).size !== v.fields.length
  )
    fail("场数量无效。");
  if (
    v.fields.some(
      (f) =>
        f.values.length !== n ||
        f.values.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e100),
    )
  )
    fail("场数值长度或数值无效。");
  if (
    v.atoms.length > 200_000 ||
    v.atoms.some(
      (a) =>
        !Number.isInteger(a.atomicNumber) ||
        a.atomicNumber < 0 ||
        a.atomicNumber > 118 ||
        !validPoint(a.position) ||
        (a.nuclearCharge !== undefined && !Number.isFinite(a.nuclearCharge)),
    )
  )
    fail("原子信息无效。");
  for (let mask = 0; mask < 8; mask++) {
    const q = v.dimensions.map((n, a) =>
      mask & (1 << a) ? n - (v.periodic ? 0 : 1) : 0,
    ) as Vec3;
    if (!validPoint(position(v, q))) fail("网格范围超限。");
  }
  return v;
}
