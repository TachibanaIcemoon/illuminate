import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type {
  CompoundSpectralFingerprint,
  LiteratureVsMeasuredDiagnosis,
  RecognizedChemicalEntity,
  ReconstructedPdfTable,
} from "./advancedLookupContracts.js";
import {
  buildFairRoCrateProvenanceBundle,
  FAIR_RO_CRATE_PATHS,
  normalizeBareDoi,
  RO_CRATE_1_1_CONTEXT,
  RO_CRATE_1_1_PROFILE_URI,
  sha256HexUtf8,
  verifyFairRoCrateBundleIntegrity,
  type FairRoCrateProvenanceInput,
} from "./fairRoCrateExporter.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";

function createSampleProvenanceInput(): FairRoCrateProvenanceInput {
  const recognizedChemicals: readonly RecognizedChemicalEntity[] = [
    {
      rawToken: "HMF",
      canonicalName: "5-Hydroxymethylfurfural",
      smiles: "OCC1=CC=C(C=O)O1",
      molecularFormula: "C6H6O3",
      role: "substrate",
      confidence: "exact-dictionary",
      pageNumber: 2,
    },
    {
      rawToken: "DFF",
      canonicalName: "2,5-Diformylfuran",
      smiles: "O=Cc1ccc(C=O)o1",
      molecularFormula: "C6H4O3",
      role: "product",
      confidence: "exact-dictionary",
      pageNumber: 2,
    },
  ];

  const reconstructedTables: readonly ReconstructedPdfTable[] = [
    {
      id: "table-1",
      paperId: "paper-1",
      paperTitle: "Selective Aerobic Oxidation of HMF over Au-Pd/TiO2",
      pageNumber: 3,
      caption: "Table 1. Catalyst screening for HMF oxidation",
      headers: ["Entry", "Catalyst", "Temp (°C)", "Yield (%)"],
      rows: [
        ["1", "Au-Pd/TiO2", "90", "94"],
        ["2", "Pd/C", "90", "72"],
      ],
      csvText: "Entry,Catalyst,Temp (°C),Yield (%)\n1,Au-Pd/TiO2,90,94",
      markdownTable:
        "| Entry | Catalyst | Temp (°C) | Yield (%) |\n| --- | --- | --- | --- |\n| 1 | Au-Pd/TiO2 | 90 | 94 |",
      reactionEntries: [
        {
          entryLabel: "1",
          substrateName: "5-Hydroxymethylfurfural",
          substrateSmiles: "OCC1=CC=C(C=O)O1",
          productName: "2,5-Diformylfuran",
          productSmiles: "O=Cc1ccc(C=O)o1",
          catalyst: "Au-Pd/TiO2",
          solvent: "MeCN",
          temperatureC: 90,
          timeHours: 4,
          yieldPercent: 94,
          selectivityPercent: 97,
        },
      ],
      recognizedChemicals: [
        {
          rawToken: "MeCN",
          canonicalName: "Acetonitrile",
          smiles: "CC#N",
          molecularFormula: "C2H3N",
          role: "solvent",
          confidence: "exact-dictionary",
          pageNumber: 3,
        },
      ],
    },
  ];

  const spectralFingerprints: readonly CompoundSpectralFingerprint[] = [
    {
      id: "fp-dff-1",
      compoundName: "2,5-Diformylfuran",
      smiles: "O=Cc1ccc(C=O)o1",
      sourceRef: "[#1 SI p.S4]",
      paperId: "paper-1",
      paperTitle: "Selective Aerobic Oxidation of HMF over Au-Pd/TiO2",
      pageNumber: 4,
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        shifts: [
          { deltaPpm: 9.84, multiplicity: "s", integrationH: 2 },
          {
            deltaPpm: 7.42,
            multiplicity: "d",
            couplingHz: [3.6],
            integrationH: 2,
          },
        ],
        rawText: "1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H), 7.42 (d, J = 3.6 Hz, 2H).",
      },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        shiftsPpm: [179.2, 154.1, 119.3],
        rawText: "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
      },
      hrms: {
        ionMode: "[M + H]+",
        formula: "C6H5O3",
        calcMz: 125.0233,
        foundMz: 125.0236,
        ppmError: 2.4,
        rawText: "HRMS (ESI-TOF) calcd 125.0233; found 125.0236.",
      },
    },
  ];

  const reactionConditions: readonly ExtractedReactionConditionRow[] = [
    {
      sourceRef: "[#1 p.3]",
      paperTitle: "Selective Aerobic Oxidation of HMF over Au-Pd/TiO2",
      doi: "10.1021/jacs.4c01234",
      paperId: "paper-1",
      pageNumber: 3,
      substrateToProduct: "HMF -> DFF",
      catalyst: "Au-Pd/TiO2",
      catalystLoadingMolPercent: 1.5,
      solvent: "MeCN",
      temperatureC: 90,
      timeHours: 4,
      yieldOrSelectivity: "94% yield, 97% selectivity",
      evidenceSnippet:
        "Reaction of HMF over Au-Pd/TiO2 (1.5 mol%) in MeCN at 90 °C for 4 h afforded DFF in 94% yield.",
    },
  ];

  const sotaBenchmark: LiteratureVsMeasuredDiagnosis = {
    topicTitle: "Aerobic HMF Oxidation to DFF",
    literatureBestYield: 94,
    literatureBestRef: "10.1021/jacs.4c01234",
    literatureBestConditionSummary: "Au-Pd/TiO2, MeCN, 90 °C, 4 h",
    measuredBestYield: 96.5,
    measuredBestRunId: "bo-run-07",
    measuredBestConditionSummary: "Au-Pd/TiO2, MeCN, 95 °C, 3.5 h",
    yieldDeltaPercent: 2.5,
    status: "surpassed_sota",
    diagnosticInsights: [
      "Measured BO run bo-run-07 surpasses best reported literature yield by +2.5%.",
    ],
    discussionDraftParagraph:
      "Under Bayesian-optimized conditions (95 °C, 3.5 h), DFF yield reached 96.5%, exceeding the 94% literature SOTA.",
    literaturePoints: [
      {
        id: "sota-1",
        sourceRef: "[#1]",
        paperTitle: "Selective Aerobic Oxidation of HMF over Au-Pd/TiO2",
        doi: "10.1021/jacs.4c01234",
        catalyst: "Au-Pd/TiO2",
        solvent: "MeCN",
        temperatureC: 90,
        timeHours: 4,
        yieldPercent: 94,
        selectivityPercent: 97,
      },
    ],
    measuredPoints: [
      {
        runId: "bo-run-07",
        label: "BO Iteration #7",
        source: "optimization",
        temperatureC: 95,
        timeHours: 3.5,
        catalyst: "Au-Pd/TiO2",
        solvent: "MeCN",
        yieldPercent: 96.5,
        selectivityPercent: 98.1,
      },
    ],
  };

  return {
    projectId: "proj-hmf-2026",
    projectName: "Biomass Furfural Selective Oxidation",
    createdAtIso: "2026-12-17T12:00:00.000Z",
    topicQuery: "HMF aerobic oxidation DFF Au-Pd catalyst",
    citations: [
      {
        doi: "10.1021/jacs.4c01234",
        title: "Selective Aerobic Oxidation of HMF over Au-Pd/TiO2",
        authors: ["Alice Zhang", "Bob Chen"],
        year: 2024,
        journal: "Journal of the American Chemical Society",
        isOpenAccess: true,
        isRetracted: false,
      },
      {
        doi: "https://doi.org/10.1039/d3gc09999a",
        title: "Legacy Catalyst Claim with Unreproducible Mass Balance",
        authors: ["Carl Roe"],
        year: 2023,
        journal: "Green Chemistry",
        isOpenAccess: false,
        isRetracted: true,
      },
    ],
    reconstructedTables,
    recognizedChemicals,
    spectralFingerprints,
    reactionConditions,
    sotaBenchmark,
    optimalRuns: [
      {
        runId: "bo-run-07",
        method: "BO",
        label: "qEHVI Optimal Run #7",
        parameters: {
          temperatureC: 95,
          timeHours: 3.5,
          catalystMolPct: 1.5,
        },
        yieldPercent: 96.5,
        selectivityPercent: 98.1,
      },
    ],
  };
}

