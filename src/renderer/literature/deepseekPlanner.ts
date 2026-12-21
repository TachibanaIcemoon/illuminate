import type { IlluminateAPI } from "../../shared/ipc";
import type {
  LiteratureTabID,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";

export const LITERATURE_NAV_EVENT = "illuminate:literature-navigate" as const;

export interface LiteratureNavEventDetail {
  tab?: LiteratureTabID;
  query?: string;
  doi?: string;
  settingsSection?: string;
}

export function dispatchLiteratureNavigate(detail: LiteratureNavEventDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<LiteratureNavEventDetail>(LITERATURE_NAV_EVENT, { detail }),
  );
}

export type LiteratureAIAdapter =
  | Pick<IlluminateAPI["ai"], "generate" | "cancel">
  | undefined;

export interface LiteratureQueryPlan {
  effectiveQuery: string;
  year?: string;
  author?: string;
  journal?: string;
  sortBy?: "relevance" | "date" | "citations";
  snippetQuery?: string;
  rationale: string;
  usedFallback?: boolean;
}

export interface DoiValidationResult {
  sanitizedText: string;
  validDois: string[];
  strippedDois: string[];
  hasHallucinatedDois: boolean;
}

export interface LiteratureSynthesisResult {
  summaryMarkdown: string;
  validDois: string[];
  strippedDois: string[];
  hasHallucinatedDois: boolean;
  recordCount: number;
  usedFallback: boolean;
}

function countChar(input: string, target: string): number {
  let count = 0;
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === target) count += 1;
  }
  return count;
}

function splitDoiTrailingDelimiters(candidate: string): {
  core: string;
  trailing: string;
} {
  let core = candidate;
  let trailing = "";

  while (core.length > 0) {
    const last = core[core.length - 1];
    if (last === "." || last === "," || last === ";" || last === ":" || last === "!" || last === "?") {
      trailing = last + trailing;
      core = core.slice(0, -1);
      continue;
    }
    if (last === ")" && countChar(core, ")") > countChar(core, "(")) {
      trailing = last + trailing;
      core = core.slice(0, -1);
      continue;
    }
    if (last === ">" && countChar(core, ">") > countChar(core, "<")) {
      trailing = last + trailing;
      core = core.slice(0, -1);
      continue;
    }
    if (last === "}" && countChar(core, "}") > countChar(core, "{")) {
      trailing = last + trailing;
      core = core.slice(0, -1);
      continue;
    }
    break;
  }

  return { core, trailing };
}

/**
 * Normalizes a raw DOI string into lowercase canonical `10.xxxx/...` form.
 */
export function normalizeLiteratureDoi(raw?: string | null): string {
  if (!raw) return "";
  let cleaned = raw.trim();
  if (!cleaned) return "";
  cleaned = cleaned.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  cleaned = cleaned.replace(/^doi:\s*/i, "");
  cleaned = splitDoiTrailingDelimiters(cleaned.trim()).core;
  if (!/^10\.\d{4,9}\/\S+$/i.test(cleaned)) {
    return "";
  }
  return cleaned.toLowerCase();
}

