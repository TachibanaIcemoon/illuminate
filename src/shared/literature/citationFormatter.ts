import type {
  PublicBibliographyCandidate,
  PublicSourceTraceEntry,
} from "./publicLookupTypes.js";

export type CitationStyle =
  | "gbt7714"
  | "acs"
  | "apa"
  | "bibtex"
  | "ris"
  | "csljson";

export interface CitationSourceInput {
  readonly id?: string;
  readonly title: string;
  readonly authors?: readonly string[];
  readonly journal?: string;
  readonly year?: number;
  readonly doi?: string;
  readonly url?: string;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
}

export const CITATION_STYLE_LABELS: Readonly<Record<CitationStyle, string>> = {
  gbt7714: "GB/T 7714",
  acs: "ACS (化学期刊)",
  apa: "APA (7th)",
  bibtex: "BibTeX",
  ris: "RIS (Zotero/EndNote)",
  csljson: "CSL-JSON (Zotero/Pandoc)",
};

export interface CslJsonItem {
  readonly id: string;
  readonly type: "article-journal" | "article";
  readonly title: string;
  readonly author?: ReadonlyArray<{
    readonly family: string;
    readonly given?: string;
    readonly literal?: string;
  }>;
  readonly "container-title"?: string;
  readonly issued?: {
    readonly "date-parts": ReadonlyArray<readonly [number]>;
  };
  readonly volume?: string;
  readonly issue?: string;
  readonly page?: string;
  readonly DOI?: string;
  readonly URL?: string;
}

function cleanText(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function cleanDoiString(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[.,;)\]>]+$/g, "")
    .trim();
  return normalized || undefined;
}

function parseAuthorParts(rawAuthor: string): {
  family: string;
  given: string;
  isCjk: boolean;
} {
  const cleaned = cleanText(rawAuthor);
  if (!cleaned) return { family: "", given: "", isCjk: false };
  if (/[\u4e00-\u9fff]/u.test(cleaned)) {
    return { family: cleaned, given: "", isCjk: true };
  }
  if (cleaned.includes(",")) {
    const [familyPart, ...rest] = cleaned.split(",");
    return {
      family: cleanText(familyPart),
      given: cleanText(rest.join(" ")),
      isCjk: false,
    };
  }
  const tokens = cleaned.split(" ").filter(Boolean);
  if (tokens.length === 1) {
    return { family: tokens[0], given: "", isCjk: false };
  }
  return {
    family: tokens[tokens.length - 1],
    given: tokens.slice(0, -1).join(" "),
    isCjk: false,
  };
}

