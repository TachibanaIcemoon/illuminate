import { describe, expect, it } from "vitest";
import {
  invokeScientificSuiteEngine,
  SCIENTIFIC_ENGINE_CATALOG,
} from "../scientificEngineCatalog.js";
import {
  SPECTROSCOPY_AND_MATERIALS_PRESETS,
  type EnginePresetSpec,
} from "./spectroscopyAndMaterialsPresets.js";

function getPresetOrThrow(engineId: string): EnginePresetSpec {
  const found = SPECTROSCOPY_AND_MATERIALS_PRESETS.find(
    (item) => item.engineId === engineId,
  );
  if (!found) {
    throw new Error(`Missing preset for engineId "${engineId}"`);
  }
  return found;
}

describe("SPECTROSCOPY_AND_MATERIALS_PRESETS (Slice 3 — 32 engines)", () => {
  it("1. covers all 16 spectroscopy and 16 materials engines in SCIENTIFIC_ENGINE_CATALOG with exact 1-to-1 parity", () => {
    expect(SPECTROSCOPY_AND_MATERIALS_PRESETS).toHaveLength(32);

    const spectroscopyPresets = SPECTROSCOPY_AND_MATERIALS_PRESETS.filter(
      (p) => p.domain === "spectroscopy",
    );
    const materialsPresets = SPECTROSCOPY_AND_MATERIALS_PRESETS.filter(
      (p) => p.domain === "materials",
    );
    expect(spectroscopyPresets).toHaveLength(16);
    expect(materialsPresets).toHaveLength(16);

    const expectedCatalogEntries = SCIENTIFIC_ENGINE_CATALOG.filter(
      (entry) => entry.domain === "spectroscopy" || entry.domain === "materials",
    );
    expect(expectedCatalogEntries).toHaveLength(32);

    const presetById = new Map<string, EnginePresetSpec>();
    for (const spec of SPECTROSCOPY_AND_MATERIALS_PRESETS) {
      expect(presetById.has(spec.engineId)).toBe(false);
      presetById.set(spec.engineId, spec);
    }

    for (const catalogEntry of expectedCatalogEntries) {
      const spec = presetById.get(catalogEntry.id);
      expect(spec, `Expected preset for ${catalogEntry.id}`).toBeDefined();
      expect(spec!.domain).toBe(catalogEntry.domain);
      expect(spec!.defaultFunction).toBe(catalogEntry.defaultFunction);
      expect(catalogEntry.exportedFunctions).toContain(spec!.defaultFunction);
    }
  });

  it("2. provides Chinese labels, descriptions, parameterHints, and JSON-serializable sample args for every preset", () => {
    const cjkRegex = /[\u4e00-\u9fff]/;

    for (const spec of SPECTROSCOPY_AND_MATERIALS_PRESETS) {
      expect(spec.labelZh.trim().length).toBeGreaterThan(6);
      expect(cjkRegex.test(spec.labelZh)).toBe(true);

      expect(spec.descriptionZh.trim().length).toBeGreaterThan(16);
      expect(cjkRegex.test(spec.descriptionZh)).toBe(true);

      expect(Array.isArray(spec.args)).toBe(true);
      expect(spec.args.length).toBeGreaterThan(0);
      const serialized = JSON.stringify(spec.args);
      expect(serialized.length).toBeGreaterThan(2);

      expect(spec.parameterHints.length).toBeGreaterThan(0);
      for (const hint of spec.parameterHints) {
        expect(hint.name.trim().length).toBeGreaterThan(0);
        expect(cjkRegex.test(hint.labelZh)).toBe(true);
        if (hint.unit !== undefined) {
          expect(hint.unit.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("3. executes all 32 presets cleanly through invokeScientificSuiteEngine without throwing and returns defined results", async () => {
    for (const spec of SPECTROSCOPY_AND_MATERIALS_PRESETS) {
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

  it("4. produces physically accurate metrics for solid-state & surface spectroscopy presets (XRD, DRS-Tauc, BET, XPS, Raman)", async () => {
    const xrdSpec = getPresetOrThrow("xrdScherrerWilliamsonHall");
    const xrdRes = (
      await invokeScientificSuiteEngine({
        engineId: xrdSpec.engineId,
        functionName: xrdSpec.defaultFunction,
        args: xrdSpec.args,
      })
    ).result as { crystalliteSizeNm: number; dSpacingAngstrom: number };
    expect(xrdRes.dSpacingAngstrom).toBeCloseTo(3.52, 2);
    expect(xrdRes.crystalliteSizeNm).toBeGreaterThan(15);
    expect(xrdRes.crystalliteSizeNm).toBeLessThan(22);

    const taucSpec = getPresetOrThrow("uvVisKubelkaMunkTauc");
    const taucResp = await invokeScientificSuiteEngine({
      engineId: taucSpec.engineId,
      functionName: taucSpec.defaultFunction,
      args: taucSpec.args,
    });
    const taucRes = taucResp.result as {
      indirect: { bandGapEv: number; svg: string };
    };
    expect(taucRes.indirect.bandGapEv).toBeGreaterThan(3.1);
    expect(taucRes.indirect.bandGapEv).toBeLessThan(3.3);
    expect(taucRes.indirect.svg.startsWith("<svg")).toBe(true);

    const betSpec = getPresetOrThrow("betRouquerolPorosity");
    const betRes = (
      await invokeScientificSuiteEngine({
        engineId: betSpec.engineId,
        functionName: betSpec.defaultFunction,
        args: betSpec.args,
      })
    ).result as {
      bet: { sBetM2PerG: number; criteriaAudit: { allFourPassed: boolean } };
      bjhBranch: string;
    };
    expect(betRes.bet.sBetM2PerG).toBeCloseTo(312.2, 0);
    expect(betRes.bet.criteriaAudit.allFourPassed).toBe(true);
    expect(betRes.bjhBranch).toBe("desorption");

    const xpsSpec = getPresetOrThrow("xpsChargeSpinOrbitAudit");
    const xpsRes = (
      await invokeScientificSuiteEngine({
        engineId: xpsSpec.engineId,
        functionName: xpsSpec.defaultFunction,
        args: xpsSpec.args,
      })
    ).result as { passed: boolean; measuredAreaRatioHighToLow: number };
    expect(xpsRes.passed).toBe(true);
    expect(xpsRes.measuredAreaRatioHighToLow).toBeCloseTo(1.5, 6);

    const ramanSpec = getPresetOrThrow("ramanCarbonDefectIdIg");
    const ramanRes = (
      await invokeScientificSuiteEngine({
        engineId: ramanSpec.engineId,
        functionName: ramanSpec.defaultFunction,
        args: ramanSpec.args,
      })
    ).result as { idIgRatio: number; laNm: number; ndCm2: number };
    expect(ramanRes.idIgRatio).toBeCloseTo(1340 / 1600, 6);
    expect(ramanRes.laNm).toBeGreaterThan(10);
    expect(ramanRes.ndCm2).toBeGreaterThan(1e10);
  });

  it("5. produces physically accurate metrics for molecular spectroscopy, chromatography & elemental presets", async () => {
    const nmrSpec = getPresetOrThrow("nmrFulmerResidualImpurity");
    const nmrRes = (
      await invokeScientificSuiteEngine({
        engineId: nmrSpec.engineId,
        functionName: nmrSpec.defaultFunction,
        args: nmrSpec.args,
      })
    ).result as {
      primaryAssignedImpurities: ReadonlyArray<{ impurityId: string }>;
    };
    const impIds = nmrRes.primaryAssignedImpurities.map((i) => i.impurityId);
    expect(impIds).toContain("EtOAc");
    expect(impIds).toContain("DCM");

    const ftirSpec = getPresetOrThrow("ftirVibrationalHookeAssigner");
    const ftirRes = (
      await invokeScientificSuiteEngine({
        engineId: ftirSpec.engineId,
        functionName: ftirSpec.defaultFunction,
        args: ftirSpec.args,
      })
    ).result as { harmonicShiftCm1: number };
    expect(ftirRes.harmonicShiftCm1).toBeLessThan(-35);
    expect(ftirRes.harmonicShiftCm1).toBeGreaterThan(-45);

    const hplcSpec = getPresetOrThrow("hplcResolutionVanDeemter");
    const hplcRes = (
      await invokeScientificSuiteEngine({
        engineId: hplcSpec.engineId,
        functionName: hplcSpec.defaultFunction,
        args: hplcSpec.args,
      })
    ).result as { allBaselineResolved: boolean; minimumResolution: number };
    expect(hplcRes.allBaselineResolved).toBe(true);
    expect(hplcRes.minimumResolution).toBeGreaterThan(5);

    const qnmrSpec = getPresetOrThrow("qnmrInternalStandardAssay");
    const qnmrRes = (
      await invokeScientificSuiteEngine({
        engineId: qnmrSpec.engineId,
        functionName: qnmrSpec.defaultFunction,
        args: qnmrSpec.args,
      })
    ).result as {
      massPurityPercent: number;
      molarYieldPercent: number;
    };
    expect(qnmrRes.massPurityPercent).toBeCloseTo(93.8, 0);
    expect(qnmrRes.molarYieldPercent).toBeCloseTo(89.1, 0);

    const kaganSpec = getPresetOrThrow("chiralKaganKineticResolution");
    const kaganRes = (
      await invokeScientificSuiteEngine({
        engineId: kaganSpec.engineId,
        functionName: kaganSpec.defaultFunction,
        args: kaganSpec.args,
      })
    ).result as { sFactor: number; eeProductPercent: number };
    expect(kaganRes.sFactor).toBeGreaterThan(45);
    expect(kaganRes.eeProductPercent).toBeCloseTo(90.78, 1);

    const chnsSpec = getPresetOrThrow("chnsCombustionSolvateFinder");
    const chnsRes = (
      await invokeScientificSuiteEngine({
        engineId: chnsSpec.engineId,
        functionName: chnsSpec.defaultFunction,
        args: chnsSpec.args,
      })
    ).result as { diagnosis: string; bestMatch: { solvateFormula: string } };
    expect(chnsRes.diagnosis).toBe("solvate_resolved");
    expect(chnsRes.bestMatch.solvateFormula).toContain("H2O");
  });

  it("6. produces physically accurate metrics for crystallography, perovskites, ionic diffusion & DFT EOS presets", async () => {
    const cellSpec = getPresetOrThrow("unitCellMetricTensorDensity");
    const cellRes = (
      await invokeScientificSuiteEngine({
        engineId: cellSpec.engineId,
        functionName: cellSpec.defaultFunction,
        args: cellSpec.args,
      })
    ).result as {
      metrics: { volumeA3: number; metricCrystalSystem: string };
      densityAndPorosity: { rhoCalcGPerCm3: number };
    };
    expect(cellRes.metrics.metricCrystalSystem).toBe("tetragonal");
    expect(cellRes.metrics.volumeA3).toBeCloseTo(136.27, 1);
    expect(cellRes.densityAndPorosity.rhoCalcGPerCm3).toBeCloseTo(
      3.893,
      2,
    );

    const perovSpec = getPresetOrThrow("perovskiteGoldschmidtBartel");
    const perovRes = (
      await invokeScientificSuiteEngine({
        engineId: perovSpec.engineId,
        functionName: perovSpec.defaultFunction,
        args: perovSpec.args,
      })
    ).result as {
      goldschmidtToleranceFactor: number;
      bartelToleranceFactor: number;
    };
    expect(perovRes.goldschmidtToleranceFactor).toBeGreaterThan(0.75);
    expect(perovRes.goldschmidtToleranceFactor).toBeLessThan(0.9);
    expect(Number.isFinite(perovRes.bartelToleranceFactor)).toBe(true);

    const neSpec = getPresetOrThrow("nernstEinsteinHavenDiffusion");
    const neRes = (
      await invokeScientificSuiteEngine({
        engineId: neSpec.engineId,
        functionName: neSpec.defaultFunction,
        args: neSpec.args,
      })
    ).result as {
      conductivitySPerCm: number;
      tracerDiffusivityCm2PerS: number;
    };
    expect(neRes.conductivitySPerCm).toBeGreaterThan(1e-4);
    expect(neRes.tracerDiffusivityCm2PerS).toBeGreaterThan(1e-9);

    const eosSpec = getPresetOrThrow("birchMurnaghanEosDft");
    const eosRes = (
      await invokeScientificSuiteEngine({
        engineId: eosSpec.engineId,
        functionName: eosSpec.defaultFunction,
        args: eosSpec.args,
      })
    ).result as {
      converged: boolean;
      b0GPa: number;
      cubicLatticeConstantA: number;
    };
    expect(eosRes.converged).toBe(true);
    expect(eosRes.b0GPa).toBeCloseTo(88.6, 0);
    expect(eosRes.cubicLatticeConstantA).toBeCloseTo(5.468, 2);
  });

  it("7. produces physically accurate metrics for polymer GPC, copolymer Tg, wetting, DLVO, membrane & adsorption presets", async () => {
    const gpcSpec = getPresetOrThrow("polymerGpcMarkHouwink");
    const gpcRes = (
      await invokeScientificSuiteEngine({
        engineId: gpcSpec.engineId,
        functionName: gpcSpec.defaultFunction,
        args: gpcSpec.args,
      })
    ).result as { mn: number; mw: number; dispersity: number };
    expect(gpcRes.mn).toBeGreaterThan(30000);
    expect(gpcRes.mw).toBeGreaterThan(gpcRes.mn);
    expect(gpcRes.dispersity).toBeGreaterThan(1.1);

    const copolySpec = getPresetOrThrow("copolymerMayoLewisFoxTg");
    const copolyRes = (
      await invokeScientificSuiteEngine({
        engineId: copolySpec.engineId,
        functionName: copolySpec.defaultFunction,
        args: copolySpec.args,
      })
    ).result as { F1: number; tgK: number };
    expect(copolyRes.F1).toBeGreaterThan(0.5);
    expect(copolyRes.tgK).toBeGreaterThan(219.15);
    expect(copolyRes.tgK).toBeLessThan(373.15);

    const owSpec = getPresetOrThrow("surfaceEnergyOwensWendt");
    const owRes = (
      await invokeScientificSuiteEngine({
        engineId: owSpec.engineId,
        functionName: owSpec.defaultFunction,
        args: owSpec.args,
      })
    ).result as { gammaTotalMnPerM: number; gammaDispersiveMnPerM: number };
    expect(owRes.gammaTotalMnPerM).toBeGreaterThan(15);
    expect(owRes.gammaDispersiveMnPerM).toBeGreaterThan(12);

    const dlvoSpec = getPresetOrThrow("colloidDlvoZetaPotential");
    const dlvoRes = (
      await invokeScientificSuiteEngine({
        engineId: dlvoSpec.engineId,
        functionName: dlvoSpec.defaultFunction,
        args: dlvoSpec.args,
      })
    ).result as { hasEnergyBarrier: boolean; barrierHeightKt: number };
    expect(dlvoRes.hasEnergyBarrier).toBe(true);
    expect(dlvoRes.barrierHeightKt).toBeGreaterThan(10);

    const robesonSpec = getPresetOrThrow("membranePermeabilityRobeson");
    const robesonRes = (
      await invokeScientificSuiteEngine({
        engineId: robesonSpec.engineId,
        functionName: robesonSpec.defaultFunction,
        args: robesonSpec.args,
      })
    ).result as { idealSelectivity: number; performanceTier: string };
    expect(robesonRes.idealSelectivity).toBeCloseTo(25, 6);
    expect(robesonRes.performanceTier).toBe(
      "between_2008_and_2019_upper_bounds",
    );
  });

  it("8. produces physically accurate metrics & SVG previews for plasmonic Mie, Roper photothermal, thermoelectric & tensile presets", async () => {
    const mieSpec = getPresetOrThrow("plasmonicMieDrudeExtinction");
    const mieResp = await invokeScientificSuiteEngine({
      engineId: mieSpec.engineId,
      functionName: mieSpec.defaultFunction,
      args: mieSpec.args,
    });
    expect(mieResp.svgPreview?.startsWith("<svg")).toBe(true);

    const roperSpec = getPresetOrThrow("photothermalRoperEfficiency");
    const roperResp = await invokeScientificSuiteEngine({
      engineId: roperSpec.engineId,
      functionName: roperSpec.defaultFunction,
      args: roperSpec.args,
    });
    const roperRes = roperResp.result as { etaPtPercent: number };
    expect(roperRes.etaPtPercent).toBeGreaterThan(42);
    expect(roperRes.etaPtPercent).toBeLessThan(45);
    expect(roperResp.svgPreview?.startsWith("<svg")).toBe(true);

    const teSpec = getPresetOrThrow("thermoelectricZtWiedemannFranz");
    const teRes = (
      await invokeScientificSuiteEngine({
        engineId: teSpec.engineId,
        functionName: teSpec.defaultFunction,
        args: teSpec.args,
      })
    ).result as { zT: number; latticeThermalConductivityWPerMK: number };
    expect(teRes.zT).toBeGreaterThan(1.0);
    expect(teRes.latticeThermalConductivityWPerMK).toBeGreaterThan(0);

    const ssSpec = getPresetOrThrow("stressStrainMechanicalCurve");
    const ssRes = (
      await invokeScientificSuiteEngine({
        engineId: ssSpec.engineId,
        functionName: ssSpec.defaultFunction,
        args: ssSpec.args,
      })
    ).result as { youngsModulusGPa: number; utsMPa: number };
    expect(ssRes.youngsModulusGPa).toBeCloseTo(200, 1);
    expect(ssRes.utsMPa).toBeCloseTo(560, 4);
  });
});
