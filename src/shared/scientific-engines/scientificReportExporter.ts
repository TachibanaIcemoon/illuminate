/**
 * Deterministic Scientific Publication & Electronic Lab Notebook (ELN) Report Exporter.
 *
 * Provides pure, zero-dependency, deterministic export formatters for both single
 * `InvokeScientificEngineResponse` runs and multi-step scientific pipeline executions:
 * - `formatEngineRunMarkdownReport`: Structured ELN Markdown with metadata header,
 *   input parameter summary table, key scalar metrics table, GFM warnings callouts,
 *   and machine-verifiable fenced JSON receipt.
 * - `formatEngineRunLatexAppendix`: Fully escaped, compile-clean LaTeX `booktabs`
 *   Supporting Information summary table.
 * - `formatEngineRunCsvSummary`: Strict RFC-4180 rectangular CSV flattening input,
 *   scalar, tabular object/array/matrix metrics, and diagnostic warnings.
 * - `extractStandaloneSvgArtifacts`: Extracts security-sanitized standalone `.svg`
 *   vector graphics payloads with deterministic content-addressed filenames.
 */

import {
  SCIENTIFIC_ENGINE_DOMAINS,
  findScientificEngine,
  type InvokeScientificEngineResponse,
  type ScientificEngineDomainId,
} from "./scientificEngineCatalog.js";

// ============================================================================
// Public Input & Output Interfaces
// ============================================================================

export interface SingleEngineRunEnvelope {
  readonly response: InvokeScientificEngineResponse;
  readonly args?: unknown;
  readonly durationMs?: number;
  readonly stepId?: string;
  readonly labelZh?: string;
}

export interface PipelineStepReportInput {
  readonly stepId?: string;
  readonly id?: string;
  readonly labelZh?: string;
  readonly titleZh?: string;
  readonly engineId?: string;
  readonly domain?: ScientificEngineDomainId | string;
  readonly functionName?: string;
  readonly args?: unknown;
  readonly resolvedArgs?: unknown;
  readonly resolvedInputs?: unknown;
  readonly resolvedInput?: unknown;
  readonly input?: unknown;
  readonly response?: InvokeScientificEngineResponse;
  readonly result?: unknown;
  readonly output?: unknown;
  readonly svgPreview?: string;
  readonly durationMs?: number;
  readonly timingMs?: number;
  readonly elapsedMs?: number;
}

export interface PipelineSvgEntryLike {
  readonly stepId?: string;
  readonly engineId?: string;
  readonly label?: string;
  readonly svg: string;
}

export interface MultiStepPipelineReportInput {
  readonly pipelineId?: string;
  readonly id?: string;
  readonly titleZh?: string;
  readonly title?: string;
  readonly descriptionZh?: string;
  readonly input?: unknown;
  readonly inputs?: unknown;
  readonly steps: readonly (PipelineStepReportInput | InvokeScientificEngineResponse)[];
  readonly svgPreviews?:
    | Readonly<Record<string, string>>
    | readonly string[]
    | readonly PipelineSvgEntryLike[];
  readonly provenanceHash?: string;
  readonly totalDurationMs?: number;
  readonly durationMs?: number;
}

export type ScientificReportSource =
  | InvokeScientificEngineResponse
  | SingleEngineRunEnvelope
  | MultiStepPipelineReportInput
  | readonly (InvokeScientificEngineResponse | PipelineStepReportInput)[];

export interface ParameterSummaryEntry {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly engineId: string;
  readonly key: string;
  readonly valueType: string;
  readonly formattedValue: string;
  readonly unit: string;
}

export interface ScalarMetricEntry {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly engineId: string;
  readonly domain: string;
  readonly functionName: string;
  readonly key: string;
  readonly rawValue: number | string | boolean | null;
  readonly formattedValue: string;
  readonly valueType: "number" | "integer" | "boolean" | "string" | "null";
  readonly unit: string;
}

export interface TabularMetricEntry {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly engineId: string;
  readonly domain: string;
  readonly functionName: string;
  readonly tableName: string;
  readonly rowIndex: number;
  readonly columnKey: string;
  readonly formattedValue: string;
  readonly valueType: "number" | "integer" | "boolean" | "string" | "null";
  readonly unit: string;
}

export interface WarningCalloutEntry {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly engineId: string;
  readonly message: string;
}

export interface DiscoveredRawSvg {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly engineId: string;
  readonly functionName: string;
  readonly sourceField: string;
  readonly rawSvg: string;
}

export interface NormalizedStepReport {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly labelZh: string;
  readonly engineId: string;
  readonly domain: string;
  readonly domainTitleZh: string;
  readonly domainTitleEn: string;
  readonly engineTitleZh: string;
  readonly engineTitleEn: string;
  readonly functionName: string;
  readonly args: unknown;
  readonly result: unknown;
  readonly durationMs?: number;
  readonly parameters: readonly ParameterSummaryEntry[];
  readonly scalarMetrics: readonly ScalarMetricEntry[];
  readonly tabularMetrics: readonly TabularMetricEntry[];
  readonly warnings: readonly WarningCalloutEntry[];
  readonly rawSvgs: readonly DiscoveredRawSvg[];
}

export interface NormalizedScientificReport {
  readonly mode: "single" | "pipeline";
  readonly reportId: string;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly descriptionZh?: string;
  readonly pipelineInput?: unknown;
  readonly totalDurationMs?: number;
  readonly upstreamProvenanceHash?: string;
  readonly provenanceSha256: string;
  readonly steps: readonly NormalizedStepReport[];
  readonly allParameters: readonly ParameterSummaryEntry[];
  readonly allScalarMetrics: readonly ScalarMetricEntry[];
  readonly allTabularMetrics: readonly TabularMetricEntry[];
  readonly allWarnings: readonly WarningCalloutEntry[];
}

export interface MarkdownReportOptions {
  /** Explicit input arguments when `source` is a bare `InvokeScientificEngineResponse`. */
  readonly args?: unknown;
  /** Custom top-level report heading. */
  readonly reportTitle?: string;
  /** Optional ELN experiment / sample identifier (e.g. `"ELN-2026-042"`). */
  readonly experimentId?: string;
  /** Optional operator / researcher identifier. */
  readonly operator?: string;
  /** Optional explicit ISO-8601 timestamp (omitted by default to guarantee pure determinism). */
  readonly recordedAtIso?: string;
  /** Optional experimental context notes appended to metadata section. */
  readonly notes?: string;
  /** Significant/decimal formatting precision for floating-point numbers (default: `6`). */
  readonly decimals?: number;
  /** Replace inline `<svg...>` strings inside the fenced JSON receipt with placeholders (default: `false`). */
  readonly omitSvgInJsonReceipt?: boolean;
}

export interface LatexAppendixOptions {
  /** Explicit input arguments when `source` is a bare `InvokeScientificEngineResponse`. */
  readonly args?: unknown;
  /** Custom LaTeX `\caption{...}` text. */
  readonly caption?: string;
  /** Custom LaTeX `\label{...}` identifier (default: `"tab:sci-report-<id>"`). */
  readonly label?: string;
  /** LaTeX float placement specifier (default: `"htbp"`). */
  readonly placement?: string;
  /** Use two-column `table*` environment instead of `table` (default: `false`). */
  readonly twoColumn?: boolean;
  /** Emit only `\begin{tabular}...\end{tabular}` without outer `table` float (default: `false`). */
  readonly bareTabular?: boolean;
  /** Include flattened input parameters above scalar outputs (default: `true` when `args` present). */
  readonly includeInputs?: boolean;
  /** Maximum prose characters per cell before deterministic ellipsis truncation (default: `120`). */
  readonly maxTextLength?: number;
  /** Floating-point formatting precision (default: `6`). */
  readonly decimals?: number;
}

export interface CsvSummaryOptions {
  /** Explicit input arguments when `source` is a bare `InvokeScientificEngineResponse`. */
  readonly args?: unknown;
  /** Include flattened input parameters as `record_kind = "input"` rows (default: `true`). */
  readonly includeInputs?: boolean;
  /** Include extracted diagnostic warnings as `record_kind = "warning"` rows (default: `true`). */
  readonly includeWarnings?: boolean;
  /** RFC-4180 record delimiter (default: `"\r\n"` per RFC-4180 Section 2.1). */
  readonly lineEnding?: "\r\n" | "\n";
  /** Prepend UTF-8 BOM `\uFEFF` for legacy Excel compatibility (default: `false`). */
  readonly includeUtf8Bom?: boolean;
  /** Floating-point formatting precision (default: `8`). */
  readonly decimals?: number;
}

export interface SvgExtractionOptions {
  /** Optional deterministic prefix slug prepended to generated `.svg` filenames. */
  readonly filenamePrefix?: string;
  /** Prepend `<?xml version="1.0" encoding="UTF-8"?>` header to standalone `.svg` files (default: `true`). */
  readonly includeXmlDeclaration?: boolean;
  /** Deduplicate identical sanitized SVG payloads across steps (default: `false`; intra-step duplicates are always deduplicated). */
  readonly deduplicateAcrossSteps?: boolean;
}

export interface StandaloneSvgArtifact {
  /** Deterministic, filesystem-safe `.svg` filename (e.g. `"01-prisma2020FlowSvg-buildPrisma2020FlowCounts-9a8b7c6d.svg"`). */
  readonly filename: string;
  /** Sanitized standalone `.svg` XML file payload. */
  readonly content: string;
  /** Standard SVG MIME type. */
  readonly mimeType: "image/svg+xml;charset=utf-8";
  /** 1-based artifact index in deterministic extraction order. */
  readonly index: number;
  /** Step identifier (`"step-1"` for single-engine runs, or pipeline `stepId`). */
  readonly stepId: string;
  /** Canonical scientific engine ID. */
  readonly engineId: string;
  /** Invoked engine function name. */
  readonly functionName: string;
  /** Result field path where the SVG originated (e.g. `"svgPreview"` or `"forestPlotSvg"`). */
  readonly sourceField: string;
  /** Lowercase 64-hex FIPS 180-4 SHA-256 digest of `content`. */
  readonly sha256: string;
  /** Exact UTF-8 byte length of `content`. */
  readonly byteLength: number;
  /** Diagnostic list of unsafe constructs stripped during SVG sanitization. */
  readonly removedUnsafeItems: readonly string[];
}

