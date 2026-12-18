import { describe, expect, it } from "vitest";
import {
  SCIENTIFIC_ENGINE_CATALOG,
  invokeScientificSuiteEngine,
} from "../scientificEngineCatalog.js";
import {
  LITERATURE_AND_BIO_PRESETS,
  type EnginePresetSpec,
} from "./literatureAndBioPresets.js";

describe("LITERATURE_AND_BIO_PRESETS (Slice 1: literature-intel + bio-manuscript)", () => {
  it("covers all 32 engines across literature-intel (16) and bio-manuscript (16) with zero missing or duplicate IDs", () => {
    expect(LITERATURE_AND_BIO_PRESETS).toHaveLength(32);

    const litPresets = LITERATURE_AND_BIO_PRESETS.filter(
      (p) => p.domain === "literature-intel",
    );
    const bioPresets = LITERATURE_AND_BIO_PRESETS.filter(
      (p) => p.domain === "bio-manuscript",
    );
    expect(litPresets).toHaveLength(16);
    expect(bioPresets).toHaveLength(16);

    const expectedCatalogEntries = SCIENTIFIC_ENGINE_CATALOG.filter(
      (entry) =>
        entry.domain === "literature-intel" || entry.domain === "bio-manuscript",
    );
    expect(expectedCatalogEntries).toHaveLength(32);

    const presetById = new Map<string, EnginePresetSpec>();
    for (const spec of LITERATURE_AND_BIO_PRESETS) {
      expect(presetById.has(spec.engineId)).toBe(false);
      presetById.set(spec.engineId, spec);
    }

    for (const entry of expectedCatalogEntries) {
      const spec = presetById.get(entry.id);
      expect(spec, `Missing preset for engine "${entry.id}"`).toBeDefined();
      expect(spec?.domain).toBe(entry.domain);
      expect(spec?.defaultFunction).toBe(entry.defaultFunction);
    }
  });

  it("provides authentic Chinese labels, descriptions, positional args, and Chinese parameterHints for every preset", () => {
    const cjkRegex = /[\u4e00-\u9fff]/;

    for (const spec of LITERATURE_AND_BIO_PRESETS) {
      expect(spec.labelZh.trim().length).toBeGreaterThan(4);
      expect(cjkRegex.test(spec.labelZh)).toBe(true);

      expect(spec.descriptionZh.trim().length).toBeGreaterThan(10);
      expect(cjkRegex.test(spec.descriptionZh)).toBe(true);

      expect(Array.isArray(spec.args)).toBe(true);
      expect(spec.args.length).toBeGreaterThan(0);

      expect(spec.parameterHints.length).toBeGreaterThan(0);
      for (const hint of spec.parameterHints) {
        expect(hint.name.trim().length).toBeGreaterThan(0);
        expect(hint.labelZh.trim().length).toBeGreaterThan(1);
        expect(cjkRegex.test(hint.labelZh)).toBe(true);
        if (hint.unit !== undefined) {
          expect(hint.unit.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("executes all 32 EnginePresetSpec entries cleanly through invokeScientificSuiteEngine", async () => {
    for (const spec of LITERATURE_AND_BIO_PRESETS) {
      const response = await invokeScientificSuiteEngine({
        engineId: spec.engineId,
        functionName: spec.defaultFunction,
        args: spec.args,
      });

      expect(response.engineId).toBe(spec.engineId);
      expect(response.domain).toBe(spec.domain);
      expect(response.functionName).toBe(spec.defaultFunction);
      expect(response.result).toBeDefined();
      expect(response.result).not.toBeNull();
    }
  });

  it("produces scientifically accurate bibliometric, statistical, and compliance outputs for literature-intel presets", async () => {
    const bradfordSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "bradfordLotkaZipf",
    )!;
    const bradfordRes = await invokeScientificSuiteEngine({
      engineId: bradfordSpec.engineId,
      functionName: bradfordSpec.defaultFunction,
      args: bradfordSpec.args,
    });
    const bradford = bradfordRes.result as {
      totalJournals: number;
      totalArticles: number;
      bradfordMultiplier: number;
    };
    expect(bradford.totalJournals).toBe(15);
    expect(bradford.totalArticles).toBe(230);
    expect(bradford.bradfordMultiplier).toBeGreaterThan(1.5);

    const casSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "casRegistryValidator",
    )!;
    const casRes = await invokeScientificSuiteEngine({
      engineId: casSpec.engineId,
      functionName: casSpec.defaultFunction,
      args: casSpec.args,
    });
    expect(casRes.result).toMatchObject({
      valid: true,
      normalized: "50-78-2",
      expectedCheckDigit: 2,
    });

    const reproSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "experimentalReproScorer",
    )!;
    const reproRes = await invokeScientificSuiteEngine({
      engineId: reproSpec.engineId,
      functionName: reproSpec.defaultFunction,
      args: reproSpec.args,
    });
    expect(reproRes.result).toMatchObject({
      score: 100,
      earnedPoints: 12,
      maxPoints: 12,
      grade: "gold_standard",
    });

    const unitSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "unitDimensionalNormalizer",
    )!;
    const unitRes = await invokeScientificSuiteEngine({
      engineId: unitSpec.engineId,
      functionName: unitSpec.defaultFunction,
      args: unitSpec.args,
    });
    const unitDetail = unitRes.result as { convertedValue: number; bridge: string };
    expect(unitDetail.convertedValue).toBeCloseTo(120.6067, 3);
    expect(unitDetail.bridge).toBe("avogadro_constant");
  });

  it("renders companion SVG previews automatically for SVG-capable literature-intel and bio-manuscript presets", async () => {
    const svgEngineIds = [
      "metaAnalysisForestPlot",
      "funnelEggerBias",
      "orcIdCreditMatrix",
      "prisma2020FlowSvg",
      "doseResponse4PlSynergy",
      "itcWisemanBindingIsotherm",
      "kendrickMassDefectPolymer",
    ];

    for (const engineId of svgEngineIds) {
      const spec = LITERATURE_AND_BIO_PRESETS.find((p) => p.engineId === engineId)!;
      const response = await invokeScientificSuiteEngine({
        engineId: spec.engineId,
        functionName: spec.defaultFunction,
        args: spec.args,
      });
      expect(
        response.svgPreview,
        `Expected svgPreview for "${engineId}"`,
      ).toBeDefined();
      expect(response.svgPreview?.startsWith("<svg")).toBe(true);
    }
  });

  it("produces physically consistent chemical biology, HRMS, safety, and TEA results for bio-manuscript presets", async () => {
    const msSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "msNeutralLossAdductMatrix",
    )!;
    const msRes = await invokeScientificSuiteEngine({
      engineId: msSpec.engineId,
      functionName: msSpec.defaultFunction,
      args: msSpec.args,
    });
    const msNetwork = msRes.result as {
      bestNeutralCandidate: { neutralMassDa: number; adductLabels: string[] } | null;
      neutralLossMatches: unknown[];
    };
    expect(msNetwork.bestNeutralCandidate).not.toBeNull();
    expect(msNetwork.bestNeutralCandidate!.neutralMassDa).toBeCloseTo(251.1521, 3);
    expect(msNetwork.neutralLossMatches.length).toBeGreaterThanOrEqual(3);

    const acsSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "acsExperimentalProseFormatter",
    )!;
    const acsRes = await invokeScientificSuiteEngine({
      engineId: acsSpec.engineId,
      functionName: acsSpec.defaultFunction,
      args: acsSpec.args,
    });
    const acsFormatted = acsRes.result as {
      jocText: string;
      audit: { isPublicationReady: boolean; errors: string[] };
    };
    expect(acsFormatted.audit.errors).toEqual([]);
    expect(acsFormatted.audit.isPublicationReady).toBe(true);
    expect(acsFormatted.jocText).toContain("4-Methoxybiphenyl");

    const ghsSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "ghsChemicalIncompatibilityMatrix",
    )!;
    const ghsRes = await invokeScientificSuiteEngine({
      engineId: ghsSpec.engineId,
      functionName: ghsSpec.defaultFunction,
      args: ghsSpec.args,
    });
    const ghsReport = ghsRes.result as {
      overallSeverity: string;
      isSafeToMix: boolean;
      peroxideWarnings: unknown[];
    };
    expect(ghsReport.isSafeToMix).toBe(false);
    expect(ghsReport.overallSeverity).toBe("CRITICAL");
    expect(ghsReport.peroxideWarnings.length).toBeGreaterThanOrEqual(1);

    const teaSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "earlyStageCatalystTeaCarbon",
    )!;
    const teaRes = await invokeScientificSuiteEngine({
      engineId: teaSpec.engineId,
      functionName: teaSpec.defaultFunction,
      args: teaSpec.args,
    });
    const teaReport = teaRes.result as {
      totalVariableCostUsdPerKg: number;
      grossMarginPercent: number;
      feasibilityStatus: string;
    };
    expect(teaReport.totalVariableCostUsdPerKg).toBeGreaterThan(0);
    expect(teaReport.grossMarginPercent).toBeGreaterThan(35);
    expect(teaReport.feasibilityStatus).toBe("viable");
  });

  it("verifies lossless preprint-to-journal upgrade and 96-well BCA microplate calibration accuracy", async () => {
    const bibSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "bibliographyPreprintUpgrader",
    )!;
    const bibRes = await invokeScientificSuiteEngine({
      engineId: bibSpec.engineId,
      functionName: bibSpec.defaultFunction,
      args: bibSpec.args,
    });
    const bibReport = bibRes.result as {
      summary: { upgradedPreprintCount: number; preservedPdfCount: number };
    };
    expect(bibReport.summary.upgradedPreprintCount).toBe(1);
    expect(bibReport.summary.preservedPdfCount).toBe(1);

    const plateSpec = LITERATURE_AND_BIO_PRESETS.find(
      (p) => p.engineId === "colorimetricMicroplateAssay",
    )!;
    const plateRes = await invokeScientificSuiteEngine({
      engineId: plateSpec.engineId,
      functionName: plateSpec.defaultFunction,
      args: plateSpec.args,
    });
    const plateReport = plateRes.result as {
      standardCurve: { rSquared: number };
      samples: Array<{ sampleId: string; dilutionCorrectedConcentration: number }>;
    };
    expect(plateReport.standardCurve.rSquared).toBeGreaterThan(0.999);
    expect(plateReport.samples).toHaveLength(2);
    expect(plateReport.samples[0]!.dilutionCorrectedConcentration).toBeGreaterThan(1500);
  });
});
