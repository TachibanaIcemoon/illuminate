import { numeric } from "./fields";

export async function tableFromFile(file: File) {
  if (!/\.(?:xlsx|xls|csv|tsv|txt)$/i.test(file.name)) throw Error("请选择 Excel、CSV、TSV 或文本文件。");
  if (file.size > 16 * 1024 * 1024) throw Error("文件超过 16 MiB，请截取需要分析的列。");
  if (/\.(?:csv|tsv|txt)$/i.test(file.name)) return tableFromText(await file.text());
  const x = await import("xlsx");
  const book = x.read(await file.arrayBuffer(), {
    type: "array",
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    sheetRows: 10002,
  });
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    const range = x.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"] ?? "A1");
    if (range.e.c - range.s.c > 127 || range.e.r - range.s.r > 10000)
      throw Error("请选择不超过 128 列、10000 行观测的表格。");
    const rows = x.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      blankrows: false,
      defval: "",
      raw: true,
    });
    return { name, rows: rows.map((row) => row.map((v) => String(v ?? ""))) };
  }).filter((t) => t.rows.length);
}
export async function tableFromText(raw: string) {
  if (!raw.trim()) throw Error("尚无数据。");
  const x = await import("xlsx");
  const text = raw.trim().replace(/^\uFEFF/, "");
  const sep = text.includes("\t")
    ? "\t"
    : text.includes(",")
      ? ","
      : text.includes("，")
        ? "，"
        : text.includes(";")
          ? ";"
          : "";
  const rows = sep
    ? x.utils.sheet_to_json<string[]>(
        x.read(text, { type: "string", raw: true, FS: sep, cellFormula: false }).Sheets.Sheet1,
        { header: 1, blankrows: false, defval: "", raw: true },
      )
    : text.split(/\r?\n/).map((s) => s.trim().split(/\s+/));
  if (!rows?.length || rows.length > 10001 || rows.some((row) => row.length > 128))
    throw Error("请提供不超过 128 列和 10000 行观测的数据。");
  return [{ name: "数据", rows: rows.map((row) => row.map((v) => String(v ?? "").trim())) }];
}
export function splitTable(rows: string[][], header: boolean) {
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  const labels = Array.from({ length: width }, (_, i) =>
    header && rows[0]?.[i]?.trim() ? rows[0][i].trim() : "列 " + (i + 1),
  );
  return { labels, values: rows.slice(header ? 1 : 0) };
}
export type Model = {
  order: number;
  name: string;
  rate: number;
  intercept: number;
  score: number;
  rmse: number;
  values: number[];
  valid: boolean;
};
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
export function concentration(m: Pick<Model, "order" | "intercept" | "rate">, time: number) {
  const v = m.intercept + (m.order === 2 ? 1 : -1) * m.rate * time;
  return m.order === 0 ? v : m.order === 1 ? Math.exp(v) : 1 / v;
}
export function fitKinetics(rows: string[][], x: number, y: number) {
  if (x === y || x < 0 || y < 0) throw Error("时间和浓度需要选择不同的列。");
  const data = rows
    .map((row, i) => {
      try {
        const t = numeric(row[x]),
          c = numeric(row[y]);
        if (t < 0 || c <= 0) throw Error();
        return { t, c, source: i + 1 };
      } catch {
        throw Error("第 " + (i + 1) + " 条记录需要非负时间和正浓度，请检查空值与单位。");
      }
    })
    .sort((a, b) => a.t - b.t);
  if (new Set(data.map((r) => r.t)).size < 3) throw Error("请至少输入三个不同的时间点。");
  const time = data.map((p) => p.t),
    conc = data.map((p) => p.c),
    tm = mean(time),
    cm = mean(conc);
  const ssT = time.reduce((v, t) => v + (t - tm) ** 2, 0),
    ssC = conc.reduce((v, c) => v + (c - cm) ** 2, 0);
  if (!ssC || !ssT) throw Error("时间与浓度都需要有变化。");
  const models: Model[] = [];
  // Estimate in the linearized domains but compare all residuals on the original C scale.
  for (const order of [0, 1, 2]) {
    const z = conc.map((c) => (order === 0 ? c : order === 1 ? Math.log(c) : 1 / c)),
      zm = mean(z);
    const m = z.reduce((v, n, i) => v + (time[i] - tm) * (n - zm), 0) / ssT;
    const intercept = zm - m * tm,
      rate = order === 2 ? m : -m;
    const values = time.map((t) => concentration({ order, intercept, rate }, t));
    const sse = values.reduce((v, c, i) => v + (c - conc[i]) ** 2, 0);
    const score = 1 - sse / ssC,
      rmse = Math.sqrt(sse / values.length);
    const valid =
      rate >= 0 &&
      values.every((c) => Number.isFinite(c) && c >= 0) &&
      [score, rmse, rate, intercept].every(Number.isFinite);
    models.push({
      order,
      name: ["零级", "一级", "二级"][order],
      rate,
      intercept,
      score,
      rmse,
      values,
      valid,
    });
  }
  const best = models.filter((m) => m.valid).sort((a, b) => b.score - a.score)[0];
  return { data, models, best };
}

