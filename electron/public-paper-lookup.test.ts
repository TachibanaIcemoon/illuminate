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
  buildEuropePmcQueryString,
  deduplicateAndFusePublicItems,
  extractEuropePmcJatsSnippets,
  fetchPublicPaperPdf,
  parseArxivAtomXml,
  parseCrossrefWorksPayload,
  parseEuropePmcSearchPayload,
  parseOpenAlexWorksPayload,
  parseSemanticScholarSearchPayload,
  reconstructOpenAlexAbstract,
  runPublicPaperLookup,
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
      "arxiv",
      "semanticscholar",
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

    litStore.dispose();
  });
});
