import type { ProgressiveLookupProgressSnapshot } from "./lookupViewTypes";
import {
  PUBLIC_ACADEMIC_SOURCES, type PublicAcademicSourceID, type PublicEditorialAlert,
  type PublicFullTextSnippet, type PublicLookupPaperItem, type PublicPaperAccessTier,
  type PublicPaperLookupRequest, type PublicPaperLookupResponse, type PublicSourceTraceEntry,
  type PublicVenueMetrics,
} from "../../shared/literature/publicLookupTypes";
import { foldChemicalSubSupToAscii } from "../../shared/literature/chemicalFormulaTypography";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import {
  findMatchingLocalPaperForLookupItem, makeLookupPaperKey,
  runPublicPaperLookupClient, type PublicLiteratureCapableAPI,
} from "./paperLookupEngine";

const VALID_PUBLIC_SOURCE_IDS: ReadonlySet<PublicAcademicSourceID> = new Set(
  PUBLIC_ACADEMIC_SOURCES.map((entry) => entry.id),
);
const CJK_CHAR_RE = /[\u4e00-\u9fff]/u;
const UNICODE_SCRIPT_RE = /[₀-₉₊₋₌₍₎⁰-⁹⁺⁻⁼⁽⁾]/u;
const STANDALONE_DOI_RE = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)$/i;
const EMBEDDED_DOI_RE = /(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/gi;
const ARXIV_TOKEN_RE = /\barXiv[\s:]+((?:\d{4}\.\d{4,5}|[A-Za-z-]+(?:\.[A-Za-z]{2})?\/\d{7})(?:v\d+)?)/gi;
const PMCID_PMID_TOKEN_RE = /\b(?:PMCID?[\s:]+(PMC[1-9]\d{1,11})|(PMC[1-9]\d{1,11})|PMID[\s:]+(\d{4,10}))\b/gi;
const QUOTED_PHRASE_RE = /"([^"\r\n]{2,120})"|“([^”\r\n]{2,120})”/g;
const CHEMICAL_OR_ASCII_TOKEN_RE =
  /(?<![A-Za-z0-9])(?:(?:[αβγδ]-|\d+(?:,\d+)*-)?[A-Za-z](?:[A-Za-z0-9₀-₉⁰-⁹⁺⁻*/.-]|\([A-Za-z0-9₀-₉⁰-⁹⁺⁻+-]+\))*[A-Za-z0-9₀-₉⁰-⁹⁺⁻)]|[A-Za-z]{2,})(?![A-Za-z0-9])/gu;
const CHINESE_CONVERSATIONAL_FILLER_RE =
  /请问一下|请问|请教一下|请教|麻烦帮我|请帮我|可以帮我|能不能帮我|能否帮我|帮我|帮忙|麻烦|我想了解一下|我想了解|想了解一下|想了解|我想知道|想知道|我想查一下|我想查阅|我想查找|我想检索|全网查阅|全网检索|全网搜索|全网查找|查阅一下|查找一下|检索一下|搜索一下|调研一下|查一下|找一下|搜一下|看一下|看看|查阅|查找|检索|搜索|调研|搜集|汇总|整理|推荐|列举|列出|关于|有关|针对|围绕|有哪些|有什么|哪几篇|哪些|什么|如何|怎么|怎样|最新研究进展|最新进展|研究进展|近期进展|最新研究|研究现状|发展现状|国内外进展|相关学术论文|相关研究论文|最新学术论文|最新论文|最新文献|近期论文|近期文献|相关文献|相关论文|学术论文|研究论文|代表性文献|代表性论文|高水平论文|高水平文献|英文文献|中文文献|核心文献|文献综述|方面的|相关的|领域的|方向的|方面|相关|文献|论文|文章|资料|最新/gu;

const ZH_SCIENTIFIC_TERM_LEXICON: ReadonlyArray<readonly [RegExp, string]> = [
  [/机器学习原子间势|机器学习势|神经网络势/gu, "machine learning interatomic potential"],
  [/多目标贝叶斯优化/gu, "multi-objective Bayesian optimization"],
  [/贝叶斯优化/gu, "Bayesian optimization"], [/多目标优化/gu, "multi-objective optimization"],
  [/反应条件优化|条件优化|条件筛选/gu, "reaction condition optimization"],
  [/固态电解质/gu, "solid-state electrolyte"], [/选择性氧化/gu, "selective oxidation"],
  [/需氧氧化|有氧氧化/gu, "aerobic oxidation"], [/选择性加氢|加氢还原/gu, "selective hydrogenation"],
  [/光催化还原|光致还原/gu, "photocatalytic reduction"], [/光催化氧化/gu, "photocatalytic oxidation"],
  [/光氧化还原/gu, "photoredox"], [/光催化|可见光催化/gu, "photocatalytic"],
  [/电催化还原/gu, "electrocatalytic reduction"], [/电催化氧化/gu, "electrocatalytic oxidation"],
  [/电催化/gu, "electrocatalytic"], [/单原子催化剂|单原子催化/gu, "single-atom catalyst"],
  [/多相催化|异相催化/gu, "heterogeneous catalysis"], [/均相催化/gu, "homogeneous catalysis"],
  [/不对称催化|手性催化/gu, "asymmetric catalysis"], [/催化剂体系|催化体系|催化剂/gu, "catalyst"],
  [/反应机理|作用机理|机理/gu, "reaction mechanism"], [/量子产率|量子效率/gu, "quantum yield"],
  [/法拉第效率/gu, "Faradaic efficiency"], [/产率|收率/gu, "yield"],
  [/选择性/gu, "selectivity"], [/转化率/gu, "conversion"],
  [/羰基自由基/gu, "ketyl radical"], [/羟基自由基/gu, "hydroxyl radical"],
  [/超氧自由基/gu, "superoxide radical"], [/自由基中间体|自由基/gu, "radical"],
  [/单电子转移/gu, "single electron transfer"], [/密度泛函理论|密度泛函|第一性原理/gu, "DFT"],
  [/分子动力学/gu, "molecular dynamics"], [/图神经网络/gu, "graph neural network"],
  [/大语言模型/gu, "large language model"], [/机器学习/gu, "machine learning"],
  [/深度学习/gu, "deep learning"], [/5-羟甲基糠醛|羟甲基糠醛/gu, "5-hydroxymethylfurfural HMF"],
  [/2,5-呋喃二甲醛|呋喃二甲醛/gu, "2,5-diformylfuran DFF"],
  [/2,5-呋喃二甲酸|呋喃二甲酸/gu, "2,5-furandicarboxylic acid FDCA"],
  [/二氧化碳还原/gu, "CO2 reduction"], [/析氧反应/gu, "oxygen evolution reaction"],
  [/析氢反应/gu, "hydrogen evolution reaction"], [/氧还原反应/gu, "oxygen reduction reaction"],
  [/锂离子电池|锂电池/gu, "Li-ion battery"], [/钠离子电池/gu, "Na-ion battery"],
  [/离子传输|界面传输/gu, "ion transport"], [/金属有机框架/gu, "metal-organic framework"],
  [/共价有机框架/gu, "covalent organic framework"], [/二苯甲酮/gu, "benzophenone"],
  [/糠醛/gu, "furfural"], [/钙钛矿/gu, "perovskite"], [/过渡态/gu, "transition state"],
  [/活化能/gu, "activation energy"], [/过电位/gu, "overpotential"], [/动力学/gu, "kinetics"],
  [/热力学/gu, "thermodynamics"], [/氧空位/gu, "oxygen vacancy"],
  [/配体/gu, "ligand"], [/溶剂/gu, "solvent"], [/载体/gu, "support"],
  [/加氢|氢化/gu, "hydrogenation"], [/脱氢/gu, "dehydrogenation"],
  [/有机合成/gu, "organic synthesis"], [/合成|制备/gu, "synthesis"],
  [/晶体结构/gu, "crystal structure"], [/表征/gu, "characterization"],
];

