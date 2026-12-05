import { z } from "zod";
import { candidateKey, id, notes, short, timestamp } from "./schema.js";

export const literatureFields = [
  "substrate", "catalyst", "metalSalt", "additive", "solvent", "oxidant", "temperature", "time",
  "molarRatio", "yield", "selectivity", "workup",
] as const;
export const agentKinds = ["literature", "chemistry", "design", "results", "optimization", "coordinator"] as const;
const pageNumber = z.number().int().positive().max(100_000);
const citation = z.strictObject({ title: short, reference: short, paperId: z.string().min(1).max(120).optional() });
export const literatureSource = citation.extend({
  pages: z.array(z.strictObject({ page: pageNumber, text: z.string().trim().min(1).max(18_000) })).min(1).max(12)
    .refine((pages) => new Set(pages.map((item) => item.page)).size === pages.length &&
      pages.reduce((length, item) => length + item.text.length, 0) <= 120_000, "来源页码重复或文本总量超过 120,000 字符。"),
});
export const evidence = z.strictObject({
  field: z.enum(literatureFields),
  value: z.string().trim().min(1).max(800),
  quote: z.string().trim().min(1).max(1_600),
});
export const literatureCondition = z.strictObject({
  page: pageNumber, fields: z.array(evidence).min(1).max(literatureFields.length),
});
export const literatureRecord = literatureCondition.extend({
  id, createdAt: timestamp, source: citation, agentId: id.optional(),
});
export const agentRequest = z.strictObject({
  kind: z.enum(agentKinds),
  question: notes,
  source: literatureSource.optional(),
  screeningId: id.optional(),
});
export const agentResponse = z.strictObject({
  summary: z.string().trim().min(1).max(4_000),
  findings: z.array(z.strictObject({
    statement: z.string().trim().min(1).max(900),
    evidenceIds: z.array(id).max(12),
    confidence: z.enum(["high", "medium", "low", "unknown"]),
    uncertainty: z.string().trim().max(900),
  })).max(16),
  literature: z.array(literatureCondition).max(30),
  candidateKeys: z.array(candidateKey).max(24),
});
export const agentRun = z.strictObject({
  id, createdAt: timestamp, finishedAt: timestamp.optional(),
  request: agentRequest,
  provider: z.enum(["deepseek", "openai", "claude", "ollama"]),
  model: z.string().min(1).max(1_024),
  system: z.string().max(20_000),
  prompt: z.string().max(200_000),
  rawOutput: z.string().max(90_000).optional(),
  response: agentResponse.optional(),
  status: z.enum(["running", "pending", "accepted", "rejected", "failed"]),
  review: z.strictObject({ reviewer: short, time: timestamp, note: notes }).optional(),
  error: notes.optional(),
});

export type LiteratureSource = z.infer<typeof literatureSource>;
export type LiteratureCondition = z.infer<typeof literatureCondition>;
export type LiteratureRecord = z.infer<typeof literatureRecord>;
export type AgentRequest = z.infer<typeof agentRequest>;
export type AgentRun = z.infer<typeof agentRun>;
export type AgentKind = AgentRequest["kind"];
export type AgentResponse = z.infer<typeof agentResponse>;

const normalize = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();

function containsValue(quote: string, value: string): boolean {
  let index = quote.indexOf(value);
  while (index >= 0) {
    const preceding = quote[index - 1] ?? "";
    const following = quote.slice(index + value.length);
    const partialStart = /^\d/.test(value) && /[\d.+−-]/.test(preceding);
    const partialEnd = /\d$/.test(value) && /^(?:\d|\.\d)/.test(following);
    if (!partialStart && !partialEnd) return true;
    index = quote.indexOf(value, index + value.length);
  }
  return false;
}

export function validateEvidence(source: LiteratureSource, condition: LiteratureCondition): void {
  const page = source.pages.find((item) => item.page === condition.page);
  if (!page) throw new Error("提取的证据页码不在所选文献中。");
  if (new Set(condition.fields.map((field) => field.field)).size !== condition.fields.length)
    throw new Error("同一文献条件包含重复字段。");
  for (const field of condition.fields) {
    const quote = normalize(field.quote);
    if (!normalize(page.text).includes(quote) || !containsValue(quote, normalize(field.value))) {
      throw new Error("文献引文或字段值与来源页原文不一致。");
    }
  }
}

export function validateAgentResponse(
  text: string, request: AgentRequest, eligibleKeys: ReadonlySet<string>, evidenceIds: ReadonlySet<string>,
): AgentResponse {
  let json: unknown;
  if (text.length > 90_000) throw new Error("模型回复超过大小上限。");
  try {
    json = JSON.parse(text.trim());
  } catch {
    throw new Error("模型未返回单个有效的 JSON 对象。");
  }
  const parsed = agentResponse.safeParse(json);
  if (!parsed.success) throw new Error("模型回复不符合结构化 Schema。");
  const response = parsed.data;
  if (request.kind !== "literature" && response.literature.length)
    throw new Error("只有 Literature Agent 可提交文献提取结果。");
  if (request.kind === "literature") {
    if (!request.source) throw new Error("请先选择文献来源。");
    for (const condition of response.literature) validateEvidence(request.source, condition);
  }
  if (!["design", "optimization", "coordinator"].includes(request.kind) && response.candidateKeys.length)
    throw new Error("当前智能体无权提交实验候选。");
  if (new Set(response.candidateKeys).size !== response.candidateKeys.length ||
    response.candidateKeys.some((key) => !eligibleKeys.has(key))) {
    throw new Error("模型返回了重复或未授权的候选条件。");
  }
  if (response.findings.some((item) => item.evidenceIds.some((value) => !evidenceIds.has(value)) ||
    (item.confidence === "high" && item.evidenceIds.length === 0))) {
    throw new Error("模型结论包含未提供的依据或缺少高置信度所需的证据。");
  }
  return response;
}
