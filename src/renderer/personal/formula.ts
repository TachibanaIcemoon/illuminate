import { parseMath, scalar } from "../../shared/calculator/expression";
import { numericList, type Field } from "./fields";
export function compileFormula(text: string, names: string[]) {
  if (!names.length) throw Error("公式至少需要一个 {{输入项}}。");
  const expression = text
    .trim()
    .replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key) => "(v" + (names.indexOf(key.trim()) + 1) + ")");
  const parsed = parseMath(expression);
  if (parsed.right || parsed.symbols.some((n) => !names.some((_, i) => n === "v" + (i + 1))))
    throw Error("请只填写等号右侧的表达式，用 {{名称}} 引用参数。");
  return parsed.left;
}
export function computeFormula(text: string, fields: Field[], values: Map<string, string>) {
  const parsed = compileFormula(
    text,
    fields.map((f) => f.name),
  );
  const cols = fields.map((f) => {
    const s = values.get(f.name)?.trim();
    if (!s) throw Error("待填写 · " + f.name);
    const data = numericList(s, f.unit);
    if (
      f.kind === "range" &&
      data.some(
        (v) =>
          v < f.min! ||
          v > f.max! ||
          Math.abs((v - f.min!) / f.step! - Math.round((v - f.min!) / f.step!)) > 1e-7,
      )
    )
      throw Error(f.name + " 超出范围或步长。");
    return data;
  });
  const n = Math.max(...cols.map((c) => c.length));
  if (n > 10000 || cols.some((c) => c.length !== 1 && c.length !== n))
    throw Error("列表长度需一致，单个数值会用于每一行。最多一万行。");
  return Array.from({ length: n }, (_, i) => {
    const row = cols.map((c) => c[c.length === 1 ? 0 : i]);
    const binding = Object.fromEntries(row.map((x, k) => ["v" + (k + 1), x]));
    try {
      return [...row, scalar(parsed, binding)];
    } catch (e) {
      throw Error("第 " + (i + 1) + " 行 · " + (e as Error).message);
    }
  });
}
export function detectFormula(body: string) {
  const match = body.match(
    /^(?:每次)?(?:我)?(?:输入|填写|给出)\s*([^，,。\n]{1,72})[，,。]\s*(?:按|按照|用|计算)?\s*(?:公式|算式)(?:为|是|计算)?[：:=\s]*(.+)$/,
  );
  if (!match) return;
  const names = match[1].split(/和|、|与|及/).map((n) => n.trim());
  if (
    !names.length ||
    new Set(names).size !== names.length ||
    names.some((n) => !/^[\p{L}\p{N}]{1,18}$/u.test(n))
  )
    return;
  const value = match[2]
    .split(/[=＝]/)
    .at(-1)!
    .trim()
    .replace(/[。!！]$/, "");
  const formula = value.replace(
    new RegExp([...names].sort((a, b) => b.length - a.length).join("|"), "gu"),
    (key) => "{{" + key + "}}",
  );
  if (!names.every((n) => formula.includes("{{" + n + "}}"))) return;
  return { formula, names };
}
