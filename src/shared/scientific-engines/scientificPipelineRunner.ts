/**
 * Multi-Step Cross-Domain Scientific Pipeline DAG Runner & Curated Workflows.
 *
 * Executes an ordered sequence or Directed Acyclic Graph (DAG) of deterministic
 * `invokeScientificSuiteEngine` steps where downstream step arguments can bind to:
 * - `$input.<path>` (pipeline-level user/template parameters)
 * - `$steps.<stepId>.<path>` (upstream step outputs, e.g. `$steps.taucBandGap.result.bandGapEv`)
 * - Structured `{ $ref, fallback, transform, scale, offset, onError }` descriptors
 *   supporting safe fallbacks and pure deterministic transform hooks
 * - Inline string template interpolation (`"Eg = {{$steps.taucBandGap.result.bandGapEv}} eV"`)
 *
 * Produces per-step execution timing, resolved inputs, raw outputs, aggregated
 * standalone `<svg>` previews, and a wall-clock-invariant FIPS 180-4 SHA-256
 * provenance digest (`"sha256:<64-hex>"`).
 */

import {
  findScientificEngine,
  invokeScientificSuiteEngine,
  type InvokeScientificEngineResponse,
  type ScientificEngineDomainId,
} from "./scientificEngineCatalog.js";

// ============================================================================
// 1. Public Pipeline & Binding TypeScript Interfaces
// ============================================================================

export type BuiltinBindingTransformName =
  | "identity"
  | "negate"
  | "abs"
  | "round2"
  | "round3"
  | "round4"
  | "toNumber"
  | "toString"
  | "toFixed2"
  | "toFixed3"
  | "percentToFraction"
  | "fractionToPercent"
  | "kelvinToCelsius"
  | "celsiusToKelvin"
  | "evToKjPerMol"
  | "kjPerMolToEv"
  | "vToMv"
  | "mvToV"
  | "wrapSingleArray"
  | "first"
  | "last"
  | "length";

export interface PipelineStepBindingContext {
  readonly stepId: string;
  readonly engineId: string;
  readonly domain: ScientificEngineDomainId;
  readonly titleZh: string;
  readonly functionName: string;
  readonly resolvedArgs: unknown;
  readonly result: unknown;
  readonly output: unknown;
  readonly svgPreview?: string;
}

export interface PipelineTransformHookContext {
  readonly stepId: string;
  readonly ref: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly steps: Readonly<Record<string, PipelineStepBindingContext>>;
}

export type ScientificBindingTransformFn = (
  value: unknown,
  context: PipelineTransformHookContext,
) => unknown;

export type ScientificBindingTransformSpec =
  | BuiltinBindingTransformName
  | string
  | readonly (BuiltinBindingTransformName | string)[]
  | ScientificBindingTransformFn;

/**
 * Structured value binding descriptor supporting JSONPath-like `$input.<path>` and
 * `$steps.<stepId>.<path>` lookups with safe fallback values and deterministic transforms.
 */
export interface ScientificValueBinding {
  /** JSONPath-like binding expression starting with `$input` or `$steps.<stepId>`. */
  readonly $ref: string;
  /**
   * Safe fallback value (or nested binding) used when `$ref` resolves to `undefined` or `null`
   * (and when `onError === "fallback"` intercepts a failed transform).
   */
  readonly fallback?: unknown;
  /**
   * Optional built-in transform name(s), registered custom transform key, or pure function.
   */
  readonly transform?: ScientificBindingTransformSpec;
  /** Optional multiplicative numeric scale factor (`scale * x + offset`). */
  readonly scale?: number;
  /** Optional additive numeric offset (`scale * x + offset`). */
  readonly offset?: number;
  /** Error handling policy if a transform or non-finite numeric coercion fails (default: `"throw"`). */
  readonly onError?: "throw" | "fallback";
}

export interface ScientificPipelineStepSpec {
  /** Unique identifier of this step within the pipeline (referenced via `$steps.<stepId>....`). */
  readonly stepId: string;
  /** Human-readable Chinese label for UI cards and ELN reports. */
  readonly labelZh?: string;
  /** Optional concise Chinese explanation of what this step computes and binds. */
  readonly descriptionZh?: string;
  /** Canonical engine ID from `SCIENTIFIC_ENGINE_CATALOG`. */
  readonly engineId: string;
  /** Target exported function name (defaults to the engine's `defaultFunction`). */
  readonly functionName?: string;
  /**
   * Optional explicit upstream DAG dependencies (`stepId`s).
   * Automatically unioned with any implicit `$steps.<stepId>` bindings discovered in `args`.
   */
  readonly dependsOn?: readonly string[];
  /**
   * Positional arguments array `[arg0, arg1, ...]` or single argument passed to
   * `invokeScientificSuiteEngine`. Any nested element/property may contain `$input.<path>`
   * or `$steps.<stepId>.<path>` strings or `ScientificValueBinding` (`{ $ref, ... }`) objects.
   */
  readonly args?: unknown;
}

export interface ScientificPipelineSpec {
  /** Canonical pipeline identifier (falls back to `id` or `"custom-scientific-pipeline"`). */
  readonly pipelineId?: string;
  /** Optional alias for `pipelineId` (convenient when running a `ScientificPipelineTemplate` directly). */
  readonly id?: string;
  /** Human-readable Chinese pipeline title. */
  readonly titleZh?: string;
  /** Optional English pipeline title. */
  readonly titleEn?: string;
  /** Optional Chinese workflow summary. */
  readonly descriptionZh?: string;
  /** Default template parameters (merged below `input` when both are supplied). */
  readonly defaultInput?: Readonly<Record<string, unknown>>;
  /** Concrete runtime `$input` parameters overriding `defaultInput`. */
  readonly input?: Readonly<Record<string, unknown>>;
  /** Ordered sequence or DAG of engine execution steps (must contain >= 1 step). */
  readonly steps: readonly ScientificPipelineStepSpec[];
  /** Optional registry of named pure transform hooks usable by `transform: "<name>"` bindings. */
  readonly transforms?: Readonly<Record<string, ScientificBindingTransformFn>>;
}

export interface ScientificPipelineTemplate {
  readonly id: string;
  readonly pipelineId: string;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly descriptionZh: string;
  readonly domains: readonly ScientificEngineDomainId[];
  readonly defaultInput: Readonly<Record<string, unknown>>;
  readonly steps: readonly ScientificPipelineStepSpec[];
  readonly highlightsZh: readonly string[];
}

export interface ScientificPipelineSvgPreview {
  readonly stepId: string;
  readonly labelZh: string;
  readonly engineId: string;
  readonly domain: ScientificEngineDomainId;
  readonly functionName: string;
  readonly svg: string;
}

export interface ScientificPipelineStepResult {
  readonly stepId: string;
  readonly stepIndex: number;
  readonly labelZh: string;
  readonly descriptionZh?: string;
  readonly engineId: string;
  readonly domain: ScientificEngineDomainId;
  readonly engineTitleZh: string;
  readonly functionName: string;
  readonly dependsOn: readonly string[];
  /** Concrete arguments passed to `invokeScientificSuiteEngine` after resolving all bindings. */
  readonly resolvedArgs: unknown;
  /** Alias for `resolvedArgs`. */
  readonly resolvedInput: unknown;
  /** Raw engine return payload (`response.result`). */
  readonly output: unknown;
  /** Alias for `output` matching `InvokeScientificEngineResponse.result`. */
  readonly result: unknown;
  /** Full `InvokeScientificEngineResponse` envelope. */
  readonly response: InvokeScientificEngineResponse;
  /** Standalone `<svg>` figure emitted by this step, if any. */
  readonly svgPreview?: string;
  /** Wall-clock step execution time in milliseconds (`>= 0`). */
  readonly durationMs: number;
  /** Deterministic SHA-256 provenance digest (`"sha256:<64-hex>"`) for this individual step. */
  readonly stepProvenanceHash: string;
}

export interface ScientificPipelineRunResult {
  readonly pipelineId: string;
  readonly titleZh: string;
  readonly domains: readonly ScientificEngineDomainId[];
  /** Topologically sorted `stepId` execution order. */
  readonly executionOrder: readonly string[];
  /** Merged `$input` object (`{ ...defaultInput, ...input }`) resolved for this run. */
  readonly resolvedInputs: Readonly<Record<string, unknown>>;
  /** Step-by-step execution records in topological execution order. */
  readonly steps: readonly ScientificPipelineStepResult[];
  /** Step records indexed by `stepId`. */
  readonly stepMap: Readonly<Record<string, ScientificPipelineStepResult>>;
  /** Resolved per-step input arguments indexed by `stepId`. */
  readonly stepInputs: Readonly<Record<string, unknown>>;
  /** Raw per-step computation outputs indexed by `stepId`. */
  readonly outputs: Readonly<Record<string, unknown>>;
  /** Output of the final executed step. */
  readonly finalOutput: unknown;
  /** Ordered list of all standalone `<svg>` previews produced across the pipeline. */
  readonly svgPreviews: readonly ScientificPipelineSvgPreview[];
  /** Total wall-clock execution duration in milliseconds (`>= 0`). */
  readonly totalDurationMs: number;
  /**
   * Deterministic FIPS 180-4 SHA-256 provenance hash (`"sha256:<64-hex>"`) computed over
   * canonicalized `{ pipelineId, executionOrder, resolvedInputs, steps }` (excluding wall-clock timing).
   */
  readonly provenanceHash: string;
}

