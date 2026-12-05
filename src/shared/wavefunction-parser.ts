import {
  BOHR,
  HARTREE,
  MAX_BYTES,
  MAX_POINTS,
  MAX_VALUES,
  ELEMENTS,
  fieldTitles,
  unitTitles,
  type Vec3,
  type FieldKind,
  type FieldUnit,
  type ElectronicAtom,
  type ElectronicField,
  type ElectronicSource,
  type ElectronicVolume,
  type GaussianCheckpoint,
  type ParsedElectronic,
  type CubeOptions,
} from "./wavefunction.js";
import {
  add,
  mul,
  det,
  densityKind,
  dimensions,
  vector,
  tokens,
  intValue,
  numberValue,
  validPoint,
  validateVolume,
  fail,
} from "./wavefunction-math.js";
class TextInput {
  offset = 0;
  constructor(readonly text: string) {
    if (text.charCodeAt(0) === 0xfeff) this.offset = 1;
  }
  line(): string | undefined {
    if (this.offset >= this.text.length) return undefined;
    let s = this.offset;
    while (
      this.offset < this.text.length &&
      !/[\r\n]/.test(this.text[this.offset])
    )
      this.offset++;
    const end = this.offset;
    if (this.text[this.offset++] === "\r" && this.text[this.offset] === "\n")
      this.offset++;
    return this.text.slice(s, end);
  }
  required(): string {
    return this.line() ?? fail("文件提前结束。");
  }
  row(): string[] {
    return tokens(this.required());
  }
  nonempty(): string[] {
    let l: string | undefined;
    while ((l = this.line()) !== undefined) {
      const r = tokens(l);
      if (r.length) return r;
    }
    return fail("缺少网格尺寸。");
  }
  token(): string | undefined {
    while (
      this.offset < this.text.length &&
      this.text.charCodeAt(this.offset) <= 32
    )
      this.offset++;
    if (this.offset >= this.text.length) return undefined;
    const s = this.offset;
    while (
      this.offset < this.text.length &&
      this.text.charCodeAt(this.offset) > 32
    )
      this.offset++;
    return this.text.slice(s, this.offset);
  }
  number(): number {
    return numberValue(this.token() ?? "");
  }
  integer(): number {
    return intValue(this.token() ?? "");
  }
}
export function parseElectronic(
  text: string,
  filename: string,
  sha256: string,
  options: CubeOptions = {},
): ParsedElectronic {
  if (!text || text.length > MAX_BYTES || text.includes("\0"))
    fail("文件为空、超过512MB或不是文本。");
  const source: ElectronicSource = {
    filename,
    sha256,
    format: "",
    parserVersion: 1,
    transformations: [],
    warnings: [],
  };
  if (/\.(fchk|fch|fck)$/i.test(filename))
    return { type: "checkpoint", checkpoint: parseCheckpoint(text, source) };
  return {
    type: "volume",
    volume: /\.(cube|cub)$/i.test(filename)
      ? parseCube(text, source, options)
      : parseVasp(text, source),
  };
}
function parseCube(
  text: string,
  source: ElectronicSource,
  options: CubeOptions,
): ElectronicVolume {
  const input = new TextInput(text),
    producer = input.required(),
    comment = input.required().toUpperCase();
  const producerName = producer.split(" ", 1)[0];
  let kind = options.kind ?? "unknown",
    periodic = false;
  if (
    isApplicationBrand(producerName) &&
    /; (periodic source|finite box)$/.test(producer)
  ) {
    periodic = producer.endsWith("; periodic source");
    const raw = producer.slice(producerName.length + 1).split(";")[0] as FieldKind;
    if (
      kind === "unknown" &&
      comment.includes("SCALAR: ATOMIC UNITS") &&
      raw in fieldTitles
    )
      kind = raw;
  }
  let order = [0, 1, 2];
  if (comment.includes("OUTER LOOP")) {
    const m =
      /OUTER LOOP:\s*([XYZ]),?\s*MIDDLE LOOP:\s*([XYZ]),?\s*INNER LOOP:\s*([XYZ])/.exec(
        comment,
      );
    if (!m) throw new Error("Cube循环顺序无法识别。");
    order = m.slice(1).map((x) => "XYZ".indexOf(x));
    if (new Set(order).size !== 3) fail("Cube循环顺序重复。");
  }
  const header = input.row();
  if (header.length < 4 || header.length > 5) fail("Cube原子/原点行无效。");
  const atomCount = intValue(header[0]),
    origin = vector(header.slice(1, 4)),
    nval = header[4] === undefined ? 1 : intValue(header[4]);
  if (
    Math.abs(atomCount) > 200000 ||
    nval < 1 ||
    nval > 32 ||
    (atomCount < 0 && nval !== 1)
  )
    fail("Cube原子数/NVAL无效。");
  const steps: Vec3[] = [],
    rawDims: number[] = [];
  for (let a = 0; a < 3; a++) {
    const r = input.row();
    if (r.length !== 4) fail("Cube网格轴无效。");
    rawDims.push(intValue(r[0]));
    steps.push(vector(r.slice(1)));
  }
  if (rawDims.some((n) => n < 0) && !options.lengthUnit)
    fail("Cube有负网格计数，单位有歧义；请明确指定Bohr或Å。");
  const dims = dimensions(rawDims.map((n) => String(Math.abs(n)))),
    factor = options.lengthUnit === "angstrom" ? 1 : BOHR,
    atoms: ElectronicAtom[] = [];
  for (let i = 0; i < Math.abs(atomCount); i++) {
    const r = input.row();
    if (r.length !== 5) fail("Cube原子行无效。");
    const z = intValue(r[0]);
    if (z < 0 || z > 118) fail("原子序数无效。");
    atoms.push({
      atomicNumber: z,
      element: ELEMENTS[z],
      nuclearCharge: numberValue(r[1]),
      position: mul(vector(r.slice(2)), factor),
    });
  }
  let datasets = nval,
    ids: number[] = [];
  if (atomCount < 0) {
    datasets = input.integer();
    if (datasets < 1 || datasets > 32) fail("Cube数据集数无效。");
    for (let i = 0; i < datasets; i++) ids.push(input.integer());
    if (new Set(ids).size !== ids.length) fail("Cube数据集编号重复。");
  }
  const n = dims[0] * dims[1] * dims[2];
  if (n * datasets > MAX_VALUES) fail("Cube超过3200万个标量。");
  const [unit, scale] = atomicUnit(kind);
  const fields: ElectronicField[] = Array.from(
    { length: datasets },
    (_, d) => ({
      id: `field-${d}`,
      title: fieldTitles[kind] + (datasets > 1 ? " " + (ids[d] ?? d + 1) : ""),
      kind,
      unit,
      datasetIndex: ids[d],
      values: new Float64Array(n),
    }),
  );
  for (let i = 0; i < n; i++) {
    let remaining = i;
    const q = [0, 0, 0];
    for (let a = 2; a >= 0; a--) {
      q[order[a]] = remaining % dims[order[a]];
      remaining = Math.floor(remaining / dims[order[a]]);
    }
    const target = (q[0] * dims[1] + q[1]) * dims[2] + q[2];
    for (let d = 0; d < datasets; d++)
      fields[d].values[target] = input.number() * scale;
  }
  if (input.token() !== undefined) fail("Cube有超出声明网格的数据。");
  source.format = "Gaussian Cube";
  source.transformations = [
    `坐标${factor === 1 ? "Å" : "Bohr"}→Å；x外层/z内层`,
    `标量${fieldTitles[kind]}→${unitTitles[unit]}`,
  ];
  if (kind === "unknown")
    source.warnings.push(
      "Cube未声明物理量，保留原始标量；密度/轨道/势必须在导入时明确选择，不能据文件名或数值猜测。",
    );
  if (options.lengthUnit) source.warnings.push("长度单位由导入选项明确指定。");
  if (periodic) source.transformations.push("根据导出文件头恢复周期边界。");
  return validateVolume({
    atoms,
    origin: mul(origin, factor),
    steps: steps.map((s) => mul(s, factor)) as [Vec3, Vec3, Vec3],
    dimensions: dims,
    periodic,
    fields,
    source,
  });
}
export function atomicUnit(kind: FieldKind): [FieldUnit, number] {
  if (densityKind(kind) || kind === "interactionDensity")
    return ["electronsPerAngstrom3", 1 / BOHR ** 3];
  if (kind === "orbital")
    return ["orbitalPerAngstromThreeHalves", 1 / BOHR ** 1.5];
  if (kind === "densityGradient")
    return ["electronsPerAngstrom4", 1 / BOHR ** 4];
  if (kind === "potential") return ["electronVolt", HARTREE];
  if (["elf", "lol", "rdg"].includes(kind)) return ["dimensionless", 1];
  return ["unspecified", 1];
}
function parseVasp(text: string, source: ElectronicSource): ElectronicVolume {
  const input = new TextInput(text);
  input.required();
  const scales = input.row().map(numberValue);
  if (
    !(scales.length === 1 && scales[0] !== 0) &&
    !(scales.length === 3 && scales.every((s) => s > 0))
  )
    fail("VASP缩放系数无效。");
  const raw = [vector(input.row()), vector(input.row()), vector(input.row())];
  const rawVolume = Math.abs(det(raw));
  if (rawVolume <= 1e-16) fail("VASP晶胞退化。");
  const factors = (
    scales.length === 3
      ? scales
      : Array(3).fill(
          scales[0] > 0 ? scales[0] : Math.cbrt(-scales[0] / rawVolume),
        )
  ) as Vec3;
  const cell = raw.map((p) => p.map((x, a) => x * factors[a]) as Vec3),
    volume = Math.abs(det(cell));
  if (!Number.isFinite(volume) || volume <= 1e-16) fail("VASP缩放晶胞无效。");
  let row = input.row(),
    symbols: string[];
  if (row.every((t) => /^\d+$/.test(t))) {
    symbols = row.map(() => "X");
    source.warnings.push("VASP4未提供元素；使用X，不从注释猜测。");
  } else {
    symbols = row.map((t) => {
      if (ELEMENTS.includes(t)) return t;
      const m = /^([A-Za-z]+)[_/]/.exec(t);
      return m && ELEMENTS.includes(m[1])
        ? m[1]
        : fail("VASP元素标签无法识别：" + t);
    });
    row = input.row();
  }
  const counts = row.map(intValue);
  if (
    !counts.length ||
    counts.length !== symbols.length ||
    counts.some((n) => n < 0) ||
    counts.reduce((s, n) => s + n, 0) > 200000
  )
    fail("VASP原子计数无效。");
  let mode = input.required().trim().toLowerCase();
  if (mode.startsWith("s")) mode = input.required().trim().toLowerCase();
  if (!/^[dck]/.test(mode)) fail("VASP坐标模式无效。");
  const atoms: ElectronicAtom[] = [];
  symbols.forEach((symbol, i) => {
    for (let a = 0; a < counts[i]; a++) {
      const r = input.row();
      if (r.length < 3) fail("VASP坐标缺失。");
      const p = vector(r.slice(0, 3));
      const pos = mode.startsWith("d")
        ? add(mul(cell[0], p[0]), add(mul(cell[1], p[1]), mul(cell[2], p[2])))
        : (p.map((x, k) => x * factors[k]) as Vec3);
      atoms.push({
        atomicNumber: ELEMENTS.indexOf(symbol),
        element: symbol,
        position: pos,
      });
    }
  });
  const dims = dimensions(input.nonempty()),
    n = dims[0] * dims[1] * dims[2],
    blocks: Float64Array[] = [];
  while (true) {
    if (blocks.length >= 4 || n * (blocks.length + 1) > MAX_VALUES)
      fail("VASP场数量或网格总量超限。");
    const block = new Float64Array(n);
    for (let i = 0; i < n; i++) block[i] = input.number();
    blocks.push(block);
    let next = false,
      sawPAW = false,
      aux = 0,
      l: string | undefined;
    while ((l = input.line()) !== undefined) {
      const r = tokens(l);
      if (!r.length) continue;
      if (
        r.length === 3 &&
        r.every((t, a) => /^[-+]?\d+$/.test(t) && Number(t) === dims[a])
      ) {
        next = true;
        break;
      }
      if (
        /^augmentation occupancies(?: \(imaginary part\))?\s+/i.test(l.trim())
      ) {
        if (
          !(
            r.length === 4 ||
            (r.length === 6 && r[2] === "(imaginary" && r[3] === "part)")
          )
        )
          fail("PAW占据数记录格式无效。");
        const atom = intValue(r[r.length - 2]),
          count = intValue(r[r.length - 1]);
        if (atom < 1 || atom > atoms.length || count < 0 || count > 1e6)
          fail("PAW占据数记录无效。");
        for (let a = 0; a < count; a++) input.number();
        sawPAW = true;
        continue;
      }
      if (
        sawPAW &&
        r.every((t) => /^[-+\d.eEdD]+$/.test(t)) &&
        aux + r.length <= Math.max(1, atoms.length * 3)
      ) {
        r.forEach(numberValue);
        aux += r.length;
        continue;
      }
      fail("VASP网格后的记录无法识别：" + l.slice(0, 100));
    }
    if (aux) {
      if (!next) fail("PAW辅助记录后缺少下一场。");
      source.warnings.push(`跳过${aux}个PAW辅助值；原件保留。`);
    }
    if (!next) break;
  }
  if (![1, 2, 4].includes(blocks.length)) fail("VASP场数应为1、2或4。");
  const name = source.filename.toUpperCase();
  let kind: FieldKind = "unknown";
  if (/^ELFCAR(?:\.|$)/.test(name)) kind = "elf";
  else if (/^LOCPOT(?:\.|$)/.test(name)) kind = "potential";
  else if (/^PARCHG(?:\.|$)/.test(name)) kind = "partialDensity";
  else if (/^(CHGCAR|CHG|AECCAR[012])(?:\.|$)/.test(name)) kind = "density";
  if (kind === "elf" && blocks.length === 4)
    fail("不支持四场ELFCAR的物理含义。");
  const unit: FieldUnit = densityKind(kind)
    ? "electronsPerAngstrom3"
    : kind === "elf"
      ? "dimensionless"
      : kind === "potential"
        ? "electronVolt"
        : "unspecified";
  const fields = blocks.map((raw, d): ElectronicField => {
    const spin = densityKind(kind) && d > 0,
      values = new Float64Array(n);
    for (let z = 0; z < dims[2]; z++)
      for (let y = 0; y < dims[1]; y++)
        for (let x = 0; x < dims[0]; x++)
          values[(x * dims[1] + y) * dims[2] + z] =
            raw[(z * dims[1] + y) * dims[0] + x] /
            (densityKind(kind) ? volume : 1);
    const title = densityKind(kind)
      ? d === 0
        ? fieldTitles[kind]
        : blocks.length === 2
          ? "自旋密度 ↑−↓"
          : "磁化密度 " + ["", "x", "y", "z"][d]
      : kind === "elf"
        ? "ELF" + (blocks.length === 2 ? (d === 0 ? " α" : " β") : "")
        : kind === "potential"
          ? blocks.length === 1
            ? "局域势"
            : blocks.length === 2
              ? "局域势 " + (d === 0 ? "↑" : "↓")
              : d === 0
                ? "标量局域势"
                : "磁场分量 B" + d
          : `标量场 ${d + 1}`;
    return {
      id: `field-${d}`,
      title,
      kind: spin ? "spinDensity" : kind,
      unit,
      spinChannel: spin
        ? blocks.length === 2
          ? "collinear"
          : ["", "x", "y", "z"][d]
        : undefined,
      values,
    };
  });
  source.format = "VASP " + name;
  source.transformations = [
    "坐标→Å；x最快存储→x外层/z内层",
    densityKind(kind) ? "密度原值÷晶胞体积；周期体素积分" : "标量保留原值",
  ];
  if (/^CHGCAR|^CHG(?:\.|$)/.test(name))
    source.warnings.push("CHGCAR积分为价电子数；全电子分析需相应PAW参考。");
  if (kind === "unknown")
    source.warnings.push("文件名未声明VASP物理量，保留原始标量。");
  if (kind === "potential")
    source.warnings.push(
      "LOCPOT势类型取决于LVHAR/LVTOT等设置；文件本身不能确认静电势或真空能级。",
    );
  return validateVolume({
    atoms,
    origin: [0, 0, 0],
    steps: cell.map((p, a) => mul(p, 1 / dims[a])) as [Vec3, Vec3, Vec3],
    dimensions: dims,
    periodic: true,
    fields,
    source,
  });
}
export function parseCheckpoint(
  text: string,
  source: ElectronicSource,
): GaussianCheckpoint {
  const input = new TextInput(text),
    title = input.required().trim(),
    description = input.row();
  if (description.length < 2) fail("FCHK计算方法行无效。");
  const wanted = new Set([
    "Atomic numbers",
    "Nuclear charges",
    "Current cartesian coordinates",
    "Alpha Orbital Energies",
    "Beta Orbital Energies",
    "Shell types",
    "Shell to atom map",
    "Number of primitives per shell",
    "Primitive exponents",
  ]);
  const arrays: Record<string, number[]> = {},
    scalars: Record<string, number> = {},
    counts: Record<string, number> = {},
    seen = new Set<string>();
  let line: string | undefined;
  while ((line = input.line()) !== undefined) {
    if (line.length < 44) continue;
    const label = line.slice(0, 43).trim(),
      fields = tokens(line.slice(43));
    if (!label || !["I", "R"].includes(fields[0])) continue;
    if (seen.has(label)) fail("FCHK字段重复：" + label);
    seen.add(label);
    const integer = fields[0] === "I";
    if (fields.length === 2) {
      scalars[label] = integer ? intValue(fields[1]) : numberValue(fields[1]);
      continue;
    }
    if (fields.length !== 3 || fields[1] !== "N=")
      fail("FCHK数组声明无效：" + label);
    const n = intValue(fields[2]);
    if (n < 0 || n > MAX_VALUES) fail("FCHK数组数量无效：" + label);
    counts[label] = n;
    const keep = wanted.has(label),
      values: number[] = [];
    let read = 0;
    while (read < n) {
      const r = input.required(),
        matches = [
          ...r.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][-+]?\d+)?/g),
        ];
      if (!matches.length || read + matches.length > n)
        fail("FCHK数组长度不符：" + label);
      let end = 0;
      for (const m of matches) {
        if (r.slice(end, m.index).trim()) fail("FCHK数组含额外文本：" + label);
        const v = integer ? intValue(m[0]) : numberValue(m[0]);
        if (keep) values.push(v);
        end = m.index! + m[0].length;
      }
      if (r.slice(end).trim()) fail("FCHK数组含额外文本：" + label);
      read += matches.length;
    }
    if (keep) arrays[label] = values;
  }
  const integer = (key: string, lo: number, hi: number) => {
    const n = scalars[key];
    if (!Number.isSafeInteger(n) || n < lo || n > hi)
      fail("FCHK缺少或含无效字段：" + key);
    return n;
  };
  const n =
    scalars["Number of atoms"] === undefined
      ? arrays["Atomic numbers"]?.length
      : integer("Number of atoms", 1, 200000);
  if (!n || n > 200000) fail("FCHK原子计数无效。");
  const charge = integer("Charge", -100000, 100000),
    multiplicity = integer("Multiplicity", 1, 200001),
    electrons = integer("Number of electrons", 0, 200000),
    alpha = integer("Number of alpha electrons", 0, 200000),
    beta = integer("Number of beta electrons", 0, 200000),
    basis = integer("Number of basis functions", 1, 50000);
  const nums = arrays["Atomic numbers"] ?? [],
    coords = arrays["Current cartesian coordinates"] ?? [],
    nuclei = arrays["Nuclear charges"];
  if (
    alpha + beta !== electrons ||
    Math.abs(alpha - beta) + 1 !== multiplicity ||
    alpha > basis ||
    beta > basis ||
    nums.length !== n ||
    coords.length !== n * 3 ||
    nums.some((z) => !Number.isInteger(z) || z < 0 || z > 118) ||
    (nuclei && nuclei.length !== n)
  )
    fail("FCHK原子/坐标/电子数/多重度不一致。");
  const atoms = nums.map(
    (z, i): ElectronicAtom => ({
      atomicNumber: z,
      element: ELEMENTS[z],
      nuclearCharge: nuclei?.[i],
      position: mul(coords.slice(i * 3, i * 3 + 3) as Vec3, BOHR),
    }),
  );
  if (atoms.some((a) => !validPoint(a.position))) fail("FCHK坐标超限。");
  const ae = arrays["Alpha Orbital Energies"] ?? [],
    be = arrays["Beta Orbital Energies"] ?? [];
  if (
    ae.length > basis ||
    (be.length && be.length !== ae.length) ||
    (ae.length && alpha > ae.length) ||
    (be.length && beta > be.length)
  )
    fail("FCHK轨道数与电子数不符。");
  for (const [key, es] of [
    ["Alpha MO coefficients", ae],
    ["Beta MO coefficients", be],
  ] as const) {
    if (
      counts[key] !== undefined &&
      (!es.length || counts[key] !== basis * es.length)
    )
      fail("FCHK系数矩阵尺寸不符：" + key);
  }
  const densityMatrices = Object.keys(counts)
    .filter((k) => /^(Total |Spin ).* Density$/.test(k))
    .sort();
  if (densityMatrices.some((k) => counts[k] !== (basis * (basis + 1)) / 2))
    fail("FCHK密度矩阵尺寸不符。");
  const shells = arrays["Shell types"] ?? [],
    pc = arrays["Number of primitives per shell"] ?? [],
    sa = arrays["Shell to atom map"] ?? [],
    pe = arrays["Primitive exponents"] ?? [];
  const hasBasis =
    !!shells.length &&
    shells.length === pc.length &&
    shells.length === sa.length &&
    sa.every((x) => x >= 1 && x <= n) &&
    pc.every((x) => x >= 1) &&
    pc.reduce((s, x) => s + x, 0) === pe.length &&
    !!pe.length &&
    pe.every((x) => x > 0) &&
    counts["Contraction coefficients"] === pe.length &&
    (!shells.includes(-1) ||
      counts["P(S=P) Contraction coefficients"] === pe.length);
  source.format = "Gaussian FCHK";
  source.transformations = ["坐标Bohr→Å；轨道能量保留Hartree"];
  if (!hasBasis) source.warnings.push("基组定义不完整，不能计算空间波函数。");
  if (counts["Alpha MO coefficients"] === undefined)
    source.warnings.push("未保存α轨道系数。");
  if (be.length && counts["Beta MO coefficients"] === undefined)
    source.warnings.push("未保存β轨道系数。");
  if (!densityMatrices.includes("Total SCF Density"))
    source.warnings.push("没有Total SCF Density；需明确所用密度矩阵。");
  return {
    title: title || source.filename,
    method: description[1],
    basis: description.at(-1) ?? "未注明",
    atoms,
    charge,
    multiplicity,
    electrons,
    alphaElectrons: alpha,
    betaElectrons: beta,
    basisFunctions: basis,
    alphaEnergies: ae,
    betaEnergies: be,
    hasAlphaCoefficients: counts["Alpha MO coefficients"] !== undefined,
    hasBetaCoefficients: counts["Beta MO coefficients"] !== undefined,
    hasBasis,
    densityMatrices,
    totalEnergy: scalars["Total Energy"],
    periodic: (scalars["Number of translation vectors"] ?? 0) > 0,
    source,
  };
}
import { isApplicationBrand } from "./legacy-format.js";

