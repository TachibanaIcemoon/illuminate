import { describe, expect, it, vi } from "vitest";
import {
  buildArxivQueryUrl,
  buildDblpQueryUrl,
  buildEuropePmcQueryString,
  buildPubmedEsearchUrl,
  classifyPublicPaperAccess,
  deduplicateAndFusePublicItems,
  extractAsciiScientificTokens,
  normalizeTitleComparisonKey,
  parseArxivAtomXml,
  parseCrossrefWorksPayload,
  parseEuropePmcSearchPayload,
  parseOpenAlexWorksPayload,
  runPublicPaperLookup,
} from "./public-paper-lookup.js";

describe("public-paper-lookup single-source streaming, OA PDF ranking & CJK+formula resilience", () => {
  it("executes single-source arxiv and openalex streaming lookups without extraneous cross-API calls", async () => {
    const arxivUrlsCalled: string[] = [];
    const arxivFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      arxivUrlsCalled.push(url);
      if (url.startsWith("https://export.arxiv.org/api/query")) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
          <feed xmlns="http://www.w3.org/2005/Atom">
            <entry>
              <id>http://arxiv.org/abs/2501.08888v1</id>
              <published>2025-01-15T10:00:00Z</published>
              <title>Bimetallic Au-Pd/TiO2 Catalysts for Selective HMF Oxidation to DFF</title>
              <summary>DFT and kinetic modeling of HMF aerobic oxidation over Au-Pd/TiO2.</summary>
              <author><name>Linlin Zhao</name></author>
            </entry>
          </feed>`,
          { status: 200, headers: { "content-type": "application/atom+xml" } },
        );
      }
      throw new Error(`Unexpected extraneous network request during single-source arxiv lookup: ${url}`);
    });

    const arxivRes = await runPublicPaperLookup(
      { query: "HMF oxidation DFF Au-Pd/TiO2", sources: ["arxiv"] },
      { fetchImpl: arxivFetch },
    );

    expect(arxivUrlsCalled).toHaveLength(1);
    expect(arxivUrlsCalled[0]).toContain("https://export.arxiv.org/api/query");
    expect(arxivRes.sourcesQueried).toEqual(["arxiv"]);
    expect(arxivRes.traces).toHaveLength(1);
    expect(arxivRes.traces[0]).toMatchObject({ source: "arxiv", status: "ok", count: 1 });
    expect(arxivRes.items).toHaveLength(1);
    expect(arxivRes.items[0]).toMatchObject({
      arxivId: "2501.08888v1",
      isOpenAccess: true,
      openAccessPdfUrl: "https://arxiv.org/pdf/2501.08888v1",
    });

    // Single-source OpenAlex lookup with inline source summary_stats makes ONLY 1 works call (zero /sources or EuropePMC calls)
    const openAlexUrlsCalled: string[] = [];
    const openAlexFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      openAlexUrlsCalled.push(url);
      if (url.startsWith("https://api.openalex.org/works")) {
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W4400998877",
              doi: "https://doi.org/10.1021/acscatal.5c00123",
              display_name: "Selective Aerobic Oxidation of HMF to DFF over Au-Pd/TiO2",
              publication_year: 2025,
              cited_by_count: 34,
              authorships: [{ author: { display_name: "M. Zhang" } }],
              primary_location: {
                is_oa: true,
                pdf_url: "https://pubs.acs.org/doi/pdf/10.1021/acscatal.5c00123.pdf",
                source: {
                  id: "https://openalex.org/S2764455111",
                  display_name: "ACS Catalysis",
                  issn_l: "2155-5435",
                  issn: ["2155-5435"],
                  works_count: 18200,
                  cited_by_count: 1120000,
                  is_oa: false,
                  summary_stats: {
                    "2yr_mean_citedness": 11.845,
                    h_index: 318,
                  },
                },
              },
              open_access: { is_oa: true },
            },
          ],
        });
      }
      throw new Error(`Unexpected extraneous network request during single-source openalex lookup: ${url}`);
    });

    const oaRes = await runPublicPaperLookup(
      { query: "HMF DFF Au-Pd/TiO2", sources: ["openalex"] },
      { fetchImpl: openAlexFetch },
    );

    expect(openAlexUrlsCalled).toHaveLength(1);
    expect(openAlexUrlsCalled[0]).toContain("https://api.openalex.org/works");
    expect(oaRes.items).toHaveLength(1);
    expect(oaRes.items[0].openAccessPdfUrl).toBe(
      "https://pubs.acs.org/doi/pdf/10.1021/acscatal.5c00123.pdf",
    );
    expect(oaRes.items[0].venueMetrics).toMatchObject({
      sourceId: "S2764455111",
      issn: "2155-5435",
      displayName: "ACS Catalysis",
      twoYearMeanCitedness: 11.845,
      hIndex: 318,
    });

    // Subsequent single-source Crossref streaming call reuses cached OpenAlex venue metrics at zero network cost!
    const crossrefUrlsCalled: string[] = [];
    const crossrefFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      crossrefUrlsCalled.push(url);
      if (url.startsWith("https://api.crossref.org/works")) {
        return Response.json({
          message: {
            items: [{
              DOI: "10.1021/acscatal.5c00999",
              title: ["Interfacial Charge Transfer in Au-Pd/TiO2 for HMF Oxidation"],
              "container-title": ["ACS Catalysis"],
              ISSN: ["2155-5435"],
              issued: { "date-parts": [[2025]] },
            }],
          },
        });
      }
      throw new Error(`Unexpected cross-API call during single-source crossref lookup: ${url}`);
    });

    const crRes = await runPublicPaperLookup(
      { query: "Au-Pd/TiO2 HMF oxidation", sources: ["crossref"] },
      { fetchImpl: crossrefFetch },
    );

    expect(crossrefUrlsCalled).toHaveLength(1);
    expect(crRes.items).toHaveLength(1);
    expect(crRes.items[0].venueMetrics).toMatchObject({
      sourceId: "S2764455111",
      issn: "2155-5435",
      twoYearMeanCitedness: 11.845,
    });

    // Explicit includeVenueMetrics: true on a non-openalex single-source call triggers /sources enrichment
    const explicitVenueUrls: string[] = [];
    const explicitVenueFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      explicitVenueUrls.push(url);
      if (url.startsWith("https://api.crossref.org/works")) {
        return Response.json({
          message: {
            items: [{
              DOI: "10.1016/j.apcatb.2025.124001",
              title: ["Photothermal CO2RR over Single-Atom Catalysts"],
              "container-title": ["Applied Catalysis B: Environment and Energy"],
              ISSN: ["0926-3373"],
              issued: { "date-parts": [[2025]] },
            }],
          },
        });
      }
      if (url.startsWith("https://api.openalex.org/sources")) {
        return Response.json({
          results: [{
            id: "https://openalex.org/S11223344",
            issn_l: "0926-3373",
            issn: ["0926-3373"],
            display_name: "Applied Catalysis B: Environment and Energy",
            summary_stats: { "2yr_mean_citedness": 20.3, h_index: 340 },
          }],
        });
      }
      return Response.json({});
    });

    const explicitVenueRes = await runPublicPaperLookup(
      { query: "Photothermal CO2RR", sources: ["crossref"], includeVenueMetrics: true },
      { fetchImpl: explicitVenueFetch },
    );
    expect(explicitVenueUrls).toHaveLength(2);
    expect(explicitVenueRes.items[0].venueMetrics?.twoYearMeanCitedness).toBe(20.3);

    // Single-source europepmc fetches JATS fullTextXML snippets, whereas single-source dblp never hits EuropePMC or OpenAlex
    const dblpUrls: string[] = [];
    const dblpFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      dblpUrls.push(url);
      if (url.startsWith("https://dblp.org/search/publ/api")) {
        return Response.json({
          result: {
            hits: {
              hit: [{
                info: {
                  title: "Graph Neural Networks for CO2RR Adsorption Energy Prediction.",
                  authors: { author: ["Kaiwen Chen"] },
                  venue: "ICLR",
                  year: "2025",
                  access: "open",
                  ee: "https://arxiv.org/pdf/2501.09999",
                },
              }],
            },
          },
        });
      }
      throw new Error(`Unexpected extraneous call during single-source dblp lookup: ${url}`);
    });

    const dblpRes = await runPublicPaperLookup(
      { query: "CO2RR graph neural network", sources: ["dblp"] },
      { fetchImpl: dblpFetch },
    );
    expect(dblpUrls).toHaveLength(1);
    expect(dblpRes.items).toHaveLength(1);
  });

  it("ranks direct https OA PDF URLs in OpenAlex and Crossref and derives arXiv PDF URLs without false closed-OA flags", () => {
    const oaItems = parseOpenAlexWorksPayload({
      results: [
        {
          id: "https://openalex.org/W101",
          doi: "https://doi.org/10.1038/s41467-025-00101-x",
          display_name: "Direct Best OA Location PDF Extraction",
          publication_year: 2025,
          best_oa_location: { is_oa: true, pdf_url: "https://www.nature.com/articles/s41467-025-00101-x.pdf" },
        },
        {
          id: "https://openalex.org/W102",
          doi: "https://doi.org/10.3390/catal15010022",
          display_name: "Locations Array HTTPS PDF Fallback",
          publication_year: 2025,
          primary_location: { is_oa: true, pdf_url: "http://insecure.publisher.example/catal15010022.pdf" },
          locations: [
            { is_oa: false, pdf_url: null },
            { is_oa: true, pdf_url: "https://www.mdpi.com/2073-4344/15/1/22/pdf" },
          ],
        },
        {
          id: "https://openalex.org/W103",
          doi: "https://doi.org/10.48550/arXiv.2411.05432",
          display_name: "Derived ArXiv Direct PDF From Canonical DOI",
          publication_year: 2024,
          open_access: { is_oa: false },
        },
        {
          id: "https://openalex.org/W104",
          doi: "https://doi.org/10.1021/jacs.4c10000",
          display_name: "Journal Paper With Green OA ArXiv Preprint Location",
          publication_year: 2024,
          open_access: { is_oa: false },
          locations: [{ is_oa: true, landing_page_url: "https://arxiv.org/abs/2408.01234v2" }],
        },
      ],
    });

    expect(oaItems).toHaveLength(4);
    expect(oaItems[0]).toMatchObject({
      isOpenAccess: true,
      openAccessPdfUrl: "https://www.nature.com/articles/s41467-025-00101-x.pdf",
    });
    expect(oaItems[1]).toMatchObject({
      isOpenAccess: true,
      openAccessPdfUrl: "https://www.mdpi.com/2073-4344/15/1/22/pdf",
    });
    expect(oaItems[2]).toMatchObject({
      arxivId: "2411.05432",
      isOpenAccess: true,
      openAccessPdfUrl: "https://arxiv.org/pdf/2411.05432.pdf",
    });
    expect(oaItems[3]).toMatchObject({
      arxivId: "2408.01234v2",
      isOpenAccess: true,
      openAccessPdfUrl: "https://arxiv.org/pdf/2408.01234v2.pdf",
    });

    // Crossref link ranking & closed paywall TDM guard
    const crItems = parseCrossrefWorksPayload({
      message: {
        items: [
          // 1. Open Creative Commons license: skips text/xml link and picks .pdf link even when content-type is unspecified
          {
            DOI: "10.1039/d5cy00001a",
            title: ["CC-BY Open Catalysis Paper With XML and PDF Links"],
            license: [{ URL: "https://creativecommons.org/licenses/by/4.0/" }],
            link: [
              {
                URL: "https://pubs.rsc.org/en/content/articleesxml/2025/cy/d5cy00001a",
                "content-type": "text/xml",
                "intended-application": "text-mining",
              },
              {
                URL: "https://pubs.rsc.org/en/content/articlepdf/2025/cy/d5cy00001a.pdf",
                "content-type": "unspecified",
                "intended-application": "similarity-checking",
              },
            ],
          },
          // 2. Closed paywalled article with proprietary TDM license + similarity-checking PDF link -> NOT marked OA!
          {
            DOI: "10.1016/j.jcat.2025.115999",
            title: ["Closed Paywalled Catalyst Study With Proprietary TDM Link"],
            license: [{ URL: "https://www.elsevier.com/tdm/userlicense/1.0/" }],
            link: [
              {
                URL: "https://api.elsevier.com/content/article/PII:S002195172500001X?httpAccept=application/pdf",
                "content-type": "application/pdf",
                "intended-application": "text-mining",
              },
              {
                URL: "https://www.sciencedirect.com/science/article/pii/S002195172500001X/pdfft.pdf",
                "content-type": "application/pdf",
                "intended-application": "similarity-checking",
              },
            ],
          },
          // 3. Unlicensed commercial publisher similarity-checking crawler link -> NOT falsely marked OA
          {
            DOI: "10.1002/anie.202500111",
            title: ["Paywalled Wiley Article With Crawler-Only Similarity Check Link"],
            link: [
              {
                URL: "https://onlinelibrary.wiley.com/doi/pdf/10.1002/anie.202500111",
                "content-type": "unspecified",
                "intended-application": "similarity-checking",
              },
            ],
          },
        ],
      },
    });

    expect(crItems).toHaveLength(3);
    expect(crItems[0]).toMatchObject({
      isOpenAccess: true,
      openAccessPdfUrl: "https://pubs.rsc.org/en/content/articlepdf/2025/cy/d5cy00001a.pdf",
    });
    expect(crItems[1].isOpenAccess).toBe(false);
    expect(crItems[1].openAccessPdfUrl).toBeUndefined();
    expect(crItems[2].isOpenAccess).toBe(false);
    expect(crItems[2].openAccessPdfUrl).toBeUndefined();
  });

  it("extracts high-signal ASCII chemical formulas (HMF, DFF, Au-Pd/TiO2, CO2RR) from mixed CJK queries when hasEnglishSibling is false", async () => {
    const mixedSpaced = "查阅 HMF 选择性氧化制备 DFF 的 Au-Pd/TiO2 催化剂";
    expect(extractAsciiScientificTokens(mixedSpaced)).toEqual(["HMF", "DFF", "Au-Pd/TiO2"]);

    const mixedGlued = "电催化CO₂RR在Cu-N4与ZnIn₂S₄/CuCo₂O₄催化剂上制备C2+产物";
    expect(extractAsciiScientificTokens(mixedGlued)).toEqual(["CO2RR", "Cu-N4", "ZnIn2S4/CuCo2O4", "C2+"]);
    expect(extractAsciiScientificTokens("查阅 2025 年钙钛矿太阳能电池界面钝化进展")).toEqual([]);

    const arxivUrl = buildArxivQueryUrl(mixedSpaced, undefined, 8, { hasEnglishSibling: false });
    expect(arxivUrl).toBeDefined();
    const decodedArxiv = decodeURIComponent(arxivUrl!);
    expect(decodedArxiv).toContain('all:HMF AND all:DFF AND all:"Au-Pd/TiO2"');
    expect(decodedArxiv).not.toMatch(/[\u4e00-\u9fff]/u);

    const dblpUrl = buildDblpQueryUrl(mixedSpaced, undefined, 8, { hasEnglishSibling: false });
    expect(dblpUrl).toBeDefined();
    const decodedDblp = decodeURIComponent(dblpUrl!);
    expect(decodedDblp).toContain("q=HMF DFF Au-Pd/TiO2");
    expect(decodedDblp).not.toMatch(/[\u4e00-\u9fff]/u);

    const pubmedUrl = buildPubmedEsearchUrl(mixedSpaced, { perQueryLimit: 8, hasEnglishSibling: false });
    expect(pubmedUrl).toBeDefined();
    expect(new URL(pubmedUrl!).searchParams.get("term")).toBe("HMF DFF Au-Pd/TiO2");
    expect(buildEuropePmcQueryString(mixedSpaced, undefined, false)).toBe("HMF DFF Au-Pd/TiO2");

    const co2rrArxiv = buildArxivQueryUrl("综述 CO2RR 电催化 Cu-N4 单原子", undefined, 6);
    expect(decodeURIComponent(co2rrArxiv!)).toContain("all:CO2RR AND all:Cu-N4");

    const seenRequests: string[] = [];
    const mixedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenRequests.push(url);
      if (url.startsWith("https://export.arxiv.org/api/query")) {
        return new Response(
          `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>
            <id>http://arxiv.org/abs/2502.01111v1</id><published>2025-02-01T00:00:00Z</published>
            <title>Selective Oxidation of HMF to DFF over Au-Pd/TiO2 Nanocatalysts</title>
            <summary>High DFF selectivity achieved via bimetallic Au-Pd/TiO2 synergy.</summary>
            <author><name>H. Wang</name></author>
          </entry></feed>`,
          { status: 200 },
        );
      }
      if (url.startsWith("https://dblp.org/search/publ/api")) return Response.json({ result: { hits: { hit: [] } } });
      if (url.includes("/esearch.fcgi")) return Response.json({ esearchresult: { idlist: [] } });
      return Response.json({});
    });

    const mixedRes = await runPublicPaperLookup(
      {
        query: "查阅HMF选择性氧化制备DFF的Au-Pd/TiO2催化剂",
        sources: ["arxiv", "dblp", "pubmed"],
        includeFullTextSnippets: false,
        includeVenueMetrics: false,
      },
      { fetchImpl: mixedFetch },
    );

    expect(seenRequests).toHaveLength(3);
    for (const reqUrl of seenRequests) {
      expect(decodeURIComponent(reqUrl)).not.toMatch(/[\u4e00-\u9fff]/u);
    }
    expect(mixedRes.items).toHaveLength(1);
    expect(mixedRes.items[0].relevanceScore).toBeGreaterThan(10);
  });

  it("reports timeout and HTTP 429 rate_limited source traces gracefully without throwing", async () => {
    const faultFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://export.arxiv.org/")) {
        const timeoutErr = new Error("The operation was aborted due to timeout");
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      if (url.startsWith("https://api.crossref.org/")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (url.includes("/esearch.fcgi")) {
        return new Response("NCBI Rate Limit Exceeded", { status: 429 });
      }
      if (url.startsWith("https://dblp.org/")) {
        return new Response("Service Temporarily Unavailable", { status: 503 });
      }
      return new Response("Internal Server Error", { status: 500 });
    });

    const singleTimeout = await runPublicPaperLookup(
      { query: "CO2RR electrocatalysis Cu", sources: ["arxiv"] },
      { fetchImpl: faultFetch },
    );
    expect(singleTimeout.items).toEqual([]);
    expect(singleTimeout.traces).toHaveLength(1);
    expect(singleTimeout.traces[0]).toMatchObject({
      source: "arxiv",
      status: "timeout",
      count: 0,
      message: "请求超时",
    });

    const singleRateLimit = await runPublicPaperLookup(
      { query: "CO2RR electrocatalysis Cu", sources: ["crossref"] },
      { fetchImpl: faultFetch },
    );
    expect(singleRateLimit.items).toEqual([]);
    expect(singleRateLimit.traces).toHaveLength(1);
    expect(singleRateLimit.traces[0]).toMatchObject({
      source: "crossref",
      status: "rate_limited",
      count: 0,
    });

    // Multi-source mixed failures (timeout + 429 + 503 + 500) never reject
    const multiFault = await runPublicPaperLookup(
      {
        query: "HMF oxidation Au-Pd/TiO2",
        sources: ["arxiv", "crossref", "pubmed", "dblp", "openalex"],
        includeFullTextSnippets: false,
        includeVenueMetrics: false,
      },
      { fetchImpl: faultFetch },
    );
    expect(multiFault.items).toEqual([]);
    const statusBySource = new Map(multiFault.traces.map((t) => [t.source, t.status]));
    expect(statusBySource.get("arxiv")).toBe("timeout");
    expect(statusBySource.get("crossref")).toBe("rate_limited");
    expect(statusBySource.get("pubmed")).toBe("rate_limited");
    expect(statusBySource.get("dblp")).toBe("rate_limited");
    expect(statusBySource.get("openalex")).toBe("error");
  });

  it("folds Unicode chemical subscripts/superscripts (TiO₂ vs TiO2) and inline LaTeX scripts cleanly for cross-source deduplication", () => {
    const asciiKey = normalizeTitleComparisonKey(
      "Au-Pd/TiO2 Photocatalyst for 13C-Labeled CO2 Reduction over Cu2+ Sites",
    );
    expect(
      normalizeTitleComparisonKey("Au-Pd/TiO₂ Photocatalyst for ¹³C-Labeled CO₂ Reduction over Cu²⁺ Sites"),
    ).toBe(asciiKey);
    expect(
      normalizeTitleComparisonKey("Au-Pd/TiO$_2$ Photocatalyst for $^{13}$C-Labeled CO$_{2}$ Reduction over Cu$^{2+}$ Sites"),
    ).toBe(asciiKey);

    const epmcItems = parseEuropePmcSearchPayload({
      resultList: {
        result: [{
          id: "epmc-tio2-1",
          title: "Au-Pd/TiO₂ Photocatalyst for Selective HMF Oxidation to DFF.",
          authorString: "Zhao LL, Wang H",
          pubYear: "2025",
          journalTitle: "ACS Catalysis",
          isOpenAccess: "N",
        }],
      },
    });
    const crossrefItems = parseCrossrefWorksPayload({
      message: {
        items: [{
          DOI: "10.1021/acscatal.5c00777",
          title: ["Au-Pd/TiO2 Photocatalyst for Selective HMF Oxidation to DFF"],
          author: [{ given: "Linlin", family: "Zhao" }, { given: "Hao", family: "Wang" }],
          "container-title": ["ACS Catalysis"],
          issued: { "date-parts": [[2025]] },
          volume: "15",
          page: "3300-3312",
        }],
      },
    });

    const fused = deduplicateAndFusePublicItems([...epmcItems, ...crossrefItems]);
    expect(fused).toHaveLength(1);
    expect(fused[0]).toMatchObject({
      doi: "10.1021/acscatal.5c00777",
      title: "Au-Pd/TiO₂ Photocatalyst for Selective HMF Oxidation to DFF",
      matchedSources: ["europepmc", "crossref"],
      isOpenAccess: false,
      accessTier: "subscription_restricted",
    });
    expect(fused[0].sourceContributions?.crossref).toContain("DOI 权威题录");
  });

  it("fuses cross-year 2024 arXiv preprint and 2025 ACS Catalysis publication into one item while preserving green-OA arXiv PDF", () => {
    const rawArxiv = parseArxivAtomXml(
      `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>
        <id>http://arxiv.org/abs/2411.08888v2</id><published>2024-11-18T10:00:00Z</published>
        <title>Bimetallic Au-Pd/TiO2 Photocatalyst for Selective HMF Oxidation to DFF</title>
        <summary>Preprint demonstrating bimetallic Au-Pd/TiO2 photocatalysis for HMF oxidation.</summary>
        <author><name>Linlin Zhao</name></author><author><name>Hao Wang</name></author>
      </entry></feed>`,
      "Au-Pd/TiO2 HMF",
    );
    const rawCrossref = parseCrossrefWorksPayload(
      {
        message: {
          items: [
            {
              DOI: "10.1021/acscatal.5c00123",
              title: ["Bimetallic Au-Pd/TiO₂ Photocatalyst for Selective HMF Oxidation to DFF"],
              author: [
                { given: "Linlin", family: "Zhao" },
                { given: "Hao", family: "Wang" },
                { given: "Mei", family: "Wu" },
              ],
              "container-title": ["ACS Catalysis"],
              ISSN: ["2155-5435"],
              issued: { "date-parts": [[2025, 2, 10]] },
              volume: "15",
              issue: "4",
              page: "2100-2112",
              "is-referenced-by-count": 29,
            },
          ],
        },
      },
      "Au-Pd/TiO2 HMF",
    );

    for (const orderedPair of [[...rawArxiv, ...rawCrossref], [...rawCrossref, ...rawArxiv]]) {
      const fused = deduplicateAndFusePublicItems(orderedPair);
      expect(fused).toHaveLength(1);
      expect(fused[0]).toMatchObject({
        doi: "10.1021/acscatal.5c00123",
        journal: "ACS Catalysis",
        year: 2025,
        volume: "15",
        issue: "4",
        pages: "2100-2112",
        arxivId: "2411.08888v2",
        openAccessPdfUrl: "https://arxiv.org/pdf/2411.08888v2",
        isOpenAccess: true,
        accessTier: "oa_direct_pdf",
        oaChannelLabel: "arXiv 绿色 OA PDF",
      });
      expect(fused[0].isPreprint).toBeUndefined();
      expect(fused[0].matchedSources).toEqual(expect.arrayContaining(["arxiv", "crossref"]));
      expect(fused[0].sourceContributions?.arxiv).toContain("arXiv 开放 PDF");
      expect(fused[0].sourceContributions?.crossref).toContain("卷期页码");
    }

    // ChemRxiv preprint (10.26434/chemrxiv-*) also upgrades cleanly to formal ACS Catalysis DOI
    const rawChemRxiv = parseCrossrefWorksPayload({
      message: {
        items: [{
          DOI: "10.26434/chemrxiv-2024-hmfdff",
          type: "posted-content",
          title: ["Bimetallic Au-Pd/TiO2 Photocatalyst for Selective HMF Oxidation to DFF"],
          author: [{ given: "Linlin", family: "Zhao" }],
          "container-title": ["ChemRxiv"],
          issued: { "date-parts": [[2024]] },
        }],
      },
    });
    expect(deduplicateAndFusePublicItems([...rawChemRxiv, ...rawCrossref])[0]?.doi).toBe(
      "10.1021/acscatal.5c00123",
    );

    // Negative guards: incompatible first-author surname or |Δyear| > 2 must NOT falsely merge
    const makeJournalVariant = (doi: string, family: string, year: number) =>
      parseCrossrefWorksPayload({
        message: {
          items: [
            {
              DOI: doi,
              title: ["Bimetallic Au-Pd/TiO2 Photocatalyst for Selective HMF Oxidation to DFF"],
              author: [{ given: "Alex", family }],
              "container-title": ["ACS Catalysis"],
              issued: { "date-parts": [[year]] },
            },
          ],
        },
      });
    expect(
      deduplicateAndFusePublicItems([...rawArxiv, ...makeJournalVariant("10.1021/acscatal.5c00998", "Miller", 2025)]),
    ).toHaveLength(2);
    expect(
      deduplicateAndFusePublicItems([...rawArxiv, ...makeJournalVariant("10.1021/acscatal.1c00111", "Zhao", 2020)]),
    ).toHaveLength(2);
  });

  it("classifies embargoed non-OA Europe PMC pmcid hits and paywalled papers as subscription_restricted truthfully", async () => {
    const embargoedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/europepmc/webservices/rest/search")) {
        return Response.json({
          resultList: {
            result: [{
              id: "40011223",
              pmid: "40011223",
              pmcid: "PMC11998877",
              doi: "10.1016/j.jcat.2025.116001",
              title: "Embargoed Bimetallic Catalyst Mechanism in Journal of Catalysis",
              authorString: "Chen K, Rossi E",
              journalTitle: "Journal of Catalysis",
              pubYear: "2025",
              isOpenAccess: "N",
              fullTextUrlList: {
                fullTextUrl: [{
                  availability: "Subscription required",
                  availabilityCode: "S",
                  documentStyle: "pdf",
                  url: "https://www.sciencedirect.com/science/article/pii/S002195172500111X/pdfft",
                }],
              },
            }],
          },
        });
      }
      if (url.startsWith("https://api.crossref.org/works")) {
        return Response.json({
          message: {
            items: [{
              DOI: "10.1016/j.jcat.2025.116001",
              title: ["Embargoed Bimetallic Catalyst Mechanism in Journal of Catalysis"],
              author: [{ given: "Kaiwen", family: "Chen" }],
              "container-title": ["Journal of Catalysis"],
              issued: { "date-parts": [[2025]] },
              volume: "442",
              page: "116001",
            }],
          },
        });
      }
      return Response.json({});
    });

    const lookupRes = await runPublicPaperLookup(
      {
        query: "Embargoed Bimetallic Catalyst Mechanism",
        sources: ["europepmc", "crossref"],
        includeFullTextSnippets: false,
        includeVenueMetrics: false,
      },
      { fetchImpl: embargoedFetch },
    );

    expect(lookupRes.items).toHaveLength(1);
    expect(lookupRes.openAccessCount).toBe(0);
    expect(lookupRes.items[0]).toMatchObject({
      doi: "10.1016/j.jcat.2025.116001",
      pmcid: "PMC11998877",
      isOpenAccess: false,
      accessTier: "subscription_restricted",
    });
    expect(lookupRes.items[0].openAccessPdfUrl).toBeUndefined();
    expect(lookupRes.items[0].oaChannelLabel).toBeUndefined();
    expect(classifyPublicPaperAccess({ ...lookupRes.items[0], localPreviewPaperId: "local-1" })).toEqual({
      accessTier: "local_ready",
      oaChannelLabel: "本地已入库 PDF",
    });
    expect(classifyPublicPaperAccess({ ...lookupRes.items[0], isOpenAccess: true })).toEqual({
      accessTier: "oa_landing_or_xml",
      oaChannelLabel: "公开开放获取",
    });
  });
});