// ============================================================================
// 2. Pure-TypeScript FIPS 180-4 SHA-256 & Canonical Provenance Serializer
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

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure-TypeScript browser- and Node-compatible FIPS 180-4 SHA-256 digest (lowercase 64-char hex).
 */
export function computeDeterministicSha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;

  // Pad message: append 0x80, zero bytes, and 64-bit big-endian bit length to 64-byte multiple
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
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

    for (let i = 0; i < 64; i += 1) {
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
    .map((word) => (word >>> 0).toString(16).padStart(8, "0"))
    .join("");
}

/**
 * Serializes arbitrary scientific inputs/outputs into a key-sorted canonical JSON string,
 * normalizing `-0`, non-finite numbers, `bigint`, `Map`, and `Set` deterministically.
 */
export function canonicalizeForProvenance(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (Number.isNaN(value)) return JSON.stringify({ $number: "NaN" });
    if (value === Number.POSITIVE_INFINITY) return JSON.stringify({ $number: "Infinity" });
    if (value === Number.NEGATIVE_INFINITY) return JSON.stringify({ $number: "-Infinity" });
    const normalized = Object.is(value, -0) ? 0 : value;
    return JSON.stringify(normalized);
  }
  if (typeof value === "bigint") {
    return JSON.stringify({ $bigint: value.toString(10) });
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalizeForProvenance(item));
    return `[${items.join(",")}]`;
  }
  if (value instanceof Map) {
    const entries = Array.from(value.entries())
      .map(([k, v]) => [String(k), v] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const encoded = entries.map(
      ([k, v]) => `${JSON.stringify(k)}:${canonicalizeForProvenance(v)}`,
    );
    return `{${encoded.join(",")}}`;
  }
  if (value instanceof Set) {
    const items = Array.from(value.values()).map((item) => canonicalizeForProvenance(item));
    return `[${items.join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((k) => record[k] !== undefined && typeof record[k] !== "function")
      .sort();
    const pairs = keys.map(
      (k) => `${JSON.stringify(k)}:${canonicalizeForProvenance(record[k])}`,
    );
    return `{${pairs.join(",")}}`;
  }
  return JSON.stringify(String(value));
}

// ============================================================================
// 3. JSONPath-like Binding Parser, Built-in Transforms & DAG Topological Planner
// ============================================================================

const FORBIDDEN_PROTOTYPE_SEGMENTS = new Set<string>([
  "__proto__",
  "prototype",
  "constructor",
]);

export type PathSegment = string | number;

export interface ParsedPipelineReference {
  readonly root: "input" | "steps";
  readonly targetStepId?: string;
  readonly segments: readonly PathSegment[];
}

function tokenizeSubPath(subPath: string): PathSegment[] {
  const trimmed = subPath.trim();
  if (!trimmed) {
    return [];
  }

  const segments: PathSegment[] = [];
  let cursor = 0;

  while (cursor < trimmed.length) {
    if (trimmed[cursor] === ".") {
      cursor += 1;
      if (cursor >= trimmed.length) {
        throw new Error(`Trailing "." in pipeline binding path "${subPath}".`);
      }
    }

    if (trimmed[cursor] === "[") {
      cursor += 1;
      while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) {
        cursor += 1;
      }
      const quote = trimmed[cursor];
      if (quote === "'" || quote === '"') {
        cursor += 1;
        let buf = "";
        let closed = false;
        while (cursor < trimmed.length) {
          const ch = trimmed[cursor]!;
          if (ch === "\\" && cursor + 1 < trimmed.length) {
            buf += trimmed[cursor + 1]!;
            cursor += 2;
            continue;
          }
          if (ch === quote) {
            cursor += 1;
            closed = true;
            break;
          }
          buf += ch;
          cursor += 1;
        }
        if (!closed) {
          throw new Error(`Unclosed quoted bracket key in binding path "${subPath}".`);
        }
        while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) {
          cursor += 1;
        }
        if (trimmed[cursor] !== "]") {
          throw new Error(`Expected closing "]" in binding path "${subPath}".`);
        }
        cursor += 1;
        assertSafeSegment(buf, subPath);
        segments.push(buf);
      } else {
        const closeIdx = trimmed.indexOf("]", cursor);
        if (closeIdx < 0) {
          throw new Error(`Unclosed "[" in binding path "${subPath}".`);
        }
        const rawInner = trimmed.slice(cursor, closeIdx).trim();
        cursor = closeIdx + 1;
        if (/^-?\d+$/.test(rawInner)) {
          segments.push(Number.parseInt(rawInner, 10));
        } else if (rawInner.length > 0) {
          assertSafeSegment(rawInner, subPath);
          segments.push(rawInner);
        } else {
          throw new Error(`Empty bracket accessor "[]" in binding path "${subPath}".`);
        }
      }
    } else {
      const start = cursor;
      while (
        cursor < trimmed.length &&
        trimmed[cursor] !== "." &&
        trimmed[cursor] !== "["
      ) {
        cursor += 1;
      }
      const token = trimmed.slice(start, cursor).trim();
      if (!token) {
        throw new Error(`Malformed empty segment in binding path "${subPath}".`);
      }
      if (/^-?\d+$/.test(token)) {
        segments.push(Number.parseInt(token, 10));
      } else {
        assertSafeSegment(token, subPath);
        segments.push(token);
      }
    }
  }

  return segments;
}

function assertSafeSegment(segment: string, fullExpr: string): void {
  if (FORBIDDEN_PROTOTYPE_SEGMENTS.has(segment)) {
    throw new Error(
      `Unsafe prototype property "${segment}" is forbidden in pipeline binding "${fullExpr}".`,
    );
  }
}

/**
 * Parses `$input`, `$input.<path>`, `$steps.<stepId>`, or `$steps.<stepId>.<path>`
 * (also accepting `$.input...` / `$.steps...` and bracketed step IDs `$steps['my-step'].result`).
 * Returns `null` if `raw` is not a standalone binding reference.
 */
export function parsePipelineBindingReference(raw: string): ParsedPipelineReference | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("$")) {
    return null;
  }

  const normalized = trimmed.startsWith("$.") ? `$${trimmed.slice(2)}` : trimmed;

  if (normalized === "$input") {
    return { root: "input", segments: [] };
  }
  if (normalized.startsWith("$input.") || normalized.startsWith("$input[")) {
    const rest = normalized.slice("$input".length);
    return {
      root: "input",
      segments: tokenizeSubPath(rest),
    };
  }

  if (normalized.startsWith("$steps.") || normalized.startsWith("$steps[")) {
    const rest = normalized.slice("$steps".length);
    const allSegments = tokenizeSubPath(rest);
    if (allSegments.length === 0) {
      throw new Error(
        `Binding "${raw}" must specify a target stepId after "$steps" (e.g. "$steps.stepA.result").`,
      );
    }
    const targetStepId = String(allSegments[0]);
    assertSafeSegment(targetStepId, raw);
    return {
      root: "steps",
      targetStepId,
      segments: allSegments.slice(1),
    };
  }

  if (normalized === "$steps") {
    throw new Error(
      `Binding "${raw}" must specify a target stepId after "$steps" (e.g. "$steps.stepA.result").`,
    );
  }

  return null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValueBindingObject(value: unknown): value is ScientificValueBinding {
  return isPlainObject(value) && typeof value.$ref === "string";
}

function traverseSegments(target: unknown, segments: readonly PathSegment[]): unknown {
  let current: unknown = target;
  for (const seg of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (typeof seg === "number") {
      if (!Array.isArray(current)) {
        return undefined;
      }
      const idx = seg < 0 ? current.length + seg : seg;
      if (idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
    } else {
      if (FORBIDDEN_PROTOTYPE_SEGMENTS.has(seg)) {
        throw new Error(`Unsafe prototype property "${seg}" blocked during path resolution.`);
      }
      if (typeof current !== "object") {
        return undefined;
      }
      if (!Object.prototype.hasOwnProperty.call(current, seg)) {
        return undefined;
      }
      current = (current as Record<string, unknown>)[seg];
    }
  }
  return current;
}

const STEP_CONTEXT_ENVELOPE_KEYS = new Set<string>([
  "stepId",
  "engineId",
  "domain",
  "titleZh",
  "functionName",
  "resolvedArgs",
  "result",
  "output",
  "svgPreview",
]);

function evaluateParsedReference(
  parsed: ParsedPipelineReference,
  inputContext: Readonly<Record<string, unknown>>,
  stepsContext: Readonly<Record<string, PipelineStepBindingContext>>,
): unknown {
  if (parsed.root === "input") {
    return traverseSegments(inputContext, parsed.segments);
  }

  const targetStepId = parsed.targetStepId!;
  if (!Object.prototype.hasOwnProperty.call(stepsContext, targetStepId)) {
    throw new Error(
      `Upstream step "${targetStepId}" has not been executed or does not exist in pipeline.`,
    );
  }
  const stepRecord = stepsContext[targetStepId]!;
  if (parsed.segments.length === 0) {
    return stepRecord.result;
  }

  const firstSeg = parsed.segments[0];
  if (typeof firstSeg === "string" && STEP_CONTEXT_ENVELOPE_KEYS.has(firstSeg)) {
    return traverseSegments(stepRecord, parsed.segments);
  }

  // Shorthand convenience: `$steps.<stepId>.<fieldOnResult>` resolves directly inside `stepRecord.result`
  return traverseSegments(stepRecord.result, parsed.segments);
}

function asFiniteNumber(value: unknown, transformName: string): number {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(num)) {
    throw new TypeError(
      `Transform "${transformName}" expected a finite numeric value, received ${JSON.stringify(value)}.`,
    );
  }
  return num;
}

const BUILTIN_BINDING_TRANSFORMS: Readonly<
  Record<BuiltinBindingTransformName, (value: unknown) => unknown>
> = {
  identity: (v) => v,
  negate: (v) => {
    const n = -asFiniteNumber(v, "negate");
    return Object.is(n, -0) ? 0 : n;
  },
  abs: (v) => Math.abs(asFiniteNumber(v, "abs")),
  round2: (v) => Math.round(asFiniteNumber(v, "round2") * 100) / 100,
  round3: (v) => Math.round(asFiniteNumber(v, "round3") * 1000) / 1000,
  round4: (v) => Math.round(asFiniteNumber(v, "round4") * 10000) / 10000,
  toNumber: (v) => asFiniteNumber(v, "toNumber"),
  toString: (v) => String(v),
  toFixed2: (v) => asFiniteNumber(v, "toFixed2").toFixed(2),
  toFixed3: (v) => asFiniteNumber(v, "toFixed3").toFixed(3),
  percentToFraction: (v) => asFiniteNumber(v, "percentToFraction") / 100,
  fractionToPercent: (v) => asFiniteNumber(v, "fractionToPercent") * 100,
  kelvinToCelsius: (v) => asFiniteNumber(v, "kelvinToCelsius") - 273.15,
  celsiusToKelvin: (v) => asFiniteNumber(v, "celsiusToKelvin") + 273.15,
  evToKjPerMol: (v) => asFiniteNumber(v, "evToKjPerMol") * 96.48533212331002,
  kjPerMolToEv: (v) => asFiniteNumber(v, "kjPerMolToEv") / 96.48533212331002,
  vToMv: (v) => asFiniteNumber(v, "vToMv") * 1000,
  mvToV: (v) => asFiniteNumber(v, "mvToV") / 1000,
  wrapSingleArray: (v) => [v],
  first: (v) => (Array.isArray(v) ? v[0] : undefined),
  last: (v) => (Array.isArray(v) && v.length > 0 ? v[v.length - 1] : undefined),
  length: (v) => (Array.isArray(v) || typeof v === "string" ? v.length : 0),
};

function applyTransformSpec(
  rawValue: unknown,
  binding: ScientificValueBinding,
  hookCtx: PipelineTransformHookContext,
  customTransforms?: Readonly<Record<string, ScientificBindingTransformFn>>,
): unknown {
  let value = rawValue;

  if (binding.transform !== undefined) {
    if (typeof binding.transform === "function") {
      value = binding.transform(value, hookCtx);
    } else {
      const names = Array.isArray(binding.transform)
        ? binding.transform
        : [binding.transform];
      for (const name of names) {
        if (
          customTransforms &&
          Object.prototype.hasOwnProperty.call(customTransforms, name)
        ) {
          value = customTransforms[name]!(value, hookCtx);
        } else if (
          Object.prototype.hasOwnProperty.call(BUILTIN_BINDING_TRANSFORMS, name)
        ) {
          value =
            BUILTIN_BINDING_TRANSFORMS[name as BuiltinBindingTransformName](value);
        } else {
          throw new Error(
            `Step "${hookCtx.stepId}" binding "${hookCtx.ref}" references unknown transform "${name}".`,
          );
        }
      }
    }
  }

  if (binding.scale !== undefined || binding.offset !== undefined) {
    const scale = binding.scale ?? 1;
    const offset = binding.offset ?? 0;
    if (!Number.isFinite(scale) || !Number.isFinite(offset)) {
      throw new RangeError(
        `Step "${hookCtx.stepId}" binding "${hookCtx.ref}" requires finite numeric scale/offset.`,
      );
    }
    const scaled = asFiniteNumber(value, "scale/offset") * scale + offset;
    value = Object.is(scaled, -0) ? 0 : scaled;
  }

  return value;
}

const INLINE_TEMPLATE_RE = /\{\{\s*(\$(?:input|steps|\.)[^{}]*?)\s*\}\}/g;

/**
 * Recursively resolves `$input.<path>` and `$steps.<stepId>.<path>` bindings,
 * `ScientificValueBinding` (`{ $ref, fallback, transform, scale, offset }`) descriptors,
 * and inline `{{ $steps... }}` template placeholders within arbitrary argument trees.
 */
export function resolveStepArguments(
  rawArgs: unknown,
  stepId: string,
  inputContext: Readonly<Record<string, unknown>>,
  stepsContext: Readonly<Record<string, PipelineStepBindingContext>>,
  customTransforms?: Readonly<Record<string, ScientificBindingTransformFn>>,
): unknown {
  if (typeof rawArgs === "string") {
    const standalone = parsePipelineBindingReference(rawArgs);
    if (standalone) {
      const resolved = evaluateParsedReference(standalone, inputContext, stepsContext);
      if (resolved === undefined) {
        throw new Error(
          `Step "${stepId}" binding "${rawArgs}" resolved to undefined (provide a { $ref, fallback } descriptor if optional).`,
        );
      }
      return resolved;
    }

    if (rawArgs.includes("{{") && rawArgs.includes("$")) {
      return rawArgs.replace(INLINE_TEMPLATE_RE, (_fullMatch, expr: string) => {
        const parsed = parsePipelineBindingReference(expr);
        if (!parsed) {
          throw new Error(
            `Step "${stepId}" contains invalid inline binding expression "{{${expr}}}".`,
          );
        }
        const val = evaluateParsedReference(parsed, inputContext, stepsContext);
        if (val === undefined || val === null) {
          throw new Error(
            `Step "${stepId}" inline binding "{{${expr}}}" resolved to ${String(val)}.`,
          );
        }
        return typeof val === "object" ? JSON.stringify(val) : String(val);
      });
    }

    return rawArgs;
  }

  if (Array.isArray(rawArgs)) {
    return rawArgs.map((item) =>
      resolveStepArguments(item, stepId, inputContext, stepsContext, customTransforms),
    );
  }

  if (isValueBindingObject(rawArgs)) {
    const refExpr = rawArgs.$ref.trim();
    const parsed = parsePipelineBindingReference(refExpr);
    if (!parsed) {
      throw new Error(
        `Step "${stepId}" binding descriptor has invalid $ref "${rawArgs.$ref}" (expected "$input..." or "$steps.<stepId>...").`,
      );
    }

    const hasFallback = Object.prototype.hasOwnProperty.call(rawArgs, "fallback");
    const rawResolved = evaluateParsedReference(parsed, inputContext, stepsContext);

    if (rawResolved === undefined || rawResolved === null) {
      if (hasFallback) {
        return resolveStepArguments(
          rawArgs.fallback,
          stepId,
          inputContext,
          stepsContext,
          customTransforms,
        );
      }
      if (rawResolved === null) {
        return null;
      }
      throw new Error(
        `Step "${stepId}" binding "${refExpr}" resolved to undefined and no fallback was provided.`,
      );
    }

    const hookCtx: PipelineTransformHookContext = {
      stepId,
      ref: refExpr,
      input: inputContext,
      steps: stepsContext,
    };

    try {
      const transformed = applyTransformSpec(
        rawResolved,
        rawArgs,
        hookCtx,
        customTransforms,
      );
      if (transformed === undefined) {
        if (hasFallback) {
          return resolveStepArguments(
            rawArgs.fallback,
            stepId,
            inputContext,
            stepsContext,
            customTransforms,
          );
        }
        throw new Error(
          `Transform for "${refExpr}" in step "${stepId}" returned undefined.`,
        );
      }
      return transformed;
    } catch (err) {
      if (rawArgs.onError === "fallback" && hasFallback) {
        return resolveStepArguments(
          rawArgs.fallback,
          stepId,
          inputContext,
          stepsContext,
          customTransforms,
        );
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Step "${stepId}" failed to transform binding "${refExpr}": ${msg}`,
      );
    }
  }

  if (isPlainObject(rawArgs)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(rawArgs)) {
      out[key] = resolveStepArguments(
        rawArgs[key],
        stepId,
        inputContext,
        stepsContext,
        customTransforms,
      );
    }
    return out;
  }

  return rawArgs;
}

