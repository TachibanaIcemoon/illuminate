import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  BATTERY_STORAGE_PRESETS,
  buildSvgDataUri,
  CHE_VOLCANO_PRESETS,
  CleanEnergyElectroDevicePanel,
  CO2RR_ELECTROLYZER_PRESETS,
  evaluateTab1RefKinetics,
  evaluateTab2CheVolcano,
  evaluateTab3SemiconductorPec,
  evaluateTab4Co2rrElectrolyzer,
  evaluateTab5BatteryStorage,
  parseButlerVolmerRows,
  parseCo2rrGasRows,
  parseCo2rrLiquidRows,
  parseCvScanRows,
  parseEisNyquistRows,
  parseGcdCapacityVoltageRows,
  parseGittPulseRows,
  parseIpceSpectrumRows,
  parseKouteckyLevichRows,
  parseMottSchottkyRows,
  parseSupercapRateSummaryToGcdRuns,
  REF_KINETICS_PRESETS,
  SEMICONDUCTOR_PEC_PRESETS,
} from "./CleanEnergyElectroDevicePanel";
import { convertReferencePotential } from "../../../shared/scientific-engines/electro-energy/referenceElectrodeConverter";
import { computeWaterStabilityAtPh } from "../../../shared/scientific-engines/electro-energy/pourbaixStabilityWindow";
import { fitButlerVolmer } from "../../../shared/scientific-engines/electro-energy/butlerVolmerFitter";
import { analyzeKouteckyLevich } from "../../../shared/scientific-engines/electro-energy/kouteckyLevichRrde";
import { fitRandlesSevcikDiffusivity } from "../../../shared/scientific-engines/electro-energy/cvRandlesSevcikLaviron";
import {
  analyzeOerChe,
  buildSabatierVolcano,
  renderCheSabatierVolcanoSvg,
} from "../../../shared/scientific-engines/electro-energy/cheSabatierVolcanoSvg";
import { analyzeMottSchottkyBandDiagram } from "../../../shared/scientific-engines/electro-energy/mottSchottkyBandDiagram";
import {
  computeUnbiasedSth,
  integrateIpceOverAm15g,
} from "../../../shared/scientific-engines/electro-energy/pecIpceSolarToHydrogen";
import { evaluateCo2rrMultiProductClosure } from "../../../shared/scientific-engines/electro-energy/co2rrMultiProductClosure";
import { computeElectrolyzerVoltageBreakdown } from "../../../shared/scientific-engines/electro-energy/electrolyzerVoltageBreakdown";
import { analyzeGcdCycle } from "../../../shared/scientific-engines/electro-energy/batteryGcdDifferentialDqDv";
import { analyzeMultiPulseGittTitration } from "../../../shared/scientific-engines/electro-energy/gittChemicalDiffusivity";
import { computeBrugEffectiveCapacitance } from "../../../shared/scientific-engines/electro-energy/eisCpeWarburgBrug";
import { analyzeSupercapacitorRagone } from "../../../shared/scientific-engines/electro-energy/supercapacitorRagone";