function trimDoiPunctuation(rawBody: string): string {
  let clean = rawBody.trim();
  while (clean.length > 0) {
    const last = clean[clean.length - 1]!;
    if (/[.,;:!?'"]/.test(last) || (last === ")" && (clean.match(/\)/g) ?? []).length > (clean.match(/\(/g) ?? []).length)) {
      clean = clean.slice(0, -1);
    } else {
      break;
    }
  }
  return clean;
}

function cleanDisplayDoiValue(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = trimDoiPunctuation(raw.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, ""));
  return /^10\.\d{4,9}\/\S+$/i.test(cleaned) ? cleaned : undefined;
}

const normalizeDoiKey = (raw?: string): string | undefined => cleanDisplayDoiValue(raw)?.toLowerCase();

function extractCleanArxivId(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().replace(/^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\//i, "").replace(/^arxiv:\s*/i, "").replace(/\.pdf$/i, "").trim();
  return /^(?:\d{4}\.\d{4,5}|[A-Za-z-]+(?:\.[A-Za-z]{2})?\/\d{7})(?:v\d+)?$/i.test(s) ? s : undefined;
}

function normalizeArxivKey(arxivId?: string, doi?: string): string | undefined {
  const fromId = extractCleanArxivId(arxivId);
  if (fromId) return fromId.replace(/v\d+$/i, "").toLowerCase();
  const normDoi = normalizeDoiKey(doi);
  return normDoi?.startsWith("10.48550/arxiv.") ? normDoi.slice(15).replace(/v\d+$/i, "") || undefined : undefined;
}

function normalizePmcidKey(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().replace(/^https?:\/\/[^/]+\/(?:pmc\/articles|article\/pmc)\//i, "").replace(/^pmcid?:\s*/i, "").replace(/\/+$/, "").trim();
  return /^PMC[1-9]\d{1,11}$/i.test(s) ? s.toUpperCase() : undefined;
}

function normalizePmidKey(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "").replace(/^pmid:\s*/i, "").replace(/\/+$/, "").trim();
  return /^\d{4,10}$/.test(s) ? s : undefined;
}

function createPuaStasher() {
  const values: string[] = [];
  return {
    values,
    stash: (val: string): string => {
      const marker = String.fromCharCode(0xe000 + values.length);
      values.push(val);
      return ` ${marker} `;
    },
  };
}

function stripQueryFillerPreservingTokens(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const standaloneDoi = trimmed.replace(/[.,;，。；!?！？]+$/, "").match(STANDALONE_DOI_RE);
  if (standaloneDoi?.[1]) return trimDoiPunctuation(standaloneDoi[1]);

  const { values, stash } = createPuaStasher();
  const working = trimmed
    .replace(QUOTED_PHRASE_RE, (_f, a?: string, b?: string) => ((a ?? b ?? "").trim() ? stash(`"${(a ?? b)!.trim()}"`) : " "))
    .replace(EMBEDDED_DOI_RE, (_f, body: string) => (trimDoiPunctuation(body) ? stash(trimDoiPunctuation(body)) : " "))
    .replace(ARXIV_TOKEN_RE, (_f, id: string) => stash(`arXiv:${id.trim()}`))
    .replace(PMCID_PMID_TOKEN_RE, (_f, p1?: string, p2?: string, pmid?: string) =>
      p1 || p2 ? stash((p1 ?? p2)!.toUpperCase()) : stash(`PMID:${pmid}`),
    )
    .replace(CHEMICAL_OR_ASCII_TOKEN_RE, (match) => {
      let tok = match.replace(/[.,;:]+$/, "");
      if (tok.endsWith(")") && !tok.includes("(")) tok = tok.replace(/\)+$/, "");
      return tok.length >= 2 ? stash(tok) : match;
    })
    .replace(CHINESE_CONVERSATIONAL_FILLER_RE, " ")
    .replace(/[？?！!。，、；：]+/gu, " ")
    .replace(/中的|上的|下的|里的|内的|间的/gu, " ")
    .replace(/的(?=\s|$)|(?:^|\s)的/gu, " ")
    .replace(/(?:^|\s+)(?:的|了|呢|吗|吧|啊|与|及|和|在|中|于|对|上)(?=\s+|$)/gu, " ");

  return working.replace(/[\uE000-\uEFFF]/gu, (ch) => values[ch.charCodeAt(0) - 0xe000] ?? "").replace(/\s+/g, " ").trim() || trimmed;
}

