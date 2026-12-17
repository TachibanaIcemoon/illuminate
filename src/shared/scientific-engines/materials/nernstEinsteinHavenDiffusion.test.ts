import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT_PER_MOL,
  BOLTZMANN_CONSTANT_EV_PER_K,
  BOLTZMANN_CONSTANT_J_PER_K,
  ELEMENTARY_CHARGE_C,
  REFERENCE_VACANCY_CORRELATION_FACTORS,
  UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K,
  analyzeHavenRatio,
  computeCarrierDensityFromCrystal,
  computeCarrierDensityFromNernstEinstein,
  computeDiffusivityFromJumpFrequency,
  computeIonicConductivityFromDiffusivity,
  computeJumpFrequencyFromDiffusivity,
  computeNernstEinsteinDiffusivity,
  fitArrheniusIonicConductivity,
  solveNernstEinsteinHavenTransport,
} from "./nernstEinsteinHavenDiffusion.js";

describe("nernstEinsteinHavenDiffusion solid-state ion transport engine", () => {
  it("converts superionic LGPS conductivity sigma <-> D_sigma <-> n <-> mobility with exact SI consistency", () => {
    // Superionic Li10GeP2S12 at 300 K: sigma = 12 mS/cm (0.012 S/cm), n = 1.50e22 cm^-3, z = +1
    const sigmaSPerCm = 1.2e-2;
    const nPerCm3 = 1.5e22;
    const tempK = 300.0;

    const ne = computeNernstEinsteinDiffusivity({
      conductivitySPerCm: sigmaSPerCm,
      carrierDensityPerCm3: nPerCm3,
      temperatureK: tempK,
      chargeNumber: 1,
    });

    const expectedThermalV =
      (BOLTZMANN_CONSTANT_J_PER_K * tempK) / ELEMENTARY_CHARGE_C;
    const expectedMobility =
      sigmaSPerCm / (nPerCm3 * ELEMENTARY_CHARGE_C);
    const expectedDSigma = expectedMobility * expectedThermalV;

    expect(ne.thermalVoltagePerChargeV).toBeCloseTo(expectedThermalV, 12);
    expect(ne.electricalMobilityCm2PerVs).toBeCloseTo(expectedMobility, 14);
    expect(ne.electricalMobilityM2PerVs).toBeCloseTo(expectedMobility * 1e-4, 18);
    expect(ne.conductivityDiffusivityCm2PerS).toBeCloseTo(expectedDSigma, 15);
    expect(ne.conductivityDiffusivityM2PerS).toBeCloseTo(
      expectedDSigma * 1e-4,
      19,
    );

    // Exact round-trip back to sigma (S/cm, mS/cm, S/m) and back to n (cm^-3)
    const backToSigma = computeIonicConductivityFromDiffusivity({
      carrierDensityPerCm3: nPerCm3,
      temperatureK: tempK,
      chargeNumber: 1,
      conductivityDiffusivityCm2PerS: ne.conductivityDiffusivityCm2PerS,
    });
    expect(backToSigma.conductivitySPerCm).toBeCloseTo(sigmaSPerCm, 12);
    expect(backToSigma.conductivityMsPerCm).toBeCloseTo(12.0, 9);
    expect(backToSigma.conductivitySPerM).toBeCloseTo(1.2, 10);

    const backToCarrier = computeCarrierDensityFromNernstEinstein({
      conductivitySPerCm: sigmaSPerCm,
      conductivityDiffusivityCm2PerS: ne.conductivityDiffusivityCm2PerS,
      temperatureK: tempK,
      chargeNumber: 1,
    });
    expect(
      Math.abs(backToCarrier.carrierDensityPerCm3 - nPerCm3) / nPerCm3,
    ).toBeLessThan(1e-14);
  });

  it("matches crystallographic unit-cell and gravimetric Li+ carrier densities for cubic garnet LLZO", () => {
    // Cubic Li7La3Zr2O12 (Ia-3d): a0 = 12.97 A, Z = 8 formula units, 7 Li+ per formula unit => 56 Li+/cell
    const a0Angstrom = 12.97;
    const unitCellVolumeA3 = a0Angstrom ** 3;
    const molarMassLlzo = 839.73; // g/mol
    const zFormulaUnits = 8;
    const xrayDensityGPerCm3 =
      (zFormulaUnits * molarMassLlzo) /
      (AVOGADRO_CONSTANT_PER_MOL * unitCellVolumeA3 * 1e-24);

    const fromUnitCell = computeCarrierDensityFromCrystal({
      unitCellVolumeA3,
      mobileIonsPerUnitCell: 56,
      mobileFraction: 0.75,
    });

    const fromGravimetric = computeCarrierDensityFromCrystal({
      densityGPerCm3: xrayDensityGPerCm3,
      molarMassGPerMol: molarMassLlzo,
      mobileIonsPerFormulaUnit: 7,
      mobileFraction: 0.75,
    });

    expect(fromUnitCell.source).toBe("unit_cell_volume");
    expect(fromGravimetric.source).toBe("gravimetric_formula");
    expect(
      Math.abs(
        fromUnitCell.carrierDensityPerCm3 - fromGravimetric.carrierDensityPerCm3,
      ) / fromUnitCell.carrierDensityPerCm3,
    ).toBeLessThan(1e-13);
    expect(fromUnitCell.molarConcentrationMolPerL).toBeCloseTo(
      (fromUnitCell.carrierDensityPerCm3 / AVOGADRO_CONSTANT_PER_MOL) * 1000,
      10,
    );
  });

  it("handles multivalent negative anion transport (O2- in 8YSZ, z = -2) with exact 1/z^2 diffusivity scaling", () => {
    // 8 mol% YSZ at 1073.15 K (800 C): sigma = 0.045 S/cm, n(O2-) = 4.6e22 cm^-3, z = -2
    const sigma = 0.045;
    const nO2 = 4.6e22;
    const tempK = 1073.15;

    const divalentAnion = computeNernstEinsteinDiffusivity({
      conductivitySPerCm: sigma,
      carrierDensityPerCm3: nO2,
      temperatureK: tempK,
      chargeNumber: -2,
    });

    const monovalentReference = computeNernstEinsteinDiffusivity({
      conductivitySPerCm: sigma,
      carrierDensityPerCm3: nO2,
      temperatureK: tempK,
      chargeNumber: 1,
    });

    expect(divalentAnion.chargeMagnitude).toBe(2);
    expect(divalentAnion.electricalMobilityCm2PerVs).toBeGreaterThan(0);
    // For fixed sigma and n: D_sigma scales as 1 / z^2 = 1/4, and mu_q scales as 1 / |z| = 1/2
    expect(
      divalentAnion.conductivityDiffusivityCm2PerS /
        monovalentReference.conductivityDiffusivityCm2PerS,
    ).toBeCloseTo(0.25, 12);
    expect(
      divalentAnion.electricalMobilityCm2PerVs /
        monovalentReference.electricalMobilityCm2PerVs,
    ).toBeCloseTo(0.5, 12);
  });

  it("classifies Haven correlation ratio H_R = D* / D_sigma across concerted, vacancy, uncorrelated, and ion-pair regimes", () => {
    const dSigma = 1.0e-7; // cm^2/s

    // 1. Superionic concerted string migration (H_R = 0.28 < 0.5)
    const concerted = analyzeHavenRatio({
      tracerDiffusivityCm2PerS: 0.28e-7,
      conductivityDiffusivityCm2PerS: dSigma,
    });
    expect(concerted.havenRatio).toBeCloseTo(0.28, 12);
    expect(concerted.inverseHavenRatioIonicity).toBeCloseTo(1 / 0.28, 10);
    expect(concerted.transportRegime).toBe(
      "concerted_or_interstitialcy_cooperative",
    );

    // 2. Classical FCC single-vacancy mechanism (H_R = f_v,FCC = 0.781451)
    const fccVacancy = analyzeHavenRatio({
      tracerDiffusivityCm2PerS: 0.781451e-7,
      conductivityDiffusivityCm2PerS: dSigma,
    });
    expect(fccVacancy.havenRatio).toBeCloseTo(0.781451, 10);
    expect(fccVacancy.transportRegime).toBe(
      "single_vacancy_correlated_hopping",
    );
    expect(fccVacancy.closest3dVacancyLattice).toBe("fcc_3d");
    expect(fccVacancy.absDeviationFromClosest3dVacancy).toBeLessThan(1e-9);

    // Verify exact analytical 2D square 1/(pi - 1) and 3D diamond 0.5 reference factors
    expect(
      REFERENCE_VACANCY_CORRELATION_FACTORS.square_2d.correlationFactor,
    ).toBeCloseTo(1 / (Math.PI - 1), 12);
    expect(
      REFERENCE_VACANCY_CORRELATION_FACTORS.diamond_3d.correlationFactor,
    ).toBe(0.5);

    // 3. Uncorrelated dilute interstitial random walk (H_R = 1.0)
    const uncorrelated = analyzeHavenRatio({
      tracerDiffusivityCm2PerS: 1.0e-7,
      conductivityDiffusivityCm2PerS: dSigma,
    });
    expect(uncorrelated.transportRegime).toBe("uncorrelated_random_walk");

    // 4. Neutral ion-pair / cluster diffusion in concentrated polymer electrolyte (H_R = 1.85 > 1.1)
    const ionPaired = analyzeHavenRatio({
      tracerDiffusivityCm2PerS: 1.85e-7,
      conductivityDiffusivityCm2PerS: dSigma,
    });
    expect(ionPaired.havenRatio).toBeCloseTo(1.85, 12);
    expect(ionPaired.inverseHavenRatioIonicity).toBeCloseTo(1 / 1.85, 12);
    expect(ionPaired.transportRegime).toBe(
      "ion_pair_or_neutral_cluster_assisted",
    );
  });

  it("converts 1D, 2D, and 3D microscopic jump frequency Gamma <-> D* and evaluates migration free-energy barrier", () => {
    const dStarCm2PerS = 2.4e-8;
    const jumpDistanceAngstrom = 2.5; // 2.5e-8 cm => a^2 = 6.25e-16 cm^2
    const fBcc = REFERENCE_VACANCY_CORRELATION_FACTORS.bcc_3d.correlationFactor;
    const nu0Hz = 1.0e13; // 10 THz phonon attempt frequency
    const tempK = 300.0;

    const hop3d = computeJumpFrequencyFromDiffusivity({
      diffusivityCm2PerS: dStarCm2PerS,
      jumpDistanceAngstrom,
      dimensionality: 3,
      correlationFactor: fBcc,
      coordinationNumber: 8,
      attemptFrequencyHz: nu0Hz,
      temperatureK: tempK,
    });

    const hop2d = computeJumpFrequencyFromDiffusivity({
      diffusivityCm2PerS: dStarCm2PerS,
      jumpDistanceAngstrom,
      dimensionality: 2,
      correlationFactor: fBcc,
    });

    const hop1d = computeJumpFrequencyFromDiffusivity({
      diffusivityCm2PerS: dStarCm2PerS,
      jumpDistanceAngstrom,
      dimensionality: 1,
      correlationFactor: fBcc,
    });

    // Gamma = 2 * d * D* / (f * a^2) scales linearly with dimensionality d (6 : 4 : 2)
    expect(hop3d.jumpFrequencyHz / hop1d.jumpFrequencyHz).toBeCloseTo(3.0, 12);
    expect(hop2d.jumpFrequencyHz / hop1d.jumpFrequencyHz).toBeCloseTo(2.0, 12);
    expect(hop3d.meanResidenceTimeSec).toBeCloseTo(
      1 / hop3d.jumpFrequencyHz,
      18,
    );
    expect(hop3d.perNeighborJumpFrequencyHz).toBeCloseTo(
      hop3d.jumpFrequencyHz / 8,
      12,
    );

    const expectedDeltaGEv =
      -BOLTZMANN_CONSTANT_EV_PER_K *
      tempK *
      Math.log(hop3d.jumpFrequencyHz / nu0Hz);
    expect(hop3d.effectiveMigrationFreeEnergyEv).toBeCloseTo(
      expectedDeltaGEv,
      12,
    );
    expect(hop3d.effectiveMigrationFreeEnergyKjPerMol).toBeCloseTo(
      expectedDeltaGEv * 96.4853321233,
      6,
    );

    // Exact inverse recovery D* = f * Gamma * a^2 / (2*d)
    const inverse3d = computeDiffusivityFromJumpFrequency({
      jumpFrequencyHz: hop3d.jumpFrequencyHz,
      jumpDistanceAngstrom,
      dimensionality: 3,
      correlationFactor: fBcc,
    });
    expect(inverse3d.tracerDiffusivityCm2PerS).toBeCloseTo(dStarCm2PerS, 15);
  });

  it("propagates microscopic jump rate (Gamma, a, f, H_R, n) forward to bulk ionic conductivity sigma", () => {
    // Predict bulk conductivity of an argyrodite Li6PS5Cl crystal from NMR jump rate Gamma = 4.8e8 Hz
    const gammaHz = 4.8e8;
    const aAngstrom = 2.2;
    const fCorr = 0.65;
    const havenRatio = 0.35; // concerted argyrodite cage-to-cage correlation
    const nLi = 1.85e22;
    const tempK = 298.15;

    const solved = solveNernstEinsteinHavenTransport({
      temperatureK: tempK,
      chargeNumber: 1,
      carrierDensityPerCm3: nLi,
      jumpFrequencyHz: gammaHz,
      jumpDistanceAngstrom: aAngstrom,
      dimensionality: 3,
      correlationFactor: fCorr,
      havenRatio,
    });

    const aCm = aAngstrom * 1e-8;
    const expectedDStar = (fCorr * gammaHz * aCm * aCm) / 6;
    const expectedDSigma = expectedDStar / havenRatio;
    const expectedSigma =
      (nLi * ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C * expectedDSigma) /
      (BOLTZMANN_CONSTANT_J_PER_K * tempK);

    expect(solved.tracerDiffusivityCm2PerS).toBeCloseTo(expectedDStar, 15);
    expect(solved.conductivityDiffusivityCm2PerS).toBeCloseTo(
      expectedDSigma,
      15,
    );
    expect(solved.conductivitySPerCm).toBeCloseTo(expectedSigma, 10);
    expect(solved.transportRegime).toBe(
      "concerted_or_interstitialcy_cooperative",
    );
    expect(solved.meanResidenceTimeSec).toBeCloseTo(1 / gammaHz, 18);
  });

  it("deduces effective mobile carrier density and active fraction from coupled (sigma, D*, H_R) measurements", () => {
    // Given EIS conductivity sigma, PFG-NMR D*, and Haven ratio H_R, deduce mobile carrier density n_eff
    const nTotalCrystal = 2.4e22;
    const trueActiveFraction = 0.18;
    const nEffective = nTotalCrystal * trueActiveFraction;
    const tempK = 310.0;
    const trueDSigma = 4.2e-8;
    const havenRatio = 0.52;
    const dStar = havenRatio * trueDSigma;
    const sigma = computeIonicConductivityFromDiffusivity({
      carrierDensityPerCm3: nEffective,
      temperatureK: tempK,
      chargeNumber: 1,
      tracerDiffusivityCm2PerS: dStar,
      havenRatio,
    }).conductivitySPerCm;

    const solved = solveNernstEinsteinHavenTransport({
      temperatureK: tempK,
      chargeNumber: 1,
      conductivitySPerCm: sigma,
      tracerDiffusivityCm2PerS: dStar,
      havenRatio,
      jumpDistanceAngstrom: 2.8,
    });

    expect(solved.conductivityDiffusivityCm2PerS).toBeCloseTo(trueDSigma, 14);
    expect(
      Math.abs(solved.carrierDensityPerCm3 - nEffective) / nEffective,
    ).toBeLessThan(1e-14);

    const carrierAudit = computeCarrierDensityFromNernstEinstein({
      conductivitySPerCm: sigma,
      conductivityDiffusivityCm2PerS: solved.conductivityDiffusivityCm2PerS,
      temperatureK: tempK,
      chargeNumber: 1,
      crystallographicCarrierDensityPerCm3: nTotalCrystal,
    });
    expect(carrierAudit.effectiveMobileFraction).toBeCloseTo(
      trueActiveFraction,
      10,
    );
  });

  it("regresses solid-state Arrhenius ln(sigma * T) vs 1/T to recover migration activation energy Ea and prefactor", () => {
    const trueEaEv = 0.24; // 0.24 eV superionic activation barrier
    const trueSigma0 = 4.5e4; // S cm^-1 K
    const temperaturesK = [250, 275, 298.15, 325, 350, 375, 400];

    const points = temperaturesK.map((tempK) => ({
      temperatureK: tempK,
      conductivitySPerCm:
        (trueSigma0 / tempK) *
        Math.exp(-trueEaEv / (BOLTZMANN_CONSTANT_EV_PER_K * tempK)),
    }));

    const fit = fitArrheniusIonicConductivity({
      points,
      prefactorIncludesTemperature: true,
      referenceTemperatureK: 298.15,
    });

    const expectedEaKjPerMol =
      (trueEaEv / BOLTZMANN_CONSTANT_EV_PER_K) *
      UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K *
      1e-3;

    expect(fit.activationEnergyEv).toBeCloseTo(trueEaEv, 10);
    expect(fit.activationEnergyKjPerMol).toBeCloseTo(expectedEaKjPerMol, 8);
    expect(fit.prefactor).toBeCloseTo(trueSigma0, 6);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.predictedConductivityAtReferenceSPerCm).toBeCloseTo(
      points[2]!.conductivitySPerCm,
      12,
    );
  });

  it("enforces strict physical validation and rejects contradictory over-constrained inputs", () => {
    expect(() =>
      computeNernstEinsteinDiffusivity({
        conductivitySPerCm: 1e-3,
        carrierDensityPerCm3: 1e22,
        temperatureK: 0,
        chargeNumber: 1,
      }),
    ).toThrow(/temperatureK/i);

    expect(() =>
      computeNernstEinsteinDiffusivity({
        conductivitySPerCm: 1e-3,
        carrierDensityPerCm3: 1e22,
        temperatureK: 300,
        chargeNumber: 0,
      }),
    ).toThrow(/chargeNumber/i);

    expect(() =>
      computeJumpFrequencyFromDiffusivity({
        diffusivityCm2PerS: 1e-8,
        jumpDistanceAngstrom: 2.5,
        correlationFactor: 1.25,
      }),
    ).toThrow(/correlationFactor/i);

    // Under-determined state (only sigma given, no n or diffusivity)
    expect(() =>
      solveNernstEinsteinHavenTransport({
        temperatureK: 300,
        chargeNumber: 1,
        conductivitySPerCm: 1e-3,
      }),
    ).toThrow(/Under-determined/i);

    // Contradictory over-constrained inputs (D* / D_sigma = 0.25 != havenRatio = 0.80)
    expect(() =>
      solveNernstEinsteinHavenTransport({
        temperatureK: 300,
        chargeNumber: 1,
        conductivitySPerCm: 1e-3,
        carrierDensityPerCm3: 1e22,
        tracerDiffusivityCm2PerS: 1e-9,
        havenRatio: 0.8,
        conductivityDiffusivityCm2PerS: 4e-9,
      }),
    ).toThrow(/conflicts/i);
  });
});
