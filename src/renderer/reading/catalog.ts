import {shareText} from "../research/shareText";
import {
  formatAcademicCitationBatch,
  formatEndNoteTaggedBatch,
  normalizeBibtexPageRange,
  type CitationSourceInput,
} from "../../shared/literature/citationFormatter";
import { abbreviateJournalIso4 } from "../../shared/literature/intel/journalAbbrevIso4";
import {
  latexToUnicodeAcademic,
  unicodeToBibtexLatex,
} from "../../shared/literature/intel/latexBibtexUnicode";
import type { Paper, PaperFolder } from "../../shared/models";

export type ReadingState = NonNullable<Paper["readingState"]>;
export const statusNames = { inbox: "待读", reading: "在读", done: "已读" } as const;
export const stateOf = (p: Paper): ReadingState => p.readingState ??
  (p.lastPage > 0 || p.bookmarks.length || p.notes.trim() ? "reading" : "inbox");
export type Shelf = "all" | "project" | "favorite" | "supplement" | "duplicates" | ReadingState;
export type Sort = "recent" | "year" | "title";
export type CatalogFilter = { shelf: Shelf; query: string; folder?: string; tag?: string; order: Sort };
export const NO_FOLDER = "@unfiled";

export function normalizeTerm(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[‐‑–—−]/g, "-").replace(/\s+/g," ").trim();
}

export function parseTags(tags: readonly string[]) {
  const distinct = new Map<string,string>();
  for (const tag of tags) {
    const value = tag.trim().replace(/^#+/,"").trim().replace(/\s+/g," ");
    if (!value) continue;
    if (value.length > 48 || /[\x00-\x1f]/.test(value)) throw Error("单个标签应在 48 个字符以内。");
    const key = normalizeTerm(value);
    if (!distinct.has(key)) distinct.set(key,value);
  }
  if (distinct.size > 40) throw Error("每篇文献最多可保留 40 个标签。");
  return [...distinct.values()];
}

export function suggestedTags(p: Paper) {
  const existing = new Set((p.tags ?? []).map(normalizeTerm));
  const suggestions: string[] = [];
  const sorted = [...(p.analysis?.concepts ?? [])].sort((a,b) =>
    (b.related_concepts?.length ?? 0) - (a.related_concepts?.length ?? 0));
  for (const {name} of sorted) {
    const tag = name.trim();
    if (!tag || tag.length > 36 || existing.has(normalizeTerm(tag)) || /[\x00-\x1f,，;；]/.test(tag)) continue;
    suggestions.push(tag);
    existing.add(normalizeTerm(tag));
    if (suggestions.length === 3) break;
  }
  return suggestions;
}

export function doiKey(p: Pick<Paper,"doi">) {
  const value = (p.doi ?? "").replace(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi\s*:\s*)/i,"").trim().toLowerCase();
  return /^10\.\d{4,9}\/[^\s<>]+$/.test(value)&&shareText(value)===value ? value : "";
}

/** Review hints only. A supporting PDF can deliberately share its parent's DOI. */
export function duplicateHints(papers: readonly Paper[]) {
  const grouped = new Map<string, string[]>();
  for (const p of papers) {
    if (p.attachmentRole === "supplement" || p.parentPaperId) continue;
    const title = normalizeTerm(p.title).replace(/[\p{P}\p{Z}]/gu,"");
    const doi = doiKey(p);
    const keys = [doi && "doi:"+doi, title.length >= 8 && "title:"+title];
    for (const key of keys) if (key) {
      const ids = grouped.get(key) ?? [];
      ids.push(p.id);
      grouped.set(key,ids);
    }
  }
  const hints = new Map<string, {basis:"DOI"|"题名"; ids:string[]}>();
  for (const [key,ids] of grouped) if (ids.length>1) {
    for (const id of ids) if (key.startsWith("doi:") || !hints.has(id))
      hints.set(id,{basis:key.startsWith("doi:")?"DOI":"题名",ids});
  }
  return hints;
}