function initials(given: string, withDots: boolean, separator: string): string {
  if (!given) return "";
  return given
    .split(/[\s.-]+/)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}${withDots ? "." : ""}`)
    .join(separator);
}

function formatGbtAuthor(author: string): string {
  const { family, given, isCjk } = parseAuthorParts(author);
  if (isCjk) return family;
  const init = initials(given, false, " ");
  return [family.toUpperCase(), init].filter(Boolean).join(" ");
}

function formatAcsAuthor(author: string): string {
  const { family, given, isCjk } = parseAuthorParts(author);
  if (isCjk) return family;
  const init = initials(given, true, " ");
  return init ? `${family}, ${init}` : family;
}

function formatApaAuthor(author: string): string {
  const { family, given, isCjk } = parseAuthorParts(author);
  if (isCjk) return family;
  const init = initials(given, true, " ");
  return init ? `${family}, ${init}` : family;
}

function makeBibtexKey(input: CitationSourceInput, index = 1): string {
  const firstAuthor = (input.authors ?? [])
    .map((a) => cleanText(a))
    .find(Boolean);
  const authorSlug = firstAuthor
    ? parseAuthorParts(firstAuthor)
        .family.toLowerCase()
        .replace(/[^a-z0-9]+/g, "")
    : "";
  const titleWord =
    cleanText(input.title)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find((word) => word.length >= 3 && !["the", "and", "for", "with", "from"].includes(word)) ??
    `paper${index}`;
  const yearPart = input.year && Number.isFinite(input.year) ? String(input.year) : "nd";
  return `${authorSlug || "ref"}${yearPart}${titleWord}`;
}

function escapeBibtex(value: string): string {
  return value.replace(/([{}])/g, "\\$1");
}

const ROMAN_LOWER_PAGE_RE = /^[ivxlcdm]+$/;
const ROMAN_UPPER_PAGE_RE = /^[IVXLCDM]+$/;

function isBibtexPageRangePair(
  left: string,
  right: string,
  isUnicodeDash: boolean,
): boolean {
  if (/^\d+[A-Za-z]?$/.test(left) && /^\d+[A-Za-z]?$/.test(right)) {
    return true;
  }
  const mL = /^([A-Za-z]{1,4})(\d+[A-Za-z]?)$/.exec(left);
  const mR = /^([A-Za-z]{1,4})(\d+[A-Za-z]?)$/.exec(right);
  if (mL && mR && mL[1].toLowerCase() === mR[1].toLowerCase()) {
    return true;
  }
  if (
    mL &&
    /^[A-Za-z]$/.test(mL[1]) &&
    /^[1-9]\d*$/.test(mL[2]) &&
    /^[1-9]\d*$/.test(right) &&
    Number(right) > Number(mL[2])
  ) {
    return true;
  }
  if (
    (ROMAN_LOWER_PAGE_RE.test(left) && ROMAN_LOWER_PAGE_RE.test(right)) ||
    (ROMAN_UPPER_PAGE_RE.test(left) && ROMAN_UPPER_PAGE_RE.test(right))
  ) {
    return true;
  }
  return isUnicodeDash && /\d/.test(left) && /\d/.test(right);
}

/**
 * Normalizes numeric/alphanumeric page ranges joined by single hyphen or Unicode
 * en-dash/em-dash/minus (e.g. `1234-1242`, `1234–1242`, `S1-S18`) to standard
 * LaTeX/BibTeX double-hyphen (`1234--1242`, `S1--S18`), while keeping single
 * electronic article IDs (`e2401122`) or already double-hyphenated ranges intact.
 */
export function normalizeBibtexPageRange(rawPages: string): string {
  const cleaned = cleanText(rawPages);
  if (!cleaned) return "";
  return cleaned
    .split(/(\s*[,;]\s*)/)
    .map((segment) => {
      if (!segment || /^\s*[,;]\s*$/.test(segment)) return segment;
      if (segment.includes("--")) {
        return segment.replace(/\s*--+\s*/g, "--");
      }
      return segment.replace(
        /\b([A-Za-z0-9]+)\s*([-–—−]+)\s*([A-Za-z0-9]+)\b/g,
        (full, left: string, sep: string, right: string) =>
          isBibtexPageRangePair(left, right, /[–—−]/.test(sep))
            ? `${left}--${right}`
            : full,
      );
    })
    .join("");
}

export function buildCslJsonObject(
  input: CitationSourceInput,
  index = 1,
): CslJsonItem {
  const title = cleanText(input.title) || "Untitled";
  const authors = (input.authors ?? []).map(cleanText).filter(Boolean);
  const journal = cleanText(input.journal);
  const year =
    typeof input.year === "number" && Number.isInteger(input.year) && input.year > 1500
      ? input.year
      : undefined;
  const doi = cleanDoiString(input.doi);
  const url = doi
    ? `https://doi.org/${doi}`
    : cleanText(input.url) || undefined;
  const volume = cleanText(input.volume);
  const issue = cleanText(input.issue);
  const pages = cleanText(input.pages);

  const item: Record<string, unknown> = {
    id: cleanText(input.id) || makeBibtexKey(input, index),
    type: journal ? "article-journal" : "article",
    title,
  };
  if (authors.length > 0) {
    item.author = authors.map((raw) => {
      const { family, given, isCjk } = parseAuthorParts(raw);
      if (isCjk) return { literal: family, family };
      return given ? { family, given } : { family };
    });
  }
  if (journal) item["container-title"] = journal;
  if (year !== undefined) {
    item.issued = { "date-parts": [[year]] };
  }
  if (volume) item.volume = volume;
  if (issue) item.issue = issue;
  if (pages) item.page = pages;
  if (doi) item.DOI = doi;
  if (url) item.URL = url;
  return item as unknown as CslJsonItem;
}

/**
 * Deterministically formats academic metadata into standard citation strings.
 * Never fabricates missing volume, issue, page numbers, or DOIs.
 */