describe("Pure-TS RFC 6234 SHA-256 & W3C RO-Crate 1.1 Reproducibility Exporter", () => {
  it("matches NIST FIPS 180-4 / RFC 6234 official SHA-256 test vectors including 'abc'", () => {
    expect(sha256HexUtf8("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256HexUtf8("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(
      sha256HexUtf8(
        "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      ),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(
      sha256HexUtf8(
        "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
      ),
    ).toBe("cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1");
  });

  it("matches Node crypto SHA-256 across 55/56/64/128-byte block boundaries and multi-byte UTF-8 scientific text", () => {
    const edgeInputs = [
      "a".repeat(55), // exact 1-block max payload before 2-block spill
      "a".repeat(56), // spills length into 2nd 64-byte block
      "a".repeat(63),
      "a".repeat(64), // exact 64-byte block boundary
      "a".repeat(65),
      "a".repeat(128),
      "1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H), ¹³C NMR CO₂ ± 0.2% — 催化氧化产率 96.5% 🧪",
      JSON.stringify({ smiles: "O=Cc1ccc(C=O)o1", note: "双盲合规与溯源归档" }),
    ];

    for (const sample of edgeInputs) {
      const expected = createHash("sha256").update(sample, "utf8").digest("hex");
      expect(sha256HexUtf8(sample)).toBe(expected);
    }
  });

  it("normalizes bare, URL-prefixed, and doi:-prefixed DOI strings cleanly", () => {
    expect(normalizeBareDoi("10.1021/jacs.4c01234")).toBe("10.1021/jacs.4c01234");
    expect(normalizeBareDoi("https://doi.org/10.1021/jacs.4c01234")).toBe(
      "10.1021/jacs.4c01234",
    );
    expect(normalizeBareDoi("http://dx.doi.org/10.1039/d3gc09999a ")).toBe(
      "10.1039/d3gc09999a",
    );
    expect(normalizeBareDoi("DOI: 10.1002/anie.202400001")).toBe(
      "10.1002/anie.202400001",
    );
    expect(normalizeBareDoi("   ")).toBeUndefined();
  });

  it("generates all 6 FAIR archive files with valid W3C RO-Crate 1.1 @context and root Dataset graph", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());

    expect(Object.keys(bundle.files).sort()).toEqual(
      [
        FAIR_RO_CRATE_PATHS.auditSummary,
        FAIR_RO_CRATE_PATHS.literatureEvidence,
        FAIR_RO_CRATE_PATHS.roCrateMetadata,
        FAIR_RO_CRATE_PATHS.sha256Sums,
        FAIR_RO_CRATE_PATHS.sotaBenchmark,
        FAIR_RO_CRATE_PATHS.spectralAndSmiles,
      ].sort(),
    );

    const parsedRoCrate = JSON.parse(
      bundle.files[FAIR_RO_CRATE_PATHS.roCrateMetadata]!,
    );
    expect(parsedRoCrate["@context"]).toBe(RO_CRATE_1_1_CONTEXT);
    expect(Array.isArray(parsedRoCrate["@graph"])).toBe(true);

    const graph = parsedRoCrate["@graph"] as Array<Record<string, unknown>>;
    const descriptor = graph.find(
      (n) => n["@id"] === FAIR_RO_CRATE_PATHS.roCrateMetadata,
    );
    expect(descriptor).toMatchObject({
      "@id": "ro-crate-metadata.json",
      "@type": "CreativeWork",
      conformsTo: { "@id": RO_CRATE_1_1_PROFILE_URI },
      about: { "@id": "./" },
    });

    const rootDataset = graph.find((n) => n["@id"] === "./");
    expect(rootDataset).toMatchObject({
      "@id": "./",
      "@type": "Dataset",
      identifier: "proj-hmf-2026",
      name: "Biomass Furfural Selective Oxidation",
      datePublished: "2026-12-17T12:00:00.000Z",
      keywords: "HMF aerobic oxidation DFF Au-Pd catalyst",
    });
  });

  it("emits ScholarlyArticle nodes with canonical https://doi.org/<doi> @id URIs and retraction metadata", () => {
    const input = createSampleProvenanceInput();
    const withDuplicateAndMissingDoi: FairRoCrateProvenanceInput = {
      ...input,
      citations: [
        ...input.citations,
        // Duplicate of first citation with URL prefix -> must deduplicate in @graph
        {
          doi: "https://doi.org/10.1021/jacs.4c01234",
          title: "Duplicate Citation Entry",
          authors: ["Alice Zhang"],
        },
        // Preprint / bench note without DOI -> deterministic fragment @id
        {
          title: "Internal Bench Note without DOI",
          authors: ["Dana Li"],
          year: 2026,
        },
      ],
    };

    const bundle = buildFairRoCrateProvenanceBundle(withDuplicateAndMissingDoi);
    const articles = bundle.roCrateMetadataJsonLd["@graph"].filter(
      (node) => node["@type"] === "ScholarlyArticle",
    );

    expect(articles).toHaveLength(3);
    const jacsNode = articles.find(
      (a) => a["@id"] === "https://doi.org/10.1021/jacs.4c01234",
    );
    expect(jacsNode).toBeDefined();
    expect(jacsNode?.isAccessibleForFree).toBe(true);
    expect(jacsNode?.creativeWorkStatus).toBe("Published");

    const retractedNode = articles.find(
      (a) => a["@id"] === "https://doi.org/10.1039/d3gc09999a",
    );
    expect(retractedNode).toBeDefined();
    expect(retractedNode?.isRetracted).toBe(true);
    expect(retractedNode?.creativeWorkStatus).toBe("Retracted");

    const noDoiNode = articles.find((a) =>
      a["@id"].startsWith("#scholarly-article-"),
    );
    expect(noDoiNode).toBeDefined();
    expect(noDoiNode?.name).toBe("Internal Bench Note without DOI");
  });

  it("deduplicates ChemicalSubstance SMILES entities across OCSR, reconstructed tables, and SI fingerprints", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());
    const chemNodes = bundle.roCrateMetadataJsonLd["@graph"].filter(
      (node) => node["@type"] === "ChemicalSubstance",
    );

    // Unique SMILES: CC#N (MeCN), O=Cc1ccc(C=O)o1 (DFF), OCC1=CC=C(C=O)O1 (HMF)
    expect(chemNodes).toHaveLength(3);
    const smilesList = chemNodes.map((n) => n.smiles);
    expect(smilesList).toEqual([
      "CC#N",
      "O=Cc1ccc(C=O)o1",
      "OCC1=CC=C(C=O)O1",
    ]);

    const dffNode = chemNodes.find((n) => n.smiles === "O=Cc1ccc(C=O)o1");
    expect(dffNode?.name).toBe("2,5-Diformylfuran");
    expect(dffNode?.molecularFormula).toBe("C6H4O3");
  });

  it("embeds File entities in @graph carrying exact sha256 digests and encodingFormat", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());
    const fileNodes = bundle.roCrateMetadataJsonLd["@graph"].filter(
      (node) => node["@type"] === "File",
    );

    expect(fileNodes).toHaveLength(3);
    for (const fileNode of fileNodes) {
      const relPath = fileNode["@id"];
      const content = bundle.files[relPath];
      expect(typeof content).toBe("string");
      expect(fileNode.encodingFormat).toBe("application/json");
      expect(fileNode.sha256).toBe(sha256HexUtf8(content!));
      expect(fileNode.contentSize).toBe(
        String(new TextEncoder().encode(content!).byteLength),
      );
    }
  });

  it("generates sha256sum -c compatible SHA256SUMS.txt and passes round-trip verifyFairRoCrateBundleIntegrity", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());
    const lines = bundle.sha256SumsText.trim().split("\n");
    expect(lines).toHaveLength(5);

    for (const line of lines) {
      expect(line).toMatch(/^[0-9a-f]{64} {2}\S+$/);
    }
    expect(bundle.sha256SumsText).toContain(
      `  ${FAIR_RO_CRATE_PATHS.roCrateMetadata}`,
    );

    const integrity = verifyFairRoCrateBundleIntegrity(bundle);
    expect(integrity).toEqual({
      valid: true,
      checkedCount: 5,
      tamperedFiles: [],
    });
  });

  it("detects a 1-byte modification in datapackage-artifacts/literature-evidence.json", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());
    const original = bundle.files[FAIR_RO_CRATE_PATHS.literatureEvidence]!;
    const tampered = original.replace('"94% yield', '"95% yield');
    expect(tampered).not.toBe(original);

    const verification = verifyFairRoCrateBundleIntegrity({
      files: {
        ...bundle.files,
        [FAIR_RO_CRATE_PATHS.literatureEvidence]: tampered,
      },
    });

    expect(verification.valid).toBe(false);
    expect(verification.checkedCount).toBe(5);
    expect(verification.tamperedFiles).toEqual([
      FAIR_RO_CRATE_PATHS.literatureEvidence,
    ]);
  });

  it("detects 1-byte tampering in ro-crate-metadata.json and AUDIT_SUMMARY.md", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());
    const origMeta = bundle.files[FAIR_RO_CRATE_PATHS.roCrateMetadata]!;
    const origAudit = bundle.files[FAIR_RO_CRATE_PATHS.auditSummary]!;

    const tamperedMeta = `${origMeta.slice(0, -2)} \n`;
    const tamperedAudit = origAudit.replace("96.5%", "96.4%");

    const verification = verifyFairRoCrateBundleIntegrity({
      files: {
        ...bundle.files,
        [FAIR_RO_CRATE_PATHS.roCrateMetadata]: tamperedMeta,
        [FAIR_RO_CRATE_PATHS.auditSummary]: tamperedAudit,
      },
    });

    expect(verification.valid).toBe(false);
    expect(verification.tamperedFiles).toEqual([
      FAIR_RO_CRATE_PATHS.auditSummary,
      FAIR_RO_CRATE_PATHS.roCrateMetadata,
    ]);
  });

  it("flags deleted artifacts, unlisted injected files, and missing/corrupted SHA256SUMS.txt", () => {
    const bundle = buildFairRoCrateProvenanceBundle(createSampleProvenanceInput());

    // 1. Deleted sota-benchmark.json + injected rogue file
    const mutatedFiles: Record<string, string> = {
      ...bundle.files,
      "datapackage-artifacts/injected-rogue.json": '{"rogue":true}',
    };
    delete mutatedFiles[FAIR_RO_CRATE_PATHS.sotaBenchmark];

    const res1 = verifyFairRoCrateBundleIntegrity({ files: mutatedFiles });
    expect(res1.valid).toBe(false);
    expect(res1.tamperedFiles).toEqual([
      "datapackage-artifacts/injected-rogue.json",
      FAIR_RO_CRATE_PATHS.sotaBenchmark,
    ]);

    // 2. Missing or malformed SHA256SUMS.txt
    const res2 = verifyFairRoCrateBundleIntegrity({
      files: { ...bundle.files, [FAIR_RO_CRATE_PATHS.sha256Sums]: "corrupted-line" },
    });
    expect(res2.valid).toBe(false);
    expect(res2.tamperedFiles).toContain(FAIR_RO_CRATE_PATHS.sha256Sums);
  });

  it("produces bit-for-bit identical deterministic digests and embeds rootMerkleSha256 in AUDIT_SUMMARY.md", () => {
    const inputA = createSampleProvenanceInput();
    const inputB: FairRoCrateProvenanceInput = {
      ...createSampleProvenanceInput(),
      optimalRuns: [
        {
          runId: "bo-run-07",
          method: "BO",
          label: "qEHVI Optimal Run #7",
          // Reordered parameter keys must still serialize to identical JSON and SHA-256
          parameters: {
            catalystMolPct: 1.5,
            timeHours: 3.5,
            temperatureC: 95,
          },
          yieldPercent: 96.5,
          selectivityPercent: 98.1,
        },
      ],
    };

    const bundleA = buildFairRoCrateProvenanceBundle(inputA);
    const bundleB = buildFairRoCrateProvenanceBundle(inputB);

    expect(bundleA.rootMerkleSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(bundleA.rootMerkleSha256).toBe(bundleB.rootMerkleSha256);
    expect(bundleA.manifestSha256).toBe(bundleB.manifestSha256);
    expect(bundleA.auditSummaryMarkdown).toContain(bundleA.rootMerkleSha256);
    expect(bundleA.auditSummaryMarkdown).toContain("Retraction Alert");
  });
});
