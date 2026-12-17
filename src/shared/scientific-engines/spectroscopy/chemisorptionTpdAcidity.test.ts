import { describe, expect, it } from "vitest";
import {
  MOLAR_GAS_CONSTANT_J_MOL_K,
  STP_MOLAR_VOLUME_CM3_PER_MOL,
  deconvolveTpdGaussians,
  evaluateBifunctionalSiteBalance,
  idealGasLoopDoseUmol,
  quantifyPulseChemisorption,
  quantifyTpdSiteDensity,
  solveRedheadDesorptionEnergyKjPerMol,
  type TpdDataPoint,
} from "./chemisorptionTpdAcidity.js";

describe("Pulse CO/H2 Chemisorption & NH3/CO2-TPD Site Quantifier", () => {
  it("computes linear CO chemisorption (SF=1) dispersion D%, metallic area, and crystallite size d_nm on 1 wt% Pt/Al2O3", () => {
    const totalPtUmolPerG = (0.01 / 195.084) * 1e6; // ~51.25997 umol Pt / g_cat
    const uptakeCoUmolPerG = 0.5 * totalPtUmolPerG; // exact 50% dispersion for SF = 1

    const sphereRes = quantifyPulseChemisorption({
      metal: "Pt",
      metalLoadingWtPercent: 1.0,
      probeGas: "CO",
      uptakeUmolPerG: uptakeCoUmolPerG,
    });

    expect(sphereRes.stoichiometryFactor).toBe(1);
    expect(sphereRes.totalMetalUmolPerG).toBeCloseTo(51.25997, 4);
    expect(sphereRes.activeSiteDensityUmolPerG).toBeCloseTo(uptakeCoUmolPerG, 6);
    expect(sphereRes.dispersionPercent).toBeCloseTo(50.0, 6);
    expect(sphereRes.metallicAreaM2PerGMetal).toBeCloseTo(123.478, 2);
    expect(sphereRes.metallicAreaM2PerGCatalyst).toBeCloseTo(1.23478, 4);
    // Classical Pt relation d_nm ~ 1.1327 / D -> 2.2654 nm at D = 0.50
    expect(sphereRes.crystalliteDiameterNm).toBeCloseTo(2.2654, 3);

    const cubeRes = quantifyPulseChemisorption({
      metal: "Pt",
      metalLoadingWtPercent: 1.0,
      probeGas: "CO",
      uptakeUmolPerG: uptakeCoUmolPerG,
      geometry: "supported-cube",
    });
    expect(cubeRes.crystalliteDiameterNm).toBeCloseTo((5 / 6) * sphereRes.crystalliteDiameterNm, 6);
  });

  it("applies dissociative H2 stoichiometry (SF=2) and STP volumetric conversion on 10 wt% Ni/SiO2", () => {
    // 10 wt% Ni -> 0.10 / 58.6934 * 1e6 = 1703.769 umol Ni/g
    // Target 20% dispersion -> 340.7538 umol surface Ni/g -> 170.3769 umol H2/g
    const targetH2UmolPerG = 170.3769078;
    const uptakeCm3Stp = targetH2UmolPerG * 1e-6 * STP_MOLAR_VOLUME_CM3_PER_MOL;

    const res = quantifyPulseChemisorption({
      metal: "Ni",
      metalLoadingWtPercent: 10.0,
      probeGas: "H2",
      uptakeCm3StpPerG: uptakeCm3Stp,
    });

    expect(res.stoichiometryFactor).toBe(2);
    expect(res.uptakeUmolPerG).toBeCloseTo(targetH2UmolPerG, 5);
    expect(res.activeSiteDensityUmolPerG).toBeCloseTo(2 * targetH2UmolPerG, 5);
    expect(res.dispersionPercent).toBeCloseTo(20.0, 4);
    // Classical Ni relation d_nm ~ 1.0115 / D -> ~5.057 nm at D = 0.20
    expect(res.crystalliteDiameterNm).toBeCloseTo(5.057, 2);
  });

  it("integrates raw pulse TCD breakthrough peak areas and flags >100% spillover dispersion", () => {
    const dose = idealGasLoopDoseUmol(0.5, 298.15, 101325, 0.1);
    expect(dose).toBeCloseTo(2.043702, 5);

    // Trailing 3 pulses average to 1000; adsorbed fractions: 1.0 + 0.88 + 0.40 + 0.005 + 0 + 0 = 2.285 doses
    const res = quantifyPulseChemisorption({
      metal: "Rh",
      metalLoadingWtPercent: 0.5, // ~48.588 umol Rh/g
      probeGas: "CO",
      pulseTitration: {
        sampleMassG: 0.1,
        loopVolumeMl: 0.5,
        loopTemperatureK: 298.15,
        loopPressurePa: 101325,
        activeGasFraction: 0.1,
        pulsePeakAreas: [0, 120, 600, 995, 1000, 1005],
      },
    });

    expect(res.pulseBreakthrough?.saturatedReferenceArea).toBeCloseTo(1000, 6);
    expect(res.pulseBreakthrough?.totalAdsorbedUmol).toBeCloseTo(2.285 * dose, 5);
    expect(res.uptakeUmolPerG).toBeCloseTo((2.285 * dose) / 0.1, 4);
    expect(res.dispersionPercent).toBeCloseTo(96.11, 1);

    // Trigger >100% dispersion (e.g. Rh(CO)2+ gem-dicarbonyl with assumed SF=1 on 0.2 wt% Rh)
    const spillover = quantifyPulseChemisorption({
      metal: "Rh",
      metalLoadingWtPercent: 0.2,
      probeGas: "CO",
      uptakeUmolPerG: 35,
    });
    expect(spillover.dispersionPercent).toBeGreaterThan(100);
    expect(spillover.warnings.some((w) => w.includes("exceeds 100%"))).toBe(true);
  });

  it("computes consistent Turnover Frequency (TOF) across apparent rate units and differential reactor inputs", () => {
    // 50 umol active sites / g_cat = 5.0e-5 mol sites / g_cat
    // Apparent rate = 90 mmol/(g_cat*h) = 2.5e-5 mol/(g_cat*s) -> TOF = 0.50 s^-1 = 1800 h^-1
    const byRateUnit = quantifyPulseChemisorption({
      metal: "Pt",
      metalLoadingWtPercent: 2.0,
      probeGas: "H2", // SF = 2 -> 25 umol H2/g gives 50 umol surface Pt/g
      uptakeUmolPerG: 25.0,
      apparentRate: 90,
      apparentRateUnit: "mmol/(g_cat*h)",
    });

    expect(byRateUnit.activeSiteDensityUmolPerG).toBeCloseTo(50.0, 6);
    expect(byRateUnit.apparentRateMolPerGCatPerS).toBeCloseTo(2.5e-5, 10);
    expect(byRateUnit.tofPerSecond).toBeCloseTo(0.5, 6);
    expect(byRateUnit.tofPerHour).toBeCloseTo(1800, 4);

    // Verify catalysis invariant: TOF = (rate / n_total_metal) / dispersionFraction
    const styPerTotalMetal =
      byRateUnit.apparentRateMolPerGCatPerS! / (byRateUnit.totalMetalUmolPerG * 1e-6);
    expect(styPerTotalMetal / byRateUnit.dispersionFraction).toBeCloseTo(
      byRateUnit.tofPerSecond!,
      8,
    );

    // Equivalent differential reactor: F_0 = 5e-5 mol/s, X = 0.05, m_cat = 0.10 g -> r = 2.5e-5 mol/(g*s)
    const byReactor = quantifyPulseChemisorption({
      metal: "Pt",
      metalLoadingWtPercent: 2.0,
      probeGas: "H2",
      uptakeUmolPerG: 25.0,
      differentialReactor: {
        molarFeedFlowMolPerS: 5e-5,
        conversionFraction: 0.05,
        catalystMassG: 0.1,
      },
    });
    expect(byReactor.tofPerSecond).toBeCloseTo(0.5, 6);
    expect(byReactor.warnings).toHaveLength(0);
  });

  it("quantifies NH3-TPD weak, medium, and strong acid site densities (umol/g) with exact window additivity", () => {
    const points: TpdDataPoint[] = [];
    for (let t = 100; t <= 650; t += 5) {
      // Sloped baseline from 2.0 at 100 C to 7.5 at 650 C (slope 0.01 / C)
      const baseline = 2.0 + 0.01 * (t - 100);
      const weakBand = 12 * Math.exp(-0.5 * ((t - 190) / 22) ** 2);
      const strongBand = 18 * Math.exp(-0.5 * ((t - 440) / 30) ** 2);
      points.push({ temperatureC: t, signal: baseline + weakBand + strongBand });
    }

    const res = quantifyTpdSiteDensity({
      probeGas: "NH3",
      sampleMassG: 0.1,
      heatingRateCPerMin: 10,
      pulseCalibration: {
        pulseUmol: 10.0,
        calibrationPeakAreasSignalMin: [20.0, 20.1, 19.9], // mean = 20.0 -> K_time = 0.5 umol/(sig*min) -> K_T = 0.05 umol/(sig*C)
      },
      baselineMode: "linear-endpoints",
      points,
    });

    expect(res.sitePolarity).toBe("acid");
    expect(res.calibrationUmolPerSignalDegC).toBeCloseTo(0.05, 6);
    expect(res.calibrationPulseRsdPercent).toBeCloseTo(0.5, 2);

    // Exact partition additivity across weak (<=250 C), medium (250..400 C), strong (>400 C)
    expect(
      res.weakSiteDensityUmolPerG + res.mediumSiteDensityUmolPerG + res.strongSiteDensityUmolPerG,
    ).toBeCloseTo(res.totalSiteDensityUmolPerG, 10);

    // Analytical Gaussian areas:
    // Weak band: 12 * 22 * sqrt(2*pi) = 661.75 sig*C -> * 0.05 / 0.1 g = 330.88 umol/g
    // Strong band: 18 * 30 * sqrt(2*pi) = 1353.58 sig*C -> * 0.05 / 0.1 g = 676.79 umol/g
    // Total ~ 1007.67 umol/g
    expect(res.totalSiteDensityUmolPerG).toBeCloseTo(1007.67, 0);
    expect(res.weakSiteDensityUmolPerG).toBeGreaterThan(325);
    expect(res.strongSiteDensityUmolPerG).toBeGreaterThan(600);
    expect(res.detectedPeaks).toHaveLength(2);
    expect(res.detectedPeaks[0]!.peakTemperatureC).toBeCloseTo(190, 1);
    expect(res.detectedPeaks[0]!.strengthClass).toBe("weak");
    expect(res.detectedPeaks[1]!.peakTemperatureC).toBeCloseTo(440, 1);
    expect(res.detectedPeaks[1]!.strengthClass).toBe("strong");
  });

  it("quantifies CO2-TPD basic site densities (umol/g) with exact boundary interpolation across non-aligned grid points", () => {
    // Constant signal = 10 over [100, 600] C with coarse 30 C spacing (so 200 C and 450 C fall strictly inside segments!)
    const points: TpdDataPoint[] = [];
    for (let t = 100; t <= 580; t += 30) {
      points.push({ temperatureC: t, signal: 10 });
    }

    const res = quantifyTpdSiteDensity({
      probeGas: "CO2",
      sampleMassG: 0.2,
      umolPerSignalDegC: 0.04, // scale = 0.04 / 0.2 = 0.2 umol / (g * signal * C)
      baselineMode: "none",
      points,
    });

    // CO2 default windows: weak [100..200] -> dT=100, area=1000 -> 200 umol/g
    // medium [200..450] -> dT=250, area=2500 -> 500 umol/g
    // strong [450..580] -> dT=130, area=1300 -> 260 umol/g
    expect(res.sitePolarity).toBe("base");
    expect(res.weakSiteDensityUmolPerG).toBeCloseTo(200, 8);
    expect(res.mediumSiteDensityUmolPerG).toBeCloseTo(500, 8);
    expect(res.strongSiteDensityUmolPerG).toBeCloseTo(260, 8);
    expect(res.totalSiteDensityUmolPerG).toBeCloseTo(960, 8);
    expect(res.totalSiteDensityMmolPerG).toBeCloseTo(0.96, 8);
  });

  it("solves the exact transcendental Redhead first-order desorption activation energy equation", () => {
    const tpK = 673.15; // 400 C
    const betaCMin = 10; // 1/6 K/s
    const nu = 1e13; // s^-1

    const edKj = solveRedheadDesorptionEnergyKjPerMol(tpK, betaCMin, nu);
    const edJ = edKj * 1000;
    const betaKS = betaCMin / 60;

    // Verify exact Redhead identity: E_d / (R * T_p^2) === (nu / beta_K_s) * exp(-E_d / (R * T_p))
    const lhs = edJ / (MOLAR_GAS_CONSTANT_J_MOL_K * tpK * tpK);
    const rhs = (nu / betaKS) * Math.exp(-edJ / (MOLAR_GAS_CONSTANT_J_MOL_K * tpK));
    expect(Math.abs(lhs - rhs) / lhs).toBeLessThan(1e-12);
    expect(edKj).toBeCloseTo(194.15, 1);
  });

  it("deconvolves overlapping weak, medium, and strong TPD bands via Levenberg-Marquardt Gaussian fitting", () => {
    const truePeaks = [
      { amp: 8.0, mu: 185, sig: 20 }, // weak
      { amp: 11.0, mu: 315, sig: 28 }, // medium
      { amp: 14.0, mu: 465, sig: 32 }, // strong
    ];
    const points: TpdDataPoint[] = [];
    for (let t = 80; t <= 620; t += 4) {
      let y = 0;
      for (const pk of truePeaks) {
        y += pk.amp * Math.exp(-0.5 * ((t - pk.mu) / pk.sig) ** 2);
      }
      points.push({ temperatureC: t, signal: y });
    }

    const fit = deconvolveTpdGaussians({
      probeGas: "NH3",
      sampleMassG: 0.1,
      heatingRateCPerMin: 10,
      umolPerSignalDegC: 0.02, // scale = 0.2 umol/(g * sig * C)
      baselineMode: "none",
      points,
      initialComponents: [
        { centerC: 175, amplitude: 6, sigmaC: 25 },
        { centerC: 305, amplitude: 9, sigmaC: 25 },
        { centerC: 480, amplitude: 12, sigmaC: 25 },
      ],
    });

    expect(fit.rSquared).toBeGreaterThan(0.99999);
    expect(fit.components).toHaveLength(3);
    expect(fit.components[0]!.centerC).toBeCloseTo(185, 1);
    expect(fit.components[1]!.centerC).toBeCloseTo(315, 1);
    expect(fit.components[2]!.centerC).toBeCloseTo(465, 1);

    const sqrtTwoPi = Math.sqrt(2 * Math.PI);
    expect(fit.weakDeconvolvedUmolPerG).toBeCloseTo(8.0 * 20 * sqrtTwoPi * 0.2, 1);
    expect(fit.mediumDeconvolvedUmolPerG).toBeCloseTo(11.0 * 28 * sqrtTwoPi * 0.2, 1);
    expect(fit.strongDeconvolvedUmolPerG).toBeCloseTo(14.0 * 32 * sqrtTwoPi * 0.2, 1);
  });

  it("evaluates bifunctional Pt/HZSM-5 metal-to-acid site balance and enforces input validation guards", () => {
    const tpdPoints: TpdDataPoint[] = [
      { temperatureC: 100, signal: 0 },
      { temperatureC: 250, signal: 0 },
      { temperatureC: 400, signal: 0 },
      { temperatureC: 450, signal: 20 },
      { temperatureC: 500, signal: 0 },
    ];
    // Strong triangle [400..500] base 100, height 20 -> area 1000 -> * (0.02 / 0.1) = 200 umol/g strong acid
    const balance = evaluateBifunctionalSiteBalance(
      {
        metal: "Pt",
        metalLoadingWtPercent: 1.0,
        probeGas: "H2",
        uptakeUmolPerG: 15.0, // SF=2 -> 30 umol surface Pt/g
      },
      {
        probeGas: "NH3",
        sampleMassG: 0.1,
        umolPerSignalDegC: 0.02,
        baselineMode: "none",
        points: tpdPoints,
      },
    );

    expect(balance.metalToStrongSiteRatio).toBeCloseTo(30 / 200, 6); // 0.15 -> ideal hydroisomerization balance
    expect(balance.balanceRegime).toBe("balanced-bifunctional");

    expect(() =>
      quantifyPulseChemisorption({
        metal: "UnknownAlloy",
        metalLoadingWtPercent: 5,
        uptakeUmolPerG: 10,
      }),
    ).toThrow(/Unknown metal/);

    expect(() =>
      quantifyPulseChemisorption({
        metal: "Pt",
        metalLoadingWtPercent: 1,
        uptakeUmolPerG: 10,
        uptakeCm3StpPerG: 0.2,
      }),
    ).toThrow(/exactly one gas uptake source/);
  });
});
