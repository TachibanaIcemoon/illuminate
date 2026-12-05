import { describe, expect, it } from "vitest";
import { analyzeCitationPair, citationIdentifier, mergeCitationGraphs, type CitationEdge, type CitationPaper } from "./citations.js";

const paper = (id: string): CitationPaper => ({ id, title: id, authors: [] });
const edge = (from: string, to: string, source: "Crossref" | "Semantic Scholar" = "Crossref"): CitationEdge => ({
  from, to, evidence: [{ source, url: "https://example.test/" + source + "/" + from }],
});

describe("verified citation paths", () => {
  it("ranks the direct link and distinguishes common references from common citers", () => {
    const graph = mergeCitationGraphs({
      papers: ["a", "b", "reference", "citer"].map(paper),
      edges: [edge("b", "a"), edge("a", "reference"), edge("b", "reference"), edge("citer", "a"), edge("citer", "b")],
    });
    const answer = analyzeCitationPair(graph, "a", "b");
    expect(answer.paths.map((path) => path.kind)).toEqual(["direct", "co-cited", "shared-reference"]);
    expect(answer.paths[0].hops[0]).toMatchObject({ forward: false, edge: { from: "b", to: "a" } });
    expect(answer.commonReferences).toEqual(["reference"]);
    expect(answer.commonCiters).toEqual(["citer"]);
  });

  it("merges evidence without reversing edges or linking unknown works", () => {
    const graph = mergeCitationGraphs({ papers: [paper("a"), paper("b")],
      edges: [edge("a", "b"), edge("a", "b", "Semantic Scholar"), edge("a", "unknown")] });
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0].evidence).toHaveLength(2);
    expect(analyzeCitationPair(graph, "a", "unknown").paths).toEqual([]);
  });

  it("normalizes published DOI and multiple spellings of an arXiv identifier", () => {
    expect(citationIdentifier("https://doi.org/10.1038/NATURE16961")).toEqual({ kind: "doi", value: "10.1038/nature16961" });
    for (const key of ["https://arxiv.org/pdf/1706.03762v3.pdf", "10.48550/arXiv.1706.03762", "arXiv:1706.03762v1"])
      expect(citationIdentifier(key)).toEqual({ kind: "arxiv", value: "1706.03762" });
  });
});