// ============================================================================
// Pure-TypeScript UTF-8 & FIPS 180-4 SHA-256 (Zero `node:crypto` / DOM Deps)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function encodeUtf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Computes a deterministic lowercase 64-character hex FIPS 180-4 SHA-256 digest
 * of any UTF-8 string using pure ES2023 arithmetic (works identically in Node and browser).
 */
export function computeDeterministicSha256(input: string): string {
  const msg = encodeUtf8Bytes(input);
  const bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
  const bitLenLo = (msg.length * 8) >>> 0;

  const paddedLength = (((msg.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLength);
  padded.set(msg);
  padded[msg.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, bitLenHi, false);
  view.setUint32(paddedLength - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

// ============================================================================
// Canonical JSON, Number Formatting, Unit Inference & Escaping Helpers
// ============================================================================

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

export function looksLikeSvgMarkup(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length < 10) return false;
  return /^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[\s\S]*?>\s*)?<svg\b/i.test(
    trimmed,
  );
}

/**
 * Recursively transforms an arbitrary JS value into a deterministic, `JSON.stringify`-safe
 * value with lexicographically sorted object keys, `bigint` string conversion, `-0 -> 0`,
 * non-finite IEEE-754 float tagging, and cycle protection.
 */
export function canonicalizeForJsonReceipt(
  value: unknown,
  options?: { omitSvgMarkup?: boolean },
  seen: Set<object> = new Set(),
): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString(10);
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (value === Number.POSITIVE_INFINITY) return "Infinity";
    if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "string") {
    if (options?.omitSvgMarkup && looksLikeSvgMarkup(value)) {
      return `[Standalone SVG omitted: ${encodeUtf8Bytes(value).length} bytes]`;
    }
    return value;
  }
  if (typeof value === "function" || typeof value === "symbol") {
    return String(value);
  }

  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    const arr = Array.from(value as unknown as ArrayLike<number | bigint>);
    return arr.map((item) => canonicalizeForJsonReceipt(item, options, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    const nextSeen = new Set(seen);
    nextSeen.add(value);

    if (Array.isArray(value)) {
      return value.map((item) => canonicalizeForJsonReceipt(item, options, nextSeen));
    }

    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      out[key] = canonicalizeForJsonReceipt(record[key], options, nextSeen);
    }
    return out;
  }

  return String(value);
}

export function formatScientificNumber(value: number, decimals = 6): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  const clean = Object.is(value, -0) ? 0 : value;
  if (Number.isInteger(clean) && Math.abs(clean) < 1e12) {
    return String(clean);
  }
  const abs = Math.abs(clean);
  if (abs > 0 && (abs >= 1e6 || abs < 1e-4)) {
    const expDigits = Math.max(2, Math.min(10, decimals - 1));
    return clean.toExponential(expDigits).replace(/(\.\d*?[1-9])0+e/, "$1e").replace(/\.0+e/, "e");
  }
  const fixedDigits = Math.max(1, Math.min(12, decimals));
  const fixed = clean.toFixed(fixedDigits);
  return fixed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

const METRIC_UNIT_SUFFIX_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|[a-zA-Z0-9_])temperatureK$/i, "K"],
  [/(?:^|[a-zA-Z0-9_])tempK$/i, "K"],
  [/(?:^|[a-zA-Z0-9_])temperatureC$/i, "°C"],
  [/(?:^|[a-zA-Z0-9_])tempC$/i, "°C"],
  [/[a-zA-Z0-9_]KjPerMol$/i, "kJ/mol"],
  [/[a-zA-Z0-9_]KjMol$/i, "kJ/mol"],
  [/[a-zA-Z0-9_]KcalMol$/i, "kcal/mol"],
  [/[a-zA-Z0-9_]JPerMolK$/i, "J/(mol·K)"],
  [/[a-zA-Z0-9_]PerEv$/, "eV^-1"],
  [/[a-zA-Z0-9_]Ev$/, "eV"],
  [/[a-zA-Z0-9_]Mev$/, "meV"],
  [/[a-zA-Z0-9_]Angstroms?$/, "Å"],
  [/[a-zA-Z0-9_]Nm$/, "nm"],
  [/[a-zA-Z0-9_]Um$/, "μm"],
  [/[a-zA-Z0-9_]Mm$/, "mm"],
  [/[a-zA-Z0-9_]CmInv$/, "cm^-1"],
  [/[a-zA-Z0-9_]Deg$/, "deg"],
  [/[a-zA-Z0-9_]Rad$/, "rad"],
  [/(?:^|[a-zA-Z0-9_])potentialV$/i, "V"],
  [/(?:^|[a-zA-Z0-9_])voltageV$/i, "V"],
  [/[a-zA-Z0-9_]MvDec$/, "mV/dec"],
  [/[a-zA-Z0-9_]Mv$/, "mV"],
  [/[a-zA-Z0-9_]Khz$/i, "kHz"],
  [/[a-zA-Z0-9_]Mhz$/i, "MHz"],
  [/[a-zA-Z0-9_]Hz$/, "Hz"],
  [/[a-zA-Z0-9_]Ms$/, "ms"],
  [/[a-zA-Z0-9_]PerSec$/, "s^-1"],
  [/[a-zA-Z0-9_]SInv$/, "s^-1"],
  [/[a-zA-Z0-9_]Sec$/, "s"],
  [/[a-zA-Z0-9_]Db$/, "dB"],
  [/[a-zA-Z0-9_]Pct$/, "%"],
  [/[a-zA-Z0-9_]Percent$/i, "%"],
  [/[a-zA-Z0-9_]Mbar$/i, "mbar"],
  [/[a-zA-Z0-9_]Kpa$/i, "kPa"],
  [/[a-zA-Z0-9_]Atm$/, "atm"],
  [/[a-zA-Z0-9_]Mmol$/i, "mmol"],
  [/[a-zA-Z0-9_]Umol$/i, "μmol"],
  [/[a-zA-Z0-9_]Mg$/, "mg"],
  [/[a-zA-Z0-9_]Ml$/, "mL"],
  [/[a-zA-Z0-9_]Ul$/, "μL"],
];

export function inferUnitFromMetricKey(metricKey: string): string {
  const leaf = metricKey.split(".").pop()?.replace(/\[\d+\]/g, "") ?? metricKey;
  for (const [pattern, unit] of METRIC_UNIT_SUFFIX_RULES) {
    if (pattern.test(leaf)) {
      return unit;
    }
  }
  return "";
}

