export const kinds = {
  text: "文本",
  number: "数值",
  series: "数值列表",
  range: "滑块",
  choice: "下拉选项",
  table: "表格 / Excel",
  file: "文本文件",
} as const;
export type Field = {
  name: string;
  kind: keyof typeof kinds;
  unit?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
};
export const defaultField = (name: string): Field => ({
  name,
  kind: /^样本数值$/.test(name) ? "series" : /^(篇数|个数|组数|数量|年份)$/.test(name) ? "number" : "text",
});
export const numeric = (value: string) => {
  const s = value.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) || !Number.isFinite(Number(s)))
    throw Error("请输入有限数值。");
  return +s;
};
export function numericList(value: string, unit = "") {
  let s = value.trim();
  if (unit && s.endsWith(unit)) s = s.slice(0, -unit.length).trim();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1).trim();
  if (!s || /^[,，、;；]|[,，、;；]$|[,，、;；]\s*[,，、;；]/.test(s)) throw Error("数值列表中有空项。");
  return s
    .split(/[，,、;；\s]+/)
    .map((x) => numeric(unit && x.endsWith(unit) ? x.slice(0, -unit.length) : x));
}
export function validateFields(fields: Field[] | undefined, names: string[]) {
  if (fields === undefined) return;
  if (!Array.isArray(fields) || fields.length > names.length) throw Error("输入项定义无效。");
  const seen = new Set();
  for (const f of fields) {
    if (
      !f ||
      !names.includes(f.name) ||
      seen.has(f.name) ||
      !Object.hasOwn(kinds, f.kind) ||
      Object.keys(f).some((k) => !["name", "kind", "min", "max", "step", "unit", "options"].includes(k))
    )
      throw Error("请检查输入项定义。");
    seen.add(f.name);
    if (
      f.unit != null &&
      (typeof f.unit !== "string" || !/^[-+%‰°℃µμ·⁻⁰¹²³⁴⁵⁶⁷⁸⁹^/\p{N}\p{L} ]{0,18}$/u.test(f.unit))
    )
      throw Error("请检查单位。");
    if (
      f.kind === "range" &&
      (![f.min, f.max, f.step].every(Number.isFinite) ||
        f.min! >= f.max! ||
        f.step! <= 0 ||
        f.step! > f.max! - f.min!)
    )
      throw Error("滑块请设置有效区间和正步长。");
    if (
      f.kind === "choice" &&
      (!Array.isArray(f.options) ||
        !f.options.length ||
        f.options.length > 40 ||
        new Set(f.options).size !== f.options.length ||
        f.options.some((o) => typeof o !== "string" || o.length > 64 || !o.trim() || /[\r\n{}]/.test(o)))
    )
      throw Error("请填写 1–40 个不同的选项。");
    if (f.kind !== "choice" && f.options !== undefined) throw Error("只有下拉框可以配置选项。");
    if (f.kind !== "range" && [f.min, f.max, f.step].some((v) => v !== undefined))
      throw Error("仅滑块使用范围。");
  }
}
export function normalizedValue(f: Field, value: string) {
  const s = value.trim(),
    unit = f.unit?.trim() ?? "";
  const suffix = unit ? " " + unit : "";
  if (f.kind === "choice" && !f.options?.includes(s)) throw Error("请检查「" + f.name + "」的选项。");
  try {
    if (f.kind === "series") return numericList(s, unit).join(", ") + suffix;
    if (f.kind === "number" || f.kind === "range") {
      const n = numeric(unit && s.endsWith(unit) ? s.slice(0, -unit.length) : s);
      if (f.kind === "range") {
        const idx = (n - f.min!) / f.step!;
        if (n < f.min! || n > f.max! || Math.abs(Math.round(idx) - idx) > 1e-7)
          throw Error("超出滑块范围或步长。");
      }
      return n + suffix;
    }
  } catch (err) {
    throw Error("「" + f.name + "」" + (err instanceof Error ? err.message : "数值无效。"));
  }
  return s;
}
// Only an explicit field label ends a value. Commas within lists are data.
export function argumentsFor(args: string, names: string[]) {
  const values = new Map<string, string>();
  if (!args || !names.length) return values;
  if (names.length === 1) {
    values.set(names[0], args.replace(new RegExp("^" + names[0] + "\\s*(?:是|为|[=：:])\\s*"), ""));
    return values;
  }
  const labels = [
    ...args.matchAll(
      new RegExp(
        "(?:^|[，,；;\\n、\\s])\\s*(" +
          [...names].sort((a, b) => b.length - a.length).join("|") +
          ")\\s*[=：:是为]\\s*",
        "gu",
      ),
    ),
  ];
  if (labels.length) {
    if (args.slice(0, labels[0].index).trim()) throw Error("请为每个参数注明名称。");
    for (const [i, m] of labels.entries()) {
      if (values.has(m[1])) throw Error("参数「" + m[1] + "」出现多次，请合并后再试。");
      values.set(m[1], args.slice(m.index! + m[0].length, labels[i + 1]?.index ?? args.length).trim());
    }
  } else {
    const chunks = args.split(/[;；\n]/.test(args) ? /[;；\n]/ : /[,，]/);
    if (chunks.length === names.length) names.forEach((name, i) => values.set(name, chunks[i].trim()));
    else throw Error("请用分号分隔各输入项，或写成「" + names.map((n) => n + "=…").join("；") + "」。");
  }
  return values;
}
export function matrixRows(names: string[], lists: number[][], method: "product" | "paired") {
  if (
    !names.length ||
    lists.length !== names.length ||
    lists.some((list) => !list.length || list.some((x) => !Number.isFinite(x)))
  )
    throw Error("请为每一列填写数值。");
  if (method === "paired") {
    if (lists.some((v) => v.length !== lists[0].length)) throw Error("按行配对时，各列的数值个数必须相同。");
    if (lists[0].length > 10000) throw Error("请将组合控制在一万组内。");
    return lists[0].map((_, i) => lists.map((v) => v[i]));
  }
  if (lists.reduce((n, v) => n * v.length, 1) > 10000) throw Error("请将组合控制在一万组内。");
  return lists.reduce<number[][]>(
    (rows, values) => rows.flatMap((row) => values.map((v) => [...row, v])),
    [[]],
  );
}
