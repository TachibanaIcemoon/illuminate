export type CitationStyle = "gbt7714" | "acs" | "apa" | "bibtex" | "ris";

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
};

function cleanText(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function cleanDoi(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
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

/**
 * Deterministically formats academic metadata into standard citation strings.
 * Never fabricates missing volume, issue, page numbers, or DOIs.
 */
export function formatAcademicCitation(
  input: CitationSourceInput,
  style: CitationStyle,
  index = 1,
): string {
  const title = cleanText(input.title) || "Untitled";
  const authors = (input.authors ?? []).map(cleanText).filter(Boolean);
  const journal = cleanText(input.journal);
  const year =
    typeof input.year === "number" && Number.isInteger(input.year) && input.year > 1500
      ? input.year
      : undefined;
  const doi = cleanDoi(input.doi);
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
    if (pages) fields.push(["pages", escapeBibtex(pages)]);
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
  return inputs
    .map((item, idx) => formatAcademicCitation(item, style, idx + 1))
    .join(style === "bibtex" || style === "ris" ? "\n\n" : "\n");
}