function escapeMarkdownTableCell(raw: string): string {
  return raw
    .replace(/\r?\n/g, " ")
    .replace(/\t/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

const LATEX_SPECIAL_CHAR_MAP: Readonly<Record<string, string>> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  "&": "\\&",
  "%": "\\%",
  "$": "\\$",
  "#": "\\#",
  "_": "\\_",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
  "<": "$<$",
  ">": "$>$",
  "≤": "$\\leq$",
  "≥": "$\\geq$",
  "≠": "$\\neq$",
  "≈": "$\\approx$",
  "±": "$\\pm$",
  "×": "$\\times$",
  "÷": "$\\div$",
  "−": "$-$",
  "–": "--",
  "—": "---",
  "·": "$\\cdot$",
  "•": "$\\bullet$",
  "°": "$^\\circ$",
  "℃": "$^\\circ$C",
  "Å": "\\AA{}",
  "Å": "\\AA{}",
  "‡": "\\ddag{}",
  "→": "$\\rightarrow$",
  "⟶": "$\\rightarrow$",
  "←": "$\\leftarrow$",
  "↔": "$\\leftrightarrow$",
  "⇌": "$\\leftrightarrow$",
  "μ": "$\\mu$",
  "µ": "$\\mu$",
  "α": "$\\alpha$",
  "β": "$\\beta$",
  "γ": "$\\gamma$",
  "δ": "$\\delta$",
  "ε": "$\\varepsilon$",
  "ζ": "$\\zeta$",
  "η": "$\\eta$",
  "θ": "$\\theta$",
  "κ": "$\\kappa$",
  "λ": "$\\lambda$",
  "ν": "$\\nu$",
  "ξ": "$\\xi$",
  "π": "$\\pi$",
  "ρ": "$\\rho$",
  "σ": "$\\sigma$",
  "τ": "$\\tau$",
  "φ": "$\\varphi$",
  "χ": "$\\chi$",
  "ψ": "$\\psi$",
  "ω": "$\\omega$",
  "Δ": "$\\Delta$",
  "Γ": "$\\Gamma$",
  "Θ": "$\\Theta$",
  "Λ": "$\\Lambda$",
  "Π": "$\\Pi$",
  "Σ": "$\\Sigma$",
  "Φ": "$\\Phi$",
  "Ψ": "$\\Psi$",
  "Ω": "$\\Omega$",
  "⁰": "$^0$",
  "¹": "$^1$",
  "²": "$^2$",
  "³": "$^3$",
  "⁴": "$^4$",
  "⁵": "$^5$",
  "⁶": "$^6$",
  "⁷": "$^7$",
  "⁸": "$^8$",
  "⁹": "$^9$",
  "⁺": "$^+$",
  "⁻": "$^-$",
  "₀": "$_0$",
  "₁": "$_1$",
  "₂": "$_2$",
  "₃": "$_3$",
  "₄": "$_4$",
  "₅": "$_5$",
  "₆": "$_6$",
  "₇": "$_7$",
  "₈": "$_8$",
  "₉": "$_9$",
  "₊": "$_+$",
  "₋": "$_-$",
};

/**
 * Single-pass LaTeX `booktabs` cell & caption escaper.
 * Escapes all 10 reserved LaTeX characters plus scientific Greek, math, and
 * Unicode superscript/subscript symbols without ever double-escaping its own braces.
 */
export function escapeLatexBooktabsText(raw: string): string {
  const collapsed = raw.replace(/[\r\n\t]+/g, " ");
  let out = "";
  for (const ch of collapsed) {
    out += LATEX_SPECIAL_CHAR_MAP[ch] ?? ch;
  }
  return out;
}

/**
 * Formats a single field strictly according to RFC-4180 Sections 2.5–2.7.
 */
export function formatRfc4180CsvField(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function sanitizeSlugSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
}

function sanitizeLatexLabel(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9:-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "tab:scientific-engine-summary";
}

function truncateTextDeterministically(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(1, maxLength - 3))}...`;
}

// ============================================================================
// Normalization & Deep Metric / Warning / Tabular / SVG Discovery
// ============================================================================

const WARNING_KEY_REGEX =
  /^(?:warnings?|alerts?|hazards?|cautions?|violations?|errors?|risks?|peroxideWarnings?|auditWarnings?|safetyWarnings?)$/i;

function summarizeArrayPreview(arr: readonly unknown[], decimals: number): {
  valueType: string;
  preview: string;
} {
  if (arr.length === 0) {
    return { valueType: "array[0]", preview: "[]" };
  }
  const first = arr[0];
  if (typeof first === "number") {
    const sample = arr
      .slice(0, 5)
      .map((v) => (typeof v === "number" ? formatScientificNumber(v, decimals) : String(v)));
    const suffix = arr.length > 5 ? `, ... (+${arr.length - 5} more)` : "";
    return { valueType: `number[${arr.length}]`, preview: `[${sample.join(", ")}${suffix}]` };
  }
  if (typeof first === "string" || typeof first === "boolean" || typeof first === "bigint") {
    const sample = arr
      .slice(0, 4)
      .map((v) => (looksLikeSvgMarkup(v) ? "[SVG]" : JSON.stringify(String(v))));
    const suffix = arr.length > 4 ? `, ... (+${arr.length - 4} more)` : "";
    return {
      valueType: `${typeof first}[${arr.length}]`,
      preview: `[${sample.join(", ")}${suffix}]`,
    };
  }
  if (isPlainObject(first)) {
    const keys = Object.keys(first).slice(0, 5);
    const keyHint = keys.length > 0 ? ` {${keys.join(", ")}}` : "";
    return { valueType: `object[${arr.length}]`, preview: `${arr.length} rows${keyHint}` };
  }
  return { valueType: `array[${arr.length}]`, preview: `[${arr.length} items]` };
}

function flattenInputParameters(
  args: unknown,
  ctx: { stepIndex: number; stepId: string; engineId: string; decimals: number },
): ParameterSummaryEntry[] {
  const entries: ParameterSummaryEntry[] = [];

  const visit = (val: unknown, path: string, depth: number): void => {
    if (val === undefined) return;
    if (val === null) {
      entries.push({
        stepIndex: ctx.stepIndex,
        stepId: ctx.stepId,
        engineId: ctx.engineId,
        key: path,
        valueType: "null",
        formattedValue: "null",
        unit: inferUnitFromMetricKey(path),
      });
      return;
    }
    if (typeof val === "number") {
      entries.push({
        stepIndex: ctx.stepIndex,
        stepId: ctx.stepId,
        engineId: ctx.engineId,
        key: path,
        valueType: Number.isInteger(val) ? "integer" : "number",
        formattedValue: formatScientificNumber(val, ctx.decimals),
        unit: inferUnitFromMetricKey(path),
      });
      return;
    }
    if (typeof val === "boolean") {
      entries.push({
        stepIndex: ctx.stepIndex,
        stepId: ctx.stepId,
        engineId: ctx.engineId,
        key: path,
        valueType: "boolean",
        formattedValue: val ? "true" : "false",
        unit: "",
      });
      return;
    }
    if (typeof val === "bigint") {
      entries.push({
        stepIndex: ctx.stepIndex,
        stepId: ctx.stepId,
        engineId: ctx.engineId,
        key: path,
        valueType: "integer",
        formattedValue: val.toString(10),
        unit: inferUnitFromMetricKey(path),
      });
      return;
    }
    if (typeof val === "string") {
      const formatted = looksLikeSvgMarkup(val)
        ? `[Standalone SVG input: ${encodeUtf8Bytes(val).length} bytes]`
        : truncateTextDeterministically(val.replace(/\s+/g, " ").trim(), 160);
      entries.push({
        stepIndex: ctx.stepIndex,
        stepId: ctx.stepId,
        engineId: ctx.engineId,
        key: path,
        valueType: "string",
        formattedValue: formatted,
        unit: inferUnitFromMetricKey(path),
      });
      return;
    }
    if (Array.isArray(val)) {
      const { valueType, preview } = summarizeArrayPreview(val, ctx.decimals);
      entries.push({
        stepIndex: ctx.stepIndex,
        stepId: ctx.stepId,
        engineId: ctx.engineId,
        key: path,
        valueType,
        formattedValue: preview,
        unit: inferUnitFromMetricKey(path),
      });
      return;
    }
    if (isPlainObject(val)) {
      const keys = Object.keys(val).filter((k) => val[k] !== undefined);
      if (keys.length === 0) {
        entries.push({
          stepIndex: ctx.stepIndex,
          stepId: ctx.stepId,
          engineId: ctx.engineId,
          key: path,
          valueType: "object",
          formattedValue: "{}",
          unit: "",
        });
        return;
      }
      if (depth >= 3) {
        entries.push({
          stepIndex: ctx.stepIndex,
          stepId: ctx.stepId,
          engineId: ctx.engineId,
          key: path,
          valueType: "object",
          formattedValue: truncateTextDeterministically(
            JSON.stringify(canonicalizeForJsonReceipt(val, { omitSvgMarkup: true })),
            160,
          ),
          unit: "",
        });
        return;
      }
      for (const k of keys) {
        const nextPath = path ? `${path}.${k}` : k;
        visit(val[k], nextPath, depth + 1);
      }
    }
  };

  if (args === undefined) {
    return entries;
  }

  if (Array.isArray(args)) {
    if (args.length === 1 && isPlainObject(args[0])) {
      visit(args[0], "", 0);
    } else {
      args.forEach((item, idx) => {
        if (isPlainObject(item)) {
          visit(item, `arg[${idx}]`, 1);
        } else {
          visit(item, `arg[${idx}]`, 1);
        }
      });
    }
  } else if (isPlainObject(args)) {
    visit(args, "", 0);
  } else {
    visit(args, "arg[0]", 1);
  }

  return entries;
}

function formatWarningObjectItem(obj: Record<string, unknown>): string | null {
  const messageField =
    obj.message ??
    obj.summary ??
    obj.description ??
    obj.warning ??
    obj.detail ??
    obj.reason ??
    obj.text ??
    obj.note;

  const prefixParts: string[] = [];
  if (typeof obj.severity === "string" && obj.severity.trim()) {
    prefixParts.push(obj.severity.trim());
  }
  if (typeof obj.code === "string" && obj.code.trim()) {
    prefixParts.push(obj.code.trim());
  }
  if (typeof obj.reagent === "string" && obj.reagent.trim()) {
    prefixParts.push(obj.reagent.trim());
  } else if (typeof obj.chemical === "string" && obj.chemical.trim()) {
    prefixParts.push(obj.chemical.trim());
  }

  if (typeof messageField === "string" && messageField.trim()) {
    const prefix = prefixParts.length > 0 ? `[${prefixParts.join(" / ")}] ` : "";
    return `${prefix}${messageField.trim()}`;
  }
  if (prefixParts.length > 0) {
    return prefixParts.join(" — ");
  }
  return null;
}

function classifyPrimitiveMetric(
  val: number | string | boolean | bigint | null,
  decimals: number,
): {
  rawValue: number | string | boolean | null;
  formattedValue: string;
  valueType: "number" | "integer" | "boolean" | "string" | "null";
} {
  if (val === null) {
    return { rawValue: null, formattedValue: "null", valueType: "null" };
  }
  if (typeof val === "boolean") {
    return { rawValue: val, formattedValue: val ? "true" : "false", valueType: "boolean" };
  }
  if (typeof val === "bigint") {
    const str = val.toString(10);
    return { rawValue: str, formattedValue: str, valueType: "integer" };
  }
  if (typeof val === "number") {
    const clean = Object.is(val, -0) ? 0 : val;
    const isInt = Number.isFinite(clean) && Number.isInteger(clean);
    return {
      rawValue: clean,
      formattedValue: formatScientificNumber(clean, decimals),
      valueType: isInt ? "integer" : "number",
    };
  }
  return {
    rawValue: val,
    formattedValue: val,
    valueType: "string",
  };
}

function extractStepOutputs(
  result: unknown,
  svgPreview: string | undefined,
  ctx: {
    stepIndex: number;
    stepId: string;
    engineId: string;
    domain: string;
    functionName: string;
    decimals: number;
  },
): {
  scalarMetrics: ScalarMetricEntry[];
  tabularMetrics: TabularMetricEntry[];
  warnings: WarningCalloutEntry[];
  rawSvgs: DiscoveredRawSvg[];
} {
  const scalarMetrics: ScalarMetricEntry[] = [];
  const tabularMetrics: TabularMetricEntry[] = [];
  const warnings: WarningCalloutEntry[] = [];
  const warningSeen = new Set<string>();
  const rawSvgs: DiscoveredRawSvg[] = [];

  const pushWarning = (msg: string): void => {
    const normalized = msg.replace(/\s+/g, " ").trim();
    if (!normalized || looksLikeSvgMarkup(normalized) || warningSeen.has(normalized)) return;
    warningSeen.add(normalized);
    warnings.push({
      stepIndex: ctx.stepIndex,
      stepId: ctx.stepId,
      engineId: ctx.engineId,
      message: normalized,
    });
  };

  const pushScalar = (
    key: string,
    val: number | string | boolean | bigint | null,
  ): void => {
    if (typeof val === "string" && looksLikeSvgMarkup(val)) return;
    const classified = classifyPrimitiveMetric(val, ctx.decimals);
    scalarMetrics.push({
      stepIndex: ctx.stepIndex,
      stepId: ctx.stepId,
      engineId: ctx.engineId,
      domain: ctx.domain,
      functionName: ctx.functionName,
      key,
      rawValue: classified.rawValue,
      formattedValue: classified.formattedValue,
      valueType: classified.valueType,
      unit: inferUnitFromMetricKey(key),
    });
  };

  const pushTabularCell = (
    tableName: string,
    rowIndex: number,
    columnKey: string,
    val: number | string | boolean | bigint | null,
  ): void => {
    if (typeof val === "string" && looksLikeSvgMarkup(val)) return;
    const classified = classifyPrimitiveMetric(val, ctx.decimals);
    tabularMetrics.push({
      stepIndex: ctx.stepIndex,
      stepId: ctx.stepId,
      engineId: ctx.engineId,
      domain: ctx.domain,
      functionName: ctx.functionName,
      tableName,
      rowIndex,
      columnKey,
      formattedValue: classified.formattedValue,
      valueType: classified.valueType,
      unit: inferUnitFromMetricKey(columnKey),
    });
  };

  // 1. Discover SVGs from result first (so specific field names take priority over generic svgPreview)
  const discoverSvgsInValue = (val: unknown, path: string, depth: number): void => {
    if (depth > 6 || val === null || val === undefined) return;
    if (typeof val === "string") {
      if (looksLikeSvgMarkup(val)) {
        rawSvgs.push({
          stepIndex: ctx.stepIndex,
          stepId: ctx.stepId,
          engineId: ctx.engineId,
          functionName: ctx.functionName,
          sourceField: path || "result",
          rawSvg: val.trim(),
        });
      }
      return;
    }
    if (Array.isArray(val)) {
      val.forEach((item, idx) => discoverSvgsInValue(item, `${path || "result"}[${idx}]`, depth + 1));
      return;
    }
    if (isPlainObject(val)) {
      for (const key of Object.keys(val)) {
        const nextPath = path ? `${path}.${key}` : key;
        discoverSvgsInValue(val[key], nextPath, depth + 1);
      }
    }
  };

  discoverSvgsInValue(result, "", 0);
  if (svgPreview && looksLikeSvgMarkup(svgPreview)) {
    rawSvgs.push({
      stepIndex: ctx.stepIndex,
      stepId: ctx.stepId,
      engineId: ctx.engineId,
      functionName: ctx.functionName,
      sourceField: "svgPreview",
      rawSvg: svgPreview.trim(),
    });
  }

  // 2. Flatten tabular arrays helper
  const extractTabularArray = (tableName: string, arr: readonly unknown[]): void => {
    arr.forEach((rowItem, rowIndex) => {
      if (rowItem === undefined) return;
      if (
        rowItem === null ||
        typeof rowItem === "number" ||
        typeof rowItem === "string" ||
        typeof rowItem === "boolean" ||
        typeof rowItem === "bigint"
      ) {
        pushTabularCell(tableName, rowIndex, "value", rowItem);
        return;
      }
      if (Array.isArray(rowItem)) {
        rowItem.forEach((cellItem, colIndex) => {
          if (
            cellItem === null ||
            typeof cellItem === "number" ||
            typeof cellItem === "string" ||
            typeof cellItem === "boolean" ||
            typeof cellItem === "bigint"
          ) {
            pushTabularCell(tableName, rowIndex, `col_${colIndex}`, cellItem);
          }
        });
        return;
      }
      if (isPlainObject(rowItem)) {
        const flattenRowObj = (obj: Record<string, unknown>, prefix: string, depth: number): void => {
          for (const key of Object.keys(obj)) {
            const cellVal = obj[key];
            if (cellVal === undefined) continue;
            const colKey = prefix ? `${prefix}.${key}` : key;
            if (
              cellVal === null ||
              typeof cellVal === "number" ||
              typeof cellVal === "string" ||
              typeof cellVal === "boolean" ||
              typeof cellVal === "bigint"
            ) {
              pushTabularCell(tableName, rowIndex, colKey, cellVal);
            } else if (
              Array.isArray(cellVal) &&
              cellVal.length <= 4 &&
              cellVal.every((x) => typeof x === "number" || typeof x === "string")
            ) {
              cellVal.forEach((tupleItem, tIdx) => {
                pushTabularCell(
                  tableName,
                  rowIndex,
                  `${colKey}[${tIdx}]`,
                  tupleItem as number | string,
                );
              });
            } else if (isPlainObject(cellVal) && depth < 2) {
              flattenRowObj(cellVal, colKey, depth + 1);
            }
          }
        };
        flattenRowObj(rowItem, "", 0);
      }
    });
  };

  // 3. Extract scalars, warnings, and tabular arrays based on root result shape
  if (result === undefined) {
    pushScalar("result", null);
  } else if (
    result === null ||
    typeof result === "number" ||
    typeof result === "boolean" ||
    typeof result === "bigint"
  ) {
    pushScalar("result", result);
  } else if (typeof result === "string") {
    if (looksLikeSvgMarkup(result)) {
      pushScalar("svgArtifactRendered", true);
    } else {
      pushScalar("result", result);
    }
  } else if (Array.isArray(result)) {
    pushScalar("itemCount", result.length);
    if (result.length > 0 && result.every((v) => typeof v === "number" && Number.isFinite(v))) {
      const nums = result as number[];
      const minVal = Math.min(...nums);
      const maxVal = Math.max(...nums);
      const meanVal = nums.reduce((acc, v) => acc + v, 0) / nums.length;
      pushScalar("min", minVal);
      pushScalar("max", maxVal);
      pushScalar("mean", meanVal);
    }
    extractTabularArray("result", result);
  } else if (isPlainObject(result)) {
    // Domain safety/validation warning synthesis when explicit flags indicate hazard/failure
    const severity = typeof result.severity === "string" ? result.severity.toUpperCase() : "";
    if (
      result.isCompatible === false ||
      severity === "CRITICAL" ||
      severity === "INCOMPATIBLE" ||
      severity === "CAUTION"
    ) {
      const summary =
        typeof result.mechanismSummary === "string" && result.mechanismSummary.trim()
          ? result.mechanismSummary.trim()
          : Array.isArray(result.consequences) && result.consequences.length > 0
            ? `Hazard consequences: ${result.consequences.join(", ")}`
            : "Chemical incompatibility or reactive hazard flagged.";
      pushWarning(`[${severity || "INCOMPATIBLE"}] ${summary}`);
    }
    if ((result.valid === false || result.isValid === false) && typeof result.reason === "string") {
      pushWarning(`Validation failed: ${result.reason}`);
    }

    const walkObject = (obj: Record<string, unknown>, prefix: string, depth: number): void => {
      for (const key of Object.keys(obj)) {
        const val = obj[key];
        if (val === undefined) continue;
        const metricPath = prefix ? `${prefix}.${key}` : key;

        if (WARNING_KEY_REGEX.test(key)) {
          if (typeof val === "string" && val.trim()) {
            pushWarning(val);
            continue;
          }
          if (Array.isArray(val)) {
            for (const item of val) {
              if (typeof item === "string" && item.trim()) {
                pushWarning(item);
              } else if (isPlainObject(item)) {
                const formatted = formatWarningObjectItem(item);
                if (formatted) pushWarning(formatted);
              }
            }
            continue;
          }
        }

        if (
          val === null ||
          typeof val === "number" ||
          typeof val === "boolean" ||
          typeof val === "bigint"
        ) {
          pushScalar(metricPath, val);
        } else if (typeof val === "string") {
          if (!looksLikeSvgMarkup(val)) {
            pushScalar(metricPath, val);
          }
        } else if (Array.isArray(val)) {
          pushScalar(`${metricPath}.count`, val.length);
          if (depth <= 1 && val.length > 0) {
            extractTabularArray(metricPath, val);
          }
        } else if (isPlainObject(val) && depth < 2) {
          walkObject(val, metricPath, depth + 1);
        }
      }
    };

    walkObject(result, "", 0);
  }

  if (scalarMetrics.length === 0 && rawSvgs.length > 0) {
    pushScalar("svgArtifactCount", rawSvgs.length);
  }

  return { scalarMetrics, tabularMetrics, warnings, rawSvgs };
}

function isSingleEngineRunEnvelope(source: unknown): source is SingleEngineRunEnvelope {
  return (
    isPlainObject(source) &&
    isPlainObject(source.response) &&
    typeof source.response.engineId === "string" &&
    "result" in source.response
  );
}

function isMultiStepPipelineInput(source: unknown): source is MultiStepPipelineReportInput {
  return (
    isPlainObject(source) &&
    !("engineId" in source && "result" in source) &&
    Array.isArray(source.steps)
  );
}

function isInvokeResponseLike(item: unknown): item is InvokeScientificEngineResponse {
  return (
    isPlainObject(item) &&
    typeof item.engineId === "string" &&
    typeof item.functionName === "string" &&
    "result" in item &&
    !("response" in item)
  );
}

function resolveDomainMeta(domainId: string): {
  id: string;
  titleZh: string;
  titleEn: string;
} {
  const found = SCIENTIFIC_ENGINE_DOMAINS.find((d) => d.id === domainId);
  if (found) {
    return { id: found.id, titleZh: found.titleZh, titleEn: found.titleEn };
  }
  return { id: domainId || "scientific-suite", titleZh: domainId || "科学计算", titleEn: domainId || "Scientific Suite" };
}

function normalizeStepItem(
  rawItem: InvokeScientificEngineResponse | PipelineStepReportInput,
  stepIndex: number,
  fallbackArgs: unknown,
  decimals: number,
): NormalizedStepReport {
  if (isInvokeResponseLike(rawItem) && !("stepId" in rawItem) && !("resolvedArgs" in rawItem)) {
    const catalogEntry = findScientificEngine(rawItem.engineId);
    const domainId = rawItem.domain || catalogEntry?.domain || "scientific-suite";
    const domainMeta = resolveDomainMeta(domainId);
    const stepId = `step-${stepIndex}`;
    const engineId = catalogEntry?.id ?? rawItem.engineId;
    const functionName = rawItem.functionName || catalogEntry?.defaultFunction || "default";

    const parameters = flattenInputParameters(fallbackArgs, {
      stepIndex,
      stepId,
      engineId,
      decimals,
    });
    const outputs = extractStepOutputs(rawItem.result, rawItem.svgPreview, {
      stepIndex,
      stepId,
      engineId,
      domain: domainMeta.id,
      functionName,
      decimals,
    });

    return {
      stepIndex,
      stepId,
      labelZh: rawItem.titleZh || catalogEntry?.titleZh || engineId,
      engineId,
      domain: domainMeta.id,
      domainTitleZh: domainMeta.titleZh,
      domainTitleEn: domainMeta.titleEn,
      engineTitleZh: rawItem.titleZh || catalogEntry?.titleZh || engineId,
      engineTitleEn: catalogEntry?.titleEn || engineId,
      functionName,
      args: fallbackArgs,
      result: rawItem.result,
      parameters,
      ...outputs,
    };
  }

  const step = rawItem as PipelineStepReportInput;
  const resp = step.response;
  const rawEngineId = step.engineId ?? resp?.engineId ?? `step-${stepIndex}-engine`;
  const catalogEntry = findScientificEngine(rawEngineId);
  const engineId = catalogEntry?.id ?? rawEngineId;
  const domainId =
    (typeof step.domain === "string" && step.domain) ||
    resp?.domain ||
    catalogEntry?.domain ||
    "scientific-suite";
  const domainMeta = resolveDomainMeta(domainId);
  const stepId = step.stepId ?? step.id ?? `step-${stepIndex}`;
  const functionName =
    step.functionName ?? resp?.functionName ?? catalogEntry?.defaultFunction ?? "default";

  const resolvedArgs =
    step.resolvedArgs !== undefined
      ? step.resolvedArgs
      : step.resolvedInputs !== undefined
        ? step.resolvedInputs
        : step.resolvedInput !== undefined
          ? step.resolvedInput
          : step.args !== undefined
            ? step.args
            : step.input !== undefined
              ? step.input
              : fallbackArgs;

  const resolvedResult =
    resp !== undefined
      ? resp.result
      : step.output !== undefined
        ? step.output
        : step.result;

  const resolvedSvgPreview = step.svgPreview ?? resp?.svgPreview;
  const durationMs =
    typeof step.durationMs === "number"
      ? step.durationMs
      : typeof step.timingMs === "number"
        ? step.timingMs
        : typeof step.elapsedMs === "number"
          ? step.elapsedMs
          : undefined;

  const engineTitleZh =
    step.titleZh ?? resp?.titleZh ?? catalogEntry?.titleZh ?? step.labelZh ?? engineId;
  const engineTitleEn = catalogEntry?.titleEn ?? engineId;
  const labelZh = step.labelZh ?? engineTitleZh;

  const parameters = flattenInputParameters(resolvedArgs, {
    stepIndex,
    stepId,
    engineId,
    decimals,
  });
  const outputs = extractStepOutputs(resolvedResult, resolvedSvgPreview, {
    stepIndex,
    stepId,
    engineId,
    domain: domainMeta.id,
    functionName,
    decimals,
  });

  return {
    stepIndex,
    stepId,
    labelZh,
    engineId,
    domain: domainMeta.id,
    domainTitleZh: domainMeta.titleZh,
    domainTitleEn: domainMeta.titleEn,
    engineTitleZh,
    engineTitleEn,
    functionName,
    args: resolvedArgs,
    result: resolvedResult,
    ...(durationMs !== undefined ? { durationMs } : {}),
    parameters,
    ...outputs,
  };
}

/**
 * Normalizes any single `InvokeScientificEngineResponse`, single-run envelope,
 * step array, or multi-step pipeline execution result into a deterministic
 * `NormalizedScientificReport` with provenance SHA-256 hashing.
 */
export function normalizeScientificReportSource(
  source: ScientificReportSource,
  options?: { args?: unknown; decimals?: number },
): NormalizedScientificReport {
  const decimals = options?.decimals ?? 6;

  if (Array.isArray(source)) {
    const steps = source.map((item, idx) =>
      normalizeStepItem(item, idx + 1, idx === 0 ? options?.args : undefined, decimals),
    );
    const summedDuration = steps.every((s) => typeof s.durationMs === "number")
      ? steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0)
      : undefined;
    const canonicalPayload = JSON.stringify(
      canonicalizeForJsonReceipt({
        mode: "pipeline",
        steps: steps.map((s) => ({
          stepId: s.stepId,
          engineId: s.engineId,
          functionName: s.functionName,
          args: s.args,
          result: s.result,
        })),
      }),
    );
    const provenanceSha256 = computeDeterministicSha256(canonicalPayload);
    return {
      mode: "pipeline",
      reportId: "multi-step-pipeline",
      titleZh: `多步科研计算流水线 (${steps.length} 步)`,
      titleEn: `Multi-Step Scientific Computation Pipeline (${steps.length} Steps)`,
      ...(summedDuration !== undefined ? { totalDurationMs: summedDuration } : {}),
      provenanceSha256,
      steps,
      allParameters: steps.flatMap((s) => s.parameters),
      allScalarMetrics: steps.flatMap((s) => s.scalarMetrics),
      allTabularMetrics: steps.flatMap((s) => s.tabularMetrics),
      allWarnings: steps.flatMap((s) => s.warnings),
    };
  }

  if (isMultiStepPipelineInput(source)) {
    const pipelineInput = source.input !== undefined ? source.input : source.inputs;
    const baseSteps = source.steps.map((item, idx) =>
      normalizeStepItem(item, idx + 1, undefined, decimals),
    );

    // Attach any top-level pipeline.svgPreviews that were not already attached on individual steps
    const extraPipelineSvgs = new Map<number, DiscoveredRawSvg[]>();
    if (source.svgPreviews) {
      if (Array.isArray(source.svgPreviews)) {
        source.svgPreviews.forEach((entry, idx) => {
          if (typeof entry === "string" && looksLikeSvgMarkup(entry)) {
            const targetStep = baseSteps[Math.min(idx, Math.max(0, baseSteps.length - 1))];
            const stepNum = targetStep?.stepIndex ?? 1;
            const list = extraPipelineSvgs.get(stepNum) ?? [];
            list.push({
              stepIndex: stepNum,
              stepId: targetStep?.stepId ?? `step-${stepNum}`,
              engineId: targetStep?.engineId ?? "pipeline",
              functionName: targetStep?.functionName ?? "pipeline",
              sourceField: `pipelineSvgPreviews[${idx}]`,
              rawSvg: entry.trim(),
            });
            extraPipelineSvgs.set(stepNum, list);
          } else if (isPlainObject(entry)) {
            const item = entry as unknown as PipelineSvgEntryLike;
            if (typeof item.svg === "string" && looksLikeSvgMarkup(item.svg)) {
              const matched =
                baseSteps.find(
                  (s) =>
                    (item.stepId && s.stepId === item.stepId) ||
                    (item.engineId && s.engineId === item.engineId),
                ) ?? baseSteps[0];
              const stepNum = matched?.stepIndex ?? 1;
              const list = extraPipelineSvgs.get(stepNum) ?? [];
              list.push({
                stepIndex: stepNum,
                stepId: item.stepId ?? matched?.stepId ?? `step-${stepNum}`,
                engineId: item.engineId ?? matched?.engineId ?? "pipeline",
                functionName: matched?.functionName ?? "pipeline",
                sourceField: item.label ?? "pipelineSvgPreviews",
                rawSvg: item.svg.trim(),
              });
              extraPipelineSvgs.set(stepNum, list);
            }
          }
        });
      } else if (isPlainObject(source.svgPreviews)) {
        const svgRecord = source.svgPreviews as Readonly<Record<string, string>>;
        for (const key of Object.keys(svgRecord)) {
          const svgVal = svgRecord[key];
          if (typeof svgVal === "string" && looksLikeSvgMarkup(svgVal)) {
            const matched =
              baseSteps.find((s) => s.stepId === key || s.engineId === key) ?? baseSteps[0];
            const stepNum = matched?.stepIndex ?? 1;
            const list = extraPipelineSvgs.get(stepNum) ?? [];
            list.push({
              stepIndex: stepNum,
              stepId: matched?.stepId ?? key,
              engineId: matched?.engineId ?? "pipeline",
              functionName: matched?.functionName ?? "pipeline",
              sourceField: `svgPreviews.${key}`,
              rawSvg: svgVal.trim(),
            });
            extraPipelineSvgs.set(stepNum, list);
          }
        }
      }
    }

    const steps: NormalizedStepReport[] = baseSteps.map((s) => {
      const extras = extraPipelineSvgs.get(s.stepIndex);
      if (!extras || extras.length === 0) return s;
      return { ...s, rawSvgs: [...s.rawSvgs, ...extras] };
    });

    const pipelineParameters =
      pipelineInput !== undefined
        ? flattenInputParameters(pipelineInput, {
            stepIndex: 0,
            stepId: "pipeline-input",
            engineId: source.pipelineId ?? source.id ?? "pipeline",
            decimals,
          })
        : [];

    const totalDurationMs =
      typeof source.totalDurationMs === "number"
        ? source.totalDurationMs
        : typeof source.durationMs === "number"
          ? source.durationMs
          : steps.length > 0 && steps.every((s) => typeof s.durationMs === "number")
            ? steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0)
            : undefined;

    const reportId = source.pipelineId ?? source.id ?? "scientific-pipeline";
    const titleZh =
      source.titleZh ?? source.title ?? `多步科研计算流水线 (${reportId})`;
    const titleEn = source.title ?? `Scientific Pipeline (${reportId})`;

    const canonicalPayload = JSON.stringify(
      canonicalizeForJsonReceipt({
        mode: "pipeline",
        reportId,
        pipelineInput,
        upstreamProvenanceHash: source.provenanceHash ?? null,
        steps: steps.map((s) => ({
          stepId: s.stepId,
          engineId: s.engineId,
          functionName: s.functionName,
          args: s.args,
          result: s.result,
        })),
      }),
    );
    const provenanceSha256 = computeDeterministicSha256(canonicalPayload);

    return {
      mode: "pipeline",
      reportId,
      titleZh,
      titleEn,
      ...(source.descriptionZh ? { descriptionZh: source.descriptionZh } : {}),
      ...(pipelineInput !== undefined ? { pipelineInput } : {}),
      ...(totalDurationMs !== undefined ? { totalDurationMs } : {}),
      ...(source.provenanceHash ? { upstreamProvenanceHash: source.provenanceHash } : {}),
      provenanceSha256,
      steps,
      allParameters: [...pipelineParameters, ...steps.flatMap((s) => s.parameters)],
      allScalarMetrics: steps.flatMap((s) => s.scalarMetrics),
      allTabularMetrics: steps.flatMap((s) => s.tabularMetrics),
      allWarnings: steps.flatMap((s) => s.warnings),
    };
  }

  if (isSingleEngineRunEnvelope(source)) {
    const effectiveArgs = source.args !== undefined ? source.args : options?.args;
    const step = normalizeStepItem(
      {
        response: source.response,
        args: effectiveArgs,
        durationMs: source.durationMs,
        stepId: source.stepId ?? "step-1",
        labelZh: source.labelZh,
      },
      1,
      effectiveArgs,
      decimals,
    );
    const canonicalPayload = JSON.stringify(
      canonicalizeForJsonReceipt({
        mode: "single",
        engineId: step.engineId,
        domain: step.domain,
        functionName: step.functionName,
        args: step.args,
        result: step.result,
      }),
    );
    const provenanceSha256 = computeDeterministicSha256(canonicalPayload);
    return {
      mode: "single",
      reportId: `${step.engineId}.${step.functionName}`,
      titleZh: step.engineTitleZh,
      titleEn: step.engineTitleEn,
      ...(step.durationMs !== undefined ? { totalDurationMs: step.durationMs } : {}),
      provenanceSha256,
      steps: [step],
      allParameters: step.parameters,
      allScalarMetrics: step.scalarMetrics,
      allTabularMetrics: step.tabularMetrics,
      allWarnings: step.warnings,
    };
  }

  // Bare InvokeScientificEngineResponse
  const singleResponse = source as InvokeScientificEngineResponse;
  const step = normalizeStepItem(singleResponse, 1, options?.args, decimals);
  const canonicalPayload = JSON.stringify(
    canonicalizeForJsonReceipt({
      mode: "single",
      engineId: step.engineId,
      domain: step.domain,
      functionName: step.functionName,
      args: step.args,
      result: step.result,
    }),
  );
  const provenanceSha256 = computeDeterministicSha256(canonicalPayload);
  return {
    mode: "single",
    reportId: `${step.engineId}.${step.functionName}`,
    titleZh: step.engineTitleZh,
    titleEn: step.engineTitleEn,
    provenanceSha256,
    steps: [step],
    allParameters: step.parameters,
    allScalarMetrics: step.scalarMetrics,
    allTabularMetrics: step.tabularMetrics,
    allWarnings: step.warnings,
  };
}

// ============================================================================
// 1. Electronic Lab Notebook (ELN) Markdown Report Formatter
// ============================================================================

/**
 * Formats an `InvokeScientificEngineResponse` or multi-step scientific pipeline result
 * as a structured, deterministic Electronic Lab Notebook (ELN) Markdown document
 * containing:
 * 1. Run metadata header table (engine/pipeline ID, domain, function, timing, SHA-256)
 * 2. Input parameter summary table
 * 3. Key scalar metrics table
 * 4. GFM warnings & safety callouts (`> [!WARNING]` / `> [!NOTE]`)
 * 5. Deterministic fenced JSON receipt (` ```json ... ``` `)
 */
export function formatEngineRunMarkdownReport(
  source: ScientificReportSource,
  options?: MarkdownReportOptions,
): string {
  const decimals = options?.decimals ?? 6;
  const report = normalizeScientificReportSource(source, {
    args: options?.args,
    decimals,
  });
  const svgArtifacts = extractStandaloneSvgArtifacts(source);

  const heading =
    options?.reportTitle?.trim() ||
    `Electronic Lab Notebook — ${report.titleZh} (${report.titleEn})`;

  const lines: string[] = [];
  lines.push(`# ${heading}`);
  lines.push("");

  if (report.descriptionZh) {
    lines.push(`> ${report.descriptionZh.replace(/\r?\n/g, " ")}`);
    lines.push("");
  }

  // Section 1: Metadata Header
  lines.push("## 1. Run Metadata");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("| :--- | :--- |");
  if (report.mode === "single") {
    const step = report.steps[0]!;
    lines.push(`| Execution Mode | Single Scientific Engine Run |`);
    lines.push(`| Engine ID | \`${escapeMarkdownTableCell(step.engineId)}\` |`);
    lines.push(
      `| Domain | \`${escapeMarkdownTableCell(step.domain)}\` (${escapeMarkdownTableCell(step.domainTitleZh)} / ${escapeMarkdownTableCell(step.domainTitleEn)}) |`,
    );
    lines.push(`| Function | \`${escapeMarkdownTableCell(step.functionName)}\` |`);
  } else {
    const uniqueDomains = Array.from(new Set(report.steps.map((s) => s.domain)));
    lines.push(`| Execution Mode | Multi-Step Scientific Pipeline (${report.steps.length} steps) |`);
    lines.push(`| Pipeline ID | \`${escapeMarkdownTableCell(report.reportId)}\` |`);
    lines.push(
      `| Domains Covered | ${uniqueDomains.map((d) => `\`${escapeMarkdownTableCell(d)}\``).join(", ") || "—"} |`,
    );
    lines.push(
      `| Step Sequence | ${report.steps.map((s) => `\`${escapeMarkdownTableCell(s.stepId)}\` (\`${escapeMarkdownTableCell(s.engineId)}.${escapeMarkdownTableCell(s.functionName)}\`)`).join(" -> ") || "—"} |`,
    );
  }

  if (options?.experimentId?.trim()) {
    lines.push(`| Experiment ID | \`${escapeMarkdownTableCell(options.experimentId.trim())}\` |`);
  }
  if (options?.operator?.trim()) {
    lines.push(`| Operator | ${escapeMarkdownTableCell(options.operator.trim())} |`);
  }
  if (options?.recordedAtIso?.trim()) {
    lines.push(`| Recorded At | \`${escapeMarkdownTableCell(options.recordedAtIso.trim())}\` |`);
  }
  if (report.totalDurationMs !== undefined) {
    lines.push(
      `| Execution Duration | ${formatScientificNumber(report.totalDurationMs, 3)} ms |`,
    );
  }
  lines.push(`| Standalone SVG Figures | ${svgArtifacts.length} |`);
  if (report.upstreamProvenanceHash) {
    lines.push(
      `| Pipeline Provenance Hash | \`${escapeMarkdownTableCell(report.upstreamProvenanceHash)}\` |`,
    );
  }
  lines.push(`| Receipt SHA-256 | \`${report.provenanceSha256}\` |`);
  lines.push("");

  if (options?.notes?.trim()) {
    lines.push(`**Lab Notes:** ${options.notes.trim().replace(/\r?\n/g, " ")}`);
    lines.push("");
  }

  // Section 2: Input Parameter Summary Table
  lines.push("## 2. Input Parameter Summary");
  lines.push("");
  if (report.mode === "single") {
    lines.push("| Parameter | Type | Value | Unit |");
    lines.push("| :--- | :--- | :--- | :--- |");
    if (report.allParameters.length === 0) {
      lines.push("| *(none)* | `undefined` | No explicit input parameters supplied | — |");
    } else {
      for (const param of report.allParameters) {
        lines.push(
          `| \`${escapeMarkdownTableCell(param.key)}\` | \`${escapeMarkdownTableCell(param.valueType)}\` | ${escapeMarkdownTableCell(param.formattedValue)} | ${escapeMarkdownTableCell(param.unit || "—")} |`,
        );
      }
    }
  } else {
    lines.push("| Step | Engine | Parameter | Type | Value | Unit |");
    lines.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
    if (report.allParameters.length === 0) {
      lines.push("| — | — | *(none)* | `undefined` | No explicit input parameters supplied | — |");
    } else {
      for (const param of report.allParameters) {
        lines.push(
          `| \`${escapeMarkdownTableCell(param.stepId)}\` | \`${escapeMarkdownTableCell(param.engineId)}\` | \`${escapeMarkdownTableCell(param.key)}\` | \`${escapeMarkdownTableCell(param.valueType)}\` | ${escapeMarkdownTableCell(param.formattedValue)} | ${escapeMarkdownTableCell(param.unit || "—")} |`,
        );
      }
    }
  }
  lines.push("");

  // Section 3: Key Scalar Metrics Table
  lines.push("## 3. Key Scalar Metrics");
  lines.push("");
  if (report.mode === "single") {
    lines.push("| Metric | Value | Unit | Type |");
    lines.push("| :--- | :--- | :--- | :--- |");
    if (report.allScalarMetrics.length === 0) {
      lines.push("| *(no scalar metrics)* | — | — | — |");
    } else {
      for (const metric of report.allScalarMetrics) {
        const displayVal = truncateTextDeterministically(metric.formattedValue, 160);
        lines.push(
          `| \`${escapeMarkdownTableCell(metric.key)}\` | ${escapeMarkdownTableCell(displayVal)} | ${escapeMarkdownTableCell(metric.unit || "—")} | \`${metric.valueType}\` |`,
        );
      }
    }
  } else {
    lines.push("| Step | Engine | Metric | Value | Unit | Type |");
    lines.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
    if (report.allScalarMetrics.length === 0) {
      lines.push("| — | — | *(no scalar metrics)* | — | — | — |");
    } else {
      for (const metric of report.allScalarMetrics) {
        const displayVal = truncateTextDeterministically(metric.formattedValue, 160);
        lines.push(
          `| \`${escapeMarkdownTableCell(metric.stepId)}\` | \`${escapeMarkdownTableCell(metric.engineId)}\` | \`${escapeMarkdownTableCell(metric.key)}\` | ${escapeMarkdownTableCell(displayVal)} | ${escapeMarkdownTableCell(metric.unit || "—")} | \`${metric.valueType}\` |`,
        );
      }
    }
  }
  lines.push("");

  // Section 4: Warnings & Diagnostic Callouts
  lines.push("## 4. Warnings & Diagnostic Callouts");
  lines.push("");
  if (report.allWarnings.length > 0) {
    lines.push("> [!WARNING]");
    for (const w of report.allWarnings) {
      const prefix =
        report.mode === "pipeline" ? `**[${w.stepId} · ${w.engineId}]** ` : "";
      lines.push(`> - ${prefix}${w.message}`);
    }
  } else {
    lines.push("> [!NOTE]");
    lines.push("> Zero diagnostic warnings or chemical safety incompatibilities flagged during deterministic execution.");
  }
  lines.push("");

  // Section 5: Fenced JSON Receipt
  lines.push("## 5. Deterministic JSON Receipt");
  lines.push("");
  const receiptObject =
    report.mode === "single"
      ? canonicalizeForJsonReceipt(
          {
            reportSchemaVersion: "1.0",
            mode: "single",
            provenanceSha256: report.provenanceSha256,
            engineId: report.steps[0]!.engineId,
            domain: report.steps[0]!.domain,
            functionName: report.steps[0]!.functionName,
            ...(report.steps[0]!.args !== undefined ? { args: report.steps[0]!.args } : {}),
            result: report.steps[0]!.result,
            svgArtifactFilenames: svgArtifacts.map((a) => a.filename),
          },
          { omitSvgMarkup: options?.omitSvgInJsonReceipt ?? false },
        )
      : canonicalizeForJsonReceipt(
          {
            reportSchemaVersion: "1.0",
            mode: "pipeline",
            pipelineId: report.reportId,
            provenanceSha256: report.provenanceSha256,
            ...(report.upstreamProvenanceHash
              ? { upstreamProvenanceHash: report.upstreamProvenanceHash }
              : {}),
            ...(report.pipelineInput !== undefined ? { input: report.pipelineInput } : {}),
            steps: report.steps.map((s) => ({
              stepId: s.stepId,
              engineId: s.engineId,
              domain: s.domain,
              functionName: s.functionName,
              ...(s.durationMs !== undefined ? { durationMs: s.durationMs } : {}),
              ...(s.args !== undefined ? { args: s.args } : {}),
              result: s.result,
            })),
            svgArtifactFilenames: svgArtifacts.map((a) => a.filename),
          },
          { omitSvgMarkup: options?.omitSvgInJsonReceipt ?? false },
        );

  const receiptJson = JSON.stringify(receiptObject, null, 2);
  const backtickMatches = receiptJson.match(/`{3,}/g);
  const maxBackticks = backtickMatches
    ? Math.max(...backtickMatches.map((m) => m.length))
    : 2;
  const fence = "`".repeat(Math.max(3, maxBackticks + 1));

  lines.push(`${fence}json`);
  lines.push(receiptJson);
  lines.push(fence);
  lines.push("");

  return lines.join("\n");
}

