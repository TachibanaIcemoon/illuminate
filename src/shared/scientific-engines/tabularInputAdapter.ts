/**
 * Deterministic Tabular Clipboard Parser, Engine Point-Array Mapper & Zero-JSON
 * Immutable Form-Field Adapter for the 128-Engine Scientific Computation Suite.
 *
 * Capabilities:
 * 1. `parseClipboardTabularText`: Parses pasted Excel/Origin TSV, RFC-4180 CSV,
 *    semicolon-delimited CSV, whitespace-delimited instrument dumps, and GFM
 *    Markdown tables with automatic header detection, scientific notation
 *    (`1.2e-4`, `3.4E+05`, `1.25D-04`, Unicode minus `−1.2e-4`, `1.2 × 10^-4`),
 *    and missing-cell handling (`""`, `"--"`, `"NA"`, `"N/A"`, `"#N/A"`, `"NaN"`).
 * 2. `mapTabularToPointArray`: Maps parsed columns by header name or 0-based
 *    column index into typed scientific-engine point arrays (e.g.
 *    `[{ twoThetaDeg, fwhmDeg }]` or `[{ quencherM, intensity }]`).
 * 3. `inferEditableFormFields` + `applyEditableFormFieldChange`: Enables
 *    zero-JSON interactive form editing for top-level scalar (`number`),
 *    `boolean`, `string`, and `number[]` parameters while strictly preserving
 *    argument immutability.
 *
 * Pure deterministic TypeScript — zero external dependencies.
 */

export type TabularDelimiterFormat =
  | "markdown"
  | "tsv"
  | "csv"
  | "semicolon"
  | "whitespace"
  | "empty";

export interface ParseTabularOptions {
  /**
   * Explicit header override:
   * - `true`: first row is treated as column headers.
   * - `false`: all rows are treated as data and headers default to `col_1..col_N`.
   * - `undefined`: automatically detected from GFM separator or row-0 vs data-row types.
   */
  readonly hasHeader?: boolean;
  /** Additional case-insensitive tokens treated as missing cells. */
  readonly missingTokens?: readonly string[];
  /** Scalar placeholder stored in rectangular `rows` for missing cells (default: `""`). */
  readonly missingCellReplacement?: string | number;
}

export interface ParsedTabularData {
  headers: string[];
  rows: Array<Record<string, number | string>>;
  numericColumns: Record<string, number[]>;
  pointObjects: Array<Record<string, number | string>>;
  detectedFormat: TabularDelimiterFormat;
  hasDetectedHeader: boolean;
}

export interface MapTabularOptions extends ParseTabularOptions {
  /**
   * Target property names whose mapped column or cell value may be absent;
   * when missing on a row, the property is omitted rather than dropping the row.
   */
  readonly optionalFields?: readonly string[];
  /**
   * Skip rows where any required mapped column has a missing cell or a non-numeric
   * outlier marker inside a numeric column (default: `true`).
   */
  readonly skipIncompleteRows?: boolean;
  /**
   * Target property names that must resolve to finite `number` values on kept rows.
   */
  readonly requireNumeric?: readonly string[];
}

export type EditableFormFieldKind = "number" | "boolean" | "string" | "number-array";

export interface EditableFormField {
  /** Canonical path in `args` (e.g. `"0"` for positional `args[0]`, `"0.twoThetaDeg"` for `args[0].twoThetaDeg`). */
  readonly path: string;
  /** Positional index in the top-level `args` tuple/array. */
  readonly argIndex: number;
  /** Top-level property key inside `args[argIndex]`, or `null` for direct positional arguments. */
  readonly propertyKey: string | null;
  /** Display label for UI form controls (`propertyKey` when present, otherwise `"arg[i]"`). */
  readonly label: string;
  /** Inferred editable control type. */
  readonly kind: EditableFormFieldKind;
  /** Current typed parameter value. */
  readonly value: number | boolean | string | readonly number[];
  /** Stringified form-control value ready for text/number/boolean inputs. */
  readonly rawValue: string;
}