function collectReferencedStepIds(rawArgs: unknown, collected: Set<string>): void {
  if (typeof rawArgs === "string") {
    const standalone = parsePipelineBindingReference(rawArgs);
    if (standalone?.root === "steps" && standalone.targetStepId) {
      collected.add(standalone.targetStepId);
      return;
    }
    if (rawArgs.includes("{{") && rawArgs.includes("$")) {
      for (const match of rawArgs.matchAll(INLINE_TEMPLATE_RE)) {
        const expr = match[1];
        if (expr) {
          const parsed = parsePipelineBindingReference(expr);
          if (parsed?.root === "steps" && parsed.targetStepId) {
            collected.add(parsed.targetStepId);
          }
        }
      }
    }
    return;
  }

  if (Array.isArray(rawArgs)) {
    for (const item of rawArgs) {
      collectReferencedStepIds(item, collected);
    }
    return;
  }

  if (isValueBindingObject(rawArgs)) {
    const parsed = parsePipelineBindingReference(rawArgs.$ref);
    if (!parsed) {
      throw new Error(
        `Invalid binding $ref "${rawArgs.$ref}" (expected "$input..." or "$steps.<stepId>...").`,
      );
    }
    if (parsed.root === "steps" && parsed.targetStepId) {
      collected.add(parsed.targetStepId);
    }
    if (Object.prototype.hasOwnProperty.call(rawArgs, "fallback")) {
      collectReferencedStepIds(rawArgs.fallback, collected);
    }
    return;
  }

  if (isPlainObject(rawArgs)) {
    for (const key of Object.keys(rawArgs)) {
      collectReferencedStepIds(rawArgs[key], collected);
    }
  }
}