// ============================================================================
// 2. Escaped Valid LaTeX `booktabs` Appendix Formatter
// ============================================================================

/**
 * Formats an `InvokeScientificEngineResponse` or multi-step scientific pipeline result
 * as a compile-clean LaTeX `booktabs` Supporting Information summary table
 * (`\toprule`, `\midrule`, `\bottomrule`) with full single-pass escaping of all
 * LaTeX special characters, scientific units, and Greek/math symbols.
 */
export function formatEngineRunLatexAppendix(
  source: ScientificReportSource,
  options?: LatexAppendixOptions,
): string {
  const decimals = options?.decimals ?? 6;
  const maxTextLength = options?.maxTextLength ?? 120;
  const placement = (options?.placement?.trim() || "htbp").replace(/[^a-zA-Z!]/g, "") || "htbp";
  const tableEnv = options?.twoColumn ? "table*" : "table";

  const report = normalizeScientificReportSource(source, {
    args: options?.args,
    decimals,
  });

  const includeInputs = options?.includeInputs ?? report.allParameters.length > 0;

  const defaultCaption =
    report.mode === "single"
      ? `Deterministic computation summary for ${report.steps[0]!.engineTitleEn} (${report.steps[0]!.engineId}.${report.steps[0]!.functionName}).`
      : `Deterministic multi-step computation summary for ${report.titleEn} (${report.steps.length} steps).`;

  const rawCaption = options?.caption?.trim() || defaultCaption;
  const rawLabel =
    options?.label?.trim() ||
    `tab:sci-report-${report.mode === "single" ? report.steps[0]!.engineId : report.reportId}`;
  const safeLabel = sanitizeLatexLabel(rawLabel);

  const lines: string[] = [];
  lines.push("% Deterministic Scientific Engine Summary Table (requires \\usepackage{booktabs})");
  lines.push(`% Provenance SHA-256: ${report.provenanceSha256}`);

  if (!options?.bareTabular) {
    lines.push(`\\begin{${tableEnv}}[${placement}]`);
    lines.push("\\centering");
    lines.push(`\\caption{${escapeLatexBooktabsText(rawCaption)}}`);
    lines.push(`\\label{${safeLabel}}`);
  }

  if (report.mode === "single") {
    lines.push("\\begin{tabular}{lllr}");
    lines.push("\\toprule");
    lines.push("Category & Metric & Unit & Value \\\\");
    lines.push("\\midrule");

    let emittedRows = 0;
    if (includeInputs && report.allParameters.length > 0) {
      for (const param of report.allParameters) {
        const valText = truncateTextDeterministically(param.formattedValue, maxTextLength);
        lines.push(
          `Input & ${escapeLatexBooktabsText(param.key)} & ${escapeLatexBooktabsText(param.unit || "--")} & ${escapeLatexBooktabsText(valText)} \\\\`,
        );
        emittedRows++;
      }
      if (report.allScalarMetrics.length > 0) {
        lines.push("\\midrule");
      }
    }

    for (const metric of report.allScalarMetrics) {
      const valText = truncateTextDeterministically(metric.formattedValue, maxTextLength);
      lines.push(
        `Output & ${escapeLatexBooktabsText(metric.key)} & ${escapeLatexBooktabsText(metric.unit || "--")} & ${escapeLatexBooktabsText(valText)} \\\\`,
      );
      emittedRows++;
    }

    if (emittedRows === 0) {
      lines.push("Output & (none) & -- & -- \\\\");
    }

    lines.push("\\bottomrule");
    lines.push("\\end{tabular}");
  } else {
    lines.push("\\begin{tabular}{llllr}");
    lines.push("\\toprule");
    lines.push("Step & Engine & Metric & Unit & Value \\\\");
    lines.push("\\midrule");

    let emittedGroups = 0;
    if (includeInputs && report.allParameters.length > 0) {
      for (const param of report.allParameters) {
        const valText = truncateTextDeterministically(param.formattedValue, maxTextLength);
        lines.push(
          `${escapeLatexBooktabsText(param.stepId)} & ${escapeLatexBooktabsText(param.engineId)} & ${escapeLatexBooktabsText(`in:${param.key}`)} & ${escapeLatexBooktabsText(param.unit || "--")} & ${escapeLatexBooktabsText(valText)} \\\\`,
        );
      }
      emittedGroups++;
    }

    report.steps.forEach((step) => {
      if (step.scalarMetrics.length === 0) return;
      if (emittedGroups > 0) {
        lines.push("\\midrule");
      }
      for (const metric of step.scalarMetrics) {
        const valText = truncateTextDeterministically(metric.formattedValue, maxTextLength);
        lines.push(
          `${escapeLatexBooktabsText(step.stepId)} & ${escapeLatexBooktabsText(step.engineId)} & ${escapeLatexBooktabsText(metric.key)} & ${escapeLatexBooktabsText(metric.unit || "--")} & ${escapeLatexBooktabsText(valText)} \\\\`,
        );
      }
      emittedGroups++;
    });

    if (emittedGroups === 0) {
      lines.push("-- & -- & (none) & -- & -- \\\\");
    }

    lines.push("\\bottomrule");
    lines.push("\\end{tabular}");
  }

  if (!options?.bareTabular) {
    if (report.allWarnings.length > 0) {
      const joinedWarnings = report.allWarnings
        .map((w) =>
          report.mode === "pipeline" ? `[${w.stepId}] ${w.message}` : w.message,
        )
        .join("; ");
      const truncatedWarn = truncateTextDeterministically(joinedWarnings, 240);
      lines.push(
        `\\par\\smallskip{\\footnotesize \\textbf{Warnings:} ${escapeLatexBooktabsText(truncatedWarn)}}`,
      );
    }
    lines.push(`\\end{${tableEnv}}`);
  }

  return lines.join("\n");
}

