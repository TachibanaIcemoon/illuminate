import { describe, expect, it } from "vitest";
import {
  CITATION_STYLE_LABELS,
  formatAcademicCitation,
  formatAcademicCitationBatch,
  type CitationSourceInput,
} from "./citationFormatter.js";

const englishArticle: CitationSourceInput = {
  title: "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Copper Catalysts",
  authors: ["John A. Smith", " Doe, Alice B. ", "Robert C. Roe", "Jane D. Poe"],
  journal: "ACS Catalysis",
  year: 2023,
  volume: "13",
  issue: "8",
  pages: "5120-5132",
  doi: "https://doi.org/10.1021/acscatal.3c00123",
};

const cjkPrintArticle: CitationSourceInput = {
  title: "铜催化5-羟甲基糠醛选择性氧化机理研究",
  authors: ["王明", "李华", "张伟", "赵强"],
  journal: "催化学报",
  year: 2022,
  volume: "43",
  issue: "5",
  pages: "1201-1210",
};

const sparseRecord: CitationSourceInput = {
  title: "  Preliminary   Catalyst   Screening  ",
};

describe("deterministic academic citation formatter", () => {
  it("exposes human-readable labels for all five supported styles", () => {
    expect(Object.keys(CITATION_STYLE_LABELS)).toEqual([
      "gbt7714",
      "acs",
      "apa",
      "bibtex",
      "ris",
    ]);
  });

  it("formats GB/T 7714 distinguishing CJK 等 vs English et al and [J/OL] vs [J]", () => {
    const enGbt = formatAcademicCitation(englishArticle, "gbt7714", 1);
    expect(enGbt).toBe(
      "[1] SMITH J A, DOE A B, ROE R C, et al. Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Copper Catalysts[J/OL]. ACS Catalysis, 2023, 13(8): 5120-5132. DOI:10.1021/acscatal.3c00123.",
    );

    const cjkGbt = formatAcademicCitation(cjkPrintArticle, "gbt7714", 2);
    expect(cjkGbt).toBe(
      "[2] 王明, 李华, 张伟, 等. 铜催化5-羟甲基糠醛选择性氧化机理研究[J]. 催化学报, 2022, 43(5): 1201-1210.",
    );
    expect(cjkGbt).not.toContain("DOI:");

    const onlineNote = formatAcademicCitation(
      { title: "Open Notebook Dataset", url: "https://zenodo.org/records/8123456" },
      "gbt7714",
      3,
    );
    expect(onlineNote).toBe(
      "[3] Open Notebook Dataset[EB/OL]. https://zenodo.org/records/8123456",
    );

    const sparseGbt = formatAcademicCitation(sparseRecord, "gbt7714", 4);
    expect(sparseGbt).toBe("[4] Preliminary Catalyst Screening[Z].");
  });

  it("formats ACS citations without fabricating omitted volume, issue, pages, or DOI", () => {
    const fullAcs = formatAcademicCitation(englishArticle, "acs");
    expect(fullAcs).toBe(
      "Smith, J. A.; Doe, A. B.; Roe, R. C.; Poe, J. D. Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Copper Catalysts. ACS Catalysis, 2023, 13 (8), 5120-5132. DOI: 10.1021/acscatal.3c00123.",
    );

    const minimalAcs = formatAcademicCitation(
      { title: "Solvent Effects in Furfural Oxidation", authors: ["Lin Chen"], journal: "Green Chemistry", year: 2024 },
      "acs",
    );
    expect(minimalAcs).toBe(
      "Chen, L. Solvent Effects in Furfural Oxidation. Green Chemistry, 2024.",
    );
    expect(minimalAcs).not.toMatch(/DOI|undefined|null|\(\)/i);
  });

  it("formats APA 7th citations including n.d. fallback and >20-author ellipsis", () => {
    const fullApa = formatAcademicCitation(englishArticle, "apa");
    expect(fullApa).toBe(
      "Smith, J. A., Doe, A. B., Roe, R. C., & Poe, J. D. (2023). Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Copper Catalysts. ACS Catalysis, 13(8), 5120-5132. https://doi.org/10.1021/acscatal.3c00123",
    );

    const noDateApa = formatAcademicCitation(sparseRecord, "apa");
    expect(noDateApa).toBe("(n.d.). Preliminary Catalyst Screening.");

    const twentyTwoAuthors = Array.from({ length: 22 }, (_, idx) => `Author${idx + 1}, Given`);
    const consortiumApa = formatAcademicCitation(
      { title: "Large Consortium Study", authors: twentyTwoAuthors, year: 2025 },
      "apa",
    );
    expect(consortiumApa).toContain("Author19, G., ... Author22, G. (2025).");
    expect(consortiumApa).not.toContain("Author20");
  });

  it("formats BibTeX and RIS batches cleanly without fabricating missing fields", () => {
    const bracedPreprint: CitationSourceInput = {
      title: "Cu{II}-Mediated Oxidation",
      authors: ["王明", "Jane Doe"],
      year: 2024,
      doi: "doi:10.26434/chemrxiv-2024-abcde",
    };

    const bibBatch = formatAcademicCitationBatch([englishArticle, bracedPreprint, sparseRecord], "bibtex");
    const bibEntries = bibBatch.split("\n\n");
    expect(bibEntries).toHaveLength(3);
    expect(bibEntries[0]).toContain("@article{smith2023selective,");
    expect(bibEntries[0]).toContain("  author = {Smith, John A. and Doe, Alice B. and Roe, Robert C. and Poe, Jane D.}");
    expect(bibEntries[0]).toContain("  number = {8}");
    expect(bibEntries[0]).toContain("  doi = {10.1021/acscatal.3c00123}");
    expect(bibEntries[1]).toContain("@misc{ref2024mediated,");
    expect(bibEntries[1]).toContain("  title = {Cu\\{II\\}-Mediated Oxidation}");
    expect(bibEntries[1]).not.toMatch(/\b(?:journal|volume|number|pages)\s*=/);
    expect(bibEntries[2]).toBe("@misc{refndpreliminary,\n  title = {Preliminary Catalyst Screening}\n}");

    const risBatch = formatAcademicCitationBatch([englishArticle, sparseRecord], "ris");
    const risEntries = risBatch.split("\n\n");
    expect(risEntries).toHaveLength(2);
    expect(risEntries[0]).toContain("TY  - JOUR");
    expect(risEntries[0]).toContain("AU  - Smith, John A.");
    expect(risEntries[0]).toContain("SP  - 5120\nEP  - 5132");
    expect(risEntries[0]).toContain("DO  - 10.1021/acscatal.3c00123");
    expect(risEntries[0].endsWith("ER  - ")).toBe(true);

    expect(risEntries[1]).toBe("TY  - GEN\nTI  - Preliminary Catalyst Screening\nER  - ");
    expect(risEntries[1]).not.toMatch(/^(?:AU|JO|PY|VL|IS|SP|EP|DO|UR)\s+-/m);

    const gbtBatch = formatAcademicCitationBatch([englishArticle, cjkPrintArticle], "gbt7714");
    expect(gbtBatch.split("\n")).toHaveLength(2);
    expect(gbtBatch).toMatch(/^\[1\] /);
    expect(gbtBatch).toContain("\n[2] 王明");
  });
});