export interface ResolvedPipelineDagNode {
  readonly spec: ScientificPipelineStepSpec;
  readonly declarationIndex: number;
  readonly dependencies: readonly string[];
}

/**
 * Validates step IDs, merges explicit `dependsOn` edges with implicit `$steps.<stepId>`
 * references in `args`, detects missing upstream steps or DAG cycles, and returns a
 * stable topologically sorted execution plan (breaking ties by original declaration order).
 */
export function resolvePipelineExecutionOrder(
  steps: readonly ScientificPipelineStepSpec[],
): readonly ResolvedPipelineDagNode[] {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error("ScientificPipelineSpec must contain at least one step.");
  }

  const nodeById = new Map<string, { spec: ScientificPipelineStepSpec; index: number }>();
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]!;
    const id = step.stepId.trim();
    if (!id) {
      throw new Error(`Pipeline step at index ${i} must have a non-empty stepId.`);
    }
    assertSafeSegment(id, `steps[${i}].stepId`);
    if (nodeById.has(id)) {
      throw new Error(`Duplicate stepId "${id}" found in scientific pipeline specification.`);
    }
    nodeById.set(id, { spec: step, index: i });
  }

  const depsByStepId = new Map<string, string[]>();
  const dependentsByStepId = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const id of nodeById.keys()) {
    dependentsByStepId.set(id, []);
    inDegree.set(id, 0);
  }

  for (const [id, { spec }] of nodeById.entries()) {
    const depSet = new Set<string>();
    for (const explicitDep of spec.dependsOn ?? []) {
      const trimmedDep = explicitDep.trim();
      if (trimmedDep) {
        depSet.add(trimmedDep);
      }
    }
    collectReferencedStepIds(spec.args, depSet);

    const depList = Array.from(depSet);
    for (const depId of depList) {
      if (depId === id) {
        throw new Error(`Step "${id}" has a self-dependency cycle ("${id}" -> "${id}").`);
      }
      if (!nodeById.has(depId)) {
        throw new Error(
          `Step "${id}" depends on unknown upstream step "${depId}". Available steps: ${Array.from(nodeById.keys()).join(", ")}.`,
        );
      }
      dependentsByStepId.get(depId)!.push(id);
    }

    depsByStepId.set(id, depList);
    inDegree.set(id, depList.length);
  }

  // Kahn's topological sort with min-declaration-index tie-breaking so already-ordered sequences stay intact
  const readyQueue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      readyQueue.push(id);
    }
  }
  const sortReadyByDeclaration = (): void => {
    readyQueue.sort((a, b) => nodeById.get(a)!.index - nodeById.get(b)!.index);
  };
  sortReadyByDeclaration();

  const ordered: ResolvedPipelineDagNode[] = [];
  while (readyQueue.length > 0) {
    const currentId = readyQueue.shift()!;
    const entry = nodeById.get(currentId)!;
    ordered.push({
      spec: entry.spec,
      declarationIndex: entry.index,
      dependencies: depsByStepId.get(currentId)!,
    });

    let pushed = false;
    for (const childId of dependentsByStepId.get(currentId)!) {
      const nextDeg = inDegree.get(childId)! - 1;
      inDegree.set(childId, nextDeg);
      if (nextDeg === 0) {
        readyQueue.push(childId);
        pushed = true;
      }
    }
    if (pushed) {
      sortReadyByDeclaration();
    }
  }

  if (ordered.length !== steps.length) {
    const cyclicIds = Array.from(inDegree.entries())
      .filter(([, deg]) => deg > 0)
      .map(([id]) => id);
    throw new Error(
      `Cyclic dependency detected in scientific pipeline DAG involving steps: ${cyclicIds.join(" -> ")}.`,
    );
  }

  return ordered;
}

// ============================================================================
// 4. Core Pipeline Execution Engine
// ============================================================================

function readMonotonicClockMs(): number {
  return typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now()
    : Date.now();
}

/**
 * Executes a multi-step cross-domain `ScientificPipelineSpec` (sequence or DAG)
 * end-to-end via `invokeScientificSuiteEngine`, resolving `$input.<path>` and
 * `$steps.<stepId>.<path>` bindings, recording per-step timing and `<svg>` previews,
 * and computing a deterministic FIPS 180-4 SHA-256 provenance digest.
 */