const DEFAULT_MISSING_TOKENS: ReadonlySet<string> = new Set([
  "",
  "na",
  "n/a",
  "nan",
  "null",
  "none",
  "nil",
  "-",
  "--",
  "\u2014", // em-dash —
  "nd",
  "n.d.",
  "missing",
  "#n/a",
  "#value!",
  "#div/0!",
]);

const SUPERSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  "\u2070": "0",
  "\u00B9": "1",
  "\u00B2": "2",
  "\u00B3": "3",
  "\u2074": "4",
  "\u2075": "5",
  "\u2076": "6",
  "\u2077": "7",
  "\u2078": "8",
  "\u2079": "9",
  "\u207A": "+",
  "\u207B": "-",
};

const STANDARD_SCIENTIFIC_NUMBER_RE =
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+|[dD][+-]\d+)?$/;

const TIMES_TEN_POWER_NUMBER_RE =
  /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:\u00D7|[xX*])\s*10(?:\^|\s*)([+-]?\d+)$/;

const FORBIDDEN_PROTOTYPE_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function normalizeSuperscriptDigits(input: string): string {
  let out = "";
  let sawSuperscript = false;
  for (const ch of input) {
    const mapped = SUPERSCRIPT_CHAR_MAP[ch];
    if (mapped !== undefined) {
      if (!sawSuperscript) {
        out += "^";
        sawSuperscript = true;
      }
      out += mapped;
    } else {
      sawSuperscript = false;
      out += ch;
    }
  }
  return out;
}

/**
 * Deterministically parses standard decimals, integers, and scientific notation
 * (`1.2e-4`, `-3.5E+08`, Fortran/Gaussian `1.25D-04`, Unicode minus `−1.2e-4`,
 * and `1.2 × 10^-4` / `1.2×10⁻⁴`) into a finite `number`, or `null` if non-numeric.
 */
export function parseScientificNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Normalize Unicode minus (U+2212) to ASCII hyphen-minus and convert superscripts.
  const normalized = normalizeSuperscriptDigits(trimmed.replace(/\u2212/g, "-"));

  if (STANDARD_SCIENTIFIC_NUMBER_RE.test(normalized)) {
    const jsNumericText = normalized.replace(/[dD]([+-]\d+)$/, "e$1");
    const parsed = Number(jsNumericText);
    if (!Number.isFinite(parsed)) {
      return null;
    }
    return Object.is(parsed, -0) ? 0 : parsed;
  }

  const powerMatch = TIMES_TEN_POWER_NUMBER_RE.exec(normalized);
  if (powerMatch) {
    const combined = `${powerMatch[1]}e${powerMatch[2]}`;
    const parsed = Number(combined);
    if (!Number.isFinite(parsed)) {
      return null;
    }
    return Object.is(parsed, -0) ? 0 : parsed;
  }

  return null;
}

function buildMissingTokenSet(extraTokens?: readonly string[]): Set<string> {
  const set = new Set<string>(DEFAULT_MISSING_TOKENS);
  if (extraTokens) {
    for (const token of extraTokens) {
      set.add(token.trim().toLowerCase());
    }
  }
  return set;
}

function isMissingCellToken(trimmedCell: string, missingSet: ReadonlySet<string>): boolean {
  return missingSet.has(trimmedCell.toLowerCase());
}

/**
 * Splits a single line by an explicit delimiter (`\t`, `,`, or `;`) with RFC-4180
 * double-quote handling (`"a, b"`, `""` escaped quotes) while preserving leading,
 * internal, and trailing empty cells.
 */
function splitDelimitedRow(line: string, delimiter: "\t" | "," | ";"): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  let quoteStartedCell = false;
  let i = 0;

  while (i < line.length) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && current.trim().length === 0 && !quoteStartedCell) {
      inQuotes = true;
      quoteStartedCell = true;
      current = "";
      i += 1;
      continue;
    }

    if (ch === delimiter) {
      cells.push(quoteStartedCell ? current.trim() : current.trim());
      current = "";
      quoteStartedCell = false;
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  cells.push(current.trim());
  return cells;
}