function synthesizeEnglishScientificQuery(cleanedQuery: string): string | undefined {
  if (!cleanedQuery || !CJK_CHAR_RE.test(cleanedQuery)) return undefined;
  const { values, stash } = createPuaStasher();
  let working = cleanedQuery.replace(
    /"[^"\r\n]+"|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+|\barXiv:\S+|\bPMC[1-9]\d{1,11}\b|\bPMID:\d{4,10}\b/gi,
    (tok) => stash(tok.trim()),
  );
  for (const [pattern, englishPhrase] of ZH_SCIENTIFIC_TERM_LEXICON) {
    working = working.replace(pattern, () => stash(englishPhrase));
  }
  working = working.replace(CHEMICAL_OR_ASCII_TOKEN_RE, (tok) => stash(tok));

  const orderedUnits: string[] = [];
  for (const ch of working) {
    const code = ch.charCodeAt(0);
    if (code >= 0xe000 && code <= 0xefff && values[code - 0xe000] && !CJK_CHAR_RE.test(values[code - 0xe000]!)) {
      orderedUnits.push(values[code - 0xe000]!);
    }
  }
  if (orderedUnits.length === 0) return undefined;

  const multiWordSets = orderedUnits
    .filter((u) => !u.startsWith('"') && u.includes(" "))
    .map((u) => new Set(u.toLowerCase().split(/\s+/)));
  const seenUnits = new Set<string>();
  const finalUnits: string[] = [];
  for (const unit of orderedUnits) {
    const norm = unit.toLowerCase();
    if (seenUnits.has(norm) || (!unit.startsWith('"') && !unit.includes(" ") && multiWordSets.some((s) => s.has(norm)))) continue;
    seenUnits.add(norm);
    finalUnits.push(unit);
  }
  const joined = finalUnits.join(" ").replace(/\s+/g, " ").trim();
  return joined.length >= 2 && !CJK_CHAR_RE.test(joined) ? joined : undefined;
}

export function refineBilingualAcademicQuerySet(
  primaryQuery: string,
  expandedQueries?: readonly string[],
): string[] {
  const cleanedPrimary = stripQueryFillerPreservingTokens(primaryQuery ?? "");
  const cleanedExpanded = (expandedQueries ?? [])
    .filter((q): q is string => typeof q === "string")
    .map(stripQueryFillerPreservingTokens)
    .filter((q) => q.length >= 2);

  const isPureEn = (q: string): boolean => q.length >= 2 && !CJK_CHAR_RE.test(q) && /[A-Za-z0-9]{2,}/.test(q);
  const hasPureEn = isPureEn(cleanedPrimary) || cleanedExpanded.some(isPureEn);

  const candidates: string[] = [];
  if (cleanedPrimary.length >= 2) candidates.push(cleanedPrimary);
  if (!hasPureEn && CJK_CHAR_RE.test(cleanedPrimary)) {
    const translated = synthesizeEnglishScientificQuery(cleanedPrimary);
    if (translated) candidates.push(translated);
  }
  for (const exp of cleanedExpanded) {
    candidates.push(exp);
    if (!hasPureEn && CJK_CHAR_RE.test(exp)) {
      const translatedExp = synthesizeEnglishScientificQuery(exp);
      if (translatedExp) candidates.push(translatedExp);
    }
  }
  if (candidates.length === 0 && primaryQuery.trim()) candidates.push(primaryQuery.trim());

  const seen = new Set<string>();
  const deduplicated: string[] = [];
  for (const candidate of candidates) {
    const compact = candidate.replace(/\s+/g, " ").trim();
    const key = compact.normalize("NFKC").toLowerCase();
    if (!compact || seen.has(key)) continue;
    seen.add(key);
    deduplicated.push(compact);
    if (deduplicated.length >= 4) break;
  }
  return deduplicated;
}

const TRUSTED_OA_PDF_DOMAINS = ["arxiv.org", "europepmc.org", "mdpi.com", "nature.com", "rsc.org", "acs.org"] as const;

function parseSafeHttpsUrl(raw?: string): URL | undefined {
  if (typeof raw !== "string" || !raw.trim() || /\s/.test(raw.trim())) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" && parsed.hostname && !parsed.username && !parsed.password ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isTrustedAcademicPdfSite(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  if ((host === "ncbi.nlm.nih.gov" || host.endsWith(".ncbi.nlm.nih.gov")) && parsed.pathname.toLowerCase().startsWith("/pmc")) {
    return true;
  }
  return TRUSTED_OA_PDF_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function isDirectPdfEndpoint(parsed: URL): { hasDotPdf: boolean; hasPdfPathOrParam: boolean } {
  const host = parsed.hostname.toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();
  const searchLower = parsed.search.toLowerCase();
  const hasDotPdf = pathLower.endsWith(".pdf") || /\.pdf(?:$|[&#])/i.test(searchLower);
  const hasPdfPathOrParam =
    hasDotPdf ||
    ((host === "arxiv.org" || host.endsWith(".arxiv.org")) && pathLower.startsWith("/pdf/")) ||
    /\/(?:article)?e?pdf(?:\/|$)/i.test(pathLower) ||
    /(?:^|[?&])(?:blobtype|format|type|content-type)=(?:application%2f)?pdf(?:&|$)/i.test(searchLower);
  return { hasDotPdf, hasPdfPathOrParam };
}

function scoreHttpsPdfCandidate(parsed: URL, isDerivedKind?: "arxiv" | "pmc"): number {
  if (isDerivedKind === "arxiv") return 98;
  if (isDerivedKind === "pmc") return 88;
  const host = parsed.hostname.toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();
  const isArxivHost = host === "arxiv.org" || host.endsWith(".arxiv.org");
  const trustedSite = isTrustedAcademicPdfSite(parsed);
  const { hasDotPdf, hasPdfPathOrParam } = isDirectPdfEndpoint(parsed);

  if (isArxivHost && (hasDotPdf || pathLower.startsWith("/pdf/"))) return 102;
  if (hasDotPdf) return trustedSite ? 115 : 110;
  if (hasPdfPathOrParam) return trustedSite ? 108 : 105;
  if (host === "doi.org" || host === "dx.doi.org" || (isArxivHost && pathLower.startsWith("/abs/"))) return 15;
  return trustedSite ? 55 : 25;
}

export function rankDirectOpenAccessPdfUrl(
  urls: ReadonlyArray<string | undefined>,
  item?: { arxivId?: string; pmcid?: string },
): string | undefined {
  const candidates: Array<{ href: string; score: number; order: number }> = [];
  const seenHrefs = new Set<string>();
  let order = 0;
  const addCandidate = (rawUrl?: string, derived?: "arxiv" | "pmc"): void => {
    const parsed = parseSafeHttpsUrl(rawUrl);
    const href = parsed?.toString();
    if (!parsed || !href || seenHrefs.has(href)) return;
    seenHrefs.add(href);
    candidates.push({ href, score: scoreHttpsPdfCandidate(parsed, derived), order: order++ });
  };
  for (const rawUrl of urls) addCandidate(rawUrl);
  const cleanArxiv = extractCleanArxivId(item?.arxivId);
  if (cleanArxiv) addCandidate(`https://arxiv.org/pdf/${cleanArxiv}.pdf`, "arxiv");
  const cleanPmc = normalizePmcidKey(item?.pmcid);
  if (cleanPmc) addCandidate(`https://europepmc.org/backend/ptpmcrender.fcgi?accid=${cleanPmc}&blobtype=pdf`, "pmc");
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  return candidates[0]?.href;
}

const isPreprintVenueName = (journal?: string): boolean =>
  !journal || /^(?:arxiv|arxiv\s+preprint|corr|chemrxiv|biorxiv|medrxiv|preprint|research\s+square|ssrn)\b/i.test(journal.trim());

const PREPRINT_DOI_RE =
  /^10\.(?:48550\/arxiv\.|26434\/chemrxiv|1101\/|21203\/rs\.|20944\/preprints|22541\/|31234\/osf\.io|2139\/ssrn\.)/i;
const isPreprintDoi = (normDoi?: string): boolean => Boolean(normDoi && PREPRINT_DOI_RE.test(normDoi));

function extractArxivIdFromDoi(rawDoi?: string): string | undefined {
  const norm = normalizeDoiKey(rawDoi);
  return norm?.startsWith("10.48550/arxiv.") ? extractCleanArxivId(norm.slice(15)) : undefined;
}

function isPreprintOrArxivItem(item: PublicLookupPaperItem): boolean {
  const normDoi = normalizeDoiKey(item.doi);
  if ((!isPreprintVenueName(item.journal) || Boolean(normDoi && !isPreprintDoi(normDoi))) && !item.isPreprint) return false;
  return Boolean(
    item.isPreprint || extractCleanArxivId(item.arxivId) || isPreprintDoi(normDoi) ||
      (item.journal && isPreprintVenueName(item.journal)) || item.matchedSources.includes("arxiv"),
  );
}

function extractFirstAuthorSurname(authors: readonly string[]): string | undefined {
  const rawFirst = authors[0]?.trim().replace(/\s+\d{3,4}$/, "").trim();
  if (!rawFirst) return undefined;
  const fold = (s: string): string =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\u4e00-\u9fff-]/g, "");
  if (rawFirst.includes(",")) {
    const beforeComma = fold(rawFirst.split(",")[0] ?? "");
    return beforeComma.length >= 2 ? beforeComma : undefined;
  }
  const parts = rawFirst.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  const chosen =
    parts.length > 1 && /^(?:[A-Z]\.?){1,3}$/.test(last) && /[a-z]/.test(first) && first.length >= 2 ? fold(first) : fold(last);
  return chosen.length >= 2 ? chosen : undefined;
}

