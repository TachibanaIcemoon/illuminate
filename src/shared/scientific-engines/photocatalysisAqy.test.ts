import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT_PER_MOL,
  buildActionSpectrumAnalysis,
  computeApparentQuantumYield,
  computePearsonCorrelation,
  ELEMENTARY_CHARGE_C,
  exportActionSpectrumCsv,
  HC_EV_NM,
  PHOTOCATALYSIS_PHYSICAL_CONSTANTS,
  PLANCK_CONSTANT_J_S,
  renderActionSpectrumSvg,
  SPEED_OF_LIGHT_M_PER_S,
  wavelengthNmToPhotonEnergyEv,
} from "./photocatalysisAqy.js";

describe("photocatalysisAqy scientific engine", () => {
  it("exposes exact SI / CODATA physical constants and converts 420 nm -> 2.952 eV", () => {
    expect(PLANCK_CONSTANT_J_S).toBe(6.62607015e-34);
    expect(SPEED_OF_LIGHT_M_PER_S).toBe(2.99792458e8);
    expect(AVOGADRO_CONSTANT_PER_MOL).toBe(6.02214076e23);
    expect(ELEMENTARY_CHARGE_C).toBe(1.602176634e-19);
    expect(PHOTOCATALYSIS_PHYSICAL_CONSTANTS.hcEvNm).toBeCloseTo(1239.84198, 5);

    const energy420 = wavelengthNmToPhotonEnergyEv(420);
    expect(energy420).toBeCloseTo(2.952, 3);
    expect(energy420).toBeCloseTo(1239.84198433 / 420, 7);

    expect(wavelengthNmToPhotonEnergyEv(365)).toBeCloseTo(3.39683, 4);
    expect(wavelengthNmToPhotonEnergyEv(1000)).toBeCloseTo(1.23984, 4);
  });

  it("computes exact radiant power, single-photon energy, and Einstein photon flux from first principles", () => {
    // λ = 420 nm, I = 50 mW/cm^2, A = 4.0 cm^2 -> P = 200 mW = 0.200 W, t = 3600 s
    const res = computeApparentQuantumYield({
      wavelengthNm: 420,
      irradianceMwPerCm2: 50,
      illuminatedAreaCm2: 4.0,
      irradiationTimeSec: 3600,
      productMmol: 0.1,
      electronsPerMolecule: 2,
    });

    const expectedSinglePhotonJ =
      (6.62607015e-34 * 2.99792458e8) / (420 * 1e-9);
    const expectedFluxMolPerSec =
      0.2 / (expectedSinglePhotonJ * 6.02214076e23);

    expect(res.photonEnergyEv).toBeCloseTo(2.952, 3);
    expect(res.incidentPowerMw).toBeCloseTo(200, 8);
    expect(res.incidentPowerWatts).toBeCloseTo(0.2, 8);
    expect(res.totalRadiantEnergyJoules).toBeCloseTo(720, 6);
    expect(res.singlePhotonEnergyJoules).toBeCloseTo(expectedSinglePhotonJ, 28);
    expect(res.molarPhotonEnergyKJPerMol).toBeCloseTo(284.825, 2);
    expect(res.incidentPhotonFluxMolPerSec).toBeCloseTo(expectedFluxMolPerSec, 13);
    // ~0.702185 μmol photons / s (μeinsteins/s)
    expect(res.incidentPhotonFluxUmolPerSec).toBeCloseTo(0.702185, 5);
    expect(res.totalIncidentPhotonsMol).toBeCloseTo(expectedFluxMolPerSec * 3600, 9);
  });

  it("accurately calculates 2-electron HMF -> DFF selective photo-oxidation AQY % and IQY %", () => {
    // Choose exact productMmol so 2 * n_prod / N_photons = 10.0000%
    const wavelengthNm = 420;
    const irradianceMwPerCm2 = 50;
    const illuminatedAreaCm2 = 4.0;
    const irradiationTimeSec = 3600;

    const powerW = irradianceMwPerCm2 * illuminatedAreaCm2 * 1e-3; // 0.2 W
    const totalPhotonsMol =
      (powerW * (wavelengthNm * 1e-9) * irradiationTimeSec) /
      (PLANCK_CONSTANT_J_S * SPEED_OF_LIGHT_M_PER_S * AVOGADRO_CONSTANT_PER_MOL);

    // For 10% AQY with ν_e = 2 (HMF -> DFF + 2H+ + 2e-): n_prod_mol = 0.10 * totalPhotonsMol / 2
    const targetProductMmol = ((0.1 * totalPhotonsMol) / 2) * 1e3;

    const res = computeApparentQuantumYield({
      wavelengthNm,
      irradianceMwPerCm2,
      illuminatedAreaCm2,
      irradiationTimeSec,
      productMmol: targetProductMmol,
      electronsPerMolecule: 2,
      absorbedFraction: 0.8,
      label: "HMF -> DFF @ 420 nm",
    });

    expect(res.aqyPercent).toBeCloseTo(10.0, 6);
    expect(res.aqyFraction).toBeCloseTo(0.1, 8);
    expect(res.internalQuantumYieldPercent).toBeCloseTo(12.5, 6);
    expect(res.exceedsSinglePhotonUnity).toBe(false);
    expect(res.physicalWarning).toBeUndefined();
    expect(res.label).toBe("HMF -> DFF @ 420 nm");
  });

  it("scales linearly with electron stoichiometry (2e- H2 vs 8e- CO2 -> CH4) and handles zero yield", () => {
    const base = {
      wavelengthNm: 365,
      irradianceMwPerCm2: 40,
      illuminatedAreaCm2: 3.0,
      irradiationTimeSec: 1800,
      productMmol: 0.015,
    };

    const h2Res = computeApparentQuantumYield({
      ...base,
      electronsPerMolecule: 2,
    });
    const ch4Res = computeApparentQuantumYield({
      ...base,
      electronsPerMolecule: 8,
    });
    const blankRes = computeApparentQuantumYield({
      ...base,
      productMmol: 0,
      electronsPerMolecule: 2,
    });

    expect(ch4Res.aqyPercent).toBeCloseTo(h2Res.aqyPercent * 4, 8);
    expect(blankRes.aqyPercent).toBe(0);
    expect(blankRes.averageProductionRateUmolPerHour).toBe(0);
  });

  it("flags radical chain propagation warning when AQY exceeds 100%", () => {
    const chainRes = computeApparentQuantumYield({
      wavelengthNm: 455,
      irradianceMwPerCm2: 10,
      illuminatedAreaCm2: 1.0,
      irradiationTimeSec: 600,
      productMmol: 0.35, // 0.70 mmol e- vs ~0.228 mmol photons -> > 300% AQY
      electronsPerMolecule: 2,
    });

    expect(chainRes.aqyPercent).toBeGreaterThan(100);
    expect(chainRes.exceedsSinglePhotonUnity).toBe(true);
    expect(chainRes.physicalWarning).toContain("AQY > 100%");
  });

  it("enforces strict wavelength [200, 1200] nm and physical positivity guards", () => {
    // Exact boundary wavelengths succeed
    expect(
      computeApparentQuantumYield({
        wavelengthNm: 200,
        irradianceMwPerCm2: 10,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: 0.001,
        electronsPerMolecule: 2,
      }).photonEnergyEv,
    ).toBeCloseTo(HC_EV_NM / 200, 5);

    expect(
      computeApparentQuantumYield({
        wavelengthNm: 1200,
        irradianceMwPerCm2: 10,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: 0.001,
        electronsPerMolecule: 2,
      }).photonEnergyEv,
    ).toBeCloseTo(HC_EV_NM / 1200, 5);

    // Out-of-bounds or non-physical parameters throw RangeError
    expect(() =>
      computeApparentQuantumYield({
        wavelengthNm: 199,
        irradianceMwPerCm2: 10,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: 0.01,
        electronsPerMolecule: 2,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeApparentQuantumYield({
        wavelengthNm: 1205,
        irradianceMwPerCm2: 10,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: 0.01,
        electronsPerMolecule: 2,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeApparentQuantumYield({
        wavelengthNm: 420,
        irradianceMwPerCm2: 0,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: 0.01,
        electronsPerMolecule: 2,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeApparentQuantumYield({
        wavelengthNm: 420,
        irradianceMwPerCm2: 20,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: -0.01,
        electronsPerMolecule: 2,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeApparentQuantumYield({
        wavelengthNm: 420,
        irradianceMwPerCm2: 20,
        illuminatedAreaCm2: 1,
        irradiationTimeSec: 100,
        productMmol: 0.01,
        electronsPerMolecule: 2,
        absorbedFraction: 1.05,
      }),
    ).toThrow(RangeError);
  });

  it("confirms true band-gap photocatalysis via high Pearson r between action spectrum and UV-Vis absorption edge", () => {
    const analysis = buildActionSpectrumAnalysis({
      catalystName: "mpg-C3N4",
      reactionName: "HMF -> DFF Photo-oxidation",
      illuminatedAreaCm2: 4.0,
      irradiationTimeSec: 3600,
      electronsPerMolecule: 2,
      measurements: [
        { wavelengthNm: 365, fwhmNm: 10, irradianceMwPerCm2: 40, productMmol: 0.102 },
        { wavelengthNm: 395, fwhmNm: 10, irradianceMwPerCm2: 42, productMmol: 0.106 },
        { wavelengthNm: 420, fwhmNm: 12, irradianceMwPerCm2: 45, productMmol: 0.095 },
        { wavelengthNm: 455, fwhmNm: 12, irradianceMwPerCm2: 48, productMmol: 0.036 },
        { wavelengthNm: 490, fwhmNm: 15, irradianceMwPerCm2: 50, productMmol: 0.006 },
        { wavelengthNm: 530, fwhmNm: 15, irradianceMwPerCm2: 50, productMmol: 0.001 },
        { wavelengthNm: 590, fwhmNm: 15, irradianceMwPerCm2: 52, productMmol: 0.0 },
      ],
      absorptionSpectrum: [
        { wavelengthNm: 350, absorbanceNormalized: 0.99 },
        { wavelengthNm: 365, absorbanceNormalized: 0.97 },
        { wavelengthNm: 395, absorbanceNormalized: 0.92 },
        { wavelengthNm: 420, absorbanceNormalized: 0.78 },
        { wavelengthNm: 440, absorbanceNormalized: 0.52 },
        { wavelengthNm: 455, absorbanceNormalized: 0.28 },
        { wavelengthNm: 470, absorbanceNormalized: 0.12 },
        { wavelengthNm: 490, absorbanceNormalized: 0.04 },
        { wavelengthNm: 530, absorbanceNormalized: 0.01 },
        { wavelengthNm: 600, absorbanceNormalized: 0.0 },
      ],
    });

    expect(analysis.points).toHaveLength(7);
    expect(analysis.pairedPointCount).toBe(7);
    expect(analysis.pearsonR).not.toBeNull();
    expect(analysis.pearsonR!).toBeGreaterThan(0.98);
    expect(analysis.spectralMatchRSquared!).toBeGreaterThan(0.96);
    expect(analysis.mechanisticRegime).toBe("bandgap_or_molecular_photocatalysis");
    expect(analysis.peakWavelengthNm).toBe(365);
    expect(analysis.peakAqyPercent).toBeGreaterThan(9.5);
    expect(analysis.estimatedCutoffWavelengthNm).toBeDefined();
    expect(analysis.estimatedCutoffWavelengthNm!).toBeGreaterThan(450);
    expect(analysis.estimatedCutoffWavelengthNm!).toBeLessThan(485);
    expect(analysis.estimatedOpticalBandGapEv!).toBeCloseTo(
      HC_EV_NM / analysis.estimatedCutoffWavelengthNm!,
      5,
    );
  });

  it("detects suspected photothermal artifact when NIR activity diverges inversely from UV-Vis absorption", () => {
    const analysis = buildActionSpectrumAnalysis({
      catalystName: "Dark-Support/TiO2",
      reactionName: "Thermal Artifact Control",
      defaultIlluminatedAreaCm2: 4.0,
      defaultIrradiationTimeSec: 3600,
      defaultElectronsPerMolecule: 2,
      measurements: [
        { wavelengthNm: 365, irradianceMwPerCm2: 40, productMmol: 0.018 },
        { wavelengthNm: 420, irradianceMwPerCm2: 45, productMmol: 0.012 },
        { wavelengthNm: 520, irradianceMwPerCm2: 60, productMmol: 0.042 },
        { wavelengthNm: 630, irradianceMwPerCm2: 75, productMmol: 0.072 },
        { wavelengthNm: 730, irradianceMwPerCm2: 90, productMmol: 0.105 },
      ],
      absorptionSpectrum: [
        { wavelengthNm: 350, absorbanceNormalized: 1.0 },
        { wavelengthNm: 380, absorbanceNormalized: 0.85 },
        { wavelengthNm: 415, absorbanceNormalized: 0.18 },
        { wavelengthNm: 460, absorbanceNormalized: 0.04 },
        { wavelengthNm: 600, absorbanceNormalized: 0.02 },
        { wavelengthNm: 750, absorbanceNormalized: 0.02 },
      ],
    });

    expect(analysis.pearsonR).not.toBeNull();
    expect(analysis.pearsonR!).toBeLessThan(0);
    expect(analysis.mechanisticRegime).toBe("thermal_or_scattering_artifact_suspected");
    expect(analysis.diagnosisSummary).toContain("光热升温伪影");
  });

  it("sorts unordered wavelengths, auto-normalizes raw Kubelka-Munk intensities > 1, and handles missing UV-Vis gracefully", () => {
    const rawSpectrumAnalysis = buildActionSpectrumAnalysis({
      illuminatedAreaCm2: 2.0,
      irradiationTimeSec: 1800,
      electronsPerMolecule: 2,
      measurements: [
        { wavelengthNm: 500, irradianceMwPerCm2: 50, productMmol: 0.01 },
        { wavelengthNm: 380, irradianceMwPerCm2: 50, productMmol: 0.08 },
        { wavelengthNm: 440, irradianceMwPerCm2: 50, productMmol: 0.045 },
      ],
      // Raw Kubelka-Munk F(R_inf) peaking at 4.0
      absorptionSpectrum: [
        { wavelengthNm: 520, absorbanceNormalized: 0.2 },
        { wavelengthNm: 360, absorbanceNormalized: 4.0 },
        { wavelengthNm: 440, absorbanceNormalized: 2.0 },
      ],
    });

    expect(rawSpectrumAnalysis.points.map((p) => p.wavelengthNm)).toEqual([380, 440, 500]);
    expect(rawSpectrumAnalysis.normalizedAbsorptionSpectrum[0].absorbanceNormalized).toBeCloseTo(
      1.0,
      6,
    );
    // At 440 nm, raw 2.0 / 4.0 = 0.50 exact normalized absorbance
    expect(rawSpectrumAnalysis.points[1].interpolatedAbsorbanceNormalized).toBeCloseTo(0.5, 6);

    const noUvVis = buildActionSpectrumAnalysis({
      illuminatedAreaCm2: 2.0,
      irradiationTimeSec: 1800,
      electronsPerMolecule: 2,
      measurements: [
        { wavelengthNm: 405, irradianceMwPerCm2: 35, productMmol: 0.05 },
        { wavelengthNm: 455, irradianceMwPerCm2: 40, productMmol: 0.03 },
      ],
    });
    expect(noUvVis.pearsonR).toBeNull();
    expect(noUvVis.mechanisticRegime).toBe("unverified_no_absorption_reference");
  });

  it("handles zero-variance series safely in computePearsonCorrelation", () => {
    expect(computePearsonCorrelation([1], [2])).toBeNull();
    expect(computePearsonCorrelation([0.5, 0.5, 0.5], [1, 2, 3])).toBeNull();
    expect(computePearsonCorrelation([1, 2, 3], [4, 4, 4])).toBeNull();
    expect(computePearsonCorrelation([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1.0, 10);
    expect(computePearsonCorrelation([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1.0, 10);
  });

  it("renders a valid dual-axis standalone SVG with escaped XML entities and exports UTF-8 BOM CSV", () => {
    const analysis = buildActionSpectrumAnalysis({
      catalystName: "CuOx/CeO2 <1 wt%> & Pt",
      reactionName: 'HMF -> DFF "Selective" Oxidation',
      illuminatedAreaCm2: 4.0,
      irradiationTimeSec: 3600,
      electronsPerMolecule: 2,
      measurements: [
        { wavelengthNm: 385, fwhmNm: 10, irradianceMwPerCm2: 40, productMmol: 0.09 },
        { wavelengthNm: 420, fwhmNm: 12, irradianceMwPerCm2: 45, productMmol: 0.075 },
        { wavelengthNm: 470, fwhmNm: 15, irradianceMwPerCm2: 50, productMmol: 0.015 },
      ],
      absorptionSpectrum: [
        { wavelengthNm: 370, absorbanceNormalized: 0.98 },
        { wavelengthNm: 420, absorbanceNormalized: 0.72 },
        { wavelengthNm: 480, absorbanceNormalized: 0.1 },
      ],
    });

    expect(analysis.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(analysis.svg.endsWith("</svg>")).toBe(true);
    expect(analysis.svg).toContain("Apparent Quantum Yield, AQY (%)");
    expect(analysis.svg).toContain("Normalized UV-Vis Absorption (a.u.)");
    expect(analysis.svg).toContain('data-series="uv-vis-curve"');
    expect(analysis.svg).toContain('data-series="aqy-point"');
    expect(analysis.svg).toContain("Pearson r =");
    // Verify strict XML entity escaping on catalyst & reaction title
    expect(analysis.svg).toContain("&lt;1 wt%&gt; &amp; Pt");
    expect(analysis.svg).toContain("&quot;Selective&quot;");

    // Standalone call to renderActionSpectrumSvg with custom dimensions
    const customSvg = renderActionSpectrumSvg(analysis, {
      width: 900,
      height: 480,
      title: "Custom Action Figure",
    });
    expect(customSvg).toContain('viewBox="0 0 900 480"');
    expect(customSvg).toContain("Custom Action Figure");

    // Verify CSV export
    const csv = exportActionSpectrumCsv(analysis);
    expect(csv.startsWith("\uFEFFWavelength_nm,FWHM_nm,PhotonEnergy_eV")).toBe(true);
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(4); // 1 header + 3 wavelength rows
    expect(lines[2]).toContain("420.0,12.0,2.9520");
  });
});