export function formatAcademicCitation(
  input: CitationSourceInput,
  style: CitationStyle,
  index = 1,
): string {
  if (style === "csljson") {
    return JSON.stringify(buildCslJsonObject(input, index), null, 2);
  }

  const title = cleanText(input.title) || "Untitled";
  const authors = (input.authors ?? []).map(cleanText).filter(Boolean);
  const journal = cleanText(input.journal);
  const year =
    typeof input.year === "number" && Number.isInteger(input.year) && input.year > 1500
      ? input.year
      : undefined;
  const doi = cleanDoiString(input.doi);
  const url = doi
    ? `https://doi.org/${doi}`
    : cleanText(input.url) || undefined;
  const volume = cleanText(input.volume);
  const issue = cleanText(input.issue);
  const pages = cleanText(input.pages);

  if (style === "bibtex") {
    const key = makeBibtexKey(input, index);
    const entryType = journal ? "article" : "misc";
    const fields: Array<[string, string]> = [["title", escapeBibtex(title)]];
    if (authors.length > 0) {
      fields.push([
        "author",
        authors
          .map((a) => {
            const { family, given, isCjk } = parseAuthorParts(a);
            if (isCjk || !given) return escapeBibtex(family);
            return escapeBibtex(`${family}, ${given}`);
          })
          .join(" and "),
      ]);
    }
    if (journal) fields.push(["journal", escapeBibtex(journal)]);
    if (year !== undefined) fields.push(["year", String(year)]);
    if (volume) fields.push(["volume", escapeBibtex(volume)]);
    if (issue) fields.push(["number", escapeBibtex(issue)]);
    if (pages) fields.push(["pages", escapeBibtex(normalizeBibtexPageRange(pages))]);
    if (doi) fields.push(["doi", doi]);
    if (url) fields.push(["url", url]);
    return `@${entryType}{${key},\n${fields
      .map(([k, v]) => `  ${k} = {${v}}`)
      .join(",\n")}\n}`;
  }

  if (style === "ris") {
    const lines: string[] = [
      `TY  - ${journal ? "JOUR" : "GEN"}`,
      `TI  - ${title}`,
    ];
    for (const a of authors) {
      const { family, given, isCjk } = parseAuthorParts(a);
      lines.push(`AU  - ${isCjk || !given ? family : `${family}, ${given}`}`);
    }
    if (journal) lines.push(`JO  - ${journal}`);
    if (year !== undefined) lines.push(`PY  - ${year}`);
    if (volume) lines.push(`VL  - ${volume}`);
    if (issue) lines.push(`IS  - ${issue}`);
    if (pages) {
      const [sp, ep] = pages.split(/[-–—]+/).map((s) => s.trim());
      if (sp) lines.push(`SP  - ${sp}`);
      if (ep) lines.push(`EP  - ${ep}`);
    }
    if (doi) lines.push(`DO  - ${doi}`);
    if (url) lines.push(`UR  - ${url}`);
    lines.push("ER  - ");
    return lines.join("\n");
  }

  if (style === "gbt7714") {
    const hasCjkAuthor = authors.some((a) => /[\u4e00-\u9fff]/u.test(a));
    const etAl = hasCjkAuthor ? "等" : "et al";
    const shownAuthors =
      authors.length > 3
        ? `${authors.slice(0, 3).map(formatGbtAuthor).join(", ")}, ${etAl}`
        : authors.map(formatGbtAuthor).join(", ");
    const docMark = journal ? (doi || url ? "[J/OL]" : "[J]") : url ? "[EB/OL]" : "[Z]";
    const segments: string[] = [];
    if (shownAuthors) segments.push(`${shownAuthors}.`);
    segments.push(`${title}${docMark}.`);
    if (journal) {
      let venue = journal;
      if (year !== undefined) venue += `, ${year}`;
      if (volume) venue += `, ${volume}`;
      if (issue) venue += `(${issue})`;
      if (pages) venue += `: ${pages}`;
      segments.push(`${venue}.`);
    } else if (year !== undefined) {
      segments.push(`${year}.`);
    }
    if (doi) segments.push(`DOI:${doi}.`);
    else if (url) segments.push(url);
    return `[${index}] ${segments.join(" ")}`.replace(/\s+/g, " ").trim();
  }

  if (style === "acs") {
    const authorStr = authors.map(formatAcsAuthor).join("; ");
    const segments: string[] = [];
    if (authorStr) segments.push(authorStr.endsWith(".") ? authorStr : `${authorStr}.`);
    segments.push(title.endsWith(".") ? title : `${title}.`);
    if (journal) {
      const venueParts = [journal];
      if (year !== undefined) venueParts.push(String(year));
      if (volume) venueParts.push(`${volume}${issue ? ` (${issue})` : ""}`);
      if (pages) venueParts.push(pages);
      segments.push(`${venueParts.join(", ")}.`);
    } else if (year !== undefined) {
      segments.push(`${year}.`);
    }
    if (doi) segments.push(`DOI: ${doi}.`);
    else if (url) segments.push(url);
    return segments.join(" ").replace(/\s+/g, " ").trim();
  }

  // APA 7th
  const apaAuthors =
    authors.length === 0
      ? ""
      : authors.length === 1
        ? formatApaAuthor(authors[0])
        : authors.length <= 20
          ? `${authors.slice(0, -1).map(formatApaAuthor).join(", ")}, & ${formatApaAuthor(authors[authors.length - 1])}`
          : `${authors.slice(0, 19).map(formatApaAuthor).join(", ")}, ... ${formatApaAuthor(authors[authors.length - 1])}`;
  const yearStr = year !== undefined ? `(${year}).` : "(n.d.).";
  const segments: string[] = [];
  if (apaAuthors) {
    segments.push(apaAuthors.endsWith(".") ? apaAuthors : `${apaAuthors}.`);
  }
  segments.push(yearStr);
  segments.push(title.endsWith(".") ? title : `${title}.`);
  if (journal) {
    let venue = journal;
    if (volume) venue += `, ${volume}`;
    if (issue) venue += `(${issue})`;
    if (pages) venue += `, ${pages}`;
    segments.push(`${venue}.`);
  }
  if (doi) segments.push(`https://doi.org/${doi}`);
  else if (url) segments.push(url);
  return segments.join(" ").replace(/\s+/g, " ").trim();
}