function shareFirstAuthorSurname(a: PublicLookupPaperItem, b: PublicLookupPaperItem): boolean {
  const sa = extractFirstAuthorSurname(a.authors);
  return Boolean(sa && sa === extractFirstAuthorSurname(b.authors));
}

export function resolvePublicPaperAccessState(
  item: PublicLookupPaperItem,
  hasLocalPaper?: boolean,
): { accessTier: PublicPaperAccessTier; oaChannelLabel: string } {
  if (hasLocalPaper || Boolean(item.localPreviewPaperId || item.localPdfPath)) {
    return { accessTier: "local_ready", oaChannelLabel: "本地已入库 PDF" };
  }
  const pdfUrl = item.openAccessPdfUrl?.trim() ?? "";
  const cleanArxiv = extractCleanArxivId(item.arxivId) ?? (item.arxivId?.trim() || undefined);
  const cleanPmc = normalizePmcidKey(item.pmcid) ?? (item.pmcid?.trim() || undefined);
  if (Boolean(pdfUrl || cleanArxiv || (item.isOpenAccess && cleanPmc))) {
    const parsed = parseSafeHttpsUrl(pdfUrl);
    const host = parsed?.hostname.toLowerCase() ?? "";
    const pathLower = parsed?.pathname.toLowerCase() ?? "";
    const isArxivPdfHost = host === "arxiv.org" || host.endsWith(".arxiv.org");
    const isPmcPdfHost =
      host === "europepmc.org" || host.endsWith(".europepmc.org") ||
      ((host === "ncbi.nlm.nih.gov" || host.endsWith(".ncbi.nlm.nih.gov")) && pathLower.startsWith("/pmc"));
    const hasPublisherPdf = Boolean(parsed && !isArxivPdfHost && !isPmcPdfHost && host !== "doi.org" && host !== "dx.doi.org");
    if (isArxivPdfHost || (!hasPublisherPdf && !isPmcPdfHost && Boolean(cleanArxiv))) {
      return { accessTier: "oa_direct_pdf", oaChannelLabel: "arXiv 开放 PDF" };
    }
    if (isPmcPdfHost || (!hasPublisherPdf && Boolean(item.isOpenAccess && cleanPmc))) {
      return { accessTier: "oa_direct_pdf", oaChannelLabel: "PMC 开放全文 PDF" };
    }
    return { accessTier: "oa_direct_pdf", oaChannelLabel: "开放获取 PDF 直链" };
  }
  const hasEuropePmcXml = item.fullTextSnippets.some((s) => s.source === "europepmc-xml");
  if (item.isOpenAccess || hasEuropePmcXml) {
    return { accessTier: "oa_landing_or_xml", oaChannelLabel: hasEuropePmcXml ? "Europe PMC 开放正文 XML" : "开放获取原文页" };
  }
  return { accessTier: "subscription_restricted", oaChannelLabel: "订阅受限（非 OA）" };
}

function inferSingleSourceFields(item: PublicLookupPaperItem, src: PublicAcademicSourceID): string[] {
  const single = item.matchedSources.length <= 1;
  const normDoi = normalizeDoiKey(item.doi);
  const hasFormalDoi = Boolean(normDoi && !isPreprintDoi(normDoi));
  const hasArxiv = Boolean(
    extractCleanArxivId(item.arxivId) || isPreprintDoi(normDoi) || (item.openAccessPdfUrl && /arxiv\.org/i.test(item.openAccessPdfUrl)),
  );
  const hasXml = item.fullTextSnippets.some((s) => s.source === "europepmc-xml");
  const hasAbs = Boolean(item.abstract?.trim() || item.fullTextSnippets.some((s) => s.source !== "europepmc-xml"));
  const hasPmid = Boolean(normalizePmidKey(item.pmid) || item.fullTextSnippets.some((s) => s.source === "pubmed-abstract"));
  const hasTruthfulOa = Boolean(item.isOpenAccess || item.openAccessPdfUrl || extractCleanArxivId(item.arxivId));
  const out: string[] = [];
  const push = (label: string): void => { if (!out.includes(label)) out.push(label); };
  if (src === "arxiv" && (hasArxiv || single)) {
    if (hasArxiv || hasTruthfulOa) push("arXiv 预印本 PDF");
    if (hasAbs) push("论文摘要");
  } else {
    if (hasFormalDoi && (single || src === "crossref" || src === "openalex" || src === "dblp" || !item.matchedSources.includes("crossref"))) push("DOI 权威元数据");
    if (item.editorialAlerts?.some((a) => a.source === src) || (item.isRetracted && (single || src === "crossref" || src === "europepmc" || src === "pubmed"))) push("撤稿/勘误核查");
    if (item.citationCount !== undefined && (single || src === "openalex" || src === "semanticscholar" || src === "crossref" || src === "europepmc")) push("被引统计");
    if (item.venueMetrics && (single || src === "openalex")) push("期刊公开指标");
    if ((item.referencedOpenAlexIds?.length ?? 0) > 0 && (single || src === "openalex")) push("引文网络图谱");
    if (hasXml && (single || src === "europepmc")) push("JATS 开放正文片段");
    if (hasPmid && (src === "pubmed" || src === "europepmc")) push(hasAbs ? "PMID 摘要" : "PMID/PMC 索引");
    else if (hasAbs && (single || src !== "dblp")) push("论文摘要");
    if (hasTruthfulOa && (single || src === "openalex" || src === "europepmc" || src === "semanticscholar" || (src === "pubmed" && Boolean(item.pmcid)))) push("OA 全文链接");
  }
  if (out.length === 0) push("题录元数据");
  return out;
}