const DOI_TOKEN_REGEX =
  /(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[^\s"'`[\]，。；！？、]+)/gi;

export function extractNormalizedDois(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  let match: RegExpExecArray | null;
  const pattern = new RegExp(DOI_TOKEN_REGEX.source, "gi");
  while ((match = pattern.exec(text)) !== null) {
    const { core } = splitDoiTrailingDelimiters(match[1]);
    const normalized = normalizeLiteratureDoi(core);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Deterministic post-validator that checks every `10.xxxx/...` DOI mentioned in
 * DeepSeek's synthesis output against the real `UnifiedLiteratureRecord[]`
 * returned by `LiteratureAPI`. Any fabricated or unverified DOI not present in
 * `realRecords` is stripped and replaced with `[已拦截未核验DOI]`.
 */
export function validateSummaryDoisAgainstRecords(
  summaryText: string,
  realRecords: readonly UnifiedLiteratureRecord[],
): DoiValidationResult {
  if (!summaryText) {
    return {
      sanitizedText: "",
      validDois: [],
      strippedDois: [],
      hasHallucinatedDois: false,
    };
  }

  const allowedDois = new Set<string>();
  for (const record of realRecords) {
    const normalized = normalizeLiteratureDoi(record.doi);
    if (normalized) allowedDois.add(normalized);
  }

  const validSet = new Set<string>();
  const strippedSet = new Set<string>();
  const pattern = new RegExp(DOI_TOKEN_REGEX.source, "gi");

  const sanitizedText = summaryText.replace(pattern, (fullMatch, rawDoiGroup: string) => {
    const { core, trailing } = splitDoiTrailingDelimiters(rawDoiGroup);
    const normalized = normalizeLiteratureDoi(core);
    if (!normalized) {
      return fullMatch;
    }
    if (allowedDois.has(normalized)) {
      validSet.add(normalized);
      return fullMatch;
    }
    strippedSet.add(normalized);
    return `[已拦截未核验DOI]${trailing}`;
  });

  const strippedDois = Array.from(strippedSet);
  return {
    sanitizedText,
    validDois: Array.from(validSet),
    strippedDois,
    hasHallucinatedDois: strippedDois.length > 0,
  };
}

const DOMAIN_TERM_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/大语言模型|大模型|\bllm(?:s)?\b/i, "large language model"],
  [/图神经网络/, "graph neural networks"],
  [/(?<!图)神经网络/, "neural networks"],
  [/贝叶斯优化/, "Bayesian optimization"],
  [/多目标优化/, "multi-objective optimization"],
  [/自动化有机合成|自动合成|自动化合成/, "automated organic synthesis"],
  [/有机合成/, "organic synthesis"],
  [/光催化反应|光催化/, "photocatalysis"],
  [/电催化反应|电催化/, "electrocatalysis"],
  [/流动化学|微流控/, "flow chemistry"],
  [/高通量筛选|高通量实验/, "high-throughput experimentation"],
  [/母液|定容|配液/, "stock solution preparation volumetric dispensing"],
  [/防挥发|挥发控制|密封防挥发/, "evaporation control sealing"],
  [/机器学习/, "machine learning"],
  [/深度学习/, "deep learning"],
  [/反应产率|收率优化/, "reaction yield optimization"],
  [/催化剂设计/, "catalyst design"],
  [/密度泛函理论/, "density functional theory"],
  [/分子动力学/, "molecular dynamics"],
  [/高熵合金/, "high-entropy alloy"],
  [/钙钛矿/, "perovskite"],
  [/锂离子电池|锂电池/, "lithium-ion battery"],
  [/自由基/, "radical"],
  [/不对称催化/, "asymmetric catalysis"],
];

function extractYearConstraint(prompt: string): string | undefined {
  const rangeMatch =
    /\b(19\d{2}|20\d{2})\s*(?:[-–—~至到]|to)\s*(19\d{2}|20\d{2})\b/i.exec(prompt);
  if (rangeMatch) {
    return `${rangeMatch[1]}-${rangeMatch[2]}`;
  }
  const sinceCnMatch =
    /(19\d{2}|20\d{2})\s*年?\s*(?:以来|至今|之后|以后|起|后)/.exec(prompt);
  if (sinceCnMatch) {
    return `${sinceCnMatch[1]}-`;
  }
  const sinceEnMatch = /\b(?:since|after|from)\s+(19\d{2}|20\d{2})\b/i.exec(prompt);
  if (sinceEnMatch) {
    return `${sinceEnMatch[1]}-`;
  }
  const recentYearsMatch = /近\s*([1-9])\s*年/.exec(prompt);
  if (recentYearsMatch) {
    const span = Number(recentYearsMatch[1]);
    const currentYear = new Date().getFullYear();
    return `${currentYear - span}-`;
  }
  const singleYearMatch = /\b(19\d{2}|20\d{2})\s*年?\b/.exec(prompt);
  if (singleYearMatch) {
    return singleYearMatch[1];
  }
  return undefined;
}

function detectSortIntent(prompt: string): "relevance" | "date" | "citations" {
  if (/高被引|被引最高|最多引用|高引用|经典论文|\b(?:highly\s+cited|most\s+cited|top\s+cited)\b/i.test(prompt)) {
    return "citations";
  }
  if (/最新|最近发表|刚发表|前沿进展|\b(?:latest|newest|most\s+recent)\b/i.test(prompt)) {
    return "date";
  }
  return "relevance";
}

/**
 * Deterministic local fallback query planner when offline, when no AI provider
 * key is configured, or if AI JSON parsing fails. Never fabricates DOIs or papers.
 */
export function buildDeterministicFallbackPlan(rawPrompt: string): LiteratureQueryPlan {
  const trimmed = rawPrompt.trim();
  if (!trimmed) {
    return {
      effectiveQuery: "",
      sortBy: "relevance",
      rationale: "请输入自然语言检索需求或学术关键词。",
      usedFallback: true,
    };
  }

  const promptDois = extractNormalizedDois(trimmed);
  if (promptDois.length === 1 && trimmed.length < 90) {
    return {
      effectiveQuery: promptDois[0],
      sortBy: "relevance",
      rationale: `识别到明确 DOI（${promptDois[0]}），直接进行精确核验检索。`,
      usedFallback: true,
    };
  }

  const year = extractYearConstraint(trimmed);
  const sortBy = detectSortIntent(trimmed);

  const authorMatch = /(?:作者(?:为|是)?|author[:\s]+)([A-Za-z\u4e00-\u9fff][A-Za-z\u4e00-\u9fff\s.-]{1,40}?)(?:[，,。；;]|发表|的|$)/i.exec(
    trimmed,
  );
  const journalMatch = /(?:发表(?:在|于)|期刊[:\s]*|journal[:\s]+)([A-Za-z0-9&\s.-]{2,50}?)(?:[，,。；;]|上|的|$)/i.exec(
    trimmed,
  );

  const matchedEnglishTerms: string[] = [];
  for (const [pattern, english] of DOMAIN_TERM_MAP) {
    if (pattern.test(trimmed)) {
      matchedEnglishTerms.push(english);
    }
  }

  const asciiTokens =
    trimmed
      .replace(/19\d{2}|20\d{2}/g, " ")
      .match(/[A-Za-z][A-Za-z0-9+-]{1,30}/g)
      ?.filter((tok) => !/^(?:since|after|from|find|papers|paper|about|with|using|and|the|for)$/i.test(tok)) ?? [];

  let cleanedChinese = trimmed
    .replace(/(19\d{2}|20\d{2})\s*年?\s*(?:以来|至今|之后|以后|起|后)?/g, " ")
    .replace(/请帮我|帮我|我想|查找|检索|搜索|找一下|找|有关|关于|方面|领域|高被引|被引最高|最新|近期|论文|文献|文章|综述/g, " ")
    .replace(/[，。！？、；：""''（）()[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let effectiveQuery: string;
  if (/知网|CNKI/i.test(trimmed)) {
    effectiveQuery = cleanedChinese || trimmed;
  } else if (matchedEnglishTerms.length > 0) {
    const combined = [...matchedEnglishTerms, ...asciiTokens];
    const deduped = Array.from(new Set(combined.map((item) => item.trim()).filter(Boolean)));
    effectiveQuery = deduped.join(" ");
  } else if (asciiTokens.length >= 2 && !/[\u4e00-\u9fff]/.test(cleanedChinese)) {
    effectiveQuery = asciiTokens.join(" ");
  } else {
    effectiveQuery = cleanedChinese || trimmed;
  }

  const needsSnippet =
    /方法|步骤|操作|配液|定容|母液|防挥发|合成条件|实验细节|表征|纯化|\b(?:method|protocol|procedure|experimental|preparation)\b/i.test(
      trimmed,
    );

  const rationaleParts = [
    `本地规则规划：提取核心检索式「${effectiveQuery}」`,
    year ? `年份范围 ${year}` : undefined,
    sortBy === "citations" ? "按被引频次优先排序" : sortBy === "date" ? "按发表时间最新排序" : undefined,
  ].filter(Boolean);

  return {
    effectiveQuery,
    year,
    author: authorMatch?.[1]?.trim() || undefined,
    journal: journalMatch?.[1]?.trim() || undefined,
    sortBy,
    snippetQuery: needsSnippet ? effectiveQuery : undefined,
    rationale: `${rationaleParts.join("，")}（离线确定性规划，零虚构参数）。`,
    usedFallback: true,
  };
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenceMatch) return fenceMatch[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function sanitizePlannedQueryAgainstHallucinatedDois(
  query: string,
  allowedPromptDois: ReadonlySet<string>,
): string {
  const pattern = new RegExp(DOI_TOKEN_REGEX.source, "gi");
  return query
    .replace(pattern, (fullMatch, rawDoiGroup: string) => {
      const { core, trailing } = splitDoiTrailingDelimiters(rawDoiGroup);
      const normalized = normalizeLiteratureDoi(core);
      if (!normalized || allowedPromptDois.has(normalized)) {
        return fullMatch;
      }
      return trailing;
    })
    .replace(/\s+/g, " ")
    .trim();
}

const QUERY_PLANNER_SYSTEM_PROMPT = `你是 illuminate 文献平台的零幻觉检索式规划器（Powered by DeepSeek）。
你的唯一职责是把用户的中文或英文自然语言科研需求，转换为用于公开联网检索的结构化 JSON 计划。

严格约束（违反任何一条即失败）：
1. 绝对禁止编造任何论文标题、DOI（10.xxxx/...）、影响因子、分区或用户未提及的作者姓名！
2. 除非用户打算专门检索中国知网（cnki），否则请把中文学科概念翻译为高召回率、简洁的英文学术检索关键词组合（不要堆砌过长句子或复杂嵌套括号，以空格分隔核心英文学术短语，必要时可用 OR）。
3. 识别时间范围（例如 "2022年以来" -> "2022-"，"2020到2024" -> "2020-2024"，"2023年" -> "2023"）。
4. 识别排序偏好：高被引/经典 -> "citations"；最新/前沿 -> "date"；其余 -> "relevance"。
5. 若用户询问具体实验操作、配液方法、表征细节或正文方法片段，额外生成英文方法检索词 snippetQuery。
6. 只生成检索词，不选择数据库。数量与默认篇数由应用处理。

只输出合法 JSON 对象，字段如下：
{
  "effectiveQuery": "string (必填，检索关键词)",
  "year": "string (可选，如 2022- 或 2020-2024)",
  "author": "string (可选，仅当用户明确指定作者时填写)",
  "journal": "string (可选，仅当用户明确指定期刊时填写)",
  "sortBy": "relevance" | "date" | "citations",
  "snippetQuery": "string (可选，用于公开原文实验/方法片段检索的英文短语)",
  "rationale": "string (必填，简短中文说明检索式拆解逻辑)"
}`;

/**
 * Translates a Chinese/English natural-language research request into a
 * validated `LiteratureQueryPlan` using DeepSeek JSON mode, with automatic
 * zero-hallucination DOI scrubbing and deterministic local fallback.
 */
export async function planLiteratureQueryWithDeepSeek(
  ai: LiteratureAIAdapter,
  rawPrompt: string,
): Promise<LiteratureQueryPlan> {
  const trimmed = rawPrompt.trim();
  const fallback = buildDeterministicFallbackPlan(trimmed);
  if (!trimmed || !ai) {
    return fallback;
  }

  const promptDois = new Set(extractNormalizedDois(trimmed));

  try {
    const rawJson = await ai.generate(
      QUERY_PLANNER_SYSTEM_PROMPT,
      [{ role: "user", content: trimmed }],
      512,
      undefined,
      "json",
    );
    const parsed = JSON.parse(stripJsonCodeFence(rawJson)) as Record<string, unknown>;

    const rawEffective =
      typeof parsed.effectiveQuery === "string"
        ? sanitizePlannedQueryAgainstHallucinatedDois(parsed.effectiveQuery, promptDois)
        : "";
    const effectiveQuery = rawEffective || fallback.effectiveQuery;
    if (!effectiveQuery) {
      return fallback;
    }

    const rawYear = typeof parsed.year === "string" ? parsed.year.trim() : "";
    const validYear = /^(?:19|20)\d{2}(?:-(?:(?:19|20)\d{2})?)?$/.test(rawYear)
      ? rawYear
      : fallback.year;

    const author =
      typeof parsed.author === "string" && parsed.author.trim()
        ? parsed.author.trim().slice(0, 80)
        : fallback.author;

    const journal =
      typeof parsed.journal === "string" && parsed.journal.trim()
        ? parsed.journal.trim().slice(0, 120)
        : fallback.journal;

    const rawSort = parsed.sortBy;
    const sortBy: "relevance" | "date" | "citations" =
      rawSort === "relevance" || rawSort === "date" || rawSort === "citations"
        ? rawSort
        : fallback.sortBy ?? "relevance";

    const rawSnippet =
      typeof parsed.snippetQuery === "string"
        ? sanitizePlannedQueryAgainstHallucinatedDois(parsed.snippetQuery, promptDois)
        : "";
    const snippetQuery = rawSnippet || fallback.snippetQuery;

    const rawRationale =
      typeof parsed.rationale === "string"
        ? sanitizePlannedQueryAgainstHallucinatedDois(parsed.rationale, promptDois)
        : "";

    return {
      effectiveQuery,
      year: validYear,
      author,
      journal,
      sortBy,
      snippetQuery,
      rationale: rawRationale || fallback.rationale,
      usedFallback: false,
    };
  } catch {
    return fallback;
  }
}

const LITERATURE_SYNTHESIS_SYSTEM_PROMPT = `你是 illuminate 文献平台的零幻觉科研证据归纳助手（Powered by DeepSeek）。
你将收到用户的科研问题，以及由联网检索返回并去重的文献列表 JSON（严格编号为 [1]..[N]）。

铁律（绝对零幻觉）：
1. 你只能基于输入 JSON 中提供的 [1]..[N] 真实文献记录进行归纳、对比与分类整理！
2. 严禁引用任何不在 [1]..[N] 列表中的外部文献，严禁编造任何 DOI、论文标题、作者、年份、被引次数、影响因子或中科院/JCR 分区！
3. 引用文献时必须标注对应编号（如 [1]、[2]），且若提及 DOI，必须原样复制该条目提供的真实 doi 字段；若某条目 doi 为空，则只写编号与标题，严禁猜测 DOI！
4. 若现有检出文献不足以回答问题的某一部分，必须明确说明“当前检出文献未涵盖该细节”，绝不脑补。
5. 使用清晰简洁的学术中文 Markdown（要点分明，便于科研人员快速筛选阅读）。`;

function buildDeterministicRecordsDigestSummary(
  userQuestion: string,
  realRecords: readonly UnifiedLiteratureRecord[],
): string {
  const top = realRecords.slice(0, 8);
  const years = realRecords
    .map((r) => r.year)
    .filter((y): y is number => typeof y === "number" && y > 1800);
  const yearSpan =
    years.length > 0 ? `${Math.min(...years)}–${Math.max(...years)}` : "未标注年份";
  const verifiedCount = realRecords.filter((r) => r.verified?.doiVerified).length;

  const lines: string[] = [
    `围绕「${userQuestion.trim() || "当前检索主题"}」，共汇总 **${realRecords.length}** 篇真实检出文献（发表年份范围：${yearSpan}，已通过 DOI 交叉核验：${verifiedCount} 篇）：`,
    "",
  ];

  top.forEach((rec, idx) => {
    const meta = [
      rec.journal || undefined,
      rec.year ? `${rec.year}` : undefined,
      typeof rec.citationCount === "number" ? `被引 ${rec.citationCount}` : undefined,
      rec.doi ? `DOI: ${rec.doi}` : "无 DOI",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(`${idx + 1}. **[${idx + 1}] ${rec.title}**（${meta}）`);
  });

  return lines.join("\n");
}

/**
 * Summarizes ONLY verified/real `UnifiedLiteratureRecord[]` returned by
 * `LiteratureAPI` and passes the generated markdown through
 * `validateSummaryDoisAgainstRecords` so zero hallucinated DOIs can ever reach the UI.
 */
export async function summarizeRealLiteratureWithDeepSeek(
  ai: LiteratureAIAdapter,
  userQuestion: string,
  realRecords: readonly UnifiedLiteratureRecord[],
): Promise<LiteratureSynthesisResult> {
  if (realRecords.length === 0) {
    return {
      summaryMarkdown:
        "当前检索结果为空，未生成文献综述摘要（零幻觉保护：仅基于真实检出文献进行整理归纳）。",
      validDois: [],
      strippedDois: [],
      hasHallucinatedDois: false,
      recordCount: 0,
      usedFallback: true,
    };
  }

  const boundedRecords = realRecords.slice(0, 20);
  const compactDigest = boundedRecords.map((rec, index) => ({
    ref: `[${index + 1}]`,
    title: rec.title,
    doi: rec.doi || null,
    year: rec.year ?? null,
    journal: rec.journal || null,
    authors: rec.authors.slice(0, 4),
    citationCount: rec.citationCount ?? null,
    doiVerified: Boolean(rec.verified?.doiVerified),
    sources: rec.sources,
    abstractSnippet: rec.abstract ? rec.abstract.slice(0, 360) : "",
  }));

  if (!ai) {
    const fallbackText = buildDeterministicRecordsDigestSummary(userQuestion, boundedRecords);
    const validated = validateSummaryDoisAgainstRecords(fallbackText, realRecords);
    return {
      summaryMarkdown: validated.sanitizedText,
      validDois: validated.validDois,
      strippedDois: validated.strippedDois,
      hasHallucinatedDois: validated.hasHallucinatedDois,
      recordCount: boundedRecords.length,
      usedFallback: true,
    };
  }

  try {
    const payload = JSON.stringify(
      {
        userQuestion: userQuestion.trim() || "请按研究方向与核心贡献归纳以下真实检出文献",
        totalProvided: compactDigest.length,
        verifiedRecords: compactDigest,
      },
      null,
      2,
    );

    const rawSummary = await ai.generate(
      LITERATURE_SYNTHESIS_SYSTEM_PROMPT,
      [{ role: "user", content: payload }],
      1024,
    );

    const trimmedSummary = rawSummary.trim();
    if (!trimmedSummary) {
      const fallbackText = buildDeterministicRecordsDigestSummary(userQuestion, boundedRecords);
      const validated = validateSummaryDoisAgainstRecords(fallbackText, realRecords);
      return {
        summaryMarkdown: validated.sanitizedText,
        validDois: validated.validDois,
        strippedDois: validated.strippedDois,
        hasHallucinatedDois: validated.hasHallucinatedDois,
        recordCount: boundedRecords.length,
        usedFallback: true,
      };
    }

    const validated = validateSummaryDoisAgainstRecords(trimmedSummary, realRecords);
    return {
      summaryMarkdown: validated.sanitizedText,
      validDois: validated.validDois,
      strippedDois: validated.strippedDois,
      hasHallucinatedDois: validated.hasHallucinatedDois,
      recordCount: boundedRecords.length,
      usedFallback: false,
    };
  } catch {
    const fallbackText = buildDeterministicRecordsDigestSummary(userQuestion, boundedRecords);
    const validated = validateSummaryDoisAgainstRecords(fallbackText, realRecords);
    return {
      summaryMarkdown: validated.sanitizedText,
      validDois: validated.validDois,
      strippedDois: validated.strippedDois,
      hasHallucinatedDois: validated.hasHallucinatedDois,
      recordCount: boundedRecords.length,
      usedFallback: true,
    };
  }
}
