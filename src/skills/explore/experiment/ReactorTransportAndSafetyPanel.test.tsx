import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  compareFlowReactorsForConversion,
  integrateLevenspiel,
  sizeContinuousFlowReactor,
} from "../../../shared/scientific-engines/kinetics/continuousFlowReactorSizing";
import { analyzeFlowRtd } from "../../../shared/scientific-engines/kinetics/flowRtdDispersionPeclet";
import {
  computeEffectiveDiffusivity,
  computeThieleAndEffectiveness,
  evaluateCatalystTransportCriteria,
} from "../../../shared/scientific-engines/kinetics/transportWeiszPraterMears";
import { analyzeGasLiquidMassTransferRegime } from "../../../shared/scientific-engines/kinetics/gasLiquidMassTransferHatta";
import {
  classifyStoesselCriticality,
  computeThermalInertiaPhiFactor,
  evaluateReactionRunawaySafety,
} from "../../../shared/scientific-engines/kinetics/calorimetryRunawaySafety";
import {
  compareBatchVsMicroflowPhotoreactor,
  computeSpatialIntensityProfile,
} from "../../../shared/scientific-engines/bio-manuscript/photoreactorBeerLambertFlux";
import {
  planElectrosynthesisFaraday,
  scaleElectrosynthesisPlan,
} from "../../../shared/scientific-engines/bio-manuscript/electrosynthesisFaradayScale";
import {
  buildBeerLambertProfileSvg,
  buildLevenspielComparisonSvg,
  buildRtdDimensionlessSvg,
  buildStoesselCriticalitySvg,
  buildThieleEffectivenessSvg,
  parseTracerCsvText,
  ReactorTransportAndSafetyPanel,
} from "./ReactorTransportAndSafetyPanel";