export function describe(rows: string[][], col: number, by: number) {
  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const key = by === -1 ? "全部" : r[by]?.trim();
    if (!key) throw Error("第 " + (i + 1) + " 条记录缺少分组。");
    let value: number;
    try {
      value = numeric(r[col]);
    } catch {
      throw Error("第 " + (i + 1) + " 条记录缺少有效数值。");
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(value);
  });
  if (!groups.size) throw Error("表格没有有效的数据行。");
  return Array.from(groups, ([key, series]) => {
    const a = mean(series),
      n = series.length,
      sd = n > 1 ? Math.sqrt(series.reduce((v, x) => v + (x - a) ** 2, 0) / (n - 1)) : null;
    if (!Number.isFinite(a) || (sd !== null && !Number.isFinite(sd))) throw Error("数值超出计算范围。");
    const sorted = [...series].sort((a, b) => a - b);
    return {
      key,
      n,
      avg: a,
      sd,
      se: sd === null ? null : sd / Math.sqrt(n),
      median: (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2,
    };
  });
}
export async function workbook(rows: (string | number)[][]) {
  const x = await import("xlsx");
  const sheet = x.utils.aoa_to_sheet(rows);
  const book = x.utils.book_new();
  x.utils.book_append_sheet(book, sheet, "计算结果");
  const bytes = x.write(book, { type: "array", bookType: "xlsx" });
  const reopen = x.read(bytes, { type: "array", cellFormula: true });
  const check = reopen.Sheets[reopen.SheetNames[0]];
  for (let i = 0; i < rows.length; i++)
    for (let k = 0; k < rows[i].length; k++) {
      const v = check[x.utils.encode_cell({ r: i, c: k })],
        expected = rows[i][k];
      if (
        v?.f ||
        (typeof expected === "number"
          ? typeof v?.v !== "number" || Math.abs(v.v - expected) > Math.max(1, Math.abs(expected)) * 1e-12
          : (v?.v ?? "") !== expected)
      )
        throw Error("导出复核失败，请检查第 " + (i + 1) + " 行。");
    }
  return new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
export const format = (value: number | null) =>
  value === null || !Number.isFinite(value) ? "—" : String(+value.toPrecision(6));
export function kineticsScript(data: { t: number; c: number }[]) {
  if (!data.every((p) => Number.isFinite(p.t) && Number.isFinite(p.c))) throw Error("含无效数值。");
  return (
    [
      "# Linearized least squares. R2 and RMSE are measured on the concentration scale.",
      "from math import log, exp, sqrt",
      "from statistics import fmean",
      "t = " + JSON.stringify(data.map((p) => p.t)),
      "c = " + JSON.stringify(data.map((p) => p.c)),
      "mt, mc = fmean(t), fmean(c)",
      "for order in (0,1,2):",
      "    z = [v if order == 0 else log(v) if order == 1 else 1/v for v in c]",
      "    mz = fmean(z)",
      "    slope = sum((a-mt)*(b-mz) for a,b in zip(t,z))/sum((a-mt)**2 for a in t)",
      "    intercept = mz - slope*mt",
      "    k = slope if order == 2 else -slope",
      "    try:",
      "        y = [intercept+slope*x for x in t]",
      "        fit = [v if order == 0 else exp(v) if order == 1 else 1/v for v in y]",
      "        ss = sum((a-b)**2 for a,b in zip(c,fit))",
      "        print(order, 'k', k, 'R2', 1-ss/sum((v-mc)**2 for v in c), 'RMSE', sqrt(ss/len(c)), 'valid', min(fit)>=0 and k>=0)",
      "    except (ZeroDivisionError, OverflowError):",
      "        print(order, 'invalid model')",
    ].join("\n") + "\n"
  );
}
