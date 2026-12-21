import type { MathResult } from "../../shared/calculator/protocol";
import { downloadBlob, downloadText } from "../utils/download";
import { quoteCSV } from "../scientific/math";
import type { Calculation, Viewport } from "./document";
import { axisTitle } from "./document";
import { plottedAxes, type Sheet } from "./evaluate";
import { candidateCurves } from "./residuals";

export interface ExportRange {
  from: number;
  to: number;
  step: number;
}
export const exportRangeFor = (v: Viewport): ExportRange => ({
  from: v.x0,
  to: v.x1,
  step: +((v.x1 - v.x0) / 500).toPrecision(10),
});
/** Imported headers can contain filesystem or credential text. Never use such text as a filename. */
export function exportLabel(s: string, fallback = "数据") {
  if (
    /(?:[a-z]:[\\/]|\\\\|file:\/\/|\/(?:users|home|mnt|var|private|tmp|opt|volumes)\/|(?:sk-|gh[pousr]_|github[_-]pat[_-])[a-z0-9_-]{10,}|(?:api[_ -]?key|token|password|authorization|cookie|密钥|密码|口令)\s*[:=：]|\bbearer\s+\S{6,})/i.test(
      s,
    )
  )
    return fallback;
  return s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
}
export function exportName(doc: Calculation) {
  const name = exportLabel(doc.title, "计算结果")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 90);
  return name && !/^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ? name : "计算结果";
}
function field(v: string | number | null | undefined) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  // Formula-like headers in an imported table must stay plain text in spreadsheets.
  const label = exportLabel(v);
  return quoteCSV(/^[\s]*[=+@-]/.test(label) ? "'" + label : label);
}
export function calculationCSV(doc: Calculation, sheet: Sheet, range: ExportRange, result?: MathResult) {
  const { from, to, step } = range;
  if (![from, to, step].every(Number.isFinite) || from >= to || step <= 0)
    throw Error("请填写有效的起止范围和正步长。");
  const count = Math.floor((to - from) / step + 1e-10) + 1;
  if (!Number.isSafeInteger(count) || count > 200000) throw Error("导出点太多，请增大采样步长。");
  if (from + step === from) throw Error("采样步长小于当前范围可区分的数值间隔。");
  const active = sheet.curves.filter((c) => !c.hidden);
  const csv: string[] = [];
  const row = (...items: (string | number | undefined | null)[]) => csv.push(items.map(field).join(","));
  const { x, xUnit, y, yUnit } = plottedAxes(doc, sheet);
  row("source", "row", axisTitle(x, xUnit), axisTitle(y, yUnit), ...active.map((c) => c.label), "说明");
  const meta = (text: string) => row("meta", null, null, null, ...active.map(() => null), text);
  meta("角度制 " + doc.angle.toUpperCase() + " · 起点 " + from + " · 终点上限 " + to + " · 步长 " + step);
  const params = [...new Set([...sheet.parameterNames, ...(doc.model ? Object.keys(doc.parameters) : [])])];
  if (params.length) meta(params.map((k) => k + "=" + (doc.parameters[k]?.value ?? 1)).join(" · "));
  if (sheet.model.formula) meta(sheet.model.formula + " · " + sheet.model.conditions);
  if (doc.observations) {
    const data = doc.observations;
    if (data.source)
      meta(
        "选区列 " +
          (data.source.x + 1) +
          " 和 " +
          (data.source.y + 1) +
          " · 数据版本 " +
          data.source.updatedAt,
      );
    data.table.rows.forEach(([a, b], i) =>
      row(
        data.origin === "sample" ? "simulated" : "observed",
        data.rows[i],
        a,
        b,
        ...active.map(() => null),
        a === null || b === null ? "缺失，未参与拟合" : "",
      ),
    );
    if (doc.residuals) {
      const included = new Set(candidateCurves(active));
      if (included.size) {
        meta("残差 = 观测值 − 预测值，仅比较各模型共同有效的观测行");
        data.table.rows.forEach(([x, y], i) => {
          if (x == null || y == null) return;
          const delta = active.map((c) => (included.has(c) ? y - c.evaluate(x) : null));
          if (delta.every((v) => v === null || Number.isFinite(v)))
            row("residual", data.rows[i], x, y, ...delta, null);
        });
      }
    }
  }
  if (sheet.fit) {
    meta(
      sheet.fit.line.label +
        " · m=" +
        sheet.fit.m +
        " · b=" +
        sheet.fit.b +
        (sheet.fit.rSquared === undefined ? "" : " · R²=" + sheet.fit.rSquared),
    );
    if (doc.response !== undefined && sheet.fit.concentration !== undefined)
      row(
        "inverse",
        null,
        sheet.fit.concentration,
        doc.response,
        ...active.map(() => null),
        sheet.fit.extrapolated ? "外推" : "范围内反算",
      );
  }
  if (active.length) {
    for (let i = 0; i < count; i++) {
      const at = from + step * i;
      row(
        "prediction",
        i + 1,
        at,
        null,
        ...active.map((c) => (c.vertical === undefined ? c.evaluate(at) : null)),
        null,
      );
    }
    active.forEach((c) => {
      if (c.vertical !== undefined) meta("垂直线 " + c.label + " · x=" + c.vertical);
    });
  }
  sheet.rows.forEach((r, i) => {
    if (r.value !== undefined) row("scalar", i + 1, null, r.value, ...active.map(() => null), r.line.text);
  });
  if (result) {
    if (result.kind === "ode") {
      meta("DOP853 数值解 · 输出网格 " + result.points.length + " 点 · 预测行为分段线性插值");
      result.points.forEach(([x, y], i) => row("ode", i + 1, x, y, ...active.map(() => null), null));
      meta("RK45 交叉复算最大差 " + result.error);
      if (doc.ode) meta("步长上限 " + doc.ode.step + " · 相对容差 " + doc.ode.tolerance);
    } else if (result.kind === "matrix") {
      const data = sheet.request?.task;
      if (data?.operation === "matrix") {
        const grid = (name: string, values?: number[][]) =>
          values?.forEach((line, i) => line.forEach((val, j) => row(name, i + 1, j + 1, val, "列号、数值")));
        grid("A", data.a);
        grid("B", data.b);
        grid("result", result.values);
        if (result.eigenvalues)
          result.eigenvalues.forEach(([re, im], i) => row("eigen", i + 1, re, im, "实部、虚部"));
      }
    }
    if (result.kind === "solve")
      for (const z of result.roots)
        row("root", null, z.real, z.imag ?? 0, ...active.map(() => null), "实部、虚部 · 残差 " + z.residual);
    if (result.kind !== "ode") meta(JSON.stringify(result));
  }
  for (const note of sheet.notices) meta(note);
  return "\uFEFF" + csv.join("\r\n") + "\r\n";
}