describe("ReactorTransportAndSafetyPanel SSR & Scientific Engine Verification", () => {
  it("1. renders collapsible Liquid Glass workbench header and Sub-Tab 1 (Continuous-Flow Sizing) via SSR without <kbd> or inline <svg>", () => {
    const expandedHtml = renderToStaticMarkup(
      createElement(ReactorTransportAndSafetyPanel, {
        initialTab: "flow-sizing",
        initialReactionTitle: "HMF Aerobic Flow Oxidation",
      }),
    );

    expect(expandedHtml).toContain('data-testid="reactor-transport-safety-panel"');
    expect(expandedHtml).toContain("rgba(37,99,235,0.16)");
    expect(expandedHtml).toContain("HMF Aerobic Flow Oxidation");
    expect(expandedHtml).toContain('data-testid="subpanel-flow-sizing"');
    expect(expandedHtml).toContain('data-testid="flow-levenspiel-svg-img"');
    expect(expandedHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(expandedHtml).toContain("WHSV");
    expect(expandedHtml).toContain("GHSV");
    expect(expandedHtml).not.toContain("<kbd");
    expect(expandedHtml).not.toContain("<svg");

    const collapsedHtml = renderToStaticMarkup(
      createElement(ReactorTransportAndSafetyPanel, {
        defaultCollapsed: true,
      }),
    );
    expect(collapsedHtml).toContain("Expand Workbench");
    expect(collapsedHtml).not.toContain('data-testid="subpanel-flow-sizing"');
    expect(collapsedHtml).not.toContain("<kbd");
    expect(collapsedHtml).not.toContain("<svg");
  });

  it("2. renders Sub-Tab 2 (Flow RTD Peclet) and Sub-Tab 3 (Thiele / Weisz-Prater / Mears / Hatta) via SSR cleanly", () => {
    const rtdHtml = renderToStaticMarkup(
      createElement(ReactorTransportAndSafetyPanel, {
        initialTab: "rtd-peclet",
      }),
    );
    expect(rtdHtml).toContain('data-testid="subpanel-rtd-peclet"');
    expect(rtdHtml).toContain('data-testid="rtd-dimensionless-svg-img"');
    expect(rtdHtml).toContain("Axial Peclet Pe");
    expect(rtdHtml).toContain("Dead-Zone Fraction");
    expect(rtdHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(rtdHtml).not.toContain("<kbd");
    expect(rtdHtml).not.toContain("<svg");

    const transportHtml = renderToStaticMarkup(
      createElement(ReactorTransportAndSafetyPanel, {
        initialTab: "transport-hatta",
      }),
    );
    expect(transportHtml).toContain('data-testid="subpanel-transport-hatta"');
    expect(transportHtml).toContain('data-testid="transport-thiele-svg-img"');
    expect(transportHtml).toContain("Weisz-Prater C_WP");
    expect(transportHtml).toContain("Mears Mass C_M");
    expect(transportHtml).toContain("Hatta Ha");
    expect(transportHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(transportHtml).not.toContain("<kbd");
    expect(transportHtml).not.toContain("<svg");
  });

  it("3. renders Sub-Tab 4 (Calorimetry & Stoessel 1..5) and Sub-Tab 5 (Microflow Photo & Faraday Electro) via SSR cleanly", () => {
    const calHtml = renderToStaticMarkup(
      createElement(ReactorTransportAndSafetyPanel, {
        initialTab: "calorimetry-stoessel",
      }),
    );
    expect(calHtml).toContain('data-testid="subpanel-calorimetry-stoessel"');
    expect(calHtml).toContain('data-testid="stoessel-hazard-banner"');
    expect(calHtml).toContain('data-testid="stoessel-ladder-svg-img"');
    expect(calHtml).toContain("Class 1");
    expect(calHtml).toContain("MTSR");
    expect(calHtml).toContain("T_D24");
    expect(calHtml).not.toContain("<kbd");
    expect(calHtml).not.toContain("<svg");

    const peHtml = renderToStaticMarkup(
      createElement(ReactorTransportAndSafetyPanel, {
        initialTab: "photo-electro-scaleup",
      }),
    );
    expect(peHtml).toContain('data-testid="subpanel-photo-electro-scaleup"');
    expect(peHtml).toContain('data-testid="photo-beer-lambert-svg-img"');
    expect(peHtml).toContain("Optical Depths l_90 / l_99");
    expect(peHtml).toContain("Faradaic Efficiency (FE%)");
    expect(peHtml).toContain("Preserved Current Density j");
    expect(peHtml).not.toContain("<kbd");
    expect(peHtml).not.toContain("<svg");
  });

  it("4. sizes PFR, CSTR, and N-CSTR cascades accurately with WHSV, STP GHSV, STY, and Levenspiel SVG generation", () => {
    const pfr = sizeContinuousFlowReactor({
      reactorType: "PFR",
      targetConversion: 0.9,
      inletConcentrationMolPerL: 0.5,
      volumetricFlowLPerH: 2.0,
      rateConstant: 0.02,
      reactionOrder: 1,
      rateTimeUnit: "s",
      productMolarMassGPerMol: 124.1,
      selectivity: 0.95,
      catalystBulkDensityGPerL: 800,
      feedDensityGPerL: 960,
      gasOperatingTempK: 373.15,
      gasOperatingPressureBar: 4.0,
    });

    expect(pfr.damkohlerNumber).toBeCloseTo(-Math.log(0.1), 6);
    expect(pfr.whsvPerH).not.toBeNull();
    expect(pfr.ghsvPerH).toBeGreaterThan(pfr.spaceVelocityOperatingPerH);
    expect(pfr.spaceTimeYieldGPerLPerH).toBeGreaterThan(100);

    const comp = compareFlowReactorsForConversion({
      targetConversion: 0.9,
      inletConcentrationMolPerL: 0.5,
      volumetricFlowLPerH: 2.0,
      rateConstant: 0.02,
      reactionOrder: 2,
      rateTimeUnit: "s",
      cstrSeriesCounts: [1, 2, 4, 8],
    });

    expect(comp.pfr.reactorVolumeL).toBeLessThan(comp.cstrSeries[2]!.reactorVolumeL);
    expect(comp.cstrSeries[2]!.reactorVolumeL).toBeLessThan(comp.singleCstr.reactorVolumeL);

    const lev = integrateLevenspiel({
      molarFlowA0: (0.5 * 2.0) / 3600,
      targetConversion: 0.9,
      rateAtConversion: (x) => 0.02 * Math.pow(0.5 * (1 - x), 2),
    });
    const svg = buildLevenspielComparisonSvg(lev, comp);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("Levenspiel Plot");
  });

  it("5. parses tracer time-series and diagnoses both high-Peclet plug flow and bimodal bypass + dead-zone maldistribution", () => {
    const healthyPts = parseTracerCsvText(
      "t, C\n5, 0\n8, 0.25\n9, 0.78\n10, 1.20\n11, 0.76\n12, 0.24\n15, 0",
    );
    expect(healthyPts.length).toBe(7);

    const healthyRtd = analyzeFlowRtd(healthyPts, {
      mode: "pulse",
      boundaryCondition: "closed-closed",
      reactorVolume: 20,
      volumetricFlowRate: 2.0,
    });
    expect(healthyRtd.tMean).toBeCloseTo(10.0, 1);
    expect(healthyRtd.pecletClosed).toBeGreaterThan(50);
    expect(healthyRtd.diagnostics.anomalies.length).toBe(0);
    expect(healthyRtd.diagnostics.flowRegime).toBe("near_plug_flow");

    const malPts = parseTracerCsvText(
      "0.4, 0.02\n1.2, 0.90\n2.2, 0.12\n3.5, 0.08\n5.5, 0.50\n7.0, 0.95\n9.0, 0.48\n12.0, 0.08\n15.0, 0",
    );
    const malRtd = analyzeFlowRtd(malPts, {
      mode: "pulse",
      reactorVolume: 30,
      volumetricFlowRate: 3.0,
    });
    expect(malRtd.diagnostics.hasBypass).toBe(true);
    expect(malRtd.diagnostics.hasDeadVolume).toBe(true);
    expect(malRtd.diagnostics.flowRegime).toBe("maldistributed_bypass_or_dead_zone");

    const rtdSvg = buildRtdDimensionlessSvg(malRtd);
    expect(rtdSvg).toContain("Dimensionless RTD");
  });

  it("6. evaluates Thiele effectiveness, Weisz-Prater / Mears / Anderson pellet criteria, and Gas-Liquid Hatta regimes", () => {
    const effDiff = computeEffectiveDiffusivity({
      bulkDiffusivityM2PerS: 2.4e-9,
      porosity: 0.5,
      tortuosity: 3.0,
    });
    expect(effDiff.effectiveDiffusivityM2PerS).toBeCloseTo(4.0e-10, 13);

    const fineAudit = evaluateCatalystTransportCriteria({
      observedRateMolPerKgCatS: 0.01,
      pelletDensityKgPerM3: 1400,
      pelletRadiusM: 0.00004,
      effectiveDiffusivityM2PerS: effDiff.effectiveDiffusivityM2PerS,
      massTransferCoeffMPerS: 2e-3,
      bulkConcentrationMolPerM3: 250,
      heatTransferCoeffWPerM2K: 400,
      bulkTemperatureK: 353.15,
      deltaHRxnKJPerMol: -90,
      activationEnergyKJPerMol: 80,
      effectiveThermalConductivityWPerMK: 0.45,
    });
    expect(fineAudit.isIntrinsicKineticsValid).toBe(true);

    const largeThiele = computeThieleAndEffectiveness({
      pelletRadiusM: 0.002,
      rateConstantPerPelletVol: 6.0,
      effectiveDiffusivityM2PerS: effDiff.effectiveDiffusivityM2PerS,
      geometry: "sphere",
      trueActivationEnergyKJPerMol: 100,
    });
    expect(largeThiele.effectivenessFactor).toBeLessThan(0.15);
    expect(largeThiele.apparentActivationEnergyKJPerMol!).toBeLessThan(60);

    const fastHatta = analyzeGasLiquidMassTransferRegime({
      solubility: { gas: "CO2", temperatureC: 35, partialPressureBar: 1.5 },
      kLMPerS: 1.4e-4,
      interfacialAreaPerM: 320,
      k2LPerMolS: 6200,
      bulkConcentrationBMolPerL: 1.5,
      filmModel: "danckwerts",
    });
    expect(fastHatta.hattaNumber).toBeGreaterThan(3);
    expect(fastHatta.hattaRegime).toBe("fast");
    expect(fastHatta.isMassTransferStarved).toBe(true);

    const thieleSvg = buildThieleEffectivenessSvg(
      largeThiele.thieleModulus,
      largeThiele.effectivenessFactor,
      "sphere",
    );
    expect(thieleSvg).toContain("Thiele Modulus");
  });

  it("7. computes adiabatic ΔT_ad, MTSR, Frank-Kamenetskii T_D24, and classifies Stoessel Hazard Classes 1, 4, and 5", () => {
    const phi = computeThermalInertiaPhiFactor({
      sampleMassKg: 0.005,
      sampleSpecificHeatJPerKgK: 1900,
      vesselMassKg: 0.01,
      vesselSpecificHeatJPerKgK: 500,
    });
    expect(phi.phiFactor).toBeGreaterThan(1.5);

    const class1Safety = evaluateReactionRunawaySafety({
      processTemperatureC: 40,
      mttC: 110,
      thermalAccumulationFraction: 0.18,
      synthesisCalorimetry: {
        specificHeatCapacityJPerKgK: 1920,
        reactionEnthalpyKJPerMol: -85,
        concentrationMolPerL: 1.05,
        densityKgPerL: 0.94,
      },
      decompositionKinetics: {
        activationEnergyKJPerMol: 142,
        specificHeatCapacityJPerKgK: 1920,
        refSpecificPowerWPerKg: 3.2,
        refTemperatureC: 215,
      },
    });
    expect(class1Safety.hazardClass).toBe(1);
    expect(class1Safety.mtsr.mtsrC).toBeLessThan(110);
    expect(class1Safety.td24C).toBeGreaterThan(110);

    const class4 = classifyStoesselCriticality({
      processTemperatureC: 35,
      mttC: 66,
      td24C: 115,
      mtsrC: 132,
      deltaTAdK: 185,
    });
    expect(class4.hazardClass).toBe(4);
    expect(class4.evaporativeBarrierProtectsDecomposition).toBe(true);

    const class5 = classifyStoesselCriticality({
      processTemperatureC: 65,
      mttC: 145,
      td24C: 122,
      mtsrC: 198,
      deltaTAdK: 160,
    });
    expect(class5.hazardClass).toBe(5);
    expect(class5.riskLevel).toBe("critical_runaway");

    const ladderSvg = buildStoesselCriticalitySvg(class1Safety);
    expect(ladderSvg).toContain("Stoessel Criticality Class 1");
    expect(ladderSvg).toContain("&lt;");
  });

  it("8. plans microflow Beer-Lambert dark-zone elimination and constant-current-density Faraday electrosynthesis scale-up", () => {
    const photoComp = compareBatchVsMicroflowPhotoreactor({
      wavelengthNm: 455,
      epsilonMolarCm: 6300,
      chromophoreConcentrationM: 0.002,
      substrateConcentrationM: 0.1,
      campaignVolumeMl: 250,
      targetPhotonEquivalents: 2.5,
      batchDiameterCm: 5.0,
      batchOpticalPowerW: 18,
      microflowTubingIdMm: 1.6,
      microflowCoilVolumeMl: 10,
      microflowOpticalPowerW: 24,
      microflowIlluminationGeometry: "radial-symmetric",
    });

    expect(photoComp.batch.optics.darkZoneMixingStarvation).toBe(true);
    expect(photoComp.microflow.optics.darkZoneMixingStarvation).toBe(false);
    expect(photoComp.eliminatesDarkZoneStarvation).toBe(true);

    const batchProf = computeSpatialIntensityProfile(
      { epsilonMolarCm: 6300, concentrationM: 0.002, pathLengthCm: 5.0 },
      15,
    );
    const microProf = computeSpatialIntensityProfile(
      { epsilonMolarCm: 6300, concentrationM: 0.002, pathLengthCm: 0.16 },
      15,
    );
    const blSvg = buildBeerLambertProfileSvg(batchProf, microProf, photoComp.batch.optics.l99Mm);
    expect(blSvg).toContain("Beer-Lambert Optical Attenuation");

    const discoveryElectro = planElectrosynthesisFaraday({
      substrateMmol: 0.8,
      electronsPerMolecule: 2,
      chargeEquivalentsFPerMol: 2.1,
      appliedCurrentMa: 18,
      electrodeAreaCm2: 1.8,
      reactionVolumeMl: 8.0,
      supportingElectrolyte: {
        electrolyte: "LiClO4",
        concentrationM: 0.1,
      },
      averageCellVoltageV: 3.6,
      productMolarMassGPerMol: 194.23,
      isolatedYieldPercent: 88,
    });

    expect(discoveryElectro.currentDensityMaPerCm2).toBeCloseTo(10.0, 6);
    expect(discoveryElectro.postRunEfficiency?.faradaicEfficiencyPercent).toBeCloseTo(
      (0.88 * 2 * 100) / 2.1,
      3,
    );
    expect(discoveryElectro.warnings.some((w) => w.includes("Perchlorate"))).toBe(true);

    const scaledElectro = scaleElectrosynthesisPlan({
      reference: discoveryElectro,
      targetSubstrateMmol: 20.0,
      targetElectrodeAreaCm2: 24.0,
    });
    expect(scaledElectro.scaleFactor).toBeCloseTo(25.0, 6);
    expect(scaledElectro.preservedCurrentDensityMaPerCm2).toBeCloseTo(10.0, 6);
    expect(scaledElectro.scaledPlan.appliedCurrentMa).toBeCloseTo(240.0, 6);
  });
});