// ============================================================================
// 3. RFC-4180 CSV Summary Flattener (Scalar + Tabular Array Metrics)
// ============================================================================

export const CSV_SUMMARY_HEADERS = [
  "step_index",
  "step_id",
  "engine_id",
  "domain",
  "function_name",
  "record_kind",
  "table_name",
  "row_index",
  "metric_key",
  "value",
  "value_type",
  "unit",
] as const;

/**
 * Formats an `InvokeScientificEngineResponse` or multi-step scientific pipeline result
 * into a strict RFC-4180 rectangular CSV table flattening:
 * - `input`: flattened input arguments (when available and `includeInputs !== false`)
 * - `scalar`: top-level and nested scalar metrics
 * - `tabular`: flattened rows & columns of object arrays, primitive vectors, and 2D matrices
 * - `warning`: extracted diagnostic and safety warnings
 */
export function formatEngineRunCsvSummary(
  source: ScientificReportSource,
  options?: CsvSummaryOptions,
): string {
  const decimals = options?.decimals ?? 8;
  const lineEnding = options?.lineEnding ?? "\r\n";
  const includeInputs = options?.includeInputs ?? true;
  const includeWarnings = options?.includeWarnings ?? true;

  const report = normalizeScientificReportSource(source, {
    args: options?.args,
    decimals,
  });

  const rows: Array<readonly [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ]> = [];

  // Header row (12 columns)
  rows.push(CSV_SUMMARY_HEADERS);

  const stepByIndex = new Map<number, NormalizedStepReport>();
  for (const s of report.steps) {
    stepByIndex.set(s.stepIndex, s);
  }

  if (includeInputs) {
    for (const param of report.allParameters) {
      const step = stepByIndex.get(param.stepIndex);
      rows.push([
        String(param.stepIndex),
        param.stepId,
        param.engineId,
        step?.domain ?? "pipeline",
        step?.functionName ?? "input",
        "input",
        "",
        "",
        param.key,
        param.formattedValue,
        param.valueType,
        param.unit,
      ]);
    }
  }

  for (const metric of report.allScalarMetrics) {
    rows.push([
      String(metric.stepIndex),
      metric.stepId,
      metric.engineId,
      metric.domain,
      metric.functionName,
      "scalar",
      "",
      "",
      metric.key,
      metric.formattedValue,
      metric.valueType,
      metric.unit,
    ]);
  }

  for (const tab of report.allTabularMetrics) {
    rows.push([
      String(tab.stepIndex),
      tab.stepId,
      tab.engineId,
      tab.domain,
      tab.functionName,
      "tabular",
      tab.tableName,
      String(tab.rowIndex),
      tab.columnKey,
      tab.formattedValue,
      tab.valueType,
      tab.unit,
    ]);
  }

  if (includeWarnings) {
    report.allWarnings.forEach((warn, idx) => {
      const step = stepByIndex.get(warn.stepIndex);
      rows.push([
        String(warn.stepIndex),
        warn.stepId,
        warn.engineId,
        step?.domain ?? "scientific-suite",
        step?.functionName ?? "default",
        "warning",
        "warnings",
        String(idx),
        "message",
        warn.message,
        "string",
        "",
      ]);
    });
  }

  const serializedLines = rows.map((record) =>
    record.map((field) => formatRfc4180CsvField(field)).join(","),
  );
  const body = serializedLines.join(lineEnding);
  return options?.includeUtf8Bom ? `\uFEFF${body}` : body;
}