function splitMarkdownPipeRow(line: string): string[] {
  let working = line.trim();
  if (working.startsWith("|")) {
    working = working.slice(1);
  }
  if (working.endsWith("|") && !working.endsWith("\\|")) {
    working = working.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < working.length; i += 1) {
    const ch = working[i]!;
    if (ch === "\\" && i + 1 < working.length && working[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isMarkdownAlignmentCell(cell: string): boolean {
  return /^:?-{2,}:?$/.test(cell.trim());
}

function isMarkdownSeparatorCells(cells: readonly string[]): boolean {
  return cells.length >= 1 && cells.every((c) => isMarkdownAlignmentCell(c));
}

function detectAndTokenizeRows(nonEmptyLines: readonly string[]): {
  format: TabularDelimiterFormat;
  rawRows: string[][];
  gfmHeaderConfirmed: boolean;
} {
  // 1. Check for GFM Markdown pipe table
  const pipeLines = nonEmptyLines.filter((line) => line.includes("|"));
  if (pipeLines.length >= 2) {
    const splitPipeRows = pipeLines.map(splitMarkdownPipeRow);
    const hasHeaderSeparatorAtRow1 =
      splitPipeRows.length >= 2 &&
      isMarkdownSeparatorCells(splitPipeRows[1]!) &&
      (splitPipeRows[1]!.length >= 2 || pipeLines[1]!.trim().startsWith("|"));

    const outerPipedCount = pipeLines.filter((line) => {
      const t = line.trim();
      return t.startsWith("|") && t.endsWith("|") && t.length >= 3;
    }).length;

    if (hasHeaderSeparatorAtRow1 || outerPipedCount >= Math.ceil(nonEmptyLines.length * 0.6)) {
      const filteredRows = hasHeaderSeparatorAtRow1
        ? splitPipeRows.filter((_, idx) => idx !== 1)
        : splitPipeRows;
      return {
        format: "markdown",
        rawRows: filteredRows,
        gfmHeaderConfirmed: hasHeaderSeparatorAtRow1,
      };
    }
  }

  // 2. Check for Excel / Origin TSV (`\t`)
  const tabLineCount = nonEmptyLines.filter((line) => line.includes("\t")).length;
  if (tabLineCount >= Math.ceil(nonEmptyLines.length * 0.5)) {
    const rows = nonEmptyLines
      .map((line) => splitDelimitedRow(line, "\t"))
      .filter((cells) => cells.some((c) => c.length > 0));
    return {
      format: "tsv",
      rawRows: rows,
      gfmHeaderConfirmed: false,
    };
  }

  // 3. Check for comma-separated CSV (`,`)
  const commaParsed = nonEmptyLines.map((line) => splitDelimitedRow(line, ","));
  const multiColCommaCount = commaParsed.filter((cells) => cells.length >= 2).length;
  if (multiColCommaCount >= Math.ceil(nonEmptyLines.length * 0.5)) {
    return {
      format: "csv",
      rawRows: commaParsed.filter((cells) => cells.some((c) => c.length > 0)),
      gfmHeaderConfirmed: false,
    };
  }

  // 4. Check for semicolon-separated CSV (`;`)
  const semiParsed = nonEmptyLines.map((line) => splitDelimitedRow(line, ";"));
  const multiColSemiCount = semiParsed.filter((cells) => cells.length >= 2).length;
  if (multiColSemiCount >= Math.ceil(nonEmptyLines.length * 0.5)) {
    return {
      format: "semicolon",
      rawRows: semiParsed.filter((cells) => cells.some((c) => c.length > 0)),
      gfmHeaderConfirmed: false,
    };
  }

  // 5. Whitespace-delimited instrument / Origin / spectrometer columns
  const wsRows = nonEmptyLines.map((line) => line.trim().split(/\s+/));
  if (wsRows.length >= 2) {
    const widthCounts = new Map<number, number>();
    for (let r = 1; r < wsRows.length; r += 1) {
      const len = wsRows[r]!.length;
      widthCounts.set(len, (widthCounts.get(len) ?? 0) + 1);
    }
    let modalDataCols = 0;
    let bestFreq = 0;
    for (const [len, freq] of widthCounts.entries()) {
      if (freq > bestFreq) {
        bestFreq = freq;
        modalDataCols = len;
      }
    }
    // Rescue multi-word whitespace headers aligned by 2+ spaces, e.g. "2Theta (deg)   FWHM (deg)"
    if (modalDataCols >= 2 && wsRows[0]!.length > modalDataCols) {
      const multiSpaceHeader = nonEmptyLines[0]!.trim().split(/\s{2,}/);
      if (multiSpaceHeader.length === modalDataCols) {
        wsRows[0] = multiSpaceHeader.map((c) => c.trim());
      }
    }
  }

  return {
    format: "whitespace",
    rawRows: wsRows,
    gfmHeaderConfirmed: false,
  };
}

function inferHeaderRowPresence(
  rawRows: readonly (readonly string[])[],
  gfmHeaderConfirmed: boolean,
  missingSet: ReadonlySet<string>,
): boolean {
  if (rawRows.length === 0) {
    return false;
  }
  if (gfmHeaderConfirmed) {
    return true;
  }

  const firstRow = rawRows[0]!;
  let firstRowNumericCount = 0;
  let firstRowTextCount = 0;

  for (const rawCell of firstRow) {
    const trimmed = rawCell.trim();
    if (isMissingCellToken(trimmed, missingSet)) {
      continue;
    }
    if (parseScientificNumber(trimmed) !== null) {
      firstRowNumericCount += 1;
    } else {
      firstRowTextCount += 1;
    }
  }

  // If the first row contains no non-numeric label tokens at all, it is pure data.
  if (firstRowTextCount === 0) {
    return false;
  }

  if (rawRows.length === 1) {
    return firstRowNumericCount === 0 && firstRowTextCount > 0;
  }

  // Compare row 0 against subsequent rows column-by-column:
  // If any column has non-numeric text in row 0 while subsequent rows are numeric, row 0 is a header.
  const maxCols = Math.max(...rawRows.map((r) => r.length));
  let typeContrastColumns = 0;

  for (let col = 0; col < maxCols; col += 1) {
    const hCell = (firstRow[col] ?? "").trim();
    const hIsText =
      !isMissingCellToken(hCell, missingSet) && parseScientificNumber(hCell) === null;
    if (!hIsText) {
      continue;
    }

    let subsequentNumeric = 0;
    let subsequentNonMissing = 0;
    const inspectLimit = Math.min(rawRows.length, 12);
    for (let r = 1; r < inspectLimit; r += 1) {
      const cell = (rawRows[r]?.[col] ?? "").trim();
      if (isMissingCellToken(cell, missingSet)) {
        continue;
      }
      subsequentNonMissing += 1;
      if (parseScientificNumber(cell) !== null) {
        subsequentNumeric += 1;
      }
    }

    if (subsequentNonMissing > 0 && subsequentNumeric >= Math.ceil(subsequentNonMissing * 0.5)) {
      typeContrastColumns += 1;
    }
  }

  if (typeContrastColumns > 0) {
    return true;
  }

  // If row 0 contains numeric values (e.g. `Sample_1\t25.3\t0.48`) and zero text->number contrast columns,
  // row 0 is a headerless data row with string labels.
  if (firstRowNumericCount > 0) {
    return false;
  }

  // Pure-string table: treat row 0 as header when all cells in row 0 are non-empty and unique.
  const nonEmptyTrimmed = firstRow.map((c) => c.trim()).filter((c) => c.length > 0);
  const uniqueLower = new Set(nonEmptyTrimmed.map((c) => c.toLowerCase()));
  return nonEmptyTrimmed.length === firstRow.length && uniqueLower.size === firstRow.length;
}

function buildUniqueHeaders(
  headerRow: readonly string[] | null,
  totalColumns: number,
): string[] {
  const headers: string[] = [];
  const used = new Set<string>();

  for (let col = 0; col < totalColumns; col += 1) {
    const candidateRaw = headerRow ? (headerRow[col] ?? "").trim() : "";
    const baseName = candidateRaw.length > 0 ? candidateRaw : `col_${col + 1}`;
    let uniqueName = baseName;
    let suffix = 2;
    while (used.has(uniqueName)) {
      uniqueName = `${baseName}_${suffix}`;
      suffix += 1;
    }
    used.add(uniqueName);
    headers.push(uniqueName);
  }

  return headers;
}

/**
 * Parses clipboard tabular text from Excel/Origin TSV, CSV, semicolon-CSV,
 * whitespace-delimited columns, or GFM Markdown tables into normalized headers,
 * rectangular row records, numeric column vectors, and engine-ready point objects.
 */
export function parseClipboardTabularText(
  raw: string,
  options?: ParseTabularOptions,
): ParsedTabularData {
  const cleanedRaw = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const nonEmptyLines = cleanedRaw
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim().length > 0);

  if (nonEmptyLines.length === 0) {
    return {
      headers: [],
      rows: [],
      numericColumns: {},
      pointObjects: [],
      detectedFormat: "empty",
      hasDetectedHeader: false,
    };
  }

  const missingSet = buildMissingTokenSet(options?.missingTokens);
  const missingReplacement = options?.missingCellReplacement ?? "";

  const { format, rawRows, gfmHeaderConfirmed } = detectAndTokenizeRows(nonEmptyLines);
  if (rawRows.length === 0) {
    return {
      headers: [],
      rows: [],
      numericColumns: {},
      pointObjects: [],
      detectedFormat: "empty",
      hasDetectedHeader: false,
    };
  }

  const hasDetectedHeader =
    options?.hasHeader !== undefined
      ? options.hasHeader
      : inferHeaderRowPresence(rawRows, gfmHeaderConfirmed, missingSet);

  const headerCells = hasDetectedHeader ? rawRows[0]! : null;
  const dataRawRows = hasDetectedHeader ? rawRows.slice(1) : rawRows;
  const maxCols = Math.max(
    headerCells ? headerCells.length : 0,
    ...dataRawRows.map((r) => r.length),
  );

  const headers = buildUniqueHeaders(headerCells, maxCols);
  const columnNumericValues: number[][] = headers.map(() => []);
  const columnTextCounts: number[] = headers.map(() => 0);

  const rows: Array<Record<string, number | string>> = [];
  const pointObjects: Array<Record<string, number | string>> = [];

  for (const rawCells of dataRawRows) {
    const rowRecord: Record<string, number | string> = {};
    const pointRecord: Record<string, number | string> = {};
    let nonMissingInRow = 0;

    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col]!;
      const cellText = (rawCells[col] ?? "").trim();

      if (isMissingCellToken(cellText, missingSet)) {
        rowRecord[header] = missingReplacement;
        continue;
      }

      const parsedNumber = parseScientificNumber(cellText);
      if (parsedNumber !== null) {
        rowRecord[header] = parsedNumber;
        pointRecord[header] = parsedNumber;
        columnNumericValues[col]!.push(parsedNumber);
        nonMissingInRow += 1;
      } else {
        rowRecord[header] = cellText;
        pointRecord[header] = cellText;
        columnTextCounts[col]! += 1;
        nonMissingInRow += 1;
      }
    }

    rows.push(rowRecord);
    if (nonMissingInRow > 0) {
      pointObjects.push(pointRecord);
    }
  }

  const numericColumns: Record<string, number[]> = {};
  for (let col = 0; col < headers.length; col += 1) {
    const nums = columnNumericValues[col]!;
    const texts = columnTextCounts[col]!;
    if (nums.length > 0 && nums.length >= texts) {
      numericColumns[headers[col]!] = nums;
    }
  }

  return {
    headers,
    rows,
    numericColumns,
    pointObjects,
    detectedFormat: format,
    hasDetectedHeader,
  };
}

function resolveSourceHeader(
  headers: readonly string[],
  sourceSpec: string | number,
): string | undefined {
  if (typeof sourceSpec === "number") {
    if (!Number.isInteger(sourceSpec) || sourceSpec < 0 || sourceSpec >= headers.length) {
      return undefined;
    }
    return headers[sourceSpec];
  }

  const exact = headers.find((h) => h === sourceSpec);
  if (exact !== undefined) {
    return exact;
  }

  const normalizedTarget = sourceSpec.trim().toLowerCase();
  return headers.find((h) => h.trim().toLowerCase() === normalizedTarget);
}

/**
 * Maps clipboard tabular text (or pre-parsed `ParsedTabularData`) into a typed
 * engine point array (e.g. `[{ twoThetaDeg, fwhmDeg }]` or `[{ quencherM, intensity }]`)
 * using a `{ targetPropertyName: sourceColumnHeaderOrZeroBasedIndex }` mapping.
 */
export function mapTabularToPointArray<
  T extends Record<string, number | string> = Record<string, number | string>,
>(
  raw: string | ParsedTabularData,
  columnMapping: Record<string, string | number>,
  options?: MapTabularOptions,
): T[] {
  const mappingEntries = Object.entries(columnMapping);
  if (mappingEntries.length === 0) {
    return [];
  }

  const parsed =
    typeof raw === "string" ? parseClipboardTabularText(raw, options) : raw;

  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    return [];
  }

  const optionalSet = new Set<string>(options?.optionalFields ?? []);
  const requireNumericSet = new Set<string>(options?.requireNumeric ?? []);
  const skipIncomplete = options?.skipIncompleteRows ?? true;
  const missingReplacement = options?.missingCellReplacement ?? "";

  const resolvedBindings: Array<{
    targetKey: string;
    sourceHeader: string | null;
    isOptional: boolean;
    mustBeNumeric: boolean;
  }> = [];

  for (const [targetKey, sourceSpec] of mappingEntries) {
    if (FORBIDDEN_PROTOTYPE_KEYS.has(targetKey)) {
      throw new Error(`Unsafe target property key "${targetKey}" in columnMapping.`);
    }
    const isOptional = optionalSet.has(targetKey);
    const resolvedHeader = resolveSourceHeader(parsed.headers, sourceSpec);

    if (resolvedHeader === undefined) {
      if (isOptional) {
        resolvedBindings.push({
          targetKey,
          sourceHeader: null,
          isOptional: true,
          mustBeNumeric: false,
        });
        continue;
      }
      if (typeof sourceSpec === "number") {
        throw new RangeError(
          `Column index ${sourceSpec} mapped to "${targetKey}" is out of range for headers [${parsed.headers.join(", ")}].`,
        );
      }
      throw new Error(
        `Column "${sourceSpec}" mapped to "${targetKey}" was not found in parsed headers [${parsed.headers.join(", ")}].`,
      );
    }

    const isNumericCol = Object.prototype.hasOwnProperty.call(
      parsed.numericColumns,
      resolvedHeader,
    );
    resolvedBindings.push({
      targetKey,
      sourceHeader: resolvedHeader,
      isOptional,
      mustBeNumeric: requireNumericSet.has(targetKey) || isNumericCol,
    });
  }

  const mappedPoints: T[] = [];

  for (const row of parsed.rows) {
    const point: Record<string, number | string> = {};
    let rowIncomplete = false;
    let assignedFields = 0;

    for (const binding of resolvedBindings) {
      if (binding.sourceHeader === null) {
        continue;
      }

      const cellVal = row[binding.sourceHeader];
      const isMissing = cellVal === undefined || cellVal === missingReplacement;

      if (isMissing) {
        if (binding.isOptional) {
          continue;
        }
        if (skipIncomplete) {
          rowIncomplete = true;
          break;
        }
        point[binding.targetKey] = missingReplacement;
        assignedFields += 1;
        continue;
      }

      if (binding.mustBeNumeric && typeof cellVal !== "number") {
        if (binding.isOptional) {
          continue;
        }
        if (skipIncomplete) {
          rowIncomplete = true;
          break;
        }
      }

      point[binding.targetKey] = cellVal;
      assignedFields += 1;
    }

    if (!rowIncomplete && assignedFields > 0) {
      mappedPoints.push(point as T);
    }
  }

  return mappedPoints;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isFiniteNumberArray(value: unknown): value is readonly number[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

function classifyEditableValue(
  value: unknown,
): {
  kind: EditableFormFieldKind;
  typedValue: number | boolean | string | readonly number[];
  rawValue: string;
} | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return {
      kind: "number",
      typedValue: value,
      rawValue: String(value),
    };
  }
  if (typeof value === "boolean") {
    return {
      kind: "boolean",
      typedValue: value,
      rawValue: value ? "true" : "false",
    };
  }
  if (typeof value === "string") {
    return {
      kind: "string",
      typedValue: value,
      rawValue: value,
    };
  }
  if (isFiniteNumberArray(value)) {
    const copy = [...value];
    return {
      kind: "number-array",
      typedValue: copy,
      rawValue: copy.map((n) => String(n)).join(", "),
    };
  }
  return null;
}

