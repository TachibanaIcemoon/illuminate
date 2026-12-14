import {
  decodeText,
  decompress,
  parseXML,
  readZip,
  xmlElements,
} from "./archive";
import { makeID, type NumericTable } from "./types";

export const MAX_ROWS = 500_000,
  MAX_COLUMNS = 128,
  MAX_CELLS = 3_000_000;
export const numeric = (value: unknown): number | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim().replace(/[dD]/g, "e");
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};
export const checkSize = (rows: number, columns: number): void => {
  if (
    rows < 0 ||
    rows > MAX_ROWS ||
    columns < 1 ||
    columns > MAX_COLUMNS ||
    rows * columns > MAX_CELLS
  )
    throw new Error("数据上限为50万行、128列和300万个单元格。请先分段或采样。");
};
export function finalizeTables(tables: NumericTable[]): NumericTable[] {
  if (!tables.length) throw new Error("没有找到支持的数值记录。");
  if (
    tables.reduce(
      (sum, table) => sum + table.rows.length * table.columns.length,
      0,
    ) > MAX_CELLS
  )
    throw new Error("导入数据超过300万个单元格。");
  for (const table of tables) {
    checkSize(table.rows.length, table.columns.length);
    const used = new Set<string>();
    table.columns = table.columns.map((name, index) => {
      const base = name.trim() || `列 ${index + 1}`;
      let label = base,
        suffix = 2;
      while (used.has(label)) label = `${base} (${suffix++})`;
      used.add(label);
      return label;
    });
    if (
      !table.rows.length ||
      table.rows.some(
        (row) =>
          row.length !== table.columns.length ||
          row.some((value) => value !== null && !Number.isFinite(value)),
      )
    )
      throw new Error(`「${table.title}」的行宽或数值无效。`);
    if (!table.rows.some((row) => row.some((value) => value !== null)))
      throw new Error(`「${table.title}」没有可分析的数值。`);
  }
  return tables;
}
function table(
  title: string,
  format: string,
  columns: string[],
  rows: (number | null)[][],
  notes: string[] = [],
): NumericTable {
  return { id: makeID(), title, format, columns, rows, notes };
}
export function tableFromCells(
  input: unknown[][],
  title: string,
  format: string,
  notes: string[] = [],
  header?: boolean,
): NumericTable {
  const text = (value: unknown) =>
    typeof value === "string" || typeof value === "number" ? String(value) : "";
  const nonempty = (row: unknown[]) => row.some((value) => text(value).trim());
  let start = 0,
    end = input.length;
  while (start < end && !nonempty(input[start])) start++;
  while (end > start && !nonempty(input[end - 1])) end--;
  const first = input[start];
  if (!first) throw new Error(`数据表「${title}」为空。`);
  let width = 0;
  for (let i = start; i < end; i++) width = Math.max(width, input[i].length);
  checkSize(end - start, width);
  const hasHeader = header ?? first.every((value) => numeric(value) === null);
  const columns = Array.from({ length: width }, (_, i) =>
    hasHeader ? text(first[i]) : `列 ${i + 1}`,
  );
  const rows: (number | null)[][] = [],
    samples = new Map<number, Set<string>>();
  let missing = 0;
  for (let i = start + Number(hasHeader); i < end; i++) {
    rows.push(
      Array.from({ length: width }, (_, column) => {
        const raw = text(input[i][column]).trim(),
          number = numeric(raw);
        if (number === null) {
          missing++;
          if (raw && (samples.get(column)?.size ?? 0) < 4) {
            if (!samples.has(column)) samples.set(column, new Set());
            samples.get(column)!.add(raw.slice(0, 80));
          }
        }
        return number;
      }),
    );
  }
  const outputNotes = [...notes];
  if (missing)
    outputNotes.push(
      `${missing}个空白、文本或非有限单元格不参与统计；分类标签没有编码成数值。`,
    );
  for (const [column, values] of [...samples].slice(0, 8))
    outputNotes.push(
      `文本示例「${columns[column]}」：${[...values].join("、")}`,
    );
  return table(title, format, columns, rows, outputNotes);
}
export function parseCSV(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const flushField = () => {
    record.push(field);
    field = "";
    closed = false;
  };
  const flushRow = () => {
    flushField();
    if (record.length > 1 || record.some(Boolean)) records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closed = true;
      } else if (!field && !closed) quoted = true;
      else throw new Error("CSV引号位置无效。");
    } else if (!quoted && c === delimiter) flushField();
    else if (!quoted && c === "\n") flushRow();
    else if (closed) {
      if (!/\s/.test(c)) throw new Error("CSV闭合引号后只能跟分隔符或换行。");
    } else field += c;
  }
  if (quoted) throw new Error("CSV引号未闭合。");
  flushRow();
  return records;
}
function delimiterFor(text: string, filename: string) {
  const first =
    text.split("\n").find((line) => line.trim() && !/^\s*[#@]/.test(line)) ??
    "";
  let comma = 0,
    semi = 0,
    quoted = false;
  for (const c of /\.csv$/i.test(filename) ? text.slice(0, 65_536) : first) {
    if (c === '"') quoted = !quoted;
    if (!quoted && c === ",") comma++;
    if (!quoted && c === ";") semi++;
    if (!quoted && c === "\n") break;
  }
  return first.includes("\t")
    ? "\t"
    : semi > comma
      ? ";"
      : comma || /\.csv$/i.test(filename)
        ? ","
        : first.includes("|")
          ? "|"
          : undefined;
}

function delimitedTable(filename: string, delimiter: string | undefined, percentages = false) {
  let index = 0, cells = 0, converted = false;
  let columns: string[] = [],
    rows: (number | null)[][] = [],
    candidate: string[] = [],
    missing = 0;
  let format = /\.xvg$/i.test(filename)
    ? "GROMACS XVG"
    : delimiter === ","
      ? "CSV"
      : delimiter === "\t"
        ? "TSV"
        : "数值表格";
  let xLabel = "",
    yLabel = "";
  const legends = new Map<number, string>(),
    tables: NumericTable[] = [];
  const flush = () => {
    if (!rows.length) return;
    let labels = [...columns];
    if (format === "GROMACS XVG")
      labels = labels.map((name, i) =>
        i === 0
          ? xLabel || name
          : legends.get(i - 1) || (labels.length === 2 ? yLabel : "") || name,
      );
    const notes: string[] = [];
    if (converted) notes.push("百分比列按百分点读取。");
    if (missing)
      notes.push(`${missing}个缺失、非数值或非有限单元格记为缺失值。`);
    if (/^HILLS/i.test(filename))
      notes.push("HILLS仅按列查看；未执行sum_hills或自由能重建。");
    tables.push(
      table(
        tables.length ? `${filename} · 表 ${tables.length + 1}` : filename,
        format,
        labels,
        rows,
        notes,
      ),
    );
    rows = [];
    missing = 0;
  };
  const accept = (record: string[]) => {
    index++;
    if (record.length <= 1 && !record[0]?.trim()) return;
    const raw = record.join(" ").trim(),
      head = record[0]?.trim() ?? "";
    if (/^#!\s+FIELDS\s/.test(raw)) {
      const next = raw.split(/\s+/).slice(2);
      if (rows.length && columns.join("\0") !== next.join("\0")) flush();
      columns = next;
      format = "PLUMED";
      return;
    }
    if (head.startsWith("#")) {
      if (!rows.length) candidate = raw.replace(/^#+\s*/, "").split(/\s+/);
      return;
    }
    if (head.startsWith("@")) {
      const label = /"([^"]+)"/.exec(raw)?.[1];
      if (label) {
        if (raw.includes("xaxis")) xLabel = label;
        else if (raw.includes("yaxis")) yLabel = label;
        else {
          const legend = /s(\d+)\s+legend/.exec(raw);
          if (legend) legends.set(Number(legend[1]), label);
        }
      }
      return;
    }
    if (head === "&") {
      flush();
      return;
    }
    const values = record.map(value => {
      if (percentages && /^[+-]?\d+(?:\.\d+)?\s*%$/.test(value)) {
        converted = true;
        return numeric(value.slice(0,-1));
      }
      return numeric(value);
    });
    if (
      values.every((value) => value === null) &&
      !rows.length &&
      !columns.length
    ) {
      columns = record;
      return;
    }
    if (
      !values.some((value) => value !== null) &&
      !record.every((value) =>
        /^(?:|nan|[-+]?inf|na|n\/a|null|none)$/i.test(value.trim()),
      )
    )
      throw new Error(`第${index}行没有可识别的数值，请检查分隔符。`);
    if (!columns.length)
      columns =
        candidate.length === values.length
          ? candidate
          : values.map((_, i) => `列 ${i + 1}`);
    if (values.length !== columns.length)
      throw new Error(
        `第${index}行有${values.length}列，表头为${columns.length}列。`,
      );
    rows.push(values);
    missing += values.filter((value) => value === null).length;
    checkSize(rows.length, columns.length);
    cells += values.length;
    if (cells > MAX_CELLS) throw new Error("导入数据超过300万个单元格。");
  };
  return {
    push(text: string) {
      const records = delimiter
        ? parseCSV(text, delimiter)
        : text.split("\n").map((line) => line.trim().split(/\s+/));
      records.forEach(accept);
    },
    finish() {
      flush();
      return tables;
    },
  };
}

function parseDelimited(text: string, filename: string): NumericTable[] {
  const reader = delimitedTable(filename, delimiterFor(text, filename));
  reader.push(text);
  return reader.finish();
}

function flatten(
  object: Record<string, unknown>,
  prefix = "",
  result: Record<string, unknown> = {},
  depth = 0,
): Record<string, unknown> {
  if (depth > 8) throw new Error("JSON对象嵌套超过8层。");
  for (const key of Object.keys(object).sort()) {
    const path = prefix ? `${prefix}.${key}` : key,
      value = object[key];
    if (Object.hasOwn(result, path))
      throw new Error(`JSON嵌套字段重名：${path}`);
    if (Array.isArray(value))
      throw new Error(
        "JSON记录内嵌数组无法对应单个数值单元格，请使用独立记录表。",
      );
    if (value && typeof value === "object")
      flatten(value as Record<string, unknown>, path, result, depth + 1);
    else result[path] = value;
  }
  return result;
}
function jsonTable(
  records: unknown[],
  title: string,
  format: string,
): NumericTable {
  if (!records.length) throw new Error("JSON记录为空。");
  if (
    records[0] &&
    typeof records[0] === "object" &&
    !Array.isArray(records[0])
  ) {
    const keys = new Set<string>();
    const objects = records.map((record) => {
      if (!record || typeof record !== "object" || Array.isArray(record))
        throw new Error("JSON记录类型不一致。");
      const flat = flatten(record as Record<string, unknown>);
      Object.keys(flat)
        .sort()
        .forEach((key) => keys.add(key));
      checkSize(records.length, keys.size);
      return flat;
    });
    const columns = [...keys];
    return tableFromCells(
      [columns, ...objects.map((record) => columns.map((key) => record[key]))],
      title,
      format,
      [],
      true,
    );
  }
  if (Array.isArray(records[0])) {
    const width = records[0].length;
    if (records.some((row) => !Array.isArray(row) || row.length !== width))
      throw new Error("JSON矩阵行宽或类型不一致。");
    return tableFromCells(records as unknown[][], title, format);
  }
  return tableFromCells(
    records.map((value) => [value]),
    title,
    format,
    [],
    false,
  );
}
export function parseJSON(text: string, filename: string): NumericTable[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    const records = text
      .trim()
      .split("\n")
      .map((line, index) => {
        try {
          const item: unknown = JSON.parse(line);
          if (item && typeof item === "object" && !Array.isArray(item))
            return item;
        } catch {
          /* Report the line below. */
        }
        throw new Error(`JSONL第${index + 1}行须为完整JSON对象。`);
      });
    return [jsonTable(records, filename, "JSONL")];
  }
  if (Array.isArray(value)) return [jsonTable(value, filename, "JSON")];
  if (!value || typeof value !== "object")
    throw new Error("JSON顶层须为数组或表格对象。");
  const object = value as Record<string, unknown>,
    columns = object.columns,
    data = object.data;
  if (
    Array.isArray(columns) &&
    columns.every((column) => typeof column === "string") &&
    Array.isArray(data)
  ) {
    if (
      !data.every((row) => Array.isArray(row) && row.length === columns.length)
    )
      throw new Error("JSON data行宽与columns不一致。");
    return [
      tableFromCells(
        [columns, ...(data as unknown[][])],
        filename,
        "JSON split table",
        [],
        true,
      ),
    ];
  }
  const keys = Object.keys(object).sort();
  if (
    keys.length &&
    keys.every(
      (key) =>
        Array.isArray(object[key]) &&
        (object[key] as unknown[]).every(
          (item) => item === null || typeof item !== "object",
        ),
    )
  ) {
    const length = (object[keys[0]] as unknown[]).length;
    if (!keys.every((key) => (object[key] as unknown[]).length === length))
      throw new Error("JSON各列数组长度不一致。");
    checkSize(length, keys.length);
    return [
      tableFromCells(
        [
          keys,
          ...Array.from({ length }, (_, i) =>
            keys.map((key) => (object[key] as unknown[])[i]),
          ),
        ],
        filename,
        "JSON column table",
        [],
        true,
      ),
    ];
  }
  const arrays = keys.filter(
    (key) =>
      Array.isArray(object[key]) &&
      typeof (object[key] as unknown[])[0] === "object",
  );
  if (!arrays.length || arrays.length > 128)
    throw new Error("JSON中未找到记录数组、列数组或columns/data数值表。");
  const metadata = Object.fromEntries(
    keys
      .filter((key) => !arrays.includes(key))
      .map((key) => [key, object[key]]),
  );
  return arrays.map((key) => {
    const result = jsonTable(
      object[key] as unknown[],
      `${filename} · ${key}`,
      "JSON",
    );
    if (Object.keys(metadata).length)
      result.notes.push(
        `JSON元数据：${JSON.stringify(metadata).slice(0, 4000)}`,
      );
    return result;
  });
}