export function paperMatches(p: Paper, shelf: Shelf, project: ReadonlySet<string>,
  duplicates: ReturnType<typeof duplicateHints>) {
  switch (shelf) {
    case "all": return true;
    case "project": return project.has(p.id);
    case "favorite": return p.isFavorite;
    case "supplement": return p.attachmentRole === "supplement" || !!p.parentPaperId;
    case "duplicates": return duplicates.has(p.id);
    default: return stateOf(p) === shelf;
  }
}

export const describePaper = (p:Paper) => [p.title,p.filename,p.doi,p.authors?.join(" "),p.journal,p.year,
  p.tags?.join(" "),p.analysis?.concepts.map(c=>c.name+" "+c.definition).join(" "),p.analysis?.summary,p.notes]
  .filter(Boolean).join(" ");

export function catalogPapers(papers:readonly Paper[], filter:CatalogFilter, project: ReadonlySet<string>,
  duplicates=duplicateHints(papers)) {
  const terms=normalizeTerm(filter.query).split(/\s+/).filter(Boolean);
  const tag=filter.tag && normalizeTerm(filter.tag);
  return papers.filter(p=>{
    if (!paperMatches(p,filter.shelf,project,duplicates)) return false;
    if (filter.folder && (p.folderID ?? NO_FOLDER) !== filter.folder) return false;
    if (tag && !p.tags?.some(t=>normalizeTerm(t)===tag)) return false;
    if (!terms.length) return true;
    const searchable=normalizeTerm(describePaper(p));
    return terms.every(t=>searchable.includes(t));
  }).sort((a,b)=>{
    if (filter.shelf==="duplicates") {
      const keyA=duplicates.get(a.id)?.ids[0] ?? "";
      const keyB=duplicates.get(b.id)?.ids[0] ?? "";
      if (keyA!==keyB) return keyA.localeCompare(keyB);
    }
    return (filter.order==="year" ? (b.year??0)-(a.year??0) :
      filter.order==="title" ? a.title.localeCompare(b.title,"zh-CN") : b.addedAt-a.addedAt);
  });
}

export type MetadataPatch={doi:string;authors?:string[];journal?:string;year?:number;title?:string};
export type PaperChange = {kind:"version";group?:string} | {kind:"metadata";record:MetadataPatch;original:string} | {kind:"status";state:ReadingState} | {kind:"folder";folder?:string} |
  {kind:"tag"|"untag";tags:string[]} | {kind:"favorite";active:boolean} |
  {kind:"suggest"} | {kind:"curated";tags:ReadonlyMap<string,string[]>};

export function applyCatalogChange(papers:readonly Paper[], ids:ReadonlySet<string>, change:PaperChange, folders:readonly PaperFolder[]) {
  if (!ids.size || papers.filter(p=>ids.has(p.id)).length!==ids.size) throw Error("所选论文已变化，请重新选择。");
  if (change.kind==="folder" && change.folder && !folders.some(f=>f.id===change.folder)) throw Error("目标文件夹已移除。");
  return papers.map(p=>{
    if (!ids.has(p.id)) return p;
    switch (change.kind) {
      case "version": {
       if(p.attachmentRole==="supplement"||p.parentPaperId)throw Error("补充材料请保留在原文下。");
       if(change.group&&p.versionGroup&&change.group!==p.versionGroup)throw Error("该文献已归组，请先解除原分组。");
       return {...p,versionGroup:change.group};
      }
      case "metadata": {
        const r=change.record;
        if(change.original!==doiKey(p)||!doiKey(r)||(change.original&&doiKey(r)!==change.original))throw Error("题录已变化，请重新核对 DOI。");
        return {...p,doi:doiKey(r),...(!p.journal&&r.journal?{journal:r.journal.slice(0,1000)}:{}),
          ...(!p.title&&r.title?{title:r.title.slice(0,800)}:{}),
          ...(!p.authors?.length&&r.authors?.length?{authors:r.authors.slice(0,500).map(a=>a.slice(0,300))}:{}),
          ...(!p.year&&r.year&&Number.isInteger(r.year)&&r.year>=1000&&r.year<3000?{year:r.year}:{})};
      }
      case "favorite": return {...p,isFavorite:change.active};
      case "folder": return {...p,folderID:change.folder};
      case "status": return {...p,readingState:change.state};
      case "tag":
      case "curated":
      case "suggest": {
        const tags = change.kind==="suggest" ? suggestedTags(p) :
          change.kind==="curated" ? change.tags.get(p.id) ?? [] : change.tags;
        return tags.length ? {...p,tags:parseTags([...(p.tags??[]),...tags])} : p;
      }
      case "untag": {
        const remove = new Set(change.tags.map(normalizeTerm));
        return {...p,tags:p.tags?.filter(t=>!remove.has(normalizeTerm(t)))};
      }
    }
  });
}