function deriveItemSourceContributions(item: PublicLookupPaperItem): Partial<Record<PublicAcademicSourceID, readonly string[]>> {
  const map: Partial<Record<PublicAcademicSourceID, readonly string[]>> = {};
  for (const src of item.matchedSources) {
    const preset = item.sourceContributions?.[src];
    map[src] = preset && preset.length > 0 ? [...preset] : inferSingleSourceFields(item, src);
  }
  return map;
}

function mergeFullTextSnippets(existing: readonly PublicFullTextSnippet[], incoming: readonly PublicFullTextSnippet[]): PublicFullTextSnippet[] {
  const combined = [...existing, ...incoming].filter((s) => Boolean(s?.text?.trim()));
  combined.sort((a, b) => Number(b.source === "europepmc-xml") - Number(a.source === "europepmc-xml"));
  const seen = new Set<string>();
  const merged: PublicFullTextSnippet[] = [];
  for (const snip of combined) {
    const key = snip.text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 120);
    if (key && !seen.has(key)) { seen.add(key); merged.push(snip); }
  }
  return merged;
}

function mergeEditorialAlerts(existing?: readonly PublicEditorialAlert[], incoming?: readonly PublicEditorialAlert[]): PublicEditorialAlert[] | undefined {
  const seen = new Set<string>();
  const out: PublicEditorialAlert[] = [];
  for (const alert of [...(existing ?? []), ...(incoming ?? [])]) {
    const key = `${alert.kind}::${alert.source}::${(alert.updatedDoi ?? "").toLowerCase()}`;
    if (!seen.has(key)) { seen.add(key); out.push(alert); }
  }
  return out.length > 0 ? out : undefined;
}

