import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryStore } from "./library-store.js";
import { LiteratureStore } from "./literature-store.js";
import { PaperSearchAdapter } from "./paper-search-adapter.js";
import {
  PUBLIC_LOOKUP_USER_AGENT,
  buildArxivQueryUrl,
  buildDblpQueryUrl,
  buildEuropePmcQueryString,
  buildPubmedEsearchUrl,
  computeBibliographyTitleSimilarity,
  decodeXmlAndHtmlEntities,
  deduplicateAndFusePublicItems,
  extractEuropePmcJatsSnippets,
  fetchPublicPaperPdf,
  normalizeTitleComparisonKey,
  parseArxivAtomXml,
  parseCrossrefWorksPayload,
  parseDblpSearchPayload,
  parseEuropePmcSearchPayload,
  parseOpenAlexWorksPayload,
  parsePubmedEfetchXml,
  parseSemanticScholarSearchPayload,
  reconstructOpenAlexAbstract,
  runPublicBibliographyVerification,
  runPublicPaperLookup,
  runPublicPaperSnowball,
  stripJatsAndHtmlMarkup,
} from "./public-paper-lookup.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const base = await realpath(tmpdir());
  const dir = await mkdtemp(join(base, "illuminate-public-lookup-"));
  tempDirs.push(dir);
  return dir;
}

