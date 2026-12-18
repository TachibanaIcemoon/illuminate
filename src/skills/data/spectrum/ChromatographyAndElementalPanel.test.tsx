import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  analyzeChromatogramSuitability,
  convertLinearVelocityMmPerSecToFlowRateMlMin,
  fitVanDeemter,
} from "../../../shared/scientific-engines/spectroscopy/hplcResolutionVanDeemter";
import {
  computeKaganSelectivity,
  solveKaganConversionForTargetSubstrateEe,
} from "../../../shared/scientific-engines/spectroscopy/chiralKaganKineticResolution";
import { runCatalystIcpMassBalance } from "../../../shared/scientific-engines/spectroscopy/icpDigestionMetalLoading";
import { auditChnsAndFindSolvates } from "../../../shared/scientific-engines/spectroscopy/chnsCombustionSolvateFinder";
import {
  analyzeTgaDtgCurve,
  fitKissingerActivationEnergy,
  simulateNonIsothermalTgaCurve,
} from "../../../shared/scientific-engines/spectroscopy/tgaDtgKissingerPyrolysis";
import {
  ChromatographyAndElementalPanel,
  parseChiralPeakCsv,
  parseChromatographicPeaksCsv,
  parseFiltrateIcpAnalytesCsv,
  parseFreshIcpAnalytesCsv,
  parseKissingerCsv,
  parseQuickChnsLine,
  parseTgaCurveCsv,
  parseVanDeemterCsv,
  type ChromatographyElementalSubTab,
} from "./ChromatographyAndElementalPanel";

