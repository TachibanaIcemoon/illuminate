import { decodeText, decompress } from "../scientific/archive";
import { numeric, parseScientificText, readDelimitedFile, TABLE_STREAM_THRESHOLD } from "../scientific/parsers";
import { numericColumns } from "../scientific/math";
import { makeID, type NumericTable, type PlotPoint } from "../scientific/types";
import { parseJCAMP } from "./jcamp";
import { readMzML, readOmnicSPA } from "./readers";
import { inferKind, spectrumKinds, type Spectrum } from "./types";

function fromTables(tables: NumericTable[], filename: string): Spectrum[] {
  return tables.flatMap((table) => {
    const columns = numericColumns(table),
      x = columns[0];
    if (columns.length < 2) return [];
    return columns.slice(1).map((y) => {
      const kind = inferKind(`${filename} ${table.columns.join(" ")}`);
      return {
        id: makeID(),
        title:
          columns.length > 2
            ? `${table.title} · ${table.columns[y]}`
            : table.title,
        kind,
        xLabel: table.columns[x],
        yLabel: table.columns[y],
        sticks: false,
        metadata: {
          identification:
            kind === "generic"
              ? "谱种未确定；文件没有可识别的谱种信息。"
              : "由文件名或表头关键词推测谱种，请核对原始实验信息。",
        },
        notes: [...table.notes],
        points: table.rows.flatMap((row) =>
          row[x] === null || row[y] === null
            ? []
            : [{ x: row[x]!, y: row[y]! }],
        ),
      };
    });
  });
}
export function validateSpectra(spectra: Spectrum[]): Spectrum[] {
  if (
    !spectra.length ||
    spectra.length > 2000 ||
    spectra.reduce((sum, item) => sum + item.points.length, 0) > 1_000_000
  )
    throw new Error("未找到谱图，或超过2000条谱/100万个总数据点。");
  if (
    spectra.some(
      (spectrum) =>
        !spectrum.points.length ||
        spectrum.points.length > 500_000 ||
        spectrum.points.some(
          (point) => !Number.isFinite(point.x) || !Number.isFinite(point.y),
        ),
    )
  )
    throw new Error("谱图为空、数值无效或超过50万点。");
  return spectra;
}
export function parseMass(
  text: string,
  filename: string,
  mgf: boolean,
): Spectrum[] {
  const spectra: Spectrum[] = [];
  let metadata: Record<string, string> = {},
    points: PlotPoint[] = [],
    active = false,
    expected: number | undefined;
  const flush = () => {
    if (expected !== undefined && expected !== points.length)
      throw new Error("MSP峰数量与Num Peaks不符。");
    if (points.length)
      spectra.push({
        id: makeID(),
        title:
          metadata.TITLE ||
          metadata.NAME ||
          metadata.COMPOUND_NAME ||
          `${filename} · ${spectra.length + 1}`,
        kind: "mass",
        xLabel: "m/z",
        yLabel: "强度",
        points,
        sticks: true,
        metadata,
        notes: [],
      });
    if (spectra.length > 2000) throw new Error("单次最多2000条质谱。");
    metadata = {};
    points = [];
    expected = undefined;
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const raw = line.trim();
    if (mgf && raw.toUpperCase() === "BEGIN IONS") {
      if (active) throw new Error("MGF区块嵌套。");
      active = true;
      continue;
    }
    if (mgf && raw.toUpperCase() === "END IONS") {
      if (!active) throw new Error("MGF缺少BEGIN IONS。");
      flush();
      active = false;
      continue;
    }
    if (!mgf) {
      if (!raw && points.length) {
        flush();
        active = false;
        continue;
      }
      if (/^[^\d.+-][^:]*:/.test(raw)) {
        if (points.length || /^name:/i.test(raw)) flush();
        active = true;
      }
    }
    if (!active) continue;
    const separator = raw.indexOf(mgf ? "=" : ":");
    if (separator >= 0 && !/^[\d.+-]/.test(raw)) {
      const key = raw.slice(0, separator).trim().toUpperCase(),
        value = raw.slice(separator + 1).trim();
      metadata[key] = value;
      if (key === "NUM PEAKS") {
        expected = Number(value);
        if (!Number.isInteger(expected) || expected < 0 || expected > 500_000)
          throw new Error("Num Peaks无效。");
      }
    } else if (raw && !raw.startsWith("#")) {
      let quoted = false,
        start = 0;
      const entries: string[] = [];
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '"') quoted = !quoted;
        else if (raw[i] === ";" && !quoted) {
          entries.push(raw.slice(start, i));
          start = i + 1;
        }
      }
      entries.push(raw.slice(start));
      for (const entry of entries.filter((value) => value.trim())) {
        const values = entry
            .split('"')[0]
            .trim()
            .split(/[\s,]+/),
          x = numeric(values[0]),
          y = numeric(values[1]);
        if (values.length < 2 || x === null || y === null || x < 0)
          throw new Error(`质谱峰行无效：${raw.slice(0, 100)}`);
        points.push({ x, y });
        if (points.length > 500_000) throw new Error("单谱超过50万个峰。");
      }
    }
  }
  if (mgf && active) throw new Error("MGF缺少END IONS。");
  if (!mgf) flush();
  return spectra;
}
function gaussianSpectra(text: string, filename: string): Spectrum[] {
  const spectra: Spectrum[] = [];
  const tables = /Frequencies --/.test(text)
    ? parseScientificText(text, filename)
    : [];
  for (const table of tables.filter(
    (table) => table.format === "Gaussian 频率",
  )) {
    for (const [column, kind] of [
      [2, "infrared"],
      [3, "raman"],
    ] as const) {
      const points = table.rows.flatMap((row) =>
        row[1] === null || row[column] === null
          ? []
          : [{ x: row[1]!, y: row[column]! }],
      );
      if (points.length)
        spectra.push({
          id: makeID(),
          title: `${filename} · ${spectrumKinds[kind].title}`,
          kind,
          xLabel: spectrumKinds[kind].axis,
          yLabel: table.columns[column],
          points,
          sticks: true,
          metadata: {},
          notes: [
            "Gaussian计算离散振动谱；保留负频率，Raman列为活性，非实验强度。未自动频率缩放。",
          ],
        });
    }
  }
  const excited: PlotPoint[] = [];
  for (const line of text
    .split("\n")
    .filter((line) => line.includes("Excited State"))) {
    const x = numeric(/([-+0-9.eEdD]+)\s+nm/.exec(line)?.[1]),
      y = numeric(/f=\s*([-+0-9.eEdD]+)/.exec(line)?.[1]);
    if (x !== null && y !== null) excited.push({ x, y });
  }
  if (excited.length)
    spectra.push({
      id: makeID(),
      title: `${filename} · UV–Vis`,
      kind: "uvvis",
      xLabel: "波长 (nm)",
      yLabel: "振子强度",
      points: excited,
      sticks: true,
      metadata: {},
      notes: ["TDDFT离散跃迁；未转换为绝对摩尔吸光系数。"],
    });
  return spectra;
}
export function parseSpectralText(text: string, filename: string): Spectrum[] {
  let spectra: Spectrum[];
  if (/\.(jdx|dx)$/i.test(filename) || /##JCAMP/i.test(text))
    spectra = parseJCAMP(text, filename);
  else if (/\.mgf$/i.test(filename) || /BEGIN IONS/i.test(text))
    spectra = parseMass(text, filename, true);
  else if (/\.msp$/i.test(filename)) spectra = parseMass(text, filename, false);
  else if (/Frequencies --|Excited State/.test(text))
    spectra = gaussianSpectra(text, filename);
  else
    spectra = fromTables(
      parseScientificText(
        text,
        /\.(xy|asc|xrd|xps)$/i.test(filename) ? `${filename}.txt` : filename,
      ),
      filename,
    );
  return validateSpectra(spectra);
}
export async function readSpectralBytes(
  input: Uint8Array,
  filename: string,
): Promise<Spectrum[]> {
  let bytes = input,
    name = filename;
  if (bytes.length > 64 * 1024 * 1024)
    throw new Error("单个谱图文件上限为64 MB。");
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    bytes = await decompress(bytes, "gzip");
    name = name.replace(/\.gz$/i, "");
  }
  if (
    /\.spa$/i.test(name) ||
    new TextDecoder()
      .decode(bytes.subarray(0, 18))
      .startsWith("Spectral Data File")
  )
    return validateSpectra([readOmnicSPA(bytes, name)]);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { readWorkbook } = await import("../scientific/parsers");
    return validateSpectra(fromTables(await readWorkbook(bytes, name), name));
  }
  const text = decodeText(bytes);
  if (
    /\.mzml$/i.test(name) ||
    /<(?:\w+:)?(?:indexed)?mzML\b/i.test(text.slice(0, 4096))
  )
    return validateSpectra(await readMzML(text, name));
  return parseSpectralText(text, name);
}
export async function readSpectralFile(
  source: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<Spectrum[]> {
  if (source.size > TABLE_STREAM_THRESHOLD) {
    const tables = await readDelimitedFile(source, filename, signal);
    if (tables) return validateSpectra(fromTables(tables, filename));
  }
  if (source.size > 64 * 1024 * 1024)
    throw new Error("此谱图格式须整份读取，最多支持 64 MiB。大型数值谱图可另存为 CSV 或 TSV。");
  return readSpectralBytes(
    new Uint8Array(await source.arrayBuffer()),
    filename,
  );
}