export function formatAcademicCitationBatch(
  inputs: readonly CitationSourceInput[],
  style: CitationStyle,
): string {
  if (style === "csljson") {
    return JSON.stringify(
      inputs.map((item, idx) => buildCslJsonObject(item, idx + 1)),
      null,
      2,
    );
  }
  return inputs
    .map((item, idx) => formatAcademicCitation(item, style, idx + 1))
    .join(style === "bibtex" || style === "ris" ? "\n\n" : "\n");
}

/**
 * Formats a single academic record into standard EndNote Tagged Import (`.enw`) format.
 * Never fabricates missing authors, journal, year, volume, issue, pages, DOI, or URL.
 */
export function formatEndNoteTaggedCitation(input: CitationSourceInput): string {
  const title = cleanText(input.title) || "Untitled";
  const authors = (input.authors ?? []).map(cleanText).filter(Boolean);
  const journal = cleanText(input.journal);
  const year =
    typeof input.year === "number" && Number.isInteger(input.year) && input.year > 1500
      ? input.year
      : undefined;
  const doi = cleanDoiString(input.doi);
  const url = doi
    ? `https://doi.org/${doi}`
    : cleanText(input.url) || undefined;
  const volume = cleanText(input.volume);
  const issue = cleanText(input.issue);
  const pages = cleanText(input.pages);

  const lines: string[] = [
    `%0 ${journal ? "Journal Article" : "Generic"}`,
    `%T ${title}`,
  ];
  for (const a of authors) {
    const { family, given, isCjk } = parseAuthorParts(a);
    lines.push(`%A ${isCjk || !given ? family : `${family}, ${given}`}`);
  }
  if (journal) lines.push(`%J ${journal}`);
  if (year !== undefined) lines.push(`%D ${year}`);
  if (volume) lines.push(`%V ${volume}`);
  if (issue) lines.push(`%N ${issue}`);
  if (pages) lines.push(`%P ${pages}`);
  if (doi) lines.push(`%R ${doi}`);
  if (url) lines.push(`%U ${url}`);
  return lines.join("\n");
}

export function formatEndNoteTaggedBatch(
  inputs: readonly CitationSourceInput[],
): string {
  return inputs.map((item) => formatEndNoteTaggedCitation(item)).join("\n\n");
}

const DOI_EXTRACT_RE = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/i;