export type CitationExportFormat =
  | "bib"
  | "ris"
  | "enw"
  | "gbt7714"
  | "acs"
  | "apa"
  | "csljson";

export interface BibliographyPolishOptions {
  readonly iso4Abbrev?: boolean;
  readonly cleanLatexAndChem?: boolean;
}

export type BibliographicPaper = Paper & {
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
};

export const CITATION_EXPORT_META: Readonly<
  Record<
    CitationExportFormat,
    { readonly label: string; readonly ext: string; readonly mime: string }
  >
> = {
  bib: {
    label: "BibTeX",
    ext: "bib",
    mime: "application/x-bibtex;charset=utf-8",
  },
  ris: {
    label: "RIS",
    ext: "ris",
    mime: "application/x-research-info-systems;charset=utf-8",
  },
  enw: {
    label: "EndNote",
    ext: "enw",
    mime: "application/x-endnote-refer;charset=utf-8",
  },
  gbt7714: {
    label: "GB/T 7714",
    ext: "txt",
    mime: "text/plain;charset=utf-8",
  },
  acs: {
    label: "ACS",
    ext: "txt",
    mime: "text/plain;charset=utf-8",
  },
  apa: {
    label: "APA",
    ext: "txt",
    mime: "text/plain;charset=utf-8",
  },
  csljson: {
    label: "CSL-JSON",
    ext: "json",
    mime: "application/json;charset=utf-8",
  },
};

const PREPRINT_VENUE_PATTERN =
  /\b(?:arxiv|chemrxiv|biorxiv|medrxiv|ssrn|preprints?|research\s*square)\b|^corr\b/i;

const HTML_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", minus: "−", plusmn: "±", times: "×",
  middot: "·", bull: "•", deg: "°", micro: "μ", permil: "‰", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ",
  lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
  Delta: "Δ", Gamma: "Γ", Lambda: "Λ", Omega: "Ω", Phi: "Φ", Pi: "Π", Sigma: "Σ", Theta: "Θ",
};

const SUB_DIGITS = "₀₁₂₃₄₅₆₇₈⁹";
const SUP_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎", x: "ₓ", n: "ₙ", i: "ᵢ", j: "ⱼ",
};
const SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
};

const IUPAC_ELEMENT_SYMBOLS = new Set(
  (
    "H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn " +
    "Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La " +
    "Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po " +
    "At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg " +
    "Cn Nh Fl Mc Lv Ts Og D T"
  ).split(" "),
);

function titleLine(text:string) {
  return shareText(text).replace(/[\x00-\x1f\x7f\u2028\u2029]+/g," ").replace(/\s+/g," ").trim();
}