export async function runScientificPipeline(
  spec: ScientificPipelineSpec,
): Promise<ScientificPipelineRunResult> {
  const pipelineStartMs = readMonotonicClockMs();

  const pipelineId =
    spec.pipelineId?.trim() ||
    spec.id?.trim() ||
    "custom-scientific-pipeline";
  const titleZh = spec.titleZh?.trim() || "自定义跨领域科学计算流水线";

  const resolvedInputs: Record<string, unknown> = {
    ...(spec.defaultInput ?? {}),
    ...(spec.input ?? {}),
  };

  const executionPlan = resolvePipelineExecutionOrder(spec.steps);

  // Pre-validate that all referenced engines exist in SCIENTIFIC_ENGINE_CATALOG before executing step 0
  for (const node of executionPlan) {
    const catalogEntry = findScientificEngine(node.spec.engineId);
    if (!catalogEntry) {
      throw new Error(
        `Step "${node.spec.stepId}" references unknown scientific engine "${node.spec.engineId}".`,
      );
    }
  }

  const bindingStepsContext: Record<string, PipelineStepBindingContext> = {};
  const stepResults: ScientificPipelineStepResult[] = [];
  const stepMap: Record<string, ScientificPipelineStepResult> = {};
  const stepInputs: Record<string, unknown> = {};
  const outputs: Record<string, unknown> = {};
  const svgPreviews: ScientificPipelineSvgPreview[] = [];
  const domainOrder: ScientificEngineDomainId[] = [];
  const seenDomains = new Set<ScientificEngineDomainId>();

  for (let idx = 0; idx < executionPlan.length; idx += 1) {
    const node = executionPlan[idx]!;
    const stepSpec = node.spec;
    const stepId = stepSpec.stepId.trim();

    const stepStartMs = readMonotonicClockMs();
    const resolvedArgs = resolveStepArguments(
      stepSpec.args,
      stepId,
      resolvedInputs,
      bindingStepsContext,
      spec.transforms,
    );

    const response = await invokeScientificSuiteEngine({
      engineId: stepSpec.engineId,
      functionName: stepSpec.functionName,
      args: resolvedArgs,
    });

    const durationMs = Math.max(0, readMonotonicClockMs() - stepStartMs);
    const labelZh = stepSpec.labelZh?.trim() || response.titleZh;

    const stepProvenancePayload = {
      stepId,
      engineId: response.engineId,
      domain: response.domain,
      functionName: response.functionName,
      dependsOn: node.dependencies,
      resolvedArgs,
      output: response.result,
      svgPreview: response.svgPreview ?? null,
    };
    const stepProvenanceHash = `sha256:${computeDeterministicSha256Hex(
      canonicalizeForProvenance(stepProvenancePayload),
    )}`;

    const stepRecord: ScientificPipelineStepResult = {
      stepId,
      stepIndex: idx,
      labelZh,
      ...(stepSpec.descriptionZh ? { descriptionZh: stepSpec.descriptionZh } : {}),
      engineId: response.engineId,
      domain: response.domain,
      engineTitleZh: response.titleZh,
      functionName: response.functionName,
      dependsOn: node.dependencies,
      resolvedArgs,
      resolvedInput: resolvedArgs,
      output: response.result,
      result: response.result,
      response,
      ...(response.svgPreview ? { svgPreview: response.svgPreview } : {}),
      durationMs,
      stepProvenanceHash,
    };

    stepResults.push(stepRecord);
    stepMap[stepId] = stepRecord;
    stepInputs[stepId] = resolvedArgs;
    outputs[stepId] = response.result;

    if (!seenDomains.has(response.domain)) {
      seenDomains.add(response.domain);
      domainOrder.push(response.domain);
    }

    if (response.svgPreview) {
      svgPreviews.push({
        stepId,
        labelZh,
        engineId: response.engineId,
        domain: response.domain,
        functionName: response.functionName,
        svg: response.svgPreview,
      });
    }

    bindingStepsContext[stepId] = {
      stepId,
      engineId: response.engineId,
      domain: response.domain,
      titleZh: response.titleZh,
      functionName: response.functionName,
      resolvedArgs,
      result: response.result,
      output: response.result,
      ...(response.svgPreview ? { svgPreview: response.svgPreview } : {}),
    };
  }

  const totalDurationMs = Math.max(0, readMonotonicClockMs() - pipelineStartMs);
  const executionOrder = stepResults.map((s) => s.stepId);
  const finalOutput = stepResults[stepResults.length - 1]!.output;

  const pipelineProvenancePayload = {
    pipelineId,
    executionOrder,
    resolvedInputs,
    steps: stepResults.map((s) => ({
      stepId: s.stepId,
      engineId: s.engineId,
      domain: s.domain,
      functionName: s.functionName,
      dependsOn: s.dependsOn,
      resolvedArgs: s.resolvedArgs,
      output: s.output,
      svgPreview: s.svgPreview ?? null,
    })),
  };
  const provenanceHash = `sha256:${computeDeterministicSha256Hex(
    canonicalizeForProvenance(pipelineProvenancePayload),
  )}`;

  return {
    pipelineId,
    titleZh,
    domains: domainOrder,
    executionOrder,
    resolvedInputs,
    steps: stepResults,
    stepMap,
    stepInputs,
    outputs,
    finalOutput,
    svgPreviews,
    totalDurationMs,
    provenanceHash,
  };
}

// ============================================================================
// 5. Five Curated End-to-End Cross-Domain Scientific Pipeline Templates
// ============================================================================