const VALUE = "([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eEdD][-+]?\\d+)?)";
const matchNumber = (pattern: string, line: string): number | null =>
  numeric(new RegExp(pattern + VALUE).exec(line)?.[1]);
const thermoHeader = (line: string) =>
  !/[,;|]/.test(line) &&
  /^(Step|Time)\s+/.test(line.trim()) &&
  line
    .trim()
    .split(/\s+/)
    .slice(1)
    .every((value) => numeric(value) === null);
export function parseGaussian(text: string, filename: string): NumericTable[] {
  let energies: (number | null)[][] = [],
    method = "",
    lastModes: number[] = [];
  const tables: NumericTable[] = [],
    frequencies: (number | null)[][] = [];
  const flush = () => {
    if (energies.length)
      tables.push(
        table(
          `${filename} · ${method}`,
          "Gaussian SCF",
          ["记录", "SCF 能量 (Hartree)"],
          energies,
          ["提取SCF Done记录；不代表已验证优化收敛。"],
        ),
      );
    energies = [];
  };
  for (const line of text.split("\n")) {
    const scf = new RegExp("SCF Done:\\s+E\\(([^)]+)\\)\\s*=\\s*" + VALUE).exec(
      line,
    );
    if (scf && numeric(scf[2]) !== null) {
      if (method && method !== scf[1]) flush();
      method = scf[1];
      energies.push([energies.length + 1, numeric(scf[2])]);
    }
    if (line.includes("Frequencies --")) {
      lastModes = [];
      for (const token of line.split("--")[1].trim().split(/\s+/)) {
        const value = numeric(token);
        if (value === null) throw new Error("Gaussian频率行含无法识别的数值。");
        lastModes.push(frequencies.length);
        frequencies.push([frequencies.length + 1, value, null, null]);
      }
    } else if (
      /(IR Inten|Raman Activ)/.test(line) &&
      line.includes("--") &&
      lastModes.length
    ) {
      const values = line.split("--")[1].trim().split(/\s+/).map(numeric);
      if (values.length !== lastModes.length)
        throw new Error("Gaussian光谱强度与频率数量不一致。");
      lastModes.forEach((mode, i) => {
        frequencies[mode][line.includes("IR Inten") ? 2 : 3] = values[i];
      });
    }
    checkSize(frequencies.length, 4);
    checkSize(energies.length, 2);
  }
  flush();
  if (frequencies.length)
    tables.push(
      table(
        `${filename} · 振动频率`,
        "Gaussian 频率",
        ["记录", "频率 (cm⁻¹)", "IR 强度 (km/mol)", "Raman 活性 (Å⁴/amu)"],
        frequencies,
        ["保留负频率与离散谱线；未进行展宽、频率缩放或峰归属。"],
      ),
    );
  return tables;
}
function parseQuantum(
  text: string,
  filename: string,
  mode: "oszicar" | "outcar",
): NumericTable[] {
  const ionic: (number | null)[][] = [],
    electronic: (number | null)[][] = [];
  for (const line of text.split("\n")) {
    if (mode === "outcar") {
      const energy = matchNumber("free\\s+energy\\s+TOTEN\\s*=\\s*", line);
      if (energy !== null) ionic.push([ionic.length + 1, energy, null, null]);
      else if (ionic.length && /energy\s+without\s+entropy/.test(line)) {
        ionic.at(-1)![2] = matchNumber(
          "energy\\s+without\\s+entropy\\s*=\\s*",
          line,
        );
        ionic.at(-1)![3] = matchNumber("energy\\(sigma->0\\)\\s*=\\s*", line);
      }
    } else {
      const step = /^\s*(\d+)\s/.exec(line),
        energy = matchNumber("\\bF\\s*=\\s*", line);
      if (step && energy !== null)
        ionic.push([
          Number(step[1]),
          energy,
          ...["E0", "T", "E", "EK"].map((key) =>
            matchNumber(`\\b${key}\\s*=\\s*`, line),
          ),
        ]);
      else if (ionic.length && /\bEK\s*=/.test(line))
        ionic.at(-1)![5] = matchNumber("\\bEK\\s*=\\s*", line);
      if (/^\s*(DAV|RMM|CG|DMP):/.test(line)) {
        const values = line
          .slice(line.indexOf(":") + 1)
          .trim()
          .split(/\s+/)
          .map(numeric);
        if (values.length < 3 || values[0] === null || values[1] === null)
          throw new Error("OSZICAR电子步记录无效。");
        electronic.push([electronic.length + 1, ...values.slice(0, 3)]);
      }
    }
    checkSize(ionic.length, mode === "outcar" ? 4 : 6);
    checkSize(electronic.length, 4);
  }
  const result: NumericTable[] = [];
  if (ionic.length)
    result.push(
      table(
        `${filename} · ${mode === "outcar" ? "能量" : "离子步"}`,
        `VASP ${mode.toUpperCase()}`,
        mode === "outcar"
          ? ["记录", "TOTEN (eV)", "无熵能量 (eV)", "σ→0 能量 (eV)"]
          : ["离子步", "F (eV)", "E0 (eV)", "温度 (K)", "E (eV)", "EK (eV)"],
        ionic,
      ),
    );
  if (electronic.length)
    result.push(
      table(
        `${filename} · 电子步`,
        "VASP OSZICAR",
        ["记录", "SCF 步", "E (eV)", "dE (eV)"],
        electronic,
        ["SCF步可能在新离子步时重置。"],
      ),
    );
  return result;
}
function parseThermo(text: string, filename: string): NumericTable[] {
  const tables: NumericTable[] = [];
  let columns: string[] = [],
    rows: (number | null)[][] = [],
    units = "未记录";
  const flush = () => {
    if (rows.length)
      tables.push(
        table(
          `${filename} · Run ${tables.length + 1}`,
          "LAMMPS thermo",
          columns,
          rows,
          [`units：${units}；数值保持日志原单位，各run分开保存。`],
        ),
      );
    rows = [];
  };
  text.split("\n").forEach((line, i) => {
    const fields = line.trim().split(/\s+/);
    if (fields[0] === "units") units = fields[1];
    if (thermoHeader(line)) {
      flush();
      columns = fields;
      return;
    }
    if (!columns.length) return;
    if (/^\s*Loop time/.test(line)) {
      flush();
      columns = [];
      return;
    }
    if (numeric(fields[0]) === null) return;
    if (fields.length !== columns.length)
      throw new Error(`LAMMPS第${i + 1}行列数与表头不一致。`);
    rows.push(fields.map(numeric));
    checkSize(rows.length, columns.length);
  });
  flush();
  return tables;
}
export function parseScientificText(
  input: string,
  filename: string,
): NumericTable[] {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"),
    prefix = text.slice(0, 20_000),
    name = filename.toUpperCase();
  if (input.length > 64 * 1024 * 1024) throw new Error("文件超过64 MB。");
  let tables: NumericTable[];
  if (/^\s*[\[{]/.test(text)) tables = parseJSON(text, filename);
  else if (name.startsWith("OSZICAR") || /DAV:|RMM:/.test(prefix))
    tables = parseQuantum(text, filename, "oszicar");
  else if (
    name.startsWith("OUTCAR") ||
    (/TOTEN/.test(prefix) && /without\s+entropy/.test(prefix))
  )
    tables = parseQuantum(text, filename, "outcar");
  else if (/Gaussian|SCF Done:|Frequencies --/.test(prefix))
    tables = parseGaussian(text, filename);
  else if (
    name.startsWith("LOG.LAMMPS") ||
    prefix.includes("LAMMPS (") ||
    text.split("\n").some(thermoHeader)
  )
    tables = parseThermo(text, filename);
  else if (/\.(log|out)$/i.test(filename))
    throw new Error(
      "未识别该日志。支持LAMMPS热力学表、Gaussian SCF/频率与VASP能量记录。请导出数值表后重试。",
    );
  else tables = parseDelimited(text, filename);
  return finalizeTables(tables);
}

export const TABLE_STREAM_THRESHOLD = 8 * 1024 * 1024;
const tableText = /\.(?:csv|tsv|txt|dat|asc|xy|xvg|xrd|xps|tab|colvar)$/i;

/** Split only on complete records. Quoted newlines, paired quotes, CRLF
 * and multibyte characters can all cross a read boundary. */
export async function* delimitedChunks(source: Blob, filename: string, signal?: AbortSignal) {
  if (!tableText.test(filename)) return;
  const page = 512 * 1024;
  signal?.throwIfAborted();
  const first = new Uint8Array(await source.slice(0, page).arrayBuffer());
  if ((first[0] === 31 && first[1] === 139) || (first[0] === 80 && first[1] === 75)) return;
  const encoding = first[0] === 255 && first[1] === 254 ? "utf-16le"
    : first[0] === 254 && first[1] === 255 ? "utf-16be" : "utf-8";
  let decoder = new TextDecoder(encoding, {fatal:true});
  let prefix: string;
  try {
    prefix = decoder.decode(first, {stream:true});
  } catch (error) {
    if (encoding !== "utf-8") throw error;
    decoder = new TextDecoder("gb18030", {fatal:true});
    prefix = decoder.decode(first, {stream:true});
  }
  const head = prefix.slice(0,65_536);
  if (/^\s*[\[{]|##JCAMP|BEGIN IONS|<(\w+:)?(indexed)?mzML\b|Spectral Data File|Frequencies --|SCF Done:|LAMMPS \(/i.test(head) ||
      head.split(/\r?\n/).some(thermoHeader)) return;
  const delimiter = delimiterFor(head.replace(/\r\n?/g, "\n"), filename);
  let tail = "", cr = false;
  for (let offset = 0; offset < source.size; offset += page) {
    signal?.throwIfAborted();
    const end = Math.min(offset + page, source.size);
    let text = offset ? decoder.decode(await source.slice(offset, end).arrayBuffer(), {stream:true}) : prefix;
    signal?.throwIfAborted();
    if (end === source.size) text += decoder.decode();
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw new Error("表格包含二进制数据，请检查文件格式。");
    if (cr && text.startsWith("\n")) text = text.slice(1);
    cr = text.endsWith("\r");
    text = tail + text.replace(/\r\n?/g, "\n");
    let quoted = false, boundary = 0;
    for (let i = 0; i < text.length; i++) {
      if (delimiter && text[i] === '"') quoted = !quoted;
      if (!quoted && text[i] === "\n") boundary = i+1;
    }
    if (boundary) yield {text:text.slice(0,boundary), delimiter};
    tail = text.slice(boundary);
    if (tail.length > 1_048_576) throw new Error("单条表格记录过长，请检查引号和分隔符。");
  }
  if (tail) yield {text:tail, delimiter};
}

export async function readDelimitedFile(
  source: Blob, filename: string, signal?: AbortSignal, percentages = false,
): Promise<NumericTable[] | undefined> {
  let reader: ReturnType<typeof delimitedTable> | undefined;
  for await (const {text,delimiter} of delimitedChunks(source,filename,signal)) {
    reader ??= delimitedTable(filename, delimiter, percentages);
    reader.push(text);
  }
  return reader && finalizeTables(reader.finish());
}

export async function readScientificFile(
  source: Blob,
  filename: string,
  signal?: AbortSignal,
  percentages = false,
): Promise<NumericTable[]> {
  if (source.size > TABLE_STREAM_THRESHOLD) {
    const streamed = await readDelimitedFile(source, filename, signal, percentages);
    if (streamed) return streamed;
  }
  if (source.size > 64 * 1024 * 1024)
    throw new Error("此格式须整份读取，最多支持 64 MiB。大型数值表可另存为 CSV 或 TSV。");
  let bytes = new Uint8Array(await source.arrayBuffer()),
    name = filename;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    bytes = new Uint8Array(await decompress(bytes, "gzip"));
    name = name.replace(/\.gz$/i, "");
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readWorkbook(bytes, name);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
    throw new Error(
      "识别为旧版XLS或加密Office文件，请另存未加密XLSX、ODS或CSV。",
    );
  const spaMagic = new TextDecoder()
    .decode(bytes.subarray(0, 18))
    .startsWith("Spectral Data File");
  const text = spaMagic ? "" : decodeText(bytes);
  if (
    spaMagic ||
    /\.(spa|mzml|jdx|dx|mgf|msp)$/i.test(name) ||
    /##JCAMP|BEGIN IONS|<(?:\w+:)?(?:indexed)?mzML\b/i.test(text.slice(0, 4096))
  ) {
    const { readSpectralBytes } = await import("../spectroscopy/parsers");
    return finalizeTables(
      (await readSpectralBytes(bytes, name)).map((spectrum) =>
        table(
          spectrum.title,
          `谱图 · ${spectrum.kind}`,
          [spectrum.xLabel, spectrum.yLabel],
          spectrum.points.map((point) => [point.x, point.y]),
          [
            ...spectrum.notes,
            ...Object.entries(spectrum.metadata)
              .slice(0, 12)
              .map(([key, value]) => `${key}：${value}`),
          ],
        ),
      ),
    );
  }
  return parseScientificText(text, name);
}

function workbookXML(entries: Map<string, Uint8Array>) {
  return (path: string) => {
    const bytes = entries.get(path);
    if (!bytes) throw new Error(`工作簿缺少${path}。`);
    return parseXML(new TextDecoder().decode(bytes));
  };
}

export async function readXlsxRows(bytes: Uint8Array, percentagePoints=false) {
  const entries = await readZip(bytes);
  if (!entries.has("xl/workbook.xml")) throw new Error("请选择未加密的 XLSX 工作簿。");
  return xlsxRows(workbookXML(entries), entries,percentagePoints);
}

function xlsxRows(xml: ReturnType<typeof workbookXML>, entries: Map<string, Uint8Array>,percentagePoints=false) {
    const output: { name: string; rows: unknown[][]; notes: string[] }[] = [];
    const percentStyles = new Set<number>();
    if (percentagePoints && entries.has("xl/styles.xml")) {
      const styles=xml("xl/styles.xml");
      const ids=new Set(["9","10"]);
      for(const node of xmlElements(styles,"numFmt")) {
        const code=(node.getAttribute("formatCode")??"").replace(/"[^"]*"|\\./g,"");
        if(code.includes("%") && node.hasAttribute("numFmtId")) ids.add(node.getAttribute("numFmtId")!);
      }
      const formats=xmlElements(styles,"cellXfs")[0];
      if(formats) xmlElements(formats,"xf").forEach((xf,index)=>{
        if(ids.has(xf.getAttribute("numFmtId")??""))percentStyles.add(index);
      });
    }
    const workbook = xml("xl/workbook.xml"),
      relationships = xml("xl/_rels/workbook.xml.rels");
    const paths = new Map(
      xmlElements(relationships, "Relationship")
        .filter((element) => element.getAttribute("TargetMode") !== "External")
        .map((element) => [
          element.getAttribute("Id"),
          element.getAttribute("Target"),
        ]),
    );
    const strings = entries.has("xl/sharedStrings.xml")
      ? xmlElements(xml("xl/sharedStrings.xml"), "si").map((element) =>
          xmlElements(element, "t")
            .map((t) => t.textContent ?? "")
            .join(""),
        )
      : [];
    const sheets = xmlElements(workbook, "sheet");
    if (sheets.length > 128) throw new Error("工作簿超过128个工作表。");
    for (const sheet of sheets) {
      const target = paths.get(sheet.getAttribute("r:id"));
      if (!target || /(^|\/)\.\.\//.test(target.replace(/^\.\.\//, "")))
        throw new Error("工作表缺少有效的内部关系。");
      const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      const normalized: string[] = [];
      for (const part of path.split("/")) {
        if (part === "..") normalized.pop();
        else if (part && part !== ".") normalized.push(part);
      }
      const rows: unknown[][] = [];
      let previousRow = 0,
        formula = 0,
        uncached = 0;
      for (const row of xmlElements(xml(normalized.join("/")), "row")) {
        const index = Number(row.getAttribute("r") ?? previousRow + 1);
        if (
          !Number.isInteger(index) ||
          index <= previousRow ||
          index > MAX_ROWS + 1
        )
          throw new Error("工作表行号无效或超过上限。");
        previousRow = index;
        const values: unknown[] = [];
        let cursor = 0;
        for (const cell of xmlElements(row, "c")) {
          const reference = cell.getAttribute("r"),
            letters = reference?.match(/^[A-Z]+/)?.[0];
          if (reference && !/^[A-Z]{1,3}[1-9]\d*$/.test(reference))
            throw new Error("Excel单元格地址无效。");
          const column = letters
            ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) -
              1
            : cursor;
          cursor = column + 1;
          const type = cell.getAttribute("t"),
            value = xmlElements(cell, "v")[0]?.textContent ?? "",
            inline = xmlElements(cell, "t")
              .map((t) => t.textContent ?? "")
              .join("");
          if (xmlElements(cell, "f").length) {
            formula++;
            if (!value && !inline) uncached++;
          }
          let content = ["b", "e", "d"].includes(type ?? "")
            ? ""
            : type === "inlineStr"
              ? inline
              : value;
          if (type === "s") {
            const at = Number(value);
            if (!Number.isInteger(at) || at < 0 || at >= strings.length)
              throw new Error("Excel共享字符串索引无效。");
            content = strings[at];
          }
          if (content && (!type || type==="n") && percentStyles.has(Number(cell.getAttribute("s")??0)) &&
            Number.isFinite(Number(content))) content=String(Number((Number(content)*100).toPrecision(13)));
          if (content) {
            if (column >= MAX_COLUMNS) throw new Error("非空数据超过128列。");
            values[column] = content;
          }
        }
        if (values.some((value) => value !== undefined && value !== "")) {
          checkSize(index, values.length);
          while (rows.length < index - 1) rows.push([]);
          rows.push(values);
        }
      }
      if (!rows.length) continue;
      const notes = ["按文件缓存值读取；日期保留Excel序列值，单位以表头为准。"];
      if (formula)
        notes.push(
          `${formula}个公式使用缓存结果，未重算；${uncached}个公式缺少缓存，记为缺失。`,
        );
      output.push({ rows, name: sheet.getAttribute("name") ?? "Sheet", notes });
    }
    return output;
}

export async function readWorkbook(
  bytes: Uint8Array,
  filename: string,
): Promise<NumericTable[]> {
  const entries = await readZip(bytes);
  const xml = workbookXML(entries);
  const tables: NumericTable[] = [];
  if (entries.has("xl/workbook.xml")) {
    for (const { rows, name, notes } of xlsxRows(xml, entries)) {
      const result = tableFromCells(rows, filename + " · " + name, "Excel XLSX", notes);
      if (result.rows.some((row) => row.some((value) => value !== null))) tables.push(result);
    }
  } else if (
    entries.has("content.xml") &&
    new TextDecoder().decode(entries.get("mimetype")).trim() ===
      "application/vnd.oasis.opendocument.spreadsheet"
  ) {
    for (const sheet of xmlElements(xml("content.xml"), "table")) {
      const rows: unknown[][] = [];
      for (const row of xmlElements(sheet, "table-row")) {
        const repeat = Number(
            row.getAttribute("table:number-rows-repeated") ?? 1,
          ),
          values: unknown[] = [];
        let cursor = 0;
        if (!Number.isInteger(repeat) || repeat < 1 || repeat > 1_048_576)
          throw new Error("ODS重复行数无效。");
        for (const cell of Array.from(row.children).filter((element) =>
          /^(table-cell|covered-table-cell)$/.test(element.localName),
        )) {
          const copies = Number(
            cell.getAttribute("table:number-columns-repeated") ?? 1,
          );
          if (
            !Number.isInteger(copies) ||
            copies < 1 ||
            cursor + copies > 1_048_576
          )
            throw new Error("ODS重复列数无效。");
          const type = cell.getAttribute("office:value-type"),
            value = ["float", "percentage", "currency"].includes(type ?? "")
              ? (cell.getAttribute("office:value") ?? "")
              : xmlElements(cell, "p")
                  .map((element) => element.textContent ?? "")
                  .join(" ");
          if (value) {
            if (cursor + copies > MAX_COLUMNS)
              throw new Error("非空数据超过128列。");
            for (let i = 0; i < copies; i++) values[cursor + i] = value;
          }
          cursor += copies;
        }
        if (values.length) {
          checkSize(rows.length + repeat, values.length);
          for (let i = 0; i < repeat; i++) rows.push([...values]);
        } else if (rows.length && repeat <= MAX_ROWS - rows.length)
          for (let i = 0; i < repeat; i++) rows.push([]);
      }
      if (!rows.length) continue;
      const result = tableFromCells(
        rows,
        `${filename} · ${sheet.getAttribute("table:name") ?? "Sheet"}`,
        "OpenDocument ODS",
        ["公式使用文件缓存值，不重算；日期与文本不自动转为数值。"],
      );
      if (result.rows.some((row) => row.some((value) => value !== null)))
        tables.push(result);
      if (tables.length > 128) throw new Error("工作簿超过128张表。");
    }
  } else throw new Error("此ZIP文件不是支持的XLSX或ODS工作簿。");
  return finalizeTables(tables);
}