function decodeHtmlEntitiesOnce(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (full, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&#([0-9]{1,7});/g, (full, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&([A-Za-z][A-Za-z0-9]{1,15});/g, (full, name: string) => HTML_NAMED_ENTITIES[name] ?? full);
}

function stripGenericMarkupTags(input: string): string {
  return input.replace(/<\/?[A-Za-z][A-Za-z0-9:_-]*(?:\s[^<>]*?)?>/g, "");
}

function stripHtmlAndJatsMarkup(raw: string): string {
  if (!raw) return "";
  let s = raw.replace(
    /<(?:[A-Za-z0-9_-]+:)?scp\b[^>]*>\s*([dlrs])\s*<\/(?:[A-Za-z0-9_-]+:)?scp>(?=\s*[-–])/gi,
    (_, letter: string) => letter.toUpperCase(),
  );
  for (let pass = 0; pass < 2; pass += 1) {
    const next = s
      .replace(
        /<(?:[A-Za-z0-9_-]+:)?(?:sub|inf)\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?(?:sub|inf)>/gi,
        (_, body: string) => {
          const inner = decodeHtmlEntitiesOnce(stripGenericMarkupTags(body)).trim();
          if (!inner) return "";
          const mapped = [...inner].map((ch) =>
            ch >= "0" && ch <= "9" ? SUB_DIGITS[ch.charCodeAt(0) - 48] : ch === "." ? "." : SUBSCRIPT_MAP[ch],
          );
          return mapped.every((c): c is string => c !== undefined) ? mapped.join("") : inner;
        },
      )
      .replace(
        /<(?:[A-Za-z0-9_-]+:)?sup\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?sup>/gi,
        (_, body: string) => {
          const inner = decodeHtmlEntitiesOnce(stripGenericMarkupTags(body)).trim();
          if (!inner) return "";
          if (inner === "•" || inner === ".") return "•";
          if (inner === "‡" || inner === "†" || inner === "°" || inner === "*") return inner;
          const mapped = [...inner].map((ch) =>
            ch >= "0" && ch <= "9" ? SUP_DIGITS[ch.charCodeAt(0) - 48] : SUPERSCRIPT_MAP[ch],
          );
          return mapped.every((c): c is string => c !== undefined) ? mapped.join("") : inner;
        },
      );
    if (next === s) break;
    s = next;
  }
  s = stripGenericMarkupTags(s);
  s = decodeHtmlEntitiesOnce(decodeHtmlEntitiesOnce(s));
  return s.replace(/[\u00A0\s]+/g, " ").trim().normalize("NFC");
}

function cleanAcademicFieldToUnicode(raw: string, convertTypography = true): string {
  const safe = titleLine(raw);
  if (!safe) return "";
  return latexToUnicodeAcademic(stripHtmlAndJatsMarkup(safe), { convertTypography })
    .replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

function resolveJournalName(
  rawJournal: string | undefined,
  polishOptions?: BibliographyPolishOptions,
): string {
  if (!rawJournal) return "";
  let journal = polishOptions?.cleanLatexAndChem
    ? cleanAcademicFieldToUnicode(rawJournal)
    : titleLine(rawJournal);
  if (journal && polishOptions?.iso4Abbrev && !PREPRINT_VENUE_PATTERN.test(journal)) {
    const abbrev = abbreviateJournalIso4(journal);
    if (abbrev) journal = titleLine(abbrev);
  }
  return journal;
}

function normalizeUnicodeChemicalSubscriptsToAscii(title: string): string {
  return title.replace(
    /([A-Za-z)\]])([₀₁₂₃₄₅₆₇₈⁹]+)/g,
    (_, prefix: string, subDigits: string) =>
      prefix + [...subDigits].map((d) => String(SUB_DIGITS.indexOf(d))).join(""),
  );
}

