import {
  BOHR,
  HARTREE,
  fieldTitles,
  type FieldKind,
  type GaussianCheckpoint,
  type ElectronicVolume,
  type Vec3,
} from "./wavefunction.js";
import {
  add,
  sub,
  mul,
  dot,
  cross,
  length,
  normalize,
  inverseApply,
  gridIndex,
  pointCount,
  position,
  voxelVolume,
  densityKind,
  validateVolume,
  validPoint,
  numberValue,
  fail,
} from "./wavefunction-math.js";
export function checkedCheckpoint(cp: GaussianCheckpoint): void {
  if (
    !cp.hasBasis ||
    !cp.hasAlphaCoefficients ||
    (cp.betaEnergies.length && !cp.hasBetaCoefficients)
  )
    fail("FCHK缺少完整基组或轨道系数。");
  if (
    cp.densityMatrices.some(
      (k) => !["Total SCF Density", "Spin SCF Density"].includes(k),
    ) ||
    /MP[2-9]|CCSD|QCIS|CASSCF|CASCI|CISD|CID/i.test(cp.method)
  )
    fail(
      "固定适配器仅验证单行列式HF/KS轨道密度。相关/多组态FCHK不能静默用SCF替代；请从明确分析密度导出Cube。",
    );
  if (cp.periodic) fail("FCHK适配仅支持分子；周期体系请导入相应网格。");
  if (cp.atoms.some((a) => a.atomicNumber === 0))
    fail("当前批处理不支持幽灵原子。");
}
export function integral(
  v: ElectronicVolume,
  f: number,
  squared = false,
): number {
  const values = v.fields[f]?.values;
  if (!values) fail("场不存在。");
  if (!v.periodic && v.dimensions.includes(1)) return 0;
  let total = 0,
    correction = 0;
  const [nx, ny, nz] = v.dimensions;
  for (let x = 0; x < nx; x++)
    for (let y = 0; y < ny; y++)
      for (let z = 0; z < nz; z++) {
        let w = 1;
        if (!v.periodic) {
          if (x === 0 || x === nx - 1) w *= 0.5;
          if (y === 0 || y === ny - 1) w *= 0.5;
          if (z === 0 || z === nz - 1) w *= 0.5;
        }
        const value = values[(x * ny + y) * nz + z],
          term = (squared ? value * value : value) * w - correction,
          next = total + term;
        correction = next - total - term;
        total = next;
      }
  const result = total * voxelVolume(v);
  if (!Number.isFinite(result)) fail("积分超出有限范围。");
  return result;
}
export function sample(
  v: ElectronicVolume,
  f: number,
  p: Vec3,
): number | undefined {
  if (!v.fields[f] || !validPoint(p)) return undefined;
  const q = inverseApply(v.steps, sub(p, v.origin)),
    lo: number[] = [],
    hi: number[] = [],
    weights: number[] = [];
  for (let a = 0; a < 3; a++) {
    const n = v.dimensions[a];
    let x = q[a];
    if (!Number.isFinite(x)) return undefined;
    if (v.periodic) x -= Math.floor(x / n) * n;
    else {
      if (x < -1e-8 || x > n - 1 + 1e-8) return undefined;
      x = Math.max(0, Math.min(n - 1, x));
    }
    const i = Math.min(n - 1, Math.max(0, Math.floor(x)));
    lo[a] = i;
    hi[a] = v.periodic ? (i + 1) % n : Math.min(n - 1, i + 1);
    weights[a] = x - i;
  }
  let result = 0;
  for (let mask = 0; mask < 8; mask++) {
    const ids = lo.map((x, a) => (mask & (1 << a) ? hi[a] : x));
    const w = weights.reduce((s, x, a) => s * (mask & (1 << a) ? x : 1 - x), 1);
    result += w * v.fields[f].values[gridIndex(v, ids[0], ids[1], ids[2])];
  }
  return result;
}
export interface PlaneSample {
  index: number;
  distance: number;
  mean: number;
}
export function planeAverage(
  v: ElectronicVolume,
  f: number,
  axis: number,
): PlaneSample[] {
  if (!v.fields[f] || !Number.isInteger(axis) || axis < 0 || axis > 2)
    fail("场或平面方向无效。");
  const u = (axis + 1) % 3,
    w = (axis + 2) % 3,
    spacing = Math.abs(
      dot(v.steps[axis], normalize(cross(v.steps[u], v.steps[w]))),
    );
  const sums = new Float64Array(v.dimensions[axis]);
  for (let x = 0; x < v.dimensions[0]; x++)
    for (let y = 0; y < v.dimensions[1]; y++)
      for (let z = 0; z < v.dimensions[2]; z++)
        sums[[x, y, z][axis]] +=
          v.fields[f].values[gridIndex(v, x, y, z)] /
          (v.dimensions[u] * v.dimensions[w]);
  return Array.from(sums, (mean, index) => ({
    index,
    distance: index * spacing,
    mean,
  }));
}
export function sameGrid(a: ElectronicVolume, b: ElectronicVolume): boolean {
  return (
    a.periodic === b.periodic &&
    a.dimensions.every((n, i) => n === b.dimensions[i]) &&
    length(sub(a.origin, b.origin)) < 1e-7 &&
    a.steps.every((s, i) => length(sub(s, b.steps[i])) < 1e-8)
  );
}
export function sameAtoms(a: ElectronicVolume, b: ElectronicVolume): boolean {
  return (
    a.atoms.length === b.atoms.length &&
    a.atoms.every(
      (x, i) =>
        x.atomicNumber === b.atoms[i].atomicNumber &&
        length(sub(x.position, b.atoms[i].position)) < 1e-6,
    )
  );
}
export function combineDensity(
  v: ElectronicVolume,
  f: number,
  references: { volume: ElectronicVolume; field: number }[],
  operation: "difference" | "add",
  validateFragments = false,
): ElectronicVolume {
  const base = v.fields[f];
  if (
    !base ||
    !densityKind(base.kind) ||
    base.unit !== "electronsPerAngstrom3" ||
    !references.length
  )
    fail("需要单位明确的密度及至少一个参考。");
  for (const { volume: other, field } of references) {
    validateVolume(other);
    const ref = other.fields[field];
    if (
      !ref ||
      !sameGrid(v, other) ||
      ref.kind !== base.kind ||
      ref.unit !== base.unit ||
      ref.spinChannel !== base.spinChannel
    )
      fail(
        "参考原点、步长、网格、边界、密度类型、自旋通道或单位不一致；未隐式重采样。",
      );
    if (
      operation === "add" &&
      (!sameAtoms(v, other) || base.kind !== "density")
    )
      fail("密度相加要求相同原子与总密度。");
  }
  if (validateFragments) {
    if (v.atoms.length > 20000) fail("片段位置自动核验最多20000原子。");
    const used = new Set<number>();
    for (const ref of references)
      for (const atom of ref.volume.atoms) {
        const i = v.atoms.findIndex(
          (a, k) =>
            !used.has(k) &&
            a.atomicNumber === atom.atomicNumber &&
            length(sub(a.position, atom.position)) < 1e-5,
        );
        if (i < 0) fail("片段原子不属于原体系或发生重复；请用冻结几何。");
        used.add(i);
      }
    if (used.size !== v.atoms.length) fail("片段未完整覆盖原体系。");
  }
  const values = base.values.slice();
  for (const ref of references)
    for (let i = 0; i < values.length; i++)
      values[i] +=
        (operation === "difference" ? -1 : 1) *
        ref.volume.fields[ref.field].values[i];
  const kind: FieldKind =
    operation === "add"
      ? base.kind
      : base.kind === "spinDensity"
        ? "spinDensity"
        : "differenceDensity";
  return validateVolume({
    ...v,
    fields: [
      { ...base, id: "field-0", title: fieldTitles[kind], kind, values },
    ],
    source: {
      ...v.source,
      filename: fieldTitles[kind] + ".cube",
      format: "derived",
      sha256: "",
      transformations: [
        ...v.source.transformations,
        `${operation === "difference" ? "ρ差分" : "ρ相加"}；输入SHA256/场：${[v.source.sha256 + "/" + base.title, ...references.map((r) => r.volume.source.sha256 + "/" + r.volume.fields[r.field].title)].join(", ")}`,
      ],
      warnings: [...v.source.warnings],
    },
  });
}
export interface WorkFunction {
  axis: number;
  lower: number;
  upper: number;
  samples: number;
  vacuumPotential: number;
  fermiEnergy: number;
  workFunction: number;
  standardDeviation: number;
  spread: number;
  slope: number;
  sourceSHA256: string;
}
export function workFunction(
  v: ElectronicVolume,
  f: number,
  axis: number,
  lower: number,
  upper: number,
  fermiEnergy: number,
  confirmed: boolean,
): WorkFunction {
  if (
    !confirmed ||
    !v.periodic ||
    v.fields[f]?.kind !== "potential" ||
    v.fields[f].unit !== "electronVolt" ||
    ![lower, upper, fermiEnergy].every(Number.isFinite) ||
    lower < 0 ||
    lower >= upper
  )
    fail("功函数需要明确确认的静电势、显式费米能及真空平台区间。");
  const all = planeAverage(v, f, axis);
  if (upper > all.at(-1)!.distance + 1e-8) fail("真空平台区间超出范围。");
  const ps = all.filter((p) => p.distance >= lower && p.distance <= upper);
  if (ps.length < 3) fail("真空平台至少需要三个平面。");
  const m = ps.reduce((s, p) => s + p.mean, 0) / ps.length,
    xm = ps.reduce((s, p) => s + p.distance, 0) / ps.length,
    xx = ps.reduce((s, p) => s + (p.distance - xm) ** 2, 0);
  return {
    axis,
    lower,
    upper,
    samples: ps.length,
    vacuumPotential: m,
    fermiEnergy,
    workFunction: m - fermiEnergy,
    standardDeviation: Math.sqrt(
      ps.reduce((s, p) => s + (p.mean - m) ** 2, 0) / ps.length,
    ),
    spread:
      Math.max(...ps.map((p) => p.mean)) - Math.min(...ps.map((p) => p.mean)),
    slope: xx
      ? ps.reduce((s, p) => s + (p.distance - xm) * (p.mean - m), 0) / xx
      : 0,
    sourceSHA256: v.source.sha256,
  };
}
export function fermiFromOutcar(text: string): number | undefined {
  for (const l of text.split(/\r?\n/).reverse()) {
    const m = /(?:E-fermi\s*:|Fermi energy\s*[:=])\s*([-+0-9.EeDd]+)/i.exec(l);
    if (m) return numberValue(m[1]);
  }
  return undefined;
}
export function exportCube(v: ElectronicVolume, f: number): string {
  validateVolume(v);
  const field = v.fields[f];
  if (!field) fail("导出场不存在。");
  const scalar =
    field.unit === "electronsPerAngstrom3"
      ? BOHR ** 3
      : field.unit === "orbitalPerAngstromThreeHalves"
        ? BOHR ** 1.5
        : field.unit === "electronVolt"
          ? 1 / HARTREE
          : field.unit === "electronsPerAngstrom4"
            ? BOHR ** 4
            : 1;
  const vec = (p: Vec3) => p.map((x) => (x / BOHR).toPrecision(15)).join(" ");
  const lines = [
    `illuminate ${field.kind}; ${v.periodic ? "periodic source" : "finite box"}`,
    `Coordinates: Bohr; scalar: ${field.unit === "unspecified" ? "unspecified original values" : "atomic units"}; source SHA256: ${v.source.sha256}`,
    `${v.atoms.length} ${vec(v.origin)}`,
    ...v.steps.map((s, i) => `${v.dimensions[i]} ${vec(s)}`),
    ...v.atoms.map(
      (a) =>
        `${a.atomicNumber} ${a.nuclearCharge ?? a.atomicNumber} ${vec(a.position)}`,
    ),
  ];
  for (let i = 0; i < field.values.length; i += 6)
    lines.push(
      Array.from(field.values.subarray(i, i + 6), (n) =>
        (n * scalar).toExponential(12),
      ).join(" "),
    );
  return lines.join("\n") + "\n";
}
export function exportPlaneCSV(
  v: ElectronicVolume,
  f: number,
  axis: number,
): string {
  return (
    `# illuminate; source SHA256=${v.source.sha256}; axis=${axis}; unit=${v.fields[f].unit}\nindex,distance_A,mean\n` +
    planeAverage(v, f, axis)
      .map((p) => `${p.index},${p.distance},${p.mean}`)
      .join("\n") +
    "\n"
  );
}
export function exportSliceCSV(
  v: ElectronicVolume,
  f: number,
  axis: number,
  index: number,
): string {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= v.dimensions[axis] ||
    !v.fields[f]
  )
    fail("切片无效。");
  const u = (axis + 1) % 3,
    w = (axis + 2) % 3,
    rows = [
      `# SHA256=${v.source.sha256}`,
      `i,j,x_A,y_A,z_A,value_${v.fields[f].unit}`,
    ];
  for (let j = 0; j < v.dimensions[w]; j++)
    for (let i = 0; i < v.dimensions[u]; i++) {
      const q: Vec3 = [0, 0, 0];
      q[axis] = index;
      q[u] = i;
      q[w] = j;
      rows.push(
        [i, j, ...position(v, q), v.fields[f].values[gridIndex(v, ...q)]].join(
          ",",
        ),
      );
    }
  return rows.join("\n") + "\n";
}
export function exportVaspDensity(v: ElectronicVolume, f: number): string {
  validateVolume(v);
  if (
    !v.periodic ||
    length(v.origin) > 1e-9 ||
    v.fields[f]?.kind !== "density" ||
    v.fields[f].unit !== "electronsPerAngstrom3" ||
    !v.atoms.length
  )
    fail("VASP分析密度导出需要周期零原点总电子密度。");
  const cell = v.steps.map((s, a) => mul(s, v.dimensions[a])),
    symbols: string[] = [],
    counts: number[] = [];
  for (const a of v.atoms) {
    if (symbols.at(-1) === a.element) counts[counts.length - 1]++;
    else {
      symbols.push(a.element);
      counts.push(1);
    }
  }
  const lines = [
    "illuminate analysis density; no PAW occupancies",
    "1",
    ...cell.map((p) => p.join(" ")),
  ];
  if (v.atoms.every((a) => a.atomicNumber > 0)) lines.push(symbols.join(" "));
  lines.push(
    counts.join(" "),
    "Direct",
    ...v.atoms.map((a) => inverseApply(cell, a.position).join(" ")),
    "",
    v.dimensions.join(" "),
  );
  const row: string[] = [];
  const volume = voxelVolume(v) * pointCount(v);
  for (let z = 0; z < v.dimensions[2]; z++)
    for (let y = 0; y < v.dimensions[1]; y++)
      for (let x = 0; x < v.dimensions[0]; x++) {
        row.push(
          (v.fields[f].values[gridIndex(v, x, y, z)] * volume).toExponential(
            12,
          ),
        );
        if (row.length === 5) {
          lines.push(row.join(" "));
          row.length = 0;
        }
      }
  if (row.length) lines.push(row.join(" "));
  return lines.join("\n") + "\n";
}
