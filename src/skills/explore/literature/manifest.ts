import type { SkillManifest } from "../../../shared/unified-skills/types";

export const literatureManifest: SkillManifest = {
  id: "literature",
  name: "Literature",
  zhName: "文献检索",
  description:
    "联网检索文献、七源公开学术查阅 (/lookup)、核对 DOI、查找原文片段与追踪引文，支持 WebVPN 访问原站。",
  category: "explore",
  route: "/literature",
  workspace: "literature",
  defaultSubpage: "search",
  icon: "search",
  version: "1.0.0",
  status: "ready",
  commands: ["/literature"],
  hiddenAliases: [
    {
      alias: "/lookup",
      targetSubpage: "lookup",
      note: "Route /lookup directly to Literature -> Paper Lookup (/literature/lookup).",
    },
    {
      alias: "lookup",
      targetSubpage: "lookup",
      note: "Route lookup id/workspace directly to Literature -> Paper Lookup.",
    },
    {
      alias: "paper-lookup",
      targetSubpage: "lookup",
      note: "Redirect legacy paper-lookup workspace to Literature -> Paper Lookup.",
    },
  ],
  children: [
    {
      id: "search",
      label: "Search",
      zhLabel: "联网检索",
      route: "/literature/search",
      icon: "search",
      description: "联网文献检索与 DOI 真实性核验",
    },
    {
      id: "lookup",
      label: "Paper Lookup",
      zhLabel: "论文查阅台",
      route: "/literature/lookup",
      icon: "spark",
      description:
        "七大免密钥公开学术源渐进流式查阅、跨篇原文检索、横向对比与全格式题录净化",
    },
    {
      id: "fulltext",
      label: "Full Text",
      zhLabel: "正文片段",
      route: "/literature/fulltext",
      icon: "document",
      description: "正文片段与核心实验条件检索",
    },
    {
      id: "citations",
      label: "Citations",
      zhLabel: "引文追踪",
      route: "/literature/citations",
      icon: "network",
      description: "参考文献与施引文献双向追踪",
    },
  ],
  capabilities: [
    "web-literature-search",
    "public-7source-paper-lookup",
    "doi-verification",
    "fulltext-snippet-search",
    "citation-graph",
    "webvpn-article-links",
    "ris-export",
    "multi-format-citation-polish",
  ],
  callableBy: ["user", "experiment"],
  quickPrompts: [
    "/literature 检索目标反应的最新高被引文献并核验 DOI",
    "/lookup 用七大公开学术源渐进查阅目标反应最新文献并净化题录",
    "在论文正文中检索关键催化条件、溶剂与产率片段",
    "追踪核心 DOI 文献的参考文献与施引文献网络",
  ],
  inputSchema: {
    type: "object",
    title: "LiteratureQueryInput",
    description: "Structured literature search or DOI verification payload.",
    properties: {
      query: { type: "string", description: "Academic search query or reaction topic." },
      doi: { type: "string", description: "Optional DOI identifier to verify or inspect." },
      limit: { type: "number", description: "Maximum number of papers to retrieve." },
    },
  },
  outputSchema: {
    type: "object",
    title: "LiteratureQueryOutput",
    description: "Structured literature records, verified DOIs, and condition priors.",
    required: ["query", "records"],
    properties: {
      query: { type: "string" },
      records: { type: "array" },
    },
  },
};