// ============================================================================
// 4. Standalone `.svg` Sanitizer & Deterministic Artifact Extractor
// ============================================================================

const FORBIDDEN_SVG_TAG_NAMES = [
  "script",
  "foreignObject",
  "iframe",
  "object",
  "embed",
  "applet",
  "audio",
  "video",
  "canvas",
  "meta",
  "link",
  "base",
] as const;

function sanitizeCssFragment(
  css: string,
  removed: string[],
): string {
  let out = css;
  if (/@import\b/i.test(out)) {
    removed.push("css:@import");
    out = out.replace(/@import\b[^;{}]*(?:;|$)/gi, "");
  }
  if (/expression\s*\(/i.test(out)) {
    removed.push("css:expression()");
    out = out.replace(/expression\s*\([^)]*\)/gi, "none");
  }
  if (/url\s*\(\s*["']?\s*(?:javascript:|vbscript:|data:text\/html|https?:|\/\/)/i.test(out)) {
    removed.push("css:unsafe-url()");
    out = out.replace(
      /url\s*\(\s*["']?\s*(?:javascript:|vbscript:|data:text\/html|https?:|\/\/)[^)]*\)/gi,
      "none",
    );
  }
  return out;
}

/**
 * Deterministically sanitizes an `<svg>...</svg>` document into a safe standalone
 * `.svg` file payload by stripping `<script>`, `<foreignObject>`, embedded frames,
 * `on*` event attributes, `javascript:` / `vbscript:` / external `http(s):` URIs,
 * unsafe CSS `@import`/`expression()`/`url()`, and XXE `<!ENTITY>` declarations,
 * while preserving internal `#id` gradient/marker/clipPath references and ensuring
 * valid XML + `xmlns="http://www.w3.org/2000/svg"` standalone root declarations.
 */
export function sanitizeStandaloneSvgMarkup(
  rawSvg: string,
  options?: { includeXmlDeclaration?: boolean },
): { svg: string; removedUnsafeItems: string[] } {
  const includeXmlDecl = options?.includeXmlDeclaration ?? true;
  const removed: string[] = [];

  let cleaned = rawSvg.replace(/\r\n?/g, "\n").trim();

  // Strip leading XML declarations / DOCTYPE / ENTITY blocks before `<svg`
  if (/<!ENTITY\b/i.test(cleaned) || /<!DOCTYPE\b/i.test(cleaned)) {
    if (/<!ENTITY\b/i.test(cleaned)) {
      removed.push("xml:<!ENTITY>");
    }
    cleaned = cleaned.replace(/<!DOCTYPE[\s\S]*?(?:\]>|>)/gi, "");
  }
  cleaned = cleaned.replace(/^<\?xml[\s\S]*?\?>\s*/i, "");

  // Extract from first `<svg` to final `</svg>`
  const svgStart = cleaned.search(/<svg\b/i);
  if (svgStart > 0) {
    cleaned = cleaned.slice(svgStart);
  }
  const svgCloseMatches = Array.from(cleaned.matchAll(/<\/svg\s*>/gi));
  if (svgCloseMatches.length > 0) {
    const lastClose = svgCloseMatches[svgCloseMatches.length - 1]!;
    cleaned = cleaned.slice(0, (lastClose.index ?? 0) + lastClose[0].length);
  }

  // 1. Strip forbidden active/embedded element subtrees and self-closing tags
  for (const tag of FORBIDDEN_SVG_TAG_NAMES) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    if (pairedRe.test(cleaned)) {
      removed.push(`tag:<${tag}>`);
      cleaned = cleaned.replace(pairedRe, "");
    }
    if (selfClosingRe.test(cleaned)) {
      if (!removed.includes(`tag:<${tag}>`)) {
        removed.push(`tag:<${tag}>`);
      }
      cleaned = cleaned.replace(selfClosingRe, "");
    }
  }

  // 2. Strip inline `on*` event handler attributes (quoted and unquoted, preserving trailing `/>`)
  const eventAttrRe =
    /\s+on[a-zA-Z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|((?:\/(?!>)|[^\s"'=<>`/])+))/gi;
  cleaned = cleaned.replace(eventAttrRe, (match) => {
    const attrName = match.trim().split(/\s*=/)[0]?.toLowerCase() ?? "onevent";
    removed.push(`attr:${attrName}`);
    return "";
  });

  // 3. Neutralize dangerous href / xlink:href / src / action / formaction attributes
  const uriAttrRe =
    /\s+((?:xlink:)?href|src|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|((?:\/(?!>)|[^\s"'=<>`/])+))/gi;
  cleaned = cleaned.replace(
    uriAttrRe,
    (fullMatch, attrName: string, dqVal?: string, sqVal?: string, uqVal?: string) => {
      const rawUri = (dqVal ?? sqVal ?? uqVal ?? "").trim();
      const compactUri = rawUri.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
      const isUnsafeScheme =
        compactUri.startsWith("javascript:") ||
        compactUri.startsWith("vbscript:") ||
        compactUri.startsWith("data:text/html") ||
        compactUri.startsWith("data:image/svg+xml") ||
        compactUri.startsWith("http://") ||
        compactUri.startsWith("https://") ||
        compactUri.startsWith("//");
      if (isUnsafeScheme) {
        removed.push(`uri:${attrName.toLowerCase()}`);
        return "";
      }
      return fullMatch;
    },
  );

  // 4. Sanitize `<style>...</style>` blocks and inline `style="..."` attributes
  cleaned = cleaned.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
    (_m, openTag: string, cssBody: string, closeTag: string) =>
      `${openTag}${sanitizeCssFragment(cssBody, removed)}${closeTag}`,
  );
  cleaned = cleaned.replace(
    /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_m, dqCss?: string, sqCss?: string) => {
      const cssVal = dqCss ?? sqCss ?? "";
      const safeCss = sanitizeCssFragment(cssVal, removed).replace(/"/g, "'");
      return ` style="${safeCss}"`;
    },
  );

  // 5. Ensure root `<svg>` declares standalone XML namespaces
  cleaned = cleaned.replace(/^<svg\b([^>]*)>/i, (_openTag, attrs: string) => {
    const isSelfClosing = /\/\s*$/.test(attrs);
    let updatedAttrs = attrs.replace(/\/\s*$/, "");
    if (!/\bxmlns\s*=/i.test(updatedAttrs)) {
      updatedAttrs = ` xmlns="http://www.w3.org/2000/svg"${updatedAttrs}`;
    }
    if (/\bxlink:[a-zA-Z]+=/i.test(cleaned) && !/\bxmlns:xlink\s*=/i.test(updatedAttrs)) {
      updatedAttrs = `${updatedAttrs} xmlns:xlink="http://www.w3.org/1999/xlink"`;
    }
    return isSelfClosing
      ? `<svg${updatedAttrs}/>`
      : `<svg${updatedAttrs}>`;
  });

  const finalSvg = includeXmlDecl
    ? `<?xml version="1.0" encoding="UTF-8"?>\n${cleaned}\n`
    : `${cleaned}\n`;

  return {
    svg: finalSvg,
    removedUnsafeItems: Array.from(new Set(removed)),
  };
}

/**
 * Extracts all standalone `.svg` graphics from an `InvokeScientificEngineResponse`
 * or multi-step scientific pipeline result, sanitizes each SVG payload for safe
 * standalone viewing/archival, deduplicates redundant `svgPreview` mirrors, and
 * assigns deterministic content-addressed `.svg` filenames.
 */
export function extractStandaloneSvgArtifacts(
  source: ScientificReportSource,
  options?: SvgExtractionOptions,
): StandaloneSvgArtifact[] {
  const report = normalizeScientificReportSource(source);
  const includeXmlDeclaration = options?.includeXmlDeclaration ?? true;
  const deduplicateAcrossSteps = options?.deduplicateAcrossSteps ?? false;
  const prefixSlug = options?.filenamePrefix
    ? `${sanitizeSlugSegment(options.filenamePrefix, "figure")}-`
    : "";

  const globalSeenHashes = new Set<string>();
  const staged: Array<{
    step: NormalizedStepReport;
    sourceField: string;
    content: string;
    sha256: string;
    byteLength: number;
    removedUnsafeItems: readonly string[];
  }> = [];

  for (const step of report.steps) {
    const stepSeenHashes = new Set<string>();
    for (const rawItem of step.rawSvgs) {
      const sanitized = sanitizeStandaloneSvgMarkup(rawItem.rawSvg, {
        includeXmlDeclaration,
      });
      const sha256 = computeDeterministicSha256(sanitized.svg);

      // Always deduplicate identical SVG markup within the same step
      // (e.g. `result.forestPlotSvg` mirrored onto `response.svgPreview`).
      if (stepSeenHashes.has(sha256)) {
        continue;
      }
      if (deduplicateAcrossSteps && globalSeenHashes.has(sha256)) {
        continue;
      }
      stepSeenHashes.add(sha256);
      globalSeenHashes.add(sha256);

      staged.push({
        step,
        sourceField: rawItem.sourceField,
        content: sanitized.svg,
        sha256,
        byteLength: encodeUtf8Bytes(sanitized.svg).length,
        removedUnsafeItems: sanitized.removedUnsafeItems,
      });
    }
  }

  // Count SVGs per step so multi-SVG steps include sourceField in the filename
  const countByStep = new Map<number, number>();
  for (const item of staged) {
    countByStep.set(item.step.stepIndex, (countByStep.get(item.step.stepIndex) ?? 0) + 1);
  }

  return staged.map((item, idx) => {
    const index = idx + 1;
    const indexPad = String(index).padStart(2, "0");
    const stepPart =
      report.mode === "pipeline"
        ? `${sanitizeSlugSegment(item.step.stepId, `step-${item.step.stepIndex}`)}-`
        : "";
    const engineSlug = sanitizeSlugSegment(item.step.engineId, "engine");
    const fnOrFieldRaw =
      (countByStep.get(item.step.stepIndex) ?? 1) > 1 && item.sourceField !== "svgPreview"
        ? item.sourceField
        : item.step.functionName;
    const detailSlug = sanitizeSlugSegment(fnOrFieldRaw, "plot");
    const shortHash = item.sha256.slice(0, 8);
    const filename = `${prefixSlug}${indexPad}-${stepPart}${engineSlug}-${detailSlug}-${shortHash}.svg`;

    return {
      filename,
      content: item.content,
      mimeType: "image/svg+xml;charset=utf-8",
      index,
      stepId: item.step.stepId,
      engineId: item.step.engineId,
      functionName: item.step.functionName,
      sourceField: item.sourceField,
      sha256: item.sha256,
      byteLength: item.byteLength,
      removedUnsafeItems: item.removedUnsafeItems,
    };
  });
}
