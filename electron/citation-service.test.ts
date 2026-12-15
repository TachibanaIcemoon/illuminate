import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCitationNeighborhood, searchCitationPapers } from "./citation-service.js";

const root = { DOI: "10.1038/nature16961", title: ["Paper A"], "reference-count": 2,
  reference: [{ DOI: "10.1038/nature14236", "article-title": "Paper B" }, { "article-title": "Missing identifier" }] };
const citingPaper = { paperId: "a".repeat(40), externalIds: { DOI: "10.1038/paper-c" }, title: "Paper C" };
const rootPaper = { paperId: "b".repeat(40), externalIds: { DOI: root.DOI.toUpperCase() }, title: "Paper A" };

describe("public citation metadata", () => {
  it("keeps incoming directions and Crossref references when one of the upstream calls is rate limited", async () => {
    const fetchFixture: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "api.crossref.org") return Response.json({ message: root });
      if (url.pathname.endsWith("/citations")) return Response.json({ data: [{ citingPaper }] });
      if (url.pathname.endsWith("/references")) return new Response(null, { status: 429 });
      return Response.json(rootPaper);
    };
    const graph = await fetchCitationNeighborhood("doi:" + root.DOI, fetchFixture);
    expect(graph).toMatchObject({ root: "doi:" + root.DOI, incoming: true, outgoing: true, limited: true });
    expect(graph.edges).toMatchObject([
      { from: "doi:10.1038/paper-c", to: graph.root, evidence: [{ source: "Semantic Scholar" }] },
      { from: graph.root, to: "doi:10.1038/nature14236", evidence: [{ source: "Crossref" }] },
    ]);
    expect(graph.papers.some((paper) => paper.title === "Missing identifier")).toBe(false);
  });

  it("deduplicates equivalent DOI results and only uses the supported provider URLs", async () => {
    const requested: string[] = [];
    const fetchFixture: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requested.push(url.hostname);
      return Response.json(url.hostname === "api.crossref.org" ? { message: root } : rootPaper);
    };
    expect(await searchCitationPapers("https://doi.org/" + root.DOI, fetchFixture))
      .toMatchObject([{ id: "doi:" + root.DOI, semanticID: "b".repeat(40) }]);
    expect(requested.sort()).toEqual(["api.crossref.org", "api.semanticscholar.org"]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to createDesktopPublicFetch with omit-credentials & no-store when fetchImpl is omitted", async () => {
    const observedCalls: Array<{ href: string; credentials?: RequestCredentials; cache?: RequestCache }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const href = String(input);
      observedCalls.push({
        href,
        credentials: init?.credentials,
        cache: init?.cache,
      });
      const url = new URL(href);
      return Response.json(url.hostname === "api.crossref.org" ? { message: root } : rootPaper);
    });

    const results = await searchCitationPapers("https://doi.org/" + root.DOI);
    expect(results).toMatchObject([{ id: "doi:" + root.DOI, semanticID: "b".repeat(40) }]);
    expect(observedCalls.length).toBe(2);
    expect(observedCalls.every((c) => c.credentials === "omit" && c.cache === "no-store")).toBe(true);
  });
});
