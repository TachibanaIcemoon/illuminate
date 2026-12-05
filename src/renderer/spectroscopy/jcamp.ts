import { numeric } from "../scientific/parsers";
import { makeID, type PlotPoint } from "../scientific/types";
import { inferKind, spectrumKinds, type Spectrum } from "./types";

const NUMBER = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";
const SQZ = "@ABCDEFGHIabcdefghi",
  DIF = "%JKLMNOPQRjklmnopqr",
  DUP = "STUVWXYZs";
export function decodeJCAMP(text: string): number[] {
  const tokens = new RegExp(`[@A-Ia-i%J-Rj-rS-Zs][0-9.]*|${NUMBER}`, "g");
  const values: number[] = [];
  let end = 0,
    previous: { value: number; difference: boolean } | undefined;
  for (const match of text.matchAll(tokens)) {
    if (!/^[\s,;]*$/.test(text.slice(end, match.index)))
      throw new Error("JCAMP-DX含不支持的压缩字符。");
    end = match.index + match[0].length;
    const token = match[0],
      head = token[0],
      tail = token.slice(1),
      dup = DUP.indexOf(head);
    if (dup >= 0) {
      const count = Number(`${dup + 1}${tail}`);
      if (!previous || !Number.isInteger(count) || count < 1 || count > 500_000)
        throw new Error("JCAMP-DX DUP记录无效。");
      for (let i = 1; i < count; i++)
        values.push(
          previous.difference
            ? values.at(-1)! + previous.value
            : previous.value,
        );
    } else {
      const sqz = SQZ.indexOf(head),
        dif = DIF.indexOf(head),
        difference = dif >= 0;
      const index = sqz >= 0 ? sqz : dif;
      const raw =
        index >= 0 ? `${index <= 9 ? index : `-${index - 9}`}${tail}` : token;
      const number = numeric(raw);
      if (number === null || (difference && !values.length))
        throw new Error("JCAMP-DX压缩数值无效或差分缺少基值。");
      values.push(difference ? values.at(-1)! + number : number);
      previous = { value: number, difference };
    }
    if (values.length > 500_000) throw new Error("JCAMP-DX解压超过50万点。");
  }
  if (!/^[\s,;]*$/.test(text.slice(end)))
    throw new Error("JCAMP-DX含不支持的压缩字符。");
  return values;
}
export function parseJCAMP(text: string, filename: string): Spectrum[] {
  const spectra: Spectrum[] = [];
  let metadata: Record<string, string> = {},
    rows: string[] = [],
    format = "",
    ended = false;
  const flush = () => {
    if (!rows.length) {
      metadata = {};
      format = "";
      return;
    }
    if (!ended) throw new Error("JCAMP-DX缺少END记录。");
    const get = (key: string, fallback: number) => {
      if (metadata[key] === undefined) return fallback;
      const value = numeric(metadata[key]);
      if (value === null) throw new Error(`JCAMP-DX ${key}数值无效。`);
      return value;
    };
    const xf = get("XFACTOR", 1),
      yf = get("YFACTOR", 1),
      n = get("NPOINTS", 0);
    if (!xf || !Number.isInteger(n) || n < 0 || n > 500_000)
      throw new Error("JCAMP-DX点数或XFACTOR无效。");
    const first = get("FIRSTX", 0),
      last = get("LASTX", first),
      delta = get("DELTAX", n > 1 ? (last - first) / (n - 1) : 0);
    const points: PlotPoint[] = [],
      seen = new Map<number, number>();
    for (const row of rows) {
      if (format === "XYDATA") {
        const token = new RegExp(`^\\s*${NUMBER}`).exec(row)?.[0],
          anchor = numeric(token);
        if (!token || anchor === null || delta === 0 || !Number.isFinite(delta))
          throw new Error("JCAMP-DX等间隔数据缺少有效X锚点或步长。");
        decodeJCAMP(row.slice(token.length)).forEach((y, i) => {
          const anchorIndex = Math.round((anchor * xf - first) / delta),
            x = first + (anchorIndex + i) * delta,
            value = y * yf;
          if (!Number.isFinite(x) || !Number.isFinite(value))
            throw new Error("JCAMP-DX数值溢出。");
          const previous = seen.get(x);
          if (previous !== undefined) {
            if (
              Math.abs(previous - value) >
              1e-6 * Math.max(1, Math.abs(previous))
            )
              throw new Error("JCAMP-DX差分校验点不一致。");
          } else {
            seen.set(x, value);
            points.push({ x, y: value });
          }
        });
      } else {
        const values = [...row.matchAll(new RegExp(NUMBER, "g"))].map((match) =>
          Number(match[0]),
        );
        if (!values.length || values.length % 2)
          throw new Error("JCAMP-DX XYPOINTS/PEAK TABLE需要成对ASCII X/Y值。");
        for (let i = 0; i < values.length; i += 2)
          points.push({ x: values[i] * xf, y: values[i + 1] * yf });
      }
      if (points.length > 500_000) throw new Error("单谱超过50万点。");
    }
    if (n && points.length !== n)
      throw new Error(`JCAMP-DX点数与NPOINTS不符（${points.length}/${n}）。`);
    const kind = inferKind(
      `${metadata.DATATYPE ?? ""} ${metadata.XUNITS ?? ""} ${metadata.TITLE ?? ""}`,
    );
    spectra.push({
      id: makeID(),
      title: metadata.TITLE || filename,
      kind,
      xLabel: metadata.XUNITS || spectrumKinds[kind].axis,
      yLabel: metadata.YUNITS || "强度",
      points,
      sticks: format === "PEAKTABLE",
      metadata,
      notes: [],
    });
    metadata = {};
    rows = [];
    format = "";
    ended = false;
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.split("$$")[0].trim(),
      match = /^##([^=]+)=(.*)$/.exec(line);
    if (match) {
      const key = match[1].toUpperCase().replace(/[\s_]/g, ""),
        value = match[2].trim();
      if (key === "TITLE" && rows.length) flush();
      if (key === "NTUPLES" || key === "DATATABLE")
        throw new Error("目前支持1D JCAMP-DX；二维NTUPLES请导出数值表。");
      if (["XYDATA", "XYPOINTS", "PEAKTABLE"].includes(key)) {
        format = key;
        if (key === "XYDATA" && !value.toUpperCase().includes("X++"))
          throw new Error("未识别的JCAMP-DX XYDATA编码。");
      } else if (key === "END") {
        ended = true;
        flush();
      } else metadata[key] = value;
    } else if (format && line) rows.push(line);
  }
  if (rows.length) flush();
  return spectra;
}