/**
 * Inspects a positional `args` array (as used in `FeaturedScientificPreset.args`
 * and `EnginePresetSpec.args`) and extracts zero-JSON editable form fields for
 * top-level `number`, `boolean`, `string`, and `number[]` parameters (both direct
 * positional elements `args[i]` and top-level properties of plain-object arguments
 * `args[i][key]`).
 */
export function inferEditableFormFields(args: readonly unknown[]): EditableFormField[] {
  const fields: EditableFormField[] = [];

  for (let argIndex = 0; argIndex < args.length; argIndex += 1) {
    const arg = args[argIndex];
    const directClassified = classifyEditableValue(arg);
    if (directClassified !== null) {
      fields.push({
        path: String(argIndex),
        argIndex,
        propertyKey: null,
        label: `arg[${argIndex}]`,
        kind: directClassified.kind,
        value: directClassified.typedValue,
        rawValue: directClassified.rawValue,
      });
      continue;
    }

    if (isPlainRecord(arg)) {
      for (const [key, propVal] of Object.entries(arg)) {
        if (FORBIDDEN_PROTOTYPE_KEYS.has(key)) {
          continue;
        }
        const propClassified = classifyEditableValue(propVal);
        if (propClassified !== null) {
          fields.push({
            path: `${argIndex}.${key}`,
            argIndex,
            propertyKey: key,
            label: key,
            kind: propClassified.kind,
            value: propClassified.typedValue,
            rawValue: propClassified.rawValue,
          });
        }
      }
    }
  }

  return fields;
}

