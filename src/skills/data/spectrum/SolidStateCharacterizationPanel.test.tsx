import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  computeBraggDSpacing,
  fitWilliamsonHall,
  refineHexagonalLatticeParameters,
} from "../../../shared/scientific-engines/spectroscopy/xrdScherrerWilliamsonHall";
import {
  analyzeUvVisKubelkaMunkTauc,
  fitTaucBandGap,
  reflectanceFromKubelkaMunk,
  HC_EV_NM,
} from "../../../shared/scientific-engines/spectroscopy/uvVisKubelkaMunkTauc";
import { analyzePhysisorptionPorosity } from "../../../shared/scientific-engines/spectroscopy/betRouquerolPorosity";
import { auditXpsSpectrumFit } from "../../../shared/scientific-engines/spectroscopy/xpsChargeSpinOrbitAudit";
import {
  analyzeRamanCarbonDefects,
  extractAndAnalyzeCarbonRamanSpectrum,
  predictMultiLaserRamanResponse,
} from "../../../shared/scientific-engines/spectroscopy/ramanCarbonDefectIdIg";
import {
  SolidStateCharacterizationPanel,
  renderWilliamsonHallSvg,
  type SolidStateSubTabId,
} from "./SolidStateCharacterizationPanel";

describe("SolidStateCharacterizationPanel workbench", () => {
  it("1. renders Sub-Tab 1 (Powder XRD) with Liquid Glass border, CeO2 Williamson-Hall size/microstrain, cubic unit cell, and encoded SVG img", () => {
    const html = renderToStaticMarkup(
      createElement(SolidStateCharacterizationPanel, {
        initialTab: "xrd",
        activeSampleName: "CeO2-500C",
      }),
    );

    expect(html).toContain('data-testid="solid-state-characterization-panel"');
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain("Sample: CeO2-500C");
    expect(html).toContain('data-testid="solid-state-view-xrd"');
    expect(html).toContain('data-testid="xrd-kpi-wh-size"');
    expect(html).toContain('data-testid="xrd-kpi-microstrain"');
    expect(html).toContain('data-testid="xrd-kpi-lattice"');
    expect(html).toContain("a = 5.41");
    expect(html).toContain("Bravais: P/F");
    expect(html).toContain('data-testid="xrd-wh-svg-box"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");
  });

  it("2. renders Sub-Tab 2 (UV-Vis DRS Kubelka-Munk & Tauc) with Makula baseline-corrected Eg ~ 3.20 eV and encoded Tauc SVG plot", () => {
    const html = renderToStaticMarkup(
      createElement(SolidStateCharacterizationPanel, {
        initialTab: "uvvis-drs",
      }),
    );

    expect(html).toContain('data-testid="solid-state-view-uvvis-drs"');
    expect(html).toContain('data-testid="drs-kpi-bandgap"');
    expect(html).toContain("3.20");
    expect(html).toContain('data-testid="drs-kpi-linearity"');
    expect(html).toContain('data-testid="drs-tauc-svg-box"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,%3Csvg");
    expect(html).not.toContain("<kbd");

    // Deterministic direct semiconductor Tauc discrimination test
    const directSpectrum = Array.from({ length: 28 }, (_, idx) => {
      const wavelengthNm = 330 + idx * 7;
      const hv = HC_EV_NM / wavelengthNm;
      const taucY = 0.2 + (hv > 3.26 ? 25.0 * (hv - 3.26) : 0);
      const fr = Math.sqrt(taucY) / hv;
      return {
        wavelengthNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr, "percent"),
      };
    });
    const fit = fitTaucBandGap(directSpectrum, {
      transition: "direct",
      baselineMode: "makula",
    });
    expect(fit.bandGapEv).toBeCloseTo(3.26, 2);
    const dual = analyzeUvVisKubelkaMunkTauc(directSpectrum, { baselineMode: "makula" });
    expect(dual.preferredTransition).toBe("direct");
  });

  it("3. renders Sub-Tab 3 (ISO-9277 Rouquerol BET & t-Plot/BJH) with 4-criterion PASS audit and executes N2/Ar porosity analysis", () => {
    const html = renderToStaticMarkup(
      createElement(SolidStateCharacterizationPanel, {
        initialTab: "bet-porosity",
      }),
    );

    expect(html).toContain('data-testid="solid-state-view-bet-porosity"');
    expect(html).toContain('data-testid="bet-kpi-surface-area"');
    expect(html).toContain('data-testid="bet-rouquerol-audit-strip"');
    expect(html).toContain("C1 Monotonic n(1-P/P₀): PASS");
    expect(html).toContain("C2 Positive C &gt; 0: PASS");
    expect(html).toContain("C3 n_m in Window: PASS");
    expect(html).toContain("C4 |Δx_m| ≤ 20%: PASS");
    expect(html).toContain('data-testid="bet-bjh-svg-box"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");

    // Deterministic Ar 87K microporous isotherm verification
    const vm = 105;
    const c = 350;
    const arIso = [0.005, 0.01, 0.02, 0.04, 0.06, 0.08, 0.2, 0.4, 0.65, 0.9].map((x) => ({
      relativePressure: x,
      uptake:
        x <= 0.085
          ? (vm * c * x) / ((1 - x) * (1 + (c - 1) * x))
          : 112 + 12 * x,
    }));
    const porosity = analyzePhysisorptionPorosity({
      adsorptionPoints: arIso,
      adsorbate: "Ar_87K",
      uptakeUnit: "cm3_STP_g",
    });
    expect(porosity.bet.criteriaAudit.allFourPassed).toBe(true);
    expect(porosity.bet.windowRelativePressure[1]).toBeLessThanOrEqual(0.1);
    expect(porosity.tPlot.microporeVolumeCm3PerG).toBeGreaterThan(0.1);
  });

  it("4. renders Sub-Tab 4 (XPS Charge Calibration & Spin-Orbit Auditor) and detects quantum branching & FWHM violations", () => {
    const html = renderToStaticMarkup(
      createElement(SolidStateCharacterizationPanel, {
        initialTab: "xps-audit",
      }),
    );

    expect(html).toContain('data-testid="solid-state-view-xps-audit"');
    expect(html).toContain('data-testid="xps-kpi-charge-shift"');
    expect(html).toContain("-0.65 eV");
    expect(html).toContain("2 / 2 Passed");
    expect(html).toContain('data-testid="xps-audit-table"');
    expect(html).toContain('data-testid="xps-doublet-svg-box"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");

    // Deterministic violation detection on unconstrained Fe 2p & noise-overfit Pd 3d
    const brokenAudit = auditXpsSpectrumFit({
      measuredC1sEv: 285.8,
      doublets: [
        {
          coreLevel: "Fe 2p",
          chemicalState: "Fe3+",
          highJComponent: { bindingEnergyEv: 712.0, area: 10000, fwhmEv: 2.0 },
          lowJComponent: { bindingEnergyEv: 723.2, area: 8000, fwhmEv: 2.0 }, // 1.25:1 != 2:1 & Δ=11.2 != 13.6
        },
        {
          coreLevel: "Pd 3d",
          chemicalState: "metal",
          highJComponent: { bindingEnergyEv: 336.1, area: 9000, fwhmEv: 0.28 }, // < 0.45 eV Al Ka limit
          lowJComponent: { bindingEnergyEv: 341.36, area: 6000, fwhmEv: 0.3 },
        },
      ],
    });
    expect(brokenAudit.chargeCalibration.calibrationShiftEv).toBeCloseTo(-1.0, 5);
    expect(brokenAudit.allCompliant).toBe(false);
    expect(brokenAudit.failedDoublets).toBe(2);
    expect(brokenAudit.doubletAudits[0]!.recommendedConstrainedLowJ.area).toBeCloseTo(5000, 3);
  });

  it("5. renders Sub-Tab 5 (Carbon Raman ID/IG, Cancado La & Defect Density) with Eckmann vacancy typing and multi-laser table", () => {
    const html = renderToStaticMarkup(
      createElement(SolidStateCharacterizationPanel, {
        initialTab: "raman-carbon",
      }),
    );

    expect(html).toContain('data-testid="solid-state-view-raman-carbon"');
    expect(html).toContain('data-testid="raman-kpi-la"');
    expect(html).toContain("16.86 nm");
    expect(html).toContain("vacancy_like");
    expect(html).toContain('data-testid="raman-multilaser-table"');
    expect(html).toContain("514.5 nm");
    expect(html).toContain("785 nm");
    expect(html).toContain('data-testid="raman-lucchese-svg-box"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");
  });

  it("6. supports collapsed card rendering and enforces zero <kbd> tags across all 5 sub-tabs", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(SolidStateCharacterizationPanel, {
        defaultExpanded: false,
      }),
    );
    expect(collapsedHtml).toContain('data-testid="solid-state-collapse-toggle"');
    expect(collapsedHtml).toContain("展开工作台");
    expect(collapsedHtml).not.toContain('role="tablist"');
    expect(collapsedHtml).not.toContain("<kbd");

    const tabs: readonly SolidStateSubTabId[] = [
      "xrd",
      "uvvis-drs",
      "bet-porosity",
      "xps-audit",
      "raman-carbon",
    ];
    for (const tab of tabs) {
      const tabHtml = renderToStaticMarkup(
        createElement(SolidStateCharacterizationPanel, { initialTab: tab }),
      );
      expect(tabHtml).not.toContain("<kbd");
      expect(tabHtml).toContain(`data-testid="solid-state-view-${tab}"`);
    }
  });

  it("7. executes deterministic PXRD Bragg, Williamson-Hall UDM, and hexagonal wurtzite unit-cell refinement", () => {
    const bragg = computeBraggDSpacing({ twoThetaDeg: 28.555, anode: "Cu_Ka" });
    expect(bragg.dSpacingAngstrom).toBeCloseTo(3.1234, 3);

    const wh = fitWilliamsonHall(
      [
        { twoThetaDeg: 28.55, fwhmMeasuredDeg: 0.655, label: "(111)" },
        { twoThetaDeg: 33.08, fwhmMeasuredDeg: 0.679, label: "(200)" },
        { twoThetaDeg: 47.48, fwhmMeasuredDeg: 0.769, label: "(220)" },
        { twoThetaDeg: 56.34, fwhmMeasuredDeg: 0.836, label: "(311)" },
      ],
      { anode: "Cu_Ka", fwhmInstrumentalDeg: 0.08 },
    );
    expect(wh.crystalliteSizeNm).toBeGreaterThan(13.5);
    expect(wh.crystalliteSizeNm).toBeLessThan(15.5);
    expect(wh.microstrainPercent).toBeGreaterThan(0.12);
    expect(wh.rSquared).toBeGreaterThan(0.995);

    const svg = renderWilliamsonHallSvg(wh);
    expect(svg).toContain("<svg");
    expect(svg).toContain("(111)");

    const hexCell = refineHexagonalLatticeParameters(
      [
        { twoThetaDeg: 31.77, h: 1, k: 0, l: 0 },
        { twoThetaDeg: 34.42, h: 0, k: 0, l: 2 },
        { twoThetaDeg: 36.25, h: 1, k: 0, l: 1 },
        { twoThetaDeg: 56.6, h: 1, k: 1, l: 0 },
      ],
      { anode: "Cu_Ka" },
    );
    expect(hexCell.aAngstrom).toBeCloseTo(3.25, 2);
    expect(hexCell.cAngstrom).toBeCloseTo(5.207, 2);
  });

  it("8. executes deterministic 1D Carbon Raman spectrum peak extraction and multi-laser lambda^4 dispersion scaling", () => {
    const wn = Array.from({ length: 141 }, (_, i) => 1150 + i * 5); // 1150..1850 cm-1
    const intensity = wn.map((x) => {
      const base = 30 + 0.01 * (x - 1150);
      const dPeak = 540 * Math.exp(-0.5 * Math.pow((x - 1346) / 22, 2));
      const gPeak = 600 * Math.exp(-0.5 * Math.pow((x - 1582) / 16, 2));
      return base + dPeak + gPeak;
    });

    const extracted = extractAndAnalyzeCarbonRamanSpectrum({
      wavenumberCm1: wn,
      intensity,
      laserWavelengthNm: 532,
      quantificationMode: "peak_height",
    });
    expect(extracted.analysis.idIgRatio).toBeCloseTo(0.9, 1);
    expect(extracted.analysis.laNm).toBeGreaterThan(19);
    expect(extracted.analysis.ndCm2).toBeGreaterThan(1e11);

    const directRes = analyzeRamanCarbonDefects({
      laserWavelengthNm: 514.5,
      iD: 240,
      iG: 1000,
      i2D: 2650,
      iDPrime: 19,
      fwhm2DCm1: 29,
    });
    expect(directRes.grapheneLayerClass).toBe("monolayer_1L");
    expect(directRes.defectNature).toBe("sp3_functionalization");

    const multi = predictMultiLaserRamanResponse({ laNm: 20 });
    expect(multi).toHaveLength(4);
    // Longer laser wavelength (785 nm) yields much larger ID/IG than 514.5 nm due to lambda^4 scaling
    expect(multi[3]!.predictedIdIgRatio).toBeGreaterThan(multi[0]!.predictedIdIgRatio * 5);
  });
});
