import { describe, expect, it } from "vitest";
import {
  synthesizeLiteratureCorpusDossier,
  type LiteratureCorpusDocumentInput,
} from "./literatureCorpusSynthesizer.js";

describe("synthesizeLiteratureCorpusDossier", () => {
  it("1. enforces zero-hallucination behavior and clean Markdown on an empty corpus", () => {
    const dossier = synthesizeLiteratureCorpusDossier([]);

    expect(dossier.documentCount).toBe(0);
    expect(dossier.yearSpan).toBeNull();
    expect(dossier.documents).toEqual([]);
    expect(dossier.casInventory).toEqual([]);
    expect(dossier.rejectedCasCandidates).toEqual([]);
    expect(dossier.acronymGlossary).toEqual([]);
    expect(dossier.acronymCollisions).toEqual([]);
    expect(dossier.venueDistribution).toEqual([]);
    expect(dossier.unspecifiedVenueDocIds).toEqual([]);
    expect(dossier.grantAgencyBreakdown.totalUniqueGrants).toBe(0);
    expect(dossier.grantAgencyBreakdown.fundedPaperCount).toBe(0);
    expect(dossier.grantAgencyBreakdown.agenciesByFrequency).toEqual([]);
    expect(dossier.reproducibilityByPaper).toEqual([]);
    expect(dossier.reproducibilitySummary.meanScore).toBe(0);
    expect(dossier.reproducibilitySummary.medianScore).toBe(0);
    expect(dossier.citationIntentSummary.totalCitingSentences).toBe(0);
    expect(dossier.citationIntentSummary.dominantIntent).toBeNull();
    expect(dossier.markdownReport).toContain(
      "# Literature Corpus Synthesis Dossier",
    );
    expect(dossier.markdownReport).toContain(
      "No literature documents were provided for corpus synthesis.",
    );
  });

  it("2. deduplicates modulo-10 verified CAS numbers across papers with provenance while quarantining checksum mismatches", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "cat-2023",
        title: "Palladium-Catalyzed Cross-Coupling in Aqueous THF",
        journal: "JACS",
        year: 2023,
        text: [
          "Reaction used Pd(OAc)2 (CAS No. 3375-31-3) in THF (109-99-9) and deionized water (7732-18-5).",
          "Trace moisture control required redistilled water (7732–18–5) alongside corrupted reagent entry CAS 7732-18-4.",
        ].join(" "),
      },
      {
        docId: "cat-2024",
        title: "Ligand-Promoted Suzuki Coupling",
        journal: "Org. Lett.",
        year: 2024,
        text: "Catalyst precursor palladium acetate (3375-31-3) and K2CO3 (CAS RN: 584-08-7) were dissolved in water (7732-18-5).",
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs);

    // Verified inventory must include 7732-18-5, 3375-31-3, 109-99-9, 584-08-7, and strictly exclude 7732-18-4
    const casList = dossier.casInventory.map((entry) => entry.cas);
    expect(casList).toEqual([
      "7732-18-5",
      "3375-31-3",
      "109-99-9",
      "584-08-7",
    ]);
    expect(casList).not.toContain("7732-18-4");

    // Water (7732-18-5): 2 mentions in cat-2023 (including Unicode en-dash) + 1 mention in cat-2024 = 3 total across 2 papers
    const waterEntry = dossier.casInventory.find((c) => c.cas === "7732-18-5");
    expect(waterEntry).toBeDefined();
    expect(waterEntry?.paperCount).toBe(2);
    expect(waterEntry?.totalMentionCount).toBe(3);
    expect(waterEntry?.docIds).toEqual(["cat-2023", "cat-2024"]);
    expect(waterEntry?.provenance[0].mentionCount).toBe(2);
    expect(waterEntry?.provenance[0].rawMatches).toContain("7732–18–5");
    expect(waterEntry?.provenance[1].mentionCount).toBe(1);

    // Pd(OAc)2 (3375-31-3): explicit CAS label in cat-2023
    const pdEntry = dossier.casInventory.find((c) => c.cas === "3375-31-3");
    expect(pdEntry?.paperCount).toBe(2);
    expect(pdEntry?.hasExplicitCasLabel).toBe(true);

    // Quarantined checksum-mismatch candidate
    expect(dossier.rejectedCasCandidates).toHaveLength(1);
    expect(dossier.rejectedCasCandidates[0]).toMatchObject({
      docId: "cat-2023",
      normalized: "7732-18-4",
      reason: "checksum_mismatch",
      expectedCheckDigit: 5,
      actualCheckDigit: 4,
      hasCasContext: true,
    });
  });

  it("3. merges plural, hyphen, and casing variants of identical acronyms across papers without false collision warnings", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "mof-a",
        title: "Porous Framework Catalysis I",
        text: "We synthesized a porous metal-organic framework (MOF) using N,N-dimethylformamide (DMF).",
      },
      {
        docId: "mof-b",
        title: "Porous Framework Catalysis II",
        text: "Crystalline Metal–Organic Frameworks (MOFs) were washed with N,N-Dimethylformamide (DMF).",
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs);

    expect(dossier.acronymCollisions).toEqual([]);

    const mofEntry = dossier.acronymGlossary.find((a) => a.acronym === "MOF");
    expect(mofEntry).toBeDefined();
    expect(mofEntry?.paperCount).toBe(2);
    expect(mofEntry?.distinctDefinitionCount).toBe(1);
    expect(mofEntry?.hasCollision).toBe(false);
    expect(mofEntry?.hasCrossPaperCollision).toBe(false);
    expect(mofEntry?.docIds).toEqual(["mof-a", "mof-b"]);

    const dmfEntry = dossier.acronymGlossary.find((a) => a.acronym === "DMF");
    expect(dmfEntry?.paperCount).toBe(2);
    expect(dmfEntry?.hasCollision).toBe(false);
  });

  it("4. raises explicit cross-paper collision warnings when two papers define the same short-form differently", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "kin-1",
        title: "Heterogeneous Hydrogenation Kinetics",
        year: 2022,
        text: "Catalytic activity was quantified by turnover frequency (TOF) alongside density functional theory (DFT) calculations.",
      },
      {
        docId: "spec-2",
        title: "Ultrafast Mass Spectrometry Diagnostics",
        year: 2024,
        text: "Ions were separated via time-of-flight (TOF) analyzers and processed using discrete Fourier transform (DFT) filtering.",
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs);

    expect(dossier.acronymCollisions).toHaveLength(2);
    const collidingAcronyms = dossier.acronymCollisions.map((c) => c.acronym);
    expect(collidingAcronyms).toEqual(["DFT", "TOF"]);

    const tofCollision = dossier.acronymCollisions.find(
      (c) => c.acronym === "TOF",
    );
    expect(tofCollision?.isCrossPaper).toBe(true);
    expect(tofCollision?.scope).toBe("cross_paper");
    expect(tofCollision?.distinctMeanings).toHaveLength(2);
    expect(tofCollision?.warningMessage).toContain(
      'Cross-paper acronym collision for "TOF"',
    );
    expect(tofCollision?.warningMessage).toContain("turnover frequency");
    expect(tofCollision?.warningMessage).toContain("time-of-flight");
    expect(tofCollision?.warningMessage).toContain("kin-1");
    expect(tofCollision?.warningMessage).toContain("spec-2");

    const tofGlossary = dossier.acronymGlossary.find(
      (g) => g.acronym === "TOF",
    );
    expect(tofGlossary?.hasCollision).toBe(true);
    expect(tofGlossary?.hasCrossPaperCollision).toBe(true);
    expect(tofGlossary?.distinctDefinitionCount).toBe(2);
  });

  it("5. canonicalizes heterogeneous journal representations into unified ISO-4 venue distributions", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "p1",
        title: "Paper 1",
        journal: "Journal of the American Chemical Society",
        year: 2021,
        text: "Experimental details.",
      },
      {
        docId: "p2",
        title: "Paper 2",
        journal: "JACS",
        year: 2022,
        text: "Experimental details.",
      },
      {
        docId: "p3",
        title: "Paper 3",
        journal: "J Am Chem Soc",
        year: 2023,
        text: "Experimental details.",
      },
      {
        docId: "p4",
        title: "Paper 4",
        journal: "Angewandte Chemie International Edition",
        year: 2025,
        text: "Experimental details.",
      },
      {
        docId: "p5",
        title: "Preprint Without Journal",
        text: "Preprint manuscript.",
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs);

    expect(dossier.yearSpan).toEqual({ minYear: 2021, maxYear: 2025 });
    expect(dossier.venueDistribution).toHaveLength(2);
    expect(dossier.unspecifiedVenueDocIds).toEqual(["p5"]);

    const jacs = dossier.venueDistribution[0];
    expect(jacs.iso4Abbreviation).toBe("J. Am. Chem. Soc.");
    expect(jacs.canonicalFullTitle).toBe(
      "Journal of the American Chemical Society",
    );
    expect(jacs.paperCount).toBe(3);
    expect(jacs.shareOfCorpus).toBe(0.6);
    expect(jacs.docIds).toEqual(["p1", "p2", "p3"]);
    expect(jacs.rawVenueVariants).toEqual([
      "Journal of the American Chemical Society",
      "JACS",
      "J Am Chem Soc",
    ]);
    expect(jacs.domain).toBe("chemistry");
    expect(jacs.publisher).toBe("ACS");

    const angew = dossier.venueDistribution[1];
    expect(angew.iso4Abbreviation).toBe("Angew. Chem. Int. Ed.");
    expect(angew.paperCount).toBe(1);
    expect(angew.shareOfCorpus).toBe(0.2);

    // Verify periodless NLM option
    const nlmDossier = synthesizeLiteratureCorpusDossier(docs, {
      stripIso4Periods: true,
    });
    expect(nlmDossier.venueDistribution[0].iso4Abbreviation).toBe(
      "J Am Chem Soc",
    );
  });

  it("6. extracts, normalizes, and deduplicates international research grants across agencies", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "cn-eu-1",
        title: "Bilateral Electrocatalysis Study",
        text: [
          "Acknowledgements",
          "This work was supported by the National Natural Science Foundation of China (Grant No. 22173018),",
          "the National Key R&D Program of China (2021YFA1500700), and the European Research Council (ERC-CoG 101043210).",
        ].join("\n"),
      },
      {
        docId: "us-jp-de-2",
        title: "Joint Photoredox Consortium Study",
        text: [
          "Funding Statement: Supported by NSFC-22173018, U.S. National Science Foundation (CHE-2102405),",
          "NIH (R01GM132456), Department of Energy (DE-SC0021456), DFG (SFB 1333), and JSPS KAKENHI (JP21H01756).",
        ].join(" "),
      },
      {
        docId: "unfunded-3",
        title: "Independent Theoretical Note",
        text: "Pure mathematical derivation with no external funding disclosures.",
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs);
    const grants = dossier.grantAgencyBreakdown;

    // 8 unique grants total (NSFC 22173018 shared by both funded papers -> deduplicated to 1 unique grant, 2 mentions)
    expect(grants.fundedPaperCount).toBe(2);
    expect(grants.totalUniqueGrants).toBe(8);
    expect(grants.totalGrantMentions).toBe(9);

    expect(grants.countsByAgency).toEqual({
      NSFC: 1,
      MOST: 1,
      NSF: 1,
      NIH: 1,
      DOE: 1,
      ERC: 1,
      DFG: 1,
      JSPS: 1,
    });
    expect(grants.paperCountsByAgency.NSFC).toBe(2);

    const sharedNsfc = grants.grants.find(
      (g) => g.agency === "NSFC" && g.id === "22173018",
    );
    expect(sharedNsfc?.paperCount).toBe(2);
    expect(sharedNsfc?.docIds).toEqual(["cn-eu-1", "us-jp-de-2"]);
    expect(grants.doubleBlindRiskDocIds).toEqual(["cn-eu-1", "us-jp-de-2"]);
  });

  it("7. scores per-paper 12-point experimental reproducibility and identifies corpus-wide missing criteria", () => {
    const goldProcedure = [
      "To an oven-dried Schlenk tube under an Ar atmosphere were added 4-bromoanisole",
      "(93.5 mg, 0.50 mmol, Sigma-Aldrich, 99% purity), phenylboronic acid (73.2 mg, 0.60 mmol),",
      "Pd(OAc)2 (5.0 mol%), and K2CO3 (138 mg, 1.0 mmol) in anhydrous THF (5.0 mL).",
      "The mixture was stirred at 80 °C for 12 h, cooled to room temperature, quenched with water,",
      "extracted with EtOAc, dried over anhydrous Na2SO4, and concentrated in vacuo.",
      "The crude residue was purified by flash column chromatography on silica gel to afford",
      "4-methoxybiphenyl in 92 ± 2% isolated yield.",
    ].join(" ");

    const sketchyProcedure =
      "The reactants were mixed in THF and heated overnight to give 78% yield.";

    const dossier = synthesizeLiteratureCorpusDossier([
      {
        docId: "repro-high",
        title: "Benchmark Reproducible Synthesis",
        journal: "Org. Process Res. Dev.",
        year: 2024,
        text: goldProcedure,
      },
      {
        docId: "repro-low",
        title: "Incomplete Preliminary Communication",
        journal: "Tetrahedron Lett.",
        year: 2020,
        text: sketchyProcedure,
      },
    ]);

    expect(dossier.reproducibilityByPaper).toHaveLength(2);

    const high = dossier.reproducibilityByPaper[0];
    expect(high.docId).toBe("repro-high");
    expect(high.score).toBe(100);
    expect(high.earnedPoints).toBe(12);
    expect(high.grade).toBe("gold_standard");
    expect(high.yieldBasis).toBe("isolated");
    expect(high.missingItems).toEqual([]);

    const low = dossier.reproducibilityByPaper[1];
    expect(low.docId).toBe("repro-low");
    expect(low.score).toBeLessThan(30);
    expect(low.grade).toBe("insufficient");
    expect(low.yieldBasis).toBe("unspecified");
    expect(low.missingItems).toContain("molar_scale");
    expect(low.missingItems).toContain("catalyst_loading");
    expect(low.missingItems).toContain("time");
    expect(low.missingItems).toContain("replicate_error_bars");

    expect(dossier.reproducibilitySummary.maxScore).toBe(100);
    expect(dossier.reproducibilitySummary.minScore).toBe(low.score);
    expect(dossier.reproducibilitySummary.meanScore).toBe(
      Math.round(((100 + low.score) / 2) * 100) / 100,
    );
    expect(
      dossier.reproducibilitySummary.gradeDistribution.gold_standard,
    ).toBe(1);
    expect(dossier.reproducibilitySummary.gradeDistribution.insufficient).toBe(
      1,
    );
    expect(
      dossier.reproducibilitySummary.mostFrequentlyMissingItems.length,
    ).toBeGreaterThan(5);
  });

  it("8. aggregates in-text citation discourse intents, polarities, and contrast highlights across papers", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "cit-a",
        title: "Mechanistic Investigation A",
        text: [
          "# Introduction",
          "Transition-metal catalysis plays a crucial role in pharmaceutical synthesis [1, 2].",
          "However, conventional phosphine catalysts suffer from rapid deactivation and poor stability (Smith et al., 2021).",
          "# Methods",
          "The ligand precursor was synthesized according to the literature procedure [3].",
        ].join("\n"),
      },
      {
        docId: "cit-b",
        title: "Mechanistic Investigation B",
        text: [
          "# Results and Discussion",
          "Our measured activation barrier is in excellent agreement with previous kinetic studies (Wang & Li, 2023).",
          "In stark contrast to earlier proposals [4], no radical intermediate was detected.",
        ].join("\n"),
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs);
    const cit = dossier.citationIntentSummary;

    expect(cit.totalCitingSentences).toBe(5);
    expect(cit.intentDistribution).toEqual({
      background: 1,
      methodology: 1,
      corroboration: 1,
      contrast_limitation: 2,
    });
    expect(cit.dominantIntent).toBe("contrast_limitation");
    expect(cit.polarityDistribution.negative).toBeGreaterThanOrEqual(2);
    expect(cit.polarityDistribution.positive).toBeGreaterThanOrEqual(1);

    expect(cit.contrastHighlights).toHaveLength(2);
    const highlightDocIds = cit.contrastHighlights.map((h) => h.docId).sort();
    expect(highlightDocIds).toEqual(["cit-a", "cit-b"]);
  });

  it("9. preserves multi-page PDF form-feed provenance and detects intra-paper vs cross-paper acronym scope", () => {
    const multiPageDoc: LiteratureCorpusDocumentInput = {
      docId: "pdf-1",
      title: "Multi-Page Spectroscopy Monograph",
      text: [
        "Page 1 introduces mass spectrometry (MS) for online product monitoring.",
        "Page 2 activates 4A molecular sieves (MS) under vacuum prior to catalysis.",
      ].join("\f"),
    };

    const dossier = synthesizeLiteratureCorpusDossier([multiPageDoc]);

    expect(dossier.acronymCollisions).toHaveLength(1);
    const collision = dossier.acronymCollisions[0];
    expect(collision.acronym).toBe("MS");
    expect(collision.scope).toBe("intra_paper");
    expect(collision.isCrossPaper).toBe(false);

    const msGlossary = dossier.acronymGlossary.find((g) => g.acronym === "MS");
    expect(msGlossary?.variants[0].definingPapers[0].pageNumber).toBe(1);
    expect(msGlossary?.variants[0].definingPapers[0].provenanceTag).toBe(
      "[p.1]",
    );
    expect(msGlossary?.variants[1].definingPapers[0].pageNumber).toBe(2);
    expect(msGlossary?.variants[1].definingPapers[0].provenanceTag).toBe(
      "[p.2]",
    );
  });

  it("10. renders a publication-ready GFM Markdown synthesis report with escaped table cells and warning callouts", () => {
    const docs: readonly LiteratureCorpusDocumentInput[] = [
      {
        docId: "doc-alpha",
        title: "Ni/C | Co/C Dual-Site Catalysis",
        journal: "Nature Catalysis",
        year: 2024,
        text: [
          "Electrochemical oxygen evolution reaction (OER) was tested in water (CAS 7732-18-5) and fake CAS 7732-18-9.",
          "Supported by NSFC-22173018.",
          "In contrast to prior benchmarks [1], overpotential dropped significantly.",
        ].join(" "),
      },
      {
        docId: "doc-beta",
        title: "Optical Measurement Calibration",
        journal: "Nat. Catal.",
        year: 2025,
        text: "Signal linearity depended on optical extinction ratio (OER) calibration.",
      },
    ];

    const dossier = synthesizeLiteratureCorpusDossier(docs, {
      reportTitle: "Catalysis Review Corpus Dossier",
    });

    const md = dossier.markdownReport;
    expect(md).toContain("# Catalysis Review Corpus Dossier");
    expect(md).toContain("## Executive Corpus Overview");
    expect(md).toContain("Year span: 2024–2025");
    expect(md).toContain("| Nat. Catal. | Nature Catalysis |");
    expect(md).toContain("`7732-18-5`");
    expect(md).toContain("### Quarantined Invalid / Hallucinated CAS Candidates");
    expect(md).toContain("`7732-18-9`");
    expect(md).toContain("> [!WARNING]");
    expect(md).toContain('Cross-paper acronym collision for "OER"');
    expect(md).toContain("**NSFC**");
    // Pipe inside title must be escaped so GFM table columns do not fracture
    expect(md).toContain("Ni/C \\| Co/C Dual-Site Catalysis");
  });
});
