import { paperCount, withoutPaperCount } from "../../shared/literature/intent";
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
    via: p.sources?.join(" / ") || "联网检索", verified: p.verified?.doiVerified === true && !p.verified.doubtful,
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
    item.url = visibleUrl(item.url || source.url) || (item.doi ? "https://doi.org/" + item.doi : undefined);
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
  if (doi.length === 1) return doi[0];
  const focus = goal.split(/[。！\n]/)[0].slice(0, 360);
  if (/(?:\bHMF\b|羟甲基糠醛|hydroxymethylfurfural)/i.test(focus) && /氧化|oxidation|DFF|FDCA/i.test(focus)) {
    return ["5-hydroxymethylfurfural", "oxidation", ...(focus.match(/\b(?:DFF|FDCA|FFCA|HMFCA)\b/gi) ?? []).slice(0,2),
      /铜|Cu\b|copper/i.test(focus) ? "copper" : "", /ABNO/i.test(focus) ? "ABNO" : ""].filter(Boolean).join(" ");
  }
  return buildDeterministicFallbackPlan(focus).effectiveQuery.slice(0, 240);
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
  const latest=request.previous&&request.goal.startsWith(request.previous.goal+"\n")?request.goal.slice(request.previous.goal.length):request.goal;
  const want=paperCount(latest,request.count);
  const goal=withoutPaperCount(request.goal);
  const more=!!request.previous&&/再(?:查|找|搜|来)|另外|不重复|继续搜/.test(latest);
  const excluded=more?request.previous!.sources.flatMap(p=>[p.doi,p.url,p.recordId].filter((v):v is string=>!!v)):[];
  let query = request.query || (more&&withoutPaperCount(latest).length<=6&&request.previous?.query) || searchTerms(goal);
  const plan = buildDeterministicFallbackPlan(goal);
  const doiMode = /^10\.\d+\//.test(query);
  if (!request.query && !more && !request.localOnly && !doiMode && !/5-hydroxymethylfurfural/i.test(query) && /[\u4e00-\u9fff]/.test(goal)) {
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
  if(request.localOnly||!query){
    notices.push(request.localOnly?"仅匹配本地题录，未调用网络或在线模型。":"请补充检索关键词。");
    return {query,sources:sourcePapers.slice(0,want),notices};
  }
  const results:StudySource[]=[];
  const requestId=crypto.randomUUID();
  const cancel=()=>{void api.literature?.cancelSearch?.(requestId).catch(()=>undefined);};
  signal.addEventListener("abort",cancel,{once:true});
  try{
    progress(doiMode?"核对 DOI":"联网检索 · 目标 "+want+" 篇");
    if(api.literature?.search){
      const found=await waitForOperation(api.literature.search({requestId,query,year:plan.year,maxResults:want,
        sortBy:plan.sortBy,readOnly,exclude:excluded}),signal);
      results.push(...found.records.map(asSource));
      notices.push(...(found.warnings??[]).filter(w=>!w.startsWith("目标 ")));
    }else if(api.research?.search){
      const other=await waitForOperation(api.research.search(query,want,requestId),signal);
      results.push(...other.map(p=>({...p,via:"联网检索"})));
    }
  }catch(error){
    signal.throwIfAborted();
    notices.push(error instanceof Error?error.message.replace(/^Error invoking remote method .*?Error: /,""):"在线检索未完成。");
  }finally{signal.removeEventListener("abort",cancel);}
  signal.throwIfAborted();
  const external=uniqueSources(results).filter(inYears);
  const ranked=plan.sortBy==="relevance"?rankStudySources(goal,query,external):[];
  const online=uniqueSources([...ranked,...external]);
  const candidates=uniqueSources([...online,...sourcePapers]).filter(s=>![s.doi,s.url,s.recordId].some(id=>id&&excluded.includes(id)))
    .slice(0,doiMode?1:want);
  if(!doiMode&&candidates.length<want)notices.push("目标 "+want+" 篇，实际找到 "+candidates.length+" 篇不重复的匹配文献。");
  if(!online.length)notices.push("本次在线检索未发现可列出的匹配题录。");
  if(/5-hydroxymethylfurfural/i.test(query)&&/ABNO|copper/i.test(query)&&candidates.length&&!candidates.some(p=>{
    const text=p.title+" "+(p.abstract??"");
    return hmfTitle.test(text)&&(!/ABNO/i.test(query)||/ABNO/i.test(text))&&(!/copper/i.test(query)||/copper|铜|\bCu\b/i.test(text));
  }))notices.push("这些题录中未找到同时提及底物和指定催化体系的记录，只适合作为类比线索。");
  return {query,sources:candidates,notices};
}