function resolveEditableFieldPath(
  args: readonly unknown[],
  rawPath: string,
): { argIndex: number; propertyKey: string | null } {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new Error("Editable parameter path must not be empty.");
  }

  // Normalize bracket forms like `args[0].twoThetaDeg` or `[0].twoThetaDeg` or `[1]`
  const normalized = trimmed
    .replace(/^args\[(\d+)\]/, "$1")
    .replace(/^\[(\d+)\]/, "$1");

  // Direct positional index: `"0"`, `"1"`, ...
  if (/^\d+$/.test(normalized)) {
    const argIndex = Number(normalized);
    if (!Number.isInteger(argIndex) || argIndex < 0 || argIndex >= args.length) {
      throw new RangeError(
        `Argument index ${argIndex} in path "${rawPath}" is out of bounds (args length: ${args.length}).`,
      );
    }
    return { argIndex, propertyKey: null };
  }

  // Indexed object property: `"0.twoThetaDeg"`, `"1.windowSize"`
  const dotMatch = /^(\d+)\.(.+)$/.exec(normalized);
  if (dotMatch) {
    const argIndex = Number(dotMatch[1]);
    const propertyKey = dotMatch[2]!;
    if (!Number.isInteger(argIndex) || argIndex < 0 || argIndex >= args.length) {
      throw new RangeError(
        `Argument index ${argIndex} in path "${rawPath}" is out of bounds (args length: ${args.length}).`,
      );
    }
    if (FORBIDDEN_PROTOTYPE_KEYS.has(propertyKey)) {
      throw new Error(`Unsafe property key "${propertyKey}" in path "${rawPath}".`);
    }
    const container = args[argIndex];
    if (!isPlainRecord(container) || !Object.prototype.hasOwnProperty.call(container, propertyKey)) {
      throw new Error(
        `Property "${propertyKey}" in path "${rawPath}" does not exist on args[${argIndex}].`,
      );
    }
    return { argIndex, propertyKey };
  }

  // Shorthand top-level property name (e.g. `"twoThetaDeg"` when `args[0]` is `{ twoThetaDeg: ... }`)
  if (FORBIDDEN_PROTOTYPE_KEYS.has(normalized)) {
    throw new Error(`Unsafe property key "${normalized}" in path "${rawPath}".`);
  }
  for (let i = 0; i < args.length; i += 1) {
    const candidate = args[i];
    if (isPlainRecord(candidate) && Object.prototype.hasOwnProperty.call(candidate, normalized)) {
      return { argIndex: i, propertyKey: normalized };
    }
  }

  throw new Error(`Path "${rawPath}" does not match any editable top-level parameter in args.`);
}

