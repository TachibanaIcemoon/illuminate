import {
  CITATION_NAMESPACE, analyzeCitationPair, citationIdentifier, citationPathLabels,
  type CitationEdge, type CitationPaper, type CitationRecord,
} from "../../shared/citations";
import {
  buildCitationComparison, buildCitationNetwork, listCitationRecords, resolveCitationPaper, searchCitationCatalog,
  type CitationOptions,
} from "../graph/citationStore";
import type { ConversationContext, ResearchToolCall } from "./types";

export const citationToolNames = ["citation_search", "citation_expand", "citation_compare", "read_citation_network"] as const;

const tool = (name: string, args: Record<string, unknown>): ResearchToolCall => ({ action: "tool", tool: name, arguments: args });

/** Explicit slash commands run locally, with optional requests to the public citation APIs. */
export function localKnowledgeRequest(topic: string): ResearchToolCall | undefined {
  const localPrefix = /^(?:--local|仅本地|离线)\s+/iu;
  const localOnly = localPrefix.test(topic);
  const input = topic.replace(localPrefix, "").trim();
  const search = /^(?:搜索|检索|search)\s*(.*)$/isu.exec(input);
  if (search) return tool("citation_search", { query: search[1], localOnly });
  const expand = /^(?:展开|引文|引用网络|expand)\s*(.*)$/isu.exec(input);
  if (expand) return tool("citation_expand", { paper: expand[1], localOnly });
  const compare = /^(比较|对比|路径|关联|compare|path)\s*([\s\S]*)$/iu.exec(input);
  if (compare) {
    // In prose the relationship follows the second DOI. Keep both IDs clean.
    const pathSuffix = /\s*的(?:引文|引用|关联)路径[。！？?]?\s*$/u;
    const paths = pathSuffix.test(compare[2]);
    const argumentsText = compare[2].replace(pathSuffix,"").trim();
    const delimiter = /[|｜]/u.test(argumentsText) ? /\s*[|｜]\s*/u : /\s+(?:vs\.?|与|和)\s+|\s*→\s*/iu;
    const pair = argumentsText.split(delimiter).map((value) => value.trim());
    if (pair.length !== 2 || !pair[0] || !pair[1]) return;
    return tool("citation_compare", {
      from: pair[0], to: pair[1], localOnly, view: paths || /^(路径|关联|path)$/iu.test(compare[1]) ? "paths" : "compare",
    });
  }
  if (/^(?:当前论文|当前资料)$/u.test(input)) return tool("citation_expand", { localOnly });
  if (/^(?:读取当前引用网络|查看当前引用网络)$/u.test(input)) return tool("read_citation_network", {});
  if (citationIdentifier(input)) return tool("citation_expand", { paper: input, localOnly });
  if (input.length <= 160 && !/^[帮请找分看总给我]|[。？?！!\n]/u.test(input))
    return tool("citation_search", { query: input, localOnly });
}

interface CitationReceipt {
  kind: "citation";
  markdown: string;
  network?: { id: string; title: string };
  papers?: CitationPaper[];
}

export function citationReceipt(value: string): CitationReceipt | undefined {
  try {
    const entry = JSON.parse(value) as CitationReceipt | null;
    return entry?.kind === "citation" && typeof entry.markdown === "string" ? entry : undefined;
  } catch { return undefined; }
}

