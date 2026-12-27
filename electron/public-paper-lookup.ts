import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { articleProvider } from "../src/shared/literature/articleProvider.js";
import { foldChemicalSubSupToAscii } from "../src/shared/literature/chemicalFormulaTypography.js";
import { parseRawBibliographyInput } from "../src/shared/literature/citationFormatter.js";
import {
  cleanDisplayDoi,
  deduplicateSearchRecords,
  extractDoiQuery,
  normalizeDoi,
  normalizeRawPaperSearchRecord,
} from "../src/shared/literature/dedup.js";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type BibliographyVerificationVerdict,
  type LiteratureCitationItem,
  type LiteratureCitationList,
  type LiteratureCitationLookupRequest,
  type LiteratureCitationResponse,
  type LiteratureDoiVerifyResponse,
  type LiteratureSnippetItem,
  type LiteratureSnippetRequest,
  type LiteratureSnippetResponse,
  type LiteratureSupplementItem,
  type PublicAcademicSourceID,
  type PublicBibliographyCandidate,
  type PublicBibliographyVerifyItemResult,
  type PublicBibliographyVerifyRequest,
  type PublicBibliographyVerifyResponse,
  type PublicEditorialAlert,
  type PublicFullTextSnippet,
  type PublicLookupPaperItem,
  type PublicPaperAccessTier,
  type PublicPaperFetchPdfRequest,
  type PublicPaperFetchPdfResult,
  type PublicPaperLookupRequest,
  type PublicPaperLookupResponse,
  type PublicPaperSnowballRequest,
  type PublicPaperSnowballResponse,
  type PublicSnowballNode,
  type PublicSnowballRelation,
  type PublicSnowballSeed,
  type PublicSourceTraceEntry,
  type PublicVenueMetrics,
  type UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import type { LibraryData, Paper } from "../src/shared/models.js";
import { checkPublicResponse } from "./article-sources.js";
import { atomicWriteFile } from "./atomic-file.js";
import { openArticle, openIndexedArticle, openRepositoryArticle } from "./open-article.js";

export const PUBLIC_LOOKUP_USER_AGENT =
  "illuminate-academic-lookup/0.12 (mailto:opensource@illuminate.local)";

/**
 * Node's built-in `fetch` ignores the Windows system proxy configuration.
 * On desktop Electron main process (`process.type === "browser"`), route public HTTPS
 * academic lookups & OA PDF downloads through an isolated memory-only Chromium session
 * (`cache: false`, `credentials: "omit"`, `cache: "no-store"`) so campus/system proxies
 * work out-of-the-box without sharing any browser cookies or persistent cache.
 */
export function createDesktopPublicFetch(overrideFetch?: typeof fetch): typeof fetch {
  if (overrideFetch) return overrideFetch;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const parsed = new URL(href);
    const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
      parsed.hostname.toLowerCase(),
    );
    const request: RequestInit = {
      ...init,
      credentials: "omit",
      cache: "no-store",
    };
    if (!isLoopback && process.versions?.electron && process.type === "browser") {
      const { session } = await import("electron");
      const network = session.fromPartition("illuminate-public-lookup", {
        cache: false,
      });
      return network.fetch(parsed.href, {
        ...request,
        bypassCustomProtocolHandlers: true,
      });
    }
    return globalThis.fetch(parsed.href, request);
  };
}

const SOURCE_TIMEOUT_MS = 10_000;
const EUROPE_PMC_TIMEOUT_MS = 6_500;
const FULLTEXT_XML_TIMEOUT_MS = 4_500;
const VENUE_METRICS_TIMEOUT_MS = 3_500;
const MAX_API_PAYLOAD_BYTES = 4 * 1024 * 1024;
const MAX_FULLTEXT_XML_BYTES = 3 * 1024 * 1024;
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const MAX_INVERTED_ABSTRACT_POS = 12_000;
const VALID_PMCID_PATTERN = /^PMC[1-9]\d{1,11}$/;
const ARXIV_ID_EXTRACT_PATTERN = /(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)/i;

const openAlexVenueSourceHints = new Map<string, string>();
const openAlexVenueMetricsCache = new Map<string, PublicVenueMetrics>();

function rememberOpenAlexVenueSourceHint(key: string, sourceId: string): void {
  if (!key || !sourceId) return;
  if (openAlexVenueSourceHints.size >= 2_000 && !openAlexVenueSourceHints.has(key)) {
    const oldest = openAlexVenueSourceHints.keys().next().value;
    if (oldest !== undefined) openAlexVenueSourceHints.delete(oldest);
  }
  openAlexVenueSourceHints.set(key, sourceId);
}

function rememberOpenAlexVenueMetrics(
  metrics: PublicVenueMetrics,
  allIssns: readonly string[] = [],
): void {
  const put = (key: string) => {
    if (!key) return;
    if (openAlexVenueMetricsCache.size >= 2_000 && !openAlexVenueMetricsCache.has(key)) {
      const oldest = openAlexVenueMetricsCache.keys().next().value;
      if (oldest !== undefined) openAlexVenueMetricsCache.delete(oldest);
    }
    openAlexVenueMetricsCache.set(key, metrics);
  };
  if (metrics.sourceId) put(`src:${metrics.sourceId}`);
  if (metrics.issn) put(`issn:${metrics.issn}`);
  for (const issn of allIssns) {
    put(`issn:${issn}`);
  }
  if (metrics.displayName) {
    put(`journal:${metrics.displayName.toLowerCase()}`);
  }
}

const ALL_PUBLIC_SOURCE_IDS: readonly PublicAcademicSourceID[] = PUBLIC_ACADEMIC_SOURCES.map(
  (entry) => entry.id,
);

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "over",
  "under",
  "using",
  "based",
  "via",
  "towards",
  "toward",
  "study",
  "studies",
  "analysis",
  "review",
  "recent",
  "progress",
  "advances",
  "research",
  "paper",
  "papers",
  "article",
  "between",
  "through",
  "their",
  "these",
  "those",
  "were",
  "have",
  "been",
  "what",
  "which",
  "where",
  "when",
  "查阅",
  "论文",
  "文献",
  "研究",
  "进展",
  "最新",
  "综述",
  "关于",
  "以及",
  "如何",
  "哪些",
]);

class PublicHttpStatusError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "PublicHttpStatusError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const NAMED_XML_HTML_ENTITIES = new Map<string, string>([
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
  ["thinsp", " "],
  ["ensp", " "],
  ["emsp", " "],
  // Greek letters (case-sensitive)
  ["alpha", "α"],
  ["Alpha", "Α"],
  ["beta", "β"],
  ["Beta", "Β"],
  ["gamma", "γ"],
  ["Gamma", "Γ"],
  ["delta", "δ"],
  ["Delta", "Δ"],
  ["epsilon", "ε"],
  ["Epsilon", "Ε"],
  ["varepsilon", "ε"],
  ["zeta", "ζ"],
  ["Zeta", "Ζ"],
  ["eta", "η"],
  ["Eta", "Η"],
  ["theta", "θ"],
  ["Theta", "Θ"],
  ["vartheta", "θ"],
  ["iota", "ι"],
  ["Iota", "Ι"],
  ["kappa", "κ"],
  ["Kappa", "Κ"],
  ["lambda", "λ"],
  ["Lambda", "Λ"],
  ["mu", "μ"],
  ["Mu", "Μ"],
  ["micro", "μ"],
  ["nu", "ν"],
  ["Nu", "Ν"],
  ["xi", "ξ"],
  ["Xi", "Ξ"],
  ["omicron", "ο"],
  ["Omicron", "Ο"],
  ["pi", "π"],
  ["Pi", "Π"],
  ["rho", "ρ"],
  ["Rho", "Ρ"],
  ["sigma", "σ"],
  ["Sigma", "Σ"],
  ["sigmaf", "ς"],
  ["tau", "τ"],
  ["Tau", "Τ"],
  ["upsilon", "υ"],
  ["Upsilon", "Υ"],
  ["phi", "φ"],
  ["Phi", "Φ"],
  ["varphi", "φ"],
  ["chi", "χ"],
  ["Chi", "Χ"],
  ["psi", "ψ"],
  ["Psi", "Ψ"],
  ["omega", "ω"],
  ["Omega", "Ω"],
  // Scientific, mathematical & typographic symbols
  ["deg", "°"],
  ["plusmn", "±"],
  ["pm", "±"],
  ["times", "×"],
  ["divide", "÷"],
  ["minus", "−"],
  ["plus", "+"],
  ["equals", "="],
  ["ndash", "–"],
  ["mdash", "—"],
  ["middot", "·"],
  ["centerdot", "·"],
  ["bull", "•"],
  ["hellip", "…"],
  ["prime", "′"],
  ["Prime", "″"],
  ["le", "≤"],
  ["leq", "≤"],
  ["ge", "≥"],
  ["geq", "≥"],
  ["ne", "≠"],
  ["neq", "≠"],
  ["asymp", "≈"],
  ["approx", "≈"],
  ["sim", "∼"],
  ["equiv", "≡"],
  ["prop", "∝"],
  ["infin", "∞"],
  ["rarr", "→"],
  ["larr", "←"],
  ["harr", "↔"],
  ["rArr", "⇒"],
  ["lArr", "⇐"],
  ["hArr", "⇔"],
  ["angst", "Å"],
  ["aring", "å"],
  ["Aring", "Å"],
  ["permil", "‰"],
  ["sup1", "¹"],
  ["sup2", "²"],
  ["sup3", "³"],
  ["frac12", "½"],
  ["frac14", "¼"],
  ["frac34", "¾"],
  ["lsquo", "‘"],
  ["rsquo", "’"],
  ["ldquo", "“"],
  ["rdquo", "”"],
]);

const SUBSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "−": "₋",
  "–": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
};

const SUBSCRIPT_VAR_LETTER_MAP: Readonly<Record<string, string>> = {
  i: "ᵢ",
  n: "ₙ",
  x: "ₓ",
};

const SUPERSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "−": "⁻",
  "–": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
};

const SUPERSCRIPT_VAR_LETTER_MAP: Readonly<Record<string, string>> = {
  i: "ⁱ",
  n: "ⁿ",
  x: "ˣ",
};

export function decodeXmlAndHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,15});/g, (full, name: string) => {
      const exact = NAMED_XML_HTML_ENTITIES.get(name);
      if (exact !== undefined) return exact;
      if (name === name.toUpperCase()) {
        const titleCased = name[0] + name.slice(1).toLowerCase();
        const titleHit = NAMED_XML_HTML_ENTITIES.get(titleCased);
        if (titleHit !== undefined) return titleHit;
      }
      const lowerHit = NAMED_XML_HTML_ENTITIES.get(name.toLowerCase());
      return lowerHit !== undefined ? lowerHit : full;
    })
    .replace(/&#x([0-9a-fA-F]{1,6});/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) &&
        code > 0 &&
        code <= 0x10ffff &&
        (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#(\d{1,7});/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) &&
        code > 0 &&
        code <= 0x10ffff &&
        (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : " ";
    });
}

function formatInlineScriptText(
  innerXml: string,
  charMap: Readonly<Record<string, string>>,
  varLetterMap: Readonly<Record<string, string>>,
): string {
  const withoutInnerTags = innerXml.replace(
    /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>/g,
    "",
  );
  const decoded = decodeXmlAndHtmlEntities(withoutInnerTags).trim();
  if (!decoded) return "";
  const withVars = decoded.replace(
    /(?<![a-zA-Z])([inx])(?![a-zA-Z])/g,
    (_m, ch: string) => varLetterMap[ch] ?? ch,
  );
  let out = "";
  for (const ch of withVars) {
    out += charMap[ch] ?? ch;
  }
  return out
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Strips JATS XML (`<jats:title>Abstract</jats:title>`, `<jats:p>`, etc.) and HTML tags
 * into clean, single-spaced readable text while preserving chemical subscripts/superscripts.
 */
export function stripJatsAndHtmlMarkup(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const withoutAbstractHeading = raw.replace(
    /<(?:jats:)?title\b[^>]*>\s*(?:abstract|summary|graphical abstract|摘要)\s*<\/(?:jats:)?title\s*>/gi,
    " ",
  );
  const withInlineScripts = withoutAbstractHeading
    .replace(
      /<(?:(?:jats|mml):)?sup(?:\s[^>]*)?>([\s\S]*?)<\/(?:(?:jats|mml):)?sup\s*>/gi,
      (_m, inner: string) =>
        formatInlineScriptText(inner, SUPERSCRIPT_CHAR_MAP, SUPERSCRIPT_VAR_LETTER_MAP),
    )
    .replace(
      /<(?:(?:jats|mml):)?sub(?:\s[^>]*)?>([\s\S]*?)<\/(?:(?:jats|mml):)?sub\s*>/gi,
      (_m, inner: string) =>
        formatInlineScriptText(inner, SUBSCRIPT_CHAR_MAP, SUBSCRIPT_VAR_LETTER_MAP),
    );
  const formattedSubheadings = withInlineScripts.replace(
    /<(?:jats:)?title\b[^>]*>([\s\S]*?)<\/(?:jats:)?title\s*>/gi,
    (_m, inner: string) => {
      const heading = inner.replace(/<[^>]+>/g, " ").trim();
      return heading ? ` ${heading}: ` : " ";
    },
  );
  const blockSpaced = formattedSubheadings.replace(
    /<\/?(?:jats:)?(?:p|sec|br|div|li|tr)\b[^>]*>/gi,
    " ",
  );
  const stripped = blockSpaced.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>/g, "");
  return decodeXmlAndHtmlEntities(stripped).replace(/\s+/g, " ").trim();
}

function foldInlineLatexChemicalScripts(text: string): string {
  if (!text.includes("$") && !text.includes("\\") && !text.includes("_") && !text.includes("^")) {
    return text;
  }
  return text
    .replace(/\\(?:mathrm|mathit|mathbf|mathsf|text|rm|bf|it)\s*\{([^{}]*)\}/g, "$1")
    .replace(/\$(?:[_^])\{?([0-9A-Za-z+-]+)\}?\$/g, "$1")
    .replace(/\$([A-Za-z0-9()[\]+\-/_^{}\s]+)\$/g, (_m, inner: string) =>
      inner.replace(/[_^]\{?([0-9A-Za-z+-]+)\}?/g, "$1"),
    )
    .replace(/([A-Za-z0-9)\]])[_^]\{([0-9A-Za-z+-]+)\}/g, "$1$2");
}

export function normalizeTitleComparisonKey(title: string): string {
  const stripped = stripJatsAndHtmlMarkup(title);
  const folded = foldInlineLatexChemicalScripts(foldChemicalSubSupToAscii(stripped));
  return folded
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function normalizePmcidValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const cleaned = String(raw)
    .trim()
    .replace(/^https?:\/\/[^/]+\/pmc\/articles\//i, "")
    .replace(/\/+$/, "");
  const match = /^(?:PMC)?([1-9]\d{0,11})$/i.exec(cleaned);
  if (!match) return undefined;
  const candidate = `PMC${match[1]}`;
  return VALID_PMCID_PATTERN.test(candidate) ? candidate : undefined;
}

export function normalizePmidValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const cleaned = String(raw)
    .trim()
    .replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "")
    .replace(/^PMID\s*:\s*/i, "")
    .replace(/\/+$/, "");
  return /^[1-9]\d{0,11}$/.test(cleaned) ? cleaned : undefined;
}

export function normalizeArxivIdValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "")
    .replace(/^arXiv\s*:\s*/i, "")
    .trim();
  const match = /^(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)$/i.exec(cleaned);
  return match ? match[1] : undefined;
}

export function normalizeOpenAlexWorkId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/openalex\.org\//i, "")
    .replace(/^openalex\s*:\s*/i, "")
    .trim();
  return /^W[1-9]\d*$/i.test(cleaned) ? cleaned.toUpperCase() : undefined;
}

function normalizeOpenAlexSourceId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/openalex\.org\//i, "")
    .replace(/^openalex\s*:\s*/i, "")
    .trim();
  return /^S[1-9]\d*$/i.test(cleaned) ? cleaned.toUpperCase() : undefined;
}

export function normalizeIssnValue(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.trim().replace(/^ISSN\s*:?\s*/i, "").trim();
  const match = /^(\d{4})-?(\d{3}[\dXx])$/.exec(cleaned);
  return match ? `${match[1]}-${match[2].toUpperCase()}` : undefined;
}

function detectTitleRetractionAlert(
  title: string,
  source: PublicAcademicSourceID,
): PublicEditorialAlert | undefined {
  const trimmed = title.trim();
  if (/^(?:retracted\s*:|\[retracted(?:\s+article)?\])/i.test(trimmed)) {
    return {
      kind: "retracted",
      label: "标题标记已撤稿",
      source,
    };
  }
  return undefined;
}

