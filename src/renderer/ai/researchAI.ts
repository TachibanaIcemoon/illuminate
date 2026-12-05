import type { ResearchPaperSearchResult, IlluminateAPI } from "../../shared/ipc";
import type { Preferences } from "../../shared/models";
import { buildAcademicSystemPrompt } from "./paperAI";

export function buildResearchEvidence(sources: readonly ResearchPaperSearchResult[]): string {
  return sources.map((source, index) =>
    `[${index + 1}] ${source.title} (${source.year ?? "年份未知"})\n${source.abstract || "无摘要"}`,
  ).join("\n\n");
}

export function buildResearchReferences(sources: readonly ResearchPaperSearchResult[]): string {
  return sources.map((source, index) => {
    const title = source.title.replace(/[[\]\\]/g, "");
    let url: URL | undefined;
    try { if (source.url) url = new URL(source.url); } catch { /* No link for invalid URLs. */ }
    return `${index + 1}. ${url?.protocol === "https:" ? `[${title}](${url.href})` : title}`;
  }).join("\n");
}

export async function researchTopic(
  topic: string,
  preferences: Preferences,
  api: IlluminateAPI,
  signal?: AbortSignal,
): Promise<string> {
  const sources = await api.research.search(topic.trim());
  signal?.throwIfAborted();
  if (sources.length === 0) throw new Error("没有检索到论文，请尝试英文关键词或更宽泛的主题。");
  const markdown = await api.ai.generate(
    buildAcademicSystemPrompt(preferences),
    [{ role: "user", content: `围绕主题「${topic.trim()}」整理基于检索摘要的文献综述。按研究方向、方法比较、局限、后续阅读建议组织。用 [1] 等编号引用，仅引用提供的论文。明确你只读取了摘要，不能宣称完成全面系统综述。\n\n${buildResearchEvidence(sources)}` }],
    6_000,
  );
  signal?.throwIfAborted();
  return `${markdown}\n\n## 检索来源\n\n${buildResearchReferences(sources)}`;
}
