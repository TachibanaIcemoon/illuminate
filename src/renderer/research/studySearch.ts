import type { IlluminateAPI } from "../../shared/ipc";
import { researchSquareVersion } from "../../shared/literature/articleProvider";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { waitForOperation } from "../ai/operation";
import {
  buildDeterministicFallbackPlan, extractNormalizedDois, normalizeLiteratureDoi, planLiteratureQueryWithDeepSeek,
} from "../literature/deepseekPlanner";
import { citationText, rankStudySources } from "./studyRelevance";
import type { StudyRequest, StudySource } from "./studyRoute";

declare const __ILLUMINATE_STUDY_LIBRARY__: StudySource[];
export const localCatalog = typeof __ILLUMINATE_STUDY_LIBRARY__ !== "undefined" ? __ILLUMINATE_STUDY_LIBRARY__ : [];

export type StudyAPI = Pick<IlluminateAPI, "ai" | "research" | "literature" | "hplc">;
export type StudyProgress = (label: string) => void;

export function visibleUrl(url?: string) {
  try {
    const parsed = new URL(url || "");
    if (["https:", "http:"].includes(parsed.protocol)) return parsed.href;
  } catch { /* only display web links from records */ }
}

function asSource(p: UnifiedLiteratureRecord): StudySource {
  const arxiv = /^10\.48550\/arxiv\./i.test(p.doi??"");
  const researchSquare=!!researchSquareVersion(p.doi??"");
  return {
    title: p.title, abstract: p.abstract, doi: p.doi, year: p.year, url: p.url,
    recordId: p.id, paperId: p.paperId, journal: p.journal, localId: p.previewPaperId,
    via: p.sources?.join(" / ") || "PaperSearch", verified: p.verified?.doiVerified === true && !p.verified.doubtful,
    pdfHint: arxiv || researchSquare || /^10\.21105\/joss\./i.test(p.doi??"") ||
      !!(p.pdfUrl && /^https:\/\/(?!doi\.org\/)/i.test(p.pdfUrl) && /(?:\.pdf(?:$|[?#])|\/pdf\/)/i.test(p.pdfUrl)),
    isPreprint:arxiv || researchSquare || p.isPreprint,
  };
}

const supplement = /\.s\d{3,}$/i;
const hmfTitle = /hydroxymethyl.?furfural|羟甲基糠醛|\bHMF\b/i;

export function uniqueSources(sources: StudySource[]): StudySource[] {
  const out: StudySource[] = [];
  const index = new Map<string, StudySource>();
  for (const source of sources) {
    const title = citationText(source.title??"").slice(0,400);
    if (!title || /^ChemInform Abstract:/i.test(title)) continue;
    const key = title.normalize("NFKC").toLowerCase().replace(/[\s.,，。:：-]/g, "");
    const doi = normalizeLiteratureDoi(source.doi || source.url?.match(/doi\.org\/(.+)/i)?.[1]) || normalizeLiteratureDoi(source.paperId);
    if (supplement.test(doi)) continue;
    const sameTitle=index.get("t:"+key);
    // Two different DOI records may have exactly the same short title.
    const match = (doi && index.get(doi)) || (!doi || !sameTitle?.doi || sameTitle.doi===doi ? sameTitle : undefined);
    const item = match ?? { ...source, title };
    if (!match) out.push(item);
    item.doi ||= doi || undefined;
    if (item.doi) item.doi = normalizeLiteratureDoi(item.doi) || undefined;
    item.url = item.doi ? "https://doi.org/" + item.doi : visibleUrl(item.url || source.url);
    if ((source.abstract?.length ?? 0) > (item.abstract?.length ?? 0)) {
      item.abstract = source.abstract;
      item.via = [...new Set((item.via+" / "+source.via).split(" / "))].join(" / ");
    }
    if (item.abstract) item.abstract = citationText(item.abstract.slice(0,2400)).slice(0,1500);
    item.verified ||= source.verified;
    item.pdfHint ||= source.pdfHint;
    item.isPreprint ||= source.isPreprint;
    item.localId ||= source.localId;
    item.journal ||= source.journal;
    item.recordId ||= source.recordId;
    item.paperId ||= source.paperId;
    item.year ??= source.year;
    index.set("t:"+key, item);
    if (item.doi) index.set(item.doi, item);
  }
  return out;
}

export function searchTerms(goal: string): string {
  const doi = extractNormalizedDois(goal);
  if (doi.length === 1 && goal.trim().length < 90) return doi[0];
  const focus = goal.split(/[。！\n]/)[0].slice(0, 360);
  if (/(?:\bHMF\b|羟甲基糠醛|hydroxymethylfurfural)/i.test(focus) && /氧化|oxidation|DFF|FDCA/i.test(focus)) {
    return ["5-hydroxymethylfurfural", "oxidation", ...(focus.match(/\b(?:DFF|FDCA|FFCA|HMFCA)\b/gi) ?? []).slice(0,2),
      /铜|Cu\b|copper/i.test(focus) ? "copper" : "", /ABNO/i.test(focus) ? "ABNO" : ""].filter(Boolean).join(" ");
  }
  return buildDeterministicFallbackPlan(focus).effectiveQuery.slice(0, 240);
}

async function limited<T>(work: Promise<T>, signal: AbortSignal, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await waitForOperation(Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("检索超时")), ms);
    })]), signal);
  } finally { clearTimeout(timer); }
}