export function chartSource(svg: SVGSVGElement, doc: Calculation, sheet: Sheet) {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll("[data-screen-only]").forEach((el) => el.remove());
  clone.removeAttribute("style");
  clone.removeAttribute("class");
  clone.removeAttribute("aria-label");
  clone.querySelectorAll("[data-line-id]").forEach((el) => el.removeAttribute("data-line-id"));
  clone.querySelectorAll("text,title").forEach((el) => {
    el.textContent = exportLabel(el.textContent ?? "");
  });
  const width = svg.viewBox.baseVal.width,
    height = svg.viewBox.baseVal.height;
  if (width < 1 || height < 1) throw Error("请先打开并显示坐标图。");
  const ns = "http://www.w3.org/2000/svg";
  const root = document.createElementNS(ns, "svg");
  const build = (name: string, attributes: Record<string, string | number>, text?: string) => {
    const el = document.createElementNS(ns, name);
    Object.entries(attributes).forEach(([k, v]) => el.setAttribute(k, String(v)));
    if (text) el.textContent = exportLabel(text);
    root.append(el);
    return el;
  };
  const bg = clone.querySelector("rect")?.getAttribute("fill") ?? "#ffffff";
  const ink = clone.querySelector("g[font-size]")?.getAttribute("fill") ?? "#172f53";
  const cleanTitle = exportLabel(doc.title, "函数图");
  build("title", {}, cleanTitle);
  build(
    "desc",
    {},
    [
      ...sheet.curves.filter((c) => !c.hidden).map((c) => c.label),
      sheet.model.conditions,
      doc.axes.xUnit,
      doc.axes.yUnit,
      ...sheet.facts.map((f) => f.name + " " + f.value),
    ]
      .filter(Boolean)
      .join(" · "),
  );
  const paper = build("rect", { width, fill: bg });
  const font = "Segoe UI, Microsoft YaHei UI, sans-serif";
  root.setAttribute("font-family", font);
  const ctx = document.createElement("canvas").getContext("2d");
  const measure = (s: string, n = 13) => {
    if (!ctx) return s.length * n;
    ctx.font = n + "px " + font;
    return ctx.measureText(s).width;
  };
  let title = cleanTitle;
  while (title.length > 1 && measure(title, 17) > width - 68) title = title.slice(0, -1);
  build(
    "text",
    { x: 16, y: 25, "font-size": 16, "font-weight": 600, fill: ink },
    title + (title === cleanTitle ? "" : "…"),
  );
  let x = 16,
    y = 49;
  function legend(raw: string, color: string, dashed: boolean, dots = false) {
    const label = exportLabel(raw);
    let name = label;
    while (name.length > 1 && measure(name) > width - 88) name = name.slice(0, -1);
    if (label !== name) name += "…";
    const advance = 53 + measure(name);
    if (x !== 16 && x + advance > width) {
      x = 16;
      y += 23;
    }
    if (dots) build("circle", { cx: x + 11, cy: y - 4, r: 4, fill: color });
    else
      build("line", {
        x1: x,
        y1: y - 4,
        x2: x + 23,
        y2: y - 4,
        stroke: color,
        "stroke-width": 2.6,
        "stroke-dasharray": dashed ? "6 4" : "none",
      });
    build("text", { x: x + 30, y, "font-size": 13, fill: ink }, name);
    x += advance;
  }
  for (const c of sheet.curves.filter((c) => !c.hidden)) {
    const stroke = Array.from(svg.querySelectorAll("[data-line-id]"))
      .find((el) => el.getAttribute("data-line-id") === c.id)
      ?.getAttribute("stroke");
    legend(
      c.role === "fit" && sheet.fit ? c.label + " · " + sheet.fit.label : c.label,
      stroke || c.color,
      c.dashed,
    );
  }
  if (doc.observations)
    legend(
      doc.observations.origin === "sample" ? "模拟样本" : "观测数据",
      bg === "#ffffff" ? "#ae520f" : "#ffb268",
      false,
      true,
    );
  const offset = y + 14;
  clone.setAttribute("x", "0");
  clone.setAttribute("y", String(offset));
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  clone.setAttribute("overflow", "hidden");
  root.append(clone);
  root.setAttribute("viewBox", "0 0 " + width + " " + (height + offset));
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height + offset));
  paper.setAttribute("height", String(height + offset));
  return new XMLSerializer().serializeToString(root);
}
export async function downloadChart(svg: SVGSVGElement, doc: Calculation, sheet: Sheet, kind: "png" | "svg") {
  const source = chartSource(svg, doc, sheet);
  if (kind === "svg") {
    downloadText(exportName(doc) + ".svg", source, "image/svg+xml;charset=utf-8");
    return;
  }
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(3, 5000 / Math.max(image.width, image.height));
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法创建图像画布。");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!result) throw Error("无法生成 PNG 图像。");
    downloadBlob(exportName(doc) + ".png", result);
  } finally {
    URL.revokeObjectURL(url);
  }
}