describe("ChromatographyAndElementalPanel workbench", () => {
  it("renders Tab 1 (USP/EP Chromatographic Suitability & Van Deemter) via SSR and executes plate/velocity math", () => {
    const html = renderToStaticMarkup(
      createElement(ChromatographyAndElementalPanel, {
        initialTab: "hplc-van-deemter",
      }),
    );

    expect(html).toContain('data-testid="chromatography-elemental-panel"');
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain('data-testid="subtab-hplc-van-deemter"');
    expect(html).toContain('data-testid="van-deemter-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("FDCA");
    expect(html).toContain("HMFCA");

    const peaks = parseChromatographicPeaksCsv(
      "PeakA, 2.00, 0.10, 0.059, 0.125, 0.058\nPeakB, 2.45, 0.12, 0.071, 0.150, 0.068",
    );
    expect(peaks).toHaveLength(2);
    const report = analyzeChromatogramSuitability(peaks, {
      deadTime: 0.5,
      columnLengthMm: 100,
      particleDiameterUm: 1.7,
      preferredMethod: "usp-tangent",
    });
    expect(report.allBaselineResolved).toBe(true);
    expect(report.minimumResolution).toBeCloseTo(4.0909, 3);

    const vdPts = parseVanDeemterCsv("0.6, 6.37\n1.2, 4.29\n2.0, 3.69\n2.6, 3.62\n4.0, 3.83\n6.0, 4.44");
    const vdFit = fitVanDeemter(vdPts, { columnLengthInPlateHeightUnits: 100_000 });
    expect(vdFit.uOpt).toBeGreaterThan(2.3);
    expect(vdFit.uOpt).toBeLessThan(2.9);
    expect(vdFit.rSquared).toBeGreaterThan(0.999);

    const optFlow = convertLinearVelocityMmPerSecToFlowRateMlMin(vdFit.uOpt, {
      columnInnerDiameterMm: 2.1,
      totalPorosity: 0.68,
    });
    expect(optFlow).toBeGreaterThan(0.3);
    expect(optFlow).toBeLessThan(0.45);
  });

  it("renders Tab 2 (Chiral Kinetic Resolution Kagan s-Factor & Polarimetry) via SSR and verifies Kagan math", () => {
    const html = renderToStaticMarkup(
      createElement(ChromatographyAndElementalPanel, {
        initialTab: "chiral-kagan",
      }),
    );

    expect(html).toContain('data-testid="subtab-chiral-kagan"');
    expect(html).toContain('data-testid="kagan-profile-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("质量守恒自洽通过");
    expect(html).toContain("CHCl3");

    const parsedChiral = parseChiralPeakCsv("R-Epoxide, 99200\nS-Epoxide, 800");
    expect(parsedChiral).not.toBeNull();
    expect(parsedChiral?.areas).toEqual([99200, 800]);

    const kagan = computeKaganSelectivity({
      conversionPercent: 51.2,
      eeSubstratePercent: 98.4,
      eeProductPercent: 93.8,
      temperatureC: 25,
    });
    expect(kagan.sFactor).toBeGreaterThan(100);
    expect(kagan.deltaDeltaGKcalPerMol).toBeGreaterThan(2.8);
    expect(kagan.massBalanceAudit?.isMassBalanceConsistent).toBe(true);

    const quench = solveKaganConversionForTargetSubstrateEe(kagan.sFactor, 0.99);
    expect(quench.eeSubstratePercent).toBeCloseTo(99.0, 4);
    expect(quench.conversionPercent).toBeGreaterThan(50);
  });

  it("renders Tab 3 (Catalyst ICP-OES/MS Loading & Filtrate Leaching) via SSR and verifies 3-way mass balance", () => {
    const html = renderToStaticMarkup(
      createElement(ChromatographyAndElementalPanel, {
        initialTab: "icp-leaching",
      }),
    );

    expect(html).toContain('data-testid="subtab-icp-leaching"');
    expect(html).toContain('data-testid="icp-balance-svg-img"');
    expect(html).toContain("Pt0.751Co0.249");
    expect(html).toContain("3:1");

    const freshAnalytes = parseFreshIcpAnalytesCsv(
      "Pt, 11.80;11.76;11.84, ppm, 0.02, 1, 15.0\nCo, 1.19;1.20;1.18, ppm, 0.01, 1, 1.55",
    );
    const { analytes: filtrateAnalytes, spentWtByElement } = parseFiltrateIcpAnalytesCsv(
      "Pt, 24.0, ppb, 0.5, 1, 15.15\nCo, 780.0, ppb, 2.0, 1, 1.42",
    );

    const balance = runCatalystIcpMassBalance({
      freshDigestion: {
        digestedCatalystMassMg: 20.0,
        volumetricFlaskVolumeMl: 50,
        moistureLossPercent: 2.0,
        dilutionFactor: 5,
        analytes: freshAnalytes,
      },
      catalystMassInReactorMg: 40.0,
      totalFiltrateVolumeMl: 25.0,
      filtrateDilutionFactor: 2,
      filtrateAnalytes,
      isolatedProductMassMg: 250.0,
      spentCatalyst: {
        recoveredDryCatalystMassMg: 38.5,
        measuredWtPercentByElement: spentWtByElement,
      },
    });

    expect(balance.freshLoading.analytes[0]?.wtPercent).toBeCloseTo(15.026, 2);
    expect(balance.freshLoading.stoichiometry.primaryM1M2?.integerApprox?.label).toBe("3:1");
    expect(balance.leaching.analytes[1]?.percentMetalLeached).toBeGreaterThan(5.0);
    expect(balance.leaching.analytes[0]?.massBalanceClosurePercent).toBeGreaterThan(95);
    expect(balance.leaching.analytes[0]?.massBalanceClosurePercent).toBeLessThan(105);
  });

  it("renders Tab 4 (CHNS ±0.40% Elemental Microanalysis & Solvate Finder) via SSR and resolves 0.5 EtOAc solvate", () => {
    const html = renderToStaticMarkup(
      createElement(ChromatographyAndElementalPanel, {
        initialTab: "chns-solvate",
      }),
    );

    expect(html).toContain('data-testid="subtab-chns-solvate"');
    expect(html).toContain('data-testid="chns-residual-svg-img"');
    expect(html).toContain('data-testid="chns-acs-report-box"');
    expect(html).toContain("C15H14N2O2S · 0.5 EtOAc");
    expect(html).toContain("Anal. Calcd for");

    const quick = parseQuickChnsLine("C: 61.74, H: 5.53, N: 8.44, S: 9.66");
    expect(quick).toEqual({ C: 61.74, H: 5.53, N: 8.44, S: 9.66 });

    const audit = auditChnsAndFindSolvates("C15H14N2O2S", quick, {
      tolerancePercent: 0.4,
      maxEquivalents: 3,
      step: 0.25,
      maxCoSolvents: 1,
    });
    expect(audit.diagnosis).toBe("solvate_resolved");
    expect(audit.anhydrous.passesTolerance).toBe(false);
    expect(audit.bestMatch.solvateFormula).toBe("C15H14N2O2S · 0.5 EtOAc");
    expect(audit.bestMatch.evaluation.passesTolerance).toBe(true);
    expect(audit.bestMatch.evaluation.maxAbsDelta).toBeLessThan(0.1);
  });

  it("renders Tab 5 (TGA/DTG Multi-Stage Pyrolysis & Kissinger Ea) via SSR and verifies step segmentation & Kissinger fit", () => {
    const html = renderToStaticMarkup(
      createElement(ChromatographyAndElementalPanel, {
        initialTab: "tga-kissinger",
      }),
    );

    expect(html).toContain('data-testid="subtab-tga-kissinger"');
    expect(html).toContain('data-testid="tga-dtg-svg-img"');
    expect(html).toContain('data-testid="kissinger-svg-img"');
    expect(html).toContain("2 个台阶");
    expect(html).toContain("Step 1");
    expect(html).toContain("Step 2");

    const sim = simulateNonIsothermalTgaCurve({
      startTemperature: 40,
      endTemperature: 620,
      temperatureStep: 5,
      temperatureUnit: "C",
      heatingRateKPerMin: 10,
      stages: [
        { massLossPercent: 14.5, activationEnergyKjPerMol: 58, preExponentialPerSecond: 2.5e5 },
        { massLossPercent: 48.0, activationEnergyKjPerMol: 142, preExponentialPerSecond: 4.0e9 },
      ],
    });
    const csv = sim.map((p) => `${p.temperature}, ${p.mass}`).join("\n");
    const parsedTga = parseTgaCurveCsv(csv);
    const analysis = analyzeTgaDtgCurve(parsedTga, { temperatureUnit: "C" });
    expect(analysis.steps).toHaveLength(2);
    expect(analysis.residualAshPercent).toBeCloseTo(37.5, 1);

    const kissPts = parseKissingerCsv("5, 385.10\n10, 400.78\n20, 417.30\n40, 434.72", "C");
    const kissFit = fitKissingerActivationEnergy(kissPts);
    expect(kissFit.activationEnergyKjPerMol).toBeCloseTo(151.0, 1);
    expect(kissFit.rSquared).toBeGreaterThan(0.999);
  });

  it("evaluates dual-ee Kagan mass-balance conversion without external internal standard and binary CHNS co-solvates", () => {
    const dualEe = computeKaganSelectivity({
      eeSubstratePercent: 95.6,
      eeProductPercent: 88.2,
      temperatureC: 20,
    });
    expect(dualEe.mode).toBe("dual-substrate-product-ee");
    expect(dualEe.conversionPercent).toBeCloseTo((95.6 / (95.6 + 88.2)) * 100, 4);
    expect(dualEe.sFactor).toBeGreaterThan(55);

    const binarySolvate = auditChnsAndFindSolvates(
      "C22H27ClN2Pd",
      { C: 52.64, H: 5.74, N: 5.42 },
      { tolerancePercent: 0.4, maxEquivalents: 2, step: 0.25, maxCoSolvents: 2 },
    );
    expect(binarySolvate.diagnosis).toBe("solvate_resolved");
    expect(binarySolvate.bestMatch.evaluation.passesTolerance).toBe(true);
  });

  it("supports collapsed Liquid Glass state, activeSampleName badge, onDismiss button, and strictly forbids kbd or unsafe SVG markup across all 5 sub-tabs", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(ChromatographyAndElementalPanel, {
        defaultExpanded: false,
        activeSampleName: "Cat-Batch-09",
        onDismiss: () => undefined,
      }),
    );
    expect(collapsedHtml).toContain("样品: Cat-Batch-09");
    expect(collapsedHtml).toContain('data-testid="chrom-elem-dismiss"');
    expect(collapsedHtml).toContain("展开工作台");
    expect(collapsedHtml).not.toContain('role="tablist"');

    const allTabs: readonly ChromatographyElementalSubTab[] = [
      "hplc-van-deemter",
      "chiral-kagan",
      "icp-leaching",
      "chns-solvate",
      "tga-kissinger",
    ];
    for (const tab of allTabs) {
      const html = renderToStaticMarkup(
        createElement(ChromatographyAndElementalPanel, { initialTab: tab }),
      );
      expect(html.toLowerCase()).not.toContain("<kbd");
      expect(html).toContain('src="data:image/svg+xml;charset=utf-8,%3Csvg');
    }
  });
});