function protectBibtexTitleTokens(bibtexEscapedTitle: string): string {
  let out = "";
  let braceDepth = 0;
  let inMath = false;
  let i = 0;
  while (i < bibtexEscapedTitle.length) {
    const ch = bibtexEscapedTitle[i]!;
    if (ch === "\\") {
      if (i + 1 < bibtexEscapedTitle.length && /[A-Za-z]/.test(bibtexEscapedTitle[i + 1]!)) {
        let endCmd = i + 2;
        while (endCmd < bibtexEscapedTitle.length && /[A-Za-z]/.test(bibtexEscapedTitle[endCmd]!)) endCmd += 1;
        out += bibtexEscapedTitle.slice(i, endCmd);
        i = endCmd;
      } else {
        out += bibtexEscapedTitle.slice(i, Math.min(i + 2, bibtexEscapedTitle.length));
        i += 2;
      }
    } else if (ch === "$") {
      inMath = !inMath;
      out += ch;
      i += 1;
    } else if (ch === "{") {
      braceDepth += 1;
      out += ch;
      i += 1;
    } else if (ch === "}") {
      if (braceDepth > 0) braceDepth -= 1;
      out += ch;
      i += 1;
    } else if (braceDepth === 0 && !inMath && /[A-Za-z0-9]/.test(ch)) {
      let endTok = i + 1;
      while (endTok < bibtexEscapedTitle.length && /[A-Za-z0-9]/.test(bibtexEscapedTitle[endTok]!)) endTok += 1;
      const word = bibtexEscapedTitle.slice(i, endTok);
      const elemDigit = /^([A-Z][a-z]?)[0-9]+[A-Za-z0-9]*$/.exec(word);
      const protect =
        /[A-Z].*[A-Z]/.test(word) ||
        /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(word) ||
        /^[0-9]+D$/.test(word) ||
        Boolean(elemDigit && IUPAC_ELEMENT_SYMBOLS.has(elemDigit[1]!));
      out += protect ? `{${word}}` : word;
      i = endTok;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function encodeBibtexSafeText(cleanUnicodeText: string): string {
  return unicodeToBibtexLatex(cleanUnicodeText, {
    diacriticStyle: "bibtex-braced",
    convertChemicalFormulas: false,
    escapeSpecialChars: true,
    protectAcronyms: false,
  });
}

export function shortCitation(p:Paper, polishOptions?:BibliographyPolishOptions) {
  const cleanField = polishOptions?.cleanLatexAndChem
    ? (s: string) => cleanAcademicFieldToUnicode(s)
    : titleLine;
  const authors=(p.authors??[]).map(cleanField).filter(Boolean).join(", ");
  const year=p.year?"("+p.year+")":"";
  const doi=doiKey(p);
  const journal=resolveJournalName(p.journal,polishOptions);
  return [[authors,year].filter(Boolean).join(" "),cleanField(p.title),journal,
    doi&&"https://doi.org/"+doi].filter(Boolean).map(v=>/[.。?!]$/.test(v)||v.startsWith("https://")?v:v+".").join(" ");
}

// Keep a citation key stable when a paper is exported alone or as part of a batch.
function citationKey(p:Paper) {
  const source=doiKey(p)||normalizeTerm(titleLine(p.title));
  let code=2166136261;
  for(let i=0;i<source.length;i++)code=Math.imul(code^source.charCodeAt(i),16777619);
  return "illuminate"+(p.year||"nd")+"_"+(code>>>0).toString(36);
}

/** Only bibliographic metadata leaves this function. Never include notes, paths or chat history. */
export function bibliography(
  papers:readonly BibliographicPaper[],
  format:CitationExportFormat,
  polishOptions?:BibliographyPolishOptions,
) {
  const used=new Map<string,number>();
  const cleanField = polishOptions?.cleanLatexAndChem
    ? (s: string) => cleanAcademicFieldToUnicode(s)
    : titleLine;
  const bibPlain = (s:string)=>cleanAcademicFieldToUnicode(s,false).replace(/[{}\\]/g,"").replace(/[&#%_$]/g,c=>"\\"+c);

  if (format === "bib" || format === "ris") {
    return papers.map(p=>{
      const authors=(p.authors??[]).map(cleanField).filter(Boolean);
      const doi=doiKey(p);
      const title=cleanField(p.title || "Untitled") || "Untitled";
      const journal=resolveJournalName(p.journal,polishOptions);
      const year=typeof p.year==="number"&&Number.isInteger(p.year)&&p.year>=1000&&p.year<3000?p.year:undefined;
      const volume=p.volume?titleLine(p.volume):"";
      const issue=p.issue?titleLine(p.issue):"";
      const rawPages=p.pages?titleLine(p.pages):"";

      if(format==="ris"){
        const pageLines:string[]=[];
        if(rawPages){
          const [sp,ep]=rawPages.split(/[-–—]+/).map(s=>s.trim());
          if(sp)pageLines.push("SP  - "+sp);
          if(ep)pageLines.push("EP  - "+ep);
        }
        return [
          "TY  - "+(p.attachmentRole==="supplement"?"GEN":journal?"JOUR":"GEN"),
          "TI  - "+title,
          ...authors.map(a=>"AU  - "+a),
          journal&&"JO  - "+journal,
          year&&"PY  - "+year,
          volume&&"VL  - "+volume,
          issue&&"IS  - "+issue,
          ...pageLines,
          doi&&"DO  - "+doi,
          "ER  - ",
        ].filter(Boolean).join("\r\n");
      }

      const normalizedPages=rawPages?normalizeBibtexPageRange(rawPages):"";
      const key=citationKey(p);
      const sequence=(used.get(key)??0)+1;
      used.set(key,sequence);
      const entryType=journal&&p.attachmentRole!=="supplement"?"article":"misc";

      const titleVal = polishOptions?.cleanLatexAndChem
        ? protectBibtexTitleTokens(
            encodeBibtexSafeText(normalizeUnicodeChemicalSubscriptsToAscii(title)),
          )
        : bibPlain(title);
      const authorVal = authors.length
        ? polishOptions?.cleanLatexAndChem
          ? authors.map(encodeBibtexSafeText).join(" and ")
          : bibPlain(authors.join(" and "))
        : "";
      const journalVal = journal
        ? polishOptions?.cleanLatexAndChem
          ? encodeBibtexSafeText(journal)
          : bibPlain(journal)
        : "";

      const fields:Array<[string,string]>=[
        ["title",titleVal],
        ["author",authorVal],
        ["journal",journalVal],
        ["year",year?String(year):""],
        ["volume",volume?bibPlain(volume):""],
        ["number",issue?bibPlain(issue):""],
        ["pages",normalizedPages?bibPlain(normalizedPages):""],
        ["doi",doi?doi.replace(/[{}]/g,""):""],
      ];
      return "@"+entryType+"{"+key+(sequence>1?"_"+sequence:"")+",\n"+
        fields.filter(([,v])=>v).map(([k,value])=>"  "+k+" = {"+value+"}").join(",\n")+"\n}";
    }).join("\r\n\r\n")+"\r\n";
  }

  const inputs: CitationSourceInput[] = papers.map((p) => {
    const key = citationKey(p);
    const sequence = (used.get(key) ?? 0) + 1;
    used.set(key, sequence);
    const uniqueKey = sequence > 1 ? `${key}_${sequence}` : key;
    const title = cleanField(p.title || "Untitled") || "Untitled";
    const authors = (p.authors ?? []).map(cleanField).filter(Boolean);
    const journal =
      p.attachmentRole === "supplement"
        ? ""
        : resolveJournalName(p.journal, polishOptions);
    const year =
      typeof p.year === "number" &&
      Number.isInteger(p.year) &&
      p.year > 1500 &&
      p.year < 3000
        ? p.year
        : undefined;
    const doi = doiKey(p);
    const volume = p.volume ? titleLine(p.volume) : "";
    const issue = p.issue ? titleLine(p.issue) : "";
    const pages = p.pages ? titleLine(p.pages) : "";

    return {
      id: uniqueKey,
      title,
      authors: authors.length ? authors : undefined,
      journal: journal || undefined,
      year,
      doi: doi || undefined,
      volume: volume || undefined,
      issue: issue || undefined,
      pages: pages || undefined,
    };
  });

  if (format === "enw") {
    return formatEndNoteTaggedBatch(inputs);
  }
  return formatAcademicCitationBatch(inputs, format);
}
