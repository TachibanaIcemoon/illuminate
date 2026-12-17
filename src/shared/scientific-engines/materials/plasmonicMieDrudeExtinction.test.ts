import { describe, expect, it } from "vitest";
import {
  COMMON_MEDIUM_REFRACTIVE_INDICES,
  computeMieDipoleCrossSections,
  computeSizeDampedDrudeGamma,
  evaluateDrudeLorentzDielectric,
  evaluateRefractiveIndexSensitivity,
  HBAR_EV_S,
  HC_EV_NM,
  MOLAR_EXTINCTION_PER_NM2,
  PLASMONIC_METAL_PARAMETERS,
  renderPlasmonicExtinctionSvg,
  simulatePlasmonicLsprSpectrum,
} from "./plasmonicMieDrudeExtinction.js";

describe("plasmonicMieDrudeExtinction scientific engine", () => {
  it("computes exact Kreibig v_F / R electron-surface scattering damping and 1/R scaling", () => {
    const auBulk = computeSizeDampedDrudeGamma({ metal: "Au" });
    const au10 = computeSizeDampedDrudeGamma({
      metal: "Au",
      radiusNm: 10,
      surfaceScatteringA: 1.0,
    });
    const au5 = computeSizeDampedDrudeGamma({
      metal: "Au",
      radiusNm: 5,
      surfaceScatteringA: 1.0,
    });
    const auNoSurf = computeSizeDampedDrudeGamma({
      metal: "Au",
      radiusNm: 5,
      surfaceScatteringA: 0,
    });

    const expectedSurf10Ev =
      (HBAR_EV_S * PLASMONIC_METAL_PARAMETERS.Au.fermiVelocityMPerS) / 10e-9;

    expect(auBulk.surfaceDampingEv).toBe(0);
    expect(auBulk.totalDampingEv).toBeCloseTo(0.053, 8);
    expect(au10.surfaceDampingEv).toBeCloseTo(expectedSurf10Ev, 10);
    expect(au10.surfaceDampingEv).toBeCloseTo(0.09215, 4);
    expect(au10.totalDampingEv).toBeCloseTo(0.053 + expectedSurf10Ev, 10);

    // Exact 1/R proportionality: surface damping at R=5 nm is 2x surface damping at R=10 nm
    expect(au5.surfaceDampingEv).toBeCloseTo(2 * au10.surfaceDampingEv, 10);
    expect(au5.effectiveMeanFreePathNm).toBeLessThan(au10.effectiveMeanFreePathNm);
    expect(au10.effectiveMeanFreePathNm).toBeLessThan(auBulk.bulkMeanFreePathNm);
    expect(auNoSurf.totalDampingEv).toBeCloseTo(auBulk.bulkDampingEv, 12);
  });

  it("evaluates causal Drude-Lorentz complex permittivity epsilon(lambda, R) and complex index n + i*k", () => {
    for (const metal of ["Au", "Ag", "Cu"] as const) {
      for (const wavelengthNm of [320, 405, 525, 575, 750, 900]) {
        const bulk = evaluateDrudeLorentzDielectric({ metal, wavelengthNm });
        const small = evaluateDrudeLorentzDielectric({
          metal,
          wavelengthNm,
          radiusNm: 3,
          surfaceScatteringA: 1.0,
        });

        expect(bulk.photonEnergyEv).toBeCloseTo(HC_EV_NM / wavelengthNm, 9);
        expect(bulk.epsilonImag).toBeGreaterThan(0);
        expect(bulk.epsilonReal).toBeCloseTo(bulk.drudeReal + bulk.interbandReal, 11);
        expect(bulk.epsilonImag).toBeCloseTo(bulk.drudeImag + bulk.interbandImag, 11);

        // Verify (n + i*k)^2 = epsilon_1 + i*epsilon_2 identically
        const n2MinusK2 =
          bulk.refractiveIndexN * bulk.refractiveIndexN -
          bulk.extinctionCoeffK * bulk.extinctionCoeffK;
        const twoNK = 2 * bulk.refractiveIndexN * bulk.extinctionCoeffK;
        expect(n2MinusK2).toBeCloseTo(bulk.epsilonReal, 9);
        expect(twoNK).toBeCloseTo(bulk.epsilonImag, 9);

        // Surface scattering broadens intraband Im(epsilon) while leaving interband terms invariant
        expect(small.epsilonImag).toBeGreaterThan(bulk.epsilonImag);
        expect(small.interbandReal).toBeCloseTo(bulk.interbandReal, 12);
        expect(small.interbandImag).toBeCloseTo(bulk.interbandImag, 12);
      }
    }

    // In visible-NIR plasmonic region (550 nm), all three noble metals exhibit Re(epsilon) < 0
    expect(
      evaluateDrudeLorentzDielectric({ metal: "Ag", wavelengthNm: 550 }).epsilonReal,
    ).toBeLessThan(-10);
    expect(
      evaluateDrudeLorentzDielectric({ metal: "Au", wavelengthNm: 550 }).epsilonReal,
    ).toBeLessThan(-5);
    expect(
      evaluateDrudeLorentzDielectric({ metal: "Cu", wavelengthNm: 550 }).epsilonReal,
    ).toBeLessThan(-5);
  });

  it("matches first-principles Quasi-Static Mie equations and exact R^3 absorption vs R^6 scattering scaling", () => {
    const wavelengthNm = 525;
    const nM = COMMON_MEDIUM_REFRACTIVE_INDICES.water; // 1.333
    const epsM = nM * nM;
    const radiusNm = 10;

    const pt10 = computeMieDipoleCrossSections({
      metal: "Au",
      radiusNm,
      wavelengthNm,
      mediumRefractiveIndex: nM,
      surfaceScatteringA: 0,
    });
    const pt5 = computeMieDipoleCrossSections({
      metal: "Au",
      radiusNm: 5,
      wavelengthNm,
      mediumRefractiveIndex: nM,
      surfaceScatteringA: 0,
    });

    const denom =
      (pt10.epsilonReal + 2 * epsM) ** 2 + pt10.epsilonImag ** 2;
    const expectedCAbs =
      ((24 * Math.PI * Math.PI * radiusNm ** 3 * nM ** 3) / wavelengthNm) *
      (pt10.epsilonImag / denom);
    const k = (2 * Math.PI * nM) / wavelengthNm;
    const modGSq =
      ((pt10.epsilonReal - epsM) ** 2 + pt10.epsilonImag ** 2) / denom;
    const expectedCSca = ((8 * Math.PI) / 3) * k ** 4 * radiusNm ** 6 * modGSq;

    expect(pt10.cAbsNm2).toBeCloseTo(expectedCAbs, 9);
    expect(pt10.cScaNm2).toBeCloseTo(expectedCSca, 9);
    expect(pt10.cExtNm2).toBeCloseTo(expectedCAbs + expectedCSca, 9);
    expect(pt10.qExt).toBeCloseTo(pt10.cExtNm2 / (Math.PI * radiusNm ** 2), 10);
    expect(pt10.molarExtinctionPerMPerCm).toBeCloseTo(
      pt10.cExtNm2 * MOLAR_EXTINCTION_PER_NM2,
      4,
    );

    // Without R-dependent damping (A = 0), C_abs scales as R^3 (8x) and C_sca scales as R^6 (64x)
    expect(pt10.cAbsNm2 / pt5.cAbsNm2).toBeCloseTo(8, 10);
    expect(pt10.cScaNm2 / pt5.cScaNm2).toBeCloseTo(64, 10);
  });

  it("reproduces textbook Ag < Au < Cu LSPR peak ordering and Ag quality-factor superiority across 300..900 nm in water", () => {
    const ag = simulatePlasmonicLsprSpectrum({
      metal: "Ag",
      radiusNm: 10,
      mediumRefractiveIndex: 1.333,
    });
    const au = simulatePlasmonicLsprSpectrum({
      metal: "Au",
      radiusNm: 10,
      mediumRefractiveIndex: 1.333,
    });
    const cu = simulatePlasmonicLsprSpectrum({
      metal: "Cu",
      radiusNm: 10,
      mediumRefractiveIndex: 1.333,
    });

    expect(ag.spectrum).toHaveLength(601); // 300..900 nm inclusive at 1 nm step
    expect(ag.spectrum[0].wavelengthNm).toBe(300);
    expect(ag.spectrum[600].wavelengthNm).toBe(900);

    // Textbook aqueous LSPR peak bands for 20 nm diameter (R = 10 nm) nanospheres
    expect(ag.lambdaLsprNm).toBeGreaterThan(390);
    expect(ag.lambdaLsprNm).toBeLessThan(420);

    expect(au.lambdaLsprNm).toBeGreaterThan(515);
    expect(au.lambdaLsprNm).toBeLessThan(535);

    expect(cu.lambdaLsprNm).toBeGreaterThan(555);
    expect(cu.lambdaLsprNm).toBeLessThan(590);

    // Strict plasmonic coinage-metal ordering: Ag < Au < Cu
    expect(ag.lambdaLsprNm).toBeLessThan(au.lambdaLsprNm);
    expect(au.lambdaLsprNm).toBeLessThan(cu.lambdaLsprNm);

    // Silver exhibits the highest extinction efficiency Q_ext > 3 and highest quality factor Q
    expect(ag.peakQExt).toBeGreaterThan(3.0);
    expect(ag.peakCExtNm2).toBeGreaterThan(au.peakCExtNm2);
    expect(au.peakCExtNm2).toBeGreaterThan(cu.peakCExtNm2);
    expect(ag.qualityFactor!).toBeGreaterThan(au.qualityFactor!);

    // 20 nm diameter AuNP colloidal molar extinction at LSPR is on the order of 10^8 - 10^9 M^-1 cm^-1
    expect(au.peakMolarExtinctionPerMPerCm).toBeGreaterThan(5e8);
    expect(au.peakMolarExtinctionPerMPerCm).toBeLessThan(2e9);
  });

  it("captures Kreibig size-damping plasmon broadening and peak-efficiency suppression for ultrasmall nanoparticles", () => {
    const ag15 = simulatePlasmonicLsprSpectrum({
      metal: "Ag",
      radiusNm: 15,
      mediumRefractiveIndex: 1.333,
      computeSensitivity: false,
      renderSvg: false,
    });
    const ag7 = simulatePlasmonicLsprSpectrum({
      metal: "Ag",
      radiusNm: 7,
      mediumRefractiveIndex: 1.333,
      computeSensitivity: false,
      renderSvg: false,
    });
    const ag2p5 = simulatePlasmonicLsprSpectrum({
      metal: "Ag",
      radiusNm: 2.5,
      mediumRefractiveIndex: 1.333,
      computeSensitivity: false,
      renderSvg: false,
    });

    // Homogeneous FWHM broadens monotonically as R shrinks
    expect(ag2p5.fwhmNm!).toBeGreaterThan(ag7.fwhmNm!);
    expect(ag7.fwhmNm!).toBeGreaterThan(ag15.fwhmNm!);

    // Quality factor Q and volume-normalized peak extinction C_ext / V drop with stronger v_F/R damping
    expect(ag2p5.qualityFactor!).toBeLessThan(ag7.qualityFactor!);
    expect(ag7.qualityFactor!).toBeLessThan(ag15.qualityFactor!);
    expect(ag2p5.peakCExtNm2 / ag2p5.volumeNm3).toBeLessThan(
      ag15.peakCExtNm2 / ag15.volumeNm3,
    );
  });

  it("computes monotonic medium refractive-index red-shift and positive nm/RIU sensitivity & FOM", () => {
    const auSweep = evaluateRefractiveIndexSensitivity({
      metal: "Au",
      radiusNm: 10,
      mediumRefractiveIndices: [
        COMMON_MEDIUM_REFRACTIVE_INDICES.vacuum,
        COMMON_MEDIUM_REFRACTIVE_INDICES.water,
        COMMON_MEDIUM_REFRACTIVE_INDICES.ethanol,
        COMMON_MEDIUM_REFRACTIVE_INDICES.silica,
        COMMON_MEDIUM_REFRACTIVE_INDICES.toluene,
      ],
    });

    const agSweep = evaluateRefractiveIndexSensitivity({
      metal: "Ag",
      radiusNm: 10,
      mediumRefractiveIndices: [1.333, 1.361, 1.4, 1.458, 1.496],
    });

    // Strictly monotonic red-shift as surrounding refractive index increases
    for (let i = 1; i < auSweep.points.length; i++) {
      expect(auSweep.points[i].lambdaLsprNm).toBeGreaterThan(
        auSweep.points[i - 1].lambdaLsprNm,
      );
    }

    // Physical sensitivity bounds for small nanospheres and strong linear fit
    expect(auSweep.sensitivityNmPerRiu).toBeGreaterThan(40);
    expect(auSweep.sensitivityNmPerRiu).toBeLessThan(110);
    expect(auSweep.rSquared).toBeGreaterThan(0.97);
    expect(auSweep.figureOfMeritPerRiu!).toBeGreaterThan(0.4);

    // Silver nanospheres exhibit higher refractive-index sensitivity and FOM than Gold
    expect(agSweep.sensitivityNmPerRiu).toBeGreaterThan(auSweep.sensitivityNmPerRiu);
    expect(agSweep.rSquared).toBeGreaterThan(0.99);
    expect(agSweep.figureOfMeritPerRiu!).toBeGreaterThan(auSweep.figureOfMeritPerRiu!);

    // Local central-difference sensitivity at n_m = 1.333 agrees closely with narrow bracket slope
    const auWater = simulatePlasmonicLsprSpectrum({
      metal: "Au",
      radiusNm: 10,
      mediumRefractiveIndex: 1.333,
      renderSvg: false,
    });
    const localAuBracket = evaluateRefractiveIndexSensitivity({
      metal: "Au",
      radiusNm: 10,
      mediumRefractiveIndices: [1.328, 1.333, 1.338],
    });
    expect(auWater.refractiveIndexSensitivityNmPerRiu!).toBeCloseTo(
      localAuBracket.sensitivityNmPerRiu,
      2,
    );
  });

  it("models electrodynamic depolarization red-shift and radiative damping in MLWA mode while conserving energy", () => {
    const agQs = simulatePlasmonicLsprSpectrum({
      metal: "Ag",
      radiusNm: 28,
      mediumRefractiveIndex: 1.333,
      approximation: "quasi_static",
      computeSensitivity: false,
      renderSvg: false,
    });
    const agMlwa = simulatePlasmonicLsprSpectrum({
      metal: "Ag",
      radiusNm: 28,
      mediumRefractiveIndex: 1.333,
      approximation: "mlwa",
      computeSensitivity: false,
      renderSvg: false,
    });

    // Dynamic depolarization red-shifts LSPR and radiative reaction broadens FWHM
    expect(agMlwa.lambdaLsprNm).toBeGreaterThan(agQs.lambdaLsprNm + 8);
    expect(agMlwa.fwhmNm!).toBeGreaterThan(agQs.fwhmNm!);

    // Exact optical-theorem energy conservation C_ext = C_abs + C_sca at every wavelength
    for (const pt of agMlwa.spectrum) {
      expect(pt.cExtNm2).toBeCloseTo(pt.cAbsNm2 + pt.cScaNm2, 9);
      expect(pt.scatteringAlbedo).toBeGreaterThanOrEqual(0);
      expect(pt.scatteringAlbedo).toBeLessThanOrEqual(1);
    }
  });

  it("supports Rakic 1998 preset, emits physical regime warnings, and renders XML-escaped standalone SVG", () => {
    const cuRakic = simulatePlasmonicLsprSpectrum({
      metal: "Cu",
      radiusNm: 10,
      mediumRefractiveIndex: 1.333,
      dielectricModel: "rakic_1998",
      svgOptions: {
        title: 'Cu <10 nm> "Rakic & Mie" Spectrum',
      },
    });

    expect(cuRakic.lambdaLsprNm).toBeGreaterThan(480);
    expect(cuRakic.refractiveIndexSensitivityNmPerRiu!).toBeGreaterThan(20);
    expect(cuRakic.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(cuRakic.svg.endsWith("</svg>")).toBe(true);
    expect(cuRakic.svg).toContain("&lt;10 nm&gt; &quot;Rakic &amp; Mie&quot;");
    expect(cuRakic.svg).toContain('data-series="c-ext"');
    expect(cuRakic.svg).toContain('data-series="lspr-peak"');

    const customSvg = renderPlasmonicExtinctionSvg(cuRakic, { width: 840, height: 460 });
    expect(customSvg).toContain('viewBox="0 0 840 460"');

    // Quantum-cluster (< 1.5 nm) and multipolar retardation (x > 0.30) warnings
    const subNm = simulatePlasmonicLsprSpectrum({
      metal: "Au",
      radiusNm: 1.0,
      computeSensitivity: false,
      renderSvg: false,
    });
    expect(subNm.withinQuasiStaticRegime).toBe(false);
    expect(subNm.physicalWarnings.some((w) => w.includes("quantum-cluster"))).toBe(true);

    const largeSphere = simulatePlasmonicLsprSpectrum({
      metal: "Au",
      radiusNm: 40,
      approximation: "quasi_static",
      computeSensitivity: false,
      renderSvg: false,
    });
    expect(largeSphere.sizeParameterAtPeak).toBeGreaterThan(0.3);
    expect(largeSphere.withinQuasiStaticRegime).toBe(false);
    expect(largeSphere.physicalWarnings.some((w) => w.includes("retardation"))).toBe(true);
  });

  it("enforces strict domain bounds and throws RangeError on unphysical inputs", () => {
    expect(() =>
      evaluateDrudeLorentzDielectric({ metal: "Au", wavelengthNm: 180 }),
    ).toThrow(RangeError);
    expect(() =>
      evaluateDrudeLorentzDielectric({ metal: "Ag", wavelengthNm: 2500 }),
    ).toThrow(RangeError);
    expect(() =>
      computeSizeDampedDrudeGamma({ metal: "Au", radiusNm: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      computeSizeDampedDrudeGamma({ metal: "Au", radiusNm: 10, surfaceScatteringA: -0.2 }),
    ).toThrow(RangeError);
    expect(() =>
      simulatePlasmonicLsprSpectrum({
        metal: "Au",
        radiusNm: 10,
        minWavelengthNm: 700,
        maxWavelengthNm: 500,
      }),
    ).toThrow(RangeError);
    expect(() =>
      simulatePlasmonicLsprSpectrum({
        metal: "Au",
        radiusNm: 10,
        mediumRefractiveIndex: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      evaluateRefractiveIndexSensitivity({
        metal: "Au",
        radiusNm: 10,
        mediumRefractiveIndices: [1.333],
      }),
    ).toThrow(RangeError);
  });
});
