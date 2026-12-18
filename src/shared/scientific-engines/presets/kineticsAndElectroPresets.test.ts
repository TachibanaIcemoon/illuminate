import { describe, expect, it } from "vitest";
import {
  findScientificEngine,
  invokeScientificSuiteEngine,
  listScientificEngines,
} from "../scientificEngineCatalog.js";
import {
  KINETICS_AND_ELECTRO_PRESETS,
  type EnginePresetSpec,
} from "./kineticsAndElectroPresets.js";

describe("KINETICS_AND_ELECTRO_PRESETS", () => {
  it("covers all 32 catalog engines across kinetics (16) and electro-energy (16) with exact defaultFunction alignment", () => {
    expect(KINETICS_AND_ELECTRO_PRESETS).toHaveLength(32);

    const kineticsSpecs = KINETICS_AND_ELECTRO_PRESETS.filter((s) => s.domain === "kinetics");
    const electroSpecs = KINETICS_AND_ELECTRO_PRESETS.filter((s) => s.domain === "electro-energy");
    expect(kineticsSpecs).toHaveLength(16);
    expect(electroSpecs).toHaveLength(16);

    const uniqueIds = new Set(KINETICS_AND_ELECTRO_PRESETS.map((s) => s.engineId));
    expect(uniqueIds.size).toBe(32);

    const expectedKineticsIds = listScientificEngines({ domain: "kinetics" }).map((e) => e.id);
    const expectedElectroIds = listScientificEngines({ domain: "electro-energy" }).map((e) => e.id);
    expect(kineticsSpecs.map((s) => s.engineId)).toEqual(expectedKineticsIds);
    expect(electroSpecs.map((s) => s.engineId)).toEqual(expectedElectroIds);

    for (const spec of KINETICS_AND_ELECTRO_PRESETS) {
      const entry = findScientificEngine(spec.engineId);
      expect(entry, `Catalog entry missing for ${spec.engineId}`).toBeDefined();
      expect(spec.domain).toBe(entry!.domain);
      expect(spec.defaultFunction).toBe(entry!.defaultFunction);
    }
  });

  it("provides authentic Chinese labels, descriptions, positional args, and parameterHints for every preset", () => {
    const chineseCharRegex = /[\u4e00-\u9fff]/;

    for (const spec of KINETICS_AND_ELECTRO_PRESETS) {
      expect(spec.labelZh.trim().length).toBeGreaterThan(8);
      expect(chineseCharRegex.test(spec.labelZh)).toBe(true);

      expect(spec.descriptionZh.trim().length).toBeGreaterThan(16);
      expect(chineseCharRegex.test(spec.descriptionZh)).toBe(true);

      expect(Array.isArray(spec.args)).toBe(true);
      expect(spec.args.length).toBeGreaterThanOrEqual(1);

      expect(spec.parameterHints.length).toBeGreaterThanOrEqual(2);
      for (const hint of spec.parameterHints) {
        expect(hint.name.trim().length).toBeGreaterThan(0);
        expect(chineseCharRegex.test(hint.labelZh)).toBe(true);
        if (hint.unit !== undefined) {
          expect(hint.unit.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("executes all 32 EnginePresetSpec entries cleanly through invokeScientificSuiteEngine", async () => {
    for (const spec of KINETICS_AND_ELECTRO_PRESETS) {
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

  function getPreset(engineId: string): EnginePresetSpec {
    const found = KINETICS_AND_ELECTRO_PRESETS.find((s) => s.engineId === engineId);
    if (!found) {
      throw new Error(`Missing preset for ${engineId}`);
    }
    return found;
  }

  it("recovers accurate physical-organic and biochemical parameters for enzyme, Hammett, van 't Hoff, and RK45 network presets", async () => {
    const mmSpec = getPreset("michaelisMentenHill");
    const mmRes = (
      await invokeScientificSuiteEngine({
        engineId: mmSpec.engineId,
        functionName: mmSpec.defaultFunction,
        args: mmSpec.args,
      })
    ).result as { vmax: number; km: number; kcat: number; rSquared: number };
    expect(mmRes.vmax).toBeCloseTo(120, 1);
    expect(mmRes.km).toBeCloseTo(25, 1);
    expect(mmRes.kcat).toBeCloseTo(2400, 0);
    expect(mmRes.rSquared).toBeGreaterThan(0.999);

    const hammettSpec = getPreset("hammettLferBreakpoint");
    const hammettRes = (
      await invokeScientificSuiteEngine({
        engineId: hammettSpec.engineId,
        functionName: hammettSpec.defaultFunction,
        args: hammettSpec.args,
      })
    ).result as { rho: number; rSquared: number };
    expect(hammettRes.rho).toBeGreaterThan(2.2);
    expect(hammettRes.rho).toBeLessThan(2.7);
    expect(hammettRes.rSquared).toBeGreaterThan(0.99);

    const vhSpec = getPreset("vanTHoffEquilibrium");
    const vhRes = (
      await invokeScientificSuiteEngine({
        engineId: vhSpec.engineId,
        functionName: vhSpec.defaultFunction,
        args: vhSpec.args,
      })
    ).result as { deltaH0KJPerMol: number; rSquared: number };
    expect(vhRes.deltaH0KJPerMol).toBeLessThan(-35);
    expect(vhRes.rSquared).toBeGreaterThan(0.999);

    const rkSpec = getPreset("rk45ReactionNetworkOde");
    const rkRes = (
      await invokeScientificSuiteEngine({
        engineId: rkSpec.engineId,
        functionName: rkSpec.defaultFunction,
        args: rkSpec.args,
      })
    ).result as { optimization?: { tOpt: number; primaryOptimum: { yield: number } } };
    expect(rkRes.optimization).toBeDefined();
    expect(rkRes.optimization!.tOpt).toBeGreaterThan(2.5);
    expect(rkRes.optimization!.primaryOptimum.yield).toBeGreaterThan(0.5);
  });

  it("validates reactor sizing, transport audit, VTNA collapse, calorimetry safety, and Campbell DRC sum rule", async () => {
    const flowSpec = getPreset("continuousFlowReactorSizing");
    const flowRes = (
      await invokeScientificSuiteEngine({
        engineId: flowSpec.engineId,
        functionName: flowSpec.defaultFunction,
        args: flowSpec.args,
      })
    ).result as { conversion: number; reactorVolumeL: number };
    expect(flowRes.conversion).toBeCloseTo(0.9, 4);
    expect(flowRes.reactorVolumeL).toBeGreaterThan(0);

    const vtnaSpec = getPreset("vtnaBurésKineticOverlay");
    const vtnaRes = (
      await invokeScientificSuiteEngine({
        engineId: vtnaSpec.engineId,
        functionName: vtnaSpec.defaultFunction,
        args: vtnaSpec.args,
      })
    ).result as { collapseRSquared: number; canonicalOrders: { alpha: number; beta: number; gamma: number } };
    expect(vtnaRes.collapseRSquared).toBeGreaterThan(0.995);
    expect(vtnaRes.canonicalOrders).toEqual({ alpha: 1, beta: 0, gamma: 1 });

    const calSpec = getPreset("calorimetryRunawaySafety");
    const calRes = (
      await invokeScientificSuiteEngine({
        engineId: calSpec.engineId,
        functionName: calSpec.defaultFunction,
        args: calSpec.args,
      })
    ).result as { hazardClass: number; deltaTAdK: number; td24C: number };
    expect([1, 2, 3, 4, 5]).toContain(calRes.hazardClass);
    expect(calRes.deltaTAdK).toBeGreaterThan(50);
    expect(Number.isFinite(calRes.td24C)).toBe(true);

    const drcSpec = getPreset("microkineticDegreeRateControl");
    const drcRes = (
      await invokeScientificSuiteEngine({
        engineId: drcSpec.engineId,
        functionName: drcSpec.defaultFunction,
        args: drcSpec.args,
      })
    ).result as { sumXRc: number; sumRuleSatisfied: boolean; tof: number };
    expect(drcRes.tof).toBeGreaterThan(0);
    expect(drcRes.sumRuleSatisfied).toBe(true);
    expect(drcRes.sumXRc).toBeCloseTo(1.0, 4);
  });

  it("verifies reference electrode Nernst conversion, RDE Koutecky-Levich 4e- ORR, CV reversibility, and Butler-Volmer kinetics", async () => {
    const refSpec = getPreset("referenceElectrodeConverter");
    const refRes = (
      await invokeScientificSuiteEngine({
        engineId: refSpec.engineId,
        functionName: refSpec.defaultFunction,
        args: refSpec.args,
      })
    ).result as { convertedPotentialV: number };
    expect(refRes.convertedPotentialV).toBeCloseTo(1.586, 2);

    const klSpec = getPreset("kouteckyLevichRrde");
    const klRes = (
      await invokeScientificSuiteEngine({
        engineId: klSpec.engineId,
        functionName: klSpec.defaultFunction,
        args: klSpec.args,
      })
    ).result as { electronTransferNumber: number; rSquared: number };
    expect(klRes.electronTransferNumber).toBeCloseTo(4.0, 1);
    expect(klRes.rSquared).toBeGreaterThan(0.998);

    const cvSpec = getPreset("cvRandlesSevcikLaviron");
    const cvRes = (
      await invokeScientificSuiteEngine({
        engineId: cvSpec.engineId,
        functionName: cvSpec.defaultFunction,
        args: cvSpec.args,
      })
    ).result as { eHalfV: number; deltaEpMv: number };
    expect(cvRes.eHalfV).toBeCloseTo(0.2285, 4);
    expect(cvRes.deltaEpMv).toBeCloseTo(59, 1);

    const bvSpec = getPreset("butlerVolmerFitter");
    const bvRes = (
      await invokeScientificSuiteEngine({
        engineId: bvSpec.engineId,
        functionName: bvSpec.defaultFunction,
        args: bvSpec.args,
      })
    ).result as { j0: number; alphaA: number; alphaC: number; converged: boolean };
    expect(bvRes.converged).toBe(true);
    expect(bvRes.j0).toBeCloseTo(1.2, 1);
    expect(bvRes.alphaA).toBeCloseTo(0.52, 1);
    expect(bvRes.alphaC).toBeCloseTo(0.48, 1);
  });

  it("verifies battery GCD dQ/dV, GITT diffusivity, Brug EIS capacitance, VTF polymer conductivity, and Cottrell diffusivity", async () => {
    const gcdSpec = getPreset("batteryGcdDifferentialDqDv");
    const gcdRes = (
      await invokeScientificSuiteEngine({
        engineId: gcdSpec.engineId,
        functionName: gcdSpec.defaultFunction,
        args: gcdSpec.args,
      })
    ).result as { coulombicEfficiencyPct: number; redoxCouples: unknown[] };
    expect(gcdRes.coulombicEfficiencyPct).toBeGreaterThan(95);
    expect(gcdRes.redoxCouples.length).toBeGreaterThanOrEqual(1);

    const gittSpec = getPreset("gittChemicalDiffusivity");
    const gittVal = (
      await invokeScientificSuiteEngine({
        engineId: gittSpec.engineId,
        functionName: gittSpec.defaultFunction,
        args: gittSpec.args,
      })
    ).result as number;
    expect(typeof gittVal).toBe("number");
    expect(gittVal).toBeGreaterThan(1e-12);
    expect(gittVal).toBeLessThan(1e-6);

    const brugSpec = getPreset("eisCpeWarburgBrug");
    const brugRes = (
      await invokeScientificSuiteEngine({
        engineId: brugSpec.engineId,
        functionName: brugSpec.defaultFunction,
        args: brugSpec.args,
      })
    ).result as { cEffBrugFarad: number; ecsaCm2: number; hasSignificantCpeDispersion: boolean };
    expect(brugRes.cEffBrugFarad).toBeGreaterThan(0);
    expect(brugRes.ecsaCm2).toBeGreaterThan(1);
    expect(brugRes.hasSignificantCpeDispersion).toBe(true);

    const vtfSpec = getPreset("ionicConductivityVtf");
    const vtfRes = (
      await invokeScientificSuiteEngine({
        engineId: vtfSpec.engineId,
        functionName: vtfSpec.defaultFunction,
        args: vtfSpec.args,
      })
    ).result as { preferredModel: string; vtf: { t0Kelvin: number } };
    expect(vtfRes.preferredModel).toBe("vtf");
    expect(vtfRes.vtf.t0Kelvin).toBeGreaterThan(180);

    const cotSpec = getPreset("cottrellAnsonChrono");
    const cotRes = (
      await invokeScientificSuiteEngine({
        engineId: cotSpec.engineId,
        functionName: cotSpec.defaultFunction,
        args: cotSpec.args,
      })
    ).result as { diffusionCoefficientCm2PerSec: number; rSquared: number };
    expect(cotRes.diffusionCoefficientCm2PerSec).toBeCloseTo(7.6e-6, 7);
    expect(cotRes.rSquared).toBeGreaterThan(0.999);
  });

  it("verifies CO2RR Faradaic closure, PEM electrolyzer energy consumption, CHE HER overpotential, and SVG diagram generation", async () => {
    const co2Spec = getPreset("co2rrMultiProductClosure");
    const co2Res = (
      await invokeScientificSuiteEngine({
        engineId: co2Spec.engineId,
        functionName: co2Spec.defaultFunction,
        args: co2Spec.args,
      })
    ).result as { faradaicClosure: { totalFaradaicEfficiencyPercent: number; isBalanced: boolean } };
    expect(co2Res.faradaicClosure.isBalanced).toBe(true);
    expect(co2Res.faradaicClosure.totalFaradaicEfficiencyPercent).toBeGreaterThan(95);
    expect(co2Res.faradaicClosure.totalFaradaicEfficiencyPercent).toBeLessThan(105);

    const elSpec = getPreset("electrolyzerVoltageBreakdown");
    const elRes = (
      await invokeScientificSuiteEngine({
        engineId: elSpec.engineId,
        functionName: elSpec.defaultFunction,
        args: elSpec.args,
      })
    ).result as { cellVoltageV: number; specificEnergyKwhPerKg: number };
    expect(elRes.cellVoltageV).toBeGreaterThan(1.7);
    expect(elRes.specificEnergyKwhPerKg).toBeGreaterThan(45);

    const cheSpec = getPreset("cheSabatierVolcanoSvg");
    const cheRes = (
      await invokeScientificSuiteEngine({
        engineId: cheSpec.engineId,
        functionName: cheSpec.defaultFunction,
        args: cheSpec.args,
      })
    ).result as { theoreticalOverpotentialV: number };
    expect(cheRes.theoreticalOverpotentialV).toBeCloseTo(0.09, 4);

    for (const svgEngineId of ["mottSchottkyBandDiagram", "pecIpceSolarToHydrogen", "supercapacitorRagone"]) {
      const spec = getPreset(svgEngineId);
      const response = await invokeScientificSuiteEngine({
        engineId: spec.engineId,
        functionName: spec.defaultFunction,
        args: spec.args,
      });
      expect(response.svgPreview).toBeDefined();
      expect(response.svgPreview!.startsWith("<svg")).toBe(true);
    }
  });
});