function mergeVenueMetrics(existing?: PublicVenueMetrics, incoming?: PublicVenueMetrics): PublicVenueMetrics | undefined {
  if (!existing || !incoming) return existing ?? incoming;
  const exScore = Number(existing.twoYearMeanCitedness !== undefined) + Number(existing.hIndex !== undefined);
  const inScore = Number(incoming.twoYearMeanCitedness !== undefined) + Number(incoming.hIndex !== undefined);
  const [primary, secondary] = inScore > exScore ? [incoming, existing] : [existing, incoming];
  return { ...secondary, ...primary, sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）" };
}

function mergeTwoLookupItems(existing: PublicLookupPaperItem, incoming: PublicLookupPaperItem): PublicLookupPaperItem {
  const exDoi = normalizeDoiKey(existing.doi);
  const inDoi = normalizeDoiKey(incoming.doi);
  const exHasFormalDoi = Boolean(exDoi && !isPreprintDoi(exDoi));
  const inHasFormalDoi = Boolean(inDoi && !isPreprintDoi(inDoi));
  const exHasFormalJournal = !isPreprintVenueName(existing.journal);
  const inHasFormalJournal = !isPreprintVenueName(incoming.journal);
  const exIsFormalPub = (exHasFormalJournal || exHasFormalDoi) && !existing.isPreprint;
  const inIsFormalPub = (inHasFormalJournal || inHasFormalDoi) && !incoming.isPreprint;

  const preferredDoi = exHasFormalDoi
    ? cleanDisplayDoiValue(existing.doi)
    : inHasFormalDoi ? cleanDisplayDoiValue(incoming.doi) : cleanDisplayDoiValue(existing.doi) ?? cleanDisplayDoiValue(incoming.doi);
  const title =
    UNICODE_SCRIPT_RE.test(incoming.title) && !UNICODE_SCRIPT_RE.test(existing.title)
      ? incoming.title : existing.title.trim() || incoming.title.trim();
  const authors =
    incoming.authors.length > existing.authors.length ||
    (incoming.authors.length === existing.authors.length && incoming.authors.join("").length > existing.authors.join("").length)
      ? [...incoming.authors] : [...existing.authors];
  const preferIncomingBiblio =
    (inIsFormalPub && !exIsFormalPub) ||
    (inIsFormalPub && exIsFormalPub && Boolean(incoming.volume || incoming.pages) && !Boolean(existing.volume || existing.pages));
  const preferExistingBiblio =
    (exIsFormalPub && !inIsFormalPub) ||
    (exIsFormalPub && inIsFormalPub && Boolean(existing.volume || existing.pages) && !Boolean(incoming.volume || incoming.pages));
  const year =
    preferIncomingBiblio && incoming.year !== undefined ? incoming.year
    : preferExistingBiblio && existing.year !== undefined ? existing.year
    : existing.year ?? incoming.year;
  const journal = exHasFormalJournal ? existing.journal : inHasFormalJournal ? incoming.journal : existing.journal ?? incoming.journal;

  const pmcid = normalizePmcidKey(existing.pmcid) ?? normalizePmcidKey(incoming.pmcid);
  const pmid = normalizePmidKey(existing.pmid) ?? normalizePmidKey(incoming.pmid);
  const arxivId =
    extractCleanArxivId(existing.arxivId) ?? extractCleanArxivId(incoming.arxivId) ??
    extractArxivIdFromDoi(existing.doi) ?? extractArxivIdFromDoi(incoming.doi);
  const matchedSources = [...new Set([...existing.matchedSources, ...incoming.matchedSources])];
  const matchedQueries: string[] = [];
  const seenQLower = new Set<string>();
  for (const q of [...existing.matchedQueries, ...incoming.matchedQueries]) {
    const t = q.trim();
    if (t && !seenQLower.has(t.toLowerCase())) {
      seenQLower.add(t.toLowerCase());
      matchedQueries.push(t);
    }
  }

  const fullTextSnippets = mergeFullTextSnippets(existing.fullTextSnippets, incoming.fullTextSnippets);
  const editorialAlerts = mergeEditorialAlerts(existing.editorialAlerts, incoming.editorialAlerts);
  const isRetracted =
    existing.isRetracted || incoming.isRetracted || editorialAlerts?.some((a) => a.kind === "retracted" || a.kind === "withdrawn") ? true : undefined;
  const venueMetrics = mergeVenueMetrics(existing.venueMetrics, incoming.venueMetrics);
  const exAbs = existing.abstract?.trim() ?? "";
  const inAbs = incoming.abstract?.trim() ?? "";
  const abstract = inAbs.length > exAbs.length ? inAbs : exAbs || undefined;
  const citationCount =
    existing.citationCount !== undefined && incoming.citationCount !== undefined
      ? Math.max(existing.citationCount, incoming.citationCount) : existing.citationCount ?? incoming.citationCount;
  const referencedOpenAlexIds = [...new Set([...(existing.referencedOpenAlexIds ?? []), ...(incoming.referencedOpenAlexIds ?? [])])].slice(0, 40);
  const localPreviewPaperId = existing.localPreviewPaperId ?? incoming.localPreviewPaperId;
  const localPdfPath = existing.localPdfPath ?? incoming.localPdfPath;

  const confirmedOa = Boolean(existing.isOpenAccess || incoming.isOpenAccess);
  const directUrls: Array<string | undefined> = [existing.openAccessPdfUrl, incoming.openAccessPdfUrl];
  for (const u of [existing.url, incoming.url]) {
    const p = parseSafeHttpsUrl(u);
    if (p && isDirectPdfEndpoint(p).hasPdfPathOrParam) directUrls.push(u);
  }
  const openAccessPdfUrl = rankDirectOpenAccessPdfUrl(directUrls, { arxivId, pmcid: confirmedOa ? pmcid : undefined });
  const isOpenAccess = Boolean(confirmedOa || openAccessPdfUrl || arxivId);
  const normPrefDoi = normalizeDoiKey(preferredDoi);
  const hasFormalVenue = !isPreprintVenueName(journal) && Boolean(normPrefDoi && !isPreprintDoi(normPrefDoi));
  const isPreprint = hasFormalVenue ? undefined : existing.isPreprint || incoming.isPreprint ? true : undefined;
  const preferredUrl = preferIncomingBiblio
    ? parseSafeHttpsUrl(incoming.url)?.toString() ?? parseSafeHttpsUrl(existing.url)?.toString()
    : parseSafeHttpsUrl(existing.url)?.toString() ?? parseSafeHttpsUrl(incoming.url)?.toString();
  const safeLandingUrl = (preferredDoi ? `https://doi.org/${preferredDoi}` : undefined) ?? preferredUrl ?? openAccessPdfUrl;
  const extraBonus = Math.max(0, matchedSources.length - Math.max(existing.matchedSources.length, incoming.matchedSources.length)) * 10;
  const relevanceScore = Math.round((Math.max(existing.relevanceScore, incoming.relevanceScore) + extraBonus) * 10) / 10;
  const id = normPrefDoi && !isPreprintDoi(normPrefDoi) ? `doi:${normPrefDoi}` : existing.id || incoming.id;
  const issn = preferIncomingBiblio ? incoming.issn ?? existing.issn : existing.issn ?? incoming.issn;
  const volume = preferIncomingBiblio ? incoming.volume ?? existing.volume : existing.volume ?? incoming.volume;
  const issue = preferIncomingBiblio ? incoming.issue ?? existing.issue : existing.issue ?? incoming.issue;
  const pages = preferIncomingBiblio ? incoming.pages ?? existing.pages : existing.pages ?? incoming.pages;
  const openAlexId = existing.openAlexId ?? incoming.openAlexId;

  const selfOaItem =
    existing === incoming ? { ...existing, isOpenAccess, ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}), ...(arxivId ? { arxivId } : {}) } : existing;
  const exContribs = deriveItemSourceContributions(selfOaItem);
  const inContribs = existing === incoming ? exContribs : deriveItemSourceContributions(incoming);
  const sourceContributions: Partial<Record<PublicAcademicSourceID, readonly string[]>> = {};
  for (const src of matchedSources) {
    const mergedList = [...new Set([...(exContribs[src] ?? []), ...(inContribs[src] ?? [])])];
    if (mergedList.length > 0) sourceContributions[src] = mergedList;
  }

  const baseItem: PublicLookupPaperItem = {
    id, title, authors, isOpenAccess, fullTextSnippets, matchedSources, matchedQueries, relevanceScore, sourceContributions,
    ...(year !== undefined ? { year } : {}), ...(journal ? { journal } : {}), ...(issn ? { issn } : {}),
    ...(volume ? { volume } : {}), ...(issue ? { issue } : {}), ...(pages ? { pages } : {}),
    ...(preferredDoi ? { doi: preferredDoi } : {}), ...(pmcid ? { pmcid } : {}), ...(pmid ? { pmid } : {}),
    ...(arxivId ? { arxivId } : {}), ...(openAlexId ? { openAlexId } : {}),
    ...(safeLandingUrl ? { url: safeLandingUrl } : {}), ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
    ...(isPreprint ? { isPreprint: true } : {}), ...(isRetracted ? { isRetracted: true } : {}),
    ...(editorialAlerts ? { editorialAlerts } : {}), ...(venueMetrics ? { venueMetrics } : {}),
    ...(referencedOpenAlexIds.length > 0 ? { referencedOpenAlexIds } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}), ...(abstract ? { abstract } : {}),
    ...(localPreviewPaperId ? { localPreviewPaperId } : {}), ...(localPdfPath ? { localPdfPath } : {}),
  };
  return { ...baseItem, ...resolvePublicPaperAccessState(baseItem) };
}

function computeFoldedTitleKey(rawTitle: string): string | undefined {
  const k = makeLookupPaperKey({ id: "t", title: foldChemicalSubSupToAscii(rawTitle ?? "") });
  if (!k.startsWith("title:")) return undefined;
  const body = foldChemicalSubSupToAscii(k.slice(6)).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return body.length >= 6 ? `title:${body}` : undefined;
}

function canFuseTitleAcrossYears(cand: PublicLookupPaperItem, item: PublicLookupPaperItem): boolean {
  if (item.year === undefined || cand.year === undefined || cand.year === item.year) return true;
  if (Math.abs(item.year - cand.year) > 2) return false;
  const candDoi = normalizeDoiKey(cand.doi);
  const itemDoi = normalizeDoiKey(item.doi);
  if (candDoi && !isPreprintDoi(candDoi) && itemDoi && !isPreprintDoi(itemDoi) && candDoi !== itemDoi) return false;
  return isPreprintOrArxivItem(item) !== isPreprintOrArxivItem(cand) || shareFirstAuthorSurname(item, cand);
}

