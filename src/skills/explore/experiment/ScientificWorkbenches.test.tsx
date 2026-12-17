import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  analyzeElectrocatalysisPolarization,
  computeCdlAndEcsa,
  computeFaradaicEfficiency,
  fitRandlesNyquistImpedance,
} from "../../../shared/scientific-engines/electrocatalysisMetrics";
import {
  analyzeGibbsPathways,
  DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS,
  exportGibbsProfileCsv,
  renderGibbsFreeEnergyProfileSvg,
  type GibbsPathwayInput,
} from "../../../shared/scientific-engines/gibbsFreeEnergyProfile";
import {
  evaluateKineticIsotopeEffect,
  fitArrheniusEquation,
  fitEyringEquation,
} from "../../../shared/scientific-engines/kineticsThermodynamics";
import {
  buildActionSpectrumAnalysis,
  computeApparentQuantumYield,
  exportActionSpectrumCsv,
} from "../../../shared/scientific-engines/photocatalysisAqy";
import { ElectroPhotoCatalysisPanel } from "./ElectroPhotoCatalysisPanel";
import { KineticsAndGibbsPanel } from "./KineticsAndGibbsPanel";

describe("Experiment Scientific Workbenches SSR & Engine Integration", () => {
  it("1. renders <KineticsAndGibbsPanel /> SSR markup with Kozuch-Shaik Gibbs SVG, export SVG/CSV controls, and TDI/TDTS energetics", () => {
    const html = renderToStaticMarkup(createElement(KineticsAndGibbsPanel, {}));

    expect(html).toContain('data-testid="experiment-kinetics-gibbs-panel"');
    expect(html).toContain('data-testid="gibbs-profile-svg-preview"');
    expect(html).toContain("<svg");
    expect(html).toContain('data-testid="export-gibbs-svg-btn"');
    expect(html).toContain("SVG");
    expect(html).toContain('data-testid="export-gibbs-csv-btn"');
    expect(html).toContain("CSV");
    expect(html).toContain("CuOx/CeO2");
    expect(html).toContain("TDI");
    expect(html).toContain("TDTS");
    expect(html).toContain("TOF");
  });

  it("2. integrates custom Gibbs pathways, SVG/CSV exporters, and Arrhenius/Eyring/KIE physical-chemistry engines deterministically", () => {
    const customPathways: ReadonlyArray<GibbsPathwayInput> = [
      {
        id: "ru-ceo2-selective",
        name: "Ru/CeO2 Cooperative Lattice-O Path",
        color: "#059669",
        states: [
          { label: "Sub + 0.5 O2 + *", kind: "reactant", deltaGKJPerMol: 0 },
          { label: "Sub* + O*", kind: "intermediate", deltaGKJPerMol: -18.5 },
          { label: "TS1 (O-H)", kind: "ts", deltaGKJPerMol: 24.0 },
          { label: "Alkoxide*", kind: "intermediate", deltaGKJPerMol: -26.0 },
          { label: "TS2 (C-H)", kind: "ts", deltaGKJPerMol: 48.5 },
          { label: "Prod + H2O + *", kind: "product", deltaGKJPerMol: -132.0 },
        ],
      },
      {
        id: "unpromoted-ru",
        name: "Unpromoted Ru Nanoparticle Path",
        color: "#dc2626",
        states: [
          { label: "Sub + 0.5 O2 + *", kind: "reactant", deltaGKJPerMol: 0 },
          { label: "Sub* + O*", kind: "intermediate", deltaGKJPerMol: -10.0 },
          { label: "TS1 (O-H)", kind: "ts", deltaGKJPerMol: 39.0 },
          { label: "Alkoxide*", kind: "intermediate", deltaGKJPerMol: -15.0 },
          { label: "TS2 (C-H)", kind: "ts", deltaGKJPerMol: 68.0 },
          { label: "Prod + H2O + *", kind: "product", deltaGKJPerMol: -132.0 },
        ],
      },
    ];

    const customHtml = renderToStaticMarkup(
      createElement(KineticsAndGibbsPanel, {
        initialPathways: customPathways,
        initialTemperatureK: 353.15,
        initialTitle: "Ru/CeO2 vs Unpromoted Ru Energetic Span Profile",
      }),
    );

    expect(customHtml).toContain('data-testid="experiment-kinetics-gibbs-panel"');
    expect(customHtml).toContain("Ru/CeO2 Cooperative Lattice-O Path");
    expect(customHtml).toContain("Unpromoted Ru Nanoparticle Path");
    expect(customHtml).toContain("<svg");

    const defaultAnalysis = analyzeGibbsPathways(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS, 363.15);
    expect(defaultAnalysis.pathways.length).toBeGreaterThanOrEqual(2);
    expect(defaultAnalysis.fastestPathwayId).toBeTruthy();

    const standaloneSvg = renderGibbsFreeEnergyProfileSvg(customPathways, {
      title: "Ru/CeO2 vs Unpromoted Ru Energetic Span Profile",
      temperatureK: 353.15,
    });
    expect(standaloneSvg).toContain("<svg");
    expect(standaloneSvg).toContain("Ru/CeO2 Cooperative Lattice-O Path");

    const csv = exportGibbsProfileCsv(customPathways, {
      temperatureK: 353.15,
      includeBom: true,
    });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Ru/CeO2 Cooperative Lattice-O Path");
    expect(csv).toContain("TS2 (C-H)");

    // Arrhenius, Eyring-Polanyi, and H/D KIE engine verification
    const kineticPoints = [
      { temperatureK: 300, rateConstant: 0.012 },
      { temperatureK: 320, rateConstant: 0.048 },
      { temperatureK: 340, rateConstant: 0.165 },
      { temperatureK: 360, rateConstant: 0.502 },
    ];
    const arrhenius = fitArrheniusEquation(kineticPoints);
    expect(arrhenius.activationEnergyKJPerMol).toBeGreaterThan(45);
    expect(arrhenius.rSquared).toBeGreaterThan(0.999);

    const eyring = fitEyringEquation(kineticPoints, { refTemperatureK: 298.15 });
    expect(eyring.deltaHDaggerKJPerMol).toBeCloseTo(
      arrhenius.activationEnergyKJPerMol - (8.314462618 * 330) / 1000,
      0,
    );
    expect(eyring.deltaGDaggerKJPerMolAtRefT).toBeGreaterThan(70);

    const primaryKie = evaluateKineticIsotopeEffect({
      kH: 0.084,
      kD: 0.016,
      sigmaKH: 0.003,
      sigmaKD: 0.001,
      temperatureK: 298.15,
    });
    expect(primaryKie.kie).toBeCloseTo(5.25, 2);
    expect(primaryKie.regime).toBe("primary_classical_kie");

    const tunnelingKie = evaluateKineticIsotopeEffect({
      kH: 0.19,
      kD: 0.015,
      temperatureK: 298.15,
    });
    expect(tunnelingKie.kie).toBeGreaterThan(12);
    expect(tunnelingKie.regime).toBe("quantum_tunneling_suspected");
  });

  it("3. renders <ElectroPhotoCatalysisPanel /> SSR markup with monochromatic AQY readout, dual-axis action spectrum SVG, and export actions", () => {
    const html = renderToStaticMarkup(
      createElement(ElectroPhotoCatalysisPanel, {
        initialReactionTitle: "HMF → DFF Selective Photo-oxidation",
        initialCatalystName: "mpg-C₃N₄",
      }),
    );

    expect(html).toContain('data-testid="experiment-photocatalysis-aqy-panel"');
    expect(html).toContain("AQY");
    expect(html).toContain('data-testid="aqy-mono-percent"');
    expect(html).toContain('data-testid="aqy-action-spectrum-svg"');
    expect(html).toContain("<svg");
    expect(html).toContain('data-testid="aqy-mechanistic-regime-badge"');
    expect(html).toContain('data-testid="aqy-download-svg-btn"');
    expect(html).toContain('data-testid="aqy-download-csv-btn"');
    expect(html).toContain("mpg-C₃N₄");
  });

  it("4. integrates photochemical AQY / action-spectrum correlation and electrocatalysis Tafel / FE / ECSA / Randles EIS engines", () => {
    const monoAqy = computeApparentQuantumYield({
      wavelengthNm: 420,
      irradianceMwPerCm2: 45,
      illuminatedAreaCm2: 4.0,
      irradiationTimeSec: 3600,
      productMmol: 0.095,
      electronsPerMolecule: 2,
      absorbedFraction: 0.86,
    });
    expect(monoAqy.photonEnergyEv).toBeCloseTo(1239.84198 / 420, 3);
    expect(monoAqy.aqyPercent).toBeGreaterThan(5);
    expect(monoAqy.internalQuantumYieldPercent).toBeCloseTo(
      monoAqy.aqyPercent / 0.86,
      2,
    );

    const actionAnalysis = buildActionSpectrumAnalysis({
      illuminatedAreaCm2: 4.0,
      irradiationTimeSec: 3600,
      electronsPerMolecule: 2,
      catalystName: "mpg-C3N4",
      reactionName: "HMF to DFF",
      measurements: [
        { wavelengthNm: 365, irradianceMwPerCm2: 40, productMmol: 0.102 },
        { wavelengthNm: 420, irradianceMwPerCm2: 45, productMmol: 0.095 },
        { wavelengthNm: 455, irradianceMwPerCm2: 48, productMmol: 0.036 },
        { wavelengthNm: 530, irradianceMwPerCm2: 50, productMmol: 0.001 },
      ],
      absorptionSpectrum: [
        { wavelengthNm: 365, absorbanceNormalized: 0.97 },
        { wavelengthNm: 420, absorbanceNormalized: 0.78 },
        { wavelengthNm: 455, absorbanceNormalized: 0.28 },
        { wavelengthNm: 530, absorbanceNormalized: 0.01 },
      ],
    });
    expect(actionAnalysis.mechanisticRegime).toBe(
      "bandgap_or_molecular_photocatalysis",
    );
    expect(actionAnalysis.pearsonR).not.toBeNull();
    expect(actionAnalysis.pearsonR!).toBeGreaterThan(0.9);
    expect(actionAnalysis.svg).toContain("<svg");

    const actionCsv = exportActionSpectrumCsv(actionAnalysis);
    expect(actionCsv).toContain("420");
    expect(actionCsv).toContain("AQY");

    // Electrocatalysis polarization (exact 60 mV/dec Butler-Volmer + i*R_s), FE, ECSA, and Randles Nyquist verification
    const currentDensities = [0.8, 2.0, 5.0, 10.0, 20.0, 50.0, 100.0];
    const polarization = analyzeElectrocatalysisPolarization({
      equilibriumPotentialVvsRHE: 1.229,
      solutionResistanceOhmCm2: 2.0,
      points: currentDensities.map((j) => ({
        currentDensityMaPerCm2: j,
        potentialVvsRHE:
          1.229 + 0.22 + 0.06 * Math.log10(j) + (j * 1e-3) * 2.0,
      })),
    });
    expect(polarization.reactionPolarity).toBe("anodic");
    expect(polarization.eta10Mv).toBeCloseTo(280.0, 2);
    expect(polarization.tafelSlopeMvPerDec).toBeCloseTo(60.0, 2);
    expect(polarization.tafelRSquared).toBeGreaterThan(0.9999);

    const fe = computeFaradaicEfficiency({
      electronsTransferred: 6,
      productMmol: 0.15,
      totalChargeCoulombs: 92.0,
    });
    expect(fe.faradaicEfficiencyPercent).toBeCloseTo(
      ((6 * 96485.33212 * 0.00015) / 92.0) * 100,
      3,
    );

    const ecsa = computeCdlAndEcsa({
      geometricAreaCm2: 1.0,
      specificCsMfPerCm2: 0.04,
      points: [
        { scanRateMvPerSec: 20, halfDeltaJMaPerCm2: 0.16 },
        { scanRateMvPerSec: 40, halfDeltaJMaPerCm2: 0.32 },
        { scanRateMvPerSec: 60, halfDeltaJMaPerCm2: 0.48 },
        { scanRateMvPerSec: 80, halfDeltaJMaPerCm2: 0.64 },
      ],
    });
    expect(ecsa.cdlMfPerCm2).toBeCloseTo(8.0, 3);
    expect(ecsa.ecsaCm2).toBeCloseTo(200.0, 2);

    const rsTrue = 4.5;
    const rctTrue = 24.0;
    const cdlTrue = 1.2e-4;
    const nyquistPoints = [10000, 2500, 600, 150, 40, 10, 2, 0.5].map(
      (frequencyHz) => {
        const u = 2 * Math.PI * frequencyHz * rctTrue * cdlTrue;
        const denom = 1 + u * u;
        return {
          frequencyHz,
          zRealOhm: rsTrue + rctTrue / denom,
          zImagNegOhm: (rctTrue * u) / denom,
        };
      },
    );
    const randles = fitRandlesNyquistImpedance(nyquistPoints);
    expect(randles.converged).toBe(true);
    expect(randles.rsOhm).toBeCloseTo(rsTrue, 3);
    expect(randles.rctOhm).toBeCloseTo(rctTrue, 3);
    expect(randles.cdlFarad).toBeCloseTo(cdlTrue, 6);
  });
});
