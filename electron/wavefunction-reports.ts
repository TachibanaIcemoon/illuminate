import {
  BOHR,
  integral,
  length,
  numberValue,
  pointCount,
  sub,
  voxelVolume,
  type ElectronicReport,
  type ElectronicVolume,
  type GaussianCheckpoint,
  type Vec3,
  type WavefunctionOperation,
} from "../src/shared/wavefunction.js";
export function parseReport(
  operation: WavefunctionOperation,
  files: Record<string, Uint8Array>,
  cp: GaussianCheckpoint,
): ElectronicReport {
  const lines = (n: string) =>
      new TextDecoder()
        .decode(files[n])
        .split(/\r?\n/)
        .filter((l) => l.trim()),
    rows: ElectronicReport["rows"] = [];
  const title: Partial<Record<WavefunctionOperation, string>> = {
    mulliken: "Mulliken电荷",
    lowdin: "Löwdin电荷",
    hirshfeld: "Hirshfeld电荷",
    cm5: "CM5电荷",
    mayer: "Mayer键级",
    wiberg: "Wiberg（Löwdin基）",
    qtaim: "QTAIM拓扑",
  };
  if (["mulliken", "lowdin", "hirshfeld", "cm5"].includes(operation)) {
    const records = lines("input.chg");
    if (records.length !== cp.atoms.length)
      throw new Error("电荷结果行数不符。");
    records.forEach((l, i) => {
      const t = l.trim().split(/\s+/),
        a = cp.atoms[i];
      if (t.length !== 5 || t[0].toLowerCase() !== a.element.toLowerCase())
        throw new Error("电荷原子不匹配。");
      const p = t.slice(1, 4).map(numberValue) as Vec3,
        q = numberValue(t[4]);
      if (length(sub(p, a.position)) > 1e-5)
        throw new Error("电荷坐标不匹配。");
      rows.push({ label: `${i + 1} ${a.element}`, values: [q] });
    });
    const total = rows.reduce((s, r) => s + r.values[0], 0);
    if (Math.abs(total - cp.charge) > 0.05)
      throw new Error("原子电荷之和偏离体系总电荷，请检查积分收敛。");
    return {
      title: title[operation]!,
      columns: ["电荷 / e"],
      rows,
      summary: [`合计 ${total} e；体系电荷 ${cp.charge} e`],
      warnings: ["原子电荷依赖分区与基组；不同方法不能直接等同。"],
    };
  }
  if (operation === "mayer" || operation === "wiberg") {
    let columns: number[] = [];
    const values = new Map<number, number>(),
      n = cp.atoms.length;
    for (const l of lines("bndmat.txt")) {
      const t = l.trim().split(/\s+/);
      if (t.every((x) => /^\d+$/.test(x))) {
        columns = t.map(Number);
        continue;
      }
      const i = Number(t[0]);
      if (!Number.isInteger(i) || t.length !== columns.length + 1) continue;
      columns.forEach((j, k) => {
        if (i < 1 || i > n || j < 1 || j > n) throw new Error("键级索引无效。");
        values.set((i - 1) * n + j - 1, numberValue(t[k + 1]));
      });
    }
    if (values.size !== n * n) throw new Error("键级矩阵不完整。");
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const v = values.get(i * n + j)!;
        if (Math.abs(v - values.get(j * n + i)!) > 1e-6)
          throw new Error("键级矩阵不对称。");
        rows.push({
          label: `${i + 1} ${cp.atoms[i].element} – ${j + 1} ${cp.atoms[j].element}`,
          values: [v],
        });
      }
    return {
      title: title[operation]!,
      columns: ["键级"],
      rows,
      summary: [`${n}原子；完整矩阵已归档`],
      warnings: [
        "矩阵对角线为总价数；Wiberg为Löwdin正交基定义，不能当作NAO/NBO键级。",
      ],
    };
  }
  const records = lines("CPs.txt"),
    n = Number(records[0]);
  if (!Number.isInteger(n) || n < 1 || n > 100000 || records.length !== n + 1)
    throw new Error("未找到完整有效临界点。");
  const criticalPoints = records.slice(1).map((l, i) => {
    const t = l.trim().split(/\s+/),
      index = Number(t[0]),
      type = Number(t[4]);
    if (t.length !== 5 || index !== i + 1 || ![1, 2, 3, 4].includes(type))
      throw new Error("临界点记录无效。");
    return {
      index,
      type,
      position: t.slice(1, 4).map((x) => numberValue(x) * BOHR) as Vec3,
    };
  });
  const props: number[][] = Array.from({ length: n }, () => []);
  let cursor = -1;
  for (const l of lines("CPprop.txt")) {
    if (l.includes("----------------   CP")) cursor++;
    if (
      cursor >= 0 &&
      cursor < n &&
      /Density of all electrons:|Laplacian of electron density:/.test(l)
    )
      props[cursor].push(numberValue(l.trim().split(/\s+/).at(-1)!));
  }
  if (props.some((v) => v.length !== 2)) throw new Error("临界点性质不完整。");
  const pathLines = lines("paths.txt"),
    paths: Vec3[][] = [];
  const np = Number(pathLines[0]);
  if (!Number.isInteger(np) || np < 0 || np > 100000)
    throw new Error("拓扑路径数量无效。");
  let p = 1,
    total = 0;
  for (let i = 0; i < np; i++) {
    const count = Number(pathLines[p + 1]);
    if (
      !pathLines[p]?.includes("Path index:") ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 100000 ||
      p + 2 + count > pathLines.length
    )
      throw new Error("拓扑路径不完整。");
    total += count;
    if (total > 2000000) throw new Error("路径点数量超限。");
    paths.push(
      pathLines.slice(p + 2, p + 2 + count).map((l) => {
        const t = l.trim().split(/\s+/);
        if (t.length !== 3) throw new Error("路径坐标无效。");
        return t.map((x) => numberValue(x) * BOHR) as Vec3;
      }),
    );
    p += 2 + count;
  }
  criticalPoints.forEach((c, i) =>
    rows.push({
      label: `${c.index} ${["", "(3,−3)", "(3,−1)", "(3,+1)", "(3,+3)"][c.type]}`,
      values: [...c.position, ...props[i]],
    }),
  );
  return {
    title: "QTAIM拓扑",
    columns: ["x / Å", "y / Å", "z / Å", "ρ / a.u.", "∇²ρ / a.u."],
    rows,
    summary: [`${n}个临界点；${paths.length}条路径`],
    warnings: [
      "自动搜索不保证全部临界点；须检查拓扑计数、梯度与CPprop.txt收敛。",
    ],
    criticalPoints,
    paths,
  };
}
export function parseBader(
  bytes: Uint8Array,
  charge: ElectronicVolume,
  zval?: number[],
): ElectronicReport {
  const rows: ElectronicReport["rows"] = [];
  let electrons = 0,
    volume = 0;
  for (const l of new TextDecoder().decode(bytes).split(/\r?\n/)) {
    const t = l.trim().split(/\s+/);
    if (t.length !== 7 || !/^\d+$/.test(t[0])) continue;
    const i = Number(t[0]),
      a = charge.atoms[i - 1],
      v = t.slice(1).map(numberValue);
    if (
      i !== rows.length + 1 ||
      !a ||
      length(sub(v.slice(0, 3) as Vec3, a.position)) > 0.002 ||
      v.slice(3).some((n) => n < -1e-8)
    )
      throw new Error("Bader原子结果与输入不一致。");
    rows.push({
      label: `${i} ${a.element}`,
      values: [v[3], v[5], v[4], ...(zval ? [zval[i - 1] - v[3]] : [])],
    });
    electrons += v[3];
    volume += v[5];
  }
  const expected = integral(charge, 0),
    cell = voxelVolume(charge) * pointCount(charge);
  if (
    rows.length !== charge.atoms.length ||
    Math.abs(electrons - expected) >
      Math.max(0.001, Math.abs(expected) * 1e-5) ||
    Math.abs(volume - cell) > Math.max(0.01, cell * 1e-4)
  )
    throw new Error("Bader电子数或体积不守恒。");
  return {
    title: "Bader电荷分析",
    columns: [
      "盆内电子 / e",
      "体积 / Å³",
      "最小边界距离 / Å",
      ...(zval ? ["净电荷 / e"] : []),
    ],
    rows,
    summary: [`密度积分 ${expected} e；原子盆合计 ${electrons} e`],
    warnings: [
      "全电子参考只用于确定盆边界，积分为所选CHGCAR的价电子密度。",
      zval
        ? "净电荷=实际赝势ZVAL−盆内价电子数。"
        : "未提供实际ZVAL，仅展示盆内电子数，不用原子序数代替ZVAL。",
      "需加密网格检查收敛。",
    ],
  };
}