describe("CleanEnergyElectroDevicePanel", () => {
  it("renders collapsed Liquid Glass banner by default with zero <kbd> tags", () => {
    const html = renderToStaticMarkup(<CleanEnergyElectroDevicePanel />);
    expect(html).toContain("clean-energy-electro-device-panel");
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain("电化学、电池储能、太阳燃料与 Sabatier 火山图工作台");
    expect(html).toContain("展开电化学与清洁能源工作台");
    expect(html).not.toContain("<kbd");
  });

  it("renders Sub-Tab 1 (Reference Electrode, Pourbaix Water Window & BV/RDE/CV Kinetics) and computes exact thermodynamics", () => {
    const html = renderToStaticMarkup(
      <CleanEnergyElectroDevicePanel defaultExpanded defaultTab="ref-kinetics" />,
    );
    expect(html).toContain("panel-ref-kinetics");
    expect(html).toContain("1 · Ref / Pourbaix / BV-RDE-CV");
    expect(html).toContain("热力学换算公式链");
    expect(html).toContain("n_KL =");
    expect(html).not.toContain("<kbd");

    // Cross-check real numerical engines backing Sub-Tab 1
    const conv = convertReferencePotential({
      potentialV: -0.045,
      from: "Hg/HgO_1.0M",
      to: "RHE",
      pH: 13.8,
      temperatureC: 25,
    });
    expect(conv.convertedPotentialV).toBeCloseTo(0.8694, 3);
    expect(conv.vacuumEnergyEv).toBeLessThan(-4.4);

    const nonAq = convertReferencePotential({
      potentialV: -1.42,
      from: "Fc/Fc+",
      to: "SHE",
      fcSolvent: "MeCN",
      temperatureC: 25,
    });
    expect(nonAq.convertedPotentialV).toBeCloseTo(-0.796, 3);

    const water = computeWaterStabilityAtPh(13.8, { temperatureK: 298.15 });
    expect(water.thermodynamicWindowV).toBeCloseTo(1.229, 3);

    const bvPts = parseButlerVolmerRows(
      "-0.080, -5.32\n-0.012, -0.584\n0.012, 0.589\n0.080, 6.03",
    );
    const bvRes = fitButlerVolmer(bvPts, {
      temperatureK: 298.15,
      currentDensityUnit: "mA/cm2",
    });
    expect(bvRes.j0).toBeGreaterThan(1.0);
    expect(bvRes.rSquared).toBeGreaterThan(0.999);

    const klPts = parseKouteckyLevichRows(
      "400, -2.440\n900, -3.428\n1600, -4.300\n2500, -5.070",
    );
    const klRes = analyzeKouteckyLevich({
      points: klPts,
      electrolytePreset: "0.1M_KOH",
      catalystLoadingMgPerCm2: 0.1,
    });
    expect(klRes.electronTransferNumber).toBeGreaterThan(3.85);
    expect(klRes.electronTransferNumber).toBeLessThan(4.05);

    const cvRows = parseCvScanRows(
      "0.02, 0.0400, 0.254, 0.186\n0.05, 0.0632, 0.264, 0.176\n0.15, 0.1095, 0.326, 0.114",
    );
    const rsRes = fitRandlesSevcikDiffusivity({
      scans: cvRows.map((r) => ({
        scanRateVs: r.scanRateVs,
        peakCurrentA: r.ipaMa * 1e-3,
        epaV: r.epaV,
        epcV: r.epcV,
      })),
      electrons: 1,
      areaCm2: 0.196,
      concentrationMolar: 0.002,
    });
    expect(rsRes.diffusivityCm2PerS).toBeGreaterThan(5e-6);
    expect(rsRes.diffusivityCm2PerS).toBeLessThan(1e-5);
  });

  it("renders Sub-Tab 2 (CHE Step Free Energy & Sabatier Volcano SVG) using encoded img data URI", () => {
    const html = renderToStaticMarkup(
      <CleanEnergyElectroDevicePanel defaultExpanded defaultTab="che-volcano" />,
    );
    expect(html).toContain("panel-che-volcano");
    expect(html).toContain("che-sabatier-volcano-img");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("★PDS");
    expect(html).not.toContain("<kbd");

    const oer = analyzeOerChe({
      deltaGOh: 1.16,
      deltaGO: 2.71,
      deltaGOoh: 4.32,
      potentialV: 1.23,
      potentialScale: "RHE",
    });
    expect(oer.theoreticalOverpotentialV).toBeGreaterThan(0.3);
    expect(oer.limitingPotentialVvsRhe).toBeCloseTo(1.23 + oer.theoreticalOverpotentialV, 6);

    const volcano = buildSabatierVolcano({
      reaction: "OER",
      includeBenchmarkCatalysts: true,
      numPoints: 61,
    });
    expect(volcano.apex.scalingWallOverpotentialV).toBeCloseTo(0.37, 1);
    const svg = renderCheSabatierVolcanoSvg(volcano);
    expect(svg).toContain("<svg");
    expect(buildSvgDataUri(svg)).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  });

  it("renders Sub-Tab 3 (Mott-Schottky Band Alignment SVG & PEC IPCE AM1.5G / Unbiased STH%)", () => {
    const html = renderToStaticMarkup(
      <CleanEnergyElectroDevicePanel defaultExpanded defaultTab="semiconductor-pec" />,
    );
    expect(html).toContain("panel-semiconductor-pec");
    expect(html).toContain("mott-schottky-band-svg-img");
    expect(html).toContain("pec-ipce-am15g-svg-img");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("IUPAC 认证无偏压 STH");
    expect(html).not.toContain("<kbd");

    const msPts = parseMottSchottkyRows(
      "-0.35, 20.37\n-0.20, 14.94\n-0.05, 12.35\n0.10, 10.76\n0.25, 9.67",
    );
    const msRes = analyzeMottSchottkyBandDiagram({
      points: msPts,
      dielectricConstant: 68,
      bandGapEv: 2.4,
      pH: 7.0,
      referenceElectrode: "Ag/AgCl_sat",
    });
    expect(msRes.conductivityType).toBe("n-type");
    expect(msRes.primaryBranch.carrierDensityCm3).toBeGreaterThan(1e18);
    expect(msRes.canDriveOer).toBe(true);

    const ipcePts = parseIpceSpectrumRows("320, 68, 1.4\n400, 77, 1.18\n470, 54, 0.66\n540, 0, 0.01");
    const am15g = integrateIpceOverAm15g({
      spectrum: ipcePts,
      measuredSolarPhotocurrentMaPerCm2: 4.35,
    });
    expect(am15g.integratedPhotocurrentMaPerCm2).toBeGreaterThan(3.5);
    expect(am15g.svg).toContain("<svg");

    const sth = computeUnbiasedSth({
      shortCircuitPhotocurrentMaPerCm2: 1.65,
      h2EvolutionRateUmolPerHour: 30.2,
      o2EvolutionRateUmolPerHour: 15.0,
      illuminatedAreaCm2: 1.0,
      appliedBiasV: 0,
      hasSacrificialReagent: false,
    });
    expect(sth.isTrueUnbiasedSth).toBe(true);
    expect(sth.sthPercent).toBeGreaterThan(1.9);
  });

  it("renders Sub-Tab 4 (CO2RR Gas+Liquid Faradaic Closure & Electrolyzer kWh/kg H2 Breakdown)", () => {
    const html = renderToStaticMarkup(
      <CleanEnergyElectroDevicePanel defaultExpanded defaultTab="co2rr-electrolyzer" />,
    );
    expect(html).toContain("panel-co2rr-electrolyzer");
    expect(html).toContain("kWh/kg H₂");
    expect(html).toContain("closed");
    expect(html).not.toContain("<kbd");

    const gasProducts = parseCo2rrGasRows("H2, 8744\nCO, 4714\nCH4, 646\nC2H4, 6146");
    const liquidProducts = parseCo2rrLiquidRows(
      "EtOH, 3.77, 0\nformate, 3.82, 1.90\nacetate, 0.62, 0.25\nn-PrOH, 0.57, 0",
    );
    const closure = evaluateCo2rrMultiProductClosure({
      totalCurrentMa: 200,
      electrodeAreaCm2: 1.0,
      electrolysisDurationS: 1800,
      catholyteVolumeMl: 15.0,
      anolyteVolumeMl: 15.0,
      gasFlow: { sccm: 20.0, referenceStandard: "AMBIENT_298K_1ATM", inletCo2FlowMlPerMin: 21.5 },
      gasProducts,
      liquidProducts,
      cathodePotentialV_RHE: -0.78,
      uncompensatedResistanceOhm: 0.65,
      fullCellVoltageV: 2.85,
      fullCellResistanceOhm: 1.1,
    });
    expect(closure.faradaicClosure.isBalanced).toBe(true);
    expect(closure.faradaicClosure.totalFaradaicEfficiencyPercent).toBeGreaterThan(95);
    expect(closure.faradaicClosure.totalFaradaicEfficiencyPercent).toBeLessThan(105);
    expect(closure.faradaicClosure.c2PlusFaradaicEfficiencyPercent).toBeGreaterThan(70);

    const pemwe = computeElectrolyzerVoltageBreakdown({
      mode: "water",
      currentDensityACm2: 2.0,
      waterConditions: { temperatureK: 353.15, pressureBar: 30, gasHumidityMode: "saturated" },
      anodeKinetics: { kind: "tafel", exchangeCurrentDensityACm2: 1e-7, tafelSlopeMvPerDec: 45 },
      cathodeKinetics: { kind: "tafel", exchangeCurrentDensityACm2: 1e-3, tafelSlopeMvPerDec: 30 },
      asrSpec: { membraneThicknessUm: 127, membraneConductivityMsPerCm: 140, contactResistanceOhmCm2: 0.025 },
      massTransportOverpotentialV: 0.035,
      faradaicEfficiency: 0.99,
    });
    expect(pemwe.cellVoltageV).toBeGreaterThan(1.75);
    expect(pemwe.cellVoltageV).toBeLessThan(2.15);
    expect(pemwe.specificEnergyKwhPerKg).toBeGreaterThan(45);
    expect(pemwe.specificEnergyKwhPerKg).toBeLessThan(60);
  });

  it("renders Sub-Tab 5 (Battery GCD dQ/dV, GITT D_ion, EIS Brug C_eff & Supercapacitor Ragone SVG)", () => {
    const html = renderToStaticMarkup(
      <CleanEnergyElectroDevicePanel defaultExpanded defaultTab="battery-storage" />,
    );
    expect(html).toContain("panel-battery-storage");
    expect(html).toContain("supercapacitor-ragone-svg-img");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("CPE 弥散审计");
    expect(html).not.toContain("<kbd");

    const chg = parseGcdCapacityVoltageRows(
      "0, 2.85\n6, 3.36\n18, 3.43\n55, 3.448\n105, 3.455\n144, 3.470\n156, 3.62\n162, 4.00",
    );
    const dis = parseGcdCapacityVoltageRows(
      "0, 3.98\n6, 3.46\n20, 3.412\n65, 3.402\n115, 3.395\n148, 3.372\n156, 3.12\n159.5, 2.60",
    );
    const gcd = analyzeGcdCycle({
      chargePoints: chg,
      dischargePoints: dis,
      activeMassMg: 8.5,
      theoreticalCapacityMahPerG: 170,
      dqDvOptions: { voltageBinWidthV: 0.01 },
    });
    expect(gcd.coulombicEfficiencyPct).toBeCloseTo((159.5 / 162) * 100, 2);
    expect(gcd.redoxCouples.length).toBeGreaterThanOrEqual(1);
    expect(gcd.redoxCouples[0]!.formalPotentialV).toBeCloseTo(3.425, 1);

    const pulses = parseGittPulseRows(
      "600, 0.25, 3.380, 3.392, 3.436, 3.398\n600, 0.25, 3.398, 3.411, 3.468, 3.412",
    );
    const gitt = analyzeMultiPulseGittTitration({
      geometry: {
        mode: "spherical_particle",
        particleRadiusCm: 5.0e-5,
        activeMassG: 0.0085,
        molarMassGPerMol: 157.76,
        electrodeAreaCm2: 1.13,
      },
      initialStoichiometryDelta: 0.95,
      pulses,
    });
    expect(gitt.stepCount).toBe(2);
    expect(gitt.validSemiInfiniteStepCount).toBe(2);
    expect(gitt.arithmeticMeanDiffusivityCm2PerSec).toBeGreaterThan(1e-15);

    const brug = computeBrugEffectiveCapacitance({
      rsOhm: 3.2,
      rctOhm: 28.5,
      cpeQ: 1.45e-4,
      cpeExponentN: 0.84,
      electrodeAreaCm2: 1.13,
    });
    expect(brug.cEffBrugMicrofarad).toBeGreaterThan(20);
    expect(brug.cEffBrugMicrofarad).toBeLessThan(145);
    expect(brug.hasSignificantCpeDispersion).toBe(true);

    const gcdRuns = parseSupercapRateSummaryToGcdRuns(
      "1, 68.0, 0.012, 0.04\n5, 12.6, 0.058, 0.02\n20, 2.72, 0.228, 0.00",
      1.0,
      4.0,
    );
    const ragone = analyzeSupercapacitorRagone({
      series: [{ id: "mxene", name: "MXene", activeMassMg: 4.0, gcdRuns }],
    });
    expect(ragone.series[0]!.maxSpecificEnergyWhPerKg).toBeGreaterThan(8);
    expect(ragone.svg).toContain("<svg");
  });

  it("parses headered CSV/TSV laboratory paste tables and filters comments cleanly", () => {
    const nyq = parseEisNyquistRows("freq_Hz, Z_re, Z_im_neg\n# comment\n1000, 3.2, 0.4\n10, 14.5, 8.2");
    expect(nyq).toHaveLength(2);
    expect(nyq[0]!.frequencyHz).toBe(1000);

    const liq = parseCo2rrLiquidRows("formate, 4.2, 1.5\nEtOH, 2.8, 0");
    expect(liq).toHaveLength(2);
    expect(liq[0]!.anolyteConcentrationMm).toBe(1.5);
    expect(liq[1]!.anolyteConcentrationMm).toBeUndefined();
  });

  it("evaluates all 15 built-in wet-lab and DFT presets across all 5 sub-tabs without error", () => {
    for (const preset of REF_KINETICS_PRESETS) {
      const res = evaluateTab1RefKinetics(preset);
      expect(Number.isFinite(res.refConversion.convertedPotentialV)).toBe(true);
      expect(res.butlerVolmer.j0).toBeGreaterThan(0);
      expect(res.kouteckyLevich.electronTransferNumber).toBeGreaterThan(1.5);
    }
    for (const preset of CHE_VOLCANO_PRESETS) {
      const res = evaluateTab2CheVolcano(preset);
      expect(Number.isFinite(res.pathway.limitingPotentialVvsRhe)).toBe(true);
      expect(res.volcanoSvg).toContain("<svg");
    }
    for (const preset of SEMICONDUCTOR_PEC_PRESETS) {
      const res = evaluateTab3SemiconductorPec(preset);
      expect(res.mottSchottky.primaryBranch.carrierDensityCm3).toBeGreaterThan(0);
      expect(res.mottSchottky.svg).toContain("<svg");
      expect(res.ipceAm15g.svg).toContain("<svg");
    }
    for (const preset of CO2RR_ELECTROLYZER_PRESETS) {
      const res = evaluateTab4Co2rrElectrolyzer(preset);
      expect(res.co2rrClosure.products.length).toBeGreaterThan(0);
      expect(res.electrolyzer.specificEnergyKwhPerKg).toBeGreaterThan(35);
    }
    for (const preset of BATTERY_STORAGE_PRESETS) {
      const res = evaluateTab5BatteryStorage(preset);
      expect(res.gcdCycle.dischargeSpecificCapacityMahPerG).toBeGreaterThan(100);
      expect(res.ragone.svg).toContain("<svg");
    }
  });
});