export function fuseIncrementalLookupItems(
  existing: readonly PublicLookupPaperItem[],
  incoming: readonly PublicLookupPaperItem[],
): PublicLookupPaperItem[] {
  const fused: PublicLookupPaperItem[] = [];
  const byDoi = new Map<string, number>();
  const byArxiv = new Map<string, number>();
  const byPmcid = new Map<string, number>();
  const byPmid = new Map<string, number>();
  const byTitleYear = new Map<string, number>();
  const byTitleIndices = new Map<string, number[]>();

  const titleOnlyKey = (it: PublicLookupPaperItem): string | undefined => computeFoldedTitleKey(it.title);
  const registerKeys = (item: PublicLookupPaperItem, idx: number): void => {
    const d = normalizeDoiKey(item.doi);
    const a = normalizeArxivKey(item.arxivId, item.doi);
    const c = normalizePmcidKey(item.pmcid);
    const m = normalizePmidKey(item.pmid);
    if (d) byDoi.set(d, idx);
    if (a) byArxiv.set(a, idx);
    if (c) byPmcid.set(c, idx);
    if (m) byPmid.set(m, idx);
    const tk = titleOnlyKey(item);
    if (tk) {
      if (item.year !== undefined) byTitleYear.set(`${tk}::${item.year}`, idx);
      const list = byTitleIndices.get(tk);
      if (!list) byTitleIndices.set(tk, [idx]);
      else if (!list.includes(idx)) list.push(idx);
    } else {
      byTitleYear.set(`${makeLookupPaperKey(item)}::${item.year ?? ""}`, idx);
    }
  };
  const findExistingIndex = (item: PublicLookupPaperItem): number | undefined => {
    const d = normalizeDoiKey(item.doi);
    if (d !== undefined && byDoi.has(d)) return byDoi.get(d);
    const a = normalizeArxivKey(item.arxivId, item.doi);
    if (a !== undefined && byArxiv.has(a)) return byArxiv.get(a);
    const c = normalizePmcidKey(item.pmcid);
    if (c !== undefined && byPmcid.has(c)) return byPmcid.get(c);
    const m = normalizePmidKey(item.pmid);
    if (m !== undefined && byPmid.has(m)) return byPmid.get(m);
    const tk = titleOnlyKey(item);
    if (tk) {
      if (item.year !== undefined && byTitleYear.has(`${tk}::${item.year}`)) return byTitleYear.get(`${tk}::${item.year}`);
      for (const idx of byTitleIndices.get(tk) ?? []) {
        if (fused[idx] && canFuseTitleAcrossYears(fused[idx]!, item)) return idx;
      }
      return undefined;
    }
    return byTitleYear.get(`${makeLookupPaperKey(item)}::${item.year ?? ""}`);
  };

  for (const rawItem of [...existing, ...incoming]) {
    const selfNorm = mergeTwoLookupItems(rawItem, rawItem);
    const matchIdx = findExistingIndex(selfNorm);
    if (matchIdx !== undefined) {
      const merged = mergeTwoLookupItems(fused[matchIdx]!, selfNorm);
      fused[matchIdx] = merged;
      registerKeys(rawItem, matchIdx);
      registerKeys(merged, matchIdx);
    } else {
      const nextIdx = fused.length;
      fused.push(selfNorm);
      registerKeys(rawItem, nextIdx);
      registerKeys(selfNorm, nextIdx);
    }
  }
  return fused;
}

function enrichFusedItemsWithLocalLibrary(
  items: readonly PublicLookupPaperItem[],
  localPapers?: readonly Paper[],
  literatureRecords?: readonly UnifiedLiteratureRecord[],
): PublicLookupPaperItem[] {
  return items.map((item) => {
    let localPreviewPaperId = item.localPreviewPaperId;
    let localPdfPath = item.localPdfPath;
    if (!localPreviewPaperId && localPapers?.length) {
      localPreviewPaperId =
        findMatchingLocalPaperForLookupItem(item, localPapers, literatureRecords)?.id ??
        findMatchingLocalPaperForLookupItem({ ...item, title: foldChemicalSubSupToAscii(item.title) }, localPapers, literatureRecords)?.id;
    }
    if (literatureRecords?.length && (!localPreviewPaperId || !localPdfPath)) {
      const [itemDoi, itemArxiv, itemTitleKey] = [normalizeDoiKey(item.doi), normalizeArxivKey(item.arxivId, item.doi), computeFoldedTitleKey(item.title)];
      const rec = literatureRecords.find(
        (r) =>
          Boolean(localPreviewPaperId && r.previewPaperId === localPreviewPaperId) ||
          Boolean(itemDoi && normalizeDoiKey(r.doi) === itemDoi) ||
          Boolean(itemArxiv && normalizeArxivKey(r.arxivId, r.doi) === itemArxiv) ||
          Boolean(itemTitleKey && computeFoldedTitleKey(r.title) === itemTitleKey),
      );
      if (rec) { localPreviewPaperId ??= rec.previewPaperId; localPdfPath ??= rec.pdfPath; }
    }
    const candidate: PublicLookupPaperItem = {
      ...item, sourceContributions: item.sourceContributions ?? deriveItemSourceContributions(item),
      ...(localPreviewPaperId ? { localPreviewPaperId } : {}), ...(localPdfPath ? { localPdfPath } : {}),
    };
    return { ...candidate, ...resolvePublicPaperAccessState(candidate, Boolean(localPreviewPaperId || localPdfPath)) };
  });
}

function compareProgressiveLookupItems(a: PublicLookupPaperItem, b: PublicLookupPaperItem): number {
  const srcDiff = b.matchedSources.length - a.matchedSources.length;
  if (srcDiff !== 0) return srcDiff;
  const relDiff = b.relevanceScore - a.relevanceScore;
  if (Math.abs(relDiff) > 1e-6) return relDiff;
  const oaDiff =
    Number(b.isOpenAccess) + Number(Boolean(b.openAccessPdfUrl)) - (Number(a.isOpenAccess) + Number(Boolean(a.openAccessPdfUrl)));
  if (oaDiff !== 0) return oaDiff;
  return (b.citationCount ?? 0) - (a.citationCount ?? 0) || (b.year ?? 0) - (a.year ?? 0);
}