export async function findStudySources(
  request: StudyRequest, api: StudyAPI, papers: readonly Paper[], readOnly: boolean,
  signal: AbortSignal, progress: StudyProgress,
) {
  const notices: string[] = [];
  if (request.included) {
    const selected=request.included.map(i=>request.previous?.sources[i]);
    if (!selected.length || selected.some(item=>!item)) throw Error("所选序号与上一份文献列表不匹配。请重新勾选。");
    return {query:request.previous?.query,sources:selected.map(item=>({...item!})),
      notices:["仅使用上次列表中选定的 "+selected.length+" 篇文献，未追加检索。"]};
  }
  if (!request.retrieve) return {
    query: request.previous?.query, sources: (request.previous?.sources ?? []).map(s => ({ ...s })),
    notices: request.previous?.notices.filter(n => /类比|检索范围|项目已关联|在线检索|DOI|本地题录/.test(n)) ?? [],
  };
  const goal = request.goal;
  let query = request.query || searchTerms(goal);
  const plan = buildDeterministicFallbackPlan(goal);
  const doiMode = /^10\.\d+\//.test(query);
  if (!request.query && !request.localOnly && !doiMode && !/5-hydroxymethylfurfural/i.test(query) && /[\u4e00-\u9fff]/.test(goal)) {
    progress("提取检索关键词");
    const planned = await waitForOperation(planLiteratureQueryWithDeepSeek(api.ai, goal.slice(0, 1100)), signal);
    if (!planned.usedFallback && planned.effectiveQuery) query = planned.effectiveQuery.slice(0, 240);
  }
  signal.throwIfAborted();
  const inYears = (p: StudySource) => {
    if (!plan.year || !p.year) return true;
    const [min,max] = plan.year.split("-");
    return p.year >= Number(min) && (!max || p.year <= Number(max));
  };
  const pool: StudySource[] = [
    ...papers.map(p => ({ title: p.title, year: p.year, doi: p.doi, via: "项目文献", localId: p.id })),
    ...localCatalog,
  ];
  const sourcePapers = rankStudySources(goal, query, uniqueSources(pool).filter(inYears));
  if (request.localOnly || !query) {
    notices.push(request.localOnly ? "仅匹配本地题录，未调用网络或在线模型。" : "请补充检索关键词。");
    return { query, sources: sourcePapers.slice(0,8), notices };
  }
  const results: StudySource[] = [];
  const queries = [query];
  let completed = false;
  let fallbackStarted = false;
  const fallback=async()=>{
    if (!api.research?.search || fallbackStarted) return;
    fallbackStarted=true;
    progress("交叉检索 · " + query);
    try {
      const alternatives = await limited(api.research.search(query), signal, 9_000);
      completed = true;
      return alternatives.map(p => ({ ...p, via: "学术检索" }));
    } catch { signal.throwIfAborted(); }
  };
  // The full Literature API writes to its search history. Read-only conversations use the stateless bridge.
  if (doiMode && !readOnly && api.literature?.verifyDois) {
    progress("按 DOI 直接核验论文");
    try {
      const response=await limited(api.literature.verifyDois([query]),signal,18_000);
      results.push(...response.found.filter(p=>normalizeLiteratureDoi(p.doi)===query).map(asSource));
      completed=!!results.length || response.notFound.includes(query);
      if (response.lookupFailed.length) notices.push("本次 DOI 检索服务未完成核验。");
    } catch {
      signal.throwIfAborted();
      notices.push("DOI 核验暂未返回，已尝试备用检索。");
    }
  } else if (!readOnly && api.literature?.search) {
    progress("检索文献 · " + query);
    try {
      const primary = api.literature.search({
        query, mode: doiMode ? "doi" : "keyword", maxResults: 24, verifyDois: false,
        sources: ["openalex", "europepmc", "arxiv", "pubmed", "crossref"], year: plan.year, sortBy: plan.sortBy,
      });
      let found;
      try {
        found=await limited(primary,signal,10_000);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Error) || error.message!=="检索超时") throw error;
        // Do not abandon the original search when the backup starts. Reuse
        // its promise, not a second history-writing CLI request.
        const [late,backup]=await Promise.all([
          limited(primary,signal,15_000).catch(()=>undefined),fallback(),
        ]);
        signal.throwIfAborted();
        if (backup) results.push(...backup);
        if (!late) throw error;
        found=late;
      }
      completed ||= found.records.length > 0 || !!found.sourcesUsed?.length;
      // Prefer the persisted source and record ID when merging equal DOIs.
      results.unshift(...found.records.map(asSource));
      if (found.failedSources?.length) notices.push("部分来源没有响应，检索范围有限。");
    } catch {
      signal.throwIfAborted();
      notices.push("PaperSearch 未及时返回，已尝试备用检索。");
    }
  }
  const specific = /5-hydroxymethylfurfural/i.test(query) && /ABNO|copper/i.test(query);
  const exact = (p: StudySource) => {
    const text = p.title + " " + (p.abstract ?? "");
    return hmfTitle.test(text) && (!/ABNO/i.test(query) || /ABNO/i.test(text)) &&
      (!/copper/i.test(query) || /copper|铜|\bCu\b/i.test(text));
  };
  if (!rankStudySources(goal, query, uniqueSources(results)).length) {
    const backup=await fallback();
    if (backup) results.push(...backup);
  }
  if (specific && !results.some(exact) && api.research?.search) {
    const broader = "5-hydroxymethylfurfural selective oxidation";
    queries.push(broader);
    progress("未命中完整体系，补查底物氧化研究");
    try {
      const related = await limited(api.research.search(broader), signal, 8_000);
      completed = true;
      results.push(...related.map(p => ({ ...p, via: "扩展检索" })));
    } catch { signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  // ACS supporting-information records can outrank the article. Only use an article
  // returned by the DOI service, never assume that a guessed parent exists.
  if (!doiMode && !readOnly && api.literature?.verifyDois) {
    const candidates = [...new Set(rankStudySources(goal, query, results.filter(r => !!r.title && !/^ChemInform Abstract:/i.test(r.title)))
      .map(p => normalizeLiteratureDoi(p.doi || p.url?.match(/doi\.org\/(.+)/i)?.[1]) || normalizeLiteratureDoi(p.paperId))
      .filter(d => /^10\.\d{4,9}\//.test(d)).map(d => d.replace(supplement, "")))]
      .filter(d => !sourcePapers.some(p => p.doi === d && p.verified)).slice(0, 3);
    if (candidates.length) {
      progress("核对原文 DOI，排除重复题录和补充材料");
      try {
        const verified = await limited(api.literature.verifyDois(candidates), signal, 12_000);
        if (verified.lookupFailed?.length || verified.notFound?.length) notices.push("部分 DOI 未完成核验。");
        results.unshift(...verified.found.filter(p => candidates.includes(normalizeLiteratureDoi(p.doi))).map(asSource));
      } catch {
        signal.throwIfAborted();
        notices.push("部分 DOI 未完成核验。");
      }
    }
  }
  // Score the complete, merged pool, including project papers. Do not reserve the first
  // slots for local results or for any one reaction family.
  const ordered = rankStudySources(goal, query, uniqueSources([...sourcePapers, ...results]).filter(inYears));
  const candidates = ordered.slice(0, 12);
  if (specific && candidates.length && !candidates.some(exact))
    notices.push("这些题录中未找到同时提及底物和指定催化体系的记录，只适合作为类比线索。");
  if (!candidates.some(s => !s.localId && s.via !== "本地文献清单")) notices.push(completed ? "本次在线检索未发现可列出的匹配题录。" : "在线检索未完成，无法据此判断是否有相关论文。");
  return { query: queries.join(" / "), sources: candidates, notices };
}