async function buildRealPdfBytes(title: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText(title, { x: 48, y: 760, size: 15, font });
  page.drawText("Selective oxidation of HMF to DFF over Ru single-atom catalyst.", {
    x: 48,
    y: 730,
    size: 11,
    font,
  });
  return Buffer.from(await doc.save());
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("public-paper-lookup zero-key academic API parsers and fusion engine", () => {
  it("reconstructs OpenAlex inverted abstracts and parses bibliographic + OA metadata", () => {
    const reconstructed = reconstructOpenAlexAbstract({
      Selective: [0],
      aerobic: [1],
      oxidation: [2],
      of: [3],
      HMF: [4],
      to: [5],
      DFF: [6],
      achieves: [7],
      "98%": [8],
      "yield.": [9],
    });
    expect(reconstructed).toBe(
      "Selective aerobic oxidation of HMF to DFF achieves 98% yield.",
    );

    const parsed = parseOpenAlexWorksPayload(
      {
        results: [
          {
            id: "https://openalex.org/W4390011223",
            doi: "https://doi.org/10.1038/s41467-024-54457-x",
            display_name: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
            publication_year: 2024,
            cited_by_count: 142,
            ids: {
              openalex: "https://openalex.org/W4390011223",
              pmcid: "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11585555",
              pmid: "https://pubmed.ncbi.nlm.nih.gov/39578459",
            },
            authorships: [
              { author: { display_name: "Y. Ruan" } },
              { author: { display_name: "C. Lu" } },
            ],
            primary_location: {
              source: { display_name: "Nature Communications" },
            },
            biblio: {
              volume: "15",
              issue: "1",
              first_page: "10211",
              last_page: "10224",
            },
            open_access: {
              is_oa: true,
              oa_url: "https://www.nature.com/articles/s41467-024-54457-x.pdf",
            },
            best_oa_location: {
              is_oa: true,
              pdf_url: "https://www.nature.com/articles/s41467-024-54457-x.pdf",
            },
            abstract_inverted_index: {
              Ru: [0],
              single: [1],
              atoms: [2],
              catalyze: [3],
              HMF: [4],
              "oxidation.": [5],
            },
          },
        ],
      },
      "HMF oxidation DFF",
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      doi: "10.1038/s41467-024-54457-x",
      pmcid: "PMC11585555",
      pmid: "39578459",
      title: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
      authors: ["Y. Ruan", "C. Lu"],
      year: 2024,
      journal: "Nature Communications",
      volume: "15",
      issue: "1",
      pages: "10211-10224",
      citationCount: 142,
      isOpenAccess: true,
      openAccessPdfUrl: "https://www.nature.com/articles/s41467-024-54457-x.pdf",
      abstract: "Ru single atoms catalyze HMF oxidation.",
      matchedSources: ["openalex"],
    });
  });

  it("strips JATS/HTML markup in Crossref abstracts and extracts PDF links and bibliographic fields", () => {
    const cleaned = stripJatsAndHtmlMarkup(
      "<jats:title>Abstract</jats:title><jats:p>We report selective HMF &amp; furfural oxidation at 110&#x00B0;C with &gt;96% DFF selectivity.</jats:p>",
    );
    expect(cleaned).toBe(
      "We report selective HMF & furfural oxidation at 110°C with >96% DFF selectivity.",
    );

    const parsed = parseCrossrefWorksPayload(
      {
        message: {
          items: [
            {
              DOI: "10.1021/acscatal.4c01234",
              title: ["Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran"],
              author: [
                { given: "Ming", family: "Zhang" },
                { given: "Elena", family: "Rossi" },
              ],
              "container-title": ["ACS Catalysis"],
              issued: { "date-parts": [[2024, 6, 15]] },
              volume: "14",
              issue: "12",
              page: "8890-8902",
              "is-referenced-by-count": 57,
              abstract:
                "<jats:title>Abstract</jats:title><jats:p>Bimetallic Mn-Co oxides enable selective DFF formation without over-oxidation to FDCA.</jats:p>",
              link: [
                {
                  URL: "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c01234",
                  "content-type": "application/pdf",
                },
              ],
            },
          ],
        },
      },
      "HMF to DFF catalyst",
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      doi: "10.1021/acscatal.4c01234",
      title: "Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran",
      authors: ["Ming Zhang", "Elena Rossi"],
      journal: "ACS Catalysis",
      year: 2024,
      volume: "14",
      issue: "12",
      pages: "8890-8902",
      citationCount: 57,
      openAccessPdfUrl: "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c01234",
      abstract:
        "Bimetallic Mn-Co oxides enable selective DFF formation without over-oxidation to FDCA.",
    });
  });

  it("parses Europe PMC search hits and deterministically extracts JATS fullTextXML body <sec> snippets", () => {
    const searchItems = parseEuropePmcSearchPayload(
      {
        resultList: {
          result: [
            {
              id: "39578459",
              pmid: "39578459",
              pmcid: "PMC11585555",
              doi: "10.1038/s41467-024-54457-x",
              title: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts.",
              authorList: {
                author: [{ fullName: "Yuan Ruan" }, { fullName: "Chen Lu" }],
              },
              journalInfo: {
                volume: "15",
                issue: "1",
                journal: { title: "Nature Communications" },
              },
              pubYear: "2024",
              pageInfo: "10211-10224",
              citedByCount: 150,
              isOpenAccess: "Y",
              abstractText: "Open-access catalytic study of HMF oxidation.",
              fullTextUrlList: {
                fullTextUrl: [
                  {
                    availability: "Open access",
                    availabilityCode: "OA",
                    documentStyle: "pdf",
                    url: "https://europepmc.org/articles/PMC11585555?pdf=render",
                  },
                ],
              },
            },
          ],
        },
      },
      "HMF DFF Ru catalyst",
    );

    expect(searchItems).toHaveLength(1);
    expect(searchItems[0].pmcid).toBe("PMC11585555");
    expect(searchItems[0].isOpenAccess).toBe(true);
    expect(searchItems[0].openAccessPdfUrl).toBe(
      "https://europepmc.org/articles/PMC11585555?pdf=render",
    );

    const jatsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <article>
        <front><article-meta><abstract><p>Front abstract ignored for body extraction.</p></abstract></article-meta></front>
        <body>
          <sec id="s1">
            <title>Introduction</title>
            <p>Biomass valorization converts renewable carbohydrates into platform furanics for sustainable polymers.</p>
          </sec>
          <sec id="s2" sec-type="methods">
            <title>Experimental Section</title>
            <sec id="s2-1">
              <title>Catalyst Preparation and HMF Oxidation</title>
              <p>Typically, 1.0 mmol of HMF and 50 mg of Ru/CeO2 catalyst were dispersed in 10 mL of toluene under 0.5 MPa O2 at 110 °C for 4 h [<xref ref-type="bibr" rid="CR12">12</xref>].</p>
            </sec>
          </sec>
          <sec id="s3" sec-type="results">
            <title>Results and Discussion</title>
            <p>The Ru1/CeO2 single-atom catalyst delivered 97.4% HMF conversion and 95.8% DFF selectivity without detectable ring-opening byproducts.</p>
            <fig id="f1"><caption><p>Figure caption that should never be extracted as a body snippet.</p></caption></fig>
          </sec>
          <sec id="s4">
            <title>Competing Interests</title>
            <p>The authors declare no competing financial or non-financial interests in this work.</p>
          </sec>
        </body>
      </article>`;

    const snippets = extractEuropePmcJatsSnippets(
      jatsXml,
      "HMF oxidation DFF Ru/CeO2 catalyst",
      3,
    );
    expect(snippets.length).toBeGreaterThanOrEqual(2);
    expect(snippets.length).toBeLessThanOrEqual(3);
    expect(snippets.every((s) => s.source === "europepmc-xml")).toBe(true);
    expect(
      snippets.some(
        (s) =>
          s.section.includes("Experimental Section") &&
          s.text.includes("1.0 mmol of HMF") &&
          !s.text.includes("[12]"),
      ),
    ).toBe(true);
    expect(
      snippets.some(
        (s) =>
          s.section.includes("Results and Discussion") &&
          s.text.includes("95.8% DFF selectivity"),
      ),
    ).toBe(true);
    expect(snippets.some((s) => s.text.includes("Figure caption"))).toBe(false);
    expect(snippets.some((s) => s.section.includes("Competing Interests"))).toBe(false);
  });

  it("parses arXiv Atom XML entries with canonical arXiv DOI, preprint flags, and optional journal DOI", () => {
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
        <entry>
          <id>http://arxiv.org/abs/2405.12345v2</id>
          <published>2024-05-20T14:22:05Z</published>
          <title>Machine-Learned Interatomic Potentials for Furfural &amp; HMF Surface Catalysis</title>
          <summary>Active learning equivariant neural potentials reveal the O-H vs C-H activation barrier on Ru(0001).</summary>
          <author><name>Kaiwen Chen</name></author>
          <author><name>Sophia Patel</name></author>
        </entry>
        <entry>
          <id>http://arxiv.org/abs/2311.00999v1</id>
          <published>2023-11-02T09:00:00Z</published>
          <title>Published Preprint Example</title>
          <summary>Benchmark dataset for heterogeneous catalysis.</summary>
          <author><name>Alex Kim</name></author>
          <arxiv:doi>10.1021/jacs.3c11223</arxiv:doi>
          <arxiv:journal_ref>J. Am. Chem. Soc. 2024, 146, 1200-1212</arxiv:journal_ref>
        </entry>
      </feed>`;

    const items = parseArxivAtomXml(atomXml, "HMF catalysis neural potential");
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      arxivId: "2405.12345v2",
      doi: "10.48550/arxiv.2405.12345",
      title: "Machine-Learned Interatomic Potentials for Furfural & HMF Surface Catalysis",
      authors: ["Kaiwen Chen", "Sophia Patel"],
      year: 2024,
      isOpenAccess: true,
      isPreprint: true,
      openAccessPdfUrl: "https://arxiv.org/pdf/2405.12345v2",
    });
    expect(items[1]).toMatchObject({
      arxivId: "2311.00999v1",
      doi: "10.1021/jacs.3c11223",
      journal: "J. Am. Chem. Soc. 2024, 146, 1200-1212",
      openAccessPdfUrl: "https://arxiv.org/pdf/2311.00999v1",
    });

    // Verifies Lucene AND clause formatting (preventing arXiv's default space-is-OR noise) & pure-CJK skip
    const andUrl = buildArxivQueryUrl(
      "HMF DFF selective oxidation catalyst reaction mechanism",
      undefined,
      8,
    );
    expect(andUrl).toBeDefined();
    expect(decodeURIComponent(andUrl!)).toContain("all:HMF AND all:DFF AND all:oxidation AND all:catalyst");
    expect(buildArxivQueryUrl("查阅钙钛矿太阳能电池界面钝化", undefined, 8)).toBeUndefined();
    expect(buildArxivQueryUrl("10.48550/arxiv.2405.12345v2", "10.48550/arxiv.2405.12345v2", 8)).toBe(
      "https://export.arxiv.org/api/query?id_list=2405.12345v2",
    );

    // Verifies Europe PMC DOI formatting, CJK sibling deduplication, and 6-term cap
    expect(buildEuropePmcQueryString("10.1038/s41467-024-54457-x", "10.1038/s41467-024-54457-x", true)).toBe(
      'DOI:"10.1038/s41467-024-54457-x"',
    );
    expect(
      buildEuropePmcQueryString("查阅 HMF 选择性氧化制备 DFF 的催化剂体系", undefined, true),
    ).toBeUndefined();
    expect(
      buildEuropePmcQueryString(
        "HMF DFF selective oxidation catalyst selectivity yield mechanism experimental",
        undefined,
        true,
      ),
    ).toBe("HMF DFF selective oxidation catalyst selectivity");
  });

  it("fuses multi-source hits by normalized DOI and secondary NFKC title while degrading gracefully on Semantic Scholar HTTP 429", async () => {
    const s2Items = parseSemanticScholarSearchPayload(
      {
        data: [
          {
            paperId: "s2-no-doi-item",
            title: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
            year: 2024,
            venue: "Nature Communications",
            citationCount: 168,
            isOpenAccess: true,
            authors: [{ name: "Yuan Ruan" }, { name: "Chen Lu" }, { name: "N. Xu" }],
            abstract:
              "Extended abstract from Semantic Scholar explaining the Ru-O-Ce interfacial mars-van-krevelen redox cycle for HMF-to-DFF conversion.",
            externalIds: {},
          },
        ],
      },
      "HMF oxidation",
    );
    expect(s2Items).toHaveLength(1);

    // Direct unit check of DOI + NFKC title secondary-key fusion
    const fusedDirect = deduplicateAndFusePublicItems([
      ...parseOpenAlexWorksPayload(
        {
          results: [
            {
              id: "https://openalex.org/W1",
              doi: "https://doi.org/10.1038/S41467-024-54457-X",
              display_name: "Selective oxidation of HMF to DFF over Ru/CeO2 catalysts",
              publication_year: 2024,
              cited_by_count: 142,
              ids: { pmcid: "PMC11585555" },
              authorships: [{ author: { display_name: "Y. Ruan" } }],
              open_access: { is_oa: true },
              abstract_inverted_index: { Short: [0], abstract: [1] },
            },
          ],
        },
        "q1",
      ),
      ...s2Items,
    ]);

    expect(fusedDirect).toHaveLength(1);
    expect(fusedDirect[0].doi).toBe("10.1038/S41467-024-54457-X");
    expect(fusedDirect[0].matchedSources).toEqual(["openalex", "semanticscholar"]);
    expect(fusedDirect[0].citationCount).toBe(168);
    expect(fusedDirect[0].authors).toEqual(["Yuan Ruan", "Chen Lu", "N. Xu"]);
    expect(fusedDirect[0].abstract).toContain("mars-van-krevelen");

    // End-to-end concurrent `runPublicPaperLookup` with Semantic Scholar returning HTTP 429
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(init?.credentials).toBe("omit");
      const headers = new Headers(init?.headers);
      expect(headers.get("user-agent")).toBe(PUBLIC_LOOKUP_USER_AGENT);

      if (url.startsWith("https://api.openalex.org/works")) {
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W4390011223",
              doi: "https://doi.org/10.1038/s41467-024-54457-x",
              display_name: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
              publication_year: 2024,
              cited_by_count: 140,
              ids: { pmcid: "PMC11585555" },
              authorships: [{ author: { display_name: "Yuan Ruan" } }],
              primary_location: { source: { display_name: "Nature Communications" } },
              open_access: { is_oa: true },
              abstract_inverted_index: { Selective: [0], HMF: [1], oxidation: [2] },
            },
          ],
        });
      }

      if (url.startsWith("https://api.crossref.org/works")) {
        return Response.json({
          message: {
            items: [
              {
                DOI: "10.1038/S41467-024-54457-X",
                title: ["Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts"],
                author: [{ given: "Yuan", family: "Ruan" }, { given: "Chen", family: "Lu" }],
                "container-title": ["Nature Communications"],
                issued: { "date-parts": [[2024]] },
                "is-referenced-by-count": 155,
                abstract:
                  "<jats:title>Abstract</jats:title><jats:p>Detailed Crossref abstract describing selective oxidation of HMF to DFF over Ru/CeO2 catalysts.</jats:p>",
              },
            ],
          },
        });
      }

      if (url.includes("/europepmc/webservices/rest/search")) {
        return Response.json({
          resultList: {
            result: [
              {
                id: "39578459",
                pmcid: "PMC11585555",
                doi: "10.1038/s41467-024-54457-x",
                title: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
                pubYear: "2024",
                citedByCount: 152,
                isOpenAccess: "Y",
              },
            ],
          },
        });
      }

      if (url.endsWith("/PMC11585555/fullTextXML")) {
        return new Response(
          `<article><body>
            <sec><title>Methods</title><p>HMF (1 mmol) and Ru/CeO2 (40 mg) were reacted under molecular O2 at 110 °C for 4 h with 96% DFF yield.</p></sec>
            <sec><title>Results</title><p>In situ DRIFTS confirmed selective alkoxide dehydrogenation to DFF on atomically dispersed Ru sites.</p></sec>
          </body></article>`,
          { status: 200, headers: { "content-type": "application/xml" } },
        );
      }

      if (url.startsWith("https://export.arxiv.org/api/query")) {
        return new Response(
          `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
            <entry>
              <id>http://arxiv.org/abs/2406.01010v1</id>
              <published>2024-06-03T00:00:00Z</published>
              <title>DFT Screening of Single-Atom Alloys for HMF to DFF Selective Oxidation</title>
              <summary>High-throughput DFT screening identifies Ru and Pd alloy ensembles for DFF desorption.</summary>
              <author><name>Linlin Zhao</name></author>
            </entry>
          </feed>`,
          { status: 200, headers: { "content-type": "application/atom+xml" } },
        );
      }

      if (url.startsWith("https://api.semanticscholar.org/")) {
        return new Response("Too Many Requests", { status: 429 });
      }

      return new Response("Not Found", { status: 404 });
    });

    const lookupRes = await runPublicPaperLookup(
      {
        query: "HMF selective oxidation DFF",
        expandedQueries: ["Ru CeO2 HMF DFF mechanism"],
      },
      { fetchImpl: mockFetch },
    );

    expect(lookupRes.executedQueries).toEqual([
      "HMF selective oxidation DFF",
      "Ru CeO2 HMF DFF mechanism",
    ]);
    expect(lookupRes.sourcesQueried).toEqual([
      "openalex",
      "crossref",
      "europepmc",
      "pubmed",
      "arxiv",
      "semanticscholar",
      "dblp",
    ]);

    const s2Traces = lookupRes.traces.filter((t) => t.source === "semanticscholar");
    // Coalesces multi-query fan-out into a single Semantic Scholar request to respect public 1 RPS limit
    expect(s2Traces).toHaveLength(1);
    expect(s2Traces[0].status).toBe("rate_limited");

    expect(lookupRes.items).toHaveLength(2);
    expect(lookupRes.deduplicatedCount).toBe(2);
    expect(lookupRes.openAccessCount).toBe(2);

    const topPaper = lookupRes.items[0];
    expect(topPaper.doi?.toLowerCase()).toBe("10.1038/s41467-024-54457-x");
    expect(topPaper.matchedSources).toEqual(["openalex", "crossref", "europepmc"]);
    expect(topPaper.matchedQueries).toHaveLength(2);
    expect(topPaper.citationCount).toBe(155);
    expect(topPaper.fullTextSnippets).toHaveLength(2);
    expect(topPaper.fullTextSnippets[0].source).toBe("europepmc-xml");
  });

  it("verifies and saves public OA PDFs, rejects HTML landing pages & untrusted URLs, and bridges into LiteratureStore + LibraryStore without external CLI", async () => {
    const dir = await makeTempDir();
    const realPdf = await buildRealPdfBytes("Verified Public OA Paper");

    // 1. Rejects HTML landing page and NEVER fetches arbitrary untrusted openAccessPdfUrl
    const htmlRejectFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).not.toContain("evil.example.org");
      if (url.startsWith("https://api.openalex.org/")) {
        return Response.json({
          doi: "https://doi.org/10.1016/j.closed.2024.01.001",
          is_retracted: false,
          open_access: { is_oa: false },
        });
      }
      if (url.startsWith("https://europepmc.org/backend/ptpmcrender.fcgi")) {
        return new Response("<!DOCTYPE html><html><body>Paywall HTML Page</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const rejected = await fetchPublicPaperPdf(
      {
        doi: "10.1016/j.closed.2024.01.001",
        pmcid: "PMC9999999",
        title: "Paywalled Article Returning HTML",
        openAccessPdfUrl: "https://evil.example.org/untrusted-exploit.pdf",
      },
      { saveRoot: dir, fetchImpl: htmlRejectFetch },
    );

    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain("当前公开开放获取渠道暂未提供该论文的直接 PDF");
    expect(rejected.landingUrl).toBe("https://doi.org/10.1016/j.closed.2024.01.001");

    // 1b. Succeeds via Europe PMC verified backend PDF when PMC S3 has no versioned object
    const epmcPdfFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://pmc-oa-opendata.s3.amazonaws.com/")) {
        return new Response("<ListBucketResult></ListBucketResult>", { status: 200 });
      }
      if (url === "https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC8877665&blobtype=pdf") {
        return new Response(new Uint8Array(realPdf), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const epmcSaved = await fetchPublicPaperPdf(
      {
        pmcid: "PMC8877665",
        title: "Europe PMC Verified Backend OA Article",
      },
      { saveRoot: dir, fetchImpl: epmcPdfFetch },
    );
    expect(epmcSaved.ok).toBe(true);
    expect(epmcSaved.source).toBe("europepmc-oa");
    expect(await readFile(epmcSaved.pdfPath!)).toEqual(realPdf);

    // 2. LiteratureStore zero-CLI full lifecycle: publicFetchPdf -> Preview import -> publicLookup local cross-reference + search/verifyDois/snippets/citations fallbacks
    const libraryStore = new LibraryStore(dir, async () => ({ pageCount: 3 }));
    await libraryStore.initialize();

    const noCliAdapter = new PaperSearchAdapter({
      env: { PATH: "", APPDATA: join(dir, "empty-appdata") },
      platform: "win32",
    });

    const publicApiFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://arxiv.org/pdf/2405.12345v2") {
        return new Response(new Uint8Array(realPdf), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      if (url.startsWith("https://api.openalex.org/works/https://doi.org/")) {
        return Response.json({
          id: "https://openalex.org/W778899",
          doi: "https://doi.org/10.48550/arxiv.2405.12345",
          display_name: "Machine-Learned Potentials for HMF Surface Catalysis",
          publication_year: 2024,
          cited_by_count: 19,
          referenced_works: ["https://openalex.org/W111222"],
          authorships: [{ author: { display_name: "Kaiwen Chen" } }],
          open_access: { is_oa: true },
          abstract_inverted_index: { Machine: [0], learned: [1], potentials: [2] },
        });
      }
      if (url.includes("filter=openalex")) {
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W111222",
              doi: "https://doi.org/10.1021/acscatal.2c00001",
              display_name: "Foundational Furfural Oxidation Kinetics",
              publication_year: 2022,
              cited_by_count: 88,
              authorships: [{ author: { display_name: "M. Smith" } }],
            },
          ],
        });
      }
      if (url.includes("filter=cites")) {
        return Response.json({
          meta: { count: 1 },
          results: [
            {
              id: "https://openalex.org/W333444",
              doi: "https://doi.org/10.1038/s41929-025-00001-1",
              display_name: "Autonomous Furfural Valorization Follow-up",
              publication_year: 2025,
              cited_by_count: 5,
              authorships: [{ author: { display_name: "L. Wang" } }],
            },
          ],
        });
      }
      if (url.startsWith("https://export.arxiv.org/api/query")) {
        return new Response(
          `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
            <entry>
              <id>http://arxiv.org/abs/2405.12345v2</id>
              <published>2024-05-20T00:00:00Z</published>
              <title>Machine-Learned Potentials for HMF Surface Catalysis</title>
              <summary>Equivariant potentials predict selective DFF formation barriers.</summary>
              <author><name>Kaiwen Chen</name></author>
            </entry>
          </feed>`,
          { status: 200 },
        );
      }
      return Response.json({ results: [], message: { items: [] }, resultList: { result: [] }, data: [] });
    });

    const litStore = new LiteratureStore(dir, libraryStore, noCliAdapter, publicApiFetch);
    await litStore.saveAdapterSettings({
      customCliPath: join(dir, "missing-paper-search.js"),
      downloadDirectory: join(dir, "Downloads"),
    });

    const fetchedPdf = await litStore.publicFetchPdf({
      arxivId: "2405.12345v2",
      doi: "10.48550/arxiv.2405.12345",
      title: "Machine-Learned Potentials for HMF Surface Catalysis",
      authors: ["Kaiwen Chen"],
      journal: "arXiv",
      year: 2024,
      importToPreview: true,
    });

    expect(fetchedPdf.ok).toBe(true);
    expect(fetchedPdf.source).toBe("arxiv");
    expect(fetchedPdf.previewPaperId).toBeTruthy();
    expect(fetchedPdf.alreadyInPreview).toBe(false);
    expect(await readFile(fetchedPdf.pdfPath!)).toEqual(realPdf);

    // Calling publicFetchPdf a second time reuses cached PDF and existing Preview Paper with zero duplication
    const secondFetch = await litStore.publicFetchPdf({
      arxivId: "2405.12345v2",
      doi: "10.48550/arxiv.2405.12345",
      title: "Machine-Learned Potentials for HMF Surface Catalysis",
      importToPreview: true,
    });
    expect(secondFetch.ok).toBe(true);
    expect(secondFetch.previewPaperId).toBe(fetchedPdf.previewPaperId);
    expect(secondFetch.alreadyInPreview).toBe(true);
    expect((await libraryStore.load()).papers).toHaveLength(1);

    // publicLookup cross-references LiteratureStore + LibraryStore to populate localPreviewPaperId & localPdfPath
    const lookupWithLocal = await litStore.publicLookup({
      query: "HMF Surface Catalysis",
      sources: ["arxiv"],
    });
    expect(lookupWithLocal.items).toHaveLength(1);
    expect(lookupWithLocal.items[0].localPreviewPaperId).toBe(fetchedPdf.previewPaperId);
    expect(lookupWithLocal.items[0].localPdfPath).toBe(fetchedPdf.pdfPath);

    // Verify zero-CLI automatic fallbacks on search(), verifyDois(), snippets(), and citations()
    const fallbackSearch = await litStore.search({ query: "HMF Surface Catalysis" });
    expect(fallbackSearch.records.length).toBeGreaterThanOrEqual(1);

    const fallbackVerify = await litStore.verifyDois(["10.48550/arxiv.2405.12345"]);
    expect(fallbackVerify.found).toHaveLength(1);
    expect(fallbackVerify.found[0].verified?.doiVerified).toBe(true);

    const fallbackSnippets = await litStore.snippets({ query: "HMF Surface Catalysis" });
    expect(fallbackSnippets.configured).toBe(true);
    expect(fallbackSnippets.requiresApiKey).toBe(false);
    expect(fallbackSnippets.items.length).toBeGreaterThanOrEqual(1);
    expect(fallbackSnippets.items[0].paper.inPreviewPaperId).toBe(fetchedPdf.previewPaperId);

    const fallbackCitations = await litStore.citations({
      doi: "10.48550/arxiv.2405.12345",
      relation: "both",
    });
    expect(fallbackCitations.targetTitle).toBe(
      "Machine-Learned Potentials for HMF Surface Catalysis",
    );
    expect(fallbackCitations.references?.papers).toHaveLength(1);
    expect(fallbackCitations.citations?.papers).toHaveLength(1);

    // Verify LiteratureStore.publicSnowball and publicVerifyBibliography cross-reference localPreviewPaperId & localPdfPath
    const storeSnowball = await litStore.publicSnowball({
      seeds: [
        {
          title: "Autonomous Furfural Valorization Follow-up",
          openAlexId: "W333444",
          referencedOpenAlexIds: ["W778899"],
        },
      ],
    });
    expect(storeSnowball.seedsCount).toBe(1);

    const storeVerify = await litStore.publicVerifyBibliography({
      rawInput: "10.48550/arxiv.2405.12345",
    });
    expect(storeVerify.verifiedCount).toBe(1);
    expect(storeVerify.results[0].verdict).toBe("verified");
    expect(storeVerify.results[0].matchedPaper?.localPreviewPaperId).toBe(
      fetchedPdf.previewPaperId,
    );
    expect(storeVerify.results[0].matchedPaper?.localPdfPath).toBe(fetchedPdf.pdfPath);

    litStore.dispose();
  });

  it("parses PubMed efetch XML (structured AbstractText snippets + PMCID OA PDF) and DBLP JSON while respecting query coalescing & CJK skips", async () => {
    // 1. PubMed ESearch URL builder: DOI [lid], PMID [uid], mindate/maxdate + datetype=pdat, and pure-CJK skip
    expect(
      buildPubmedEsearchUrl("10.1038/s41467-024-54457-x", {
        displayDoiQuery: "10.1038/s41467-024-54457-x",
        perQueryLimit: 8,
      }),
    ).toContain(encodeURIComponent("10.1038/s41467-024-54457-x[lid]"));
    expect(
      buildPubmedEsearchUrl("PMID: 39578459", {
        perQueryLimit: 5,
      }),
    ).toContain(encodeURIComponent("39578459[uid]"));
    const datedPubmedUrl = buildPubmedEsearchUrl("HMF oxidation catalyst", {
      perQueryLimit: 10,
      yearFrom: 2022,
      yearTo: 2025,
    })!;
    expect(datedPubmedUrl).toContain("datetype=pdat");
    expect(datedPubmedUrl).toContain("mindate=2022");
    expect(datedPubmedUrl).toContain("maxdate=2025");
    expect(
      buildPubmedEsearchUrl("查阅单原子催化剂生物质转化", {
        perQueryLimit: 8,
      }),
    ).toBeUndefined();

    // 2. PubMed EFetch XML parser including labeled METHODS/RESULTS snippets and ignoring <ReferenceList> IDs
    const pubmedXml = `<?xml version="1.0"?>
      <PubmedArticleSet>
        <PubmedArticle>
          <MedlineCitation Status="MEDLINE">
            <PMID Version="1">39578459</PMID>
            <Article>
              <Journal>
                <ISSN IssnType="Electronic">2041-1723</ISSN>
                <JournalIssue>
                  <Volume>15</Volume>
                  <Issue>1</Issue>
                  <PubDate><Year>2024</Year></PubDate>
                </JournalIssue>
                <Title>Nature Communications</Title>
              </Journal>
              <ArticleTitle>Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts.</ArticleTitle>
              <Pagination><MedlinePgn>10211-10224</MedlinePgn></Pagination>
              <Abstract>
                <AbstractText Label="METHODS">HMF (1.0 mmol) and Ru/CeO2 (40 mg) were stirred in toluene at 110 °C under 0.5 MPa O2 for 4 h.</AbstractText>
                <AbstractText Label="RESULTS">The catalyst achieved 98.2% conversion and 96.4% DFF selectivity over 6 cycles.</AbstractText>
              </Abstract>
              <AuthorList>
                <Author><LastName>Ruan</LastName><ForeName>Yuan</ForeName></Author>
                <Author><LastName>Lu</LastName><ForeName>Chen</ForeName></Author>
              </AuthorList>
            </Article>
          </MedlineCitation>
          <PubmedData>
            <ArticleIdList>
              <ArticleId IdType="pubmed">39578459</ArticleId>
              <ArticleId IdType="pmc">PMC11585555</ArticleId>
              <ArticleId IdType="doi">10.1038/s41467-024-54457-x</ArticleId>
            </ArticleIdList>
            <ReferenceList>
              <Reference>
                <ArticleIdList>
                  <ArticleId IdType="pubmed">12345678</ArticleId>
                  <ArticleId IdType="doi">10.1000/should-be-ignored</ArticleId>
                </ArticleIdList>
              </Reference>
            </ReferenceList>
          </PubmedData>
        </PubmedArticle>
      </PubmedArticleSet>`;

    const pubmedItems = parsePubmedEfetchXml(pubmedXml, "HMF DFF Ru");
    expect(pubmedItems).toHaveLength(1);
    expect(pubmedItems[0]).toMatchObject({
      title: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
      authors: ["Yuan Ruan", "Chen Lu"],
      journal: "Nature Communications",
      issn: "2041-1723",
      volume: "15",
      issue: "1",
      pages: "10211-10224",
      year: 2024,
      doi: "10.1038/s41467-024-54457-x",
      pmid: "39578459",
      pmcid: "PMC11585555",
      isOpenAccess: true,
      openAccessPdfUrl:
        "https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC11585555&blobtype=pdf",
      matchedSources: ["pubmed"],
    });
    expect(pubmedItems[0].fullTextSnippets).toEqual([
      {
        section: "METHODS",
        text: "HMF (1.0 mmol) and Ru/CeO2 (40 mg) were stirred in toluene at 110 °C under 0.5 MPa O2 for 4 h.",
        source: "pubmed-abstract",
      },
      {
        section: "RESULTS",
        text: "The catalyst achieved 98.2% conversion and 96.4% DFF selectivity over 6 cycles.",
        source: "pubmed-abstract",
      },
    ]);

    // 3. DBLP URL builder & JSON parser (object + array authors, trailing period strip, access === "open", pure-CJK skip)
    expect(buildDblpQueryUrl("查阅图神经网络分子性质预测", undefined, 10)).toBeUndefined();
    expect(buildDblpQueryUrl("equivariant graph neural network catalysis", undefined, 10)).toContain(
      "https://dblp.org/search/publ/api?q=",
    );

    const dblpItems = parseDblpSearchPayload(
      {
        result: {
          hits: {
            hit: [
              {
                info: {
                  title: "Equivariant Graph Neural Potentials for Heterogeneous Catalysis.",
                  authors: {
                    author: [{ text: "Kaiwen Chen" }, "Sophia Patel"],
                  },
                  venue: "ICML",
                  year: "2024",
                  volume: "235",
                  number: "2",
                  pages: "1450-1464",
                  doi: "10.5555/icml.2024.1450",
                  ee: "https://proceedings.mlr.press/v235/chen24a.html",
                  access: "open",
                },
              },
              {
                info: {
                  title: "Single Author DBLP Object Format.",
                  authors: {
                    author: { text: "Ada Lovelace" },
                  },
                  venue: "J. Comput. Chem.",
                  year: "2023",
                  access: "closed",
                },
              },
            ],
          },
        },
      },
      "equivariant catalysis",
    );
    expect(dblpItems).toHaveLength(2);
    expect(dblpItems[0]).toMatchObject({
      title: "Equivariant Graph Neural Potentials for Heterogeneous Catalysis",
      authors: ["Kaiwen Chen", "Sophia Patel"],
      journal: "ICML",
      year: 2024,
      volume: "235",
      issue: "2",
      pages: "1450-1464",
      doi: "10.5555/icml.2024.1450",
      url: "https://proceedings.mlr.press/v235/chen24a.html",
      isOpenAccess: true,
      matchedSources: ["dblp"],
    });
    expect(dblpItems[1]).toMatchObject({
      title: "Single Author DBLP Object Format",
      authors: ["Ada Lovelace"],
      isOpenAccess: false,
    });

    // 4. Verify PubMed coalesces 4 expanded queries to <= 2 esearch sub-queries + 1 batched efetch call, and DBLP skips pure-CJK
    let esearchCalls = 0;
    let efetchCalls = 0;
    let dblpCalls = 0;
    const coalescedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/esearch.fcgi")) {
        esearchCalls += 1;
        return Response.json({ esearchresult: { idlist: ["39578459"] } });
      }
      if (url.includes("/efetch.fcgi")) {
        efetchCalls += 1;
        return new Response(pubmedXml, { status: 200 });
      }
      if (url.startsWith("https://dblp.org/")) {
        dblpCalls += 1;
        return Response.json({ result: { hits: { hit: [] } } });
      }
      return Response.json({});
    });

    const coalescedRes = await runPublicPaperLookup(
      {
        query: "查阅钙钛矿催化",
        expandedQueries: [
          "HMF oxidation catalyst",
          "Ru CeO2 DFF selectivity",
          "furfural aerobic oxidation",
        ],
        sources: ["pubmed", "dblp"],
        includeFullTextSnippets: false,
        includeVenueMetrics: false,
      },
      { fetchImpl: coalescedFetch },
    );

    expect(esearchCalls).toBe(2);
    expect(efetchCalls).toBe(1);
    // Pure-CJK primary query skipped on DBLP; only the 3 English queries hit DBLP
    expect(dblpCalls).toBe(3);
    expect(coalescedRes.items).toHaveLength(1);
    expect(coalescedRes.items[0].pmid).toBe("39578459");
  });

  it("flags retractions & editorial alerts across sources and enriches OpenAlex public venue metrics fail-softly", async () => {
    const oaRetracted = parseOpenAlexWorksPayload({
      results: [
        {
          id: "https://openalex.org/W2741809807",
          doi: "https://doi.org/10.1016/j.fake.2022.09.001",
          display_name: "Fabricated Room-Temperature Superconducting Catalyst",
          publication_year: 2022,
          is_retracted: true,
          referenced_works: [
            "https://openalex.org/W100001",
            "https://openalex.org/W100002",
          ],
          primary_location: {
            source: {
              id: "https://openalex.org/S137773608",
              display_name: "Nature Communications",
              issn_l: "2041-1723",
            },
          },
        },
      ],
    });
    expect(oaRetracted[0].isRetracted).toBe(true);
    expect(oaRetracted[0].openAlexId).toBe("W2741809807");
    expect(oaRetracted[0].issn).toBe("2041-1723");
    expect(oaRetracted[0].referencedOpenAlexIds).toEqual(["W100001", "W100002"]);
    expect(oaRetracted[0].editorialAlerts).toEqual([
      {
        kind: "retracted",
        label: "OpenAlex 标记已撤稿",
        source: "openalex",
      },
    ]);

    const crAlerts = parseCrossrefWorksPayload({
      message: {
        items: [
          {
            DOI: "10.1016/j.fake.2022.09.001",
            title: ["Fabricated Room-Temperature Superconducting Catalyst"],
            ISSN: ["2041-1723"],
            relation: {
              "is-retracted-by": [{ "id-type": "doi", id: "10.1016/j.fake.2023.01.999" }],
            },
          },
          {
            DOI: "10.1021/jacs.4c05555",
            title: ["Corrected Photocatalytic Quantum Yield Measurement"],
            ISSN: ["0002-7863"],
            "update-to": [
              {
                type: "erratum",
                DOI: "10.1021/jacs.4c09999",
                updated: { "date-parts": [[2024, 9, 10]] },
              },
            ],
          },
          {
            DOI: "10.1002/anie.202300001",
            title: ["RETRACTED: Unreproducible Electrocatalytic N2 Reduction"],
          },
        ],
      },
    });

    expect(crAlerts[0].isRetracted).toBe(true);
    expect(crAlerts[1].isRetracted).toBeUndefined();
    expect(crAlerts[1].editorialAlerts?.[0]).toMatchObject({
      kind: "erratum",
      source: "crossref",
      updatedDoi: "10.1021/jacs.4c09999",
      updatedAt: "2024-09-10",
    });
    expect(crAlerts[2].isRetracted).toBe(true);

    // Fuse OpenAlex + Crossref retraction & metadata
    const fused = deduplicateAndFusePublicItems([...oaRetracted, ...crAlerts]);
    expect(fused).toHaveLength(3);
    expect(fused[0].isRetracted).toBe(true);
    expect(fused[0].editorialAlerts).toHaveLength(2);
    expect(fused[0].openAlexId).toBe("W2741809807");

    // End-to-end lookup with OpenAlex /sources venue metrics enrichment
    let venueSourcesCalls = 0;
    const venueFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://api.openalex.org/works")) {
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W2741809807",
              doi: "https://doi.org/10.1016/j.fake.2022.09.001",
              display_name: "Fabricated Room-Temperature Superconducting Catalyst",
              publication_year: 2022,
              is_retracted: true,
              primary_location: {
                source: {
                  id: "https://openalex.org/S137773608",
                  display_name: "Nature Communications",
                  issn_l: "2041-1723",
                },
              },
            },
          ],
        });
      }
      if (url.startsWith("https://api.openalex.org/sources")) {
        venueSourcesCalls += 1;
        expect(decodeURIComponent(url)).toContain("ids.openalex:S137773608");
        return Response.json({
          results: [
            {
              id: "https://openalex.org/S137773608",
              issn_l: "2041-1723",
              issn: ["2041-1723"],
              display_name: "Nature Communications",
              works_count: 98500,
              cited_by_count: 4920000,
              is_oa: true,
              summary_stats: {
                "2yr_mean_citedness": 15.412,
                h_index: 542,
              },
            },
          ],
        });
      }
      return Response.json({});
    });

    const enrichedRes = await runPublicPaperLookup(
      {
        query: "Superconducting Catalyst",
        sources: ["openalex"],
      },
      { fetchImpl: venueFetch },
    );

    expect(venueSourcesCalls).toBe(1);
    expect(enrichedRes.retractedOrAlertCount).toBe(1);
    expect(enrichedRes.items[0].venueMetrics).toEqual({
      sourceId: "S137773608",
      issn: "2041-1723",
      displayName: "Nature Communications",
      twoYearMeanCitedness: 15.412,
      hIndex: 542,
      worksCount: 98500,
      citedByCount: 4920000,
      isOa: true,
      sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
    });

    // Fail-soft check: if /sources times out, lookup still succeeds cleanly
    const timeoutVenueFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://api.openalex.org/sources")) {
        const err = new Error("The operation was aborted due to timeout");
        err.name = "TimeoutError";
        throw err;
      }
      return Response.json({
        results: [
          {
            id: "https://openalex.org/W998877",
            display_name: "Resilient Lookup Paper",
            publication_year: 2024,
            primary_location: {
              source: { id: "https://openalex.org/S137773608", display_name: "Nature Communications" },
            },
          },
        ],
      });
    });

    const failSoftRes = await runPublicPaperLookup(
      { query: "Resilient Lookup", sources: ["openalex"] },
      { fetchImpl: timeoutVenueFetch },
    );
    expect(failSoftRes.items).toHaveLength(1);
    expect(failSoftRes.items[0].venueMetrics).toBeUndefined();
  });

  it("computes multi-seed citation snowballing coCitedFoundations & coCitingFrontiers and falls back to OpenCitations COCI", async () => {
    const snowballFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input));

      // Seed 2 resolved via DOI (Seed 1 uses preloaded openAlexId + referencedOpenAlexIds fast-path!)
      if (url.includes("/works/https://doi.org/10.1021/acscatal.4c00002")) {
        return Response.json({
          id: "https://openalex.org/W2002",
          doi: "https://doi.org/10.1021/acscatal.4c00002",
          display_name: "Seed Paper Two on Pt-Ru Bimetallic HMF Oxidation",
          referenced_works: [
            "https://openalex.org/W9001",
            "https://openalex.org/W9003",
          ],
        });
      }

      // Batched referenced works fetch
      if (url.includes("filter=openalex:")) {
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W9001",
              doi: "https://doi.org/10.1126/science.1111111",
              display_name: "Seminal Biomass Furfural Valorization Review",
              publication_year: 2018,
              cited_by_count: 1850,
              authorships: [{ author: { display_name: "G. Huber" } }],
            },
            {
              id: "https://openalex.org/W9002",
              doi: "https://doi.org/10.1021/jacs.2020.222",
              display_name: "Single-Atom CeO2 Support Characterization",
              publication_year: 2020,
              cited_by_count: 420,
              authorships: [{ author: { display_name: "T. Zhang" } }],
            },
            {
              id: "https://openalex.org/W9003",
              doi: "https://doi.org/10.1016/j.jcat.2021.333",
              display_name: "Bimetallic Alloy d-Band Center Scaling",
              publication_year: 2021,
              cited_by_count: 310,
              authorships: [{ author: { display_name: "J. Norskov" } }],
            },
          ],
        });
      }

      // Batched citing works fetch
      if (url.includes("filter=cites:W2001|W2002")) {
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W8001",
              doi: "https://doi.org/10.1038/s41929-025-00888-x",
              display_name: "2025 Frontier Autonomous Furanic Oxidation Platform",
              publication_year: 2025,
              cited_by_count: 48,
              referenced_works: [
                "https://openalex.org/W2001",
                "https://openalex.org/W2002",
              ],
              authorships: [{ author: { display_name: "H. Cronin" } }],
            },
            {
              id: "https://openalex.org/W8002",
              doi: "https://doi.org/10.1021/acscatal.5c00111",
              display_name: "Follow-up Study Citing Only Seed One",
              publication_year: 2025,
              cited_by_count: 12,
              referenced_works: ["https://openalex.org/W2001"],
              authorships: [{ author: { display_name: "M. Rossi" } }],
            },
          ],
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    const snow = await runPublicPaperSnowball(
      {
        seeds: [
          {
            title: "Seed Paper One on Ru1/CeO2",
            openAlexId: "W2001",
            referencedOpenAlexIds: ["W9001", "W9002"],
          },
          {
            title: "Seed Paper Two on Pt-Ru",
            doi: "10.1021/acscatal.4c00002",
          },
        ],
        limitPerDirection: 10,
      },
      { fetchImpl: snowballFetch },
    );

    expect(snow.seedsCount).toBe(2);
    expect(snow.sourcesUsed).toContain("openalex");

    // W9001 is referenced by BOTH seeds -> coCitedFoundations
    expect(snow.coCitedFoundations).toHaveLength(1);
    expect(snow.coCitedFoundations[0]).toMatchObject({
      relation: "co_cited_foundation",
      connectionCount: 2,
      connectedSeedTitles: ["Seed Paper One on Ru1/CeO2", "Seed Paper Two on Pt-Ru"],
    });
    expect(snow.coCitedFoundations[0].item.openAlexId).toBe("W9001");

    // W8001 cites BOTH seeds -> coCitingFrontiers
    expect(snow.coCitingFrontiers).toHaveLength(1);
    expect(snow.coCitingFrontiers[0]).toMatchObject({
      relation: "co_citing_frontier",
      connectionCount: 2,
      connectedSeedTitles: ["Seed Paper One on Ru1/CeO2", "Seed Paper Two on Pt-Ru"],
    });
    expect(snow.coCitingFrontiers[0].item.openAlexId).toBe("W8001");

    expect(snow.references).toHaveLength(3);
    expect(snow.references[0].item.openAlexId).toBe("W9001");
    expect(snow.citations).toHaveLength(2);
    expect(snow.citations[0].item.openAlexId).toBe("W8001");

    // OpenCitations COCI fallback when OpenAlex returns 404 for a DOI seed
    const cociFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://api.openalex.org/works/https://doi.org/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.startsWith("https://opencitations.net/index/coci/api/v1/references/")) {
        return Response.json([{ citing: "10.9999/unindexed-seed", cited: "10.1021/ref-from-coci" }]);
      }
      if (url.startsWith("https://opencitations.net/index/coci/api/v1/citations/")) {
        return Response.json([{ citing: "10.1038/citer-from-coci", cited: "10.9999/unindexed-seed" }]);
      }
      if (url.startsWith("https://api.crossref.org/works/10.1021%2Fref-from-coci")) {
        return Response.json({
          message: {
            DOI: "10.1021/ref-from-coci",
            title: ["COCI Resolved Reference Paper"],
            issued: { "date-parts": [[2021]] },
          },
        });
      }
      if (url.startsWith("https://api.crossref.org/works/10.1038%2Fciter-from-coci")) {
        return Response.json({
          message: {
            DOI: "10.1038/citer-from-coci",
            title: ["COCI Resolved Citing Paper"],
            issued: { "date-parts": [[2025]] },
          },
        });
      }
      return Response.json({ results: [] });
    });

    const cociSnow = await runPublicPaperSnowball(
      { seeds: [{ title: "Unindexed Seed", doi: "10.9999/unindexed-seed" }] },
      { fetchImpl: cociFetch },
    );
    expect(cociSnow.sourcesUsed).toContain("opencitations");
    expect(cociSnow.references[0]?.item.title).toBe("COCI Resolved Reference Paper");
    expect(cociSnow.citations[0]?.item.title).toBe("COCI Resolved Citing Paper");
  });

  it("verifies batch bibliographies and catches fake hallucinated DOIs, title-DOI mismatches, retractions, and missing OA fields", async () => {
    expect(
      computeBibliographyTitleSimilarity(
        "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
        "Selective oxidation of HMF to DFF over Ru/CeO2 catalysts",
      ),
    ).toBe(1);
    expect(
      computeBibliographyTitleSimilarity(
        "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
        "Laparoscopic Appendectomy Outcomes in Pediatric Emergency Surgery",
      ),
    ).toBeLessThan(0.35);

    const bibInput = [
      // 1. Valid BibTeX entry -> verified
      `@article{ruan2024hmf,
        title = {Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts},
        author = {Ruan, Yuan and Lu, Chen},
        journal = {Nature Communications},
        year = {2024},
        doi = {10.1038/s41467-024-54457-x}
      }`,
      // 2. AI-hallucinated non-existent DOI -> unverified_not_found
      `@article{fake2024ai,
        title = {Autonomous Quantum Catalyst for Instant CO2 To Diamond Conversion},
        author = {Smith, John},
        year = {2024},
        doi = {10.1038/s41586-024-99999-z}
      }`,
      // 3. Real DOI swapped onto wrong fabricated title + 4-year year delta -> metadata_mismatch
      `@article{swapped2024,
        title = {Deep Reinforcement Learning for Perovskite Crystallization Control},
        author = {Lee, K.},
        year = {2024},
        doi = {10.1126/science.real2019}
      }`,
      // 4. Retracted DOI -> retracted_or_erratum
      `@article{retracted2022,
        title = {Fabricated Room-Temperature Superconducting Catalyst},
        author = { Dias, R. },
        year = {2022},
        doi = {10.1016/j.fake.2022.09.001}
      }`,
    ].join("\n\n");

    const verifyFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input));

      // Entry 1: valid OA paper
      if (url.includes("10.1038/s41467-024-54457-x")) {
        if (url.startsWith("https://api.crossref.org/")) {
          return Response.json({
            message: {
              DOI: "10.1038/s41467-024-54457-x",
              title: ["Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts"],
              "container-title": ["Nature Communications"],
              issued: { "date-parts": [[2024]] },
              volume: "15",
              issue: "1",
              page: "10211-10224",
            },
          });
        }
        return Response.json({
          id: "https://openalex.org/W4390011223",
          doi: "https://doi.org/10.1038/s41467-024-54457-x",
          display_name: "Selective Oxidation of HMF to DFF over Ru/CeO2 Catalysts",
          publication_year: 2024,
          open_access: {
            is_oa: true,
            oa_url: "https://www.nature.com/articles/s41467-024-54457-x.pdf",
          },
        });
      }

      // Entry 2: fake hallucinated DOI -> 404 everywhere
      if (url.includes("10.1038/s41586-024-99999-z")) {
        if (url.includes("esearch.fcgi")) {
          return Response.json({ esearchresult: { idlist: [] } });
        }
        return new Response("Not Found", { status: 404 });
      }

      // Entry 3: DOI exists, but belongs to a 2019 clinical surgery paper!
      if (url.includes("10.1126/science.real2019")) {
        return Response.json({
          message: {
            DOI: "10.1126/science.real2019",
            title: ["Surgical Outcomes of Pediatric Appendectomy in Rural Hospitals"],
            issued: { "date-parts": [[2019]] },
          },
        });
      }

      // Entry 4: Retracted paper
      if (url.includes("10.1016/j.fake.2022.09.001")) {
        if (url.startsWith("https://api.openalex.org/")) {
          return Response.json({
            id: "https://openalex.org/W2741809807",
            doi: "https://doi.org/10.1016/j.fake.2022.09.001",
            display_name: "Fabricated Room-Temperature Superconducting Catalyst",
            publication_year: 2022,
            is_retracted: true,
          });
        }
        return new Response("Not Found", { status: 404 });
      }

      // Entry 5 (title-only query without DOI): completes DOI, volume, pages, and OA PDF URL
      if (url.includes("Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran")) {
        if (url.startsWith("https://api.crossref.org/")) {
          return Response.json({
            message: {
              items: [
                {
                  DOI: "10.1021/acscatal.4c01234",
                  title: ["Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran"],
                  "container-title": ["ACS Catalysis"],
                  issued: { "date-parts": [[2024]] },
                  volume: "14",
                  issue: "12",
                  page: "8890-8902",
                },
              ],
            },
          });
        }
        return Response.json({
          results: [
            {
              id: "https://openalex.org/W55667788",
              doi: "https://doi.org/10.1021/acscatal.4c01234",
              display_name: "Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran",
              publication_year: 2024,
              best_oa_location: {
                is_oa: true,
                pdf_url: "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c01234.pdf",
              },
            },
          ],
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    const batchRes = await runPublicBibliographyVerification(
      { rawInput: bibInput },
      { fetchImpl: verifyFetch },
    );

    expect(batchRes.totalCount).toBe(4);
    expect(batchRes.verifiedCount).toBe(1);
    expect(batchRes.notFoundCount).toBe(1);
    expect(batchRes.mismatchCount).toBe(1);
    expect(batchRes.retractedCount).toBe(1);
    expect(batchRes.openAccessCount).toBe(1);

    expect(batchRes.results[0].verdict).toBe("verified");
    expect(batchRes.results[0].matchedPaper?.pages).toBe("10211-10224");

    expect(batchRes.results[1].verdict).toBe("unverified_not_found");
    expect(batchRes.results[1].issues[0]).toContain("10.1038/s41586-024-99999-z");

    expect(batchRes.results[2].verdict).toBe("metadata_mismatch");
    expect(batchRes.results[2].issues.length).toBeGreaterThanOrEqual(2);

    expect(batchRes.results[3].verdict).toBe("retracted_or_erratum");
    expect(batchRes.results[3].matchedPaper?.isRetracted).toBe(true);

    // Also verify title-only candidate without DOI completes missing DOI, volume, issue, pages, and OA PDF URL
    const titleOnlyRes = await runPublicBibliographyVerification(
      {
        candidates: [
          {
            rawText:
              "Zhang, M. (2024). Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran. ACS Catalysis.",
            parsedTitle: "Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran",
            parsedYear: 2024,
          },
        ],
      },
      { fetchImpl: verifyFetch },
    );
    expect(titleOnlyRes.verifiedCount).toBe(1);
    expect(titleOnlyRes.results[0].matchedPaper).toMatchObject({
      doi: "10.1021/acscatal.4c01234",
      volume: "14",
      issue: "12",
      pages: "8890-8902",
      isOpenAccess: true,
      openAccessPdfUrl: "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c01234.pdf",
    });
  });

  it("converts inline JATS/HTML subscripts, superscripts, and scientific named entities into clean Unicode while preserving NFKC title comparison keys", () => {
    expect(stripJatsAndHtmlMarkup("MN<sub>4</sub>")).toBe("MN₄");
    expect(stripJatsAndHtmlMarkup("Ti<sub>3</sub>AlC<sub>2</sub>")).toBe("Ti₃AlC₂");
    expect(
      stripJatsAndHtmlMarkup("ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub>"),
    ).toBe("ZnIn₂S₄/CuCo₂O₄");
    expect(stripJatsAndHtmlMarkup("Fe<sup>3+</sup>")).toBe("Fe³⁺");
    expect(stripJatsAndHtmlMarkup("10<sup>-4</sup> M")).toBe("10⁻⁴ M");
    expect(stripJatsAndHtmlMarkup("10<sup>&minus;4</sup> M")).toBe("10⁻⁴ M");
    expect(stripJatsAndHtmlMarkup("&alpha;-MnO<sub>2</sub>")).toBe("α-MnO₂");

    // JATS-prefixed sub/sup with parentheses, signs, and stoichiometric variables (n, i, x)
    expect(
      stripJatsAndHtmlMarkup(
        "<jats:p>Li<jats:sub>(1-x)</jats:sub>Ni<jats:sub>x</jats:sub>O<jats:sub>2</jats:sub>, C<jats:sub>n</jats:sub>H<jats:sub>2n+2</jats:sub>, [Fe(CN)<jats:sub>6</jats:sub>]<jats:sup>4-</jats:sup>, x<jats:sub>i</jats:sub> = 2<jats:sup>(n-1)</jats:sup>, and e<jats:sup>i</jats:sup>/10<jats:sup>x</jats:sup>.</jats:p>",
      ),
    ).toBe("Li₍₁₋ₓ₎NiₓO₂, CₙH₂ₙ₊₂, [Fe(CN)₆]⁴⁻, xᵢ = 2⁽ⁿ⁻¹⁾, and eⁱ/10ˣ.");

    // Multi-word / multi-letter text inside sub/sup keeps letters intact, converts digits, and strips inner tags cleanly
    expect(
      stripJatsAndHtmlMarkup("T<sub>max</sub> and E<sub><italic>in situ</italic> stage 2</sub>"),
    ).toBe("Tmax and Ein situ stage ₂");

    // Scientific named HTML/XML entities (including case-sensitive &delta; vs &Delta;)
    expect(
      decodeXmlAndHtmlEntities(
        "&alpha; &beta; &gamma; &delta; &Delta; &mu; &lambda; &deg; &plusmn; &times; &ndash; &mdash;&nbsp;end",
      ),
    ).toBe("α β γ δ Δ μ λ ° ± × – — end");

    expect(
      stripJatsAndHtmlMarkup(
        "<jats:p>&Delta;G = &minus;0.68 &plusmn; 0.04 eV under &lambda;&nbsp;=&nbsp;420&ndash;650&nbsp;nm (2.5&nbsp;&times;&nbsp;10<sup>-3</sup>&nbsp;M, 80&nbsp;&deg;C)&mdash;via &beta;/&gamma;-phase &mu;-oxo Ti<sub>3</sub>AlC<sub>2</sub>.</jats:p>",
      ),
    ).toBe(
      "ΔG = −0.68 ± 0.04 eV under λ = 420–650 nm (2.5 × 10⁻³ M, 80 °C)—via β/γ-phase μ-oxo Ti₃AlC₂.",
    );

    // NFKC normalization ensures Unicode subscripts/superscripts match plain ASCII formulas identically
    expect(normalizeTitleComparisonKey("ZnIn<sub>2</sub>S<sub>4</sub>")).toBe(
      normalizeTitleComparisonKey("ZnIn2S4"),
    );
    expect(normalizeTitleComparisonKey("ZnIn₂S₄")).toBe(
      normalizeTitleComparisonKey("ZnIn2S4"),
    );
    expect(
      normalizeTitleComparisonKey("ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub>"),
    ).toBe(normalizeTitleComparisonKey("ZnIn2S4/CuCo2O4"));
    expect(
      normalizeTitleComparisonKey("Fe<sup>3+</sup>-Doped &alpha;-MnO<sub>2</sub> Catalysts"),
    ).toBe(normalizeTitleComparisonKey("Fe3+-doped α-MnO2 catalysts"));

    // Multi-source title fusion merges ASCII OpenAlex title with JATS Crossref title and prefers formatted Unicode subscripts
    const fused = deduplicateAndFusePublicItems([
      ...parseOpenAlexWorksPayload({
        results: [
          {
            id: "https://openalex.org/W999111222",
            display_name: "Photocatalytic H2 Evolution over ZnIn2S4/CuCo2O4 Heterojunctions",
            publication_year: 2025,
          },
        ],
      }),
      ...parseCrossrefWorksPayload({
        message: {
          items: [
            {
              DOI: "10.1021/acscatal.5c09999",
              title: [
                "Photocatalytic H<sub>2</sub> Evolution over ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub> Heterojunctions",
              ],
              issued: { "date-parts": [[2025]] },
            },
          ],
        },
      }),
    ]);

    expect(fused).toHaveLength(1);
    expect(fused[0].matchedSources).toEqual(["openalex", "crossref"]);
    expect(fused[0].title).toBe(
      "Photocatalytic H₂ Evolution over ZnIn₂S₄/CuCo₂O₄ Heterojunctions",
    );
  });
});