function classifyLookupErrorStatus(error: unknown): PublicSourceTraceEntry["status"] {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /429|rate[_\s-]*limit/i.test(msg) ? "rate_limited" : /timeout|timed\s*out|abort/i.test(msg) ? "timeout" : "error";
}

type SourceSettleOutcome =
  | { readonly ok: true; readonly response: PublicPaperLookupResponse; readonly durationMs: number }
  | { readonly ok: false; readonly error: unknown; readonly durationMs: number };

export interface ProgressivePublicLookupOptions {
  readonly literature?: PublicLiteratureCapableAPI;
  readonly localPapers?: readonly Paper[];
  readonly literatureRecords?: readonly UnifiedLiteratureRecord[];
  readonly onProgress?: (snapshot: ProgressiveLookupProgressSnapshot) => void;
  readonly shouldAbort?: () => boolean;
  readonly fetchFn?: typeof fetch;
}

export async function runProgressivePublicPaperLookup(
  request: PublicPaperLookupRequest,
  options?: ProgressivePublicLookupOptions,
): Promise<PublicPaperLookupResponse> {
  const startedAt = Date.now();
  const enabledSources: PublicAcademicSourceID[] = [];
  for (const src of request.sources ?? []) {
    if (VALID_PUBLIC_SOURCE_IDS.has(src) && !enabledSources.includes(src)) enabledSources.push(src);
  }
  if (enabledSources.length === 0) {
    for (const entry of PUBLIC_ACADEMIC_SOURCES) enabledSources.push(entry.id);
  }

  const refinedQueries = refineBilingualAcademicQuerySet(request.query, request.expandedQueries);
  const effectiveLimit = Math.max(1, request.limit ?? 18);
  const emptyResponse = (): PublicPaperLookupResponse => ({
    query: request.query, executedQueries: [...refinedQueries], sourcesQueried: [...enabledSources],
    items: [], traces: [], totalRawHits: 0, deduplicatedCount: 0, openAccessCount: 0,
    retractedOrAlertCount: 0, durationMs: Math.max(0, Date.now() - startedAt),
  });

  if ((!request.query.trim() && refinedQueries.length === 0) || options?.shouldAbort?.()) return emptyResponse();

  const completedSources: PublicAcademicSourceID[] = [];
  const completedSet = new Set<PublicAcademicSourceID>();
  const accumulatedTraces: PublicSourceTraceEntry[] = [];
  const executedQueries = [...refinedQueries];
  const seenExecutedLower = new Set(refinedQueries.map((q) => q.normalize("NFKC").toLowerCase()));
  let accumulatedItems: PublicLookupPaperItem[] = [];
  let totalRawHits = 0;
  let firstPaintMs: number | undefined;
  let latestResponse: PublicPaperLookupResponse = emptyResponse();

  const handleSourceSettled = (sourceId: PublicAcademicSourceID, outcome: SourceSettleOutcome): void => {
    if (options?.shouldAbort?.()) return;
    if (!completedSet.has(sourceId)) {
      completedSet.add(sourceId);
      completedSources.push(sourceId);
    }

    const traceQuery = refinedQueries[0] ?? request.query.trim();
    if (outcome.ok) {
      const res = outcome.response;
      for (const q of res.executedQueries ?? []) {
        const trimmed = q.trim();
        const key = trimmed.normalize("NFKC").toLowerCase();
        if (trimmed && !seenExecutedLower.has(key)) {
          seenExecutedLower.add(key);
          executedQueries.push(trimmed);
        }
      }
      totalRawHits += Math.max(res.totalRawHits ?? 0, res.items.length);
      if (res.traces?.length) {
        accumulatedTraces.push(...res.traces);
      } else {
        accumulatedTraces.push({ source: sourceId, query: traceQuery, status: "ok", count: res.items.length, durationMs: outcome.durationMs });
      }
      if (res.items.length > 0) {
        accumulatedItems = enrichFusedItemsWithLocalLibrary(
          fuseIncrementalLookupItems(accumulatedItems, res.items), options?.localPapers, options?.literatureRecords,
        );
      }
    } else {
      const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error ?? "source failed");
      accumulatedTraces.push({ source: sourceId, query: traceQuery, status: classifyLookupErrorStatus(outcome.error), count: 0, durationMs: outcome.durationMs, message });
    }

    const filteredItems = accumulatedItems.filter((item) => {
      if (request.openAccessOnly && !item.isOpenAccess) return false;
      if (request.yearFrom !== undefined && (item.year === undefined || item.year < request.yearFrom)) return false;
      if (request.yearTo !== undefined && (item.year === undefined || item.year > request.yearTo)) return false;
      return true;
    });

    const visibleItems = [...filteredItems].sort(compareProgressiveLookupItems).slice(0, effectiveLimit);
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    if (firstPaintMs === undefined && visibleItems.length > 0) firstPaintMs = elapsedMs;

    const responseSnapshot: PublicPaperLookupResponse = {
      query: request.query, executedQueries: [...executedQueries], sourcesQueried: [...enabledSources],
      items: visibleItems, traces: [...accumulatedTraces], totalRawHits,
      deduplicatedCount: Math.max(visibleItems.length, filteredItems.length),
      openAccessCount: visibleItems.filter((it) => it.isOpenAccess).length,
      retractedOrAlertCount: visibleItems.filter((it) => Boolean(it.isRetracted || it.editorialAlerts?.length)).length,
      durationMs: elapsedMs,
    };
    latestResponse = responseSnapshot;

    options?.onProgress?.({
      response: responseSnapshot, completedSources: [...completedSources],
      pendingSources: enabledSources.filter((src) => !completedSet.has(src)),
      completedCount: completedSources.length, totalSources: enabledSources.length,
      isComplete: completedSources.length === enabledSources.length,
      ...(firstPaintMs !== undefined ? { firstPaintMs } : {}),
    });
  };

  const clientCtx = {
    ...(options?.literature ? { literature: options.literature } : {}),
    ...(options?.localPapers ? { localPapers: options.localPapers } : {}),
    ...(options?.literatureRecords ? { literatureRecords: options.literatureRecords } : {}),
    ...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
  };

  await Promise.all(
    enabledSources.map(async (sourceId) => {
      const sourceStartedAt = Date.now();
      let outcome: SourceSettleOutcome;
      try {
        const singleRes = await runPublicPaperLookupClient({ ...request, expandedQueries: refinedQueries, sources: [sourceId] }, clientCtx);
        outcome = { ok: true, response: singleRes, durationMs: Math.max(0, Date.now() - sourceStartedAt) };
      } catch (error) {
        outcome = { ok: false, error, durationMs: Math.max(0, Date.now() - sourceStartedAt) };
      }
      handleSourceSettled(sourceId, outcome);
    }),
  );

  return latestResponse;
}
