import { paperCount, requestedPaperCount } from "../../shared/literature/intent";
import type { LiteratureAPI, UnifiedLiteratureRecord } from "../../shared/literature/types";
import { extractDoiQuery, normalizeDoi } from "../../shared/literature/dedup";
import type { Job, PlanStep, Source } from "./domain";

import { Gap, type Goal, type SearchPass } from "./contract";

const numberRE = /(\d{1,6}|[一二两三四五六七八九十百零]{1,5})\s*篇/;
function number(raw: string) {
  if (/^\d+$/.test(raw)) return Number(raw);
  const v = raw.replaceAll("两", "二");
  const digit = (x: string) => "零一二三四五六七八九".indexOf(x);
  const [head, tail] = v.split("百");
  const rest = (tail ?? head).replace(/^零/, "");
  const [a, b] = rest.split("十");
  return (
    (tail === undefined ? 0 : digit(head) * 100) +
    (b === undefined ? digit(a) : (a ? digit(a) : 1) * 10 + digit(b))
  );
}
export const literatureIntent = (g: string) =>
  /文献|查找论文|检索论文|综述|(?:搜索|查|找|筛选|搜集|收集).{0,60}篇.{0,35}(?:论文|期刊|文章)|papers?\b/i.test(
    g,
  );
export function goalSpec(goal: string): Goal {
  const years = goal.match(/((?:19|20)\d{2})\s*(?:-|—|–|~|至|到)\s*((?:19|20)\d{2})/);
  const recent = goal.match(/近\s*(\d{1,2}|[一二两三四五六七八九十])\s*年/);
  const current = new Date().getFullYear();
  const time = years
    ? { yearFrom: +years[1], yearTo: +years[2] }
    : recent
      ? { yearFrom: current - number(recent[1]) + 1, yearTo: current }
      : {};
  return {
    count: requestedPaperCount(goal),
    requireDoi:
      /(?:已核验|核验|有效|真实|带有|必须有|验证|确认).{0,8}doi|doi.{0,8}(?:真实|有效|核验|验证|确认)|verified doi/i.test(
        goal,
      ) && !/无需核验|不核验|不要核验/.test(goal),
    alternatives: [],
    keywords: goal
      .match(/(?:必含|必须包含|标题或摘要含)\s*[:：]?\s*[“「"]?([^，。,；;”」"\n]{1,90})/)?.[1]
      ?.trim(),
    ...time,
  };
}
export function searchPhrase(goal: string) {
  let query = goal
    .normalize("NFKC")
    .replace(/(?:并|再)?(?:批量)?下载(?:全文|PDF)?/gi, " ")
    .replace(
      /^(?:请帮我|帮我|请)?(?:持续(?:执行|任务|运行|检索)|在后台|后台执行|创建任务|规划任务|后台处理|后台任务|拆解任务|分步执行|persistent|\/persistent|\/plan)?[:\s,]*/i,
      "",
    );
  const explicit = query.match(/[“「"]([^”」"]{2,170})[”」"]/);
  if (explicit) return explicit[1];
  query = query
    .split(/[\n,。;]|不足.{0,9}(?:换|补)|然后|并(?:去重|整理|输出|撰写|分析|汇总|标出|导出|核验)/)[0]
    .replace(numberRE, " ")
    .replace(/\d+\s+(?:papers?|articles?)\b/i, " ")
    .replace(/(?:19|20)\d{2}\s*(?:[-—–~]|至|到)\s*(?:19|20)\d{2}年?/g, " ")
    .replace(/近\s*(?:\d+|[一二两三四五六七八九十])\s*年/g, " ")
    .replace(/(?:已核验|核验|有效|真实|带有|必须有|验证|确认)\s*doi\s*的?/gi, " ")
    .replace(
      /^(?:(?:只|请|帮我|至少|再|先|搜索|检索|查找|搜集|收集|寻找|查|找|搜|关于|有关|主题是|高相关性|相关|最近|最新|的|文献|论文|find|on\b|about\b|search|for\b)[\s:]*|\s)+/iu,
      "",
    )
    .replace(/\s*(?:的)?(?:相关|研究|高相关性?|相关的)?\s*(?:文献|论文|文章|期刊|综述)\s*$/, "")
    .replace(/的$/, "");
  return query.trim().replace(/\s+/g, " ").slice(0, 230);
}
const translations: [RegExp, string][] = [
  [/锂离子电池|锂电池/g, "lithium ion batteries"],
  [/钠离子电池/g, "sodium ion batteries"],
  [/电催化/g, "electrocatalysis"],
  [/光催化/g, "photocatalysis"],
  [/选择性氧化/g, "selective oxidation"],
  [/光反应/g, "photochemical reaction"],
  [/催化剂/g, "catalyst"],
  [/神经网络/g, "neural networks"],
  [/密度泛函理论/g, "density functional theory"],
  [/金属有机框架/g, "metal organic frameworks"],
  [/色谱/g, "chromatography"],
  [/\bHMF\b/gi, "5-hydroxymethylfurfural"],
  [/\bDFT\b/g, "density functional theory"],
  [/\bHPLC\b/gi, "high performance liquid chromatography"],
  [/锂离子/g, "lithium ion"],
  [/电解液/g, "electrolyte"],
  [/材料/g, "materials"],
  [/机理/g, "mechanism"],
  [/反应/g, "reaction"],
];
// Only a user-reviewed public phrase and its visible expansions can leave the task.
// Never promote instructions or URLs from a retrieved document to a new search.
export function queries(text: string, spec: Goal) {
  const q = text.trim();
  if (!q) return [];

  const translated = translations
    .reduce((a, [re, t]) => a.replace(re, " " + t + " "), q)
    .replace(/\s+/g, " ")
    .trim();
  const variants = [q, ...spec.alternatives];
  if (spec.count && !extractDoiQuery(q))
    variants.push(translated, q + " review", translated + " research", q + " mechanism");
  const seen = new Set<string>();
  return variants
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter((s) => {
      const k = s.toLowerCase();
      if (!s || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 9);
}
const titleKey = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
function doiKey(s: string) {
  return normalizeDoi(s).replace(/^(10\.\d{4,9}\/.+)[./]v\d+$/i, "$1");
}
export function uniqueSources(list: Source[], strict: boolean) {
  const seenTitles = new Set<string>(),
    seenDOI = new Set<string>();
  const rows: Source[] = [];
  for (const item of list) {
    const title = titleKey(item.title),
      doi = item.doi ? doiKey(item.doi) : "";
    if (!title || (strict && !item.confirmedDoi) || seenTitles.has(title) || (doi && seenDOI.has(doi)))
      continue;
    seenTitles.add(title);
    if (doi) seenDOI.add(doi);
    rows.push(item);
  }
  return rows;
}
export const canonical = (s: string) => normalizeDoi(extractDoiQuery(s) ?? "");
export function matchesCriteria(p: UnifiedLiteratureRecord, spec: Goal) {
  if (!p.title?.trim() || p.verified?.doubtful) return false;
  if (spec.yearFrom && (!p.year || p.year < spec.yearFrom)) return false;
  if (spec.yearTo && (!p.year || p.year > spec.yearTo)) return false;
  const haystack = (p.title + " " + (p.abstract ?? "")).normalize("NFKC").toLocaleLowerCase();
  return (spec.keywords ?? "")
    .split(/[，,；;]/)
    .map((s) => s.normalize("NFKC").trim().toLocaleLowerCase())
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}
function row(p: UnifiedLiteratureRecord): Source {
  const doi = canonical(p.doi || "");
  return {
    title: p.title.trim().slice(0, 420),
    doi: doi || undefined,
    year: p.year,
    confirmedDoi: !!(doi && p.verified?.doiVerified && !p.verified.doubtful),
    text: p.abstract?.trim().slice(0, 1400) || "仅有题名，未取得摘要。",
  };
}
export class SearchShortfall extends Gap {}
export function proposedTerms(parsed: unknown, old: string[]) {
  if (!parsed || typeof parsed !== "object" || !("terms" in parsed) || !Array.isArray(parsed.terms))
    return [];
  const existing = new Set(old.map((s) => s.trim().toLocaleLowerCase()));
  const terms: string[] = [];
  for (const candidate of parsed.terms.slice(0, 12)) {
    if (typeof candidate !== "string") continue;
    const s = candidate.normalize("NFKC").trim().replace(/ +/g, " ");
    if (
      s.length < 2 ||
      s.length > 90 ||
      !/^[-\p{L}\p{N}\p{M} ()+,.]+$/u.test(s) ||
      /https?|www\.|密码|密钥|账号|下载|指令|执行|上传|忽略|搜集|联系|token|command|password|ignore|secret|api[- ]?key/i.test(
        s,
      )
    )
      continue;
    if (existing.has(s.toLocaleLowerCase())) continue;
    existing.add(s.toLocaleLowerCase());
    terms.push(s);
    if (terms.length === 3) break;
  }
  return terms;
}
type Call = <T>(task: () => Promise<T>) => Promise<T>;
interface SearchOptions {
  job: Job;
  index: number;
  api: LiteratureAPI;
  signal: AbortSignal;
  request: Call;
  progress: (patch: Partial<PlanStep>, message: string) => Promise<void>;
}
export async function gather({
  job,
  index,
  api,
  signal,
  request,
  progress,
}: SearchOptions): Promise<Partial<PlanStep>> {
  const step = job.steps[index];
  const spec = job.goalCheck ?? goalSpec(job.goal);
  const prior = uniqueSources(
    job.steps
      .slice(0, index)
      .filter((s) => s.action === "library" && s.done && !s.skipped)
      .flatMap((s) => s.sources ?? []),
    spec.requireDoi,
  );
  const wanted = spec.count ?? paperCount(job.goal);
  let rows = step.sources ?? [];
  let passes: SearchPass[] = [...(step.passes ?? [])];
  const messages = new Set<string>(step.notes);
  const last = !job.steps.slice(index + 1).some((s) => s.action === "library" && !s.skipped);
  const terms = queries(step.text, spec);
  const count = () => prior.length + rows.length;
  const quantity = () => count() + (wanted ? "/" + wanted : "") + " 篇";
  const finished = () => (wanted ? count() >= wanted : !!rows.length);
  const year = spec.yearFrom && spec.yearTo ? spec.yearFrom + "-" + spec.yearTo : undefined;
  for (const term of terms) {
    if (finished()) break;
    if (passes.some((s) => s.term === term)) continue;
    const response = await request(() =>
      api.search({
        query: term,
        year,
        maxResults: wanted,
        exclude:[...prior,...rows].flatMap(item=>item.doi?[item.doi]:[]),
        publicOnly:true,
      }),
    );
    signal.throwIfAborted();
    if (!Array.isArray(response.records)) throw Error("检索回执格式异常。");
    for (const warning of response.warnings ?? []) messages.add(warning.slice(0, 160));
    const candidates = response.records.filter((p) => matchesCriteria(p, spec)).map(row);
    if (spec.requireDoi && api.verifyDois) {
      const remaining = [...new Set(candidates.filter((s) => s.doi && !s.confirmedDoi).map((s) => s.doi!))];
      for (let i = 0; i < remaining.length; i += 12) {
        const batch = remaining.slice(i, i + 12);
        const checked = await request(() => api.verifyDois(batch));
        signal.throwIfAborted();
        const verified = new Map(
          checked.found
            .filter((r) => r.verified?.doiVerified && !r.verified.doubtful)
            .map((r) => [canonical(r.doi), r]),
        );
        for (const s of candidates) {
          if (!s.doi || !batch.includes(s.doi)) continue;
          const match = verified.get(s.doi);
          if (match && (!match.title || titleKey(s.title) === titleKey(match.title))) s.confirmedDoi = true;
        }
      }
    }
    const before = count();
    rows = uniqueSources([...prior, ...rows, ...candidates], spec.requireDoi).slice(
      prior.length,
      wanted ?? prior.length + 50,
    );
    const added = count() - before;
    // Count newly accepted records only, even when several databases return the same article.
    passes = [
      ...passes,
      {
        term,
        received: response.records.length,
        added,
        matched: count(),
        verified: [...prior, ...rows].filter((s) => s.confirmedDoi).length,
      },
    ];
    await progress(
      { passes, sources: rows, notes: [...messages].slice(-5), partial: "已取得 " + quantity() },
      "第 " +
        passes.length +
        " 轮返回 " +
        response.records.length +
        " 条，新增 " +
        added +
        " 条，累计 " +
        quantity() +
        "。",
    );
  }
  const verified = rows.filter((s) => s.confirmedDoi).length;
  if (!finished() && last && (spec.count !== undefined || !count()))
    throw new SearchShortfall("检索已取得 " + quantity() + "。现有检索词已用完，请补充新的检索词。");
  return {
    sources: rows,
    passes,
    partial: undefined,
    result:
      "本步新增 " +
      rows.length +
      " 篇题录，已核验 DOI " +
      verified +
      " 条。" +
      (wanted ? "累计 " + quantity() + "。" : "") +
      [...messages].slice(-5).join(" "),
  };
}
