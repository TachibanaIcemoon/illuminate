import { describe, expect, it } from "vitest";
import {
  invokeScientificSuiteEngine,
  SCIENTIFIC_ENGINE_CATALOG,
} from "../scientificEngineCatalog.js";
import {
  CHEMINFO_AND_CHEMOMETRICS_PRESETS,
  type EnginePresetSpec,
} from "./cheminfoAndChemometricsPresets.js";

describe("CHEMINFO_AND_CHEMOMETRICS_PRESETS", () => {
  it("covers all 32 cheminfo (16) and chemometrics (16) engines with exact catalog alignment", () => {
    expect(CHEMINFO_AND_CHEMOMETRICS_PRESETS).toHaveLength(32);

    const cheminfoSpecs = CHEMINFO_AND_CHEMOMETRICS_PRESETS.filter(
      (spec) => spec.domain === "cheminfo",
    );
    const chemometricsSpecs = CHEMINFO_AND_CHEMOMETRICS_PRESETS.filter(
      (spec) => spec.domain === "chemometrics",
    );
    expect(cheminfoSpecs).toHaveLength(16);
    expect(chemometricsSpecs).toHaveLength(16);

    const expectedCatalogEntries = SCIENTIFIC_ENGINE_CATALOG.filter(
      (entry) => entry.domain === "cheminfo" || entry.domain === "chemometrics",
    );
    expect(expectedCatalogEntries).toHaveLength(32);

    const presetById = new Map<string, EnginePresetSpec>(
      CHEMINFO_AND_CHEMOMETRICS_PRESETS.map((spec) => [spec.engineId, spec]),
    );
    expect(presetById.size).toBe(32);

    for (const catalogEntry of expectedCatalogEntries) {
      const preset = presetById.get(catalogEntry.id);
      expect(preset, `missing preset for ${catalogEntry.id}`).toBeDefined();
      expect(preset!.domain).toBe(catalogEntry.domain);
      expect(preset!.defaultFunction).toBe(catalogEntry.defaultFunction);
      expect(catalogEntry.exportedFunctions).toContain(preset!.defaultFunction);
    }
  });

  it("provides authentic Chinese labels, descriptions, parameterHints, and JSON-serializable args for every preset", () => {
    const chineseCharRegex = /[\u4e00-\u9fff]/;

    for (const spec of CHEMINFO_AND_CHEMOMETRICS_PRESETS) {
      expect(spec.labelZh.trim().length).toBeGreaterThanOrEqual(8);
      expect(chineseCharRegex.test(spec.labelZh)).toBe(true);

      expect(spec.descriptionZh.trim().length).toBeGreaterThanOrEqual(16);
      expect(chineseCharRegex.test(spec.descriptionZh)).toBe(true);

      expect(Array.isArray(spec.args)).toBe(true);
      expect(spec.args.length).toBeGreaterThan(0);

      // Must round-trip cleanly through JSON without function closures or lossy values
      const roundTripped = JSON.parse(JSON.stringify(spec.args)) as unknown[];
      expect(roundTripped).toEqual(spec.args);

      expect(spec.parameterHints.length).toBeGreaterThan(0);
      for (const hint of spec.parameterHints) {
        expect(hint.name.trim().length).toBeGreaterThan(0);
        expect(chineseCharRegex.test(hint.labelZh)).toBe(true);
        if (hint.unit !== undefined) {
          expect(hint.unit.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("executes all 32 presets cleanly through invokeScientificSuiteEngine and returns defined results", async () => {
    for (const spec of CHEMINFO_AND_CHEMOMETRICS_PRESETS) {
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

  it("produces physically and chemically accurate outputs across representative cheminfo presets", async () => {
    const byId = new Map(
      CHEMINFO_AND_CHEMOMETRICS_PRESETS.map((s) => [s.engineId, s]),
    );

    const smilesResp = await invokeScientificSuiteEngine({
      engineId: "smilesMolecularGraph",
      functionName: byId.get("smilesMolecularGraph")!.defaultFunction,
      args: byId.get("smilesMolecularGraph")!.args,
    });
    const smilesGraph = smilesResp.result as {
      hillFormula: string;
      ringCount: number;
      isValidValence: boolean;
    };
    expect(smilesGraph.hillFormula).toBe("C17H18FN3O3");
    expect(smilesGraph.ringCount).toBe(4);
    expect(smilesGraph.isValidValence).toBe(true);

    const redoxResp = await invokeScientificSuiteEngine({
      engineId: "algebraicRedoxBalancer",
      functionName: byId.get("algebraicRedoxBalancer")!.defaultFunction,
      args: byId.get("algebraicRedoxBalancer")!.args,
    });
    const redoxResult = redoxResp.result as {
      isChargeBalanced: boolean;
      isRedox: boolean;
      electronsTransferred: number;
    };
    expect(redoxResult.isChargeBalanced).toBe(true);
    expect(redoxResult.isRedox).toBe(true);
    expect(redoxResult.electronsTransferred).toBe(12);

    const pgResp = await invokeScientificSuiteEngine({
      engineId: "protectingGroupOrthogonality",
      functionName: byId.get("protectingGroupOrthogonality")!.defaultFunction,
      args: byId.get("protectingGroupOrthogonality")!.args,
    });
    const pgPlan = pgResp.result as {
      feasible: boolean;
      steps: readonly { targetGroupId: string; conditionId: string }[];
    };
    expect(pgPlan.feasible).toBe(true);
    expect(pgPlan.steps).toHaveLength(4);

    const admeResp = await invokeScientificSuiteEngine({
      engineId: "admeLipinskiTpsaLogp",
      functionName: byId.get("admeLipinskiTpsaLogp")!.defaultFunction,
      args: byId.get("admeLipinskiTpsaLogp")!.args,
    });
    const adme = admeResp.result as {
      formula: string;
      tpsa: number;
      qed: number;
      lipinski: { passes: boolean };
    };
    expect(adme.formula).toBe("C17H14F3N3O2S");
    expect(adme.tpsa).toBeGreaterThan(60);
    expect(adme.qed).toBeGreaterThan(0.5);
    expect(adme.lipinski.passes).toBe(true);
  });

  it("produces statistically rigorous outputs and companion SVG previews across representative chemometrics presets", async () => {
    const byId = new Map(
      CHEMINFO_AND_CHEMOMETRICS_PRESETS.map((s) => [s.engineId, s]),
    );

    const pcaResp = await invokeScientificSuiteEngine({
      engineId: "pcaJacobiScoresLoadings",
      functionName: byId.get("pcaJacobiScoresLoadings")!.defaultFunction,
      args: byId.get("pcaJacobiScoresLoadings")!.args,
    });
    expect(pcaResp.svgPreview).toBeDefined();
    expect(pcaResp.svgPreview!.startsWith("<svg")).toBe(true);

    const rsmResp = await invokeScientificSuiteEngine({
      engineId: "rsmBoxBehnkenCcdContour",
      functionName: byId.get("rsmBoxBehnkenCcdContour")!.defaultFunction,
      args: byId.get("rsmBoxBehnkenCcdContour")!.args,
    });
    const rsmReport = rsmResp.result as {
      stationaryPoint: { classification: string; predictedResponse: number };
      contourSvg: string | null;
    };
    expect(rsmReport.stationaryPoint.classification).toBe("maximum");
    expect(rsmReport.stationaryPoint.predictedResponse).toBeGreaterThan(92);
    expect(rsmResp.svgPreview?.startsWith("<svg")).toBe(true);

    const qcResp = await invokeScientificSuiteEngine({
      engineId: "shewhartEwmaQcChart",
      functionName: byId.get("shewhartEwmaQcChart")!.defaultFunction,
      args: byId.get("shewhartEwmaQcChart")!.args,
    });
    expect(qcResp.svgPreview).toBeDefined();
    expect(qcResp.svgPreview!.startsWith("<svg")).toBe(true);

    const fedorovResp = await invokeScientificSuiteEngine({
      engineId: "fedorovDOptimalDesign",
      functionName: byId.get("fedorovDOptimalDesign")!.defaultFunction,
      args: byId.get("fedorovDOptimalDesign")!.args,
    });
    const fedorov = fedorovResp.result as {
      nRuns: number;
      excludedCandidates: readonly unknown[];
      dEfficiency: number;
    };
    expect(fedorov.nRuns).toBe(10);
    expect(fedorov.excludedCandidates.length).toBeGreaterThan(0);
    expect(fedorov.dEfficiency).toBeGreaterThan(0.5);
  });

  it("maintains strict determinism when re-invoking seeded stochastic chemometrics presets (GUM MC & BCa Bootstrap)", async () => {
    const byId = new Map(
      CHEMINFO_AND_CHEMOMETRICS_PRESETS.map((s) => [s.engineId, s]),
    );

    for (const engineId of [
      "isoGumUncertaintyPropagator",
      "seededBootstrapPermutation",
    ]) {
      const spec = byId.get(engineId)!;
      const runA = await invokeScientificSuiteEngine({
        engineId: spec.engineId,
        functionName: spec.defaultFunction,
        args: JSON.parse(JSON.stringify(spec.args)) as unknown[],
      });
      const runB = await invokeScientificSuiteEngine({
        engineId: spec.engineId,
        functionName: spec.defaultFunction,
        args: JSON.parse(JSON.stringify(spec.args)) as unknown[],
      });
      expect(runA.result).toEqual(runB.result);
    }
  });

  it("verifies synthesis & solution-chemistry numerical accuracy on workup, buffer, Hansen, photoredox, and Schlenk presets", async () => {
    const byId = new Map(
      CHEMINFO_AND_CHEMOMETRICS_PRESETS.map((s) => [s.engineId, s]),
    );

    const bufferResp = await invokeScientificSuiteEngine({
      engineId: "bufferHendersonSpeciation",
      functionName: byId.get("bufferHendersonSpeciation")!.defaultFunction,
      args: byId.get("bufferHendersonSpeciation")!.args,
    });
    const bufferRecipe = bufferResp.result as {
      targetPh: number;
      drySolidRecipe: { naclMassGrams: number; acidMassGrams: number; baseMassGrams: number };
    };
    expect(bufferRecipe.targetPh).toBe(7.4);
    expect(bufferRecipe.drySolidRecipe.naclMassGrams).toBeGreaterThan(7.9);
    expect(bufferRecipe.drySolidRecipe.acidMassGrams).toBeGreaterThan(0);
    expect(bufferRecipe.drySolidRecipe.baseMassGrams).toBeGreaterThan(0);

    const hansenResp = await invokeScientificSuiteEngine({
      engineId: "hansenSolubilityBlend",
      functionName: byId.get("hansenSolubilityBlend")!.defaultFunction,
      args: byId.get("hansenSolubilityBlend")!.args,
    });
    const blends = hansenResp.result as ReadonlyArray<{
      red: number;
      isInsideSphere: boolean;
      miscible: boolean;
    }>;
    expect(blends.length).toBeGreaterThan(0);
    expect(blends[0]!.isInsideSphere).toBe(true);
    expect(blends[0]!.miscible).toBe(true);
    expect(blends[0]!.red).toBeLessThan(1.0);

    const schlenkResp = await invokeScientificSuiteEngine({
      engineId: "schlenkTraceImpurityQuench",
      functionName: byId.get("schlenkTraceImpurityQuench")!.defaultFunction,
      args: byId.get("schlenkTraceImpurityQuench")!.args,
    });
    const schlenk = schlenkResp.result as {
      sieveRecommendation: { recommendedSieveType: string; dryingRequired: boolean };
    };
    expect(schlenk.sieveRecommendation.dryingRequired).toBe(true);
    expect(schlenk.sieveRecommendation.recommendedSieveType).toBe("3A");

    const photoredoxResp = await invokeScientificSuiteEngine({
      engineId: "photoredoxCatalystMatcher",
      functionName: byId.get("photoredoxCatalystMatcher")!.defaultFunction,
      args: byId.get("photoredoxCatalystMatcher")!.args,
    });
    const photoredox = photoredoxResp.result as {
      feasibleMatches: readonly { isFeasible: boolean }[];
    };
    expect(photoredox.feasibleMatches.length).toBeGreaterThan(0);
    expect(photoredox.feasibleMatches[0]!.isFeasible).toBe(true);
  });

  it("verifies chemometric outlier detection, heteroscedastic calibration, VIP selection, and Weibull reliability presets", async () => {
    const byId = new Map(
      CHEMINFO_AND_CHEMOMETRICS_PRESETS.map((s) => [s.engineId, s]),
    );

    const grubbsResp = await invokeScientificSuiteEngine({
      engineId: "grubbsDixonOutlierHorwitz",
      functionName: byId.get("grubbsDixonOutlierHorwitz")!.defaultFunction,
      args: byId.get("grubbsDixonOutlierHorwitz")!.args,
    });
    const grubbs = grubbsResp.result as {
      grubbs: { isOutlier: boolean; suspectValue: number };
    };
    expect(grubbs.grubbs.isOutlier).toBe(true);
    expect(grubbs.grubbs.suspectValue).toBe(108.4);

    const calResp = await invokeScientificSuiteEngine({
      engineId: "weightedCalibrationLackOfFit",
      functionName: byId.get("weightedCalibrationLackOfFit")!.defaultFunction,
      args: byId.get("weightedCalibrationLackOfFit")!.args,
    });
    const cal = calResp.result as {
      selectedWeighting: string;
      lackOfFitTest?: { isLinearModelAdequate: boolean };
      unknownPredictions: readonly { predictedConcentration: number }[];
    };
    expect(["1/x", "1/x^2"]).toContain(cal.selectedWeighting);
    expect(cal.lackOfFitTest?.isLinearModelAdequate).toBe(true);
    expect(cal.unknownPredictions).toHaveLength(1);
    expect(cal.unknownPredictions[0]!.predictedConcentration).toBeGreaterThan(40);
    expect(cal.unknownPredictions[0]!.predictedConcentration).toBeLessThan(60);

    const plsResp = await invokeScientificSuiteEngine({
      engineId: "pls1NipalsLoocvVip",
      functionName: byId.get("pls1NipalsLoocvVip")!.defaultFunction,
      args: byId.get("pls1NipalsLoocvVip")!.args,
    });
    const pls = plsResp.result as {
      q2: number;
      selectedVariableNames: readonly string[];
    };
    expect(pls.q2).toBeGreaterThan(0.95);
    expect(pls.selectedVariableNames.length).toBeGreaterThan(0);

    const weibullResp = await invokeScientificSuiteEngine({
      engineId: "weibullCensoredLifetime",
      functionName: byId.get("weibullCensoredLifetime")!.defaultFunction,
      args: byId.get("weibullCensoredLifetime")!.args,
    });
    const weibull = weibullResp.result as {
      failedCount: number;
      censoredCount: number;
      beta: number;
      eta: number;
    };
    expect(weibull.failedCount).toBe(6);
    expect(weibull.censoredCount).toBe(2);
    expect(weibull.beta).toBeGreaterThan(1.5);
    expect(weibull.eta).toBeGreaterThan(800);
  });
});