const md = (value: string) => value.replace(/[\\`*_[\]<>]/g, "\\$&");
const link = (label: string, url: string) => "[" + md(label) + "](" +
  url.replaceAll("(", "%28").replaceAll(")", "%29").replaceAll(" ", "%20") + ")";

function referenceLine(edge: CitationEdge, names: ReadonlyMap<string, string>): string {
  return "- " + md(names.get(edge.from) ?? edge.from) + " → 引用 → " + md(names.get(edge.to) ?? edge.to) +
    "。 " + edge.evidence.map((item) => link(item.source, item.url)).join(" · ");
}

export function describeCitationRecord(record: CitationRecord): string {
  const [from, to] = record.roots;
  const names = new Map(record.papers.map((paper) => [paper.id, paper.title]));
  const sections = ["### " + md(record.title)];
  if (to) {
    const analysis = analyzeCitationPair(record, from, to);
    sections.push(`已取得的引用中，共同参考文献 **${analysis.commonReferences.length}** 篇，共同被引 **${analysis.commonCiters.length}** 篇。`);
    for (const [index, path] of analysis.paths.entries()) {
      sections.push("**" + (index ? "备选路径 " + index + " · " : "") + citationPathLabels[path.kind] + "**\n\n" +
        path.hops.map((hop) => referenceLine(hop.edge, names)).join("\n"));
    }
    if (!analysis.paths.length) sections.push("在已取得的引文里，最多检查四跳，尚未找到可验证路径。");
  } else {
    const refs = record.edges.filter((edge) => edge.from === from).length;
    const cited = record.edges.filter((edge) => edge.to === from).length;
    sections.push(`已取得 **${refs}** 条参考文献记录、**${cited}** 条被引记录。`);
    if (record.edges.length) sections.push(record.edges.slice(0, 5).map((edge) => referenceLine(edge, names)).join("\n"));
  }
  if (record.coverage.some((item) => item.limited)) sections.push("引用列表为索引覆盖范围内的有界结果。");
  if (record.notices.length) sections.push(record.notices.join(" "));
  return sections.join("\n\n");
}

export async function executeCitationTool(call: ResearchToolCall, options: CitationOptions, context?: ConversationContext): Promise<string> {
  const argument = (key: string) => {
    const value = call.arguments[key];
    if (typeof value !== "string" || !value.trim() || value.length > 500)
      throw new Error("请提供有效的论文标识或检索词。");
    return value.trim();
  };
  if (call.arguments.localOnly !== undefined && typeof call.arguments.localOnly !== "boolean")
    throw new Error("localOnly 应为布尔值。");
  const scope = { ...options, localOnly: call.arguments.localOnly === true };
  let record: CitationRecord;
  if (call.tool === "citation_search") {
    const results = await searchCitationCatalog(argument("query"), scope);
    const shown = results.slice(0, 8);
    const markdown = shown.length ? "### 论文检索结果\n\n" + shown.map((paper) =>
      "- " + (paper.url ? link(paper.title, paper.url) : md(paper.title)) +
      [paper.year, paper.doi ?? paper.arxiv ?? paper.id].filter(Boolean).map((value) => " · " + md(String(value))).join("")
    ).join("\n") + "\n\n发送 `/knowledge 展开 <论文标识>` 可在项目中打开引用图。" : "当前检索范围里没有匹配的论文。";
    return JSON.stringify({ kind: "citation", markdown, papers: shown } satisfies CitationReceipt);
  }
  if (call.tool === "citation_expand") {
    const value = call.arguments.paper === undefined && context?.kind === "paper"
      ? "library:" + context.sourceID : argument("paper");
    record = await buildCitationNetwork(await resolveCitationPaper(value, scope), scope);
  } else if (call.tool === "citation_compare") {
    const view = call.arguments.view ?? "paths";
    if (view !== "compare" && view !== "paths") throw new Error("请选择并排对比或关系路径。");
    const [left, right] = await Promise.all([
      resolveCitationPaper(argument("from"), scope), resolveCitationPaper(argument("to"), scope),
    ]);
    record = await buildCitationComparison(left, right, scope, view);
  } else {
    const id = call.arguments.id === undefined && context?.namespace === CITATION_NAMESPACE ? context.sourceID : argument("id");
    const found = (await listCitationRecords(options.projectID)).find((item) => item.id === id);
    if (!found) throw new Error("当前项目没有这份引用网络。");
    record = found;
  }
  return JSON.stringify({
    kind: "citation", markdown: describeCitationRecord(record), network: { id: record.id, title: record.title },
  } satisfies CitationReceipt);
}