function unescapeBibtexField(raw: string): string {
  return raw
    .replace(/\\([{}])/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministically parses pasted BibTeX, RIS, DOI lists, or numbered plain-text
 * bibliography lines into structured `PublicBibliographyCandidate` records for
 * public cross-database verification and hallucination checks.
 */
export function parseRawBibliographyInput(
  rawInput: string,
): PublicBibliographyCandidate[] {
  const text = (rawInput ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  // 1. BibTeX entries (@article{...}, @misc{...}, @inproceedings{...}, etc.)
  if (/@[a-zA-Z]+\s*\{/.test(text)) {
    const entries: PublicBibliographyCandidate[] = [];
    const blocks = text.split(/(?=@[a-zA-Z]+\s*\{)/).map((b) => b.trim()).filter(Boolean);
    for (const block of blocks) {
      if (!/^@[a-zA-Z]+\s*\{/.test(block)) continue;
      const readField = (name: string): string | undefined => {
        const re = new RegExp(
          `\\b${name}\\s*=\\s*(?:\\{([\\s\\S]*?)\\}|"([\\s\\S]*?)"|(\\d{4}))(?=\\s*,|\\s*\\}\\s*$)`,
          "i",
        );
        const match = re.exec(block);
        const val = match?.[1] ?? match?.[2] ?? match?.[3];
        return val ? unescapeBibtexField(val) : undefined;
      };
      const title = readField("title");
      const rawAuthor = readField("author");
      const journal = readField("journal") ?? readField("booktitle");
      const yearNum = Number(readField("year"));
      const doiField = readField("doi") ?? DOI_EXTRACT_RE.exec(block)?.[1];
      const parsedDoi = cleanDoiString(doiField);
      const parsedAuthors = rawAuthor
        ? rawAuthor.split(/\s+and\s+/i).map(cleanText).filter(Boolean)
        : undefined;
      entries.push({
        rawText: block,
        parsedTitle: title || undefined,
        parsedDoi,
        parsedAuthors: parsedAuthors?.length ? parsedAuthors : undefined,
        parsedYear:
          Number.isInteger(yearNum) && yearNum >= 1500 && yearNum <= 2100
            ? yearNum
            : undefined,
        parsedJournal: journal || undefined,
      });
    }
    if (entries.length > 0) return entries.slice(0, 60);
  }

  // 2. RIS records (TY  - ... ER  - )
  if (/^TY\s+-\s+/m.test(text)) {
    const entries: PublicBibliographyCandidate[] = [];
    const blocks = text
      .split(/\nER\s+-\s*(?:\n|$)/)
      .map((b) => b.trim())
      .filter((b) => /^TY\s+-\s+/m.test(b));
    for (const block of blocks) {
      const authors: string[] = [];
      let title: string | undefined;
      let journal: string | undefined;
      let year: number | undefined;
      let doi: string | undefined;
      for (const line of block.split("\n")) {
        const tagMatch = /^([A-Z0-9]{2})\s+-\s*(.*)$/.exec(line.trim());
        if (!tagMatch) continue;
        const [, tag, valRaw] = tagMatch;
        const val = cleanText(valRaw);
        if (!val) continue;
        if ((tag === "TI" || tag === "T1") && !title) title = val;
        else if (tag === "AU" || tag === "A1") authors.push(val);
        else if ((tag === "JO" || tag === "T2" || tag === "JF") && !journal) journal = val;
        else if ((tag === "PY" || tag === "Y1") && !year) {
          const yMatch = /\b(19\d{2}|20\d{2})\b/.exec(val);
          if (yMatch) year = Number(yMatch[1]);
        } else if (tag === "DO" && !doi) {
          doi = cleanDoiString(val);
        }
      }
      if (!doi) doi = cleanDoiString(DOI_EXTRACT_RE.exec(block)?.[1]);
      entries.push({
        rawText: `${block}\nER  - `,
        parsedTitle: title,
        parsedDoi: doi,
        parsedAuthors: authors.length ? authors : undefined,
        parsedYear: year,
        parsedJournal: journal,
      });
    }
    if (entries.length > 0) return entries.slice(0, 60);
  }

  // 3. Plain-text DOI list or numbered bibliography lines
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const candidates: PublicBibliographyCandidate[] = [];
  for (const line of lines) {
    const stripped = line.replace(/^(?:\[\d+\]|\d+[.)])\s*/, "").trim();
    if (!stripped) continue;
    const doiMatch = DOI_EXTRACT_RE.exec(stripped);
    const parsedDoi = cleanDoiString(doiMatch?.[1]);
    // Pure DOI line
    if (
      parsedDoi &&
      stripped
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
        .replace(/^doi:\s*/i, "")
        .replace(/[.,;)\]>]+$/g, "")
        .trim() === parsedDoi
    ) {
      candidates.push({
        rawText: line,
        parsedDoi,
      });
      continue;
    }

    const yearMatch = /\b(19\d{2}|20\d{2})\b/.exec(stripped);
    const parsedYear = yearMatch ? Number(yearMatch[1]) : undefined;
    const withoutDoi = stripped
      .replace(/https?:\/\/(?:dx\.)?doi\.org\/[^\s]+/gi, "")
      .replace(/\bdoi:\s*10\.\d{4,9}\/[^\s]+/gi, "")
      .replace(/\[(?:J\/OL|J|EB\/OL|M|C|D|Z)\]/gi, "")
      .trim();

    // Extract title heuristic: quoted segment, or the longest sentence segment between periods
    const quoted = /["“]([^"”]{10,260})["”]/.exec(withoutDoi)?.[1];
    let parsedTitle = quoted ? cleanText(quoted) : undefined;
    let parsedAuthors: string[] | undefined;

    if (!parsedTitle) {
      // 1) APA style: `Authors (2023). Title. Journal...`
      const apaSplit = /^(.*?)\(\s*(?:19|20)\d{2}[a-z]?\s*\)\.?\s+(.+)$/.exec(
        withoutDoi,
      );
      if (apaSplit) {
        const authorBlock = cleanText(apaSplit[1]);
        const restAfterYear = cleanText(apaSplit[2]);
        if (authorBlock) {
          parsedAuthors = authorBlock
            .replace(/,?\s*(?:et\s+al\.?|等)$/i, "")
            .split(/\s*(?:;|&|\band\b)\s*/i)
            .map(cleanText)
            .filter((t) => t.length >= 2)
            .slice(0, 6);
        }
        const titleSeg = restAfterYear.split(/(?<![A-Z])\.\s+/)[0];
        parsedTitle = cleanText(titleSeg);
      } else {
        // 2) GB/T 7714 or ACS style: avoid splitting after single-letter initials (`J. A.`)
        const normalizedSegs = withoutDoi
          .split(/(?<![A-Z])\.\s+/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 4);
        if (normalizedSegs.length >= 2) {
          const firstSeg = normalizedSegs[0];
          if (
            /,|;|\bet\s+al\b|等|&/i.test(firstSeg) ||
            firstSeg.split(/\s+/).length <= 5
          ) {
            parsedAuthors = firstSeg
              .replace(/,?\s*(?:et\s+al\.?|等)$/i, "")
              .split(/\s*(?:;|,|&|\band\b)\s*/i)
              .map(cleanText)
              .filter((t) => t.length >= 2)
              .slice(0, 6);
            parsedTitle = cleanText(normalizedSegs[1]);
          } else {
            parsedTitle = cleanText(
              normalizedSegs.reduce(
                (best, cur) => (cur.length > best.length ? cur : best),
                normalizedSegs[0],
              ),
            );
          }
        } else {
          parsedTitle = cleanText(withoutDoi);
        }
      }
    }

    candidates.push({
      rawText: line,
      parsedTitle: parsedTitle && parsedTitle.length >= 5 ? parsedTitle : undefined,
      parsedDoi,
      parsedAuthors: parsedAuthors?.length ? parsedAuthors : undefined,
      parsedYear,
    });
  }

  return candidates.slice(0, 60);
}

export interface PrismaLookupReportInput {
  readonly query: string;
  readonly executedQueries: readonly string[];
  readonly retrievedAtIso?: string;
  readonly traces: readonly PublicSourceTraceEntry[];
  readonly totalRawHits: number;
  readonly deduplicatedCount: number;
  readonly openAccessCount: number;
  readonly retractedOrAlertCount?: number;
  readonly selectedPapers: ReadonlyArray<
    CitationSourceInput & {
      readonly isOpenAccess?: boolean;
      readonly isRetracted?: boolean;
      readonly citationCount?: number;
      readonly matchedSources?: readonly string[];
      readonly summaryPoint?: string;
    }
  >;
  readonly synthesisMarkdown?: string;
  readonly comparisonMarkdownTable?: string;
  readonly citationStyle?: CitationStyle;
}

/**
 * Generates a complete PRISMA-style retrieval methodology & evidence synthesis
 * Markdown manuscript with inline `[1]..[N]` citations and formatted references.
 */
export function buildPrismaLookupReviewMarkdown(
  input: PrismaLookupReportInput,
): string {
  const dateStr = (input.retrievedAtIso ?? new Date().toISOString()).slice(0, 10);
  const style = input.citationStyle ?? "gbt7714";
  const lines: string[] = [
    `# 文献检索方法学与证据综述报告：${cleanText(input.query) || "未命名课题"}`,
    "",
    `- **检索日期**：${dateStr}`,
    `- **引用格式**：${CITATION_STYLE_LABELS[style]}`,
    `- **多路检索式（${input.executedQueries.length} 组）**：${
      input.executedQueries.length > 0
        ? input.executedQueries.map((q) => `\`${q}\``).join(" · ")
        : `\`${cleanText(input.query)}\``
    }`,
    "",
    "## 一、PRISMA 风格检索筛选统计",
    "",
    "| 筛选阶段 | 文献数量 | 说明 |",
    "| --- | --- | --- |",
    `| 1. 多源公开数据库原始命中（Identification） | ${input.totalRawHits} 篇 | 并发检索 ${new Set(input.traces.map((t) => t.source)).size || 0} 个免密钥公开学术接口 |`,
    `| 2. DOI / 规范化标题跨源去重（Deduplicated） | ${input.deduplicatedCount} 篇 | 剔除重复题录 ${Math.max(0, input.totalRawHits - input.deduplicatedCount)} 篇 |`,
    `| 3. 开放获取全文可用（Open-Access Eligible） | ${input.openAccessCount} 篇 | 具备合法公开 PDF 或 PMC JATS 全文 XML |`,
    `| 4. 撤稿 / 勘误风险标记（Editorial Alerts） | ${input.retractedOrAlertCount ?? 0} 篇 | OpenAlex / Crossref 撤稿或勘误核查 |`,
    `| 5. 纳入横向精读与综述（Included in Synthesis） | ${input.selectedPapers.length} 篇 | 带真实元数据与角标溯源 |`,
    "",
  ];

  if (input.traces.length > 0) {
    lines.push("### 各公开数据源响应明细", "");
    lines.push("| 数据源 | 检索子式 | 状态 | 命中数 | 耗时 (ms) |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const trace of input.traces) {
      lines.push(
        `| ${trace.source} | \`${trace.query.replace(/\|/g, "\\|")}\` | ${trace.status} | ${trace.count} | ${trace.durationMs} |`,
      );
    }
    lines.push("");
  }

  lines.push("## 二、代表性文献证据综述", "");
  if (input.synthesisMarkdown?.trim()) {
    lines.push(input.synthesisMarkdown.trim(), "");
  } else if (input.selectedPapers.length > 0) {
    for (let i = 0; i < input.selectedPapers.length; i += 1) {
      const p = input.selectedPapers[i];
      const firstAuthor = p.authors?.[0] ?? "作者未详";
      const alertTag = p.isRetracted ? " ⚠️ **[已撤稿预警]**" : "";
      const venueTag = [p.journal, p.year].filter(Boolean).join(", ");
      const point = p.summaryPoint
        ? cleanText(p.summaryPoint)
        : `报道了“${cleanText(p.title)}”${venueTag ? `（${venueTag}）` : ""}${
            typeof p.citationCount === "number" ? `，公开被引 ${p.citationCount} 次` : ""
          }。`;
      lines.push(`- **${firstAuthor} 等** [${i + 1}]${alertTag}：${point}`);
    }
    lines.push("");
  } else {
    lines.push("_当前尚未勾选纳入综述的代表性文献。_", "");
  }

  if (input.comparisonMarkdownTable?.trim()) {
    lines.push("## 三、多源横向对比矩阵", "", input.comparisonMarkdownTable.trim(), "");
  }

  lines.push(`## 四、参考文献（${CITATION_STYLE_LABELS[style]}）`, "");
  if (input.selectedPapers.length > 0) {
    if (style === "bibtex" || style === "ris" || style === "csljson") {
      const fenceLang = style === "csljson" ? "json" : style;
      lines.push(
        `\`\`\`${fenceLang}`,
        formatAcademicCitationBatch(input.selectedPapers, style),
        "```",
      );
    } else {
      lines.push(formatAcademicCitationBatch(input.selectedPapers, style));
    }
  } else {
    lines.push("_暂无参考文献条目。_");
  }

  return `${lines.join("\n").trim()}\n`;
}