export const CURATED_SCIENTIFIC_PIPELINES: readonly ScientificPipelineTemplate[] = [
  // --------------------------------------------------------------------------
  // Pipeline 1: Synthesis Safety + Redox/Stoichiometry + Calorimetry Runaway
  // Domains: bio-manuscript -> cheminfo -> kinetics
  // --------------------------------------------------------------------------
  {
    id: "synthesis-safety-redox-calorimetry",
    pipelineId: "synthesis-safety-redox-calorimetry",
    titleZh: "合成安全 · 试剂相容性 + 氧化还原精确配平 + Stoessel 量热失控分级",
    titleEn: "Synthesis Safety, Redox Stoichiometry & Calorimetry Runaway Pipeline",
    descriptionZh:
      "先对酸性高锰酸钾氧化体系进行 EPA/Bretherick 试剂与废液相容性审计，再用精确整数零空间配平离子氧化还原电子转移数，最后将转移电子数与起始分解温度注入绝热量热模型评定 ΔT_ad、MTSR 与 Stoessel 1~5 级热失控等级。",
    domains: ["bio-manuscript", "cheminfo", "kinetics"],
    defaultInput: {
      reagents: ["KMnO4", "H2SO4", "FeSO4", "H2O"],
      redoxEquation: "MnO4- + Fe2+ -> Mn2+ + Fe3+",
      reactionMedium: "acidic",
      processTemperatureC: 25,
      mttC: 102,
      fallbackTd24C: 145,
      heatPerElectronKjPerMol: 73.8,
      oxidantMoles: 0.25,
      batchMassKg: 1.25,
      specificHeatCapacityJPerKgK: 3920,
      thermalAccumulationFraction: 0.35,
    },
    steps: [
      {
        stepId: "ghsMixtureAudit",
        labelZh: "GHS 试剂与废液混合相容性及淬灭 SOP 审计",
        descriptionZh: "核查氧化剂、强酸与还原底物配伍风险、安全淬灭顺序及废液分桶禁忌",
        engineId: "ghsChemicalIncompatibilityMatrix",
        functionName: "auditReactionOrWasteMixture",
        args: ["$input.reagents"],
      },
      {
        stepId: "redoxStoichiometry",
        labelZh: "酸性介质离子氧化还原零空间精确配平",
        descriptionZh: "自动补齐 H+/H2O 求解整数化学计量比与单摩尔氧化剂电子转移数 n_e",
        engineId: "algebraicRedoxBalancer",
        functionName: "balanceChemicalEquation",
        args: [
          {
            equation: "$input.redoxEquation",
            medium: "$input.reactionMedium",
          },
        ],
      },
      {
        stepId: "calorimetryRunaway",
        labelZh: "绝热温升 ΔT_ad、MTSR 与 Stoessel 热失控五级评定",
        descriptionZh: "汇合氧化还原电子转移放热焓与安全审计起始分解温度计算半间歇投料热安全裕度",
        engineId: "calorimetryRunawaySafety",
        functionName: "evaluateReactionRunawaySafety",
        dependsOn: ["ghsMixtureAudit", "redoxStoichiometry"],
        args: [
          {
            processTemperatureC: "$input.processTemperatureC",
            mttC: "$input.mttC",
            td24C: {
              $ref: "$steps.ghsMixtureAudit.result.pairwiseFlags[0].onsetTemperatureC",
              fallback: "$input.fallbackTd24C",
            },
            thermalAccumulationFraction: "$input.thermalAccumulationFraction",
            synthesisCalorimetry: {
              specificHeatCapacityJPerKgK: "$input.specificHeatCapacityJPerKgK",
              exothermicHeatKJPerMol: {
                $ref: "$steps.redoxStoichiometry.result.electronsTransferred",
                scale: 73.8,
                fallback: 369,
              },
              limitingMoles: "$input.oxidantMoles",
              totalMassKg: "$input.batchMassKg",
            },
          },
        ],
      },
    ],
    highlightsZh: [
      "跨领域菱形 DAG：汇合 bio-manuscript 安全审计与 cheminfo 氧化还原配平驱动 kinetics 量热失控模型",
      "由配平得到的 5 e⁻ 转移数动态推导摩尔放热量 (369 kJ/mol) 并结合安全回退分解温度评估半间歇安全累积上限",
    ],
  },

  // --------------------------------------------------------------------------
  // Pipeline 2: Photocatalyst Tauc Band-Gap + Mott-Schottky + Marcus PET
  // Domains: spectroscopy -> electro-energy -> kinetics
  // --------------------------------------------------------------------------
  {
    id: "photocatalyst-tauc-mott-marcus",
    pipelineId: "photocatalyst-tauc-mott-marcus",
    titleZh: "光催化表征 · UV-Vis Tauc 带隙 + Mott-Schottky 能带图 + Marcus 界面电子转移",
    titleEn: "Photocatalyst Tauc Band-Gap, Mott-Schottky Alignment & Marcus ET Pipeline",
    descriptionZh:
      "从漫反射 UV-Vis 光谱 Kubelka-Munk / Makula 基线校正提取光学带隙 Eg 与 Tauc SVG，自动传入 Mott-Schottky 空间电荷层拟合定位导带/价带电位及双联能带图 SVG，再将价带电位、超氧自由基电位与 Eg 耦合至 Rehm-Weller / Marcus 模型计算界面光生电子转移速率 k_ET 与双分子猝灭产率。",
    domains: ["spectroscopy", "electro-energy", "kinetics"],
    defaultInput: {
      materialName: "g-C3N4 Nanosheets",
      taucTransition: "indirect",
      drsSpectrum: [
        { wavelengthNm: 350, reflectancePercent: 11.2 },
        { wavelengthNm: 370, reflectancePercent: 12.5 },
        { wavelengthNm: 390, reflectancePercent: 15.1 },
        { wavelengthNm: 405, reflectancePercent: 19.4 },
        { wavelengthNm: 420, reflectancePercent: 27.2 },
        { wavelengthNm: 435, reflectancePercent: 39.8 },
        { wavelengthNm: 450, reflectancePercent: 56.4 },
        { wavelengthNm: 465, reflectancePercent: 72.5 },
        { wavelengthNm: 480, reflectancePercent: 83.6 },
        { wavelengthNm: 500, reflectancePercent: 89.2 },
        { wavelengthNm: 520, reflectancePercent: 91.0 },
        { wavelengthNm: 540, reflectancePercent: 91.6 },
        { wavelengthNm: 560, reflectancePercent: 91.9 },
      ],
      mottSchottkyPoints: [
        { potentialV: -0.95, invCapacitanceSqCm4PerF2: 1.8e10 },
        { potentialV: -0.80, invCapacitanceSqCm4PerF2: 8.6e10 },
        { potentialV: -0.65, invCapacitanceSqCm4PerF2: 1.55e11 },
        { potentialV: -0.50, invCapacitanceSqCm4PerF2: 2.24e11 },
        { potentialV: -0.35, invCapacitanceSqCm4PerF2: 2.93e11 },
        { potentialV: -0.20, invCapacitanceSqCm4PerF2: 3.62e11 },
      ],
      dielectricConstant: 7.5,
      referenceElectrode: "Ag/AgCl_sat",
      pH: 7.0,
      temperatureK: 298.15,
      donorRadiusAngstrom: 6.2,
      acceptorRadiusAngstrom: 2.1,
      solvent: "H2O",
      lambdaInnerEv: 0.22,
      electronicCouplingEv: 0.015,
      excitedLifetimeNs: 5.4,
      quencherConcentrationM: 0.0013,
    },
    steps: [
      {
        stepId: "taucBandGap",
        labelZh: "漫反射 UV-Vis Kubelka-Munk 与 Makula Tauc 光学带隙拟合",
        descriptionZh: "拟合吸收边最陡线性切线与亚带隙基线交点提取 Eg (eV) 并渲染 Tauc SVG",
        engineId: "uvVisKubelkaMunkTauc",
        functionName: "fitTaucBandGap",
        args: [
          "$input.drsSpectrum",
          {
            transition: "$input.taucTransition",
            baselineMode: "makula",
          },
        ],
      },
      {
        stepId: "mottSchottkyBand",
        labelZh: "Mott-Schottky 平带电位、施主密度与导价带催化对齐 SVG",
        descriptionZh: "读取上一步实测 Tauc 带隙 Eg 定位 E_CB / E_VB (vs NHE & RHE) 并生成双面板能带图 SVG",
        engineId: "mottSchottkyBandDiagram",
        functionName: "analyzeMottSchottkyBandDiagram",
        args: [
          {
            materialName: "$input.materialName",
            points: "$input.mottSchottkyPoints",
            dielectricConstant: "$input.dielectricConstant",
            referenceElectrode: "$input.referenceElectrode",
            pH: "$input.pH",
            temperatureK: "$input.temperatureK",
            redoxPreset: "ros_photocatalysis",
            bandGapEv: "$steps.taucBandGap.result.bandGapEv",
          },
        ],
      },
      {
        stepId: "marcusInterfacialEt",
        labelZh: "Rehm-Weller 驱动力与 Marcus 界面光诱导电子转移速率",
        descriptionZh: "衔接 Mott-Schottky 实测价带电位、O2/·O2- 受体电位与 Tauc 带隙计算 ΔG_PET、λ、k_ET 与猝灭效率",
        engineId: "marcusPhotoredoxEt",
        functionName: "analyzePhotoredoxMarcusEt",
        args: [
          {
            donorOxidationPotentialV:
              "$steps.mottSchottkyBand.result.bandEdges.valenceBandVvsNHE",
            acceptorReductionPotentialV:
              "$steps.mottSchottkyBand.result.redoxCouples[0].potentialVvsNHE",
            excitationEnergyEv: "$steps.taucBandGap.result.bandGapEv",
            donorRadiusAngstrom: "$input.donorRadiusAngstrom",
            acceptorRadiusAngstrom: "$input.acceptorRadiusAngstrom",
            solvent: "$input.solvent",
            lambdaInnerEv: "$input.lambdaInnerEv",
            electronicCouplingEv: "$input.electronicCouplingEv",
            temperatureK: "$input.temperatureK",
            excitedLifetimeNs: {
              $ref: "$input.excitedLifetimeNs",
              fallback: 4.0,
            },
            quencherConcentrationM: {
              $ref: "$input.quencherConcentrationM",
              fallback: 0.001,
            },
          },
        ],
      },
    ],
    highlightsZh: [
      "自动串联 spectroscopy → electro-energy → kinetics 三大领域并同步产出 Tauc 图与双联能带对齐两张出版级 SVG",
      "严格满足光物理能量闭合 E_VB − Eg = E_CB，零手工抄数直算超氧自由基生成驱动力 ΔG_PET 与 Marcus 速率常数",
    ],
  },

  // --------------------------------------------------------------------------
  // Pipeline 3: Literature Reproducibility + Meta-Analysis Forest SVG + Booktabs
  // Domains: literature-intel -> bio-manuscript
  // --------------------------------------------------------------------------
  {
    id: "literature-repro-meta-booktabs",
    pipelineId: "literature-repro-meta-booktabs",
    titleZh: "系统综述 · 实验可重复性 12 维审计 + 随机效应森林图 Meta + 三线表导出",
    titleEn: "Literature Reproducibility Audit, Random-Effects Meta-Analysis & Booktabs Table",
    descriptionZh:
      "批量审计纳入文献 Supporting Information 实验步骤的 12 维可重复性得分，执行 DerSimonian-Laird 随机效应 Meta 合并与异质性检验并渲染森林图 SVG，最终将各文献可重复性评分、效应量 ± SE 及随机效应权重一键排版为 LaTeX booktabs / Word / Markdown 学术三线表。",
    domains: ["literature-intel", "bio-manuscript"],
    defaultInput: {
      reviewTitle: "Ni/Photoredox Cross-Coupling Yield Enhancement Meta-Analysis",
      confidenceLevel: 0.95,
      experimentalParagraphs: [
        "To an oven-dried 10 mL Schlenk tube under argon were added aryl bromide (0.50 mmol, 98.5 mg, Sigma-Aldrich, 99%), alkyl BF3K (0.75 mmol, 142 mg), NiCl2·glyme (5.0 mol%, 5.5 mg), 4CzIPN (2.0 mol%, 7.9 mg), and anhydrous 1,4-dioxane (5.0 mL, <10 ppm H2O). The mixture was irradiated at 450 nm at 25 °C for 16 h, quenched with sat. aq. NaHCO3 (10 mL), extracted with EtOAc (3 × 15 mL), dried over Na2SO4, and purified by flash silica column chromatography to afford the product in 88 ± 2% isolated yield (n = 3).",
        "In a nitrogen-filled glovebox, aryl bromide (0.20 mmol, 39.4 mg, TCI, >98%), potassium carboxylate (0.30 mmol, 54 mg), Ir[dF(CF3)ppy]2(dtbbpy)PF6 (1.0 mol%, 2.2 mg), and NiBr2·dtbbpy (5.0 mol%, 4.9 mg) were dissolved in dry DMF (2.0 mL, Acros Extra Dry) and stirred under blue LEDs at 30 °C for 24 h. After aqueous LiCl workup and flash chromatography on silica gel, the coupled product was obtained in 81 ± 3% isolated yield.",
        "A mixture of aryl halide (0.40 mmol, 78 mg), coupling partner (0.60 mmol, 108 mg), Ni catalyst (5 mol%), and photocatalyst (2 mol%) in DMAc (4.0 mL) under N2 was irradiated at room temperature for 18 h. Standard aqueous extraction and column chromatography gave 76% isolated yield.",
        "Aryl bromide (1.0 mmol, 197 mg, Alfa Aesar, 99%), radical precursor (1.2 mmol, 215 mg), Ni(COD)2 (3.0 mol%, 8.3 mg), dtbbpy (3.5 mol%, 9.4 mg), and Ru(bpy)3(PF6)2 (1.5 mol%, 12.9 mg) in anhydrous MeCN (10.0 mL, HPLC grade dried over 3A MS) under Ar were irradiated at 35 °C for 12 h, diluted with brine, extracted with EtOAc, and recrystallized from hexanes/EtOAc to give 91 ± 1.5% isolated yield (triplicate average).",
      ],
      studies: [
        { label: "Chen et al. 2023 (4CzIPN/Ni)", effect: 1.42, se: 0.21 },
        { label: "Mueller et al. 2024 (Ir-dF/Ni)", effect: 1.18, se: 0.26 },
        { label: "Sato et al. 2024 (DMAc bench)", effect: 0.94, se: 0.32 },
        { label: "Lin et al. 2025 (Ru/Ni gram-scale)", effect: 1.56, se: 0.19 },
      ],
    },
    steps: [
      {
        stepId: "reproCorpusAudit",
        labelZh: "纳入文献实验步骤 12 维可重复性批量审计",
        descriptionZh: "逐篇核查摩尔规模、试剂纯度来源、催化剂载量、气氛、后处理、纯化与误差棒",
        engineId: "experimentalReproScorer",
        functionName: "scoreExperimentalCorpusReproducibility",
        args: ["$input.experimentalParagraphs"],
      },
      {
        stepId: "randomEffectsMeta",
        labelZh: "DerSimonian-Laird 随机效应 Meta 合并与森林图 SVG",
        descriptionZh: "计算固定/随机效应合并效应量、Cochran Q / I² / τ² 异质性并自动生成森林图 SVG",
        engineId: "metaAnalysisForestPlot",
        functionName: "runMetaAnalysis",
        args: [
          "$input.studies",
          {
            confidenceLevel: "$input.confidenceLevel",
            nullEffect: 0,
          },
        ],
      },
      {
        stepId: "booktabsSummaryTable",
        labelZh: "综合证据审计与 Meta 权重三线表发表导出 (LaTeX / Word / GFM)",
        descriptionZh: "将每篇文献的 12 维可重复性评分与随机效应效应量 ± SE 汇总为可直接投稿的标准三线表",
        engineId: "publicationTableBooktabsExporter",
        functionName: "exportPublicationTable",
        args: [
          {
            caption: "{{$input.reviewTitle}} (Mean Repro Score: {{$steps.reproCorpusAudit.result.meanScore}}/100)",
            tableNumber: 1,
            label: "tab:repro-meta-summary",
            columns: [
              { key: "study", header: "Included Study", align: "left" },
              {
                key: "reproScore",
                header: "Repro Score",
                unit: "/100",
                align: "right",
                decimals: 0,
                highlightBest: "max",
              },
              {
                key: "effect",
                header: "Effect Size (SMD)",
                align: "center",
                decimals: 2,
                highlightBest: "max",
              },
              {
                key: "weightRe",
                header: "DL Weight",
                unit: "%",
                align: "right",
                decimals: 1,
              },
            ],
            rows: [
              {
                study: "$steps.randomEffectsMeta.result.studies[0].label",
                reproScore: "$steps.reproCorpusAudit.result.reports[0].score",
                effect: {
                  value: "$steps.randomEffectsMeta.result.studies[0].effect",
                  uncertainty: "$steps.randomEffectsMeta.result.studies[0].se",
                },
                weightRe: "$steps.randomEffectsMeta.result.studies[0].randomWeightPct",
              },
              {
                study: "$steps.randomEffectsMeta.result.studies[1].label",
                reproScore: "$steps.reproCorpusAudit.result.reports[1].score",
                effect: {
                  value: "$steps.randomEffectsMeta.result.studies[1].effect",
                  uncertainty: "$steps.randomEffectsMeta.result.studies[1].se",
                },
                weightRe: "$steps.randomEffectsMeta.result.studies[1].randomWeightPct",
              },
              {
                study: "$steps.randomEffectsMeta.result.studies[2].label",
                reproScore: "$steps.reproCorpusAudit.result.reports[2].score",
                effect: {
                  value: "$steps.randomEffectsMeta.result.studies[2].effect",
                  uncertainty: "$steps.randomEffectsMeta.result.studies[2].se",
                },
                weightRe: "$steps.randomEffectsMeta.result.studies[2].randomWeightPct",
              },
              {
                cells: {
                  study: "$steps.randomEffectsMeta.result.studies[3].label",
                  reproScore: "$steps.reproCorpusAudit.result.reports[3].score",
                  effect: {
                    value: "$steps.randomEffectsMeta.result.studies[3].effect",
                    uncertainty: "$steps.randomEffectsMeta.result.studies[3].se",
                  },
                  weightRe: "$steps.randomEffectsMeta.result.studies[3].randomWeightPct",
                },
                dividerAfter: true,
              },
              {
                cells: {
                  study: "Pooled Random-Effects (DL)",
                  reproScore: "$steps.reproCorpusAudit.result.meanScore",
                  effect: {
                    value: "$steps.randomEffectsMeta.result.randomEffects.estimate",
                    uncertainty: "$steps.randomEffectsMeta.result.randomEffects.se",
                    bold: true,
                  },
                  weightRe: 100.0,
                },
                excludeFromBest: true,
              },
            ],
          },
        ],
      },
    ],
    highlightsZh: [
      "贯通文献可重复性文本挖掘 (literature-intel)、森林图 SVG 定量综述与论文三线表排版引擎 (bio-manuscript)",
      "演示数组下标路径 ($steps...reports[0..3].score) 与行内模板插值 ({{$steps...meanScore}}) 一键生成 LaTeX booktabs",
    ],
  },

  // --------------------------------------------------------------------------
  // Pipeline 4: Electro Reference + CHE Sabatier Volcano SVG + Electrolyzer & Faraday
  // Domains: electro-energy -> bio-manuscript
  // --------------------------------------------------------------------------
  {
    id: "electro-reference-che-volcano",
    pipelineId: "electro-reference-che-volcano",
    titleZh: "电催化与电合成 · 参比电极换算 + CHE Sabatier 火山图 + 槽压分解与法拉第放大",
    titleEn: "Reference Electrode Conversion, CHE Sabatier Volcano & Faraday Scale-Up Pipeline",
    descriptionZh:
      "将碱性电解液中实测 Ag/AgCl 电位精确 Nernst 换算至 RHE 标尺，驱动 Nørskov 计算氢电极 (CHE) OER Sabatier 火山图优化与 SVG 渲染，再将火山顶点理论过电位传入全槽电压损失分解引擎核算总槽压 V_cell 与制氢电耗 kWh/kg，最终衔接成对有机电合成法拉第恒流电解放大处方。",
    domains: ["electro-energy", "bio-manuscript"],
    defaultInput: {
      measuredPotentialV: 0.58,
      referenceElectrode: "Ag/AgCl_sat",
      pH: 13.6,
      temperatureK: 298.15,
      currentDensityMaPerCm2: 250,
      cathodeOverpotentialV: 0.085,
      asrOhmCm2: 0.42,
      faradaicEfficiency: 0.97,
      substrateMmol: 5.0,
      electronsPerMolecule: 2,
      chargeEquivalentsFPerMol: 2.15,
      appliedCurrentMa: 120,
      electrodeAreaCm2: 6.0,
      reactionVolumeMl: 40,
      supportingElectrolyteId: "Et4NBF4",
      electrolyteConcentrationM: 0.1,
    },
    steps: [
      {
        stepId: "referenceToRhe",
        labelZh: "碱性电解液实测电位跨温跨 pH 换算至 vs RHE",
        descriptionZh: "将实验参比电极电位按精确 Nernst 斜率换算为可逆氢电极电位 E(vs RHE)",
        engineId: "referenceElectrodeConverter",
        functionName: "convertReferencePotential",
        args: [
          {
            potentialV: "$input.measuredPotentialV",
            from: "$input.referenceElectrode",
            to: "RHE",
            pH: "$input.pH",
            temperatureK: "$input.temperatureK",
          },
        ],
      },
      {
        stepId: "oerCheVolcano",
        labelZh: "OER 计算氢电极 (CHE) 标度墙与 Sabatier 火山图 SVG",
        descriptionZh: "在换算所得 RHE 工作电位下评估氧化物基准催化剂排名、火山顶点过电位并生成火山图 SVG",
        engineId: "cheSabatierVolcanoSvg",
        functionName: "buildSabatierVolcano",
        args: [
          {
            reaction: "OER",
            pH: "$input.pH",
            temperatureK: "$input.temperatureK",
            potentialV: "$steps.referenceToRhe.result.convertedPotentialV",
            potentialScale: "RHE",
            includeBenchmarkCatalysts: true,
          },
        ],
      },
      {
        stepId: "electrolyzerBreakdown",
        labelZh: "全电解槽电压损失拆解与单位制氢电耗 (kWh/kg H2)",
        descriptionZh: "将 CHE 火山最优阳极理论过电位耦合阴极过电位与欧姆内阻 ASR 计算总槽压 V_cell",
        engineId: "electrolyzerVoltageBreakdown",
        functionName: "computeElectrolyzerVoltageBreakdown",
        args: [
          {
            mode: "water",
            currentDensityMaPerCm2: "$input.currentDensityMaPerCm2",
            waterConditions: {
              temperatureK: "$input.temperatureK",
              pressureBar: 1.0,
              gasHumidityMode: "saturated",
            },
            anodeKineticOverpotentialV:
              "$steps.oerCheVolcano.result.apex.theoreticalOverpotentialV",
            cathodeKineticOverpotentialV: "$input.cathodeOverpotentialV",
            asrOhmCm2: "$input.asrOhmCm2",
            faradaicEfficiency: "$input.faradaicEfficiency",
          },
        ],
      },
      {
        stepId: "faradayBatchPlan",
        labelZh: "成对电合成恒流法拉第电量、电解时长与支持电解质称量单",
        descriptionZh: "引用上游分解得到的实际槽压 V_cell 核算制备级恒流电解时长、电流密度区间与总能耗 Wh",
        engineId: "electrosynthesisFaradayScale",
        functionName: "planElectrosynthesisFaraday",
        args: [
          {
            substrateMmol: "$input.substrateMmol",
            electronsPerMolecule: "$input.electronsPerMolecule",
            chargeEquivalentsFPerMol: "$input.chargeEquivalentsFPerMol",
            appliedCurrentMa: "$input.appliedCurrentMa",
            electrodeAreaCm2: "$input.electrodeAreaCm2",
            reactionVolumeMl: "$input.reactionVolumeMl",
            averageCellVoltageV: {
              $ref: "$steps.electrolyzerBreakdown.result.cellVoltageV",
              transform: "round3",
            },
            supportingElectrolyte: {
              electrolyte: "$input.supportingElectrolyteId",
              concentrationM: "$input.electrolyteConcentrationM",
            },
          },
        ],
      },
    ],
    highlightsZh: [
      "四步全链路衔接：实验 Ag/AgCl 电位 → RHE → DFT CHE Sabatier 火山图 SVG → 电解槽能耗分解 → 制备电合成放大",
      "演示 electro-energy 与 bio-manuscript 跨领域参数传递及 round3 数值变换钩子",
    ],
  },

  // --------------------------------------------------------------------------
  // Pipeline 5: Analytical Replicates + Weighted Calibration + ICP Metal Loading
  // Domains: chemometrics -> spectroscopy
  // --------------------------------------------------------------------------
  {
    id: "analytical-replicates-calibration-icp",
    pipelineId: "analytical-replicates-calibration-icp",
    titleZh: "分析质控与表征 · 平行样离群剔除 + 1/x² 加权标准曲线 + 催化剂消解 ICP 负载量",
    titleEn: "Analytical Replicate QC, Weighted Calibration & Catalyst ICP Loading Pipeline",
    descriptionZh:
      "对未知消解液的多次 ICP 发射强度读数执行双侧 Grubbs / Dixon Q 异常值剔除与 Huber 稳健统计，将剔除雾化器尖峰后的洁净均值送入异方差加权标准曲线 (1 / 1/x / 1/x² 优选与失拟 F 检验) 反算未知样浓度 (mg/L) 及 95% Fieller 置信区间，最终结合消解称样量、定容体积与稀释倍数计算干基贵金属负载量 wt% 与摩尔活性位密度。",
    domains: ["chemometrics", "spectroscopy"],
    defaultInput: {
      analyteElement: "Pd",
      nominalWtPercent: 5.0,
      digestedCatalystMassMg: 25.0,
      volumetricFlaskVolumeMl: 50.0,
      dilutionFactor: 2.5,
      moistureLossPercent: 1.6,
      blankMgPerL: 0.02,
      unknownSignalReplicates: [48260, 48510, 48380, 48450, 56920],
      calibrationStandards: [
        { concentration: 0.5, response: 2540 },
        { concentration: 0.5, response: 2610 },
        { concentration: 2.0, response: 10050 },
        { concentration: 2.0, response: 10190 },
        { concentration: 5.0, response: 25120 },
        { concentration: 5.0, response: 24980 },
        { concentration: 10.0, response: 49950 },
        { concentration: 10.0, response: 50210 },
        { concentration: 25.0, response: 124800 },
        { concentration: 25.0, response: 125400 },
        { concentration: 50.0, response: 249600 },
        { concentration: 50.0, response: 250900 },
      ],
    },
    steps: [
      {
        stepId: "replicateOutlierQc",
        labelZh: "平行样 Grubbs / Dixon Q 离群检验与洁净均值提取",
        descriptionZh: "自动识别并剔除仪器雾化瞬态毛刺读数，输出洁净均值与 Huber 稳健位置估计",
        engineId: "grubbsDixonOutlierHorwitz",
        functionName: "auditAnalyticalReplicates",
        args: ["$input.unknownSignalReplicates", { alpha: 0.05 }],
      },
      {
        stepId: "weightedCalibration",
        labelZh: "异方差加权标准曲线优选 (1 / 1/x / 1/x²)、失拟检验与浓度反算",
        descriptionZh: "按 %RE 总和优选最佳加权回归模型并回算上一步洁净信号对应的 Pd 浓度 (mg/L)",
        engineId: "weightedCalibrationLackOfFit",
        functionName: "evaluateCalibrationSuite",
        args: [
          "$input.calibrationStandards",
          {
            alpha: 0.05,
            unknownResponses: [
              {
                $ref: "$steps.replicateOutlierQc.result.cleanedParametric.mean",
                transform: "round2",
              },
            ],
          },
        ],
      },
      {
        stepId: "icpCatalystLoading",
        labelZh: "催化剂消解定容 ICP 干基金属 wt% 与摩尔位点密度衡算",
        descriptionZh: "由加权标准曲线反算得到的稀释液浓度、空白扣除与含水率折算催化剂真实 Pd wt% 与投料收率",
        engineId: "icpDigestionMetalLoading",
        functionName: "analyzeCatalystDigestion",
        args: [
          {
            digestedCatalystMassMg: "$input.digestedCatalystMassMg",
            volumetricFlaskVolumeMl: "$input.volumetricFlaskVolumeMl",
            dilutionFactor: "$input.dilutionFactor",
            moistureLossPercent: {
              $ref: "$input.moistureLossPercent",
              fallback: 0,
            },
            analytes: [
              {
                element: "$input.analyteElement",
                measuredReading:
                  "$steps.weightedCalibration.result.unknownPredictions[0].predictedConcentration",
                unit: "mg/L",
                blankReading: "$input.blankMgPerL",
                nominalWtPercent: "$input.nominalWtPercent",
              },
            ],
          },
        ],
      },
    ],
    highlightsZh: [
      "湿实验真实分析化学链路：原始仪器平行读数 → Grubbs 剔除毛刺 → 加权校准曲线反算 → 催化剂干基负载量 wt%",
      "跨 chemometrics 与 spectroscopy 两大领域自动传递反算浓度与 95% 置信区间质控",
    ],
  },
] as const;

const CURATED_PIPELINE_BY_ID = new Map<string, ScientificPipelineTemplate>(
  CURATED_SCIENTIFIC_PIPELINES.map((tpl) => [tpl.id.toLowerCase(), tpl]),
);

/**
 * Looks up one of the 5 curated cross-domain pipeline templates by case-insensitive ID.
 */
export function findCuratedScientificPipeline(
  pipelineId: string,
): ScientificPipelineTemplate | undefined {
  return CURATED_PIPELINE_BY_ID.get(pipelineId.trim().toLowerCase());
}

/**
 * Convenience helper executing a curated pipeline template by ID with optional `$input` overrides.
 */
export async function runCuratedScientificPipeline(
  pipelineId: string,
  inputOverrides?: Readonly<Record<string, unknown>>,
): Promise<ScientificPipelineRunResult> {
  const template = findCuratedScientificPipeline(pipelineId);
  if (!template) {
    const available = CURATED_SCIENTIFIC_PIPELINES.map((p) => p.id).join(", ");
    throw new Error(
      `未找到预置科学计算流水线 "${pipelineId}"。可用流水线 ID：${available}`,
    );
  }
  return runScientificPipeline({
    ...template,
    ...(inputOverrides ? { input: inputOverrides } : {}),
  });
}