function coerceRawValueToTargetKind(
  currentValue: unknown,
  rawValue: string,
  pathLabel: string,
): number | boolean | string | number[] {
  if (typeof currentValue === "number") {
    const parsed = parseScientificNumber(rawValue);
    if (parsed === null) {
      throw new Error(
        `Invalid numeric value "${rawValue}" for parameter "${pathLabel}".`,
      );
    }
    return parsed;
  }

  if (typeof currentValue === "boolean") {
    const token = rawValue.trim().toLowerCase();
    if (token === "true" || token === "1" || token === "yes" || token === "on") {
      return true;
    }
    if (token === "false" || token === "0" || token === "no" || token === "off") {
      return false;
    }
    throw new Error(
      `Invalid boolean value "${rawValue}" for parameter "${pathLabel}" (expected "true" or "false").`,
    );
  }

  if (typeof currentValue === "string") {
    return rawValue;
  }

  if (
    Array.isArray(currentValue) &&
    currentValue.every((item) => typeof item === "number")
  ) {
    let inner = rawValue.trim();
    if (inner.startsWith("[") && inner.endsWith("]")) {
      inner = inner.slice(1, -1).trim();
    }
    if (inner.length === 0) {
      return [];
    }
    const tokens = inner.split(/[\s,;]+/).filter((t) => t.length > 0);
    const numbers: number[] = [];
    for (const token of tokens) {
      const parsed = parseScientificNumber(token);
      if (parsed === null) {
        throw new Error(
          `Invalid number "${token}" in array parameter "${pathLabel}".`,
        );
      }
      numbers.push(parsed);
    }
    return numbers;
  }

  throw new Error(
    `Parameter "${pathLabel}" is not an editable top-level scalar, boolean, string, or number-array.`,
  );
}

/**
 * Applies a form-control string edit (`rawValue`) to the parameter at `path` inside
 * `args`, returning a brand-new `unknown[]` with structural cloning so `args` and
 * all nested objects/arrays inside `args` remain strictly immutable.
 */
export function applyEditableFormFieldChange(
  args: readonly unknown[],
  path: string,
  rawValue: string,
): unknown[] {
  const { argIndex, propertyKey } = resolveEditableFieldPath(args, path);

  if (propertyKey === null) {
    const currentVal = args[argIndex];
    const nextVal = coerceRawValueToTargetKind(currentVal, rawValue, path);
    const nextArgs = [...args];
    nextArgs[argIndex] = nextVal;
    return nextArgs;
  }

  const container = args[argIndex] as Record<string, unknown>;
  const currentVal = container[propertyKey];
  const nextVal = coerceRawValueToTargetKind(currentVal, rawValue, path);

  const nextContainer: Record<string, unknown> = {
    ...container,
    [propertyKey]: nextVal,
  };
  const nextArgs = [...args];
  nextArgs[argIndex] = nextContainer;
  return nextArgs;
}