function mergeEditorialAlerts(
  existing?: readonly PublicEditorialAlert[],
  incoming?: readonly PublicEditorialAlert[],
): PublicEditorialAlert[] {
  const out: PublicEditorialAlert[] = [];
  const seen = new Set<string>();
  for (const alert of [...(existing ?? []), ...(incoming ?? [])]) {
    const key = `${alert.kind}::${alert.source}::${normalizeDoi(alert.updatedDoi)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(alert);
    }
  }
  return out;
}

function baseArxivId(arxivId?: string): string | undefined {
  const norm = normalizeArxivIdValue(arxivId);
  return norm ? norm.replace(/v\d+$/i, "").toLowerCase() : undefined;
}

function arxivIdFromDoi(doi?: string): string | undefined {
  if (!doi) return undefined;
  const match = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)$/i.exec(cleanDisplayDoi(doi));
  return match ? match[1] : undefined;
}

function isArxivCanonicalDoi(doi?: string): boolean {
  return Boolean(arxivIdFromDoi(doi));
}

function parseValidYear(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1400 && raw <= 2100) {
    return raw;
  }
  if (typeof raw === "string") {
    const match = /\b(1[4-9]\d{2}|20\d{2}|2100)\b/.exec(raw.trim());
    if (match) return Number(match[1]);
  }
  return undefined;
}

function parseNonNegativeInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.trunc(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return undefined;
}

function cleanHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function isLikelyHttpsPdfUrl(raw: unknown): string | undefined {
  const url = cleanHttpsUrl(raw);
  if (!url) return undefined;
  if (
    /\.pdf(?:$|[?#])/i.test(url) ||
    /\/(?:pdf|pdfdirect|articlepdf|epdf)(?:\/|$|[?#])/i.test(url) ||
    /(?:blobtype=pdf|[?&]pdf=)/i.test(url)
  ) {
    return url;
  }
  return undefined;
}

function extractArxivIdFromUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const match =
    /^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)(?:\.pdf)?(?:$|[?#])/i.exec(
      raw.trim(),
    );
  return match ? match[1] : undefined;
}

function isTrustedOpenAccessPdfHostOrPath(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();
    if (
      host === "arxiv.org" ||
      host.endsWith(".arxiv.org") ||
      host === "europepmc.org" ||
      host.endsWith(".europepmc.org") ||
      host === "www.ebi.ac.uk" ||
      (host.endsWith("ncbi.nlm.nih.gov") && pathLower.includes("/pmc/")) ||
      host.endsWith("biorxiv.org") ||
      host.endsWith("medrxiv.org") ||
      host.endsWith("chemrxiv.org") ||
      host === "zenodo.org" ||
      host === "osf.io" ||
      host.endsWith("mdpi.com") ||
      host.endsWith("frontiersin.org") ||
      host.endsWith("plos.org") ||
      host.endsWith("biomedcentral.com") ||
      host.endsWith("hindawi.com") ||
      host === "joss.theoj.org" ||
      host.endsWith("hal.science") ||
      host.endsWith("scielo.br")
    ) {
      return true;
    }
    if (/\/(?:open-access|openaccess|oa-pdf)(?:\/|$)/i.test(pathLower)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function isGatedPublisherTdmUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();
    return (
      host === "api.elsevier.com" ||
      (host === "api.wiley.com" && pathLower.includes("/tdm/")) ||
      host === "syndication.highwire.org"
    );
  } catch {
    return false;
  }
}

async function readBoundedBuffer(response: Response, maxBytes: number): Promise<Buffer> {
  const declaredLen = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`上游响应超过读取上限（>${maxBytes} bytes）。`);
  }
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`上游响应流超过读取上限（>${maxBytes} bytes）。`);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function fetchVerifiedPublicText(
  fetchImpl: typeof fetch,
  url: string,
  options: {
    accept: string;
    timeoutMs: number;
    maxBytes: number;
    callerSignal?: AbortSignal;
    allowedRedirectHosts?: readonly string[];
  },
): Promise<{ status: number; bodyText: string }> {
  const initialUrl = new URL(url);
  if (initialUrl.protocol !== "https:") {
    throw new Error("仅允许访问 HTTPS 公开学术接口。");
  }
  const allowedHosts = new Set([
    initialUrl.hostname.toLowerCase(),
    ...(options.allowedRedirectHosts ?? []).map((h) => h.toLowerCase()),
  ]);

  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const signal = options.callerSignal
    ? AbortSignal.any([options.callerSignal, timeoutSignal])
    : timeoutSignal;

  const headers: Record<string, string> = {
    Accept: options.accept,
    "User-Agent": PUBLIC_LOOKUP_USER_AGENT,
  };

  let response = await fetchImpl(initialUrl.href, {
    method: "GET",
    headers,
    credentials: "omit",
    redirect: "manual",
    signal,
  });

  // Verified single-hop redirect on the same trusted HTTPS academic host (e.g. OpenAlex DOI -> Work ID)
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location") ?? "";
    await response.body?.cancel().catch(() => undefined);
    let redirectTarget: URL;
    try {
      redirectTarget = new URL(location, initialUrl);
    } catch {
      throw new Error("公开接口返回了无效的重定向地址。");
    }
    if (
      redirectTarget.protocol !== "https:" ||
      redirectTarget.port ||
      redirectTarget.username ||
      redirectTarget.password ||
      !allowedHosts.has(redirectTarget.hostname.toLowerCase())
    ) {
      throw new Error(`拒绝跨站点或非安全重定向：${redirectTarget.hostname}`);
    }
    response = await fetchImpl(redirectTarget.href, {
      method: "GET",
      headers,
      credentials: "omit",
      redirect: "error",
      signal,
    });
  }

  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return { status: 404, bodyText: "" };
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new PublicHttpStatusError(response.status, `HTTP ${response.status}`);
  }

  const buffer = await readBoundedBuffer(response, options.maxBytes);
  return { status: response.status, bodyText: buffer.toString("utf8") };
}

/**
 * Reconstructs clean readable abstract prose from OpenAlex `abstract_inverted_index`.
 */
export function reconstructOpenAlexAbstract(invertedIndex: unknown): string | undefined {
  const obj = asRecord(invertedIndex);
  if (!obj) return undefined;

  let maxIndex = -1;
  const entries = Object.entries(obj);
  if (entries.length === 0) return undefined;

  for (const [, positions] of entries) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (
        typeof pos === "number" &&
        Number.isInteger(pos) &&
        pos >= 0 &&
        pos < MAX_INVERTED_ABSTRACT_POS &&
        pos > maxIndex
      ) {
        maxIndex = pos;
      }
    }
  }
  if (maxIndex < 0) return undefined;

  const words = new Array<string | undefined>(maxIndex + 1);
  for (const [token, positions] of entries) {
    if (!token || !Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (
        typeof pos === "number" &&
        Number.isInteger(pos) &&
        pos >= 0 &&
        pos <= maxIndex
      ) {
        words[pos] = token;
      }
    }
  }

  const joined = words.filter((w): w is string => Boolean(w && w.trim())).join(" ");
  const cleaned = stripJatsAndHtmlMarkup(joined);
  return cleaned || undefined;
}

function parseSingleOpenAlexWork(
  rawWork: unknown,
  matchedQuery: string,
): PublicLookupPaperItem | undefined {
  const work = asRecord(rawWork);
  if (!work) return undefined;

  const title = stripJatsAndHtmlMarkup(work.display_name ?? work.title);
  if (!title) return undefined;

  const doi = cleanDisplayDoi(typeof work.doi === "string" ? work.doi : undefined) || undefined;
  const ids = asRecord(work.ids);
  const pmcid = normalizePmcidValue(ids?.pmcid);
  const pmid = normalizePmidValue(ids?.pmid);

  const primaryLoc = asRecord(work.primary_location);
  const bestOaLoc = asRecord(work.best_oa_location);
  const rawLocations = Array.isArray(work.locations) ? work.locations : [];
  const oaLocRecords: Record<string, unknown>[] = [];
  const otherLocRecords: Record<string, unknown>[] = [];
  for (const rawLoc of rawLocations) {
    const locObj = asRecord(rawLoc);
    if (!locObj) continue;
    if (locObj.is_oa === true) oaLocRecords.push(locObj);
    else otherLocRecords.push(locObj);
  }

  let discoveredArxivId =
    arxivIdFromDoi(doi) ??
    normalizeArxivIdValue(ids?.arxiv) ??
    extractArxivIdFromUrl(bestOaLoc?.pdf_url) ??
    extractArxivIdFromUrl(bestOaLoc?.landing_page_url) ??
    extractArxivIdFromUrl(primaryLoc?.pdf_url) ??
    extractArxivIdFromUrl(primaryLoc?.landing_page_url);
  if (!discoveredArxivId) {
    for (const locObj of [...oaLocRecords, ...otherLocRecords]) {
      discoveredArxivId =
        extractArxivIdFromUrl(locObj.pdf_url) ?? extractArxivIdFromUrl(locObj.landing_page_url);
      if (discoveredArxivId) break;
    }
  }
  const arxivId = normalizeArxivIdValue(discoveredArxivId);

  const authorships = Array.isArray(work.authorships) ? work.authorships : [];
  const authors: string[] = [];
  const seenAuthors = new Set<string>();
  for (const entry of authorships) {
    const authObj = asRecord(entry);
    const author = asRecord(authObj?.author);
    const name = stripJatsAndHtmlMarkup(author?.display_name ?? authObj?.raw_author_name);
    if (name && !seenAuthors.has(name.toLowerCase())) {
      seenAuthors.add(name.toLowerCase());
      authors.push(name);
    }
  }

  const year = parseValidYear(work.publication_year);
  const primarySource = asRecord(primaryLoc?.source);
  const journal = stripJatsAndHtmlMarkup(primarySource?.display_name) || undefined;
  const sourceId = normalizeOpenAlexSourceId(primarySource?.id);
  const sourceIssns = Array.isArray(primarySource?.issn) ? primarySource.issn : [];
  const issn =
    normalizeIssnValue(primarySource?.issn_l) ??
    sourceIssns.map((val) => normalizeIssnValue(val)).find((val): val is string => Boolean(val));

  const workId = typeof work.id === "string" && work.id.trim() ? work.id.trim() : undefined;
  const openAlexId = normalizeOpenAlexWorkId(workId ?? ids?.openalex);
  if (sourceId) {
    if (openAlexId) rememberOpenAlexVenueSourceHint(`work:${openAlexId}`, sourceId);
    if (issn) rememberOpenAlexVenueSourceHint(`issn:${issn}`, sourceId);
    if (journal) rememberOpenAlexVenueSourceHint(`journal:${journal.toLowerCase()}`, sourceId);
  }

  const inlineSourceStats = asRecord(primarySource?.summary_stats);
  const hasInlineVenueMetrics =
    inlineSourceStats?.["2yr_mean_citedness"] !== undefined ||
    inlineSourceStats?.h_index !== undefined ||
    primarySource?.works_count !== undefined ||
    primarySource?.cited_by_count !== undefined;
  const inlineVenueParsed = hasInlineVenueMetrics
    ? parseOpenAlexSourceVenueMetrics(primarySource)
    : undefined;
  if (inlineVenueParsed) {
    rememberOpenAlexVenueMetrics(inlineVenueParsed.metrics, inlineVenueParsed.allIssns);
  }

  const rawRefWorks = Array.isArray(work.referenced_works) ? work.referenced_works : [];
  const referencedOpenAlexIds: string[] = [];
  for (const refEntry of rawRefWorks) {
    const shortRef = normalizeOpenAlexWorkId(refEntry);
    if (shortRef && !referencedOpenAlexIds.includes(shortRef)) {
      referencedOpenAlexIds.push(shortRef);
      if (referencedOpenAlexIds.length >= 40) break;
    }
  }

  const editorialAlerts: PublicEditorialAlert[] = [];
  let isRetracted = false;
  if (work.is_retracted === true) {
    isRetracted = true;
    editorialAlerts.push({
      kind: "retracted",
      label: "OpenAlex 标记已撤稿",
      source: "openalex",
    });
  }
  const titleAlert = detectTitleRetractionAlert(title, "openalex");
  if (titleAlert) {
    isRetracted = true;
    if (!editorialAlerts.some((a) => a.kind === "retracted")) {
      editorialAlerts.push(titleAlert);
    }
  }

  const biblio = asRecord(work.biblio);
  const volume = typeof biblio?.volume === "string" && biblio.volume.trim() ? biblio.volume.trim() : undefined;
  const issue = typeof biblio?.issue === "string" && biblio.issue.trim() ? biblio.issue.trim() : undefined;
  const firstPage = typeof biblio?.first_page === "string" ? biblio.first_page.trim() : "";
  const lastPage = typeof biblio?.last_page === "string" ? biblio.last_page.trim() : "";
  const pages =
    firstPage && lastPage
      ? firstPage === lastPage
        ? firstPage
        : `${firstPage}-${lastPage}`
      : firstPage || lastPage || undefined;

  const citationCount = parseNonNegativeInt(work.cited_by_count);
  const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);

  const openAccess = asRecord(work.open_access);
  const pdfUrlCandidates: unknown[] = [
    bestOaLoc?.pdf_url,
    primaryLoc?.pdf_url,
    ...oaLocRecords.map((loc) => loc.pdf_url),
    ...otherLocRecords.map((loc) => loc.pdf_url),
    openAccess?.oa_url,
  ];
  const preferredHttpsPdfUrl = pdfUrlCandidates
    .map((u) => isLikelyHttpsPdfUrl(u))
    .find((u): u is string => Boolean(u));
  const explicitSlotHttpsPdfUrl = [
    bestOaLoc?.pdf_url,
    ...(primaryLoc?.is_oa ? [primaryLoc.pdf_url] : []),
    ...oaLocRecords.map((loc) => loc.pdf_url),
  ]
    .map((u) => cleanHttpsUrl(u))
    .find((u): u is string => Boolean(u));
  const openAccessPdfUrl =
    preferredHttpsPdfUrl ??
    explicitSlotHttpsPdfUrl ??
    (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined);
  const isOpenAccess = Boolean(
    openAccess?.is_oa ||
      bestOaLoc?.is_oa ||
      primaryLoc?.is_oa ||
      oaLocRecords.length > 0 ||
      openAccessPdfUrl ||
      arxivId,
  );
  const isPreprint =
    work.type === "preprint" ||
    bestOaLoc?.version === "submittedVersion" ||
    Boolean(arxivId && isArxivCanonicalDoi(doi));

  const url = doi
    ? `https://doi.org/${doi}`
    : cleanHttpsUrl(primaryLoc?.landing_page_url) ?? cleanHttpsUrl(workId);

  return {
    id: doi ? `doi:${normalizeDoi(doi)}` : `openalex:${openAlexId ?? workId ?? randomUUID()}`,
    title,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(journal ? { journal } : {}),
    ...(issn ? { issn } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    ...(doi ? { doi } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(pmid ? { pmid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(openAlexId ? { openAlexId } : {}),
    ...(url ? { url } : {}),
    ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
    isOpenAccess,
    ...(isPreprint ? { isPreprint: true } : {}),
    ...(isRetracted ? { isRetracted: true } : {}),
    ...(editorialAlerts.length > 0 ? { editorialAlerts } : {}),
    ...(inlineVenueParsed ? { venueMetrics: inlineVenueParsed.metrics } : {}),
    ...(referencedOpenAlexIds.length > 0 ? { referencedOpenAlexIds } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(abstract ? { abstract } : {}),
    fullTextSnippets: [],
    matchedSources: ["openalex"],
    matchedQueries: matchedQuery ? [matchedQuery] : [],
    relevanceScore: 0,
  };
}

export function parseOpenAlexWorksPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  if (!root) return [];
  const rawList = Array.isArray(root.results)
    ? root.results
    : root.id || root.display_name || root.title
      ? [root]
      : [];
  const items: PublicLookupPaperItem[] = [];
  for (const rawWork of rawList) {
    const parsed = parseSingleOpenAlexWork(rawWork, matchedQuery);
    if (parsed) items.push(parsed);
  }
  return items;
}

function parseSingleCrossrefWork(
  rawItem: unknown,
  matchedQuery: string,
): PublicLookupPaperItem | undefined {
  const item = asRecord(rawItem);
  if (!item) return undefined;

  const rawTitles = Array.isArray(item.title) ? item.title : [];
  const title = stripJatsAndHtmlMarkup(rawTitles[0]);
  const doi = cleanDisplayDoi(typeof item.DOI === "string" ? item.DOI : undefined) || undefined;
  if (!title && !doi) return undefined;

  const authors: string[] = [];
  const seenAuthors = new Set<string>();
  const rawAuthors = Array.isArray(item.author) ? item.author : [];
  for (const entry of rawAuthors) {
    const a = asRecord(entry);
    if (!a) continue;
    const given = typeof a.given === "string" ? a.given.trim() : "";
    const family = typeof a.family === "string" ? a.family.trim() : "";
    const combined = [given, family].filter(Boolean).join(" ") || (typeof a.name === "string" ? a.name.trim() : "");
    const cleanName = stripJatsAndHtmlMarkup(combined);
    if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
      seenAuthors.add(cleanName.toLowerCase());
      authors.push(cleanName);
    }
  }

  const containers = Array.isArray(item["container-title"]) ? item["container-title"] : [];
  const journal = stripJatsAndHtmlMarkup(containers[0]) || undefined;
  const rawIssns = Array.isArray(item.ISSN) ? item.ISSN : [];
  const issn = rawIssns
    .map((val) => normalizeIssnValue(val))
    .find((val): val is string => Boolean(val));

  const extractCrossrefDateIso = (field: unknown): string | undefined => {
    const obj = asRecord(field);
    if (!obj) return undefined;
    if (typeof obj["date-time"] === "string" && /^\d{4}-\d{2}-\d{2}/.test(obj["date-time"])) {
      return obj["date-time"].slice(0, 10);
    }
    const parts = Array.isArray(obj["date-parts"]) ? obj["date-parts"] : undefined;
    const firstPart = Array.isArray(parts?.[0]) ? parts[0] : undefined;
    const y = parseValidYear(firstPart?.[0]);
    if (!y) return undefined;
    const m = typeof firstPart?.[1] === "number" && firstPart[1] >= 1 && firstPart[1] <= 12
      ? String(Math.trunc(firstPart[1])).padStart(2, "0")
      : undefined;
    const d = typeof firstPart?.[2] === "number" && firstPart[2] >= 1 && firstPart[2] <= 31
      ? String(Math.trunc(firstPart[2])).padStart(2, "0")
      : undefined;
    return m && d ? `${y}-${m}-${d}` : m ? `${y}-${m}` : String(y);
  };

  let isRetracted = false;
  const rawAlerts: PublicEditorialAlert[] = [];
  const updateRecords = [
    ...(Array.isArray(item["update-to"]) ? item["update-to"] : []),
    ...(Array.isArray(item["updated-by"]) ? item["updated-by"] : []),
  ];
  for (const rawUpd of updateRecords) {
    const upd = asRecord(rawUpd);
    if (!upd) continue;
    const rawType = (typeof upd.type === "string" ? upd.type : "")
      .trim()
      .toLowerCase()
      .replace(/_/g, "-");
    if (!rawType) continue;
    const updatedDoi = cleanDisplayDoi(typeof upd.DOI === "string" ? upd.DOI : undefined) || undefined;
    const updatedAt = extractCrossrefDateIso(upd.updated);
    if (rawType === "retraction" || rawType.includes("retract")) {
      isRetracted = true;
      rawAlerts.push({
        kind: "retracted",
        label: "Crossref 标记已撤稿",
        source: "crossref",
        ...(updatedDoi ? { updatedDoi } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      });
    } else if (rawType === "withdrawal" || rawType.includes("withdraw")) {
      isRetracted = true;
      rawAlerts.push({
        kind: "withdrawn",
        label: "Crossref 标记已撤回",
        source: "crossref",
        ...(updatedDoi ? { updatedDoi } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      });
    } else if (
      rawType === "correction" ||
      rawType === "erratum" ||
      rawType === "corrigendum"
    ) {
      rawAlerts.push({
        kind: "erratum",
        label: "Crossref 勘误/更正声明",
        source: "crossref",
        ...(updatedDoi ? { updatedDoi } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      });
    } else if (rawType === "expression-of-concern" || rawType.includes("concern")) {
      rawAlerts.push({
        kind: "concern",
        label: "Crossref 学术关注声明",
        source: "crossref",
        ...(updatedDoi ? { updatedDoi } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      });
    }
  }

  const relation = asRecord(item.relation);
  const retractedByRaw = relation?.["is-retracted-by"];
  const retractedByList = Array.isArray(retractedByRaw)
    ? retractedByRaw
    : retractedByRaw
      ? [retractedByRaw]
      : [];
  for (const relEntry of retractedByList) {
    const relObj = asRecord(relEntry);
    if (!relObj) continue;
    const updatedDoi =
      cleanDisplayDoi(typeof relObj.id === "string" ? relObj.id : undefined) || undefined;
    isRetracted = true;
    rawAlerts.push({
      kind: "retracted",
      label: "Crossref 标记已撤稿",
      source: "crossref",
      ...(updatedDoi ? { updatedDoi } : {}),
    });
  }

  const displayTitle = title || doi || "Untitled";
  const titleAlert = detectTitleRetractionAlert(displayTitle, "crossref");
  if (titleAlert) {
    isRetracted = true;
    if (!rawAlerts.some((a) => a.kind === "retracted")) {
      rawAlerts.push(titleAlert);
    }
  }
  const editorialAlerts = mergeEditorialAlerts(undefined, rawAlerts);

  const extractCrossrefYear = (field: unknown): number | undefined => {
    const obj = asRecord(field);
    const parts = Array.isArray(obj?.["date-parts"]) ? obj["date-parts"] : undefined;
    const firstPart = Array.isArray(parts?.[0]) ? parts[0] : undefined;
    return parseValidYear(firstPart?.[0]);
  };
  const year =
    extractCrossrefYear(item.issued) ??
    extractCrossrefYear(item["published-print"]) ??
    extractCrossrefYear(item["published-online"]);

  const volume = typeof item.volume === "string" && item.volume.trim() ? item.volume.trim() : undefined;
  const issue = typeof item.issue === "string" && item.issue.trim() ? item.issue.trim() : undefined;
  const pages = typeof item.page === "string" && item.page.trim() ? item.page.trim() : undefined;
  const citationCount = parseNonNegativeInt(item["is-referenced-by-count"]);
  const abstract = stripJatsAndHtmlMarkup(item.abstract) || undefined;

  const licenses = Array.isArray(item.license) ? item.license : [];
  const hasOpenLicense = licenses.some((lic) => {
    const licObj = asRecord(lic);
    const licUrl = typeof licObj?.URL === "string" ? licObj.URL.trim().toLowerCase() : "";
    return (
      licUrl.includes("creativecommons.org") ||
      licUrl.includes("arxiv.org/licenses") ||
      licUrl.includes("opensource.org/licenses") ||
      licUrl.includes("spdx.org/licenses/cc") ||
      /(?:^|[/_-])open[-_]?access(?:$|[/_.-])/i.test(licUrl) ||
      /authorchoice[_-]?(?:cc|oa)/i.test(licUrl)
    );
  });
  const hasExplicitClosedLicense = licenses.length > 0 && !hasOpenLicense;

  const doiArxivId = arxivIdFromDoi(doi);
  const rawLinks = Array.isArray(item.link) ? item.link : [];
  const rankedPdfLinks: Array<{ url: string; score: number; order: number }> = [];
  let linkArxivId: string | undefined;

  rawLinks.forEach((rawLink, order) => {
    const linkObj = asRecord(rawLink);
    if (!linkObj) return;
    const candidate = cleanHttpsUrl(linkObj.URL);
    if (!candidate) return;
    if (!linkArxivId) {
      linkArxivId = extractArxivIdFromUrl(candidate);
    }
    const contentType =
      typeof linkObj["content-type"] === "string"
        ? linkObj["content-type"].trim().toLowerCase()
        : "";
    if (
      /^(?:text\/(?:xml|html|plain|csv)|application\/(?:xml|json|xhtml\+xml))\b/.test(contentType)
    ) {
      return;
    }
    const isExplicitPdfType =
      contentType === "application/pdf" || contentType.startsWith("application/pdf;");
    const hasDotPdfPath = /\.pdf(?:$|[?#])/i.test(candidate);
    const hasPdfUrlHint = Boolean(isLikelyHttpsPdfUrl(candidate));
    if (!isExplicitPdfType && !hasPdfUrlHint) {
      return;
    }

    const intendedApp =
      typeof linkObj["intended-application"] === "string"
        ? linkObj["intended-application"].trim().toLowerCase()
        : "";
    const contentVersion =
      typeof linkObj["content-version"] === "string"
        ? linkObj["content-version"].trim().toLowerCase()
        : "";

    const isOaHost = isTrustedOpenAccessPdfHostOrPath(candidate);
    const isGatedTdm = isGatedPublisherTdmUrl(candidate);
    const isCrawlerOnlyApp =
      intendedApp === "similarity-checking" || intendedApp === "text-mining";
    const isVorOrAm =
      intendedApp === "vor" ||
      intendedApp === "am" ||
      contentVersion === "vor" ||
      contentVersion === "am";

    if (isGatedTdm && !hasOpenLicense) return;

    const allowAsOpenAccessPdf =
      isOaHost ||
      hasOpenLicense ||
      Boolean(doiArxivId) ||
      item.type === "posted-content" ||
      (!hasExplicitClosedLicense && (!isCrawlerOnlyApp || isVorOrAm));
    if (!allowAsOpenAccessPdf) return;

    let score = 0;
    if (isOaHost) score += 6;
    if (isExplicitPdfType) score += 8;
    if (hasDotPdfPath) score += 5;
    else if (hasPdfUrlHint) score += 3;
    if (contentVersion === "vor" || intendedApp === "vor") score += 3;
    else if (contentVersion === "am" || intendedApp === "am") score += 2;
    if (isCrawlerOnlyApp) score += 1;
    if (isGatedTdm) score -= 5;

    rankedPdfLinks.push({ url: candidate, score, order });
  });

  rankedPdfLinks.sort((a, b) => b.score - a.score || a.order - b.order);
  const arxivId = normalizeArxivIdValue(doiArxivId ?? linkArxivId);
  const pdfLinkUrl =
    rankedPdfLinks[0]?.url ?? (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined);
  const isPreprint = item.type === "posted-content" || Boolean(arxivId);
  const isOpenAccess = Boolean(hasOpenLicense || pdfLinkUrl || arxivId);
  const url = doi ? `https://doi.org/${doi}` : cleanHttpsUrl(item.URL);

  return {
    id: doi ? `doi:${normalizeDoi(doi)}` : `crossref:${randomUUID()}`,
    title: displayTitle,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(journal ? { journal } : {}),
    ...(issn ? { issn } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    ...(doi ? { doi } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(url ? { url } : {}),
    ...(pdfLinkUrl ? { openAccessPdfUrl: pdfLinkUrl } : {}),
    isOpenAccess,
    ...(isPreprint ? { isPreprint: true } : {}),
    ...(isRetracted ? { isRetracted: true } : {}),
    ...(editorialAlerts.length > 0 ? { editorialAlerts } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(abstract ? { abstract } : {}),
    fullTextSnippets: [],
    matchedSources: ["crossref"],
    matchedQueries: matchedQuery ? [matchedQuery] : [],
    relevanceScore: 0,
  };
}

export function parseCrossrefWorksPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  const message = asRecord(root?.message) ?? root;
  if (!message) return [];
  const rawList = Array.isArray(message.items)
    ? message.items
    : message.DOI || message.title
      ? [message]
      : [];
  const items: PublicLookupPaperItem[] = [];
  for (const rawItem of rawList) {
    const parsed = parseSingleCrossrefWork(rawItem, matchedQuery);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function parseEuropePmcSearchPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  const resultList = asRecord(root?.resultList);
  const results = Array.isArray(resultList?.result) ? resultList.result : [];
  const items: PublicLookupPaperItem[] = [];

  for (const rawEntry of results) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const title = stripJatsAndHtmlMarkup(entry.title).replace(/\.$/, "").trim();
    if (!title) continue;

    const doi = cleanDisplayDoi(typeof entry.doi === "string" ? entry.doi : undefined) || undefined;
    const pmcid = normalizePmcidValue(entry.pmcid);
    const pmid = normalizePmidValue(entry.pmid);
    const year = parseValidYear(entry.pubYear);
    const citationCount = parseNonNegativeInt(entry.citedByCount);
    const abstract = stripJatsAndHtmlMarkup(entry.abstractText) || undefined;

    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const authorListObj = asRecord(entry.authorList);
    const rawAuthors = Array.isArray(authorListObj?.author) ? authorListObj.author : [];
    for (const rawAuthor of rawAuthors) {
      const a = asRecord(rawAuthor);
      if (!a) continue;
      const fullName =
        (typeof a.fullName === "string" && a.fullName.trim()) ||
        [
          typeof a.firstName === "string" ? a.firstName.trim() : "",
          typeof a.lastName === "string" ? a.lastName.trim() : "",
        ]
          .filter(Boolean)
          .join(" ");
      const cleanName = stripJatsAndHtmlMarkup(fullName);
      if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
        seenAuthors.add(cleanName.toLowerCase());
        authors.push(cleanName);
      }
    }
    if (authors.length === 0 && typeof entry.authorString === "string") {
      for (const piece of entry.authorString.split(",")) {
        const cleanName = stripJatsAndHtmlMarkup(piece).replace(/\.$/, "").trim();
        if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
          seenAuthors.add(cleanName.toLowerCase());
          authors.push(cleanName);
        }
      }
    }

    const journalInfo = asRecord(entry.journalInfo);
    const journalObj = asRecord(journalInfo?.journal);
    const journal =
      stripJatsAndHtmlMarkup(journalObj?.title ?? entry.journalTitle ?? entry.bookOrReportDetails) ||
      undefined;
    const issn =
      normalizeIssnValue(journalObj?.issn) ??
      normalizeIssnValue(journalObj?.essn) ??
      normalizeIssnValue(entry.journalIssn);
    const volume =
      typeof journalInfo?.volume === "string" && journalInfo.volume.trim()
        ? journalInfo.volume.trim()
        : typeof entry.journalVolume === "string" && entry.journalVolume.trim()
          ? entry.journalVolume.trim()
          : undefined;
    const issue =
      typeof journalInfo?.issue === "string" && journalInfo.issue.trim()
        ? journalInfo.issue.trim()
        : typeof entry.issue === "string" && entry.issue.trim()
          ? entry.issue.trim()
          : undefined;
    const pages =
      typeof entry.pageInfo === "string" && entry.pageInfo.trim()
        ? entry.pageInfo.trim()
        : undefined;

    let oaPdfUrl: string | undefined;
    let hasOaFullTextEntry = false;
    const fullTextUrlList = asRecord(entry.fullTextUrlList);
    const rawUrls = Array.isArray(fullTextUrlList?.fullTextUrl) ? fullTextUrlList.fullTextUrl : [];
    for (const rawUrlEntry of rawUrls) {
      const u = asRecord(rawUrlEntry);
      if (!u) continue;
      const docStyle = typeof u.documentStyle === "string" ? u.documentStyle.toLowerCase() : "";
      const availCode = typeof u.availabilityCode === "string" ? u.availabilityCode.toUpperCase() : "";
      const avail = typeof u.availability === "string" ? u.availability.toLowerCase() : "";
      const isOaLink =
        availCode === "OA" || availCode === "F" || avail.includes("open access") || avail.includes("free");
      const candidateUrl = cleanHttpsUrl(u.url);
      if (docStyle === "pdf" && candidateUrl && (isOaLink || entry.isOpenAccess === "Y")) {
        oaPdfUrl = candidateUrl;
        hasOaFullTextEntry = true;
        break;
      }
    }

    const isOpenAccess = entry.isOpenAccess === "Y" || hasOaFullTextEntry;
    if (!oaPdfUrl && isOpenAccess && pmcid) {
      oaPdfUrl = `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`;
    }

    const isPreprint = entry.pubType === "preprint" || entry.source === "PPR";
    const url = doi
      ? `https://doi.org/${doi}`
      : pmcid
        ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
        : pmid
          ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          : undefined;

    const titleAlert = detectTitleRetractionAlert(title, "europepmc");
    items.push({
      id: doi
        ? `doi:${normalizeDoi(doi)}`
        : pmcid
          ? `pmcid:${pmcid}`
          : `europepmc:${String(entry.id ?? randomUUID())}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(issn ? { issn } : {}),
      ...(volume ? { volume } : {}),
      ...(issue ? { issue } : {}),
      ...(pages ? { pages } : {}),
      ...(doi ? { doi } : {}),
      ...(pmcid ? { pmcid } : {}),
      ...(pmid ? { pmid } : {}),
      ...(url ? { url } : {}),
      ...(oaPdfUrl ? { openAccessPdfUrl: oaPdfUrl } : {}),
      isOpenAccess,
      ...(isPreprint ? { isPreprint: true } : {}),
      ...(titleAlert ? { isRetracted: true, editorialAlerts: [titleAlert] } : {}),
      ...(citationCount !== undefined ? { citationCount } : {}),
      ...(abstract ? { abstract } : {}),
      fullTextSnippets: [],
      matchedSources: ["europepmc"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

/**
 * Extracts high-signal ASCII scientific tokens (chemical formulas, supported catalysts
 * such as `Au-Pd/TiO2`, `Ru1/CeO2`, `Pd(OAc)2`, `C2+`, `CO2RR`, acronyms, and English keywords)
 * from pure-English or mixed CJK + chemical formula queries after NFKC normalization and CJK stripping.
 */
export function extractAsciiScientificTokens(query: string): string[] {
  if (typeof query !== "string" || !query.trim()) return [];
  const normalized = query
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]+/gu,
      " ",
    );

  const rawChunks = normalized.split(/[\s,;:|"'`<>!?]+/);
  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const chunk of rawChunks) {
    if (!chunk) continue;
    let cleaned = chunk
      .replace(/^[^A-Za-z0-9([\]]+/, "")
      .replace(/[^A-Za-z0-9+)\]+-]+$/, "");
    while (
      (cleaned.startsWith("(") && cleaned.endsWith(")") && !cleaned.slice(1, -1).includes("(")) ||
      (cleaned.startsWith("[") && cleaned.endsWith("]") && !cleaned.slice(1, -1).includes("["))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    if (cleaned.startsWith("(") && !cleaned.includes(")")) {
      cleaned = cleaned.slice(1);
    }
    if (cleaned.endsWith(")") && !cleaned.includes("(")) {
      cleaned = cleaned.slice(0, -1);
    }
    cleaned = cleaned.replace(/^[+-]+/, "").replace(/\/+$/, "");
    if (!/\d-$/.test(cleaned)) {
      cleaned = cleaned.replace(/-+$/, "");
    }

    if (
      cleaned.length < 2 ||
      cleaned.length > 48 ||
      !/[A-Za-z]/.test(cleaned) ||
      !/^[A-Za-z0-9][A-Za-z0-9+\-/@()[\],.]*$/.test(cleaned)
    ) {
      continue;
    }

    const lower = cleaned.toLowerCase();
    if (STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    tokens.push(cleaned);
  }

  return tokens;
}

function tokenizeQueryKeywords(queries: readonly string[]): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const query of queries) {
    const normalized = query
      .normalize("NFKC")
      .toLowerCase()
      .replace(/([\u2e80-\u9fff\uf900-\ufaff])([a-z0-9])/gu, "$1 $2")
      .replace(/([a-z0-9])([\u2e80-\u9fff\uf900-\ufaff])/gu, "$1 $2");
    for (const part of normalized.split(/[^\p{L}\p{N}-]+/u)) {
      const cleaned = part.replace(/^-+|-+$/g, "");
      if (cleaned.length < 2 || STOPWORDS.has(cleaned)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        tokens.push(cleaned);
      }
    }
  }
  return tokens;
}

function classifySectionBucket(section: string): "methods" | "results" | "discussion" | "other" {
  const lower = section.toLowerCase();
  if (
    /\b(method|methodology|experimental|materials|synthesis|preparation|procedure|characterization|computational)\b/.test(
      lower,
    )
  ) {
    return "methods";
  }
  if (/\b(result|finding|performance|activity|catalytic|evaluation|benchmark)\b/.test(lower)) {
    return "results";
  }
  if (/\b(discussion|mechanism|conclusion|outlook|implication)\b/.test(lower)) {
    return "discussion";
  }
  return "other";
}

function cleanJatsBodyParagraph(rawParagraphXml: string): string {
  // Remove inline bibliographic superscript citation numbers so prose reads cleanly
  const withoutBibRefs = rawParagraphXml
    .replace(
      /<(?:jats:)?sup(?:\s[^>]*)?>(?:\s|[,;–\-()[\]]|<xref\b[^>]*ref-type\s*=\s*["'](?:bibr|fn)["'][^>]*>[\s\S]*?<\/xref\s*>)*?<xref\b[^>]*ref-type\s*=\s*["'](?:bibr|fn)["'][^>]*>[\s\S]*?<\/xref\s*>(?:\s|[,;–\-()[\]]|<xref\b[^>]*ref-type\s*=\s*["'](?:bibr|fn)["'][^>]*>[\s\S]*?<\/xref\s*>)*<\/(?:jats:)?sup\s*>/gi,
      "",
    )
    .replace(/<xref\b[^>]*ref-type\s*=\s*["'](?:bibr|fn)["'][^>]*>[\s\S]*?<\/xref\s*>/gi, "")
    .replace(/<(?:table-wrap|fig|disp-formula|supplementary-material)\b[\s\S]*?<\/(?:table-wrap|fig|disp-formula|supplementary-material)\s*>/gi, " ");
  const text = stripJatsAndHtmlMarkup(withoutBibRefs)
    .replace(/\[\s*[,;–-]?\s*\]/g, "")
    .replace(/\(\s*[,;–-]?\s*\)/g, "")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= 540) return text;
  const slice = text.slice(0, 530);
  const lastPeriod = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("。"));
  if (lastPeriod >= 240) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace >= 200 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

/**
 * Deterministically extracts 2–3 high-value body-text `<sec>` paragraphs from Europe PMC
 * JATS `fullTextXML` matching query keywords or key scientific sections (Methods / Results / Discussion).
 */
export function extractEuropePmcJatsSnippets(
  xml: string,
  query: string,
  maxSnippets = 3,
): PublicFullTextSnippet[] {
  if (typeof xml !== "string" || !xml.trim()) return [];

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(xml);
  const rawBody = bodyMatch
    ? bodyMatch[1]
    : xml
        .replace(/<front\b[\s\S]*?<\/front\s*>/gi, " ")
        .replace(/<back\b[\s\S]*?<\/back\s*>/gi, " ")
        .replace(/<floats-group\b[\s\S]*?<\/floats-group\s*>/gi, " ");

  // Strip non-prose floats, tables, figure captions, and reference lists before scanning <sec>/<p>
  const cleanBody = rawBody
    .replace(/<table-wrap\b[\s\S]*?<\/table-wrap\s*>/gi, " ")
    .replace(/<fig\b[\s\S]*?<\/fig\s*>/gi, " ")
    .replace(/<fig-group\b[\s\S]*?<\/fig-group\s*>/gi, " ")
    .replace(/<supplementary-material\b[\s\S]*?<\/supplementary-material\s*>/gi, " ")
    .replace(/<ref-list\b[\s\S]*?<\/ref-list\s*>/gi, " ")
    .replace(/<ack\b[\s\S]*?<\/ack\s*>/gi, " ")
    .replace(/<fn-group\b[\s\S]*?<\/fn-group\s*>/gi, " ");

  const secStack: Array<{ title: string; hasExplicitTitle: boolean }> = [];
  const candidates: Array<{
    section: string;
    bucket: "methods" | "results" | "discussion" | "other";
    text: string;
    score: number;
    order: number;
  }> = [];

  const keywords = tokenizeQueryKeywords([query]);
  const tokenRegex =
    /<sec\b([^>]*)>|<\/sec\s*>|<title\b[^>]*>([\s\S]*?)<\/title\s*>|<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi;

  let match: RegExpExecArray | null;
  let order = 0;
  const seenTextKeys = new Set<string>();

  while ((match = tokenRegex.exec(cleanBody)) !== null) {
    const fullToken = match[0];
    if (/^<sec\b/i.test(fullToken)) {
      const attrs = match[1] ?? "";
      const secTypeRaw = /\bsec-type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim() ?? "";
      const fallbackLabel = secTypeRaw
        ? secTypeRaw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
        : "";
      secStack.push({ title: fallbackLabel, hasExplicitTitle: false });
      continue;
    }

    if (/^<\/sec/i.test(fullToken)) {
      if (secStack.length > 0) secStack.pop();
      continue;
    }

    if (match[2] !== undefined) {
      const titleText = stripJatsAndHtmlMarkup(match[2]);
      if (secStack.length > 0 && !secStack[secStack.length - 1].hasExplicitTitle && titleText) {
        secStack[secStack.length - 1] = { title: titleText, hasExplicitTitle: true };
      }
      continue;
    }

    if (match[3] !== undefined) {
      const paragraphText = cleanJatsBodyParagraph(match[3]);
      if (paragraphText.length < 40) continue;

      const sectionTitles = secStack.map((s) => s.title).filter(Boolean);
      const section = sectionTitles.join(" / ") || "Body";
      if (
        /\b(competing interests?|conflict of interest|author contributions?|data availability|ethics declarations?|funding|acknowledg)/i.test(
          section,
        )
      ) {
        continue;
      }

      const dedupKey = paragraphText.slice(0, 120).toLowerCase();
      if (seenTextKeys.has(dedupKey)) continue;
      seenTextKeys.add(dedupKey);

      const lowerText = paragraphText.normalize("NFKC").toLowerCase();
      const lowerSec = section.normalize("NFKC").toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (lowerText.includes(kw)) score += 4;
        if (lowerSec.includes(kw)) score += 2;
      }

      const bucket = classifySectionBucket(section);
      if (bucket === "methods") score += 3.5;
      else if (bucket === "results") score += 3.5;
      else if (bucket === "discussion") score += 2.5;
      else score += 0.5;

      if (
        /\b\d+(?:\.\d+)?\s*(?:%|°C|K|mmol|mol|mg|g|mL|h|min|s|eV|nm|μm|M|bar|MPa|kcal)\b/i.test(
          paragraphText,
        )
      ) {
        score += 1.5;
      }

      candidates.push({
        section,
        bucket,
        text: paragraphText,
        score,
        order: order++,
      });
    }
  }

  if (candidates.length === 0) return [];

  candidates.sort((a, b) => b.score - a.score || a.order - b.order);

  const limit = Math.min(Math.max(maxSnippets, 1), 3);
  const chosen: typeof candidates = [];
  const usedBuckets = new Set<string>();

  // First pass: favor section diversity among high-scoring sections (Methods + Results + Discussion)
  for (const cand of candidates) {
    if (chosen.length >= limit) break;
    if (cand.bucket !== "other" && !usedBuckets.has(cand.bucket)) {
      usedBuckets.add(cand.bucket);
      chosen.push(cand);
    }
  }
  // Second pass: fill up to `limit` with remaining top-scored paragraphs
  for (const cand of candidates) {
    if (chosen.length >= limit) break;
    if (!chosen.includes(cand)) {
      chosen.push(cand);
    }
  }

  chosen.sort((a, b) => a.order - b.order);
  return chosen.map((item) => ({
    section: item.section,
    text: item.text,
    source: "europepmc-xml",
  }));
}

export async function fetchEuropePmcFullTextSnippets(
  pmcidValue: string,
  query: string,
  fetchImpl: typeof fetch = fetch,
  callerSignal?: AbortSignal,
): Promise<PublicFullTextSnippet[]> {
  const pmcid = normalizePmcidValue(pmcidValue);
  if (!pmcid) return [];
  const endpoint = `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`;
  const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, endpoint, {
    accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
    timeoutMs: FULLTEXT_XML_TIMEOUT_MS,
    maxBytes: MAX_FULLTEXT_XML_BYTES,
    callerSignal,
    allowedRedirectHosts: ["www.ebi.ac.uk"],
  });
  if (status === 404 || !bodyText.trim()) return [];
  return extractEuropePmcJatsSnippets(bodyText, query, 3);
}

/**
 * Deterministically parses arXiv Atom XML `<entry>` blocks.
 */
export function parseArxivAtomXml(
  xml: string,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const items: PublicLookupPaperItem[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi;

  let entryMatch: RegExpExecArray | null;
  while ((entryMatch = entryRegex.exec(xml)) !== null) {
    const block = entryMatch[1] ?? "";
    const idTag = /<id\b[^>]*>([\s\S]*?)<\/id\s*>/i.exec(block)?.[1]?.trim() ?? "";
    const arxivMatch = ARXIV_ID_EXTRACT_PATTERN.exec(idTag);
    const arxivId = arxivMatch ? arxivMatch[1] : normalizeArxivIdValue(idTag);
    if (!arxivId) continue;

    const baseId = arxivId.replace(/v\d+$/i, "");
    const canonicalArxivDoi = `10.48550/arxiv.${baseId}`;

    const rawJournalDoi = /<arxiv:doi\b[^>]*>([\s\S]*?)<\/arxiv:doi\s*>/i.exec(block)?.[1];
    const journalDoi = cleanDisplayDoi(rawJournalDoi ? decodeXmlAndHtmlEntities(rawJournalDoi) : undefined);
    const doi = journalDoi || canonicalArxivDoi;

    const rawTitle = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(block)?.[1] ?? "";
    const title = stripJatsAndHtmlMarkup(rawTitle);
    if (!title) continue;

    const rawSummary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(block)?.[1] ?? "";
    const abstract = stripJatsAndHtmlMarkup(rawSummary) || undefined;

    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const authorRegex = /<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name\s*>[\s\S]*?<\/author\s*>/gi;
    let authMatch: RegExpExecArray | null;
    while ((authMatch = authorRegex.exec(block)) !== null) {
      const cleanName = stripJatsAndHtmlMarkup(authMatch[1]);
      if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
        seenAuthors.add(cleanName.toLowerCase());
        authors.push(cleanName);
      }
    }

    const rawPublished = /<published\b[^>]*>([\s\S]*?)<\/published\s*>/i.exec(block)?.[1] ?? "";
    const year = parseValidYear(rawPublished);

    const rawJournalRef = /<arxiv:journal_ref\b[^>]*>([\s\S]*?)<\/arxiv:journal_ref\s*>/i.exec(block)?.[1];
    const journal = stripJatsAndHtmlMarkup(rawJournalRef) || "arXiv";

    const openAccessPdfUrl = `https://arxiv.org/pdf/${arxivId}`;
    const url = `https://arxiv.org/abs/${arxivId}`;
    const titleAlert = detectTitleRetractionAlert(title, "arxiv");

    items.push({
      id: `arxiv:${baseId.toLowerCase()}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      journal,
      doi,
      arxivId,
      url,
      openAccessPdfUrl,
      isOpenAccess: true,
      isPreprint: true,
      ...(titleAlert ? { isRetracted: true, editorialAlerts: [titleAlert] } : {}),
      ...(abstract ? { abstract } : {}),
      fullTextSnippets: [],
      matchedSources: ["arxiv"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

export function parseSemanticScholarSearchPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  if (!root) return [];
  const rawList = Array.isArray(root.data)
    ? root.data
    : root.paperId || root.title
      ? [root]
      : [];
  const items: PublicLookupPaperItem[] = [];

  for (const rawEntry of rawList) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const title = stripJatsAndHtmlMarkup(entry.title);
    if (!title) continue;

    const extIds = asRecord(entry.externalIds);
    const doi =
      cleanDisplayDoi(typeof extIds?.DOI === "string" ? extIds.DOI : undefined) || undefined;
    const arxivId = normalizeArxivIdValue(extIds?.ArXiv);
    const pmcid = normalizePmcidValue(extIds?.PubMedCentral);
    const pmid = normalizePmidValue(extIds?.PubMed);

    const effectiveDoi = doi ?? (arxivId ? `10.48550/arxiv.${arxivId.replace(/v\d+$/i, "")}` : undefined);

    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const rawAuthors = Array.isArray(entry.authors) ? entry.authors : [];
    for (const rawAuthor of rawAuthors) {
      const a = asRecord(rawAuthor);
      const name = stripJatsAndHtmlMarkup(a?.name);
      if (name && !seenAuthors.has(name.toLowerCase())) {
        seenAuthors.add(name.toLowerCase());
        authors.push(name);
      }
    }

    const year = parseValidYear(entry.year);
    const journal = stripJatsAndHtmlMarkup(entry.venue) || undefined;
    const citationCount = parseNonNegativeInt(entry.citationCount);
    const abstract = stripJatsAndHtmlMarkup(entry.abstract) || undefined;

    const oaPdfObj = asRecord(entry.openAccessPdf);
    const openAccessPdfUrl =
      cleanHttpsUrl(oaPdfObj?.url) ??
      (arxivId ? `https://arxiv.org/pdf/${arxivId}` : undefined);
    const isOpenAccess = Boolean(entry.isOpenAccess || openAccessPdfUrl || arxivId);
    const isPreprint =
      Boolean(arxivId && !doi) ||
      Boolean(journal && /^(?:arxiv|biorxiv|medrxiv|chemrxiv)\b/i.test(journal));

    const paperId = typeof entry.paperId === "string" ? entry.paperId.trim() : "";
    const url = effectiveDoi
      ? `https://doi.org/${effectiveDoi}`
      : arxivId
        ? `https://arxiv.org/abs/${arxivId}`
        : paperId
          ? `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`
          : undefined;

    const titleAlert = detectTitleRetractionAlert(title, "semanticscholar");
    items.push({
      id: effectiveDoi
        ? `doi:${normalizeDoi(effectiveDoi)}`
        : paperId
          ? `s2:${paperId}`
          : `s2:${randomUUID()}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(effectiveDoi ? { doi: effectiveDoi } : {}),
      ...(pmcid ? { pmcid } : {}),
      ...(pmid ? { pmid } : {}),
      ...(arxivId ? { arxivId } : {}),
      ...(url ? { url } : {}),
      ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
      isOpenAccess,
      ...(isPreprint ? { isPreprint: true } : {}),
      ...(titleAlert ? { isRetracted: true, editorialAlerts: [titleAlert] } : {}),
      ...(citationCount !== undefined ? { citationCount } : {}),
      ...(abstract ? { abstract } : {}),
      fullTextSnippets: [],
      matchedSources: ["semanticscholar"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

/**
 * Deterministically parses NCBI PubMed `efetch.fcgi?db=pubmed&retmode=xml` `<PubmedArticle>` records,
 * including structured `<AbstractText Label="METHODS|RESULTS|...">` snippets, `<ArticleIdList>`,
 * `<JournalIssue>`, `<ISSN>`, `<MedlinePgn>`, PMCID OA PDF links, and retraction notices.
 */
export function parsePubmedEfetchXml(
  xml: string,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const items: PublicLookupPaperItem[] = [];
  const articleRegex = /<PubmedArticle\b[^>]*>([\s\S]*?)<\/PubmedArticle\s*>/gi;

  let articleMatch: RegExpExecArray | null;
  while ((articleMatch = articleRegex.exec(xml)) !== null) {
    const pubmedBlock = articleMatch[1] ?? "";
    const medlineBlock =
      /<MedlineCitation\b[^>]*>([\s\S]*?)<\/MedlineCitation\s*>/i.exec(pubmedBlock)?.[1] ??
      pubmedBlock;
    const articleInner =
      /<Article\b[^>]*>([\s\S]*?)<\/Article\s*>/i.exec(medlineBlock)?.[1] ?? medlineBlock;
    const rawPubmedData =
      /<PubmedData\b[^>]*>([\s\S]*?)<\/PubmedData\s*>/i.exec(pubmedBlock)?.[1] ?? "";
    // Strip <ReferenceList> so its child <ArticleIdList> nodes never shadow the article's own IDs
    const pubmedData = rawPubmedData.replace(
      /<ReferenceList\b[\s\S]*?<\/ReferenceList\s*>/gi,
      " ",
    );

    const rawTitle =
      /<ArticleTitle\b[^>]*>([\s\S]*?)<\/ArticleTitle\s*>/i.exec(articleInner)?.[1] ?? "";
    const title = stripJatsAndHtmlMarkup(rawTitle).replace(/\.$/, "").trim();

    // Extract ArticleIdList (doi, pmc, pubmed) + MedlineCitation / ELocationID fallbacks
    let doi: string | undefined;
    let pmcid: string | undefined;
    let pmid: string | undefined = normalizePmidValue(
      /<PMID\b[^>]*>([\s\S]*?)<\/PMID\s*>/i.exec(medlineBlock)?.[1],
    );

    const idListBlock =
      /<ArticleIdList\b[^>]*>([\s\S]*?)<\/ArticleIdList\s*>/i.exec(pubmedData)?.[1] ?? "";
    const idTagRegex =
      /<ArticleId\b[^>]*\bIdType\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/ArticleId\s*>/gi;
    let idMatch: RegExpExecArray | null;
    while ((idMatch = idTagRegex.exec(idListBlock)) !== null) {
      const idType = (idMatch[1] ?? "").trim().toLowerCase();
      const idVal = decodeXmlAndHtmlEntities(idMatch[2] ?? "").trim();
      if (!idVal) continue;
      if (idType === "doi" && !doi) {
        doi = cleanDisplayDoi(idVal) || undefined;
      } else if ((idType === "pmc" || idType === "pmcid") && !pmcid) {
        pmcid = normalizePmcidValue(idVal);
      } else if (idType === "pubmed" && !pmid) {
        pmid = normalizePmidValue(idVal);
      }
    }

    if (!doi) {
      const elocDoi =
        /<ELocationID\b[^>]*\bEIdType\s*=\s*["']doi["'][^>]*>([\s\S]*?)<\/ELocationID\s*>/i.exec(
          articleInner,
        )?.[1];
      if (elocDoi) {
        doi = cleanDisplayDoi(decodeXmlAndHtmlEntities(elocDoi)) || undefined;
      }
    }

    if (!title && !doi && !pmid) continue;

    // Abstract & labeled fullTextSnippets
    const abstractBlock =
      /<Abstract\b[^>]*>([\s\S]*?)<\/Abstract\s*>/i.exec(articleInner)?.[1] ?? "";
    const abstractParts: string[] = [];
    const fullTextSnippets: PublicFullTextSnippet[] = [];
    const absTextRegex = /<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText\s*>/gi;
    let absMatch: RegExpExecArray | null;
    while ((absMatch = absTextRegex.exec(abstractBlock)) !== null) {
      const attrs = absMatch[1] ?? "";
      const labelRaw =
        /\bLabel\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ??
        /\bNlmCategory\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
      const label = labelRaw ? stripJatsAndHtmlMarkup(labelRaw) : "";
      const sectionText = stripJatsAndHtmlMarkup(absMatch[2] ?? "");
      if (!sectionText) continue;
      if (label && label.toUpperCase() !== "UNASSIGNED") {
        abstractParts.push(`${label}: ${sectionText}`);
        fullTextSnippets.push({
          section: label,
          text: sectionText,
          source: "pubmed-abstract",
        });
      } else {
        abstractParts.push(sectionText);
      }
    }
    const abstract = abstractParts.join(" ").trim() || undefined;

    // Authors
    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const authorListBlock =
      /<AuthorList\b[^>]*>([\s\S]*?)<\/AuthorList\s*>/i.exec(articleInner)?.[1] ?? "";
    const authorRegex = /<Author\b[^>]*>([\s\S]*?)<\/Author\s*>/gi;
    let authMatch: RegExpExecArray | null;
    while ((authMatch = authorRegex.exec(authorListBlock)) !== null) {
      const aBlock = authMatch[1] ?? "";
      const lastName = stripJatsAndHtmlMarkup(
        /<LastName\b[^>]*>([\s\S]*?)<\/LastName\s*>/i.exec(aBlock)?.[1],
      );
      const foreName = stripJatsAndHtmlMarkup(
        /<(?:ForeName|FirstName)\b[^>]*>([\s\S]*?)<\/(?:ForeName|FirstName)\s*>/i.exec(aBlock)?.[1],
      );
      const initials = stripJatsAndHtmlMarkup(
        /<Initials\b[^>]*>([\s\S]*?)<\/Initials\s*>/i.exec(aBlock)?.[1],
      );
      const collective = stripJatsAndHtmlMarkup(
        /<CollectiveName\b[^>]*>([\s\S]*?)<\/CollectiveName\s*>/i.exec(aBlock)?.[1],
      );
      const fullName =
        [foreName || initials, lastName].filter(Boolean).join(" ").trim() || collective;
      if (fullName && !seenAuthors.has(fullName.toLowerCase())) {
        seenAuthors.add(fullName.toLowerCase());
        authors.push(fullName);
      }
    }

    // Journal, ISSN, JournalIssue (Volume, Issue, PubDate), MedlinePgn
    const journalBlock =
      /<Journal\b[^>]*>([\s\S]*?)<\/Journal\s*>/i.exec(articleInner)?.[1] ?? "";
    const journal =
      stripJatsAndHtmlMarkup(
        /<Title\b[^>]*>([\s\S]*?)<\/Title\s*>/i.exec(journalBlock)?.[1] ??
          /<ISOAbbreviation\b[^>]*>([\s\S]*?)<\/ISOAbbreviation\s*>/i.exec(journalBlock)?.[1],
      ) || undefined;
    const issn =
      normalizeIssnValue(/<ISSN\b[^>]*>([\s\S]*?)<\/ISSN\s*>/i.exec(journalBlock)?.[1]) ??
      normalizeIssnValue(
        /<ISSNLinking\b[^>]*>([\s\S]*?)<\/ISSNLinking\s*>/i.exec(medlineBlock)?.[1],
      );

    const journalIssueBlock =
      /<JournalIssue\b[^>]*>([\s\S]*?)<\/JournalIssue\s*>/i.exec(journalBlock)?.[1] ?? "";
    const volume =
      stripJatsAndHtmlMarkup(/<Volume\b[^>]*>([\s\S]*?)<\/Volume\s*>/i.exec(journalIssueBlock)?.[1]) ||
      undefined;
    const issue =
      stripJatsAndHtmlMarkup(/<Issue\b[^>]*>([\s\S]*?)<\/Issue\s*>/i.exec(journalIssueBlock)?.[1]) ||
      undefined;
    const pubDateBlock =
      /<PubDate\b[^>]*>([\s\S]*?)<\/PubDate\s*>/i.exec(journalIssueBlock)?.[1] ?? "";
    const year =
      parseValidYear(/<Year\b[^>]*>([\s\S]*?)<\/Year\s*>/i.exec(pubDateBlock)?.[1]) ??
      parseValidYear(
        /<MedlineDate\b[^>]*>([\s\S]*?)<\/MedlineDate\s*>/i.exec(pubDateBlock)?.[1],
      ) ??
      parseValidYear(
        /<ArticleDate\b[^>]*>[\s\S]*?<Year\b[^>]*>([\s\S]*?)<\/Year\s*>[\s\S]*?<\/ArticleDate\s*>/i.exec(
          articleInner,
        )?.[1],
      );

    const pages =
      stripJatsAndHtmlMarkup(
        /<MedlinePgn\b[^>]*>([\s\S]*?)<\/MedlinePgn\s*>/i.exec(articleInner)?.[1],
      ) || undefined;

    // Retraction & editorial alerts in PubMed
    let isRetracted = false;
    const alerts: PublicEditorialAlert[] = [];
    if (
      /<PublicationType\b[^>]*>\s*Retracted Publication\s*<\/PublicationType\s*>/i.test(
        articleInner,
      ) ||
      /<CommentsCorrections\b[^>]*\bRefType\s*=\s*["']RetractionIn["']/i.test(medlineBlock)
    ) {
      isRetracted = true;
      alerts.push({
        kind: "retracted",
        label: "PubMed 标记已撤稿",
        source: "pubmed",
      });
    }
    const displayTitle = title || doi || (pmid ? `PMID:${pmid}` : "Untitled");
    const titleAlert = detectTitleRetractionAlert(displayTitle, "pubmed");
    if (titleAlert) {
      isRetracted = true;
      if (!alerts.some((a) => a.kind === "retracted")) {
        alerts.push(titleAlert);
      }
    }

    const isOpenAccess = Boolean(pmcid);
    const openAccessPdfUrl = pmcid
      ? `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`
      : undefined;
    const url = doi
      ? `https://doi.org/${doi}`
      : pmcid
        ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
        : pmid
          ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          : undefined;

    items.push({
      id: doi
        ? `doi:${normalizeDoi(doi)}`
        : pmcid
          ? `pmcid:${pmcid}`
          : pmid
            ? `pmid:${pmid}`
            : `pubmed:${randomUUID()}`,
      title: displayTitle,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(issn ? { issn } : {}),
      ...(volume ? { volume } : {}),
      ...(issue ? { issue } : {}),
      ...(pages ? { pages } : {}),
      ...(doi ? { doi } : {}),
      ...(pmcid ? { pmcid } : {}),
      ...(pmid ? { pmid } : {}),
      ...(url ? { url } : {}),
      ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
      isOpenAccess,
      ...(isRetracted ? { isRetracted: true } : {}),
      ...(alerts.length > 0 ? { editorialAlerts: alerts } : {}),
      fullTextSnippets,
      matchedSources: ["pubmed"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

export function buildPubmedEsearchUrl(
  query: string,
  options: {
    displayDoiQuery?: string;
    perQueryLimit: number;
    yearFrom?: number;
    yearTo?: number;
    hasEnglishSibling?: boolean;
  },
): string | undefined {
  const q = query.trim();
  if (!q) return undefined;

  let term: string | undefined;
  let isDirectId = false;

  if (options.displayDoiQuery) {
    if (isArxivCanonicalDoi(options.displayDoiQuery)) {
      return undefined;
    }
    term = `${options.displayDoiQuery}[lid]`;
    isDirectId = true;
  } else {
    const explicitPmidMatch =
      /^(?:https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/|PMID\s*:\s*)([1-9]\d{0,11})\/?$/i.exec(q) ??
      /^([1-9]\d{5,11})$/.exec(q);
    if (explicitPmidMatch) {
      term = `${explicitPmidMatch[1]}[uid]`;
      isDirectId = true;
    }
  }

  if (!term) {
    const hasCjk = /[\u4e00-\u9fff]/u.test(q);
    if (hasCjk && options.hasEnglishSibling) {
      return undefined;
    }
    if (hasCjk) {
      const asciiTokens = extractAsciiScientificTokens(q);
      if (asciiTokens.length === 0) {
        return undefined;
      }
      term = asciiTokens.slice(0, 6).join(" ");
    } else {
      term = buildEuropePmcQueryString(q, undefined, false) ?? q;
    }
  }

  const params = new URLSearchParams({
    db: "pubmed",
    retmode: "json",
    retmax: String(options.perQueryLimit),
    sort: "relevance",
    term,
  });

  if (!isDirectId && (options.yearFrom !== undefined || options.yearTo !== undefined)) {
    params.set("datetype", "pdat");
    params.set("mindate", String(options.yearFrom ?? 1800));
    params.set("maxdate", String(options.yearTo ?? 3000));
  }

  return `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${params.toString()}`;
}

/**
 * Deterministically parses DBLP Publication Search API JSON (`result.hits.hit[].info`).
 */
export function parseDblpSearchPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  const result = asRecord(root?.result);
  const hitsObj = asRecord(result?.hits);
  const rawHits = Array.isArray(hitsObj?.hit)
    ? hitsObj.hit
    : hitsObj?.hit
      ? [hitsObj.hit]
      : [];
  const items: PublicLookupPaperItem[] = [];

  const nonEmptyScalar = (val: unknown): string | undefined => {
    if (typeof val === "string" && val.trim()) return val.trim();
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
    return undefined;
  };

  for (const rawHit of rawHits) {
    const hit = asRecord(rawHit);
    const info = asRecord(hit?.info) ?? hit;
    if (!info) continue;

    const title = stripJatsAndHtmlMarkup(info.title).replace(/\.+$/, "").trim();
    if (!title) continue;

    const authorsContainer = asRecord(info.authors);
    const rawAuthorField = authorsContainer ? authorsContainer.author : info.authors;
    const rawAuthorList = Array.isArray(rawAuthorField)
      ? rawAuthorField
      : rawAuthorField !== undefined && rawAuthorField !== null
        ? [rawAuthorField]
        : [];
    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    for (const entry of rawAuthorList) {
      const rawName =
        typeof entry === "string"
          ? entry
          : typeof asRecord(entry)?.text === "string"
            ? (asRecord(entry)!.text as string)
            : "";
      const cleanName = stripJatsAndHtmlMarkup(rawName);
      if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
        seenAuthors.add(cleanName.toLowerCase());
        authors.push(cleanName);
      }
    }

    const venueVal = Array.isArray(info.venue) ? info.venue[0] : info.venue;
    const journal = stripJatsAndHtmlMarkup(venueVal) || undefined;
    const year = parseValidYear(info.year);
    const volume = nonEmptyScalar(info.volume);
    const issue = nonEmptyScalar(info.number);
    const pages = nonEmptyScalar(info.pages);
    const doi =
      cleanDisplayDoi(typeof info.doi === "string" ? info.doi : undefined) || undefined;

    const rawEeList = Array.isArray(info.ee) ? info.ee : info.ee ? [info.ee] : [];
    const eeUrls = rawEeList
      .map((u) => cleanHttpsUrl(u))
      .filter((u): u is string => Boolean(u));

    let arxivId = arxivIdFromDoi(doi);
    if (!arxivId) {
      for (const eeUrl of eeUrls) {
        const m = /^https:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)/i.exec(
          eeUrl,
        );
        if (m) {
          arxivId = m[1];
          break;
        }
      }
    }

    const effectiveDoi =
      doi ?? (arxivId ? `10.48550/arxiv.${arxivId.replace(/v\d+$/i, "")}` : undefined);
    const url =
      eeUrls[0] ??
      (effectiveDoi ? `https://doi.org/${effectiveDoi}` : cleanHttpsUrl(info.url));
    const openAccessPdfUrl =
      eeUrls.map((u) => isLikelyHttpsPdfUrl(u)).find((u): u is string => Boolean(u)) ??
      (arxivId ? `https://arxiv.org/pdf/${arxivId}` : undefined);
    const isOpenAccess =
      (typeof info.access === "string" && info.access.trim().toLowerCase() === "open") ||
      Boolean(openAccessPdfUrl || arxivId);
    const isPreprint = Boolean(
      arxivId && (!journal || /^(?:corr|arxiv)\b/i.test(journal)),
    );
    const titleAlert = detectTitleRetractionAlert(title, "dblp");
    const dblpKey = typeof info.key === "string" && info.key.trim() ? info.key.trim() : undefined;

    items.push({
      id: effectiveDoi
        ? `doi:${normalizeDoi(effectiveDoi)}`
        : arxivId
          ? `arxiv:${arxivId.replace(/v\d+$/i, "").toLowerCase()}`
          : `dblp:${dblpKey ?? randomUUID()}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(volume ? { volume } : {}),
      ...(issue ? { issue } : {}),
      ...(pages ? { pages } : {}),
      ...(effectiveDoi ? { doi: effectiveDoi } : {}),
      ...(arxivId ? { arxivId } : {}),
      ...(url ? { url } : {}),
      ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
      isOpenAccess,
      ...(isPreprint ? { isPreprint: true } : {}),
      ...(titleAlert ? { isRetracted: true, editorialAlerts: [titleAlert] } : {}),
      fullTextSnippets: [],
      matchedSources: ["dblp"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

export function buildDblpQueryUrl(
  query: string,
  displayDoiQuery: string | undefined,
  perSourceLimit: number,
  options?: { hasEnglishSibling?: boolean },
): string | undefined {
  if (displayDoiQuery) {
    return `https://dblp.org/search/publ/api?q=${encodeURIComponent(displayDoiQuery)}&h=${perSourceLimit}&format=json`;
  }
  const q = query.trim();
  if (!q) return undefined;

  const hasCjk = /[\u4e00-\u9fff]/u.test(q);
  if (hasCjk && options?.hasEnglishSibling) {
    return undefined;
  }

  // Extract ASCII scientific tokens (formulas, supported catalysts like Au-Pd/TiO2, acronyms); skip pure-CJK queries
  const asciiTokens = extractAsciiScientificTokens(q);
  if (asciiTokens.length === 0) {
    return undefined;
  }

  const effectiveQuery = hasCjk
    ? asciiTokens.slice(0, 6).join(" ")
    : (buildEuropePmcQueryString(q, undefined, false) ?? asciiTokens.slice(0, 6).join(" "));
  if (!effectiveQuery.trim()) return undefined;

  return `https://dblp.org/search/publ/api?q=${encodeURIComponent(effectiveQuery)}&h=${perSourceLimit}&format=json`;
}

const ARXIV_SECONDARY_MODIFIERS = new Set([
  "selective",
  "experimental",
  "conditions",
  "condition",
  "yield",
  "selectivity",
  "conversion",
  "mechanism",
  "reaction",
  "benchmark",
  "comparison",
  "novel",
  "efficient",
  "enhanced",
]);

/**
 * Formats an arXiv Atom API URL using `id_list` for exact arXiv IDs/DOIs or explicit Lucene
 * `AND` clauses across core ASCII scientific terms (avoiding arXiv's default space-is-OR trap
 * and skipping pure-CJK queries that carry zero ASCII tokens).
 */
export function buildArxivQueryUrl(
  query: string,
  displayDoiQuery: string | undefined,
  perSourceLimit: number,
  options?: { hasEnglishSibling?: boolean },
): string | undefined {
  const exactId = arxivIdFromDoi(displayDoiQuery) ?? normalizeArxivIdValue(query);
  if (exactId) {
    return `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(exactId)}`;
  }

  if (/[\u4e00-\u9fff]/u.test(query) && options?.hasEnglishSibling) {
    return undefined;
  }

  const uniqueTokens = extractAsciiScientificTokens(query);
  if (uniqueTokens.length === 0) {
    return undefined;
  }

  const primarySubjectTokens = uniqueTokens.filter(
    (t) => !ARXIV_SECONDARY_MODIFIERS.has(t.toLowerCase()),
  );
  const chosen =
    primarySubjectTokens.length >= 2
      ? [
          ...primarySubjectTokens.slice(0, 4),
          ...uniqueTokens
            .filter((t) => !primarySubjectTokens.includes(t))
            .slice(0, Math.max(0, 4 - primarySubjectTokens.length)),
        ].slice(0, 4)
      : uniqueTokens.slice(0, 4);

  const luceneQuery = chosen
    .map((tok) => (/^[A-Za-z0-9+-]+$/.test(tok) ? `all:${tok}` : `all:"${tok}"`))
    .join(" AND ");
  return `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(luceneQuery)}&start=0&max_results=${perSourceLimit}`;
}

/**
 * Formats a concise, fast Europe PMC REST query: uses `DOI:"..."` for exact DOIs, skips redundant
 * CJK queries when an English sibling query is already scheduled, and deduplicates/caps tokens to
 * <= 6 scientific terms so `resultType=core` never triggers a 10-second full-index scan timeout.
 */
export function buildEuropePmcQueryString(
  query: string,
  displayDoiQuery: string | undefined,
  hasEnglishSibling = false,
): string | undefined {
  if (displayDoiQuery) {
    return `DOI:"${displayDoiQuery}"`;
  }
  const hasCjk = /[\u4e00-\u9fff]/u.test(query);
  if (hasCjk && hasEnglishSibling) {
    return undefined;
  }
  if (hasCjk) {
    const asciiTokens = extractAsciiScientificTokens(query);
    if (asciiTokens.length > 0) {
      return asciiTokens.slice(0, 6).join(" ");
    }
  }
  const parts = query
    .normalize("NFKC")
    .split(/[\s,，;；]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    deduped.push(part);
    if (deduped.length >= 6) break;
  }
  if (deduped.length === 0) return query.trim() || undefined;
  return deduped.join(" ");
}

async function queryPubmedCoalesced(
  subQueries: readonly string[],
  perQueryLimit: number,
  fetchImpl: typeof fetch,
  callerSignal?: AbortSignal,
  options?: {
    hasEnglishSibling?: boolean;
    yearFrom?: number;
    yearTo?: number;
  },
): Promise<{ items: PublicLookupPaperItem[]; traces: PublicSourceTraceEntry[] }> {
  if (subQueries.length === 0) return { items: [], traces: [] };

  const cappedQueries = subQueries.slice(0, 2);
  interface EsearchSlot {
    query: string;
    startedAt: number;
    durationMs: number;
    skippedMessage?: string;
    pmids: string[];
    errorStatus?: PublicSourceTraceEntry["status"];
    errorMessage?: string;
  }

  const esearchSlots: EsearchSlot[] = await Promise.all(
    cappedQueries.map(async (rawQ): Promise<EsearchSlot> => {
      const startedAt = Date.now();
      const q = rawQ.trim();
      const doiQuery = extractDoiQuery(q);
      const displayDoiQuery = doiQuery ? cleanDisplayDoi(doiQuery) : undefined;
      const esearchUrl = buildPubmedEsearchUrl(q, {
        displayDoiQuery,
        perQueryLimit,
        yearFrom: options?.yearFrom,
        yearTo: options?.yearTo,
        hasEnglishSibling: options?.hasEnglishSibling,
      });

      if (!esearchUrl) {
        return {
          query: q,
          startedAt,
          durationMs: 0,
          skippedMessage: "已由英文学术检索式合并覆盖",
          pmids: [],
        };
      }

      try {
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, esearchUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal,
          allowedRedirectHosts: ["eutils.ncbi.nlm.nih.gov"],
        });
        if (status === 404 || !bodyText.trim()) {
          return {
            query: q,
            startedAt,
            durationMs: Math.max(0, Date.now() - startedAt),
            pmids: [],
          };
        }
        const parsed = asRecord(JSON.parse(bodyText));
        const esearchRes = asRecord(parsed?.esearchresult);
        const rawIds = Array.isArray(esearchRes?.idlist) ? esearchRes.idlist : [];
        const pmids = rawIds
          .map((id) => normalizePmidValue(id))
          .filter((id): id is string => Boolean(id));
        return {
          query: q,
          startedAt,
          durationMs: Math.max(0, Date.now() - startedAt),
          pmids,
        };
      } catch (error) {
        callerSignal?.throwIfAborted();
        const durationMs = Math.max(0, Date.now() - startedAt);
        if (error instanceof PublicHttpStatusError) {
          return {
            query: q,
            startedAt,
            durationMs,
            pmids: [],
            errorStatus: error.status === 429 ? "rate_limited" : "error",
            errorMessage: error.message,
          };
        }
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" ||
            error.name === "AbortError" ||
            /timeout|timed out|aborted/i.test(error.message));
        return {
          query: q,
          startedAt,
          durationMs,
          pmids: [],
          errorStatus: isTimeout ? "timeout" : "error",
          errorMessage: isTimeout
            ? "请求超时"
            : error instanceof Error
              ? error.message
              : String(error),
        };
      }
    }),
  );

  const uniquePmids: string[] = [];
  const pmidToQueries = new Map<string, string[]>();
  for (const slot of esearchSlots) {
    for (const pmid of slot.pmids) {
      const existingQs = pmidToQueries.get(pmid);
      if (existingQs) {
        if (!existingQs.includes(slot.query)) existingQs.push(slot.query);
      } else {
        pmidToQueries.set(pmid, [slot.query]);
        if (uniquePmids.length < 30) {
          uniquePmids.push(pmid);
        }
      }
    }
  }

  if (uniquePmids.length === 0) {
    const traces: PublicSourceTraceEntry[] = esearchSlots.map((slot) => ({
      source: "pubmed",
      query: slot.query,
      status: slot.errorStatus ?? "ok",
      count: 0,
      durationMs: slot.durationMs,
      ...(slot.skippedMessage
        ? { message: slot.skippedMessage }
        : slot.errorMessage
          ? { message: slot.errorMessage }
          : {}),
    }));
    return { items: [], traces };
  }

  const efetchStartedAt = Date.now();
  try {
    const efetchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${encodeURIComponent(uniquePmids.join(","))}`;
    const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, efetchUrl, {
      accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
      timeoutMs: SOURCE_TIMEOUT_MS,
      maxBytes: MAX_API_PAYLOAD_BYTES,
      callerSignal,
      allowedRedirectHosts: ["eutils.ncbi.nlm.nih.gov"],
    });
    const efetchDuration = Math.max(0, Date.now() - efetchStartedAt);
    const parsedItems =
      status === 404 || !bodyText.trim() ? [] : parsePubmedEfetchXml(bodyText, "");

    const defaultActiveQuery =
      esearchSlots.find((s) => s.pmids.length > 0)?.query ?? esearchSlots[0]!.query;
    const countByQuery = new Map<string, number>();

    const enrichedItems = parsedItems.map((item) => {
      const matchedQs =
        (item.pmid ? pmidToQueries.get(item.pmid) : undefined) ?? [defaultActiveQuery];
      for (const mq of matchedQs) {
        countByQuery.set(mq, (countByQuery.get(mq) ?? 0) + 1);
      }
      return {
        ...item,
        matchedQueries: [...matchedQs],
      };
    });

    const traces: PublicSourceTraceEntry[] = esearchSlots.map((slot) => ({
      source: "pubmed",
      query: slot.query,
      status: slot.errorStatus ?? "ok",
      count:
        slot.pmids.length > 0
          ? (countByQuery.get(slot.query) ?? 0)
          : 0,
      durationMs: slot.durationMs + (slot.pmids.length > 0 ? efetchDuration : 0),
      ...(slot.skippedMessage
        ? { message: slot.skippedMessage }
        : slot.errorMessage
          ? { message: slot.errorMessage }
          : {}),
    }));

    return { items: enrichedItems, traces };
  } catch (error) {
    callerSignal?.throwIfAborted();
    const efetchDuration = Math.max(0, Date.now() - efetchStartedAt);
    let errStatus: PublicSourceTraceEntry["status"] = "error";
    let errMsg = error instanceof Error ? error.message : String(error);
    if (error instanceof PublicHttpStatusError && error.status === 429) {
      errStatus = "rate_limited";
    } else if (
      error instanceof Error &&
      (error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        /timeout|timed out|aborted/i.test(error.message))
    ) {
      errStatus = "timeout";
      errMsg = "请求超时";
    }

    const traces: PublicSourceTraceEntry[] = esearchSlots.map((slot) => {
      if (slot.pmids.length === 0) {
        return {
          source: "pubmed",
          query: slot.query,
          status: slot.errorStatus ?? "ok",
          count: 0,
          durationMs: slot.durationMs,
          ...(slot.skippedMessage
            ? { message: slot.skippedMessage }
            : slot.errorMessage
              ? { message: slot.errorMessage }
              : {}),
        };
      }
      return {
        source: "pubmed",
        query: slot.query,
        status: errStatus,
        count: 0,
        durationMs: slot.durationMs + efetchDuration,
        message: errMsg,
      };
    });
    return { items: [], traces };
  }
}

async function querySinglePublicSource(
  source: PublicAcademicSourceID,
  query: string,
  perSourceLimit: number,
  fetchImpl: typeof fetch,
  callerSignal?: AbortSignal,
  options?: { hasEnglishSibling?: boolean; yearFrom?: number; yearTo?: number },
): Promise<{ items: PublicLookupPaperItem[]; trace: PublicSourceTraceEntry }> {
  const startedAt = Date.now();
  const q = query.trim();
  const doiQuery = extractDoiQuery(q);
  const normalizedDoiQuery = doiQuery ? normalizeDoi(doiQuery) : undefined;
  const displayDoiQuery = doiQuery ? cleanDisplayDoi(doiQuery) : undefined;

  if (source === "pubmed") {
    const res = await queryPubmedCoalesced([q], perSourceLimit, fetchImpl, callerSignal, options);
    return {
      items: res.items,
      trace: res.traces[0] ?? {
        source: "pubmed",
        query: q,
        status: "ok",
        count: 0,
        durationMs: Math.max(0, Date.now() - startedAt),
      },
    };
  }

  try {
    if (source === "openalex") {
      const url = normalizedDoiQuery
        ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normalizedDoiQuery)}`
        : `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=${perSourceLimit}`;
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["api.openalex.org"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseOpenAlexWorksPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "crossref") {
      const url = displayDoiQuery
        ? `https://api.crossref.org/works/${encodeURIComponent(displayDoiQuery)}`
        : `https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=${perSourceLimit}`;
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["api.crossref.org"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseCrossrefWorksPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "europepmc") {
      const epmcQuery = buildEuropePmcQueryString(
        q,
        displayDoiQuery,
        Boolean(options?.hasEnglishSibling),
      );
      if (!epmcQuery) {
        return {
          items: [],
          trace: {
            source,
            query: q,
            status: "ok",
            count: 0,
            durationMs: 0,
            message: "已由英文学术检索式合并覆盖",
          },
        };
      }
      const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(epmcQuery)}&resultType=core&format=json&pageSize=${perSourceLimit}`;
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: EUROPE_PMC_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["www.ebi.ac.uk"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseEuropePmcSearchPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "arxiv") {
      const url = buildArxivQueryUrl(q, displayDoiQuery, perSourceLimit, {
        hasEnglishSibling: Boolean(options?.hasEnglishSibling),
      });
      if (!url) {
        return {
          items: [],
          trace: {
            source,
            query: q,
            status: "ok",
            count: 0,
            durationMs: 0,
            message: "已由英文学术检索式合并覆盖",
          },
        };
      }
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["export.arxiv.org", "arxiv.org"],
      });
      const items = status === 404 || !bodyText.trim() ? [] : parseArxivAtomXml(bodyText, q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "dblp") {
      const url = buildDblpQueryUrl(q, displayDoiQuery, perSourceLimit, {
        hasEnglishSibling: Boolean(options?.hasEnglishSibling),
      });
      if (!url) {
        return {
          items: [],
          trace: {
            source,
            query: q,
            status: "ok",
            count: 0,
            durationMs: 0,
            message: "已由英文学术检索式合并覆盖",
          },
        };
      }
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["dblp.org", "dblp.uni-trier.de"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseDblpSearchPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    // semanticscholar (supports direct DOI endpoint or concise keyword query)
    const s2Fields =
      "title,abstract,year,venue,authors,citationCount,isOpenAccess,openAccessPdf,externalIds";
    const s2CompactQuery =
      buildEuropePmcQueryString(q, undefined, false) ?? q;
    const s2Url =
      displayDoiQuery && !isArxivCanonicalDoi(displayDoiQuery)
        ? `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(displayDoiQuery)}?fields=${s2Fields}`
        : `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(s2CompactQuery)}&limit=${perSourceLimit}&fields=${s2Fields}`;
    const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, s2Url, {
      accept: "application/json",
      timeoutMs: SOURCE_TIMEOUT_MS,
      maxBytes: MAX_API_PAYLOAD_BYTES,
      callerSignal,
      allowedRedirectHosts: ["api.semanticscholar.org"],
    });
    const items =
      status === 404 || !bodyText.trim()
        ? []
        : parseSemanticScholarSearchPayload(JSON.parse(bodyText), q);
    return {
      items,
      trace: {
        source,
        query: q,
        status: "ok",
        count: items.length,
        durationMs: Math.max(0, Date.now() - startedAt),
      },
    };
  } catch (error) {
    callerSignal?.throwIfAborted();
    const durationMs = Math.max(0, Date.now() - startedAt);

    if (error instanceof PublicHttpStatusError) {
      const isRateLimited =
        error.status === 429 ||
        (source === "semanticscholar" && error.status >= 500) ||
        (source === "dblp" && error.status === 503);
      return {
        items: [],
        trace: {
          source,
          query: q,
          status: isRateLimited ? "rate_limited" : "error",
          count: 0,
          durationMs,
          message: error.message,
        },
      };
    }

    if (
      error instanceof Error &&
      (error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        /timeout|timed out|aborted/i.test(error.message))
    ) {
      return {
        items: [],
        trace: {
          source,
          query: q,
          status: "timeout",
          count: 0,
          durationMs,
          message: "请求超时",
        },
      };
    }

    return {
      items: [],
      trace: {
        source,
        query: q,
        status: "error",
        count: 0,
        durationMs,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

function chooseRicherAuthorList(a: readonly string[], b: readonly string[]): string[] {
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  if (b.length > a.length) return [...b];
  if (a.length > b.length) return [...a];
  return b.join("").length > a.join("").length ? [...b] : [...a];
}

const PREPRINT_VENUE_NAME_RE =
  /^(?:arxiv|chemrxiv|biorxiv|medrxiv|corr|research\s*square|preprints(?:\.org)?|ssrn|authorea|hal|osf\s*preprints?)\b/i;

function isPreprintVenueName(journal?: string): boolean {
  if (!journal || !journal.trim()) return false;
  return PREPRINT_VENUE_NAME_RE.test(journal.trim());
}

function isPreprintCanonicalDoi(doi?: string): boolean {
  if (!doi) return false;
  const clean = cleanDisplayDoi(doi);
  if (!clean) return false;
  return (
    isArxivCanonicalDoi(clean) ||
    /^10\.26434\/chemrxiv/i.test(clean) ||
    /^10\.1101\/(?:\d{4}\.\d{2}\.\d{2}\.\d+|\d{5,8})(?:v\d+)?$/i.test(clean) ||
    /^10\.21203\/rs\./i.test(clean) ||
    /^10\.20944\/preprints/i.test(clean) ||
    /^10\.2139\/ssrn\./i.test(clean)
  );
}

function hasFormalPublishedJournalMetadata(item: {
  readonly doi?: string;
  readonly journal?: string;
}): boolean {
  return (
    Boolean(item.doi && !isPreprintCanonicalDoi(item.doi)) &&
    Boolean(item.journal && !isPreprintVenueName(item.journal))
  );
}

function isPreprintCandidateItem(item: PublicLookupPaperItem): boolean {
  if (hasFormalPublishedJournalMetadata(item) && !item.isPreprint) {
    return false;
  }
  return Boolean(
    item.isPreprint ||
      isPreprintCanonicalDoi(item.doi) ||
      isPreprintVenueName(item.journal) ||
      (item.arxivId && !hasFormalPublishedJournalMetadata(item)),
  );
}

function normalizeAuthorTokenFold(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ø/gi, "o")
    .replace(/ß/g, "ss")
    .toLowerCase();
}

function extractAuthorSurnameInfo(rawAuthor: string): {
  surnames: Set<string>;
  orderedTokens: string[];
} {
  const cleaned = stripJatsAndHtmlMarkup(rawAuthor)
    .replace(/\s+\d{3,4}$/, "")
    .replace(/,?\s*\b(?:jr\.?|sr\.?|ii|iii|iv)\b\.?$/i, "")
    .trim();
  const surnames = new Set<string>();
  if (!cleaned) return { surnames, orderedTokens: [] };

  const addCandidate = (token: string) => {
    const folded = normalizeAuthorTokenFold(token).replace(/^[^a-z\u4e00-\u9fff]+|[^a-z\u4e00-\u9fff-]+$/g, "");
    if (!folded) return;
    if (folded.length >= 2 || /[\u4e00-\u9fff]/u.test(folded)) {
      surnames.add(folded);
      if (folded.includes("-")) {
        const tail = folded.split("-").filter(Boolean).pop();
        if (tail && tail.length >= 2) surnames.add(tail);
      }
    }
  };

  if (cleaned.includes(",")) {
    const beforeComma = cleaned.split(",")[0]?.trim() ?? "";
    const familyTokens = beforeComma.match(/[\p{L}-]+/gu) ?? [];
    if (familyTokens.length > 0) {
      addCandidate(familyTokens.join("-"));
      addCandidate(familyTokens[familyTokens.length - 1]!);
    }
    const allTokens = (cleaned.match(/[\p{L}-]+/gu) ?? []).map(normalizeAuthorTokenFold).filter(Boolean);
    return { surnames, orderedTokens: allTokens };
  }

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const wordTokens = cleaned.match(/[\p{L}-]+/gu) ?? [];
  const orderedTokens = wordTokens.map(normalizeAuthorTokenFold).filter(Boolean);
  if (wordTokens.length === 0) return { surnames, orderedTokens };

  const lastWord = wordTokens[wordTokens.length - 1]!;
  const lastRaw = rawTokens[rawTokens.length - 1]?.replace(/\./g, "") ?? "";
  const firstRaw = rawTokens[0]?.replace(/\./g, "") ?? "";
  const lastLooksLikeInitials =
    wordTokens.length >= 2 &&
    /^[A-Z]{1,3}$/.test(lastRaw) &&
    /^[A-Z][a-z]{1,}$/.test(firstRaw);

  if (lastLooksLikeInitials) {
    addCandidate(wordTokens[0]!);
  } else {
    addCandidate(lastWord);
  }

  return { surnames, orderedTokens };
}

function areFirstAuthorsCompatible(
  authorsA: readonly string[],
  authorsB: readonly string[],
): boolean {
  if (authorsA.length === 0 || authorsB.length === 0) return true;
  const infoA = extractAuthorSurnameInfo(authorsA[0]!);
  const infoB = extractAuthorSurnameInfo(authorsB[0]!);
  if (infoA.surnames.size === 0 || infoB.surnames.size === 0) return true;
  for (const s of infoA.surnames) {
    if (infoB.surnames.has(s)) return true;
  }
  if (
    infoA.orderedTokens.length === 2 &&
    infoB.orderedTokens.length === 2 &&
    infoA.orderedTokens[0] === infoB.orderedTokens[1] &&
    infoA.orderedTokens[1] === infoB.orderedTokens[0]
  ) {
    return true;
  }
  return false;
}

function choosePreferredDoi(a?: string, b?: string): string | undefined {
  const cleanA = cleanDisplayDoi(a) || undefined;
  const cleanB = cleanDisplayDoi(b) || undefined;
  if (!cleanA) return cleanB;
  if (!cleanB) return cleanA;
  if (isPreprintCanonicalDoi(cleanA) && !isPreprintCanonicalDoi(cleanB)) return cleanB;
  if (!isPreprintCanonicalDoi(cleanA) && isPreprintCanonicalDoi(cleanB)) return cleanA;
  return cleanA;
}

function choosePreferredJournal(a?: string, b?: string): string | undefined {
  const ja = a?.trim() ?? "";
  const jb = b?.trim() ?? "";
  if (!ja) return jb || undefined;
  if (!jb) return ja || undefined;
  if (isPreprintVenueName(ja) && !isPreprintVenueName(jb)) return jb;
  if (!isPreprintVenueName(ja) && isPreprintVenueName(jb)) return ja;
  const looksLikeRawJournalRef = (v: string) =>
    /\b(?:19|20)\d{2}\b.*\d/.test(v) && /[,;()]/.test(v);
  if (looksLikeRawJournalRef(ja) && !looksLikeRawJournalRef(jb)) return jb;
  if (!looksLikeRawJournalRef(ja) && looksLikeRawJournalRef(jb)) return ja;
  return jb.length > ja.length ? jb : ja;
}

function choosePreferredArxivId(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  if (baseArxivId(a) === baseArxivId(b)) {
    const verA = /v(\d+)$/i.exec(a)?.[1];
    const verB = /v(\d+)$/i.exec(b)?.[1];
    if (!verA && verB) return b;
    if (verA && !verB) return a;
    if (verA && verB) return Number(verB) > Number(verA) ? b : a;
  }
  return a;
}

function choosePreferredOpenAccessPdfUrl(
  existingUrl: string | undefined,
  incomingUrl: string | undefined,
  hasPublishedJournal: boolean,
): string | undefined {
  if (!existingUrl) return incomingUrl;
  if (!incomingUrl) return existingUrl;
  if (hasPublishedJournal) {
    const existingIsArxiv = Boolean(extractArxivIdFromUrl(existingUrl));
    const incomingIsArxiv = Boolean(extractArxivIdFromUrl(incomingUrl));
    if (existingIsArxiv && !incomingIsArxiv) return incomingUrl;
    if (!existingIsArxiv && incomingIsArxiv) return existingUrl;
  }
  return existingUrl;
}

function deriveSingleSourceContributions(
  item: PublicLookupPaperItem,
  source: PublicAcademicSourceID,
): string[] {
  const contribs: string[] = [];
  const hasFormalDoi = Boolean(item.doi && !isPreprintCanonicalDoi(item.doi));
  if (hasFormalDoi) {
    contribs.push("DOI 权威题录");
  } else if (item.isPreprint || isPreprintCanonicalDoi(item.doi) || source === "arxiv") {
    contribs.push("预印本题录");
  } else {
    contribs.push("题录元数据");
  }

  if (item.volume || item.issue || item.pages) {
    contribs.push("卷期页码");
  }
  if (item.pmcid || item.pmid) {
    contribs.push("PMCID/PMID 索引");
  }
  if (item.openAccessPdfUrl || item.arxivId) {
    const isArxivPdf =
      source === "arxiv" ||
      Boolean(item.openAccessPdfUrl && extractArxivIdFromUrl(item.openAccessPdfUrl)) ||
      (!item.openAccessPdfUrl && Boolean(item.arxivId));
    contribs.push(isArxivPdf ? "arXiv 开放 PDF" : "开放 PDF 直链");
  }
  if (item.fullTextSnippets.some((s) => s.source === "europepmc-xml")) {
    contribs.push("全文 XML 片段");
  } else if (item.fullTextSnippets.some((s) => s.source === "pubmed-abstract")) {
    contribs.push("结构化摘要");
  } else if (item.abstract) {
    contribs.push("摘要");
  }
  if (item.citationCount !== undefined) {
    contribs.push("被引频次");
  }
  if (item.referencedOpenAlexIds && item.referencedOpenAlexIds.length > 0) {
    contribs.push("参考文献图谱");
  }
  if (item.venueMetrics) {
    contribs.push("期刊统计指标");
  }
  if (item.isRetracted || (item.editorialAlerts && item.editorialAlerts.length > 0)) {
    contribs.push("撤稿/勘误预警");
  }
  return contribs;
}

function buildOrMergeSourceContributions(
  existing: PublicLookupPaperItem,
  incoming?: PublicLookupPaperItem,
): Partial<Record<PublicAcademicSourceID, readonly string[]>> {
  const merged: Partial<Record<PublicAcademicSourceID, string[]>> = {};

  const absorb = (item: PublicLookupPaperItem) => {
    if (item.sourceContributions) {
      for (const src of item.matchedSources) {
        const list = item.sourceContributions[src] ?? deriveSingleSourceContributions(item, src);
        const bucket = merged[src] ?? [];
        for (const entry of list) {
          if (!bucket.includes(entry)) bucket.push(entry);
        }
        merged[src] = bucket;
      }
    } else {
      for (const src of item.matchedSources) {
        const list = deriveSingleSourceContributions(item, src);
        const bucket = merged[src] ?? [];
        for (const entry of list) {
          if (!bucket.includes(entry)) bucket.push(entry);
        }
        merged[src] = bucket;
      }
    }
  };

  absorb(existing);
  if (incoming) absorb(incoming);
  return merged;
}

export function classifyPublicPaperAccess(item: PublicLookupPaperItem): {
  accessTier: PublicPaperAccessTier;
  oaChannelLabel?: string;
} {
  const hasLocalPdf = Boolean(item.localPreviewPaperId || item.localPdfPath);
  const pdfUrl = item.openAccessPdfUrl?.trim() ?? "";
  const hasArxivPdf =
    Boolean(item.arxivId) || Boolean(pdfUrl && extractArxivIdFromUrl(pdfUrl));
  const hasPmcPdf =
    Boolean(pdfUrl) &&
    /(?:europepmc\.org|ncbi\.nlm\.nih\.gov\/pmc|ebi\.ac\.uk)/i.test(pdfUrl);
  const hasPreprintServerPdf =
    Boolean(pdfUrl) && /(?:chemrxiv\.org|biorxiv\.org|medrxiv\.org)/i.test(pdfUrl);
  const hasFormalJournal = hasFormalPublishedJournalMetadata(item) && !item.isPreprint;
  const hasXmlSnippets = item.fullTextSnippets.some((s) => s.source === "europepmc-xml");

  let underlyingOaLabel: string | undefined;
  if (pdfUrl || item.arxivId) {
    if (hasArxivPdf && (!pdfUrl || Boolean(extractArxivIdFromUrl(pdfUrl)))) {
      underlyingOaLabel = hasFormalJournal ? "arXiv 绿色 OA PDF" : "arXiv 预印本 PDF";
    } else if (hasPmcPdf) {
      underlyingOaLabel = "PMC 开放全文 PDF";
    } else if (hasPreprintServerPdf || item.isPreprint) {
      underlyingOaLabel = "预印本开放 PDF";
    } else {
      underlyingOaLabel = "出版社开放 PDF";
    }
  } else if (item.isOpenAccess || hasXmlSnippets) {
    underlyingOaLabel = hasXmlSnippets ? "Europe PMC 全文 XML" : "公开开放获取";
  }

  if (hasLocalPdf) {
    return {
      accessTier: "local_ready",
      oaChannelLabel: underlyingOaLabel ?? "本地已入库 PDF",
    };
  }
  if (pdfUrl || item.arxivId) {
    return {
      accessTier: "oa_direct_pdf",
      oaChannelLabel: underlyingOaLabel ?? "公开全文 OA",
    };
  }
  if (item.isOpenAccess || hasXmlSnippets) {
    return {
      accessTier: "oa_landing_or_xml",
      oaChannelLabel: underlyingOaLabel ?? "公开开放获取",
    };
  }
  return {
    accessTier: "subscription_restricted",
  };
}

function finalizePublicItemProvenanceAndAccess(
  item: PublicLookupPaperItem,
): PublicLookupPaperItem {
  const baseContribs = buildOrMergeSourceContributions(item);
  const updatedContribs: Partial<Record<PublicAcademicSourceID, readonly string[]>> = {
    ...baseContribs,
  };
  if (
    item.fullTextSnippets.some((s) => s.source === "europepmc-xml") &&
    item.matchedSources.includes("europepmc")
  ) {
    const prev = [...(updatedContribs.europepmc ?? [])];
    if (!prev.includes("全文 XML 片段")) prev.push("全文 XML 片段");
    updatedContribs.europepmc = prev;
  }
  if (item.venueMetrics && item.matchedSources.includes("openalex")) {
    const prev = [...(updatedContribs.openalex ?? [])];
    if (!prev.includes("期刊统计指标")) prev.push("期刊统计指标");
    updatedContribs.openalex = prev;
  }

  const { accessTier, oaChannelLabel } = classifyPublicPaperAccess(item);
  const next: PublicLookupPaperItem = {
    ...item,
    accessTier,
    ...(Object.keys(updatedContribs).length > 0 ? { sourceContributions: updatedContribs } : {}),
    ...(oaChannelLabel ? { oaChannelLabel } : {}),
  };
  if (!oaChannelLabel && "oaChannelLabel" in next) {
    const { oaChannelLabel: _removed, ...withoutLabel } = next;
    return withoutLabel;
  }
  return next;
}

const UNICODE_SCRIPT_CHAR_RE = /[\u00b2\u00b3\u00b9\u02e3\u1d62\u2070-\u2099]/u;

function choosePreferredTitle(a: string, b: string): string {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta || ta.toLowerCase() === "untitled") return tb || ta;
  if (!tb || tb.toLowerCase() === "untitled") return ta;
  const isAllCaps = (s: string) => s.length >= 10 && s === s.toUpperCase() && s !== s.toLowerCase();
  if (isAllCaps(ta) && !isAllCaps(tb)) return tb;
  if (!isAllCaps(ta) && isAllCaps(tb)) return ta;
  const aHasScript = UNICODE_SCRIPT_CHAR_RE.test(ta);
  const bHasScript = UNICODE_SCRIPT_CHAR_RE.test(tb);
  if (
    aHasScript !== bHasScript &&
    normalizeTitleComparisonKey(ta) === normalizeTitleComparisonKey(tb)
  ) {
    return bHasScript ? tb : ta;
  }
  return tb.length > ta.length ? tb : ta;
}

function mergeSnippets(
  existing: readonly PublicFullTextSnippet[],
  incoming: readonly PublicFullTextSnippet[],
): PublicFullTextSnippet[] {
  if (existing.length === 0) return [...incoming];
  if (incoming.length === 0) return [...existing];
  const out = [...existing];
  const seen = new Set(
    existing.map((s) => `${s.section.toLowerCase()}::${s.text.slice(0, 120).toLowerCase()}`),
  );
  for (const s of incoming) {
    const key = `${s.section.toLowerCase()}::${s.text.slice(0, 120).toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

function fuseTwoPaperItems(
  existing: PublicLookupPaperItem,
  incoming: PublicLookupPaperItem,
): PublicLookupPaperItem {
  const existingIsFormal =
    hasFormalPublishedJournalMetadata(existing) && !existing.isPreprint;
  const incomingIsFormal =
    hasFormalPublishedJournalMetadata(incoming) && !incoming.isPreprint;
  const preferIncomingBiblio = incomingIsFormal && !existingIsFormal;
  const primaryBiblio = preferIncomingBiblio ? incoming : existing;
  const secondaryBiblio = preferIncomingBiblio ? existing : incoming;

  const doi = choosePreferredDoi(existing.doi, incoming.doi);
  const title = choosePreferredTitle(existing.title, incoming.title);
  const authors = chooseRicherAuthorList(existing.authors, incoming.authors);
  const year = primaryBiblio.year ?? secondaryBiblio.year;
  const journal =
    preferIncomingBiblio && incoming.journal && !isPreprintVenueName(incoming.journal)
      ? choosePreferredJournal(incoming.journal, existing.journal)
      : choosePreferredJournal(existing.journal, incoming.journal);
  const issn = primaryBiblio.issn ?? secondaryBiblio.issn;
  const volume = primaryBiblio.volume ?? secondaryBiblio.volume;
  const issue = primaryBiblio.issue ?? secondaryBiblio.issue;
  const pages = primaryBiblio.pages ?? secondaryBiblio.pages;
  const pmcid = existing.pmcid ?? incoming.pmcid;
  const pmid = existing.pmid ?? incoming.pmid;
  const arxivId = choosePreferredArxivId(existing.arxivId, incoming.arxivId);
  const openAlexId = existing.openAlexId ?? incoming.openAlexId;
  const venueMetrics = primaryBiblio.venueMetrics ?? secondaryBiblio.venueMetrics;

  const isRetracted = existing.isRetracted || incoming.isRetracted ? true : undefined;
  const editorialAlerts = mergeEditorialAlerts(existing.editorialAlerts, incoming.editorialAlerts);

  const referencedOpenAlexIds: string[] = [];
  for (const refId of [
    ...(existing.referencedOpenAlexIds ?? []),
    ...(incoming.referencedOpenAlexIds ?? []),
  ]) {
    const shortId = normalizeOpenAlexWorkId(refId);
    if (shortId && !referencedOpenAlexIds.includes(shortId)) {
      referencedOpenAlexIds.push(shortId);
      if (referencedOpenAlexIds.length >= 40) break;
    }
  }

  const hasPublishedJournal = hasFormalPublishedJournalMetadata({ doi, journal });
  const openAccessPdfUrl =
    choosePreferredOpenAccessPdfUrl(
      existing.openAccessPdfUrl,
      incoming.openAccessPdfUrl,
      hasPublishedJournal,
    ) ?? (arxivId ? `https://arxiv.org/pdf/${arxivId}` : undefined);
  const isOpenAccess = Boolean(
    existing.isOpenAccess || incoming.isOpenAccess || openAccessPdfUrl || arxivId,
  );

  const isPreprint = hasPublishedJournal
    ? undefined
    : existing.isPreprint || incoming.isPreprint
      ? true
      : undefined;

  const citationCount =
    existing.citationCount !== undefined && incoming.citationCount !== undefined
      ? Math.max(existing.citationCount, incoming.citationCount)
      : (existing.citationCount ?? incoming.citationCount);

  const abstractA = existing.abstract?.trim() ?? "";
  const abstractB = incoming.abstract?.trim() ?? "";
  const abstract = (abstractB.length > abstractA.length ? abstractB : abstractA) || undefined;

  const fullTextSnippets = mergeSnippets(existing.fullTextSnippets, incoming.fullTextSnippets);

  const matchedSources: PublicAcademicSourceID[] = [...existing.matchedSources];
  for (const src of incoming.matchedSources) {
    if (!matchedSources.includes(src)) matchedSources.push(src);
  }

  const matchedQueries: string[] = [...existing.matchedQueries];
  for (const q of incoming.matchedQueries) {
    if (!matchedQueries.includes(q)) matchedQueries.push(q);
  }

  const sourceContributions = buildOrMergeSourceContributions(existing, incoming);

  const url = doi ? `https://doi.org/${doi}` : (primaryBiblio.url ?? secondaryBiblio.url);
  const id = doi
    ? `doi:${normalizeDoi(doi)}`
    : pmcid
      ? `pmcid:${pmcid}`
      : arxivId
        ? `arxiv:${arxivId.replace(/v\d+$/i, "").toLowerCase()}`
        : existing.id;

  return finalizePublicItemProvenanceAndAccess({
    id,
    title,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(journal ? { journal } : {}),
    ...(issn ? { issn } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    ...(doi ? { doi } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(pmid ? { pmid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(openAlexId ? { openAlexId } : {}),
    ...(url ? { url } : {}),
    ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
    isOpenAccess,
    ...(Object.keys(sourceContributions).length > 0 ? { sourceContributions } : {}),
    ...(isPreprint ? { isPreprint: true } : {}),
    ...(isRetracted ? { isRetracted: true } : {}),
    ...(editorialAlerts.length > 0 ? { editorialAlerts } : {}),
    ...(venueMetrics ? { venueMetrics } : {}),
    ...(referencedOpenAlexIds.length > 0 ? { referencedOpenAlexIds } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(abstract ? { abstract } : {}),
    fullTextSnippets,
    matchedSources,
    matchedQueries,
    relevanceScore: Math.max(existing.relevanceScore, incoming.relevanceScore),
    ...(existing.localPreviewPaperId || incoming.localPreviewPaperId
      ? { localPreviewPaperId: existing.localPreviewPaperId ?? incoming.localPreviewPaperId }
      : {}),
    ...(existing.localPdfPath || incoming.localPdfPath
      ? { localPdfPath: existing.localPdfPath ?? incoming.localPdfPath }
      : {}),
  });
}

function canFuseByNormalizedTitle(
  existing: PublicLookupPaperItem,
  incoming: PublicLookupPaperItem,
  normTitle: string,
): boolean {
  const existingDoi = normalizeDoi(existing.doi);
  const incomingDoi = normalizeDoi(incoming.doi);

  if (
    existing.year !== undefined &&
    incoming.year !== undefined &&
    Math.abs(existing.year - incoming.year) > 2
  ) {
    return false;
  }

  if (!areFirstAuthorsCompatible(existing.authors, incoming.authors)) {
    return false;
  }

  if (!existingDoi || !incomingDoi || existingDoi === incomingDoi) {
    return normTitle.length >= 4;
  }

  const bridgesPreprint =
    isPreprintCandidateItem(existing) ||
    isPreprintCandidateItem(incoming) ||
    isPreprintCanonicalDoi(existingDoi) ||
    isPreprintCanonicalDoi(incomingDoi);

  return bridgesPreprint && normTitle.length >= 20;
}

/**
 * Deduplicates and fuses items across all public sources and queries by normalized DOI (primary key),
 * base arXiv ID, PMCID/PMID, and normalized chemical-script-folded NFKC alphanumeric title
 * (including cross-year preprint <-> formal peer-reviewed journal fusion within |Δyear| <= 2).
 */
export function deduplicateAndFusePublicItems(
  rawItems: readonly PublicLookupPaperItem[],
): PublicLookupPaperItem[] {
  const clusters: PublicLookupPaperItem[] = [];
  const byDoi = new Map<string, number>();
  const byArxiv = new Map<string, number>();
  const byPmcid = new Map<string, number>();
  const byPmid = new Map<string, number>();
  const byTitle = new Map<string, number[]>();

  const registerClusterKeys = (item: PublicLookupPaperItem, index: number) => {
    const normDoi = normalizeDoi(item.doi);
    if (normDoi && !byDoi.has(normDoi)) {
      byDoi.set(normDoi, index);
    }
    const bArxiv = baseArxivId(item.arxivId ?? arxivIdFromDoi(item.doi));
    if (bArxiv && !byArxiv.has(bArxiv)) {
      byArxiv.set(bArxiv, index);
    }
    const pmcid = normalizePmcidValue(item.pmcid);
    if (pmcid && !byPmcid.has(pmcid)) {
      byPmcid.set(pmcid, index);
    }
    const pmid = normalizePmidValue(item.pmid);
    if (pmid && !byPmid.has(pmid)) {
      byPmid.set(pmid, index);
    }
    const normTitle = normalizeTitleComparisonKey(item.title);
    if (normTitle.length >= 4) {
      const list = byTitle.get(normTitle);
      if (!list) {
        byTitle.set(normTitle, [index]);
      } else if (!list.includes(index)) {
        list.push(index);
      }
    }
  };

  for (const rawIncoming of rawItems) {
    const incoming = finalizePublicItemProvenanceAndAccess(rawIncoming);
    const normDoi = normalizeDoi(incoming.doi);
    const bArxiv = baseArxivId(incoming.arxivId ?? arxivIdFromDoi(incoming.doi));
    const pmcid = normalizePmcidValue(incoming.pmcid);
    const pmid = normalizePmidValue(incoming.pmid);
    const normTitle = normalizeTitleComparisonKey(incoming.title);

    const canShareSecondaryId = (candidateIdx: number): boolean => {
      const existing = clusters[candidateIdx]!;
      const existingDoi = normalizeDoi(existing.doi);
      return (
        !existingDoi ||
        !normDoi ||
        existingDoi === normDoi ||
        isPreprintCanonicalDoi(existingDoi) ||
        isPreprintCanonicalDoi(normDoi) ||
        isPreprintCandidateItem(existing) ||
        isPreprintCandidateItem(incoming)
      );
    };

    let matchIdx: number | undefined;
    if (normDoi && byDoi.has(normDoi)) {
      matchIdx = byDoi.get(normDoi);
    } else if (bArxiv && byArxiv.has(bArxiv)) {
      matchIdx = byArxiv.get(bArxiv);
    } else if (pmcid && byPmcid.has(pmcid) && canShareSecondaryId(byPmcid.get(pmcid)!)) {
      matchIdx = byPmcid.get(pmcid);
    } else if (pmid && byPmid.has(pmid) && canShareSecondaryId(byPmid.get(pmid)!)) {
      matchIdx = byPmid.get(pmid);
    } else if (normTitle.length >= 4 && byTitle.has(normTitle)) {
      for (const candidateIdx of byTitle.get(normTitle)!) {
        const existing = clusters[candidateIdx]!;
        if (canFuseByNormalizedTitle(existing, incoming, normTitle)) {
          matchIdx = candidateIdx;
          break;
        }
      }
    }

    if (matchIdx !== undefined) {
      const merged = fuseTwoPaperItems(clusters[matchIdx]!, incoming);
      clusters[matchIdx] = merged;
      registerClusterKeys(merged, matchIdx);
    } else {
      const newIdx = clusters.length;
      clusters.push(incoming);
      registerClusterKeys(incoming, newIdx);
    }
  }

  return clusters.map(finalizePublicItemProvenanceAndAccess);
}

export function scorePublicLookupPaper(
  item: PublicLookupPaperItem,
  primaryQuery: string,
  executedQueries: readonly string[],
): number {
  let score = 0;
  const primaryDoi = extractDoiQuery(primaryQuery);
  if (primaryDoi && item.doi && normalizeDoi(primaryDoi) === normalizeDoi(item.doi)) {
    score += 60;
  }

  const primaryKeywords = tokenizeQueryKeywords([primaryQuery]);
  const allKeywords = tokenizeQueryKeywords(executedQueries);
  const secondaryKeywords = allKeywords.filter((k) => !primaryKeywords.includes(k));

  const titleLower = item.title.normalize("NFKC").toLowerCase();
  const abstractLower = (item.abstract ?? "").normalize("NFKC").toLowerCase();
  const snippetsLower = item.fullTextSnippets
    .map((s) => `${s.section} ${s.text}`)
    .join(" ")
    .normalize("NFKC")
    .toLowerCase();

  const trimmedPhrase = primaryQuery.trim().normalize("NFKC").toLowerCase();
  if (trimmedPhrase.length >= 4 && titleLower.includes(trimmedPhrase)) {
    score += 10;
  }

  for (const kw of primaryKeywords) {
    if (titleLower.includes(kw)) score += 5;
    if (abstractLower.includes(kw)) score += 2;
    if (snippetsLower.includes(kw)) score += 1.5;
  }

  for (const kw of secondaryKeywords) {
    if (titleLower.includes(kw)) score += 2.2;
    if (abstractLower.includes(kw)) score += 0.9;
    if (snippetsLower.includes(kw)) score += 0.8;
  }

  if (abstractLower.length >= 80) {
    score += 1.5;
  }
  if (item.fullTextSnippets.length > 0) {
    score += 3 + Math.min(item.fullTextSnippets.length, 3) * 1.2;
  }

  // Multi-source corroboration + multi-query match + Open-Access + log(citations + 1)
  score += Math.max(0, item.matchedSources.length - 1) * 3.5;
  score += Math.max(0, item.matchedQueries.length - 1) * 1.5;
  if (item.isOpenAccess) score += 2.5;
  if (item.openAccessPdfUrl) score += 1.5;
  score += Math.log1p(Math.max(0, item.citationCount ?? 0)) * 1.25;

  return Math.round(score * 100) / 100;
}

type PreviewPaperWithMeta = Paper & {
  doi?: string;
  attachmentRole?: "main" | "supplement";
};

export interface PublicPaperLookupContext {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  localRecords?: readonly UnifiedLiteratureRecord[];
  library?: LibraryData;
  resolveLibraryPdfPath?: (paperId: string) => string | undefined;
}

function attachLocalLibraryLinks(
  items: readonly PublicLookupPaperItem[],
  context: PublicPaperLookupContext,
): PublicLookupPaperItem[] {
  const localRecords = context.localRecords ?? [];
  const libraryPapers = (context.library?.papers ?? []) as PreviewPaperWithMeta[];
  if (localRecords.length === 0 && libraryPapers.length === 0) {
    return items.map(finalizePublicItemProvenanceAndAccess);
  }

  const libraryIdSet = new Set(libraryPapers.map((p) => p.id));
  const previewByDoi = new Map<string, string>();
  const previewByTitle = new Map<string, string>();

  for (const paper of libraryPapers) {
    if (paper.attachmentRole === "supplement") continue;
    const normDoi = normalizeDoi(paper.doi);
    if (normDoi && !previewByDoi.has(normDoi)) {
      previewByDoi.set(normDoi, paper.id);
    }
    const normTitle = normalizeTitleComparisonKey(paper.title);
    if (normTitle.length >= 6 && !previewByTitle.has(normTitle)) {
      previewByTitle.set(normTitle, paper.id);
    }
  }

  const recordByDoi = new Map<string, UnifiedLiteratureRecord>();
  const recordByTitle = new Map<string, UnifiedLiteratureRecord>();
  for (const rec of localRecords) {
    const normDoi = normalizeDoi(rec.doi);
    if (normDoi && !recordByDoi.has(normDoi)) {
      recordByDoi.set(normDoi, rec);
    }
    const normTitle = normalizeTitleComparisonKey(rec.title);
    if (normTitle.length >= 6 && !recordByTitle.has(normTitle)) {
      recordByTitle.set(normTitle, rec);
    }
  }

  return items.map((item) => {
    const normDoi = normalizeDoi(item.doi);
    const normTitle = normalizeTitleComparisonKey(item.title);
    const matchedRecord =
      (normDoi ? recordByDoi.get(normDoi) : undefined) ??
      (normTitle.length >= 6 ? recordByTitle.get(normTitle) : undefined);

    const localPreviewPaperId =
      (matchedRecord?.previewPaperId && libraryIdSet.has(matchedRecord.previewPaperId)
        ? matchedRecord.previewPaperId
        : undefined) ??
      (normDoi ? previewByDoi.get(normDoi) : undefined) ??
      (normTitle.length >= 6 ? previewByTitle.get(normTitle) : undefined);

    let localPdfPath =
      matchedRecord?.pdfPath && existsSync(matchedRecord.pdfPath)
        ? matchedRecord.pdfPath
        : undefined;
    if (!localPdfPath && localPreviewPaperId && context.resolveLibraryPdfPath) {
      const candidatePath = context.resolveLibraryPdfPath(localPreviewPaperId);
      if (candidatePath && existsSync(candidatePath)) {
        localPdfPath = candidatePath;
      }
    }

    if (!localPreviewPaperId && !localPdfPath) {
      return finalizePublicItemProvenanceAndAccess(item);
    }
    return finalizePublicItemProvenanceAndAccess({
      ...item,
      ...(localPreviewPaperId ? { localPreviewPaperId } : {}),
      ...(localPdfPath ? { localPdfPath } : {}),
    });
  });
}

export function parseOpenAlexSourceVenueMetrics(rawSource: unknown): {
  metrics: PublicVenueMetrics;
  allIssns: string[];
} | undefined {
  const src = asRecord(rawSource);
  if (!src) return undefined;
  const sourceId = normalizeOpenAlexSourceId(src.id);
  const rawIssnArray = Array.isArray(src.issn) ? src.issn : [];
  const allIssns: string[] = [];
  const issnL = normalizeIssnValue(src.issn_l);
  if (issnL) allIssns.push(issnL);
  for (const val of rawIssnArray) {
    const norm = normalizeIssnValue(val);
    if (norm && !allIssns.includes(norm)) allIssns.push(norm);
  }
  const issn = issnL ?? allIssns[0];
  const displayName = stripJatsAndHtmlMarkup(src.display_name) || undefined;

  const summaryStats = asRecord(src.summary_stats);
  const rawCitedness = summaryStats?.["2yr_mean_citedness"];
  const twoYearMeanCitedness =
    typeof rawCitedness === "number" && Number.isFinite(rawCitedness) && rawCitedness >= 0
      ? Math.round(rawCitedness * 1000) / 1000
      : undefined;
  const hIndex = parseNonNegativeInt(summaryStats?.h_index);
  const worksCount = parseNonNegativeInt(src.works_count);
  const citedByCount = parseNonNegativeInt(src.cited_by_count);
  const isOa = typeof src.is_oa === "boolean" ? src.is_oa : undefined;

  if (!sourceId && !issn && !displayName) return undefined;
  return {
    metrics: {
      ...(sourceId ? { sourceId } : {}),
      ...(issn ? { issn } : {}),
      ...(displayName ? { displayName } : {}),
      ...(twoYearMeanCitedness !== undefined ? { twoYearMeanCitedness } : {}),
      ...(hIndex !== undefined ? { hIndex } : {}),
      ...(worksCount !== undefined ? { worksCount } : {}),
      ...(citedByCount !== undefined ? { citedByCount } : {}),
      ...(isOa !== undefined ? { isOa } : {}),
      sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
    },
    allIssns,
  };
}

function resolveOpenAlexItemSourceIdHint(item: PublicLookupPaperItem): string | undefined {
  return (
    (item.openAlexId ? openAlexVenueSourceHints.get(`work:${item.openAlexId}`) : undefined) ??
    (item.issn ? openAlexVenueSourceHints.get(`issn:${item.issn}`) : undefined) ??
    (item.journal
      ? openAlexVenueSourceHints.get(`journal:${item.journal.toLowerCase()}`)
      : undefined)
  );
}

function applyCachedOpenAlexVenueMetrics(
  items: readonly PublicLookupPaperItem[],
): PublicLookupPaperItem[] {
  if (items.length === 0 || openAlexVenueMetricsCache.size === 0) return [...items];
  return items.map((item) => {
    if (item.venueMetrics) return item;
    const hintSourceId = resolveOpenAlexItemSourceIdHint(item);
    const normIssn = normalizeIssnValue(item.issn);
    const cached =
      (hintSourceId ? openAlexVenueMetricsCache.get(`src:${hintSourceId}`) : undefined) ??
      (normIssn ? openAlexVenueMetricsCache.get(`issn:${normIssn}`) : undefined) ??
      (item.journal
        ? openAlexVenueMetricsCache.get(`journal:${item.journal.toLowerCase()}`)
        : undefined);
    if (!cached) return item;
    return {
      ...item,
      venueMetrics: cached,
      ...(!item.issn && cached.issn ? { issn: cached.issn } : {}),
    };
  });
}

async function enrichItemsWithOpenAlexVenueMetrics(
  items: readonly PublicLookupPaperItem[],
  fetchImpl: typeof fetch,
  callerSignal?: AbortSignal,
): Promise<PublicLookupPaperItem[]> {
  if (items.length === 0) return [];

  const uniqueSourceIds: string[] = [];
  const uniqueIssns: string[] = [];
  const venueKeysSeen = new Set<string>();

  for (const item of items) {
    if (item.venueMetrics) continue;
    if (venueKeysSeen.size >= 12) break;
    const hintSourceId = resolveOpenAlexItemSourceIdHint(item);
    const normIssn = normalizeIssnValue(item.issn);
    const venueKey = hintSourceId ? `src:${hintSourceId}` : normIssn ? `issn:${normIssn}` : "";
    if (!venueKey || venueKeysSeen.has(venueKey)) continue;
    venueKeysSeen.add(venueKey);
    if (hintSourceId && !uniqueSourceIds.includes(hintSourceId)) {
      uniqueSourceIds.push(hintSourceId);
    }
    if (normIssn && !uniqueIssns.includes(normIssn)) {
      uniqueIssns.push(normIssn);
    }
  }

  if (uniqueSourceIds.length === 0 && uniqueIssns.length === 0) {
    return [...items];
  }

  const filterExpr =
    uniqueSourceIds.length > 0
      ? `ids.openalex:${uniqueSourceIds.slice(0, 12).join("|")}`
      : `issn:${uniqueIssns.slice(0, 12).join("|")}`;
  const sourcesUrl = `https://api.openalex.org/sources?filter=${encodeURIComponent(filterExpr)}&per-page=25`;

  try {
    const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, sourcesUrl, {
      accept: "application/json",
      timeoutMs: VENUE_METRICS_TIMEOUT_MS,
      maxBytes: MAX_API_PAYLOAD_BYTES,
      callerSignal,
      allowedRedirectHosts: ["api.openalex.org"],
    });
    if (status !== 200 || !bodyText.trim()) return [...items];

    const root = asRecord(JSON.parse(bodyText));
    const rawList = Array.isArray(root?.results) ? root.results : [];
    if (rawList.length === 0) return [...items];

    const bySourceId = new Map<string, PublicVenueMetrics>();
    const byIssn = new Map<string, PublicVenueMetrics>();
    const byDisplayName = new Map<string, PublicVenueMetrics>();

    for (const rawSrc of rawList) {
      const parsed = parseOpenAlexSourceVenueMetrics(rawSrc);
      if (!parsed) continue;
      rememberOpenAlexVenueMetrics(parsed.metrics, parsed.allIssns);
      if (parsed.metrics.sourceId) {
        bySourceId.set(parsed.metrics.sourceId, parsed.metrics);
      }
      for (const issn of parsed.allIssns) {
        if (!byIssn.has(issn)) byIssn.set(issn, parsed.metrics);
        if (parsed.metrics.sourceId) {
          rememberOpenAlexVenueSourceHint(`issn:${issn}`, parsed.metrics.sourceId);
        }
      }
      if (parsed.metrics.displayName) {
        const key = parsed.metrics.displayName.toLowerCase();
        if (!byDisplayName.has(key)) byDisplayName.set(key, parsed.metrics);
        if (parsed.metrics.sourceId) {
          rememberOpenAlexVenueSourceHint(`journal:${key}`, parsed.metrics.sourceId);
        }
      }
    }

    return items.map((item) => {
      if (item.venueMetrics) return item;
      const hintSourceId = resolveOpenAlexItemSourceIdHint(item);
      const normIssn = normalizeIssnValue(item.issn);
      const matched =
        (hintSourceId ? bySourceId.get(hintSourceId) : undefined) ??
        (normIssn ? byIssn.get(normIssn) : undefined) ??
        (item.journal ? byDisplayName.get(item.journal.toLowerCase()) : undefined);
      if (!matched) return item;
      return {
        ...item,
        venueMetrics: matched,
        ...(!item.issn && matched.issn ? { issn: matched.issn } : {}),
      };
    });
  } catch {
    callerSignal?.throwIfAborted();
    return [...items];
  }
}

/**
 * Autonomous multi-query zero-key public academic paper lookup pipeline across all 7 sources:
 * OpenAlex, Crossref, Europe PMC (+ JATS fullTextXML snippets), PubMed, arXiv, Semantic Scholar, and DBLP.
 */
export async function runPublicPaperLookup(
  request: PublicPaperLookupRequest,
  context: PublicPaperLookupContext = {},
): Promise<PublicPaperLookupResponse> {
  const startedAt = Date.now();
  const fetchImpl = createDesktopPublicFetch(context.fetchImpl);
  const primaryQuery = typeof request.query === "string" ? request.query.trim() : "";

  const sourcesQueried: PublicAcademicSourceID[] = [];
  const requestedSources =
    request.sources && request.sources.length > 0 ? request.sources : ALL_PUBLIC_SOURCE_IDS;
  for (const src of requestedSources) {
    if (ALL_PUBLIC_SOURCE_IDS.includes(src) && !sourcesQueried.includes(src)) {
      sourcesQueried.push(src);
    }
  }
  if (sourcesQueried.length === 0) {
    sourcesQueried.push(...ALL_PUBLIC_SOURCE_IDS);
  }

  if (!primaryQuery) {
    return {
      query: "",
      executedQueries: [],
      sourcesQueried,
      items: [],
      traces: [],
      totalRawHits: 0,
      deduplicatedCount: 0,
      openAccessCount: 0,
      retractedOrAlertCount: 0,
      durationMs: 0,
    };
  }

  // Deduplicate queries case-insensitively, up to 4 unique queries total
  const executedQueries: string[] = [];
  const seenQueries = new Set<string>();
  for (const rawQ of [primaryQuery, ...(request.expandedQueries ?? [])]) {
    if (typeof rawQ !== "string") continue;
    const trimmed = rawQ.trim();
    if (!trimmed) continue;
    const key = trimmed.normalize("NFKC").toLowerCase();
    if (!seenQueries.has(key)) {
      seenQueries.add(key);
      executedQueries.push(trimmed);
    }
    if (executedQueries.length >= 4) break;
  }

  const limit = Math.min(Math.max(Math.trunc(request.limit ?? 20), 1), 60);
  const perSourceLimit = Math.min(
    Math.max(Math.ceil(limit / Math.max(1, executedQueries.length)) + 3, 6),
    15,
  );

  const hasEnglishQuery = executedQueries.some((q) => !/[\u4e00-\u9fff]/u.test(q));
  const preferredS2Query =
    executedQueries.find((q) => !/[\u4e00-\u9fff]/u.test(q)) ?? executedQueries[0]!;

  const pubmedEligibleQueries = hasEnglishQuery
    ? executedQueries.filter((q) => !/[\u4e00-\u9fff]/u.test(q))
    : executedQueries;
  const pubmedSubQueries = (
    pubmedEligibleQueries.length > 0 ? pubmedEligibleQueries : executedQueries
  ).slice(0, 2);

  // Fan out concurrently across (query, source) pairs via Promise.allSettled.
  // - Semantic Scholar enforces 1 RPS per IP -> coalesce to 1 query.
  // - PubMed NCBI E-Utilities enforces 3 RPS zero-key -> coalesce to <= 2 esearch sub-queries + 1 batched efetch XML call.
  const callSpecs: Array<{ query: string; source: PublicAcademicSourceID }> = [];
  for (const q of executedQueries) {
    for (const src of sourcesQueried) {
      if (src === "pubmed") continue;
      if (src === "semanticscholar" && q !== preferredS2Query) {
        continue;
      }
      callSpecs.push({ query: q, source: src });
    }
  }

  const shouldQueryPubmed = sourcesQueried.includes("pubmed");
  const [settled, pubmedOutcome] = await Promise.all([
    Promise.allSettled(
      callSpecs.map((spec) =>
        querySinglePublicSource(
          spec.source,
          spec.query,
          spec.source === "semanticscholar" ? Math.min(Math.max(limit, 10), 20) : perSourceLimit,
          fetchImpl,
          context.signal,
          {
            hasEnglishSibling: hasEnglishQuery,
            yearFrom: request.yearFrom,
            yearTo: request.yearTo,
          },
        ),
      ),
    ),
    shouldQueryPubmed
      ? queryPubmedCoalesced(pubmedSubQueries, perSourceLimit, fetchImpl, context.signal, {
          hasEnglishSibling: hasEnglishQuery,
          yearFrom: request.yearFrom,
          yearTo: request.yearTo,
        })
      : Promise.resolve({ items: [] as PublicLookupPaperItem[], traces: [] as PublicSourceTraceEntry[] }),
  ]);

  const rawItems: PublicLookupPaperItem[] = [];
  const traces: PublicSourceTraceEntry[] = [];

  settled.forEach((outcome, index) => {
    const spec = callSpecs[index];
    if (outcome.status === "fulfilled") {
      traces.push(outcome.value.trace);
      rawItems.push(...outcome.value.items);
    } else {
      traces.push({
        source: spec.source,
        query: spec.query,
        status: "error",
        count: 0,
        durationMs: 0,
        message:
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
      });
    }
  });

  if (shouldQueryPubmed) {
    traces.push(...pubmedOutcome.traces);
    rawItems.push(...pubmedOutcome.items);
  }

  const totalRawHits = rawItems.length;
  let fused = deduplicateAndFusePublicItems(rawItems);

  // Apply yearFrom / yearTo / openAccessOnly filters
  if (request.yearFrom !== undefined) {
    fused = fused.filter((item) => item.year !== undefined && item.year >= request.yearFrom!);
  }
  if (request.yearTo !== undefined) {
    fused = fused.filter((item) => item.year !== undefined && item.year <= request.yearTo!);
  }
  if (request.openAccessOnly) {
    fused = fused.filter((item) => item.isOpenAccess);
  }

  // Filter zero-overlap off-topic items on multi-keyword topic searches
  const isExactIdLookup =
    Boolean(extractDoiQuery(primaryQuery)) || Boolean(normalizeArxivIdValue(primaryQuery));
  const topicKeywords = tokenizeQueryKeywords(executedQueries);
  if (!isExactIdLookup && topicKeywords.length >= 2 && fused.length > 3) {
    const overlapping = fused.filter((item) => {
      const hay = `${item.title} ${item.abstract ?? ""}`.normalize("NFKC").toLowerCase();
      return topicKeywords.some((kw) => hay.includes(kw));
    });
    if (overlapping.length > 0) {
      fused = overlapping;
    }
  }

  const totalDeduplicatedPool = fused.length;

  // Preliminary scoring to pick top 4 Open-Access PMCID candidates for Europe PMC JATS fullTextXML extraction
  fused = fused
    .map((item) => ({
      ...item,
      relevanceScore: scorePublicLookupPaper(item, primaryQuery, executedQueries),
    }))
    .sort(
      (a, b) =>
        b.relevanceScore - a.relevanceScore ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        (b.year ?? 0) - (a.year ?? 0),
    );

  const isSingleSource = sourcesQueried.length === 1;
  const singleSource = isSingleSource ? sourcesQueried[0] : undefined;

  const epmcNetworkTraces = traces.filter(
    (t) => t.source === "europepmc" && !t.message?.includes("合并覆盖"),
  );
  const epmcReachable =
    epmcNetworkTraces.length === 0 ||
    epmcNetworkTraces.some((t) => t.status === "ok");

  const allowEuropePmcSnippets =
    request.includeFullTextSnippets !== false &&
    epmcReachable &&
    (!isSingleSource ||
      singleSource === "europepmc" ||
      (singleSource !== "arxiv" && singleSource !== "dblp"));

  if (allowEuropePmcSnippets) {
    const snippetTargets: Array<{ index: number; pmcid: string }> = [];
    for (let i = 0; i < fused.length && snippetTargets.length < 4; i += 1) {
      const candidate = fused[i];
      if (
        candidate.isOpenAccess &&
        candidate.pmcid &&
        VALID_PMCID_PATTERN.test(candidate.pmcid)
      ) {
        snippetTargets.push({ index: i, pmcid: candidate.pmcid });
      }
    }

    if (snippetTargets.length > 0) {
      const snippetQuery = executedQueries.join(" ");
      const snippetOutcomes = await Promise.allSettled(
        snippetTargets.map((target) =>
          fetchEuropePmcFullTextSnippets(
            target.pmcid,
            snippetQuery,
            fetchImpl,
            context.signal,
          ),
        ),
      );

      snippetOutcomes.forEach((res, idx) => {
        if (res.status === "fulfilled" && res.value.length > 0) {
          const itemIdx = snippetTargets[idx].index;
          const prev = fused[itemIdx];
          fused[itemIdx] = {
            ...prev,
            fullTextSnippets: mergeSnippets(prev.fullTextSnippets, res.value),
          };
        }
      });
    }
  }

  // Final relevance scoring, sorting, limit slicing, OpenAlex venue metrics enrichment, and local Preview cross-referencing
  let scoredAndSorted = fused
    .map((item) => ({
      ...item,
      relevanceScore: scorePublicLookupPaper(item, primaryQuery, executedQueries),
    }))
    .sort(
      (a, b) =>
        b.relevanceScore - a.relevanceScore ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        (b.year ?? 0) - (a.year ?? 0),
    )
    .slice(0, limit);

  const shouldFetchVenueMetricsOverNetwork =
    scoredAndSorted.length > 0 &&
    (isSingleSource && singleSource !== "openalex"
      ? request.includeVenueMetrics === true
      : request.includeVenueMetrics !== false);

  if (shouldFetchVenueMetricsOverNetwork) {
    scoredAndSorted = await enrichItemsWithOpenAlexVenueMetrics(
      scoredAndSorted,
      fetchImpl,
      context.signal,
    );
  } else if (request.includeVenueMetrics !== false && scoredAndSorted.length > 0) {
    scoredAndSorted = applyCachedOpenAlexVenueMetrics(scoredAndSorted);
  }

  const items = attachLocalLibraryLinks(scoredAndSorted, context);
  const deduplicatedCount = Math.max(items.length, totalDeduplicatedPool);
  const openAccessCount = items.filter((item) => item.isOpenAccess).length;
  const retractedOrAlertCount = items.filter((item) =>
    Boolean(item.isRetracted || (item.editorialAlerts && item.editorialAlerts.length > 0)),
  ).length;

  return {
    query: primaryQuery,
    executedQueries,
    sourcesQueried,
    items,
    traces,
    totalRawHits,
    deduplicatedCount,
    openAccessCount,
    retractedOrAlertCount,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

async function saveVerifiedEuropePmcPdf(
  fetchImpl: typeof fetch,
  pmcidValue: string,
  saveRoot: string,
  callerSignal?: AbortSignal,
): Promise<{ path: string; source: string; detail: string; supplements: LiteratureSupplementItem[] }> {
  const pmcid = normalizePmcidValue(pmcidValue);
  if (!pmcid || !VALID_PMCID_PATTERN.test(pmcid)) {
    throw new Error("无效的 PMCID 标识符。");
  }
  const timeout = AbortSignal.timeout(45_000);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
  signal.throwIfAborted();

  const endpoint = `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`;
  let response = await fetchImpl(endpoint, {
    method: "GET",
    headers: {
      Accept: "application/pdf",
      "User-Agent": PUBLIC_LOOKUP_USER_AGENT,
    },
    credentials: "omit",
    redirect: "manual",
    signal,
  });

  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const loc = response.headers.get("location") ?? "";
    await response.body?.cancel().catch(() => undefined);
    const nextUrl = new URL(loc, endpoint);
    if (
      nextUrl.protocol !== "https:" ||
      nextUrl.hostname.toLowerCase() !== "europepmc.org" ||
      nextUrl.port ||
      nextUrl.username ||
      nextUrl.password
    ) {
      throw new Error("Europe PMC 返回了非预期的外部重定向。");
    }
    response = await fetchImpl(nextUrl.href, {
      method: "GET",
      headers: {
        Accept: "application/pdf",
        "User-Agent": PUBLIC_LOOKUP_USER_AGENT,
      },
      credentials: "omit",
      redirect: "error",
      signal,
    });
  }

  checkPublicResponse(response);
  const bytes = await readBoundedBuffer(response, MAX_PDF_BYTES);

  if (
    bytes.byteLength < 16 ||
    !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    !bytes.subarray(-2048).includes("%%EOF")
  ) {
    throw new Error("Europe PMC 返回的内容不是完整有效的 PDF 文档。");
  }

  const name = `europepmc-${pmcid}`;
  await mkdir(saveRoot, { recursive: true });
  const root = await realpath(saveRoot);
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  const resolvedDir = await realpath(dir);
  if (dirname(resolvedDir) !== root || resolvedDir !== dir) {
    throw new Error("文献路径不在所选下载目录中。");
  }
  const filePath = join(dir, `${name}.pdf`);
  signal.throwIfAborted();

  try {
    await atomicWriteFile(filePath, bytes, { replace: false });
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== "EEXIST" ||
      (await realpath(filePath)) !== filePath ||
      !(await readFile(filePath)).equals(bytes)
    ) {
      throw error;
    }
  }

  return {
    path: filePath,
    source: "europepmc-oa",
    detail: `Europe PMC Open Access · ${pmcid}`,
    supplements: [],
  };
}

function deriveVerifiedIdsFromTrustedHintUrl(openAccessPdfUrl?: string): {
  arxivId?: string;
  pmcid?: string;
} {
  const cleanUrl = cleanHttpsUrl(openAccessPdfUrl);
  if (!cleanUrl) return {};
  try {
    const parsed = new URL(cleanUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === "arxiv.org" || host === "export.arxiv.org") {
      const m = /^\/pdf\/(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)(?:\.pdf)?$/i.exec(parsed.pathname);
      if (m) return { arxivId: m[1] };
    }
    if (host === "europepmc.org" || host === "www.ebi.ac.uk") {
      const accid = parsed.searchParams.get("accid");
      const fromParam = normalizePmcidValue(accid ?? undefined);
      if (fromParam) return { pmcid: fromParam };
      const pathMatch = /\/(PMC[1-9]\d{1,11})(?:\/|$)/i.exec(parsed.pathname);
      if (pathMatch) return { pmcid: pathMatch[1].toUpperCase() };
    }
  } catch {
    // Ignore malformed hint URL; never fetch it directly.
  }
  return {};
}

export interface FetchPublicPaperPdfOptions {
  saveRoot: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onSavedPdf?: (saved: {
    pdfPath: string;
    pdfSha256: string;
    source: string;
    detail: string;
    isPreprint?: boolean;
    supplements: LiteratureSupplementItem[];
  }) => Promise<{
    recordId: string;
    previewPaperId?: string;
    alreadyInPreview?: boolean;
  }>;
}

/**
 * Verified zero-cookie, zero-arbitrary-URL public Open-Access PDF retriever.
 * Tries in strict verified order:
 *  1. arXiv (`arxivId` or `10.48550/arxiv.*` via `openArticle`)
 *  2. NCBI PMC OA S3 bucket (`pmcid` + `doi` via `openArticle` with MD5 check) / JOSS
 *  3. Verified institutional & preprint repositories (`articleProvider(doi)` via `openRepositoryArticle`)
 *  4. OpenAlex verified OA locations across trusted `pdfOrigins` (`openIndexedArticle`)
 *  5. Europe PMC verified backend PDF (`pmcid` -> `ptpmcrender.fcgi`, `%PDF-` & `%%EOF` verified)
 */
export async function fetchPublicPaperPdf(
  request: PublicPaperFetchPdfRequest,
  options: FetchPublicPaperPdfOptions,
): Promise<PublicPaperFetchPdfResult> {
  const fetchImpl = createDesktopPublicFetch(options.fetchImpl);
  const cleanDoi = cleanDisplayDoi(request.doi) || undefined;
  const normDoi = normalizeDoi(cleanDoi);
  const hinted = deriveVerifiedIdsFromTrustedHintUrl(request.openAccessPdfUrl);

  const arxivId =
    normalizeArxivIdValue(request.arxivId) ??
    arxivIdFromDoi(cleanDoi) ??
    hinted.arxivId;
  const pmcid = normalizePmcidValue(request.pmcid) ?? hinted.pmcid;

  const landingUrl = cleanDoi
    ? `https://doi.org/${cleanDoi}`
    : arxivId
      ? `https://arxiv.org/abs/${arxivId}`
      : pmcid
        ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
        : undefined;

  let saved:
    | {
        path: string;
        source: string;
        detail: string;
        supplements: LiteratureSupplementItem[];
        isPreprint?: boolean;
      }
    | undefined;

  // 1. arXiv verified PDF
  if (!saved && arxivId) {
    try {
      const arxivDoi = `10.48550/arxiv.${arxivId}`;
      const res = await openArticle(fetchImpl, arxivDoi, undefined, options.saveRoot, options.signal);
      if (res) {
        saved = { ...res, isPreprint: true };
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 2. NCBI PMC OA S3 bucket (with MD5 check) or JOSS via openArticle
  if (!saved && cleanDoi && !isArxivCanonicalDoi(cleanDoi) && (pmcid || /^10\.21105\/joss\./i.test(normDoi))) {
    try {
      const res = await openArticle(fetchImpl, cleanDoi, pmcid, options.saveRoot, options.signal);
      if (res) {
        saved = res;
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 3. Verified preprint & institutional repositories (Zenodo, bioRxiv/medRxiv, ChemRxiv, OSF, ResearchSquare, TechRxiv, JSS, TMU, Iowa State)
  if (!saved && normDoi && articleProvider(normDoi)) {
    try {
      const res = await openRepositoryArticle(fetchImpl, cleanDoi!, options.saveRoot, options.signal);
      if (res) {
        saved = res;
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 4. OpenAlex verified OA location across allowlisted scientific `pdfOrigins`
  if (!saved && cleanDoi && !isArxivCanonicalDoi(cleanDoi)) {
    try {
      const res = await openIndexedArticle(fetchImpl, cleanDoi, options.saveRoot, options.signal);
      if (res) {
        saved = res;
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 5. Europe PMC verified backend PDF when valid PMCID is present
  if (!saved && pmcid && VALID_PMCID_PATTERN.test(pmcid)) {
    try {
      saved = await saveVerifiedEuropePmcPdf(fetchImpl, pmcid, options.saveRoot, options.signal);
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  if (!saved) {
    return {
      ok: false,
      error: "当前公开开放获取渠道暂未提供该论文的直接 PDF，可打开原文页核对。",
      ...(landingUrl ? { landingUrl } : {}),
    };
  }

  const pdfBytes = await readFile(saved.path);
  const pdfSha256 = createHash("sha256").update(pdfBytes).digest("hex");

  if (options.onSavedPdf) {
    const linked = await options.onSavedPdf({
      pdfPath: saved.path,
      pdfSha256,
      source: saved.source,
      detail: saved.detail,
      isPreprint: saved.isPreprint,
      supplements: saved.supplements,
    });
    return {
      ok: true,
      source: saved.source,
      detail: saved.detail,
      pdfPath: saved.path,
      recordId: linked.recordId,
      ...(linked.previewPaperId ? { previewPaperId: linked.previewPaperId } : {}),
      ...(linked.alreadyInPreview !== undefined
        ? { alreadyInPreview: linked.alreadyInPreview }
        : {}),
    };
  }

  return {
    ok: true,
    source: saved.source,
    detail: saved.detail,
    pdfPath: saved.path,
  };
}

/**
 * Converts a `PublicLookupPaperItem` into a `UnifiedLiteratureRecord` for seamless storage
 * and deduplication inside `LiteratureStore`.
 */
export function publicItemToUnifiedRecord(
  item: PublicLookupPaperItem,
  now = new Date().toISOString(),
): UnifiedLiteratureRecord {
  const base = normalizeRawPaperSearchRecord({
    doi: item.doi ?? "",
    pmid: item.pmid,
    pmcid: item.pmcid,
    arxivId: item.arxivId,
    paperId: item.doi || item.arxivId || item.pmcid || item.id,
    title: item.title,
    authors: item.authors,
    journal: item.journal ?? "",
    year: item.year,
    volume: item.volume,
    issue: item.issue,
    pages: item.pages,
    abstract: item.abstract ?? "",
    sources: item.matchedSources,
    url: item.url,
    pdfUrl: item.openAccessPdfUrl,
    citationCount: item.citationCount,
    isPreprint: item.isPreprint,
  });

  return {
    ...base,
    ...(item.doi
      ? {
          verified: {
            doiVerified: true,
            verifiedAt: now,
            verifiedSources: [...item.matchedSources],
          },
        }
      : {}),
    ...(item.localPreviewPaperId ? { previewPaperId: item.localPreviewPaperId } : {}),
    ...(item.localPdfPath
      ? { pdfPath: item.localPdfPath, downloadStatus: "downloaded" }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Zero-CLI public API DOI verification fallback across Crossref and OpenAlex.
 */
export async function verifyDoisViaPublicApis(
  dois: readonly string[],
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LiteratureDoiVerifyResponse> {
  const verifiedAt = new Date().toISOString();
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of dois) {
    const display = cleanDisplayDoi(raw);
    const norm = normalizeDoi(display);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      cleaned.push(display);
    }
    if (cleaned.length >= 50) break;
  }

  if (cleaned.length === 0) {
    return {
      requested: [],
      found: [],
      notFound: [],
      lookupFailed: [],
      verifiedAt,
    };
  }

  const found: UnifiedLiteratureRecord[] = [];
  const notFound: string[] = [];
  const lookupFailed: string[] = [];

  const results = await Promise.all(
    cleaned.map(async (targetDoi) => {
      const normTarget = normalizeDoi(targetDoi);
      const [oaRes, crRes] = await Promise.all([
        querySinglePublicSource("openalex", targetDoi, 1, fetchImpl, signal),
        querySinglePublicSource("crossref", targetDoi, 1, fetchImpl, signal),
      ]);

      const matchingItems = [...oaRes.items, ...crRes.items].filter(
        (item) => normalizeDoi(item.doi) === normTarget,
      );

      if (matchingItems.length > 0) {
        const fused = deduplicateAndFusePublicItems(matchingItems)[0];
        const rec = publicItemToUnifiedRecord(fused, verifiedAt);
        return { kind: "found" as const, doi: targetDoi, record: rec };
      }

      const bothErrored =
        oaRes.trace.status !== "ok" && crRes.trace.status !== "ok";
      if (bothErrored) {
        return { kind: "failed" as const, doi: targetDoi };
      }
      return { kind: "not_found" as const, doi: targetDoi };
    }),
  );

  for (const res of results) {
    if (res.kind === "found") found.push(res.record);
    else if (res.kind === "failed") lookupFailed.push(res.doi);
    else notFound.push(res.doi);
  }

  return {
    requested: cleaned,
    found: deduplicateSearchRecords(found),
    notFound,
    lookupFailed,
    verifiedAt,
  };
}

/**
 * Zero-key public full-text snippet search fallback powered by Europe PMC JATS `fullTextXML`
 * and open academic abstracts when `SEMANTIC_SCHOLAR_API_KEY` or `PaperSearch` CLI is absent.
 */
export async function searchSnippetsViaPublicApis(
  request: LiteratureSnippetRequest,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LiteratureSnippetResponse> {
  const query = request.query.trim();
  if (!query) {
    throw new Error("请输入正文片段检索关键词或科研问题。");
  }

  const limit = Math.min(Math.max(request.limit ?? 15, 1), 40);
  let yearFrom: number | undefined;
  let yearTo: number | undefined;
  if (request.year?.trim()) {
    const rangeMatch = /^(\d{4})\s*-\s*(\d{4})?$/.exec(request.year.trim());
    if (rangeMatch) {
      yearFrom = Number(rangeMatch[1]);
      if (rangeMatch[2]) yearTo = Number(rangeMatch[2]);
    } else if (/^\d{4}$/.test(request.year.trim())) {
      yearFrom = Number(request.year.trim());
      yearTo = yearFrom;
    }
  }

  const lookup = await runPublicPaperLookup(
    {
      query,
      sources: ["europepmc", "openalex", "arxiv", "crossref"],
      limit: Math.min(limit, 20),
      ...(yearFrom !== undefined ? { yearFrom } : {}),
      ...(yearTo !== undefined ? { yearTo } : {}),
      includeFullTextSnippets: true,
    },
    { fetchImpl, signal },
  );

  const items: LiteratureSnippetItem[] = [];
  let bodyCount = 0;
  let abstractCount = 0;

  for (const paper of lookup.items) {
    if (
      request.minCitationCount !== undefined &&
      (paper.citationCount ?? 0) < request.minCitationCount
    ) {
      continue;
    }
    if (
      request.venue?.trim() &&
      !(paper.journal ?? "").toLowerCase().includes(request.venue.trim().toLowerCase())
    ) {
      continue;
    }

    const paperMeta: LiteratureSnippetItem["paper"] = {
      paperId: paper.doi || paper.pmcid || paper.arxivId || paper.id,
      ...(paper.doi ? { doi: paper.doi } : {}),
      title: paper.title,
      authors: paper.authors,
      ...(paper.year !== undefined ? { year: paper.year } : {}),
      ...(paper.journal ? { journal: paper.journal } : {}),
      ...(paper.citationCount !== undefined ? { citationCount: paper.citationCount } : {}),
      ...(paper.url ? { url: paper.url } : {}),
    };

    if (paper.fullTextSnippets.length > 0) {
      for (let idx = 0; idx < paper.fullTextSnippets.length && items.length < limit; idx += 1) {
        const snip = paper.fullTextSnippets[idx];
        bodyCount += 1;
        items.push({
          id: `${paper.id}-body-${idx}`,
          contentKind: "body",
          section: snip.section,
          text: snip.text,
          score: paper.relevanceScore,
          paper: paperMeta,
        });
      }
    } else if (paper.abstract && items.length < limit) {
      abstractCount += 1;
      items.push({
        id: `${paper.id}-abs`,
        contentKind: "abstract",
        section: "Abstract",
        text: paper.abstract.slice(0, 560),
        score: paper.relevanceScore,
        paper: paperMeta,
      });
    }

    if (items.length >= limit) break;
  }

  return {
    query,
    total: items.length,
    bodyCount,
    abstractCount,
    titleCount: 0,
    requiresApiKey: false,
    configured: true,
    message:
      items.length > 0
        ? `已通过 Europe PMC 与 OpenAlex 公开接口检索到 ${items.length} 条原文与摘要片段（其中开放全文段落 ${bodyCount} 条）。`
        : "公开学术接口未检索到匹配的开放全文或摘要片段。",
    items,
  };
}

function openAlexWorkToCitationItem(
  rawWork: unknown,
  fallbackId: string,
): LiteratureCitationItem | undefined {
  const work = asRecord(rawWork);
  if (!work) return undefined;
  const title = stripJatsAndHtmlMarkup(work.display_name ?? work.title);
  if (!title) return undefined;
  const doi = cleanDisplayDoi(typeof work.doi === "string" ? work.doi : undefined) || undefined;
  const workId =
    typeof work.id === "string"
      ? work.id.replace(/^https?:\/\/openalex\.org\//i, "").trim()
      : fallbackId;
  const authorships = Array.isArray(work.authorships) ? work.authorships : [];
  const authors = authorships
    .map((a) => stripJatsAndHtmlMarkup(asRecord(asRecord(a)?.author)?.display_name))
    .filter(Boolean);
  const year = parseValidYear(work.publication_year);
  const venue =
    stripJatsAndHtmlMarkup(asRecord(asRecord(work.primary_location)?.source)?.display_name) ||
    undefined;
  const citationCount = parseNonNegativeInt(work.cited_by_count) ?? 0;
  const refWorks = Array.isArray(work.referenced_works) ? work.referenced_works.length : 0;

  return {
    paperId: workId || doi || fallbackId,
    ...(doi ? { doi } : {}),
    title,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(venue ? { venue } : {}),
    citationCount,
    referenceCount: refWorks,
    url: doi ? `https://doi.org/${doi}` : cleanHttpsUrl(work.id),
    source: "openalex",
  };
}

/**
 * Zero-key public API citation & reference lookup fallback via OpenAlex and Crossref.
 */
export async function lookupCitationsViaPublicApis(
  request: LiteratureCitationLookupRequest,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LiteratureCitationResponse> {
  const queriedAt = new Date().toISOString();
  const cleanDoi =
    cleanDisplayDoi(request.doi) ||
    (request.arxivId?.trim()
      ? `10.48550/arxiv.${request.arxivId.trim().replace(/^arXiv:/i, "").replace(/v\d+$/i, "")}`
      : "");
  const rawPaperId = request.paperId?.trim() ?? "";
  const doiFromPaperId = extractDoiQuery(rawPaperId);
  const targetDoi = cleanDoi || (doiFromPaperId ? cleanDisplayDoi(doiFromPaperId) : "");

  if (!targetDoi && !rawPaperId) {
    throw new Error("请提供 DOI、arXiv ID 或 Paper ID 以追踪引文关系。");
  }

  const wantReferences = request.relation === "references" || request.relation === "both";
  const wantCitations = request.relation === "citations" || request.relation === "both";

  const openAlexLookupUrl = targetDoi
    ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normalizeDoi(targetDoi))}`
    : /^W\d+$/i.test(rawPaperId)
      ? `https://api.openalex.org/works/${encodeURIComponent(rawPaperId.toUpperCase())}`
      : undefined;

  let openAlexWork: Record<string, unknown> | undefined;
  if (openAlexLookupUrl) {
    try {
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, openAlexLookupUrl, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal: signal,
        allowedRedirectHosts: ["api.openalex.org"],
      });
      if (status === 200 && bodyText.trim()) {
        openAlexWork = asRecord(JSON.parse(bodyText));
      }
    } catch {
      signal?.throwIfAborted();
    }
  }

  const targetTitle = stripJatsAndHtmlMarkup(openAlexWork?.display_name ?? openAlexWork?.title) || undefined;
  const openAlexWorkId =
    typeof openAlexWork?.id === "string"
      ? openAlexWork.id.replace(/^https?:\/\/openalex\.org\//i, "").trim()
      : undefined;
  const citedByCount = parseNonNegativeInt(openAlexWork?.cited_by_count);

  let references: LiteratureCitationList | undefined;
  let citations: LiteratureCitationList | undefined;

  if (wantReferences) {
    const refIds = Array.isArray(openAlexWork?.referenced_works)
      ? openAlexWork.referenced_works
          .map((r) =>
            typeof r === "string" ? r.replace(/^https?:\/\/openalex\.org\//i, "").trim() : "",
          )
          .filter((id) => /^W\d+$/i.test(id))
      : [];

    if (refIds.length > 0) {
      try {
        const batchIds = refIds.slice(0, 35).join("|");
        const refUrl = `https://api.openalex.org/works?filter=openalex:${encodeURIComponent(batchIds)}&per-page=35`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, refUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: signal,
          allowedRedirectHosts: ["api.openalex.org"],
        });
        const results =
          status === 200 && bodyText.trim()
            ? (asRecord(JSON.parse(bodyText))?.results as unknown[] | undefined) ?? []
            : [];
        const papers = results
          .map((w, i) => openAlexWorkToCitationItem(w, `ref-${i}`))
          .filter((item): item is LiteratureCitationItem => Boolean(item));
        references = {
          target: targetDoi || openAlexWorkId || rawPaperId,
          relation: "references",
          provider: "openalex",
          total: refIds.length,
          notes:
            refIds.length > papers.length
              ? [`公开接口已返回前 ${papers.length} / ${refIds.length} 篇参考文献。`]
              : [],
          papers,
        };
      } catch {
        signal?.throwIfAborted();
      }
    }

    // Fallback to Crossref deposited reference list when OpenAlex referenced_works is empty
    if ((!references || references.papers.length === 0) && targetDoi) {
      try {
        const crUrl = `https://api.crossref.org/works/${encodeURIComponent(targetDoi)}`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, crUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: signal,
          allowedRedirectHosts: ["api.crossref.org"],
        });
        const msg = status === 200 && bodyText.trim() ? asRecord(asRecord(JSON.parse(bodyText))?.message) : undefined;
        const rawRefs = Array.isArray(msg?.reference) ? msg.reference : [];
        const papers: LiteratureCitationItem[] = [];
        rawRefs.slice(0, 50).forEach((rawRef, index) => {
          const r = asRecord(rawRef);
          if (!r) return;
          const refDoi = cleanDisplayDoi(typeof r.DOI === "string" ? r.DOI : undefined) || undefined;
          const refTitle =
            stripJatsAndHtmlMarkup(r["article-title"] ?? r["volume-title"] ?? r.unstructured) ||
            refDoi;
          if (!refTitle) return;
          const author = stripJatsAndHtmlMarkup(r.author);
          const year = parseValidYear(r.year);
          const venue = stripJatsAndHtmlMarkup(r["journal-title"]) || undefined;
          papers.push({
            paperId: refDoi ?? `crossref-ref-${index + 1}`,
            ...(refDoi ? { doi: refDoi } : {}),
            title: refTitle,
            authors: author ? [author] : [],
            ...(year !== undefined ? { year } : {}),
            ...(venue ? { venue } : {}),
            citationCount: 0,
            referenceCount: 0,
            ...(refDoi ? { url: `https://doi.org/${refDoi}` } : {}),
            source: "crossref",
            number: index + 1,
          });
        });
        references = {
          target: targetDoi,
          relation: "references",
          provider: "crossref",
          total: rawRefs.length,
          notes: [],
          papers,
        };
      } catch {
        signal?.throwIfAborted();
      }
    }

    if (!references) {
      references = {
        target: targetDoi || rawPaperId,
        relation: "references",
        provider: "openalex",
        total: 0,
        notes: ["公开引文索引中暂未收录该文献的参考文献列表。"],
        papers: [],
      };
    }
  }

  if (wantCitations) {
    if (openAlexWorkId) {
      try {
        const citesUrl = `https://api.openalex.org/works?filter=cites:${encodeURIComponent(openAlexWorkId)}&per-page=30&sort=cited_by_count:desc`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, citesUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: signal,
          allowedRedirectHosts: ["api.openalex.org"],
        });
        const parsedObj = status === 200 && bodyText.trim() ? asRecord(JSON.parse(bodyText)) : undefined;
        const results = Array.isArray(parsedObj?.results) ? parsedObj.results : [];
        const metaTotal = parseNonNegativeInt(asRecord(parsedObj?.meta)?.count);
        const papers = results
          .map((w, i) => openAlexWorkToCitationItem(w, `cit-${i}`))
          .filter((item): item is LiteratureCitationItem => Boolean(item));
        citations = {
          target: targetDoi || openAlexWorkId,
          relation: "citations",
          provider: "openalex",
          total: metaTotal ?? citedByCount ?? papers.length,
          ...(citedByCount !== undefined ? { citedByCount } : {}),
          notes: [],
          papers,
        };
      } catch {
        signal?.throwIfAborted();
      }
    }

    if (!citations) {
      citations = {
        target: targetDoi || rawPaperId,
        relation: "citations",
        provider: "openalex",
        total: citedByCount ?? 0,
        ...(citedByCount !== undefined ? { citedByCount } : {}),
        notes: ["公开引文索引中暂未查到施引文献明细。"],
        papers: [],
      };
    }
  }

  return {
    ...(targetDoi ? { targetDoi } : {}),
    ...(targetTitle ? { targetTitle } : {}),
    ...(references ? { references } : {}),
    ...(citations ? { citations } : {}),
    queriedAt,
  };
}

const BIB_TITLE_FUNCTION_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "under",
  "onto",
  "upon",
  "of",
  "in",
  "on",
  "to",
  "by",
  "at",
  "an",
  "as",
  "or",
  "a",
]);

function tokenizeBibliographyTitle(title: string): string[] {
  const norm = normalizeTitleComparisonKey(title);
  if (!norm) return [];
  const rawTokens: string[] = [];
  for (const seg of norm.split(/\s+/)) {
    if (!seg) continue;
    if (/[\u4e00-\u9fff]/u.test(seg)) {
      const chars = Array.from(seg);
      if (chars.length === 1) {
        rawTokens.push(chars[0]!);
      } else {
        for (let i = 0; i < chars.length - 1; i += 1) {
          rawTokens.push(`${chars[i]}${chars[i + 1]}`);
        }
      }
    } else if (seg.length >= 1) {
      rawTokens.push(seg);
    }
  }
  const contentTokens = rawTokens.filter(
    (tok) => tok.length >= 2 && !BIB_TITLE_FUNCTION_WORDS.has(tok),
  );
  const chosen = contentTokens.length >= 2 ? contentTokens : rawTokens;
  return Array.from(new Set(chosen));
}

/**
 * Computes normalized token Dice similarity (`[0, 1]`) between two academic paper titles
 * for bibliography verification and title-DOI mismatch detection.
 */
export function computeBibliographyTitleSimilarity(titleA: string, titleB: string): number {
  const normA = normalizeTitleComparisonKey(titleA);
  const normB = normalizeTitleComparisonKey(titleB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = tokenizeBibliographyTitle(titleA);
  const tokensB = tokenizeBibliographyTitle(titleB);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setB = new Set(tokensB);
  let overlap = 0;
  for (const tok of tokensA) {
    if (setB.has(tok)) overlap += 1;
  }
  return (2 * overlap) / (tokensA.length + tokensB.length);
}

function extractAllOpenAlexReferencedIds(rawWork: unknown, maxCount = 120): string[] {
  const work = asRecord(rawWork);
  const rawRefs = Array.isArray(work?.referenced_works) ? work.referenced_works : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawRefs) {
    const shortId = normalizeOpenAlexWorkId(entry);
    if (shortId && !seen.has(shortId)) {
      seen.add(shortId);
      out.push(shortId);
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

async function fetchOpenCitationsDois(
  direction: "references" | "citations",
  doi: string,
  fetchImpl: typeof fetch,
  callerSignal?: AbortSignal,
): Promise<string[]> {
  const endpoint = `https://opencitations.net/index/coci/api/v1/${direction}/${encodeURIComponent(doi)}`;
  try {
    const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, endpoint, {
      accept: "application/json",
      timeoutMs: SOURCE_TIMEOUT_MS,
      maxBytes: MAX_API_PAYLOAD_BYTES,
      callerSignal,
      allowedRedirectHosts: ["opencitations.net", "api.opencitations.net"],
    });
    if (status !== 200 || !bodyText.trim()) return [];
    const parsed = JSON.parse(bodyText) as unknown;
    if (!Array.isArray(parsed)) return [];
    const fieldName = direction === "references" ? "cited" : "citing";
    const dois: string[] = [];
    const seen = new Set<string>();
    for (const rawRow of parsed) {
      const row = asRecord(rawRow);
      const rawField = typeof row?.[fieldName] === "string" ? (row[fieldName] as string) : "";
      if (!rawField) continue;
      // COCI occasionally prefixes `coci => 10.xxx/...` or space-delimited IDs
      const doiToken =
        /\b(10\.\d{4,9}\/[^\s"'<>]+)\b/i.exec(rawField)?.[1] ?? rawField;
      const clean = cleanDisplayDoi(doiToken);
      const norm = normalizeDoi(clean);
      if (clean && norm && !seen.has(norm)) {
        seen.add(norm);
        dois.push(clean);
        if (dois.length >= 40) break;
      }
    }
    return dois;
  } catch {
    callerSignal?.throwIfAborted();
    return [];
  }
}

async function resolveDoisToPublicItems(
  dois: readonly string[],
  maxItems: number,
  fetchImpl: typeof fetch,
  callerSignal?: AbortSignal,
): Promise<PublicLookupPaperItem[]> {
  const uniqueDois: string[] = [];
  const seen = new Set<string>();
  for (const d of dois) {
    const clean = cleanDisplayDoi(d);
    const norm = normalizeDoi(clean);
    if (clean && norm && !seen.has(norm)) {
      seen.add(norm);
      uniqueDois.push(clean);
      if (uniqueDois.length >= maxItems) break;
    }
  }
  if (uniqueDois.length === 0) return [];

  const resolvedByNorm = new Map<string, PublicLookupPaperItem>();

  // Try single batched OpenAlex filter=doi:... first
  try {
    const filterDois = uniqueDois.map((d) => `https://doi.org/${normalizeDoi(d)}`).join("|");
    const oaUrl = `https://api.openalex.org/works?filter=doi:${encodeURIComponent(filterDois)}&per-page=${uniqueDois.length}`;
    const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, oaUrl, {
      accept: "application/json",
      timeoutMs: SOURCE_TIMEOUT_MS,
      maxBytes: MAX_API_PAYLOAD_BYTES,
      callerSignal,
      allowedRedirectHosts: ["api.openalex.org"],
    });
    if (status === 200 && bodyText.trim()) {
      for (const item of parseOpenAlexWorksPayload(JSON.parse(bodyText), "")) {
        const n = normalizeDoi(item.doi);
        if (n) resolvedByNorm.set(n, item);
      }
    }
  } catch {
    callerSignal?.throwIfAborted();
  }

  // Resolve remaining missing DOIs via Crossref (bounded concurrency = 4)
  const missing = uniqueDois.filter((d) => !resolvedByNorm.has(normalizeDoi(d)));
  for (let i = 0; i < missing.length; i += 4) {
    const batch = missing.slice(i, i + 4);
    const outcomes = await Promise.all(
      batch.map((d) => querySinglePublicSource("crossref", d, 1, fetchImpl, callerSignal)),
    );
    for (let j = 0; j < batch.length; j += 1) {
      const targetNorm = normalizeDoi(batch[j]);
      const hit = outcomes[j]?.items.find((it) => normalizeDoi(it.doi) === targetNorm);
      if (hit) {
        resolvedByNorm.set(targetNorm, hit);
      }
    }
  }

  return uniqueDois.map((displayDoi) => {
    const norm = normalizeDoi(displayDoi);
    return (
      resolvedByNorm.get(norm) ?? {
        id: `doi:${norm}`,
        title: displayDoi,
        authors: [],
        doi: displayDoi,
        url: `https://doi.org/${displayDoi}`,
        isOpenAccess: false,
        fullTextSnippets: [],
        matchedSources: ["crossref"],
        matchedQueries: [],
        relevanceScore: 0,
      }
    );
  });
}

/**
 * Multi-seed citation snowballing across OpenAlex (`referenced_works` & `filter=cites:...`)
 * with OpenCitations COCI fallback (`references/<doi>` & `citations/<doi>`), computing
 * `references`, `citations`, `coCitedFoundations` (referenced by >= 2 seeds), and
 * `coCitingFrontiers` (citing >= 2 seeds).
 */
export async function runPublicPaperSnowball(
  request: PublicPaperSnowballRequest,
  context: PublicPaperLookupContext = {},
): Promise<PublicPaperSnowballResponse> {
  const startedAt = Date.now();
  const fetchImpl = createDesktopPublicFetch(context.fetchImpl);
  const rawSeeds: readonly PublicSnowballSeed[] = Array.isArray(request.seeds)
    ? request.seeds.slice(0, 8)
    : [];
  const limitPerDirection = Math.min(
    Math.max(Math.trunc(request.limitPerDirection ?? 12), 1),
    40,
  );

  if (rawSeeds.length === 0) {
    return {
      seedsCount: 0,
      references: [],
      citations: [],
      coCitedFoundations: [],
      coCitingFrontiers: [],
      sourcesUsed: [],
      durationMs: 0,
    };
  }

  const sourcesUsed = new Set<string>();

  interface ResolvedSeedState {
    seedTitle: string;
    seedDoi?: string;
    openAlexId?: string;
    referencedOpenAlexIds: string[];
    cociReferenceDois: string[];
    cociCitationDois: string[];
  }

  const resolvedSeeds: ResolvedSeedState[] = await Promise.all(
    rawSeeds.map(async (seed, index): Promise<ResolvedSeedState> => {
      const seedTitle =
        seed.title?.trim() ||
        seed.doi?.trim() ||
        seed.openAlexId?.trim() ||
        `Seed #${index + 1}`;
      const preloadedRefs = (seed.referencedOpenAlexIds ?? [])
        .map((id) => normalizeOpenAlexWorkId(id))
        .filter((id): id is string => Boolean(id));
      let openAlexId =
        normalizeOpenAlexWorkId(seed.openAlexId) ?? normalizeOpenAlexWorkId(seed.id);
      const normArxiv = normalizeArxivIdValue(seed.arxivId);
      const seedDoi =
        cleanDisplayDoi(seed.doi) ||
        (normArxiv ? `10.48550/arxiv.${normArxiv.replace(/v\d+$/i, "")}` : "") ||
        undefined;
      const seedPmid = normalizePmidValue(seed.pmid);

      // Fast path: seed already carries both OpenAlex W-ID and referencedOpenAlexIds!
      if (openAlexId && preloadedRefs.length > 0) {
        sourcesUsed.add("openalex");
        return {
          seedTitle,
          seedDoi,
          openAlexId,
          referencedOpenAlexIds: preloadedRefs,
          cociReferenceDois: [],
          cociCitationDois: [],
        };
      }

      let resolvedWork: Record<string, unknown> | undefined;
      const directLookupUrls: string[] = [];
      if (openAlexId) {
        directLookupUrls.push(`https://api.openalex.org/works/${encodeURIComponent(openAlexId)}`);
      }
      if (seedDoi) {
        directLookupUrls.push(
          `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normalizeDoi(seedDoi))}`,
        );
      }
      if (seedPmid) {
        directLookupUrls.push(
          `https://api.openalex.org/works/pmid:${encodeURIComponent(seedPmid)}`,
        );
      }

      for (const lookupUrl of directLookupUrls) {
        try {
          const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, lookupUrl, {
            accept: "application/json",
            timeoutMs: SOURCE_TIMEOUT_MS,
            maxBytes: MAX_API_PAYLOAD_BYTES,
            callerSignal: context.signal,
            allowedRedirectHosts: ["api.openalex.org"],
          });
          if (status === 200 && bodyText.trim()) {
            const parsed = asRecord(JSON.parse(bodyText));
            if (parsed && (parsed.id || parsed.display_name || parsed.title)) {
              resolvedWork = parsed;
              break;
            }
          }
        } catch {
          context.signal?.throwIfAborted();
        }
      }

      // Title search fallback on OpenAlex when no ID resolved
      if (!resolvedWork && !seedDoi && seed.title?.trim()) {
        try {
          const searchUrl = `https://api.openalex.org/works?search=${encodeURIComponent(seed.title.trim())}&per-page=3`;
          const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, searchUrl, {
            accept: "application/json",
            timeoutMs: SOURCE_TIMEOUT_MS,
            maxBytes: MAX_API_PAYLOAD_BYTES,
            callerSignal: context.signal,
            allowedRedirectHosts: ["api.openalex.org"],
          });
          if (status === 200 && bodyText.trim()) {
            const results = asRecord(JSON.parse(bodyText))?.results;
            if (Array.isArray(results)) {
              for (const cand of results) {
                const candRec = asRecord(cand);
                const candTitle = stripJatsAndHtmlMarkup(candRec?.display_name ?? candRec?.title);
                if (
                  candTitle &&
                  computeBibliographyTitleSimilarity(seed.title, candTitle) >= 0.6
                ) {
                  resolvedWork = candRec;
                  break;
                }
              }
            }
          }
        } catch {
          context.signal?.throwIfAborted();
        }
      }

      if (resolvedWork) {
        sourcesUsed.add("openalex");
        openAlexId = normalizeOpenAlexWorkId(resolvedWork.id) ?? openAlexId;
        const refs =
          preloadedRefs.length > 0
            ? preloadedRefs
            : extractAllOpenAlexReferencedIds(resolvedWork, 120);
        return {
          seedTitle,
          seedDoi,
          openAlexId,
          referencedOpenAlexIds: refs,
          cociReferenceDois: [],
          cociCitationDois: [],
        };
      }

      if (preloadedRefs.length > 0) {
        sourcesUsed.add("openalex");
        return {
          seedTitle,
          seedDoi,
          openAlexId,
          referencedOpenAlexIds: preloadedRefs,
          cociReferenceDois: [],
          cociCitationDois: [],
        };
      }

      // OpenCitations COCI fallback when OpenAlex does not resolve a DOI seed
      if (seedDoi) {
        const [cociRefs, cociCits] = await Promise.all([
          fetchOpenCitationsDois("references", seedDoi, fetchImpl, context.signal),
          fetchOpenCitationsDois("citations", seedDoi, fetchImpl, context.signal),
        ]);
        if (cociRefs.length > 0 || cociCits.length > 0) {
          sourcesUsed.add("opencitations");
        }
        return {
          seedTitle,
          seedDoi,
          openAlexId,
          referencedOpenAlexIds: [],
          cociReferenceDois: cociRefs,
          cociCitationDois: cociCits,
        };
      }

      return {
        seedTitle,
        seedDoi,
        openAlexId,
        referencedOpenAlexIds: [],
        cociReferenceDois: [],
        cociCitationDois: [],
      };
    }),
  );

  // Build seed exclusion sets so seeds themselves aren't duplicated as discovered neighbors
  const seedOaIds = new Set<string>();
  const seedNormDois = new Set<string>();
  const seedNormTitles = new Set<string>();
  for (let i = 0; i < rawSeeds.length; i += 1) {
    const raw = rawSeeds[i]!;
    const resolved = resolvedSeeds[i]!;
    if (resolved.openAlexId) seedOaIds.add(resolved.openAlexId);
    const nDoi = normalizeDoi(resolved.seedDoi ?? raw.doi);
    if (nDoi) seedNormDois.add(nDoi);
    const nTitle = normalizeTitleComparisonKey(raw.title);
    if (nTitle.length >= 6) seedNormTitles.add(nTitle);
  }

  const isSeedPaper = (item: PublicLookupPaperItem): boolean => {
    if (item.openAlexId && seedOaIds.has(item.openAlexId)) return true;
    const nDoi = normalizeDoi(item.doi);
    if (nDoi && seedNormDois.has(nDoi)) return true;
    const nTitle = normalizeTitleComparisonKey(item.title);
    if (nTitle.length >= 6 && seedNormTitles.has(nTitle)) return true;
    return false;
  };

  interface AccumulatorNode {
    item: PublicLookupPaperItem;
    seedTitles: Set<string>;
  }

  const upsertNode = (
    pool: AccumulatorNode[],
    incomingItem: PublicLookupPaperItem,
    connectedTitles: readonly string[],
  ) => {
    if (isSeedPaper(incomingItem) || connectedTitles.length === 0) return;
    const normDoi = normalizeDoi(incomingItem.doi);
    const oaId = incomingItem.openAlexId;
    const normTitle = normalizeTitleComparisonKey(incomingItem.title);

    const existing = pool.find((entry) => {
      if (oaId && entry.item.openAlexId && entry.item.openAlexId === oaId) return true;
      if (normDoi && normalizeDoi(entry.item.doi) === normDoi) return true;
      if (normTitle.length >= 6 && normalizeTitleComparisonKey(entry.item.title) === normTitle) {
        return true;
      }
      return false;
    });

    if (existing) {
      existing.item = fuseTwoPaperItems(existing.item, incomingItem);
      for (const t of connectedTitles) existing.seedTitles.add(t);
    } else {
      pool.push({
        item: incomingItem,
        seedTitles: new Set(connectedTitles),
      });
    }
  };

  // 1. Backward References & Co-Cited Foundations
  const refOaIdToSeeds = new Map<string, Set<string>>();
  const cociRefDoiToSeeds = new Map<string, Set<string>>();
  const cociRefDisplayDoi = new Map<string, string>();

  for (const seedState of resolvedSeeds) {
    for (const refOaId of seedState.referencedOpenAlexIds) {
      if (seedOaIds.has(refOaId)) continue;
      let set = refOaIdToSeeds.get(refOaId);
      if (!set) {
        set = new Set<string>();
        refOaIdToSeeds.set(refOaId, set);
      }
      set.add(seedState.seedTitle);
    }
    for (const refDoi of seedState.cociReferenceDois) {
      const norm = normalizeDoi(refDoi);
      if (!norm || seedNormDois.has(norm)) continue;
      cociRefDisplayDoi.set(norm, refDoi);
      let set = cociRefDoiToSeeds.get(norm);
      if (!set) {
        set = new Set<string>();
        cociRefDoiToSeeds.set(norm, set);
      }
      set.add(seedState.seedTitle);
    }
  }

  // Prioritize co-cited OpenAlex IDs (referenced by >= 2 seeds) first, up to 50 IDs per batch
  const prioritizedRefOaIds = Array.from(refOaIdToSeeds.entries())
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, Math.min(Math.max(limitPerDirection * 3, 36), 50))
    .map(([id]) => id);

  const prioritizedCociRefDois = Array.from(cociRefDoiToSeeds.entries())
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, Math.max(limitPerDirection, 16))
    .map(([norm]) => cociRefDisplayDoi.get(norm)!);

  // 2. Forward Citations & Co-Citing Frontiers
  const seedsWithOaId = resolvedSeeds.filter((s): s is ResolvedSeedState & { openAlexId: string } =>
    Boolean(s.openAlexId),
  );
  const oaIdToSeedTitles = new Map<string, string[]>();
  for (const s of seedsWithOaId) {
    const prev = oaIdToSeedTitles.get(s.openAlexId) ?? [];
    if (!prev.includes(s.seedTitle)) prev.push(s.seedTitle);
    oaIdToSeedTitles.set(s.openAlexId, prev);
  }
  const uniqueSeedOaIds = Array.from(oaIdToSeedTitles.keys());

  const cociCitDoiToSeeds = new Map<string, Set<string>>();
  const cociCitDisplayDoi = new Map<string, string>();
  for (const seedState of resolvedSeeds) {
    for (const citDoi of seedState.cociCitationDois) {
      const norm = normalizeDoi(citDoi);
      if (!norm || seedNormDois.has(norm)) continue;
      cociCitDisplayDoi.set(norm, citDoi);
      let set = cociCitDoiToSeeds.get(norm);
      if (!set) {
        set = new Set<string>();
        cociCitDoiToSeeds.set(norm, set);
      }
      set.add(seedState.seedTitle);
    }
  }
  const prioritizedCociCitDois = Array.from(cociCitDoiToSeeds.entries())
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, Math.max(limitPerDirection, 16))
    .map(([norm]) => cociCitDisplayDoi.get(norm)!);

  const [oaRefItems, cociRefItems, oaCitingRawWorks, cociCitItems] = await Promise.all([
    (async (): Promise<PublicLookupPaperItem[]> => {
      if (prioritizedRefOaIds.length === 0) return [];
      try {
        const filterVal = `openalex:${prioritizedRefOaIds.join("|")}`;
        const url = `https://api.openalex.org/works?filter=${encodeURIComponent(filterVal)}&per-page=${prioritizedRefOaIds.length}`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: context.signal,
          allowedRedirectHosts: ["api.openalex.org"],
        });
        if (status === 200 && bodyText.trim()) {
          sourcesUsed.add("openalex");
          return parseOpenAlexWorksPayload(JSON.parse(bodyText), "");
        }
      } catch {
        context.signal?.throwIfAborted();
      }
      return [];
    })(),
    resolveDoisToPublicItems(
      prioritizedCociRefDois,
      Math.max(limitPerDirection, 16),
      fetchImpl,
      context.signal,
    ),
    (async (): Promise<unknown[]> => {
      if (uniqueSeedOaIds.length === 0) return [];
      try {
        const filterVal = `cites:${uniqueSeedOaIds.join("|")}`;
        const perPage = Math.min(Math.max(limitPerDirection * 3, 30), 50);
        const url = `https://api.openalex.org/works?filter=${encodeURIComponent(filterVal)}&per-page=${perPage}&sort=cited_by_count:desc`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: context.signal,
          allowedRedirectHosts: ["api.openalex.org"],
        });
        if (status === 200 && bodyText.trim()) {
          sourcesUsed.add("openalex");
          const results = asRecord(JSON.parse(bodyText))?.results;
          return Array.isArray(results) ? results : [];
        }
      } catch {
        context.signal?.throwIfAborted();
      }
      return [];
    })(),
    resolveDoisToPublicItems(
      prioritizedCociCitDois,
      Math.max(limitPerDirection, 16),
      fetchImpl,
      context.signal,
    ),
  ]);

  const referencePool: AccumulatorNode[] = [];
  for (const item of oaRefItems) {
    const connected = item.openAlexId ? Array.from(refOaIdToSeeds.get(item.openAlexId) ?? []) : [];
    const fallbackConnected =
      connected.length > 0
        ? connected
        : resolvedSeeds.length === 1
          ? [resolvedSeeds[0]!.seedTitle]
          : [];
    upsertNode(referencePool, item, fallbackConnected);
  }
  for (const item of cociRefItems) {
    const norm = normalizeDoi(item.doi);
    const connected = norm ? Array.from(cociRefDoiToSeeds.get(norm) ?? []) : [];
    upsertNode(referencePool, item, connected);
  }

  const citationPool: AccumulatorNode[] = [];
  for (const rawWork of oaCitingRawWorks) {
    const parsedItems = parseOpenAlexWorksPayload({ results: [rawWork] }, "");
    const item = parsedItems[0];
    if (!item) continue;
    // Inspect full raw referenced_works (uncapped) to detect every seed cited by this paper
    const allCitedOaIds = extractAllOpenAlexReferencedIds(rawWork, 500);
    const connectedTitles: string[] = [];
    for (const refId of allCitedOaIds) {
      const matchedSeedTitles = oaIdToSeedTitles.get(refId);
      if (matchedSeedTitles) {
        for (const t of matchedSeedTitles) {
          if (!connectedTitles.includes(t)) connectedTitles.push(t);
        }
      }
    }
    if (connectedTitles.length === 0 && seedsWithOaId.length > 0) {
      connectedTitles.push(seedsWithOaId[0]!.seedTitle);
    }
    upsertNode(citationPool, item, connectedTitles);
  }
  for (const item of cociCitItems) {
    const norm = normalizeDoi(item.doi);
    const connected = norm ? Array.from(cociCitDoiToSeeds.get(norm) ?? []) : [];
    upsertNode(citationPool, item, connected);
  }

  // Resilient Crossref `/works/<doi>` `message.reference` fallback when OpenAlex is rate-limited (429)
  const seedsMissingRefs = resolvedSeeds
    .filter(
      (s) =>
        s.seedDoi &&
        (referencePool.length === 0 ||
          (s.referencedOpenAlexIds.length === 0 && s.cociReferenceDois.length === 0)),
    )
    .slice(0, 4);
  if (seedsMissingRefs.length > 0) {
    await Promise.all(
      seedsMissingRefs.map(async (seed) => {
        if (!seed.seedDoi) return;
        try {
          const url = `https://api.crossref.org/works/${encodeURIComponent(normalizeDoi(seed.seedDoi))}`;
          const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
            accept: "application/json",
            timeoutMs: SOURCE_TIMEOUT_MS,
            maxBytes: MAX_API_PAYLOAD_BYTES,
            callerSignal: context.signal,
            allowedRedirectHosts: ["api.crossref.org"],
          });
          if (status !== 200 || !bodyText.trim()) return;
          const msg = asRecord(asRecord(JSON.parse(bodyText))?.message);
          const rawRefs = Array.isArray(msg?.reference) ? msg.reference : [];
          if (rawRefs.length === 0) return;
          sourcesUsed.add("crossref");
          for (const rawRef of rawRefs.slice(0, 60)) {
            const r = asRecord(rawRef);
            if (!r) continue;
            const refDoi = cleanDisplayDoi(typeof r.DOI === "string" ? r.DOI : undefined);
            const rawTitle =
              stripJatsAndHtmlMarkup(r["article-title"] ?? r["volume-title"]) ||
              stripJatsAndHtmlMarkup(r.unstructured)?.slice(0, 180) ||
              "";
            if (!refDoi && rawTitle.length < 10) continue;
            const yearNum = Number(String(r.year ?? "").slice(0, 4));
            const authorStr = stripJatsAndHtmlMarkup(r.author);
            const journalStr = stripJatsAndHtmlMarkup(r["journal-title"] ?? r["series-title"]);
            const item: PublicLookupPaperItem = {
              id: refDoi ? `doi:${normalizeDoi(refDoi)}` : `crref:${normalizeTitleComparisonKey(rawTitle).slice(0, 48)}`,
              title: rawTitle || `DOI: ${refDoi}`,
              authors: authorStr ? [authorStr] : [],
              year: Number.isInteger(yearNum) && yearNum >= 1500 && yearNum <= 2100 ? yearNum : undefined,
              journal: journalStr || undefined,
              volume: typeof r.volume === "string" ? r.volume.trim() || undefined : undefined,
              pages: typeof r["first-page"] === "string" ? r["first-page"].trim() || undefined : undefined,
              doi: refDoi || undefined,
              url: refDoi ? `https://doi.org/${refDoi}` : undefined,
              isOpenAccess: false,
              fullTextSnippets: [],
              matchedSources: ["crossref"],
              matchedQueries: [],
              relevanceScore: refDoi && rawTitle ? 0.85 : 0.65,
            };
            upsertNode(referencePool, item, [seed.seedTitle]);
          }
        } catch {
          context.signal?.throwIfAborted();
        }
      }),
    );
  }

  const buildSortedNodes = (
    pool: readonly AccumulatorNode[],
    relation: PublicSnowballRelation,
    minConnections: number,
  ): PublicSnowballNode[] => {
    const filtered = pool.filter((entry) => entry.seedTitles.size >= minConnections);
    filtered.sort(
      (a, b) =>
        b.seedTitles.size - a.seedTitles.size ||
        (b.item.citationCount ?? 0) - (a.item.citationCount ?? 0) ||
        (b.item.year ?? 0) - (a.item.year ?? 0),
    );
    const sliced = filtered.slice(0, limitPerDirection);
    const linkedItems = attachLocalLibraryLinks(
      sliced.map((entry) => entry.item),
      context,
    );
    return sliced.map((entry, idx) => {
      const connectedSeedTitles = Array.from(entry.seedTitles);
      return {
        item: linkedItems[idx]!,
        relation,
        connectedSeedTitles,
        connectionCount: connectedSeedTitles.length,
      };
    });
  };

  const references = buildSortedNodes(referencePool, "reference", 1);
  const citations = buildSortedNodes(citationPool, "citation", 1);
  const coCitedFoundations =
    rawSeeds.length >= 2
      ? buildSortedNodes(referencePool, "co_cited_foundation", 2)
      : [];
  const coCitingFrontiers =
    rawSeeds.length >= 2
      ? buildSortedNodes(citationPool, "co_citing_frontier", 2)
      : [];

  return {
    seedsCount: rawSeeds.length,
    references,
    citations,
    coCitedFoundations,
    coCitingFrontiers,
    sourcesUsed: Array.from(sourcesUsed),
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

function isClaimedTitleDoiArtifact(claimedTitle: string | undefined, doi: string | undefined): boolean {
  if (!claimedTitle || !claimedTitle.trim()) return true;
  const trimmed = claimedTitle.trim();
  const normDoi = normalizeDoi(doi);
  if (!normDoi) return false;
  const cleanedAsDoi = normalizeDoi(trimmed);
  if (cleanedAsDoi === normDoi || `10.${cleanedAsDoi}` === normDoi) {
    return true;
  }
  if (!/\s/.test(trimmed) && normDoi.endsWith(cleanedAsDoi) && cleanedAsDoi.length >= 6) {
    return true;
  }
  return false;
}

const INLINE_DOI_VERIFY_RE = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/i;

/**
 * Batch bibliography verifier & AI citation hallucination guard across Crossref, OpenAlex,
 * and PubMed fallback (cap 40 entries, bounded concurrency = 4).
 */
export async function runPublicBibliographyVerification(
  request: PublicBibliographyVerifyRequest,
  context: PublicPaperLookupContext = {},
): Promise<PublicBibliographyVerifyResponse> {
  const startedAt = Date.now();
  const fetchImpl = createDesktopPublicFetch(context.fetchImpl);

  const parsedCandidates: readonly PublicBibliographyCandidate[] =
    request.candidates && request.candidates.length > 0
      ? request.candidates
      : parseRawBibliographyInput(request.rawInput ?? "");
  const candidates = parsedCandidates.slice(0, 40);

  if (candidates.length === 0) {
    return {
      totalCount: 0,
      verifiedCount: 0,
      mismatchCount: 0,
      notFoundCount: 0,
      retractedCount: 0,
      openAccessCount: 0,
      results: [],
      durationMs: 0,
    };
  }

  const evaluateVerdictForMatchedPaper = (
    index: number,
    candidate: PublicBibliographyCandidate,
    rawMatchedPaper: PublicLookupPaperItem,
    options: { checkClaimedTitleMismatch: boolean },
  ): PublicBibliographyVerifyItemResult => {
    const matchedPaper = attachLocalLibraryLinks([rawMatchedPaper], context)[0]!;
    const issues: string[] = [];
    let hasTitleDoiMismatch = false;
    let hasYearMismatch = false;

    if (
      options.checkClaimedTitleMismatch &&
      candidate.parsedTitle &&
      candidate.parsedTitle.trim().length >= 5 &&
      !isClaimedTitleDoiArtifact(candidate.parsedTitle, matchedPaper.doi ?? candidate.parsedDoi)
    ) {
      const titleSim = computeBibliographyTitleSimilarity(
        candidate.parsedTitle,
        matchedPaper.title,
      );
      if (titleSim < 0.35) {
        hasTitleDoiMismatch = true;
        issues.push(
          `声称标题与 DOI (${matchedPaper.doi ?? candidate.parsedDoi}) 官方注册标题不符（声称：“${candidate.parsedTitle.trim()}”，实际：“${matchedPaper.title}”，相似度 ${(titleSim * 100).toFixed(0)}%），疑似张冠李戴的拼凑引文。`,
        );
      }
    }

    if (
      candidate.parsedYear !== undefined &&
      matchedPaper.year !== undefined &&
      Math.abs(candidate.parsedYear - matchedPaper.year) >= 2
    ) {
      hasYearMismatch = true;
      issues.push(
        `发表年份相差 ${Math.abs(candidate.parsedYear - matchedPaper.year)} 年（声称 ${candidate.parsedYear} 年，官方注册 ${matchedPaper.year} 年）。`,
      );
    }

    const hasRetractionOrAlert = Boolean(
      matchedPaper.isRetracted ||
        (matchedPaper.editorialAlerts && matchedPaper.editorialAlerts.length > 0),
    );
    if (hasRetractionOrAlert) {
      if (matchedPaper.isRetracted) {
        issues.push("该文献已被官方标记为已撤稿（Retracted），请勿作为有效证据引用。");
      } else {
        const labels = matchedPaper.editorialAlerts!.map((a) => a.label).join("；");
        issues.push(`该文献存在勘误或学术关注声明（${labels}），引用前请核对更正内容。`);
      }
    }

    let verdict: BibliographyVerificationVerdict = "verified";
    let verdictLabel = "已核验真引文";

    if (hasTitleDoiMismatch) {
      verdict = "metadata_mismatch";
      verdictLabel = "元数据不符预警";
    } else if (hasRetractionOrAlert) {
      verdict = "retracted_or_erratum";
      verdictLabel = matchedPaper.isRetracted ? "已撤稿风险预警" : "含勘误/关注声明";
    } else if (hasYearMismatch) {
      verdict = "metadata_mismatch";
      verdictLabel = "元数据不符预警";
    }

    return {
      index,
      candidate,
      verdict,
      verdictLabel,
      issues,
      matchedPaper,
    };
  };

  const verifySingleCandidate = async (
    candidate: PublicBibliographyCandidate,
    index: number,
  ): Promise<PublicBibliographyVerifyItemResult> => {
    const claimedDoi =
      cleanDisplayDoi(candidate.parsedDoi) ||
      cleanDisplayDoi(INLINE_DOI_VERIFY_RE.exec(candidate.rawText)?.[1]) ||
      undefined;

    // 1. Candidate supplies a DOI -> verify registration against Crossref, OpenAlex, and PubMed/arXiv fallback
    if (claimedDoi) {
      const normalizedCandidate: PublicBibliographyCandidate =
        isClaimedTitleDoiArtifact(candidate.parsedTitle, claimedDoi)
          ? {
              ...candidate,
              parsedDoi: claimedDoi,
              parsedTitle: undefined,
            }
          : candidate.parsedDoi
            ? candidate
            : { ...candidate, parsedDoi: claimedDoi };
      const normClaimed = normalizeDoi(claimedDoi);
      const [crRes, oaRes] = await Promise.all([
        querySinglePublicSource("crossref", claimedDoi, 1, fetchImpl, context.signal),
        querySinglePublicSource("openalex", claimedDoi, 1, fetchImpl, context.signal),
      ]);

      let matchedPool = [...crRes.items, ...oaRes.items].filter(
        (it) => normalizeDoi(it.doi) === normClaimed,
      );

      if (matchedPool.length === 0) {
        const fallbackSource: PublicAcademicSourceID = isArxivCanonicalDoi(claimedDoi)
          ? "arxiv"
          : "pubmed";
        const fbRes = await querySinglePublicSource(
          fallbackSource,
          claimedDoi,
          1,
          fetchImpl,
          context.signal,
        );
        matchedPool = fbRes.items.filter((it) => normalizeDoi(it.doi) === normClaimed);
      }

      if (matchedPool.length === 0) {
        return {
          index,
          candidate: normalizedCandidate,
          verdict: "unverified_not_found",
          verdictLabel: "未检出疑似幻觉",
          issues: [
            `声称的 DOI (${claimedDoi}) 在 Crossref、OpenAlex 与 PubMed 公开注册库中均未找到（疑似 AI 幻觉生成的虚假 DOI 或拼写错误）。`,
          ],
        };
      }

      const fusedPaper = deduplicateAndFusePublicItems(matchedPool)[0]!;
      return evaluateVerdictForMatchedPaper(index, normalizedCandidate, fusedPaper, {
        checkClaimedTitleMismatch: true,
      });
    }

    // 2. No DOI supplied -> search by parsedTitle across Crossref, OpenAlex, and PubMed fallback
    const searchTitle = (candidate.parsedTitle ?? candidate.rawText).trim();
    if (searchTitle.length < 4) {
      return {
        index,
        candidate,
        verdict: "unverified_not_found",
        verdictLabel: "未检出疑似幻觉",
        issues: ["条目缺少有效的 DOI 或可检索标题。"],
      };
    }

    const [crTitleRes, oaTitleRes] = await Promise.all([
      querySinglePublicSource("crossref", searchTitle, 5, fetchImpl, context.signal),
      querySinglePublicSource("openalex", searchTitle, 5, fetchImpl, context.signal),
    ]);

    let titleCandidates = deduplicateAndFusePublicItems([
      ...oaTitleRes.items,
      ...crTitleRes.items,
    ]);

    const pickBestMatch = (
      pool: readonly PublicLookupPaperItem[],
    ): { item: PublicLookupPaperItem; sim: number } | undefined => {
      let best: { item: PublicLookupPaperItem; sim: number } | undefined;
      for (const item of pool) {
        const sim = computeBibliographyTitleSimilarity(searchTitle, item.title);
        if (!best || sim > best.sim) {
          best = { item, sim };
        }
      }
      return best;
    };

    let bestMatch = pickBestMatch(titleCandidates);
    if (!bestMatch || bestMatch.sim < 0.75) {
      const pmRes = await querySinglePublicSource(
        "pubmed",
        searchTitle,
        5,
        fetchImpl,
        context.signal,
      );
      if (pmRes.items.length > 0) {
        titleCandidates = deduplicateAndFusePublicItems([
          ...titleCandidates,
          ...pmRes.items,
        ]);
        bestMatch = pickBestMatch(titleCandidates);
      }
    }

    if (!bestMatch || bestMatch.sim < 0.75) {
      return {
        index,
        candidate,
        verdict: "unverified_not_found",
        verdictLabel: "未检出疑似幻觉",
        issues: [
          `在 Crossref、OpenAlex 与 PubMed 公开库中均未检索到与“${searchTitle.slice(0, 96)}”高度匹配的真实文献（疑似 AI 幻觉引文或未公开收录条目）。`,
        ],
      };
    }

    let officialPaper = bestMatch.item;
    // Complete missing bibliographic / OA fields via direct DOI lookup on the complementary source
    if (officialPaper.doi) {
      const missingCrossref = !officialPaper.matchedSources.includes("crossref") &&
        (!officialPaper.volume || !officialPaper.pages);
      const missingOpenAlex = !officialPaper.matchedSources.includes("openalex") &&
        !officialPaper.openAccessPdfUrl;
      const complementCalls: Array<Promise<{ items: PublicLookupPaperItem[] }>> = [];
      if (missingCrossref) {
        complementCalls.push(
          querySinglePublicSource("crossref", officialPaper.doi, 1, fetchImpl, context.signal),
        );
      }
      if (missingOpenAlex) {
        complementCalls.push(
          querySinglePublicSource("openalex", officialPaper.doi, 1, fetchImpl, context.signal),
        );
      }
      if (complementCalls.length > 0) {
        const extras = await Promise.all(complementCalls);
        const normDoi = normalizeDoi(officialPaper.doi);
        const matchingExtras = extras
          .flatMap((r) => r.items)
          .filter((it) => normalizeDoi(it.doi) === normDoi);
        if (matchingExtras.length > 0) {
          officialPaper = deduplicateAndFusePublicItems([officialPaper, ...matchingExtras])[0]!;
        }
      }
    }

    return evaluateVerdictForMatchedPaper(index, candidate, officialPaper, {
      checkClaimedTitleMismatch: false,
    });
  };

  // Bounded concurrency = 4 worker pool preserving deterministic candidate index order
  const results = new Array<PublicBibliographyVerifyItemResult>(candidates.length);
  let cursor = 0;
  const workerCount = Math.min(4, candidates.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      for (;;) {
        context.signal?.throwIfAborted();
        const idx = cursor;
        cursor += 1;
        if (idx >= candidates.length) break;
        results[idx] = await verifySingleCandidate(candidates[idx]!, idx);
      }
    }),
  );

  let verifiedCount = 0;
  let mismatchCount = 0;
  let notFoundCount = 0;
  let retractedCount = 0;
  let openAccessCount = 0;

  for (const res of results) {
    if (res.verdict === "verified") verifiedCount += 1;
    else if (res.verdict === "metadata_mismatch") mismatchCount += 1;
    else if (res.verdict === "retracted_or_erratum") retractedCount += 1;
    else notFoundCount += 1;
    if (res.matchedPaper?.isOpenAccess) openAccessCount += 1;
  }

  return {
    totalCount: results.length,
    verifiedCount,
    mismatchCount,
    notFoundCount,
    retractedCount,
    openAccessCount,
    results,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}
